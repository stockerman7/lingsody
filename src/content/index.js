// Main ISOLATED-world orchestrator for Lingsody.
// 100% platform-neutral: detects the active OTT platform exclusively via platforms/registry.js
// and wires PlatformDescriptor clock/adapter/anchor/capabilities, settings, hotkeys,
// Shadow DOM overlay, AI Chunk sliding-window pipeline, and Chrome Side Panel messaging.

import { cueIndexAt } from '../core/subtitles.js';
import { targetCue } from '../core/playback.js';
import { t } from '../core/i18n.js';
import {
  CHUNK_MIN_BATCH_INTERVAL_MS,
  CHUNK_PRIORITY_TIMEOUT_MS,
  buildChunkHighlightsPayload,
  buildGoogleSearchUrl,
  computeChunkSourceStats,
  filterChunksBySettings,
  isEnglishSubtitleTrack,
  mergeAiChunksWithUserChunks,
  normalizeTokenWord,
  planSlidingWindowBatch,
  promoteWordLookupToCueChunks,
  reconcileShiftedChunkCache,
  removeChunkFromCueChunks,
} from '../core/chunk-engine.js';
import { lookupFallbackChunks, lookupFallbackWord } from '../core/chunk-fallback-dict.js';
import { isRhythmLanguageEligible } from '../core/prosody.js';
import { detectPlatform } from '../platforms/registry.js';
import { SettingsStore, formatKeyCode, shouldResetAiSyncForEpisode } from '../storage/settings.js';
import {
  loadEpisodeAiSync,
  removeEpisodeAiSync,
  saveEpisodeAiSync,
} from '../storage/ai-sync-cache.js';
import {
  buildChunkCacheKey,
  clearAllChunkCache,
  clearEpisodeChunkCache,
  loadEpisodeChunkCache,
  saveEpisodeChunkCache,
} from '../storage/chunk-cache.js';
import {
  BOOKMARKS_STORAGE_KEY,
  BOOKMARK_CLIP_STOP_TAIL_SEC,
  SUBTITLE_REPLAY_STOP_TAIL_SEC,
  buildBookmarkClips,
  createBookmarkClipTracker,
  cueBookmarkKey,
  loadEpisodeBookmarks,
  resolveBookmarkPanelHighlightIndex,
  resolveBookmarkSeekTarget,
  saveEpisodeBookmarks,
  shouldCancelBookmarkClipOnSeek,
  stepBookmarkClipTracker,
} from '../storage/bookmarks.js';
import { HotkeyManager } from './hotkeys.js';

const CHUNK_API_DELAY_COOLDOWN_MS = 120000;
const CHUNK_SERVER_COOLDOWN_MS = 60000;
const WORD_LOOKUP_FAIL_COOLDOWN_MS = 15000;
const CHUNK_PROMPT_SETTLE_MS = 400;

function log(...args) {
  console.info('[Lingsody]', ...args);
}

function safeRuntimeSend(message) {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      const p = chrome.runtime.sendMessage(message);
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    }
  } catch {
    // Side panel may be closed or extension context invalidated
  }
}

function safeRuntimeSendAsync(message) {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      return Promise.resolve(chrome.runtime.sendMessage(message)).catch((err) => ({
        ok: false,
        transient: true,
        error: String(err && err.message ? err.message : err),
      }));
    }
  } catch (err) {
    // Guard against synchronous "Extension context invalidated." throws on reload/update
    return Promise.resolve({
      ok: false,
      transient: true,
      contextInvalidated: true,
      error: String(err && err.message ? err.message : err),
    });
  }
  return Promise.resolve({ ok: false, transient: true, error: 'Runtime unavailable' });
}

class LingsodyApp {
  /**
   * @param {import('../platforms/contract.js').PlatformDescriptor} platform
   */
  constructor(platform) {
    this.platform = platform;
    this.settings = new SettingsStore({ platformId: platform.id });
    this.clock = platform.createClock();
    this.adapter = platform.createSubtitleAdapter({
      clock: this.clock,
      log,
    });
    this.hotkeys = new HotkeyManager({
      getHotkeys: () => this.settings.get().hotkeys,
      getExtraHotkeys: () =>
        this.platform.capabilities?.supportsSentenceReflow
          ? { toggleSentenceReflow: this.settings.get().sentenceReflowHotkey }
          : null,
      isActive: () => this.isPlaybackActive() && this.isEnabled(),
      onAction: (action) => this.handleHotkeyAction(action),
    });

    this.ui = null;
    this._lastEnabled = true;
    this._lastAiSyncEnabled = false;
    this._lastTrackLangSig = '';
    this._lastHiddenSig = '';
    this._anchoredCueId = null;
    this._anchoredCueStart = 0;
    this._anchoredCueEnd = 0;
    this._anchorSetAt = 0;
    this._anchorExpiry = 0;
    this._anchorSettled = false;
    this._clipPlaySeq = 0;
    this._activeClipStop = null;
    this._lastFinishedBookmarkClip = null;
    this._lastFinishedSubtitleReplay = null;
    this._rhythmRepeatCue = null;
    this._rhythmRepeatSetAt = 0;
    this._rhythmRepeatLanded = false;
    this._rhythmTrackSig = '';
    this._rhythmPrimaryIsEnglish = true;
    this._bookmarkFilterActive = false;
    this._starredKeys = new Set();
    this._lastPushedPrimaryIndex = -2;
    this._lastPushedPaused = null;
    this._lastPushedTimeAt = 0;
    this._lastHydratedGeneration = -1;
    this._rafId = 0;
    this._lastPathname = this._getCurrentRoute();
    this._lastEpisodeKey = this._currentEpisodeKey(this._lastPathname);
    this._routeTimer = null;

    // AI Chunk sliding-window pipeline, rewatch prompt & hover interaction state
    this._chunkCache = new Map(); // cueId -> { source: 'ai' | 'fallback', chunks }
    this._chunkRevision = 0;
    this._lastPushedChunkRevision = -1;
    this._lastPushedChunkCueSig = '';
    this._chunkHydratedKey = '';
    this._chunkHydratedCount = 0;
    this._chunkHydratingPromise = null;
    this._chunkPromptActiveKey = '';
    this._chunkPromptSettleTimer = null;
    this._chunkPromptPlayGuard = null;
    this._chunkPromptedKeys = new Set();
    this._chunkReadOnlyKeys = new Set();
    this._chunkContinueKeys = new Set();
    this._chunkRunSeq = 0;
    this._chunkInFlight = false;
    this._chunkLastBatchAt = 0;
    this._chunkPacingTimer = null;
    this._chunkQuotaStopped = false;
    this._chunkAuthError = false;
    this._chunkConsecutive429 = 0;
    this._chunkConsecutive5xx = 0;
    this._chunkServerCooldownUntil = 0;
    this._wordMeaningCache = new Map();
    this._wordMeaningInFlight = new Map();
    this._wordLookupFailedUntil = new Map();
    this._chunkProgress = {
      active: false,
      status: 'idle',
      analyzed: 0,
      done: 0,
      total: 0,
      message: '',
    };
    this._chunkNotice = null;
    this._chunkNoticeTimer = null;
    this._chunkApiDelayCooldownByEpisode = new Map();
    this._chunkMissingKeyNotified = false;
    this._isTabScopedAiModes = Boolean(platform.capabilities?.tabScopedAiModes);
    this._tabChunkEnabled = false;
    this._tabAiSync = { enabled: false, enabledEpisodeKey: '' };
    this._lastChunkEnabled = false;
    this._lastSentenceReflow = false;
    this._reflowNotice = null;
    this._reflowNoticeSeq = 0;
    this._reflowPromptActiveKey = '';
    this._reflowPromptedEpisodeKeys = new Set();
    this._pendingCombinedReflowChunkToast = false;
    this._deferredChunkOnToast = false;
    this._suppressNextChunkOffToast = false;
    this._lastChunkApiSig = '';
    this._lastChunkFilterSig = '';
    this._lastChunkCheckIdx = -2;
    this._hoverPausedByChunk = false;
  }

  _getCurrentRoute() {
    return `${location.pathname || ''}${location.search || ''}`;
  }

  _isAdShowing(state = null) {
    if (this.clock && typeof this.clock.isAdShowing === 'function') {
      return Boolean(this.clock.isAdShowing());
    }
    const resolved = state || this.adapter.getState();
    return Boolean(resolved && resolved.adShowing);
  }

  isEnabled() {
    return this.settings.get().enabled !== false;
  }

  isPlaybackRoute(pathname = this._getCurrentRoute()) {
    return this.platform.isPlaybackRoute(pathname);
  }

  isPlaybackActive() {
    return this.isPlaybackRoute(this._getCurrentRoute()) && Boolean(this.clock.getVideo());
  }

  _currentEpisodeKey(pathname = this._getCurrentRoute()) {
    return this.platform.buildNamespacedEpisodeKey(pathname);
  }

  _currentPlaybackEpisodeKey(pathname = this._getCurrentRoute()) {
    if (!this.isPlaybackRoute(pathname)) return '';
    return this._currentEpisodeKey(pathname);
  }

  _getEffectiveSettings(raw = this.settings.get()) {
    if (!this._isTabScopedAiModes || !raw) return raw;
    return {
      ...raw,
      chunkEnabled: this._tabChunkEnabled,
      aiSync: {
        ...(raw.aiSync || {}),
        enabled: this._tabAiSync.enabled,
        enabledEpisodeKey: this._tabAiSync.enabledEpisodeKey,
      },
    };
  }

  _setChunkEnabled(next) {
    const enabled = Boolean(next);
    if (this._isTabScopedAiModes) {
      if (this._tabChunkEnabled === enabled) return Promise.resolve();
      this._tabChunkEnabled = enabled;
      this._handleEffectiveSettingsChange(this._getEffectiveSettings());
      return Promise.resolve();
    }
    return this.settings.update({ chunkEnabled: enabled });
  }

  _setAiSyncState({ enabled, enabledEpisodeKey = '' }) {
    const nextEnabled = Boolean(enabled);
    const nextEpKey = nextEnabled ? String(enabledEpisodeKey || '') : '';
    if (this._isTabScopedAiModes) {
      const unchanged =
        this._tabAiSync.enabled === nextEnabled &&
        this._tabAiSync.enabledEpisodeKey === nextEpKey;
      this._tabAiSync = { enabled: nextEnabled, enabledEpisodeKey: nextEpKey };
      if (!unchanged) {
        this._handleEffectiveSettingsChange(this._getEffectiveSettings());
      } else {
        this._pushStateToSidePanel();
      }
      return Promise.resolve();
    }
    return this.settings.updateAiSync({ enabled: nextEnabled, enabledEpisodeKey: nextEpKey });
  }

  _resetAiSyncOnEpisodeChange() {
    if (!this._getEffectiveSettings().aiSync?.enabled) return;
    this._lastAiSyncEnabled = false;
    this.adapter.setAiSyncEnabled(false);
    this._setAiSyncState({ enabled: false, enabledEpisodeKey: '' });
  }

  async init() {
    await this.settings.load();
    const initialEpisodeKey = this._currentPlaybackEpisodeKey(this._getCurrentRoute());
    if (
      !this._isTabScopedAiModes &&
      shouldResetAiSyncForEpisode(this.settings.get().aiSync, initialEpisodeKey)
    ) {
      await this.settings.updateAiSync({ enabled: false, enabledEpisodeKey: '' });
    }
    const initialSettings = this._getEffectiveSettings();
    this._lastEnabled = this.isEnabled();
    this._lastAiSyncEnabled = Boolean(initialSettings.aiSync?.enabled);
    this._lastTrackLangSig = `${initialSettings.primary?.language || ''}|${initialSettings.secondary?.language || ''}`;
    this._lastHiddenSig = `${initialSettings.primary?.hidden ? '1' : '0'}|${initialSettings.secondary?.hidden ? '1' : '0'}`;
    this._lastChunkEnabled = Boolean(initialSettings.chunkEnabled);
    this._lastSentenceReflow = Boolean(initialSettings.sentenceReflow);
    this._lastChunkApiSig = this._getChunkApiSignature(initialSettings);
    this._lastChunkFilterSig = this._getChunkFilterSignature(initialSettings);
    this.adapter.setNativeSuppression(this._lastEnabled);
    this.adapter.setAiSyncEnabled(this._lastAiSyncEnabled);
    if (
      this.platform.capabilities?.supportsSentenceReflow &&
      typeof this.adapter.setSentenceReflow === 'function'
    ) {
      this.adapter.setSentenceReflow(this._lastSentenceReflow);
    }
    this._syncPreferencesToAdapter();

    this.clock.start();
    this.adapter.start();
    this.hotkeys.attach(window);
    this._bindSidePanelMessages();

    // Clear rapid-step anchor & cancel active clip only on real user seeks or out-of-clip jumps
    this.clock.onUserSeek((seekEvent) => {
      const now = Date.now();
      const targetTime =
        seekEvent && typeof seekEvent.targetTime === 'number' ? seekEvent.targetTime : null;
      const isOwnTimelineSnap =
        Boolean(seekEvent && seekEvent.owner === 'timeline') &&
        Boolean(this._anchoredCueId) &&
        now - this._anchorSetAt <= 2500 &&
        targetTime !== null &&
        targetTime >= this._anchoredCueStart - 5.0 &&
        targetTime <= this._anchoredCueStart + 1.5;

      if (!isOwnTimelineSnap) {
        this._clearSeekAnchor();
        this._rhythmRepeatCue = null;
        this._rhythmRepeatLanded = false;
        this._dismissHover({ resume: false });
        this._hoverPausedByChunk = false;
      }
      if (this._getEffectiveSettings().chunkEnabled && this.isPlaybackActive()) {
        this._abortChunkPipeline();
        this._lastChunkCheckIdx = -2;
        setTimeout(() => this._maybeRunChunkPipeline(), 120);
      }
      if (this._activeClipStop && shouldCancelBookmarkClipOnSeek(this._activeClipStop, seekEvent)) {
        this._cancelBookmarkClipPlayback();
        return;
      }
      if (this._lastFinishedBookmarkClip) {
        const finishedGuard = {
          start: this._lastFinishedBookmarkClip.start,
          stopAt: this._lastFinishedBookmarkClip.end + BOOKMARK_CLIP_STOP_TAIL_SEC,
        };
        if (shouldCancelBookmarkClipOnSeek(finishedGuard, seekEvent)) {
          this._lastFinishedBookmarkClip = null;
        }
      }
      if (this._lastFinishedSubtitleReplay) {
        const finishedGuard = {
          start: this._lastFinishedSubtitleReplay.start,
          stopAt: this._lastFinishedSubtitleReplay.end,
        };
        if (shouldCancelBookmarkClipOnSeek(finishedGuard, seekEvent)) {
          this._lastFinishedSubtitleReplay = null;
        }
      }
    });

    this.settings.subscribe((rawSettings) => {
      this._handleEffectiveSettingsChange(this._getEffectiveSettings(rawSettings));
    });

    this.adapter.subscribe((state) => {
      this._clearSeekAnchor();
      this._rhythmTrackSig = '';
      // Sync route immediately when cues arrive so a delayed _routeTimer tick never cancels a fresh modal
      const currentRoute = this._getCurrentRoute();
      const currentEpKey = this._currentEpisodeKey(currentRoute);
      const episodeChanged = currentEpKey !== this._lastEpisodeKey;
      if (currentRoute !== this._lastPathname) {
        this._lastPathname = currentRoute;
      }

      if (state.generation !== this._lastHydratedGeneration && this.isPlaybackRoute()) {
        this._lastHydratedGeneration = state.generation;
        this._cancelBookmarkClipPlayback();
        if (episodeChanged) {
          this._lastEpisodeKey = currentEpKey;
          this._resetChunkStateForEpisode({ episodeChanged: true });
          this._resetAiSyncOnEpisodeChange();
        } else {
          // Same-episode generation bump: keep open rewatch modal & episode prompt state intact
          this._abortChunkPipeline();
        }
        this._restoreCachedAiSyncForCurrentRoute();
        this._loadBookmarksForCurrentRoute();
      } else if (episodeChanged && this.isPlaybackRoute()) {
        this._lastEpisodeKey = currentEpKey;
        this._resetChunkStateForEpisode({ episodeChanged: true });
        this._resetAiSyncOnEpisodeChange();
      }

      this._syncUi();
      if (state.primary?.cues?.length > 0 && this._chunkCache.size > 0) {
        const migrated = reconcileShiftedChunkCache(state.primary.cues, this._chunkCache);
        if (migrated > 0) {
          this._chunkRevision += 1;
          this._persistCurrentChunkCache();
          this._refreshUiChunks({ force: false });
        }
      }
      if (this._getEffectiveSettings().chunkEnabled && state.primary?.cues?.length > 0) {
        this._maybeRunChunkPipeline();
      }
      this._pushStateToSidePanel();
    });

    this.clock.onVideoChange(() => {
      this._syncUi();
      if (this._getEffectiveSettings().chunkEnabled && this.isPlaybackActive()) {
        this._maybeRunChunkPipeline();
      }
      this._pushStateToSidePanel();
    });

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' || !changes[BOOKMARKS_STORAGE_KEY]) return;
        const epKey = this._currentEpisodeKey();
        if (!epKey) return;
        const map = changes[BOOKMARKS_STORAGE_KEY].newValue;
        const entry = map && typeof map === 'object' ? map[epKey] : null;
        this._starredKeys = new Set(
          entry && Array.isArray(entry.keys)
            ? entry.keys.filter((k) => typeof k === 'string' && k.length > 0)
            : []
        );
        if (this._starredKeys.size === 0 && this._bookmarkFilterActive) {
          this._bookmarkFilterActive = false;
          this._cancelBookmarkClipPlayback();
          this._pushStateToSidePanel();
        }
      });
    }

    await this._mountUiIfAvailable();
    await this._restoreCachedAiSyncForCurrentRoute();
    await this._loadBookmarksForCurrentRoute();

    this._routeTimer = setInterval(() => this._checkRoute(), 500);
    this._startTickLoop();

    // Push current state & re-trigger chunk pipeline whenever returning to this tab
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this._pushStateToSidePanel();
        if (this._getEffectiveSettings().chunkEnabled && this.isPlaybackActive()) {
          this._maybeRunChunkPipeline();
        }
      }
    });

    this._pushStateToSidePanel();
    log(`Lingsody initialized for ${this.platform.displayName}`);
  }

  _handleEffectiveSettingsChange(nextSettings) {
    if (!nextSettings) return;
    const nextEnabled = nextSettings.enabled !== false;
    const enabledChanged = nextEnabled !== this._lastEnabled;
    if (enabledChanged) {
      this._lastEnabled = nextEnabled;
      this.adapter.setNativeSuppression(nextEnabled);
      if (!nextEnabled) {
        this._deferredChunkOnToast = false;
        this._cancelChunkPromptSettle();
        this._dismissChunkCachePromptIfOpen();
        this._dismissSentenceReflowPromptIfOpen();
        this._abortChunkPipeline();
        this._setChunkProgress({
          active: false,
          status: 'idle',
          analyzed: 0,
          done: 0,
          total: 0,
          message: '',
        });
        this._dismissHover({ resume: false });
        this._hoverPausedByChunk = false;
      }
      if (this.ui && this.isPlaybackActive() && typeof this.ui.showToast === 'function') {
        this.ui.showToast(
          nextEnabled
            ? t('toastExtOn', undefined, 'Lingsody ON')
            : t('toastExtOff', undefined, 'Lingsody OFF')
        );
      }
      log(`Extension toggled ${nextEnabled ? 'ON' : 'OFF'}`);
    }

    const nextAiSyncEnabled = Boolean(nextSettings.aiSync?.enabled);
    const nextTrackLangSig = `${nextSettings.primary?.language || ''}|${nextSettings.secondary?.language || ''}`;
    const nextHiddenSig = `${nextSettings.primary?.hidden ? '1' : '0'}|${nextSettings.secondary?.hidden ? '1' : '0'}`;
    const aiSyncEnabledChanged = nextAiSyncEnabled !== this._lastAiSyncEnabled;
    const trackLangChanged = nextTrackLangSig !== this._lastTrackLangSig;
    const hiddenChanged = nextHiddenSig !== this._lastHiddenSig;
    this._lastAiSyncEnabled = nextAiSyncEnabled;
    this._lastTrackLangSig = nextTrackLangSig;
    this._lastHiddenSig = nextHiddenSig;

    const nextChunkEnabled = Boolean(nextSettings.chunkEnabled);
    const nextSentenceReflow = Boolean(nextSettings.sentenceReflow);
    const nextChunkApiSig = this._getChunkApiSignature(nextSettings);
    const nextChunkFilterSig = this._getChunkFilterSignature(nextSettings);
    const chunkToggled = nextChunkEnabled !== this._lastChunkEnabled;
    const sentenceReflowToggled =
      Boolean(this.platform.capabilities?.supportsSentenceReflow) &&
      nextSentenceReflow !== this._lastSentenceReflow;
    const chunkApiChanged = nextChunkApiSig !== this._lastChunkApiSig;
    const chunkFilterChanged = nextChunkFilterSig !== this._lastChunkFilterSig;
    this._lastChunkEnabled = nextChunkEnabled;
    this._lastSentenceReflow = nextSentenceReflow;
    this._lastChunkApiSig = nextChunkApiSig;
    this._lastChunkFilterSig = nextChunkFilterSig;

    if (sentenceReflowToggled) {
      const primaryTrack = this.adapter.getState().primary?.track || null;
      const isManualTrack = Boolean(primaryTrack && !primaryTrack.isAutoGenerated);
      if (typeof this.adapter.setSentenceReflow === 'function') {
        this.adapter.setSentenceReflow(nextSentenceReflow);
      }
      if (this._bookmarkFilterActive) {
        const nextPrimaryCues = this.adapter.getState().primary?.cues || [];
        if (buildBookmarkClips(nextPrimaryCues, this._starredKeys).length === 0) {
          this._bookmarkFilterActive = false;
        }
      }
      this._clearSeekAnchor();
      this._cancelBookmarkClipPlayback();
      this._rhythmRepeatCue = null;
      this._rhythmRepeatLanded = false;
      this._dismissHover({ resume: false });
      this._hoverPausedByChunk = false;

      const isCombinedChunkReflow = Boolean(
        !isManualTrack && nextSentenceReflow && this._pendingCombinedReflowChunkToast
      );
      this._pendingCombinedReflowChunkToast = false;
      const isSingleWrap = nextSettings.primary?.lineWrap === 'single';

      const noticeText = isManualTrack
        ? t(
            'noticeSentenceReflowManualOnly',
            undefined,
            'Sentence Reflow applies to auto-generated ([Auto]) captions only'
          )
        : nextSentenceReflow
          ? isCombinedChunkReflow
            ? isSingleWrap
              ? t(
                  'noticeSentenceReflowWithChunkOnMultiHint',
                  undefined,
                  'Sentence Reflow + AI Chunk ON · Analyzing by sentence (Multi-line recommended)'
                )
              : t(
                  'noticeSentenceReflowWithChunkOn',
                  undefined,
                  'Sentence Reflow + AI Chunk ON · Analyzing & saving chunks by sentence'
                )
            : isSingleWrap
              ? t(
                  'noticeSentenceReflowOnMultiHint',
                  undefined,
                  'Sentence Reflow ON · Chunks & bookmarks saved per mode (Multi-line recommended)'
                )
              : t(
                  'noticeSentenceReflowOn',
                  undefined,
                  'Sentence Reflow ON · AI chunks & bookmarks are saved per mode'
                )
          : t(
              'noticeSentenceReflowOff',
              undefined,
              'Sentence Reflow OFF · Restored original YouTube caption units'
            );
      this._reflowNotice = {
        id: `reflow-${++this._reflowNoticeSeq}`,
        text: noticeText,
        variant: isManualTrack ? 'warn' : 'info',
        autoDismissMs: 5000,
        expiresAt: Date.now() + 5000,
      };
      if (this.ui && this.isPlaybackActive() && typeof this.ui.showToast === 'function') {
        this.ui.showToast(noticeText);
      }
      if (!isManualTrack) {
        this._cancelChunkPromptSettle();
        this._dismissChunkCachePromptIfOpen();
        this._abortChunkPipeline();
        this._chunkCache.clear();
        this._chunkHydratedKey = '';
        this._chunkHydratedCount = 0;
        this._chunkHydratingPromise = null;
        this._chunkRevision += 1;
        this._lastChunkCheckIdx = -2;
        this._refreshUiChunks({ force: true });
      }
    }

    if (chunkFilterChanged) {
      // 0ms client-side filter update — zero API calls, instant overlay + side panel sync
      this._chunkRevision += 1;
      this._refreshUiChunks({ force: true });
    }

    if (chunkApiChanged) {
      const autoPreprocess = nextSettings.chunkApi?.autoPreprocess !== false;
      if (!autoPreprocess) {
        this._chunkContinueKeys.clear();
      } else {
        this._chunkReadOnlyKeys.clear();
      }
      this._chunkAuthError = false;
      this._chunkQuotaStopped = false;
      this._chunkConsecutive429 = 0;
      this._chunkConsecutive5xx = 0;
      this._chunkServerCooldownUntil = 0;
      this._chunkMissingKeyNotified = false;
      this._wordMeaningCache.clear();
      this._wordMeaningInFlight.clear();
      this._wordLookupFailedUntil.clear();
      this._clearChunkNotice({ onlyTransient: false });
      this._abortChunkPipeline();
      // Model-independent cache: keep persisted AI/user chunks intact, drop only local fallback entries
      let droppedFallback = false;
      for (const [cid, entry] of this._chunkCache.entries()) {
        if (entry && entry.source === 'fallback') {
          this._chunkCache.delete(cid);
          droppedFallback = true;
        }
      }
      if (droppedFallback) {
        this._chunkRevision += 1;
        this._refreshUiChunks({ force: false });
      }
    }

    if (chunkToggled) {
      if (!nextChunkEnabled) {
        this._deferredChunkOnToast = false;
        this._cancelChunkPromptSettle();
        this._dismissChunkCachePromptIfOpen();
        this._dismissSentenceReflowPromptIfOpen();
        this._abortChunkPipeline();
        this._setChunkProgress({
          active: false,
          status: 'idle',
          analyzed: 0,
          done: 0,
          total: 0,
          message: '',
        });
        this._dismissHover({ resume: false });
        this._hoverPausedByChunk = false;
      }
      if (this.ui && this.isPlaybackActive() && typeof this.ui.showToast === 'function') {
        if (!nextChunkEnabled) {
          if (this._suppressNextChunkOffToast) {
            this._suppressNextChunkOffToast = false;
          } else {
            this.ui.showToast(t('toastChunkOff', undefined, 'AI Chunk Mode OFF'));
          }
        } else if (this._willPromptSentenceReflowOnChunk(nextSettings)) {
          this._deferredChunkOnToast = true;
        } else {
          this._deferredChunkOnToast = false;
          this._showChunkOnToast(nextSettings);
        }
      }
    }

    this.adapter.setAiSyncEnabled(nextAiSyncEnabled);
    if (trackLangChanged) {
      this._syncPreferencesToAdapter();
    }
    this._syncUi();
    if (
      nextEnabled &&
      nextChunkEnabled &&
      (enabledChanged || chunkToggled || chunkApiChanged || sentenceReflowToggled)
    ) {
      this._lastChunkCheckIdx = -2;
      this._maybeRunChunkPipeline({ force: true });
    }
    // Skip full cue-snapshot IPC to Side Panel on pure style/rhythm slider drags (zero drag jank)
    if (
      enabledChanged ||
      aiSyncEnabledChanged ||
      trackLangChanged ||
      hiddenChanged ||
      chunkToggled ||
      sentenceReflowToggled ||
      chunkApiChanged ||
      chunkFilterChanged
    ) {
      this._pushStateToSidePanel({
        forceChunkHighlights: chunkToggled || chunkFilterChanged || sentenceReflowToggled,
      });
    }
  }

  _resolvePanelPrimaryIndex(primaryCues, rawPrimaryIndex, currentTime, adShowing) {
    return resolveBookmarkPanelHighlightIndex(primaryCues, rawPrimaryIndex, {
      bookmarkFilterActive: this._bookmarkFilterActive,
      adShowing,
      currentTime,
      activeClip:
        this._activeClipStop && !this._activeClipStop.isSubtitleReplay
          ? this._activeClipStop
          : null,
      finishedClip: this._lastFinishedBookmarkClip,
    });
  }

  _buildSidePanelSnapshot({ includeChunkHighlights = true, adapterState = null } = {}) {
    const resolvedAdapterState = adapterState || this.adapter.getState();
    const currentTime = this.clock.getTime();
    const adShowing = this._isAdShowing(resolvedAdapterState);
    const primaryCues = resolvedAdapterState.primary.cues || [];
    const rawPrimaryIndex = adShowing ? -1 : cueIndexAt(primaryCues, currentTime);
    const primaryIndex = this._resolvePanelPrimaryIndex(
      primaryCues,
      rawPrimaryIndex,
      currentTime,
      adShowing
    );
    const chunkEnabled = Boolean(this._getEffectiveSettings().chunkEnabled);

    const activeChunkNotice =
      this._chunkNotice &&
      (!this._chunkNotice.expiresAt || this._chunkNotice.expiresAt > Date.now())
        ? this._chunkNotice
        : null;

    const chunkStats = chunkEnabled
      ? computeChunkSourceStats(primaryCues, this._chunkCache)
      : {
          aiCount: 0,
          localCount: 0,
          analyzedCount: 0,
          totalCues: primaryCues.length,
          aiPct: 0,
          localPct: 0,
        };

    const chunkState = {
      progress: this._chunkProgress,
      notice: activeChunkNotice,
      cachedCount: this._chunkCache.size,
      stats: chunkStats,
      revision: this._chunkRevision,
    };

    const activeReflowNotice =
      this._reflowNotice &&
      (!this._reflowNotice.expiresAt || this._reflowNotice.expiresAt > Date.now())
        ? this._reflowNotice
        : null;

    const snapshot = {
      ok: true,
      platformId: this.platform.id,
      platformDisplayName: this.platform.displayName,
      episodeKey: this._currentEpisodeKey(),
      pathname: this._getCurrentRoute(),
      playbackActive: this.isPlaybackActive(),
      adShowing: this._isAdShowing(resolvedAdapterState),
      hasTracks: Array.isArray(resolvedAdapterState?.tracks) && resolvedAdapterState.tracks.length > 0,
      paused: this.clock.isPaused(),
      currentTime,
      primaryIndex,
      dragSlot: this.ui && typeof this.ui.getDragMode === 'function' ? this.ui.getDragMode() : null,
      bookmarkFilterActive: this._bookmarkFilterActive,
      reflowNotice: activeReflowNotice,
      tabChunkEnabled: this._tabChunkEnabled,
      tabAiSync: { ...this._tabAiSync },
      chunkState,
      chunkStats,
      chunkRevision: this._chunkRevision,
      adapterState: resolvedAdapterState,
    };

    if (includeChunkHighlights) {
      const chunkHighlights = chunkEnabled
        ? buildChunkHighlightsPayload(primaryCues, this._chunkCache, this.settings.get().chunkFilter)
        : {};
      chunkState.highlights = chunkHighlights;
      snapshot.chunkHighlights = chunkHighlights;
    }

    return snapshot;
  }

  _pushStateToSidePanel({ forceChunkHighlights = false } = {}) {
    const adapterState = this.adapter.getState();
    const primary = adapterState.primary;
    const primaryCues = primary?.cues || [];
    const chunkEnabled = Boolean(this._getEffectiveSettings().chunkEnabled);
    const cueSig = `${adapterState.generation}|${primary?.track?.id || ''}|${primaryCues.length}|${primaryCues[0]?.id || ''}|${primaryCues[primaryCues.length - 1]?.id || ''}`;
    const cuesChangedWithCache =
      chunkEnabled &&
      this._chunkCache.size > 0 &&
      primaryCues.length > 0 &&
      cueSig !== this._lastPushedChunkCueSig;

    if (cuesChangedWithCache && this._chunkRevision === this._lastPushedChunkRevision) {
      this._chunkRevision += 1;
    }

    const includeChunkHighlights =
      forceChunkHighlights ||
      cuesChangedWithCache ||
      this._chunkRevision !== this._lastPushedChunkRevision;

    if (includeChunkHighlights) {
      this._lastPushedChunkRevision = this._chunkRevision;
      this._lastPushedChunkCueSig = cueSig;
    }

    safeRuntimeSend({
      type: 'DLP_STATE_UPDATE',
      ...this._buildSidePanelSnapshot({ includeChunkHighlights, adapterState }),
    });
  }

  _bindSidePanelMessages() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) return;

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return;
      const safeSendResponse = (payload) => {
        try {
          sendResponse(payload);
        } catch {
          // Sender or message channel may already be closed
        }
      };

      if (message.type === 'DLP_GET_STATE') {
        safeSendResponse(this._buildSidePanelSnapshot({ includeChunkHighlights: true }));
        return;
      }

      if (message.type === 'DLP_SET_TAB_CHUNK_ENABLED') {
        this._setChunkEnabled(Boolean(message.enabled));
        safeSendResponse({ ok: true, tabChunkEnabled: this._tabChunkEnabled });
        return;
      }

      if (message.type === 'DLP_SET_TAB_AI_SYNC') {
        this._setAiSyncState({
          enabled: Boolean(message.enabled),
          enabledEpisodeKey:
            typeof message.enabledEpisodeKey === 'string' ? message.enabledEpisodeKey : '',
        });
        safeSendResponse({ ok: true, tabAiSync: { ...this._tabAiSync } });
        return;
      }

      if (message.type === 'DLP_SEEK_CUE' && message.cue) {
        this.seekToCue(message.cue);
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_PLAY_BOOKMARK_CLIP' && message.clip) {
        this.playBookmarkClip(message.clip);
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_SET_BOOKMARK_FILTER') {
        const next = Boolean(message.active);
        if (this._bookmarkFilterActive !== next) {
          this._bookmarkFilterActive = next;
          this._clearSeekAnchor();
          if (!next) {
            this._rhythmRepeatCue = null;
            this._rhythmRepeatLanded = false;
            this._cancelBookmarkClipPlayback();
          }
          this._pushStateToSidePanel();
        }
        safeSendResponse({ ok: true, bookmarkFilterActive: this._bookmarkFilterActive });
        return;
      }

      if (message.type === 'DLP_HOTKEY_ACTION' && typeof message.action === 'string') {
        if (this.isPlaybackActive() && this.isEnabled()) {
          this.handleHotkeyAction(message.action);
        }
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_TOGGLE_PLAY_PAUSE') {
        if (this.isPlaybackActive() && this.isEnabled()) {
          this.handleTogglePlayPause();
        }
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_MODIFIER_KEY') {
        if (
          this.isPlaybackActive() &&
          this.isEnabled() &&
          this.ui &&
          typeof this.ui.handleExternalModifierKey === 'function'
        ) {
          this.ui.handleExternalModifierKey({
            phase: message.phase === 'up' ? 'up' : 'down',
            key: String(message.key || ''),
            altKey: Boolean(message.altKey),
            shiftKey: Boolean(message.shiftKey),
            ctrlKey: Boolean(message.ctrlKey),
            metaKey: Boolean(message.metaKey),
          });
        }
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_SYNC_CUE' && message.cue) {
        this.syncToCue(message.cue);
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_RESET_SYNC') {
        this.resetSync();
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_TOGGLE_DRAG') {
        const slot = message.slot;
        if ((slot === 'primary' || slot === 'secondary') && this.settings.get()[slot]?.hidden) {
          const label =
            slot === 'primary'
              ? t('slotPrimary', undefined, 'Primary')
              : t('slotSecondary', undefined, 'Secondary');
          if (this.ui && typeof this.ui.showToast === 'function') {
            this.ui.showToast(
              t(
                'toastHiddenCannotMoveSlot',
                [label],
                '$1 subtitles are hidden. Unhide them to adjust position.'
              )
            );
          }
          const dragSlot =
            this.ui && typeof this.ui.getDragMode === 'function' ? this.ui.getDragMode() : null;
          safeSendResponse({ ok: true, dragSlot });
          return;
        }
        const dragSlot =
          this.ui && typeof this.ui.toggleDragMode === 'function'
            ? this.ui.toggleDragMode(slot)
            : null;
        this._pushStateToSidePanel();
        safeSendResponse({ ok: true, dragSlot });
        return;
      }

      if (message.type === 'DLP_SET_RECORDING') {
        this.hotkeys.setRecording(Boolean(message.recording));
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_SHOW_TOAST' && typeof message.message === 'string') {
        if (this.ui && typeof this.ui.showToast === 'function') {
          this.ui.showToast(message.message);
        }
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_REFOCUS_PLAYER') {
        this._focusVideoPlayer();
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_GET_AI_CONTEXT') {
        const adShowing = this._isAdShowing();
        safeSendResponse({
          ok: true,
          playbackActive: this.isPlaybackActive() && !adShowing,
          adShowing,
          paused: this.clock.isPaused(),
          currentTime: this.clock.getTime(),
          baseCues: this.adapter.getBasePrimaryCues(),
        });
        return;
      }

      if (message.type === 'DLP_AI_SYNC_STATUS') {
        this.adapter.setAiSyncStatus({
          status: message.status,
          message: message.message || '',
          error: message.error || '',
        });
        if (message.status === 'error' && message.error && this.ui && typeof this.ui.showToast === 'function') {
          this.ui.showToast(t('toastAiSyncFailed', [message.error], `AI Sync failed: ${message.error}`));
        }
        safeSendResponse({ ok: true });
        return;
      }

      if (message.type === 'DLP_CONTINUE_CHUNK_ANALYSIS') {
        (async () => {
          try {
            const s = this._getEffectiveSettings();
            const primary = this.adapter.getState().primary;
            if (
              !s.enabled ||
              !s.chunkEnabled ||
              !this.isPlaybackActive() ||
              !primary?.cues?.length ||
              !isEnglishSubtitleTrack(primary.track, primary.cues)
            ) {
              safeSendResponse({
                ok: false,
                error: t(
                  'apiFeedbackReanalyzeNeedPlayback',
                  [this.platform.displayName],
                  'Play a $PLATFORM$ episode with AI Chunk ON to re-analyze.'
                ),
              });
              return;
            }
            const hydrateKey = this._getCurrentChunkHydrateKey();
            this._cancelChunkPromptSettle();
            this._dismissChunkCachePromptIfOpen();
            this._abortChunkPipeline();
            if (hydrateKey) {
              this._chunkReadOnlyKeys.delete(hydrateKey);
              this._chunkContinueKeys.add(hydrateKey);
              this._chunkPromptedKeys.add(hydrateKey);
            }
            this._chunkAuthError = false;
            this._chunkQuotaStopped = false;
            this._chunkConsecutive429 = 0;
            this._chunkConsecutive5xx = 0;
            this._chunkServerCooldownUntil = 0;
            this._chunkMissingKeyNotified = false;
            // Drop only local fallback entries so AI/user cache stays 100% intact
            for (const [cid, entry] of this._chunkCache.entries()) {
              if (entry && entry.source === 'fallback') {
                this._chunkCache.delete(cid);
              }
            }
            this._chunkRevision += 1;
            this._lastChunkCheckIdx = -2;
            this._clearChunkNotice({ onlyTransient: false });
            this._refreshUiChunks({ force: false });
            if (this.ui && typeof this.ui.showToast === 'function') {
              this.ui.showToast(
                t(
                  'toastChunkContinuing',
                  undefined,
                  'Keeping saved chunks and analyzing remaining lines…'
                )
              );
            }
            this._pushStateToSidePanel({ forceChunkHighlights: true });
            this._maybeRunChunkPipeline({ force: true, forceGenerate: true });
            safeSendResponse({ ok: true });
          } catch (err) {
            safeSendResponse({
              ok: false,
              error: String(err && err.message ? err.message : err),
            });
          }
        })();
        return true;
      }

      if (message.type === 'DLP_REANALYZE_CURRENT_EPISODE') {
        (async () => {
          try {
            const s = this._getEffectiveSettings();
            const primary = this.adapter.getState().primary;
            if (
              !s.enabled ||
              !s.chunkEnabled ||
              !this.isPlaybackActive() ||
              !primary?.cues?.length ||
              !isEnglishSubtitleTrack(primary.track, primary.cues)
            ) {
              safeSendResponse({
                ok: false,
                error: t(
                  'apiFeedbackReanalyzeNeedPlayback',
                  [this.platform.displayName],
                  'Play a $PLATFORM$ episode with AI Chunk ON to re-analyze.'
                ),
              });
              return;
            }
            const hydrateKey = this._getCurrentChunkHydrateKey();
            this._cancelChunkPromptSettle();
            this._dismissChunkCachePromptIfOpen();
            this._dismissHover({ resume: false });
            this._hoverPausedByChunk = false;
            this._abortChunkPipeline();
            await clearEpisodeChunkCache(
              this._currentEpisodeKey(),
              this.platform.id,
              this._getCurrentTrackKey()
            );
            this._chunkCache.clear();
            this._chunkRevision += 1;
            this._lastPushedChunkCueSig = '';
            if (hydrateKey) {
              this._chunkHydratedKey = hydrateKey;
              this._chunkHydratedCount = 0;
              this._chunkReadOnlyKeys.delete(hydrateKey);
              this._chunkContinueKeys.add(hydrateKey);
              this._chunkPromptedKeys.add(hydrateKey);
            }
            this._chunkAuthError = false;
            this._chunkQuotaStopped = false;
            this._chunkConsecutive429 = 0;
            this._chunkConsecutive5xx = 0;
            this._chunkServerCooldownUntil = 0;
            this._chunkMissingKeyNotified = false;
            this._wordMeaningCache.clear();
            this._wordMeaningInFlight.clear();
            this._wordLookupFailedUntil.clear();
            this._lastChunkCheckIdx = -2;
            this._clearChunkNotice({ onlyTransient: false });
            this._setChunkProgress({
              active: false,
              status: 'idle',
              analyzed: 0,
              done: 0,
              total: 0,
              message: '',
            });
            this._refreshUiChunks({ force: true });
            if (this.ui && typeof this.ui.showToast === 'function') {
              this.ui.showToast(
                t(
                  'toastChunkReanalyzing',
                  undefined,
                  'Re-analyzing current episode with selected model…'
                )
              );
            }
            this._pushStateToSidePanel({ forceChunkHighlights: true });
            this._maybeRunChunkPipeline({ force: true, forceGenerate: true });
            safeSendResponse({ ok: true });
          } catch (err) {
            safeSendResponse({
              ok: false,
              error: String(err && err.message ? err.message : err),
            });
          }
        })();
        return true;
      }

      if (message.type === 'DLP_CLEAR_EPISODE_CHUNK_CACHE') {
        (async () => {
          try {
            const hydrateKey = this._getCurrentChunkHydrateKey();
            this._cancelChunkPromptSettle();
            this._dismissChunkCachePromptIfOpen();
            this._dismissHover({ resume: false });
            this._hoverPausedByChunk = false;
            this._abortChunkPipeline();
            await clearEpisodeChunkCache(
              this._currentEpisodeKey(),
              this.platform.id,
              this._getCurrentTrackKey()
            );
            this._chunkCache.clear();
            this._chunkRevision += 1;
            this._lastPushedChunkCueSig = '';
            this._chunkHydratedKey = '';
            this._chunkHydratedCount = 0;
            if (hydrateKey) {
              this._chunkPromptedKeys.delete(hydrateKey);
              this._chunkContinueKeys.delete(hydrateKey);
              this._chunkReadOnlyKeys.delete(hydrateKey);
            }
            this._chunkAuthError = false;
            this._chunkQuotaStopped = false;
            this._chunkConsecutive429 = 0;
            this._chunkConsecutive5xx = 0;
            this._chunkServerCooldownUntil = 0;
            this._chunkMissingKeyNotified = false;
            this._wordMeaningCache.clear();
            this._wordMeaningInFlight.clear();
            this._wordLookupFailedUntil.clear();
            this._lastChunkCheckIdx = -2;
            this._clearChunkNotice({ onlyTransient: false });
            this._setChunkProgress({
              active: false,
              status: 'idle',
              analyzed: 0,
              done: 0,
              total: 0,
              message: '',
            });
            this._refreshUiChunks({ force: true });
            if (this.ui && this.isPlaybackActive() && typeof this.ui.showToast === 'function') {
              this.ui.showToast(t('toastChunkCacheCleared', undefined, 'Chunk cache cleared'));
            }
            this._pushStateToSidePanel({ forceChunkHighlights: true });
            safeSendResponse({ ok: true });
          } catch (err) {
            safeSendResponse({
              ok: false,
              error: String(err && err.message ? err.message : err),
            });
          }
        })();
        return true;
      }

      if (message.type === 'DLP_RELOAD_CHUNK_CACHE') {
        (async () => {
          try {
            this._chunkHydratedKey = '';
            this._chunkHydratedCount = 0;
            this._chunkHydratingPromise = null;
            await this._ensureChunkCacheHydrated();
            this._chunkRevision += 1;
            this._refreshUiChunks({ force: true });
            this._pushStateToSidePanel({ forceChunkHighlights: true });
            safeSendResponse({ ok: true, cachedCount: this._chunkCache.size });
          } catch (err) {
            safeSendResponse({
              ok: false,
              error: String(err && err.message ? err.message : err),
            });
          }
        })();
        return true;
      }

      if (message.type === 'DLP_CLEAR_CHUNK_CACHE') {
        (async () => {
          try {
            this._cancelChunkPromptSettle();
            this._dismissChunkCachePromptIfOpen();
            this._dismissHover({ resume: false });
            this._hoverPausedByChunk = false;
            this._abortChunkPipeline();
            await clearAllChunkCache();
            this._chunkCache.clear();
            this._chunkRevision += 1;
            this._lastPushedChunkCueSig = '';
            this._chunkHydratedKey = '';
            this._chunkHydratedCount = 0;
            this._chunkPromptedKeys.clear();
            this._chunkContinueKeys.clear();
            this._chunkQuotaStopped = false;
            this._chunkAuthError = false;
            this._chunkConsecutive429 = 0;
            this._chunkConsecutive5xx = 0;
            this._chunkServerCooldownUntil = 0;
            this._chunkMissingKeyNotified = false;
            this._wordMeaningCache.clear();
            this._wordMeaningInFlight.clear();
            this._wordLookupFailedUntil.clear();
            this._lastChunkCheckIdx = -2;
            this._clearChunkNotice({ onlyTransient: false });
            this._setChunkProgress({
              active: false,
              status: 'idle',
              analyzed: 0,
              done: 0,
              total: 0,
              message: '',
            });
            this._refreshUiChunks({ force: true });
            if (this.ui && this.isPlaybackActive() && typeof this.ui.showToast === 'function') {
              this.ui.showToast(t('toastChunkCacheCleared', undefined, 'Chunk cache cleared'));
            }
            const s = this._getEffectiveSettings();
            const hydrateKey = this._getCurrentChunkHydrateKey();
            const allowAutoRegen =
              s.enabled !== false &&
              s.chunkEnabled &&
              this.isPlaybackActive() &&
              s.chunkApi?.autoPreprocess !== false &&
              (!hydrateKey || !this._chunkReadOnlyKeys.has(hydrateKey));
            if (allowAutoRegen) {
              this._maybeRunChunkPipeline({ force: true });
            }
            this._pushStateToSidePanel({ forceChunkHighlights: true });
            safeSendResponse({ ok: true });
          } catch (err) {
            safeSendResponse({
              ok: false,
              error: String(err && err.message ? err.message : err),
            });
          }
        })();
        return true;
      }

      if (message.type === 'DLP_APPLY_AI_SYNC') {
        try {
          const result = {
            startOffset: message.startOffset,
            endOffset: message.endOffset,
            matchedCount: message.matchedCount,
            model: message.model,
          };
          this.adapter.applyAiSyncResult(result, { forceEnable: true });
          const currentEpKey = this._currentPlaybackEpisodeKey();
          if (!this._isTabScopedAiModes) {
            this._lastAiSyncEnabled = true;
          }
          this._setAiSyncState({ enabled: true, enabledEpisodeKey: currentEpKey });
          saveEpisodeAiSync(this._currentEpisodeKey(), result, this.platform.id).catch(() => {});
          const sStr = this._formatOffset(message.startOffset || 0);
          if (this.ui && typeof this.ui.showToast === 'function') {
            this.ui.showToast(t('toastAiSyncDone', [sStr], `AI Auto-Sync complete · Saved (${sStr})`));
          }
          safeSendResponse({ ok: true });
        } catch (err) {
          safeSendResponse({
            ok: false,
            error: String(err && err.message ? err.message : err),
          });
        }
      }
    });
  }

  async _openSidePanel() {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'DLP_TOGGLE_SIDE_PANEL' });
      if (!res || !res.ok) {
        log('Side panel toggle rejected:', res?.error || 'unknown');
        if (this.ui && typeof this.ui.showToast === 'function') {
          const shortcut = typeof res?.shortcut === 'string' ? res.shortcut.trim() : '';
          this.ui.showToast(
            shortcut
              ? t('toastOpenPanelShortcut', [shortcut], `Press ${shortcut} to open the Side Panel`)
              : t(
                  'toastOpenPanelMenu',
                  undefined,
                  "Open the Side Panel via Chrome's menu or chrome://extensions/shortcuts"
                )
          );
        }
      }
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      log('Side panel toggle error:', msg);
      if (this.ui && typeof this.ui.showToast === 'function') {
        const isInvalidated = /context invalidated/i.test(msg);
        this.ui.showToast(
          isInvalidated
            ? t('toastExtReloaded', undefined, 'Extension updated. Please refresh this page.')
            : t(
                'toastOpenPanelGeneric',
                undefined,
                "Open the Side Panel via Chrome's menu or extension shortcut"
              )
        );
      }
    }
  }

  async _mountUiIfAvailable() {
    try {
      const uiMod = await import('../ui/app-ui.js');
      const uiSettingsProxy = {
        get: () => this._getEffectiveSettings(),
        update: (patch, platformId) => this.settings.update(patch, platformId),
        updateTrack: (slot, patch, platformId) => this.settings.updateTrack(slot, patch, platformId),
      };
      const uiOptions = {
        settings: uiSettingsProxy,
        triggerAnchor: this.platform.triggerAnchor,
        theme: this.platform.theme || null,
        onOpenSidePanel: () => this._openSidePanel(),
        onToggleChunk: (nextEnabled) => {
          this._setChunkEnabled(Boolean(nextEnabled));
        },
        onToggleSentenceReflow: () => {
          this.handleToggleSentenceReflow();
        },
        onDragEnd: () => {
          this._pushStateToSidePanel();
        },
        getCueChunks: (cueOrId) => this._getCueChunksForOverlay(cueOrId),
        onHoverPause: () => this._handleChunkHoverPause(),
        onHoverResume: () => this._handleChunkHoverResume(),
        onLookupWord: (payload) => this._handleChunkWordLookup(payload),
        onPromoteWord: (payload) => this._handleChunkPromoteWord(payload),
        onRemoveChunk: (payload) => this._handleChunkRemove(payload),
        onClearChunkItemCache: (payload) => this._clearChunkCacheItem(payload),
        onClearChunkCacheItem: (payload) => this._clearChunkCacheItem(payload),
        onChunkSearch: (payload) => this._handleChunkOpenSearch(payload),
        onOpenSearch: (payload) => this._handleChunkOpenSearch(payload),
        onReplayCue: (cue) => this.playSingleCueReplay(cue),
        onRestorePlayerFocus: () => this._focusVideoPlayer(),
      };

      if (uiMod && typeof uiMod.createAppUI === 'function') {
        this.ui = uiMod.createAppUI(uiOptions);
      } else if (uiMod && typeof uiMod.AppUI === 'function') {
        this.ui = new uiMod.AppUI(uiOptions);
        if (typeof this.ui.mount === 'function') {
          this.ui.mount();
        }
      }

      if (this.ui) {
        this._syncUi();
        if (this._getEffectiveSettings().chunkEnabled && this.isPlaybackActive()) {
          this._maybeRunChunkPipeline();
        }
        log('Shadow DOM overlay mounted');
      }
    } catch (err) {
      console.error('[Lingsody] UI mount failed:', err);
    }
  }

  _dismissHover(opts = { resume: false }) {
    if (!this.ui) return;
    if (typeof this.ui.dismissChunkHover === 'function') {
      this.ui.dismissChunkHover(opts);
    } else if (typeof this.ui.dismissHover === 'function') {
      this.ui.dismissHover(opts);
    }
  }

  _refreshUiChunks({ force = false } = {}) {
    if (this.ui && typeof this.ui.refreshChunks === 'function') {
      this.ui.refreshChunks({ force });
    }
  }

  _syncPreferencesToAdapter() {
    const s = this.settings.get();
    this.adapter.setPreferences({
      primary: s.primary.language,
      secondary: s.secondary.language,
    });
  }

  _syncUi() {
    if (!this.ui || typeof this.ui.sync !== 'function') return;
    this.ui.sync({
      playbackActive: this.isPlaybackActive(),
      settings: this._getEffectiveSettings(),
      adapterState: this.adapter.getState(),
      currentTime: this.clock.getTime(),
    });
  }

  async _restoreCachedAiSyncForCurrentRoute() {
    const pathname = this._getCurrentRoute();
    if (!this.isPlaybackRoute(pathname)) return;
    const epKey = this._currentEpisodeKey(pathname);
    if (!epKey) return;
    const cached = await loadEpisodeAiSync(epKey, this.platform.id);
    if (!cached || this._getCurrentRoute() !== pathname) return;
    const current = this.adapter.getState().aiSync;
    if (
      current &&
      current.active &&
      current.startOffset === cached.startOffset &&
      current.endOffset === cached.endOffset
    ) {
      return;
    }
    this.adapter.applyAiSyncResult(cached, { forceEnable: false });
  }

  async _loadBookmarksForCurrentRoute() {
    const pathname = this._getCurrentRoute();
    if (!this.isPlaybackRoute(pathname)) {
      this._starredKeys = new Set();
      return this._starredKeys;
    }
    const epKey = this._currentEpisodeKey(pathname);
    if (!epKey) {
      this._starredKeys = new Set();
      return this._starredKeys;
    }
    const loaded = await loadEpisodeBookmarks(epKey, this.platform.id);
    if (this._getCurrentRoute() !== pathname) return this._starredKeys;
    this._starredKeys = loaded;
    if (this._starredKeys.size === 0 && this._bookmarkFilterActive) {
      this._bookmarkFilterActive = false;
      this._cancelBookmarkClipPlayback();
      this._pushStateToSidePanel();
    }
    return this._starredKeys;
  }

  _clearSeekAnchor() {
    this._anchoredCueId = null;
    this._anchoredCueStart = 0;
    this._anchoredCueEnd = 0;
    this._anchorSetAt = 0;
    this._anchorExpiry = 0;
    this._anchorSettled = false;
  }

  _setSeekAnchor(cue, now = Date.now()) {
    if (!cue) {
      this._clearSeekAnchor();
      return;
    }
    this._anchoredCueId = cue.id || cue.cueId || null;
    this._anchoredCueStart = Number.isFinite(cue.start) ? cue.start : 0;
    this._anchoredCueEnd = Number.isFinite(cue.end) ? cue.end : this._anchoredCueStart;
    this._anchorSetAt = now;
    this._anchorExpiry = now + 2500;
    this._anchorSettled = false;
  }

  _resolveActiveSeekAnchor(primaryCues, time, now = Date.now()) {
    if (!this._anchoredCueId || now > this._anchorExpiry) return null;
    if (!this._anchorSettled) return this._anchoredCueId;
    const idx = cueIndexAt(primaryCues, time);
    const curCue = idx >= 0 ? primaryCues[idx] : null;
    if (curCue && curCue.id === this._anchoredCueId) {
      return this._anchoredCueId;
    }
    if (time >= this._anchoredCueStart - 0.5 && time <= this._anchoredCueEnd + 0.12) {
      return this._anchoredCueId;
    }
    this._clearSeekAnchor();
    return null;
  }

  _getActiveAudioTrack(state) {
    const adapterAudio = state?.audioTrack;
    if (adapterAudio && (adapterAudio.language || adapterAudio.label)) {
      return adapterAudio;
    }
    const clockSnap =
      this.clock && typeof this.clock.getSnapshot === 'function' ? this.clock.getSnapshot() : null;
    const clockAudio = clockSnap?.audioTrack;
    if (clockAudio && (clockAudio.language || clockAudio.label)) {
      return clockAudio;
    }
    return null;
  }

  _isPrimaryTrackEnglish(state) {
    const primary = state?.primary;
    const cues = primary?.cues || [];
    const audioTrack = this._getActiveAudioTrack(state);
    const sig = `${state?.generation || 0}|${primary?.track?.id || ''}|${primary?.track?.language || ''}|${cues.length}|${audioTrack?.language || ''}|${audioTrack?.label || ''}`;
    if (sig !== this._rhythmTrackSig) {
      this._rhythmTrackSig = sig;
      this._rhythmPrimaryIsEnglish = isRhythmLanguageEligible({
        primaryTrack: primary?.track || null,
        primaryCues: cues,
        audioTrack,
      });
    }
    return this._rhythmPrimaryIsEnglish;
  }

  _isRhythmRepeatReplayActive(currentTime, primaryCue) {
    if (this._activeClipStop) {
      if (this._activeClipStop.isSubtitleReplay) {
        return Boolean(primaryCue && primaryCue.id === this._activeClipStop.clipId);
      }
      return Boolean(
        this._activeClipStop.armed ||
          (currentTime >= this._activeClipStop.start - 0.5 &&
            currentTime <= this._activeClipStop.end + 0.5)
      );
    }

    const target = this._rhythmRepeatCue;
    if (!target) return false;

    const matchesCue =
      Boolean(primaryCue && primaryCue.id === target.id) ||
      (currentTime >= target.start - 0.25 && currentTime <= target.end + 0.15);

    if (!this._rhythmRepeatLanded) {
      if (matchesCue) {
        this._rhythmRepeatLanded = true;
        return true;
      }
      const timeoutMs = Number.isFinite(this.platform.capabilities?.rhythmRepeatSeekTimeoutMs)
        ? this.platform.capabilities.rhythmRepeatSeekTimeoutMs
        : 4000;
      if (Date.now() - this._rhythmRepeatSetAt > timeoutMs) {
        this._rhythmRepeatCue = null;
      }
      return false;
    }

    if (
      (primaryCue && primaryCue.id !== target.id) ||
      currentTime > target.end + 0.15 ||
      currentTime < target.start - 0.5
    ) {
      this._rhythmRepeatCue = null;
      this._rhythmRepeatLanded = false;
      return false;
    }
    return true;
  }

  _cancelBookmarkClipPlayback() {
    this._clipPlaySeq += 1;
    this._activeClipStop = null;
    this._lastFinishedBookmarkClip = null;
    this._lastFinishedSubtitleReplay = null;
  }

  _checkRoute() {
    const currentRoute = this._getCurrentRoute();
    if (currentRoute !== this._lastPathname) {
      const nextEpKey = this._currentEpisodeKey(currentRoute);
      const episodeChanged = nextEpKey !== this._lastEpisodeKey;
      this._lastPathname = currentRoute;
      this._lastEpisodeKey = nextEpKey;
      if (episodeChanged || !this.isPlaybackRoute()) {
        this._resetAiSyncOnEpisodeChange();
      }
      this._clearSeekAnchor();
      this._rhythmRepeatCue = null;
      this._rhythmRepeatLanded = false;
      this._rhythmTrackSig = '';
      this._bookmarkFilterActive = false;
      this._starredKeys = new Set();
      this._cancelBookmarkClipPlayback();
      this._resetChunkStateForEpisode({ episodeChanged });
      this._lastPushedPrimaryIndex = -2;
      this._lastPushedPaused = null;
      this._lastPushedTimeAt = 0;
      if (this.isPlaybackRoute()) {
        this.clock.requestSync();
      }
      this.adapter.requestSync();
      this._syncUi();
      this._restoreCachedAiSyncForCurrentRoute();
      this._loadBookmarksForCurrentRoute();
      if (this._getEffectiveSettings().chunkEnabled && this.isPlaybackActive()) {
        this._maybeRunChunkPipeline();
      }
      this._pushStateToSidePanel({ forceChunkHighlights: true });
    }
  }

  _startTickLoop() {
    const tick = () => {
      if (this.ui && this.isPlaybackActive() && this.isEnabled()) {
        const currentTime = this.clock.getTime();
        const state = this.adapter.getState();
        const adShowing = this._isAdShowing(state);
        const primaryCues = state.primary.cues;
        const secondaryCues = state.secondary.cues;
        const pIdx = adShowing ? -1 : cueIndexAt(primaryCues, currentTime);
        const sIdx = adShowing ? -1 : cueIndexAt(secondaryCues, currentTime);
        const primaryCue = pIdx >= 0 ? primaryCues[pIdx] : null;
        const secondaryCue = sIdx >= 0 ? secondaryCues[sIdx] : null;
        const paused = this.clock.isPaused();
        const seeking = this.clock.isSeeking();
        const nowMs = Date.now();

        // Auto-release seek anchor once playback settles and moves past the anchored cue
        if (this._anchoredCueId) {
          if (nowMs > this._anchorExpiry) {
            this._clearSeekAnchor();
          } else if (!seeking) {
            if (primaryCue && primaryCue.id === this._anchoredCueId) {
              this._anchorSettled = true;
            } else if (
              this._anchorSettled &&
              ((primaryCue && primaryCue.id !== this._anchoredCueId) ||
                currentTime > this._anchoredCueEnd + 0.12 ||
                currentTime < this._anchoredCueStart - 0.5)
            ) {
              this._clearSeekAnchor();
            }
          }
        }

        const primaryIsEnglish = this._isPrimaryTrackEnglish(state);
        const isRepeatReplay = this._isRhythmRepeatReplayActive(currentTime, primaryCue);
        const video = typeof this.clock.getVideo === 'function' ? this.clock.getVideo() : null;
        const playbackRate =
          video && Number.isFinite(video.playbackRate) && video.playbackRate > 0
            ? video.playbackRate
            : 1;

        if (typeof this.ui.renderTime === 'function') {
          this.ui.renderTime({
            currentTime,
            primaryCue,
            secondaryCue,
            primaryIndex: pIdx,
            primaryIsEnglish,
            isRepeatReplay,
            isReplayActive: Boolean(this._activeClipStop),
            playbackRate,
          });
        }

        if (
          !adShowing &&
          this._getEffectiveSettings().chunkEnabled &&
          primaryCues.length > 0 &&
          pIdx >= 0 &&
          pIdx !== this._lastChunkCheckIdx
        ) {
          this._lastChunkCheckIdx = pIdx;
          this._maybeRunChunkPipeline();
        }

        if (!adShowing && this._activeClipStop) {
          const tracker = this._activeClipStop;
          const action = stepBookmarkClipTracker(tracker, {
            currentTime,
            paused,
            seeking,
            nowMs,
          });
          if (action === 'pause') {
            this._activeClipStop = null;
            this._clearSeekAnchor();
            if (tracker.isSubtitleReplay) {
              this._lastFinishedSubtitleReplay = {
                id: tracker.clipId,
                start: tracker.start,
                end: tracker.end,
                finishedAt: nowMs,
                sawPaused: paused,
              };
            } else {
              this._lastFinishedBookmarkClip = {
                id: tracker.clipId,
                start: tracker.start,
                end: tracker.end,
                startIndex: tracker.startIndex,
                endIndex: tracker.endIndex,
                finishedAt: nowMs,
                sawPaused: paused,
              };
            }
            this.clock.pause();
          } else if (action === 'resume') {
            Promise.resolve(this.clock.resume()).catch(() => {});
          } else if (action === 'cancel') {
            this._activeClipStop = null;
          }
        } else if (this._lastFinishedBookmarkClip) {
          if (paused) {
            this._lastFinishedBookmarkClip.sawPaused = true;
          } else if (
            this._lastFinishedBookmarkClip.sawPaused ||
            nowMs - this._lastFinishedBookmarkClip.finishedAt > 1500
          ) {
            this._lastFinishedBookmarkClip = null;
          }
        } else if (this._lastFinishedSubtitleReplay) {
          if (paused) {
            this._lastFinishedSubtitleReplay.sawPaused = true;
          } else if (
            this._lastFinishedSubtitleReplay.sawPaused ||
            nowMs - this._lastFinishedSubtitleReplay.finishedAt > 1500
          ) {
            this._lastFinishedSubtitleReplay = null;
          }
        }

        const panelPrimaryIndex = this._resolvePanelPrimaryIndex(
          primaryCues,
          pIdx,
          currentTime,
          adShowing
        );

        const shouldPushTime =
          panelPrimaryIndex !== this._lastPushedPrimaryIndex ||
          paused !== this._lastPushedPaused ||
          (!paused && nowMs - this._lastPushedTimeAt >= 2000);

        if (shouldPushTime) {
          this._lastPushedPrimaryIndex = panelPrimaryIndex;
          this._lastPushedPaused = paused;
          this._lastPushedTimeAt = nowMs;
          safeRuntimeSend({
            type: 'DLP_TIME_UPDATE',
            platformId: this.platform.id,
            episodeKey: this._currentEpisodeKey(),
            pathname: this._getCurrentRoute(),
            paused,
            currentTime,
            primaryIndex: panelPrimaryIndex,
            hasCues: primaryCues.length > 0,
          });
        }
      }
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  handleTogglePlayPause() {
    if (this._chunkPromptActiveKey || this._reflowPromptActiveKey) return;
    this._hoverPausedByChunk = false;
    if (this.clock.isPaused()) {
      Promise.resolve(this.clock.resume()).catch(() => {});
    } else {
      this._cancelBookmarkClipPlayback();
      this.clock.pause();
    }
  }

  handleHotkeyAction(action) {
    if (action === 'previous' || action === 'repeat' || action === 'next') {
      this.handleSeekAction(action);
    } else if (action === 'toggleBookmark') {
      this.handleToggleCurrentBookmark();
    } else if (action === 'toggleBookmarkFilter') {
      this.handleToggleBookmarkFilter();
    } else if (action === 'toggleChunk') {
      this.handleToggleChunkMode();
    } else if (action === 'toggleRhythm') {
      this.handleToggleRhythmMode();
    } else if (action === 'toggleSentenceReflow') {
      this.handleToggleSentenceReflow();
    } else if (action === 'togglePrimaryHide') {
      this.handleToggleSubtitleHide('primary');
    } else if (action === 'toggleSecondaryHide') {
      this.handleToggleSubtitleHide('secondary');
    } else if (action === 'moveSubtitlesUp') {
      this.handleSubtitleVerticalNudge(2);
    } else if (action === 'moveSubtitlesDown') {
      this.handleSubtitleVerticalNudge(-2);
    } else if (action === 'syncBack01') {
      this.handleSyncNudge(-0.1);
    } else if (action === 'syncForward01') {
      this.handleSyncNudge(0.1);
    } else if (action === 'syncBack001') {
      this.handleSyncNudge(-0.01);
    } else if (action === 'syncForward001') {
      this.handleSyncNudge(0.01);
    } else if (action === 'syncReset') {
      this.resetSync();
    }
  }

  async handleToggleCurrentBookmark() {
    const primaryCues = this.adapter.getState().primary.cues;
    if (!primaryCues || primaryCues.length === 0) {
      if (this.ui && typeof this.ui.showToast === 'function') {
        this.ui.showToast(t('toastBookmarkNoCues', undefined, 'No subtitles loaded to bookmark'));
      }
      return;
    }

    const time = this.clock.getTime();
    const activeIdx = cueIndexAt(primaryCues, time);
    let cue = activeIdx >= 0 ? primaryCues[activeIdx] : null;

    // If pressed shortly after a line just finished (within 4.0s gap), bookmark that recent cue
    if (!cue) {
      const recent = targetCue(primaryCues, time, null, 'repeat');
      if (recent && time >= recent.start && time - recent.end <= 4.0) {
        cue = recent;
      }
    }

    if (!cue) {
      if (this.ui && typeof this.ui.showToast === 'function') {
        this.ui.showToast(
          t('toastBookmarkNoCurrent', undefined, 'No active subtitle at the current time to bookmark')
        );
      }
      return;
    }

    const bookmarkKey = cueBookmarkKey(cue);
    if (!bookmarkKey) return;

    const epKey = this._currentEpisodeKey();
    if (!epKey) return;

    const current = await loadEpisodeBookmarks(epKey, this.platform.id);
    const next = new Set(current);
    const wasStarred = next.has(bookmarkKey);
    if (wasStarred) {
      next.delete(bookmarkKey);
    } else {
      next.add(bookmarkKey);
    }
    await saveEpisodeBookmarks(epKey, next, this.platform.id);
    this._starredKeys = next;

    if (next.size === 0 && this._bookmarkFilterActive) {
      this._bookmarkFilterActive = false;
      this._cancelBookmarkClipPlayback();
      this._pushStateToSidePanel();
    }

    const flatText = String(cue.text || '').replace(/\s+/g, ' ').trim();
    const snippet = flatText.length > 26 ? `${flatText.slice(0, 26)}…` : flatText;
    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(
        wasStarred
          ? t('toastBookmarkRemoved', [snippet], `☆ Removed bookmark: "${snippet}"`)
          : t('toastBookmarkAdded', [snippet], `★ Bookmarked: "${snippet}"`)
      );
    }
  }

  async handleToggleBookmarkFilter() {
    if (this._bookmarkFilterActive) {
      this._bookmarkFilterActive = false;
      this._clearSeekAnchor();
      this._rhythmRepeatCue = null;
      this._rhythmRepeatLanded = false;
      this._cancelBookmarkClipPlayback();
      this._pushStateToSidePanel();
      if (this.ui && typeof this.ui.showToast === 'function') {
        this.ui.showToast(t('toastBookmarkFilterOff', undefined, 'Bookmark filter OFF (all subtitles)'));
      }
      return;
    }

    await this._loadBookmarksForCurrentRoute();
    const primaryCues = this.adapter.getState().primary.cues || [];
    const clips = buildBookmarkClips(primaryCues, this._starredKeys);
    const starredCount = clips.reduce((sum, c) => sum + (c.cueCount || 1), 0);

    if (clips.length === 0 || starredCount === 0) {
      if (this.ui && typeof this.ui.showToast === 'function') {
        const hk = this.settings.get().hotkeys?.toggleBookmark;
        const hint =
          hk && hk.enabled && hk.code
            ? t('toastBookmarkAddHint', [formatKeyCode(hk.code)], ' (Press $1 to bookmark)')
            : '';
        this.ui.showToast(t('toastBookmarkNone', [hint], 'No saved bookmarks$1'));
      }
      return;
    }

    this._bookmarkFilterActive = true;
    this._clearSeekAnchor();
    this._pushStateToSidePanel();
    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(
        t('toastBookmarkFilterOn', [String(starredCount)], `★ Bookmark filter ON (${starredCount} saved)`)
      );
    }
  }

  async handleToggleChunkMode() {
    const next = !Boolean(this._getEffectiveSettings().chunkEnabled);
    await this._setChunkEnabled(next);
    this._focusVideoPlayer();
  }

  async handleToggleSentenceReflow() {
    if (!this.platform.capabilities?.supportsSentenceReflow) return;
    const next = !Boolean(this.settings.get().sentenceReflow);
    await this.settings.update({ sentenceReflow: next });
    this._focusVideoPlayer();
  }

  async handleToggleRhythmMode() {
    const s = this.settings.get();
    const next = !Boolean(s.rhythm?.enabled);
    await this.settings.updateRhythm({ enabled: next });
    this._focusVideoPlayer();
    if (this.ui && typeof this.ui.showToast === 'function') {
      const primaryBlocked = Boolean(s.primary?.language === 'none' || s.primary?.hidden);
      const msg = next
        ? primaryBlocked
          ? t(
              'toastRhythmOnWaiting',
              undefined,
              'Rhythm Mode ON (activates when primary subtitle is visible)'
            )
          : t('toastRhythmOn', undefined, 'Rhythm Mode ON')
        : t('toastRhythmOff', undefined, 'Rhythm Mode OFF');
      this.ui.showToast(msg);
    }
  }

  async handleToggleSubtitleHide(slot) {
    const current = Boolean(this.settings.get()[slot]?.hidden);
    const next = !current;
    if (slot === 'primary' && next) {
      this._dismissHover({ resume: true });
      this._hoverPausedByChunk = false;
    }
    await this.settings.updateTrack(slot, { hidden: next });
    if (slot === 'primary' && next) {
      this._focusVideoPlayer();
    }
    const label =
      slot === 'primary'
        ? t('slotPrimary', undefined, 'Primary')
        : t('slotSecondary', undefined, 'Secondary');
    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(
        t('toastHideToggle', [label, next ? 'ON' : 'OFF'], `Hide ${label} subtitles ${next ? 'ON' : 'OFF'}`)
      );
    }
  }

  async handleSubtitleVerticalNudge(deltaPct) {
    const s = this.settings.get();
    const primaryVisible = !s.primary?.hidden;
    const hasSecondary = Boolean(s.secondary && s.secondary.language !== 'none');
    const secondaryVisible = hasSecondary && !s.secondary?.hidden;

    if (!primaryVisible && !secondaryVisible) {
      if (this.ui && typeof this.ui.showToast === 'function') {
        const hk = s.hotkeys?.togglePrimaryHide;
        const hint =
          hk && hk.enabled && hk.code
            ? t('toastUnhideKeyHint', [formatKeyCode(hk.code)], ' (Press $1 to unhide)')
            : t('toastUnhideGenericHint', undefined, '. Please unhide subtitles first.');
        this.ui.showToast(
          t('toastHiddenCannotMove', [hint], 'Subtitles are hidden and cannot be moved$1')
        );
      }
      return;
    }

    const patch = {};
    let nextPrimary = null;
    let nextSecondary = null;

    if (primaryVisible && secondaryVisible) {
      const prevPrimary = Number(s.primary?.verticalPos ?? 10);
      nextPrimary = Math.max(0, Math.min(90, Math.round(prevPrimary + deltaPct)));
      const appliedDelta = nextPrimary - prevPrimary;
      const prevSecondary = Number(s.secondary.verticalPos ?? 22);
      nextSecondary = Math.max(0, Math.min(90, Math.round(prevSecondary + appliedDelta)));
      patch.primary = { verticalPos: nextPrimary };
      patch.secondary = { verticalPos: nextSecondary };
    } else if (primaryVisible) {
      const prevPrimary = Number(s.primary?.verticalPos ?? 10);
      nextPrimary = Math.max(0, Math.min(90, Math.round(prevPrimary + deltaPct)));
      patch.primary = { verticalPos: nextPrimary };
    } else {
      const prevSecondary = Number(s.secondary?.verticalPos ?? 22);
      nextSecondary = Math.max(0, Math.min(90, Math.round(prevSecondary + deltaPct)));
      patch.secondary = { verticalPos: nextSecondary };
    }

    await this.settings.update(patch);

    if (this.ui && typeof this.ui.showToast === 'function') {
      const dir =
        deltaPct > 0
          ? t('dirUp', undefined, 'up')
          : t('dirDown', undefined, 'down');
      let msg;
      if (nextPrimary !== null && nextSecondary !== null) {
        msg = t(
          'toastPosBoth',
          [dir, String(nextPrimary), String(nextSecondary)],
          `Moved subtitles ${dir} (Primary ${nextPrimary}% · Secondary ${nextSecondary}%)`
        );
      } else if (nextPrimary !== null) {
        msg = t(
          'toastPosPrimary',
          [dir, String(nextPrimary)],
          `Moved primary subtitle ${dir} (Bottom ${nextPrimary}%)`
        );
      } else {
        msg = t(
          'toastPosSecondary',
          [dir, String(nextSecondary)],
          `Moved secondary subtitle ${dir} (Bottom ${nextSecondary}%)`
        );
      }
      this.ui.showToast(msg);
    }
  }

  _formatOffset(sec) {
    const rounded = Math.round(sec * 100) / 100;
    return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(2)}s`;
  }

  handleSyncNudge(deltaSec) {
    const next = this.adapter.nudgeManualSync(deltaSec);
    const stepStr = this._formatOffset(deltaSec);
    const totalStr = this._formatOffset(next);
    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(
        t('toastSyncStep', [stepStr, totalStr], `Subtitle sync ${stepStr} (Total ${totalStr})`)
      );
    }
  }

  syncToCue(cue) {
    const nowTime = this.clock.getTime();
    const next = this.adapter.syncCueToTime(cue, nowTime);
    const totalStr = this._formatOffset(next);
    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(
        t('toastSyncAlignedHere', [totalStr], `Aligned subtitle to current time (${totalStr})`)
      );
    }
  }

  resetSync() {
    this.adapter.resetAllSync();
    removeEpisodeAiSync(this._currentEpisodeKey(), this.platform.id).catch(() => {});
    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(t('toastSyncReset', undefined, 'Subtitle sync reset to original'));
    }
  }

  _resolveSeekTimeForCue(cue, { resume = null } = {}) {
    const start = Number(cue?.start) || 0;
    const willBePaused = typeof resume === 'boolean' ? !resume : this.clock.isPaused();
    if (!willBePaused) return start;
    // While paused, video frame PTS rounding (e.g. 23.976fps = 41.7ms/frame) can land
    // 1-40ms before cue.start, leaving cueIndexAt() === -1 (blank subtitle & no highlight).
    const maxOffset = Number.isFinite(this.platform.capabilities?.pausedSeekSafetyOffsetSec)
      ? this.platform.capabilities.pausedSeekSafetyOffsetSec
      : 0.06;
    const span = Number.isFinite(cue?.end) ? Math.max(0, Number(cue.end) - start) : 0;
    const nudge = span > 0 ? Math.min(maxOffset, span * 0.25) : Math.min(0.04, maxOffset);
    return start + nudge;
  }

  async seekToCue(cue) {
    if (!cue || !Number.isFinite(cue.start)) return;
    this._cancelBookmarkClipPlayback();
    this._rhythmRepeatCue = null;
    this._rhythmRepeatLanded = false;
    this._dismissHover({ resume: false });
    this._hoverPausedByChunk = false;
    this._setSeekAnchor(cue);
    const targetTime = this._resolveSeekTimeForCue(cue);
    const res = await this.clock.seek(targetTime, { cueId: cue.id });
    if (this._anchoredCueId === cue.id && res && res.status === 'settled') {
      this._anchorSettled = true;
    }
    log(`Seek cue -> ${targetTime.toFixed(2)}s (${res?.status || 'ok'})`, String(cue.text || '').slice(0, 40));
  }

  async playBookmarkClip(clip) {
    if (!clip || !Number.isFinite(clip.start)) return;
    const token = ++this._clipPlaySeq;
    const nowMs = Date.now();
    const tracker = createBookmarkClipTracker(clip, token, nowMs);
    if (!tracker) return;

    this._lastFinishedBookmarkClip = null;
    this._lastFinishedSubtitleReplay = null;
    this._rhythmRepeatCue = null;
    this._rhythmRepeatLanded = false;
    this._activeClipStop = tracker;
    const anchorId = clip.id || clip.cueId || null;
    this._setSeekAnchor({ id: anchorId, start: clip.start, end: clip.end }, nowMs);

    const res = await this.clock.seek(clip.start, {
      cueId: clip.cueId || clip.id || null,
      resume: true,
    });

    if (!this._activeClipStop || this._activeClipStop.token !== token) return;
    if (
      res &&
      (res.status === 'cancelled' ||
        res.status === 'superseded' ||
        res.status === 'failed' ||
        res.status === 'timeout')
    ) {
      this._activeClipStop = null;
      return;
    }
    if (this._anchoredCueId === anchorId) {
      this._anchorSettled = true;
    }

    if (this.clock.isPaused()) {
      await Promise.resolve(this.clock.resume());
    }
    if (!this._activeClipStop || this._activeClipStop.token !== token) return;

    this._activeClipStop.armed = true;
    this._activeClipStop.armedAt = Date.now();
    log(
      `Play bookmark clip ${tracker.start.toFixed(2)}s -> ${tracker.stopAt.toFixed(2)}s (cues=${clip.cueCount || 1})`
    );
  }

  async handleSeekAction(direction) {
    const primaryCues = this.adapter.getState().primary.cues;
    if (!primaryCues || primaryCues.length === 0) {
      log(`Hotkey [${direction}] ignored: no primary cues loaded yet`);
      return;
    }

    const now = Date.now();
    const time = this.clock.getTime();
    const activeAnchor = this._resolveActiveSeekAnchor(primaryCues, time, now);

    if (this._bookmarkFilterActive) {
      const bookmarkClips = buildBookmarkClips(primaryCues, this._starredKeys);
      if (bookmarkClips.length === 0) {
        if (this.ui && typeof this.ui.showToast === 'function') {
          this.ui.showToast(t('toastBookmarkNoTarget', undefined, 'No bookmarked subtitles to jump to'));
        }
        return;
      }
      const clip = resolveBookmarkSeekTarget(bookmarkClips, {
        time,
        activeAnchor,
        finishedClip: this._lastFinishedBookmarkClip,
        direction,
      });
      if (!clip) return;
      await this.playBookmarkClip(clip);
      return;
    }

    const finishedSubtitleReplay = this._lastFinishedSubtitleReplay;
    const effectiveAnchor = activeAnchor || (finishedSubtitleReplay ? finishedSubtitleReplay.id : null);
    const resumedFromAutoPause = Boolean(finishedSubtitleReplay);

    this._cancelBookmarkClipPlayback();
    this._dismissHover({ resume: false });
    this._hoverPausedByChunk = false;

    const cue = targetCue(primaryCues, time, effectiveAnchor, direction);
    if (!cue) return;

    // '/' (repeat) performs a 1-shot cue replay with auto-pause at cue.end - 0.025s
    if (direction === 'repeat') {
      await this.playSingleCueReplay(cue);
      return;
    }

    this._setSeekAnchor(cue, now);
    this._rhythmRepeatCue = { id: cue.id, start: cue.start, end: cue.end };
    this._rhythmRepeatSetAt = now;
    this._rhythmRepeatLanded = false;

    const seekOpts = { cueId: cue.id };
    if (resumedFromAutoPause) {
      seekOpts.resume = true;
    }
    const targetTime = this._resolveSeekTimeForCue(cue, {
      resume: resumedFromAutoPause ? true : null,
    });
    const res = await this.clock.seek(targetTime, seekOpts);
    if (this._anchoredCueId === cue.id && res && res.status === 'settled') {
      this._anchorSettled = true;
    }
    if (resumedFromAutoPause && !this.platform.capabilities?.seekHonorsResume && this.clock.isPaused()) {
      await Promise.resolve(this.clock.resume());
    }
    log(
      `Hotkey [${direction}] ${time.toFixed(2)}s -> ${targetTime.toFixed(2)}s (${res?.status || 'ok'}, landed=${Number(res?.landedTime ?? 0).toFixed(2)}s)`,
      String(cue.text || '').slice(0, 40)
    );
  }

  // ============ AI Chunk Sliding-Window Pipeline, Rewatch Modal & Overlay Interactions ============

  _getChunkApiSignature(s) {
    const cfg = s?.chunkApi || {};
    return `${cfg.provider || 'gemini'}|${cfg.apiKey || ''}|${cfg.model || ''}|${cfg.autoPreprocess !== false ? '1' : '0'}`;
  }

  _getChunkFilterSignature(s) {
    const cats = s?.chunkFilter?.categories || {};
    return `${cats.idiom_phrasal !== false ? '1' : '0'}${cats.spoken_expr !== false ? '1' : '0'}${cats.cultural_icon !== false ? '1' : '0'}${cats.advanced_vocab ? '1' : '0'}`;
  }

  _focusVideoPlayer() {
    if (!this.isPlaybackActive()) return;
    try {
      const host = document.getElementById('dlp-shadow-host');
      const shadowActive = host && host.shadowRoot ? host.shadowRoot.activeElement : null;
      if (shadowActive && typeof shadowActive.blur === 'function') {
        shadowActive.blur();
      }
      const active = document.activeElement;
      if (active && active !== document.body && typeof active.blur === 'function') {
        active.blur();
      }
      const video = this.clock ? this.clock.getVideo() : null;
      const target = this.platform.getPlayerFocusTarget(video);
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    } catch {
      // Ignore focus restriction errors
    }
  }

  _getCurrentTrackKey() {
    const track = this.adapter.getState().primary?.track;
    if (!track) return '';
    return this.platform.getStableTrackKey(track);
  }

  _getCurrentChunkHydrateKey() {
    const epKey = this._currentEpisodeKey();
    const trackKey = this._getCurrentTrackKey();
    if (!epKey || !trackKey) return '';
    return buildChunkCacheKey(epKey, trackKey, this.platform.id);
  }

  _cancelChunkPromptSettle() {
    if (this._chunkPromptSettleTimer) {
      clearTimeout(this._chunkPromptSettleTimer);
      this._chunkPromptSettleTimer = null;
    }
  }

  _removeChunkPromptPlayGuard() {
    if (this._chunkPromptPlayGuard) {
      document.removeEventListener('play', this._chunkPromptPlayGuard, true);
      this._chunkPromptPlayGuard = null;
    }
  }

  _dismissChunkCachePromptIfOpen() {
    this._chunkPromptActiveKey = '';
    this._removeChunkPromptPlayGuard();
    if (this.ui && typeof this.ui.dismissChunkCachePrompt === 'function') {
      this.ui.dismissChunkCachePrompt();
    }
  }

  _dismissSentenceReflowPromptIfOpen() {
    this._reflowPromptActiveKey = '';
    this._removeChunkPromptPlayGuard();
    if (this.ui && typeof this.ui.dismissSentenceReflowPrompt === 'function') {
      this.ui.dismissSentenceReflowPrompt();
    }
  }

  _showChunkOnToast(settings) {
    if (!this.ui || !this.isPlaybackActive() || typeof this.ui.showToast !== 'function') return;
    const hasKey = Boolean(String(settings?.chunkApi?.apiKey || '').trim());
    const autoPreprocess = settings?.chunkApi?.autoPreprocess !== false;
    if (!hasKey && autoPreprocess && !this._chunkMissingKeyNotified) {
      this.ui.showToast(
        t(
          'toastChunkOnNoKey',
          undefined,
          'AI Chunk Mode ON · Add a Chunk API key for AI analysis (using built-in dictionary)'
        )
      );
    } else {
      this.ui.showToast(t('toastChunkOn', undefined, 'AI Chunk Mode ON'));
    }
  }

  _willPromptSentenceReflowOnChunk(settings = this._getEffectiveSettings()) {
    if (!this.platform.capabilities?.supportsSentenceReflow) return false;
    if (!settings || settings.enabled === false || !settings.chunkEnabled) return false;
    if (settings.sentenceReflow) return false;
    if (settings.promptSentenceReflowOnChunk === false) return false;
    if (!this.isPlaybackActive()) return false;
    const epKey = this._currentEpisodeKey();
    if (!epKey || this._reflowPromptedEpisodeKeys.has(epKey)) return false;
    const primary = this.adapter.getState().primary;
    if (
      !primary ||
      primary.status !== 'ready' ||
      !primary.cues?.length ||
      !primary.track?.isAutoGenerated ||
      !isEnglishSubtitleTrack(primary.track, primary.cues)
    ) {
      return false;
    }
    return Boolean(this.ui && typeof this.ui.showSentenceReflowPrompt === 'function');
  }

  _abortChunkPipeline() {
    this._chunkRunSeq += 1;
    this._chunkInFlight = false;
    if (this._chunkPacingTimer) {
      clearTimeout(this._chunkPacingTimer);
      this._chunkPacingTimer = null;
    }
    safeRuntimeSend({ type: 'DLP_CHUNK_ABORT_ALL' });
  }

  _resetChunkStateForEpisode({ episodeChanged = true } = {}) {
    this._abortChunkPipeline();
    if (episodeChanged) {
      this._cancelChunkPromptSettle();
      this._dismissChunkCachePromptIfOpen();
      this._dismissSentenceReflowPromptIfOpen();
      this._deferredChunkOnToast = false;
      this._chunkPromptedKeys.clear();
      this._chunkReadOnlyKeys.clear();
      this._chunkContinueKeys.clear();
    }
    this._chunkCache.clear();
    this._chunkRevision += 1;
    this._lastPushedChunkCueSig = '';
    this._chunkHydratedKey = '';
    this._chunkHydratedCount = 0;
    this._chunkHydratingPromise = null;
    this._chunkQuotaStopped = false;
    this._chunkAuthError = false;
    this._chunkConsecutive429 = 0;
    this._chunkConsecutive5xx = 0;
    this._chunkServerCooldownUntil = 0;
    this._wordMeaningCache.clear();
    this._wordMeaningInFlight.clear();
    this._wordLookupFailedUntil.clear();
    this._lastChunkCheckIdx = -2;
    this._hoverPausedByChunk = false;
    this._setChunkProgress({
      active: false,
      status: 'idle',
      analyzed: 0,
      done: 0,
      total: 0,
      message: '',
    });
    this._clearChunkNotice({ onlyTransient: true });
    this._dismissHover({ resume: false });
  }

  _setChunkProgress(progress) {
    const normalized = {
      active: Boolean(progress.active),
      status: progress.status || (progress.active ? 'background' : 'idle'),
      analyzed: Number(progress.analyzed ?? progress.done ?? 0),
      done: Number(progress.done ?? progress.analyzed ?? 0),
      total: Number(progress.total ?? 0),
      message: String(progress.message || ''),
    };
    const prev = this._chunkProgress;
    if (
      prev.active === normalized.active &&
      prev.status === normalized.status &&
      prev.analyzed === normalized.analyzed &&
      prev.total === normalized.total &&
      prev.message === normalized.message
    ) {
      return;
    }
    this._chunkProgress = normalized;
    this._pushStateToSidePanel();
  }

  _setChunkNotice({ text, variant = 'warn', transient = true, autoDismissMs = 0 }) {
    if (this._chunkNoticeTimer) {
      clearTimeout(this._chunkNoticeTimer);
      this._chunkNoticeTimer = null;
    }
    const now = Date.now();
    const id = `${now}:${Math.random().toString(36).slice(2, 7)}`;
    this._chunkNotice = {
      id,
      text,
      message: text,
      variant,
      level: variant,
      transient: Boolean(transient),
      autoDismissMs: Number(autoDismissMs) || 0,
      expiresAt: autoDismissMs > 0 ? now + autoDismissMs : 0,
    };
    if (autoDismissMs > 0) {
      this._chunkNoticeTimer = setTimeout(() => {
        this._chunkNoticeTimer = null;
        if (this._chunkNotice && this._chunkNotice.id === id) {
          this._chunkNotice = null;
          this._pushStateToSidePanel();
        }
      }, autoDismissMs);
    }
    this._pushStateToSidePanel();
  }

  _clearChunkNotice({ onlyTransient = false } = {}) {
    if (!this._chunkNotice) return;
    if (onlyTransient && !this._chunkNotice.transient) return;
    if (this._chunkNoticeTimer) {
      clearTimeout(this._chunkNoticeTimer);
      this._chunkNoticeTimer = null;
    }
    this._chunkNotice = null;
    this._pushStateToSidePanel();
  }

  async _ensureChunkCacheHydrated() {
    const epKey = this._currentEpisodeKey();
    const trackKey = this._getCurrentTrackKey();
    const hydrateKey = epKey && trackKey ? buildChunkCacheKey(epKey, trackKey, this.platform.id) : '';
    if (!hydrateKey) return { ok: false, hydrateKey: '' };
    if (this._chunkHydratedKey === hydrateKey) {
      return { ok: true, hydrateKey };
    }
    if (this._chunkHydratingPromise) {
      return this._chunkHydratingPromise;
    }

    const promise = (async () => {
      const loaded = await loadEpisodeChunkCache(epKey, trackKey, this.platform.id);
      if (this._getCurrentChunkHydrateKey() !== hydrateKey) {
        return { ok: false, hydrateKey: '' };
      }

      for (const [cueId, data] of loaded.entries()) {
        if (!this._chunkCache.has(cueId) || this._chunkCache.get(cueId)?.source !== 'ai') {
          this._chunkCache.set(cueId, data);
        }
      }
      const primaryCues = this.adapter.getState().primary?.cues || [];
      const migrated = reconcileShiftedChunkCache(primaryCues, this._chunkCache);
      if (migrated > 0) {
        this._persistCurrentChunkCache();
      }
      this._chunkHydratedKey = hydrateKey;
      this._chunkHydratedCount = loaded.size;
      if (loaded.size > 0 || migrated > 0) {
        this._chunkRevision += 1;
        this._lastPushedChunkCueSig = '';
        this._refreshUiChunks({ force: false });
        this._pushStateToSidePanel({ forceChunkHighlights: true });
      }
      return { ok: true, hydrateKey };
    })().finally(() => {
      this._chunkHydratingPromise = null;
    });

    this._chunkHydratingPromise = promise;
    return promise;
  }

  async _persistCurrentChunkCache() {
    const epKey = this._currentEpisodeKey();
    const trackKey = this._getCurrentTrackKey();
    if (!epKey || !trackKey) return;
    await saveEpisodeChunkCache(epKey, trackKey, this._chunkCache, this.platform.id);
  }

  _fillFallbackForCues(cues) {
    let changed = false;
    for (const c of cues) {
      if (!c || !c.id) continue;
      const existing = this._chunkCache.get(c.id);
      if (existing && existing.source === 'ai') continue;
      const fb = lookupFallbackChunks(c.text);
      const merged = mergeAiChunksWithUserChunks(fb, existing?.chunks || []);
      this._chunkCache.set(c.id, { source: 'fallback', chunks: merged });
      changed = true;
    }
    if (changed) {
      this._chunkRevision += 1;
      this._refreshUiChunks({ force: false });
      this._pushStateToSidePanel({ forceChunkHighlights: true });
    }
  }

  _getCueChunksForOverlay(cueOrId) {
    const cueId = typeof cueOrId === 'string' ? cueOrId : cueOrId?.id || '';
    if (!cueId) return [];
    const primary = this.adapter.getState().primary;
    const cues = primary?.cues || [];
    if (!isEnglishSubtitleTrack(primary?.track, cues)) {
      return [];
    }

    const hydrateKey = this._getCurrentChunkHydrateKey();
    const s = this.settings.get();
    const autoPreprocess = s.chunkApi?.autoPreprocess !== false;

    // Never flash on-the-fly local fallback before persistent cache hydration completes
    if (!hydrateKey || this._chunkHydratedKey !== hydrateKey) {
      return [];
    }

    const entry = this._chunkCache.get(cueId);
    if (entry && Array.isArray(entry.chunks)) {
      return filterChunksBySettings(entry.chunks, s.chunkFilter);
    }

    // Block on-the-fly local fallback while rewatch or sentence-reflow modal is active, or in read-only cache mode
    if (
      this._chunkPromptActiveKey === hydrateKey ||
      Boolean(this._reflowPromptActiveKey) ||
      this._chunkReadOnlyKeys.has(hydrateKey) ||
      (!autoPreprocess && !this._chunkContinueKeys.has(hydrateKey))
    ) {
      return [];
    }

    // Instant local fallback when API key missing / quota stopped / auth failed / server cooldown
    const apiKey = String(s.chunkApi?.apiKey || '').trim();
    if (
      !apiKey ||
      this._chunkQuotaStopped ||
      this._chunkAuthError ||
      Date.now() < this._chunkServerCooldownUntil
    ) {
      const cue =
        (cueOrId && typeof cueOrId === 'object' && cueOrId.text ? cueOrId : null) ||
        cues.find((c) => c.id === cueId);
      if (cue) {
        const fb = lookupFallbackChunks(cue.text);
        this._chunkCache.set(cueId, { source: 'fallback', chunks: fb });
        this._chunkRevision += 1;
        this._pushStateToSidePanel({ forceChunkHighlights: true });
        return filterChunksBySettings(fb, s.chunkFilter);
      }
    }
    return [];
  }

  _handleChunkBatchResponse(res, requestedCues) {
    if (!res || res.aborted) return false;

    const batchEntries = res.entries || res.chunksByCueId;
    if (res.ok && batchEntries && typeof batchEntries === 'object') {
      this._chunkConsecutive429 = 0;
      this._chunkConsecutive5xx = 0;
      this._chunkServerCooldownUntil = 0;
      this._clearChunkNotice({ onlyTransient: true });
      for (const [cueId, val] of Object.entries(batchEntries)) {
        if (!cueId || !val || !Array.isArray(val.chunks)) continue;
        const existing = this._chunkCache.get(cueId);
        const merged = mergeAiChunksWithUserChunks(val.chunks, existing?.chunks || []);
        this._chunkCache.set(cueId, { source: 'ai', chunks: merged });
      }
      this._chunkRevision += 1;
      this._persistCurrentChunkCache();
      this._refreshUiChunks({ force: false });
      this._pushStateToSidePanel({ forceChunkHighlights: true });
      return true;
    }

    // Apply local dictionary fallback for the failed batch so subtitles remain interactive
    this._fillFallbackForCues(requestedCues);

    if (res.missingKey || res.noApiKey) {
      if (!this._chunkMissingKeyNotified) {
        this._chunkMissingKeyNotified = true;
        this._setChunkNotice({
          text: t('chunkNoticeNoKey', undefined, 'Chunk API key not set · Using built-in dictionary'),
          variant: 'warn',
          transient: true,
          autoDismissMs: 4500,
        });
      }
      return false;
    }

    if (res.authError || res.status === 401 || res.status === 403) {
      this._chunkAuthError = true;
      this._setChunkNotice({
        text: t('chunkNoticeAuthFail', undefined, 'Chunk API key invalid · Switched to built-in dictionary'),
        variant: 'error',
        transient: false,
        autoDismissMs: 0,
      });
      return false;
    }

    if (res.rateLimited || res.status === 429) {
      this._chunkConsecutive429 += 1;
      if (this._chunkConsecutive429 >= 2) {
        this._chunkQuotaStopped = true;
        this._setChunkNotice({
          text: t('chunkNotice429Stop', undefined, 'Chunk API quota reached (429) · Using built-in dictionary'),
          variant: 'warn',
          transient: true,
          autoDismissMs: 5500,
        });
      } else {
        this._setChunkNotice({
          text: t('chunkNotice429', undefined, 'Chunk API rate limit (429) · Supplemented with local dict'),
          variant: 'warn',
          transient: true,
          autoDismissMs: 5000,
        });
      }
      return false;
    }

    if (res.serverOverloaded || (typeof res.status === 'number' && res.status >= 500)) {
      this._chunkConsecutive5xx += 1;
      if (this._chunkConsecutive5xx >= 2) {
        this._chunkServerCooldownUntil = Date.now() + CHUNK_SERVER_COOLDOWN_MS;
      }
    }

    // Transient API delay / 5xx / timeout -> 4.5s auto-dismiss + 2-minute cooldown per episode
    const epKey = this._currentEpisodeKey() || this._getCurrentRoute();
    const lastDelayAt = this._chunkApiDelayCooldownByEpisode.get(epKey) || 0;
    const now = Date.now();
    if (now - lastDelayAt >= CHUNK_API_DELAY_COOLDOWN_MS) {
      this._chunkApiDelayCooldownByEpisode.set(epKey, now);
      this._setChunkNotice({
        text: t('chunkNoticeDelay', undefined, 'Chunk API delayed · Supplemented with local dict'),
        variant: 'warn',
        transient: true,
        autoDismissMs: 4500,
      });
    }
    return false;
  }

  _scheduleRewatchPromptIfEligible(hydrateKey) {
    const s = this._getEffectiveSettings();
    const primary = this.adapter.getState().primary;
    if (
      !s.enabled ||
      !s.chunkEnabled ||
      !this.isPlaybackActive() ||
      s.chunkApi?.promptOnCachedEpisode === false ||
      this._chunkHydratedCount <= 0 ||
      primary?.status !== 'ready' ||
      !primary?.cues?.length ||
      this._chunkPromptedKeys.has(hydrateKey) ||
      this._chunkPromptActiveKey === hydrateKey ||
      !this.ui ||
      typeof this.ui.showChunkCachePrompt !== 'function'
    ) {
      return false;
    }

    // Mark active key immediately to block on-the-fly local fallback while settling
    this._chunkPromptActiveKey = hydrateKey;
    if (this._chunkPromptSettleTimer) {
      return true;
    }

    this._chunkPromptSettleTimer = setTimeout(() => {
      this._chunkPromptSettleTimer = null;
      this._openRewatchCachePrompt(hydrateKey);
    }, CHUNK_PROMPT_SETTLE_MS);
    return true;
  }

  async _openRewatchCachePrompt(hydrateKey) {
    const s = this._getEffectiveSettings();
    const primary = this.adapter.getState().primary;
    const primaryCues = primary?.cues || [];
    if (
      !s.enabled ||
      !s.chunkEnabled ||
      !this.isPlaybackActive() ||
      this._getCurrentChunkHydrateKey() !== hydrateKey ||
      this._chunkPromptedKeys.has(hydrateKey) ||
      !this.ui ||
      typeof this.ui.showChunkCachePrompt !== 'function'
    ) {
      if (this._chunkPromptActiveKey === hydrateKey) {
        this._chunkPromptActiveKey = '';
      }
      return;
    }

    let shouldResumeAfterPrompt = !this.clock.isPaused();
    if (shouldResumeAfterPrompt) {
      this.clock.pause();
    }

    // Document capture-phase play guard: keep playback paused even across video swaps / auto-play
    this._removeChunkPromptPlayGuard();
    this._chunkPromptPlayGuard = (ev) => {
      if (this._chunkPromptActiveKey !== hydrateKey) return;
      const target = ev?.target;
      if (target && target.tagName === 'VIDEO') {
        shouldResumeAfterPrompt = true;
      }
      if (target && typeof target.pause === 'function') {
        try {
          target.pause();
        } catch {
          // Ignore
        }
      }
      this.clock.pause();
    };
    document.addEventListener('play', this._chunkPromptPlayGuard, true);

    let choice = null;
    try {
      const statsForPrompt = computeChunkSourceStats(primaryCues, this._chunkCache);
      const cachedCount = statsForPrompt.aiCount || this._chunkHydratedCount;
      const totalDialogue = primaryCues.length || cachedCount;
      choice = await this.ui.showChunkCachePrompt({
        cachedCount,
        totalCount: totalDialogue,
      });
    } finally {
      this._removeChunkPromptPlayGuard();
      if (this._chunkPromptActiveKey === hydrateKey) {
        this._chunkPromptActiveKey = '';
      }
    }

    if (!choice || choice.action === 'dismissed') {
      // Do NOT record _chunkPromptedKeys on external dismiss so prompt isn't permanently lost
      return;
    }

    // Record only after explicit user decision
    this._chunkPromptedKeys.add(hydrateKey);

    if (choice.dontAskAgain) {
      await this.settings.updateChunkApi({ promptOnCachedEpisode: false });
    }

    if (this._getCurrentChunkHydrateKey() !== hydrateKey) {
      return;
    }

    const resumePlaybackAfterPrompt = () => {
      if (!shouldResumeAfterPrompt) return;
      // Resume unconditionally (ignoring stale isPaused() lag) + 220ms safety recheck
      Promise.resolve(this.clock.resume()).catch(() => {});
      setTimeout(() => {
        if (
          !this._chunkPromptActiveKey &&
          !this._hoverPausedByChunk &&
          this.isPlaybackActive() &&
          this.clock.isPaused()
        ) {
          Promise.resolve(this.clock.resume()).catch(() => {});
        }
      }, 220);
    };

    if (choice.action === 'cacheOnly') {
      this._chunkContinueKeys.delete(hydrateKey);
      this._chunkReadOnlyKeys.add(hydrateKey);
      resumePlaybackAfterPrompt();
      this._focusVideoPlayer();
      this._refreshUiChunks({ force: false });
      this._pushStateToSidePanel();
      return;
    }

    if (choice.action === 'reanalyze') {
      this._chunkReadOnlyKeys.delete(hydrateKey);
      this._chunkContinueKeys.add(hydrateKey);
      await clearEpisodeChunkCache(
        this._currentEpisodeKey(),
        this.platform.id,
        this._getCurrentTrackKey()
      );
      this._chunkCache.clear();
      this._chunkHydratedCount = 0;
      this._chunkRevision += 1;
      this._chunkAuthError = false;
      this._chunkQuotaStopped = false;
      this._chunkConsecutive429 = 0;
      this._chunkConsecutive5xx = 0;
      this._chunkServerCooldownUntil = 0;
      this._lastChunkCheckIdx = -2;
      this._refreshUiChunks({ force: true });
      this._pushStateToSidePanel({ forceChunkHighlights: true });
      resumePlaybackAfterPrompt();
      this._focusVideoPlayer();
      this._maybeRunChunkPipeline({ force: true, forceGenerate: true, justResolvedPrompt: true });
      return;
    }

    // choice.action === 'continue'
    this._chunkReadOnlyKeys.delete(hydrateKey);
    this._chunkContinueKeys.add(hydrateKey);
    resumePlaybackAfterPrompt();
    this._focusVideoPlayer();
    this._maybeRunChunkPipeline({ force: true, forceGenerate: true, justResolvedPrompt: true });
  }

  async _openSentenceReflowPrompt(epKey) {
    const s = this._getEffectiveSettings();
    if (
      !this._willPromptSentenceReflowOnChunk(s) ||
      this._currentEpisodeKey() !== epKey ||
      this._reflowPromptActiveKey === epKey
    ) {
      return;
    }

    this._reflowPromptActiveKey = epKey;
    let shouldResumeAfterPrompt = !this.clock.isPaused();
    if (shouldResumeAfterPrompt) {
      this.clock.pause();
    }

    this._removeChunkPromptPlayGuard();
    this._chunkPromptPlayGuard = (ev) => {
      if (this._reflowPromptActiveKey !== epKey) return;
      const target = ev?.target;
      if (target && target.tagName === 'VIDEO') {
        shouldResumeAfterPrompt = true;
      }
      if (target && typeof target.pause === 'function') {
        try {
          target.pause();
        } catch {
          // Ignore
        }
      }
      this.clock.pause();
    };
    document.addEventListener('play', this._chunkPromptPlayGuard, true);

    let choice = null;
    try {
      choice = await this.ui.showSentenceReflowPrompt();
    } finally {
      this._removeChunkPromptPlayGuard();
      if (this._reflowPromptActiveKey === epKey) {
        this._reflowPromptActiveKey = '';
      }
    }

    if (!choice || choice.action === 'dismissed') {
      this._deferredChunkOnToast = false;
      return;
    }

    const resumePlaybackAfterPrompt = () => {
      if (!shouldResumeAfterPrompt) return;
      Promise.resolve(this.clock.resume()).catch(() => {});
      setTimeout(() => {
        if (
          !this._reflowPromptActiveKey &&
          !this._chunkPromptActiveKey &&
          !this._hoverPausedByChunk &&
          this.isPlaybackActive() &&
          this.clock.isPaused()
        ) {
          Promise.resolve(this.clock.resume()).catch(() => {});
        }
      }, 220);
    };

    if (choice.action === 'cancel') {
      this._deferredChunkOnToast = false;
      this._suppressNextChunkOffToast = true;
      await this._setChunkEnabled(false);
      resumePlaybackAfterPrompt();
      this._focusVideoPlayer();
      return;
    }

    this._reflowPromptedEpisodeKeys.add(epKey);

    if (choice.action === 'enableReflow') {
      this._deferredChunkOnToast = false;
      this._pendingCombinedReflowChunkToast = true;
      const patch = { sentenceReflow: true };
      if (choice.dontAskAgain) patch.promptSentenceReflowOnChunk = false;
      await this.settings.update(patch);
      resumePlaybackAfterPrompt();
      this._focusVideoPlayer();
      return;
    }

    // choice.action === 'keepOriginal'
    if (choice.dontAskAgain) {
      await this.settings.update({ promptSentenceReflowOnChunk: false });
    }
    if (this._deferredChunkOnToast) {
      this._deferredChunkOnToast = false;
      this._showChunkOnToast(this._getEffectiveSettings());
    }
    resumePlaybackAfterPrompt();
    this._focusVideoPlayer();
    this._maybeRunChunkPipeline({ force: true, justResolvedPrompt: true });
  }

  async _maybeRunChunkPipeline({ force = false, forceGenerate = false, justResolvedPrompt = false } = {}) {
    const s = this._getEffectiveSettings();
    if (!s.enabled || !s.chunkEnabled || !this.isPlaybackActive()) return;

    const primary = this.adapter.getState().primary;
    const primaryCues = primary?.cues || [];
    if (primaryCues.length === 0) return;

    // Guard 1: Never send non-English primary tracks to English chunk API
    if (!isEnglishSubtitleTrack(primary?.track, primaryCues)) return;

    // Sync route immediately so _routeTimer doesn't race with hydration/modal
    const currentRoute = this._getCurrentRoute();
    if (currentRoute !== this._lastPathname) {
      this._lastPathname = currentRoute;
      this._lastEpisodeKey = this._currentEpisodeKey(currentRoute);
    }

    // Step 0: Always hydrate persistent cache & evaluate rewatch prompt EVEN if currently seeking
    const { ok: hydrated, hydrateKey } = await this._ensureChunkCacheHydrated();
    if (!hydrated || !hydrateKey) return;

    // Step 0.5: On fresh YouTube [Auto] chunk start while Sentence Reflow is OFF,
    // ask once before spending API calls on un-reflowed captions
    if (!forceGenerate) {
      const epKey = this._currentEpisodeKey();
      if (this._reflowPromptActiveKey) return;
      if (this._chunkHydratedCount <= 0 && this._willPromptSentenceReflowOnChunk(s)) {
        this._openSentenceReflowPrompt(epKey);
        return;
      }
      if (this._deferredChunkOnToast) {
        this._deferredChunkOnToast = false;
        this._showChunkOnToast(s);
      }
    }

    // If rewatch confirmation modal is pending/open for this episode, pause pipeline until user chooses
    if (!forceGenerate) {
      if (this._chunkPromptActiveKey === hydrateKey) return;
      if (this._scheduleRewatchPromptIfEligible(hydrateKey)) return;
    }

    // Read-only cache mode: stop here after hydration — do NOT generate any new AI or local chunks
    const autoPreprocess = s.chunkApi?.autoPreprocess !== false;
    const allowGeneration =
      forceGenerate ||
      (!this._chunkReadOnlyKeys.has(hydrateKey) &&
        (autoPreprocess || this._chunkContinueKeys.has(hydrateKey)));
    if (!allowGeneration) {
      return;
    }

    // Guard 4: Skip speculative API calls while scrubbing/seeking, loading progressive segments, or hidden
    if (!force && (this.clock.isSeeking() || document.hidden)) return;
    if (!force && !forceGenerate && primary?.status === 'loading') return;

    const apiKey = String(s.chunkApi?.apiKey || '').trim();
    if (!apiKey) {
      if (!this._chunkMissingKeyNotified) {
        this._chunkMissingKeyNotified = true;
        this._setChunkNotice({
          text: t('chunkNoticeNoKey', undefined, 'Chunk API key not set · Using built-in dictionary'),
          variant: 'warn',
          transient: true,
          autoDismissMs: 4500,
        });
      }
      this._refreshUiChunks({ force: false });
      return;
    }

    if (
      this._chunkAuthError ||
      this._chunkQuotaStopped ||
      Date.now() < this._chunkServerCooldownUntil ||
      this._chunkInFlight
    ) {
      return;
    }

    const currentTime = this.clock.getTime();
    let currentIndex = cueIndexAt(primaryCues, currentTime);
    if (currentIndex < 0) {
      currentIndex = primaryCues.findIndex((c) => c.end >= currentTime);
      if (currentIndex < 0) currentIndex = primaryCues.length - 1;
    }

    const plan = planSlidingWindowBatch({
      cues: primaryCues,
      currentIndex,
      cacheMap: this._chunkCache,
      forceImmediate: force || forceGenerate,
    });

    const hasPriority = plan.priorityBatch.length > 0;
    const hasWindow = plan.windowBatch.length > 0;
    if (!hasPriority && !hasWindow) return;

    // Respect 4.3s minimum interval pacing (~13.9 RPM ceiling to stay under 15 RPM free tier)
    const elapsedSinceLast = Date.now() - this._chunkLastBatchAt;
    if (!hasPriority && elapsedSinceLast < CHUNK_MIN_BATCH_INTERVAL_MS) {
      if (!this._chunkPacingTimer) {
        this._chunkPacingTimer = setTimeout(() => {
          this._chunkPacingTimer = null;
          this._maybeRunChunkPipeline();
        }, CHUNK_MIN_BATCH_INTERVAL_MS - elapsedSinceLast + 50);
      }
      return;
    }

    const runSeq = ++this._chunkRunSeq;
    this._chunkInFlight = true;

    try {
      // Step 1: Priority batch (±5 lines around current cue) with max 3s pause guard
      if (hasPriority) {
        let pausedForPriority = false;
        let guardTimer = null;
        const releasePriorityPause = () => {
          if (guardTimer) {
            clearTimeout(guardTimer);
            guardTimer = null;
          }
          if (pausedForPriority) {
            pausedForPriority = false;
            if (!this._hoverPausedByChunk && !this._chunkPromptActiveKey && this.clock.isPaused()) {
              Promise.resolve(this.clock.resume()).catch(() => {});
            }
          }
        };

        if (
          !justResolvedPrompt &&
          !this.clock.isPaused() &&
          !this._hoverPausedByChunk &&
          !this._chunkPromptActiveKey &&
          !this._reflowPromptActiveKey
        ) {
          pausedForPriority = true;
          this.clock.pause();
          guardTimer = setTimeout(() => {
            releasePriorityPause();
          }, CHUNK_PRIORITY_TIMEOUT_MS);
        }

        this._setChunkProgress({
          active: true,
          status: 'priority',
          analyzed: 0,
          done: 0,
          total: plan.priorityBatch.length + (hasWindow ? plan.windowBatch.length : 0),
          message: t(
            'chunkProgressPriority',
            [String(plan.priorityBatch.length)],
            `Analyzing priority chunks (${plan.priorityBatch.length} lines)…`
          ),
        });

        this._chunkLastBatchAt = Date.now();
        const priorityRes = await safeRuntimeSendAsync({
          type: 'DLP_CHUNK_ANALYZE_BATCH',
          cues: plan.priorityBatch,
        });

        releasePriorityPause();

        // Aborted or invalidated context guard: never feed stale/invalidated responses into error/delay handler!
        if (priorityRes?.aborted || priorityRes?.contextInvalidated || runSeq !== this._chunkRunSeq) {
          return;
        }

        this._handleChunkBatchResponse(priorityRes, plan.priorityBatch);
        if (
          this._chunkAuthError ||
          this._chunkQuotaStopped ||
          Date.now() < this._chunkServerCooldownUntil
        ) {
          return;
        }
      }

      // Step 2: Silent background window refill (~55 remaining lines in 1 request, NO pause)
      if (
        hasWindow &&
        runSeq === this._chunkRunSeq &&
        !this._chunkAuthError &&
        !this._chunkQuotaStopped &&
        Date.now() >= this._chunkServerCooldownUntil
      ) {
        const waitMs = Math.max(0, CHUNK_MIN_BATCH_INTERVAL_MS - (Date.now() - this._chunkLastBatchAt));
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
        if (
          runSeq !== this._chunkRunSeq ||
          !this._getEffectiveSettings().chunkEnabled ||
          !this.isEnabled()
        ) {
          return;
        }

        this._setChunkProgress({
          active: true,
          status: 'background',
          analyzed: plan.priorityBatch.length,
          done: plan.priorityBatch.length,
          total: plan.priorityBatch.length + plan.windowBatch.length,
          message: t(
            'chunkProgressWindow',
            [String(plan.windowBatch.length)],
            `Pre-analyzing upcoming chunks (${plan.windowBatch.length} lines)…`
          ),
        });

        this._chunkLastBatchAt = Date.now();
        const winRes = await safeRuntimeSendAsync({
          type: 'DLP_CHUNK_ANALYZE_BATCH',
          cues: plan.windowBatch,
        });

        // Aborted or invalidated context guard: never feed stale/invalidated responses into error/delay handler!
        if (winRes?.aborted || winRes?.contextInvalidated || runSeq !== this._chunkRunSeq) {
          return;
        }

        this._handleChunkBatchResponse(winRes, plan.windowBatch);
      }
    } finally {
      if (runSeq === this._chunkRunSeq) {
        this._chunkInFlight = false;
        this._setChunkProgress({
          active: false,
          status: 'idle',
          analyzed: 0,
          done: 0,
          total: 0,
          message: '',
        });
      }
    }
  }

  _handleChunkHoverPause() {
    if (this._activeClipStop) return false;
    if (!this.clock.isPaused()) {
      this._hoverPausedByChunk = true;
      this.clock.pause();
      return true;
    }
    return false;
  }

  _handleChunkHoverResume() {
    if (this._hoverPausedByChunk && !this._chunkPromptActiveKey && !this._reflowPromptActiveKey) {
      this._hoverPausedByChunk = false;
      Promise.resolve(this.clock.resume()).catch(() => {});
    }
  }

  async _handleChunkWordLookup({ cue, word }) {
    if (!cue || !word) {
      return { ok: false, error: t('errWordEmpty', undefined, 'No word provided for lookup.') };
    }

    // Guard 1: Block non-English primary tracks from calling English word lookup API
    const primary = this.adapter.getState().primary;
    if (!isEnglishSubtitleTrack(primary?.track, primary?.cues)) {
      return {
        ok: false,
        error: t(
          'errWordEnglishOnly',
          undefined,
          'Word context lookup is only available for English subtitles.'
        ),
      };
    }

    const norm = normalizeTokenWord(word);
    if (!norm) {
      return { ok: false, error: t('errWordEmpty', undefined, 'No word provided for lookup.') };
    }

    const exactKey = `${cue.id || ''}|${norm}`;
    const cached = this._wordMeaningCache.get(exactKey);
    if (cached) {
      return { ok: true, ...cached };
    }

    // Guard 5: Respect auth/quota/5xx server cooldown flags & 15s negative cache
    const now = Date.now();
    const apiKey = String(this.settings.get().chunkApi?.apiKey || '').trim();
    if (
      !apiKey ||
      this._chunkAuthError ||
      this._chunkQuotaStopped ||
      now < this._chunkServerCooldownUntil
    ) {
      const fb = lookupFallbackWord(word);
      if (fb) return { ok: true, baseForm: fb.baseForm, meaningEn: fb.meaningEn };
      return {
        ok: false,
        error: !apiKey
          ? t('errWordNeedApiKey', undefined, 'Enter your Gemini API key in API > AI Chunk.')
          : this._chunkAuthError
            ? t('errWordAuthError', undefined, 'Chunk API key auth error. Check your key in the API tab.')
            : t('errWordRateLimited', undefined, 'Chunk API is temporarily limited. Try again shortly.'),
      };
    }

    const failedUntil = this._wordLookupFailedUntil.get(exactKey) || 0;
    if (now < failedUntil) {
      const fb = lookupFallbackWord(word);
      if (fb) return { ok: true, baseForm: fb.baseForm, meaningEn: fb.meaningEn };
      return { ok: false, error: t('errWordRetryLater', undefined, 'Please try looking up again shortly.') };
    }

    const pending = this._wordMeaningInFlight.get(exactKey);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'DLP_CHUNK_LOOKUP_WORD',
          word,
          sentence: cue.text,
        });
        if (res && res.ok && res.meaningEn) {
          const entry = {
            baseForm: res.baseForm || word,
            meaningEn: res.meaningEn,
          };
          this._wordMeaningCache.set(exactKey, entry);
          this._wordLookupFailedUntil.delete(exactKey);
          return { ok: true, ...entry };
        }
        if (res && (res.authError || res.status === 401 || res.status === 403)) {
          this._chunkAuthError = true;
        } else if (res && (res.rateLimited || res.status === 429)) {
          this._chunkConsecutive429 += 1;
          if (this._chunkConsecutive429 >= 2) this._chunkQuotaStopped = true;
        } else if (res && typeof res.status === 'number' && res.status >= 500) {
          this._chunkConsecutive5xx += 1;
          if (this._chunkConsecutive5xx >= 2) {
            this._chunkServerCooldownUntil = Date.now() + CHUNK_SERVER_COOLDOWN_MS;
          }
        }
        if (!res?.aborted) {
          this._wordLookupFailedUntil.set(exactKey, Date.now() + WORD_LOOKUP_FAIL_COOLDOWN_MS);
        }
        const fb = lookupFallbackWord(word);
        if (fb) return { ok: true, baseForm: fb.baseForm, meaningEn: fb.meaningEn };
        return { ok: false, error: res?.error || t('errWordFail', undefined, 'Failed to look up word meaning.') };
      } catch {
        this._wordLookupFailedUntil.set(exactKey, Date.now() + WORD_LOOKUP_FAIL_COOLDOWN_MS);
        return { ok: false, error: t('errWordConnFail', undefined, 'Failed to connect for word lookup.') };
      } finally {
        this._wordMeaningInFlight.delete(exactKey);
      }
    })();

    this._wordMeaningInFlight.set(exactKey, promise);
    return promise;
  }

  async _handleChunkPromoteWord({ cue, word, wordIdx, lookupResult }) {
    if (!cue || !cue.id || !lookupResult) return { promoted: false };
    const startHydrateKey = this._getCurrentChunkHydrateKey();
    if (startHydrateKey && this._chunkHydratedKey !== startHydrateKey) {
      await this._ensureChunkCacheHydrated();
      if (this._getCurrentChunkHydrateKey() !== startHydrateKey) {
        return { promoted: false };
      }
    }
    const existing = this._chunkCache.get(cue.id);
    const existingChunks = existing && Array.isArray(existing.chunks) ? existing.chunks : [];

    const res = promoteWordLookupToCueChunks({
      cueText: cue.text,
      existingChunks,
      clickedWord: word,
      clickedWordIdx: wordIdx,
      lookupResult,
    });

    if (res.promoted) {
      this._chunkCache.set(cue.id, { source: 'ai', chunks: res.chunks });
      this._chunkRevision += 1;
      await this._persistCurrentChunkCache();
      this._pushStateToSidePanel({ forceChunkHighlights: true });
    }
    return res;
  }

  async _handleChunkRemove({ cue, chunk }) {
    if (!cue || !cue.id || !chunk) return;
    const existing = this._chunkCache.get(cue.id);
    const existingChunks = existing && Array.isArray(existing.chunks) ? existing.chunks : [];
    const nextChunks = removeChunkFromCueChunks(existingChunks, chunk);
    this._chunkCache.set(cue.id, { source: 'ai', chunks: nextChunks });
    this._chunkRevision += 1;
    await this._persistCurrentChunkCache();
    this._pushStateToSidePanel({ forceChunkHighlights: true });
  }

  async _clearChunkCacheItem({ cue, chunk, word }) {
    if (!cue) return;
    const cueId = cue.id || '';

    // 1. Remove targeted chunk from cue cache & persist
    if (chunk && cueId) {
      const existing = this._chunkCache.get(cueId);
      const existingChunks = existing && Array.isArray(existing.chunks) ? existing.chunks : [];
      const nextChunks = removeChunkFromCueChunks(existingChunks, chunk);
      this._chunkCache.set(cueId, { source: 'ai', chunks: nextChunks });
      this._chunkRevision += 1;
      await this._persistCurrentChunkCache();
      this._pushStateToSidePanel({ forceChunkHighlights: true });
    }

    // 2. Purge word meaning cache + negative cooldown cache for exact cue and wildcard words
    const normSet = new Set();
    const collectWords = (raw) => {
      const fullNorm = normalizeTokenWord(raw);
      if (fullNorm) normSet.add(fullNorm);
      const parts = String(raw || '')
        .replace(/[’‘`]/g, "'")
        .split(/[^A-Za-z0-9'-]+/)
        .map((w) => normalizeTokenWord(w))
        .filter(Boolean);
      for (const p of parts) normSet.add(p);
    };
    collectWords(word);
    if (chunk) {
      collectWords(chunk.surface);
      collectWords(chunk.baseForm);
    }

    for (const norm of normSet) {
      if (cueId) {
        const exactKey = `${cueId}|${norm}`;
        this._wordMeaningCache.delete(exactKey);
        this._wordMeaningInFlight.delete(exactKey);
        this._wordLookupFailedUntil.delete(exactKey);
      }
      const suffix = `|${norm}`;
      for (const key of Array.from(this._wordMeaningCache.keys())) {
        if (key.endsWith(suffix)) this._wordMeaningCache.delete(key);
      }
      for (const key of Array.from(this._wordLookupFailedUntil.keys())) {
        if (key.endsWith(suffix)) this._wordLookupFailedUntil.delete(key);
      }
    }

    if (this.ui && typeof this.ui.showToast === 'function') {
      this.ui.showToast(
        t(
          'toastChunkItemCacheCleared',
          undefined,
          'Cleared chunk cache · Hold Alt(Option)+Hover to re-analyze'
        )
      );
    }
  }

  _handleChunkOpenSearch({ term, mode, url }) {
    const targetUrl = url || buildGoogleSearchUrl(term, mode);
    if (!targetUrl) return;
    safeRuntimeSend({
      type: 'DLP_CHUNK_OPEN_SEARCH_TAB',
      term,
      mode,
      url: targetUrl,
      searchTabMode: this.settings.get().chunkApi?.searchTabMode || 'reuse',
    });
  }

  /**
   * Left-click on primary subtitle text or Repeat hotkey (`/`) -> 1-shot replay of that single cue
   * with auto-pause at `cue.end - 0.025s` (reusing the common clip tracker).
   */
  async playSingleCueReplay(cue) {
    if (!cue || !Number.isFinite(cue.start) || !Number.isFinite(cue.end)) return;
    this._dismissHover({ resume: false });
    const token = ++this._clipPlaySeq;
    const nowMs = Date.now();
    const tracker = createBookmarkClipTracker(
      {
        id: cue.id,
        cueId: cue.id,
        start: cue.start,
        end: cue.end,
        cueCount: 1,
      },
      token,
      nowMs,
      { stopTailSec: SUBTITLE_REPLAY_STOP_TAIL_SEC, isSubtitleReplay: true }
    );
    if (!tracker) return;

    this._hoverPausedByChunk = false;
    this._lastFinishedBookmarkClip = null;
    this._lastFinishedSubtitleReplay = null;
    this._rhythmRepeatCue = null;
    this._rhythmRepeatLanded = false;
    this._activeClipStop = tracker;
    this._setSeekAnchor(cue, nowMs);

    const res = await this.clock.seek(cue.start, {
      cueId: cue.id,
      resume: true,
    });

    if (!this._activeClipStop || this._activeClipStop.token !== token) return;
    if (
      res &&
      (res.status === 'cancelled' ||
        res.status === 'superseded' ||
        res.status === 'failed' ||
        res.status === 'timeout')
    ) {
      this._activeClipStop = null;
      return;
    }
    if (this._anchoredCueId === cue.id) {
      this._anchorSettled = true;
    }

    if (this.clock.isPaused()) {
      await Promise.resolve(this.clock.resume());
    }
    if (!this._activeClipStop || this._activeClipStop.token !== token) return;

    this._activeClipStop.armed = true;
    this._activeClipStop.armedAt = Date.now();
  }
}

const platform = detectPlatform(location.href);
if (platform) {
  const app = new LingsodyApp(platform);
  app.init();
}
