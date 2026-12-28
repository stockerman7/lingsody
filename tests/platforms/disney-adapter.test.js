import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DisneySubtitleAdapter,
  computeNativeAlignmentOffset,
  computeZeroNativeAlignment,
} from '../../src/platforms/disney/adapter.js';

const MASTER_URL = 'https://cdn.disneyplus.com/ep1/master.m3u8';
const MASTER_TEXT = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English [CC]",LANGUAGE="en",CHARACTERISTICS="public.accessibility.describes-music-and-sound",URI="en_cc.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Korean",LANGUAGE="ko",URI="ko.m3u8"',
].join('\n');

const EN_PLAYLIST = ['#EXTM3U', '#EXT-X-TARGETDURATION:10', '#EXTINF:10.0,', 'en_0.vtt'].join('\n');
const EN_CC_PLAYLIST = ['#EXTM3U', '#EXT-X-TARGETDURATION:10', '#EXTINF:10.0,', 'en_cc_0.vtt'].join('\n');
const KO_PLAYLIST = ['#EXTM3U', '#EXT-X-TARGETDURATION:10', '#EXTINF:10.0,', 'ko_0.vtt'].join('\n');

// MPEGTS:900000 -> 10.0s, LOCAL:00:00:00.000 -> offset = +10.0s
const EN_SEG = [
  'WEBVTT',
  'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000',
  '',
  '00:00:02.000 --> 00:00:04.000',
  'Hello from Disney',
  '',
  '00:00:05.000 --> 00:00:07.000',
  'Second unique line',
].join('\n');

const EN_CC_SEG = [
  'WEBVTT',
  'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000',
  '',
  '00:00:02.000 --> 00:00:04.000',
  '[music] Hello CC',
].join('\n');

const KO_SEG = [
  'WEBVTT',
  'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000',
  '',
  '00:00:02.000 --> 00:00:04.000',
  '디즈니에서 인사합니다',
  '',
  '00:00:05.000 --> 00:00:07.000',
  '두 번째 고유 대사',
].join('\n');

const RESOURCES = {
  'https://cdn.disneyplus.com/ep1/en.m3u8': EN_PLAYLIST,
  'https://cdn.disneyplus.com/ep1/en_0.vtt': EN_SEG,
  'https://cdn.disneyplus.com/ep1/en_cc.m3u8': EN_CC_PLAYLIST,
  'https://cdn.disneyplus.com/ep1/en_cc_0.vtt': EN_CC_SEG,
  'https://cdn.disneyplus.com/ep1/ko.m3u8': KO_PLAYLIST,
  'https://cdn.disneyplus.com/ep1/ko_0.vtt': KO_SEG,
};

function flushAsync() {
  return new Promise((r) => setTimeout(r, 15));
}

function createMockNativeVideo(tracks = []) {
  const listListeners = new Map();
  const textTracks = Object.assign(tracks.slice(), {
    addEventListener(ev, fn) {
      if (!listListeners.has(ev)) listListeners.set(ev, new Set());
      listListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      listListeners.get(ev)?.delete(fn);
    },
    emit(ev) {
      for (const fn of listListeners.get(ev) || []) fn();
    },
  });
  return { textTracks };
}

function createMockTextTrack({ kind = 'subtitles', language = 'en', mode = 'showing', cues = [] } = {}) {
  const listeners = new Map();
  return {
    kind,
    language,
    mode,
    cues,
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      listeners.get(ev)?.delete(fn);
    },
    emit(ev) {
      for (const fn of listeners.get(ev) || []) fn();
    },
  };
}

test('1. computeNativeAlignmentOffset and computeZeroNativeAlignment satisfy Stage 1 & Stage 3 precision rules', () => {
  const rawMedia = [
    { start: 12.0, end: 14.0, text: 'Hello from Disney' },
    { start: 15.0, end: 17.0, text: 'Second unique line' },
    { start: 20.0, end: 22.0, text: 'Repeated line' },
    { start: 25.0, end: 27.0, text: 'Repeated line' },
  ];

  // Native cues shifted by -9.5s (e.g. content time = rawMedia - 9.5s)
  const nativeCues = [
    { start: 2.5, end: 4.5, text: 'Hello from Disney' },
    { start: 5.51, end: 7.51, text: 'Second unique line' }, // spread 0.01s <= 0.05s
    { start: 10.5, end: 12.5, text: 'Repeated line' }, // non-unique ignored
  ];

  const match = computeNativeAlignmentOffset(rawMedia, nativeCues);
  assert.ok(match);
  assert.equal(match.matches, 2);
  assert.ok(Math.abs(match.offset - -9.495) < 1e-6);

  // Only 1 match -> null (< MIN_ANCHOR_MATCHES)
  assert.equal(computeNativeAlignmentOffset(rawMedia, [nativeCues[0]]), null);

  // Stage 3: Zero-Native Fallback
  const est = computeZeroNativeAlignment([
    {
      timelineStart: 0,
      timestampMap: { mpegSeconds: 10, localSeconds: 0, offset: 10 },
      cues: [{ start: 2, end: 4, text: 'Hi' }],
    },
  ]);
  assert.deepEqual(est, { offset: -10, source: 'estimated' });

  const direct = computeZeroNativeAlignment([{ timelineStart: 0, timestampMap: null, cues: [] }]);
  assert.deepEqual(direct, { offset: 0, source: 'direct' });
});

test('2. DisneySubtitleAdapter starts in Stage 3 (estimated), suppresses native track, and promotes to Stage 1 (native)', async () => {
  const adapter = new DisneySubtitleAdapter({
    windowRef: null,
    postMessage: () => {},
    fetchResource: async (url) => RESOURCES[url],
  });
  adapter.start();

  adapter.ingestNetworkMessage({
    type: 'capture',
    kind: 'master',
    url: MASTER_URL,
    text: MASTER_TEXT,
    generation: 1,
  });
  await flushAsync();

  const before = adapter.getState();
  assert.equal(before.primary.status, 'ready');
  assert.equal(before.primary.alignmentSource, 'estimated');
  assert.equal(before.primary.cues[0].start, 2.0); // 12.0 + (-10.0)

  // Bind <video> with showing native TextTrack whose cues are at 2.5s / 5.5s (offset = -9.5s)
  const nativeTrack = createMockTextTrack({
    language: 'en',
    mode: 'showing',
    cues: [
      { startTime: 2.5, endTime: 4.5, text: 'Hello from Disney' },
      { startTime: 5.5, endTime: 7.5, text: 'Second unique line' },
    ],
  });
  const video = createMockNativeVideo([nativeTrack]);
  adapter.bindVideo(video);

  // Native visible track must be suppressed to 'hidden'
  assert.equal(nativeTrack.mode, 'hidden');

  // Primary automatically promoted from 'estimated' -> 'native' with refined 2.5s / 5.5s cues
  const after = adapter.getState();
  assert.equal(after.primary.alignmentSource, 'native');
  assert.equal(after.primary.cues[0].start, 2.5);
  assert.equal(after.primary.cues[1].start, 5.5);

  adapter.destroy();
});

test('3. DisneySubtitleAdapter Stage 2 Master Peer Inheritance propagates verified native offset to secondary slot', async () => {
  const adapter = new DisneySubtitleAdapter({
    windowRef: null,
    postMessage: () => {},
    fetchResource: async (url) => RESOURCES[url],
  });
  adapter.start();
  adapter.setPreferences({ primary: 'en', secondary: 'ko' });

  adapter.ingestNetworkMessage({
    type: 'capture',
    kind: 'master',
    url: MASTER_URL,
    text: MASTER_TEXT,
    generation: 1,
  });
  await flushAsync();

  assert.equal(adapter.getState().secondary.alignmentSource, 'estimated');
  assert.equal(adapter.getState().secondary.cues[0].start, 2.0);

  // Native cues arrive for English -> primary promotes to 'native', secondary inherits 'inherited'
  const nativeTrack = createMockTextTrack({
    language: 'en',
    mode: 'disabled', // Silent Native Anchor switches 'disabled' -> 'hidden'
    cues: [
      { startTime: 3.0, endTime: 5.0, text: 'Hello from Disney' },
      { startTime: 6.0, endTime: 8.0, text: 'Second unique line' },
    ],
  });
  adapter.bindVideo(createMockNativeVideo([nativeTrack]));
  assert.equal(nativeTrack.mode, 'hidden');

  const st = adapter.getState();
  assert.equal(st.primary.alignmentSource, 'native');
  assert.equal(st.secondary.alignmentSource, 'inherited');
  assert.equal(st.secondary.alignmentOffset, st.primary.alignmentOffset);
  assert.equal(st.secondary.cues[0].start, 3.0);

  adapter.destroy();
});

test('4. DisneySubtitleAdapter AI Auto-Sync toggle, manual sync, syncCueToTime, and resetAllSync preserve base cues & cue IDs', async () => {
  const adapter = new DisneySubtitleAdapter({
    windowRef: null,
    postMessage: () => {},
    fetchResource: async (url) => RESOURCES[url],
  });
  adapter.start();
  adapter.ingestNetworkMessage({
    type: 'capture',
    kind: 'master',
    url: MASTER_URL,
    text: MASTER_TEXT,
    generation: 1,
  });
  await flushAsync();

  const baseId = adapter.getState().primary.cues[0].id;
  assert.equal(adapter.getState().primary.cues[0].start, 2.0);

  // Apply AI sync (+0.75s uniform parallel shift)
  adapter.applyAiSyncResult({ startOffset: 0.75, endOffset: 1.5, matchedCount: 3, model: 'gemini-3.5-transcribe' });
  let st = adapter.getState();
  assert.equal(st.aiSync.enabled, true);
  assert.equal(st.aiSync.active, true);
  assert.equal(st.aiSync.startOffset, 0.75);
  assert.equal(st.aiSync.endOffset, 0.75); // uniform parallel shift
  assert.equal(st.primary.cues[0].start, 2.75);
  assert.equal(st.primary.cues[0].end, 4.75);
  assert.equal(st.primary.cues[0].id, baseId); // sync-invariant cue ID preserved!

  // Disabling AI sync reverts cues cleanly while retaining cached AI offset
  adapter.setAiSyncEnabled(false);
  assert.equal(adapter.getState().primary.cues[0].start, 2.0);
  adapter.setAiSyncEnabled(true);
  assert.equal(adapter.getState().primary.cues[0].start, 2.75);

  // getBasePrimaryCues always returns unshifted baseline
  assert.equal(adapter.getBasePrimaryCues()[0].start, 2.0);

  // syncCueToTime + resetAllSync
  adapter.syncCueToTime(adapter.getState().primary.cues[0], 3.25); // +0.50 manual nudge
  assert.equal(adapter.getManualSyncOffset(), 0.5);
  assert.equal(adapter.getState().primary.cues[0].start, 3.25);

  adapter.resetAllSync();
  st = adapter.getState();
  assert.equal(st.manualSyncOffset, 0);
  assert.equal(st.aiSync.active, false);
  assert.equal(st.primary.cues[0].start, 2.0);

  adapter.destroy();
});

test('5. DisneySubtitleAdapter resolves composite preference key "en|English [CC]|" and resets cleanly on route change', async () => {
  const adapter = new DisneySubtitleAdapter({
    windowRef: null,
    postMessage: () => {},
    fetchResource: async (url) => RESOURCES[url],
  });
  adapter.start();
  adapter.setPreferences({ primary: 'en|English [CC]|', secondary: 'none' });

  adapter.ingestNetworkMessage({
    type: 'capture',
    kind: 'master',
    url: MASTER_URL,
    text: MASTER_TEXT,
    generation: 1,
  });
  await flushAsync();

  const st = adapter.getState();
  assert.equal(st.primary.track.label, 'English [CC]');
  assert.equal(st.primary.track.isSDH, true);
  assert.equal(st.primary.cues[0].text, '[music] Hello CC');
  assert.equal(st.secondary.track, null);

  // Route reset bumps generation & clears all episode state
  adapter.ingestNetworkMessage({ type: 'reset', generation: 2 });
  const afterReset = adapter.getState();
  assert.equal(afterReset.generation, 2);
  assert.equal(afterReset.tracks.length, 0);
  assert.equal(afterReset.primary.track, null);

  adapter.destroy();
});

test('6. DisneySubtitleAdapter tracks active audioTrack from network-bridge and clears on reset', () => {
  const adapter = new DisneySubtitleAdapter({
    getPathname: () => '/ko-kr/play/ep-audio-test',
    postMessage: () => {},
  });
  let notifyCount = 0;
  adapter.subscribe(() => {
    notifyCount += 1;
  });

  assert.equal(adapter.getState().audioTrack, null);

  adapter.ingestNetworkMessage({
    type: 'audio-track',
    generation: 1,
    audioTrack: { language: 'en', label: 'English', source: 'hls-playlist' },
  });
  assert.deepEqual(adapter.getState().audioTrack, {
    language: 'en',
    label: 'English',
    source: 'hls-playlist',
  });
  assert.equal(notifyCount, 1);

  // Live mid-episode switch to Korean dubbing updates audioTrack & notifies
  adapter.ingestNetworkMessage({
    type: 'audio-track',
    generation: 1,
    audioTrack: { language: 'ko', label: '한국어', source: 'hls-playlist' },
  });
  assert.equal(adapter.getState().audioTrack.language, 'ko');
  assert.equal(notifyCount, 2);

  // Route reset clears audioTrack
  adapter.ingestNetworkMessage({ type: 'reset', generation: 2 });
  assert.equal(adapter.getState().audioTrack, null);

  adapter.destroy();
});
