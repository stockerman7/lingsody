import test from 'node:test';
import assert from 'node:assert/strict';

import { NetflixClock } from '../../src/platforms/netflix/clock.js';

function createFakeTimers() {
  let now = 1000;
  let seq = 1;
  const intervals = new Map();
  const timeouts = new Map();

  return {
    now: () => now,
    advance(ms) {
      now += ms;
      for (const [id, t] of Array.from(timeouts.entries())) {
        if (t.at <= now) {
          timeouts.delete(id);
          t.fn();
        }
      }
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
    duration: 1200,
    paused: false,
    seeking: false,
    playbackRate: 1,
    readyState: 4,
    isConnected: true,
    currentSrc: 'blob:https://www.netflix.com/1',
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
      return sel === 'video' ? videos : [];
    },
  };
  const clock = new NetflixClock({
    windowRef: null,
    documentRef: doc,
    now: timers.now,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    getPathname: () => '/watch/81234567',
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

test('1. NetflixClock reads <video>.currentTime directly with 0 offset and ingests bridge ready metadata', () => {
  const video = createMockVideo({ currentTime: 42.5, duration: 2400, paused: false, seeking: false });
  const { clock } = createClockHarness(video);

  assert.equal(clock.getTime(), 42.5);
  assert.equal(clock.getContentToRawOffset(), 0);
  assert.equal(clock.isPaused(), false);
  assert.equal(clock.isSeeking(), false);

  clock.ingestBridgeMessage({
    type: 'ready',
    enabled: true,
    sessionId: 'sess-1',
    movieId: 81234567,
  });

  const snap = clock.getSnapshot();
  assert.equal(snap.hasSession, true);
  assert.equal(snap.videoId, '81234567');
  assert.equal(snap.duration, 2400);
  assert.equal(snap.state, 'PLAYING');

  clock.destroy();
});

test('2. NetflixClock 2-slot seek queue clamps target to [0, duration], supersedes pending seek, and recovers on seek-cancelled', async () => {
  const video = createMockVideo({ currentTime: 50.0, duration: 100.0, paused: false });
  const { clock, timers, posted } = createClockHarness(video);

  // Seek beyond duration -> clamped to 100.0
  const p1 = clock.seek(250.0);
  const p2 = clock.seek(20.0); // pending
  const p3 = clock.seek(10.0); // supersedes p2

  const r2 = await p2;
  assert.equal(r2.status, 'superseded');

  const firstSeek = posted.findLast((m) => m.command === 'seek');
  assert.equal(firstSeek.time, 100.0);

  // Settle first seek
  video.currentTime = 100.0;
  clock.ingestBridgeMessage({ type: 'command-result', requestId: firstSeek.requestId, ok: true });
  timers.advance(150);

  const r1 = await p1;
  assert.equal(r1.status, 'settled');
  assert.equal(r1.targetTime, 100.0);

  // Now p3 (10.0) is active -> bridge reports seek-cancelled -> immediate recovery
  clock.ingestBridgeMessage({ type: 'seek-cancelled', reason: 'cadmium-abort' });
  const r3 = await p3;
  assert.equal(r3.status, 'cancelled');
  assert.equal(r3.reason, 'cadmium-abort');

  clock.destroy();
});

test('3. NetflixClock.resume() resolves immediately if already playing and waits for play event when paused', async () => {
  const video = createMockVideo({ paused: false });
  const { clock, posted } = createClockHarness(video);

  // Already playing -> resolves immediately without hanging
  await clock.resume();
  assert.equal(posted.at(-1).command, 'resume');

  // When paused -> waits for 'play' DOM event
  video.paused = true;
  let resolved = false;
  const p = clock.resume().then(() => {
    resolved = true;
  });
  await Promise.resolve();
  assert.equal(resolved, false);

  video.paused = false;
  video.emit('play');
  await p;
  assert.equal(resolved, true);

  clock.destroy();
});

test('4. NetflixClock distinguishes Cadmium 2-phase settle grace window vs user scrubs and timeline jumps', async () => {
  const video = createMockVideo({ currentTime: 10.0, duration: 500.0, paused: false });
  const { clock, timers, posted } = createClockHarness(video);
  const events = [];
  clock.onUserSeek((ev) => events.push(ev));

  // Complete an extension seek from 10.0 -> 30.0
  const p = clock.seek(30.0);
  const reqId = posted.findLast((m) => m.command === 'seek').requestId;
  video.currentTime = 30.0;
  clock.ingestBridgeMessage({ type: 'command-result', requestId: reqId, ok: true });
  timers.advance(150);
  await p;

  // Delayed seeking still near initialTime (10.5s) within 3500ms grace -> ignored
  video.currentTime = 10.5;
  video.emit('seeking');
  assert.equal(events.length, 0);

  // Cadmium 2-phase preciseSeeking near target (29.8s) within grace -> emitted as 'timeline'
  video.currentTime = 29.8;
  video.emit('seeking');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { owner: 'timeline', targetTime: 29.8 });

  // Outside grace window (> 3500ms later) -> emitted as 'user'
  timers.advance(4000);
  video.currentTime = 120.0;
  video.emit('seeking');
  assert.equal(events.length, 2);
  assert.deepEqual(events[1], { owner: 'user', targetTime: 120.0 });

  clock.destroy();
});

test('5. NetflixClock cancels active seeks on <video> replacement and notifies onVideoChange', async () => {
  const v1 = createMockVideo({ currentTime: 10.0 });
  const v2 = createMockVideo({ currentTime: 0.0 });
  const { clock, timers, setVideos } = createClockHarness(v1);
  const videoChanges = [];
  clock.onVideoChange((v) => videoChanges.push(v));

  const pSeek = clock.seek(45.0);

  // Replace <video> element and advance 1000ms poll
  setVideos([v2]);
  timers.advance(1000);

  const res = await pSeek;
  assert.equal(res.status, 'cancelled');
  assert.equal(res.reason, 'video-replaced');
  assert.equal(clock.getVideo(), v2);
  assert.deepEqual(videoChanges, [v2]);

  clock.destroy();
});
