// AI Chunk analysis core engine:
// - Sliding-window batch planner (2~3 min / ~60 lines per request, quota-safe)
// - Gemini Interactions API JSON schemas & prompt builders
// - Surface trimmer (removes stray outer articles/determiners while preserving idioms)
// - Contiguous & separable 2-part phrasal verb token mapper
// - Opt+Hover word promotion & Shift+Hover chunk removal helpers

export const CHUNK_PRIORITY_TIMEOUT_MS = 3000;
export const CHUNK_WINDOW_BACK_CUES = 5;
export const CHUNK_WINDOW_AHEAD_CUES = 55;
export const CHUNK_WINDOW_REFILL_AHEAD = 20;
export const CHUNK_MIN_BATCH_INTERVAL_MS = 4300;
export const CHUNK_PRIORITY_RADIUS = 5;

export const CHUNK_CATEGORIES = [
  'idiom_phrasal',
  'spoken_expr',
  'cultural_icon',
  'advanced_vocab',
];
export const DEFAULT_CHUNK_CATEGORY = 'idiom_phrasal';
const CHUNK_CATEGORY_SET = new Set(CHUNK_CATEGORIES);

export function normalizeChunkCategory(category) {
  const val = String(category || '').trim().toLowerCase();
  if (CHUNK_CATEGORY_SET.has(val)) {
    return val;
  }
  // Legacy / compact-code aliases
  if (val === 'collocation_pattern' || val === 'a') return 'idiom_phrasal';
  if (val === 'filler_interjection' || val === 'b') return 'spoken_expr';
  if (val === 'slang_culture' || val === 'c') return 'cultural_icon';
  if (val === 'd') return 'advanced_vocab';
  return DEFAULT_CHUNK_CATEGORY;
}

export const CHUNK_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          cueId: { type: 'string' },
          chunks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                surface: { type: 'string' },
                baseForm: { type: 'string' },
                meaningEn: { type: 'string' },
                category: {
                  type: 'string',
                  enum: CHUNK_CATEGORIES,
                },
                subChunks: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['surface', 'baseForm', 'category', 'meaningEn', 'subChunks'],
            },
          },
        },
        required: ['cueId', 'chunks'],
      },
    },
  },
  required: ['items'],
};

export const WORD_LOOKUP_SCHEMA = {
  type: 'object',
  properties: {
    baseForm: { type: 'string' },
    meaningEn: { type: 'string' },
  },
  required: ['baseForm', 'meaningEn'],
};

const TRIM_EDGE_WORDS = new Set([
  'the',
  'a',
  'an',
  'my',
  'your',
  'his',
  'her',
  'its',
  'our',
  'their',
  'this',
  'that',
  'these',
  'those',
  'some',
  'any',
  'to',
]);

const STAGE_DIRECTION_ONLY_RE = /^[\s♪♫♬♩*•·\-—–~!?.,:;'"()[\]{}0-9]+$/;

/**
 * Strip bracketed/parenthesized stage directions and music symbols from a subtitle cue.
 */
export function stripNonDialogueNoise(text) {
  return String(text || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[♪♫♬♩]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if a subtitle cue consists solely of sound effects / stage directions
 * (e.g. "[music]", "(SIGHS)", "♪ ... ♪") or punctuation with no spoken dialogue.
 */
export function isNoiseCueText(text) {
  if (!text || typeof text !== 'string') return true;
  const stripped = stripNonDialogueNoise(text);
  if (!stripped) return true;
  if (STAGE_DIRECTION_ONLY_RE.test(stripped)) return true;
  return !/[a-zA-Z]{2,}/.test(stripped);
}

export function isNonDialogueCue(text) {
  const cleaned = stripNonDialogueNoise(text);
  return !/[A-Za-z0-9]/.test(cleaned);
}

/**
 * Check whether the active primary subtitle track is English so Chunk Mode never
 * wastes Gemini API quota sending Korean/Japanese/Spanish/etc. subtitles to the English prompt.
 */
export function isEnglishSubtitleTrack(track, cues = []) {
  const lang = String(track?.language || '').trim().toLowerCase();
  if (lang) {
    return lang === 'en' || lang.startsWith('en-') || lang.startsWith('en_') || lang === 'eng';
  }

  const label = String(track?.label || '').trim();
  if (label) {
    if (/\benglish\b|영어/i.test(label)) return true;
    if (
      /한국어|korean|日本語|japanese|中文|chinese|español|spanish|français|french|deutsch|german|português|italiano|tiếng việt|ไทย/i.test(
        label
      )
    ) {
      return false;
    }
  }

  if (Array.isArray(cues) && cues.length > 0) {
    let latin = 0;
    let nonLatin = 0;
    let sampled = 0;
    for (const c of cues) {
      const clean = stripNonDialogueNoise(c?.text || '');
      if (!clean) continue;
      latin += (clean.match(/[A-Za-z]/g) || []).length;
      nonLatin += (
        clean.match(/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F]/g) ||
        []
      ).length;
      sampled += 1;
      if (sampled >= 10) break;
    }
    if (sampled > 0) {
      return latin > 0 && latin >= nonLatin * 4;
    }
  }

  return true;
}

export function normalizeTokenWord(word) {
  return String(word || '')
    .replace(/[’‘`]/g, "'")
    .toLowerCase()
    .replace(/^[^a-z0-9'-]+|[^a-z0-9'-]+$/gi, '');
}

const normalizeWord = normalizeTokenWord;

/**
 * Trim stray leading/trailing articles or determiners from `surface` when those edge words
 * are NOT part of `baseForm` (e.g. surface="beats the", baseForm="beat" -> "beats"),
 * while keeping genuine idioms intact (e.g. "on the house", "worth a shot").
 */
export function sanitizeChunkSurface(surface, baseForm = '') {
  const raw = String(surface || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';

  const baseWords = String(baseForm || '')
    .replace(/[’‘`]/g, "'")
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9'-]+|[^a-z0-9'-]+$/gi, ''))
    .filter(Boolean);
  const baseFirst = baseWords[0] || '';
  const baseLast = baseWords[baseWords.length - 1] || '';
  const baseWordSet = new Set(baseWords);

  const words = raw.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return raw;

  // Trim stray leading determiner/article not present at the start of baseForm
  while (words.length > 1) {
    const firstNorm = normalizeWord(words[0]);
    if (
      TRIM_EDGE_WORDS.has(firstNorm) &&
      firstNorm !== baseFirst &&
      !(firstNorm === 'a' && baseFirst === 'an') &&
      !(firstNorm === 'an' && baseFirst === 'a') &&
      !baseWordSet.has(firstNorm)
    ) {
      words.shift();
    } else {
      break;
    }
  }

  // Trim stray trailing determiner/article not present at the end of baseForm
  while (words.length > 1) {
    const lastNorm = normalizeWord(words[words.length - 1]);
    if (
      TRIM_EDGE_WORDS.has(lastNorm) &&
      lastNorm !== baseLast &&
      !(lastNorm === 'a' && baseLast === 'an') &&
      !(lastNorm === 'an' && baseLast === 'a') &&
      !baseWordSet.has(lastNorm)
    ) {
      words.pop();
    } else {
      break;
    }
  }

  return words.join(' ').trim();
}

/**
 * Build token-efficient Gemini prompt for extracting language-learning chunks
 * across the 4 curated categories (A: phrasal verbs/idioms/collocations,
 * B: short spoken expressions, C: real-world celebrities/icons, D: useful B2+/C1 nouns/words).
 */
export function buildChunkBatchPrompt(cues) {
  const lines = (Array.isArray(cues) ? cues : [])
    .map((c) => `${c.id}: ${String(c.text || '').replace(/\s+/g, ' ').trim()}`)
    .join('\n');

  return [
    'You are an expert English linguistics tutor helping ESL learners watch TV/movie subtitles.',
    'For each subtitle cue ("<cueId>: <English dialogue>"), extract ONLY high-value learning items into JSON {"items": [...]} and tag each item with its exact "category":',
    '',
    'Include ONLY these 4 categories:',
    '(A) category="idiom_phrasal": Useful multi-word English chunks — phrasal verbs ("put up with", "figure out", separable like "turn that bathtub into" -> baseForm "turn into", "took the tiara off" -> baseForm "take off"), idioms ("worth a shot", "on the house", "give him a pass"), and natural collocations ("make sense", "bad habit").',
    '(B) category="spoken_expr": Short natural spoken expressions/exclamations worth memorizing whole ("It\'s stuck", "What the hell", "Fair enough", "No wonder", "Beats me") AND vivid colloquial hyphenated compounds ("frowny-face", "half-baked", "mind-blowing", "dead-end").',
    '(C) category="cultural_icon": Genuinely FAMOUS real-world people, historical figures, or major cultural icons ("Albert Einstein", "Shakespeare", "Taylor Swift") -> full name as ONE chunk, 1-line English identity summary in meaningEn, empty subChunks: [].',
    '(D) category="advanced_vocab": Sparingly (at most 1-2 per cue), uncommon concrete objects or vivid B2+/C1 vocabulary words worth looking up ("grenade", "splintery", "plank", "maim", "chandelier").',
    '',
    'Strict rules:',
    '1. Strictly skip common/everyday words ("spray", "dad", "hotel", "house", "good", "know", "look", "like"), trivial fillers ("Oh", "Yeah", "Okay", "Um"), basic grammar combos ("I am", "in the", "to be", "that is"), and ordinary/fictional character names ("Ray Eastman", "Haley", "Luke", "Phil").',
    '2. NEVER merge comma-separated list items into one chunk (e.g., for "intuition, savvy, and cunning", extract each worthy word separately — NEVER combine across commas).',
    '3. EXCLUDE stage directions like [music], (SIGHS), sound effects.',
    '4. "surface" MUST be the exact substring from the cue without stray leading/trailing articles/determiners (e.g. never "beats the", use "beats"); "baseForm" is the dictionary lemma (or full name/expression); "category" MUST be one of "idiom_phrasal", "spoken_expr", "cultural_icon", "advanced_vocab"; "meaningEn" MUST be a crisp English explanation (<= 10 English words, no Korean); "subChunks" has 0-2 smaller expressions not duplicating baseForm (empty [] for single words or famous people).',
    '5. TOKEN SAVING: Completely OMIT any cueId that has NO high-value items from the "items" array.',
    '',
    'Cues:',
    lines,
  ].join('\n');
}

export const buildChunkAnalysisPrompt = buildChunkBatchPrompt;

/**
 * Build context-aware single-word lookup prompt for Opt(Alt) + Hover.
 */
export function buildWordLookupPrompt(word, sentence) {
  const cleanWord = String(word || '').trim();
  const cleanSentence = stripNonDialogueNoise(sentence);
  return [
    'You are a concise English dictionary for ESL learners.',
    `Define "${cleanWord}" as used in this subtitle sentence: "${cleanSentence || cleanWord}".`,
    'Return strict JSON {"baseForm": "...", "meaningEn": "..."}.',
    'Rules:',
    '1. "baseForm": dictionary lemma form of the word — if it clearly forms a proper noun, brand, compound noun (e.g. "Charleston Chew" in "A Charleston chew.", "tape measure" in "Tape measures?"), or phrasal verb (e.g. "take off" in "took the tiara off") in the sentence, return that full form; preserve hyphenated compounds like "half-empty".',
    '2. "meaningEn": one crisp English definition (<= 12 words, no Korean, no example sentence) matching this exact context.',
  ].join('\n');
}

function stripJsonFences(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return '';
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : s;
}

/**
 * Parse Gemini JSON response for a chunk batch.
 * Omitted cueIds from requestedCueIds (accepts string[] or { id }[]) are automatically
 * filled with { source: 'ai', chunks: [] }.
 */
export function parseChunkBatchResponse(rawText, requestedCueIds = []) {
  const result = new Map();
  const cleaned = stripJsonFences(rawText);
  if (!cleaned) return { ok: false, entries: result };

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Attempt extracting outermost JSON object
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        return { ok: false, entries: result };
      }
    } else {
      return { ok: false, entries: result };
    }
  }

  const items = Array.isArray(parsed?.items) ? parsed.items : null;
  if (!items) return { ok: false, entries: result };

  const normalizedRequestedIds = (Array.isArray(requestedCueIds) ? requestedCueIds : [])
    .map((entry) => (typeof entry === 'string' ? entry : entry && entry.id ? String(entry.id) : ''))
    .filter(Boolean);
  const requestedSet = new Set(normalizedRequestedIds);

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const cueId = String(item.cueId || '').trim();
    if (!cueId) continue;
    if (requestedSet.size > 0 && !requestedSet.has(cueId)) continue;

    const rawChunks = Array.isArray(item.chunks) ? item.chunks : [];
    const normalized = [];
    const seen = new Set();

    for (const c of rawChunks) {
      if (!c || typeof c !== 'object') continue;
      const baseForm = String(c.baseForm || c.surface || '').replace(/\s+/g, ' ').trim();
      const surface = sanitizeChunkSurface(c.surface || baseForm, baseForm);
      const meaningEn = String(c.meaningEn || '').replace(/\s+/g, ' ').trim();
      if (!surface || !baseForm || !meaningEn) continue;

      const dedupKey = `${surface.toLowerCase()}|${baseForm.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const subChunks = Array.isArray(c.subChunks)
        ? c.subChunks
            .map((sc) => String(sc || '').replace(/\s+/g, ' ').trim())
            .filter((sc) => sc && sc.toLowerCase() !== baseForm.toLowerCase())
            .slice(0, 2)
        : [];

      normalized.push({
        surface,
        baseForm,
        meaningEn,
        subChunks,
        category: normalizeChunkCategory(c.category),
        source: 'ai',
      });
    }

    result.set(cueId, {
      source: 'ai',
      chunks: normalized,
    });
  }

  // Omitted cueIds have zero noteworthy chunks -> mark as AI-analyzed empty so they aren't re-requested
  for (const key of normalizedRequestedIds) {
    if (!result.has(key)) {
      result.set(key, { source: 'ai', chunks: [] });
    }
  }

  return { ok: true, entries: result };
}

/**
 * Parse Gemini single-word contextual lookup response.
 */
export function parseWordLookupResponse(rawText, fallbackWord = '') {
  const cleaned = stripJsonFences(rawText);
  if (!cleaned) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const meaningEn = String(parsed.meaningEn || '').replace(/\s+/g, ' ').trim();
  const baseForm = String(parsed.baseForm || fallbackWord || '').replace(/\s+/g, ' ').trim();
  if (!baseForm || !meaningEn) return null;
  return { baseForm, meaningEn };
}

function isCueAiCached(cacheMap, cueId) {
  if (!cacheMap || !cueId) return false;
  if (cacheMap instanceof Set) return cacheMap.has(cueId);
  const entry = cacheMap instanceof Map ? cacheMap.get(cueId) : cacheMap[cueId];
  return Boolean(entry && entry.source === 'ai');
}

/**
 * Quota-safe sliding window planner:
 * - Covers [currentIndex - windowBack, currentIndex + windowAhead] (~60 lines ≈ 2.5~3 min).
 * - Strips stage-direction noise from queued texts and caps window batches at `maxBatchSize` (default 60, max 70).
 * - If immediate cues (`[currentIndex - 1, currentIndex + 2]`) have an uncached spoken cue ->
 *   returns urgent `priorityBatch` (±priorityRadius) plus remaining `windowBatch`.
 * - If immediate cues are already cached -> merges any uncached `priorityBatch` cues into a single
 *   quiet `windowBatch` when an uncached cue enters `[currentIndex, currentIndex + refillAhead]`.
 */
export function planSlidingWindowBatch({
  cues,
  currentIndex,
  cacheMap,
  windowBack = CHUNK_WINDOW_BACK_CUES,
  windowAhead = CHUNK_WINDOW_AHEAD_CUES,
  priorityRadius = CHUNK_PRIORITY_RADIUS,
  refillAhead = CHUNK_WINDOW_REFILL_AHEAD,
  maxBatchSize = 60,
  forceImmediate = false,
}) {
  if (!Array.isArray(cues) || cues.length === 0) {
    return {
      needsPriority: false,
      needsFetch: false,
      priorityBatch: [],
      windowBatch: [],
      windowStart: 0,
      windowEnd: -1,
      totalPending: 0,
    };
  }

  const safeIdx = Math.max(
    0,
    Math.min(cues.length - 1, Number.isFinite(currentIndex) ? Math.floor(currentIndex) : 0)
  );
  const windowStart = Math.max(0, safeIdx - windowBack);
  const windowEnd = Math.min(cues.length - 1, safeIdx + windowAhead);
  const pStart = Math.max(windowStart, safeIdx - priorityRadius);
  const pEnd = Math.min(windowEnd, safeIdx + priorityRadius);
  const cap = Math.max(10, Math.min(70, Number(maxBatchSize) || 60));

  // Check whether immediate playback cues (-1..+2) have any uncached dialogue cue
  let immediateUncached = false;
  const immStart = Math.max(0, safeIdx - 1);
  const immEnd = Math.min(cues.length - 1, safeIdx + 2);
  for (let i = immStart; i <= immEnd; i++) {
    const cue = cues[i];
    if (!cue || !cue.id || isNoiseCueText(cue.text)) continue;
    if (!isCueAiCached(cacheMap, cue.id)) {
      immediateUncached = true;
      break;
    }
  }

  // Check whether background refill horizon has any uncached cue
  let needsRefill = Boolean(forceImmediate) || immediateUncached;
  if (!needsRefill) {
    const refillEnd = Math.min(windowEnd, safeIdx + refillAhead);
    for (let i = safeIdx; i <= refillEnd; i++) {
      const cue = cues[i];
      if (!cue || !cue.id || isNoiseCueText(cue.text)) continue;
      if (!isCueAiCached(cacheMap, cue.id)) {
        needsRefill = true;
        break;
      }
    }
  }

  if (!needsRefill) {
    return {
      needsPriority: false,
      needsFetch: false,
      priorityBatch: [],
      windowBatch: [],
      windowStart,
      windowEnd,
      totalPending: 0,
    };
  }

  const priorityBatch = [];
  const windowBatch = [];

  for (let i = windowStart; i <= windowEnd; i++) {
    const cue = cues[i];
    if (!cue || !cue.id || isNoiseCueText(cue.text) || isCueAiCached(cacheMap, cue.id)) continue;
    const item = { id: cue.id, text: stripNonDialogueNoise(cue.text) };
    if (i >= pStart && i <= pEnd) {
      priorityBatch.push(item);
    } else if (windowBatch.length < cap) {
      windowBatch.push(item);
    }
  }

  // When immediate cues (-1..+2) are already cached, merge any uncached priority-band cues
  // into a single quiet background windowBatch instead of firing two separate requests.
  if (!immediateUncached && priorityBatch.length > 0) {
    const merged = [...priorityBatch, ...windowBatch].slice(0, cap);
    return {
      needsPriority: false,
      needsFetch: merged.length > 0,
      priorityBatch: [],
      windowBatch: merged,
      windowStart,
      windowEnd,
      totalPending: merged.length,
    };
  }

  const totalPending = priorityBatch.length + windowBatch.length;
  return {
    needsPriority: priorityBatch.length > 0,
    needsFetch: totalPending > 0,
    priorityBatch,
    windowBatch,
    windowStart,
    windowEnd,
    totalPending,
  };
}

/**
 * Tokenize subtitle text into alternating segments of stage directions, words, and separators.
 * Word tokens carry a sequential `wordIdx` so chunk mapping can match spans cleanly.
 */
export function tokenizeSubtitleText(text) {
  const src = String(text || '');
  const tokens = [];
  // Matches: [stage], (stage), word (letters/digits/internal apostrophe or hyphen), or separator/newline
  const re = /(\[[^\]]*\]|\([^)]*\)|[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*|[^A-Za-z0-9[\]()]+)/g;
  let match;
  let wordIdx = 0;

  while ((match = re.exec(src)) !== null) {
    const raw = match[0];
    const isStage =
      (raw.startsWith('[') && raw.endsWith(']')) ||
      (raw.startsWith('(') && raw.endsWith(')'));
    const isWord = !isStage && /[A-Za-z]/.test(raw);
    tokens.push({
      text: raw,
      clean: isWord ? normalizeWord(raw) : '',
      isWord,
      isStage,
      wordIdx: isWord ? wordIdx++ : -1,
      chunkIndex: -1,
      chunk: null,
      isChunkMember: false,
    });
  }

  return tokens;
}

function splitCleanWords(phrase) {
  return String(phrase || '')
    .replace(/[’‘`]/g, "'")
    .split(/[^A-Za-z0-9'-]+/)
    .map((w) => normalizeWord(w))
    .filter(Boolean);
}

const IRREGULAR_LEMMA_MAP = (() => {
  const groups = [
    ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being'],
    ['have', 'has', 'had', 'having'],
    ['do', 'does', 'did', 'done', 'doing'],
    ['go', 'goes', 'went', 'gone', 'going'],
    ['get', 'gets', 'got', 'gotten', 'getting'],
    ['take', 'takes', 'took', 'taken', 'taking'],
    ['make', 'makes', 'made', 'making'],
    ['give', 'gives', 'gave', 'given', 'giving'],
    ['come', 'comes', 'came', 'coming'],
    ['see', 'sees', 'saw', 'seen', 'seeing'],
    ['put', 'puts', 'putting'],
    ['set', 'sets', 'setting'],
    ['cut', 'cuts', 'cutting'],
    ['let', 'lets', 'letting'],
    ['shut', 'shuts', 'shutting'],
    ['hit', 'hits', 'hitting'],
    ['bring', 'brings', 'brought', 'bringing'],
    ['buy', 'buys', 'bought', 'buying'],
    ['catch', 'catches', 'caught', 'catching'],
    ['think', 'thinks', 'thought', 'thinking'],
    ['fight', 'fights', 'fought', 'fighting'],
    ['teach', 'teaches', 'taught', 'teaching'],
    ['break', 'breaks', 'broke', 'broken', 'breaking'],
    ['blow', 'blows', 'blew', 'blown', 'blowing'],
    ['draw', 'draws', 'drew', 'drawn', 'drawing'],
    ['drive', 'drives', 'drove', 'driven', 'driving'],
    ['eat', 'eats', 'ate', 'eaten', 'eating'],
    ['fall', 'falls', 'fell', 'fallen', 'falling'],
    ['feel', 'feels', 'felt', 'feeling'],
    ['find', 'finds', 'found', 'finding'],
    ['fly', 'flies', 'flew', 'flown', 'flying'],
    ['forget', 'forgets', 'forgot', 'forgotten', 'forgetting'],
    ['freeze', 'freezes', 'froze', 'frozen', 'freezing'],
    ['grow', 'grows', 'grew', 'grown', 'growing'],
    ['hang', 'hangs', 'hung', 'hanging'],
    ['hear', 'hears', 'heard', 'hearing'],
    ['hide', 'hides', 'hid', 'hidden', 'hiding'],
    ['hold', 'holds', 'held', 'holding'],
    ['keep', 'keeps', 'kept', 'keeping'],
    ['know', 'knows', 'knew', 'known', 'knowing'],
    ['lay', 'lays', 'laid', 'laying'],
    ['lead', 'leads', 'led', 'leading'],
    ['leave', 'leaves', 'left', 'leaving'],
    ['lose', 'loses', 'lost', 'losing'],
    ['mean', 'means', 'meant', 'meaning'],
    ['meet', 'meets', 'met', 'meeting'],
    ['pay', 'pays', 'paid', 'paying'],
    ['ride', 'rides', 'rode', 'ridden', 'riding'],
    ['ring', 'rings', 'rang', 'rung', 'ringing'],
    ['rise', 'rises', 'rose', 'risen', 'rising'],
    ['run', 'runs', 'ran', 'running'],
    ['say', 'says', 'said', 'saying'],
    ['sell', 'sells', 'sold', 'selling'],
    ['send', 'sends', 'sent', 'sending'],
    ['shake', 'shakes', 'shook', 'shaken', 'shaking'],
    ['shoot', 'shoots', 'shot', 'shooting'],
    ['show', 'shows', 'showed', 'shown', 'showing'],
    ['sing', 'sings', 'sang', 'sung', 'singing'],
    ['sink', 'sinks', 'sank', 'sunk', 'sinking'],
    ['sit', 'sits', 'sat', 'sitting'],
    ['sleep', 'sleeps', 'slept', 'sleeping'],
    ['slide', 'slides', 'slid', 'sliding'],
    ['speak', 'speaks', 'spoke', 'spoken', 'speaking'],
    ['spend', 'spends', 'spent', 'spending'],
    ['spin', 'spins', 'spun', 'spinning'],
    ['stand', 'stands', 'stood', 'standing'],
    ['steal', 'steals', 'stole', 'stolen', 'stealing'],
    ['stick', 'sticks', 'stuck', 'sticking'],
    ['strike', 'strikes', 'struck', 'striking'],
    ['swear', 'swears', 'swore', 'sworn', 'swearing'],
    ['sweep', 'sweeps', 'swept', 'sweeping'],
    ['swim', 'swims', 'swam', 'swum', 'swimming'],
    ['swing', 'swings', 'swung', 'swinging'],
    ['tear', 'tears', 'tore', 'torn', 'tearing'],
    ['tell', 'tells', 'told', 'telling'],
    ['throw', 'throws', 'threw', 'thrown', 'throwing'],
    ['understand', 'understands', 'understood', 'understanding'],
    ['wake', 'wakes', 'woke', 'woken', 'waking'],
    ['wear', 'wears', 'wore', 'worn', 'wearing'],
    ['win', 'wins', 'won', 'winning'],
    ['write', 'writes', 'wrote', 'written', 'writing'],
    ['deal', 'deals', 'dealt', 'dealing'],
    ['dig', 'digs', 'dug', 'digging'],
    ['drink', 'drinks', 'drank', 'drunk', 'drinking'],
    ['feed', 'feeds', 'fed', 'feeding'],
    ['bite', 'bites', 'bit', 'bitten', 'biting'],
    ['choose', 'chooses', 'chose', 'chosen', 'choosing'],
    ['light', 'lights', 'lit', 'lighting'],
    ['shine', 'shines', 'shone', 'shining'],
  ];
  const map = new Map();
  for (const forms of groups) {
    const lemma = forms[0];
    for (const f of forms) {
      map.set(f, lemma);
    }
  }
  return map;
})();

function isRegularInflection(inflected, base) {
  if (!inflected || !base || inflected === base) return inflected === base;
  if (base.length < 2) return false;
  if (
    inflected === `${base}s` ||
    inflected === `${base}es` ||
    inflected === `${base}ed` ||
    inflected === `${base}d` ||
    inflected === `${base}ing`
  ) {
    return true;
  }
  if (base.endsWith('e') && base.length >= 3) {
    const stem = base.slice(0, -1);
    if (inflected === `${stem}ing` || inflected === `${stem}ed` || inflected === `${stem}d`) {
      return true;
    }
  }
  if (base.endsWith('y') && base.length >= 3) {
    const stem = base.slice(0, -1);
    if (inflected === `${stem}ies` || inflected === `${stem}ied`) {
      return true;
    }
  }
  // Consonant doubling (e.g. stop -> stopped/stopping, tap -> tapped/tapping)
  const lastChar = base[base.length - 1];
  if (
    base.length >= 3 &&
    /[bcdfghjklmnpqrstvwxz]/.test(lastChar) &&
    (inflected === `${base}${lastChar}ed` || inflected === `${base}${lastChar}ing`)
  ) {
    return true;
  }
  return false;
}

function wordsRoughlyMatch(tokenClean, targetClean) {
  if (!tokenClean || !targetClean) return false;
  if (tokenClean === targetClean) return true;
  const tokLemma = IRREGULAR_LEMMA_MAP.get(tokenClean);
  const tgtLemma = IRREGULAR_LEMMA_MAP.get(targetClean);
  if (tokLemma && tgtLemma && tokLemma === tgtLemma) return true;
  if (tokLemma && tokLemma === targetClean) return true;
  if (tgtLemma && tgtLemma === tokenClean) return true;
  if (isRegularInflection(tokenClean, targetClean) || isRegularInflection(targetClean, tokenClean)) {
    return true;
  }
  // Fallback stem tolerance for regular forms
  if (targetClean.length >= 3 && tokenClean.startsWith(targetClean) && tokenClean.length <= targetClean.length + 3) {
    return true;
  }
  return false;
}

const SEPARABLE_BOUNDARY_RE = /[,;.!?\n]/;
const COMMA_BOUNDARY_RE = /[,;]/;

/**
 * Map a cue's chunks onto tokenized subtitle text.
 * Supports:
 * 1) Contiguous single- or multi-word chunks (exact word sequence match; guards comma/semicolon boundaries)
 * 2) Separable 2-part phrasal verbs with 1~3 intervening words (e.g. "took the tiara off", "turn that bathtub into")
 * Excludes stage directions ([music], (SIGHS)).
 */
export function mapChunksToTokens(text, chunks = []) {
  const tokens = tokenizeSubtitleText(text);
  if (!Array.isArray(chunks) || chunks.length === 0) return tokens;

  const wordTokens = tokens
    .map((t, idx) => ({ token: t, idx }))
    .filter((entry) => entry.token.isWord);

  if (wordTokens.length === 0) return tokens;

  // Prioritize user-promoted chunks, then longer surfaces
  const ordered = chunks
    .map((chunk, origIdx) => ({
      chunk,
      origIdx,
      words: splitCleanWords(chunk?.surface || chunk?.baseForm || ''),
      baseWords: splitCleanWords(chunk?.baseForm || ''),
      surfaceHasComma: COMMA_BOUNDARY_RE.test(String(chunk?.surface || '')),
    }))
    .filter((item) => item.words.length > 0)
    .sort((a, b) => {
      const aUser = a.chunk.source === 'user' ? 1 : 0;
      const bUser = b.chunk.source === 'user' ? 1 : 0;
      if (aUser !== bUser) return bUser - aUser;
      return b.words.length - a.words.length;
    });

  const claimedWordPos = new Set();

  const tryClaimSpan = (startW, endW, chunk, origIdx, boundaryRe = null) => {
    for (let p = startW; p <= endW; p++) {
      if (claimedWordPos.has(p)) return false;
    }
    const startTokenIdx = wordTokens[startW].idx;
    const endTokenIdx = wordTokens[endW].idx;
    // Reject spans that cross a stage direction like "[music]" or disallowed punctuation boundary
    for (let ti = startTokenIdx; ti <= endTokenIdx; ti++) {
      if (tokens[ti].isStage) return false;
      if (boundaryRe && ti > startTokenIdx && ti < endTokenIdx && !tokens[ti].isWord) {
        if (boundaryRe.test(tokens[ti].text)) return false;
      }
    }
    for (let p = startW; p <= endW; p++) {
      claimedWordPos.add(p);
      const t = wordTokens[p].token;
      t.chunkIndex = origIdx;
      t.chunk = chunk;
      t.isChunkMember = true;
    }
    // Also mark intervening space tokens inside contiguous multi-word chunks so underline is unbroken
    for (let ti = startTokenIdx + 1; ti < endTokenIdx; ti++) {
      if (!tokens[ti].isWord && !tokens[ti].isStage && !tokens[ti].text.includes('\n')) {
        tokens[ti].chunkIndex = origIdx;
        tokens[ti].chunk = chunk;
        tokens[ti].isChunkMember = true;
      }
    }
    return true;
  };

  for (const item of ordered) {
    const targetWords = item.words;
    let matched = false;
    const contiguousBoundaryRe = item.surfaceHasComma ? null : COMMA_BOUNDARY_RE;

    // Pass 1: Contiguous exact word sequence match
    for (let w = 0; w <= wordTokens.length - targetWords.length; w++) {
      let ok = true;
      for (let k = 0; k < targetWords.length; k++) {
        if (wordTokens[w + k].token.clean !== targetWords[k]) {
          ok = false;
          break;
        }
      }
      if (ok && tryClaimSpan(w, w + targetWords.length - 1, item.chunk, item.origIdx, contiguousBoundaryRe)) {
        matched = true;
        break;
      }
    }

    if (matched) continue;

    // Pass 2: Separable 2-part phrasal verb (verb + 1~3 object words + particle, no clause boundary)
    const pairWords = targetWords.length === 2
      ? targetWords
      : item.baseWords.length === 2
        ? item.baseWords
        : null;

    if (pairWords) {
      const [firstW, secondW] = pairWords;
      for (let w = 0; w < wordTokens.length; w++) {
        if (claimedWordPos.has(w)) continue;
        if (!wordsRoughlyMatch(wordTokens[w].token.clean, firstW)) continue;
        for (let gap = 1; gap <= 3; gap++) {
          const endW = w + gap + 1;
          if (endW >= wordTokens.length) break;
          if (wordTokens[endW].token.clean === secondW) {
            if (tryClaimSpan(w, endW, item.chunk, item.origIdx, SEPARABLE_BOUNDARY_RE)) {
              matched = true;
              break;
            }
          }
        }
        if (matched) break;
      }
    }
  }

  return tokens;
}

/**
 * Opt(Alt) + Hover promotion helper:
 * - If the hovered word is already inside an existing chunk (`isInsideChunk`), keep existing chunks intact.
 * - Otherwise, promote either the contiguous inflected `baseForm` span around `clickedWordIdx`
 *   (e.g. "Tape measures" for "tape measure", "Charleston chew" for "Charleston Chew"),
 *   a separable 2-part phrasal verb span up to 3 intervening words (e.g. "took the tiara off" for "take off"),
 *   or the single clicked word itself as a `source: 'user'` chunk.
 */
export function promoteWordLookupToCueChunks({
  cueText,
  existingChunks = [],
  clickedWord = '',
  clickedWordIdx = -1,
  lookupResult,
}) {
  const safeChunks = Array.isArray(existingChunks) ? existingChunks.slice() : [];
  if (!lookupResult || !lookupResult.baseForm || !lookupResult.meaningEn) {
    return { promoted: false, isInsideChunk: false, chunks: safeChunks, chunk: null };
  }

  const tokens = mapChunksToTokens(cueText, safeChunks);
  const wordTokens = tokens.filter((t) => t.isWord);

  let targetWordPos = clickedWordIdx;
  if (targetWordPos < 0 || targetWordPos >= wordTokens.length) {
    const cleanClicked = normalizeWord(clickedWord);
    targetWordPos = wordTokens.findIndex((t) => t.clean === cleanClicked);
  }

  if (targetWordPos >= 0 && wordTokens[targetWordPos]?.isChunkMember) {
    return {
      promoted: false,
      isInsideChunk: true,
      chunks: safeChunks,
      chunk: null,
    };
  }

  const sliceExactSpan = (startPos, endPos, boundaryRe) => {
    for (let p = startPos; p <= endPos; p++) {
      if (wordTokens[p].isChunkMember) return '';
    }
    const startTokIdx = tokens.indexOf(wordTokens[startPos]);
    const endTokIdx = tokens.indexOf(wordTokens[endPos]);
    if (startTokIdx < 0 || endTokIdx < startTokIdx) return '';
    for (let ti = startTokIdx; ti <= endTokIdx; ti++) {
      if (tokens[ti].isStage) return '';
      if (boundaryRe && ti > startTokIdx && ti < endTokIdx && !tokens[ti].isWord) {
        if (boundaryRe.test(tokens[ti].text)) return '';
      }
    }
    return tokens
      .slice(startTokIdx, endTokIdx + 1)
      .map((t) => t.text)
      .join('')
      .trim();
  };

  let surface = '';
  const baseWords = splitCleanWords(lookupResult.baseForm);
  const baseHasComma = COMMA_BOUNDARY_RE.test(String(lookupResult.baseForm || ''));

  // Pass 1: Contiguous multi-word baseForm around hovered word (supports plural/tense/irregular inflections)
  if (baseWords.length > 1 && targetWordPos >= 0) {
    for (let start = Math.max(0, targetWordPos - baseWords.length + 1); start <= targetWordPos; start++) {
      const end = start + baseWords.length - 1;
      if (end >= wordTokens.length) continue;
      let allMatch = true;
      for (let k = 0; k < baseWords.length; k++) {
        if (!wordsRoughlyMatch(wordTokens[start + k].clean, baseWords[k])) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        const candidate = sliceExactSpan(start, end, baseHasComma ? null : COMMA_BOUNDARY_RE);
        if (candidate) {
          surface = candidate;
          break;
        }
      }
    }
  }

  // Pass 2: Separable 2-part phrasal verb around hovered word (e.g. "took the tiara off" for "take off")
  if (!surface && baseWords.length === 2 && targetWordPos >= 0) {
    const [firstW, secondW] = baseWords;
    // Case A: hovered on the verb (firstW) -> look forward 1..3 words for particle (secondW)
    if (wordsRoughlyMatch(wordTokens[targetWordPos].clean, firstW)) {
      for (let gap = 1; gap <= 3; gap++) {
        const end = targetWordPos + gap + 1;
        if (end >= wordTokens.length) break;
        if (wordTokens[end].clean === secondW) {
          const candidate = sliceExactSpan(targetWordPos, end, SEPARABLE_BOUNDARY_RE);
          if (candidate) {
            surface = candidate;
            break;
          }
        }
      }
    }
    // Case B: hovered on the particle (secondW) -> look backward 1..3 words for verb (firstW)
    if (!surface && wordTokens[targetWordPos].clean === secondW) {
      for (let gap = 1; gap <= 3; gap++) {
        const start = targetWordPos - gap - 1;
        if (start < 0) break;
        if (wordsRoughlyMatch(wordTokens[start].clean, firstW)) {
          const candidate = sliceExactSpan(start, targetWordPos, SEPARABLE_BOUNDARY_RE);
          if (candidate) {
            surface = candidate;
            break;
          }
        }
      }
    }
  }

  if (!surface) {
    surface =
      (targetWordPos >= 0 && wordTokens[targetWordPos] ? wordTokens[targetWordPos].text : '') ||
      String(clickedWord || '').trim() ||
      lookupResult.baseForm;
  }

  const newChunk = {
    surface,
    baseForm: String(lookupResult.baseForm).trim(),
    meaningEn: String(lookupResult.meaningEn).trim(),
    subChunks: [],
    category: normalizeChunkCategory(lookupResult.category),
    source: 'user',
  };

  const nextChunks = safeChunks.filter(
    (c) =>
      c &&
      String(c.surface || '').toLowerCase() !== newChunk.surface.toLowerCase()
  );
  nextChunks.push(newChunk);

  return {
    promoted: true,
    isInsideChunk: false,
    chunks: nextChunks,
    chunk: newChunk,
  };
}

/**
 * Shift + Hover removal helper: removes the target chunk from a cue's chunk list.
 */
export function removeChunkFromCueChunks(existingChunks = [], targetChunk = null) {
  if (!Array.isArray(existingChunks) || !targetChunk) {
    return Array.isArray(existingChunks) ? existingChunks.slice() : [];
  }
  const targetSurface = String(targetChunk.surface || '').trim().toLowerCase();
  const targetBase = String(targetChunk.baseForm || '').trim().toLowerCase();

  return existingChunks.filter((c) => {
    if (!c) return false;
    if (c === targetChunk) return false;
    const cs = String(c.surface || '').trim().toLowerCase();
    const cb = String(c.baseForm || '').trim().toLowerCase();
    if (targetSurface && cs === targetSurface && (!targetBase || cb === targetBase)) {
      return false;
    }
    return true;
  });
}

/**
 * Merge newly arrived AI chunks with existing user-promoted (`source === 'user'`) chunks
 * so user edits are never overwritten by background AI batches.
 */
export function mergeAiChunksWithUserChunks(aiChunks = [], existingChunks = []) {
  const userChunks = Array.isArray(existingChunks)
    ? existingChunks.filter((c) => c && c.source === 'user')
    : [];
  if (userChunks.length === 0) {
    return Array.isArray(aiChunks) ? aiChunks.slice() : [];
  }

  const userWordSets = userChunks.map((u) => new Set(splitCleanWords(u.surface || u.baseForm)));
  const filteredAi = (Array.isArray(aiChunks) ? aiChunks : []).filter((ai) => {
    if (!ai) return false;
    const aiWords = splitCleanWords(ai.surface || ai.baseForm);
    return !userWordSets.some((uSet) => aiWords.some((w) => uSet.has(w)));
  });

  return [...userChunks, ...filteredAi];
}

/**
 * Migrate any legacy chunk cache entries keyed by shifted (sync-adjusted) cue IDs
 * (`cue.legacyId`) onto the permanent sync-invariant `cue.id` (`baseStart|baseEnd|text`).
 * Returns the number of entries migrated/cleaned up.
 */
export function reconcileShiftedChunkCache(cues, chunkCache) {
  if (!Array.isArray(cues) || cues.length === 0 || !chunkCache || typeof chunkCache.get !== 'function') {
    return 0;
  }
  let migrated = 0;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (!cue || !cue.id || !cue.legacyId || cue.legacyId === cue.id) continue;
    const legacyEntry = chunkCache.get(cue.legacyId);
    if (!legacyEntry) continue;

    const currentEntry = chunkCache.get(cue.id);
    if (!currentEntry) {
      chunkCache.set(cue.id, legacyEntry);
    } else if (legacyEntry.source === 'ai' && currentEntry.source !== 'ai') {
      const merged = mergeAiChunksWithUserChunks(legacyEntry.chunks || [], currentEntry.chunks || []);
      chunkCache.set(cue.id, { source: 'ai', chunks: merged });
    }
    chunkCache.delete(cue.legacyId);
    migrated += 1;
  }
  return migrated;
}

/**
 * Compute AI vs local-fallback source share across currently loaded cues.
 * Percentages sum strictly to 100 when analyzedCount > 0.
 */
export function computeChunkSourceStats(cues, chunkCache) {
  const list = Array.isArray(cues) ? cues : [];
  const totalCues = list.length;
  if (!chunkCache || typeof chunkCache.get !== 'function' || totalCues === 0) {
    return {
      aiCount: 0,
      localCount: 0,
      analyzedCount: 0,
      totalCues,
      aiPct: 0,
      localPct: 0,
    };
  }

  let aiCount = 0;
  let localCount = 0;
  for (let i = 0; i < totalCues; i++) {
    const cue = list[i];
    if (!cue || !cue.id) continue;
    const entry = chunkCache.get(cue.id);
    if (!entry) continue;
    if (entry.source === 'fallback') {
      localCount += 1;
    } else {
      aiCount += 1;
    }
  }

  const analyzedCount = aiCount + localCount;
  if (analyzedCount === 0) {
    return {
      aiCount: 0,
      localCount: 0,
      analyzedCount: 0,
      totalCues,
      aiPct: 0,
      localPct: 0,
    };
  }

  const aiPct = Math.round((aiCount / analyzedCount) * 100);
  const localPct = 100 - aiPct;
  return {
    aiCount,
    localCount,
    analyzedCount,
    totalCues,
    aiPct,
    localPct,
  };
}

/**
 * Zero-latency client-side chunk display filter by category.
 * User-added chunks (`source === 'user'`) are ALWAYS kept regardless of category toggles.
 */
export function filterChunksBySettings(chunks = [], chunkFilter = null) {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const categories = chunkFilter && typeof chunkFilter === 'object' ? chunkFilter.categories : null;
  if (!categories || typeof categories !== 'object') return chunks.slice();

  return chunks.filter((c) => {
    if (!c) return false;
    if (c.source === 'user') return true;
    const cat = normalizeChunkCategory(c.category);
    return categories[cat] !== false;
  });
}

/**
 * Build a compact cueId -> [{ surface, baseForm }] map for display-only underlines
 * in the Side Panel subtitle list (omits cues with no visible chunks to keep IPC payloads tiny).
 */
export function buildChunkHighlightsPayload(cues, chunkCache, chunkFilter = null) {
  const out = {};
  if (!Array.isArray(cues) || !chunkCache || typeof chunkCache.get !== 'function') {
    return out;
  }
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (!cue || !cue.id) continue;
    const entry = chunkCache.get(cue.id);
    if (!entry || !Array.isArray(entry.chunks) || entry.chunks.length === 0) continue;
    const visibleChunks = filterChunksBySettings(entry.chunks, chunkFilter);
    if (visibleChunks.length === 0) continue;
    const compact = [];
    for (const c of visibleChunks) {
      const surface = String(c?.surface || '').trim();
      if (!surface) continue;
      const baseForm = String(c?.baseForm || surface).trim();
      compact.push({ surface, baseForm });
    }
    if (compact.length > 0) {
      out[cue.id] = compact;
    }
  }
  return out;
}

/**
 * Forced-English Google Search URL builder ('means' or 'image').
 */
export function buildGoogleSearchUrl(term, mode = 'means') {
  const clean = String(term || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (mode === 'image') {
    return `https://www.google.com/search?udm=2&q=${encodeURIComponent(clean)}&hl=en&gl=us`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(`${clean} means`)}&hl=en&gl=us&lr=lang_en`;
}
