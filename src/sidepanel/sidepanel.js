// Chrome Side Panel controller for Lingsody.
// 100% platform-neutral: dynamically detects the active OTT tab via platforms/registry.js,
// scopes per-platform settings overrides (language/hidden/verticalPos) to `lp_settings_v2.platforms[platformId]`,
// and renders the [Subtitles], [Style], [Hotkeys], and [API] tabs beside the video.

import {
  getProviderMeta,
  getProviderOrigin,
  providerNeedsOptionalPermission,
} from '../core/ai-providers.js';
import {
  HOTKEY_ACTIONS,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  applyTabScopedModes,
  shouldResetAiSyncForEpisode,
} from '../storage/settings.js';
import { NON_REPEATABLE_ACTIONS, REPEAT_THROTTLE_MS } from '../content/hotkeys.js';
import { AI_SYNC_CACHE_STORAGE_KEY, extractEpisodeKey } from '../storage/ai-sync-cache.js';
import { clearAllChunkCache, clearEpisodeChunkCache } from '../storage/chunk-cache.js';
import {
  buildBackupPayload,
  formatBackupFilename,
  restoreBackupPayload,
  validateBackupPayload,
} from '../storage/backup.js';
import {
  LEGACY_DISNEY_MIGRATED_KEY,
  LEGACY_IMPORT_NOTICE_KEY,
} from '../storage/migrate.js';
import {
  BOOKMARKS_STORAGE_KEY,
  cueBookmarkKey,
  loadEpisodeBookmarks,
  saveEpisodeBookmarks,
} from '../storage/bookmarks.js';
import { DEFAULT_CAPTURE_DURATION_MS, recordAudioStreamClip } from '../core/audio-capture.js';
import { applyDocumentI18n, t } from '../core/i18n.js';
import { detectPlatform, getPlatformById } from '../platforms/registry.js';
import { applyThemeToElement } from '../platforms/contract.js';
import { SubtitlesTab } from '../ui/tab-subtitles.js';
import { SettingsTab } from '../ui/tab-settings.js';
import { HotkeysTab } from '../ui/tab-hotkeys.js';
import { ApiTab } from '../ui/tab-api.js';
import { attachSidePanelPointerAutoBlur } from './focus-guard.js';

const CHUNK_STAT_MODE_KEY = 'lp_footer_chunk_mode';
const YOUTUBE_ORIGIN = 'https://www.youtube.com/*';

const EMPTY_ADAPTER_STATE = {
  generation: 0,
  tracks: [],
  manualSyncOffset: 0,
  aiSync: {
    enabled: false,
    active: false,
    status: 'idle',
    startOffset: 0,
    endOffset: 0,
    matchedCount: 0,
    model: '',
    message: '',
    error: '',
  },
  primary: {
    track: null,
    status: 'idle',
    alignmentSource: 'none',
    alignmentOffset: 0,
    cues: [],
    loadedSegments: 0,
    totalSegments: 0,
    error: null,
  },
  secondary: {
    track: null,
    status: 'idle',
    alignmentSource: 'none',
    alignmentOffset: 0,
    cues: [],
    loadedSegments: 0,
    totalSegments: 0,
    error: null,
  },
};

class SidePanelController {
  constructor() {
    this.settings = new SettingsStore();
    this.windowId = null;
    this.boundTabId = null;
    this.activeTabId = null;
    this.activeTabUrl = '';
    this.activePlatform = null;
    this.currentPathname = '';
    this.currentEpisodeKey = '';
    this.connected = false;
    this.playbackActive = false;
    this.paused = true;
    this.dragSlot = null;
    this.bookmarkFilterActive = false;
    this.reflowNotice = null;
    this.tabChunkEnabled = false;
    this.tabSentenceReflow = false;
    this.tabAiSync = { enabled: false, enabledEpisodeKey: '' };
    this.chunkState = null;
    this.adapterState = EMPTY_ADAPTER_STATE;
    this.primaryIndex = -1;
    this.activeTabName = 'subtitles';

    this._port = null;
    this._closing = false;
    this._aiRunning = false;
    this._aiNeedsPermissionTabs = new Set(); // tabId -> requires 1-time audio permission
    this._sessionAudioStreams = new Map(); // tabId -> live MediaStream (strictly per-tab isolation)
    this._starredEpisodeKey = '';
    this._starredKeys = new Set();
    this._bookmarksLoadSeq = 0;
    this._bookmarkStorageListener = null;
    this._lastCurrentTime = 0;
    this._lastSelfHealAt = 0;
    this._retryTimers = [];
    this._healthTimer = null;
    this._isRecordingHotkey = false;
    this._lastPanelHotkeyCode = '';
    this._lastPanelHotkeyAt = 0;
    this._initialCheckDone = false;
    this._youtubeGranted = false;
    this._detachPointerAutoBlur = null;

    this._bodyEl = document.getElementById('dlp-sp-body');
    this._brandDot = document.getElementById('dlp-brand-dot');
    this._platformBadge = document.getElementById('dlp-platform-badge');
    this._enabledSwitch = document.getElementById('dlp-enabled-switch');
    this._enabledWrap = this._enabledSwitch ? this._enabledSwitch.closest('.dlp-switch-wrap') : null;
    this._enabledLabel = document.getElementById('dlp-enabled-label');
    this._aiSwitch = document.getElementById('dlp-ai-switch');
    this._aiLabel = document.getElementById('dlp-ai-label');
    this._chunkSwitch = document.getElementById('dlp-chunk-switch');
    this._chunkLabel = document.getElementById('dlp-chunk-label');
    this._connDot = document.getElementById('dlp-conn-dot');
    this._connText = document.getElementById('dlp-conn-text');
    this._chunkStatBtn = document.getElementById('dlp-chunk-stat-btn');
    this._chunkStatAiEl = document.getElementById('dlp-chunk-stat-ai');
    this._chunkAiVal = document.getElementById('dlp-chunk-ai-val');
    this._chunkStatLocalEl = document.getElementById('dlp-chunk-stat-local');
    this._chunkLocalVal = document.getElementById('dlp-chunk-local-val');
    this._chunkStatMode = this._loadChunkStatMode();
    this._hiddenBadge = document.getElementById('dlp-hidden-badge');
    this._legacyNoticeEl = document.getElementById('dlp-legacy-notice');
    this._legacyNoticeText = document.getElementById('dlp-legacy-notice-text');
    this._legacyNoticeClose = document.getElementById('dlp-legacy-notice-close');
    this._ytOptinBannerEl = document.getElementById('dlp-yt-optin-banner');
    this._ytOptinBtn = document.getElementById('dlp-yt-optin-btn');
    this._ytRefreshNoticeEl = document.getElementById('dlp-yt-refresh-notice');
    this._ytRefreshNoticeText = document.getElementById('dlp-yt-refresh-notice-text');
    this._ytRefreshNoticeClose = document.getElementById('dlp-yt-refresh-notice-close');
    this._tabButtons = Array.from(document.querySelectorAll('.dlp-tab-btn'));

    this._hotkeysProxy = {
      setRecording: (recording) => {
        this._isRecordingHotkey = Boolean(recording);
        this._sendToActiveTab({ type: 'DLP_SET_RECORDING', recording: this._isRecordingHotkey });
      },
    };

    this.subtitlesTab = new SubtitlesTab({
      onSeekCue: (cue) => this._sendToActiveTab({ type: 'DLP_SEEK_CUE', cue }),
      onPlayBookmarkClip: (clip) => this._sendToActiveTab({ type: 'DLP_PLAY_BOOKMARK_CLIP', clip }),
      onSyncCue: (cue) => this._sendToActiveTab({ type: 'DLP_SYNC_CUE', cue }),
      onResetSync: () => this._sendToActiveTab({ type: 'DLP_RESET_SYNC' }),
      onRunAiSync: () => this._triggerAiAutoSync(),
      onToggleSecondaryInList: (show) => {
        this.settings.update({ showSecondaryInList: show });
      },
      onToggleStar: (bookmarkKey) => this._toggleCueBookmark(bookmarkKey),
      onClearAllStars: () => this._clearAllEpisodeBookmarks(),
      onToggleBookmarkFilter: (active) => {
        this.bookmarkFilterActive = Boolean(active);
        this._sendToActiveTab({
          type: 'DLP_SET_BOOKMARK_FILTER',
          active: this.bookmarkFilterActive,
        });
      },
      onChangeListTextSize: (size) => {
        this.settings.update({ listTextSize: size });
      },
    });

    this.settingsTab = new SettingsTab({
      onUpdateTrack: (slot, patch) => {
        this.settings.updateTrack(slot, patch);
      },
      onUpdateRhythm: (patch) => {
        this.settings.updateRhythm(patch);
      },
      onUpdateSentenceReflow: (enabled) => {
        this._setSentenceReflow(Boolean(enabled));
      },
      onToggleDragMode: async (slot) => {
        const res = await this._sendToActiveTab({ type: 'DLP_TOGGLE_DRAG', slot });
        if (res && 'dragSlot' in res) {
          this.dragSlot = res.dragSlot;
          this._renderAll();
        }
      },
    });

    this.hotkeysTab = new HotkeysTab({
      hotkeysManager: this._hotkeysProxy,
      onUpdateHotkey: (action, patch) => {
        this.settings.updateHotkey(action, patch);
      },
      onResetHotkey: (action) => {
        this.settings.resetHotkey(action);
      },
    });

    const saveAiSyncConfig = async ({ provider, apiKey, model }) => {
      await this.settings.updateAiSync({
        provider,
        apiKey,
        model,
        modelExplicitlyChosen: true,
      });
    };
    const saveChunkConfig = async (patch) => {
      await this.settings.updateChunkApi(patch);
    };
    const ensureProviderPermission = async (providerId) => {
      if (!providerNeedsOptionalPermission(providerId)) return { ok: true };
      const origin = getProviderOrigin(providerId);
      const meta = getProviderMeta(providerId);
      if (!origin || !chrome.permissions || typeof chrome.permissions.contains !== 'function') {
        return { ok: true };
      }
      try {
        const already = await chrome.permissions.contains({ origins: [origin] });
        if (already) return { ok: true };
        const granted = await chrome.permissions.request({ origins: [origin] });
        if (granted) return { ok: true };
        return {
          ok: false,
          error: t(
            'apiErrPermissionDenied',
            [meta.displayName],
            `Host permission for ${meta.displayName} was declined. Please allow access to use this provider.`
          ),
        };
      } catch (err) {
        return {
          ok: false,
          error: String(err && err.message ? err.message : err),
        };
      }
    };
    const updateChunkFilter = async (patch) => {
      await this.settings.updateChunkFilter(patch);
    };
    const clearAllChunks = async () => {
      await clearAllChunkCache();
      await this._sendToActiveTab({ type: 'DLP_CLEAR_CHUNK_CACHE' });
    };
    const clearEpisodeChunks = async () => {
      const epKey = this._currentEpisodeKey();
      const pid = this.activePlatform?.id || '';
      const primaryTrack = this.adapterState?.primary?.track || null;
      const trackKey =
        primaryTrack && typeof this.activePlatform?.getStableTrackKey === 'function'
          ? this.activePlatform.getStableTrackKey(primaryTrack)
          : '';
      if (epKey) {
        await clearEpisodeChunkCache(epKey, pid, trackKey);
      }
      return this._sendToActiveTab({ type: 'DLP_CLEAR_EPISODE_CHUNK_CACHE' });
    };

    this.apiTab = new ApiTab({
      onSaveAiSyncConfig: saveAiSyncConfig,
      onSaveApiConfig: saveAiSyncConfig,
      onEnsurePermission: ensureProviderPermission,
      onTestConnection: async ({ provider, feature, apiKey, model }) => {
        return chrome.runtime.sendMessage({
          type: 'DLP_TEST_AI_API',
          provider,
          feature,
          apiKey,
          model,
        });
      },
      onRunAiSync: () => this._triggerAiAutoSync(),
      onResetAiSync: () => this._sendToActiveTab({ type: 'DLP_RESET_SYNC' }),
      onSaveChunkConfig: saveChunkConfig,
      onSaveChunkApiConfig: saveChunkConfig,
      onUpdateChunkOptions: saveChunkConfig,
      onUpdateChunkFilter: updateChunkFilter,
      onSaveChunkFilter: updateChunkFilter,
      onClearEpisodeChunkCache: clearEpisodeChunks,
      onClearAllChunkCache: clearAllChunks,
      onClearChunkCache: clearAllChunks,
      onContinueChunkAnalysis: async () => {
        return this._sendToActiveTab({ type: 'DLP_CONTINUE_CHUNK_ANALYSIS' });
      },
      onReanalyzeEpisode: async () => {
        return this._sendToActiveTab({ type: 'DLP_REANALYZE_CURRENT_EPISODE' });
      },
      onGetBackupStats: () => this._getBackupStats(),
      onExportBackup: () => this._exportBackup(),
      onImportBackup: (parsedJson) => this._importBackup(parsedJson),
      onEnableYouTube: () => this._enableYouTubePermission(),
      onDisableYouTube: () => this._disableYouTubePermission(),
    });

    this._panels = {
      subtitles: this.subtitlesTab.el,
      settings: this.settingsTab.el,
      hotkeys: this.hotkeysTab.el,
      api: this.apiTab.el,
    };

    this._bodyEl.append(
      this.subtitlesTab.el,
      this.settingsTab.el,
      this.hotkeysTab.el,
      this.apiTab.el
    );
  }

  _loadChunkStatMode() {
    try {
      const saved = window.localStorage.getItem(CHUNK_STAT_MODE_KEY);
      return saved === 'count' ? 'count' : 'pct';
    } catch {
      return 'pct';
    }
  }

  _saveChunkStatMode(mode) {
    try {
      window.localStorage.setItem(CHUNK_STAT_MODE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }

  _syncPlatform(url, fallbackPlatformId = '') {
    const detected = detectPlatform(url) || getPlatformById(fallbackPlatformId) || null;
    this.activePlatform = detected;
    const nextPid = detected ? detected.id : '';
    if (this.settings.getPlatformId() !== nextPid) {
      this.settings.setPlatformId(nextPid);
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.platform = nextPid || 'default';
      applyThemeToElement(document.documentElement, detected ? detected.theme : null);
    }
    return detected;
  }

  async _initLegacyDisneyImportNotice() {
    try {
      const stored = await chrome.storage.local
        .get([LEGACY_DISNEY_MIGRATED_KEY, LEGACY_IMPORT_NOTICE_KEY])
        .catch(() => null);
      if (stored && stored[LEGACY_IMPORT_NOTICE_KEY]) {
        this._showLegacyImportNotice(stored[LEGACY_IMPORT_NOTICE_KEY]);
        return;
      }
      if (stored && stored[LEGACY_DISNEY_MIGRATED_KEY]) {
        return;
      }
      const resp = await chrome.runtime
        .sendMessage({ type: 'DLP_IMPORT_LEGACY_DISNEY' })
        .catch(() => null);
      if (resp && resp.ok && resp.hadData) {
        this._showLegacyImportNotice({ counts: resp.counts });
        await this.settings.load().catch(() => {});
        this._bookmarksEpisodeKey = '';
        this._renderAll();
      }
    } catch {
      // Ignore silent legacy probe errors
    }
  }

  _showLegacyImportNotice() {
    if (!this._legacyNoticeEl || !this._legacyNoticeText) return;
    const disneyPlatform = getPlatformById('disney');
    const platformName = disneyPlatform?.displayName || 'OTT';
    this._legacyNoticeText.textContent = t(
      'legacyImportNoticeText',
      [platformName],
      'Imported your previous $PLATFORM$ data (settings, bookmarks, sync & chunks). You can now safely remove the old extension.'
    );
    this._legacyNoticeEl.style.display = 'flex';
  }

  _getPlatformDisplayName() {
    return this.activePlatform?.displayName || 'OTT';
  }

  _mergeIncomingChunkState(message) {
    if (!message || typeof message !== 'object') return;
    if ('chunkState' in message) {
      const incoming = message.chunkState;
      if (!incoming) {
        this.chunkState = null;
        return;
      }
      const prevHighlights = this.chunkState?.highlights || {};
      this.chunkState = {
        ...incoming,
        highlights: 'highlights' in incoming ? incoming.highlights : prevHighlights,
      };
      return;
    }
    if (message.chunkStats || message.chunkHighlights || typeof message.chunkRevision === 'number') {
      const prev = this.chunkState || {};
      this.chunkState = {
        progress: message.chunkProgress || prev.progress || null,
        notice: message.chunkNotice !== undefined ? message.chunkNotice : prev.notice || null,
        cachedCount: prev.cachedCount || 0,
        stats: message.chunkStats || prev.stats || null,
        highlights: message.chunkHighlights || prev.highlights || {},
        revision:
          typeof message.chunkRevision === 'number' ? message.chunkRevision : prev.revision || 0,
      };
    }
  }

  async init() {
    applyDocumentI18n(document);
    // Select [Subtitles] tab at t=0ms so its flex layout height is ready before first state arrives
    this._selectTab('subtitles');
    this._detachPointerAutoBlur = attachSidePanelPointerAutoBlur(document, window);

    const [win, queriedTabs] = await Promise.all([
      chrome.windows.getCurrent().catch(() => null),
      chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []),
      this.settings.load(),
    ]);
    if (win && typeof win.id === 'number') {
      this.windowId = win.id;
    }
    const initialTab = Array.isArray(queriedTabs) ? queriedTabs[0] : null;
    const matchedInitialTab =
      initialTab &&
      typeof initialTab.id === 'number' &&
      (this.windowId === null || initialTab.windowId === this.windowId);
    if (matchedInitialTab) {
      this.activeTabId = initialTab.id;
      this.activeTabUrl = initialTab.url || '';
      const platform = this._syncPlatform(this.activeTabUrl);
      if (platform) {
        this.boundTabId = initialTab.id;
        if (this._connText) {
          this._connText.textContent = t(
            'connChecking',
            [platform.displayName],
            'Checking $PLATFORM$ tab…'
          );
          this._connText.title = this._connText.textContent;
        }
      }
    }

    if (this._chunkStatBtn) {
      this._chunkStatBtn.addEventListener('click', () => {
        this._chunkStatMode = this._chunkStatMode === 'pct' ? 'count' : 'pct';
        this._saveChunkStatMode(this._chunkStatMode);
        this._renderChunkStatsBadge(this._getEffectiveSettings());
      });
    }

    if (this._legacyNoticeClose) {
      this._legacyNoticeClose.addEventListener('click', () => {
        if (this._legacyNoticeEl) this._legacyNoticeEl.style.display = 'none';
        chrome.storage.local.remove(LEGACY_IMPORT_NOTICE_KEY).catch(() => {});
      });
    }

    if (this._ytOptinBtn) {
      this._ytOptinBtn.addEventListener('click', async () => {
        this._ytOptinBtn.disabled = true;
        try {
          await this._enableYouTubePermission();
        } finally {
          this._ytOptinBtn.disabled = false;
        }
      });
    }

    if (this._ytRefreshNoticeClose) {
      this._ytRefreshNoticeClose.addEventListener('click', () => {
        if (this._ytRefreshNoticeEl) this._ytRefreshNoticeEl.style.display = 'none';
      });
    }

    await this._refreshYouTubePermissionStatus();
    if (chrome.permissions && chrome.permissions.onAdded) {
      chrome.permissions.onAdded.addListener(() => {
        this._refreshYouTubePermissionStatus().then(() => this._renderAll());
      });
    }
    if (chrome.permissions && chrome.permissions.onRemoved) {
      chrome.permissions.onRemoved.addListener(() => {
        this._refreshYouTubePermissionStatus().then(() => this._renderAll());
      });
    }

    this._initLegacyDisneyImportNotice().catch(() => {});

    this._connectLifecyclePort();

    // Header Extension ON/OFF toggle (scoped to active tab's OTT platform)
    this._enabledSwitch.addEventListener('click', async () => {
      if (!this.activePlatform) return;
      const next = this._enabledSwitch.getAttribute('aria-checked') !== 'true';
      await this.settings.update({ enabled: next }, this.activePlatform.id);
    });

    // Header AI Auto-Sync ON/OFF toggle
    // IMPORTANT: Call _triggerAiAutoSync() synchronously before any await so getDisplayMedia keeps the click gesture!
    this._aiSwitch.addEventListener('click', () => {
      const next = this._aiSwitch.getAttribute('aria-checked') !== 'true';
      if (next) {
        const currentEpKey = this._currentPlaybackEpisodeKey();
        const hasSavedForEpisode = Boolean(this.adapterState?.aiSync?.active);
        if (hasSavedForEpisode) {
          // Reuse already-saved per-episode AI sync offsets immediately (zero API call, zero popup!)
          this._setAiSyncState({ enabled: true, enabledEpisodeKey: currentEpKey });
          return;
        }
        const apiKey = String(this.settings.get().aiSync?.apiKey || '').trim();
        if (!apiKey) {
          this._selectTab('api');
          if (typeof this.apiTab.showNotice === 'function') {
            this.apiTab.showNotice(
              t('errAiNeedKeyToUse', undefined, 'Enter and save a Gemini API key first to use AI Auto-Sync.'),
              'error'
            );
          }
          return;
        }
        this._setAiSyncState({ enabled: true, enabledEpisodeKey: currentEpKey });
        if (this.connected && this.playbackActive) {
          this._triggerAiAutoSync();
        }
      } else {
        if (typeof this.activeTabId === 'number') {
          this._stopSessionAudioStream(this.activeTabId);
          this._aiNeedsPermissionTabs.delete(this.activeTabId);
        }
        this._setAiSyncState({ enabled: false, enabledEpisodeKey: '' });
      }
    });

    // Header AI Chunk ON/OFF toggle
    if (this._chunkSwitch) {
      this._chunkSwitch.addEventListener('click', async () => {
        const next = this._chunkSwitch.getAttribute('aria-checked') !== 'true';
        await this._setChunkEnabled(next);
      });
    }

    // Tab switching
    for (const btn of this._tabButtons) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.tab;
        if (id) this._selectTab(id);
      });
    }

    const isTextEditableTarget = (target) => {
      if (!target || typeof target !== 'object') return false;
      const tag = String(target.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return true;
      if (tag === 'INPUT') {
        const inputType = String(target.type || 'text').toLowerCase();
        return !['range', 'checkbox', 'radio', 'button', 'color'].includes(inputType);
      }
      return false;
    };

    // Cmd+F / Ctrl+F opens subtitle search; Space toggles video play/pause;
    // Alt/Shift/Control modifier keys & playback hotkeys forward directly to the active OTT tab
    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.code === 'KeyF' || e.key.toLowerCase() === 'f')) {
          e.preventDefault();
          if (this.activeTabName !== 'subtitles') {
            this._selectTab('subtitles');
          }
          this.subtitlesTab.openFind();
          return;
        }
        if (e.key === 'Escape' && this.activeTabName === 'subtitles' && this.subtitlesTab.isFindOpen()) {
          e.preventDefault();
          this.subtitlesTab.closeFind();
          return;
        }
        if (this._isRecordingHotkey) return;
        if (!this.connected || !this.playbackActive || this.settings.get().enabled === false) return;

        // Forward modifier keydowns (Alt/Option, Shift, Control) so Opt+Hover / Shift+Hover / Ctrl+Hover
        // work seamlessly on video subtitles even while Side Panel holds keyboard focus.
        if (
          !e.repeat &&
          (e.key === 'Alt' || e.key === 'Control' || (e.key === 'Shift' && !isTextEditableTarget(e.target)))
        ) {
          this._sendToActiveTab({
            type: 'DLP_MODIFIER_KEY',
            phase: 'down',
            key: e.key,
            altKey: e.altKey,
            shiftKey: e.shiftKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
          });
          return;
        }

        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        if (isTextEditableTarget(e.target)) return;

        // Spacebar toggles play/pause on the active OTT video even when Side Panel is focused
        if (e.code === 'Space' && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            this._sendToActiveTab({ type: 'DLP_TOGGLE_PLAY_PAUSE' });
          }
          return;
        }

        const hotkeys = this.settings.get().hotkeys;
        const code = e.code;
        if (!hotkeys || !code) return;

        let matchedAction = null;
        for (const action of HOTKEY_ACTIONS) {
          const entry = hotkeys[action];
          if (entry && entry.enabled && entry.code === code) {
            matchedAction = action;
            break;
          }
        }
        if (!matchedAction && this.activePlatform?.capabilities?.supportsSentenceReflow) {
          const reflowHk = this.settings.get().sentenceReflowHotkey;
          if (reflowHk && reflowHk.enabled && reflowHk.code === code) {
            matchedAction = 'toggleSentenceReflow';
          }
        }
        if (!matchedAction) return;

        e.preventDefault();
        e.stopPropagation();

        const nowMs = Date.now();
        if (e.repeat) {
          if (NON_REPEATABLE_ACTIONS.has(matchedAction) || matchedAction === 'toggleSentenceReflow') return;
          if (this._lastPanelHotkeyCode === code && nowMs - this._lastPanelHotkeyAt < REPEAT_THROTTLE_MS) {
            return;
          }
        }
        this._lastPanelHotkeyCode = code;
        this._lastPanelHotkeyAt = nowMs;
        this._sendToActiveTab({ type: 'DLP_HOTKEY_ACTION', action: matchedAction });
      },
      true
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if (this._isRecordingHotkey) return;
        if (!this.connected || !this.playbackActive || this.settings.get().enabled === false) return;
        const inTextInput = isTextEditableTarget(e.target);
        if (!inTextInput && e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key !== 'Alt') return;
        this._sendToActiveTab({
          type: 'DLP_MODIFIER_KEY',
          phase: 'up',
          key: 'Alt',
          altKey: false,
          shiftKey: e.shiftKey,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
        });
      },
      true
    );

    // Settings updates (from either this Side Panel or shortcut/content script)
    this.settings.subscribe(() => {
      if (!this._getEffectiveSettings().aiSync?.enabled && typeof this.activeTabId === 'number') {
        this._stopSessionAudioStream(this.activeTabId);
        this._aiNeedsPermissionTabs.delete(this.activeTabId);
      }
      if (this._initialCheckDone) {
        this._renderAll();
      }
    });

    // Live bookmark updates (e.g. toggled via keyboard shortcut while watching)
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      this._bookmarkStorageListener = (changes, areaName) => {
        if (areaName !== 'local' || !changes[BOOKMARKS_STORAGE_KEY]) return;
        const epKey = this._currentEpisodeKey();
        if (!epKey) return;
        const map = changes[BOOKMARKS_STORAGE_KEY].newValue;
        const entry = map && typeof map === 'object' ? map[epKey] : null;
        this._starredEpisodeKey = epKey;
        this._starredKeys = new Set(
          entry && Array.isArray(entry.keys)
            ? entry.keys.filter((k) => typeof k === 'string' && k.length > 0)
            : []
        );
        this._renderAll();
      };
      chrome.storage.onChanged.addListener(this._bookmarkStorageListener);
    }

    // Receive live pushes from active OTT tab
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (!message || typeof message !== 'object') return;
      const senderTabId = sender && sender.tab ? sender.tab.id : null;
      if (senderTabId === null || senderTabId !== this.activeTabId) return;

      if (message.type === 'DLP_STATE_UPDATE') {
        const prevCueCount = this.adapterState?.primary?.cues?.length || 0;
        this.connected = true;
        this._initialCheckDone = true;
        if (message.platformId) {
          this._syncPlatform(this.activeTabUrl, message.platformId);
        }
        this.playbackActive = Boolean(message.playbackActive);
        if (typeof message.paused === 'boolean') {
          this.paused = message.paused;
        }
        this.dragSlot = message.dragSlot || null;
        if (typeof message.bookmarkFilterActive === 'boolean') {
          this.bookmarkFilterActive = message.bookmarkFilterActive;
        }
        if ('reflowNotice' in message) {
          this.reflowNotice = message.reflowNotice || null;
        }
        this._applyIncomingTabAiModes(message);
        this._mergeIncomingChunkState(message);
        if (typeof message.pathname === 'string' && message.pathname) {
          this.currentPathname = message.pathname;
        }
        if (typeof message.episodeKey === 'string') {
          this.currentEpisodeKey = message.episodeKey;
        }
        if (typeof message.currentTime === 'number') {
          this._lastCurrentTime = message.currentTime;
        }
        if (message.adapterState) {
          this.adapterState = message.adapterState;
        }
        if (typeof message.primaryIndex === 'number') {
          this.primaryIndex = message.primaryIndex;
        }
        this._reconcileAiSyncForCurrentRoute();
        this._renderAll();
        const nextCueCount = this.adapterState?.primary?.cues?.length || 0;
        if (
          prevCueCount === 0 &&
          nextCueCount > 0 &&
          this.activeTabName === 'subtitles' &&
          !this.subtitlesTab.isFindOpen()
        ) {
          this.subtitlesTab.scrollToActive('auto', this._lastCurrentTime);
        }
      } else if (message.type === 'DLP_TIME_UPDATE') {
        if (typeof message.pathname === 'string' && message.pathname) {
          this.currentPathname = message.pathname;
        }
        if (typeof message.episodeKey === 'string') {
          this.currentEpisodeKey = message.episodeKey;
        }
        if (typeof message.paused === 'boolean') {
          this.paused = message.paused;
        }
        if (typeof message.currentTime === 'number') {
          this._lastCurrentTime = message.currentTime;
        }
        // Self-heal if content script is actively playing cues but Side Panel state is missing
        const localCues = this.adapterState?.primary?.cues?.length || 0;
        if ((!this.connected || (message.hasCues && localCues === 0)) && Date.now() - this._lastSelfHealAt > 1000) {
          this._lastSelfHealAt = Date.now();
          this._refreshFromActiveTab({ keepOnTransientFailure: true });
          return;
        }
        if (typeof message.primaryIndex === 'number') {
          this.primaryIndex = message.primaryIndex;
          this.subtitlesTab.setActiveIndex(
            this.primaryIndex,
            this.activeTabName === 'subtitles',
            this._lastCurrentTime
          );
        }
        this._reconcileAiSyncForCurrentRoute();
      }
    });

    // Follow active tab changes ONLY for our bound streaming tab (tab-scoped Side Panel)
    chrome.tabs.onActivated.addListener(async (activeInfo) => {
      if (this.windowId !== null && activeInfo.windowId !== this.windowId) {
        return;
      }
      if (this.boundTabId !== null) {
        if (activeInfo.tabId === this.boundTabId) {
          await this._refreshFromActiveTab({ keepOnTransientFailure: true });
        }
        return;
      }
      await this._attachToTab(activeInfo.tabId);
    });

    chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
      if (tabId !== this.activeTabId) return;
      if (changeInfo.url || changeInfo.status === 'complete') {
        this.activeTabUrl = tab.url || this.activeTabUrl;
        this._syncPlatform(this.activeTabUrl);
        await this._refreshFromActiveTab({ keepOnTransientFailure: !changeInfo.url });
      }
    });

    if (chrome.tabs && chrome.tabs.onRemoved) {
      chrome.tabs.onRemoved.addListener((tabId) => {
        this._stopSessionAudioStream(tabId);
        this._aiNeedsPermissionTabs.delete(tabId);
      });
    }

    // Re-sync when returning to this window or waking from sleep/tab switch
    if (chrome.windows && chrome.windows.onFocusChanged) {
      chrome.windows.onFocusChanged.addListener(async (focusedWindowId) => {
        if (this.windowId !== null && focusedWindowId === this.windowId) {
          await this._syncCurrentActiveTab({ keepOnTransientFailure: true });
        }
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this._syncCurrentActiveTab({ keepOnTransientFailure: true });
      }
    });

    // Lightweight self-healing check
    this._healthTimer = setInterval(() => {
      if (this._closing || document.hidden) return;
      if (!detectPlatform(this.activeTabUrl)) return;
      const hasLocalCues = (this.adapterState?.primary?.cues?.length || 0) > 0;
      if (!this.connected || !hasLocalCues) {
        this._refreshFromActiveTab({ keepOnTransientFailure: true });
      }
    }, 2500);

    // Clean up drag mode / hotkey recording / session audio stream when Side Panel closes
    window.addEventListener('pagehide', () => {
      this._closing = true;
      if (this._detachPointerAutoBlur) {
        this._detachPointerAutoBlur();
        this._detachPointerAutoBlur = null;
      }
      this._stopSessionAudioStream();
      this._clearRetryTimers();
      if (this._healthTimer) {
        clearInterval(this._healthTimer);
        this._healthTimer = null;
      }
      if (
        this._bookmarkStorageListener &&
        typeof chrome !== 'undefined' &&
        chrome.storage &&
        chrome.storage.onChanged
      ) {
        chrome.storage.onChanged.removeListener(this._bookmarkStorageListener);
        this._bookmarkStorageListener = null;
      }
      this.subtitlesTab.destroy?.();
      this.hotkeysTab.cancelRecording?.();
      if (this.dragSlot) {
        this._sendToActiveTab({ type: 'DLP_TOGGLE_DRAG', slot: null });
      }
      if (this._port) {
        try {
          this._port.disconnect();
        } catch {
          // Ignore
        }
        this._port = null;
      }
    });

    if (matchedInitialTab) {
      await this._refreshFromActiveTab();
    } else {
      await this._syncCurrentActiveTab();
    }
    this._initialCheckDone = true;
  }

  async _connectLifecyclePort() {
    if (this._closing) return;
    try {
      const port = chrome.runtime.connect({ name: 'dlp-sidepanel' });
      this._port = port;

      port.onMessage.addListener((msg) => {
        if (msg && msg.type === 'DLP_CLOSE_SIDE_PANEL') {
          this._closing = true;
          this._stopSessionAudioStream();
          this.subtitlesTab.destroy?.();
          this.hotkeysTab.cancelRecording?.();
          if (this.dragSlot) {
            this._sendToActiveTab({ type: 'DLP_TOGGLE_DRAG', slot: null });
          }
          window.close();
        }
      });

      port.onDisconnect.addListener(() => {
        if (this._port === port) this._port = null;
        if (!this._closing) {
          setTimeout(() => this._connectLifecyclePort(), 150);
        }
      });

      let registerWindowId = this.windowId;
      let registerTabId = this.boundTabId ?? this.activeTabId;
      if (typeof registerWindowId !== 'number') {
        const win = await chrome.windows.getCurrent().catch(() => null);
        if (win && typeof win.id === 'number') {
          registerWindowId = win.id;
          this.windowId = win.id;
        }
      }
      if (typeof registerTabId !== 'number') {
        const query =
          typeof registerWindowId === 'number'
            ? { active: true, windowId: registerWindowId }
            : { active: true, currentWindow: true };
        const [tab] = await chrome.tabs.query(query);
        if (tab && typeof tab.id === 'number') {
          registerTabId = tab.id;
          if (detectPlatform(tab.url)) {
            this.boundTabId = tab.id;
          }
        }
      }
      if (typeof registerTabId === 'number' && this._port === port) {
        port.postMessage({
          type: 'DLP_SIDEPANEL_REGISTER',
          windowId: registerWindowId ?? undefined,
          tabId: registerTabId,
        });
      }
    } catch {
      // Ignore transient reconnect error
    }
  }

  _exitDragMode() {
    if (!this.dragSlot) return;
    this.dragSlot = null;
    this._renderAll();
    this._sendToActiveTab({ type: 'DLP_TOGGLE_DRAG', slot: null }).catch(() => {});
  }

  _selectTab(tabId) {
    this.activeTabName = tabId;
    if (tabId !== 'hotkeys') {
      this.hotkeysTab.cancelRecording?.();
    }
    if (tabId !== 'settings' && this.dragSlot) {
      this._exitDragMode();
    }

    for (const btn of this._tabButtons) {
      const active = btn.dataset.tab === tabId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    for (const [id, el] of Object.entries(this._panels)) {
      el.classList.toggle('is-active', id === tabId);
    }

    if (tabId === 'subtitles' && !this.subtitlesTab.isFindOpen()) {
      this.subtitlesTab.scrollToActive('auto', this._lastCurrentTime);
    } else if (tabId === 'api') {
      this.apiTab.refreshBackupStats?.();
    }
  }

  async _refreshYouTubePermissionStatus() {
    try {
      if (chrome.permissions && typeof chrome.permissions.contains === 'function') {
        this._youtubeGranted = await chrome.permissions.contains({ origins: [YOUTUBE_ORIGIN] });
        return this._youtubeGranted;
      }
      const res = await chrome.runtime.sendMessage({ type: 'LP_YOUTUBE_GET_STATUS' }).catch(() => null);
      this._youtubeGranted = Boolean(res && res.granted);
    } catch {
      this._youtubeGranted = false;
    }
    return this._youtubeGranted;
  }

  _showYouTubeRefreshNotice(message) {
    if (!this._ytRefreshNoticeEl || !this._ytRefreshNoticeText) return;
    this._ytRefreshNoticeText.textContent = message;
    this._ytRefreshNoticeEl.style.display = 'flex';
  }

  async _enableYouTubePermission() {
    try {
      if (!chrome.permissions || typeof chrome.permissions.request !== 'function') {
        return { ok: false, error: 'Permissions API unavailable.' };
      }
      const granted = await chrome.permissions.request({ origins: [YOUTUBE_ORIGIN] });
      if (!granted) {
        this._youtubeGranted = false;
        this._renderAll();
        return { ok: false, declined: true };
      }
      this._youtubeGranted = true;
      const res = await chrome.runtime
        .sendMessage({ type: 'LP_YOUTUBE_ENABLE_AFTER_GRANT' })
        .catch(() => null);

      const injectedOpenTab = Boolean(res && ((res.injectedCount || 0) > 0 || (res.openTabsCount || 0) > 0));
      let needsRefreshHint = Boolean(res && (res.failedCount > 0 || injectedOpenTab));

      if (this.activePlatform?.id === 'youtube') {
        // Give the freshly injected MAIN + ISOLATED scripts a brief moment to boot and read tracks
        await new Promise((resolve) => setTimeout(resolve, 650));
        await this._refreshFromActiveTab({ keepOnTransientFailure: true });
        const hasTracks = Array.isArray(this.adapterState?.tracks) && this.adapterState.tracks.length > 0;
        const onPlayback = this.activePlatform.isPlaybackRoute(this._extractRouteFromUrl(this.activeTabUrl));
        if (!this.connected || (onPlayback && !hasTracks) || injectedOpenTab) {
          needsRefreshHint = true;
        }
      }

      if (needsRefreshHint) {
        this._showYouTubeRefreshNotice(
          t(
            'ytRefreshNoticeText',
            undefined,
            'YouTube enabled! If captions do not load on this already-open tab, please refresh the page once.'
          )
        );
      }

      this._renderAll();
      return {
        ok: true,
        granted: true,
        needsRefreshHint,
      };
    } catch (err) {
      return {
        ok: false,
        error: String(err && err.message ? err.message : err),
      };
    }
  }

  async _disableYouTubePermission() {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'LP_YOUTUBE_DISABLE' }).catch(() => null);
      await this._refreshYouTubePermissionStatus();
      if (this._ytRefreshNoticeEl) this._ytRefreshNoticeEl.style.display = 'none';
      this._renderAll();
      return res || { ok: !this._youtubeGranted, granted: this._youtubeGranted };
    } catch (err) {
      return {
        ok: false,
        error: String(err && err.message ? err.message : err),
      };
    }
  }

  async _getBackupStats() {
    try {
      return await chrome.runtime.sendMessage({ type: 'LP_CHUNK_DB_STATS' });
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }

  async _exportBackup() {
    try {
      const [localData, dbResp] = await Promise.all([
        chrome.storage.local.get([
          SETTINGS_STORAGE_KEY,
          BOOKMARKS_STORAGE_KEY,
          AI_SYNC_CACHE_STORAGE_KEY,
        ]),
        chrome.runtime.sendMessage({ type: 'LP_CHUNK_DB_EXPORT' }).catch(() => null),
      ]);
      const chunkMap = dbResp && dbResp.ok && dbResp.map ? dbResp.map : {};
      const appVersion = chrome.runtime.getManifest ? chrome.runtime.getManifest().version : '1.6.0';
      const payload = buildBackupPayload({
        appVersion,
        settingsV2: localData?.[SETTINGS_STORAGE_KEY] || null,
        bookmarks: localData?.[BOOKMARKS_STORAGE_KEY] || {},
        aiSyncCache: localData?.[AI_SYNC_CACHE_STORAGE_KEY] || {},
        chunkCache: chunkMap,
      });

      const filename = formatBackupFilename();
      const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      return {
        ok: true,
        filename,
        episodeCount: Object.keys(chunkMap).length,
      };
    } catch (err) {
      return {
        ok: false,
        error: String(err && err.message ? err.message : err),
      };
    }
  }

  async _importBackup(parsedJson) {
    const check = validateBackupPayload(parsedJson);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }

    const res = await restoreBackupPayload(parsedJson, {
      storageArea: chrome.storage.local,
      mergeChunkMap: async (chunkMap) => {
        const resp = await chrome.runtime.sendMessage({
          type: 'LP_CHUNK_DB_MERGE',
          chunkMap,
        });
        return resp && resp.ok ? resp : { addedEpisodes: 0, mergedEpisodes: 0 };
      },
    });
    if (!res.ok) return res;

    await this.settings.load().catch(() => {});
    this._starredEpisodeKey = '';
    await this._sendToActiveTab({ type: 'DLP_RELOAD_CHUNK_CACHE' });
    this._renderAll();
    return res;
  }

  _extractRouteFromUrl(rawUrl) {
    try {
      const url = new URL(rawUrl || '');
      return `${url.pathname || ''}${url.search || ''}`;
    } catch {
      return '';
    }
  }

  _clearRetryTimers() {
    for (const id of this._retryTimers) clearTimeout(id);
    this._retryTimers = [];
  }

  _scheduleRefreshRetries(tabId) {
    this._clearRetryTimers();
    for (const delay of [400, 1200, 2500]) {
      const id = setTimeout(() => {
        if (this._closing || this.activeTabId !== tabId || this.connected) return;
        this._refreshFromActiveTab({ keepOnTransientFailure: true, isRetry: true });
      }, delay);
      this._retryTimers.push(id);
    }
  }

  async _syncCurrentActiveTab(options = {}) {
    try {
      if (this.boundTabId !== null) {
        const tab = await chrome.tabs.get(this.boundTabId);
        if (tab && typeof tab.id === 'number') {
          this.activeTabId = tab.id;
          this.activeTabUrl = tab.url || '';
          this._syncPlatform(this.activeTabUrl);
          await this._refreshFromActiveTab({ keepOnTransientFailure: true });
          return;
        }
      }
      const query =
        this.windowId !== null
          ? { active: true, windowId: this.windowId }
          : { active: true, currentWindow: true };
      const [tab] = await chrome.tabs.query(query);
      if (tab && typeof tab.id === 'number') {
        const changedTab = tab.id !== this.activeTabId;
        if (changedTab) {
          this.tabChunkEnabled = false;
          this.tabSentenceReflow = false;
          this.tabAiSync = { enabled: false, enabledEpisodeKey: '' };
        }
        this.activeTabId = tab.id;
        this.activeTabUrl = tab.url || '';
        const platform = this._syncPlatform(this.activeTabUrl);
        if (this.boundTabId === null && platform) {
          this.boundTabId = tab.id;
          if (this._port) {
            try {
              this._port.postMessage({
                type: 'DLP_SIDEPANEL_REGISTER',
                windowId: this.windowId,
                tabId: tab.id,
              });
            } catch {
              // Ignore
            }
          }
        }
        await this._refreshFromActiveTab({
          keepOnTransientFailure: Boolean(options.keepOnTransientFailure && !changedTab),
        });
      } else {
        this._resetConnection();
      }
    } catch {
      if (!options.keepOnTransientFailure) this._resetConnection();
    }
  }

  async _attachToTab(tabId) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (this.windowId !== null && tab.windowId !== this.windowId) {
        return;
      }
      const changedTab = tab.id !== this.activeTabId;
      if (changedTab) {
        this.tabChunkEnabled = false;
        this.tabSentenceReflow = false;
        this.tabAiSync = { enabled: false, enabledEpisodeKey: '' };
      }
      this.activeTabId = tab.id;
      this.activeTabUrl = tab.url || '';
      this._syncPlatform(this.activeTabUrl);
      await this._refreshFromActiveTab({ keepOnTransientFailure: !changedTab });
    } catch {
      this._resetConnection();
    }
  }

  _resetConnection() {
    this._clearRetryTimers();
    this.connected = false;
    this.playbackActive = false;
    this.currentPathname = '';
    this.currentEpisodeKey = '';
    this.dragSlot = null;
    this.bookmarkFilterActive = false;
    this.reflowNotice = null;
    this.tabChunkEnabled = false;
    this.tabSentenceReflow = false;
    this.tabAiSync = { enabled: false, enabledEpisodeKey: '' };
    this.chunkState = null;
    this.adapterState = EMPTY_ADAPTER_STATE;
    this.primaryIndex = -1;
    this._renderAll();
  }

  async _refreshFromActiveTab({ keepOnTransientFailure = false, isRetry = false } = {}) {
    const targetTabId = this.activeTabId;
    const platform = this._syncPlatform(this.activeTabUrl);
    if (!targetTabId || !platform) {
      this._resetConnection();
      return;
    }

    const res = await this._sendToActiveTab({ type: 'DLP_GET_STATE' });
    if (this.activeTabId !== targetTabId) return;

    if (!res || !res.ok) {
      if (!isRetry) {
        this._scheduleRefreshRetries(targetTabId);
      }
      if (!keepOnTransientFailure) {
        this.connected = false;
        this.playbackActive = false;
        this.dragSlot = null;
        this.bookmarkFilterActive = false;
        this.adapterState = EMPTY_ADAPTER_STATE;
        this.primaryIndex = -1;
        this._renderAll();
      }
      return;
    }

    const prevCueCount = this.adapterState?.primary?.cues?.length || 0;
    const prevGen = this.adapterState?.generation || 0;
    this._clearRetryTimers();
    this.connected = true;
    this._initialCheckDone = true;
    if (res.platformId) {
      this._syncPlatform(this.activeTabUrl, res.platformId);
    }
    this.playbackActive = Boolean(res.playbackActive);
    if (typeof res.paused === 'boolean') {
      this.paused = res.paused;
    }
    this.dragSlot = res.dragSlot || null;
    if (typeof res.bookmarkFilterActive === 'boolean') {
      this.bookmarkFilterActive = res.bookmarkFilterActive;
    }
    if ('reflowNotice' in res) {
      this.reflowNotice = res.reflowNotice || null;
    }
    this._applyIncomingTabAiModes(res);
    this._mergeIncomingChunkState(res);
    if (typeof res.pathname === 'string' && res.pathname) {
      this.currentPathname = res.pathname;
    }
    if (typeof res.episodeKey === 'string') {
      this.currentEpisodeKey = res.episodeKey;
    }
    if (typeof res.currentTime === 'number') {
      this._lastCurrentTime = res.currentTime;
    }
    this.adapterState = res.adapterState || EMPTY_ADAPTER_STATE;
    this.primaryIndex = typeof res.primaryIndex === 'number' ? res.primaryIndex : -1;
    this._reconcileAiSyncForCurrentRoute();
    this._renderAll();

    const nextCueCount = this.adapterState?.primary?.cues?.length || 0;
    const nextGen = this.adapterState?.generation || 0;
    if (
      this.activeTabName === 'subtitles' &&
      !this.subtitlesTab.isFindOpen() &&
      nextCueCount > 0 &&
      (prevCueCount === 0 ||
        prevGen !== nextGen ||
        (typeof this.subtitlesTab.hasPendingInitialScroll === 'function' &&
          this.subtitlesTab.hasPendingInitialScroll()))
    ) {
      this.subtitlesTab.scrollToActive('auto', this._lastCurrentTime);
    }
  }

  async _sendToActiveTab(message) {
    if (typeof this.activeTabId !== 'number') return null;
    try {
      return await chrome.tabs.sendMessage(this.activeTabId, message);
    } catch {
      return null;
    }
  }

  _getSessionAudioStream(tabId = this.activeTabId) {
    if (typeof tabId !== 'number') return null;
    return this._sessionAudioStreams.get(tabId) || null;
  }

  _hasLiveSessionAudio(tabId = this.activeTabId) {
    const stream = this._getSessionAudioStream(tabId);
    if (!stream) return false;
    return stream.getAudioTracks().some((track) => track.readyState === 'live');
  }

  _storeSessionAudioStream(stream, tabId = this.activeTabId) {
    if (typeof tabId !== 'number') return;
    this._stopSessionAudioStream(tabId);
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    // IMPORTANT: Keep the original getDisplayMedia stream (including its tiny 16x16@1fps video track)
    // intact — in Chrome, stopping the video track immediately kills the tab audio track too!
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (this._sessionAudioStreams.get(tabId) === stream && !this._hasLiveSessionAudio(tabId)) {
          this._sessionAudioStreams.delete(tabId);
        }
      });
    }
    this._sessionAudioStreams.set(tabId, stream);
  }

  _stopSessionAudioStream(tabId = null) {
    const stopStream = (stream) => {
      if (!stream) return;
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    };
    if (typeof tabId === 'number') {
      const existing = this._sessionAudioStreams.get(tabId);
      if (existing) {
        stopStream(existing);
        this._sessionAudioStreams.delete(tabId);
      }
      return;
    }
    for (const stream of this._sessionAudioStreams.values()) {
      stopStream(stream);
    }
    this._sessionAudioStreams.clear();
  }

  _currentEpisodeKey() {
    if (this.currentEpisodeKey) return this.currentEpisodeKey;
    const pid = this.activePlatform?.id || '';
    if (this.currentPathname) {
      const key = this.activePlatform
        ? this.activePlatform.buildNamespacedEpisodeKey(this.currentPathname)
        : extractEpisodeKey(this.currentPathname, pid);
      if (key) return key;
    }
    const route = this._extractRouteFromUrl(this.activeTabUrl);
    if (!route) return '';
    return this.activePlatform
      ? this.activePlatform.buildNamespacedEpisodeKey(route)
      : extractEpisodeKey(route, pid);
  }

  _ensureEpisodeBookmarksLoaded() {
    const episodeKey = this._currentEpisodeKey();
    if (episodeKey === this._starredEpisodeKey) return;
    this._starredEpisodeKey = episodeKey;
    this._starredKeys = new Set();
    if (!episodeKey) return;

    const pid = this.activePlatform?.id || '';
    const seq = ++this._bookmarksLoadSeq;
    (async () => {
      const loaded = await loadEpisodeBookmarks(episodeKey, pid);
      if (
        this._closing ||
        seq !== this._bookmarksLoadSeq ||
        this._starredEpisodeKey !== episodeKey
      ) {
        return;
      }
      this._starredKeys = loaded;
      this._renderAll();
    })();
  }

  async _toggleCueBookmark(bookmarkKey) {
    if (!bookmarkKey) return;
    const episodeKey = this._currentEpisodeKey();
    if (!episodeKey) return;
    const pid = this.activePlatform?.id || '';

    if (this._starredEpisodeKey !== episodeKey) {
      this._starredEpisodeKey = episodeKey;
      this._starredKeys = await loadEpisodeBookmarks(episodeKey, pid);
    }

    const next = new Set(this._starredKeys);
    if (next.has(bookmarkKey)) {
      next.delete(bookmarkKey);
    } else {
      next.add(bookmarkKey);
    }
    this._starredKeys = next;
    this._renderAll();
    await saveEpisodeBookmarks(episodeKey, next, pid);
  }

  async _clearAllEpisodeBookmarks() {
    const episodeKey = this._currentEpisodeKey();
    const prevCount = this._starredKeys.size;
    if (!episodeKey || prevCount === 0) return;
    const pid = this.activePlatform?.id || '';

    const primaryCues = this.adapterState?.primary?.cues;
    if (
      this.activePlatform?.capabilities?.supportsSentenceReflow &&
      Array.isArray(primaryCues) &&
      primaryCues.length > 0
    ) {
      const visibleKeys = new Set(primaryCues.map((c) => cueBookmarkKey(c)).filter(Boolean));
      const nextKeys = new Set();
      for (const key of this._starredKeys) {
        if (!visibleKeys.has(key)) nextKeys.add(key);
      }
      const removedCount = this._starredKeys.size - nextKeys.size;
      if (removedCount === 0) return;

      this._starredEpisodeKey = episodeKey;
      this._starredKeys = nextKeys;
      this._renderAll();
      await saveEpisodeBookmarks(episodeKey, nextKeys, pid);
      this._sendToActiveTab({
        type: 'DLP_SHOW_TOAST',
        message: t(
          'toastBookmarksClearedAll',
          [String(removedCount)],
          `Cleared all ${removedCount} bookmarks`
        ),
      });
      return;
    }

    this._starredEpisodeKey = episodeKey;
    this._starredKeys = new Set();
    this._renderAll();
    await saveEpisodeBookmarks(episodeKey, this._starredKeys, pid);
    this._sendToActiveTab({
      type: 'DLP_SHOW_TOAST',
      message: t('toastBookmarksClearedAll', [String(prevCount)], `Cleared all ${prevCount} bookmarks`),
    });
  }

  _currentPlaybackEpisodeKey() {
    if (!this.activePlatform) return '';
    const pathname = this.currentPathname || this._extractRouteFromUrl(this.activeTabUrl);
    if (!pathname || !this.activePlatform.isPlaybackRoute(pathname)) return '';
    return this.currentEpisodeKey || this.activePlatform.buildNamespacedEpisodeKey(pathname);
  }

  _isTabScopedAiModes() {
    return Boolean(this.activePlatform?.capabilities?.tabScopedAiModes);
  }

  _getEffectiveSettings() {
    return applyTabScopedModes(
      this.settings.get(),
      {
        chunkEnabled: this.tabChunkEnabled,
        sentenceReflow: this.tabSentenceReflow,
        aiSync: this.tabAiSync,
      },
      this._isTabScopedAiModes()
    );
  }

  _applyIncomingTabAiModes(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.tabChunkEnabled === 'boolean') {
      this.tabChunkEnabled = payload.tabChunkEnabled;
    }
    if (typeof payload.tabSentenceReflow === 'boolean') {
      this.tabSentenceReflow = payload.tabSentenceReflow;
    }
    if (payload.tabAiSync && typeof payload.tabAiSync === 'object') {
      const nextEnabled = Boolean(payload.tabAiSync.enabled);
      this.tabAiSync = {
        enabled: nextEnabled,
        enabledEpisodeKey: nextEnabled ? String(payload.tabAiSync.enabledEpisodeKey || '') : '',
      };
      if (this._isTabScopedAiModes() && !nextEnabled && typeof this.activeTabId === 'number') {
        this._stopSessionAudioStream(this.activeTabId);
        this._aiNeedsPermissionTabs.delete(this.activeTabId);
      }
    }
  }

  async _setChunkEnabled(next) {
    const enabled = Boolean(next);
    if (this._isTabScopedAiModes()) {
      this.tabChunkEnabled = enabled;
      this._renderAll();
      const res = await this._sendToActiveTab({ type: 'DLP_SET_TAB_CHUNK_ENABLED', enabled });
      if (res && res.ok) {
        this._applyIncomingTabAiModes(res);
        this._renderAll();
      }
      return res;
    }
    return this.settings.update({ chunkEnabled: enabled });
  }

  async _setSentenceReflow(next) {
    const enabled = Boolean(next);
    if (this._isTabScopedAiModes()) {
      this.tabSentenceReflow = enabled;
      this._renderAll();
      const res = await this._sendToActiveTab({ type: 'DLP_SET_TAB_SENTENCE_REFLOW', enabled });
      if (res && res.ok) {
        this._applyIncomingTabAiModes(res);
        this._renderAll();
      }
      return res;
    }
    return this.settings.update({ sentenceReflow: enabled });
  }

  _setAiSyncState({ enabled, enabledEpisodeKey = '' }) {
    const nextEnabled = Boolean(enabled);
    const nextEpKey = nextEnabled ? String(enabledEpisodeKey || '') : '';
    if (this._isTabScopedAiModes()) {
      this.tabAiSync = { enabled: nextEnabled, enabledEpisodeKey: nextEpKey };
      this._renderAll();
      return this._sendToActiveTab({
        type: 'DLP_SET_TAB_AI_SYNC',
        enabled: nextEnabled,
        enabledEpisodeKey: nextEpKey,
      });
    }
    return this.settings.updateAiSync({ enabled: nextEnabled, enabledEpisodeKey: nextEpKey });
  }

  /**
   * Ensures AI Auto-Sync never carries over from a previous episode:
   * when connected on a different episode (or outside playback), resets AI Sync to OFF
   * and stops this tab's audio capture stream without disturbing other OTT tabs.
   */
  _reconcileAiSyncForCurrentRoute() {
    if (!this.connected || !this.activePlatform) return;
    const aiCfg = this._getEffectiveSettings().aiSync;
    const currentEpKey = this._currentPlaybackEpisodeKey();
    if (!shouldResetAiSyncForEpisode(aiCfg, currentEpKey)) return;
    if (typeof this.activeTabId === 'number') {
      this._stopSessionAudioStream(this.activeTabId);
      this._aiNeedsPermissionTabs.delete(this.activeTabId);
    }
    this._setAiSyncState({ enabled: false, enabledEpisodeKey: '' });
  }

  async _triggerAiAutoSync() {
    if (this._aiRunning) {
      return { ok: false, error: t('errAiAlreadyRunning', undefined, 'AI Auto-Sync is already running.') };
    }

    const apiKey = String(this.settings.get().aiSync?.apiKey || '').trim();
    if (!apiKey) {
      this._selectTab('api');
      const errMsg = t(
        'apiFeedbackEnterAndSaveKey',
        undefined,
        'Please enter and save your Gemini API key first.'
      );
      if (typeof this.apiTab.showNotice === 'function') {
        this.apiTab.showNotice(errMsg, 'error');
      }
      return { ok: false, error: errMsg };
    }
    if (typeof this.activeTabId !== 'number' || !this.activePlatform) {
      return {
        ok: false,
        error: t(
          'errAiNeedPlatformTab',
          [this._getPlatformDisplayName()],
          'Please run from an active $PLATFORM$ playback tab.'
        ),
      };
    }

    const targetTabId = this.activeTabId;
    const currentEpKey = this._currentPlaybackEpisodeKey();
    const aiCfg = this._getEffectiveSettings().aiSync;
    if (!aiCfg?.enabled || aiCfg.enabledEpisodeKey !== currentEpKey) {
      this._setAiSyncState({ enabled: true, enabledEpisodeKey: currentEpKey });
    }

    // Reuse live session audio stream immediately if already granted for THIS tab (zero popup!)
    if (this._hasLiveSessionAudio(targetTabId)) {
      return this._runAiSyncWithStream(this._getSessionAudioStream(targetTabId), {
        keepStreamAlive: true,
      });
    }

    // Call getDisplayMedia IMMEDIATELY (synchronously before any await!) to preserve the click user gesture.
    let streamPromise;
    try {
      streamPromise = navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: { width: 16, height: 16, frameRate: 1 },
        selfBrowserSurface: 'exclude',
      });
    } catch (err) {
      const errMsg = t(
        'errAudioCaptureStartFail',
        [String(err && err.message ? err.message : err)],
        `Failed to start audio capture: ${String(err && err.message ? err.message : err)}`
      );
      await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    try {
      const rawStream = await streamPromise;
      if (rawStream.getAudioTracks().length === 0) {
        for (const tr of rawStream.getTracks()) tr.stop();
        const errMsg = t(
          'errAudioNoTabTrack',
          undefined,
          "Tab audio was not shared. Please enable 'Share tab audio' in the prompt."
        );
        await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
        return { ok: false, error: errMsg };
      }
      // Keep original stream alive while AI Auto-Sync stays ON in the current episode (stopped on OFF/episode change)
      this._aiNeedsPermissionTabs.delete(targetTabId);
      this._storeSessionAudioStream(rawStream, targetTabId);
      return await this._runAiSyncWithStream(this._getSessionAudioStream(targetTabId), {
        keepStreamAlive: true,
      });
    } catch (err) {
      const isCancelled = err && (err.name === 'NotAllowedError' || err.name === 'AbortError');
      const errMsg = isCancelled
        ? t('errAudioShareCancelled', undefined, 'Tab audio sharing was cancelled.')
        : t(
            'errAudioCaptureFail',
            [String(err && err.message ? err.message : err)],
            `Audio capture failed: ${String(err && err.message ? err.message : err)}`
          );
      await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }
  }

  async _runAiSyncWithStream(stream, { keepStreamAlive = true } = {}) {
    if (!stream || this._aiRunning) {
      return { ok: false, error: t('errAiAlreadyRunning', undefined, 'AI Auto-Sync is already running.') };
    }

    this._aiRunning = true;
    const targetTabId = this.activeTabId;

    try {
      const startCtx = await this._sendToActiveTab({ type: 'DLP_GET_AI_CONTEXT' });
      if (!startCtx || !startCtx.ok || !startCtx.playbackActive || !startCtx.baseCues?.length) {
        const errMsg = t(
          'errAiWaitSubtitles',
          undefined,
          'Please wait for subtitles to load before running AI Auto-Sync.'
        );
        await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
        return { ok: false, error: errMsg };
      }
      if (startCtx.paused) {
        const errMsg = t(
          'errAiMustBePlaying',
          undefined,
          'AI Auto-Sync can only run while the video is playing.'
        );
        await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
        return { ok: false, error: errMsg };
      }

      const durationSecLabel = (DEFAULT_CAPTURE_DURATION_MS / 1000).toFixed(1);
      await this._sendToActiveTab({
        type: 'DLP_AI_SYNC_STATUS',
        status: 'capturing',
        message: t('statusAiCapturingSec', [durationSecLabel], `Capturing audio sample (${durationSecLabel}s)…`),
      });

      // Synchronize contentTime on the EXACT instant the first AudioWorklet PCM chunk arrives
      // (eliminates AudioContext + audioWorklet.addModule startup bias of ~0.1–0.25s!)
      let exactStartTimePromise = null;
      const captureRes = await recordAudioStreamClip(stream, DEFAULT_CAPTURE_DURATION_MS, {
        routeToSpeakers: false,
        stopTracks: !keepStreamAlive,
        onRecordingStart: ({ chunkLeadSec }) => {
          exactStartTimePromise = (async () => {
            const tReq = performance.now();
            const ctx = await this._sendToActiveTab({ type: 'DLP_GET_AI_CONTEXT' });
            if (!ctx || !ctx.ok || !Number.isFinite(ctx.currentTime)) return null;
            const halfRttSec = Math.min(0.1, (performance.now() - tReq) / 2000);
            return Math.max(0, ctx.currentTime - chunkLeadSec - halfRttSec);
          })();
        },
      });

      if (!captureRes || !captureRes.ok) {
        const errMsg = captureRes?.error || t('errAudioRecordGeneric', undefined, 'Audio recording failed.');
        await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
        return { ok: false, error: errMsg };
      }

      const postCtx = await this._sendToActiveTab({ type: 'DLP_GET_AI_CONTEXT' });
      const exactStartTime = exactStartTimePromise ? await exactStartTimePromise : null;
      const captureStartContentTime = Number.isFinite(exactStartTime)
        ? exactStartTime
        : startCtx.currentTime + (captureRes.startupLagSec || 0);
      const captureEndContentTime =
        postCtx && postCtx.ok ? postCtx.currentTime : captureStartContentTime + captureRes.durationSec;

      const res = await chrome.runtime.sendMessage({
        type: 'DLP_ANALYZE_AI_SYNC_CLIP',
        tabId: targetTabId,
        captureStartContentTime,
        captureEndContentTime,
        durationSec: captureRes.durationSec,
        wavBase64: captureRes.wavBase64,
        mimeType: captureRes.mimeType,
        envelope: captureRes.envelope,
        baseCues: startCtx.baseCues,
      });

      await this._refreshFromActiveTab({ keepOnTransientFailure: true });
      return res;
    } catch (err) {
      const errMsg = t(
        'errAudioCaptureFail',
        [String(err && err.message ? err.message : err)],
        `Audio capture failed: ${String(err && err.message ? err.message : err)}`
      );
      await this._sendToActiveTab({ type: 'DLP_AI_SYNC_STATUS', status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    } finally {
      this._aiRunning = false;
    }
  }

  _renderChunkStatsBadge(settings) {
    if (!this._chunkStatBtn || !this._chunkAiVal || !this._chunkLocalVal) return;
    const stats = this.chunkState?.stats;
    const show = Boolean(
      settings?.enabled !== false &&
        settings?.chunkEnabled &&
        this.connected &&
        this.playbackActive &&
        stats &&
        Number(stats.analyzedCount) > 0
    );
    if (!show) {
      this._chunkStatBtn.style.display = 'none';
      return;
    }

    const aiCount = Number(stats.aiCount) || 0;
    const localCount = Number(stats.localCount) || 0;
    const aiPct = Number(stats.aiPct) || 0;
    const localPct = Number(stats.localPct) || 0;
    const analyzedCount = Number(stats.analyzedCount) || 0;
    const totalCues = Number(stats.totalCues) || 0;

    const isCount = this._chunkStatMode === 'count';
    this._chunkAiVal.textContent = isCount ? String(aiCount) : `${aiPct}%`;
    this._chunkLocalVal.textContent = isCount ? String(localCount) : `${localPct}%`;
    if (this._chunkStatAiEl) {
      this._chunkStatAiEl.classList.toggle('is-zero', aiCount === 0);
    }
    if (this._chunkStatLocalEl) {
      this._chunkStatLocalEl.classList.toggle('has-local', localCount > 0);
      this._chunkStatLocalEl.classList.toggle('is-zero', localCount === 0);
    }

    const tooltip = t(
      'footerChunkStatTitle',
      [
        String(aiCount),
        String(aiPct),
        String(localCount),
        String(localPct),
        String(analyzedCount),
        String(totalCues),
      ],
      `Chunked · AI ${aiCount} (${aiPct}%) · Local dict ${localCount} (${localPct}%) · ${analyzedCount}/${totalCues} cues (Click: % ↔ count)`
    );
    this._chunkStatBtn.title = tooltip;
    this._chunkStatBtn.setAttribute('aria-label', tooltip);
    this._chunkStatBtn.style.display = 'inline-flex';
  }

  _renderAll() {
    this._ensureEpisodeBookmarksLoaded();

    const s = this._getEffectiveSettings();
    const enabled = s.enabled !== false;
    const aiEnabled = Boolean(s.aiSync && s.aiSync.enabled);
    const chunkEnabled = Boolean(s.chunkEnabled);
    const platformDisplayName = this._getPlatformDisplayName();

    this._enabledSwitch.setAttribute('aria-checked', String(enabled));
    this._enabledLabel.textContent = enabled ? 'ON' : 'OFF';
    this._brandDot.classList.toggle('is-off', !enabled);

    if (this.activePlatform && this.activePlatform.displayName) {
      if (this._enabledWrap) {
        this._enabledWrap.title = t(
          'hdrTogglePlatformTitle',
          [platformDisplayName],
          'Toggle $PLATFORM$ On/Off (chrome://extensions/shortcuts)'
        );
      }
      this._enabledSwitch.setAttribute(
        'aria-label',
        t('hdrTogglePlatformAria', [platformDisplayName], 'Toggle $PLATFORM$ On/Off')
      );
    } else {
      if (this._enabledWrap) {
        this._enabledWrap.title = t(
          'hdrToggleTitle',
          undefined,
          'Toggle extension On/Off (chrome://extensions/shortcuts)'
        );
      }
      this._enabledSwitch.setAttribute(
        'aria-label',
        t('hdrToggleAria', undefined, 'Toggle extension On/Off')
      );
    }

    if (this._platformBadge) {
      if (this.activePlatform && this.activePlatform.displayName) {
        this._platformBadge.textContent = this.activePlatform.displayName;
        this._platformBadge.style.display = 'inline-flex';
      } else {
        this._platformBadge.textContent = '';
        this._platformBadge.style.display = 'none';
      }
    }

    this._aiSwitch.setAttribute('aria-checked', String(aiEnabled));
    this._aiLabel.style.color = aiEnabled ? 'var(--accent-bright)' : '';

    if (this._chunkSwitch && this._chunkLabel) {
      this._chunkSwitch.setAttribute('aria-checked', String(chunkEnabled));
      this._chunkLabel.style.color = chunkEnabled ? 'var(--accent-bright)' : '';
    }

    const isUngrantedYouTube = Boolean(
      this.activePlatform && this.activePlatform.id === 'youtube' && !this._youtubeGranted
    );
    if (this._ytOptinBannerEl) {
      this._ytOptinBannerEl.style.display = isUngrantedYouTube ? 'flex' : 'none';
    }
    if (
      this._ytRefreshNoticeEl &&
      this.connected &&
      Array.isArray(this.adapterState?.tracks) &&
      this.adapterState.tracks.length > 0
    ) {
      this._ytRefreshNoticeEl.style.display = 'none';
    }

    // Footer status indicator (concise + single-line ellipsis + title sync)
    if (!this.activePlatform) {
      this._connDot.className = 'dlp-status-dot';
      this._connText.textContent = t('connNotSupported', undefined, 'Not a supported streaming page');
    } else if (isUngrantedYouTube) {
      this._connDot.className = 'dlp-status-dot';
      this._connText.textContent = t(
        'connYoutubeNotEnabled',
        undefined,
        'YouTube not enabled · Click Enable above'
      );
    } else if (!this.connected) {
      this._connDot.className = 'dlp-status-dot is-loading';
      this._connText.textContent = t(
        'connWaiting',
        [platformDisplayName],
        'Waiting for $PLATFORM$ (try refreshing)'
      );
    } else if (!this.playbackActive) {
      this._connDot.className = 'dlp-status-dot is-est';
      this._connText.textContent = t(
        'connIdle',
        [platformDisplayName],
        '$PLATFORM$ connected · Waiting for playback'
      );
    } else if (!enabled) {
      this._connDot.className = 'dlp-status-dot';
      this._connText.textContent = t(
        'connPausedExt',
        [platformDisplayName],
        '$PLATFORM$ connected · Paused (OFF)'
      );
    } else {
      this._connDot.className = 'dlp-status-dot is-ok';
      this._connText.textContent = t('connLive', undefined, 'Playing · Connected');
    }
    this._connText.title = this._connText.textContent;

    this._renderChunkStatsBadge(s);

    if (this._hiddenBadge) {
      const primaryHidden = Boolean(s.primary?.hidden && s.primary?.language !== 'none');
      const secondaryHidden = Boolean(s.secondary?.hidden && s.secondary?.language !== 'none');
      if (primaryHidden && secondaryHidden) {
        this._hiddenBadge.textContent = t('footerHiddenBoth', undefined, 'Both Hidden');
        this._hiddenBadge.style.display = 'inline-flex';
      } else if (primaryHidden) {
        this._hiddenBadge.textContent = t('footerHiddenPrimary', undefined, 'Primary Hidden');
        this._hiddenBadge.style.display = 'inline-flex';
      } else if (secondaryHidden) {
        this._hiddenBadge.textContent = t('footerHiddenSecondary', undefined, 'Secondary Hidden');
        this._hiddenBadge.style.display = 'inline-flex';
      } else {
        this._hiddenBadge.textContent = '';
        this._hiddenBadge.style.display = 'none';
      }
    }

    this.subtitlesTab.sync({
      adapterState: this.adapterState,
      settings: s,
      activeIndex: this.primaryIndex,
      currentTime: this._lastCurrentTime,
      isPaused: this.paused,
      aiNeedsSessionPermission:
        typeof this.activeTabId === 'number' &&
        this._aiNeedsPermissionTabs.has(this.activeTabId) &&
        !this._hasLiveSessionAudio(this.activeTabId),
      bookmarks: this._starredKeys,
      starredKeys: this._starredKeys,
      filterStarredOnly: this.bookmarkFilterActive,
      bookmarkFilterActive: this.bookmarkFilterActive,
      reflowNotice: this.reflowNotice,
      chunkState: this.chunkState,
      platformDisplayName,
    });
    this.subtitlesTab.setActiveIndex(
      this.primaryIndex,
      this.activeTabName === 'subtitles',
      this._lastCurrentTime
    );

    const supportsSentenceReflow = Boolean(this.activePlatform?.capabilities?.supportsSentenceReflow);

    this.settingsTab.sync({
      settings: s,
      adapterState: this.adapterState,
      dragSlot: this.dragSlot,
      supportsSentenceReflow,
    });

    this.hotkeysTab.sync({ settings: s, supportsSentenceReflow });
    this.apiTab.sync({
      settings: s,
      adapterState: this.adapterState,
      chunkState: this.chunkState,
      platformDisplayName,
      youtubeGranted: this._youtubeGranted,
    });
  }
}

const controller = new SidePanelController();
controller.init();
