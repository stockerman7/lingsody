// Idempotent one-time migration from legacy single-platform `dlp_*_v1` storage keys
// to unified multi-platform `lp_*_v2` storage schema.
// Legacy `dlp_*_v1` keys are preserved untouched as backup; `lp_schema_version: 2` is
// committed ONLY after v2 writes succeed.

import { inferPlatformIdFromEpisodeId } from '../platforms/registry.js';

export const SCHEMA_VERSION_KEY = 'lp_schema_version';
export const CURRENT_SCHEMA_VERSION = 2;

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

  const shared = {
    primaryStyle: pickKeys(v1.primary, TRACK_STYLE_KEYS),
    secondaryStyle: pickKeys(v1.secondary, TRACK_STYLE_KEYS),
  };
  if (sharedAiSync && Object.keys(sharedAiSync).length > 0) {
    shared.aiSync = sharedAiSync;
  }

  for (const key of ['showSecondaryInList', 'listTextSize', 'chunkApi', 'hotkeys']) {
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
    if (typeof v1.chunkEnabled === 'boolean') {
      bucket.chunkEnabled = v1.chunkEnabled;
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
