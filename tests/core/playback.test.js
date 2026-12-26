import test from 'node:test';
import assert from 'node:assert/strict';

import { targetCue } from '../../src/core/playback.js';
import { MIN_CUE_DURATION } from '../../src/core/subtitles.js';

const SAMPLE_CUES = [
  { id: 'c1', start: 5.0, end: 7.0, text: 'First line' },
  { id: 'c2', start: 10.0, end: 12.0, text: 'Second line' },
  { id: 'c3', start: 15.0, end: 18.0, text: 'Third line' },
];

test('targetCue navigates previous, repeat, and next inside cues, at boundaries, and across gaps', () => {
  // Inside middle cue (c2)
  assert.equal(targetCue(SAMPLE_CUES, 11.0, null, 'previous').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 11.0, null, 'repeat').id, 'c2');
  assert.equal(targetCue(SAMPLE_CUES, 11.0, null, 'next').id, 'c3');

  // Clamped at boundaries
  assert.equal(targetCue(SAMPLE_CUES, 5.5, null, 'previous').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 16.0, null, 'next').id, 'c3');

  // Inside gap between c1 (5..7) and c2 (10..12) at t=8.5
  assert.equal(targetCue(SAMPLE_CUES, 8.5, null, 'previous').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 8.5, null, 'repeat').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 8.5, null, 'next').id, 'c2');

  // Before first cue at t=1.0
  assert.equal(targetCue(SAMPLE_CUES, 1.0, null, 'previous').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 1.0, null, 'repeat').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 1.0, null, 'next').id, 'c1');

  // After last cue at t=25.0
  assert.equal(targetCue(SAMPLE_CUES, 25.0, null, 'previous').id, 'c3');
  assert.equal(targetCue(SAMPLE_CUES, 25.0, null, 'repeat').id, 'c3');
  assert.equal(targetCue(SAMPLE_CUES, 25.0, null, 'next').id, 'c3');
});

test('targetCue prioritizes currentId anchor during rapid stepping and falls back when missing', () => {
  // Even though playback clock is still at c3 (16.0), anchor c2 steps relative to c2
  assert.equal(targetCue(SAMPLE_CUES, 16.0, 'c2', 'previous').id, 'c1');
  assert.equal(targetCue(SAMPLE_CUES, 16.0, 'c2', 'repeat').id, 'c2');
  assert.equal(targetCue(SAMPLE_CUES, 16.0, 'c2', 'next').id, 'c3');

  // Unknown anchor falls back cleanly to time-based cueIndexAt
  assert.equal(targetCue(SAMPLE_CUES, 11.0, 'missing-id', 'previous').id, 'c1');
});

test('targetCue enforces minimum cue span and handles empty/invalid inputs', () => {
  const shortCues = [{ id: 'short', start: 4.0, end: 4.02, text: 'Hi' }];
  const res = targetCue(shortCues, 4.01, null, 'repeat');
  assert.equal(res.id, 'short');
  assert.equal(res.start, 4.0);
  assert.equal(res.end, 4.0 + MIN_CUE_DURATION);

  assert.equal(targetCue([], 5.0, null, 'next'), null);
  assert.equal(targetCue(SAMPLE_CUES, 5.5, null, 'invalid'), null);
});
