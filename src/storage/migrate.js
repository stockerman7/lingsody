// Idempotent one-time migration from legacy single-platform `dlp_*_v1` storage keys
// to unified multi-platform `lp_*_v2` storage schema.
// Legacy `dlp_*_v1` keys are preserved untouched as backup; `lp_schema_version: 2` is
// committed ONLY after v2 writes succeed.

import { inferPlatformIdFromEpisodeId } from '../platforms/registry.js';

export const SCHEMA_VERSION_KEY = 'lp_schema_version';
export const CURRENT_SCHEMA_VERSION = 2;

export const LEGACY_DISNEY_EXT_ID = 'apkfpbmgeejmlgceglflmekcnmnmkpgg';
export const LEGACY_DISNEY_MIGRATED_KEY = 'lp_legacy_disney_migrated_v1';
export const LEGACY_IMPORT_NOTICE_KEY = 'lp_legacy_import_notice_v1';
export const LEGACY_EXPORT_MESSAGE_TYPE = 'LP_EXPORT_LEGACY_V1';

export const V1_KEYS = Object.freeze({
  SETTINGS: 'dlp_settings_v1',
  CHUNK_CACHE: 'dlp_chunk_cache_v1',
  BOOKMARKS: 'dlp_bookmarks_v1',
  AI_SYNC_CACHE: 'dlp_ai_sync_cache_v1',
});

export const V2_KEYS = Object.freeze({
  SETTINGS: 'lp_settings_v2',
  CHUNK_CACHE: 'lp_chunk_cache_v2',
  BOOKMARKS: 'lp_bookmarks_v2',
  AI_SYNC_CACHE: 'lp_ai_sync_cache_v2',
});

const TRACK_STYLE_KEYS = ['scale', 'color', 'weightLevel', 'shadowLevel', 'bgOpacity', 'lineWrap'];
const TRACK_OVERRIDE_KEYS = ['language', 'hidden', 'verticalPos'];
const PLAYBACK_ID_RE = /(?:^|\/)(?:play|watch)\/([^/?#]+)/i;

const _inFlightMigrations = new WeakMap();

function pickKeys(obj, keys) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const key of keys) {
    if (obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
}

function namespaceEpisodeId(rawKey) {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes(':')) {
    const colonIdx = trimmed.indexOf(':');
    const prefix = trimmed.slice(0, colonIdx).toLowerCase();
    const rest = trimmed.slice(colonIdx + 1).trim();
    if (prefix && rest) return `${prefix}:${rest}`;
  }
  const match = trimmed.match(PLAYBACK_ID_RE);
  const epId = match && match[1] ? match[1].trim() : trimmed;
  const inferred = inferPlatformIdFromEpisodeId(epId);
  return inferred ? `${inferred}:${epId}` : epId;
}

function convertV1SettingsToV2(v1) {
  if (!v1 || typeof v1 !== 'object') return null;
  if (v1.schemaVersion === CURRENT_SCHEMA_VERSION && v1.shared && typeof v1.shared === 'object') {
    return v1;
  }

  const primaryOverride = pickKeys(v1.primary, TRACK_OVERRIDE_KEYS);
  const secondaryOverride = pickKeys(v1.secondary, TRACK_OVERRIDE_KEYS);
  const sharedAiSync =
    v1.aiSync && typeof v1.aiSync === 'object'
      ? pickKeys(v1.aiSync, ['apiKey', 'model', 'modelExplicitlyChosen'])
      : null;

  const sharedChunkApi =
    v1.chunkApi && typeof v1.chunkApi === 'object'
      ? pickKeys(v1.chunkApi, [
          'provider',
          'model',
          'apiKey',
          'providerConfigs',
          'searchTabMode',
        ])
      : null;

  const shared = {
    primaryStyle: pickKeys(v1.primary, TRACK_STYLE_KEYS),
    secondaryStyle: pickKeys(v1.secondary, TRACK_STYLE_KEYS),
  };
  if (sharedAiSync && Object.keys(sharedAiSync).length > 0) {
    shared.aiSync = sharedAiSync;
  }
  if (sharedChunkApi && Object.keys(sharedChunkApi).length > 0) {
    shared.chunkApi = sharedChunkApi;
  }

  for (const key of ['listTextSize', 'hotkeys']) {
    if (v1[key] !== undefined) {
      shared[key] = v1[key];
    }
  }

  const buildPlatformBucket = () => {
    const bucket = {
      primary: { ...primaryOverride },
      secondary: { ...secondaryOverride },
    };
    if (typeof v1.enabled === 'boolean') {
      bucket.enabled = v1.enabled;
    }
    if (typeof v1.showSecondaryInList === 'boolean') {
      bucket.showSecondaryInList = v1.showSecondaryInList;
    }
    if (typeof v1.chunkEnabled === 'boolean') {
      bucket.chunkEnabled = v1.chunkEnabled;
    }
    if (v1.chunkApi && typeof v1.chunkApi.autoPreprocess === 'boolean') {
      bucket.autoPreprocess = v1.chunkApi.autoPreprocess;
    }
    if (v1.chunkApi && typeof v1.chunkApi.promptOnCachedEpisode === 'boolean') {
      bucket.promptOnCachedEpisode = v1.chunkApi.promptOnCachedEpisode;
    }
    if (v1.aiSync && typeof v1.aiSync.enabled === 'boolean') {
      bucket.aiSyncEnabled = v1.aiSync.enabled;
    }
    if (v1.chunkFilter && typeof v1.chunkFilter === 'object') {
      bucket.chunkFilter = {
        preset: v1.chunkFilter.preset,
        categories:
          v1.chunkFilter.categories && typeof v1.chunkFilter.categories === 'object'
            ? { ...v1.chunkFilter.categories }
            : undefined,
      };
    }
    if (v1.rhythm && typeof v1.rhythm === 'object') {
      bucket.rhythm = { ...v1.rhythm };
    }
    return bucket;
  };

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    shared,
    platforms: {
      disney: buildPlatformBucket(),
      netflix: buildPlatformBucket(),
    },
  };
}

function convertV1ChunkCacheToV2(v1Store, existingV2) {
  if (!v1Store || typeof v1Store !== 'object') return null;
  const out = existingV2 && typeof existingV2 === 'object' ? { ...existingV2 } : {};
  let added = 0;

  for (const [rawKey, entry] of Object.entries(v1Store)) {
    if (!rawKey || !entry || typeof entry !== 'object') continue;
    const parts = rawKey.split('|');
    let nextKey = rawKey;
    if (parts.length >= 3 && /^v\d+$/i.test(parts[0])) {
      const nsEp = namespaceEpisodeId(parts[1]);
      if (nsEp) {
        nextKey = `${parts[0]}|${nsEp}|${parts.slice(2).join('|')}`;
      }
    }
    if (!Object.prototype.hasOwnProperty.call(out, nextKey)) {
      out[nextKey] = entry;
      added += 1;
    }
  }

  return added > 0 ? out : null;
}

function convertV1EpisodeMapToV2(v1Map, existingV2) {
  if (!v1Map || typeof v1Map !== 'object') return null;
  const out = existingV2 && typeof existingV2 === 'object' ? { ...existingV2 } : {};
  let added = 0;

  for (const [rawKey, val] of Object.entries(v1Map)) {
    if (!rawKey || !val || typeof val !== 'object') continue;
    const nextKey = namespaceEpisodeId(rawKey);
    if (!nextKey) continue;
    if (!Object.prototype.hasOwnProperty.call(out, nextKey)) {
      out[nextKey] = val;
      added += 1;
    }
  }

  return added > 0 ? out : null;
}

function resolveDefaultStorageArea(storageArea) {
  if (storageArea) return storageArea;
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return chrome.storage.local;
  }
  return null;
}

/**
 * Migrate legacy `dlp_*_v1` keys into unified `lp_*_v2` schema once.
 * Safe to invoke repeatedly: returns immediately if `lp_schema_version >= 2`.
 * Preserves legacy `dlp_*_v1` keys intact as backup and only commits
 * `lp_schema_version: 2` after all v2 writes succeed.
 */
export async function migrateV1ToV2(storageArea = null) {
  const area = resolveDefaultStorageArea(storageArea);
  if (!area || typeof area.get !== 'function' || typeof area.set !== 'function') {
    return {
      migrated: false,
      alreadyMigrated: false,
      version: CURRENT_SCHEMA_VERSION,
      migratedKeys: [],
    };
  }

  const snapshot = await area.get([
    SCHEMA_VERSION_KEY,
    V1_KEYS.SETTINGS,
    V1_KEYS.CHUNK_CACHE,
    V1_KEYS.BOOKMARKS,
    V1_KEYS.AI_SYNC_CACHE,
    V2_KEYS.SETTINGS,
    V2_KEYS.CHUNK_CACHE,
    V2_KEYS.BOOKMARKS,
    V2_KEYS.AI_SYNC_CACHE,
  ]);

  const currentVersion = Number(snapshot?.[SCHEMA_VERSION_KEY] || 0);
  if (currentVersion >= CURRENT_SCHEMA_VERSION) {
    return {
      migrated: false,
      alreadyMigrated: true,
      version: currentVersion,
      migratedKeys: [],
    };
  }

  const writes = {};
  const migratedKeys = [];

  if (!snapshot?.[V2_KEYS.SETTINGS] && snapshot?.[V1_KEYS.SETTINGS]) {
    const converted = convertV1SettingsToV2(snapshot[V1_KEYS.SETTINGS]);
    if (converted) {
      writes[V2_KEYS.SETTINGS] = converted;
      migratedKeys.push(V2_KEYS.SETTINGS);
    }
  }

  if (snapshot?.[V1_KEYS.CHUNK_CACHE]) {
    const converted = convertV1ChunkCacheToV2(
      snapshot[V1_KEYS.CHUNK_CACHE],
      snapshot?.[V2_KEYS.CHUNK_CACHE]
    );
    if (converted) {
      writes[V2_KEYS.CHUNK_CACHE] = converted;
      migratedKeys.push(V2_KEYS.CHUNK_CACHE);
    }
  }

  if (snapshot?.[V1_KEYS.BOOKMARKS]) {
    const converted = convertV1EpisodeMapToV2(
      snapshot[V1_KEYS.BOOKMARKS],
      snapshot?.[V2_KEYS.BOOKMARKS]
    );
    if (converted) {
      writes[V2_KEYS.BOOKMARKS] = converted;
      migratedKeys.push(V2_KEYS.BOOKMARKS);
    }
  }

  if (snapshot?.[V1_KEYS.AI_SYNC_CACHE]) {
    const converted = convertV1EpisodeMapToV2(
      snapshot[V1_KEYS.AI_SYNC_CACHE],
      snapshot?.[V2_KEYS.AI_SYNC_CACHE]
    );
    if (converted) {
      writes[V2_KEYS.AI_SYNC_CACHE] = converted;
      migratedKeys.push(V2_KEYS.AI_SYNC_CACHE);
    }
  }

  // Write migrated v2 payload first; commit schema version ONLY if v2 write succeeds.
  if (Object.keys(writes).length > 0) {
    await area.set(writes);
  }
  await area.set({ [SCHEMA_VERSION_KEY]: CURRENT_SCHEMA_VERSION });

  return {
    migrated: migratedKeys.length > 0,
    alreadyMigrated: false,
    version: CURRENT_SCHEMA_VERSION,
    migratedKeys,
  };
}

/**
 * Concurrency-safe wrapper around `migrateV1ToV2` that deduplicates concurrent startup calls
 * against the same `storageArea` instance.
 */
export function ensureStorageMigrated(storageArea = null) {
  const area = resolveDefaultStorageArea(storageArea);
  if (!area || typeof area.get !== 'function' || typeof area.set !== 'function') {
    return Promise.resolve({
      migrated: false,
      alreadyMigrated: false,
      version: CURRENT_SCHEMA_VERSION,
      migratedKeys: [],
    });
  }

  const existing = _inFlightMigrations.get(area);
  if (existing) return existing;

  const task = migrateV1ToV2(area).catch((err) => {
    _inFlightMigrations.delete(area);
    throw err;
  });
  _inFlightMigrations.set(area, task);
  return task;
}

function namespaceDisneyEpisodeId(rawKey) {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes(':')) {
    const colonIdx = trimmed.indexOf(':');
    const prefix = trimmed.slice(0, colonIdx).toLowerCase();
    const rest = trimmed.slice(colonIdx + 1).trim();
    if (prefix && rest) return `${prefix}:${rest}`;
  }
  const match = trimmed.match(PLAYBACK_ID_RE);
  const epId = match && match[1] ? match[1].trim() : trimmed;
  return epId ? `disney:${epId}` : '';
}

function mergeLegacyGeminiApiKey(existingCfg, legacyCfg) {
  const legacyKey = String(legacyCfg?.apiKey || '').trim();
  if (!legacyKey) return null;

  const prev = existingCfg && typeof existingCfg === 'object' ? existingCfg : {};
  const activeProvider =
    typeof prev.provider === 'string' && prev.provider.trim()
      ? prev.provider.trim().toLowerCase()
      : 'gemini';
  const prevConfigs =
    prev.providerConfigs && typeof prev.providerConfigs === 'object' ? prev.providerConfigs : null;
  const prevGeminiEntry =
    prevConfigs && prevConfigs.gemini && typeof prevConfigs.gemini === 'object'
      ? prevConfigs.gemini
      : null;

  const existingGeminiKey = String(
    prevGeminiEntry && typeof prevGeminiEntry.apiKey === 'string'
      ? prevGeminiEntry.apiKey
      : activeProvider === 'gemini'
        ? prev.apiKey || ''
        : ''
  ).trim();

  if (existingGeminiKey) return null;

  const next = {
    ...prev,
    providerConfigs: {
      ...(prevConfigs || {}),
      gemini: {
        ...(prevGeminiEntry || {}),
        apiKey: legacyKey,
      },
    },
  };

  // Only mirror to top-level `apiKey` when Gemini is the active provider
  // so legacy Gemini keys never bleed into another active provider (e.g. OpenAI/Claude/Groq/OpenRouter).
  if (activeProvider === 'gemini') {
    next.apiKey = legacyKey;
  }

  return next;
}

function mergeLegacyDisneySettings(v1Settings, existingV2Settings) {
  if (!v1Settings || typeof v1Settings !== 'object') return null;
  const converted = convertV1SettingsToV2(v1Settings);
  if (!converted) return null;

  const disneyBucket = converted.platforms?.disney;
  if (!existingV2Settings || typeof existingV2Settings !== 'object') {
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      shared: converted.shared,
      platforms: disneyBucket ? { disney: disneyBucket } : {},
    };
  }

  // Non-destructive merge when the user already started using Lingsody:
  // preserve existing Lingsody choices; only seed missing Disney+ bucket and empty Gemini API keys.
  const existingShared =
    existingV2Settings.shared && typeof existingV2Settings.shared === 'object'
      ? existingV2Settings.shared
      : {};
  const existingPlatforms =
    existingV2Settings.platforms && typeof existingV2Settings.platforms === 'object'
      ? existingV2Settings.platforms
      : {};

  let changed = false;
  const nextShared = { ...existingShared };
  const nextPlatforms = { ...existingPlatforms };

  if (!nextPlatforms.disney && disneyBucket) {
    nextPlatforms.disney = disneyBucket;
    changed = true;
  }

  const mergedAiSync = mergeLegacyGeminiApiKey(existingShared.aiSync, converted.shared?.aiSync);
  if (mergedAiSync) {
    nextShared.aiSync = mergedAiSync;
    changed = true;
  }

  const mergedChunkApi = mergeLegacyGeminiApiKey(
    existingShared.chunkApi,
    converted.shared?.chunkApi
  );
  if (mergedChunkApi) {
    nextShared.chunkApi = mergedChunkApi;
    changed = true;
  }

  if (!changed) return null;
  return {
    ...existingV2Settings,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    shared: nextShared,
    platforms: nextPlatforms,
  };
}

function mergeLegacyDisneyBookmarks(v1Bookmarks, existingV2) {
  if (!v1Bookmarks || typeof v1Bookmarks !== 'object') {
    return { merged: null, addedEpisodes: 0 };
  }
  const out = existingV2 && typeof existingV2 === 'object' ? { ...existingV2 } : {};
  let addedEpisodes = 0;

  for (const [rawKey, entry] of Object.entries(v1Bookmarks)) {
    if (!rawKey || !entry || typeof entry !== 'object') continue;
    const nsKey = namespaceDisneyEpisodeId(rawKey);
    if (!nsKey) continue;
    const incomingKeys = Array.isArray(entry.keys)
      ? entry.keys.map((k) => String(k || '').trim()).filter(Boolean)
      : [];
    if (incomingKeys.length === 0) continue;
    const incomingUpdatedAt = Number.isFinite(Number(entry.updatedAt))
      ? Number(entry.updatedAt)
      : Date.now();

    const prev = out[nsKey];
    if (prev && Array.isArray(prev.keys)) {
      const mergedSet = new Set(prev.keys.map((k) => String(k || '').trim()).filter(Boolean));
      const beforeSize = mergedSet.size;
      for (const k of incomingKeys) mergedSet.add(k);
      if (mergedSet.size > beforeSize) {
        out[nsKey] = {
          ...prev,
          keys: Array.from(mergedSet),
          updatedAt: Math.max(Number(prev.updatedAt || 0), incomingUpdatedAt),
        };
        addedEpisodes += 1;
      }
    } else {
      out[nsKey] = {
        keys: Array.from(new Set(incomingKeys)),
        updatedAt: incomingUpdatedAt,
      };
      addedEpisodes += 1;
    }
  }

  return { merged: addedEpisodes > 0 ? out : null, addedEpisodes };
}

function mergeLegacyDisneyAiSync(v1Map, existingV2) {
  if (!v1Map || typeof v1Map !== 'object') {
    return { merged: null, addedEpisodes: 0 };
  }
  const out = existingV2 && typeof existingV2 === 'object' ? { ...existingV2 } : {};
  let addedEpisodes = 0;

  for (const [rawKey, val] of Object.entries(v1Map)) {
    if (!rawKey || !val || typeof val !== 'object') continue;
    const nsKey = namespaceDisneyEpisodeId(rawKey);
    if (!nsKey || Object.prototype.hasOwnProperty.call(out, nsKey)) continue;
    out[nsKey] = val;
    addedEpisodes += 1;
  }

  return { merged: addedEpisodes > 0 ? out : null, addedEpisodes };
}

function mergeEpisodeChunkEntry(prev, incoming) {
  if (!prev || typeof prev !== 'object' || !incoming || typeof incoming !== 'object') {
    return null;
  }

  const prevC = prev.c && typeof prev.c === 'object' ? prev.c : {};
  const nextC = { ...prevC };
  const prevE = Array.isArray(prev.e)
    ? prev.e.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  const nextESet = new Set(prevE);
  const hasPrevCues = Boolean(prev.cues && typeof prev.cues === 'object');
  const nextCues = hasPrevCues ? { ...prev.cues } : null;

  const hasCue = (cueId) =>
    Object.prototype.hasOwnProperty.call(nextC, cueId) ||
    nextESet.has(cueId) ||
    Boolean(nextCues && Object.prototype.hasOwnProperty.call(nextCues, cueId));

  let addedAny = false;

  if (incoming.c && typeof incoming.c === 'object') {
    for (const [cueId, tuples] of Object.entries(incoming.c)) {
      if (!cueId || hasCue(cueId)) continue;
      nextC[cueId] = tuples;
      addedAny = true;
    }
  }

  if (Array.isArray(incoming.e)) {
    for (const cueId of incoming.e) {
      if (typeof cueId !== 'string' || !cueId || hasCue(cueId)) continue;
      nextESet.add(cueId);
      addedAny = true;
    }
  }

  let mergedCuesObj = nextCues;
  if (incoming.cues && typeof incoming.cues === 'object') {
    for (const [cueId, data] of Object.entries(incoming.cues)) {
      if (!cueId || hasCue(cueId)) continue;
      if (!mergedCuesObj) mergedCuesObj = {};
      mergedCuesObj[cueId] = data;
      addedAny = true;
    }
  }

  if (!addedAny) return null;

  const merged = {
    ...prev,
    updatedAt: Math.max(Number(prev.updatedAt || 0), Number(incoming.updatedAt || 0)) || Date.now(),
    c: nextC,
    e: Array.from(nextESet),
  };
  if (mergedCuesObj) {
    merged.cues = mergedCuesObj;
  }
  return merged;
}

function mergeLegacyDisneyChunkCache(v1Store, existingV2) {
  if (!v1Store || typeof v1Store !== 'object') {
    return { merged: null, addedEpisodes: 0 };
  }
  const out = existingV2 && typeof existingV2 === 'object' ? { ...existingV2 } : {};
  let addedEpisodes = 0;

  for (const [rawKey, entry] of Object.entries(v1Store)) {
    if (!rawKey || !entry || typeof entry !== 'object') continue;
    const parts = rawKey.split('|');
    let nextKey = rawKey;
    if (parts.length >= 3 && /^v\d+$/i.test(parts[0])) {
      const nsEp = namespaceDisneyEpisodeId(parts[1]);
      if (nsEp) {
        nextKey = `${parts[0]}|${nsEp}|${parts.slice(2).join('|')}`;
      }
    }
    if (!Object.prototype.hasOwnProperty.call(out, nextKey)) {
      out[nextKey] = entry;
      addedEpisodes += 1;
    } else {
      const mergedEntry = mergeEpisodeChunkEntry(out[nextKey], entry);
      if (mergedEntry) {
        out[nextKey] = mergedEntry;
        addedEpisodes += 1;
      }
    }
  }

  return { merged: addedEpisodes > 0 ? out : null, addedEpisodes };
}

/**
 * Extracts the raw `dlp_*_v1` storage map from a cross-extension export response.
 * Supports `Language Player for Disney+ v1.3.8` (`{ ok: true, version: 1, data: {...} }`)
 * as well as `{ ok: true, payload: {...} }`.
 */
export function extractLegacyExportPayload(response) {
  if (!response || typeof response !== 'object' || response.ok !== true) return null;
  if (response.data && typeof response.data === 'object' && !Array.isArray(response.data)) {
    return response.data;
  }
  if (
    response.payload &&
    typeof response.payload === 'object' &&
    !Array.isArray(response.payload)
  ) {
    return response.payload;
  }
  return null;
}

/**
 * Pure non-destructive merge of a cross-extension export payload from legacy
 * `Language Player for Disney+` (`dlp_*_v1`) into Lingsody's `lp_*_v2` snapshot.
 */
export function mergeLegacyDisneyPayloadIntoV2(payload, existingSnapshot = {}) {
  const src = payload && typeof payload === 'object' ? payload : {};
  const snap = existingSnapshot && typeof existingSnapshot === 'object' ? existingSnapshot : {};
  const writes = {};
  const importedKeys = [];
  const counts = {
    settings: false,
    bookmarks: 0,
    aiSync: 0,
    chunkEpisodes: 0,
  };

  const mergedSettings = mergeLegacyDisneySettings(
    src[V1_KEYS.SETTINGS],
    snap[V2_KEYS.SETTINGS]
  );
  if (mergedSettings) {
    writes[V2_KEYS.SETTINGS] = mergedSettings;
    importedKeys.push(V2_KEYS.SETTINGS);
    counts.settings = true;
  }

  const { merged: mergedBookmarks, addedEpisodes: bkCount } = mergeLegacyDisneyBookmarks(
    src[V1_KEYS.BOOKMARKS],
    snap[V2_KEYS.BOOKMARKS]
  );
  if (mergedBookmarks) {
    writes[V2_KEYS.BOOKMARKS] = mergedBookmarks;
    importedKeys.push(V2_KEYS.BOOKMARKS);
    counts.bookmarks = bkCount;
  }

  const { merged: mergedAiSync, addedEpisodes: aiCount } = mergeLegacyDisneyAiSync(
    src[V1_KEYS.AI_SYNC_CACHE],
    snap[V2_KEYS.AI_SYNC_CACHE]
  );
  if (mergedAiSync) {
    writes[V2_KEYS.AI_SYNC_CACHE] = mergedAiSync;
    importedKeys.push(V2_KEYS.AI_SYNC_CACHE);
    counts.aiSync = aiCount;
  }

  const { merged: mergedChunks, addedEpisodes: chunkCount } = mergeLegacyDisneyChunkCache(
    src[V1_KEYS.CHUNK_CACHE],
    snap[V2_KEYS.CHUNK_CACHE]
  );
  if (mergedChunks) {
    writes[V2_KEYS.CHUNK_CACHE] = mergedChunks;
    importedKeys.push(V2_KEYS.CHUNK_CACHE);
    counts.chunkEpisodes = chunkCount;
  }

  const hadData = importedKeys.length > 0;
  return { writes, importedKeys, counts, hadData };
}

/**
 * Persists a validated export payload from legacy `Language Player for Disney+`
 * into Lingsody's `lp_*_v2` storage once (non-destructive merge).
 * Commits `lp_legacy_disney_migrated_v1` ONLY after v2 writes succeed.
 */
export async function importLegacyDisneyPayload(payload, storageArea = null, options = {}) {
  const area = resolveDefaultStorageArea(storageArea);
  const emptyCounts = { settings: false, bookmarks: 0, aiSync: 0, chunkEpisodes: 0 };
  if (!area || typeof area.get !== 'function' || typeof area.set !== 'function') {
    return {
      imported: false,
      alreadyImported: false,
      hadData: false,
      importedKeys: [],
      counts: emptyCounts,
    };
  }

  await ensureStorageMigrated(area).catch(() => {});

  const snapshot = await area.get([
    LEGACY_DISNEY_MIGRATED_KEY,
    V2_KEYS.SETTINGS,
    V2_KEYS.BOOKMARKS,
    V2_KEYS.AI_SYNC_CACHE,
    V2_KEYS.CHUNK_CACHE,
  ]);

  if (snapshot?.[LEGACY_DISNEY_MIGRATED_KEY] && !options.force) {
    return {
      imported: false,
      alreadyImported: true,
      hadData: false,
      importedKeys: [],
      counts: emptyCounts,
    };
  }

  const { writes, importedKeys, counts, hadData } = mergeLegacyDisneyPayloadIntoV2(
    payload,
    snapshot
  );

  if (hadData) {
    await area.set(writes);
  }

  const now = Date.now();
  const metaWrites = {
    [LEGACY_DISNEY_MIGRATED_KEY]: {
      importedAt: now,
      hadData,
      importedKeys,
      counts,
    },
  };
  if (hadData) {
    metaWrites[LEGACY_IMPORT_NOTICE_KEY] = {
      importedAt: now,
      counts,
    };
  }
  await area.set(metaWrites);

  return {
    imported: hadData,
    alreadyImported: false,
    hadData,
    importedKeys,
    counts,
  };
}
