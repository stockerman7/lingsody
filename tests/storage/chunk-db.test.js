import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHUNK_DB_MIGRATED_KEY,
  createChunkDbController,
  mergeCompactEpisodeEntries,
} from '../../src/background/chunk-db.js';
import {
  CHUNK_CACHE_STORAGE_KEY,
  buildChunkCacheKey,
  encodeCompactEpisodeEntry,
} from '../../src/storage/chunk-cache.js';

function createMemoryStorage(initial = {}) {
  const store = { ...initial };
  return {
    store,
    async get(keys) {
      if (keys == null) return { ...store };
      if (typeof keys === 'string') {
        return keys in store ? { [keys]: store[keys] } : {};
      }
      const out = {};
      for (const k of Array.isArray(keys) ? keys : Object.keys(keys)) {
        if (k in store) out[k] = store[k];
      }
      return out;
    },
    async set(obj) {
      Object.assign(store, obj);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        delete store[k];
      }
    },
  };
}

test('chunk-db controller saves, loads, merges, and computes per-platform stats', async () => {
  const db = createChunkDbController({
    memoryMap: new Map(),
    storageArea: createMemoryStorage(),
  });

  const dKey = buildChunkCacheKey('disney:ep-1', 'en', 'disney');
  const nKey = buildChunkCacheKey('netflix:81234567', 'en', 'netflix');
  const yKey = buildChunkCacheKey('youtube:dQw4w9WgXcQ', 'en', 'youtube');

  await db.saveEpisode(
    dKey,
    {
      '1.0|3.0|figure it out': {
        source: 'ai',
        chunks: [{ surface: 'figure it out', meaningEn: 'understand', category: 'idiom_phrasal' }],
      },
    },
    'v4|disney:ep-1|'
  );
  await db.saveEpisode(
    nKey,
    {
      '2.0|4.0|hang in there': {
        source: 'ai',
        chunks: [{ surface: 'hang in there', meaningEn: 'persist', category: 'idiom_phrasal' }],
      },
    },
    'v4|netflix:81234567|'
  );
  await db.saveEpisode(
    yKey,
    {
      '5.0|7.0|give you up': {
        source: 'ai',
        chunks: [{ surface: 'give you up', meaningEn: 'abandon', category: 'idiom_phrasal' }],
      },
    },
    'v4|youtube:dQw4w9WgXcQ|',
    { exactOnly: true }
  );

  const loaded = await db.loadEpisode(dKey, 'v4|disney:ep-1|');
  assert.equal(Object.keys(loaded.cues).length, 1);
  assert.equal(loaded.cues['1.0|3.0|figure it out'].chunks[0].surface, 'figure it out');

  const stats = await db.getStats();
  assert.equal(stats.totalEpisodes, 3);
  assert.equal(stats.totalCues, 3);
  assert.equal(stats.byPlatform.disney, 1);
  assert.equal(stats.byPlatform.netflix, 1);
  assert.equal(stats.byPlatform.youtube, 1);
});

test('chunk-db separates YouTube manual (en) vs ASR (en-asr) tracks when exactOnly is true', async () => {
  const db = createChunkDbController({
    memoryMap: new Map(),
    storageArea: createMemoryStorage(),
  });

  const manualKey = buildChunkCacheKey('youtube:vid12345678', 'en', 'youtube');
  const asrKey = buildChunkCacheKey('youtube:vid12345678', 'en-asr', 'youtube');
  const epPrefix = 'v4|youtube:vid12345678|';

  await db.saveEpisode(
    manualKey,
    {
      '1.0|3.0|Manual cue': {
        source: 'ai',
        chunks: [{ surface: 'Manual', meaningEn: 'hand-written', category: 'advanced_vocab' }],
      },
    },
    epPrefix,
    { exactOnly: true }
  );
  await db.saveEpisode(
    asrKey,
    {
      '1.2|3.4|ASR cue': {
        source: 'ai',
        chunks: [{ surface: 'ASR', meaningEn: 'auto-generated', category: 'advanced_vocab' }],
      },
    },
    epPrefix,
    { exactOnly: true }
  );

  const manual = await db.loadEpisode(manualKey, epPrefix, { exactOnly: true });
  assert.deepEqual(Object.keys(manual.cues), ['1.0|3.0|Manual cue']);

  const asr = await db.loadEpisode(asrKey, epPrefix, { exactOnly: true });
  assert.deepEqual(Object.keys(asr.cues), ['1.2|3.4|ASR cue']);

  const missingKey = buildChunkCacheKey('youtube:vid12345678', 'ko', 'youtube');
  const missingTrack = await db.loadEpisode(missingKey, epPrefix, { exactOnly: true });
  assert.deepEqual(Object.keys(missingTrack.cues), []);
});

test('mergeCompactEpisodeEntries preserves existing cues and adds incoming new cues', () => {
  const existing = encodeCompactEpisodeEntry(
    {
      c1: {
        source: 'ai',
        chunks: [{ surface: 'break down', meaningEn: 'stop working', category: 'idiom_phrasal' }],
      },
    },
    1000
  );
  const incoming = encodeCompactEpisodeEntry(
    {
      c1: {
        source: 'ai',
        chunks: [{ surface: 'should not overwrite', meaningEn: 'ignored', category: 'spoken_expr' }],
      },
      c2: {
        source: 'ai',
        chunks: [{ surface: 'worth a shot', meaningEn: 'worth trying', category: 'idiom_phrasal' }],
      },
    },
    2000
  );

  const merged = mergeCompactEpisodeEntries(existing, incoming);
  assert.equal(Object.keys(merged.c).length, 2);
  assert.equal(merged.c.c1[0][0], 'break down');
  assert.equal(merged.c.c2[0][0], 'worth a shot');
});

test('ensureMigratedFromLocalStorage copies lp_chunk_cache_v2 once and preserves legacy storage key', async () => {
  const legacyKey = buildChunkCacheKey('disney:ep-legacy', 'en', 'disney');
  const storage = createMemoryStorage({
    [CHUNK_CACHE_STORAGE_KEY]: {
      [legacyKey]: encodeCompactEpisodeEntry(
        {
          '0.5|2.0|cut it out': {
            source: 'ai',
            chunks: [{ surface: 'cut it out', meaningEn: 'stop doing that', category: 'spoken_expr' }],
          },
        },
        1700000000000
      ),
    },
  });
  const db = createChunkDbController({
    memoryMap: new Map(),
    storageArea: storage,
  });

  const first = await db.ensureMigratedFromLocalStorage();
  assert.equal(first.migrated, true);
  assert.equal(first.count, 1);
  assert.equal(storage.store[CHUNK_DB_MIGRATED_KEY], true);
  // Original lp_chunk_cache_v2 is kept intact as a safe fallback
  assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][legacyKey]);

  const loaded = await db.loadEpisode(legacyKey, 'v4|disney:ep-legacy|');
  assert.equal(loaded.cues['0.5|2.0|cut it out'].chunks[0].surface, 'cut it out');

  // Second run is a no-op
  const second = await db.ensureMigratedFromLocalStorage();
  assert.equal(second.alreadyMigrated, true);
  assert.equal(second.count, 0);
});

test('ensureMigratedFromLocalStorage does NOT commit migration flag if DB write fails', async () => {
  const legacyKey = buildChunkCacheKey('netflix:12345', 'en', 'netflix');
  const storage = createMemoryStorage({
    [CHUNK_CACHE_STORAGE_KEY]: {
      [legacyKey]: encodeCompactEpisodeEntry(
        {
          '1.0|2.0|no way': {
            source: 'ai',
            chunks: [{ surface: 'no way', meaningEn: 'impossible', category: 'spoken_expr' }],
          },
        },
        1700000000000
      ),
    },
  });

  const db = createChunkDbController({
    storageArea: storage,
    openDb: async () => {
      throw new Error('QuotaExceededError');
    },
  });

  await assert.rejects(() => db.ensureMigratedFromLocalStorage(), /QuotaExceededError/);
  assert.equal(storage.store[CHUNK_DB_MIGRATED_KEY], undefined);
});
