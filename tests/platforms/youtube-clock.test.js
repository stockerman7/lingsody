import test from 'node:test';
import assert from 'node:assert/strict';

import { YouTubeClock } from '../../src/platforms/youtube/clock.js';

function createFakeWindow() {
  const listeners = new Set();
  return {
    location: {
      origin: 'https://www.youtube.com',
      pathname: '/watch',
      search: '?v=dQw4w9WgXcQ',
    },
    addEventListener(type, fn) {
      if (type === 'message') listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'message') listeners.delete(fn);
    },
    dispatchMessage(data) {
      const ev = { source: this, origin: 'https://www.youtube.com', data };
      for (const fn of listeners) fn(ev);
    },
  };
}

test('YouTubeClock satisfies contract methods, returns Promise on resume(), and tracks adShowing', async () => {
  const win = createFakeWindow();
  const posted = [];
  const clock = new YouTubeClock({
    windowRef: win,
    documentRef: null,
    postMessage: (m) => posted.push(m),
    getPathname: () => '/watch?v=dQw4w9WgXcQ',
  });
  clock.start();

  try {
    win.dispatchMessage({
      channel: 'ytp:player-bridge',
      direction: 'to-isolated',
      type: 'ready',
      enabled: true,
      videoId: 'dQw4w9WgXcQ',
      adShowing: true,
    });

    assert.equal(clock.isAdShowing(), true);
    assert.equal(clock.getSnapshot().adShowing, true);
    assert.equal(clock.getSnapshot().videoId, 'dQw4w9WgXcQ');

    const resumePromise = clock.resume();
    assert.ok(resumePromise && typeof resumePromise.then === 'function');
    await resumePromise;
    assert.equal(posted.at(-1).command, 'resume');

    clock.pause();
    assert.equal(posted.at(-1).command, 'pause');

    const seekPromise = clock.seek(15.25);
    assert.equal(posted.at(-1).command, 'seek');
    assert.equal(posted.at(-1).time, 15.25);
    clock.destroy();
    const seekRes = await seekPromise;
    assert.equal(seekRes.status, 'cancelled');
  } finally {
    clock.destroy();
  }
});

test('YouTubeClock falls back to canonical movie_player time-state when video.currentTime is stale or offset', () => {
  const win = createFakeWindow();
  let fakeNow = 10000;
  const staleVideo = {
    tagName: 'VIDEO',
    isConnected: true,
    currentTime: 0,
    paused: true,
    readyState: 0,
    playbackRate: 1,
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeDoc = {
    getElementById(id) {
      if (id === 'movie_player') {
        return {
          isConnected: true,
          querySelectorAll: () => [staleVideo],
          querySelector: () => staleVideo,
        };
      }
      return null;
    },
    querySelectorAll: () => [staleVideo],
    querySelector: () => staleVideo,
    addEventListener() {},
    removeEventListener() {},
  };

  const clock = new YouTubeClock({
    windowRef: win,
    documentRef: fakeDoc,
    now: () => fakeNow,
    postMessage: () => {},
    getPathname: () => '/watch?v=dQw4w9WgXcQ',
  });
  clock.start();

  try {
    assert.equal(clock.getTime(), 0);
    assert.equal(clock.isPaused(), true);

    // Bridge reports movie_player playing at 12.5s while <video> is still stale/unstarted at 0s
    win.dispatchMessage({
      channel: 'ytp:player-bridge',
      direction: 'to-isolated',
      type: 'time-state',
      videoId: 'dQw4w9WgXcQ',
      playerTime: 12.5,
      videoTime: 0,
      playerState: 1,
      playbackRate: 1,
      adShowing: false,
    });

    assert.equal(clock.isPaused(), false);
    assert.equal(clock.getTime(), 12.5);

    // 250ms later, smooth interpolation advances to 12.75s
    fakeNow += 250;
    assert.equal(clock.getTime(), 12.75);
  } finally {
    clock.destroy();
  }
});
