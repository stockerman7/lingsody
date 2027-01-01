import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOOKMARKS_STORAGE_KEY,
  BOOKMARK_CLIP_LANDING_TIMEOUT_MS,
  BOOKMARK_CLIP_STOP_TAIL_SEC,
  SUBTITLE_REPLAY_STOP_TAIL_SEC,
  buildBookmarkClips,
  computeBookmarkClipRange,
  createBookmarkClipTracker,
  cueBookmarkKey,
  loadEpisodeBookmarks,
  resolveBookmarkPanelHighlightIndex,
  resolveBookmarkSeekTarget,
  saveEpisodeBookmarks,
  shouldCancelBookmarkClipOnSeek,
  stepBookmarkClipTracker,
  trimBookmarkStore,
} from '../../src/storage/bookmarks.js';

function createMockChromeStorage(initial = {}) {
  const data = { lp_schema_version: 2, ...initial };
  return {
    data,
    local: {
      async get(keys) {
        if (Array.isArray(keys)) {
          const out = {};
          for (const k of keys) out[k] = data[k];
          return out;
        }
        if (typeof keys === 'string') {
          return { [keys]: data[keys] };
        }
        return { ...data };
      },
      async set(obj) {
        Object.assign(data, obj);
      },
      async remove(key) {
        delete data[key];
      },
    },
  };
}

test('cueBookmarkKey is sync-invariant across manual and AI sync shifts', () => {
  const original = { id: 'a1', start: 12.0, end: 14.0, baseStart: 12.0, baseEnd: 14.0, text: 'Worth a shot.' };
  const shifted = { id: 'a1', start: 12.65, end: 14.65, baseStart: 12.0, baseEnd: 14.0, text: '  Worth a shot.  ' };

  assert.equal(cueBookmarkKey(original), cueBookmarkKey(shifted));
  assert.match(cueBookmarkKey(original), /^[0-9a-f]{8}$/);
  assert.equal(cueBookmarkKey({ start: 1, text: '' }), '');
  assert.equal(cueBookmarkKey(null), '');
});

test('saveEpisodeBookmarks and loadEpisodeBookmarks persist under lp_bookmarks_v2 with platform namespacing', async () => {
  const prevChrome = globalThis.chrome;
  const mockStorage = createMockChromeStorage();
  globalThis.chrome = { storage: mockStorage };

  try {
    const disneyPath = '/ko-kr/play/b9e8639c-a245-4c52-be53-c99e38d65318';
    const netflixPath = '/watch/81234567';

    await saveEpisodeBookmarks(disneyPath, ['k1', 'k2', 'k1'], 'disney');
    await saveEpisodeBookmarks(netflixPath, ['n1'], 'netflix');

    const rawStore = mockStorage.data[BOOKMARKS_STORAGE_KEY];
    assert.ok(rawStore['disney:b9e8639c-a245-4c52-be53-c99e38d65318']);
    assert.ok(rawStore['netflix:81234567']);
    assert.deepEqual(Array.from(await loadEpisodeBookmarks(disneyPath, 'disney')), ['k1', 'k2']);
    assert.deepEqual(Array.from(await loadEpisodeBookmarks(netflixPath, 'netflix')), ['n1']);

    // Saving empty set removes only that episode
    await saveEpisodeBookmarks(disneyPath, [], 'disney');
    assert.equal(mockStorage.data[BOOKMARKS_STORAGE_KEY]['disney:b9e8639c-a245-4c52-be53-c99e38d65318'], undefined);
    assert.deepEqual(Array.from(await loadEpisodeBookmarks(netflixPath, 'netflix')), ['n1']);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('trimBookmarkStore enforces fair per-platform LRU cap without cross-platform eviction', () => {
  const store = {
    'disney:ep-old': { keys: ['d1'], updatedAt: 10 },
    'disney:ep-new': { keys: ['d2'], updatedAt: 20 },
    'netflix:10001': { keys: ['n1'], updatedAt: 100 },
    'netflix:10002': { keys: ['n2'], updatedAt: 200 },
    'netflix:10003': { keys: ['n3'], updatedAt: 300 },
  };

  const trimmed = trimBookmarkStore(store, 2);
  // Both Disney+ episodes survive even though all Netflix entries are newer
  assert.ok(trimmed['disney:ep-old']);
  assert.ok(trimmed['disney:ep-new']);
  // Netflix is trimmed to its 2 newest
  assert.equal(trimmed['netflix:10001'], undefined);
  assert.ok(trimmed['netflix:10002']);
  assert.ok(trimmed['netflix:10003']);
});

test('computeBookmarkClipRange and buildBookmarkClips merge contiguous starred cues within 1.5s gap', () => {
  const cues = [
    { id: 'c0', start: 10.0, end: 12.0, baseStart: 10.0, text: 'Line zero' },
    { id: 'c1', start: 13.0, end: 15.0, baseStart: 13.0, text: 'Line one' }, // gap 1.0s <= 1.5s -> merged
    { id: 'c2', start: 16.5, end: 18.0, baseStart: 16.5, text: 'Line two' }, // gap 1.5s <= 1.5s -> merged
    { id: 'c3', start: 20.0, end: 22.0, baseStart: 20.0, text: 'Line three' }, // gap 2.0s > 1.5s -> split
    { id: 'c4', start: 22.5, end: 24.0, baseStart: 22.5, text: 'Unstarred' },
    { id: 'c5', start: 24.5, end: 26.0, baseStart: 24.5, text: 'Line five' },
  ];
  const starred = new Set([
    cueBookmarkKey(cues[0]),
    cueBookmarkKey(cues[1]),
    cueBookmarkKey(cues[2]),
    cueBookmarkKey(cues[3]),
    cueBookmarkKey(cues[5]),
  ]);

  const firstRange = computeBookmarkClipRange(cues, 0, starred);
  assert.deepEqual(firstRange, {
    start: 10.0,
    end: 18.0,
    cueId: 'c0',
    startIndex: 0,
    endIndex: 2,
    cueCount: 3,
  });

  const clips = buildBookmarkClips(cues, starred);
  assert.equal(clips.length, 3);
  assert.equal(clips[0].start, 10.0);
  assert.equal(clips[0].end, 18.0);
  assert.equal(clips[1].start, 20.0);
  assert.equal(clips[1].end, 22.0);
  assert.equal(clips[2].start, 24.5);
  assert.equal(clips[2].end, 26.0);
});

test('createBookmarkClipTracker supports numeric tail and options object with SUBTITLE_REPLAY_STOP_TAIL_SEC', () => {
  assert.equal(SUBTITLE_REPLAY_STOP_TAIL_SEC, -0.025);

  const defaultTracker = createBookmarkClipTracker({ id: 'clip1', start: 10.0, end: 12.0 }, 7, 1000);
  assert.equal(defaultTracker.token, 7);
  assert.equal(defaultTracker.stopAt, 12.0 + BOOKMARK_CLIP_STOP_TAIL_SEC);
  assert.equal(defaultTracker.isSubtitleReplay, false);

  const replayTracker = createBookmarkClipTracker(
    { id: 'cue1', start: 10.0, end: 12.0 },
    8,
    2000,
    { stopTailSec: SUBTITLE_REPLAY_STOP_TAIL_SEC, isSubtitleReplay: true }
  );
  assert.equal(replayTracker.isSubtitleReplay, true);
  assert.equal(replayTracker.stopAt, 12.0 + SUBTITLE_REPLAY_STOP_TAIL_SEC);

  // Lower bound guard for ultra-short clips
  const tinyTracker = createBookmarkClipTracker(
    { id: 'tiny', start: 10.0, end: 10.05 },
    9,
    3000,
    { stopTailSec: -0.2, isSubtitleReplay: true }
  );
  assert.equal(tinyTracker.stopAt, 10.08);
});

test('stepBookmarkClipTracker manages wait, single resume retry, auto-pause, user pause cancel, and landing timeout', () => {
  const tracker = createBookmarkClipTracker({ id: 'c1', start: 20.0, end: 22.0 }, 1, 1000);
  assert.equal(stepBookmarkClipTracker(tracker, { currentTime: 20.0, paused: false, nowMs: 1100 }), 'wait');

  tracker.armed = true;
  tracker.armedAt = 1200;

  // Before landing in window -> wait
  assert.equal(stepBookmarkClipTracker(tracker, { currentTime: 5.0, paused: true, nowMs: 1300 }), 'wait');
  assert.equal(tracker.enteredClip, false);

  // Lands in clip window while paused -> requests resume once
  assert.equal(stepBookmarkClipTracker(tracker, { currentTime: 20.0, paused: true, nowMs: 1400 }), 'resume');
  assert.equal(tracker.enteredClip, true);
  assert.equal(tracker.resumeRetried, true);

  // Playing inside clip -> wait
  assert.equal(stepBookmarkClipTracker(tracker, { currentTime: 21.0, paused: false, nowMs: 2400 }), 'wait');
  assert.equal(tracker.sawPlaying, true);

  // Reaches stopAt -> auto-pause
  assert.equal(stepBookmarkClipTracker(tracker, { currentTime: 22.1, paused: false, nowMs: 3500 }), 'pause');

  // If user pauses mid-clip after playback began -> cancel
  const userPaused = createBookmarkClipTracker({ id: 'c2', start: 20.0, end: 22.0 }, 2, 1000);
  userPaused.armed = true;
  stepBookmarkClipTracker(userPaused, { currentTime: 20.5, paused: false, nowMs: 1100 });
  assert.equal(stepBookmarkClipTracker(userPaused, { currentTime: 21.0, paused: true, nowMs: 1600 }), 'cancel');

  // Landing timeout exceeds BOOKMARK_CLIP_LANDING_TIMEOUT_MS -> cancel
  const timedOut = createBookmarkClipTracker({ id: 'c3', start: 50.0, end: 52.0 }, 3, 1000);
  timedOut.armed = true;
  assert.equal(
    stepBookmarkClipTracker(timedOut, {
      currentTime: 5.0,
      paused: false,
      nowMs: 1000 + BOOKMARK_CLIP_LANDING_TIMEOUT_MS + 1,
    }),
    'cancel'
  );
});

test('shouldCancelBookmarkClipOnSeek cancels user seeks and honors 5s GOP tolerance on timeline seeks', () => {
  const tracker = createBookmarkClipTracker({ id: 'c1', start: 30.0, end: 33.0 }, 1, 1000);

  // User seek always cancels, even inside the clip
  assert.equal(shouldCancelBookmarkClipOnSeek(tracker, { owner: 'user', targetTime: 30.5 }), true);

  // Timeline seek up to 5.0s before start (GOP keyframe landing tolerance) does NOT cancel
  assert.equal(shouldCancelBookmarkClipOnSeek(tracker, { owner: 'timeline', targetTime: 25.0 }), false);
  assert.equal(shouldCancelBookmarkClipOnSeek(tracker, { owner: 'timeline', targetTime: 30.0 }), false);
  assert.equal(shouldCancelBookmarkClipOnSeek(tracker, { owner: 'timeline', targetTime: tracker.stopAt + 0.4 }), false);

  // Far timeline jumps outside [start - 5.0, stopAt + 0.5] DO cancel
  assert.equal(shouldCancelBookmarkClipOnSeek(tracker, { owner: 'timeline', targetTime: 24.5 }), true);
  assert.equal(shouldCancelBookmarkClipOnSeek(tracker, { owner: 'timeline', targetTime: 40.0 }), true);
});

test('resolveBookmarkSeekTarget replays just-finished clip on first previous/repeat and steps on second previous or next', () => {
  const clips = [
    { id: 'b0', cueId: 'b0', start: 10.0, end: 12.0, startIndex: 0, endIndex: 0, text: 'First' },
    { id: 'b1', cueId: 'b1', start: 20.0, end: 23.0, startIndex: 2, endIndex: 3, text: 'Second' },
    { id: 'b2', cueId: 'b2', start: 40.0, end: 42.0, startIndex: 6, endIndex: 6, text: 'Third' },
  ];

  // Immediately after b1 auto-paused at 23.08s:
  // 1st previous replays b1; repeat replays b1; next advances to b2
  assert.equal(
    resolveBookmarkSeekTarget(clips, { time: 23.08, finishedClip: clips[1], direction: 'previous' }).id,
    'b1'
  );
  assert.equal(
    resolveBookmarkSeekTarget(clips, { time: 23.08, finishedClip: clips[1], direction: 'repeat' }).id,
    'b1'
  );
  assert.equal(
    resolveBookmarkSeekTarget(clips, { time: 23.08, finishedClip: clips[1], direction: 'next' }).id,
    'b2'
  );

  // 2nd consecutive previous (finishedClip cleared, activeAnchor='b1') steps back to b0
  assert.equal(
    resolveBookmarkSeekTarget(clips, { time: 20.1, activeAnchor: 'b1', finishedClip: null, direction: 'previous' }).id,
    'b0'
  );
});

test('resolveBookmarkPanelHighlightIndex holds finished bookmark clip highlight across +0.08s auto-pause tail', () => {
  const cues = [
    { id: 'c0', start: 10.0, end: 12.0, text: 'Starred 1' },
    { id: 'c1', start: 12.5, end: 14.5, text: 'Starred 2' },
    { id: 'c2', start: 14.55, end: 17.0, text: 'Unstarred next' },
  ];
  const finishedClip = {
    id: 'c0',
    start: 10.0,
    end: 14.5,
    startIndex: 0,
    endIndex: 1,
  };

  // Stopped in gap (raw = -1) -> keeps last cue of finished clip (index 1) highlighted
  assert.equal(
    resolveBookmarkPanelHighlightIndex(cues, -1, {
      bookmarkFilterActive: true,
      currentTime: 14.58,
      finishedClip,
    }),
    1
  );

  // Stopped slightly inside hidden unstarred next cue (raw = 2) -> keeps index 1 highlighted
  assert.equal(
    resolveBookmarkPanelHighlightIndex(cues, 2, {
      bookmarkFilterActive: true,
      currentTime: 14.58,
      finishedClip,
    }),
    1
  );

  // During +0.08s audio tail right before pause triggers -> avoids 1-frame flicker
  assert.equal(
    resolveBookmarkPanelHighlightIndex(cues, -1, {
      bookmarkFilterActive: true,
      currentTime: 14.54,
      activeClip: { ...finishedClip, stopAt: 14.58, isSubtitleReplay: false },
    }),
    1
  );

  // Bookmark filter OFF or playback resumed (finishedClip = null) -> returns live raw index
  assert.equal(
    resolveBookmarkPanelHighlightIndex(cues, -1, {
      bookmarkFilterActive: false,
      currentTime: 14.58,
      finishedClip,
    }),
    -1
  );
  assert.equal(
    resolveBookmarkPanelHighlightIndex(cues, 2, {
      bookmarkFilterActive: true,
      currentTime: 15.0,
      finishedClip: null,
    }),
    2
  );
});
