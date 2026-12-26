import test from 'node:test';
import assert from 'node:assert/strict';

import {
  hasVisibleSubtitleContent,
  parseNetflixSubtitle,
  parseNetflixTtml,
  parseNetflixVtt,
  parseTtmlTimestampMs,
} from '../../src/platforms/netflix/parser.js';

test('1. parseTtmlTimestampMs supports 3-priority tick (dynamic tickRate), offset, and clock timestamps', () => {
  // 1. Tick unit
  assert.equal(parseTtmlTimestampMs('15000000t', 10_000_000), 1500);
  assert.equal(parseTtmlTimestampMs('2500t', 1000), 2500);
  assert.ok(Number.isNaN(parseTtmlTimestampMs('15000000t'))); // missing tickRate -> NaN

  // 2. Offset unit
  assert.equal(parseTtmlTimestampMs('1.5s'), 1500);
  assert.equal(parseTtmlTimestampMs('750ms'), 750);
  assert.equal(parseTtmlTimestampMs('2m'), 120_000);
  assert.equal(parseTtmlTimestampMs('1h'), 3_600_000);

  // 3. Clock format
  assert.equal(parseTtmlTimestampMs('01:02:03.456'), 3_723_456);
  assert.equal(parseTtmlTimestampMs('02:05.5'), 125_500);
  assert.ok(Number.isNaN(parseTtmlTimestampMs('invalid')));
});

test('2. parseNetflixTtml reads dynamic tickRate, sorts simultaneous lines by tts:origin Y, strips ruby furigana, and skips empty cues', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<tt:tt ttp:tickRate="10000000"
  xmlns:tt="http://www.w3.org/ns/ttml"
  xmlns:ttp="http://www.w3.org/ns/ttml#parameter"
  xmlns:tts="http://www.w3.org/ns/ttml#styling">
  <tt:head>
    <tt:styling>
      <tt:style xml:id="rubyText" tts:ruby="text"/>
      <tt:style xml:id="rubyBase" tts:ruby="base"/>
    </tt:styling>
    <tt:layout>
      <tt:region xml:id="topReg" tts:origin="10% 15%"/>
      <tt:region xml:id="botReg" tts:origin="10% 80%"/>
    </tt:layout>
  </tt:head>
  <tt:body>
    <tt:div>
      <tt:p begin="10000000t" end="30000000t" region="botReg">Bottom line</tt:p>
      <tt:p begin="10000000t" end="30000000t" region="topReg">Top line</tt:p>
      <tt:p begin="4.0s" dur="2.0s">
        <tt:span style="rubyBase">東京</tt:span><tt:span style="rubyText">とうきょう</tt:span><tt:br/>Welcome &amp; enjoy!
      </tt:p>
      <tt:p begin="7.0s" end="8.0s">\u200B\u2063   </tt:p>
    </tt:div>
  </tt:body>
</tt:tt>`;

  const cues = parseNetflixTtml(xml);
  assert.equal(cues.length, 2);

  // Simultaneous cues sorted top-to-bottom by tts:origin Y% (15% before 80%) and merged
  assert.deepEqual(cues[0], {
    start: 1.0,
    end: 3.0,
    text: 'Top line\nBottom line',
  });

  // Ruby reading span omitted (base only), <br/> -> '\n', entity decoded, invisible-only cue skipped
  assert.deepEqual(cues[1], {
    start: 4.0,
    end: 6.0,
    text: '東京\nWelcome & enjoy!',
  });
});

test('3. parseNetflixVtt strips inline escaped timestamps, applies bidi marks, and merges simultaneous cues', () => {
  const vtt = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:03.000',
    'Hello &lt;00:00:01.500&gt;world',
    '',
    '00:00:01.000 --> 00:00:03.000',
    'Second simultaneous line',
    '',
    '00:00:04.000 --> 00:00:05.500',
    '&rlm;שלום',
    '',
    '00:00:06.000 --> 00:00:07.000',
    '\u200B',
  ].join('\n');

  const cues = parseNetflixVtt(vtt);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], {
    start: 1.0,
    end: 3.0,
    text: 'Hello world\nSecond simultaneous line',
  });
  assert.equal(cues[1].start, 4.0);
  assert.equal(cues[1].end, 5.5);
  assert.equal(cues[1].text, '\u202Bשלום\u202C');
});

test('4. parseNetflixSubtitle auto-detects TTML vs VTT and hasVisibleSubtitleContent filters invisible chars', () => {
  const ttml = '<tt ttp:tickRate="1000"><body><div><p begin="1000t" end="2500t">Detected XML</p></div></body></tt>';
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nDetected VTT\n';

  assert.equal(parseNetflixSubtitle(ttml)[0].text, 'Detected XML');
  assert.equal(parseNetflixSubtitle(vtt)[0].text, 'Detected VTT');
  assert.equal(parseNetflixSubtitle(vtt, 'nfvtt')[0].text, 'Detected VTT');
  assert.deepEqual(parseNetflixSubtitle('   '), []);

  assert.equal(hasVisibleSubtitleContent('Hello'), true);
  assert.equal(hasVisibleSubtitleContent(' \u200B\u2063\n\t '), false);
  assert.equal(hasVisibleSubtitleContent(''), false);
});
