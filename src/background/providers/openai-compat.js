// Zero-dependency OpenAI-compatible REST adapter powering:
// - OpenAI (Chat Completions with Strict JSON Schema + Whisper Audio Transcriptions)
// - Groq (Whisper Large v3 Turbo Audio Transcriptions)
// - OpenRouter (Chat Completions gateway for DeepSeek, Grok, Llama, Claude, GPT, Gemini)

import { alignWordsToCandidates } from '../../core/ai-sync.js';
import { getProviderMeta } from '../../core/ai-providers.js';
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
  base64ToUint8Array,
  fetchWithTimeout,
  normalizeWordLookupFailure,
} from './shared.js';

const OPENROUTER_REFERER = 'https://stockerman7.github.io/lingsody/';
const OPENROUTER_TITLE = 'Lingsody';

/**
 * Recursively clone a JSON Schema and enforce `additionalProperties: false`
 * on every object node, as required by OpenAI Structured Outputs (`strict: true`).
 */
export function toStrictOpenAiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map((item) => toStrictOpenAiSchema(item));

  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'properties' && v && typeof v === 'object') {
      const nextProps = {};
      for (const [pk, pv] of Object.entries(v)) {
        nextProps[pk] = toStrictOpenAiSchema(pv);
      }
      out.properties = nextProps;
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = toStrictOpenAiSchema(v);
    } else {
      out[k] = v;
    }
  }
  if (out.type === 'object') {
    out.additionalProperties = false;
  }
  return out;
}

const STRICT_CHUNK_SCHEMA = toStrictOpenAiSchema(CHUNK_RESPONSE_SCHEMA);
const STRICT_WORD_SCHEMA = toStrictOpenAiSchema(WORD_LOOKUP_SCHEMA);

function buildHeaders(providerId, apiKey, { json = true } = {}) {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
  };
  if (json) {
    headers['Content-Type'] = 'application/json';
  }
  if (providerId === 'openrouter') {
    headers['HTTP-Referer'] = OPENROUTER_REFERER;
    headers['X-Title'] = OPENROUTER_TITLE;
  }
  return headers;
}

function extractChatText(responseJson) {
  const msg = responseJson?.choices?.[0]?.message;
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content.trim();
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

export function extractWhisperWords(responseJson) {
  if (!responseJson || typeof responseJson !== 'object') return [];
  if (Array.isArray(responseJson.words) && responseJson.words.length > 0) {
    return responseJson.words;
  }
  if (Array.isArray(responseJson.segments)) {
    const collected = [];
    for (const seg of responseJson.segments) {
      if (seg && Array.isArray(seg.words)) {
        collected.push(...seg.words);
      }
    }
    if (collected.length > 0) return collected;
  }
  return [];
}

export async function testOpenAiCompatConnection({
  provider = 'openai',
  feature = 'chunk',
  apiKey,
  model,
}) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      error: t('apiFeedbackEnterKey', undefined, 'Please enter your API key first.'),
    };
  }

  const meta = getProviderMeta(provider);
  const baseUrl = meta.apiBaseUrl;
  const startedAt = Date.now();

  // For audio transcription models (OpenAI Whisper / Groq Whisper), verify via zero-cost GET /models/{id}
  if (feature === 'sync') {
    const res = await fetchWithTimeout(
      `${baseUrl}/models/${encodeURIComponent(model)}`,
      {
        method: 'GET',
        headers: buildHeaders(provider, trimmedKey, { json: false }),
      },
      {
        timeoutMs: TEST_CONNECTION_TIMEOUT_MS,
        providerName: meta.shortName,
      }
    );
    const latencyMs = Date.now() - startedAt;
    if (res.ok) {
      return {
        ok: true,
        provider,
        model,
        latencyMs,
        reply: 'OK',
      };
    }
    return { ok: false, error: res.error, latencyMs };
  }

  // For chat completion models (OpenAI / OpenRouter), perform a lightweight probe
  const body = {
    model,
    messages: [{ role: 'user', content: 'Reply with OK.' }],
  };
  if (provider === 'openrouter') {
    body.max_tokens = 16;
  }

  const res = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: buildHeaders(provider, trimmedKey, { json: true }),
      body: JSON.stringify(body),
    },
    {
      timeoutMs: TEST_CONNECTION_TIMEOUT_MS,
      providerName: meta.shortName,
    }
  );
  const latencyMs = Date.now() - startedAt;
  if (res.ok) {
    const reply = extractChatText(res.data);
    return {
      ok: true,
      provider,
      model,
      latencyMs,
      reply: reply.slice(0, 40) || 'OK',
    };
  }
  return { ok: false, error: res.error, latencyMs };
}

export async function analyzeAudioForSyncOpenAiCompat({
  provider = 'openai',
  apiKey,
  model,
  wavBase64,
  mimeType = 'audio/wav',
  candidates,
}) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      error: t('errAiNeedKeyFirst', undefined, 'Please enter and save your API key in the API tab first.'),
    };
  }

  const meta = getProviderMeta(provider);
  const bytes = base64ToUint8Array(wavBase64);
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  const formData = new FormData();
  formData.append('file', blob, 'clip.wav');
  formData.append('model', model);
  formData.append('response_format', 'verbose_json');
  formData.append('timestamp_granularities[]', 'word');
  formData.append('temperature', '0');

  const res = await fetchWithTimeout(
    `${meta.apiBaseUrl}/audio/transcriptions`,
    {
      method: 'POST',
      headers: buildHeaders(provider, trimmedKey, { json: false }),
      body: formData,
    },
    {
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
      providerName: meta.shortName,
    }
  );

  if (!res.ok) {
    return res;
  }

  const words = extractWhisperWords(res.data);
  const matches = alignWordsToCandidates(words, candidates);
  return {
    ok: true,
    matches,
    usedModel: model,
    source: 'transcribe',
  };
}

function buildChatRequestBody({ provider, model, prompt, schemaName, strictSchema, useResponseFormat = true }) {
  const body = {
    model,
    temperature: 0.1,
    messages: [
      {
        role: 'system',
        content: 'Respond with valid JSON only. No markdown fences or commentary.',
      },
      {
        role: 'user',
        content: prompt,
      },
    ],
  };

  if (useResponseFormat) {
    if (provider === 'openai') {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: schemaName,
          strict: true,
          schema: strictSchema,
        },
      };
    } else {
      body.response_format = { type: 'json_object' };
    }
  }
  return body;
}

export async function analyzeChunkBatchOpenAiCompat({
  provider = 'openai',
  apiKey,
  model,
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

  const meta = getProviderMeta(provider);
  const prompt = buildChunkBatchPrompt(cues);
  const requestedIds = cues.map((c) => c.id);

  const maxTotalRetries = 1;
  let useResponseFormat = true;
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

    const body = buildChatRequestBody({
      provider,
      model,
      prompt,
      schemaName: 'lingsody_chunk_batch',
      strictSchema: STRICT_CHUNK_SCHEMA,
      useResponseFormat,
    });

    const res = await fetchWithTimeout(
      `${meta.apiBaseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: buildHeaders(provider, trimmedKey, { json: true }),
        body: JSON.stringify(body),
      },
      {
        timeoutMs: CHUNK_BATCH_TIMEOUT_MS,
        externalSignal: signal,
        providerName: meta.shortName,
      }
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
      const rawText = extractChatText(res.data);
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

    // If a routed OpenRouter/custom model rejects `response_format` with 400, retry once without it
    if (lastStatus === 400 && useResponseFormat && attempt < maxTotalRetries) {
      useResponseFormat = false;
      continue;
    }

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

export async function lookupWordMeaningOpenAiCompat({
  provider = 'openai',
  apiKey,
  model,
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

  const meta = getProviderMeta(provider);
  const prompt = buildWordLookupPrompt(cleanWord, sentence);
  let body = buildChatRequestBody({
    provider,
    model,
    prompt,
    schemaName: 'lingsody_word_lookup',
    strictSchema: STRICT_WORD_SCHEMA,
    useResponseFormat: true,
  });

  let res = await fetchWithTimeout(
    `${meta.apiBaseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: buildHeaders(provider, trimmedKey, { json: true }),
      body: JSON.stringify(body),
    },
    {
      timeoutMs: WORD_LOOKUP_TIMEOUT_MS,
      externalSignal: signal,
      providerName: meta.shortName,
    }
  );

  // Fallback once without response_format if model rejects json_object/json_schema
  if (!res.ok && res.status === 400 && !res.aborted) {
    body = buildChatRequestBody({
      provider,
      model,
      prompt,
      schemaName: 'lingsody_word_lookup',
      strictSchema: STRICT_WORD_SCHEMA,
      useResponseFormat: false,
    });
    res = await fetchWithTimeout(
      `${meta.apiBaseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: buildHeaders(provider, trimmedKey, { json: true }),
        body: JSON.stringify(body),
      },
      {
        timeoutMs: WORD_LOOKUP_TIMEOUT_MS,
        externalSignal: signal,
        providerName: meta.shortName,
      }
    );
  }

  if (res.aborted) {
    return { ok: false, status: 0, aborted: true, error: res.error };
  }
  if (!res.ok) {
    return normalizeWordLookupFailure(res, meta.shortName);
  }

  const rawText = extractChatText(res.data);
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
