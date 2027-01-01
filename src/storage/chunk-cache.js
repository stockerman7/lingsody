// Persistent per-episode byte-budgeted LRU cache with Fair-Share Platform Quota
// for AI-analyzed subtitle chunks in chrome.storage.local (`lp_chunk_cache_v2`).
// Uses a compact storage layout (~25-35KB/episode) with a 7.5MB global byte budget (up to 200 episodes)
// safely inside Chrome's standard 10MB storage.local quota without requiring unlimitedStorage.
// Fair-Share Quota guarantees each active platform at least 3.0MB / 80 episodes so heavy viewing
// on one OTT platform can never evict another platform's chunk cache.
// Model-independent canonical key: `v4|<platformId>:<episodeId>|<stableTrackKey>`.
// Only persists 'ai' and 'user' entries so local fallback cues can upgrade to AI once quota/key is available.

import { normalizeChunkCategory } from '../core/chunk-engine.js';
import { inferPlatformIdFromEpisodeId } from '../platforms/registry.js';
import { extractEpisodeKey } from './ai-sync-cache.js';
import { ensureStorageMigrated } from './migrate.js';

export const CHUNK_CACHE_STORAGE_KEY = 'lp_chunk_cache_v2';
export const CHUNK_CACHE_SCHEMA_VERSION = 4;
export const MAX_CACHED_CHUNK_EPISODES = 200;
export const MAX_CHUNK_CACHE_BYTES = Math.floor(7.5 * 1024 * 1024); // 7.5 MB safe budget under 10 MB quota
export const MIN_PLATFORM_BYTES = Math.floor(3.0 * 1024 * 1024); // 3.0 MB fair-share guarantee per platform
export const MIN_PLATFORM_EPISODES = 80; // 80 episodes fair-share guarantee per platform

const CATEGORY_TO_CODE = {
  idiom_phrasal: 'a',
  spoken_expr: 'b',
  cultural_icon: 'c',
  advanced_vocab: 'd',
};

const CODE_TO_CATEGORY = {
  a: 'idiom_phrasal',
  b: 'spoken_expr',
  c: 'cultural_icon',
  d: 'advanced_vocab',
};

/**
 * Model-agnostic canonical cache key per (schema, platformId:episodeId, stable subtitle track key).
 * Switching Gemini models reuses already-analyzed episode chunks without re-fetching.
 */
export function buildChunkCacheKey(pathnameOrKey, trackKey = 'en', platformId = '') {
  const ep = extractEpisodeKey(pathnameOrKey, platformId);
  if (!ep) return '';
  const safeTrack = String(trackKey || 'primary').trim().slice(0, 64);
  return `v${CHUNK_CACHE_SCHEMA_VERSION}|${ep}|${safeTrack}`;
}

export const makeEpisodeChunkCacheKey = buildChunkCacheKey;

function isValidEpisodeEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  return Boolean(
    (entry.c && typeof entry.c === 'object') ||
      Array.isArray(entry.e) ||
      (entry.cues && typeof entry.cues === 'object')
  );
}

function encodeChunkTuple(chunk) {
  const surface = String(chunk?.surface || '').trim();
  if (!surface) return null;
  const baseForm = String(chunk?.baseForm || surface).trim();
  const baseFormOrEmpty = baseForm === surface ? '' : baseForm;
  const meaningEn = String(chunk?.meaningEn || '').trim();
  const subChunks = Array.isArray(chunk?.subChunks)
    ? chunk.subChunks.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 2)
    : [];
  const isUser = chunk?.source === 'user';
  const catCode = CATEGORY_TO_CODE[normalizeChunkCategory(chunk?.category)] || 'a';

  if (catCode !== 'a') {
    return [surface, baseFormOrEmpty, meaningEn, subChunks, isUser ? 1 : 0, catCode];
  }
  if (isUser) {
    return [surface, baseFormOrEmpty, meaningEn, subChunks, 1];
  }
  if (subChunks.length > 0) {
    return [surface, baseFormOrEmpty, meaningEn, subChunks];
  }
  return [surface, baseFormOrEmpty, meaningEn];
}

function decodeChunkItem(item) {
  if (Array.isArray(item)) {
    const surface = String(item[0] || '').trim();
    if (!surface) return null;
    const rawBase = String(item[1] || '').trim();
    const baseForm = rawBase || surface;
    const meaningEn = String(item[2] || '').trim();
    const subChunks = Array.isArray(item[3])
      ? item[3].map((s) => String(s || '').trim()).filter(Boolean).slice(0, 2)
      : [];
    const source = item[4] === 1 || item[4] === true ? 'user' : 'ai';
    const rawCat =
      typeof item[5] === 'string' && Object.prototype.hasOwnProperty.call(CODE_TO_CATEGORY, item[5])
        ? CODE_TO_CATEGORY[item[5]]
        : item[5];
    const category = normalizeChunkCategory(rawCat);
    return { surface, baseForm, meaningEn, subChunks, category, source };
  }
  if (item && typeof item === 'object') {
    const surface = String(item.surface || '').trim();
    if (!surface) return null;
    return {
      surface,
      baseForm: String(item.baseForm || surface).trim(),
      meaningEn: String(item.meaningEn || '').trim(),
      subChunks: Array.isArray(item.subChunks)
        ? item.subChunks.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 2)
        : [],
      category: normalizeChunkCategory(item.category),
      source: item.source === 'user' ? 'user' : 'ai',
    };
  }
  return null;
}

function decodeEpisodeEntryInto(entry, targetCues) {
  if (!entry || typeof entry !== 'object') return;

  // Legacy verbose format: { cues: { [cueId]: { source, chunks: [...] } } }
  if (entry.cues && typeof entry.cues === 'object') {
    for (const [cueId, data] of Object.entries(entry.cues)) {
      if (!cueId || !data || typeof data !== 'object') continue;
      const decoded = Array.isArray(data.chunks)
        ? data.chunks.map(decodeChunkItem).filter(Boolean)
        : [];
      targetCues[cueId] = { source: 'ai', chunks: decoded };
    }
  }

  // Compact format: { e: [emptyCueIds], c: { [cueId]: [tuples] } }
  if (Array.isArray(entry.e)) {
    for (const cueId of entry.e) {
      if (typeof cueId === 'string' && cueId) {
        targetCues[cueId] = { source: 'ai', chunks: [] };
      }
    }
  }
  if (entry.c && typeof entry.c === 'object') {
    for (const [cueId, rawList] of Object.entries(entry.c)) {
      if (!cueId || !Array.isArray(rawList)) continue;
      const decoded = rawList.map(decodeChunkItem).filter(Boolean);
      targetCues[cueId] = { source: 'ai', chunks: decoded };
    }
  }
}

export function encodeCompactEpisodeEntry(cuesRecord, updatedAt = Date.now()) {
  const c = {};
  const e = [];
  for (const [cueId, data] of Object.entries(cuesRecord || {})) {
    if (!cueId || !data || typeof data !== 'object') continue;
    const rawChunks = Array.isArray(data.chunks) ? data.chunks : [];
    const encoded = rawChunks.map(encodeChunkTuple).filter(Boolean);
    if (encoded.length === 0) {
      e.push(cueId);
    } else {
      c[cueId] = encoded;
    }
  }
  return {
    updatedAt: Number.isFinite(Number(updatedAt)) ? Number(updatedAt) : Date.now(),
    c,
    e,
  };
}

export function decodeCompactEpisodeEntry(entry) {
  const cues = {};
  decodeEpisodeEntryInto(entry, cues);
  return cues;
}

/**
 * Collect and merge all schema-v4 entries belonging to the same episode (`v4|<ep>|*`),
 * ordered oldest -> newest so canonical or most recently updated entries win.
 */
export function collectMatchingEpisodeCues(storeObj, pathnameOrKey, preferredKey = '', platformId = '') {
  const ep = extractEpisodeKey(pathnameOrKey, platformId);
  const cues = {};
  const matchedKeys = [];
  if (!ep || !storeObj || typeof storeObj !== 'object') {
    return { cues, matchedKeys };
  }

  const epPrefix = `v${CHUNK_CACHE_SCHEMA_VERSION}|${ep}|`;
  const matches = Object.entries(storeObj)
    .filter(([k, v]) => k.startsWith(epPrefix) && isValidEpisodeEntry(v))
    .sort((a, b) => {
      const diff = Number(a[1].updatedAt || 0) - Number(b[1].updatedAt || 0);
      if (diff !== 0) return diff;
      if (preferredKey) {
        if (a[0] === preferredKey) return 1;
        if (b[0] === preferredKey) return -1;
      }
      return 0;
    });

  for (const [key, entry] of matches) {
    matchedKeys.push(key);
    decodeEpisodeEntryInto(entry, cues);
  }
  return { cues, matchedKeys };
}

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

export function estimateChunkCacheBytes(storeObj) {
  try {
    return utf8ByteLength(JSON.stringify(storeObj || {}));
  } catch {
    return 0;
  }
}

function extractPlatformFromCacheKey(key) {
  const parts = String(key || '').split('|');
  const epPart = parts[1] || '';
  const colonIdx = epPart.indexOf(':');
  if (colonIdx > 0) {
    return epPart.slice(0, colonIdx).toLowerCase();
  }
  return inferPlatformIdFromEpisodeId(epPart) || '_default';
}

function measureEntryBytes(key, value) {
  try {
    return utf8ByteLength(JSON.stringify(key)) + 1 + utf8ByteLength(JSON.stringify(value)) + 1;
  } catch {
    return 0;
  }
}

/**
 * Trim chunk cache store using Fair-Share Platform Quota + Global LRU:
 * - When multiple platforms have cached entries, guarantees each platform at least
 *   `minPlatformBytes` (default 3.0 MB) and `minPlatformEpisodes` (default 80) before
 *   allocating remaining global budget (`7.5 MB / 200 episodes`) by most recent `updatedAt`.
 * - Accepts `(store, { maxEntries, maxBytes, minPlatformEpisodes, minPlatformBytes })`
 *   or legacy `(store, maxEntries, maxBytes)`.
 */
export function trimChunkCacheStore(
  storeObj,
  optionsOrMaxEntries = MAX_CACHED_CHUNK_EPISODES,
  maybeMaxBytes = MAX_CHUNK_CACHE_BYTES
) {
  if (!storeObj || typeof storeObj !== 'object') return {};

  const opts =
    optionsOrMaxEntries && typeof optionsOrMaxEntries === 'object' ? optionsOrMaxEntries : null;
  const maxEntries = Math.max(
    1,
    Number(opts ? opts.maxEntries : optionsOrMaxEntries) || MAX_CACHED_CHUNK_EPISODES
  );
  const maxBytes = Math.max(
    1024,
    Number(opts ? opts.maxBytes : maybeMaxBytes) || MAX_CHUNK_CACHE_BYTES
  );
  const minPlatformEpisodes = Math.max(
    0,
    Number.isFinite(Number(opts?.minPlatformEpisodes))
      ? Number(opts.minPlatformEpisodes)
      : MIN_PLATFORM_EPISODES
  );
  const minPlatformBytes = Math.max(
    0,
    Number.isFinite(Number(opts?.minPlatformBytes))
      ? Number(opts.minPlatformBytes)
      : MIN_PLATFORM_BYTES
  );

  const prefix = `v${CHUNK_CACHE_SCHEMA_VERSION}|`;
  const allItems = [];
  for (const [k, v] of Object.entries(storeObj)) {
    if (typeof k !== 'string' || !k.startsWith(prefix) || !isValidEpisodeEntry(v)) continue;
    allItems.push({
      key: k,
      val: v,
      platformId: extractPlatformFromCacheKey(k),
      updatedAt: Number(v.updatedAt) || 0,
      bytes: measureEntryBytes(k, v),
    });
  }

  if (allItems.length === 0) return {};

  // Group by platform, newest-first inside each platform
  const byPlatform = new Map();
  for (const item of allItems) {
    let list = byPlatform.get(item.platformId);
    if (!list) {
      list = [];
      byPlatform.set(item.platformId, list);
    }
    list.push(item);
  }
  for (const list of byPlatform.values()) {
    list.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  const kept = {};
  let keptCount = 0;
  let runningBytes = 2; // "{}"

  // Single-platform fast path: pure newest-first LRU
  if (byPlatform.size <= 1) {
    const [onlyList] = byPlatform.values();
    for (let i = 0; i < onlyList.length && keptCount < maxEntries; i++) {
      const item = onlyList[i];
      if (keptCount > 0 && runningBytes + item.bytes > maxBytes) {
        continue;
      }
      kept[item.key] = item.val;
      runningBytes += item.bytes;
      keptCount += 1;
    }
    return kept;
  }

  // Multi-platform Fair-Share Phase 1: guaranteed per-platform floor
  const platformCount = byPlatform.size;
  const floorEpisodes = Math.min(minPlatformEpisodes, Math.floor(maxEntries / platformCount));
  const floorBytes = Math.min(minPlatformBytes, Math.floor(maxBytes / platformCount));
  const overflowPool = [];

  // Process platforms ordered by most-recent entry so ties favor active usage
  const orderedPlatforms = Array.from(byPlatform.values()).sort(
    (a, b) => (b[0]?.updatedAt || 0) - (a[0]?.updatedAt || 0)
  );

  for (const list of orderedPlatforms) {
    let platCount = 0;
    let platBytes = 0;
    for (const item of list) {
      const fitsPlatformFloor =
        platCount < floorEpisodes &&
        (platCount === 0 ? item.bytes <= floorBytes : platBytes + item.bytes <= floorBytes);
      const fitsGlobal = keptCount < maxEntries && runningBytes + item.bytes <= maxBytes;

      if (fitsPlatformFloor && fitsGlobal) {
        kept[item.key] = item.val;
        runningBytes += item.bytes;
        keptCount += 1;
        platBytes += item.bytes;
        platCount += 1;
      } else {
        overflowPool.push(item);
      }
    }
  }

  // Multi-platform Phase 2: allocate remaining global budget by newest updatedAt LRU
  overflowPool.sort((a, b) => b.updatedAt - a.updatedAt);
  for (const item of overflowPool) {
    if (keptCount >= maxEntries) break;
    if (keptCount > 0 && runningBytes + item.bytes > maxBytes) {
      continue;
    }
    kept[item.key] = item.val;
    runningBytes += item.bytes;
    keptCount += 1;
  }

  // Guarantee at least the single newest entry survives even if it alone exceeds maxBytes
  if (keptCount === 0) {
    allItems.sort((a, b) => b.updatedAt - a.updatedAt);
    const newest = allItems[0];
    kept[newest.key] = newest.val;
  }

  return kept;
}

async function readStore() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await ensureStorageMigrated().catch(() => {});
      const res = await chrome.storage.local.get(CHUNK_CACHE_STORAGE_KEY);
      const raw = res && res[CHUNK_CACHE_STORAGE_KEY];
      if (raw && typeof raw === 'object') return raw;
    }
  } catch {
    // Ignore storage read failures
  }
  return {};
}

async function writeStore(store) {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [CHUNK_CACHE_STORAGE_KEY]: store });
    }
  } catch {
    // Ignore storage write failures
  }
}

function canUseRuntimeChunkDbProxy() {
  return Boolean(
    typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.sendMessage === 'function' &&
      typeof window !== 'undefined'
  );
}

function sendChunkDbMessage(payload) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(payload, (resp) => {
        const err = chrome.runtime.lastError;
        if (err) {
          resolve(null);
          return;
        }
        resolve(resp || null);
      });
    } catch {
      resolve(null);
    }
  });
}

function shouldUseExactTrackMatch(canonicalKey) {
  // YouTube separates manual ('en') vs auto-generated ASR ('en-asr') captions on the same video
  // so their different timestamps never collide inside one episode cache.
  return typeof canonicalKey === 'string' && canonicalKey.includes('|youtube:');
}

/**
 * Load cached AI/user chunks for an episode.
 * In Content Script / Side Panel contexts, proxies to extension-origin IndexedDB (`LP_CHUNK_DB_LOAD`)
 * for unlimited capacity; falls back cleanly to chrome.storage.local in unit test / standalone contexts.
 * Returns a Map<cueId, { source: 'ai', chunks: Chunk[] }>.
 */
export async function loadEpisodeChunkCache(pathnameOrKey, trackKey = 'en', platformId = '') {
  const map = new Map();
  const canonicalKey = buildChunkCacheKey(pathnameOrKey, trackKey, platformId);
  if (!canonicalKey) return map;

  const ep = extractEpisodeKey(pathnameOrKey, platformId);
  const epPrefix = ep ? `v${CHUNK_CACHE_SCHEMA_VERSION}|${ep}|` : '';
  const exactOnly = shouldUseExactTrackMatch(canonicalKey);

  if (canUseRuntimeChunkDbProxy()) {
    const resp = await sendChunkDbMessage({
      type: 'LP_CHUNK_DB_LOAD',
      canonicalKey,
      epPrefix,
      exactOnly,
    });
    if (resp && resp.ok && resp.cues && typeof resp.cues === 'object') {
      for (const [cueId, val] of Object.entries(resp.cues)) {
        if (!cueId || !val || !Array.isArray(val.chunks)) continue;
        map.set(cueId, { source: 'ai', chunks: val.chunks });
      }
      return map;
    }
  }

  const store = await readStore();
  if (exactOnly) {
    const entry = store[canonicalKey];
    const cues = entry && isValidEpisodeEntry(entry) ? decodeCompactEpisodeEntry(entry) : {};
    for (const [cueId, val] of Object.entries(cues)) {
      if (!cueId || !val || !Array.isArray(val.chunks)) continue;
      map.set(cueId, { source: 'ai', chunks: val.chunks });
    }
    return map;
  }

  const { cues } = collectMatchingEpisodeCues(store, pathnameOrKey, canonicalKey, platformId);

  for (const [cueId, val] of Object.entries(cues)) {
    if (!cueId || !val || !Array.isArray(val.chunks)) continue;
    map.set(cueId, {
      source: 'ai',
      chunks: val.chunks,
    });
  }
  return map;
}

/**
 * Persist AI-analyzed entries (and entries containing user-edited chunks) in compact format.
 * Uses extension-origin IndexedDB (`LP_CHUNK_DB_SAVE`) in runtime contexts and falls back
 * to chrome.storage.local in unit test / standalone contexts.
 *
 * Accepts:
 *  - `(pathnameOrKey, trackKey, entriesMap, platformId?)`
 *  - legacy `(pathnameOrKey, trackKey, _model, entriesMap, platformId?)`
 */
export async function saveEpisodeChunkCache(
  pathnameOrKey,
  trackKey,
  entriesOrModel,
  maybeEntriesOrPlatform,
  maybePlatformId = ''
) {
  let entriesMap;
  let platformId = '';

  if (typeof entriesOrModel === 'string') {
    entriesMap = maybeEntriesOrPlatform;
    platformId = typeof maybePlatformId === 'string' ? maybePlatformId : '';
  } else {
    entriesMap = entriesOrModel;
    if (typeof maybeEntriesOrPlatform === 'string') {
      platformId = maybeEntriesOrPlatform;
    } else if (maybeEntriesOrPlatform && typeof maybeEntriesOrPlatform === 'object') {
      platformId = String(maybeEntriesOrPlatform.platformId || '');
    }
  }

  const canonicalKey = buildChunkCacheKey(pathnameOrKey, trackKey, platformId);
  if (!canonicalKey || !entriesMap) return false;

  const cuesObj = {};
  const iter = entriesMap instanceof Map ? entriesMap.entries() : Object.entries(entriesMap);
  for (const [cueId, val] of iter) {
    if (!cueId || !val || typeof val !== 'object' || !Array.isArray(val.chunks)) continue;
    const hasUser = val.chunks.some((c) => c && c.source === 'user');
    if (val.source !== 'ai' && !hasUser) continue;
    cuesObj[cueId] = {
      source: 'ai',
      chunks: val.chunks,
    };
  }
  if (Object.keys(cuesObj).length === 0) {
    return false;
  }

  const ep = extractEpisodeKey(pathnameOrKey, platformId);
  const epPrefix = ep ? `v${CHUNK_CACHE_SCHEMA_VERSION}|${ep}|` : '';
  const exactOnly = shouldUseExactTrackMatch(canonicalKey);

  if (canUseRuntimeChunkDbProxy()) {
    const resp = await sendChunkDbMessage({
      type: 'LP_CHUNK_DB_SAVE',
      canonicalKey,
      epPrefix,
      exactOnly,
      cuesObj,
    });
    if (resp && resp.ok) {
      return Boolean(resp.saved);
    }
  }

  const store = await readStore();
  let existingCues = {};
  if (exactOnly) {
    const entry = store[canonicalKey];
    if (entry && isValidEpisodeEntry(entry)) {
      existingCues = decodeCompactEpisodeEntry(entry);
    }
  } else {
    const collected = collectMatchingEpisodeCues(store, pathnameOrKey, canonicalKey, platformId);
    existingCues = collected.cues;
    for (const oldKey of collected.matchedKeys) {
      if (oldKey !== canonicalKey) {
        delete store[oldKey];
      }
    }
  }

  const mergedCues = { ...existingCues, ...cuesObj };
  if (Object.keys(mergedCues).length === 0) {
    return false;
  }

  store[canonicalKey] = encodeCompactEpisodeEntry(mergedCues, Date.now());
  const trimmed = trimChunkCacheStore(store, {
    maxEntries: MAX_CACHED_CHUNK_EPISODES,
    maxBytes: MAX_CHUNK_CACHE_BYTES,
    minPlatformEpisodes: MIN_PLATFORM_EPISODES,
    minPlatformBytes: MIN_PLATFORM_BYTES,
  });
  await writeStore(trimmed);
  return true;
}

/**
 * Delete cached chunks for ONLY the specified episode (or exact YouTube track/mode when `trackKey` is provided).
 */
export async function clearEpisodeChunkCache(pathnameOrKey, platformId = '', trackKey = '') {
  const ep = extractEpisodeKey(pathnameOrKey, platformId);
  if (!ep) return false;
  const epPrefix = `v${CHUNK_CACHE_SCHEMA_VERSION}|${ep}|`;
  const canonicalKey = trackKey ? buildChunkCacheKey(pathnameOrKey, trackKey, platformId) : '';
  const exactKey = canonicalKey && shouldUseExactTrackMatch(canonicalKey) ? canonicalKey : '';

  if (canUseRuntimeChunkDbProxy()) {
    const resp = await sendChunkDbMessage({
      type: 'LP_CHUNK_DB_CLEAR_EPISODE',
      epPrefix,
      exactKey,
    });
    if (resp && resp.ok) {
      return true;
    }
  }

  try {
    const store = await readStore();
    let removed = false;
    if (exactKey) {
      if (Object.prototype.hasOwnProperty.call(store, exactKey)) {
        delete store[exactKey];
        removed = true;
      }
    } else {
      for (const k of Object.keys(store)) {
        if (k.startsWith(epPrefix)) {
          delete store[k];
          removed = true;
        }
      }
    }
    if (removed) {
      await writeStore(store);
    }
    return true;
  } catch {
    return false;
  }
}

export async function clearAllChunkCache() {
  if (canUseRuntimeChunkDbProxy()) {
    const resp = await sendChunkDbMessage({ type: 'LP_CHUNK_DB_CLEAR_ALL' });
    if (resp && resp.ok) {
      return true;
    }
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.remove(CHUNK_CACHE_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}
