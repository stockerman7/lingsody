// YouTube playback clock & seek controller (ISOLATED World).
// Conforms strictly to REQUIRED_CLOCK_METHODS in src/platforms/contract.js:
// - Reads <video.html5-main-video>.currentTime directly (offset = 0)
// - Routes Seek / Play / Pause to MAIN World youtube-bridge (movie_player API) with <video> fallback
// - 2-slot serialized seek queue (activeSeek + pendingSeek)
// - Tracks YouTube ad state (`adShowing`) so overlay/replay/AI sync pause cleanly during ads

const PLAYER_CHANNEL = 'ytp:player-bridge';
const VIDEO_POLL_MS = 1000;
const SETTLE_POLL_MS = 50;
const STABLE_NON_TRANSITION_MS = 80;
const SETTLE_FALLBACK_MS = 2500;
const EXTENSION_SEEK_GRACE_MS = 2500;
const SEEK_TIMEOUT_MS = 8000;

export class YouTubeClock {
  constructor(options = {}) {
    this._win = options.windowRef || (typeof window !== 'undefined' ? window : null);
    this._doc = options.documentRef || (typeof document !== 'undefined' ? document : null);
    this._now = options.now || (() => Date.now());
    this._setInterval = options.setInterval || ((fn, ms) => setInterval(fn, ms));
    this._clearInterval = options.clearInterval || ((id) => clearInterval(id));
    this._setTimeout = options.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    this._clearTimeout = options.clearTimeout || ((id) => clearTimeout(id));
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

    this._video = null;
    this._videoListeners = [];
    this._videoPollTimer = null;

    this._youtubeReady = false;
    this._videoId = null;
    this._adShowing = false;
    this._bridgeTime = null;
    this._lastObservedTime = null;
    this._lastObservedAt = 0;

    this._activeSeek = null;
    this._pendingSeek = null;
    this._lastExtensionSeek = { targetTime: null, at: 0 };
    this._requestSeq = 0;

    this._listeners = new Set();
    this._userSeekListeners = new Set();
    this._videoChangeListeners = new Set();
    this._boundOnMessage = this._onMessage.bind(this);
    this._boundOnDocMediaEvent = this._onDocMediaEvent.bind(this);
    this._started = false;
  }

  start() {
    if (this._started) return;
    this._started = true;
    if (this._win && typeof this._win.addEventListener === 'function') {
      this._win.addEventListener('message', this._boundOnMessage);
    }
    if (this._doc && typeof this._doc.addEventListener === 'function') {
      this._doc.addEventListener('play', this._boundOnDocMediaEvent, true);
      this._doc.addEventListener('playing', this._boundOnDocMediaEvent, true);
    }
    this._detectAndBindVideo();
    this._videoPollTimer = this._setInterval(() => this._detectAndBindVideo(), VIDEO_POLL_MS);
    this.requestSync();
  }

  destroy() {
    if (!this._started) return;
    this._started = false;
    if (this._win && typeof this._win.removeEventListener === 'function') {
      this._win.removeEventListener('message', this._boundOnMessage);
    }
    if (this._doc && typeof this._doc.removeEventListener === 'function') {
      this._doc.removeEventListener('play', this._boundOnDocMediaEvent, true);
      this._doc.removeEventListener('playing', this._boundOnDocMediaEvent, true);
    }
    if (this._videoPollTimer) {
      this._clearInterval(this._videoPollTimer);
      this._videoPollTimer = null;
    }
    this._unbindVideo();
    this._cancelAllSeeks('destroyed');
    this._listeners.clear();
    this._userSeekListeners.clear();
    this._videoChangeListeners.clear();
  }

  _onDocMediaEvent(e) {
    const target = e && e.target;
    if (!target || target.tagName !== 'VIDEO') return;
    if (target !== this._video || (this._video && this._video.isConnected === false)) {
      this._detectAndBindVideo();
    }
  }

  requestSync() {
    const requestId = `ytp-ready-${++this._requestSeq}`;
    this._postMessage({
      channel: PLAYER_CHANNEL,
      direction: 'to-main',
      type: 'query-ready',
      requestId,
      pathname: this._getPathname(),
    });
  }

  getVideo() {
    if (this._video && this._video.isConnected === false) {
      this._detectAndBindVideo();
    }
    return this._video;
  }

  isAdShowing() {
    if (this._doc && typeof this._doc.getElementById === 'function') {
      const player = this._doc.getElementById('movie_player');
      if (player && player.classList) {
        return (
          player.classList.contains('ad-showing') ||
          player.classList.contains('ad-interrupting')
        );
      }
    }
    return this._adShowing;
  }

  getSnapshot() {
    const time = this.getTime();
    const duration =
      this._video && Number.isFinite(this._video.duration) && this._video.duration > 0
        ? this._video.duration
        : null;
    const adShowing = this.isAdShowing();
    return {
      time,
      duration,
      rawTime: time,
      videoId: this._videoId,
      paused: this.isPaused(),
      seeking: this.isSeeking(),
      state: this.isSeeking() ? 'SEEKING' : this.isPaused() ? 'PAUSED' : 'PLAYING',
      sampledAt: this._now(),
      hasSession: this._youtubeReady || Boolean(this._video),
      adShowing,
      interpolatedTime: time,
      activeSeekTarget: this._activeSeek ? this._activeSeek.targetTime : null,
      pendingSeekTarget: this._pendingSeek ? this._pendingSeek.targetTime : null,
    };
  }

  _getInterpolatedBridgeTime() {
    const bt = this._bridgeTime;
    if (!bt || !Number.isFinite(bt.playerTime)) return null;
    const ageMs = this._now() - bt.sampledAt;
    if (ageMs < 0 || ageMs > 3000) return null;
    if (bt.playerState === 1) {
      const rate = Number.isFinite(bt.playbackRate) && bt.playbackRate > 0 ? bt.playbackRate : 1;
      return Math.max(0, bt.playerTime + (ageMs / 1000) * rate);
    }
    return Math.max(0, bt.playerTime);
  }

  getTime() {
    if (this._video && this._video.isConnected === false) {
      this._detectAndBindVideo();
    }
    const hasLiveVideo = Boolean(this._video && Number.isFinite(this._video.currentTime));
    const videoTime = hasLiveVideo ? this._video.currentTime : null;
    const bridgeTime = this._getInterpolatedBridgeTime();

    if (videoTime !== null) {
      // Cross-check against canonical movie_player.getCurrentTime():
      // handles MediaSource timestampOffset, Autoplay-OFF cued start, or stale <video> cleanly.
      if (
        bridgeTime !== null &&
        (Math.abs(bridgeTime - videoTime) > 0.35 || (videoTime === 0 && bridgeTime > 0.15))
      ) {
        return bridgeTime;
      }
      return videoTime;
    }
    if (bridgeTime !== null) {
      return bridgeTime;
    }
    return 0;
  }

  getContentToRawOffset() {
    return 0;
  }

  isPaused() {
    const bt = this._bridgeTime;
    const bridgeFresh = Boolean(bt && this._now() - bt.sampledAt <= 3000 && bt.playerState !== null);
    if (this._video && typeof this._video.paused === 'boolean') {
      if (this._video.paused && bridgeFresh && bt.playerState === 1) {
        return false;
      }
      return this._video.paused;
    }
    if (bridgeFresh) {
      return bt.playerState !== 1;
    }
    return true;
  }

  isSeeking() {
    return Boolean(this._video && this._video.seeking);
  }

  onUpdate(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  onUserSeek(fn) {
    this._userSeekListeners.add(fn);
    return () => this._userSeekListeners.delete(fn);
  }

  onVideoChange(fn) {
    this._videoChangeListeners.add(fn);
    return () => this._videoChangeListeners.delete(fn);
  }

  seek(targetTime, options = {}) {
    const time = Number(targetTime);
    if (!Number.isFinite(time) || time < 0) {
      return Promise.resolve({
        status: 'failed',
        targetTime: 0,
        landedTime: this.getTime(),
        reason: 'invalid-time',
      });
    }

    const duration =
      this._video && Number.isFinite(this._video.duration) && this._video.duration > 0
        ? this._video.duration
        : null;
    const clampedTarget =
      duration !== null ? Math.min(Math.max(0, time), Math.max(0, duration - 0.05)) : Math.max(0, time);
    const resume = typeof options.resume === 'boolean' ? options.resume : !this.isPaused();

    return new Promise((resolve) => {
      const job = {
        requestId: `ytp-seek-${++this._requestSeq}`,
        targetTime: clampedTarget,
        resume,
        resolve,
        accepted: false,
        sawTransition: false,
        stableSince: null,
        startedAt: 0,
        acceptedAt: 0,
        settleTimer: null,
        timeoutTimer: null,
      };

      if (!this._activeSeek) {
        this._startSeekJob(job);
      } else {
        if (this._pendingSeek) {
          this._pendingSeek.resolve({
            status: 'superseded',
            targetTime: this._pendingSeek.targetTime,
            landedTime: this.getTime(),
          });
        }
        this._pendingSeek = job;
      }
    });
  }

  pause() {
    this._postMessage({
      channel: PLAYER_CHANNEL,
      direction: 'to-main',
      type: 'command',
      command: 'pause',
      requestId: `ytp-pause-${++this._requestSeq}`,
      pathname: this._getPathname(),
    });
    if (this._video && !this._video.paused && typeof this._video.pause === 'function') {
      try {
        this._video.pause();
      } catch {
        // Ignore
      }
    }
  }

  resume() {
    if (this._video && !this._video.paused) {
      return Promise.resolve(true);
    }

    this._postMessage({
      channel: PLAYER_CHANNEL,
      direction: 'to-main',
      type: 'command',
      command: 'resume',
      requestId: `ytp-resume-${++this._requestSeq}`,
      pathname: this._getPathname(),
    });

    const video = this._video;
    if (!video || typeof video.addEventListener !== 'function') {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        this._clearTimeout(timer);
        video.removeEventListener('play', onPlay);
        video.removeEventListener('playing', onPlay);
        resolve(ok);
      };
      const onPlay = () => finish(true);
      const timer = this._setTimeout(() => finish(!video.paused), 1500);
      video.addEventListener('play', onPlay, { once: true });
      video.addEventListener('playing', onPlay, { once: true });
    });
  }

  _startSeekJob(job) {
    this._activeSeek = job;
    job.startedAt = this._now();
    this._lastExtensionSeek = { targetTime: job.targetTime, at: job.startedAt };

    job.timeoutTimer = this._setTimeout(() => {
      if (this._activeSeek !== job) return;
      this._finishActiveSeek({
        status: 'timeout',
        targetTime: job.targetTime,
        landedTime: this.getTime(),
      });
    }, SEEK_TIMEOUT_MS);

    this._postMessage({
      channel: PLAYER_CHANNEL,
      direction: 'to-main',
      type: 'command',
      command: 'seek',
      requestId: job.requestId,
      time: job.targetTime,
      resume: job.resume,
      pathname: this._getPathname(),
    });
  }

  _evaluateSettlement() {
    const job = this._activeSeek;
    if (!job || !job.accepted) return;

    const now = this._now();
    const curTime = this.getTime();
    const transitioning = this.isSeeking();
    const nearTarget = Math.abs(curTime - job.targetTime) <= 0.6;

    if (transitioning) {
      job.sawTransition = true;
      job.stableSince = null;
      return;
    }

    if (nearTarget || job.sawTransition || now - job.acceptedAt >= SETTLE_FALLBACK_MS) {
      if (job.stableSince === null) {
        job.stableSince = now;
      }
      if (now - job.stableSince >= STABLE_NON_TRANSITION_MS) {
        this._finishActiveSeek({
          status: 'settled',
          targetTime: job.targetTime,
          landedTime: curTime,
        });
      }
    }
  }

  _finishActiveSeek(result) {
    const job = this._activeSeek;
    if (!job) return;
    this._activeSeek = null;

    if (job.settleTimer) {
      this._clearInterval(job.settleTimer);
      job.settleTimer = null;
    }
    if (job.timeoutTimer) {
      this._clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }

    this._lastExtensionSeek = { targetTime: job.targetTime, at: this._now() };
    job.resolve(result);

    if (this._pendingSeek && result.status !== 'cancelled') {
      const nextJob = this._pendingSeek;
      this._pendingSeek = null;
      this._startSeekJob(nextJob);
    }
  }

  _cancelAllSeeks(reason) {
    if (this._pendingSeek) {
      const pending = this._pendingSeek;
      this._pendingSeek = null;
      pending.resolve({
        status: 'cancelled',
        targetTime: pending.targetTime,
        landedTime: this.getTime(),
        reason,
      });
    }
    if (this._activeSeek) {
      const active = this._activeSeek;
      this._activeSeek = null;
      if (active.settleTimer) this._clearInterval(active.settleTimer);
      if (active.timeoutTimer) this._clearTimeout(active.timeoutTimer);
      active.resolve({
        status: 'cancelled',
        targetTime: active.targetTime,
        landedTime: this.getTime(),
        reason,
      });
    }
  }

  _isWithinExtensionSeekGrace(time) {
    const now = this._now();
    if (this._activeSeek) return true;
    if (
      this._lastExtensionSeek.targetTime !== null &&
      now - this._lastExtensionSeek.at <= EXTENSION_SEEK_GRACE_MS
    ) {
      return Math.abs(time - this._lastExtensionSeek.targetTime) <= 1.2;
    }
    return false;
  }

  _emitUserSeek(targetTime) {
    this._cancelAllSeeks('user-seek');
    for (const fn of this._userSeekListeners) {
      try {
        fn({ owner: 'user', targetTime });
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  _onMessage(event) {
    if (this._win && event.source !== this._win) return;
    if (this._getOrigin() && event.origin !== this._getOrigin()) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.channel !== PLAYER_CHANNEL || msg.direction !== 'to-isolated') return;

    if (msg.type === 'ready') {
      this._youtubeReady = Boolean(msg.enabled);
      if (msg.videoId) this._videoId = String(msg.videoId);
      if (typeof msg.adShowing === 'boolean') this._adShowing = msg.adShowing;
      this._emitUpdate();
      return;
    }

    if (msg.type === 'ad-state') {
      this._adShowing = Boolean(msg.adShowing);
      if (msg.videoId) this._videoId = String(msg.videoId);
      this._emitUpdate();
      return;
    }

    if (msg.type === 'time-state') {
      if (msg.videoId) this._videoId = String(msg.videoId);
      if (typeof msg.adShowing === 'boolean') this._adShowing = msg.adShowing;
      if (Number.isFinite(msg.playerTime)) {
        this._bridgeTime = {
          playerTime: Number(msg.playerTime),
          videoTime: Number.isFinite(msg.videoTime) ? Number(msg.videoTime) : null,
          playerState: Number.isFinite(msg.playerState) ? Number(msg.playerState) : null,
          playbackRate:
            Number.isFinite(msg.playbackRate) && msg.playbackRate > 0 ? Number(msg.playbackRate) : 1,
          sampledAt: this._now(),
        };
      }
      if (this._video && this._video.isConnected === false) {
        this._detectAndBindVideo();
      }
      this._emitUpdate();
      return;
    }

    if (msg.type === 'command-result' && msg.command === 'seek') {
      const job = this._activeSeek;
      if (!job || msg.requestId !== job.requestId) return;
      if (!msg.ok) {
        this._finishActiveSeek({
          status: 'failed',
          targetTime: job.targetTime,
          landedTime: this.getTime(),
          reason: msg.error || 'seek-failed',
        });
        return;
      }
      job.accepted = true;
      job.acceptedAt = this._now();
      job.settleTimer = this._setInterval(() => this._evaluateSettlement(), SETTLE_POLL_MS);
      this._evaluateSettlement();
    }
  }

  _pickBestVideoFromList(videos) {
    if (!videos || videos.length === 0) return null;
    const arr = Array.from(videos).filter((v) => v && v.isConnected !== false);
    if (arr.length === 0) return null;
    const playing = arr.find((v) => !v.paused && v.readyState > 0);
    if (playing) return playing;
    const loaded = arr.find((v) => v.readyState > 0 || v.currentSrc || v.src);
    if (loaded) return loaded;
    const main = arr.find((v) => v.classList && v.classList.contains('html5-main-video'));
    return main || arr[0] || null;
  }

  _findBestVideo() {
    if (!this._doc || typeof this._doc.querySelector !== 'function') return null;
    const player =
      typeof this._doc.getElementById === 'function'
        ? this._doc.getElementById('movie_player')
        : null;
    if (player && player.isConnected !== false) {
      if (typeof player.querySelectorAll === 'function') {
        const picked = this._pickBestVideoFromList(player.querySelectorAll('video'));
        if (picked) return picked;
      }
      if (typeof player.querySelector === 'function') {
        const playerMain = player.querySelector('video.html5-main-video') || player.querySelector('video');
        if (playerMain) return playerMain;
      }
    }
    if (typeof this._doc.querySelectorAll === 'function') {
      const picked = this._pickBestVideoFromList(this._doc.querySelectorAll('video'));
      if (picked) return picked;
    }
    const main = this._doc.querySelector('video.html5-main-video');
    if (main) return main;
    return null;
  }

  _detectAndBindVideo() {
    const best = this._findBestVideo();
    if (best === this._video) return;
    this._unbindVideo();
    this._video = best;
    this._lastObservedTime = null;
    this._lastObservedAt = 0;

    if (best && typeof best.addEventListener === 'function') {
      const onTime = () => {
        const cur = this.getTime();
        const now = this._now();
        if (
          this._lastObservedTime !== null &&
          this._lastObservedAt > 0 &&
          !this._isWithinExtensionSeekGrace(cur)
        ) {
          const dt = Math.max(0, (now - this._lastObservedAt) / 1000);
          const rate = Number.isFinite(best.playbackRate) ? Math.abs(best.playbackRate) : 1;
          const jump = cur - this._lastObservedTime;
          if (jump < -0.5 || jump > dt * rate + 1.5) {
            this._emitUserSeek(cur);
          }
        }
        this._lastObservedTime = cur;
        this._lastObservedAt = now;
        this._emitUpdate();
      };

      const onSeeking = () => {
        const cur = this.getTime();
        if (this._activeSeek) {
          this._activeSeek.sawTransition = true;
          this._activeSeek.stableSince = null;
        } else if (!this._isWithinExtensionSeekGrace(cur)) {
          this._emitUserSeek(cur);
        }
        this._emitUpdate();
      };

      const onSeeked = () => {
        this._lastObservedTime = this.getTime();
        this._lastObservedAt = this._now();
        if (this._activeSeek && this._activeSeek.accepted) {
          this._evaluateSettlement();
        }
        this._emitUpdate();
      };

      const onState = () => this._emitUpdate();

      for (const [ev, fn] of [
        ['timeupdate', onTime],
        ['seeking', onSeeking],
        ['seeked', onSeeked],
        ['play', onState],
        ['playing', onState],
        ['pause', onState],
        ['ratechange', onState],
        ['loadedmetadata', onState],
      ]) {
        best.addEventListener(ev, fn);
        this._videoListeners.push([ev, fn]);
      }
    }

    this._cancelAllSeeks('video-replaced');
    for (const fn of this._videoChangeListeners) {
      try {
        fn(best);
      } catch {
        // Isolate
      }
    }
    this._emitUpdate();
  }

  _unbindVideo() {
    if (this._video && typeof this._video.removeEventListener === 'function') {
      for (const [ev, fn] of this._videoListeners) {
        this._video.removeEventListener(ev, fn);
      }
    }
    this._videoListeners = [];
    this._video = null;
  }

  _emitUpdate() {
    const snap = this.getSnapshot();
    for (const fn of this._listeners) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
