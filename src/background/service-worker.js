// MV3 ephemeral service worker for Lingsody:
// Manages Chrome Side Panel toggling across registered OTT platforms, toolbar ON/OFF icon & badge sync,
// chrome://extensions/shortcuts commands, Gemini API testing, chunk batch/word lookup proxy,
// and state-locked tabCapture + Offscreen AI Auto-Sync orchestration.

import {
  getDefaultModelForProvider,
  getProviderMeta,
  getProviderOrigin,
  normalizeProviderId,
  providerNeedsOptionalPermission,
} from '../core/ai-providers.js';
import { computeAiSyncOffsets, selectCandidateCues } from '../core/ai-sync.js';
import { t } from '../core/i18n.js';
import { detectPlatform, getAllMatchPatterns, getAllPlatforms } from '../platforms/registry.js';
import {
  LEGACY_DISNEY_EXT_ID,
  LEGACY_DISNEY_MIGRATED_KEY,
  LEGACY_EXPORT_MESSAGE_TYPE,
  ensureStorageMigrated,
  extractLegacyExportPayload,
  importLegacyDisneyPayload,
} from '../storage/migrate.js';
import {
  SETTINGS_STORAGE_KEY,
  isPlatformEnabled,
  sanitizeSettingsV2,
  setPlatformEnabledInV2,
} from '../storage/settings.js';
import {
  analyzeAudioForSyncWithProvider,
  analyzeChunkBatchWithProvider,
  lookupWordMeaningWithProvider,
  testProviderConnection,
} from './ai-router.js';
import { ensureChunkDbMigrated, getChunkDb } from './chunk-db.js';

const AI_JOB_LOCK_KEY = 'dlp_ai_sync_job_state';
const CHUNK_SEARCH_TAB_KEY = 'dlp_chunk_search_tab_id';
const COMMAND_TOGGLE = 'toggle-extension';
const COMMAND_TOGGLE_PANEL = 'toggle-side-panel';
const COMMAND_RUN_AI_SYNC = 'run-ai-sync';
const CONTEXT_MENU_IMAGE_SEARCH = 'dlp-google-image-search';
const SIDEPANEL_PATH = 'src/sidepanel/sidepanel.html';
const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
const CAPTURE_DURATION_MS = 8500;
const GOOGLE_SEARCH_URL_RE = /^https:\/\/www\.google\.com\/search\?/i;
const YOUTUBE_ORIGIN = 'https://www.youtube.com/*';
const YT_SCRIPT_MAIN_ID = 'lingsody-youtube-main';
const YT_SCRIPT_ISOLATED_ID = 'lingsody-youtube-isolated';

const ACTIVE_ICONS = {
  16: '/icons/icon-16.png',
  32: '/icons/icon-32.png',
  48: '/icons/icon-48.png',
  128: '/icons/icon-128.png',
};

const OFF_ICONS = {
  16: '/icons/icon-off-16.png',
  32: '/icons/icon-off-32.png',
  48: '/icons/icon-off-48.png',
  128: '/icons/icon-off-128.png',
};

const offscreenExactStartTimes = new Map(); // tabId -> Promise<number|null>
const tabChunkControllers = new Map(); // tabId -> Set<AbortController>
let aiSyncInFlight = false;
let contextMenuRegisterChain = Promise.resolve();
let legacyImportInFlight = null;
let youtubePermissionGrantedCache = null;
let youtubeScriptSyncChain = Promise.resolve();

async function hasYouTubeHostPermission() {
  if (!chrome.permissions || typeof chrome.permissions.contains !== 'function') {
    youtubePermissionGrantedCache = false;
    return false;
  }
  try {
    const granted = await chrome.permissions.contains({ origins: [YOUTUBE_ORIGIN] });
    youtubePermissionGrantedCache = Boolean(granted);
    return youtubePermissionGrantedCache;
  } catch {
    youtubePermissionGrantedCache = false;
    return false;
  }
}

// Warm permission cache on ephemeral SW wakeup so action.onClicked can open Side Panel synchronously
hasYouTubeHostPermission().catch(() => {});

function syncYouTubeDynamicScripts() {
  // Serialize concurrent calls (e.g. chrome.permissions.onAdded + LP_YOUTUBE_ENABLE_AFTER_GRANT)
  // so two callers never race on getRegisteredContentScripts -> registerContentScripts.
  const run = youtubeScriptSyncChain.then(async () => {
    const granted = await hasYouTubeHostPermission();
    if (!chrome.scripting || typeof chrome.scripting.getRegisteredContentScripts !== 'function') {
      return { ok: true, granted };
    }
    try {
      const existing = await chrome.scripting
        .getRegisteredContentScripts({ ids: [YT_SCRIPT_MAIN_ID, YT_SCRIPT_ISOLATED_ID] })
        .catch(() => []);
      const existingIds = new Set(existing.map((s) => s.id));

      if (granted) {
        const toRegister = [];
        if (!existingIds.has(YT_SCRIPT_MAIN_ID)) {
          toRegister.push({
            id: YT_SCRIPT_MAIN_ID,
            matches: [YOUTUBE_ORIGIN],
            js: ['src/platforms/youtube/main/youtube-bridge.js'],
            runAt: 'document_start',
            world: 'MAIN',
            persistAcrossSessions: true,
          });
        }
        if (!existingIds.has(YT_SCRIPT_ISOLATED_ID)) {
          toRegister.push({
            id: YT_SCRIPT_ISOLATED_ID,
            matches: [YOUTUBE_ORIGIN],
            js: ['src/content/loader.js'],
            runAt: 'document_idle',
            world: 'ISOLATED',
            persistAcrossSessions: true,
          });
        }
        if (toRegister.length > 0) {
          await chrome.scripting.registerContentScripts(toRegister);
        }
      } else if (existingIds.size > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: Array.from(existingIds) });
      }
      return { ok: true, granted };
    } catch (err) {
      console.error('[Lingsody:sw] Failed to sync YouTube dynamic scripts:', err);
      return { ok: false, granted, error: String(err && err.message ? err.message : err) };
    }
  });
  youtubeScriptSyncChain = run.catch(() => {});
  return run;
}

async function injectYouTubeIntoOpenTabs() {
  if (!chrome.scripting || typeof chrome.scripting.executeScript !== 'function') {
    return { injectedCount: 0, openTabsCount: 0, failedCount: 0 };
  }
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: YOUTUBE_ORIGIN });
  } catch {
    return { injectedCount: 0, openTabsCount: 0, failedCount: 0 };
  }

  let injectedCount = 0;
  let failedCount = 0;

  for (const tab of tabs) {
    if (!tab || typeof tab.id !== 'number') continue;
    // Skip tabs that already have a live Lingsody content script
    const existingState = await chrome.tabs
      .sendMessage(tab.id, { type: 'DLP_GET_STATE' })
      .catch(() => null);
    if (existingState && existingState.ok) continue;

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/platforms/youtube/main/youtube-bridge.js'],
        world: 'MAIN',
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/content/loader.js'],
        world: 'ISOLATED',
      });
      injectedCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  return { injectedCount, openTabsCount: tabs.length, failedCount };
}

function requestLegacyExtensionExport(extensionId = LEGACY_DISNEY_EXT_ID, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!extensionId || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      chrome.runtime.sendMessage(extensionId, { type: LEGACY_EXPORT_MESSAGE_TYPE }, (resp) => {
        // Accessing chrome.runtime.lastError suppresses unchecked runtime.lastError warnings
        const err = chrome.runtime.lastError;
        if (err) {
          finish(null);
          return;
        }
        const payload = extractLegacyExportPayload(resp);
        if (!payload) {
          finish(null);
          return;
        }
        finish(payload);
      });
    } catch {
      finish(null);
    }
  });
}

async function attemptLegacyDisneyImport({ force = false } = {}) {
  if (legacyImportInFlight) return legacyImportInFlight;

  const task = (async () => {
    try {
      await ensureStorageMigrated().catch(() => {});
      if (!force) {
        const stored = await chrome.storage.local.get(LEGACY_DISNEY_MIGRATED_KEY).catch(() => null);
        if (stored && stored[LEGACY_DISNEY_MIGRATED_KEY]) {
          return { ok: true, alreadyImported: true, hadData: false };
        }
      }

      const payload = await requestLegacyExtensionExport(LEGACY_DISNEY_EXT_ID);
      if (!payload) {
        // Legacy extension is not installed or not yet updated to v1.3.8:
        // do NOT commit LEGACY_DISNEY_MIGRATED_KEY so future startup/panel open can retry cleanly.
        return { ok: false, reason: 'unavailable', hadData: false };
      }

      const res = await importLegacyDisneyPayload(payload, null, { force });
      if (res.hadData) {
        await syncAllTabsActionBadge();
      }
      return { ok: true, ...res };
    } catch (err) {
      return {
        ok: false,
        error: String(err && err.message ? err.message : err),
      };
    } finally {
      legacyImportInFlight = null;
    }
  })();

  legacyImportInFlight = task;
  return task;
}

function safeSendResponse(sendResponse, payload) {
  try {
    sendResponse(payload);
  } catch {
    // Message channel or sender tab may already be closed
  }
}

function isSupportedTabUrl(url) {
  return Boolean(detectPlatform(url));
}

async function resolvePlatformDisplayName(tabId) {
  if (typeof tabId === 'number') {
    try {
      const tab = await chrome.tabs.get(tabId);
      const platform = detectPlatform(tab?.url || '');
      if (platform && platform.displayName) return platform.displayName;
    } catch {
      // Ignore closed/inaccessible tab
    }
  }
  return 'OTT';
}

async function syncSidePanelForTab(tabId, url) {
  if (typeof tabId !== 'number' || !chrome.sidePanel || typeof chrome.sidePanel.setOptions !== 'function') {
    return;
  }
  try {
    if (isSupportedTabUrl(url)) {
      await chrome.sidePanel.setOptions({
        tabId,
        path: SIDEPANEL_PATH,
        enabled: true,
      });
    } else {
      await chrome.sidePanel.setOptions({
        tabId,
        enabled: false,
      });
    }
  } catch {
    // Tab may have closed
  }
}

async function syncAllTabsSidePanel() {
  if (!chrome.sidePanel || typeof chrome.sidePanel.setOptions !== 'function') return;
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((tab) => syncSidePanelForTab(tab.id, tab.url)));
  } catch {
    // Ignore transient query errors
  }
}

async function configureSidePanelBehavior() {
  try {
    if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    }
    if (chrome.sidePanel && typeof chrome.sidePanel.setOptions === 'function') {
      // Disable globally by default; enable per-tab ONLY on registered OTT streaming platforms
      await chrome.sidePanel.setOptions({ enabled: false });
    }
    await syncAllTabsSidePanel();
  } catch (err) {
    console.error('[Lingsody:sw] Failed to set sidePanel behavior:', err);
  }
}

async function readSettingsV2() {
  try {
    await ensureStorageMigrated().catch(() => {});
    const data = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    return sanitizeSettingsV2(data && data[SETTINGS_STORAGE_KEY] ? data[SETTINGS_STORAGE_KEY] : null);
  } catch {
    return sanitizeSettingsV2(null);
  }
}

function formatSupportedPlatformsLabel() {
  return getAllPlatforms()
    .map((p) => p.displayName)
    .filter(Boolean)
    .join(' · ');
}

async function syncActionBadgeGlobal() {
  try {
    const platformsLabel = formatSupportedPlatformsLabel();
    await chrome.action.setIcon({ path: OFF_ICONS });
    await chrome.action.setBadgeText({ text: '' });
    await chrome.action.setTitle({
      title: t(
        'actionTitleUnsupported',
        [platformsLabel],
        'Lingsody (Available on $PLATFORMS$)'
      ),
    });
  } catch {
    // Ignore transient badge/icon update errors
  }
}

async function syncActionBadgeForTab(tabId, url, v2) {
  if (typeof tabId !== 'number') return;
  try {
    const platform = detectPlatform(url || '');
    if (!platform) {
      const platformsLabel = formatSupportedPlatformsLabel();
      await chrome.action.setIcon({ tabId, path: OFF_ICONS });
      await chrome.action.setBadgeText({ tabId, text: '' });
      await chrome.action.setTitle({
        tabId,
        title: t(
          'actionTitleUnsupported',
          [platformsLabel],
          'Lingsody (Available on $PLATFORMS$)'
        ),
      });
      return;
    }

    if (platform.optionalPermission && platform.id === 'youtube') {
      const ytGranted = await hasYouTubeHostPermission();
      if (!ytGranted) {
        await chrome.action.setIcon({ tabId, path: OFF_ICONS });
        await chrome.action.setBadgeText({ tabId, text: '' });
        await chrome.action.setTitle({
          tabId,
          title: t(
            'actionTitleYoutubeNotEnabled',
            undefined,
            'Lingsody (YouTube): Click to open Side Panel and enable YouTube'
          ),
        });
        return;
      }
    }

    const enabled = isPlatformEnabled(v2, platform.id);
    await chrome.action.setIcon({ tabId, path: enabled ? ACTIVE_ICONS : OFF_ICONS });
    if (enabled) {
      await chrome.action.setBadgeText({ tabId, text: '' });
      await chrome.action.setTitle({
        tabId,
        title: t(
          'actionTitlePlatformOn',
          [platform.displayName],
          'Lingsody ($PLATFORM$): ON (Click to turn off)'
        ),
      });
    } else {
      await chrome.action.setBadgeText({ tabId, text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#374151' });
      await chrome.action.setTitle({
        tabId,
        title: t(
          'actionTitlePlatformOff',
          [platform.displayName],
          'Lingsody ($PLATFORM$): OFF (Click to turn on)'
        ),
      });
    }
  } catch {
    // Tab may have closed or be inaccessible
  }
}

async function syncAllTabsActionBadge(v2 = null) {
  try {
    const resolvedV2 = v2 ? sanitizeSettingsV2(v2) : await readSettingsV2();
    await syncActionBadgeGlobal();
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((tab) => syncActionBadgeForTab(tab.id, tab.url, resolvedV2)));
  } catch {
    // Ignore transient tab query errors
  }
}

function registerTabChunkController(tabId, controller) {
  if (typeof tabId !== 'number') return;
  let set = tabChunkControllers.get(tabId);
  if (!set) {
    set = new Set();
    tabChunkControllers.set(tabId, set);
  }
  set.add(controller);
}

function unregisterTabChunkController(tabId, controller) {
  if (typeof tabId !== 'number') return;
  const set = tabChunkControllers.get(tabId);
  if (!set) return;
  set.delete(controller);
  if (set.size === 0) tabChunkControllers.delete(tabId);
}

function abortAllTabChunkControllers(tabId) {
  if (typeof tabId !== 'number') return;
  const set = tabChunkControllers.get(tabId);
  if (!set) return;
  for (const ctrl of set) {
    try {
      ctrl.abort();
    } catch {
      // Ignore
    }
  }
  set.clear();
  tabChunkControllers.delete(tabId);
}

async function openChunkSearchTab({ url, sourceTab, searchTabMode = 'reuse' }) {
  const safeUrl = typeof url === 'string' && GOOGLE_SEARCH_URL_RE.test(url) ? url : '';
  if (!safeUrl) {
    return { ok: false, error: t('errInvalidSearchUrl', undefined, 'Invalid search URL.') };
  }

  if (searchTabMode === 'reuse') {
    try {
      const stored = await chrome.storage.session.get(CHUNK_SEARCH_TAB_KEY);
      const savedTabId =
        stored && typeof stored[CHUNK_SEARCH_TAB_KEY] === 'number'
          ? stored[CHUNK_SEARCH_TAB_KEY]
          : null;
      if (savedTabId !== null) {
        const existing = await chrome.tabs.get(savedTabId).catch(() => null);
        if (existing && typeof existing.id === 'number') {
          await chrome.tabs.update(existing.id, { url: safeUrl, active: true });
          if (typeof existing.windowId === 'number') {
            chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
          }
          return { ok: true, tabId: existing.id, reused: true };
        }
        // Previously saved search tab was closed — clean up stale session ID
        await chrome.storage.session.remove(CHUNK_SEARCH_TAB_KEY).catch(() => {});
      }
    } catch {
      // Fall through to creating a new tab
    }
  }

  let tabRef = sourceTab && typeof sourceTab.id === 'number' ? sourceTab : null;
  if (!tabRef) {
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (activeTab && typeof activeTab.id === 'number') tabRef = activeTab;
    } catch {
      // Ignore
    }
  }

  const createProps = { url: safeUrl, active: true };
  if (tabRef) {
    if (typeof tabRef.windowId === 'number') createProps.windowId = tabRef.windowId;
    if (typeof tabRef.index === 'number' && tabRef.index >= 0) createProps.index = tabRef.index + 1;
    if (typeof tabRef.id === 'number') createProps.openerTabId = tabRef.id;
  }

  let created = null;
  try {
    created = await chrome.tabs.create(createProps);
  } catch {
    try {
      created = await chrome.tabs.create({ url: safeUrl, active: true });
    } catch (err) {
      return {
        ok: false,
        error: String(err && err.message ? err.message : err),
      };
    }
  }
  if (searchTabMode === 'reuse' && created && typeof created.id === 'number') {
    await chrome.storage.session.set({ [CHUNK_SEARCH_TAB_KEY]: created.id }).catch(() => {});
  }
  return { ok: true, tabId: created?.id ?? null, reused: false };
}

async function toggleExtensionForTab(tab = null) {
  try {
    let targetTab = tab && typeof tab.id === 'number' ? tab : null;
    if (!targetTab) {
      try {
        const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (activeTab && typeof activeTab.id === 'number') targetTab = activeTab;
      } catch {
        // Ignore
      }
    }

    const platform = detectPlatform(targetTab?.url || '');
    if (!platform) {
      // Ignore clicks / toggle shortcut on non-OTT tabs to prevent accidental background changes
      return;
    }

    // If YouTube host permission is not yet granted, open the Side Panel so the user
    // immediately sees the one-click [Enable YouTube] onboarding banner instead of toggling silently.
    if (platform.optionalPermission && platform.id === 'youtube') {
      const ytGranted = await hasYouTubeHostPermission();
      if (!ytGranted) {
        if (targetTab && typeof targetTab.id === 'number') {
          await toggleSidePanelForTab(targetTab.id, targetTab.url);
        }
        return;
      }
    }

    const v2 = await readSettingsV2();
    const nextEnabled = !isPlatformEnabled(v2, platform.id);
    const updated = setPlatformEnabledInV2(v2, platform.id, nextEnabled);

    await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: updated });
    await syncAllTabsActionBadge(updated);
  } catch (err) {
    console.error('[Lingsody:sw] Failed to toggle extension state:', err);
  }
}

// NOTE: configureSidePanelBehavior() runs in onInstalled / onStartup ONLY —
// never at top-level on every ephemeral SW wakeup, or setOptions({ enabled: false })
// would race with chrome.sidePanel.open({ tabId }) when the user clicks the trigger button!

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === 'loading' || changeInfo.status === 'complete') {
    const nextUrl = changeInfo.url || tab.url;
    syncSidePanelForTab(tabId, nextUrl).catch(() => {});
    readSettingsV2()
      .then((v2) => syncActionBadgeForTab(tabId, nextUrl, v2))
      .catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    const v2 = await readSettingsV2();
    await Promise.all([
      syncSidePanelForTab(tab.id, tab.url),
      syncActionBadgeForTab(tab.id, tab.url, v2),
    ]);
  } catch {
    // Ignore closed tab
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  abortAllTabChunkControllers(tabId);
  offscreenExactStartTimes.delete(tabId);
});

chrome.action.onClicked.addListener((tab) => {
  try {
    // Preserve synchronous user gesture for chrome.sidePanel.open() when clicking the toolbar icon
    // on an ungranted YouTube tab (opens the Side Panel directly to the [Enable YouTube] banner).
    const platform = detectPlatform(tab?.url || '');
    if (
      tab &&
      typeof tab.id === 'number' &&
      platform &&
      platform.optionalPermission &&
      platform.id === 'youtube' &&
      youtubePermissionGrantedCache === false
    ) {
      toggleSidePanelForTab(tab.id, tab.url).catch(() => {});
      return;
    }
    toggleExtensionForTab(tab).catch(() => {});
  } catch {
    // Ignore transient action errors
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === COMMAND_TOGGLE) {
    toggleExtensionForTab(tab).catch(() => {});
    return;
  }
  if (command === COMMAND_TOGGLE_PANEL) {
    if (tab && typeof tab.id === 'number') {
      if (isSupportedTabUrl(tab.url)) {
        toggleSidePanelForTab(tab.id, tab.url).catch(() => {});
      }
    } else {
      (async () => {
        try {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (activeTab && typeof activeTab.id === 'number' && isSupportedTabUrl(activeTab.url)) {
            await toggleSidePanelForTab(activeTab.id, activeTab.url);
          }
        } catch {
          // Ignore transient command errors
        }
      })();
    }
    return;
  }
  if (command === COMMAND_RUN_AI_SYNC) {
    (async () => {
      try {
        const targetTab =
          tab && typeof tab.id === 'number'
            ? tab
            : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
        if (targetTab && typeof targetTab.id === 'number' && isSupportedTabUrl(targetTab.url)) {
          await runAiAutoSync(targetTab.id);
        }
      } catch {
        // Ignore transient command errors
      }
    })();
  }
});

// Active Side Panel ports per tabId so triggers and shortcuts can toggle open/close per OTT tab.
const sidePanelPorts = new Map(); // tabId -> Set<chrome.runtime.Port>

function refocusTabPlayer(tabId, { delayed = false } = {}) {
  if (typeof tabId !== 'number') return;
  const send = () => {
    try {
      chrome.tabs.sendMessage(tabId, { type: 'DLP_REFOCUS_PLAYER' }).catch(() => {});
    } catch {
      // Tab may have closed or have no content script
    }
  };
  send();
  if (delayed) {
    setTimeout(send, 160);
  }
}

function registerSidePanelPort(tabId, port) {
  if (typeof tabId !== 'number') return;
  let set = sidePanelPorts.get(tabId);
  const wasClosed = !set || set.size === 0;
  if (!set) {
    set = new Set();
    sidePanelPorts.set(tabId, set);
  }
  set.add(port);
  if (wasClosed) {
    refocusTabPlayer(tabId, { delayed: true });
  }
}

function unregisterSidePanelPort(port) {
  for (const [tabId, set] of sidePanelPorts.entries()) {
    if (set.delete(port) && set.size === 0) {
      sidePanelPorts.delete(tabId);
      refocusTabPlayer(tabId, { delayed: true });
    }
  }
}

async function getCommandShortcut(commandName) {
  try {
    if (!chrome.commands || typeof chrome.commands.getAll !== 'function') return '';
    const commands = await chrome.commands.getAll();
    const found = commands.find((c) => c && c.name === commandName);
    return found && typeof found.shortcut === 'string' ? found.shortcut.trim() : '';
  } catch {
    return '';
  }
}

function toggleSidePanelForTab(tabId, url) {
  if (typeof tabId !== 'number' || !chrome.sidePanel || typeof chrome.sidePanel.open !== 'function') {
    return (async () => ({
      ok: false,
      error: 'sidepanel-unavailable',
      shortcut: await getCommandShortcut(COMMAND_TOGGLE_PANEL),
    }))();
  }
  if (typeof url === 'string' && !isSupportedTabUrl(url)) {
    return Promise.resolve({ ok: false, error: 'not-supported-tab' });
  }

  const openPorts = sidePanelPorts.get(tabId);
  if (openPorts && openPorts.size > 0) {
    for (const port of openPorts) {
      try {
        port.postMessage({ type: 'DLP_CLOSE_SIDE_PANEL' });
      } catch {
        // Ignore dead port
      }
    }
    return Promise.resolve({ ok: true, action: 'closed' });
  }

  // Ensure tabId is enabled and call chrome.sidePanel.open({ tabId }) synchronously (no await!) to preserve user gesture
  try {
    const optPromise = chrome.sidePanel.setOptions({
      tabId,
      path: SIDEPANEL_PATH,
      enabled: true,
    });
    if (optPromise && typeof optPromise.catch === 'function') {
      optPromise.catch(() => {});
    }
  } catch {
    // Ignore
  }
  const openPromise = chrome.sidePanel.open({ tabId });
  return (async () => {
    try {
      await openPromise;
      refocusTabPlayer(tabId, { delayed: true });
      return { ok: true, action: 'opened' };
    } catch (err) {
      return {
        ok: false,
        error: String(err && err.message ? err.message : err),
        shortcut: await getCommandShortcut(COMMAND_TOGGLE_PANEL),
      };
    }
  })();
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'dlp-sidepanel') return;

  port.onMessage.addListener((msg) => {
    if (msg && msg.type === 'DLP_SIDEPANEL_REGISTER' && typeof msg.tabId === 'number') {
      registerSidePanelPort(msg.tabId, port);
    }
  });

  port.onDisconnect.addListener(() => {
    unregisterSidePanelPort(port);
  });
});

// ============ Offscreen Document & AI Auto-Sync Pipeline ============

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) return;
  }

  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['USER_MEDIA'],
      justification: 'Capture streaming tab audio clip for 0.01s AI subtitle-audio sync alignment.',
    });
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (!msg.includes('Only a single offscreen document')) {
      throw err;
    }
  }
}

async function closeOffscreenDocument() {
  try {
    if (chrome.offscreen && typeof chrome.offscreen.closeDocument === 'function') {
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Ignore if already closed
  }
}

async function notifyTabAiStatus(tabId, statusPayload) {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'DLP_AI_SYNC_STATUS',
      ...statusPayload,
    });
  } catch {
    // Tab may have navigated away
  }
}

async function hasOptionalProviderPermission(providerId) {
  if (!providerNeedsOptionalPermission(providerId)) return true;
  const origin = getProviderOrigin(providerId);
  if (!origin || !chrome.permissions || typeof chrome.permissions.contains !== 'function') {
    return true;
  }
  try {
    return await chrome.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

async function analyzeCapturedClipAndApply({
  tabId,
  captureStartContentTime,
  captureEndContentTime,
  durationSec,
  wavBase64,
  mimeType,
  envelope,
  baseCues,
}) {
  const settings = await readSettingsV2();
  const aiCfg = settings.shared.aiSync || {};
  const provider = normalizeProviderId('sync', aiCfg.provider);
  const providerMeta = getProviderMeta(provider);
  const apiKey = String(aiCfg.apiKey || '').trim();
  const explicit = Boolean(aiCfg.modelExplicitlyChosen);
  const rawModel = aiCfg.model || getDefaultModelForProvider('sync', provider);
  const model =
    provider === 'gemini' && !explicit && rawModel === 'gemini-3.5-flash-lite'
      ? 'gemini-3.5-transcribe'
      : rawModel;

  if (!apiKey) {
    const errMsg = t('errAiNeedKeyFirst', undefined, 'Please enter and save your API key in the API tab first.');
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  }

  if (!(await hasOptionalProviderPermission(provider))) {
    const errMsg = t(
      'errProviderPermissionMissing',
      [providerMeta.displayName],
      'Host permission for $1 is required. Click Save or Test Connection in the API tab to grant it.'
    );
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  }

  if (!Array.isArray(baseCues) || baseCues.length === 0) {
    const errMsg = t('errAiNoSubtitlesLoaded', undefined, 'No subtitles are loaded yet.');
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  }

  const contentElapsed = captureEndContentTime - captureStartContentTime;
  if (contentElapsed < durationSec * 0.5 || Math.abs(contentElapsed - durationSec) > 1.8) {
    const errMsg = t(
      'errAiPausedDuringCapture',
      undefined,
      'Pause or seek detected during capture. Please retry during playback.'
    );
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  }

  const candidates = selectCandidateCues(
    baseCues,
    captureStartContentTime,
    captureEndContentTime,
    15
  );
  if (candidates.length === 0) {
    const errMsg = t(
      'errAiNoNearbyCues',
      undefined,
      'No dialogue subtitles near the current time. Try again during speech.'
    );
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  }

  await chrome.storage.session.set({ [AI_JOB_LOCK_KEY]: 'analyzing' }).catch(() => {});
  const displayModel = provider === 'gemini' ? model : `${providerMeta.shortName} · ${model}`;
  await notifyTabAiStatus(tabId, {
    status: 'analyzing',
    message: t('statusAiAnalyzingModel', [displayModel], `Analyzing with ${displayModel}…`),
  });

  const analysis = await analyzeAudioForSyncWithProvider({
    provider,
    apiKey,
    model,
    wavBase64,
    mimeType: mimeType || 'audio/wav',
    clipDurationSec: durationSec,
    candidates,
  });

  if (!analysis.ok) {
    await notifyTabAiStatus(tabId, { status: 'error', error: analysis.error });
    return { ok: false, error: analysis.error };
  }

  const offsets = computeAiSyncOffsets({
    candidates,
    matches: analysis.matches,
    captureStartContentTime,
    envelope,
    clipDurationSec: durationSec,
    source: analysis.source || 'multimodal',
  });

  if (!offsets) {
    const errMsg = t(
      'errAiNoSpeechMatch',
      undefined,
      'No matching dialogue found in audio. Please retry during clear speech.'
    );
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  }

  const appliedModel =
    provider === 'gemini'
      ? analysis.usedModel || model
      : `${providerMeta.shortName} · ${analysis.usedModel || model}`;

  await chrome.tabs.sendMessage(tabId, {
    type: 'DLP_APPLY_AI_SYNC',
    startOffset: offsets.startOffset,
    endOffset: offsets.endOffset,
    matchedCount: offsets.matchedCount,
    model: appliedModel,
  });

  return {
    ok: true,
    startOffset: offsets.startOffset,
    endOffset: offsets.endOffset,
    matchedCount: offsets.matchedCount,
    model: appliedModel,
  };
}

async function runAiAutoSync(tabId, { silentOnAuthError = false } = {}) {
  if (aiSyncInFlight) {
    return { ok: false, error: t('errAiAlreadyRunning', undefined, 'AI Auto-Sync is already running.') };
  }
  aiSyncInFlight = true;
  let lockAcquiredInStorage = false;

  try {
    const sessionData = await chrome.storage.session.get(AI_JOB_LOCK_KEY).catch(() => ({}));
    const jobState = sessionData?.[AI_JOB_LOCK_KEY] || 'idle';
    if (jobState === 'capturing' || jobState === 'analyzing') {
      return { ok: false, error: t('errAiAlreadyRunning', undefined, 'AI Auto-Sync is already running.') };
    }

    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const platform = detectPlatform(tab?.url || '');
    if (tab && !platform) {
      const errMsg = t('errAiNeedPlatformTab', undefined, 'AI Auto-Sync is only available on supported streaming tabs.');
      if (!silentOnAuthError) await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }
    const platformName = platform ? platform.displayName : await resolvePlatformDisplayName(tabId);

    const settings = await readSettingsV2();
    const aiCfg = settings.shared.aiSync || {};
    const provider = normalizeProviderId('sync', aiCfg.provider);
    const providerMeta = getProviderMeta(provider);
    const apiKey = String(aiCfg.apiKey || '').trim();

    if (!apiKey) {
      const errMsg = t('errAiNeedKeyFirst', undefined, 'Please enter and save your API key in the API tab first.');
      if (!silentOnAuthError) await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    if (!(await hasOptionalProviderPermission(provider))) {
      const errMsg = t(
        'errProviderPermissionMissing',
        [providerMeta.displayName],
        'Host permission for $1 is required. Click Save or Test Connection in the API tab to grant it.'
      );
      if (!silentOnAuthError) await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    await chrome.storage.session.set({ [AI_JOB_LOCK_KEY]: 'capturing' }).catch(() => {});
    lockAcquiredInStorage = true;

    const preCheck = await chrome.tabs.sendMessage(tabId, { type: 'DLP_GET_AI_CONTEXT' });
    if (!preCheck || !preCheck.ok) {
      const errMsg = t(
        'errAiNotConnected',
        [platformName],
        'Not connected to the $PLATFORM$ playback screen.'
      );
      if (!silentOnAuthError) await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }
    if (!preCheck.playbackActive || !preCheck.baseCues || preCheck.baseCues.length === 0) {
      const errMsg = t(
        'errAiWaitSubtitles',
        undefined,
        'Please wait for subtitles to load before running AI Auto-Sync.'
      );
      if (!silentOnAuthError) await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }
    if (preCheck.paused) {
      const errMsg = t('errAiMustBePlaying', undefined, 'AI Auto-Sync can only run while video is playing.');
      if (!silentOnAuthError) await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    let streamId;
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch (err) {
      const rawErr = String(err && err.message ? err.message : err);
      if (silentOnAuthError) {
        return { ok: false, needsGesture: true, error: rawErr };
      }
      const errMsg = t('errAudioCaptureFail', [rawErr], `Audio capture failed: ${rawErr}`);
      await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    await ensureOffscreenDocument();
    const durationSecLabel = (CAPTURE_DURATION_MS / 1000).toFixed(1);
    await notifyTabAiStatus(tabId, {
      status: 'capturing',
      message: t('statusAiCapturingSec', [durationSecLabel], `Capturing audio sample (${durationSecLabel}s)…`),
    });

    const startCtx = await chrome.tabs.sendMessage(tabId, { type: 'DLP_GET_AI_CONTEXT' });
    if (!startCtx || !startCtx.ok || startCtx.paused) {
      const errMsg = t('errAiMustBePlaying', undefined, 'AI Auto-Sync can only run while video is playing.');
      await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    offscreenExactStartTimes.delete(tabId);
    const captureRes = await chrome.runtime.sendMessage({
      type: 'DLP_OFFSCREEN_CAPTURE_AUDIO',
      streamId,
      durationMs: CAPTURE_DURATION_MS,
      tabId,
    });

    await closeOffscreenDocument();

    if (!captureRes || !captureRes.ok) {
      offscreenExactStartTimes.delete(tabId);
      const errMsg = t(
        'errAudioRecordFail',
        [captureRes?.error || 'unknown'],
        `Audio recording failed: ${captureRes?.error || 'unknown'}`
      );
      await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
      return { ok: false, error: errMsg };
    }

    const exactPromise = offscreenExactStartTimes.get(tabId);
    offscreenExactStartTimes.delete(tabId);
    const exactStartTime = exactPromise ? await exactPromise : null;
    const captureStartContentTime = Number.isFinite(exactStartTime)
      ? exactStartTime
      : startCtx.currentTime + (captureRes.startupLagSec || 0);

    const postCtx = await chrome.tabs.sendMessage(tabId, { type: 'DLP_GET_AI_CONTEXT' });
    const captureEndContentTime =
      postCtx && postCtx.ok ? postCtx.currentTime : captureStartContentTime + captureRes.durationSec;

    return await analyzeCapturedClipAndApply({
      tabId,
      captureStartContentTime,
      captureEndContentTime,
      durationSec: captureRes.durationSec,
      wavBase64: captureRes.wavBase64,
      mimeType: captureRes.mimeType,
      envelope: captureRes.envelope,
      baseCues: startCtx.baseCues,
    });
  } catch (err) {
    const errMsg = t(
      'errAiSyncGeneric',
      [String(err && err.message ? err.message : err)],
      `AI Sync error: ${String(err && err.message ? err.message : err)}`
    );
    await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
    return { ok: false, error: errMsg };
  } finally {
    if (lockAcquiredInStorage) {
      await closeOffscreenDocument();
      await chrome.storage.session.set({ [AI_JOB_LOCK_KEY]: 'idle' }).catch(() => {});
    }
    aiSyncInFlight = false;
  }
}

// ============ Runtime Message Router ============

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return;

  if (message.type === 'DLP_OPEN_SIDE_PANEL' || message.type === 'DLP_TOGGLE_SIDE_PANEL') {
    const tabId = sender && sender.tab ? sender.tab.id : undefined;
    const tabUrl = sender && sender.tab ? sender.tab.url : undefined;
    const togglePromise = toggleSidePanelForTab(tabId, tabUrl);
    (async () => {
      try {
        const res = await togglePromise;
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'DLP_TEST_AI_API' || message.type === 'DLP_TEST_GEMINI_API') {
    (async () => {
      try {
        const res = await testProviderConnection({
          provider: message.provider || 'gemini',
          feature: message.feature || 'chunk',
          apiKey: message.apiKey,
          model: message.model,
        });
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'DLP_RUN_AI_SYNC') {
    const tabId =
      typeof message.tabId === 'number'
        ? message.tabId
        : sender && sender.tab
          ? sender.tab.id
          : null;
    if (typeof tabId !== 'number') {
      safeSendResponse(sendResponse, {
        ok: false,
        error: t('errAiNoActivePlatformTab', undefined, 'No active streaming tab found.'),
      });
      return;
    }
    (async () => {
      try {
        const res = await runAiAutoSync(tabId, {
          silentOnAuthError: Boolean(message.silentOnAuthError),
        });
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'DLP_OFFSCREEN_CAPTURE_STARTED' && typeof message.tabId === 'number') {
    const targetTabId = message.tabId;
    const chunkLeadSec = Number(message.chunkLeadSec) || 0;
    const tReq = Date.now();
    offscreenExactStartTimes.set(
      targetTabId,
      (async () => {
        try {
          const ctx = await chrome.tabs.sendMessage(targetTabId, { type: 'DLP_GET_AI_CONTEXT' });
          if (!ctx || !ctx.ok || !Number.isFinite(ctx.currentTime)) return null;
          const halfRttSec = Math.min(0.1, (Date.now() - tReq) / 2000);
          return Math.max(0, ctx.currentTime - chunkLeadSec - halfRttSec);
        } catch {
          return null;
        }
      })()
    );
    return;
  }

  if (message.type === 'DLP_ANALYZE_AI_SYNC_CLIP') {
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      safeSendResponse(sendResponse, {
        ok: false,
        error: t('errAiNoActivePlatformTab', undefined, 'No active streaming tab found.'),
      });
      return;
    }
    if (aiSyncInFlight) {
      safeSendResponse(sendResponse, {
        ok: false,
        error: t('errAiAlreadyRunning', undefined, 'AI Auto-Sync is already running.'),
      });
      return;
    }
    aiSyncInFlight = true;
    (async () => {
      let lockAcquiredInStorage = false;
      try {
        const sessionData = await chrome.storage.session.get(AI_JOB_LOCK_KEY).catch(() => ({}));
        const jobState = sessionData?.[AI_JOB_LOCK_KEY] || 'idle';
        if (jobState === 'capturing' || jobState === 'analyzing') {
          safeSendResponse(sendResponse, {
            ok: false,
            error: t('errAiAlreadyRunning', undefined, 'AI Auto-Sync is already running.'),
          });
          return;
        }
        lockAcquiredInStorage = true;
        const res = await analyzeCapturedClipAndApply(message);
        safeSendResponse(sendResponse, res);
      } catch (err) {
        const errMsg = t(
          'errAiSyncGeneric',
          [String(err && err.message ? err.message : err)],
          `AI Sync error: ${String(err && err.message ? err.message : err)}`
        );
        await notifyTabAiStatus(tabId, { status: 'error', error: errMsg });
        safeSendResponse(sendResponse, { ok: false, error: errMsg });
      } finally {
        if (lockAcquiredInStorage) {
          await chrome.storage.session.set({ [AI_JOB_LOCK_KEY]: 'idle' }).catch(() => {});
        }
        aiSyncInFlight = false;
      }
    })();
    return true;
  }

  if (message.type === 'DLP_CHUNK_ABORT_ALL') {
    const tabId =
      sender && sender.tab && typeof sender.tab.id === 'number'
        ? sender.tab.id
        : typeof message.tabId === 'number'
          ? message.tabId
          : null;
    if (typeof tabId === 'number') {
      abortAllTabChunkControllers(tabId);
    }
    safeSendResponse(sendResponse, { ok: true });
    return;
  }

  if (message.type === 'DLP_CHUNK_ANALYZE_BATCH') {
    const tabId =
      sender && sender.tab && typeof sender.tab.id === 'number'
        ? sender.tab.id
        : typeof message.tabId === 'number'
          ? message.tabId
          : null;
    (async () => {
      let controller = null;
      try {
        const settings = await readSettingsV2();
        const chunkCfg = settings.shared.chunkApi || {};
        const provider = normalizeProviderId('chunk', chunkCfg.provider);
        const providerMeta = getProviderMeta(provider);
        const apiKey = String(chunkCfg.apiKey || '').trim();
        const model = chunkCfg.model || getDefaultModelForProvider('chunk', provider);
        if (!apiKey) {
          safeSendResponse(sendResponse, {
            ok: false,
            missingKey: true,
            noApiKey: true,
            error: t('errChunkKeyUnset', undefined, 'Chunk API key is not configured.'),
          });
          return;
        }
        if (!(await hasOptionalProviderPermission(provider))) {
          safeSendResponse(sendResponse, {
            ok: false,
            authError: true,
            error: t(
              'errProviderPermissionMissing',
              [providerMeta.displayName],
              'Host permission for $1 is required. Click Save or Test Connection in the API tab to grant it.'
            ),
          });
          return;
        }

        controller = new AbortController();
        registerTabChunkController(tabId, controller);
        const res = await analyzeChunkBatchWithProvider({
          provider,
          apiKey,
          model,
          cues: Array.isArray(message.cues) ? message.cues : [],
          signal: controller.signal,
        });
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          transient: true,
          error: t(
            'errChunkBatchGeneric',
            [String(err && err.message ? err.message : err)],
            `Chunk batch error: ${String(err && err.message ? err.message : err)}`
          ),
        });
      } finally {
        if (controller) unregisterTabChunkController(tabId, controller);
      }
    })();
    return true;
  }

  if (message.type === 'DLP_CHUNK_LOOKUP_WORD') {
    const tabId =
      sender && sender.tab && typeof sender.tab.id === 'number'
        ? sender.tab.id
        : typeof message.tabId === 'number'
          ? message.tabId
          : null;
    (async () => {
      let controller = null;
      try {
        const settings = await readSettingsV2();
        const chunkCfg = settings.shared.chunkApi || {};
        const provider = normalizeProviderId('chunk', chunkCfg.provider);
        const providerMeta = getProviderMeta(provider);
        const apiKey = String(chunkCfg.apiKey || '').trim();
        const model = chunkCfg.model || getDefaultModelForProvider('chunk', provider);
        if (!apiKey) {
          safeSendResponse(sendResponse, {
            ok: false,
            missingKey: true,
            noApiKey: true,
            error: t('errWordNeedApiKey', undefined, 'Enter your API key in the API tab to look up words.'),
          });
          return;
        }
        if (!(await hasOptionalProviderPermission(provider))) {
          safeSendResponse(sendResponse, {
            ok: false,
            authError: true,
            error: t(
              'errProviderPermissionMissing',
              [providerMeta.displayName],
              'Host permission for $1 is required. Click Save or Test Connection in the API tab to grant it.'
            ),
          });
          return;
        }
        controller = new AbortController();
        registerTabChunkController(tabId, controller);
        const res = await lookupWordMeaningWithProvider({
          provider,
          apiKey,
          model,
          word: message.word,
          sentence: message.sentence || '',
          signal: controller.signal,
        });
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      } finally {
        if (controller) unregisterTabChunkController(tabId, controller);
      }
    })();
    return true;
  }

  if (message.type === 'DLP_IMPORT_LEGACY_DISNEY') {
    (async () => {
      try {
        const res = await attemptLegacyDisneyImport({ force: Boolean(message.force) });
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_LOAD') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        const result = await db.loadEpisode(
          message.canonicalKey,
          message.epPrefix || '',
          { exactOnly: Boolean(message.exactOnly) }
        );
        safeSendResponse(sendResponse, { ok: true, ...result });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          cues: {},
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_SAVE') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        const saved = await db.saveEpisode(
          message.canonicalKey,
          message.cuesObj || {},
          message.epPrefix || '',
          { exactOnly: Boolean(message.exactOnly) }
        );
        safeSendResponse(sendResponse, { ok: true, saved: Boolean(saved) });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          saved: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_CLEAR_EPISODE') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        await db.clearEpisode(message.epPrefix || '', message.exactKey || '');
        safeSendResponse(sendResponse, { ok: true });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_CLEAR_ALL') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        await db.clearAll();
        safeSendResponse(sendResponse, { ok: true });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_EXPORT') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        const map = await db.exportAllAsMap();
        safeSendResponse(sendResponse, { ok: true, map });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          map: {},
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_MERGE') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        const res = await db.mergeImportedMap(message.chunkMap || {});
        safeSendResponse(sendResponse, { ok: true, ...res });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_CHUNK_DB_STATS') {
    (async () => {
      try {
        await ensureChunkDbMigrated().catch(() => {});
        const db = getChunkDb();
        const stats = await db.getStats();
        safeSendResponse(sendResponse, { ok: true, ...stats });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          totalEpisodes: 0,
          totalCues: 0,
          byPlatform: { disney: 0, netflix: 0, youtube: 0, other: 0 },
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_YOUTUBE_GET_STATUS') {
    (async () => {
      try {
        const granted = await hasYouTubeHostPermission();
        safeSendResponse(sendResponse, { ok: true, granted });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          granted: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_YOUTUBE_ENABLE_AFTER_GRANT') {
    (async () => {
      try {
        const syncRes = await syncYouTubeDynamicScripts();
        let injection = { injectedCount: 0, openTabsCount: 0, failedCount: 0 };
        if (syncRes.granted) {
          injection = await injectYouTubeIntoOpenTabs();
        }
        await syncAllTabsSidePanel();
        await syncAllTabsActionBadge();
        safeSendResponse(sendResponse, {
          ok: Boolean(syncRes.ok && syncRes.granted),
          granted: Boolean(syncRes.granted),
          ...injection,
        });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          granted: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'LP_YOUTUBE_DISABLE') {
    (async () => {
      try {
        if (chrome.scripting && typeof chrome.scripting.unregisterContentScripts === 'function') {
          await chrome.scripting
            .unregisterContentScripts({ ids: [YT_SCRIPT_MAIN_ID, YT_SCRIPT_ISOLATED_ID] })
            .catch(() => {});
        }
        let removed = false;
        if (chrome.permissions && typeof chrome.permissions.remove === 'function') {
          removed = await chrome.permissions.remove({ origins: [YOUTUBE_ORIGIN] }).catch(() => false);
        }
        const granted = await hasYouTubeHostPermission();
        await syncAllTabsActionBadge();
        safeSendResponse(sendResponse, { ok: !granted, granted, removed });
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'DLP_CHUNK_OPEN_SEARCH_TAB') {
    (async () => {
      try {
        const settings = await readSettingsV2();
        const searchTabMode =
          message.searchTabMode || settings.shared.chunkApi?.searchTabMode || 'reuse';
        const res = await openChunkSearchTab({
          url: message.url,
          sourceTab: sender && sender.tab ? sender.tab : null,
          searchTabMode,
        });
        safeSendResponse(sendResponse, res);
      } catch (err) {
        safeSendResponse(sendResponse, {
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    })();
    return true;
  }
});

function registerContextMenus() {
  if (!chrome.contextMenus) return Promise.resolve();
  const run = async () => {
    try {
      await new Promise((resolve) => {
        chrome.contextMenus.removeAll(() => {
          void chrome.runtime.lastError;
          resolve();
        });
      });
      await new Promise((resolve) => {
        chrome.contextMenus.create(
          {
            id: CONTEXT_MENU_IMAGE_SEARCH,
            title: t('ctxSearchGoogleImages', undefined, "Search Google Images for '%s'"),
            contexts: ['selection'],
            documentUrlPatterns: [
              ...getAllMatchPatterns(),
              chrome.runtime.getURL('src/sidepanel/*'),
            ],
          },
          () => {
            void chrome.runtime.lastError;
            resolve();
          }
        );
      });
    } catch (err) {
      console.error('[Lingsody:sw] Failed to register context menu:', err);
    }
  };
  contextMenuRegisterChain = contextMenuRegisterChain.then(run, run);
  return contextMenuRegisterChain;
}

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    try {
      if (info.menuItemId !== CONTEXT_MENU_IMAGE_SEARCH) return;
      const query = String(info.selectionText || '').trim();
      if (!query) return;

      const url = `https://www.google.com/search?udm=2&q=${encodeURIComponent(query)}`;
      try {
        // When right-clicking inside the Chrome Side Panel, Chrome passes `tab` as undefined (or index -1).
        // Resolve the active streaming tab in the last-focused window so the new tab opens right next to it.
        let sourceTab =
          tab && typeof tab.id === 'number' && typeof tab.index === 'number' && tab.index >= 0
            ? tab
            : null;
        if (!sourceTab) {
          const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (activeTab && typeof activeTab.id === 'number') {
            sourceTab = activeTab;
          }
        }

        const createProps = { url, active: true };
        if (sourceTab) {
          if (typeof sourceTab.windowId === 'number') {
            createProps.windowId = sourceTab.windowId;
          }
          if (typeof sourceTab.index === 'number' && sourceTab.index >= 0) {
            createProps.index = sourceTab.index + 1;
          }
          if (typeof sourceTab.id === 'number') {
            createProps.openerTabId = sourceTab.id;
          }
        }
        await chrome.tabs.create(createProps);
      } catch {
        try {
          await chrome.tabs.create({ url, active: true });
        } catch {
          // Ignore if Chrome cannot open a tab in this context
        }
      }
    } catch {
      // Never leak unhandled rejections from context menu click handler
    }
  });
}

async function initializeServiceWorker() {
  try {
    await ensureStorageMigrated().catch(() => {});
    await ensureChunkDbMigrated().catch(() => {});
    await syncYouTubeDynamicScripts().catch(() => {});
    await configureSidePanelBehavior();
    await registerContextMenus();
    await chrome.storage.session.set({ [AI_JOB_LOCK_KEY]: 'idle' }).catch(() => {});
    await syncAllTabsActionBadge();
    attemptLegacyDisneyImport().catch(() => {});
  } catch (err) {
    console.error('[Lingsody:sw] Failed to initialize service worker:', err);
  }
}

if (chrome.permissions && chrome.permissions.onAdded) {
  chrome.permissions.onAdded.addListener((permissions) => {
    const origins = Array.isArray(permissions?.origins) ? permissions.origins : [];
    if (origins.some((o) => o === YOUTUBE_ORIGIN || o.includes('youtube.com'))) {
      youtubePermissionGrantedCache = true;
      syncYouTubeDynamicScripts()
        .then(() => syncAllTabsActionBadge())
        .catch(() => {});
    }
  });
}

if (chrome.permissions && chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener((permissions) => {
    const origins = Array.isArray(permissions?.origins) ? permissions.origins : [];
    if (origins.some((o) => o === YOUTUBE_ORIGIN || o.includes('youtube.com'))) {
      youtubePermissionGrantedCache = false;
      syncYouTubeDynamicScripts()
        .then(() => syncAllTabsActionBadge())
        .catch(() => {});
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  initializeServiceWorker();
});

chrome.runtime.onStartup.addListener(() => {
  initializeServiceWorker();
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  try {
    if (areaName !== 'local' || !changes[SETTINGS_STORAGE_KEY]) return;
    await syncAllTabsActionBadge(changes[SETTINGS_STORAGE_KEY].newValue);
  } catch {
    // Ignore transient storage badge sync errors
  }
});
