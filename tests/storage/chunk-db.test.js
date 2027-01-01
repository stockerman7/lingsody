import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHUNK_DB_MIGRATED_KEY,
  CHUNK_DB_PRUNED_YT_ASR_KEY,
  createChunkDbController,
  isObsoleteYouTubeAsrChunkKey,
  mergeCompactEpisodeEntries,
} from '../../src/background/chunk-db.js';
import {
  CHUNK_CACHE_STORAGE_KEY,
  buildChunkCacheKey,
  clearEpisodeChunkCache,
  encodeCompactEpisodeEntry,
} from '../../src/storage/chunk-cache.js';
import {
  SETTINGS_STORAGE_KEY,
  sanitizeSettingsV2,
} from '../../src/storage/settings.js';
import { BOOKMARKS_STORAGE_KEY } from '../../src/storage/bookmarks.js';
import { AI_SYNC_CACHE_STORAGE_KEY } from '../../src/storage/ai-sync-cache.js';
import { buildBackupPayload, validateBackupPayload } from '../../src/storage/backup.js';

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

test('chunk-db clearEpisode deletes only exactKey when provided, preserving other YouTube modes', async () => {
  const db = createChunkDbController({
    memoryMap: new Map(),
    storageArea: createMemoryStorage(),
  });

  const epPrefix = 'v4|youtube:vidABC12345|';
  const manualKey = buildChunkCacheKey('youtube:vidABC12345', 'en', 'youtube');
  const asrKey = buildChunkCacheKey('youtube:vidABC12345', 'en-asr', 'youtube');
  const sentKey = buildChunkCacheKey('youtube:vidABC12345', 'en-asr-sent', 'youtube');

  for (const [k, surface] of [
    [manualKey, 'manual chunk'],
    [asrKey, 'asr chunk'],
    [sentKey, 'sentence chunk'],
  ]) {
    await db.saveEpisode(
      k,
      {
        [`1.0|2.0|${surface}`]: {
          source: 'ai',
          chunks: [{ surface, meaningEn: 'test', category: 'idiom_phrasal' }],
        },
      },
      epPrefix,
      { exactOnly: true }
    );
  }

  // Delete ONLY en-asr-sent
  const deletedSent = await db.clearEpisode(epPrefix, sentKey);
  assert.equal(deletedSent, 1);

  assert.equal(
    Object.keys((await db.loadEpisode(manualKey, epPrefix, { exactOnly: true })).cues).length,
    1
  );
  assert.equal(
    Object.keys((await db.loadEpisode(asrKey, epPrefix, { exactOnly: true })).cues).length,
    1
  );
  assert.equal(
    Object.keys((await db.loadEpisode(sentKey, epPrefix, { exactOnly: true })).cues).length,
    0
  );

  // Empty exactKey clears all remaining tracks for the episode prefix
  const deletedRest = await db.clearEpisode(epPrefix, '');
  assert.equal(deletedRest, 2);
  assert.equal((await db.getStats()).totalEpisodes, 0);
});

test('clearEpisodeChunkCache fallback isolates YouTube trackKey while clearing full Disney+/Netflix episodes', async () => {
  const prevChrome = globalThis.chrome;
  const manualKey = buildChunkCacheKey('youtube:ytModeTest1', 'en', 'youtube');
  const asrKey = buildChunkCacheKey('youtube:ytModeTest1', 'en-asr', 'youtube');
  const sentKey = buildChunkCacheKey('youtube:ytModeTest1', 'en-asr-sent', 'youtube');
  const disneyKey = buildChunkCacheKey('disney:ep-disney-1', 'en', 'disney');
  const storage = createMemoryStorage({
    lp_schema_version: 2,
    [CHUNK_CACHE_STORAGE_KEY]: {
      [manualKey]: encodeCompactEpisodeEntry({ c1: { source: 'ai', chunks: [{ surface: 'm', meaningEn: 'm' }] } }, 1),
      [asrKey]: encodeCompactEpisodeEntry({ c2: { source: 'ai', chunks: [{ surface: 'a', meaningEn: 'a' }] } }, 2),
      [sentKey]: encodeCompactEpisodeEntry({ c3: { source: 'ai', chunks: [{ surface: 's', meaningEn: 's' }] } }, 3),
      [disneyKey]: encodeCompactEpisodeEntry({ c4: { source: 'ai', chunks: [{ surface: 'd', meaningEn: 'd' }] } }, 4),
    },
  });

  globalThis.chrome = { storage: { local: storage } };
  try {
    await clearEpisodeChunkCache('youtube:ytModeTest1', 'youtube', 'en-asr-sent');
    assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][manualKey]);
    assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][asrKey]);
    assert.equal(storage.store[CHUNK_CACHE_STORAGE_KEY][sentKey], undefined);

    await clearEpisodeChunkCache('disney:ep-disney-1', 'disney', 'en');
    assert.equal(storage.store[CHUNK_CACHE_STORAGE_KEY][disneyKey], undefined);
    assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][manualKey]);
    assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][asrKey]);
  } finally {
    if (prevChrome === undefined) {
      delete globalThis.chrome;
    } else {
      globalThis.chrome = prevChrome;
    }
  }
});

test('v1.5.2 -> v1.6.0 upgrade preserves all settings, API keys, bookmarks, AI sync & migrates chunk cache losslessly', async () => {
  const v152Settings = {
    schemaVersion: 2,
    shared: {
      listTextSize: 2,
      aiSync: {
        provider: 'groq',
        apiKey: 'gsk_sync_secret_123',
        model: 'whisper-large-v3-turbo',
        modelExplicitlyChosen: true,
        providerConfigs: {
          gemini: { apiKey: 'AIza_sync_gemini_456', model: 'gemini-3.5-transcribe' },
          openai: { apiKey: '', model: 'whisper-1' },
          groq: { apiKey: 'gsk_sync_secret_123', model: 'whisper-large-v3-turbo' },
        },
      },
      chunkApi: {
        provider: 'openrouter',
        apiKey: 'sk-or-chunk-secret-789',
        model: 'deepseek/deepseek-chat-v3',
        searchTabMode: 'new',
        providerConfigs: {
          gemini: { apiKey: 'AIza_chunk_gemini_111', model: 'gemini-3.5-flash-lite' },
          openai: { apiKey: '', model: 'gpt-4.1-nano' },
          anthropic: { apiKey: '', model: 'claude-haiku-4-5' },
          openrouter: { apiKey: 'sk-or-chunk-secret-789', model: 'deepseek/deepseek-chat-v3' },
        },
      },
      primaryStyle: { scale: 1.25, color: '#fff0aa', weightLevel: 4, shadowLevel: 3, bgOpacity: 40, lineWrap: 'single' },
      secondaryStyle: { scale: 0.9, color: '#dddddd', weightLevel: 2, shadowLevel: 1, bgOpacity: 20, lineWrap: 'multi' },
      hotkeys: { chunkToggle: { code: 'KeyC', enabled: true } },
    },
    platforms: {
      disney: {
        enabled: true,
        showSecondaryInList: false,
        chunkEnabled: true,
        autoPreprocess: true,
        promptOnCachedEpisode: false,
        primary: { language: 'en', hidden: false, verticalPos: 15 },
        secondary: { language: 'ko', hidden: false, verticalPos: 7 },
      },
      netflix: {
        enabled: false,
        showSecondaryInList: true,
        chunkEnabled: false,
        autoPreprocess: false,
        promptOnCachedEpisode: true,
        primary: { language: 'en', hidden: true, verticalPos: 18 },
        secondary: { language: 'ko', hidden: false, verticalPos: 8 },
      },
    },
  };

  const disneyKey = buildChunkCacheKey('disney:b9e8639c-a245-4c52-be53-c99e38d65318', 'en', 'disney');
  const netflixKey = buildChunkCacheKey('netflix:81234567', 'en', 'netflix');
  const legacyChunkMap = {
    [disneyKey]: encodeCompactEpisodeEntry(
      { '1.0|3.0|hang in there': { source: 'ai', chunks: [{ surface: 'hang in there', meaningEn: 'persist', category: 'idiom_phrasal' }] } },
      1700000001000
    ),
    [netflixKey]: {
      updatedAt: 1700000002000,
      cues: {
        '2.0|4.0|break a leg': {
          source: 'ai',
          chunks: [{ surface: 'break a leg', baseForm: 'break a leg', meaningEn: 'good luck', category: 'idiom_phrasal' }],
        },
      },
    },
  };
  const bookmarks = { 'disney:b9e8639c-a245-4c52-be53-c99e38d65318': { keys: ['bm1'], updatedAt: 100 } };
  const aiSyncCache = { 'netflix:81234567': { startOffset: 0.25, endOffset: 0.25, updatedAt: 200 } };

  const storage = createMemoryStorage({
    lp_schema_version: 2,
    [SETTINGS_STORAGE_KEY]: v152Settings,
    [CHUNK_CACHE_STORAGE_KEY]: legacyChunkMap,
    [BOOKMARKS_STORAGE_KEY]: bookmarks,
    [AI_SYNC_CACHE_STORAGE_KEY]: aiSyncCache,
  });

  // 1) Settings survive v1.6.0 sanitization 100% intact (API keys, custom models, per-platform flags)
  const sanitized = sanitizeSettingsV2(storage.store[SETTINGS_STORAGE_KEY]);
  assert.equal(sanitized.shared.aiSync.provider, 'groq');
  assert.equal(sanitized.shared.aiSync.apiKey, 'gsk_sync_secret_123');
  assert.equal(sanitized.shared.aiSync.providerConfigs.gemini.apiKey, 'AIza_sync_gemini_456');
  assert.equal(sanitized.shared.chunkApi.provider, 'openrouter');
  assert.equal(sanitized.shared.chunkApi.model, 'deepseek/deepseek-chat-v3');
  assert.equal(sanitized.shared.chunkApi.apiKey, 'sk-or-chunk-secret-789');
  assert.equal(sanitized.shared.chunkApi.searchTabMode, 'new');
  assert.equal(sanitized.shared.listTextSize, 2);
  assert.equal(sanitized.platforms.disney.promptOnCachedEpisode, false);
  assert.equal(sanitized.platforms.disney.showSecondaryInList, false);
  assert.equal(sanitized.platforms.netflix.enabled, false);
  assert.equal(sanitized.platforms.netflix.promptOnCachedEpisode, true);
  assert.equal(sanitized.platforms.netflix.autoPreprocess, false);
  assert.equal(sanitized.platforms.netflix.primary.hidden, true);
  assert.equal(sanitized.platforms.youtube, undefined);

  // 2) Chunk cache migrates both compact & legacy verbose entries once into IndexedDB, keeping backup key
  const db = createChunkDbController({ memoryMap: new Map(), storageArea: storage });
  const mig = await db.ensureMigratedFromLocalStorage();
  assert.equal(mig.migrated, true);
  assert.equal(mig.count, 2);
  assert.equal(storage.store[CHUNK_DB_MIGRATED_KEY], true);
  assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][disneyKey]);
  assert.ok(storage.store[CHUNK_CACHE_STORAGE_KEY][netflixKey]);

  const dLoaded = await db.loadEpisode(disneyKey, 'v4|disney:b9e8639c-a245-4c52-be53-c99e38d65318|');
  const nLoaded = await db.loadEpisode(netflixKey, 'v4|netflix:81234567|');
  assert.equal(dLoaded.cues['1.0|3.0|hang in there'].chunks[0].surface, 'hang in there');
  assert.equal(nLoaded.cues['2.0|4.0|break a leg'].chunks[0].surface, 'break a leg');

  // 3) Exported backup carries migrated chunks + provider/model metadata while stripping every API key
  const exportedChunks = await db.exportAllAsMap();
  const payload = buildBackupPayload({
    appVersion: '1.6.0',
    settingsV2: sanitized,
    bookmarks: storage.store[BOOKMARKS_STORAGE_KEY],
    aiSyncCache: storage.store[AI_SYNC_CACHE_STORAGE_KEY],
    chunkCache: exportedChunks,
  });
  assert.equal(validateBackupPayload(payload).ok, true);
  assert.equal(Object.keys(payload.data.chunkCache).length, 2);
  assert.equal(payload.data.settings.shared.aiSync.provider, 'groq');
  assert.equal(payload.data.settings.shared.chunkApi.model, 'deepseek/deepseek-chat-v3');
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('gsk_sync_secret_123'), false);
  assert.equal(serialized.includes('AIza_sync_gemini_456'), false);
  assert.equal(serialized.includes('sk-or-chunk-secret-789'), false);
  assert.equal(serialized.includes('AIza_chunk_gemini_111'), false);
});

test('isObsoleteYouTubeAsrChunkKey matches only YouTube raw *-asr keys and excludes en-asr-sent/manual/other OTTs', () => {
  assert.equal(isObsoleteYouTubeAsrChunkKey('v4|youtube:vid12345678|en-asr'), true);
  assert.equal(isObsoleteYouTubeAsrChunkKey('v4|youtube:vid12345678|en-us-asr'), true);
  assert.equal(isObsoleteYouTubeAsrChunkKey('v4|youtube:vid12345678|en-asr-sent'), false);
  assert.equal(isObsoleteYouTubeAsrChunkKey('v4|youtube:vid12345678|en'), false);
  assert.equal(isObsoleteYouTubeAsrChunkKey('v4|disney:ep-1|en-asr'), false);
  assert.equal(isObsoleteYouTubeAsrChunkKey('v4|netflix:812345|en'), false);
  assert.equal(isObsoleteYouTubeAsrChunkKey(''), false);
});

test('pruneObsoleteYouTubeAsrEntries removes v1.6.0 YouTube *-asr keys once while preserving en-asr-sent, manual en, Disney+, and Netflix', async () => {
  const storage = createMemoryStorage();
  const memoryMap = new Map();
  const db = createChunkDbController({ memoryMap, storageArea: storage });

  const ytAsrKey = buildChunkCacheKey('youtube:vidPrune1', 'en-asr', 'youtube');
  const ytUsAsrKey = buildChunkCacheKey('youtube:vidPrune2', 'en-us-asr', 'youtube');
  const ytSentKey = buildChunkCacheKey('youtube:vidPrune1', 'en-asr-sent', 'youtube');
  const ytManualKey = buildChunkCacheKey('youtube:vidPrune3', 'en', 'youtube');
  const disneyKey = buildChunkCacheKey('disney:ep-keep', 'en', 'disney');
  const netflixKey = buildChunkCacheKey('netflix:81234567', 'en', 'netflix');

  const sampleEntry = (surface) =>
    encodeCompactEpisodeEntry(
      { [`1.0|2.0|${surface}`]: { source: 'ai', chunks: [{ surface, meaningEn: 'm', category: 'idiom_phrasal' }] } },
      1700000000000
    );

  // Seed directly into memoryMap (simulating pre-existing v1.6.0 IndexedDB state before upgrade)
  for (const [key, label] of [
    [ytAsrKey, 'raw asr'],
    [ytUsAsrKey, 'raw us asr'],
    [ytSentKey, 'sent reflow'],
    [ytManualKey, 'manual yt'],
    [disneyKey, 'disney keep'],
    [netflixKey, 'netflix keep'],
  ]) {
    memoryMap.set(key, {
      key,
      platformId: key.split('|')[1].split(':')[0],
      updatedAt: 1700000000000,
      entry: sampleEntry(label),
    });
  }

  const first = await db.pruneObsoleteYouTubeAsrEntries();
  assert.equal(first.pruned, true);
  assert.equal(first.count, 2);
  assert.equal(storage.store[CHUNK_DB_PRUNED_YT_ASR_KEY], true);

  // Obsolete raw *-asr keys deleted; everything else untouched
  assert.equal(memoryMap.has(ytAsrKey), false);
  assert.equal(memoryMap.has(ytUsAsrKey), false);
  assert.equal(memoryMap.has(ytSentKey), true);
  assert.equal(memoryMap.has(ytManualKey), true);
  assert.equal(memoryMap.has(disneyKey), true);
  assert.equal(memoryMap.has(netflixKey), true);

  // Subsequent run is an idempotent no-op
  const second = await db.pruneObsoleteYouTubeAsrEntries();
  assert.equal(second.alreadyPruned, true);
  assert.equal(second.count, 0);
});

test('pruneObsoleteYouTubeAsrEntries does NOT commit prune flag when DB read/delete fails', async () => {
  const storage = createMemoryStorage();
  const db = createChunkDbController({
    storageArea: storage,
    openDb: async () => {
      throw new Error('IndexedDB unavailable');
    },
  });

  await assert.rejects(() => db.pruneObsoleteYouTubeAsrEntries(), /IndexedDB unavailable/);
  assert.equal(storage.store[CHUNK_DB_PRUNED_YT_ASR_KEY], undefined);
});
