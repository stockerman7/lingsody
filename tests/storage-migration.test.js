import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AI_SYNC_CACHE_STORAGE_KEY,
  extractEpisodeKey,
  loadEpisodeAiSync,
  removeEpisodeAiSync,
  saveEpisodeAiSync,
  trimAiSyncCache,
} from '../src/storage/ai-sync-cache.js';
import {
  BOOKMARKS_STORAGE_KEY,
  loadEpisodeBookmarks,
  saveEpisodeBookmarks,
} from '../src/storage/bookmarks.js';
import {
  CHUNK_CACHE_STORAGE_KEY,
  MAX_CACHED_CHUNK_EPISODES,
  MAX_CHUNK_CACHE_BYTES,
  MIN_PLATFORM_BYTES,
  MIN_PLATFORM_EPISODES,
  buildChunkCacheKey,
  clearEpisodeChunkCache,
  decodeCompactEpisodeEntry,
  encodeCompactEpisodeEntry,
  estimateChunkCacheBytes,
  loadEpisodeChunkCache,
  saveEpisodeChunkCache,
  trimChunkCacheStore,
} from '../src/storage/chunk-cache.js';
import {
  CURRENT_SCHEMA_VERSION,
  SCHEMA_VERSION_KEY,
  V1_KEYS,
  V2_KEYS,
  ensureStorageMigrated,
  migrateV1ToV2,
} from '../src/storage/migrate.js';

function createMemoryStorageArea(initial = {}) {
  const store = structuredClone(initial);
  let setCalls = 0;
  let failOnceOnV2Write = false;
  return {
    store,
    get setCalls() {
      return setCalls;
    },
    setFailNextV2Write(flag) {
      failOnceOnV2Write = flag;
    },
    async get(keys) {
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) {
          if (Object.prototype.hasOwnProperty.call(store, k)) {
            out[k] = structuredClone(store[k]);
          }
        }
        return out;
      }
      if (typeof keys === 'string') {
        return Object.prototype.hasOwnProperty.call(store, keys)
          ? { [keys]: structuredClone(store[keys]) }
          : {};
      }
      return structuredClone(store);
    },
    async set(obj) {
      setCalls += 1;
      if (failOnceOnV2Write && Object.keys(obj).some((k) => k.startsWith('lp_') && k !== SCHEMA_VERSION_KEY)) {
        failOnceOnV2Write = false;
        throw new Error('QUOTA_BYTES exceeded');
      }
      for (const [k, v] of Object.entries(obj)) {
        store[k] = structuredClone(v);
      }
    },
    async remove(key) {
      delete store[key];
    },
  };
}

function makeLargeEpisodeEntry(updatedAt, targetBytesApprox = 45_000) {
  const cues = {};
  const pad = 'x'.repeat(180);
  const count = Math.max(1, Math.floor(targetBytesApprox / 260));
  for (let i = 0; i < count; i++) {
    cues[`cue${i}`] = {
      source: 'ai',
      chunks: [
        {
          surface: `phrase ${i}`,
          baseForm: `base ${i}`,
          meaningEn: `meaning ${i} ${pad}`,
          subChunks: ['sub'],
          category: 'idiom_phrasal',
          source: 'ai',
        },
      ],
    };
  }
  return encodeCompactEpisodeEntry(cues, updatedAt);
}

test('Cross-platform namespace isolation across lp_bookmarks_v2, lp_ai_sync_cache_v2, and lp_chunk_cache_v2', async () => {
  const prevChrome = globalThis.chrome;
  const area = createMemoryStorageArea({ [SCHEMA_VERSION_KEY]: 2 });
  globalThis.chrome = { storage: { local: area } };

  try {
    const dPath = '/ko-kr/play/b9e8639c-a245-4c52-be53-c99e38d65318';
    const nPath = '/watch/81234567';

    assert.equal(extractEpisodeKey(dPath), 'disney:b9e8639c-a245-4c52-be53-c99e38d65318');
    assert.equal(extractEpisodeKey(nPath), 'netflix:81234567');

    // Bookmarks isolated
    await saveEpisodeBookmarks(dPath, ['bk1'], 'disney');
    await saveEpisodeBookmarks(nPath, ['bk2'], 'netflix');
    assert.ok(area.store[BOOKMARKS_STORAGE_KEY]['disney:b9e8639c-a245-4c52-be53-c99e38d65318']);
    assert.ok(area.store[BOOKMARKS_STORAGE_KEY]['netflix:81234567']);
    assert.deepEqual(Array.from(await loadEpisodeBookmarks(dPath, 'disney')), ['bk1']);
    assert.deepEqual(Array.from(await loadEpisodeBookmarks(nPath, 'netflix')), ['bk2']);

    // AI Sync cache isolated
    await saveEpisodeAiSync(dPath, { startOffset: 0.45, endOffset: 0.45, matchedCount: 5, model: 'm1' }, 'disney');
    await saveEpisodeAiSync(nPath, { startOffset: -0.25, endOffset: -0.25, matchedCount: 4, model: 'm1' }, 'netflix');
    assert.ok(area.store[AI_SYNC_CACHE_STORAGE_KEY]['disney:b9e8639c-a245-4c52-be53-c99e38d65318']);
    assert.ok(area.store[AI_SYNC_CACHE_STORAGE_KEY]['netflix:81234567']);
    assert.equal((await loadEpisodeAiSync(dPath, 'disney')).startOffset, 0.45);
    assert.equal((await loadEpisodeAiSync(nPath, 'netflix')).startOffset, -0.25);
    await removeEpisodeAiSync(dPath, 'disney');
    assert.equal(await loadEpisodeAiSync(dPath, 'disney'), null);
    assert.equal((await loadEpisodeAiSync(nPath, 'netflix')).startOffset, -0.25);

    // Chunk cache isolated & model-independent canonical keys
    const dKey = buildChunkCacheKey(dPath, 'en', 'disney');
    const nKey = buildChunkCacheKey(nPath, 'en', 'netflix');
    assert.equal(dKey, 'v4|disney:b9e8639c-a245-4c52-be53-c99e38d65318|en');
    assert.equal(nKey, 'v4|netflix:81234567|en');

    await saveEpisodeChunkCache(
      dPath,
      'en',
      new Map([['c1', { source: 'ai', chunks: [{ surface: 'worth a shot', baseForm: 'worth a shot', meaningEn: 'try it', category: 'idiom_phrasal', source: 'ai' }] }]]),
      'disney'
    );
    await saveEpisodeChunkCache(
      nPath,
      'en',
      new Map([['c1', { source: 'ai', chunks: [{ surface: 'figure out', baseForm: 'figure out', meaningEn: 'solve', category: 'spoken_expr', source: 'user' }] }]]),
      'netflix'
    );
    assert.ok(area.store[CHUNK_CACHE_STORAGE_KEY][dKey]);
    assert.ok(area.store[CHUNK_CACHE_STORAGE_KEY][nKey]);

    const loadedD = await loadEpisodeChunkCache(dPath, 'en', 'disney');
    const loadedN = await loadEpisodeChunkCache(nPath, 'en', 'netflix');
    assert.equal(loadedD.get('c1').chunks[0].surface, 'worth a shot');
    assert.equal(loadedN.get('c1').chunks[0].surface, 'figure out');
    assert.equal(loadedN.get('c1').chunks[0].source, 'user');
    assert.equal(loadedN.get('c1').chunks[0].category, 'spoken_expr');

    // Clear only Disney episode -> Netflix untouched
    await clearEpisodeChunkCache(dPath, 'disney');
    assert.equal((await loadEpisodeChunkCache(dPath, 'en', 'disney')).size, 0);
    assert.equal((await loadEpisodeChunkCache(nPath, 'en', 'netflix')).size, 1);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('trimAiSyncCache applies fair per-platform LRU cap so flooding Netflix never evicts Disney+', () => {
  const raw = {
    'disney:d1': { startOffset: 0.1, endOffset: 0.1, updatedAt: 10 },
    'disney:d2': { startOffset: 0.2, endOffset: 0.2, updatedAt: 20 },
    'netflix:10001': { startOffset: 0.3, endOffset: 0.3, updatedAt: 1000 },
    'netflix:10002': { startOffset: 0.4, endOffset: 0.4, updatedAt: 2000 },
    'netflix:10003': { startOffset: 0.5, endOffset: 0.5, updatedAt: 3000 },
  };
  const trimmed = trimAiSyncCache(raw, 2);
  assert.ok(trimmed['disney:d1']);
  assert.ok(trimmed['disney:d2']);
  assert.equal(trimmed['netflix:10001'], undefined);
  assert.ok(trimmed['netflix:10002']);
  assert.ok(trimmed['netflix:10003']);
});

test('Fair-Share Quota (Netflix flood): flooding Netflix past 7.5MB/200ep strictly preserves Disney+ 3.0MB/80ep bucket', () => {
  assert.equal(MAX_CACHED_CHUNK_EPISODES, 200);
  assert.equal(MAX_CHUNK_CACHE_BYTES, Math.floor(7.5 * 1024 * 1024));
  assert.equal(MIN_PLATFORM_EPISODES, 80);
  assert.equal(MIN_PLATFORM_BYTES, Math.floor(3.0 * 1024 * 1024));

  // Build 80 older Disney+ episodes (~36KB each ≈ 2.88MB <= 3.0MB guaranteed floor)
  // plus 220 much newer Netflix episodes (~36KB each ≈ 7.92MB > 7.5MB global cap)
  const store = {};
  const sharedPayload = makeLargeEpisodeEntry(1, 35_000);
  for (let i = 0; i < 80; i++) {
    store[`v4|disney:ep-d-${String(i).padStart(3, '0')}|en`] = {
      ...sharedPayload,
      updatedAt: 1000 + i,
    };
  }
  for (let i = 0; i < 220; i++) {
    store[`v4|netflix:${80000000 + i}|en`] = {
      ...sharedPayload,
      updatedAt: 900_000 + i, // All Netflix entries are dramatically newer than Disney+
    };
  }

  const trimmed = trimChunkCacheStore(store);
  const keptKeys = Object.keys(trimmed);
  const keptDisney = keptKeys.filter((k) => k.startsWith('v4|disney:'));
  const keptNetflix = keptKeys.filter((k) => k.startsWith('v4|netflix:'));
  const totalBytes = estimateChunkCacheBytes(trimmed);

  assert.ok(keptKeys.length <= MAX_CACHED_CHUNK_EPISODES, `Exceeded 200 ep cap: ${keptKeys.length}`);
  assert.ok(totalBytes <= MAX_CHUNK_CACHE_BYTES, `Exceeded 7.5MB cap: ${totalBytes}`);
  assert.equal(
    keptDisney.length,
    80,
    `Disney+ must keep its full 80-episode / 3.0MB fair-share floor despite Netflix flood (got ${keptDisney.length})`
  );
  assert.ok(keptNetflix.length >= 80 && keptNetflix.length <= 120);
});

test('Fair-Share Quota (Disney+ flood): flooding Disney+ past 7.5MB/200ep strictly preserves Netflix 3.0MB/80ep bucket', () => {
  const store = {};
  const sharedPayload = makeLargeEpisodeEntry(1, 35_000);
  for (let i = 0; i < 80; i++) {
    store[`v4|netflix:${90000000 + i}|en`] = {
      ...sharedPayload,
      updatedAt: 500 + i,
    };
  }
  for (let i = 0; i < 220; i++) {
    store[`v4|disney:ep-flood-${String(i).padStart(3, '0')}|en`] = {
      ...sharedPayload,
      updatedAt: 800_000 + i,
    };
  }

  const trimmed = trimChunkCacheStore(store);
  const keptKeys = Object.keys(trimmed);
  const keptNetflix = keptKeys.filter((k) => k.startsWith('v4|netflix:'));
  const totalBytes = estimateChunkCacheBytes(trimmed);

  assert.ok(keptKeys.length <= MAX_CACHED_CHUNK_EPISODES);
  assert.ok(totalBytes <= MAX_CHUNK_CACHE_BYTES);
  assert.equal(
    keptNetflix.length,
    80,
    `Netflix must keep its full 80-episode / 3.0MB fair-share floor despite Disney+ flood (got ${keptNetflix.length})`
  );
});

test('encodeCompactEpisodeEntry and decodeCompactEpisodeEntry preserve categories, subChunks, empty cues, and user source', () => {
  const encoded = encodeCompactEpisodeEntry(
    {
      cueA: {
        source: 'ai',
        chunks: [
          {
            surface: 'took off',
            baseForm: 'take off',
            meaningEn: 'leave suddenly',
            subChunks: ['take'],
            category: 'idiom_phrasal',
            source: 'ai',
          },
          {
            surface: 'chandelier',
            baseForm: 'chandelier',
            meaningEn: 'hanging light',
            subChunks: [],
            category: 'advanced_vocab',
            source: 'user',
          },
        ],
      },
      cueEmpty: { source: 'ai', chunks: [] },
    },
    123456
  );

  assert.deepEqual(encoded.e, ['cueEmpty']);
  const decoded = decodeCompactEpisodeEntry(encoded);
  assert.deepEqual(decoded.cueEmpty, { source: 'ai', chunks: [] });
  assert.equal(decoded.cueA.chunks[0].baseForm, 'take off');
  assert.deepEqual(decoded.cueA.chunks[0].subChunks, ['take']);
  assert.equal(decoded.cueA.chunks[1].baseForm, 'chandelier');
  assert.equal(decoded.cueA.chunks[1].category, 'advanced_vocab');
  assert.equal(decoded.cueA.chunks[1].source, 'user');
});

test('migrateV1ToV2 converts UUID -> disney:<uuid> and digits -> netflix:<digits>, splits settings, and preserves dlp_*_v1 backups', async () => {
  const uuid = 'b9e8639c-a245-4c52-be53-c99e38d65318';
  const netflixId = '81234567';
  const initialV1 = {
    [V1_KEYS.SETTINGS]: {
      enabled: true,
      chunkEnabled: true,
      primary: { language: 'en', hidden: false, verticalPos: 12, scale: 1.2, color: '#ffffff' },
      secondary: { language: 'ko', hidden: false, verticalPos: 24, scale: 0.85, color: '#cccccc' },
      rhythm: { enabled: true, mode: 'always' },
    },
    [V1_KEYS.BOOKMARKS]: {
      [uuid]: { keys: ['d-bk1'], updatedAt: 100 },
      [netflixId]: { keys: ['n-bk1'], updatedAt: 200 },
    },
    [V1_KEYS.AI_SYNC_CACHE]: {
      [uuid]: { startOffset: 0.3, endOffset: 0.3, matchedCount: 3, updatedAt: 100 },
      [netflixId]: { startOffset: -0.2, endOffset: -0.2, matchedCount: 4, updatedAt: 200 },
    },
    [V1_KEYS.CHUNK_CACHE]: {
      [`v4|${uuid}|en`]: { updatedAt: 100, c: { c1: [['worth a shot', '', 'try it']] }, e: [] },
      [`v4|${netflixId}|en`]: { updatedAt: 200, c: { c2: [['figure out', '', 'solve']] }, e: [] },
    },
  };

  const area = createMemoryStorageArea(initialV1);
  const res = await migrateV1ToV2(area);

  assert.equal(res.migrated, true);
  assert.equal(res.alreadyMigrated, false);
  assert.equal(res.version, CURRENT_SCHEMA_VERSION);
  assert.equal(area.store[SCHEMA_VERSION_KEY], 2);

  // Settings split into shared + per-platform buckets
  const s2 = area.store[V2_KEYS.SETTINGS];
  assert.equal(s2.schemaVersion, 2);
  assert.equal('enabled' in s2.shared, false);
  assert.equal(s2.shared.primaryStyle.scale, 1.2);
  assert.equal(s2.platforms.disney.enabled, true);
  assert.equal(s2.platforms.disney.primary.verticalPos, 12);
  assert.equal(s2.platforms.disney.chunkEnabled, true);
  assert.equal(s2.platforms.disney.rhythm.enabled, true);
  assert.equal(s2.platforms.netflix.enabled, true);
  assert.equal(s2.platforms.netflix.secondary.language, 'ko');
  assert.equal(s2.platforms.netflix.chunkEnabled, true);
  assert.equal(s2.platforms.netflix.rhythm.mode, 'always');

  // Namespaced bookmarks, AI sync cache, and chunk cache
  assert.deepEqual(area.store[V2_KEYS.BOOKMARKS][`disney:${uuid}`].keys, ['d-bk1']);
  assert.deepEqual(area.store[V2_KEYS.BOOKMARKS][`netflix:${netflixId}`].keys, ['n-bk1']);
  assert.equal(area.store[V2_KEYS.AI_SYNC_CACHE][`disney:${uuid}`].startOffset, 0.3);
  assert.equal(area.store[V2_KEYS.AI_SYNC_CACHE][`netflix:${netflixId}`].startOffset, -0.2);
  assert.ok(area.store[V2_KEYS.CHUNK_CACHE][`v4|disney:${uuid}|en`]);
  assert.ok(area.store[V2_KEYS.CHUNK_CACHE][`v4|netflix:${netflixId}|en`]);

  // Legacy dlp_*_v1 backup keys preserved untouched
  assert.deepEqual(area.store[V1_KEYS.SETTINGS], initialV1[V1_KEYS.SETTINGS]);
  assert.deepEqual(area.store[V1_KEYS.BOOKMARKS], initialV1[V1_KEYS.BOOKMARKS]);
  assert.deepEqual(area.store[V1_KEYS.AI_SYNC_CACHE], initialV1[V1_KEYS.AI_SYNC_CACHE]);
  assert.deepEqual(area.store[V1_KEYS.CHUNK_CACHE], initialV1[V1_KEYS.CHUNK_CACHE]);

  // Idempotent second call does nothing and preserves subsequent v2 edits
  area.store[V2_KEYS.SETTINGS].platforms.disney.chunkEnabled = false;
  const second = await migrateV1ToV2(area);
  assert.equal(second.migrated, false);
  assert.equal(second.alreadyMigrated, true);
  assert.equal(area.store[V2_KEYS.SETTINGS].platforms.disney.chunkEnabled, false);
  assert.equal(area.store[V2_KEYS.SETTINGS].platforms.netflix.chunkEnabled, true);
});

test('ensureStorageMigrated deduplicates concurrent startup calls and does not commit v2 version if v2 write fails', async () => {
  const area = createMemoryStorageArea({
    [V1_KEYS.BOOKMARKS]: {
      '81234567': { keys: ['k1'], updatedAt: 10 },
    },
  });

  // Simulate transient write error on v2 write -> schema version must NOT be committed
  area.setFailNextV2Write(true);
  await assert.rejects(() => ensureStorageMigrated(area), /QUOTA_BYTES/);
  assert.equal(area.store[SCHEMA_VERSION_KEY], undefined);

  // Next concurrent startup calls retry cleanly and deduplicate into a single migration
  const [r1, r2] = await Promise.all([ensureStorageMigrated(area), ensureStorageMigrated(area)]);
  assert.equal(r1.migrated, true);
  assert.strictEqual(r1, r2);
  assert.equal(area.store[SCHEMA_VERSION_KEY], 2);
  assert.ok(area.store[V2_KEYS.BOOKMARKS]['netflix:81234567']);
});
