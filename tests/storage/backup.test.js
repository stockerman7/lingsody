import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BACKUP_SCHEMA_VERSION,
  buildBackupPayload,
  formatBackupFilename,
  mergeBackupAiSyncCache,
  mergeBackupBookmarks,
  mergeBackupSettings,
  restoreBackupPayload,
  serializeSettingsForBackup,
  validateBackupPayload,
} from '../../src/storage/backup.js';
import { SETTINGS_STORAGE_KEY, sanitizeSettingsV2 } from '../../src/storage/settings.js';
import { BOOKMARKS_STORAGE_KEY } from '../../src/storage/bookmarks.js';
import { AI_SYNC_CACHE_STORAGE_KEY } from '../../src/storage/ai-sync-cache.js';
import { buildChunkCacheKey, encodeCompactEpisodeEntry } from '../../src/storage/chunk-cache.js';
import { createChunkDbController } from '../../src/background/chunk-db.js';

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
  };
}

test('serializeSettingsForBackup strips ALL API keys while preserving provider & model selections', () => {
  const settingsV2 = sanitizeSettingsV2({
    schemaVersion: 2,
    shared: {
      listTextSize: 3,
      aiSync: {
        provider: 'groq',
        apiKey: 'gsk_SECRET_GROQ_KEY_12345',
        model: 'whisper-large-v3-turbo',
        modelExplicitlyChosen: true,
        providerConfigs: {
          gemini: { apiKey: 'AIzaSySECRET_GEMINI_KEY', model: 'gemini-3.5-transcribe' },
          openai: { apiKey: 'sk-SECRET_OPENAI_KEY', model: 'whisper-1' },
          groq: { apiKey: 'gsk_SECRET_GROQ_KEY_12345', model: 'whisper-large-v3-turbo' },
        },
      },
      chunkApi: {
        provider: 'openrouter',
        apiKey: 'sk-or-v1-SECRET_OPENROUTER_KEY',
        model: 'openai/gpt-4.1-nano',
        searchTabMode: 'new',
        providerConfigs: {
          gemini: { apiKey: 'AIzaSySECRET_CHUNK_GEMINI', model: 'gemini-3.5-flash-lite' },
          anthropic: { apiKey: 'sk-ant-SECRET_CLAUDE_KEY', model: 'claude-haiku-4-5' },
          openrouter: { apiKey: 'sk-or-v1-SECRET_OPENROUTER_KEY', model: 'openai/gpt-4.1-nano' },
        },
      },
    },
    platforms: {
      disney: { primary: { language: 'en' }, autoPreprocess: false },
      netflix: { primary: { language: 'en' }, promptOnCachedEpisode: false },
      youtube: { primary: { language: 'en' }, showSecondaryInList: false },
    },
  });

  const ytKey = buildChunkCacheKey('youtube:dQw4w9WgXcQ', 'en', 'youtube');
  const payload = buildBackupPayload({
    appVersion: '1.6.0',
    settingsV2,
    bookmarks: { 'disney:ep-1': { keys: ['1.0|2.0|Hello'], updatedAt: 100 } },
    aiSyncCache: {
      'netflix:81234567': { startOffset: 0.25, endOffset: 0.25, matchedCount: 4, updatedAt: 200 },
    },
    chunkCache: {
      [ytKey]: encodeCompactEpisodeEntry(
        {
          '1.0|3.0|never gonna give you up': {
            source: 'ai',
            chunks: [{ surface: 'give you up', meaningEn: 'abandon', category: 'idiom_phrasal' }],
          },
        },
        300
      ),
    },
  });

  const json = JSON.stringify(payload);
  // Zero secret leaks anywhere in serialized JSON
  assert.equal(json.includes('AIza'), false);
  assert.equal(json.includes('gsk_'), false);
  assert.equal(json.includes('sk-ant-'), false);
  assert.equal(json.includes('sk-or-'), false);
  assert.equal(json.includes('sk-SECRET'), false);
  assert.equal(json.includes('apiKey'), false);

  // Provider + model selections ARE preserved
  assert.equal(payload.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(payload.data.settings.shared.aiSync.provider, 'groq');
  assert.equal(payload.data.settings.shared.aiSync.model, 'whisper-large-v3-turbo');
  assert.equal(payload.data.settings.shared.aiSync.providerModels.gemini, 'gemini-3.5-transcribe');
  assert.equal(payload.data.settings.shared.chunkApi.provider, 'openrouter');
  assert.equal(payload.data.settings.shared.chunkApi.model, 'openai/gpt-4.1-nano');
  assert.equal(payload.data.settings.shared.chunkApi.providerModels.anthropic, 'claude-haiku-4-5');
  assert.equal(payload.data.settings.platforms.disney.autoPreprocess, false);
  assert.equal(payload.data.settings.platforms.netflix.promptOnCachedEpisode, false);
  assert.equal(payload.data.settings.platforms.youtube.showSecondaryInList, false);
  assert.match(formatBackupFilename(new Date('2026-12-31T00:00:00Z')), /^lingsody-backup-2026-12-31\.json$/);

  const check = validateBackupPayload(payload);
  assert.equal(check.ok, true);
});

test('mergeBackupSettings restores provider & model names while keeping local API keys untouched', () => {
  const local = sanitizeSettingsV2({
    schemaVersion: 2,
    shared: {
      aiSync: {
        provider: 'gemini',
        apiKey: 'AIzaSyLOCAL_SYNC_KEY',
        model: 'gemini-3.5-transcribe',
        providerConfigs: {
          gemini: { apiKey: 'AIzaSyLOCAL_SYNC_KEY', model: 'gemini-3.5-transcribe' },
          groq: { apiKey: 'gsk_LOCAL_GROQ_KEY', model: 'whisper-large-v3' },
        },
      },
      chunkApi: {
        provider: 'gemini',
        apiKey: 'AIzaSyLOCAL_CHUNK_KEY',
        model: 'gemini-3.5-flash-lite',
        providerConfigs: {
          gemini: { apiKey: 'AIzaSyLOCAL_CHUNK_KEY', model: 'gemini-3.5-flash-lite' },
          openai: { apiKey: 'sk-LOCAL_OPENAI_KEY', model: 'gpt-4o-mini' },
        },
      },
    },
  });

  const backupSettings = serializeSettingsForBackup(
    sanitizeSettingsV2({
      schemaVersion: 2,
      shared: {
        listTextSize: 3,
        aiSync: {
          provider: 'groq',
          apiKey: 'gsk_SHOULD_NOT_BE_EXPORTED',
          model: 'whisper-large-v3-turbo',
          modelExplicitlyChosen: true,
        },
        chunkApi: {
          provider: 'openai',
          apiKey: 'sk-SHOULD_NOT_BE_EXPORTED',
          model: 'gpt-5-nano',
          searchTabMode: 'new',
        },
      },
    })
  );

  const merged = mergeBackupSettings(local, backupSettings);
  assert.equal(merged.shared.listTextSize, 3);
  // Provider & model restored from backup, and local API key for that provider is seamlessly kept!
  assert.equal(merged.shared.aiSync.provider, 'groq');
  assert.equal(merged.shared.aiSync.model, 'whisper-large-v3-turbo');
  assert.equal(merged.shared.aiSync.apiKey, 'gsk_LOCAL_GROQ_KEY');
  assert.equal(merged.shared.aiSync.providerConfigs.gemini.apiKey, 'AIzaSyLOCAL_SYNC_KEY');

  assert.equal(merged.shared.chunkApi.provider, 'openai');
  assert.equal(merged.shared.chunkApi.model, 'gpt-5-nano');
  assert.equal(merged.shared.chunkApi.apiKey, 'sk-LOCAL_OPENAI_KEY');
  assert.equal(merged.shared.chunkApi.providerConfigs.gemini.apiKey, 'AIzaSyLOCAL_CHUNK_KEY');
});

test('non-destructive restore merges bookmarks (Set union), AI sync (missing-only), and IndexedDB chunks', async () => {
  const localSettings = sanitizeSettingsV2({
    schemaVersion: 2,
    shared: {
      aiSync: { provider: 'gemini', apiKey: 'AIzaSyKEEP_ME', model: 'gemini-3.5-transcribe' },
      chunkApi: { provider: 'gemini', apiKey: 'AIzaSyKEEP_CHUNK', model: 'gemini-3.5-flash-lite' },
    },
  });

  const storage = createMemoryStorage({
    [SETTINGS_STORAGE_KEY]: localSettings,
    [BOOKMARKS_STORAGE_KEY]: {
      'disney:ep-1': { keys: ['1.0|2.0|Local line'], updatedAt: 100 },
    },
    [AI_SYNC_CACHE_STORAGE_KEY]: {
      'disney:ep-1': { startOffset: 0.1, endOffset: 0.1, matchedCount: 3, updatedAt: 100 },
    },
  });
  const db = createChunkDbController({ memoryMap: new Map(), storageArea: storage });
  const disneyKey = buildChunkCacheKey('disney:ep-1', 'en', 'disney');
  const ytSentKey = buildChunkCacheKey('youtube:vid12345678', 'en-asr-sent', 'youtube');
  const ytObsoleteAsrKey = buildChunkCacheKey('youtube:vid12345678', 'en-asr', 'youtube');

  await db.saveEpisode(
    disneyKey,
    {
      '1.0|2.0|Local cue': {
        source: 'ai',
        chunks: [{ surface: 'Local', meaningEn: 'local', category: 'advanced_vocab' }],
      },
    },
    'v4|disney:ep-1|'
  );

  const backup = buildBackupPayload({
    appVersion: '1.6.0',
    settingsV2: sanitizeSettingsV2({
      schemaVersion: 2,
      shared: { listTextSize: 1 },
    }),
    bookmarks: {
      'disney:ep-1': { keys: ['1.0|2.0|Local line', '3.0|4.0|Backup line'], updatedAt: 200 },
      'youtube:vid12345678': { keys: ['5.0|6.0|YT line'], updatedAt: 200 },
    },
    aiSyncCache: {
      'disney:ep-1': { startOffset: 0.99, endOffset: 0.99, matchedCount: 5, updatedAt: 200 },
      'netflix:81234567': { startOffset: -0.25, endOffset: -0.25, matchedCount: 4, updatedAt: 200 },
    },
    chunkCache: {
      [disneyKey]: encodeCompactEpisodeEntry(
        {
          '3.0|4.0|Backup cue': {
            source: 'ai',
            chunks: [{ surface: 'Backup', meaningEn: 'backup', category: 'advanced_vocab' }],
          },
        },
        200
      ),
      [ytSentKey]: encodeCompactEpisodeEntry(
        {
          '5.0|6.0|YT sentence cue': {
            source: 'ai',
            chunks: [{ surface: 'YT', meaningEn: 'YouTube', category: 'cultural_icon' }],
          },
        },
        200
      ),
      [ytObsoleteAsrKey]: encodeCompactEpisodeEntry(
        {
          '5.0|6.0|Obsolete raw ASR cue': {
            source: 'ai',
            chunks: [{ surface: 'old', meaningEn: 'ignored', category: 'spoken_expr' }],
          },
        },
        200
      ),
    },
  });

  const res = await restoreBackupPayload(backup, {
    storageArea: storage,
    mergeChunkMap: (map) => db.mergeImportedMap(map),
  });

  assert.equal(res.ok, true);
  assert.equal(res.summary.bookmarkEpisodesMerged, 2);
  assert.equal(res.summary.aiSyncEpisodesAdded, 1);
  assert.equal(res.summary.chunkEpisodesMerged, 2);

  // Local API keys untouched
  assert.equal(storage.store[SETTINGS_STORAGE_KEY].shared.aiSync.apiKey, 'AIzaSyKEEP_ME');
  assert.equal(storage.store[SETTINGS_STORAGE_KEY].shared.chunkApi.apiKey, 'AIzaSyKEEP_CHUNK');
  assert.equal(storage.store[SETTINGS_STORAGE_KEY].shared.listTextSize, 1);

  // Bookmarks merged as union
  assert.deepEqual(
    storage.store[BOOKMARKS_STORAGE_KEY]['disney:ep-1'].keys.sort(),
    ['1.0|2.0|Local line', '3.0|4.0|Backup line']
  );
  assert.deepEqual(storage.store[BOOKMARKS_STORAGE_KEY]['youtube:vid12345678'].keys, [
    '5.0|6.0|YT line',
  ]);

  // AI Sync kept local offset for disney:ep-1 and added missing netflix:81234567
  assert.equal(storage.store[AI_SYNC_CACHE_STORAGE_KEY]['disney:ep-1'].startOffset, 0.1);
  assert.equal(storage.store[AI_SYNC_CACHE_STORAGE_KEY]['netflix:81234567'].startOffset, -0.25);

  // Chunk DB merged both cues for disney:ep-1, added en-asr-sent, and skipped obsolete en-asr
  const disneyLoaded = await db.loadEpisode(disneyKey, 'v4|disney:ep-1|');
  assert.equal(Object.keys(disneyLoaded.cues).length, 2);
  const ytSentLoaded = await db.loadEpisode(ytSentKey, 'v4|youtube:vid12345678|', {
    exactOnly: true,
  });
  assert.equal(Object.keys(ytSentLoaded.cues).length, 1);
  const ytObsoleteLoaded = await db.loadEpisode(ytObsoleteAsrKey, 'v4|youtube:vid12345678|', {
    exactOnly: true,
  });
  assert.equal(Object.keys(ytObsoleteLoaded.cues).length, 0);
});

test('validateBackupPayload rejects non-Lingsody or malformed payloads cleanly', () => {
  assert.equal(validateBackupPayload(null).ok, false);
  assert.equal(validateBackupPayload({ app: 'other', schemaVersion: 1, data: {} }).ok, false);
  assert.equal(validateBackupPayload({ app: 'lingsody', schemaVersion: 99, data: {} }).ok, false);
  assert.equal(validateBackupPayload({ app: 'lingsody', schemaVersion: 1 }).ok, false);
});

test('mergeBackupBookmarks and mergeBackupAiSyncCache preserve local entries', () => {
  const bm = mergeBackupBookmarks(
    { 'disney:1': { keys: ['a'], updatedAt: 1 } },
    { 'disney:1': { keys: ['b'], updatedAt: 2 } }
  );
  assert.deepEqual(bm.merged['disney:1'].keys.sort(), ['a', 'b']);

  const ai = mergeBackupAiSyncCache(
    { 'disney:1': { startOffset: 0.2, endOffset: 0.2 } },
    { 'disney:1': { startOffset: 0.5, endOffset: 0.5 }, 'youtube:abc': { startOffset: -0.1, endOffset: -0.1 } }
  );
  assert.equal(ai.merged['disney:1'].startOffset, 0.2);
  assert.equal(ai.merged['youtube:abc'].startOffset, -0.1);
  assert.equal(ai.addedEpisodes, 1);
});
