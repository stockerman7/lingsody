// Zero-dependency Gemini Interactions API REST client for connection testing,
// multimodal audio-to-subtitle alignment, sliding-window chunk extraction,
// and on-demand single-word contextual lookups.

import {
  alignWordsToCandidates,
  buildAlignmentPrompt,
  extractInteractionText,
  parseAlignmentResponse,
} from '../../core/ai-sync.js';
import {
  CHUNK_RESPONSE_SCHEMA,
  WORD_LOOKUP_SCHEMA,
  buildChunkBatchPrompt,
  buildWordLookupPrompt,
  parseChunkBatchResponse,
  parseWordLookupResponse,
} from '../../core/chunk-engine.js';
import { t } from '../../core/i18n.js';
import {
  CHUNK_BATCH_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  TEST_CONNECTION_TIMEOUT_MS,
  WORD_LOOKUP_TIMEOUT_MS,
  abortableSleep,
  fetchWithTimeout,
  normalizeWordLookupFailure,
  parseRetryAfterMs,
} from './shared.js';

const BASE_V1BETA = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';
const TRANSCRIBE_FALLBACK_MODEL = 'gemini-3.6-flash';

export { parseRetryAfterMs };

async function callInteractionsApi(
  apiKey,
  _model,
  body,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  externalSignal = null
) {
  return fetchWithTimeout(
    BASE_V1BETA,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': API_REVISION,
      },
      body: JSON.stringify(body),
    },
    {
      timeoutMs,
      externalSignal,
      providerName: 'Gemini',
    }
  );
}

export async function testGeminiConnection({ apiKey, model }) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      error: t('apiFeedbackEnterKey', undefined, 'Please enter your API key first.'),
    };
  }

  const startedAt = Date.now();

  // gemini-3.5-transcribe is audio-only; verify key with lightweight flash-lite probe models
  const probeModels =
    model === 'gemini-3.5-transcribe'
      ? ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.6-flash']
      : [model];

  let lastRes = null;
  for (const probeModel of probeModels) {
    const res = await callInteractionsApi(
      trimmedKey,
      probeModel,
      {
        model: probeModel,
        store: false,
        input: 'Reply with OK.',
      },
      TEST_CONNECTION_TIMEOUT_MS
    );

    const latencyMs = Date.now() - startedAt;
    if (res.ok) {
      const reply = extractInteractionText(res.data);
      return {
        ok: true,
        provider: 'gemini',
        model,
        latencyMs,
        reply: reply.slice(0, 40) || 'OK',
      };
    }

    lastRes = { ok: false, error: res.error, latencyMs };
    if (res.status !== 503 && res.status !== 500) {
      return lastRes;
    }
  }

  return lastRes || { ok: false, error: t('apiFeedbackTestFail', undefined, 'Connection test failed.') };
}

function sliceUtf8Bytes(str, startIndex, endIndex) {
  if (typeof str !== 'string' || !Number.isFinite(startIndex) || !Number.isFinite(endIndex)) {
    return '';
  }
  try {
    const bytes = new TextEncoder().encode(str);
    return new TextDecoder().decode(bytes.slice(startIndex, endIndex)).trim();
  } catch {
    return str.slice(startIndex, endIndex).trim();
  }
}

export function extractTranscribeWords(responseJson) {
  if (!responseJson || typeof responseJson !== 'object') return [];
  const words = [];
  const containers = [
    ...(Array.isArray(responseJson.steps) ? responseJson.steps : []),
    ...(Array.isArray(responseJson.outputs) ? responseJson.outputs : []),
  ];

  for (const item of containers) {
    if (!item || typeof item !== 'object') continue;
    const parts = Array.isArray(item.content) ? item.content : [item];
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      if (Array.isArray(part.words)) {
        words.push(...part.words);
      }
      if (Array.isArray(part.annotations)) {
        for (const ann of part.annotations) {
          if (!ann || typeof ann !== 'object') continue;
          const hasTiming =
            ann.start_offset !== undefined ||
            ann.startOffset !== undefined ||
            ann.start !== undefined ||
            ann.start_time !== undefined ||
            ann.startTime !== undefined;
          if (!hasTiming) continue;

          const wordText =
            ann.text ||
            ann.word ||
            (typeof part.text === 'string' &&
            typeof ann.start_index === 'number' &&
            typeof ann.end_index === 'number'
              ? sliceUtf8Bytes(part.text, ann.start_index, ann.end_index)
              : '');
          if (wordText) {
            words.push({
              ...ann,
              text: wordText,
            });
          }
        }
      }
    }
  }
  return words;
}

export async function analyzeAudioForSync({
  apiKey,
  model,
  wavBase64,
  mimeType = 'audio/wav',
  clipDurationSec,
  candidates,
}) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      error: t('errAiNeedKeyFirst', undefined, 'Please enter and save your API key in the API tab first.'),
    };
  }

  let transcribeFallbackReason = '';

  if (model === 'gemini-3.5-transcribe') {
    const res = await callInteractionsApi(trimmedKey, model, {
      model,
      store: false,
      input: [
        {
          type: 'audio',
          data: wavBase64,
          mime_type: mimeType,
        },
      ],
      generation_config: {
        transcription_config: {
          mode: {
            type: 'verbatim',
            timestamp_granularities: ['word'],
          },
        },
      },
    });

    if (res.ok) {
      const words = extractTranscribeWords(res.data);
      let matches = alignWordsToCandidates(words, candidates);
      if (matches.length === 0) {
        const rawText = extractInteractionText(res.data);
        matches = parseAlignmentResponse(rawText);
      }
      if (matches.length > 0) {
        return { ok: true, matches, usedModel: 'gemini-3.5-transcribe', source: 'transcribe' };
      }
      // If transcribe produced no direct lexical match (e.g., paraphrased/translated subtitles),
      // fall through seamlessly to multimodal alignment using the same audio clip.
      transcribeFallbackReason = 'no-direct-word-match';
    } else if (res.status !== 503 && res.status !== 500 && res.status !== 404) {
      return res;
    } else {
      transcribeFallbackReason = `status-${res.status}`;
    }
  }

  const prompt = buildAlignmentPrompt(candidates, clipDurationSec);
  const candidatesToTry =
    model === 'gemini-3.5-transcribe' ? [TRANSCRIBE_FALLBACK_MODEL] : [model];
  let lastRes = null;

  for (let i = 0; i < candidatesToTry.length; i++) {
    const tryModel = candidatesToTry[i];
    const res = await callInteractionsApi(trimmedKey, tryModel, {
      model: tryModel,
      store: false,
      input: [
        { type: 'text', text: prompt },
        { type: 'audio', data: wavBase64, mime_type: mimeType },
      ],
    });

    if (res.ok) {
      const rawText = extractInteractionText(res.data);
      const matches = parseAlignmentResponse(rawText);
      return {
        ok: true,
        matches,
        rawText,
        usedModel: tryModel,
        source: 'multimodal',
        fallbackFrom: transcribeFallbackReason ? 'gemini-3.5-transcribe' : '',
      };
    }

    lastRes = res;
    if (res.status !== 503 && res.status !== 500) {
      return res;
    }
  }

  return (
    lastRes || {
      ok: false,
      error: t('errServerBusy', undefined, 'AI servers are temporarily busy. Please try again shortly.'),
    }
  );
}

/**
 * Analyze a sliding-window batch of subtitle cues (up to ~60 cues) for learning chunks.
 * Strict retry cap: at most 1 total retry (2 total HTTP requests combined).
 */
export async function analyzeChunkBatch({
  apiKey,
  model = 'gemini-3.5-flash-lite',
  cues = [],
  signal = null,
}) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      status: 0,
      missingKey: true,
      noApiKey: true,
      error: t('errChunkKeyUnset', undefined, 'Chunk API key is not configured.'),
    };
  }
  if (!Array.isArray(cues) || cues.length === 0) {
    return { ok: true, entries: {}, chunksByCueId: {}, usedModel: model };
  }

  const prompt = buildChunkBatchPrompt(cues);
  const requestedIds = cues.map((c) => c.id);
  const body = {
    model,
    store: false,
    input: prompt,
    response_mime_type: 'application/json',
    response_format: CHUNK_RESPONSE_SCHEMA,
    generation_config: {
      temperature: 0.1,
    },
  };

  const maxTotalRetries = 1;
  let lastStatus = 0;
  let lastError = t('errChunkReqFail', undefined, 'Chunk analysis request failed.');

  for (let attempt = 0; attempt <= maxTotalRetries; attempt++) {
    if (signal?.aborted) {
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: t('errChunkAborted', undefined, 'Chunk analysis was cancelled.'),
      };
    }

    const res = await callInteractionsApi(
      trimmedKey,
      model,
      body,
      CHUNK_BATCH_TIMEOUT_MS,
      signal
    );

    if (res.aborted) {
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: res.error || t('errChunkAborted', undefined, 'Chunk analysis was cancelled.'),
      };
    }

    if (res.ok) {
      const rawText = extractInteractionText(res.data);
      const parsed = parseChunkBatchResponse(rawText, requestedIds);
      if (parsed.ok) {
        const entries = Object.fromEntries(parsed.entries);
        return {
          ok: true,
          entries,
          chunksByCueId: entries,
          usedModel: model,
        };
      }
      lastStatus = 200;
      lastError = t('errChunkParse', undefined, 'Failed to parse chunk analysis JSON.');
      if (attempt < maxTotalRetries) {
        const ok = await abortableSleep(1500, signal);
        if (!ok) {
          return {
            ok: false,
            status: 0,
            aborted: true,
            error: t('errChunkAborted', undefined, 'Chunk analysis was cancelled.'),
          };
        }
        continue;
      }
      return {
        ok: false,
        status: 200,
        transient: true,
        error: lastError,
      };
    }

    lastStatus = Number(res.status || 0);
    lastError = res.error || lastError;

    if (lastStatus === 400 || lastStatus === 401 || lastStatus === 403 || lastStatus === 404) {
      return {
        ok: false,
        status: lastStatus,
        authError: lastStatus === 401 || lastStatus === 403,
        error: lastError,
      };
    }

    if (lastStatus === 429) {
      if (attempt < maxTotalRetries) {
        const waitMs = Math.max(4500, Math.min(12000, Number(res.retryAfterMs) || 4500));
        const ok = await abortableSleep(waitMs, signal);
        if (!ok) {
          return {
            ok: false,
            status: 0,
            aborted: true,
            error: t('errChunkAborted', undefined, 'Chunk analysis was cancelled.'),
          };
        }
        continue;
      }
      return {
        ok: false,
        status: 429,
        rateLimited: true,
        error: lastError,
      };
    }

    if (attempt < maxTotalRetries) {
      const delay = lastStatus >= 500 ? 2500 : 1500;
      const ok = await abortableSleep(delay, signal);
      if (!ok) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: t('errChunkAborted', undefined, 'Chunk analysis was cancelled.'),
        };
      }
      continue;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    rateLimited: lastStatus === 429,
    serverOverloaded: lastStatus >= 500,
    transient: true,
    error: lastError,
  };
}

export async function lookupWordMeaning({
  apiKey,
  model = 'gemini-3.5-flash-lite',
  word,
  sentence = '',
  signal = null,
}) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      status: 0,
      missingKey: true,
      noApiKey: true,
      error: t('errWordNeedApiKey', undefined, 'Enter your API key in the API tab to look up words.'),
    };
  }

  const cleanWord = String(word || '').trim();
  if (!cleanWord) {
    return {
      ok: false,
      status: 0,
      error: t('errWordEmptyResp', undefined, 'Word meaning response was empty.'),
    };
  }
  if (!/[A-Za-z]/.test(cleanWord)) {
    return {
      ok: false,
      status: 0,
      error: t('errWordEnglishOnly', undefined, 'Word lookup is only available for English words.'),
    };
  }

  const prompt = buildWordLookupPrompt(cleanWord, sentence);
  const body = {
    model,
    store: false,
    input: prompt,
    response_mime_type: 'application/json',
    response_format: WORD_LOOKUP_SCHEMA,
    generation_config: {
      temperature: 0.1,
    },
  };

  const res = await callInteractionsApi(
    trimmedKey,
    model,
    body,
    WORD_LOOKUP_TIMEOUT_MS,
    signal
  );

  if (res.aborted) {
    return { ok: false, status: 0, aborted: true, error: res.error };
  }
  if (!res.ok) {
    return normalizeWordLookupFailure(res, 'Gemini');
  }

  const rawText = extractInteractionText(res.data);
  const parsed = parseWordLookupResponse(rawText, cleanWord);
  if (!parsed) {
    return {
      ok: false,
      status: 200,
      error: t('errWordEmptyResp', undefined, 'Word meaning response was empty.'),
    };
  }

  return {
    ok: true,
    baseForm: parsed.baseForm,
    meaningEn: parsed.meaningEn,
    usedModel: model,
  };
}
