// Zero-dependency Anthropic Messages API REST adapter for AI Chunk batching
// and on-demand single-word contextual lookup (uses tool_use for strict schema JSON).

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
  TEST_CONNECTION_TIMEOUT_MS,
  WORD_LOOKUP_TIMEOUT_MS,
  abortableSleep,
  fetchWithTimeout,
  normalizeWordLookupFailure,
} from './shared.js';

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

function buildAnthropicHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

function extractAnthropicPayloadText(responseJson, toolName = '') {
  const blocks = Array.isArray(responseJson?.content) ? responseJson.content : [];
  if (toolName) {
    const toolBlock = blocks.find(
      (b) => b && b.type === 'tool_use' && b.name === toolName && b.input && typeof b.input === 'object'
    );
    if (toolBlock) {
      return JSON.stringify(toolBlock.input);
    }
  }
  return blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

export async function testAnthropicConnection({ apiKey, model }) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    return {
      ok: false,
      error: t('apiFeedbackEnterKey', undefined, 'Please enter your API key first.'),
    };
  }

  const startedAt = Date.now();
  const res = await fetchWithTimeout(
    ANTHROPIC_MESSAGES_URL,
    {
      method: 'POST',
      headers: buildAnthropicHeaders(trimmedKey),
      body: JSON.stringify({
        model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
    },
    {
      timeoutMs: TEST_CONNECTION_TIMEOUT_MS,
      providerName: 'Claude',
    }
  );
  const latencyMs = Date.now() - startedAt;
  if (res.ok) {
    const reply = extractAnthropicPayloadText(res.data);
    return {
      ok: true,
      provider: 'anthropic',
      model,
      latencyMs,
      reply: reply.slice(0, 40) || 'OK',
    };
  }
  return { ok: false, error: res.error, latencyMs };
}

export async function analyzeChunkBatchAnthropic({
  apiKey,
  model = 'claude-haiku-4-5',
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
  const toolName = 'submit_chunks';
  const body = {
    model,
    max_tokens: 4096,
    temperature: 0.1,
    tools: [
      {
        name: toolName,
        description: 'Return extracted English learning chunks for each subtitle cue.',
        input_schema: CHUNK_RESPONSE_SCHEMA,
      },
    ],
    tool_choice: { type: 'tool', name: toolName },
    messages: [{ role: 'user', content: prompt }],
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

    const res = await fetchWithTimeout(
      ANTHROPIC_MESSAGES_URL,
      {
        method: 'POST',
        headers: buildAnthropicHeaders(trimmedKey),
        body: JSON.stringify(body),
      },
      {
        timeoutMs: CHUNK_BATCH_TIMEOUT_MS,
        externalSignal: signal,
        providerName: 'Claude',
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
      const rawText = extractAnthropicPayloadText(res.data, toolName);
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

export async function lookupWordMeaningAnthropic({
  apiKey,
  model = 'claude-haiku-4-5',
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
  const toolName = 'submit_word_meaning';
  const body = {
    model,
    max_tokens: 256,
    temperature: 0.1,
    tools: [
      {
        name: toolName,
        description: 'Return dictionary lemma and concise contextual English meaning.',
        input_schema: WORD_LOOKUP_SCHEMA,
      },
    ],
    tool_choice: { type: 'tool', name: toolName },
    messages: [{ role: 'user', content: prompt }],
  };

  const res = await fetchWithTimeout(
    ANTHROPIC_MESSAGES_URL,
    {
      method: 'POST',
      headers: buildAnthropicHeaders(trimmedKey),
      body: JSON.stringify(body),
    },
    {
      timeoutMs: WORD_LOOKUP_TIMEOUT_MS,
      externalSignal: signal,
      providerName: 'Claude',
    }
  );

  if (res.aborted) {
    return { ok: false, status: 0, aborted: true, error: res.error };
  }
  if (!res.ok) {
    return normalizeWordLookupFailure(res, 'Claude');
  }

  const rawText = extractAnthropicPayloadText(res.data, toolName);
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
