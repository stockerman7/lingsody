// Allow-list JSON backup & non-destructive restore for Lingsody.
// Security invariant: API keys (`apiKey`, `providerConfigs[*].apiKey`) are NEVER exported
// and NEVER overwritten during restore. Selected provider & model names (`provider`, `model`,
// `providerModels`) ARE preserved so users keep their preferred AI configuration cleanly.

import { AI_SYNC_CACHE_STORAGE_KEY } from './ai-sync-cache.js';
import { BOOKMARKS_STORAGE_KEY } from './bookmarks.js';
import { SETTINGS_STORAGE_KEY, sanitizeSettingsV2 } from './settings.js';

export const BACKUP_APP_ID = 'lingsody';
export const BACKUP_SCHEMA_VERSION = 1;

export function formatBackupFilename(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `lingsody-backup-${yyyy}-${mm}-${dd}.json`;
}

function extractProviderModelsOnly(providerConfigs) {
  const out = {};
  if (!providerConfigs || typeof providerConfigs !== 'object') return out;
  for (const [pid, cfg] of Object.entries(providerConfigs)) {
    if (cfg && typeof cfg.model === 'string' && cfg.model.trim()) {
      out[pid] = cfg.model.trim();
    }
  }
  return out;
}

/**
 * Pure allow-list serializer for settings:
 * includes styles, hotkeys, per-platform settings, and provider/model selections,
 * while strictly omitting every API key.
 */
export function serializeSettingsForBackup(rawV2Settings) {
  const v2 = sanitizeSettingsV2(rawV2Settings);
  const s = v2.shared;

  return {
    shared: {
      listTextSize: s.listTextSize,
      primaryStyle: { ...s.primaryStyle },
      secondaryStyle: { ...s.secondaryStyle },
      hotkeys: Object.fromEntries(
        Object.entries(s.hotkeys).map(([k, v]) => [k, { code: v.code, enabled: Boolean(v.enabled) }])
      ),
      aiSync: {
        provider: s.aiSync.provider,
        model: s.aiSync.model,
        modelExplicitlyChosen: Boolean(s.aiSync.modelExplicitlyChosen),
        providerModels: extractProviderModelsOnly(s.aiSync.providerConfigs),
      },
      chunkApi: {
        provider: s.chunkApi.provider,
        model: s.chunkApi.model,
        searchTabMode: s.chunkApi.searchTabMode,
        providerModels: extractProviderModelsOnly(s.chunkApi.providerConfigs),
      },
    },
    platforms: JSON.parse(JSON.stringify(v2.platforms || {})),
  };
}

/**
 * Build the complete JSON backup envelope.
 */
export function buildBackupPayload({
  settings,
  settingsV2,
  bookmarks = {},
  aiSyncCache = {},
  chunkCache = {},
  extensionVersion,
  appVersion,
  exportedAt = new Date().toISOString(),
}) {
  const resolvedSettings = settings !== undefined ? settings : settingsV2;
  const resolvedVersion = String(extensionVersion || appVersion || '1.6.0');
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    extensionVersion: resolvedVersion,
    data: {
      settings: serializeSettingsForBackup(resolvedSettings),
      bookmarks: bookmarks && typeof bookmarks === 'object' ? bookmarks : {},
      aiSyncCache: aiSyncCache && typeof aiSyncCache === 'object' ? aiSyncCache : {},
      chunkCache: chunkCache && typeof chunkCache === 'object' ? chunkCache : {},
    },
  };
}

/**
 * Validate an imported backup JSON object before applying any writes.
 */
export function validateBackupPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Backup file must be a valid JSON object.' };
  }
  if (raw.app !== BACKUP_APP_ID) {
    return { ok: false, error: 'Not a Lingsody backup file.' };
  }
  const ver = Number(raw.schemaVersion);
  if (!Number.isInteger(ver) || ver < 1 || ver > BACKUP_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported backup schema version: ${raw.schemaVersion}` };
  }
  if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) {
    return { ok: false, error: 'Backup file is missing its data payload.' };
  }
  return { ok: true, payload: raw };
}

function mergeProviderModelsPreservingKeys(existingAiCfg, incomingAiCfg) {
  const prev = existingAiCfg && typeof existingAiCfg === 'object' ? existingAiCfg : {};
  const inc = incomingAiCfg && typeof incomingAiCfg === 'object' ? incomingAiCfg : {};
  const prevConfigs =
    prev.providerConfigs && typeof prev.providerConfigs === 'object' ? prev.providerConfigs : {};
  const incomingModels =
    inc.providerModels && typeof inc.providerModels === 'object' ? inc.providerModels : {};

  const nextProviderConfigs = {};
  const allPids = new Set([...Object.keys(prevConfigs), ...Object.keys(incomingModels)]);
  for (const pid of allPids) {
    const prevEntry = prevConfigs[pid] && typeof prevConfigs[pid] === 'object' ? prevConfigs[pid] : {};
    // ALWAYS preserve locally stored apiKey — never read or overwrite apiKey from backup
    const preservedKey = typeof prevEntry.apiKey === 'string' ? prevEntry.apiKey : '';
    const nextModel =
      typeof incomingModels[pid] === 'string' && incomingModels[pid].trim()
        ? incomingModels[pid].trim()
        : prevEntry.model || '';
    nextProviderConfigs[pid] = {
      apiKey: preservedKey,
      model: nextModel,
    };
  }

  const nextProvider =
    typeof inc.provider === 'string' && inc.provider.trim()
      ? inc.provider.trim().toLowerCase()
      : prev.provider || 'gemini';

  const activeEntry = nextProviderConfigs[nextProvider] || {};
  const nextModel =
    typeof inc.model === 'string' && inc.model.trim()
      ? inc.model.trim()
      : activeEntry.model || prev.model || '';

  if (nextModel) {
    nextProviderConfigs[nextProvider] = {
      apiKey: typeof activeEntry.apiKey === 'string' ? activeEntry.apiKey : '',
      model: nextModel,
    };
  }

  return {
    ...prev,
    provider: nextProvider,
    model: nextModel,
    apiKey: nextProviderConfigs[nextProvider]?.apiKey || '',
    providerConfigs: nextProviderConfigs,
    ...(typeof inc.modelExplicitlyChosen === 'boolean'
      ? { modelExplicitlyChosen: inc.modelExplicitlyChosen }
      : {}),
    ...(typeof inc.searchTabMode === 'string' ? { searchTabMode: inc.searchTabMode } : {}),
  };
}

/**
 * Pure non-destructive settings merge: restores UI styles, hotkeys, per-platform settings,
 * and provider/model names while keeping ALL local API keys 100% untouched.
 */
export function mergeBackupSettings(existingRawV2, incomingBackupSettings) {
  const existing = sanitizeSettingsV2(existingRawV2);
  if (!incomingBackupSettings || typeof incomingBackupSettings !== 'object') {
    return existing;
  }

  const incShared =
    incomingBackupSettings.shared && typeof incomingBackupSettings.shared === 'object'
      ? incomingBackupSettings.shared
      : {};
  const incPlatforms =
    incomingBackupSettings.platforms && typeof incomingBackupSettings.platforms === 'object'
      ? incomingBackupSettings.platforms
      : {};

  const nextShared = {
    ...existing.shared,
    ...(incShared.listTextSize !== undefined ? { listTextSize: incShared.listTextSize } : {}),
    ...(incShared.primaryStyle ? { primaryStyle: { ...existing.shared.primaryStyle, ...incShared.primaryStyle } } : {}),
    ...(incShared.secondaryStyle ? { secondaryStyle: { ...existing.shared.secondaryStyle, ...incShared.secondaryStyle } } : {}),
    ...(incShared.hotkeys ? { hotkeys: { ...existing.shared.hotkeys, ...incShared.hotkeys } } : {}),
    aiSync: mergeProviderModelsPreservingKeys(existing.shared.aiSync, incShared.aiSync),
    chunkApi: mergeProviderModelsPreservingKeys(existing.shared.chunkApi, incShared.chunkApi),
  };

  const nextPlatforms = { ...existing.platforms };
  for (const [pid, bucket] of Object.entries(incPlatforms)) {
    if (!pid || !bucket || typeof bucket !== 'object') continue;
    nextPlatforms[pid] = {
      ...(nextPlatforms[pid] || {}),
      ...bucket,
    };
  }

  return sanitizeSettingsV2({
    schemaVersion: 2,
    shared: nextShared,
    platforms: nextPlatforms,
  });
}

export function mergeBackupBookmarks(existingMap, incomingMap) {
  const out = existingMap && typeof existingMap === 'object' ? { ...existingMap } : {};
  let addedEpisodes = 0;
  if (!incomingMap || typeof incomingMap !== 'object') {
    return { merged: out, addedEpisodes };
  }

  for (const [epKey, entry] of Object.entries(incomingMap)) {
    if (!epKey || !entry || typeof entry !== 'object') continue;
    const incomingKeys = Array.isArray(entry.keys)
      ? entry.keys.map((k) => String(k || '').trim()).filter(Boolean)
      : [];
    if (incomingKeys.length === 0) continue;
    const incomingTs = Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : Date.now();

    const prev = out[epKey];
    if (prev && Array.isArray(prev.keys)) {
      const union = new Set(prev.keys.map((k) => String(k || '').trim()).filter(Boolean));
      const before = union.size;
      for (const k of incomingKeys) union.add(k);
      if (union.size > before) {
        out[epKey] = {
          ...prev,
          keys: Array.from(union),
          updatedAt: Math.max(Number(prev.updatedAt || 0), incomingTs),
        };
        addedEpisodes += 1;
      }
    } else {
      out[epKey] = {
        keys: Array.from(new Set(incomingKeys)),
        updatedAt: incomingTs,
      };
      addedEpisodes += 1;
    }
  }

  return { merged: out, addedEpisodes };
}

export function mergeBackupAiSyncCache(existingMap, incomingMap) {
  const out = existingMap && typeof existingMap === 'object' ? { ...existingMap } : {};
  let addedEpisodes = 0;
  if (!incomingMap || typeof incomingMap !== 'object') {
    return { merged: out, addedEpisodes };
  }

  for (const [epKey, val] of Object.entries(incomingMap)) {
    if (!epKey || !val || typeof val !== 'object') continue;
    if (Object.prototype.hasOwnProperty.call(out, epKey)) continue;
    if (!Number.isFinite(Number(val.startOffset))) continue;
    out[epKey] = { ...val };
    addedEpisodes += 1;
  }

  return { merged: out, addedEpisodes };
}

/**
 * Full non-destructive restore helper used by Side Panel / Service Worker / tests.
 */
export async function restoreBackupPayload(
  rawBackup,
  {
    storageArea = null,
    mergeChunkCacheFn = null,
    mergeChunkMap = null,
  } = {}
) {
  const mergeFn = typeof mergeChunkCacheFn === 'function' ? mergeChunkCacheFn : mergeChunkMap;
  const check = validateBackupPayload(rawBackup);
  if (!check.ok) return check;

  const area =
    storageArea ||
    (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local
      ? chrome.storage.local
      : null);
  if (!area || typeof area.get !== 'function' || typeof area.set !== 'function') {
    return { ok: false, error: 'Local extension storage is unavailable.' };
  }

  const data = check.payload.data;
  const existing = await area.get([
    SETTINGS_STORAGE_KEY,
    BOOKMARKS_STORAGE_KEY,
    AI_SYNC_CACHE_STORAGE_KEY,
  ]);

  const toWrite = {};
  let settingsUpdated = false;
  if (data.settings && typeof data.settings === 'object') {
    toWrite[SETTINGS_STORAGE_KEY] = mergeBackupSettings(
      existing[SETTINGS_STORAGE_KEY],
      data.settings
    );
    settingsUpdated = true;
  }

  const bmRes = mergeBackupBookmarks(existing[BOOKMARKS_STORAGE_KEY], data.bookmarks);
  if (bmRes.addedEpisodes > 0) {
    toWrite[BOOKMARKS_STORAGE_KEY] = bmRes.merged;
  }

  const syncRes = mergeBackupAiSyncCache(existing[AI_SYNC_CACHE_STORAGE_KEY], data.aiSyncCache);
  if (syncRes.addedEpisodes > 0) {
    toWrite[AI_SYNC_CACHE_STORAGE_KEY] = syncRes.merged;
  }

  if (Object.keys(toWrite).length > 0) {
    await area.set(toWrite);
  }

  let chunkCounts = { addedEpisodes: 0, mergedEpisodes: 0 };
  if (
    data.chunkCache &&
    typeof data.chunkCache === 'object' &&
    Object.keys(data.chunkCache).length > 0 &&
    typeof mergeFn === 'function'
  ) {
    const res = await mergeFn(data.chunkCache);
    if (res && typeof res === 'object') {
      chunkCounts = {
        addedEpisodes: Number(res.addedEpisodes || 0),
        mergedEpisodes: Number(res.mergedEpisodes || 0),
      };
    }
  }

  const chunkEpisodesTotal = chunkCounts.addedEpisodes + chunkCounts.mergedEpisodes;
  return {
    ok: true,
    counts: {
      settingsUpdated,
      bookmarks: bmRes.addedEpisodes,
      aiSync: syncRes.addedEpisodes,
      chunkEpisodes: chunkEpisodesTotal,
      chunkAdded: chunkCounts.addedEpisodes,
      chunkMerged: chunkCounts.mergedEpisodes,
    },
    summary: {
      settingsUpdated,
      bookmarkEpisodesMerged: bmRes.addedEpisodes,
      aiSyncEpisodesAdded: syncRes.addedEpisodes,
      chunkEpisodesMerged: chunkEpisodesTotal,
    },
  };
}
