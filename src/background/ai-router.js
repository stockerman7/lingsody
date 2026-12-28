// Unified multi-provider AI router dispatching connection tests, AI Sync audio alignment,
// AI Chunk sliding-window batching, and Opt+Hover word lookup to the active provider adapter.

import {
  getDefaultModelForProvider,
  getProviderMeta,
  normalizeProviderId,
} from '../core/ai-providers.js';
import {
  analyzeAudioForSync as analyzeAudioForSyncGemini,
  analyzeChunkBatch as analyzeChunkBatchGemini,
  lookupWordMeaning as lookupWordMeaningGemini,
  testGeminiConnection,
} from './providers/gemini.js';
import {
  analyzeAudioForSyncOpenAiCompat,
  analyzeChunkBatchOpenAiCompat,
  lookupWordMeaningOpenAiCompat,
  testOpenAiCompatConnection,
} from './providers/openai-compat.js';
import {
  analyzeChunkBatchAnthropic,
  lookupWordMeaningAnthropic,
  testAnthropicConnection,
} from './providers/anthropic.js';

export async function testProviderConnection({
  provider = 'gemini',
  feature = 'chunk',
  apiKey,
  model,
}) {
  const pid = normalizeProviderId(feature === 'sync' ? 'sync' : 'chunk', provider);
  const resolvedModel = String(model || '').trim() || getDefaultModelForProvider(feature === 'sync' ? 'sync' : 'chunk', pid);

  if (pid === 'gemini') {
    return testGeminiConnection({ apiKey, model: resolvedModel });
  }
  if (pid === 'anthropic') {
    return testAnthropicConnection({ apiKey, model: resolvedModel });
  }
  if (pid === 'openai' || pid === 'groq' || pid === 'openrouter') {
    return testOpenAiCompatConnection({
      provider: pid,
      feature: feature === 'sync' ? 'sync' : 'chunk',
      apiKey,
      model: resolvedModel,
    });
  }
  return {
    ok: false,
    error: `Unsupported AI provider: ${pid}`,
  };
}

export async function analyzeAudioForSyncWithProvider({
  provider = 'gemini',
  apiKey,
  model,
  wavBase64,
  mimeType = 'audio/wav',
  clipDurationSec,
  candidates,
}) {
  const pid = normalizeProviderId('sync', provider);
  const resolvedModel = String(model || '').trim() || getDefaultModelForProvider('sync', pid);

  if (pid === 'gemini') {
    return analyzeAudioForSyncGemini({
      apiKey,
      model: resolvedModel,
      wavBase64,
      mimeType,
      clipDurationSec,
      candidates,
    });
  }
  if (pid === 'openai' || pid === 'groq') {
    return analyzeAudioForSyncOpenAiCompat({
      provider: pid,
      apiKey,
      model: resolvedModel,
      wavBase64,
      mimeType,
      candidates,
    });
  }

  const meta = getProviderMeta(pid);
  return {
    ok: false,
    error: `${meta.displayName} does not support AI Sync audio alignment.`,
  };
}

export async function analyzeChunkBatchWithProvider({
  provider = 'gemini',
  apiKey,
  model,
  cues = [],
  signal = null,
}) {
  const pid = normalizeProviderId('chunk', provider);
  const resolvedModel = String(model || '').trim() || getDefaultModelForProvider('chunk', pid);

  if (pid === 'gemini') {
    return analyzeChunkBatchGemini({
      apiKey,
      model: resolvedModel,
      cues,
      signal,
    });
  }
  if (pid === 'anthropic') {
    return analyzeChunkBatchAnthropic({
      apiKey,
      model: resolvedModel,
      cues,
      signal,
    });
  }
  if (pid === 'openai' || pid === 'openrouter') {
    return analyzeChunkBatchOpenAiCompat({
      provider: pid,
      apiKey,
      model: resolvedModel,
      cues,
      signal,
    });
  }

  const meta = getProviderMeta(pid);
  return {
    ok: false,
    status: 400,
    error: `${meta.displayName} does not support AI Chunk analysis.`,
  };
}

export async function lookupWordMeaningWithProvider({
  provider = 'gemini',
  apiKey,
  model,
  word,
  sentence = '',
  signal = null,
}) {
  const pid = normalizeProviderId('chunk', provider);
  const resolvedModel = String(model || '').trim() || getDefaultModelForProvider('chunk', pid);

  if (pid === 'gemini') {
    return lookupWordMeaningGemini({
      apiKey,
      model: resolvedModel,
      word,
      sentence,
      signal,
    });
  }
  if (pid === 'anthropic') {
    return lookupWordMeaningAnthropic({
      apiKey,
      model: resolvedModel,
      word,
      sentence,
      signal,
    });
  }
  if (pid === 'openai' || pid === 'openrouter') {
    return lookupWordMeaningOpenAiCompat({
      provider: pid,
      apiKey,
      model: resolvedModel,
      word,
      sentence,
      signal,
    });
  }

  const meta = getProviderMeta(pid);
  return {
    ok: false,
    status: 400,
    error: `${meta.displayName} does not support word lookup.`,
  };
}
