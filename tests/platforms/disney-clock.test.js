import test from 'node:test';
import assert from 'node:assert/strict';

import { DisneyClock } from '../../src/platforms/disney/clock.js';

function createFakeTimers() {
  let now = 1000;
  let seq = 1;
  const intervals = new Map();
  const timeouts = new Map();

  return {
    now: () => now,
    advance(ms) {
      now += ms;
      // Fire due timeouts
      for (const [id, t] of Array.from(timeouts.entries())) {
        if (t.at <= now) {
          timeouts.delete(id);
          t.fn();
        }
      }
      // Fire due intervals
      for (const [id, it] of Array.from(intervals.entries())) {
        while (intervals.has(id) && it.nextAt <= now) {
          it.nextAt += it.ms;
          it.fn();
        }
      }
    },
    setInterval(fn, ms) {
      const id = seq++;
      intervals.set(id, { fn, ms, nextAt: now + ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      const id = seq++;
      timeouts.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
  };
}

function createMockVideo(overrides = {}) {
  const listeners = new Map();
  return {
    currentTime: 0,
    duration: 1800,
    paused: false,
    seeking: false,
    playbackRate: 1,
    readyState: 4,
    currentSrc: 'blob:https://www.disneyplus.com/1',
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
    ...overrides,
  };
}

function createClockHarness(video = createMockVideo()) {
  const timers = createFakeTimers();
  const posted = [];
  let videos = video ? [video] : [];
  const doc = {
    querySelectorAll(sel) {
      if (sel === 'video') return videos;
      return [];
    },
  };
  const clock = new DisneyClock({
    windowRef: null,
    documentRef: doc,
    now: timers.now,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    getPathname: () => '/ko-kr/play/ep-uuid-1',
    postMessage: (m) => posted.push(m),
  });
  clock.start();
  return {
    clock,
    timers,
    posted,
    video,
    setVideos(next) {
      videos = next;
    },
  };
}

test('1. DisneyClock applies bounded delta interpolation while playing and computes content-to-raw offset', () => {
  const video = createMockVideo({ currentTime: 100.0, paused: false, seeking: false });
  const { clock } = createClockHarness(video);

  // Content time = 10.0, raw <video> time = 100.0 -> offset = -90.0
  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 10.0, rawTime: 100.0, duration: 1800, paused: false, seeking: false, state: 'PLAYING', sampledAt: 1000, hasSession: true },
  });
  assert.equal(clock.getContentToRawOffset(), -90.0);
  assert.equal(clock.getTime(), 10.0);

  // Advance video by +0.45s (< 2s) -> interpolated to 10.45s
  video.currentTime = 100.45;
  assert.ok(Math.abs(clock.getTime() - 10.45) < 1e-9);

  // Delta >= 2s or < 0s is NOT extrapolated
  video.currentTime = 102.5;
  assert.equal(clock.getTime(), 10.0);
  video.currentTime = 99.5;
  assert.equal(clock.getTime(), 10.0);

  clock.destroy();
});

test('2. DisneyClock stationaryPause guard prevents Hive timeline extrapolation drift while paused', () => {
  const video = createMockVideo({ currentTime: 50.0, paused: true, seeking: false });
  const { clock } = createClockHarness(video);

  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 50.0, rawTime: 50.0, paused: true, seeking: false, state: 'PAUSED', sampledAt: 1000, hasSession: true },
  });
  assert.equal(clock.getTime(), 50.0);

  // Hive extrapolates snapshot.time forward while video is paused and rawTime is unchanged -> clamped to 50.0
  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 50.4, rawTime: 50.0, paused: true, seeking: false, state: 'PAUSED', sampledAt: 1300, hasSession: true },
  });
  assert.equal(clock.getTime(), 50.0);

  // When rawTime genuinely moves while paused (e.g. scrub), stationaryPause updates
  video.currentTime = 60.0;
  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 60.0, rawTime: 60.0, paused: true, seeking: false, state: 'PAUSED', sampledAt: 1600, hasSession: true },
  });
  assert.equal(clock.getTime(), 60.0);

  clock.destroy();
});

test('3. DisneyClock 2-slot serialized seek queue supersedes pending seek and chains only the latest intent', async () => {
  const video = createMockVideo({ currentTime: 10.0, paused: false, seeking: false });
  const { clock, timers, posted } = createClockHarness(video);

  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 10.0, rawTime: 10.0, paused: false, seeking: false, state: 'PLAYING', sampledAt: 1000, hasSession: true },
  });

  const p1 = clock.seek(20.0);
  const p2 = clock.seek(30.0); // becomes pendingSeek
  const p3 = clock.seek(40.0); // supersedes p2

  const r2 = await p2;
  assert.equal(r2.status, 'superseded');
  assert.equal(r2.targetTime, 30.0);

  // Only 1 seek command sent so far (for 20.0)
  const seekCmds1 = posted.filter((m) => m.command === 'seek');
  assert.equal(seekCmds1.length, 1);
  assert.equal(seekCmds1[0].time, 20.0);

  // Accept & land seek 1 at 20.0
  video.currentTime = 20.0;
  clock.ingestBridgeMessage({
    type: 'command-result',
    requestId: seekCmds1[0].requestId,
    ok: true,
    snapshot: { time: 20.0, rawTime: 20.0, paused: false, seeking: false, state: 'PLAYING', sampledAt: 1050, hasSession: true },
  });
  timers.advance(150);

  const r1 = await p1;
  assert.equal(r1.status, 'settled');
  assert.equal(r1.targetTime, 20.0);

  // Now pendingSeek (40.0) should automatically fire
  const seekCmds2 = posted.filter((m) => m.command === 'seek');
  assert.equal(seekCmds2.length, 2);
  assert.equal(seekCmds2[1].time, 40.0);

  video.currentTime = 40.0;
  clock.ingestBridgeMessage({
    type: 'command-result',
    requestId: seekCmds2[1].requestId,
    ok: true,
    snapshot: { time: 40.0, rawTime: 40.0, paused: false, seeking: false, state: 'PLAYING', sampledAt: 1250, hasSession: true },
  });
  timers.advance(150);

  const r3 = await p3;
  assert.equal(r3.status, 'settled');
  assert.equal(r3.targetTime, 40.0);

  clock.destroy();
});

test('4. DisneyClock handles command rejection, superseded-by-user cancellation, and 8s seek timeout', async () => {
  const { clock, timers, posted } = createClockHarness();

  // Command rejected with generic error -> 'failed'
  const pFail = clock.seek(15.0);
  const req1 = posted.findLast((m) => m.command === 'seek').requestId;
  clock.ingestBridgeMessage({ type: 'command-result', requestId: req1, ok: false, error: 'no-session' });
  const rFail = await pFail;
  assert.equal(rFail.status, 'failed');
  assert.equal(rFail.reason, 'no-session');

  // Command rejected with superseded-by-user -> 'cancelled'
  const pCancel = clock.seek(25.0);
  const req2 = posted.findLast((m) => m.command === 'seek').requestId;
  clock.ingestBridgeMessage({ type: 'command-result', requestId: req2, ok: false, error: 'superseded-by-user' });
  const rCancel = await pCancel;
  assert.equal(rCancel.status, 'cancelled');

  // Never answered -> 8000ms watchdog resolves as 'timeout'
  const pTimeout = clock.seek(35.0);
  timers.advance(8000);
  const rTimeout = await pTimeout;
  assert.equal(rTimeout.status, 'timeout');

  clock.destroy();
});

test('5. DisneyClock user-seek cancels active/pending seeks while timeline owner during active seek preserves 2-stage seek', async () => {
  const { clock, timers, posted } = createClockHarness();
  const userSeeks = [];
  clock.onUserSeek((ev) => userSeeks.push(ev));

  const pActive = clock.seek(50.0);
  const reqId = posted.findLast((m) => m.command === 'seek').requestId;
  clock.ingestBridgeMessage({ type: 'command-result', requestId: reqId, ok: true });

  // Internal 2-stage player adjustment ('timeline') during active seek must NOT cancel
  clock.ingestBridgeMessage({ type: 'user-seek', owner: 'timeline', targetTime: 49.8 });
  assert.equal(userSeeks.length, 0);

  // Explicit user scrub ('user') cancels active + pending seeks and notifies listeners
  const pPending = clock.seek(60.0);
  clock.ingestBridgeMessage({ type: 'user-seek', owner: 'user', targetTime: 120.0 });

  const [rActive, rPending] = await Promise.all([pActive, pPending]);
  assert.equal(rActive.status, 'cancelled');
  assert.equal(rPending.status, 'cancelled');
  assert.equal(userSeeks.length, 1);
  assert.equal(userSeeks[0].owner, 'user');
  assert.equal(userSeeks[0].targetTime, 120.0);

  timers.advance(100);
  clock.destroy();
});

test('6. DisneyClock detects implicit timeline jumps when idle and emits timeline owner event', () => {
  const video = createMockVideo({ currentTime: 10.0, paused: false, seeking: false });
  const { clock } = createClockHarness(video);
  const jumps = [];
  clock.onUserSeek((ev) => jumps.push(ev));

  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 10.0, rawTime: 10.0, paused: false, seeking: false, state: 'PLAYING', sampledAt: 1000, hasSession: true },
  });
  // Backward jump (-5s) when no extension seek is active -> emits timeline jump
  video.currentTime = 5.0;
  clock.ingestBridgeMessage({
    type: 'clock',
    snapshot: { time: 5.0, rawTime: 5.0, paused: false, seeking: false, state: 'PLAYING', sampledAt: 1100, hasSession: true },
  });

  assert.equal(jumps.length, 1);
  assert.deepEqual(jumps[0], { owner: 'timeline', targetTime: 5.0 });
  clock.destroy();
});

test('7. DisneyClock handles <video> replacement resilience, pause/resume Promise parity, and clean destroy', async () => {
  const v1 = createMockVideo({ currentTime: 12.0, paused: false });
  const v2 = createMockVideo({ currentTime: 99.0, paused: false });
  const { clock, timers, posted, setVideos } = createClockHarness(v1);

  const changes = [];
  clock.onVideoChange((v) => changes.push(v));
  assert.equal(clock.getVideo(), v1);

  // Swap DOM <video> and advance poll interval (750ms)
  setVideos([v2]);
  timers.advance(750);
  assert.equal(clock.getVideo(), v2);
  assert.deepEqual(changes, [v2]);

  clock.pause();
  assert.equal(posted.at(-1).command, 'pause');

  const resumePromise = clock.resume();
  assert.ok(resumePromise instanceof Promise);
  await resumePromise;
  assert.equal(posted.at(-1).command, 'resume');

  // destroy clears listeners & video reference
  clock.destroy();
  assert.equal(clock.getVideo(), null);
});
