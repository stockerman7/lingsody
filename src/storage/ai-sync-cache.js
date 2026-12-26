// Per-episode AI Auto-Sync cache stored in chrome.storage.local under `lp_ai_sync_cache_v2`.
// Keys are namespaced `<platformId>:<episodeId>` with a fair per-platform LRU cap (200 episodes/platform).

import { formatNamespacedEpisodeKey } from '../platforms/contract.js';
import { inferPlatformIdFromEpisodeId } from '../platforms/registry.js';
import { ensureStorageMigrated } from './migrate.js';

export const AI_SYNC_CACHE_STORAGE_KEY = 'lp_ai_sync_cache_v2';
export const AI_CACHE_STORAGE_KEY = AI_SYNC_CACHE_STORAGE_KEY;
export const MAX_CACHED_EPISODES = 200;

const PLAYBACK_ID_RE = /(?:^|\/)(?:play|watch)\/([^/?#]+)/i;

/**
 * Extract a canonical `<platformId>:<episodeId>` identifier from a playback pathname or ID.
 * Examples:
 *  - `extractEpisodeKey("/watch/81234567", "netflix")` -> `"netflix:81234567"`
 *  - `extractEpisodeKey("/ko-kr/play/b9e8639c-a245-4c52-be53-c99e38d65318")` -> `"disney:b9e8639c-a245-4c52-be53-c99e38d65318"`
 *  - `extractEpisodeKey("disney:b9e8639c-a245-4c52-be53-c99e38d65318")` -> `"disney:b9e8639c-a245-4c52-be53-c99e38d65318"`
 */
export function extractEpisodeKey(pathnameOrKey, platformId = '') {
  if (!pathnameOrKey || typeof pathnameOrKey !== 'string') return '';
  const trimmed = pathnameOrKey.trim();
  if (!trimmed) return '';

  const explicitPid = typeof platformId === 'string' ? platformId.trim().toLowerCase() : '';

  // Already namespaced `<platformId>:<episodeId>`
  if (!trimmed.startsWith('/') && trimmed.includes(':')) {
    const idx = trimmed.indexOf(':');
    const prefix = trimmed.slice(0, idx).trim().toLowerCase();
    const rest = trimmed.slice(idx + 1).trim();
    if (prefix && rest) {
      return `${prefix}:${rest}`;
    }
  }

  const match = trimmed.match(PLAYBACK_ID_RE);
  const rawId = match && match[1] ? match[1].trim() : trimmed;
  if (!rawId) return '';

  const pid = explicitPid || inferPlatformIdFromEpisodeId(rawId) || '';
  return pid ? formatNamespacedEpisodeKey(pid, rawId) : rawId;
}

function getPlatformBucket(episodeKey) {
  const idx = episodeKey.indexOf(':');
  if (idx > 0) return episodeKey.slice(0, idx).toLowerCase();
  return inferPlatformIdFromEpisodeId(episodeKey) || '_default';
}

/**
 * Trim AI sync cache using a fair per-platform LRU cap (`maxPerPlatform`, default 200 per platform)
 * so heavy viewing on one OTT platform never evicts another platform's cached sync offsets.
 */
export function trimAiSyncCache(cacheObj, maxPerPlatform = MAX_CACHED_EPISODES) {
  if (!cacheObj || typeof cacheObj !== 'object') return {};
  const limit = Math.max(1, Number(maxPerPlatform) || MAX_CACHED_EPISODES);
  const buckets = new Map();

  for (const [k, v] of Object.entries(cacheObj)) {
    if (
      !k ||
      !v ||
      typeof v !== 'object' ||
      !Number.isFinite(Number(v.startOffset)) ||
      !Number.isFinite(Number(v.endOffset))
    ) {
      continue;
    }
    const bucket = getPlatformBucket(k);
    let list = buckets.get(bucket);
    if (!list) {
      list = [];
      buckets.set(bucket, list);
    }
    list.push([k, v]);
  }

  const out = {};
  for (const list of buckets.values()) {
    list.sort((a, b) => Number(b[1].updatedAt || 0) - Number(a[1].updatedAt || 0));
    for (const [k, v] of list.slice(0, limit)) {
      out[k] = v;
    }
  }
  return out;
}

async function readCacheMap() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await ensureStorageMigrated().catch(() => {});
      const res = await chrome.storage.local.get(AI_SYNC_CACHE_STORAGE_KEY);
      if (res && res[AI_SYNC_CACHE_STORAGE_KEY] && typeof res[AI_SYNC_CACHE_STORAGE_KEY] === 'object') {
        return res[AI_SYNC_CACHE_STORAGE_KEY];
      }
    }
  } catch {
    // Ignore storage read failures
  }
  return {};
}

async function writeCacheMap(map) {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [AI_SYNC_CACHE_STORAGE_KEY]: map });
    }
  } catch {
    // Ignore storage write failures
  }
}

export async function loadEpisodeAiSync(pathnameOrKey, platformId = '') {
  const key = extractEpisodeKey(pathnameOrKey, platformId);
  if (!key) return null;
  const map = await readCacheMap();
  const entry = map[key];
  if (
    !entry ||
    typeof entry !== 'object' ||
    !Number.isFinite(Number(entry.startOffset)) ||
    !Number.isFinite(Number(entry.endOffset))
  ) {
    return null;
  }
  return {
    startOffset: Math.round(Number(entry.startOffset) * 100) / 100,
    endOffset: Math.round(Number(entry.endOffset) * 100) / 100,
    matchedCount: Number(entry.matchedCount || 0),
    model: typeof entry.model === 'string' ? entry.model : '',
    updatedAt: Number(entry.updatedAt || 0),
  };
}

export async function saveEpisodeAiSync(
  pathnameOrKey,
  { startOffset, endOffset, matchedCount = 0, model = '' },
  platformId = ''
) {
  const key = extractEpisodeKey(pathnameOrKey, platformId);
  if (!key) return null;

  const sOff = Math.round(Number(startOffset || 0) * 100) / 100;
  const eOff = Math.round(Number(endOffset || 0) * 100) / 100;
  if (!Number.isFinite(sOff) || !Number.isFinite(eOff)) return null;

  const map = await readCacheMap();
  const entry = {
    startOffset: sOff,
    endOffset: eOff,
    matchedCount: Number(matchedCount || 0),
    model: String(model || ''),
    updatedAt: Date.now(),
  };
  map[key] = entry;

  const trimmed = trimAiSyncCache(map, MAX_CACHED_EPISODES);
  await writeCacheMap(trimmed);
  return entry;
}

export async function removeEpisodeAiSync(pathnameOrKey, platformId = '') {
  const key = extractEpisodeKey(pathnameOrKey, platformId);
  if (!key) return false;
  const map = await readCacheMap();
  if (!Object.prototype.hasOwnProperty.call(map, key)) return false;
  delete map[key];
  await writeCacheMap(map);
  return true;
}
