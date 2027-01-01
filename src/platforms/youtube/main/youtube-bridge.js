// YouTube MAIN-world bridge (dynamically registered at document_start via chrome.scripting
// upon user opt-in, and safe for immediate executeScript injection on already-open tabs).
// Reads fresh captionTracks from #movie_player.getPlayerResponse() with strict videoId verification,
// tracks live audio track changes (including auto-dubbed tracks), observes .ad-showing ad state,
// captures /api/timedtext fallback URLs, and handles Seek/Play/Pause via movie_player API.

(() => {
  'use strict';

  if (window.__YTP_YOUTUBE_BRIDGE_INSTALLED__) return;
  window.__YTP_YOUTUBE_BRIDGE_INSTALLED__ = true;

  const PLAYER_CHANNEL = 'ytp:player-bridge';
  const SUBTITLE_CHANNEL = 'ytp:subtitle-bridge';
  const POLL_INTERVAL_MS = 1000;
  const TRACKS_WAIT_TIMEOUT_MS = 6000;
  const TRACKS_WAIT_POLL_MS = 250;

  // Fallback caches keyed by videoId for observed /api/timedtext URLs, bodies & POT tokens
  const observedTimedTextUrls = new Map();
  const observedTimedTextBodies = new Map();
  const lastPotByVideo = new Map();
  const pendingTimedTextWaiters = new Set();
  const bootstrapInFlightByVideo = new Map();
  let origFetchFn = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  let lastRouteKey = `${location.pathname}${location.search}`;
  let lastAudioSig = '';
  let lastAdShowing = false;
  let lastTimeSig = '';

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function extractYouTubeVideoId(urlOrPath) {
    const raw = String(urlOrPath || `${location.pathname}${location.search}`);
    if (/^\/shorts(?:\/|$)/i.test(raw)) return '';
    try {
      const parsed = new URL(raw, location.origin);
      if (/^\/shorts(?:\/|$)/i.test(parsed.pathname)) return '';
      if (/^\/watch(?:\/|$)/i.test(parsed.pathname)) {
        const v = parsed.searchParams.get('v');
        return v ? v.trim() : '';
      }
      const liveMatch = parsed.pathname.match(/^\/live\/([^/?#]+)/i);
      if (liveMatch && liveMatch[1]) return liveMatch[1].trim();
    } catch {
      // Fallback regex
      const vMatch = raw.match(/[?&]v=([^&#]+)/i);
      if (vMatch && vMatch[1]) return decodeURIComponent(vMatch[1]).trim();
      const lMatch = raw.match(/^\/live\/([^/?#]+)/i);
      if (lMatch && lMatch[1]) return lMatch[1].trim();
    }
    return '';
  }

  function getMoviePlayer() {
    return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
  }

  function findActiveVideo() {
    const player = getMoviePlayer();
    if (player) {
      const v = player.querySelector('video.html5-main-video') || player.querySelector('video');
      if (v) return v;
    }
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function isAdShowingNow() {
    const player = getMoviePlayer();
    if (!player || !player.classList) return false;
    return (
      player.classList.contains('ad-showing') ||
      player.classList.contains('ad-interrupting')
    );
  }

  function postToIsolated(channel, payload) {
    window.postMessage(
      {
        channel,
        direction: 'to-isolated',
        pathname: location.pathname,
        search: location.search,
        ...payload,
      },
      location.origin
    );
  }

  function getFreshPlayerResponse(expectedVideoId) {
    const player = getMoviePlayer();
    const candidates = [];
    if (player && typeof player.getPlayerResponse === 'function') {
      try {
        const r = player.getPlayerResponse();
        if (r && typeof r === 'object') candidates.push(r);
      } catch {
        // Ignore
      }
    }
    if (window.ytInitialPlayerResponse && typeof window.ytInitialPlayerResponse === 'object') {
      candidates.push(window.ytInitialPlayerResponse);
    }

    for (const resp of candidates) {
      const vid = String(resp?.videoDetails?.videoId || '').trim();
      if (!expectedVideoId || (vid && vid === expectedVideoId)) {
        return resp;
      }
    }
    return null;
  }

  function extractTrackName(rawTrack) {
    if (!rawTrack || typeof rawTrack !== 'object') return '';
    if (typeof rawTrack.name === 'string') return rawTrack.name.trim();
    if (typeof rawTrack.name?.simpleText === 'string') return rawTrack.name.simpleText.trim();
    if (Array.isArray(rawTrack.name?.runs)) {
      return rawTrack.name.runs
        .map((r) => (r && typeof r.text === 'string' ? r.text : ''))
        .join('')
        .trim();
    }
    return String(rawTrack.languageCode || '').trim();
  }

  function normalizeCaptionTracks(playerResponse, videoId) {
    const rawTracks =
      playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const fallbackMap = observedTimedTextUrls.get(videoId) || null;
    const tracks = [];
    const seen = new Set();

    if (Array.isArray(rawTracks)) {
      for (const raw of rawTracks) {
        if (!raw || typeof raw !== 'object') continue;
        const bcp47 = String(raw.languageCode || '').trim();
        const baseUrl = String(raw.baseUrl || '').trim();
        if (!bcp47 || !baseUrl) continue;

        const kind = String(raw.kind || '').trim().toLowerCase();
        const isAutoGenerated = kind === 'asr';
        const vssId = String(raw.vssId || '').trim();
        const dedupKey = vssId || `${bcp47.toLowerCase()}|${kind}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const rawLabel = extractTrackName(raw) || bcp47;
        const cleanLabel = rawLabel.replace(/\s*\(auto-generated\)\s*$/i, '').trim() || bcp47;
        const label = isAutoGenerated ? `${cleanLabel} [Auto]` : cleanLabel;
        const language = isAutoGenerated ? `${bcp47.toLowerCase()}-asr` : bcp47.toLowerCase();

        tracks.push({
          trackId: vssId || `${language}|${tracks.length}`,
          vssId,
          bcp47,
          language,
          label,
          url: baseUrl,
          kind,
          isAutoGenerated,
          forced: false,
          default: false,
          isSDH: false,
        });
      }
    }

    // Fallback: if playerResponse lacked captionTracks but /api/timedtext was captured live
    if (tracks.length === 0 && fallbackMap && fallbackMap.size > 0) {
      for (const [key, info] of fallbackMap.entries()) {
        if (!info || !info.url) continue;
        const bcp47 = String(info.lang || 'en').trim();
        const isAutoGenerated = info.kind === 'asr';
        const language = isAutoGenerated ? `${bcp47.toLowerCase()}-asr` : bcp47.toLowerCase();
        const label = isAutoGenerated ? `${bcp47.toUpperCase()} [Auto]` : bcp47.toUpperCase();
        tracks.push({
          trackId: key,
          vssId: key,
          bcp47,
          language,
          label,
          url: info.url,
          kind: info.kind || '',
          isAutoGenerated,
          forced: false,
          default: false,
          isSDH: false,
        });
      }
    }

    // Prioritize manual tracks ahead of auto-generated (ASR) tracks
    tracks.sort((a, b) => {
      if (a.isAutoGenerated !== b.isAutoGenerated) {
        return a.isAutoGenerated ? 1 : -1;
      }
      return 0;
    });

    return tracks;
  }

  function parseLanguageFromAudioTrackObj(tr) {
    if (!tr || typeof tr !== 'object') return null;

    // Inspect direct properties and nested YouTube audioTrack descriptor fields
    const candidates = [tr];
    for (const val of Object.values(tr)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        candidates.push(val);
      }
    }

    let language = '';
    let label = '';

    for (const obj of candidates) {
      if (!language) {
        const rawLang = obj.languageCode || obj.language || obj.bcp47 || obj.lang;
        if (typeof rawLang === 'string' && rawLang.trim()) {
          language = rawLang.trim().toLowerCase();
        }
      }
      if (!label) {
        const rawName = obj.displayName || obj.name || obj.label;
        if (typeof rawName === 'string' && rawName.trim()) {
          label = rawName.trim();
        }
      }
      // YouTube sometimes encodes audio language inside `id` like "en.4" or "ko.4"
      if (!language && typeof obj.id === 'string') {
        const m = obj.id.match(/^([a-z]{2,3}(?:-[a-z0-9]{2,4})?)\./i);
        if (m && m[1]) language = m[1].toLowerCase();
      }
    }

    if (!language && !label) return null;
    return { language, label };
  }

  function readActiveAudioTrack(playerResponse = null) {
    const player = getMoviePlayer();
    if (player && typeof player.getAudioTrack === 'function') {
      try {
        const parsed = parseLanguageFromAudioTrackObj(player.getAudioTrack());
        if (parsed) return parsed;
      } catch {
        // Ignore
      }
    }

    // Fallback: inspect playerResponse videoDetails / default audio language
    if (playerResponse && typeof playerResponse === 'object') {
      const formats = playerResponse?.streamingData?.adaptiveFormats;
      if (Array.isArray(formats)) {
        const defAudio = formats.find(
          (f) => f && f.audioTrack && f.audioTrack.audioIsDefault
        );
        if (defAudio && defAudio.audioTrack) {
          const parsed = parseLanguageFromAudioTrackObj(defAudio.audioTrack);
          if (parsed) return parsed;
        }
      }
    }

    return null;
  }

  // Passive /api/timedtext URL + POT + response body capture (non-destructive fetch + XHR hooks)
  function parseTimedTextMeta(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.includes('/api/timedtext')) return null;
    try {
      const u = new URL(rawUrl, location.origin);
      const vid = (u.searchParams.get('v') || extractYouTubeVideoId() || '').trim();
      const lang = (u.searchParams.get('lang') || '').trim();
      const kind = (u.searchParams.get('kind') || '').trim().toLowerCase();
      const tlang = (u.searchParams.get('tlang') || '').trim();
      const pot = (u.searchParams.get('pot') || '').trim();
      if (!vid) return null;
      return { vid, lang, kind, tlang, pot, href: u.href };
    } catch {
      return null;
    }
  }

  function recordTimedTextUrl(rawUrl) {
    const meta = parseTimedTextMeta(rawUrl);
    if (!meta) return null;
    if (meta.pot) {
      lastPotByVideo.set(meta.vid, meta.pot);
      while (lastPotByVideo.size > 15) {
        const oldest = lastPotByVideo.keys().next().value;
        lastPotByVideo.delete(oldest);
      }
    }
    if (meta.lang && !meta.tlang) {
      let byVideo = observedTimedTextUrls.get(meta.vid);
      if (!byVideo) {
        byVideo = new Map();
        observedTimedTextUrls.set(meta.vid, byVideo);
        while (observedTimedTextUrls.size > 10) {
          const oldest = observedTimedTextUrls.keys().next().value;
          observedTimedTextUrls.delete(oldest);
        }
      }
      const key = `${meta.lang.toLowerCase()}|${meta.kind}`;
      byVideo.set(key, { lang: meta.lang, kind: meta.kind, pot: meta.pot, url: meta.href });
    }
    return meta;
  }

  function notifyTimedTextWaiters(vid) {
    for (const fn of Array.from(pendingTimedTextWaiters)) {
      try {
        fn(vid);
      } catch {
        // Ignore
      }
    }
  }

  function recordTimedTextBody(rawUrl, bodyText) {
    const meta = recordTimedTextUrl(rawUrl);
    if (!meta) return;
    const body = typeof bodyText === 'string' ? bodyText.trim() : '';
    if (!body) {
      if (meta.pot) notifyTimedTextWaiters(meta.vid);
      return;
    }
    if (meta.lang) {
      let byVideo = observedTimedTextBodies.get(meta.vid);
      if (!byVideo) {
        byVideo = new Map();
        observedTimedTextBodies.set(meta.vid, byVideo);
        while (observedTimedTextBodies.size > 8) {
          const oldest = observedTimedTextBodies.keys().next().value;
          observedTimedTextBodies.delete(oldest);
        }
      }
      const key = `${meta.lang.toLowerCase()}|${meta.kind}|${meta.tlang.toLowerCase()}`;
      byVideo.set(key, {
        lang: meta.lang,
        kind: meta.kind,
        tlang: meta.tlang,
        pot: meta.pot,
        url: meta.href,
        body,
        at: Date.now(),
      });
    }
    notifyTimedTextWaiters(meta.vid);
    postToIsolated(SUBTITLE_CHANNEL, {
      type: 'timedtext-captured',
      videoId: meta.vid,
      lang: meta.lang,
      kind: meta.kind,
      tlang: meta.tlang,
      pot: meta.pot,
      url: meta.href,
      body,
    });
  }

  function scanPerformanceTimedTextResources() {
    try {
      if (!window.performance || typeof window.performance.getEntriesByType !== 'function') return;
      const entries = window.performance.getEntriesByType('resource');
      for (const entry of entries) {
        if (entry && typeof entry.name === 'string' && entry.name.includes('/api/timedtext')) {
          recordTimedTextUrl(entry.name);
        }
      }
    } catch {
      // Ignore
    }
  }

  try {
    const origFetch = window.fetch.bind(window);
    origFetchFn = origFetch;
    window.fetch = function ytpFetch(input, init) {
      let reqUrl = '';
      try {
        reqUrl =
          typeof input === 'string'
            ? input
            : input && typeof input.url === 'string'
              ? input.url
              : '';
        if (reqUrl.includes('/api/timedtext')) {
          recordTimedTextUrl(reqUrl);
        }
      } catch {
        // Never disrupt host fetch
      }
      const promise = origFetch(input, init);
      if (reqUrl && reqUrl.includes('/api/timedtext') && promise && typeof promise.then === 'function') {
        promise
          .then((res) => {
            if (!res || !res.ok || typeof res.clone !== 'function') return;
            return res
              .clone()
              .text()
              .then((txt) => recordTimedTextBody(reqUrl, txt))
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };

    const origXhrOpen = XMLHttpRequest.prototype.open;
    const origXhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function ytpXhrOpen(method, url) {
      try {
        const urlStr = String(url || '');
        this.__ytpTimedTextUrl = urlStr.includes('/api/timedtext') ? urlStr : '';
        if (this.__ytpTimedTextUrl) {
          recordTimedTextUrl(this.__ytpTimedTextUrl);
        }
      } catch {
        // Never disrupt host XHR
      }
      return origXhrOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function ytpXhrSend() {
      try {
        if (this.__ytpTimedTextUrl && !this.__ytpTimedTextHooked) {
          this.__ytpTimedTextHooked = true;
          const capturedUrl = this.__ytpTimedTextUrl;
          this.addEventListener('load', () => {
            try {
              if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
                recordTimedTextBody(capturedUrl, this.responseText);
              }
            } catch {
              // Ignore non-text responseType
            }
          });
        }
      } catch {
        // Never disrupt host XHR
      }
      return origXhrSend.apply(this, arguments);
    };
  } catch {
    // Ignore if fetch/XHR cannot be wrapped
  }

  scanPerformanceTimedTextResources();

  function pollRouteAudioAndAdState() {
    const routeKey = `${location.pathname}${location.search}`;
    const videoId = extractYouTubeVideoId(routeKey);

    if (routeKey !== lastRouteKey) {
      lastRouteKey = routeKey;
      lastAudioSig = '';
      lastAdShowing = isAdShowingNow();
      postToIsolated(SUBTITLE_CHANNEL, {
        type: 'route-changed',
        videoId,
        adShowing: lastAdShowing,
      });
    }

    if (!videoId) return;

    const adNow = isAdShowingNow();
    if (adNow !== lastAdShowing) {
      lastAdShowing = adNow;
      postToIsolated(PLAYER_CHANNEL, {
        type: 'ad-state',
        videoId,
        adShowing: adNow,
      });
      postToIsolated(SUBTITLE_CHANNEL, {
        type: 'ad-state',
        videoId,
        adShowing: adNow,
      });
    }

    const resp = getFreshPlayerResponse(videoId);
    const audioTrack = readActiveAudioTrack(resp);
    if (audioTrack) {
      const sig = `${videoId}|${audioTrack.language}|${audioTrack.label}`;
      if (sig !== lastAudioSig) {
        lastAudioSig = sig;
        postToIsolated(SUBTITLE_CHANNEL, {
          type: 'audio-track',
          videoId,
          audioTrack,
        });
      }
    }
  }

  function emitPlayerTimeState({ force = false } = {}) {
    const videoId = extractYouTubeVideoId();
    if (!videoId) return;
    const player = getMoviePlayer();
    const video = findActiveVideo();
    let playerTime = null;
    let playerState = null;
    if (player && typeof player.getCurrentTime === 'function') {
      try {
        const t = Number(player.getCurrentTime());
        if (Number.isFinite(t) && t >= 0) playerTime = t;
      } catch {
        // Ignore
      }
    }
    if (player && typeof player.getPlayerState === 'function') {
      try {
        const st = Number(player.getPlayerState());
        if (Number.isFinite(st)) playerState = st;
      } catch {
        // Ignore
      }
    }
    const videoTime =
      video && Number.isFinite(video.currentTime) ? video.currentTime : null;
    const playbackRate =
      video && Number.isFinite(video.playbackRate) && video.playbackRate > 0
        ? video.playbackRate
        : 1;
    const adShowing = isAdShowingNow();
    const sig = `${videoId}|${playerState}|${playerTime !== null ? playerTime.toFixed(2) : ''}|${videoTime !== null ? videoTime.toFixed(2) : ''}|${playbackRate}|${adShowing ? 1 : 0}`;
    if (!force && sig === lastTimeSig) return;
    lastTimeSig = sig;
    postToIsolated(PLAYER_CHANNEL, {
      type: 'time-state',
      videoId,
      playerTime,
      videoTime,
      playerState,
      playbackRate,
      adShowing,
    });
  }

  for (const ev of ['play', 'playing', 'pause', 'seeked', 'loadedmetadata']) {
    document.addEventListener(
      ev,
      (e) => {
        if (e && e.target && e.target.tagName === 'VIDEO') {
          emitPlayerTimeState({ force: true });
        }
      },
      true
    );
  }

  window.addEventListener('yt-navigate-finish', pollRouteAudioAndAdState);
  window.addEventListener('yt-page-data-updated', pollRouteAudioAndAdState);
  window.addEventListener('popstate', pollRouteAudioAndAdState);
  setInterval(pollRouteAudioAndAdState, POLL_INTERVAL_MS);
  setInterval(() => emitPlayerTimeState(), 400);

  async function waitForTracks(expectedVideoId) {
    const deadline = Date.now() + TRACKS_WAIT_TIMEOUT_MS;
    while (Date.now() <= deadline) {
      const resp = getFreshPlayerResponse(expectedVideoId);
      if (resp) {
        const tracks = normalizeCaptionTracks(resp, expectedVideoId);
        return {
          ok: true,
          videoId: expectedVideoId,
          tracks,
          audioTrack: readActiveAudioTrack(resp),
          adShowing: isAdShowingNow(),
        };
      }
      await sleep(TRACKS_WAIT_POLL_MS);
    }

    // Final fallback check using captured /api/timedtext URLs
    const fallbackTracks = normalizeCaptionTracks(null, expectedVideoId);
    return {
      ok: fallbackTracks.length > 0,
      videoId: expectedVideoId,
      tracks: fallbackTracks,
      audioTrack: readActiveAudioTrack(null),
      adShowing: isAdShowingNow(),
      error: fallbackTracks.length > 0 ? '' : 'player-response-unavailable',
    };
  }

  function buildTimedTextFetchUrl(baseUrl, { pot = '', fmt = 'json3' } = {}) {
    try {
      const u = new URL(baseUrl, location.origin);
      if (fmt) u.searchParams.set('fmt', fmt);
      if (pot && !u.searchParams.get('pot')) {
        u.searchParams.set('pot', pot);
      }
      return u.href;
    } catch {
      return baseUrl;
    }
  }

  async function rawFetchText(url) {
    if (!origFetchFn || !url) return '';
    try {
      const res = await origFetchFn(url, { credentials: 'include' });
      if (!res || !res.ok) return '';
      const txt = await res.text();
      return typeof txt === 'string' ? txt.trim() : '';
    } catch {
      return '';
    }
  }

  function findCapturedTrackBody(videoId, bcp47, isAutoGenerated) {
    const byVideo = observedTimedTextBodies.get(videoId);
    if (!byVideo || byVideo.size === 0) return '';
    const langLower = String(bcp47 || '').toLowerCase();
    const baseLang = langLower.split('-')[0];
    const wantKind = isAutoGenerated ? 'asr' : '';

    const exact = byVideo.get(`${langLower}|${wantKind}|`);
    if (exact && exact.body) return exact.body;

    for (const item of byVideo.values()) {
      if (!item || !item.body || item.tlang) continue;
      const itemBase = String(item.lang || '').toLowerCase().split('-')[0];
      if (itemBase === baseLang && (item.kind === 'asr') === Boolean(isAutoGenerated)) {
        return item.body;
      }
    }
    return '';
  }

  function waitForPotOrBody(videoId, timeoutMs = 2600) {
    return new Promise((resolve) => {
      if (lastPotByVideo.has(videoId) || (observedTimedTextBodies.get(videoId)?.size || 0) > 0) {
        resolve(true);
        return;
      }
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingTimedTextWaiters.delete(onNotify);
        resolve(ok);
      };
      const onNotify = (vid) => {
        if (vid === videoId) finish(true);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      pendingTimedTextWaiters.add(onNotify);
    });
  }

  async function bootstrapYouTubePot(videoId, track) {
    if (bootstrapInFlightByVideo.has(videoId)) {
      return bootstrapInFlightByVideo.get(videoId);
    }

    const run = (async () => {
      scanPerformanceTimedTextResources();
      if (lastPotByVideo.has(videoId)) return true;

      const player = getMoviePlayer();
      if (!player) return false;

      let prevTrack = null;
      try {
        if (typeof player.getOption === 'function') {
          prevTrack = player.getOption('captions', 'track');
        }
      } catch {
        prevTrack = null;
      }
      const prevHadTrack = Boolean(prevTrack && prevTrack.languageCode);

      const waitPromise = waitForPotOrBody(videoId, 3500);
      const targetTrack = {
        languageCode: track?.bcp47 || 'en',
        ...(track?.vssId ? { vssId: track.vssId } : {}),
        ...(track?.kind ? { kind: track.kind } : {}),
      };

      const applyTargetTrack = () => {
        try {
          if (typeof player.loadModule === 'function') {
            player.loadModule('captions');
          }
          if (typeof player.setOption === 'function') {
            player.setOption('captions', 'track', targetTrack);
            player.setOption('captions', 'reload', true);
          }
        } catch {
          // Ignore player option errors
        }
      };

      const hasCaptured = () =>
        lastPotByVideo.has(videoId) || (observedTimedTextBodies.get(videoId)?.size || 0) > 0;

      applyTargetTrack();

      // Captions module loads asynchronously right after page refresh (F5): retry setOption at 300ms
      const hit1 = await Promise.race([waitPromise, sleep(300).then(() => 'timeout')]);
      if (hit1 === 'timeout') {
        scanPerformanceTimedTextResources();
        if (!hasCaptured()) {
          applyTargetTrack();
        }
      }

      // If still nothing at 750ms, nudge YouTube to issue a fresh signed /api/timedtext fetch
      // (also cycle off -> on when CC was already ON before refresh, since reload alone can no-op)
      if (!hasCaptured()) {
        const hit2 = await Promise.race([waitPromise, sleep(450).then(() => 'timeout')]);
        if (hit2 === 'timeout') {
          scanPerformanceTimedTextResources();
          if (!hasCaptured()) {
            try {
              if (prevHadTrack) {
                if (typeof player.setOption === 'function') {
                  player.setOption('captions', 'track', {});
                }
                await sleep(80);
                applyTargetTrack();
              } else {
                if (typeof player.toggleSubtitles === 'function') {
                  player.toggleSubtitles();
                }
                applyTargetTrack();
              }
            } catch {
              // Ignore
            }
          }
        }
      }

      const gotIt = hasCaptured() ? true : await waitPromise;
      scanPerformanceTimedTextResources();

      // Turn YouTube's internal caption renderer back off if it was originally off (native CSS is already hidden)
      if (!prevHadTrack) {
        await sleep(60);
        try {
          if (typeof player.setOption === 'function') {
            player.setOption('captions', 'track', {});
          }
        } catch {
          // Ignore
        }
      }

      return gotIt || hasCaptured();
    })().finally(() => {
      bootstrapInFlightByVideo.delete(videoId);
    });

    bootstrapInFlightByVideo.set(videoId, run);
    return run;
  }

  async function handleFetchTrack(msg) {
    const { requestId, videoId, track } = msg;
    const targetVideoId = String(videoId || extractYouTubeVideoId() || '').trim();
    const reply = (body) => {
      postToIsolated(SUBTITLE_CHANNEL, {
        type: 'track-body',
        requestId,
        videoId: targetVideoId,
        trackId: track?.id || '',
        ok: Boolean(body),
        body: body || '',
      });
    };

    if (!targetVideoId || !track || !track.url) {
      reply('');
      return;
    }

    scanPerformanceTimedTextResources();

    // 1) Already captured by passive fetch/XHR hook
    let body = findCapturedTrackBody(targetVideoId, track.bcp47, track.isAutoGenerated);
    if (body) {
      reply(body);
      return;
    }

    // 2) Try fetching with any already-known POT token for this video
    let pot = lastPotByVideo.get(targetVideoId) || '';
    if (pot) {
      body =
        (await rawFetchText(buildTimedTextFetchUrl(track.url, { pot, fmt: 'json3' }))) ||
        (await rawFetchText(buildTimedTextFetchUrl(track.url, { pot, fmt: '' })));
      if (body) {
        reply(body);
        return;
      }
    }

    // 3) Silent native player captions bootstrap to trigger YouTube's own POT-signed /api/timedtext
    await bootstrapYouTubePot(targetVideoId, track);

    body = findCapturedTrackBody(targetVideoId, track.bcp47, track.isAutoGenerated);
    if (body) {
      reply(body);
      return;
    }

    pot = lastPotByVideo.get(targetVideoId) || '';
    const observedMap = observedTimedTextUrls.get(targetVideoId);
    const observedEntry = observedMap
      ? observedMap.get(`${String(track.bcp47 || '').toLowerCase()}|${track.isAutoGenerated ? 'asr' : ''}`)
      : null;
    const bestUrl = observedEntry?.url || track.url;

    body =
      (await rawFetchText(buildTimedTextFetchUrl(bestUrl, { pot, fmt: 'json3' }))) ||
      (await rawFetchText(buildTimedTextFetchUrl(bestUrl, { pot, fmt: '' })));

    reply(body);
  }

  async function handleSubtitleMessage(msg) {
    if (msg.type === 'fetch-track') {
      await handleFetchTrack(msg);
      return;
    }
    if (msg.type !== 'get-tracks') return;
    const { requestId, expectedVideoId } = msg;
    const targetVideoId = expectedVideoId || extractYouTubeVideoId();
    if (!targetVideoId) {
      postToIsolated(SUBTITLE_CHANNEL, {
        type: 'tracks-data',
        requestId,
        ok: false,
        videoId: '',
        tracks: [],
        audioTrack: null,
        adShowing: false,
        error: 'not-playback-route',
      });
      return;
    }

    const result = await waitForTracks(targetVideoId);
    if (result.audioTrack) {
      lastAudioSig = `${targetVideoId}|${result.audioTrack.language}|${result.audioTrack.label}`;
    }
    if (typeof result.adShowing === 'boolean') {
      lastAdShowing = result.adShowing;
    }
    postToIsolated(SUBTITLE_CHANNEL, {
      type: 'tracks-data',
      requestId,
      ...result,
    });
  }

  async function handlePlayerMessage(msg) {
    if (msg.type === 'query-ready') {
      const videoId = extractYouTubeVideoId();
      const player = getMoviePlayer();
      postToIsolated(PLAYER_CHANNEL, {
        type: 'ready',
        requestId: msg.requestId,
        enabled: Boolean(player || findActiveVideo()),
        videoId,
        adShowing: isAdShowingNow(),
      });
      emitPlayerTimeState({ force: true });
      return;
    }

    if (msg.type !== 'command') return;
    const { requestId, command } = msg;
    const reply = (ok, extra = {}) => {
      postToIsolated(PLAYER_CHANNEL, {
        type: 'command-result',
        requestId,
        command,
        ok,
        ...extra,
      });
    };

    const player = getMoviePlayer();
    const video = findActiveVideo();

    try {
      if (command === 'seek') {
        const timeSec = Number(msg.time);
        if (!Number.isFinite(timeSec) || timeSec < 0) {
          reply(false, { error: 'invalid-time' });
          return;
        }
        const duration =
          video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
        const target = duration !== null ? Math.min(timeSec, Math.max(0, duration - 0.05)) : timeSec;

        if (player && typeof player.seekTo === 'function') {
          player.seekTo(target, true);
        } else if (video) {
          video.currentTime = target;
        } else {
          reply(false, { error: 'seek-unavailable' });
          return;
        }

        if (msg.resume === true) {
          if (player && typeof player.playVideo === 'function') {
            player.playVideo();
          } else if (video && typeof video.play === 'function') {
            await Promise.resolve(video.play()).catch(() => {});
          }
        } else if (msg.resume === false) {
          if (player && typeof player.pauseVideo === 'function') {
            player.pauseVideo();
          } else if (video && typeof video.pause === 'function') {
            video.pause();
          }
        }

        reply(true, { targetTime: target });
      } else if (command === 'pause') {
        if (player && typeof player.pauseVideo === 'function') {
          player.pauseVideo();
          reply(true);
        } else if (video && typeof video.pause === 'function') {
          video.pause();
          reply(true, { fallback: 'video' });
        } else {
          reply(false, { error: 'pause-unavailable' });
        }
      } else if (command === 'resume') {
        if (player && typeof player.playVideo === 'function') {
          player.playVideo();
          reply(true);
        } else if (video && typeof video.play === 'function') {
          await Promise.resolve(video.play());
          reply(true, { fallback: 'video' });
        } else {
          reply(false, { error: 'resume-unavailable' });
        }
      } else {
        reply(false, { error: 'unknown-command' });
      }
    } catch (err) {
      reply(false, { error: String(err && err.message ? err.message : err) });
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin !== location.origin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.direction !== 'to-main') return;

    if (msg.channel === SUBTITLE_CHANNEL) {
      handleSubtitleMessage(msg);
    } else if (msg.channel === PLAYER_CHANNEL) {
      handlePlayerMessage(msg);
    }
  });

  // Notify isolated world immediately if injected dynamically after page load
  pollRouteAudioAndAdState();
})();
