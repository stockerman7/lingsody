import test from 'node:test';
import assert from 'node:assert/strict';

import { NetflixSubtitleAdapter } from '../../src/platforms/netflix/adapter.js';

const EN_TTML = `<?xml version="1.0" encoding="utf-8"?>
<tt ttp:tickRate="10000000" xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter">
  <body><div>
    <p begin="20000000t" end="40000000t">Hello Netflix world</p>
    <p begin="60000000t" end="85000000t">Let us figure this out</p>
  </div></body>
</tt>`;

const EN_CC_TTML = `<?xml version="1.0" encoding="utf-8"?>
<tt ttp:tickRate="10000000" xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter">
  <body><div>
    <p begin="20000000t" end="40000000t">[music] Hello Netflix CC</p>
  </div></body>
</tt>`;

const KO_VTT = `WEBVTT

00:00:02.000 --> 00:00:04.000
안녕하세요 넷플릭스
`;

function flushAsync() {
  return new Promise((r) => setTimeout(r, 15));
}

function createMockDoc() {
  const elementsById = new Map();
  const head = {
    appendChild(el) {
      el.parentNode = head;
      if (el.id) elementsById.set(el.id, el);
    },
    removeChild(el) {
      if (el.id) elementsById.delete(el.id);
      el.parentNode = null;
    },
  };
  return {
    head,
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '', parentNode: null };
    },
  };
}

test('1. NetflixSubtitleAdapter loads direct + lazy URL tracks, suppresses native CSS, and parses IMSC/VTT', async () => {
  const posted = [];
  const doc = createMockDoc();
  const resources = {
    'https://nflxvideo.net/en.xml': EN_TTML,
    'https://nflxvideo.net/ko-lazy.vtt': KO_VTT,
  };

  const adapter = new NetflixSubtitleAdapter({
    windowRef: null,
    documentRef: doc,
    getPathname: () => '/watch/81234567',
    getHref: () => 'https://www.netflix.com/watch/81234567',
    postMessage: (m) => posted.push(m),
    fetchResource: async (url) => resources[url],
  });
  adapter.start();

  // Native .player-timedtext CSS suppression injected immediately
  assert.ok(doc.getElementById('nlp-hide-native-subtitles'));

  adapter.setPreferences({ primary: 'en', secondary: 'ko' });

  const reqTracks = posted.find((m) => m.type === 'get-tracks');
  assert.ok(reqTracks);

  adapter.ingestBridgeMessage({
    type: 'tracks-data',
    requestId: reqTracks.requestId,
    movieId: '81234567',
    ok: true,
    tracks: [
      {
        trackId: 't-en',
        language: 'en',
        bcp47: 'en',
        label: 'English',
        url: 'https://nflxvideo.net/en.xml',
        extension: 'nfimsc',
      },
      {
        trackId: 't-ko',
        language: 'ko',
        bcp47: 'ko',
        label: 'Korean',
        url: 'lazy',
        extension: 'nfvtt',
      },
    ],
  });
  await flushAsync();

  // Primary (direct URL) is immediately ready
  let st = adapter.getState();
  assert.equal(st.primary.status, 'ready');
  assert.equal(st.primary.alignmentSource, 'direct');
  assert.equal(st.primary.cues.length, 2);
  assert.equal(st.primary.cues[0].text, 'Hello Netflix world');

  // Secondary ('lazy') sent resolve-lazy-url to MAIN bridge
  const lazyReq = posted.find((m) => m.type === 'resolve-lazy-url' && m.trackId === 't-ko');
  assert.ok(lazyReq);

  adapter.ingestBridgeMessage({
    type: 'lazy-url-result',
    requestId: lazyReq.requestId,
    trackId: 't-ko',
    ok: true,
    url: 'https://nflxvideo.net/ko-lazy.vtt',
  });
  await flushAsync();

  st = adapter.getState();
  assert.equal(st.secondary.status, 'ready');
  assert.equal(st.secondary.cues.length, 1);
  assert.equal(st.secondary.cues[0].text, '안녕하세요 넷플릭스');

  adapter.destroy();
  assert.equal(doc.getElementById('nlp-hide-native-subtitles'), null);
});

test('2. NetflixSubtitleAdapter resets state on SPA /watch/{id} transition and rejects stale responses', async () => {
  let pathname = '/watch/81000001';
  let href = 'https://www.netflix.com/watch/81000001';
  const posted = [];

  const adapter = new NetflixSubtitleAdapter({
    windowRef: null,
    documentRef: createMockDoc(),
    getPathname: () => pathname,
    getHref: () => href,
    postMessage: (m) => posted.push(m),
    fetchResource: async () => EN_TTML,
  });
  adapter.start();

  const req1 = posted.findLast((m) => m.type === 'get-tracks');
  adapter.ingestBridgeMessage({
    type: 'tracks-data',
    requestId: req1.requestId,
    movieId: '81000001',
    ok: true,
    tracks: [{ trackId: 't1', language: 'en', label: 'English', url: 'https://nflx/1.xml', extension: 'nfimsc' }],
  });
  await flushAsync();
  assert.equal(adapter.getState().generation, 1);
  assert.equal(adapter.getState().primary.cues.length, 2);

  // Navigate to next episode -> requestSync resets caches & bumps generation
  pathname = '/watch/81000002';
  href = 'https://www.netflix.com/watch/81000002';
  adapter.requestSync();

  assert.equal(adapter.getState().generation, 2);
  assert.equal(adapter.getState().tracks.length, 0);
  assert.equal(adapter.getState().primary.cues.length, 0);

  // Stale tracks-data for old movieId 81000001 must be ignored
  adapter.ingestBridgeMessage({
    type: 'tracks-data',
    movieId: '81000001',
    ok: true,
    tracks: [{ trackId: 'stale', language: 'en', label: 'Stale', url: 'https://nflx/stale.xml' }],
  });
  assert.equal(adapter.getState().tracks.length, 0);

  adapter.destroy();
});

test('3. NetflixSubtitleAdapter honors AI Sync toggle and composite preference key "en-cc|English [CC]|"', async () => {
  const posted = [];
  const resources = {
    'https://nflx/en.xml': EN_TTML,
    'https://nflx/en_cc.xml': EN_CC_TTML,
  };

  const adapter = new NetflixSubtitleAdapter({
    windowRef: null,
    documentRef: createMockDoc(),
    getPathname: () => '/watch/81234567',
    getHref: () => 'https://www.netflix.com/watch/81234567',
    postMessage: (m) => posted.push(m),
    fetchResource: async (url) => resources[url],
  });
  adapter.start();
  adapter.setPreferences({ primary: 'en-cc|English [CC]|', secondary: 'none' });

  const req = posted.findLast((m) => m.type === 'get-tracks');
  adapter.ingestBridgeMessage({
    type: 'tracks-data',
    requestId: req.requestId,
    movieId: '81234567',
    ok: true,
    tracks: [
      { trackId: 't-en', language: 'en', bcp47: 'en', label: 'English', url: 'https://nflx/en.xml', isSDH: false },
      {
        trackId: 't-en-cc',
        language: 'en-cc',
        bcp47: 'en',
        label: 'English [CC]',
        url: 'https://nflx/en_cc.xml',
        isSDH: true,
      },
    ],
  });
  await flushAsync();

  let st = adapter.getState();
  assert.equal(st.primary.track.language, 'en-cc');
  assert.equal(st.primary.track.label, 'English [CC]');
  assert.equal(st.primary.cues[0].text, '[music] Hello Netflix CC');
  const baseId = st.primary.cues[0].id;

  // Apply AI Sync (-0.35s) and toggle off/on
  adapter.applyAiSyncResult({ startOffset: -0.35, endOffset: -0.35, matchedCount: 2, model: 'gemini-3.5-transcribe' });
  assert.equal(adapter.getState().primary.cues[0].start, 1.65);
  assert.equal(adapter.getState().primary.cues[0].id, baseId);

  adapter.setAiSyncEnabled(false);
  assert.equal(adapter.getState().primary.cues[0].start, 2.0);
  adapter.setAiSyncEnabled(true);
  assert.equal(adapter.getState().primary.cues[0].start, 1.65);

  adapter.destroy();
});

test('4. NetflixSubtitleAdapter exposes active audioTrack from tracks-data and live audio-track events', async () => {
  const adapter = new NetflixSubtitleAdapter({
    getPathname: () => '/watch/81999999',
    getHref: () => 'https://www.netflix.com/watch/81999999',
    postMessage: () => {},
    fetchFn: async () => ({ ok: true, text: async () => '' }),
  });

  let notifyCount = 0;
  adapter.subscribe(() => {
    notifyCount += 1;
  });

  assert.equal(adapter.getState().audioTrack, null);

  adapter.ingestBridgeMessage({
    type: 'tracks-data',
    ok: true,
    movieId: '81999999',
    audioTrack: { trackId: 'a-en', language: 'en', label: 'English [Original]' },
    tracks: [
      { trackId: 't-en', language: 'en', label: 'English', url: 'lazy' },
    ],
  });
  assert.deepEqual(adapter.getState().audioTrack, {
    trackId: 'a-en',
    language: 'en',
    label: 'English [Original]',
  });

  // Live switch to Korean dubbing updates state & notifies
  const beforeSwitch = notifyCount;
  adapter.ingestBridgeMessage({
    type: 'audio-track',
    movieId: '81999999',
    audioTrack: { trackId: 'a-ko', language: 'ko', label: '한국어' },
  });
  assert.equal(adapter.getState().audioTrack.language, 'ko');
  assert.ok(notifyCount > beforeSwitch);

  // Stale movieId audio event is ignored
  adapter.ingestBridgeMessage({
    type: 'audio-track',
    movieId: '99999999',
    audioTrack: { trackId: 'a-ja', language: 'ja', label: '日本語' },
  });
  assert.equal(adapter.getState().audioTrack.language, 'ko');

  // Episode reset clears audioTrack
  adapter.resetForEpisodeChange();
  assert.equal(adapter.getState().audioTrack, null);

  adapter.destroy();
});
