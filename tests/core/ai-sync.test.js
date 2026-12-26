import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENVELOPE_STEP_SEC,
  alignWordsToCandidates,
  buildAlignmentPrompt,
  computeAiSyncOffsets,
  extractInteractionText,
  median,
  parseAlignmentResponse,
  parseDurationSeconds,
  refineTimestampWithEnvelope,
  selectCandidateCues,
} from '../../src/core/ai-sync.js';
import {
  TARGET_SAMPLE_RATE,
  bandpassVoice,
  computeRmsEnvelope,
  encodeWav16kMono,
} from '../../src/core/audio-capture.js';
import {
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  sanitizeSettings,
  shouldResetAiSyncForEpisode,
} from '../../src/storage/settings.js';

test('refineTimestampWithEnvelope snaps rough timestamps to 10ms acoustic onset/offset edges', () => {
  // 500 bins = 5.00s at 10ms resolution; speech energy spans bins 125..310 (1.25s..3.10s)
  const envelope = new Array(500).fill(0.01);
  for (let i = 125; i < 310; i++) {
    envelope[i] = 0.45;
  }

  // Rough estimates off by ~0.12s should snap directly to 1.25s and 3.10s
  const snapped = refineTimestampWithEnvelope(1.13, 3.22, envelope, ENVELOPE_STEP_SEC, 0.25);
  assert.equal(snapped.start, 1.25);
  assert.equal(snapped.end, 3.1);

  // Flat/silent envelope falls back to rounded rough timestamps
  const flat = new Array(100).fill(0.001);
  const fallback = refineTimestampWithEnvelope(1.126, 2.544, flat);
  assert.deepEqual(fallback, { start: 1.13, end: 2.54 });
});

test('computeAiSyncOffsets computes robust median shift, rejects outliers/low-confidence, and ignores edge clips', () => {
  const candidates = [
    { id: 'c0', start: 100.0, end: 102.0, text: 'Edge clipped line' },
    { id: 'c1', start: 102.5, end: 104.5, text: 'First clean line' },
    { id: 'c2', start: 105.0, end: 107.0, text: 'Second clean line' },
    { id: 'c3', start: 107.5, end: 109.5, text: 'Third clean line' },
    { id: 'c4', start: 110.0, end: 112.0, text: 'Low confidence line' },
    { id: 'c5', start: 112.5, end: 114.5, text: 'Extreme outlier line' },
  ];

  // True shift is +0.60s (captureStart = 100.0, clipDuration = 12.0)
  const matches = [
    // Clipped at start (< 0.2s) -> goes to fallbackStartDeltas, excluded when clean matches exist
    { id: 'c0', audioStart: 0.05, audioEnd: 2.1, confidence: 0.95 },
    { id: 'c1', audioStart: 3.10, audioEnd: 5.10, confidence: 0.95 }, // dStart = +0.60
    { id: 'c2', audioStart: 5.58, audioEnd: 7.58, confidence: 0.92 }, // dStart = +0.58
    { id: 'c3', audioStart: 8.12, audioEnd: 10.12, confidence: 0.90 }, // dStart = +0.62
    { id: 'c4', audioStart: 10.0, audioEnd: 11.0, confidence: 0.40 }, // ignored (< 0.55)
    { id: 'c5', audioStart: 40.0, audioEnd: 42.0, confidence: 0.99 }, // ignored (|dStart| > 20)
  ];

  const res = computeAiSyncOffsets({
    candidates,
    matches,
    captureStartContentTime: 100.0,
    clipDurationSec: 12.0,
    source: 'multimodal',
  });

  assert.ok(res);
  assert.equal(res.startOffset, 0.6);
  assert.equal(res.endOffset, 0.6); // Uniform parallel shift preserves cue duration
  assert.equal(res.matchedCount, 4);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test('alignWordsToCandidates aligns transcribe words and parses Gemini responses', () => {
  assert.equal(parseDurationSeconds('1.25s'), 1.25);
  assert.equal(parseDurationSeconds({ seconds: 2, nanos: 500_000_000 }), 2.5);
  assert.equal(parseDurationSeconds('01:02.5'), 62.5);

  const candidates = selectCandidateCues(
    [
      { id: 'far', start: 10.0, end: 12.0, text: 'Too far away' },
      { id: 'k1', start: 50.0, end: 52.0, text: '[music] PHIL: Let us figure this out right now!' },
      { id: 'k2', start: 53.0, end: 55.0, text: 'Wait for me outside.' },
    ],
    48.0,
    56.0,
    10
  );
  assert.equal(candidates.length, 2);

  const prompt = buildAlignmentPrompt(candidates, 8.5);
  assert.ok(prompt.includes('8.50 seconds'));
  assert.ok(prompt.includes('k1'));

  const words = [
    { text: 'Let', start_offset: '2.40s', end_offset: '2.55s' },
    { text: 'us', start_offset: '2.56s', end_offset: '2.70s' },
    { text: 'figure', start_offset: '2.72s', end_offset: '3.05s' },
    { text: 'this', start_offset: '3.06s', end_offset: '3.22s' },
    { text: 'out', start_offset: '3.24s', end_offset: '3.45s' },
    { text: 'right', start_offset: '3.46s', end_offset: '3.70s' },
    { text: 'now', start_offset: '3.72s', end_offset: '4.05s' },
    { text: 'Wait', start_offset: '5.40s', end_offset: '5.70s' },
    { text: 'for', start_offset: '5.72s', end_offset: '5.90s' },
    { text: 'me', start_offset: '5.92s', end_offset: '6.10s' },
    { text: 'outside', start_offset: '6.12s', end_offset: '6.65s' },
  ];

  const aligned = alignWordsToCandidates(words, candidates);
  assert.equal(aligned.length, 2);
  assert.equal(aligned[0].id, 'k1');
  assert.equal(aligned[0].audioStart, 2.4);
  assert.equal(aligned[0].audioEnd, 4.05);
  assert.equal(aligned[0].startExact, true);
  assert.equal(aligned[0].endExact, true);
  assert.equal(aligned[1].id, 'k2');
  assert.equal(aligned[1].audioStart, 5.4);

  const rawText = extractInteractionText({
    steps: [
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text: '```json\n{"matches":[{"idx":0,"id":"k1","audioStart":2.4,"audioEnd":4.05,"confidence":0.96}]}\n```',
          },
        ],
      },
    ],
  });
  const parsed = parseAlignmentResponse(rawText);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'k1');
});

test('bandpassVoice attenuates rumble and high-frequency hiss while preserving 1kHz speech band and valid WAV output', () => {
  const sr = TARGET_SAMPLE_RATE;
  const n = sr; // 1 second
  const makeSine = (freq) => {
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      buf[i] = Math.sin((2 * Math.PI * freq * i) / sr);
    }
    return buf;
  };
  const rmsSteady = (buf) => {
    let sum = 0;
    const start = Math.floor(n * 0.2); // skip biquad startup transient
    for (let i = start; i < n; i++) sum += buf[i] * buf[i];
    return Math.sqrt(sum / (n - start));
  };

  const lowRms = rmsSteady(bandpassVoice(makeSine(60), sr));
  const voiceRms = rmsSteady(bandpassVoice(makeSine(1000), sr));
  const highRms = rmsSteady(bandpassVoice(makeSine(6500), sr));

  assert.ok(voiceRms > 0.55, `Expected 1kHz voice band preserved, got RMS=${voiceRms}`);
  assert.ok(lowRms < voiceRms * 0.2, `Expected 60Hz rumble attenuated, got low=${lowRms} vs voice=${voiceRms}`);
  assert.ok(highRms < voiceRms * 0.35, `Expected 6.5kHz hiss attenuated, got high=${highRms} vs voice=${voiceRms}`);

  const env = computeRmsEnvelope(makeSine(1000), sr, 0.01);
  assert.equal(env.length, 100);
  assert.ok(env[50] > 0.65);

  const wav = encodeWav16kMono(makeSine(1000).subarray(0, 160), sr);
  assert.equal(wav.length, 44 + 160 * 2);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), 'WAVE');
});

test('AI Auto-Sync resets to OFF by default on next episode or non-playback route and stays isolated per platform', async () => {
  // Enabled on episode A (flat input): stays ON for episode A, resets to OFF for episode B or non-playback route
  const sEpA = sanitizeSettings({
    aiSync: { enabled: true, enabledEpisodeKey: 'disney:ep-a' },
  });
  assert.equal(sEpA.aiSync.enabled, true);
  assert.equal(sEpA.aiSync.enabledEpisodeKey, 'disney:ep-a');

  assert.equal(shouldResetAiSyncForEpisode(sEpA.aiSync, 'disney:ep-a'), false);
  assert.equal(shouldResetAiSyncForEpisode(sEpA.aiSync, 'disney:ep-b'), true);
  assert.equal(shouldResetAiSyncForEpisode(sEpA.aiSync, ''), true);

  // Legacy enabled state without episode key resets cleanly on next episode
  const sLegacy = sanitizeSettings({ aiSync: { enabled: true } });
  assert.equal(sLegacy.aiSync.enabled, true);
  assert.equal(sLegacy.aiSync.enabledEpisodeKey, '');
  assert.equal(shouldResetAiSyncForEpisode(sLegacy.aiSync, 'netflix:810001'), true);

  // Disabled state automatically clears enabledEpisodeKey and never triggers reset
  const sOff = sanitizeSettings({
    aiSync: { enabled: false, enabledEpisodeKey: 'netflix:810001' },
  });
  assert.equal(sOff.aiSync.enabled, false);
  assert.equal(sOff.aiSync.enabledEpisodeKey, '');
  assert.equal(shouldResetAiSyncForEpisode(sOff.aiSync, 'netflix:810002'), false);

  // Multi-platform isolation in SettingsStore: enabling Disney+ episode key never affects Netflix or shared
  const prevChrome = globalThis.chrome;
  const data = {};
  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) if (k in data) out[k] = data[k];
          return out;
        },
        async set(obj) {
          Object.assign(data, obj);
        },
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
  };
  try {
    const store = new SettingsStore({ platformId: 'disney' });
    await store.load();
    await store.updateAiSync({ enabled: true, enabledEpisodeKey: 'disney:ep-1' }, 'disney');

    const d = store.getForPlatform('disney');
    const n = store.getForPlatform('netflix');
    assert.equal(d.aiSync.enabled, true);
    assert.equal(d.aiSync.enabledEpisodeKey, 'disney:ep-1');
    assert.equal(n.aiSync.enabled, false);
    assert.equal(n.aiSync.enabledEpisodeKey, '');
    assert.equal('enabledEpisodeKey' in data[SETTINGS_STORAGE_KEY].shared.aiSync, false);

    // Turning OFF automatically clears enabledEpisodeKey for that platform only
    await store.updateAiSync({ enabled: false }, 'disney');
    assert.equal(store.getForPlatform('disney').aiSync.enabledEpisodeKey, '');
    store.destroy();
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('SubtitlesTab right toolbar pins Aa slider next to Search/Star with dynamic AI Sync button on the left', async () => {
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      type: '',
      title: '',
      min: '',
      max: '',
      step: '',
      style: {},
      children: [],
      classList: {
        _set: new Set(),
        add(...cs) {
          for (const c of cs) this._set.add(c);
        },
        remove(...cs) {
          for (const c of cs) this._set.delete(c);
        },
        toggle(c, force) {
          if (force === undefined) {
            if (this._set.has(c)) this._set.delete(c);
            else this._set.add(c);
          } else if (force) this._set.add(c);
          else this._set.delete(c);
        },
      },
      setAttribute() {},
      addEventListener() {},
      removeEventListener() {},
      append(...nodes) {
        this.children.push(...nodes);
      },
      appendChild(node) {
        this.children.push(node);
        return node;
      },
    };
    return el;
  };

  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: (t) => ({ textContent: String(t) }),
  };

  try {
    const { SubtitlesTab } = await import('../../src/ui/tab-subtitles.js');
    const tab = new SubtitlesTab({});

    const toolbar = tab.el.children.find((c) => c.className === 'dlp-sub-toolbar');
    const topRow = toolbar.children[0];
    const rightControls = topRow.children.find((c) => c.className === 'dlp-sub-toolbar-right');
    assert.deepEqual(rightControls.children, [
      tab._aiDeltaBtn,
      tab._listSizeWrap,
      tab._findToggleBtn,
      tab._starFilterBtn,
    ]);
    tab.destroy?.();
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
