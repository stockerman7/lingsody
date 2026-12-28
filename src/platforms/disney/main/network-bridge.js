(() => {
  'use strict';

  if (window.__DLP_NETWORK_BRIDGE_INSTALLED__) return;
  window.__DLP_NETWORK_BRIDGE_INSTALLED__ = true;

  const CHANNEL = 'dlp:network-bridge';
  const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
  const MAX_KNOWN_URLS = 10_000;
  const MAX_SAVED_ROUTE_SNAPSHOTS = 5;
  const FETCH_TIMEOUT_MS = 12_000;
  const FIRST_PLAYBACK_WINDOW_MS = 15_000;
  const PLAYBACK_PATH_RE = /(?:^|\/)(?:play|watch)(?:\/|$)/i;
  const TARGET_EXT_RE = /\.(?:m3u8|vtt|srt)(?:$|[?#])/i;
  const TARGET_CT_RE = /(?:mpegurl|text\/vtt|application\/x-subrip)/i;
  const SRT_TIMECODE_RE = /\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}/;
  const SUBTITLE_MEDIA_RE = /^#EXT-X-MEDIA:.*TYPE=SUBTITLES/i;
  const AUDIO_MEDIA_RE = /^#EXT-X-MEDIA:.*TYPE=AUDIO/i;

  const origFetch = window.fetch.bind(window);
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;

  let currentPathname = location.pathname;
  let generation = 1;
  let firstPlaybackFromGen = null;
  let firstPlaybackDeadline = 0;

  const known = new Set();
  const knownSubtitlePlaylists = new Set();
  const knownAudioPlaylists = new Map(); // absUrl -> { language, label, isDefault }
  let activeAudioTrack = null; // { language, label, source }
  const cache = {
    masters: new Map(),
    playlists: new Map(),
    segments: new Map(),
  };
  // Preserves recent playback-route subtitle caches across Disney+ Mini-Player (PiP) round-trips
  const savedRouteSnapshots = new Map();

  function parseHlsAttr(line, attrName) {
    const quoted = line.match(new RegExp(`${attrName}="([^"]*)"`, 'i'));
    if (quoted && quoted[1] !== undefined) return quoted[1].trim();
    const bare = line.match(new RegExp(`${attrName}=([^,\\s]+)`, 'i'));
    return bare && bare[1] ? bare[1].trim() : '';
  }

  function emitAudioTrackIfChanged(track, source = 'hls-playlist') {
    if (!track || typeof track !== 'object') return;
    const language = String(track.language || '').trim().toLowerCase();
    const label = String(track.label || '').trim();
    if (!language && !label) return;
    // Never downgrade a confirmed live playlist request back to a master DEFAULT hint
    if (source === 'hls-default' && activeAudioTrack && activeAudioTrack.source === 'hls-playlist') {
      return;
    }
    if (
      activeAudioTrack &&
      activeAudioTrack.language === language &&
      activeAudioTrack.label === label &&
      activeAudioTrack.source === source
    ) {
      return;
    }
    activeAudioTrack = { language, label, source };
    postToIsolated({
      type: 'audio-track',
      audioTrack: { ...activeAudioTrack },
    });
  }

  function checkAudioPlaylistHit(url) {
    if (!url || knownAudioPlaylists.size === 0) return;
    const hit = knownAudioPlaylists.get(url);
    if (hit) {
      emitAudioTrackIfChanged(hit, 'hls-playlist');
    }
  }

  function saveRouteSnapshot(pathname) {
    const key = routeCacheKey(pathname);
    if (!key || cache.masters.size === 0) return;
    if (savedRouteSnapshots.has(key)) {
      savedRouteSnapshots.delete(key);
    }
    savedRouteSnapshots.set(key, {
      known: new Set(known),
      knownSubtitlePlaylists: new Set(knownSubtitlePlaylists),
      knownAudioPlaylists: new Map(knownAudioPlaylists),
      activeAudioTrack: activeAudioTrack ? { ...activeAudioTrack } : null,
      masters: new Map(cache.masters),
      playlists: new Map(cache.playlists),
      segments: new Map(cache.segments),
      savedAt: Date.now(),
    });
    while (savedRouteSnapshots.size > MAX_SAVED_ROUTE_SNAPSHOTS) {
      const oldestKey = savedRouteSnapshots.keys().next().value;
      savedRouteSnapshots.delete(oldestKey);
    }
  }

  function restoreRouteSnapshot(pathname) {
    const key = routeCacheKey(pathname);
    const snap = savedRouteSnapshots.get(key);
    if (!snap || snap.masters.size === 0) return false;
    // Refresh LRU recency
    savedRouteSnapshots.delete(key);
    savedRouteSnapshots.set(key, snap);

    for (const u of snap.known) known.add(u);
    for (const u of snap.knownSubtitlePlaylists) knownSubtitlePlaylists.add(u);
    if (snap.knownAudioPlaylists) {
      for (const [k, v] of snap.knownAudioPlaylists) knownAudioPlaylists.set(k, v);
    }
    if (snap.activeAudioTrack) {
      activeAudioTrack = { ...snap.activeAudioTrack };
    }
    for (const [k, v] of snap.masters) cache.masters.set(k, v);
    for (const [k, v] of snap.playlists) cache.playlists.set(k, v);
    for (const [k, v] of snap.segments) cache.segments.set(k, v);
    return true;
  }

  function replayCacheToIsolated() {
    // Replay playlists & segments BEFORE masters so adapter._downloadSlot gets instant cache hits
    for (const record of cache.playlists.values()) {
      postToIsolated({ type: 'capture', ...record, replayed: true });
    }
    for (const record of cache.segments.values()) {
      postToIsolated({ type: 'capture', ...record, replayed: true });
    }
    for (const record of cache.masters.values()) {
      postToIsolated({ type: 'capture', ...record, replayed: true });
    }
    if (activeAudioTrack) {
      postToIsolated({
        type: 'audio-track',
        audioTrack: { ...activeAudioTrack },
        replayed: true,
      });
    }
  }

  function isPlaybackPath(pathname) {
    return PLAYBACK_PATH_RE.test(String(pathname || ''));
  }

  function routeCacheKey(pathname) {
    const m = String(pathname || '').match(/(?:^|\/)(?:play|watch)\/([^/?#]+)/i);
    return m && m[1] ? m[1] : String(pathname || '');
  }

  function isHttpsUrl(url) {
    return typeof url === 'string' && url.startsWith('https://');
  }

  function toAbsoluteUrl(ref, baseUrl) {
    if (!ref || typeof ref !== 'string') return null;
    try {
      const resolved = new URL(ref.trim(), baseUrl).href;
      return isHttpsUrl(resolved) ? resolved : null;
    } catch {
      return null;
    }
  }

  function addKnownUrl(url, isSubtitlePlaylist = false) {
    if (!isHttpsUrl(url)) return false;
    if (known.size >= MAX_KNOWN_URLS && !known.has(url)) return false;
    known.add(url);
    if (isSubtitlePlaylist) {
      knownSubtitlePlaylists.add(url);
    }
    return true;
  }

  function stripBomAndTrimStart(text) {
    if (typeof text !== 'string') return '';
    return text.replace(/^\uFEFF/, '').trimStart();
  }

  function classifyPayload(text, url) {
    if (typeof text !== 'string' || text.length === 0) return null;
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;

    const head = stripBomAndTrimStart(text);
    if (head.startsWith('#EXTM3U')) {
      const hasSubtitleMedia = /^#EXT-X-MEDIA:[^\r\n]*TYPE=SUBTITLES/im.test(text);
      if (hasSubtitleMedia) return 'master';
      if (/^#EXTINF:/im.test(text)) {
        // Accept subtitle playlists (discovered via master OR explicitly subtitle-like)
        if (
          knownSubtitlePlaylists.has(url) ||
          known.has(url) ||
          /\.(?:vtt|srt)(?:$|[?#\r\n])/im.test(text) ||
          /sub|caption|ttml|vtt/i.test(url)
        ) {
          return 'playlist';
        }
        return null;
      }
      return null;
    }
    if (head.startsWith('WEBVTT')) return 'segment';
    if (SRT_TIMECODE_RE.test(head.slice(0, 2048))) return 'segment';
    return null;
  }

  function normalizeAndWhitelistManifest(kind, text, baseUrl) {
    const lines = text.split(/\r?\n/);
    const outLines = new Array(lines.length);

    if (kind === 'master') {
      let defaultAudio = null;
      for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (SUBTITLE_MEDIA_RE.test(line)) {
          line = line.replace(/URI="([^"]+)"/i, (match, rawUri) => {
            const abs = toAbsoluteUrl(rawUri, baseUrl);
            if (!abs) return match;
            addKnownUrl(abs, true);
            return `URI="${abs}"`;
          });
        } else if (AUDIO_MEDIA_RE.test(line)) {
          const lang = parseHlsAttr(line, 'LANGUAGE').toLowerCase();
          const label = parseHlsAttr(line, 'NAME') || lang;
          const isDefault = parseHlsAttr(line, 'DEFAULT').toUpperCase() === 'YES';
          const uriMatch = line.match(/URI="([^"]+)"/i);
          if (uriMatch && uriMatch[1]) {
            const abs = toAbsoluteUrl(uriMatch[1], baseUrl);
            if (abs && (lang || label)) {
              knownAudioPlaylists.set(abs, { language: lang, label, isDefault });
            }
          }
          if (isDefault && !defaultAudio && (lang || label)) {
            defaultAudio = { language: lang, label, isDefault: true };
          }
        }
        outLines[i] = line;
      }
      if (defaultAudio) {
        emitAudioTrackIfChanged(defaultAudio, 'hls-default');
      }
      return outLines.join('\n');
    }

    if (kind === 'playlist') {
      for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        const trimmed = line.trim();
        if (!trimmed) {
          outLines[i] = line;
          continue;
        }
        if (trimmed.startsWith('#')) {
          if (/^#EXT-X-MAP:/i.test(trimmed)) {
            line = line.replace(/URI="([^"]+)"/i, (match, rawUri) => {
              const abs = toAbsoluteUrl(rawUri, baseUrl);
              if (!abs) return match;
              addKnownUrl(abs, false);
              return `URI="${abs}"`;
            });
          }
          outLines[i] = line;
          continue;
        }
        const abs = toAbsoluteUrl(trimmed, baseUrl);
        if (abs) {
          addKnownUrl(abs, false);
          outLines[i] = abs;
        } else {
          outLines[i] = line;
        }
      }
      return outLines.join('\n');
    }

    return text;
  }

  function postToIsolated(payload) {
    window.postMessage(
      {
        channel: CHANNEL,
        direction: 'to-isolated',
        pathname: currentPathname,
        generation,
        ...payload,
      },
      location.origin
    );
  }

  function resetStateIfRouteChanged() {
    const nextPathname = location.pathname;
    if (nextPathname === currentPathname) return;

    const prevPathname = currentPathname;
    const wasPlayback = isPlaybackPath(prevPathname);
    const nowPlayback = isPlaybackPath(nextPathname);
    const prevGeneration = generation;

    // Preserve playback route cache before clearing so returning from Disney+ Mini-Player restores instantly
    if (wasPlayback && cache.masters.size > 0) {
      saveRouteSnapshot(prevPathname);
    }

    currentPathname = nextPathname;
    generation += 1;
    known.clear();
    knownSubtitlePlaylists.clear();
    knownAudioPlaylists.clear();
    activeAudioTrack = null;
    cache.masters.clear();
    cache.playlists.clear();
    cache.segments.clear();

    if (!wasPlayback && nowPlayback) {
      firstPlaybackFromGen = prevGeneration;
      firstPlaybackDeadline = Date.now() + FIRST_PLAYBACK_WINDOW_MS;
    } else {
      firstPlaybackFromGen = null;
      firstPlaybackDeadline = 0;
    }

    postToIsolated({
      type: 'reset',
      previousPathname: wasPlayback ? 'playback' : 'non-playback',
      isPlayback: nowPlayback,
    });

    // If returning to a recently played route (e.g. expanding Disney+ Mini-Player back to full view),
    // restore cached subtitle manifests/segments immediately without waiting for network re-fetches.
    if (nowPlayback && restoreRouteSnapshot(nextPathname)) {
      replayCacheToIsolated();
    }
  }

  function handleCapturedText(url, text, contentType, startedGen, startedPathname) {
    resetStateIfRouteChanged();

    const matchesFilter =
      TARGET_EXT_RE.test(url) ||
      TARGET_CT_RE.test(contentType || '') ||
      known.has(url);
    if (!matchesFilter) return;

    const kind = classifyPayload(text, url);
    if (!kind) return;

    let adoptedFirstPlaybackEntry = false;
    if (startedGen !== generation) {
      const canAdoptMaster =
        kind === 'master' &&
        firstPlaybackFromGen !== null &&
        startedGen === firstPlaybackFromGen &&
        !isPlaybackPath(startedPathname) &&
        isPlaybackPath(currentPathname) &&
        Date.now() <= firstPlaybackDeadline;

      if (!canAdoptMaster) {
        return;
      }
      adoptedFirstPlaybackEntry = true;
    }

    const normalizedText =
      kind === 'master' || kind === 'playlist'
        ? normalizeAndWhitelistManifest(kind, text, url)
        : text;

    const record = {
      kind,
      url,
      text: normalizedText,
      firstPlaybackEntry: adoptedFirstPlaybackEntry,
      capturedAt: Date.now(),
    };

    if (kind === 'master') {
      cache.masters.set(url, record);
    } else if (kind === 'playlist') {
      cache.playlists.set(url, record);
    } else {
      cache.segments.set(url, record);
    }

    postToIsolated({
      type: 'capture',
      ...record,
    });
  }

  function shouldInspectRequest(url, contentType) {
    return (
      TARGET_EXT_RE.test(url) ||
      TARGET_CT_RE.test(contentType || '') ||
      known.has(url)
    );
  }

  async function inspectFetchPromise(promise, absReqUrl, startedGen, startedPathname) {
    try {
      const response = await promise;
      if (!response || !response.ok) return;
      const finalUrl = response.url || absReqUrl;
      const contentType = response.headers ? response.headers.get('content-type') || '' : '';
      if (!shouldInspectRequest(finalUrl, contentType)) return;

      const clHeader = response.headers ? response.headers.get('content-length') : null;
      if (clHeader && Number(clHeader) > MAX_BODY_BYTES) return;

      const cloned = response.clone();
      const text = await cloned.text();
      handleCapturedText(finalUrl, text, contentType, startedGen, startedPathname);
    } catch {
      // Never affect original fetch lifecycle
    }
  }

  // Non-destructive window.fetch hook
  window.fetch = function dlpFetch(input, init) {
    resetStateIfRouteChanged();
    const startedGen = generation;
    const startedPathname = currentPathname;
    const reqUrl =
      typeof input === 'string'
        ? input
        : input && typeof input.url === 'string'
          ? input.url
          : '';
    const absReqUrl = toAbsoluteUrl(reqUrl, location.href) || reqUrl;
    checkAudioPlaylistHit(absReqUrl);

    const promise = origFetch(input, init);
    inspectFetchPromise(promise, absReqUrl, startedGen, startedPathname);
    return promise;
  };

  // Non-destructive XMLHttpRequest hook
  const xhrMeta = new WeakMap();

  XMLHttpRequest.prototype.open = function dlpXhrOpen(method, url) {
    resetStateIfRouteChanged();
    const absUrl = toAbsoluteUrl(String(url || ''), location.href) || String(url || '');
    checkAudioPlaylistHit(absUrl);
    xhrMeta.set(this, {
      url: absUrl,
      startedGen: generation,
      startedPathname: currentPathname,
    });
    return origXhrOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function dlpXhrSend() {
    const meta = xhrMeta.get(this);
    if (meta) {
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            const finalUrl = this.responseURL || meta.url;
            const contentType = this.getResponseHeader('content-type') || '';
            if (!shouldInspectRequest(finalUrl, contentType)) return;

            if (this.responseType && this.responseType !== 'text') return;
            const text = this.responseText;
            if (typeof text !== 'string' || text.length === 0) return;
            handleCapturedText(
              finalUrl,
              text,
              contentType,
              meta.startedGen,
              meta.startedPathname
            );
          } catch {
            // Ignore unreadable XHR responses
          }
        },
        { once: true }
      );
    }
    return origXhrSend.apply(this, arguments);
  };

  // Hook SPA navigation
  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;

  history.pushState = function dlpPushState() {
    const res = origPushState.apply(this, arguments);
    resetStateIfRouteChanged();
    return res;
  };

  history.replaceState = function dlpReplaceState() {
    const res = origReplaceState.apply(this, arguments);
    resetStateIfRouteChanged();
    return res;
  };

  window.addEventListener('popstate', resetStateIfRouteChanged);
  setInterval(resetStateIfRouteChanged, 500);

  // On-demand whitelisted fetch
  async function handleOnDemandFetch(msg) {
    const { requestId, url, generation: reqGen } = msg;
    const reply = (payload) => {
      postToIsolated({
        type: 'fetch-result',
        requestId,
        url,
        ...payload,
      });
    };

    if (typeof reqGen === 'number' && reqGen !== generation) {
      reply({ ok: false, error: 'stale-generation' });
      return;
    }

    if (!isHttpsUrl(url) || !known.has(url)) {
      reply({ ok: false, error: 'url-not-whitelisted' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const startedGen = generation;

    try {
      const response = await origFetch(url, { signal: controller.signal });
      clearTimeout(timer);

      if (startedGen !== generation) {
        reply({ ok: false, error: 'stale-generation' });
        return;
      }

      if (!response.ok) {
        reply({ ok: false, error: `http-${response.status}` });
        return;
      }

      const clHeader = response.headers ? response.headers.get('content-length') : null;
      if (clHeader && Number(clHeader) > MAX_BODY_BYTES) {
        reply({ ok: false, error: 'body-too-large' });
        return;
      }

      const text = await response.text();
      if (startedGen !== generation) {
        reply({ ok: false, error: 'stale-generation' });
        return;
      }

      if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
        reply({ ok: false, error: 'body-too-large' });
        return;
      }

      const kind = classifyPayload(text, url);
      if (!kind) {
        reply({ ok: false, error: 'invalid-signature' });
        return;
      }

      const normalizedText =
        kind === 'master' || kind === 'playlist'
          ? normalizeAndWhitelistManifest(kind, text, url)
          : text;

      const record = {
        kind,
        url,
        text: normalizedText,
        firstPlaybackEntry: false,
        capturedAt: Date.now(),
      };

      if (kind === 'master') cache.masters.set(url, record);
      else if (kind === 'playlist') cache.playlists.set(url, record);
      else cache.segments.set(url, record);

      reply({
        ok: true,
        kind,
        text: normalizedText,
      });
    } catch (err) {
      clearTimeout(timer);
      const isAbort = err && err.name === 'AbortError';
      reply({
        ok: false,
        error: isAbort ? 'timeout' : String(err && err.message ? err.message : err),
      });
    }
  }

  function handleSync() {
    resetStateIfRouteChanged();
    replayCacheToIsolated();
    postToIsolated({
      type: 'sync-complete',
      counts: {
        masters: cache.masters.size,
        playlists: cache.playlists.size,
        segments: cache.segments.size,
      },
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin !== location.origin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.channel !== CHANNEL || msg.direction !== 'to-main') return;
    resetStateIfRouteChanged();
    if (msg.pathname !== currentPathname) return;

    if (msg.type === 'sync') {
      handleSync();
    } else if (msg.type === 'fetch') {
      handleOnDemandFetch(msg);
    }
  });
})();
