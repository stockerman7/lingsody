import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBalancedMultiLine } from '../../src/ui/overlay.js';

import {
  MIN_CUE_DURATION,
  cleanSubtitleText,
  cueIndexAt,
  decodeHtmlEntities,
  fnv1a,
  formatTimestamp,
  formatTimestampPrecise,
  normalizeCues,
  parseHlsAttributes,
  parseMasterManifest,
  parseMediaPlaylist,
  parseSrt,
  parseSubtitleSegment,
  parseTimecode,
  parseTimestampMap,
  parseVtt,
  resolveUrl,
} from '../../src/core/subtitles.js';

test('parseMasterManifest extracts subtitle tracks, resolves relative URLs, deduplicates, and flags SDH/forced', () => {
  const baseUrl = 'https://cdn.example.com/hls/ep1/master.m3u8';
  const manifest = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",URI="audio_en.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,FORCED=NO,URI="subs/en.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English [CC]",LANGUAGE="en",FORCED=NO,CHARACTERISTICS="public.accessibility.describes-music-and-sound",URI="subs/en_cc.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English [CC]",LANGUAGE="en",FORCED=NO,URI="subs/en_cc.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Korean Forced",LANGUAGE="ko",FORCED=YES,URI="https://cdn.example.com/abs/ko_f.m3u8"',
  ].join('\n');

  const tracks = parseMasterManifest(manifest, baseUrl);
  assert.equal(tracks.length, 3);

  assert.equal(tracks[0].language, 'en');
  assert.equal(tracks[0].label, 'English');
  assert.equal(tracks[0].default, true);
  assert.equal(tracks[0].forced, false);
  assert.equal(tracks[0].isSDH, false);
  assert.equal(tracks[0].url, 'https://cdn.example.com/hls/ep1/subs/en.m3u8');
  assert.match(tracks[0].id, /^[0-9a-f]{8}$/);

  assert.equal(tracks[1].label, 'English [CC]');
  assert.equal(tracks[1].isSDH, true);
  assert.equal(tracks[1].url, 'https://cdn.example.com/hls/ep1/subs/en_cc.m3u8');

  assert.equal(tracks[2].language, 'ko');
  assert.equal(tracks[2].forced, true);
  assert.equal(tracks[2].url, 'https://cdn.example.com/abs/ko_f.m3u8');

  // Helper sanity checks
  assert.equal(resolveUrl('../seg.vtt', 'https://cdn.example.com/a/b/p.m3u8'), 'https://cdn.example.com/a/seg.vtt');
  const attrs = parseHlsAttributes('TYPE=SUBTITLES,NAME="English, US",FORCED=YES');
  assert.equal(attrs.NAME, 'English, US');
  assert.equal(attrs.FORCED, 'YES');
});

test('parseMediaPlaylist accumulates timelineStart, sequence numbers, and discontinuity flags', () => {
  const baseUrl = 'https://cdn.example.com/hls/subs/en.m3u8';
  const playlist = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-MEDIA-SEQUENCE:10',
    '#EXTINF:6.000,',
    'seg_0.vtt',
    '#EXT-X-DISCONTINUITY',
    '#EXTINF:4.500,optional title',
    'seg_1.vtt',
    '#EXT-X-ENDLIST',
  ].join('\n');

  const parsed = parseMediaPlaylist(playlist, baseUrl);
  assert.equal(parsed.targetDuration, 6);
  assert.equal(parsed.mediaSequence, 10);
  assert.equal(parsed.totalDuration, 10.5);
  assert.equal(parsed.segments.length, 2);

  assert.deepEqual(parsed.segments[0], {
    index: 0,
    sequence: 10,
    url: 'https://cdn.example.com/hls/subs/seg_0.vtt',
    duration: 6,
    timelineStart: 0,
    discontinuity: false,
  });
  assert.deepEqual(parsed.segments[1], {
    index: 1,
    sequence: 11,
    url: 'https://cdn.example.com/hls/subs/seg_1.vtt',
    duration: 4.5,
    timelineStart: 6,
    discontinuity: true,
  });
});

test('parseVtt, parseTimestampMap, parseSrt, and parseSubtitleSegment decode entities and strip tags', () => {
  const vtt = [
    '\uFEFFWEBVTT',
    'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:02.000',
    '',
    'NOTE ignored comment block',
    '',
    'STYLE',
    '::cue { color: white; }',
    '',
    '1',
    '00:00:01.500 --> 00:00:03.250 align:center',
    '<i>Hello &amp; welcome</i>',
    'to &#39;Lingsody&#39;!',
    '',
    '01:02.500 --> 01:04.000',
    'Second&nbsp;line &#x2605;',
  ].join('\n');

  const tsMap = parseTimestampMap(vtt);
  assert.ok(tsMap);
  assert.equal(tsMap.mpegts, 900000);
  assert.equal(tsMap.mpegSeconds, 10);
  assert.equal(tsMap.localSeconds, 2);
  assert.equal(tsMap.offset, 8);

  const parsedVtt = parseSubtitleSegment(vtt);
  assert.equal(parsedVtt.timestampMap.offset, 8);
  assert.equal(parsedVtt.cues.length, 2);
  assert.deepEqual(parsedVtt.cues[0], {
    start: 1.5,
    end: 3.25,
    text: "Hello & welcome\nto 'Lingsody'!",
  });
  assert.deepEqual(parsedVtt.cues[1], {
    start: 62.5,
    end: 64,
    text: 'Second line ★',
  });

  const srt = [
    '1',
    '00:00:05,250 --> 00:00:07,500',
    '<b>Line &lt;one&gt;</b>',
    '',
    '2',
    '00:00:08,000 --> 00:00:09,000',
    'Line &quot;two&quot;',
  ].join('\r\n');

  const parsedSrt = parseSubtitleSegment(srt);
  assert.equal(parsedSrt.timestampMap, null);
  assert.equal(parsedSrt.cues.length, 2);
  assert.equal(parsedSrt.cues[0].start, 5.25);
  assert.equal(parsedSrt.cues[0].end, 7.5);
  assert.equal(parsedSrt.cues[0].text, 'Line <one>');
  assert.equal(parsedSrt.cues[1].text, 'Line "two"');

  assert.equal(parseSrt('').cues.length, 0);
  assert.equal(parseVtt('').cues.length, 0);
  assert.equal(parseTimecode('01:02:03.500'), 3723.5);
  assert.equal(decodeHtmlEntities('&amp;&lt;&gt;&apos;&quot;'), '&<>\'"');
  assert.equal(cleanSubtitleText('<c.yellow>  Hi   there </c>'), 'Hi there');
});

test('normalizeCues preserves sync-invariant ID and attaches legacyId only when shifted >= 0.005s', () => {
  const unshifted = normalizeCues([
    { start: 10.0, end: 12.0, baseStart: 10.0, baseEnd: 12.0, text: 'Hello world' },
    // Tiny floating-point jitter (< 0.005s) must NOT create legacyId
    { start: 20.002, end: 22.002, baseStart: 20.0, baseEnd: 22.0, text: 'Jitter free' },
    // Short cue gets clamped to MIN_CUE_DURATION
    { start: 30.0, end: 30.02, text: 'Brief' },
    // Contiguous duplicate split across progressive segments gets merged
    { start: 40.0, end: 41.0, baseStart: 40.0, baseEnd: 41.0, text: 'Split line' },
    { start: 41.02, end: 42.5, baseStart: 41.02, baseEnd: 42.5, text: 'Split line' },
  ]);

  assert.equal(unshifted.length, 4);
  assert.equal(unshifted[0].id, fnv1a('10.000|12.000|Hello world'));
  assert.equal(unshifted[0].legacyId, undefined);
  assert.equal(unshifted[1].legacyId, undefined);
  assert.equal(unshifted[2].end, 30.0 + MIN_CUE_DURATION);
  assert.equal(unshifted[3].start, 40.0);
  assert.equal(unshifted[3].end, 42.5);

  // Shifted by +0.50s (>= 0.005s): id stays identical to unshifted, legacyId captures shifted key
  const shifted = normalizeCues([
    { start: 10.5, end: 12.5, baseStart: 10.0, baseEnd: 12.0, text: 'Hello world' },
  ]);
  assert.equal(shifted.length, 1);
  assert.equal(shifted[0].id, unshifted[0].id);
  assert.equal(shifted[0].legacyId, fnv1a('10.500|12.500|Hello world'));
  assert.notEqual(shifted[0].legacyId, shifted[0].id);
});

test('cueIndexAt finds active cues via binary search, handles boundaries, gaps, and overlaps', () => {
  const cues = normalizeCues([
    { start: 2.0, end: 4.0, text: 'First' },
    { start: 5.0, end: 8.0, text: 'Second' },
    { start: 6.0, end: 7.0, text: 'Nested overlap' },
    { start: 10.0, end: 12.0, text: 'Third' },
  ]);

  assert.equal(cueIndexAt(cues, 1.999), -1);
  assert.equal(cueIndexAt(cues, 2.0), 0);
  assert.equal(cueIndexAt(cues, 3.999), 0);
  assert.equal(cueIndexAt(cues, 4.0), -1); // half-open [start, end)
  assert.equal(cueIndexAt(cues, 4.5), -1); // gap
  assert.equal(cueIndexAt(cues, 5.5), 1);
  assert.equal(cueIndexAt(cues, 6.5), 2); // latest overlapping cue
  assert.equal(cueIndexAt(cues, 7.5), 1); // falls back to still-active earlier overlapping cue
  assert.equal(cueIndexAt(cues, 10.0), 3);
  assert.equal(cueIndexAt(cues, 12.0), -1);
  assert.equal(cueIndexAt([], 1.0), -1);
  assert.equal(cueIndexAt(cues, NaN), -1);
});

test('fnv1a determinism and timestamp formatters', () => {
  const h1 = fnv1a('10.000|12.000|Hello');
  const h2 = fnv1a('10.000|12.000|Hello');
  const h3 = fnv1a('10.000|12.000|World');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.match(h1, /^[0-9a-f]{8}$/);

  assert.equal(formatTimestamp(65), '01:05');
  assert.equal(formatTimestamp(3661), '1:01:01');
  assert.equal(formatTimestamp(-5), '00:00');
  assert.equal(formatTimestampPrecise(65.246), '01:05.25');
  assert.equal(formatTimestampPrecise(3661.05), '1:01:01.05');
});

test('formatBalancedMultiLine wraps long flat lines into balanced explicit lines without touching native breaks', () => {
  // Existing explicit newline (Disney+/Netflix) is preserved untouched
  assert.equal(
    formatBalancedMultiLine('Charles, I really think you need\nto see an audiologist.'),
    'Charles, I really think you need\nto see an audiologist.'
  );

  // Short line (<= 44 chars) stays single line
  assert.equal(
    formatBalancedMultiLine(">> Okay, well then. So, you know, there's"),
    ">> Okay, well then. So, you know, there's"
  );

  // Long flat YouTube line splits cleanly near midpoint so box shrinks tightly around wrapped lines
  const wrapped = formatBalancedMultiLine(
    '>> All since the $64,000 question were the big scandal. Yeah.'
  );
  const lines = wrapped.split('\n');
  assert.equal(lines.length, 2);

  // ~95-char sentence fits into 2 wider balanced lines instead of a cramped 3-line column
  const wideTwoLines = formatBalancedMultiLine(
    'This is a fairly long subtitle line that should wrap comfortably into two clean lines instead.'
  );
  assert.equal(wideTwoLines.split('\n').length, 2);
  assert.equal(lines.join(' '), '>> All since the $64,000 question were the big scandal. Yeah.');
  assert.ok(Math.abs(lines[0].length - lines[1].length) <= 8);
});
