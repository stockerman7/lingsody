// Pure YouTube subtitle parser (fmt=json3 primary + XML/timedtext fallback)
// with ASR (auto-generated caption) rolling-duplicate deduplication and natural cue merging.
// Pure string parser (Trusted Types CSP compliant).

import { fnv1a } from '../../core/subtitles.js';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
      return NAMED_ENTITIES[lower];
    }
    if (lower.startsWith('#x')) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith('#')) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : match;
    }
    return match;
  });
}

function cleanCueText(raw, { singleLine = false } = {}) {
  const decoded = decodeHtmlEntities(String(raw || ''))
    .replace(/\u200B|\uFEFF/g, '')
    .replace(/\r\n?/g, '\n');

  if (singleLine) {
    return decoded.replace(/\s+/g, ' ').trim();
  }

  return decoded
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function roundMsToSec(ms) {
  return Math.round((Number(ms) / 1000) * 1000) / 1000;
}

function makeCueId(start, end, text, occurrence = 0) {
  const baseKey = `${start.toFixed(3)}|${end.toFixed(3)}|${text}`;
  return fnv1a(occurrence === 0 ? baseKey : `${baseKey}#${occurrence}`);
}

function finalizeYouTubeCues(cues) {
  const idCounts = new Map();
  return cues.map((c) => {
    const start = Math.round(Math.max(0, c.start) * 1000) / 1000;
    const end = Math.round(Math.max(start + 0.15, c.end) * 1000) / 1000;
    const baseKey = `${start.toFixed(3)}|${end.toFixed(3)}|${c.text}`;
    const count = idCounts.get(baseKey) || 0;
    idCounts.set(baseKey, count + 1);
    return {
      id: makeCueId(start, end, c.text, count),
      start,
      end,
      baseStart: start,
      baseEnd: end,
      text: c.text,
      ...(Array.isArray(c.words) && c.words.length > 0 ? { words: c.words } : {}),
    };
  });
}

function normalizeWordsForCompare(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strip rolling duplicate prefix when YouTube ASR repeats the tail of the previous cue.
 */
function stripRollingOverlap(prevText, nextText) {
  const prevLines = String(prevText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const nextLines = String(nextText || '').split('\n').map((s) => s.trim()).filter(Boolean);

  if (prevLines.length > 0 && nextLines.length > 1) {
    const prevLastNorm = normalizeWordsForCompare(prevLines[prevLines.length - 1]);
    const nextFirstNorm = normalizeWordsForCompare(nextLines[0]);
    if (prevLastNorm && prevLastNorm === nextFirstNorm) {
      return nextLines.slice(1).join(' ').trim();
    }
  }

  const prevNorm = normalizeWordsForCompare(prevText);
  const nextNorm = normalizeWordsForCompare(nextText);
  if (!prevNorm || !nextNorm) return nextText;
  if (prevNorm === nextNorm) return '';

  // Word-level suffix/prefix overlap (e.g. "I think we" -> "we should go now")
  const prevWords = String(prevText).trim().split(/\s+/);
  const nextWords = String(nextText).trim().split(/\s+/);
  const maxOverlap = Math.min(prevWords.length, nextWords.length, 6);
  for (let len = maxOverlap; len >= 2; len--) {
    const tail = normalizeWordsForCompare(prevWords.slice(-len).join(' '));
    const head = normalizeWordsForCompare(nextWords.slice(0, len).join(' '));
    if (tail && tail === head) {
      return nextWords.slice(len).join(' ').trim();
    }
  }

  return nextText;
}

const SENTENCE_END_RE = /[.!?]["')\]]*$/;
const STRONG_SENTENCE_END_RE = /[.!?]["'”’)\]]*$/;
const CLAUSE_PUNCT_RE = /[,;:—–-]["'”’)\]]*$/;
const SPEAKER_MARKER_RE = /^>>/;
const ABBREVIATION_WORDS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'inc',
  'ltd',
  'co',
  'no',
  'fig',
  'eg',
  'ie',
  'am',
  'pm',
  'us',
  'uk',
  'un',
]);
const CLAUSE_CONJUNCTIONS = new Set([
  'and',
  'but',
  'or',
  'so',
  'because',
  'that',
  'which',
  'when',
  'while',
  'if',
  'who',
  'where',
  'though',
  'although',
  'since',
  'until',
  'unless',
  'before',
  'after',
]);
const CLAUSE_SOFT_BREAKS = new Set([
  'to',
  'on',
  'in',
  'for',
  'with',
  'about',
  'from',
  'into',
  'at',
  'is',
  'was',
  'are',
  'were',
]);
const TRAILING_STICKY_WORDS = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'my', 'your', 'our', 'his', 'her', 'their', 'this', 'that']);
const REFLOW_COLLECT_MAX_WORDS = 36;
const REFLOW_COLLECT_MAX_DUR_SEC = 14.0;
const REFLOW_BALANCED_MAX_CHARS = 84;
const REFLOW_BALANCED_MAX_WORDS = 16;
const REFLOW_BALANCED_MAX_DUR_SEC = 6.5;

function isSentenceEndingToken(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token || !STRONG_SENTENCE_END_RE.test(token)) return false;
  if (/\.{2,}["'”’)\]]*$/.test(token)) return false;
  const stripped = token.replace(/["'”’)\]]+$/g, '');
  if (!stripped.endsWith('.')) return true; // '!' or '?'
  const body = stripped.slice(0, -1);
  if (!body) return false;
  if (/^[A-Za-z]$/.test(body)) return false;
  if (/^(?:[A-Za-z]\.){1,}[A-Za-z]?$/.test(body)) return false;
  const lowerClean = body.replace(/[^A-Za-z]/g, '').toLowerCase();
  if (ABBREVIATION_WORDS.has(lowerClean)) return false;
  return true;
}

function dedupeAndClampRawAsrCues(rawCues) {
  const sortedRaw = [...rawCues].sort(
    (a, b) =>
      (Number(a?.start) || 0) - (Number(b?.start) || 0) ||
      (Number(a?.end) || 0) - (Number(b?.end) || 0)
  );

  const deduped = [];
  for (const cue of sortedRaw) {
    if (!cue || !cue.text) continue;
    let text = cleanCueText(cue.text, { singleLine: true });
    if (!text) continue;

    let words = Array.isArray(cue.words) ? cue.words : undefined;
    const prev = deduped[deduped.length - 1];
    if (prev && cue.start <= prev.end + 0.35) {
      const stripped = stripRollingOverlap(prev.text, text);
      if (!stripped) continue;
      if (stripped !== text) {
        const origCount = text.split(/\s+/).filter(Boolean).length;
        const keptCount = stripped.split(/\s+/).filter(Boolean).length;
        if (Array.isArray(words) && keptCount < origCount) {
          words = words.slice(Math.max(0, words.length - keptCount));
        }
        text = stripped;
      }
    }

    const start = Math.max(0, Number(cue.start) || 0);
    const end = Math.max(start + 0.15, Number(cue.end) || start + 1.5);
    deduped.push({ start, end, text, words });
  }

  for (let i = 0; i < deduped.length - 1; i++) {
    if (deduped[i].end > deduped[i + 1].start && deduped[i + 1].start > deduped[i].start + 0.08) {
      deduped[i].end = deduped[i + 1].start;
    }
  }
  return deduped;
}

function flattenTimedWords(dedupedCues) {
  const out = [];
  for (const cue of dedupedCues) {
    const start = cue.start;
    const end = Math.max(start + 0.15, cue.end);
    const span = end - start;

    const textTokens = cue.text.split(/\s+/).filter(Boolean);
    if (textTokens.length === 0) continue;

    const rawWords = Array.isArray(cue.words) && cue.words.length > 0 ? cue.words : null;
    if (rawWords && rawWords.length === textTokens.length) {
      for (let i = 0; i < rawWords.length; i++) {
        const w = rawWords[i];
        const wStart = Math.min(end - 0.02, Math.max(start, start + (Number(w.offsetMs) || 0) / 1000));
        const nextOffsetMs = i + 1 < rawWords.length ? Number(rawWords[i + 1].offsetMs) : NaN;
        const wEnd =
          Number.isFinite(nextOffsetMs) && start + nextOffsetMs / 1000 > wStart
            ? Math.min(end, start + nextOffsetMs / 1000)
            : i + 1 < rawWords.length
              ? Math.min(end, wStart + Math.max(0.08, (end - wStart) / (rawWords.length - i)))
              : end;
        out.push({
          text: textTokens[i],
          start: wStart,
          end: Math.max(wStart + 0.04, wEnd),
        });
      }
      continue;
    }

    const totalChars = textTokens.reduce((sum, tok) => sum + Math.max(1, tok.length), 0);
    let cursor = start;
    for (let i = 0; i < textTokens.length; i++) {
      const weight = Math.max(1, textTokens[i].length) / totalChars;
      const wStart = cursor;
      const wEnd = i === textTokens.length - 1 ? end : Math.min(end, wStart + span * weight);
      out.push({
        text: textTokens[i],
        start: wStart,
        end: Math.max(wStart + 0.04, wEnd),
      });
      cursor = wEnd;
    }
  }
  return out;
}

function buildWordSliceLengthInfo(wordSlice) {
  const prefixChars = new Array(wordSlice.length + 1);
  prefixChars[0] = 0;
  for (let i = 0; i < wordSlice.length; i++) {
    const len = String(wordSlice[i].text || '').length;
    prefixChars[i + 1] = prefixChars[i] + (i > 0 ? 1 : 0) + len;
  }
  return {
    prefixChars,
    totalChars: prefixChars[wordSlice.length],
  };
}

/**
 * Recursively splits an overly long ASR sentence (> ~84 chars / 16 words / 6.5s)
 * near its visual midpoint, preferring:
 *   1. Clause punctuation (`,`, `;`, `:`, `—`)
 *   2. Conjunction / clause starter (`and`, `but`, `if`, `so`, `because`, `when`, `which`, ...)
 *   3. Soft clause/preposition boundary (`to`, `on`, `in`, `for`, `is`, ...)
 *   4. Balanced word boundary avoiding trailing articles/prepositions
 */
function splitLongSentenceBalanced(wordSlice, depth = 0) {
  if (!Array.isArray(wordSlice) || wordSlice.length < 6 || depth >= 4) {
    return [wordSlice];
  }

  const { prefixChars, totalChars } = buildWordSliceLengthInfo(wordSlice);
  const duration = Math.max(0, wordSlice[wordSlice.length - 1].end - wordSlice[0].start);
  if (
    totalChars <= REFLOW_BALANCED_MAX_CHARS &&
    wordSlice.length <= REFLOW_BALANCED_MAX_WORDS &&
    duration <= REFLOW_BALANCED_MAX_DUR_SEC
  ) {
    return [wordSlice];
  }

  const midpoint = totalChars / 2;
  const minWords = 3;
  const maxIdx = wordSlice.length - minWords;

  const pickBest = (predicate, minRatio, maxRatio) => {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let k = minWords; k <= maxIdx; k++) {
      const leftChars = prefixChars[k];
      const ratio = leftChars / totalChars;
      if (ratio < minRatio || ratio > maxRatio) continue;
      if (!predicate(k)) continue;
      const dist = Math.abs(leftChars - midpoint);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = k;
      }
    }
    return bestIdx;
  };

  // Tier 1: comma / semicolon / colon / dash closest to midpoint
  let splitIdx = pickBest((k) => CLAUSE_PUNCT_RE.test(wordSlice[k - 1].text), 0.28, 0.74);

  // Tier 2: conjunction / clause starter closest to midpoint
  if (splitIdx < 0) {
    splitIdx = pickBest((k) => {
      const lw = wordSlice[k].text.replace(/[^A-Za-z]/g, '').toLowerCase();
      return CLAUSE_CONJUNCTIONS.has(lw);
    }, 0.24, 0.76);
  }

  // Tier 3: preposition / linking verb boundary
  if (splitIdx < 0) {
    splitIdx = pickBest((k) => {
      const lw = wordSlice[k].text.replace(/[^A-Za-z]/g, '').toLowerCase();
      return CLAUSE_SOFT_BREAKS.has(lw);
    }, 0.3, 0.7);
  }

  // Tier 4: balanced word boundary avoiding orphan articles at end of left clause
  if (splitIdx < 0) {
    splitIdx = pickBest((k) => {
      const prevLw = wordSlice[k - 1].text.replace(/[^A-Za-z]/g, '').toLowerCase();
      return !TRAILING_STICKY_WORDS.has(prevLw);
    }, 0.35, 0.65);
  }
  if (splitIdx < 0) {
    splitIdx = pickBest(() => true, 0.25, 0.75);
  }
  if (splitIdx < minWords || splitIdx > maxIdx) {
    return [wordSlice];
  }

  const left = wordSlice.slice(0, splitIdx);
  const right = wordSlice.slice(splitIdx);
  return [
    ...splitLongSentenceBalanced(left, depth + 1),
    ...splitLongSentenceBalanced(right, depth + 1),
  ];
}

/**
 * Reflow YouTube auto-generated (ASR) cues into natural sentence units using per-word
 * timestamps (`tOffsetMs`), sentence-ending punctuation (excluding abbreviations like
 * Dr./Mr./U.S.), speaker changes (`>>`), silence gaps (>= 0.7s), and midpoint-balanced
 * clause splitting for long sentences (> ~84 chars / 16 words).
 */
export function reflowAsrCuesBySentence(rawCues) {
  if (!Array.isArray(rawCues) || rawCues.length === 0) return [];
  const deduped = dedupeAndClampRawAsrCues(rawCues);
  const words = flattenTimedWords(deduped);
  if (words.length === 0) return [];

  const sentences = [];
  let buf = [];

  const emitSlice = (slice) => {
    if (!slice || slice.length === 0) return;
    const start = slice[0].start;
    const end = Math.max(start + 0.15, slice[slice.length - 1].end);
    const text = slice
      .map((w) => w.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      sentences.push({
        start,
        end,
        text,
        words: slice.map((w) => ({
          text: w.text,
          offsetMs: Math.max(0, Math.round((w.start - start) * 1000)),
        })),
      });
    }
  };

  const flush = () => {
    if (buf.length === 0) return;
    const chunks = splitLongSentenceBalanced(buf);
    for (const slice of chunks) {
      emitSlice(slice);
    }
    buf = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = buf.length > 0 ? buf[buf.length - 1] : null;

    if (prev) {
      const gap = w.start - prev.end;
      const curDur = prev.end - buf[0].start;

      if (SPEAKER_MARKER_RE.test(w.text) && !SPEAKER_MARKER_RE.test(prev.text)) {
        flush();
      } else if (gap >= 0.7 && buf.length >= 2) {
        flush();
      } else if (buf.length >= REFLOW_COLLECT_MAX_WORDS || curDur >= REFLOW_COLLECT_MAX_DUR_SEC) {
        flush();
      }
    }

    buf.push(w);

    if (isSentenceEndingToken(w.text)) {
      flush();
    }
  }

  flush();

  for (let i = 0; i < sentences.length - 1; i++) {
    if (
      sentences[i].end > sentences[i + 1].start &&
      sentences[i + 1].start > sentences[i].start + 0.08
    ) {
      sentences[i].end = sentences[i + 1].start;
    }
  }

  return finalizeYouTubeCues(sentences);
}

/**
 * Refine raw ASR (auto-generated) cues:
 * 1. Deduplicate rolling overlapping lines
 * 2. Clamp overlapping end times cleanly
 * 3. Merge choppy micro-fragments (<= 4.5s, <= 14 words, gap <= 0.35s) into natural phrases
 *    so AI Chunk batching (60 cues) and hover lookup work smoothly without fragment spam.
 */
export function refineAsrCues(rawCues) {
  if (!Array.isArray(rawCues) || rawCues.length === 0) return [];

  const deduped = dedupeAndClampRawAsrCues(rawCues);

  // Merge choppy micro-fragments into natural readable cues
  const merged = [];
  for (const cur of deduped) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...cur, words: cur.words ? [...cur.words] : undefined });
      continue;
    }

    const gap = cur.start - prev.end;
    const combinedDur = cur.end - prev.start;
    const prevWordsCount = prev.text.split(/\s+/).filter(Boolean).length;
    const curWordsCount = cur.text.split(/\s+/).filter(Boolean).length;
    const combinedWords = prevWordsCount + curWordsCount;

    const shouldMerge =
      gap <= 0.35 &&
      !SENTENCE_END_RE.test(prev.text) &&
      prevWordsCount < 10 &&
      combinedWords <= 14 &&
      combinedDur <= 4.5;

    if (shouldMerge) {
      const shiftMs = Math.round((cur.start - prev.start) * 1000);
      if (Array.isArray(prev.words) && Array.isArray(cur.words)) {
        for (const w of cur.words) {
          prev.words.push({ text: w.text, offsetMs: (w.offsetMs || 0) + shiftMs });
        }
      }
      prev.text = `${prev.text} ${cur.text}`.replace(/\s+/g, ' ').trim();
      prev.end = Math.max(prev.end, cur.end);
    } else {
      merged.push({ ...cur, words: cur.words ? [...cur.words] : undefined });
    }
  }

  return finalizeYouTubeCues(merged);
}

/**
 * Parse YouTube `fmt=json3` timedtext response into normalized cues.
 */
export function parseYouTubeJson3(
  rawJsonOrObj,
  { isAutoGenerated = false, sentenceReflow = false } = {}
) {
  let doc = rawJsonOrObj;
  if (typeof rawJsonOrObj === 'string') {
    const trimmed = rawJsonOrObj.trim();
    if (!trimmed) return [];
    try {
      doc = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.events)) {
    return [];
  }

  const rawCues = [];
  for (let i = 0; i < doc.events.length; i++) {
    const ev = doc.events[i];
    if (!ev || typeof ev !== 'object' || !Array.isArray(ev.segs)) continue;
    const tStartMs = Number(ev.tStartMs);
    if (!Number.isFinite(tStartMs) || tStartMs < 0) continue;

    let rawText = '';
    const words = [];
    for (const seg of ev.segs) {
      if (!seg || typeof seg.utf8 !== 'string') continue;
      rawText += seg.utf8;
      const wText = decodeHtmlEntities(seg.utf8).trim();
      if (wText && wText !== '\n') {
        words.push({
          text: wText,
          offsetMs: Number.isFinite(Number(seg.tOffsetMs)) ? Number(seg.tOffsetMs) : 0,
        });
      }
    }

    const text = cleanCueText(rawText, { singleLine: isAutoGenerated });
    if (!text) continue;

    let dDurationMs = Number(ev.dDurationMs);
    if (!Number.isFinite(dDurationMs) || dDurationMs <= 0) {
      const nextEv = doc.events[i + 1];
      const nextStart = nextEv ? Number(nextEv.tStartMs) : NaN;
      dDurationMs =
        Number.isFinite(nextStart) && nextStart > tStartMs
          ? Math.min(4000, nextStart - tStartMs)
          : 2000;
    }

    const start = roundMsToSec(tStartMs);
    const end = roundMsToSec(tStartMs + Math.max(150, dDurationMs));
    rawCues.push({
      start,
      end,
      text,
      words: words.length > 0 ? words : undefined,
    });
  }

  if (isAutoGenerated) {
    return sentenceReflow ? reflowAsrCuesBySentence(rawCues) : refineAsrCues(rawCues);
  }

  // Manual captions: sort by start, merge identical timestamps, clamp minor overlaps
  rawCues.sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const cue of rawCues) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.start - cue.start) < 0.05 && Math.abs(prev.end - cue.end) < 0.1) {
      if (!prev.text.includes(cue.text)) {
        prev.text = `${prev.text}\n${cue.text}`;
      }
      continue;
    }
    if (prev && prev.end > cue.start && cue.start > prev.start + 0.05) {
      prev.end = cue.start;
    }
    out.push({ ...cue });
  }

  return finalizeYouTubeCues(out);
}

function parseAttrValue(tagAttrs, attrName) {
  const re = new RegExp(`\\b${attrName}=(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = String(tagAttrs || '').match(re);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : '';
}

/**
 * Fallback parser for YouTube XML timedtext formats (`<text start="" dur="">` and `<p t="" d="">`).
 */
export function parseYouTubeXml(
  xmlText,
  { isAutoGenerated = false, sentenceReflow = false } = {}
) {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const rawCues = [];

  // Format 1: Classic <transcript><text start="1.23" dur="2.45">...</text></transcript>
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match;
  while ((match = textRe.exec(xmlText)) !== null) {
    const start = Number(parseAttrValue(match[1], 'start'));
    const dur = Number(parseAttrValue(match[1], 'dur')) || 2.0;
    if (!Number.isFinite(start) || start < 0) continue;
    const stripped = match[2].replace(/<[^>]+>/g, '');
    const text = cleanCueText(stripped, { singleLine: isAutoGenerated });
    if (!text) continue;
    rawCues.push({
      start: Math.round(start * 1000) / 1000,
      end: Math.round((start + Math.max(0.15, dur)) * 1000) / 1000,
      text,
    });
  }

  // Format 2: srv3 <timedtext><body><p t="1230" d="2450">...</p></body></timedtext>
  if (rawCues.length === 0) {
    const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    while ((match = pRe.exec(xmlText)) !== null) {
      const tMs = Number(parseAttrValue(match[1], 't'));
      const dMs = Number(parseAttrValue(match[1], 'd')) || 2000;
      if (!Number.isFinite(tMs) || tMs < 0) continue;
      const stripped = match[2].replace(/<[^>]+>/g, '');
      const text = cleanCueText(stripped, { singleLine: isAutoGenerated });
      if (!text) continue;
      rawCues.push({
        start: roundMsToSec(tMs),
        end: roundMsToSec(tMs + Math.max(150, dMs)),
        text,
      });
    }
  }

  if (rawCues.length === 0) return [];
  if (isAutoGenerated) {
    return sentenceReflow ? reflowAsrCuesBySentence(rawCues) : refineAsrCues(rawCues);
  }

  rawCues.sort((a, b) => a.start - b.start);
  return finalizeYouTubeCues(rawCues);
}

/**
 * Auto-detect YouTube subtitle payload format (JSON3 vs XML) and parse into canonical cues.
 */
export function parseYouTubeSubtitle(rawText, options = {}) {
  if (!rawText) return [];
  if (typeof rawText === 'object') {
    return parseYouTubeJson3(rawText, options);
  }
  const trimmed = String(rawText).trimStart();
  if (trimmed.startsWith('{')) {
    return parseYouTubeJson3(trimmed, options);
  }
  if (trimmed.startsWith('<')) {
    return parseYouTubeXml(trimmed, options);
  }
  return [];
}
