import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHUNK_CATEGORIES,
  CHUNK_RESPONSE_SCHEMA,
  buildChunkBatchPrompt,
  buildChunkHighlightsPayload,
  buildGoogleSearchUrl,
  buildWordLookupPrompt,
  computeChunkSourceStats,
  filterChunksBySettings,
  isEnglishSubtitleTrack,
  isNoiseCueText,
  isNonDialogueCue,
  mapChunksToTokens,
  mergeAiChunksWithUserChunks,
  normalizeChunkCategory,
  parseChunkBatchResponse,
  parseWordLookupResponse,
  planSlidingWindowBatch,
  promoteWordLookupToCueChunks,
  reconcileShiftedChunkCache,
  removeChunkFromCueChunks,
  sanitizeChunkSurface,
  stripNonDialogueNoise,
  tokenizeSubtitleText,
} from '../../src/core/chunk-engine.js';
import {
  FALLBACK_DICT_SIZE,
  buildFallbackChunkMap,
  lookupFallbackChunks,
  lookupFallbackWord,
} from '../../src/core/chunk-fallback-dict.js';
import { CHUNK_FILTER_PRESETS, resolveChunkFilterPreset } from '../../src/storage/settings.js';
import { buildEnglishSearchUrl } from '../../src/ui/chunk-popup.js';
import { NoticeStackModel, renderCuePrimaryText } from '../../src/ui/tab-subtitles.js';

function createMiniDomElement() {
  const makeNode = (tag) => {
    const node = {
      tagName: tag,
      className: '',
      children: [],
      _text: '',
      get textContent() {
        if (this.children.length > 0) {
          return this.children.map((c) => c.textContent).join('');
        }
        return this._text;
      },
      set textContent(val) {
        this.children = [];
        this._text = String(val ?? '');
      },
      appendChild(child) {
        if (child.tagName === '#fragment') {
          this.children.push(...child.children);
        } else {
          this.children.push(child);
        }
        return child;
      },
    };
    return node;
  };
  const ownerDocument = {
    createDocumentFragment: () => makeNode('#fragment'),
    createElement: (tag) => makeNode(tag.toUpperCase()),
    createTextNode: (txt) => ({ tagName: '#text', textContent: String(txt) }),
  };
  const el = makeNode('DIV');
  el.ownerDocument = ownerDocument;
  return el;
}

test('1. tokenizeSubtitleText separates stage directions, words, contractions, hyphens, and separators', () => {
  const tokens = tokenizeSubtitleText("[music] Don't make a frowny-face, (SIGHS) okay?");
  const stages = tokens.filter((t) => t.isStage).map((t) => t.text);
  const words = tokens.filter((t) => t.isWord);

  assert.deepEqual(stages, ['[music]', '(SIGHS)']);
  assert.deepEqual(
    words.map((w) => [w.text, w.clean, w.wordIdx]),
    [
      ["Don't", "don't", 0],
      ['make', 'make', 1],
      ['a', 'a', 2],
      ['frowny-face', 'frowny-face', 3],
      ['okay', 'okay', 4],
    ]
  );
});

test('2. isNoiseCueText, isNonDialogueCue, and stripNonDialogueNoise detect sound effects cleanly', () => {
  assert.equal(isNoiseCueText('[music playing]'), true);
  assert.equal(isNoiseCueText('(SIGHS) ♪ ♫'), true);
  assert.equal(isNoiseCueText('... !?'), true);
  assert.equal(isNoiseCueText('[applause] Nice job!'), false);
  assert.equal(isNonDialogueCue('[chuckles]'), true);
  assert.equal(isNonDialogueCue('42'), false);
  assert.equal(stripNonDialogueNoise('[music] Hello (gasps) world ♪'), 'Hello world');
});

test('3. isEnglishSubtitleTrack validates English metadata and rejects non-English tracks', () => {
  assert.equal(isEnglishSubtitleTrack({ language: 'en-US', label: 'English' }), true);
  assert.equal(isEnglishSubtitleTrack({ language: 'en-cc', label: 'English [CC]' }), true);
  assert.equal(isEnglishSubtitleTrack({ language: 'ko', label: '한국어' }), false);
  assert.equal(isEnglishSubtitleTrack({ language: '', label: 'Japanese' }), false);
  assert.equal(isEnglishSubtitleTrack({ language: '', label: '영어' }), true);
  assert.equal(isEnglishSubtitleTrack({ language: '', label: '' }, [{ text: '안녕하세요 반갑습니다' }]), false);
  assert.equal(isEnglishSubtitleTrack({ language: '', label: '' }, [{ text: 'Let us figure it out.' }]), true);
});

test('4. sanitizeChunkSurface trims stray edge articles while preserving genuine idioms', () => {
  assert.equal(sanitizeChunkSurface('beats the', 'beat'), 'beats');
  assert.equal(sanitizeChunkSurface('a chandelier', 'chandelier'), 'chandelier');
  assert.equal(sanitizeChunkSurface('on the house', 'on the house'), 'on the house');
  assert.equal(sanitizeChunkSurface('worth a shot', 'worth a shot'), 'worth a shot');
  assert.equal(sanitizeChunkSurface('an apple', 'a apple'), 'an apple');
});

test('5. normalizeChunkCategory handles canonical categories and legacy/compact aliases', () => {
  assert.equal(normalizeChunkCategory('idiom_phrasal'), 'idiom_phrasal');
  assert.equal(normalizeChunkCategory('spoken_expr'), 'spoken_expr');
  assert.equal(normalizeChunkCategory('cultural_icon'), 'cultural_icon');
  assert.equal(normalizeChunkCategory('advanced_vocab'), 'advanced_vocab');
  assert.equal(normalizeChunkCategory('collocation_pattern'), 'idiom_phrasal');
  assert.equal(normalizeChunkCategory('filler_interjection'), 'spoken_expr');
  assert.equal(normalizeChunkCategory('slang_culture'), 'cultural_icon');
  assert.equal(normalizeChunkCategory('b'), 'spoken_expr');
  assert.equal(normalizeChunkCategory('c'), 'cultural_icon');
  assert.equal(normalizeChunkCategory('d'), 'advanced_vocab');
  assert.equal(normalizeChunkCategory('unknown'), 'idiom_phrasal');
});

test('6. mapChunksToTokens claims contiguous multi-word spans including intervening spaces', () => {
  const tokens = mapChunksToTokens('Honestly, it is worth a shot!', [
    { surface: 'worth a shot', baseForm: 'worth a shot', meaningEn: 'worth trying', source: 'ai' },
  ]);
  const claimedText = tokens
    .filter((t) => t.isChunkMember)
    .map((t) => t.text)
    .join('');
  assert.equal(claimedText, 'worth a shot');
});

test('7. mapChunksToTokens prioritizes source==="user" chunks over overlapping AI chunks', () => {
  const chunks = [
    { surface: 'worth a shot', baseForm: 'worth a shot', meaningEn: 'ai meaning', source: 'ai' },
    { surface: 'shot', baseForm: 'shot', meaningEn: 'user meaning', source: 'user' },
  ];
  const tokens = mapChunksToTokens('It is worth a shot.', chunks);
  const shotTok = tokens.find((t) => t.clean === 'shot');
  const worthTok = tokens.find((t) => t.clean === 'worth');

  assert.equal(shotTok.isChunkMember, true);
  assert.equal(shotTok.chunk.source, 'user');
  assert.equal(shotTok.chunkIndex, 1);
  // AI span overlapping 'shot' could not claim the already-claimed word
  assert.equal(worthTok.isChunkMember, false);
});

test('8. mapChunksToTokens maps separable 2-part phrasal verbs with 1-3 intervening words and irregular inflections', () => {
  const tokens1 = mapChunksToTokens('She took the shiny tiara off quickly.', [
    { surface: 'take off', baseForm: 'take off', meaningEn: 'remove clothing', source: 'ai' },
  ]);
  const span1 = tokens1
    .filter((t) => t.isChunkMember)
    .map((t) => t.text)
    .join('');
  assert.equal(span1, 'took the shiny tiara off');

  const tokens2 = mapChunksToTokens('We can turn that bathtub into a planter.', [
    { surface: 'turn into', baseForm: 'turn into', meaningEn: 'transform', source: 'ai' },
  ]);
  const span2 = tokens2
    .filter((t) => t.isChunkMember)
    .map((t) => t.text)
    .join('');
  assert.equal(span2, 'turn that bathtub into');
});

test('9. mapChunksToTokens refuses spans crossing stage directions or comma clause boundaries', () => {
  const stageTokens = mapChunksToTokens('Take [music] off now.', [
    { surface: 'take off', baseForm: 'take off', meaningEn: 'leave', source: 'ai' },
  ]);
  assert.equal(stageTokens.some((t) => t.isChunkMember), false);

  const commaTokens = mapChunksToTokens('Intuition, savvy, and cunning.', [
    { surface: 'intuition savvy', baseForm: 'intuition savvy', meaningEn: 'bad merged list', source: 'ai' },
  ]);
  assert.equal(commaTokens.some((t) => t.isChunkMember), false);
});

test('10. planSlidingWindowBatch splits urgent priorityBatch and windowBatch when immediate cues are uncached', () => {
  const cues = Array.from({ length: 40 }, (_, i) => ({
    id: `c${i}`,
    text: i === 10 ? '[music]' : `Spoken dialogue line number ${i}.`,
  }));
  const cacheMap = new Map();

  const plan = planSlidingWindowBatch({
    cues,
    currentIndex: 10,
    cacheMap,
    windowBack: 3,
    windowAhead: 15,
    priorityRadius: 2,
  });

  assert.equal(plan.needsFetch, true);
  assert.equal(plan.needsPriority, true);
  assert.equal(plan.windowStart, 7);
  assert.equal(plan.windowEnd, 25);
  // c10 is noise so excluded from priorityBatch (8, 9, 11, 12)
  assert.deepEqual(
    plan.priorityBatch.map((x) => x.id),
    ['c8', 'c9', 'c11', 'c12']
  );
  assert.equal(plan.windowBatch.length, 14); // c7 + c13..c25
  assert.equal(plan.totalPending, 18);
});

test('11. planSlidingWindowBatch treats only source==="ai" as cached so fallback cues upgrade to AI', () => {
  const cues = [
    { id: 'c0', text: 'First spoken line here.' },
    { id: 'c1', text: 'Second spoken line here.' },
    { id: 'c2', text: 'Third spoken line here.' },
  ];
  const cacheMap = new Map([
    ['c0', { source: 'ai', chunks: [] }],
    ['c1', { source: 'fallback', chunks: [{ surface: 'spoken', baseForm: 'speak', meaningEn: 'talk' }] }],
  ]);

  const plan = planSlidingWindowBatch({ cues, currentIndex: 1, cacheMap });
  assert.equal(plan.needsFetch, true);
  assert.equal(plan.needsPriority, true);
  assert.deepEqual(
    plan.priorityBatch.map((x) => x.id),
    ['c1', 'c2']
  );
});

test('12. planSlidingWindowBatch merges uncached priority-band cues into quiet windowBatch when immediate cues are AI-cached', () => {
  const cues = Array.from({ length: 30 }, (_, i) => ({
    id: `c${i}`,
    text: `Dialogue line ${i} here.`,
  }));
  // Cache immediate band around idx=5 (4..7) so immediateUncached is false,
  // while c8..c10 (inside priorityRadius=5) and c11..c25 are uncached.
  const cacheMap = new Map();
  for (let i = 0; i <= 7; i++) {
    cacheMap.set(`c${i}`, { source: 'ai', chunks: [] });
  }

  const plan = planSlidingWindowBatch({
    cues,
    currentIndex: 5,
    cacheMap,
    windowBack: 5,
    windowAhead: 20,
    priorityRadius: 5,
    refillAhead: 10,
  });

  assert.equal(plan.needsPriority, false);
  assert.equal(plan.needsFetch, true);
  assert.equal(plan.priorityBatch.length, 0);
  assert.equal(plan.windowBatch[0].id, 'c8');
  assert.equal(plan.windowBatch[plan.windowBatch.length - 1].id, 'c25');
});

test('13. planSlidingWindowBatch enforces maxBatchSize cap and strips stage noise from queued texts', () => {
  const cues = Array.from({ length: 100 }, (_, i) => ({
    id: `c${i}`,
    text: `[SFX] Spoken cue ${i} ready.`,
  }));
  const cacheMap = new Map();
  for (let i = 0; i <= 5; i++) {
    cacheMap.set(`c${i}`, { source: 'ai', chunks: [] });
  }

  const plan = planSlidingWindowBatch({
    cues,
    currentIndex: 2,
    cacheMap,
    windowAhead: 90,
    maxBatchSize: 15,
  });

  assert.equal(plan.windowBatch.length, 15);
  assert.equal(plan.windowBatch[0].text, 'Spoken cue 6 ready.');

  // Hard ceiling clamped at 70 even if larger maxBatchSize is passed
  const capped = planSlidingWindowBatch({
    cues,
    currentIndex: 2,
    cacheMap,
    windowAhead: 95,
    maxBatchSize: 500,
  });
  assert.equal(capped.windowBatch.length, 70);
});

test('14. buildChunkBatchPrompt embeds all 4 category rules and formatted cue lines', () => {
  const prompt = buildChunkBatchPrompt([
    { id: 'q1', text: 'Let us\nfigure it out.' },
    { id: 'q2', text: 'Albert Einstein was brilliant.' },
  ]);
  assert.ok(prompt.includes('idiom_phrasal'));
  assert.ok(prompt.includes('spoken_expr'));
  assert.ok(prompt.includes('cultural_icon'));
  assert.ok(prompt.includes('advanced_vocab'));
  assert.ok(prompt.includes('q1: Let us figure it out.'));
  assert.ok(prompt.includes('q2: Albert Einstein was brilliant.'));
});

test('15. parseChunkBatchResponse parses fenced JSON, sanitizes surfaces, deduplicates, and fills omitted requestedCueIds', () => {
  const raw = [
    '```json',
    JSON.stringify({
      items: [
        {
          cueId: 'c1',
          chunks: [
            {
              surface: 'the grenade',
              baseForm: 'grenade',
              meaningEn: 'small explosive weapon thrown by hand',
              category: 'advanced_vocab',
              subChunks: ['grenade', 'explosive'],
            },
            // Duplicate after sanitization -> should be deduped
            {
              surface: 'grenade',
              baseForm: 'grenade',
              meaningEn: 'duplicate',
              category: 'advanced_vocab',
            },
          ],
        },
        {
          cueId: 'unexpected_id',
          chunks: [
            { surface: 'ignore', baseForm: 'ignore', meaningEn: 'not requested', category: 'spoken_expr' },
          ],
        },
      ],
    }),
    '```',
  ].join('\n');

  const parsed = parseChunkBatchResponse(raw, ['c1', 'c2']);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.entries.size, 2);
  assert.equal(parsed.entries.has('unexpected_id'), false);

  const c1 = parsed.entries.get('c1');
  assert.equal(c1.source, 'ai');
  assert.equal(c1.chunks.length, 1);
  assert.equal(c1.chunks[0].surface, 'grenade');
  assert.equal(c1.chunks[0].category, 'advanced_vocab');
  assert.deepEqual(c1.chunks[0].subChunks, ['explosive']); // baseForm filtered out of subChunks

  // Omitted c2 filled as empty AI entry
  assert.deepEqual(parsed.entries.get('c2'), { source: 'ai', chunks: [] });
});

test('16. parseChunkBatchResponse rejects malformed or non-items payloads', () => {
  assert.equal(parseChunkBatchResponse('not json at all', ['c1']).ok, false);
  assert.equal(parseChunkBatchResponse('{"other":[]}', ['c1']).ok, false);
  assert.equal(parseChunkBatchResponse('', ['c1']).ok, false);
});

test('17. buildWordLookupPrompt and parseWordLookupResponse handle contextual lookup and fenced responses', () => {
  const prompt = buildWordLookupPrompt('Charleston', '[music] A Charleston chew.');
  assert.ok(prompt.includes('Define "Charleston"'));
  assert.ok(prompt.includes('A Charleston chew.'));
  assert.ok(!prompt.includes('[music]'));

  const ok = parseWordLookupResponse('```json\n{"baseForm":"Charleston Chew","meaningEn":"a classic chocolate-covered nougat candy bar"}\n```');
  assert.deepEqual(ok, {
    baseForm: 'Charleston Chew',
    meaningEn: 'a classic chocolate-covered nougat candy bar',
  });

  const withFallback = parseWordLookupResponse('{"meaningEn":"to endure"}', 'tolerate');
  assert.deepEqual(withFallback, { baseForm: 'tolerate', meaningEn: 'to endure' });

  assert.equal(parseWordLookupResponse('{"baseForm":"foo"}'), null);
  assert.equal(parseWordLookupResponse('broken'), null);
});

test('18. promoteWordLookupToCueChunks promotes single word at clickedWordIdx and skips words inside existing chunks', () => {
  const res = promoteWordLookupToCueChunks({
    cueText: 'That chandelier looks huge.',
    existingChunks: [],
    clickedWord: 'chandelier',
    clickedWordIdx: 1,
    lookupResult: { baseForm: 'chandelier', meaningEn: 'ornate hanging light fixture', category: 'advanced_vocab' },
  });
  assert.equal(res.promoted, true);
  assert.equal(res.isInsideChunk, false);
  assert.equal(res.chunk.surface, 'chandelier');
  assert.equal(res.chunk.source, 'user');
  assert.equal(res.chunks.length, 1);

  const inside = promoteWordLookupToCueChunks({
    cueText: 'That chandelier looks huge.',
    existingChunks: res.chunks,
    clickedWord: 'chandelier',
    clickedWordIdx: 1,
    lookupResult: { baseForm: 'chandelier', meaningEn: 'again' },
  });
  assert.equal(inside.promoted, false);
  assert.equal(inside.isInsideChunk, true);
  assert.equal(inside.chunks.length, 1);
});

test('19. promoteWordLookupToCueChunks expands contiguous inflected multi-word baseForm around clickedWordIdx', () => {
  const res1 = promoteWordLookupToCueChunks({
    cueText: 'Tape measures? Really?',
    existingChunks: [],
    clickedWord: 'measures',
    clickedWordIdx: 1,
    lookupResult: { baseForm: 'tape measure', meaningEn: 'flexible ruler for measuring length' },
  });
  assert.equal(res1.promoted, true);
  assert.equal(res1.chunk.surface, 'Tape measures');
  assert.equal(res1.chunk.baseForm, 'tape measure');

  const res2 = promoteWordLookupToCueChunks({
    cueText: 'A Charleston chew.',
    existingChunks: [],
    clickedWord: 'Charleston',
    clickedWordIdx: 1,
    lookupResult: { baseForm: 'Charleston Chew', meaningEn: 'classic candy bar' },
  });
  assert.equal(res2.promoted, true);
  assert.equal(res2.chunk.surface, 'Charleston chew');
});

test('20. promoteWordLookupToCueChunks expands separable 2-part phrasal verbs from either verb or particle', () => {
  const fromVerb = promoteWordLookupToCueChunks({
    cueText: 'She took the tiara off fast.',
    existingChunks: [],
    clickedWord: 'took',
    clickedWordIdx: 1,
    lookupResult: { baseForm: 'take off', meaningEn: 'remove clothing or accessories' },
  });
  assert.equal(fromVerb.promoted, true);
  assert.equal(fromVerb.chunk.surface, 'took the tiara off');

  const fromParticle = promoteWordLookupToCueChunks({
    cueText: 'She took the tiara off fast.',
    existingChunks: [],
    clickedWord: 'off',
    clickedWordIdx: 4,
    lookupResult: { baseForm: 'take off', meaningEn: 'remove clothing or accessories' },
  });
  assert.equal(fromParticle.promoted, true);
  assert.equal(fromParticle.chunk.surface, 'took the tiara off');
});

test('21. removeChunkFromCueChunks removes only the targeted chunk', () => {
  const a = { surface: 'figure out', baseForm: 'figure out', meaningEn: 'solve', source: 'ai' };
  const b = { surface: 'chandelier', baseForm: 'chandelier', meaningEn: 'light', source: 'user' };
  const after = removeChunkFromCueChunks([a, b], { surface: 'figure out', baseForm: 'figure out' });
  assert.equal(after.length, 1);
  assert.equal(after[0].surface, 'chandelier');
});

test('22. mergeAiChunksWithUserChunks preserves user chunks and drops only overlapping AI chunks', () => {
  const existing = [
    { surface: 'tiara', baseForm: 'tiara', meaningEn: 'jeweled headband', source: 'user' },
  ];
  const ai = [
    { surface: 'took the tiara off', baseForm: 'take off', meaningEn: 'remove', source: 'ai' },
    { surface: 'worth a shot', baseForm: 'worth a shot', meaningEn: 'worth trying', source: 'ai' },
  ];

  const merged = mergeAiChunksWithUserChunks(ai, existing);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].surface, 'tiara');
  assert.equal(merged[0].source, 'user');
  assert.equal(merged[1].surface, 'worth a shot');
});

test('23. reconcileShiftedChunkCache migrates legacyId entries to sync-invariant cue.id and merges AI with user chunks', () => {
  const cues = [
    { id: 'base-1', legacyId: 'shift-1', text: 'Line one' },
    { id: 'base-2', legacyId: 'shift-2', text: 'Line two' },
  ];
  const cache = new Map([
    ['shift-1', { source: 'ai', chunks: [{ surface: 'Line one', baseForm: 'line one', meaningEn: 'm1', source: 'ai' }] }],
    ['shift-2', { source: 'ai', chunks: [{ surface: 'Line two', baseForm: 'line two', meaningEn: 'ai2', source: 'ai' }] }],
    ['base-2', { source: 'fallback', chunks: [{ surface: 'user-word', baseForm: 'user-word', meaningEn: 'u2', source: 'user' }] }],
  ]);

  const count = reconcileShiftedChunkCache(cues, cache);
  assert.equal(count, 2);
  assert.equal(cache.has('shift-1'), false);
  assert.equal(cache.has('shift-2'), false);
  assert.equal(cache.get('base-1').source, 'ai');
  assert.equal(cache.get('base-2').source, 'ai');
  assert.equal(cache.get('base-2').chunks.length, 2);
  assert.equal(cache.get('base-2').chunks[0].source, 'user');
});

test('24. computeChunkSourceStats and buildChunkHighlightsPayload compute exact shares and compact highlights', () => {
  const cues = [
    { id: 'c1', text: 'Figure out the plan' },
    { id: 'c2', text: 'Worth a shot' },
    { id: 'c3', text: 'Unanalyzed line' },
  ];
  const cache = new Map([
    [
      'c1',
      {
        source: 'ai',
        chunks: [{ surface: 'Figure out', baseForm: 'figure out', category: 'idiom_phrasal', source: 'ai' }],
      },
    ],
    [
      'c2',
      {
        source: 'fallback',
        chunks: [{ surface: 'Worth a shot', baseForm: 'worth a shot', category: 'idiom_phrasal', source: 'fallback' }],
      },
    ],
  ]);

  const stats = computeChunkSourceStats(cues, cache);
  assert.equal(stats.aiCount, 1);
  assert.equal(stats.localCount, 1);
  assert.equal(stats.analyzedCount, 2);
  assert.equal(stats.aiPct + stats.localPct, 100);
  assert.equal(stats.aiPct, 50);

  const payload = buildChunkHighlightsPayload(cues, cache, { categories: CHUNK_FILTER_PRESETS.immersion });
  assert.deepEqual(payload, {
    c1: [{ surface: 'Figure out', baseForm: 'figure out' }],
    c2: [{ surface: 'Worth a shot', baseForm: 'worth a shot' }],
  });
});

test('25. chunk-fallback-dict matches separable phrasal verbs, lookupFallbackWord, and buildFallbackChunkMap', () => {
  assert.ok(FALLBACK_DICT_SIZE >= 200);

  const sep = lookupFallbackChunks('We turned that bathtub into a garden and figured it out.');
  const baseForms = sep.map((c) => c.baseForm);
  assert.ok(baseForms.includes('turn into'));
  assert.ok(baseForms.includes('figure out'));
  assert.equal(sep[0].source, 'fallback');

  // Stage directions ignored
  assert.deepEqual(lookupFallbackChunks('[turn into music]'), []);

  const word = lookupFallbackWord('worth a shot');
  assert.ok(word);
  assert.equal(word.baseForm, 'worth a shot');
  assert.ok(word.meaningEn.length > 0);
  assert.equal(lookupFallbackWord('nonexistent_xyz_word'), null);

  const map = buildFallbackChunkMap([{ id: 'e1', text: 'Fair enough, let us hang out.' }]);
  assert.equal(map.e1.source, 'fallback');
  assert.ok(map.e1.chunks.some((c) => c.baseForm === 'fair enough'));
  assert.ok(map.e1.chunks.some((c) => c.baseForm === 'hang out'));
});

test('26. resolveChunkFilterPreset and filterChunksBySettings filter AI categories while always keeping user chunks', () => {
  assert.equal(resolveChunkFilterPreset(CHUNK_FILTER_PRESETS.all), 'all');
  assert.equal(resolveChunkFilterPreset(CHUNK_FILTER_PRESETS.immersion), 'immersion');
  assert.equal(resolveChunkFilterPreset(CHUNK_FILTER_PRESETS.minimal), 'minimal');
  assert.equal(
    resolveChunkFilterPreset({
      idiom_phrasal: true,
      spoken_expr: false,
      cultural_icon: true,
      advanced_vocab: false,
    }),
    'custom'
  );

  const chunks = [
    { surface: 'figure out', category: 'idiom_phrasal', source: 'ai' },
    { surface: 'Fair enough', category: 'spoken_expr', source: 'ai' },
    { surface: 'chandelier', category: 'advanced_vocab', source: 'ai' },
    { surface: 'splintery', category: 'advanced_vocab', source: 'user' },
  ];

  const filtered = filterChunksBySettings(chunks, { categories: CHUNK_FILTER_PRESETS.minimal });
  assert.deepEqual(
    filtered.map((c) => c.surface),
    ['figure out', 'splintery']
  );
});

test('27. buildEnglishSearchUrl and buildGoogleSearchUrl force English locale for means and image queries', () => {
  const meansUrl = buildEnglishSearchUrl('worth a shot', 'means');
  assert.equal(meansUrl, buildGoogleSearchUrl('worth a shot', 'means'));
  assert.ok(meansUrl.startsWith('https://www.google.com/search?'));
  assert.ok(meansUrl.includes('hl=en&gl=us&lr=lang_en'));
  assert.ok(meansUrl.includes(encodeURIComponent('worth a shot means')));

  const imgUrl = buildEnglishSearchUrl('chandelier', 'image');
  assert.ok(imgUrl.includes('udm=2'));
  assert.ok(imgUrl.includes('hl=en&gl=us'));
  assert.equal(buildEnglishSearchUrl('   ', 'means'), '');
});

test('28. NoticeStackModel preserves arrival order & null-sig dismiss invariant, and renderCuePrimaryText composes chunk + search marks', () => {
  const model = new NoticeStackModel();

  // Chronological arrival order: a then b
  const r1 = model.reconcile([{ key: 'a', text: 'First notice', signature: 's1' }], { nowMs: 1000 });
  assert.equal(r1.changed, true);
  assert.deepEqual(r1.items.map((x) => x.key), ['a']);

  const r2 = model.reconcile(
    [
      { key: 'b', text: 'Second notice', signature: 's2' },
      { key: 'a', text: 'First notice', signature: 's1' },
    ],
    { nowMs: 1100 }
  );
  assert.equal(r2.changed, true);
  assert.deepEqual(r2.items.map((x) => x.key), ['a', 'b']);

  // Dismiss 'a' and then dismiss the last remaining notice 'b'
  model.dismiss('a', 's1');
  const r3 = model.reconcile(
    [
      { key: 'a', text: 'First notice', signature: 's1' },
      { key: 'b', text: 'Second notice', signature: 's2' },
    ],
    { nowMs: 1200 }
  );
  assert.deepEqual(r3.items.map((x) => x.key), ['b']);

  model.dismiss('b', 's2');
  assert.equal(model._lastNoticeRenderSig, null); // critical invariant so closing last notice always re-renders
  const r4 = model.reconcile([{ key: 'b', text: 'Second notice', signature: 's2' }], { nowMs: 1300 });
  assert.equal(r4.changed, true);
  assert.deepEqual(r4.items, []);
  model.clearTimers();

  // renderCuePrimaryText composes .dlp-cue-chunk AND <mark> simultaneously
  const el = createMiniDomElement();
  renderCuePrimaryText(
    el,
    'It is worth a shot today.',
    [{ surface: 'worth a shot', baseForm: 'worth a shot' }],
    'shot',
    true
  );
  assert.equal(el.textContent, 'It is worth a shot today.');
  const chunkSpans = el.children.filter((n) => n.tagName === 'SPAN' && n.className === 'dlp-cue-chunk');
  assert.equal(chunkSpans.length, 2); // 'worth a ' + '<mark>shot</mark>'
  assert.equal(chunkSpans[0].textContent, 'worth a ');
  assert.equal(chunkSpans[1].children[0].tagName, 'MARK');
  assert.equal(chunkSpans[1].children[0].className, 'dlp-search-mark is-current');
  assert.equal(chunkSpans[1].children[0].textContent, 'shot');
});

test('29. popupLoadingMeaning remains English "Looking up meaning…" in both en and ko locales', () => {
  const en = JSON.parse(fs.readFileSync(path.resolve('_locales/en/messages.json'), 'utf8'));
  const ko = JSON.parse(fs.readFileSync(path.resolve('_locales/ko/messages.json'), 'utf8'));
  assert.equal(en.popupLoadingMeaning?.message, 'Looking up meaning…');
  assert.equal(ko.popupLoadingMeaning?.message, 'Looking up meaning…');
});

test('30. Chunk prompt and schema cover all 4 detail filter categories with Disney+ v1.3.5 parity', () => {
  const chunkItemSchema = CHUNK_RESPONSE_SCHEMA.properties.items.items.properties.chunks.items;
  assert.deepEqual(chunkItemSchema.required, ['surface', 'baseForm', 'category', 'meaningEn', 'subChunks']);
  assert.deepEqual(chunkItemSchema.properties.category.enum, CHUNK_CATEGORIES);

  const batchPrompt = buildChunkBatchPrompt([{ id: '1|2|test', text: 'Fair enough, give him a pass.' }]);
  for (const cat of CHUNK_CATEGORIES) {
    assert.ok(batchPrompt.includes(`category="${cat}"`), `Missing category="${cat}" in batch prompt`);
  }
  assert.ok(batchPrompt.includes('give him a pass'));
  assert.ok(batchPrompt.includes('bad habit'));
  assert.ok(batchPrompt.includes('Taylor Swift'));
  assert.ok(batchPrompt.includes('plank'));
  assert.ok(batchPrompt.includes('maim'));
  assert.ok(batchPrompt.includes('no Korean'));

  const wordPrompt = buildWordLookupPrompt('splintery', 'Watch out for that splintery plank.');
  assert.ok(wordPrompt.includes('half-empty'));
  assert.ok(wordPrompt.includes('no Korean'));
  assert.ok(wordPrompt.includes('<= 12 words'));
});

test('31. Floating chunk trigger uses rounded-rectangle speech bubble SVG and enables active dot on both platforms', async () => {
  const drawerSrc = fs.readFileSync(path.resolve('src/ui/drawer.js'), 'utf8');
  assert.ok(
    drawerSrc.includes('M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5v-8Z'),
    'Expected Disney+ rounded-rectangle speech-bubble SVG path in drawer.js'
  );
  const { getPlatformById } = await import('../../src/platforms/registry.js');
  assert.equal(getPlatformById('disney').triggerAnchor.showChunkDot, true);
  assert.equal(getPlatformById('netflix').triggerAnchor.showChunkDot, true);
});

test('32. ChunkHoverPopup falls back to compact lookup bar (means + image) without Korean error text', () => {
  const popupSrc = fs.readFileSync(path.resolve('src/ui/chunk-popup.js'), 'utf8');
  const overlaySrc = fs.readFileSync(path.resolve('src/ui/overlay.js'), 'utf8');
  assert.ok(popupSrc.includes('showWordFallback('), 'Expected showWordFallback in chunk-popup.js');
  assert.ok(
    popupSrc.includes("this._head.style.display = 'none'") &&
      popupSrc.includes('this._renderSearchRows([cleanWord])'),
    'Expected showWordFallback to hide header and keep means/image lookup row'
  );
  assert.ok(
    overlaySrc.includes('showWordFallback(word, anchorRect)'),
    'Expected overlay.js to invoke showWordFallback on word lookup failure'
  );
  assert.equal(
    overlaySrc.includes("t('errWordFail'"),
    false,
    'overlay.js must not display localized Korean error text inside the English hover popup'
  );
});

test('33. Per-platform themes define distinct Disney+ Mint and Netflix Red palettes and apply/reset cleanly', async () => {
  const { getPlatformById } = await import('../../src/platforms/registry.js');
  const { applyThemeToElement } = await import('../../src/platforms/contract.js');

  const disney = getPlatformById('disney');
  const netflix = getPlatformById('netflix');
  assert.equal(disney.theme.accent, '#14b8a6');
  assert.equal(disney.theme.accentBright, '#2dd4bf');
  assert.equal(netflix.theme.accent, '#e50914');
  assert.equal(netflix.theme.accentBright, '#ff4b55');
  assert.equal(netflix.theme.danger, '#fb923c');

  const props = new Map();
  const fakeEl = {
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k),
    },
  };
  applyThemeToElement(fakeEl, netflix.theme);
  assert.equal(props.get('--accent'), '#e50914');
  assert.equal(props.get('--accent-bright'), '#ff4b55');
  assert.equal(props.get('--accent-rgb'), '229, 9, 20');
  assert.equal(props.get('--danger'), '#fb923c');

  applyThemeToElement(fakeEl, null);
  assert.equal(props.size, 0);
});
