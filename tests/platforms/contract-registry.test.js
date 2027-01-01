import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  REQUIRED_ADAPTER_METHODS,
  REQUIRED_CLOCK_METHODS,
  formatNamespacedEpisodeKey,
  normalizeStableTrackKey,
  validatePlatformDescriptor,
} from '../../src/platforms/contract.js';
import {
  detectPlatform,
  getAllMatchPatterns,
  getAllPlatforms,
  getPlatformById,
  getPlatformIds,
  inferPlatformIdFromEpisodeId,
  isSupportedPlatformUrl,
} from '../../src/platforms/registry.js';
import { buildManifestObject } from '../../scripts/build-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

test('registry exposes Disney+, Netflix & YouTube platforms, detects URLs, and collects deduplicated match patterns', () => {
  const platforms = getAllPlatforms();
  assert.equal(platforms.length, 3);
  assert.deepEqual(getPlatformIds(), ['disney', 'netflix', 'youtube']);

  assert.equal(getPlatformById('disney').displayName, 'Disney+');
  assert.equal(getPlatformById('NETFLIX').displayName, 'Netflix');
  assert.equal(getPlatformById('youtube').displayName, 'YouTube');
  assert.equal(getPlatformById('unknown'), null);
  assert.equal(getPlatformById(''), null);

  assert.equal(detectPlatform('https://www.disneyplus.com/ko-kr/play/abc')?.id, 'disney');
  assert.equal(detectPlatform('https://disneyplus.com/play/abc')?.id, 'disney');
  assert.equal(detectPlatform('https://www.netflix.com/watch/81234567')?.id, 'netflix');
  assert.equal(detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.id, 'youtube');
  assert.equal(detectPlatform('https://www.youtube.com/live/dQw4w9WgXcQ')?.id, 'youtube');
  assert.equal(isSupportedPlatformUrl('https://www.netflix.com/browse'), true);
  assert.equal(isSupportedPlatformUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isSupportedPlatformUrl('https://example.com/'), false);

  const patterns = getAllMatchPatterns();
  assert.deepEqual(patterns, [
    'https://*.disneyplus.com/*',
    'https://www.netflix.com/*',
    'https://www.youtube.com/*',
  ]);
});

test('validatePlatformDescriptor succeeds for Disney+ and Netflix and rejects incomplete descriptors', () => {
  for (const platform of getAllPlatforms()) {
    const res = validatePlatformDescriptor(platform);
    assert.equal(res.ok, true, `${platform.id} descriptor invalid: ${res.errors.join(', ')}`);
    assert.deepEqual(res.errors, []);

    // Verify instantiated clock and adapter satisfy contract method lists
    const clock = platform.createClock({
      windowRef: null,
      documentRef: null,
      postMessage: () => {},
    });
    for (const method of REQUIRED_CLOCK_METHODS) {
      assert.equal(typeof clock[method], 'function', `${platform.id} clock missing ${method}()`);
    }

    const adapter = platform.createSubtitleAdapter({
      windowRef: null,
      documentRef: null,
      postMessage: () => {},
    });
    for (const method of REQUIRED_ADAPTER_METHODS) {
      assert.equal(typeof adapter[method], 'function', `${platform.id} adapter missing ${method}()`);
    }
  }

  const bad = validatePlatformDescriptor({ id: '' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length > 0);
  assert.equal(validatePlatformDescriptor(null).ok, false);
});

test('extractEpisodeId, buildNamespacedEpisodeKey, and getStableTrackKey work consistently across OTTs', () => {
  const disney = getPlatformById('disney');
  const netflix = getPlatformById('netflix');
  const youtube = getPlatformById('youtube');

  const dPath = '/ko-kr/play/b9e8639c-a245-4c52-be53-c99e38d65318?foo=1';
  assert.equal(disney.isPlaybackRoute(dPath), true);
  assert.equal(disney.isPlaybackRoute('/home'), false);
  assert.equal(disney.extractEpisodeId(dPath), 'b9e8639c-a245-4c52-be53-c99e38d65318');
  assert.equal(
    disney.buildNamespacedEpisodeKey(dPath),
    'disney:b9e8639c-a245-4c52-be53-c99e38d65318'
  );

  const nPath = '/watch/81234567?trackId=14170286';
  assert.equal(netflix.isPlaybackRoute(nPath), true);
  assert.equal(netflix.isPlaybackRoute('/browse'), false);
  assert.equal(netflix.extractEpisodeId(nPath), '81234567');
  assert.equal(netflix.buildNamespacedEpisodeKey(nPath), 'netflix:81234567');

  // YouTube /watch?v= and /live/<id>, explicitly excluding /shorts/
  assert.equal(youtube.isPlaybackRoute('/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(youtube.isPlaybackRoute('/live/AbCdEf12345?si=foo'), true);
  assert.equal(youtube.isPlaybackRoute('/shorts/dQw4w9WgXcQ'), false);
  assert.equal(youtube.isPlaybackRoute('/'), false);
  assert.equal(youtube.extractEpisodeId('/watch?v=dQw4w9WgXcQ&t=42s'), 'dQw4w9WgXcQ');
  assert.equal(youtube.extractEpisodeId('/live/AbCdEf12345'), 'AbCdEf12345');
  assert.equal(youtube.extractEpisodeId('/shorts/dQw4w9WgXcQ'), '');
  assert.equal(youtube.buildNamespacedEpisodeKey('/watch?v=dQw4w9WgXcQ'), 'youtube:dQw4w9WgXcQ');

  // Idempotent namespacing
  assert.equal(formatNamespacedEpisodeKey('disney', 'disney:abc'), 'disney:abc');
  assert.equal(formatNamespacedEpisodeKey('youtube', 'youtube:dQw4w9WgXcQ'), 'youtube:dQw4w9WgXcQ');

  // Stable URL-free track key ignores expiring signed CDN URLs & separates YouTube manual vs ASR
  assert.equal(disney.getStableTrackKey({ language: 'en-US', url: 'https://cdn/signed1' }), 'en');
  assert.equal(netflix.getStableTrackKey({ bcp47: 'en', language: 'en-cc', url: 'https://nflx/signed2' }), 'en');
  assert.equal(youtube.getStableTrackKey({ language: 'en-US', isAsr: false }), 'en');
  assert.equal(youtube.getStableTrackKey({ language: 'en-US', isAsr: true }), 'en-asr');
  assert.equal(normalizeStableTrackKey({ language: 'ko-KR' }), 'ko');
  assert.equal(normalizeStableTrackKey({ label: '영어 [CC]' }), 'en');
  assert.equal(normalizeStableTrackKey(null), 'primary');
});

test('inferPlatformIdFromEpisodeId classifies legacy UUIDs as disney and numeric IDs as netflix', () => {
  assert.equal(inferPlatformIdFromEpisodeId('b9e8639c-a245-4c52-be53-c99e38d65318'), 'disney');
  assert.equal(inferPlatformIdFromEpisodeId('81234567'), 'netflix');
  assert.equal(inferPlatformIdFromEpisodeId('disney:custom-id'), 'disney');
  assert.equal(inferPlatformIdFromEpisodeId('netflix:99999'), 'netflix');
  assert.equal(inferPlatformIdFromEpisodeId('unknown:12345'), null);
  assert.equal(inferPlatformIdFromEpisodeId('abc'), null);
  assert.equal(inferPlatformIdFromEpisodeId(''), null);
});

test('DisneyClock.resume() returns a Promise for strict contract parity with NetflixClock.resume()', async () => {
  const disney = getPlatformById('disney');
  const netflix = getPlatformById('netflix');
  const posted = [];

  const dClock = disney.createClock({ postMessage: (m) => posted.push(m), getPathname: () => '/play/1' });
  const dPromise = dClock.resume();
  assert.ok(dPromise && typeof dPromise.then === 'function', 'DisneyClock.resume() must return a Promise');
  await dPromise;
  assert.equal(posted.at(-1).command, 'resume');

  const nClock = netflix.createClock({ postMessage: (m) => posted.push(m), getPathname: () => '/watch/1' });
  const nPromise = nClock.resume();
  assert.ok(nPromise && typeof nPromise.then === 'function', 'NetflixClock.resume() must return a Promise');
  await nPromise;
});

test('buildManifestObject produces isolated MAIN/ISOLATED configs for unified, disney, and netflix targets', () => {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'manifest.base.json'), 'utf8'));

  const unified = buildManifestObject(base, 'unified');
  assert.equal(unified.commands['toggle-extension'].suggested_key.default, 'Alt+Shift+L');
  assert.ok(unified.permissions.includes('scripting'));
  assert.ok(unified.host_permissions.includes('https://*.disneyplus.com/*'));
  assert.ok(unified.host_permissions.includes('https://www.netflix.com/*'));
  assert.ok(unified.host_permissions.includes('https://*.nflxvideo.net/*'));
  // Method B invariant: youtube.com MUST stay optional_host_permissions only (0% CWS re-consent risk)
  assert.equal(unified.host_permissions.some((h) => h.includes('youtube')), false);
  assert.ok(unified.optional_host_permissions.includes('https://www.youtube.com/*'));
  assert.ok(unified.web_accessible_resources[0].matches.includes('https://www.youtube.com/*'));
  assert.equal(unified.content_scripts.length, 3);
  assert.equal(unified.content_scripts.some((cs) => cs.matches.some((m) => m.includes('youtube'))), false);
  assert.equal(unified.content_scripts[0].world, 'MAIN');
  assert.equal(unified.content_scripts[1].world, 'MAIN');
  assert.equal(unified.content_scripts[2].world, 'ISOLATED');

  const disneyOnly = buildManifestObject(base, 'disney');
  assert.equal(disneyOnly.commands['toggle-extension'].suggested_key.default, 'Alt+Shift+D');
  assert.equal(disneyOnly.permissions.includes('scripting'), false);
  assert.equal(disneyOnly.host_permissions.some((h) => h.includes('netflix')), false);
  assert.equal(disneyOnly.optional_host_permissions.some((h) => h.includes('youtube')), false);
  assert.equal(disneyOnly.content_scripts.length, 2);

  const netflixOnly = buildManifestObject(base, 'netflix');
  assert.equal(netflixOnly.commands['toggle-extension'].suggested_key, undefined);
  assert.equal(netflixOnly.permissions.includes('scripting'), false);
  assert.equal(netflixOnly.host_permissions.some((h) => h.includes('disneyplus')), false);
  assert.equal(netflixOnly.optional_host_permissions.some((h) => h.includes('youtube')), false);
  assert.equal(netflixOnly.content_scripts.length, 2);

  assert.throws(() => buildManifestObject(base, 'youtube'), /Unsupported target/);
});

test('Platform capabilities accurately distinguish Disney+ HLS vs Netflix Cadmium vs YouTube architecture', () => {
  const disney = getPlatformById('disney');
  const netflix = getPlatformById('netflix');
  const youtube = getPlatformById('youtube');

  assert.equal(disney.capabilities.progressiveSegments, true);
  assert.equal(disney.capabilities.lazyTrackUrls, false);
  assert.equal(disney.capabilities.seekHonorsResume, true);
  assert.equal(disney.capabilities.supportsIntraBufferSeek, true);
  assert.equal(disney.capabilities.pausedSeekSafetyOffsetSec, 0.06);
  assert.ok(!disney.capabilities.tabScopedAiModes);
  assert.ok(!disney.capabilities.supportsSentenceReflow);
  assert.ok(!disney.capabilities.isolatedHotkeys);

  assert.equal(netflix.capabilities.progressiveSegments, false);
  assert.equal(netflix.capabilities.lazyTrackUrls, true);
  assert.equal(netflix.capabilities.seekHonorsResume, false);
  assert.equal(netflix.capabilities.supportsIntraBufferSeek, false);
  assert.equal(netflix.capabilities.pausedSeekSafetyOffsetSec, 0.06);
  assert.ok(!netflix.capabilities.tabScopedAiModes);
  assert.ok(!netflix.capabilities.supportsSentenceReflow);
  assert.ok(!netflix.capabilities.isolatedHotkeys);

  assert.equal(youtube.capabilities.progressiveSegments, false);
  assert.equal(youtube.capabilities.lazyTrackUrls, false);
  assert.equal(youtube.capabilities.seekHonorsResume, true);
  assert.equal(youtube.capabilities.isolatedDisplayStyle, true);
  assert.equal(youtube.capabilities.isolatedHotkeys, true);
  assert.equal(youtube.capabilities.supportsSentenceReflow, true);
  assert.equal(youtube.capabilities.tabScopedAiModes, true);
});
