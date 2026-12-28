import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_CHUNK_PROVIDER_IDS,
  AI_SYNC_PROVIDER_IDS,
  CUSTOM_MODEL_VALUE,
  DEFAULT_AI_SYNC_PROVIDER,
  DEFAULT_CHUNK_PROVIDER,
  OPTIONAL_AI_HOST_PERMISSIONS,
  getDefaultModelForProvider,
  getModelsForProvider,
  getProviderMeta,
  getProviderOrigin,
  isPresetModel,
  normalizeProviderId,
  providerNeedsOptionalPermission,
  sanitizeModelId,
} from '../../src/core/ai-providers.js';
import { buildManifestObject } from '../../scripts/build-manifest.mjs';

test('AI Sync and AI Chunk default to Gemini and enforce feature-specific provider isolation', () => {
  assert.equal(DEFAULT_AI_SYNC_PROVIDER, 'gemini');
  assert.equal(DEFAULT_CHUNK_PROVIDER, 'gemini');

  assert.deepEqual(AI_SYNC_PROVIDER_IDS, ['gemini', 'openai', 'groq']);
  assert.deepEqual(AI_CHUNK_PROVIDER_IDS, ['gemini', 'openai', 'anthropic', 'openrouter']);

  // Groq is AI Sync ONLY
  assert.equal(normalizeProviderId('sync', 'groq'), 'groq');
  assert.equal(normalizeProviderId('chunk', 'groq'), 'gemini');

  // Anthropic & OpenRouter are AI Chunk ONLY
  assert.equal(normalizeProviderId('chunk', 'anthropic'), 'anthropic');
  assert.equal(normalizeProviderId('chunk', 'openrouter'), 'openrouter');
  assert.equal(normalizeProviderId('sync', 'anthropic'), 'gemini');
  assert.equal(normalizeProviderId('sync', 'openrouter'), 'gemini');
});

test('Groq Whisper Large v3 Turbo is explicitly marked Highly Recommended', () => {
  const groqModels = getModelsForProvider('sync', 'groq');
  assert.ok(groqModels.length >= 2);
  assert.equal(groqModels[0].id, 'whisper-large-v3-turbo');
  assert.match(groqModels[0].label, /Highly Recommended|강력 추천/);
});

test('provider console URLs and optional_host_permissions flags are distinct and accurate', () => {
  const urls = new Set();
  for (const pid of ['gemini', 'openai', 'groq', 'anthropic', 'openrouter']) {
    const meta = getProviderMeta(pid);
    assert.ok(meta.keyUrl.startsWith('https://'), `${pid} should have an https console URL`);
    urls.add(meta.keyUrl);
    assert.ok(getProviderOrigin(pid).startsWith('https://'));
  }
  assert.equal(urls.size, 5, 'each provider should have its own distinct API key console URL');

  assert.equal(providerNeedsOptionalPermission('gemini'), false);
  assert.equal(providerNeedsOptionalPermission('openai'), true);
  assert.equal(providerNeedsOptionalPermission('groq'), true);
  assert.equal(providerNeedsOptionalPermission('anthropic'), true);
  assert.equal(providerNeedsOptionalPermission('openrouter'), true);
});

test('sanitizeModelId preserves preset & valid custom model slugs and rejects invalid ones', () => {
  assert.equal(sanitizeModelId('chunk', 'openai', 'gpt-5-mini'), 'gpt-5-mini');
  assert.equal(
    sanitizeModelId('chunk', 'openrouter', 'deepseek/deepseek-r1:free'),
    'deepseek/deepseek-r1:free'
  );
  assert.equal(isPresetModel('chunk', 'openai', 'gpt-4.1-nano'), true);
  assert.equal(isPresetModel('chunk', 'openai', 'gpt-5-mini'), false);

  // Empty, sentinel, or unsafe strings fall back to the provider default
  assert.equal(
    sanitizeModelId('chunk', 'openai', ''),
    getDefaultModelForProvider('chunk', 'openai')
  );
  assert.equal(
    sanitizeModelId('chunk', 'openai', CUSTOM_MODEL_VALUE),
    getDefaultModelForProvider('chunk', 'openai')
  );
  assert.equal(
    sanitizeModelId('sync', 'groq', 'bad model with spaces!'),
    getDefaultModelForProvider('sync', 'groq')
  );
});

test('buildManifestObject keeps static host_permissions intact and emits optional_host_permissions', () => {
  const basePath = path.resolve(process.cwd(), 'manifest.base.json');
  const baseManifest = JSON.parse(fs.readFileSync(basePath, 'utf8'));

  for (const target of ['unified', 'disney', 'netflix']) {
    const manifest = buildManifestObject(baseManifest, target);
    // Static host_permissions must NOT contain the newly added providers (avoids CWS re-consent disable)
    assert.ok(manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
    for (const optOrigin of OPTIONAL_AI_HOST_PERMISSIONS) {
      assert.equal(
        manifest.host_permissions.includes(optOrigin),
        false,
        `${optOrigin} must stay in optional_host_permissions, not host_permissions`
      );
      assert.ok(
        manifest.optional_host_permissions.includes(optOrigin),
        `${target} manifest should include ${optOrigin} in optional_host_permissions`
      );
    }
  }
});
