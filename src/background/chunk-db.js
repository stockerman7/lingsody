// Extension-origin IndexedDB store (`lingsody_db` -> `chunk_episodes`) for unlimited local AI chunk caching.
// Runs in the Service Worker (extension origin) so Disney+, Netflix, and YouTube share one DB
// without per-site origin fragmentation, 7.5MB storage.local caps, or full-JSON rewrite bottlenecks.
// Includes idempotent one-shot migration from legacy `lp_chunk_cache_v2` in chrome.storage.local.

import {
  CHUNK_CACHE_SCHEMA_VERSION,
  CHUNK_CACHE_STORAGE_KEY,
  decodeCompactEpisodeEntry,
  encodeCompactEpisodeEntry,
} from '../storage/chunk-cache.js';

export const CHUNK_DB_NAME = 'lingsody_db';
export const CHUNK_DB_VERSION = 1;
export const CHUNK_STORE_NAME = 'chunk_episodes';
export const CHUNK_DB_MIGRATED_KEY = 'lp_chunk_db_migrated_v1';
export const CHUNK_DB_PRUNED_YT_ASR_KEY = 'lp_chunk_db_pruned_yt_asr_v1';

const OBSOLETE_YT_ASR_KEY_RE = /^v\d+\|youtube:[^|]+\|[^|]+-asr$/i;

/**
 * Matches obsolete v1.6.0 YouTube raw-ASR chunk keys (`v4|youtube:<id>|en-asr`, etc.).
 * Explicitly excludes unified `*-asr-sent`, manual tracks (`en`), and other OTT platforms.
 */
export function isObsoleteYouTubeAsrChunkKey(key) {
  return typeof key === 'string' && OBSOLETE_YT_ASR_KEY_RE.test(key.trim());
}

let _dbPromise = null;
let _migrationPromise = null;

function extractPlatformIdFromKey(key) {
  const parts = String(key || '').split('|');
  const epPart = parts[1] || '';
  const colonIdx = epPart.indexOf(':');
  if (colonIdx > 0) {
    return epPart.slice(0, colonIdx).toLowerCase();
  }
  return 'unknown';
}

function isValidCompactEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  return Boolean(
    (entry.c && typeof entry.c === 'object') ||
      Array.isArray(entry.e) ||
      (entry.cues && typeof entry.cues === 'object')
  );
}

function normalizeRecord(key, entry) {
  const safeKey = String(key || '').trim();
  if (!safeKey || !isValidCompactEntry(entry)) return null;
  const updatedAt = Number.isFinite(Number(entry.updatedAt))
    ? Number(entry.updatedAt)
    : Date.now();
  return {
    key: safeKey,
    platformId: extractPlatformIdFromKey(safeKey),
    updatedAt,
    entry: {
      updatedAt,
      c: entry.c && typeof entry.c === 'object' ? entry.c : {},
      e: Array.isArray(entry.e) ? entry.e : [],
    },
  };
}

/**
 * Pure helper: non-destructive cue-level merge of two compact episode entries.
 * Existing cues win on conflict; incoming new cues and empty cue IDs are added cleanly.
 */
export function mergeCompactEpisodeEntries(existingEntry, incomingEntry) {
  if (!existingEntry) {
    if (!incomingEntry) return null;
    const cues = decodeCompactEpisodeEntry(incomingEntry);
    const ts = Number.isFinite(Number(incomingEntry.updatedAt))
      ? Number(incomingEntry.updatedAt)
      : Date.now();
    return encodeCompactEpisodeEntry(cues, ts);
  }
  if (!incomingEntry) return existingEntry;

  const existingCues = decodeCompactEpisodeEntry(existingEntry);
  const incomingCues = decodeCompactEpisodeEntry(incomingEntry);
  const merged = { ...incomingCues, ...existingCues };
  const ts = Math.max(
    Number(existingEntry.updatedAt || 0),
    Number(incomingEntry.updatedAt || 0),
    Date.now()
  );
  return encodeCompactEpisodeEntry(merged, ts);
}

export function openChunkDb(idbFactory = null) {
  const factory = idbFactory || (typeof indexedDB !== 'undefined' ? indexedDB : null);
  if (!factory) {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }

  if (!idbFactory && _dbPromise) {
    return _dbPromise;
  }

  const p = new Promise((resolve, reject) => {
    let req;
    try {
      req = factory.open(CHUNK_DB_NAME, CHUNK_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CHUNK_STORE_NAME)) {
        const store = db.createObjectStore(CHUNK_STORE_NAME, { keyPath: 'key' });
        store.createIndex('by_platform', 'platformId', { unique: false });
        store.createIndex('by_updated_at', 'updatedAt', { unique: false });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore
        }
        if (!idbFactory) _dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      if (!idbFactory) _dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB.'));
    };
  });

  if (!idbFactory) {
    _dbPromise = p;
  }
  return p;
}

function idbReqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function txDonePromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Creates a backend-agnostic ChunkDb controller (works with real IndexedDB or an in-memory adapter for tests).
 */
export function createChunkDbController({
  openDb = () => openChunkDb(),
  storageArea = null,
  memoryMap = null,
} = {}) {
  const getStorageArea = () =>
    storageArea ||
    (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local
      ? chrome.storage.local
      : null);

  async function readAllRecordsRaw() {
    if (memoryMap) {
      return Array.from(memoryMap.values());
    }
    const db = await openDb();
    const tx = db.transaction(CHUNK_STORE_NAME, 'readonly');
    const store = tx.objectStore(CHUNK_STORE_NAME);
    const all = await idbReqToPromise(store.getAll());
    await txDonePromise(tx);
    return Array.isArray(all) ? all : [];
  }

  async function putRecordsBatch(records) {
    if (!Array.isArray(records) || records.length === 0) return 0;
    if (memoryMap) {
      for (const rec of records) {
        memoryMap.set(rec.key, rec);
      }
      return records.length;
    }
    const db = await openDb();
    const tx = db.transaction(CHUNK_STORE_NAME, 'readwrite');
    const store = tx.objectStore(CHUNK_STORE_NAME);
    for (const rec of records) {
      store.put(rec);
    }
    await txDonePromise(tx);
    return records.length;
  }

  async function deleteKeysBatch(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return 0;
    if (memoryMap) {
      let deleted = 0;
      for (const k of keys) {
        if (memoryMap.delete(k)) deleted += 1;
      }
      return deleted;
    }
    const db = await openDb();
    const tx = db.transaction(CHUNK_STORE_NAME, 'readwrite');
    const store = tx.objectStore(CHUNK_STORE_NAME);
    for (const k of keys) {
      store.delete(k);
    }
    await txDonePromise(tx);
    return keys.length;
  }

  async function clearAllRaw() {
    if (memoryMap) {
      memoryMap.clear();
      return true;
    }
    const db = await openDb();
    const tx = db.transaction(CHUNK_STORE_NAME, 'readwrite');
    const store = tx.objectStore(CHUNK_STORE_NAME);
    store.clear();
    await txDonePromise(tx);
    return true;
  }

  let localMigrationPromise = null;
  let ytAsrPrunePromise = null;

  /**
   * Idempotent one-time migration from legacy `lp_chunk_cache_v2` in chrome.storage.local
   * into IndexedDB `chunk_episodes`. Preserves original `lp_chunk_cache_v2` as safety backup
   * and commits `lp_chunk_db_migrated_v1` ONLY after all writes complete successfully.
   */
  async function ensureMigratedFromLocalStorage() {
    if (localMigrationPromise) return localMigrationPromise;

    const run = (async () => {
      const area = getStorageArea();
      if (!area || typeof area.get !== 'function') {
        return { ok: true, migrated: false, count: 0 };
      }

      const flagData = await area.get(CHUNK_DB_MIGRATED_KEY).catch(() => null);
      if (flagData && flagData[CHUNK_DB_MIGRATED_KEY]) {
        return { ok: true, migrated: false, alreadyMigrated: true, count: 0 };
      }

      const legacyData = await area.get(CHUNK_CACHE_STORAGE_KEY).catch(() => null);
      const rawMap = legacyData && legacyData[CHUNK_CACHE_STORAGE_KEY];

      let migratedCount = 0;
      if (rawMap && typeof rawMap === 'object' && Object.keys(rawMap).length > 0) {
        const existing = await readAllRecordsRaw();
        const existingByKey = new Map(existing.map((r) => [r.key, r]));
        const toWrite = [];

        for (const [key, entry] of Object.entries(rawMap)) {
          if (!key || isObsoleteYouTubeAsrChunkKey(key) || !isValidCompactEntry(entry)) continue;
          const prevRec = existingByKey.get(key);
          const mergedEntry = prevRec
            ? mergeCompactEpisodeEntries(prevRec.entry, entry)
            : encodeCompactEpisodeEntry(
                decodeCompactEpisodeEntry(entry),
                Number(entry.updatedAt) || Date.now()
              );
          const rec = normalizeRecord(key, mergedEntry);
          if (rec) {
            toWrite.push(rec);
          }
        }

        if (toWrite.length > 0) {
          await putRecordsBatch(toWrite);
          migratedCount = toWrite.length;
        }
      }

      // Commit flag ONLY after IndexedDB write transaction completes cleanly
      await area.set({ [CHUNK_DB_MIGRATED_KEY]: true });
      return { ok: true, migrated: migratedCount > 0, count: migratedCount };
    })();

    localMigrationPromise = run.finally(() => {
      localMigrationPromise = null;
    });
    return localMigrationPromise;
  }

  /**
   * Idempotent one-time cleanup removing obsolete v1.6.0 YouTube raw-ASR chunk entries
   * (`v4|youtube:<id>|*-asr`) while preserving `*-asr-sent`, manual `en`, Disney+, and Netflix.
   * Commits `lp_chunk_db_pruned_yt_asr_v1` ONLY after delete transaction succeeds.
   */
  async function pruneObsoleteYouTubeAsrEntries() {
    if (ytAsrPrunePromise) return ytAsrPrunePromise;

    const run = (async () => {
      const area = getStorageArea();
      if (!area || typeof area.get !== 'function' || typeof area.set !== 'function') {
        return { ok: true, pruned: false, count: 0 };
      }

      const flagData = await area.get(CHUNK_DB_PRUNED_YT_ASR_KEY).catch(() => null);
      if (flagData && flagData[CHUNK_DB_PRUNED_YT_ASR_KEY]) {
        return { ok: true, pruned: false, alreadyPruned: true, count: 0 };
      }

      const all = await readAllRecordsRaw();
      const toDelete = all
        .filter((r) => r && isObsoleteYouTubeAsrChunkKey(r.key))
        .map((r) => r.key);

      if (toDelete.length > 0) {
        await deleteKeysBatch(toDelete);
      }

      await area.set({ [CHUNK_DB_PRUNED_YT_ASR_KEY]: true });
      return { ok: true, pruned: toDelete.length > 0, count: toDelete.length };
    })();

    ytAsrPrunePromise = run.finally(() => {
      ytAsrPrunePromise = null;
    });
    return ytAsrPrunePromise;
  }

  async function ensureDbReady() {
    await ensureMigratedFromLocalStorage();
    await pruneObsoleteYouTubeAsrEntries();
  }

  /**
   * Load merged cues for an episode matching `v4|<ep>|*` (or exact key for YouTube ASR isolation).
   */
  async function loadEpisode(canonicalKey, epPrefix = '', { exactOnly = false } = {}) {
    await ensureDbReady().catch(() => {});
    const all = await readAllRecordsRaw();

    const matched = all
      .filter((r) => {
        if (!r || !r.key || !isValidCompactEntry(r.entry)) return false;
        if (exactOnly || !epPrefix) return r.key === canonicalKey;
        return r.key === canonicalKey || r.key.startsWith(epPrefix);
      })
      .sort((a, b) => {
        const diff = Number(a.updatedAt || 0) - Number(b.updatedAt || 0);
        if (diff !== 0) return diff;
        if (a.key === canonicalKey) return 1;
        if (b.key === canonicalKey) return -1;
        return 0;
      });

    const cues = {};
    const matchedKeys = [];
    for (const rec of matched) {
      matchedKeys.push(rec.key);
      Object.assign(cues, decodeCompactEpisodeEntry(rec.entry));
    }
    return { cues, matchedKeys };
  }

  /**
   * Save cues for a canonical key (merging with any existing cues for that key/episode).
   */
  async function saveEpisode(canonicalKey, cuesObj, epPrefix = '', { exactOnly = false } = {}) {
    await ensureDbReady().catch(() => {});
    if (!canonicalKey || !cuesObj || typeof cuesObj !== 'object') return false;

    const { cues: existingCues, matchedKeys } = await loadEpisode(canonicalKey, epPrefix, {
      exactOnly,
    });
    const mergedCues = { ...existingCues, ...cuesObj };
    if (Object.keys(mergedCues).length === 0) return false;

    const compact = encodeCompactEpisodeEntry(mergedCues, Date.now());
    const rec = normalizeRecord(canonicalKey, compact);
    if (!rec) return false;

    await putRecordsBatch([rec]);

    // Consolidate legacy keys under the same episode prefix when not in exactOnly mode
    if (!exactOnly && matchedKeys.length > 0) {
      const obsolete = matchedKeys.filter((k) => k !== canonicalKey);
      if (obsolete.length > 0) {
        await deleteKeysBatch(obsolete).catch(() => {});
      }
    }
    return true;
  }

  async function clearEpisode(epPrefix, exactKey = '') {
    await ensureDbReady().catch(() => {});
    const all = await readAllRecordsRaw();
    const toDelete = all
      .filter((r) => {
        if (!r || !r.key) return false;
        if (exactKey) return r.key === exactKey;
        return Boolean(epPrefix && r.key.startsWith(epPrefix));
      })
      .map((r) => r.key);
    if (toDelete.length > 0) {
      await deleteKeysBatch(toDelete);
    }
    return toDelete.length;
  }

  async function clearAll() {
    await ensureDbReady().catch(() => {});
    await clearAllRaw();
    // Also clear legacy key if present so reset is complete
    const area = getStorageArea();
    if (area && typeof area.remove === 'function') {
      await area.remove(CHUNK_CACHE_STORAGE_KEY).catch(() => {});
    }
    return true;
  }

  async function exportAllAsMap() {
    await ensureDbReady().catch(() => {});
    const all = await readAllRecordsRaw();
    const out = {};
    for (const rec of all) {
      if (rec && rec.key && isValidCompactEntry(rec.entry)) {
        out[rec.key] = rec.entry;
      }
    }
    return out;
  }

  /**
   * Non-destructive cue-level merge of an imported `{ [cacheKey]: compactEntry }` map into IndexedDB.
   */
  async function mergeImportedMap(incomingMap) {
    await ensureDbReady().catch(() => {});
    if (!incomingMap || typeof incomingMap !== 'object') {
      return { addedEpisodes: 0, mergedEpisodes: 0 };
    }

    const prefix = `v${CHUNK_CACHE_SCHEMA_VERSION}|`;
    const existing = await readAllRecordsRaw();
    const existingByKey = new Map(existing.map((r) => [r.key, r]));
    const toWrite = [];
    let addedEpisodes = 0;
    let mergedEpisodes = 0;

    for (const [key, rawEntry] of Object.entries(incomingMap)) {
      if (
        typeof key !== 'string' ||
        !key.startsWith(prefix) ||
        isObsoleteYouTubeAsrChunkKey(key) ||
        !isValidCompactEntry(rawEntry)
      ) {
        continue;
      }
      const prevRec = existingByKey.get(key);
      if (prevRec) {
        const beforeCues = decodeCompactEpisodeEntry(prevRec.entry);
        const incomingCues = decodeCompactEpisodeEntry(rawEntry);
        let hasNewCue = false;
        for (const cueId of Object.keys(incomingCues)) {
          if (!Object.prototype.hasOwnProperty.call(beforeCues, cueId)) {
            hasNewCue = true;
            break;
          }
        }
        if (!hasNewCue) continue;
        const mergedEntry = mergeCompactEpisodeEntries(prevRec.entry, rawEntry);
        const rec = normalizeRecord(key, mergedEntry);
        if (rec) {
          toWrite.push(rec);
          mergedEpisodes += 1;
        }
      } else {
        const normalizedEntry = encodeCompactEpisodeEntry(
          decodeCompactEpisodeEntry(rawEntry),
          Number(rawEntry.updatedAt) || Date.now()
        );
        const rec = normalizeRecord(key, normalizedEntry);
        if (rec) {
          toWrite.push(rec);
          addedEpisodes += 1;
        }
      }
    }

    if (toWrite.length > 0) {
      await putRecordsBatch(toWrite);
    }

    return { addedEpisodes, mergedEpisodes };
  }

  async function getStats() {
    await ensureDbReady().catch(() => {});
    const all = await readAllRecordsRaw();
    const byPlatform = { disney: 0, netflix: 0, youtube: 0, other: 0 };
    let total = 0;
    let totalCues = 0;
    for (const rec of all) {
      if (!rec || !rec.key) continue;
      total += 1;
      const cCount = rec.entry?.c && typeof rec.entry.c === 'object' ? Object.keys(rec.entry.c).length : 0;
      const eCount = Array.isArray(rec.entry?.e) ? rec.entry.e.length : 0;
      totalCues += cCount + eCount;
      const pid = rec.platformId || extractPlatformIdFromKey(rec.key);
      if (Object.prototype.hasOwnProperty.call(byPlatform, pid)) {
        byPlatform[pid] += 1;
      } else {
        byPlatform.other += 1;
      }
    }
    return { total, totalEpisodes: total, totalCues, byPlatform };
  }

  return {
    ensureMigratedFromLocalStorage,
    pruneObsoleteYouTubeAsrEntries,
    loadEpisode,
    saveEpisode,
    clearEpisode,
    clearAll,
    exportAllAsMap,
    mergeImportedMap,
    getStats,
  };
}

let _defaultController = null;

export function getChunkDb() {
  if (!_defaultController) {
    _defaultController = createChunkDbController();
  }
  return _defaultController;
}

export async function ensureChunkDbMigrated() {
  if (_migrationPromise) return _migrationPromise;
  _migrationPromise = (async () => {
    const db = getChunkDb();
    await db.ensureMigratedFromLocalStorage();
    return db.pruneObsoleteYouTubeAsrEntries();
  })().finally(() => {
    _migrationPromise = null;
  });
  return _migrationPromise;
}
