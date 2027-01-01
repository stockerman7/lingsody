// YouTube subtitle adapter (ISOLATED World).
// Conforms strictly to REQUIRED_ADAPTER_METHODS in src/platforms/contract.js:
// - Consumes fresh captionTracks, audioTrack, and adShowing from MAIN World youtube-bridge
// - Prioritizes manual captions over auto-generated ASR captions (`[Auto]`)
// - Fetches fmt=json3 (with XML fallback) on demand with generation + videoId stale guards
// - Suppresses native YouTube captions via CSP-safe <style> textContent

import { parseYouTubeSubtitle } from './parser.js';

const SUBTITLE_CHANNEL = 'ytp:subtitle-bridge';
const NATIVE_SUPPRESS_STYLE_ID = 'lingsody-yt-native-suppress';
const EMPTY_TRACKS_RETRY_DELAYS_MS = [600, 1400, 2800];
const SLOT_RETRY_DELAYS_MS = [1200, 2800, 5000];

function fnv1a(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function extractYouTubeVideoId(routeStr) {
  const raw = String(routeStr || '').trim();
  if (!raw || /^\/shorts(?:\/|$)/i.test(raw)) return '';
  const vMatch = raw.match(/[?&]v=([^&#]+)/i);
  if (vMatch && vMatch[1]) {
    try {
      return decodeURIComponent(vMatch[1]).trim();
    } catch {
      return vMatch[1].trim();
    }
  }
  const liveMatch = raw.match(/^\/live\/([^/?#]+)/i);
  return liveMatch && liveMatch[1] ? liveMatch[1].trim() : '';
}

function buildJson3Url(baseUrl) {
  try {
    const u = new URL(baseUrl);
    u.searchParams.set('fmt', 'json3');
    return u.href;
  } catch {
    return baseUrl.includes('?') ? `${baseUrl}&fmt=json3` : `${baseUrl}?fmt=json3`;
  }
}

export class YouTubeSubtitleAdapter {
  constructor(options = {}) {
    this._clock = options.clock || null;
    this._unsubVideo = null;
    this._win = options.windowRef || (typeof window !== 'undefined' ? window : null);
    this._doc = options.documentRef || (typeof document !== 'undefined' ? document : null);
    this._fetch = options.fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this._getPathname =
      options.getPathname ||
      (() =>
        this._win && this._win.location
          ? `${this._win.location.pathname}${this._win.location.search || ''}`
          : '');
    this._getOrigin =
      options.getOrigin || (() => (this._win && this._win.location ? this._win.location.origin : ''));
    this._postMessage =
      options.postMessage ||
      ((msg) => {
        if (this._win && typeof this._win.postMessage === 'function') {
          this._win.postMessage(msg, this._getOrigin());
        }
      });
    this._log = options.log || (() => {});

    this._generation = 1;
    this._requestSeq = 0;
    this._pendingBridgeRequests = new Map();
    this._pendingTrackFetches = new Map();
    this._activeFetchControllers = new Map();
    this._retryTimers = [];
    this._slotRetryTimers = { primary: null, secondary: null };
    this._slotRetryCounts = { primary: 0, secondary: 0 };
    this._emptyRetryCount = 0;
    this._lastSyncedVideoId = '';

    this._tracks = [];
    this._trackById = new Map();
    this._audioTrack = null;
    this._adShowing = false;
    this._subtitleTextCache = new Map(); // `${trackId}|${reflow ? 1 : 0}` -> non-empty parsed baseCues[]
    this._rawTrackBodies = new Map(); // trackId -> raw response text (enables 0-network reflow toggle)
    this._capturedRawBodies = new Map(); // `${bcp47}|${asr|manual}` -> rawBodyText
    this._sentenceReflow = false;

    this._manualSyncOffset = 0;
    this._aiSync = {
      enabled: false,
      active: false,
      status: 'idle',
      startOffset: 0,
      endOffset: 0,
      matchedCount: 0,
      model: '',
      message: '',
      error: '',
    };

    this._slots = {
      primary: this._createEmptySlotState(),
      secondary: this._createEmptySlotState(),
    };
    this._preferredLanguages = {
      primary: '',
      secondary: 'none',
    };

    this._suppressNative = true;
    this._listeners = new Set();
    this._boundOnMessage = this._onMessage.bind(this);
    this._started = false;
  }

  _createEmptySlotState() {
    return {
      track: null,
      status: 'idle',
      alignmentSource: 'none',
      alignmentOffset: 0,
      baseCues: [],
      cues: [],
      loadedSegments: 0,
      totalSegments: 0,
      error: null,
      downloadToken: 0,
    };
  }

  start() {
    if (this._started) return;
    this._started = true;
    if (this._win && typeof this._win.addEventListener === 'function') {
      this._win.addEventListener('message', this._boundOnMessage);
    }
    if (this._clock && typeof this._clock.onVideoChange === 'function') {
      this.bindVideo(typeof this._clock.getVideo === 'function' ? this._clock.getVideo() : null);
      this._unsubVideo = this._clock.onVideoChange((video) => this.bindVideo(video));
    }
    this._applyNativeSuppression();
    this.requestSync();
  }

  destroy() {
    if (!this._started) return;
    this._started = false;
    if (this._unsubVideo) {
      this._unsubVideo();
      this._unsubVideo = null;
    }
    this._clearRetryTimers();
    this._abortAllFetches();
    this._cancelPendingTrackFetches();
    this._pendingBridgeRequests.clear();
    if (this._win && typeof this._win.removeEventListener === 'function') {
      this._win.removeEventListener('message', this._boundOnMessage);
    }
    this._removeNativeSuppressionStyle();
    this._listeners.clear();
  }

  bindVideo() {
    this._applyNativeSuppression();
    this._retryErroredSlots();
  }

  setNativeSuppression(enabled) {
    this._suppressNative = Boolean(enabled);
    this._applyNativeSuppression();
  }

  _applyNativeSuppression() {
    if (!this._doc || !this._doc.head) return;
    if (!this._suppressNative) {
      this._removeNativeSuppressionStyle();
      return;
    }
    if (this._doc.getElementById(NATIVE_SUPPRESS_STYLE_ID)) return;
    try {
      const style = this._doc.createElement('style');
      style.id = NATIVE_SUPPRESS_STYLE_ID;
      style.textContent =
        '.ytp-caption-window-container, .caption-window { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }';
      this._doc.head.appendChild(style);
    } catch {
      // Ignore DOM errors
    }
  }

  _removeNativeSuppressionStyle() {
    if (!this._doc || typeof this._doc.getElementById !== 'function') return;
    const existing = this._doc.getElementById(NATIVE_SUPPRESS_STYLE_ID);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  resetForEpisodeChange() {
    this._clearRetryTimers();
    this._abortAllFetches();
    this._cancelPendingTrackFetches();
    this._pendingBridgeRequests.clear();

    this._generation += 1;
    this._emptyRetryCount = 0;
    this._slotRetryCounts = { primary: 0, secondary: 0 };
    this._lastSyncedVideoId = '';
    this._tracks = [];
    this._trackById.clear();
    this._audioTrack = null;
    this._adShowing = false;
    this._subtitleTextCache.clear();
    this._rawTrackBodies.clear();
    this._capturedRawBodies.clear();
    this._manualSyncOffset = 0;
    this._aiSync = {
      ...this._aiSync,
      active: false,
      status: 'idle',
      startOffset: 0,
      endOffset: 0,
      matchedCount: 0,
      model: '',
      message: '',
      error: '',
    };
    this._slots.primary = this._createEmptySlotState();
    this._slots.secondary = this._createEmptySlotState();
    this._notify();
  }

  requestSync() {
    const route = this._getPathname();
    const videoId = extractYouTubeVideoId(route);
    if (!videoId) {
      if (this._tracks.length > 0 || this._lastSyncedVideoId) {
        this.resetForEpisodeChange();
      }
      return;
    }

    if (this._lastSyncedVideoId && this._lastSyncedVideoId !== videoId) {
      this.resetForEpisodeChange();
    } else if (this._lastSyncedVideoId === videoId) {
      this._retryErroredSlots();
    }

    const requestId = `ytp-tracks-${++this._requestSeq}`;
    this._pendingBridgeRequests.set(requestId, {
      generation: this._generation,
      expectedVideoId: videoId,
    });

    this._postMessage({
      channel: SUBTITLE_CHANNEL,
      direction: 'to-main',
      type: 'get-tracks',
      requestId,
      expectedVideoId: videoId,
      pathname: route,
    });
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _parsedCacheKey(track) {
    if (!track) return '';
    const reflowFlag = track.isAutoGenerated && this._sentenceReflow ? '1' : '0';
    return `${track.id}|${reflowFlag}`;
  }

  setSentenceReflow(enabled) {
    const next = Boolean(enabled);
    if (next === this._sentenceReflow) return false;
    this._sentenceReflow = next;

    let changedAny = false;
    for (const slotName of ['primary', 'secondary']) {
      const slot = this._slots[slotName];
      if (!slot || !slot.track || !slot.track.isAutoGenerated) continue;
      changedAny = true;

      const cacheKey = this._parsedCacheKey(slot.track);
      const cached = this._subtitleTextCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) {
        slot.baseCues = cached;
        slot.status = 'ready';
        slot.loadedSegments = 1;
        slot.totalSegments = 1;
        slot.error = null;
        this._rebuildCuesWithManualOffset(slotName);
        continue;
      }

      const capKey = this._capturedBodyKey(slot.track.bcp47, slot.track.isAutoGenerated);
      const rawBody = this._rawTrackBodies.get(slot.track.id) || this._capturedRawBodies.get(capKey);
      if (rawBody) {
        const parsed = parseYouTubeSubtitle(rawBody, {
          isAutoGenerated: true,
          sentenceReflow: this._sentenceReflow,
        });
        if (parsed.length > 0) {
          this._subtitleTextCache.set(cacheKey, parsed);
          slot.baseCues = parsed;
          slot.status = 'ready';
          slot.loadedSegments = 1;
          slot.totalSegments = 1;
          slot.error = null;
          this._rebuildCuesWithManualOffset(slotName);
          continue;
        }
      }

      // Raw body unavailable yet: re-download cleanly
      const nextToken = slot.downloadToken + 1;
      slot.downloadToken = nextToken;
      slot.status = 'loading';
      slot.error = null;
      this._downloadTrackForSlot(slotName, slot.track, nextToken, this._generation);
    }

    if (changedAny) {
      this._notify();
    }
    return changedAny;
  }

  _publicSlotState(slotName) {
    const s = this._slots[slotName];
    const publicTrack = s.track
      ? {
          ...s.track,
          sentenceReflow: Boolean(this._sentenceReflow && s.track.isAutoGenerated),
        }
      : null;
    return {
      track: publicTrack,
      status: s.status,
      alignmentSource: s.alignmentSource,
      alignmentOffset: s.alignmentOffset,
      cues: s.cues,
      loadedSegments: s.loadedSegments,
      totalSegments: s.totalSegments,
      error: s.error,
    };
  }

  getState() {
    return {
      generation: this._generation,
      tracks: this._tracks,
      audioTrack: this._audioTrack ? { ...this._audioTrack } : null,
      adShowing: this._adShowing,
      manualSyncOffset: this._manualSyncOffset,
      aiSync: { ...this._aiSync },
      primary: this._publicSlotState('primary'),
      secondary: this._publicSlotState('secondary'),
    };
  }

  setPreferences({ primary, secondary } = {}) {
    let primaryChanged = false;
    let secondaryChanged = false;

    if (typeof primary === 'string' && primary !== this._preferredLanguages.primary) {
      this._preferredLanguages.primary = primary;
      primaryChanged = true;
    }
    if (typeof secondary === 'string' && secondary !== this._preferredLanguages.secondary) {
      this._preferredLanguages.secondary = secondary;
      secondaryChanged = true;
    }

    if (primaryChanged) this._selectAndLoadSlot('primary');
    if (primaryChanged || secondaryChanged) this._selectAndLoadSlot('secondary');
  }

  getManualSyncOffset() {
    return this._manualSyncOffset;
  }

  setManualSyncOffset(offsetSec) {
    const next = Math.round(Number(offsetSec || 0) * 100) / 100;
    if (!Number.isFinite(next) || next === this._manualSyncOffset) return;
    this._manualSyncOffset = next;
    this._rebuildCuesWithManualOffset('primary');
    this._rebuildCuesWithManualOffset('secondary');
    this._notify();
  }

  nudgeManualSync(deltaSec) {
    this.setManualSyncOffset(this._manualSyncOffset + Number(deltaSec || 0));
  }

  syncCueToTime(cue, currentTime) {
    if (!cue || !Number.isFinite(Number(cue.baseStart)) || !Number.isFinite(Number(currentTime))) {
      return;
    }
    const aiStart = this._aiSync.enabled && this._aiSync.active ? this._aiSync.startOffset : 0;
    const needed = currentTime - (cue.baseStart + aiStart);
    this.setManualSyncOffset(needed);
  }

  setAiSyncEnabled(enabled) {
    const next = Boolean(enabled);
    if (this._aiSync.enabled === next) return;
    this._aiSync.enabled = next;
    if (!next && this._aiSync.status === 'error') {
      this._aiSync.status = 'idle';
      this._aiSync.error = '';
    }
    this._rebuildCuesWithManualOffset('primary');
    this._rebuildCuesWithManualOffset('secondary');
    this._notify();
  }

  setAiSyncStatus({ status, message = '', error = '' }) {
    this._aiSync.status = status || 'idle';
    this._aiSync.message = message || '';
    this._aiSync.error = error || '';
    this._notify();
  }

  applyAiSyncResult({ startOffset, endOffset, matchedCount = 0, model = '' }, { forceEnable = true } = {}) {
    const sOff = Number.isFinite(Number(startOffset))
      ? Math.round(Number(startOffset) * 100) / 100
      : 0;
    if (forceEnable) {
      this._manualSyncOffset = 0;
    }
    this._aiSync = {
      ...this._aiSync,
      enabled: forceEnable ? true : this._aiSync.enabled,
      active: true,
      status: 'synced',
      startOffset: sOff,
      endOffset: sOff,
      matchedCount,
      model,
      message: '',
      error: '',
    };
    this._rebuildCuesWithManualOffset('primary');
    this._rebuildCuesWithManualOffset('secondary');
    this._notify();
  }

  clearAiSync({ status = 'idle' } = {}) {
    this._aiSync = {
      ...this._aiSync,
      active: false,
      status,
      startOffset: 0,
      endOffset: 0,
      matchedCount: 0,
      model: '',
      message: '',
      error: '',
    };
    this._rebuildCuesWithManualOffset('primary');
    this._rebuildCuesWithManualOffset('secondary');
    this._notify();
  }

  resetAllSync() {
    this._manualSyncOffset = 0;
    this._aiSync = {
      ...this._aiSync,
      active: false,
      status: 'idle',
      startOffset: 0,
      endOffset: 0,
      matchedCount: 0,
      model: '',
      message: '',
      error: '',
    };
    this._rebuildCuesWithManualOffset('primary');
    this._rebuildCuesWithManualOffset('secondary');
    this._notify();
  }

  getBasePrimaryCues() {
    return this._slots.primary.baseCues || [];
  }

  _rebuildCuesWithManualOffset(slotName) {
    const slot = this._slots[slotName];
    if (!slot || !Array.isArray(slot.baseCues)) return;
    const aiStart = this._aiSync.enabled && this._aiSync.active ? this._aiSync.startOffset : 0;
    const aiEnd = this._aiSync.enabled && this._aiSync.active ? this._aiSync.endOffset : 0;
    const shiftStart = aiStart + this._manualSyncOffset;
    const shiftEnd = aiEnd + this._manualSyncOffset;

    slot.cues = slot.baseCues.map((c) => {
      const start = Math.max(0, Math.round((c.baseStart + shiftStart) * 1000) / 1000);
      const end = Math.max(start + 0.1, Math.round((c.baseEnd + shiftEnd) * 1000) / 1000);
      return {
        ...c,
        start,
        end,
      };
    });
  }

  ingestBridgeMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'tracks-data') {
      this._handleTracksData(msg);
    } else if (msg.type === 'track-body') {
      this._handleTrackBody(msg);
    } else if (msg.type === 'timedtext-captured') {
      this._handleTimedTextCaptured(msg);
    } else if (msg.type === 'audio-track') {
      this._handleAudioTrack(msg);
    } else if (msg.type === 'ad-state') {
      this._handleAdState(msg);
    } else if (msg.type === 'route-changed') {
      this._handleRouteChanged(msg);
    }
  }

  _onMessage(event) {
    if (this._win && event.source !== this._win) return;
    if (this._getOrigin() && event.origin !== this._getOrigin()) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.channel !== SUBTITLE_CHANNEL || msg.direction !== 'to-isolated') return;
    this.ingestBridgeMessage(msg);
  }

  _handleRouteChanged(msg) {
    const nextVideoId = String(msg.videoId || '').trim();
    if (!nextVideoId) {
      if (this._tracks.length > 0 || this._lastSyncedVideoId) {
        this.resetForEpisodeChange();
      }
      return;
    }
    if (nextVideoId !== this._lastSyncedVideoId) {
      this.resetForEpisodeChange();
      this.requestSync();
    }
  }

  _handleAdState(msg) {
    const next = Boolean(msg.adShowing);
    if (next !== this._adShowing) {
      this._adShowing = next;
      this._notify();
    }
  }

  _updateAudioTrack(rawTrack) {
    if (!rawTrack || typeof rawTrack !== 'object') return false;
    const language = String(rawTrack.language || '').trim().toLowerCase();
    const label = String(rawTrack.label || '').trim();
    if (!language && !label) return false;
    if (this._audioTrack && this._audioTrack.language === language && this._audioTrack.label === label) {
      return false;
    }
    this._audioTrack = { language, label };
    return true;
  }

  _handleAudioTrack(msg) {
    const currentVideoId = extractYouTubeVideoId(this._getPathname());
    if (currentVideoId && msg.videoId && String(msg.videoId) !== currentVideoId) {
      return;
    }
    if (this._updateAudioTrack(msg.audioTrack)) {
      this._notify();
    }
  }

  _handleTracksData(msg) {
    if (msg.requestId && this._pendingBridgeRequests.has(msg.requestId)) {
      const pending = this._pendingBridgeRequests.get(msg.requestId);
      this._pendingBridgeRequests.delete(msg.requestId);
      if (pending.generation !== this._generation) return;
    }

    const currentVideoId = extractYouTubeVideoId(this._getPathname());
    if (currentVideoId && msg.videoId && String(msg.videoId) !== currentVideoId) {
      return;
    }

    if (typeof msg.adShowing === 'boolean') {
      this._adShowing = msg.adShowing;
    }
    const audioChanged = this._updateAudioTrack(msg.audioTrack);

    const incoming = Array.isArray(msg.tracks) ? msg.tracks : [];
    if (!msg.ok && incoming.length === 0) {
      if (currentVideoId && this._tracks.length === 0) {
        this._scheduleEmptyTracksRetry();
      }
      if (audioChanged) this._notify();
      return;
    }

    this._clearRetryTimers();
    this._emptyRetryCount = 0;
    this._lastSyncedVideoId = String(msg.videoId || currentVideoId || '');

    let addedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.language || !raw.url) continue;
      const trackId = String(raw.trackId || raw.vssId || '');
      const language = String(raw.language);
      const label = String(raw.label || language);
      const id = raw.id || fnv1a(`${language}|${label}|${trackId}`);
      if (!this._trackById.has(id)) {
        const normalized = {
          id,
          trackId,
          vssId: String(raw.vssId || ''),
          bcp47: String(raw.bcp47 || language.replace(/-asr$/i, '')),
          language,
          label,
          url: String(raw.url),
          kind: String(raw.kind || ''),
          isAutoGenerated: Boolean(raw.isAutoGenerated || raw.kind === 'asr'),
          forced: false,
          default: Boolean(raw.default),
          isSDH: false,
        };
        this._tracks.push(normalized);
        this._trackById.set(id, normalized);
        addedCount += 1;
      }
    }

    if (addedCount > 0 || audioChanged) {
      if (addedCount > 0) {
        this._selectAndLoadSlot('primary');
        this._selectAndLoadSlot('secondary');
      }
      this._notify();
    }
  }

  _scheduleEmptyTracksRetry() {
    if (this._emptyRetryCount >= EMPTY_TRACKS_RETRY_DELAYS_MS.length) return;
    const delay = EMPTY_TRACKS_RETRY_DELAYS_MS[this._emptyRetryCount++];
    const gen = this._generation;
    const id = setTimeout(() => {
      if (!this._started || this._generation !== gen || this._tracks.length > 0) return;
      if (extractYouTubeVideoId(this._getPathname())) {
        this.requestSync();
      }
    }, delay);
    if (id && typeof id.unref === 'function') id.unref();
    this._retryTimers.push(id);
  }

  _clearSlotRetryTimer(slotName) {
    const id = this._slotRetryTimers[slotName];
    if (id) {
      clearTimeout(id);
      this._slotRetryTimers[slotName] = null;
    }
  }

  _clearRetryTimers() {
    for (const id of this._retryTimers) clearTimeout(id);
    this._retryTimers = [];
    this._clearSlotRetryTimer('primary');
    this._clearSlotRetryTimer('secondary');
  }

  _scheduleSlotRetry(slotName, track, expectedGen) {
    const attempt = this._slotRetryCounts[slotName] || 0;
    if (attempt >= SLOT_RETRY_DELAYS_MS.length) return;
    const delay = SLOT_RETRY_DELAYS_MS[attempt];
    this._slotRetryCounts[slotName] = attempt + 1;
    this._clearSlotRetryTimer(slotName);
    const id = setTimeout(() => {
      this._slotRetryTimers[slotName] = null;
      if (!this._started || this._generation !== expectedGen) return;
      const slot = this._slots[slotName];
      if (!slot || !slot.track || slot.track.id !== track.id) return;
      if (slot.status === 'ready' && slot.cues.length > 0) return;
      const nextToken = slot.downloadToken + 1;
      slot.downloadToken = nextToken;
      slot.status = 'loading';
      slot.error = null;
      this._notify();
      this._downloadTrackForSlot(slotName, track, nextToken, expectedGen);
    }, delay);
    if (id && typeof id.unref === 'function') id.unref();
    this._slotRetryTimers[slotName] = id;
  }

  _retryErroredSlots() {
    if (!this._started) return;
    for (const slotName of ['primary', 'secondary']) {
      const slot = this._slots[slotName];
      if (!slot || !slot.track || slot.status !== 'error') continue;
      this._clearSlotRetryTimer(slotName);
      const nextToken = slot.downloadToken + 1;
      slot.downloadToken = nextToken;
      slot.status = 'loading';
      slot.error = null;
      this._notify();
      this._downloadTrackForSlot(slotName, slot.track, nextToken, this._generation);
    }
  }

  _abortAllFetches() {
    for (const ctrl of this._activeFetchControllers.values()) {
      try {
        ctrl.abort();
      } catch {
        // Ignore
      }
    }
    this._activeFetchControllers.clear();
  }

  _resolveTrackForPreference(pref, slotName = 'primary') {
    if (!this._tracks.length) return null;
    if (pref === 'none') return null;

    const primaryTrackId =
      slotName === 'secondary' && this._slots.primary?.track ? this._slots.primary.track.id : '';

    // When a YouTube video only exposes a single subtitle track and primary already uses it,
    // disable secondary automatically so the same subtitle is never duplicated twice on screen.
    if (slotName === 'secondary' && this._tracks.length <= 1 && primaryTrackId) {
      return null;
    }

    const candidate = this._resolveTrackCandidate(pref, slotName, primaryTrackId);
    // Secondary must never duplicate the exact same track as primary (even on multi-track videos)
    if (slotName === 'secondary' && primaryTrackId && candidate && candidate.id === primaryTrackId) {
      return null;
    }
    return candidate;
  }

  _resolveTrackCandidate(pref, slotName, primaryTrackId) {
    const excludePrimary = (list) =>
      slotName === 'secondary' && primaryTrackId
        ? list.filter((t) => t.id !== primaryTrackId)
        : list;

    if (pref) {
      if (this._trackById.has(pref)) {
        return this._trackById.get(pref);
      }

      if (pref.includes('|')) {
        const [prefLang = '', prefLabel = ''] = pref.split('|');
        const exact = this._tracks.find(
          (t) => t.language.toLowerCase() === prefLang.toLowerCase() && t.label === prefLabel
        );
        if (exact) return exact;

        const basePref = prefLang.toLowerCase().replace(/-asr$/i, '').split('-')[0];
        const basePool = excludePrimary(
          this._tracks.filter((t) => t.bcp47.toLowerCase().split('-')[0] === basePref)
        );
        if (basePool.length > 0) {
          return basePool.find((t) => !t.isAutoGenerated) || basePool[0];
        }
      }

      const prefLower = pref.split('|')[0].toLowerCase();
      const baseLang = prefLower.replace(/-asr$/i, '').split('-')[0];
      const exactMatches = excludePrimary(
        this._tracks.filter((t) => t.language.toLowerCase() === prefLower)
      );
      const baseMatches = excludePrimary(
        this._tracks.filter((t) => t.bcp47.toLowerCase().split('-')[0] === baseLang)
      );
      const pool = exactMatches.length > 0 ? exactMatches : baseMatches;
      if (pool.length > 0) {
        return pool.find((t) => !t.isAutoGenerated) || pool[0];
      }

      if (slotName === 'secondary') return null;
    }

    // Secondary slot must never auto-fallback to the same track as primary
    if (slotName === 'secondary') {
      return null;
    }

    // Default primary auto-selection: English manual track first, then English ASR, else first manual track
    const enTracks = this._tracks.filter((t) => t.bcp47.toLowerCase().split('-')[0] === 'en');
    if (enTracks.length > 0) {
      return enTracks.find((t) => !t.isAutoGenerated) || enTracks[0];
    }

    return this._tracks.find((t) => !t.isAutoGenerated) || this._tracks[0];
  }

  _selectAndLoadSlot(slotName) {
    const pref = this._preferredLanguages[slotName];
    const resolved = this._resolveTrackForPreference(pref, slotName);
    const slot = this._slots[slotName];

    if (!resolved) {
      this._clearSlotRetryTimer(slotName);
      this._slotRetryCounts[slotName] = 0;
      if (slot.track !== null || slot.cues.length > 0) {
        this._slots[slotName] = this._createEmptySlotState();
        this._notify();
      }
      return;
    }

    if (
      slot.track &&
      slot.track.id === resolved.id &&
      (slot.status === 'loading' || slot.status === 'ready')
    ) {
      return;
    }

    this._clearSlotRetryTimer(slotName);
    this._slotRetryCounts[slotName] = 0;
    const nextToken = slot.downloadToken + 1;
    slot.downloadToken = nextToken;
    slot.track = resolved;
    slot.status = 'loading';
    slot.alignmentSource = 'native';
    slot.alignmentOffset = 0;
    slot.baseCues = [];
    slot.cues = [];
    slot.loadedSegments = 0;
    slot.totalSegments = 1;
    slot.error = null;
    this._notify();

    this._downloadTrackForSlot(slotName, resolved, nextToken, this._generation);
  }

  _cancelPendingTrackFetches() {
    for (const entry of this._pendingTrackFetches.values()) {
      clearTimeout(entry.timer);
      entry.resolve('');
    }
    this._pendingTrackFetches.clear();
  }

  _handleTrackBody(msg) {
    const reqId = msg && msg.requestId;
    if (!reqId || !this._pendingTrackFetches.has(reqId)) return;
    const pending = this._pendingTrackFetches.get(reqId);
    this._pendingTrackFetches.delete(reqId);
    clearTimeout(pending.timer);
    if (pending.generation !== this._generation) {
      pending.resolve('');
      return;
    }
    pending.resolve(typeof msg.body === 'string' ? msg.body : '');
  }

  _capturedBodyKey(bcp47, isAutoGenerated) {
    const base = String(bcp47 || '').trim().toLowerCase().split('-')[0];
    return `${base}|${isAutoGenerated ? 'asr' : 'manual'}`;
  }

  _handleTimedTextCaptured(msg) {
    const currentVideoId = extractYouTubeVideoId(this._getPathname());
    if (currentVideoId && msg.videoId && String(msg.videoId) !== currentVideoId) return;
    if (msg.tlang) return;
    const body = typeof msg.body === 'string' ? msg.body.trim() : '';
    if (!body || !msg.lang) return;

    const isAutoGenerated = String(msg.kind || '').toLowerCase() === 'asr';
    const capKey = this._capturedBodyKey(msg.lang, isAutoGenerated);
    this._capturedRawBodies.set(capKey, body);

    // Hydrate any waiting/empty slot that matches this captured track immediately
    for (const slotName of ['primary', 'secondary']) {
      const slot = this._slots[slotName];
      if (!slot || !slot.track) continue;
      if (slot.status === 'ready' && slot.cues.length > 0) continue;
      const slotCapKey = this._capturedBodyKey(slot.track.bcp47, slot.track.isAutoGenerated);
      if (slotCapKey !== capKey) continue;

      const cues = parseYouTubeSubtitle(body, {
        isAutoGenerated: slot.track.isAutoGenerated,
        sentenceReflow: Boolean(this._sentenceReflow && slot.track.isAutoGenerated),
      });
      if (cues.length > 0) {
        this._rawTrackBodies.set(slot.track.id, body);
        this._subtitleTextCache.set(this._parsedCacheKey(slot.track), cues);
        this._applyParsedCues(slotName, slot.downloadToken, this._generation, cues);
      }
    }
  }

  _requestTrackBodyFromBridge(track, expectedGen) {
    const videoId = this._lastSyncedVideoId || extractYouTubeVideoId(this._getPathname());
    const requestId = `ytp-body-${++this._requestSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this._pendingTrackFetches.delete(requestId);
        resolve('');
      }, 6500);
      if (timer && typeof timer.unref === 'function') timer.unref();
      this._pendingTrackFetches.set(requestId, {
        generation: expectedGen,
        resolve,
        timer,
      });
      this._postMessage({
        channel: SUBTITLE_CHANNEL,
        direction: 'to-main',
        type: 'fetch-track',
        requestId,
        videoId,
        track: {
          id: track.id,
          url: track.url,
          bcp47: track.bcp47,
          language: track.language,
          vssId: track.vssId,
          kind: track.kind,
          isAutoGenerated: track.isAutoGenerated,
        },
        pathname: this._getPathname(),
      });
    });
  }

  async _downloadTrackForSlot(slotName, track, token, expectedGen) {
    const cacheKey = this._parsedCacheKey(track);
    const cached = this._subtitleTextCache.get(cacheKey);
    if (Array.isArray(cached) && cached.length > 0) {
      this._applyParsedCues(slotName, token, expectedGen, cached);
      return;
    }

    const useReflow = Boolean(this._sentenceReflow && track.isAutoGenerated);

    // Check raw body cache or passively captured /api/timedtext response body first (0 extra requests!)
    const capKey = this._capturedBodyKey(track.bcp47, track.isAutoGenerated);
    const capturedBody = this._rawTrackBodies.get(track.id) || this._capturedRawBodies.get(capKey);
    if (capturedBody) {
      const parsedCaptured = parseYouTubeSubtitle(capturedBody, {
        isAutoGenerated: track.isAutoGenerated,
        sentenceReflow: useReflow,
      });
      if (parsedCaptured.length > 0) {
        this._rawTrackBodies.set(track.id, capturedBody);
        this._subtitleTextCache.set(cacheKey, parsedCaptured);
        this._applyParsedCues(slotName, token, expectedGen, parsedCaptured);
        return;
      }
    }

    const prevCtrl = this._activeFetchControllers.get(slotName);
    if (prevCtrl) {
      try {
        prevCtrl.abort();
      } catch {
        // Ignore
      }
    }
    const controller = new AbortController();
    this._activeFetchControllers.set(slotName, controller);

    try {
      let cues = [];
      let rawBody = '';

      if (this._fetch) {
        const json3Url = buildJson3Url(track.url);
        const res = await this._fetch(json3Url, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (res && res.ok) {
          const text = await res.text();
          if (text && text.trim()) {
            cues = parseYouTubeSubtitle(text, {
              isAutoGenerated: track.isAutoGenerated,
              sentenceReflow: useReflow,
            });
            if (cues.length > 0) rawBody = text;
          }
        }

        // Fallback to raw URL (XML) if json3 returned empty/non-ok
        if (cues.length === 0 && json3Url !== track.url) {
          const fallbackRes = await this._fetch(track.url, {
            credentials: 'include',
            signal: controller.signal,
          });
          if (fallbackRes && fallbackRes.ok) {
            const xmlText = await fallbackRes.text();
            if (xmlText && xmlText.trim()) {
              cues = parseYouTubeSubtitle(xmlText, {
                isAutoGenerated: track.isAutoGenerated,
                sentenceReflow: useReflow,
              });
              if (cues.length > 0) rawBody = xmlText;
            }
          }
        }
      }

      if (this._generation !== expectedGen || this._slots[slotName].downloadToken !== token) {
        return;
      }

      // YouTube POT gate: direct unsigned baseUrl fetch returns HTTP 200 with 0-byte empty body.
      // Ask MAIN-world bridge to fetch using captured POT token or silent native captions bootstrap.
      if (cues.length === 0) {
        const bridgeBody = await this._requestTrackBodyFromBridge(track, expectedGen);
        if (this._generation !== expectedGen || this._slots[slotName].downloadToken !== token) {
          return;
        }
        if (bridgeBody && bridgeBody.trim()) {
          cues = parseYouTubeSubtitle(bridgeBody, {
            isAutoGenerated: track.isAutoGenerated,
            sentenceReflow: useReflow,
          });
          if (cues.length > 0) rawBody = bridgeBody;
        }
      }

      if (cues.length === 0) {
        // NEVER cache or mark ready with 0 cues — allow late passive captures & automatic retries to succeed
        this._failSlot(slotName, token, expectedGen, 'empty-captions');
        this._scheduleSlotRetry(slotName, track, expectedGen);
        return;
      }

      this._clearSlotRetryTimer(slotName);
      this._slotRetryCounts[slotName] = 0;
      if (rawBody) {
        this._rawTrackBodies.set(track.id, rawBody);
      }
      this._subtitleTextCache.set(this._parsedCacheKey(track), cues);
      this._applyParsedCues(slotName, token, expectedGen, cues);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      this._failSlot(
        slotName,
        token,
        expectedGen,
        String(err && err.message ? err.message : err)
      );
    } finally {
      if (this._activeFetchControllers.get(slotName) === controller) {
        this._activeFetchControllers.delete(slotName);
      }
    }
  }

  _applyParsedCues(slotName, token, expectedGen, baseCues) {
    if (this._generation !== expectedGen) return;
    const slot = this._slots[slotName];
    if (!slot || slot.downloadToken !== token) return;

    this._clearSlotRetryTimer(slotName);
    this._slotRetryCounts[slotName] = 0;
    slot.baseCues = baseCues;
    slot.status = 'ready';
    slot.loadedSegments = 1;
    slot.totalSegments = 1;
    slot.error = null;
    this._rebuildCuesWithManualOffset(slotName);
    this._notify();
  }

  _failSlot(slotName, token, expectedGen, errorMsg) {
    if (this._generation !== expectedGen) return;
    const slot = this._slots[slotName];
    if (!slot || slot.downloadToken !== token) return;

    slot.status = 'error';
    slot.error = errorMsg;
    this._notify();
  }

  _notify() {
    const state = this.getState();
    for (const fn of this._listeners) {
      try {
        fn(state);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
