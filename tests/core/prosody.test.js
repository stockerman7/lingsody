import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyStress,
  clearProsodyCache,
  computeRhythmTransitionMs,
  estimateSyllables,
  estimateWordTimings,
  findActiveWordBeatIndex,
  isEnglishAudioTrack,
  isRhythmLanguageEligible,
} from '../../src/core/prosody.js';
import { mapChunksToTokens, tokenizeSubtitleText } from '../../src/core/chunk-engine.js';

test('estimateSyllables handles simple words, silent endings, contractions, hiatus, and hyphenated compounds', () => {
  assert.equal(estimateSyllables('cat'), 1);
  assert.equal(estimateSyllables('make'), 1);
  assert.equal(estimateSyllables('walked'), 1);
  assert.equal(estimateSyllables('wanted'), 2);
  assert.equal(estimateSyllables("don't"), 1);
  assert.equal(estimateSyllables("didn't"), 2);
  assert.equal(estimateSyllables("couldn't"), 2);
  assert.equal(estimateSyllables("I've"), 1);
  assert.equal(estimateSyllables('piano'), 3);
  assert.equal(estimateSyllables('video'), 3);
  assert.equal(estimateSyllables('action'), 2);
  assert.equal(estimateSyllables('mind-blowing'), 3);
  assert.equal(estimateSyllables('100'), 3);
});

test('classifyStress distinguishes function words, content words, negatives, wh-words, and clause-final focus', () => {
  const tokens = tokenizeSubtitleText("Why didn't you tell the doctor, right away?");
  const stress = classifyStress(tokens);

  const byWord = new Map();
  tokens.forEach((tok, idx) => {
    if (tok.isWord) byWord.set(tok.clean, stress.get(idx));
  });

  assert.equal(byWord.get('why'), 'primary');
  assert.equal(byWord.get("didn't"), 'primary');
  assert.equal(byWord.get('you'), 'unstressed');
  assert.equal(byWord.get('tell'), 'secondary');
  assert.equal(byWord.get('the'), 'unstressed');
  assert.equal(byWord.get('doctor'), 'primary'); // clause-final content word before comma
  assert.equal(byWord.get('right'), 'secondary');
  assert.equal(byWord.get('away'), 'primary'); // sentence-final content word
});

test('classifyStress promotes isolated ALL-CAPS emphasis but suppresses false promotion on all-caps cues', () => {
  const mixedTokens = tokenizeSubtitleText('I REALLY want that jacket');
  const mixedStress = classifyStress(mixedTokens);
  const reallyIdx = mixedTokens.findIndex((t) => t.text === 'REALLY');
  assert.equal(mixedStress.get(reallyIdx), 'primary');

  const shoutingTokens = tokenizeSubtitleText('THIS IS A SIMPLE TEST');
  const shoutingStress = classifyStress(shoutingTokens);
  const simpleIdx = shoutingTokens.findIndex((t) => t.text === 'SIMPLE');
  const testIdx = shoutingTokens.findIndex((t) => t.text === 'TEST');
  assert.equal(shoutingStress.get(simpleIdx), 'secondary'); // NOT promoted by ALL-CAPS
  assert.equal(shoutingStress.get(testIdx), 'primary'); // clause-final focus only
});

test('classifyStress honors AI chunk promotion toggle and chunkTokenIndices override', () => {
  const tokens = mapChunksToTokens('We should figure out this mystery', [
    { surface: 'figure out', baseForm: 'figure out', meaningEn: 'solve', source: 'ai' },
  ]);
  const figureIdx = tokens.findIndex((t) => t.clean === 'figure');

  const withPromo = classifyStress(tokens, { useChunkPromotion: true });
  assert.equal(withPromo.get(figureIdx), 'primary');

  const withoutPromo = classifyStress(tokens, { useChunkPromotion: false });
  assert.equal(withoutPromo.get(figureIdx), 'secondary');

  const plainTokens = tokenizeSubtitleText('We should solve this puzzle');
  const solveIdx = plainTokens.findIndex((t) => t.clean === 'solve');
  const viaSet = classifyStress(plainTokens, {
    useChunkPromotion: true,
    chunkTokenIndices: new Set([solveIdx]),
  });
  assert.equal(viaSet.get(solveIdx), 'primary');
});

test('classifyStress promotes pre-exclamation word and guarantees at least one primary beat', () => {
  const exclaimTokens = tokenizeSubtitleText('Go to it!');
  const exclaimStress = classifyStress(exclaimTokens);
  const goIdx = exclaimTokens.findIndex((t) => t.clean === 'go');
  assert.equal(exclaimStress.get(goIdx), 'primary');

  // Function-only exclamation promotes final word before '!'
  const fnExclaim = tokenizeSubtitleText('It is!');
  const fnStress = classifyStress(fnExclaim);
  const isIdx = fnExclaim.findIndex((t) => t.clean === 'is');
  assert.equal(fnStress.get(isIdx), 'primary');
});

test('dual token schema compatibility: { isWord, clean } and { type: "word", normalized } produce identical stress & timings', () => {
  clearProsodyCache();
  const cue = { id: 'dual-schema', start: 10.0, end: 13.0, text: 'I never gave up, honestly.' };

  const chunkTokens = tokenizeSubtitleText(cue.text);
  const genericTokens = [
    { type: 'word', text: 'I', normalized: 'i', wordIndex: 0 },
    { type: 'punct', text: ' ' },
    { type: 'word', text: 'never', normalized: 'never', wordIndex: 1 },
    { type: 'punct', text: ' ' },
    { type: 'word', text: 'gave', normalized: 'gave', wordIndex: 2 },
    { type: 'punct', text: ' ' },
    { type: 'word', text: 'up', normalized: 'up', wordIndex: 3 },
    { type: 'punct', text: ', ' },
    { type: 'word', text: 'honestly', normalized: 'honestly', wordIndex: 4 },
    { type: 'punct', text: '.' },
  ];

  const stressA = classifyStress(chunkTokens);
  const stressB = classifyStress(genericTokens);
  const timingsA = estimateWordTimings(cue, chunkTokens);
  const timingsB = estimateWordTimings({ ...cue, id: 'dual-schema-b' }, genericTokens);

  assert.equal(timingsA.length, 5);
  assert.equal(timingsB.length, 5);

  for (let i = 0; i < 5; i++) {
    assert.equal(timingsA[i].text, timingsB[i].text);
    assert.equal(timingsA[i].stress, timingsB[i].stress);
    assert.equal(timingsA[i].syllables, timingsB[i].syllables);
    assert.equal(timingsA[i].wordIndex, timingsB[i].wordIndex);
    assert.ok(Math.abs(timingsA[i].start - timingsB[i].start) < 1e-9);
    assert.ok(Math.abs(timingsA[i].end - timingsB[i].end) < 1e-9);
    assert.equal(stressA.get(timingsA[i].tokenIndex), stressB.get(timingsB[i].tokenIndex));
  }
});

test('estimateWordTimings caps long reading-tail cues and adds punctuation pause only on non-final words', () => {
  clearProsodyCache();
  // 2 short words stretched across a 10-second subtitle card: speech span must be capped
  const longTailCue = { id: 'cap-test', start: 10.0, end: 20.0, text: 'Hold on.' };
  const tokens = tokenizeSubtitleText(longTailCue.text);
  const timings = estimateWordTimings(longTailCue, tokens);

  assert.equal(timings.length, 2);
  // frontMargin = min(0.10, 10 * 0.03) = 0.10 -> effectiveStart = 10.10
  assert.ok(Math.abs(timings[0].start - 10.1) < 1e-6);
  // 2 syllables * 0.25 + 0.22 = 0.72s -> effectiveEnd = 10.82 (far earlier than 20.0)
  assert.ok(Math.abs(timings[1].end - 10.82) < 1e-6);

  // Comma after first word gives it extra pause weight compared to identical sentence without comma
  const withComma = estimateWordTimings(
    { id: 'p1', start: 0, end: 2.0, text: 'Wait, friend.' },
    tokenizeSubtitleText('Wait, friend.')
  );
  const noComma = estimateWordTimings(
    { id: 'p2', start: 0, end: 2.0, text: 'Wait friend.' },
    tokenizeSubtitleText('Wait friend.')
  );
  assert.ok(withComma[0].end - withComma[0].start > noComma[0].end - noComma[0].start);
});

test('estimateWordTimings prefers valid external wordTimings and caches computed timings', () => {
  clearProsodyCache();
  const cue = { id: 'ext-1', start: 5.0, end: 7.0, text: 'Good morning' };
  const tokens = tokenizeSubtitleText(cue.text);

  const external = [
    { start: 5.1, end: 5.45 },
    { start: 5.5, end: 6.2 },
  ];
  const withExternal = estimateWordTimings(cue, tokens, { wordTimings: external });
  assert.equal(withExternal[0].start, 5.1);
  assert.equal(withExternal[0].end, 5.45);
  assert.equal(withExternal[1].start, 5.5);
  assert.equal(withExternal[1].end, 6.2);

  // Cache hit returns identical object reference until cleared
  const first = estimateWordTimings(cue, tokens);
  const second = estimateWordTimings(cue, tokens);
  assert.strictEqual(first, second);
  clearProsodyCache();
  const third = estimateWordTimings(cue, tokens);
  assert.notStrictEqual(first, third);
});

test('findActiveWordBeatIndex handles O(1) hint, binary search fallback, and exact boundaries', () => {
  const timings = [
    { start: 10.0, end: 10.4, text: 'One' },
    { start: 10.4, end: 10.9, text: 'two' },
    { start: 10.9, end: 11.5, text: 'three' },
    { start: 11.5, end: 12.0, text: 'four' },
  ];

  assert.equal(findActiveWordBeatIndex(timings, 9.99), -1);
  assert.equal(findActiveWordBeatIndex(timings, 10.0), 0);
  assert.equal(findActiveWordBeatIndex(timings, 10.2, 0), 0); // O(1) same hint
  assert.equal(findActiveWordBeatIndex(timings, 10.5, 0), 1); // O(1) next hint
  assert.equal(findActiveWordBeatIndex(timings, 11.7, 0), 3); // O(log N) binary search
  assert.equal(findActiveWordBeatIndex(timings, 12.0, 2), 3); // inclusive last end
  assert.equal(findActiveWordBeatIndex(timings, 12.01, 3), -1);
  assert.equal(findActiveWordBeatIndex([], 10.5), -1);
});

test('timingOffset sign convention: currentTime - timingOffset shifts negative earlier and positive later', () => {
  const timings = [
    { start: 10.0, end: 10.5, text: 'First' },
    { start: 10.5, end: 11.0, text: 'Second' },
    { start: 11.0, end: 11.5, text: 'Third' },
  ];

  const currentTime = 10.6;
  // Default offset 0 -> Second (10.5..11.0)
  assert.equal(findActiveWordBeatIndex(timings, currentTime - 0), 1);
  // Negative offset (-0.45) highlights EARLIER (advances to Third: 10.6 - (-0.45) = 11.05)
  assert.equal(findActiveWordBeatIndex(timings, currentTime - -0.45), 2);
  // Positive offset (+0.30) highlights LATER (stays on First: 10.6 - 0.30 = 10.30)
  assert.equal(findActiveWordBeatIndex(timings, currentTime - 0.3), 0);
});

test('computeRhythmTransitionMs scales inversely with playbackRate and clamps cleanly', () => {
  assert.equal(computeRhythmTransitionMs(1.0), 95);
  assert.equal(computeRhythmTransitionMs(1.5), 63);
  assert.equal(computeRhythmTransitionMs(2.0), 48);
  assert.equal(computeRhythmTransitionMs(3.0), 45); // floor
  assert.equal(computeRhythmTransitionMs(0.75), 127);
  assert.equal(computeRhythmTransitionMs(0.5), 160); // ceiling
  assert.equal(computeRhythmTransitionMs(0.25), 160); // ceiling
  assert.equal(computeRhythmTransitionMs(0), 95); // invalid fallback
  assert.equal(computeRhythmTransitionMs(NaN), 95);
});

test('estimateWordTimings allocates speaker-turn pause on 2-speaker newline dashes without penalizing soft wraps', () => {
  clearProsodyCache();
  // Use words with identical stress ("Never" is always primary, "stop" is final primary)
  // so any timing difference comes purely from pause weighting, not clause-final stress promotion.
  const twoSpeaker = estimateWordTimings(
    { id: 'spk-2', start: 0, end: 2.5, text: '- Never\n- Stop' },
    tokenizeSubtitleText('- Never\n- Stop')
  );
  const softWrap = estimateWordTimings(
    { id: 'wrap-2', start: 0, end: 2.5, text: 'Never\nStop' },
    tokenizeSubtitleText('Never\nStop')
  );
  const singleLine = estimateWordTimings(
    { id: 'single-2', start: 0, end: 2.5, text: 'Never Stop' },
    tokenizeSubtitleText('Never Stop')
  );

  // 2-speaker turn gets extra speaker-switch pause before speaker 2 begins
  assert.ok(twoSpeaker[1].start > softWrap[1].start + 0.15);
  assert.ok(twoSpeaker[1].end > softWrap[1].end + 0.25);
  // Soft wrap adds ZERO artificial pause compared to single line
  assert.ok(Math.abs(softWrap[1].start - singleLine[1].start) < 1e-6);
  assert.ok(Math.abs(softWrap[1].end - singleLine[1].end) < 1e-6);
});

test('isEnglishAudioTrack and isRhythmLanguageEligible require both audio and primary subtitle to be English', () => {
  const enTrack = { language: 'en', label: 'English' };
  const koTrack = { language: 'ko', label: '한국어' };
  const enCues = [{ id: '1', text: 'Let us figure this out.' }];
  const koCues = [{ id: '1', text: '이걸 해결해 보자.' }];

  // Audio track classification
  assert.equal(isEnglishAudioTrack({ language: 'en', label: 'English' }), true);
  assert.equal(isEnglishAudioTrack({ language: 'en-US', label: 'English [Original]' }), true);
  assert.equal(isEnglishAudioTrack({ language: 'eng', label: '' }), true);
  assert.equal(isEnglishAudioTrack({ language: '', label: '영어' }), true);
  assert.equal(isEnglishAudioTrack({ language: 'ko', label: 'Korean' }), false);
  assert.equal(isEnglishAudioTrack({ language: 'ja', label: '日本語' }), false);
  assert.equal(isEnglishAudioTrack({ language: '', label: '한국어' }), false);
  assert.equal(isEnglishAudioTrack({ language: '', label: 'Original 5.1' }), true);
  // Fail-open when audio metadata is unknown/unavailable
  assert.equal(isEnglishAudioTrack(null), true);
  assert.equal(isEnglishAudioTrack({ language: '', label: '' }), true);

  // Combined rhythm eligibility (Audio + Primary Subtitle)
  assert.equal(
    isRhythmLanguageEligible({ primaryTrack: enTrack, primaryCues: enCues, audioTrack: { language: 'en', label: 'English' } }),
    true
  );
  // Korean dubbing + English primary subtitle -> Rhythm OFF
  assert.equal(
    isRhythmLanguageEligible({ primaryTrack: enTrack, primaryCues: enCues, audioTrack: { language: 'ko', label: '한국어' } }),
    false
  );
  // English audio + Korean primary subtitle -> Rhythm OFF
  assert.equal(
    isRhythmLanguageEligible({ primaryTrack: koTrack, primaryCues: koCues, audioTrack: { language: 'en', label: 'English' } }),
    false
  );
  // Korean audio + Korean primary subtitle -> Rhythm OFF
  assert.equal(
    isRhythmLanguageEligible({ primaryTrack: koTrack, primaryCues: koCues, audioTrack: { language: 'ko', label: '한국어' } }),
    false
  );
  // Unknown audio metadata + English subtitle -> fail-open ON
  assert.equal(
    isRhythmLanguageEligible({ primaryTrack: enTrack, primaryCues: enCues, audioTrack: null }),
    true
  );
});
