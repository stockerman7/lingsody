// Platform-neutral AI provider registry shared by Settings, Side Panel UI, and Background Router.
// Defines supported providers, curated models, official key console URLs, placeholders,
// and optional_host_permissions origin patterns for AI Sync (audio) and AI Chunk (text/JSON).

import { t } from './i18n.js';

export const CUSTOM_MODEL_VALUE = '__custom__';
export const DEFAULT_AI_SYNC_PROVIDER = 'gemini';
export const DEFAULT_CHUNK_PROVIDER = 'gemini';

export const AI_SYNC_PROVIDER_IDS = ['gemini', 'openai', 'groq'];
export const AI_CHUNK_PROVIDER_IDS = ['gemini', 'openai', 'anthropic', 'openrouter'];

export const OPTIONAL_AI_HOST_PERMISSIONS = [
  'https://api.openai.com/*',
  'https://api.anthropic.com/*',
  'https://openrouter.ai/*',
  'https://api.groq.com/*',
];

export const GEMINI_SYNC_MODELS = [
  {
    id: 'gemini-3.5-transcribe',
    get label() {
      return t('modelAiTranscribeLabel', undefined, 'Gemini 3.5 Transcribe (Default · Best word-level precision)');
    },
    get description() {
      return t(
        'modelAiTranscribeDesc',
        undefined,
        'Dedicated speech model with word timestamps · auto multimodal fallback if unmatched'
      );
    },
  },
  {
    id: 'gemini-3.6-flash',
    get label() {
      return t('modelAiFlash36Label', undefined, 'Gemini 3.6 Flash (Balanced accuracy)');
    },
    get description() {
      return t('modelAiFlash36Desc', undefined, 'High accuracy in noisy scenes or overlapping dialogue');
    },
  },
  {
    id: 'gemini-3.5-flash-lite',
    get label() {
      return t('modelAiFlashLite35Label', undefined, 'Gemini 3.5 Flash-Lite (Fast & low cost)');
    },
    get description() {
      return t('modelAiFlashLite35Desc', undefined, 'Fastest and most economical multimodal audio model');
    },
  },
  {
    id: 'gemini-3.1-flash-lite',
    get label() {
      return t('modelAiFlashLite31Label', undefined, 'Gemini 3.1 Flash-Lite (Ultra-lightweight)');
    },
    get description() {
      return t('modelAiFlashLite31Desc', undefined, 'Optimized for lightweight frequent requests');
    },
  },
  {
    id: 'gemini-4-hydrogen',
    get label() {
      return t('modelAiHydrogenLabel', undefined, 'Gemini 4 Hydrogen (Next-gen balanced)');
    },
    get description() {
      return t('modelAiHydrogenDesc', undefined, 'Next-generation Gemini 4 multimodal audio analysis');
    },
  },
];

export const OPENAI_SYNC_MODELS = [
  {
    id: 'whisper-1',
    get label() {
      return t('modelSyncOpenAiWhisperLabel', undefined, 'Whisper-1 (Default · Word-level timestamps)');
    },
    get description() {
      return t(
        'modelSyncOpenAiWhisperDesc',
        undefined,
        'OpenAI speech model with exact word timestamps (~0.006 USD/min)'
      );
    },
  },
];

export const GROQ_SYNC_MODELS = [
  {
    id: 'whisper-large-v3-turbo',
    get label() {
      return t(
        'modelSyncGroqTurboLabel',
        undefined,
        'Whisper Large v3 Turbo (Highly Recommended · Free tier & ultra-fast)'
      );
    },
    get description() {
      return t(
        'modelSyncGroqTurboDesc',
        undefined,
        'Ultra-fast (<0.5s) word-level alignment with generous Groq free tier'
      );
    },
  },
  {
    id: 'whisper-large-v3',
    get label() {
      return t('modelSyncGroqV3Label', undefined, 'Whisper Large v3 (High precision)');
    },
    get description() {
      return t(
        'modelSyncGroqV3Desc',
        undefined,
        'Full multilingual Whisper Large v3 for challenging or noisy dialogue'
      );
    },
  },
];

export const GEMINI_CHUNK_MODELS = [
  {
    id: 'gemini-3.5-flash-lite',
    get label() {
      return t('modelChunkFlashLite35Label', undefined, 'Gemini 3.5 Flash-Lite (Default · Fast & low cost)');
    },
    get description() {
      return t(
        'modelChunkFlashLite35Desc',
        undefined,
        'Fast, low-cost model optimized for 2–3 min sliding-window analysis'
      );
    },
  },
  {
    id: 'gemini-3.1-flash-lite',
    get label() {
      return t('modelChunkFlashLite31Label', undefined, 'Gemini 3.1 Flash-Lite (Ultra-lightweight)');
    },
    get description() {
      return t('modelChunkFlashLite31Desc', undefined, 'Lightweight model suited for continuous subtitle batching');
    },
  },
  {
    id: 'gemini-3.6-flash',
    get label() {
      return t('modelChunkFlash36Label', undefined, 'Gemini 3.6 Flash (High precision)');
    },
    get description() {
      return t(
        'modelChunkFlash36Desc',
        undefined,
        'More precise extraction of complex slang, idioms & cultural references'
      );
    },
  },
];

export const OPENAI_CHUNK_MODELS = [
  {
    id: 'gpt-4.1-nano',
    get label() {
      return t('modelChunkOpenAiNanoLabel', undefined, 'GPT-4.1 Nano (Default · Fastest & lowest cost)');
    },
    get description() {
      return t(
        'modelChunkOpenAiNanoDesc',
        undefined,
        'Ultra-fast, economical model with strict JSON schema reliability'
      );
    },
  },
  {
    id: 'gpt-4.1-mini',
    get label() {
      return t('modelChunkOpenAiMiniLabel', undefined, 'GPT-4.1 Mini (Balanced precision)');
    },
    get description() {
      return t(
        'modelChunkOpenAiMiniDesc',
        undefined,
        'Stronger extraction of nuanced idioms, slang & cultural references'
      );
    },
  },
  {
    id: 'gpt-4o-mini',
    get label() {
      return t('modelChunkOpenAi4oMiniLabel', undefined, 'GPT-4o Mini (Proven budget option)');
    },
    get description() {
      return t(
        'modelChunkOpenAi4oMiniDesc',
        undefined,
        'Stable, cost-effective OpenAI model for subtitle chunking'
      );
    },
  },
];

export const ANTHROPIC_CHUNK_MODELS = [
  {
    id: 'claude-haiku-4-5',
    get label() {
      return t('modelChunkAnthropicHaikuLabel', undefined, 'Claude Haiku 4.5 (Default · Fast & economical)');
    },
    get description() {
      return t(
        'modelChunkAnthropicHaikuDesc',
        undefined,
        'Fast Claude model with crisp English idiom & spoken nuance definitions'
      );
    },
  },
  {
    id: 'claude-sonnet-4-5',
    get label() {
      return t('modelChunkAnthropicSonnetLabel', undefined, 'Claude Sonnet 4.5 (Top nuance & idioms)');
    },
    get description() {
      return t(
        'modelChunkAnthropicSonnetDesc',
        undefined,
        'Highest-quality contextual nuance for complex dialogue and slang'
      );
    },
  },
];

export const OPENROUTER_CHUNK_MODELS = [
  {
    id: 'google/gemini-2.5-flash-lite',
    get label() {
      return t('modelChunkOrGeminiLabel', undefined, 'Gemini 2.5 Flash-Lite (Default · Fast & low cost)');
    },
    get description() {
      return t(
        'modelChunkOrGeminiDesc',
        undefined,
        'Economical high-speed chunking via OpenRouter'
      );
    },
  },
  {
    id: 'openai/gpt-4.1-nano',
    get label() {
      return t('modelChunkOrGptNanoLabel', undefined, 'GPT-4.1 Nano (Ultra-fast & strict JSON)');
    },
    get description() {
      return t(
        'modelChunkOrGptNanoDesc',
        undefined,
        'Fast OpenAI model routed through your OpenRouter balance'
      );
    },
  },
  {
    id: 'deepseek/deepseek-chat-v3-0324',
    get label() {
      return t('modelChunkOrDeepSeekLabel', undefined, 'DeepSeek V3 (High value & quality)');
    },
    get description() {
      return t(
        'modelChunkOrDeepSeekDesc',
        undefined,
        'Strong linguistic understanding at very low token cost'
      );
    },
  },
  {
    id: 'x-ai/grok-3-mini',
    get label() {
      return t('modelChunkOrGrokLabel', undefined, 'xAI Grok 3 Mini (Fast colloquial English)');
    },
    get description() {
      return t(
        'modelChunkOrGrokDesc',
        undefined,
        'Great for modern slang, humor, and pop-culture references'
      );
    },
  },
  {
    id: 'anthropic/claude-haiku-4.5',
    get label() {
      return t('modelChunkOrClaudeLabel', undefined, 'Claude Haiku 4.5 (Strong English nuance)');
    },
    get description() {
      return t(
        'modelChunkOrClaudeDesc',
        undefined,
        'Natural English definitions via OpenRouter'
      );
    },
  },
];

export const AI_SYNC_MODELS_BY_PROVIDER = {
  gemini: GEMINI_SYNC_MODELS,
  openai: OPENAI_SYNC_MODELS,
  groq: GROQ_SYNC_MODELS,
};

export const AI_CHUNK_MODELS_BY_PROVIDER = {
  gemini: GEMINI_CHUNK_MODELS,
  openai: OPENAI_CHUNK_MODELS,
  anthropic: ANTHROPIC_CHUNK_MODELS,
  openrouter: OPENROUTER_CHUNK_MODELS,
};

export const PROVIDER_CATALOG = {
  gemini: {
    id: 'gemini',
    displayName: 'Google Gemini',
    shortName: 'Gemini',
    badgeType: 'free',
    get badgeLabel() {
      return t('apiProviderBadgeFree', undefined, 'Free Tier');
    },
    get syncLabel() {
      return t('apiProviderGeminiSync', undefined, 'Google Gemini (Default · Free tier)');
    },
    get chunkLabel() {
      return t('apiProviderGeminiChunk', undefined, 'Google Gemini (Default · Free tier)');
    },
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: 'AIzaSy...',
    customModelPlaceholderSync: 'gemini-3.6-flash',
    customModelPlaceholderChunk: 'gemini-3.5-flash-lite',
    origin: 'https://generativelanguage.googleapis.com/*',
    requiresOptionalPermission: false,
    apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/interactions',
    supportsSync: true,
    supportsChunk: true,
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    shortName: 'OpenAI',
    badgeType: 'paid',
    get badgeLabel() {
      return t('apiProviderBadgePaid', undefined, 'Paid API');
    },
    get syncLabel() {
      return t('apiProviderOpenAiSync', undefined, 'OpenAI (Whisper)');
    },
    get chunkLabel() {
      return t('apiProviderOpenAiChunk', undefined, 'OpenAI (GPT)');
    },
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-...',
    customModelPlaceholderSync: 'whisper-1',
    customModelPlaceholderChunk: 'gpt-5-mini',
    origin: 'https://api.openai.com/*',
    requiresOptionalPermission: true,
    apiBaseUrl: 'https://api.openai.com/v1',
    supportsSync: true,
    supportsChunk: true,
  },
  groq: {
    id: 'groq',
    displayName: 'Groq',
    shortName: 'Groq',
    badgeType: 'free',
    get badgeLabel() {
      return t('apiProviderBadgeFree', undefined, 'Free Tier');
    },
    get syncLabel() {
      return t('apiProviderGroqSync', undefined, 'Groq (Whisper Turbo · Free tier)');
    },
    get chunkLabel() {
      return t('apiProviderGroqSync', undefined, 'Groq (Whisper Turbo · Free tier)');
    },
    keyUrl: 'https://console.groq.com/keys',
    keyPlaceholder: 'gsk_...',
    customModelPlaceholderSync: 'whisper-large-v3-turbo',
    customModelPlaceholderChunk: '',
    origin: 'https://api.groq.com/*',
    requiresOptionalPermission: true,
    apiBaseUrl: 'https://api.groq.com/openai/v1',
    supportsSync: true,
    supportsChunk: false,
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic (Claude)',
    shortName: 'Claude',
    badgeType: 'paid',
    get badgeLabel() {
      return t('apiProviderBadgePaid', undefined, 'Paid API');
    },
    get syncLabel() {
      return t('apiProviderAnthropicChunk', undefined, 'Anthropic (Claude)');
    },
    get chunkLabel() {
      return t('apiProviderAnthropicChunk', undefined, 'Anthropic (Claude)');
    },
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyPlaceholder: 'sk-ant-...',
    customModelPlaceholderSync: '',
    customModelPlaceholderChunk: 'claude-haiku-4-5',
    origin: 'https://api.anthropic.com/*',
    requiresOptionalPermission: true,
    apiBaseUrl: 'https://api.anthropic.com/v1',
    supportsSync: false,
    supportsChunk: true,
  },
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter',
    shortName: 'OpenRouter',
    badgeType: 'gateway',
    get badgeLabel() {
      return t('apiProviderBadgeGateway', undefined, 'Multi-Model');
    },
    get syncLabel() {
      return t('apiProviderOpenRouterChunk', undefined, 'OpenRouter (All Models)');
    },
    get chunkLabel() {
      return t('apiProviderOpenRouterChunk', undefined, 'OpenRouter (All Models · Grok/DeepSeek)');
    },
    keyUrl: 'https://openrouter.ai/keys',
    keyPlaceholder: 'sk-or-v1-...',
    customModelPlaceholderSync: '',
    customModelPlaceholderChunk: 'deepseek/deepseek-chat-v3-0324',
    origin: 'https://openrouter.ai/*',
    requiresOptionalPermission: true,
    apiBaseUrl: 'https://openrouter.ai/api/v1',
    supportsSync: false,
    supportsChunk: true,
  },
};

export function normalizeProviderId(feature, providerId) {
  const clean = typeof providerId === 'string' ? providerId.trim().toLowerCase() : '';
  const allowed = feature === 'sync' ? AI_SYNC_PROVIDER_IDS : AI_CHUNK_PROVIDER_IDS;
  if (allowed.includes(clean)) return clean;
  return feature === 'sync' ? DEFAULT_AI_SYNC_PROVIDER : DEFAULT_CHUNK_PROVIDER;
}

export function getProviderMeta(providerId) {
  const clean = typeof providerId === 'string' ? providerId.trim().toLowerCase() : '';
  return PROVIDER_CATALOG[clean] || PROVIDER_CATALOG.gemini;
}

export function getProvidersForFeature(feature) {
  const ids = feature === 'sync' ? AI_SYNC_PROVIDER_IDS : AI_CHUNK_PROVIDER_IDS;
  return ids.map((id) => PROVIDER_CATALOG[id]);
}

export function getModelsForProvider(feature, providerId) {
  const pid = normalizeProviderId(feature, providerId);
  const map = feature === 'sync' ? AI_SYNC_MODELS_BY_PROVIDER : AI_CHUNK_MODELS_BY_PROVIDER;
  return map[pid] || [];
}

export function getDefaultModelForProvider(feature, providerId) {
  const models = getModelsForProvider(feature, providerId);
  return models.length > 0 ? models[0].id : '';
}

export function findModelMeta(feature, providerId, modelId) {
  const clean = typeof modelId === 'string' ? modelId.trim() : '';
  if (!clean) return null;
  const models = getModelsForProvider(feature, providerId);
  return models.find((m) => m.id === clean) || null;
}

export function isPresetModel(feature, providerId, modelId) {
  return Boolean(findModelMeta(feature, providerId, modelId));
}

const MODEL_ID_SLUG_RE = /^[A-Za-z0-9._:/-]+$/;
const MODEL_URL_PREFIX_RE = /^https?:\/\//i;
const SYNC_STT_ALLOW_RE = /whisper|transcribe|stt/i;
const GEMINI_NON_SYNC_RE = /embed|tts|imagen|veo|gemma/i;
const CHUNK_NON_TEXT_RE = /whisper|transcribe|tts|embed|dall-e|imagen|moderation|rerank/i;

export function sanitizeModelId(feature, providerId, rawModel) {
  const clean = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (!clean || clean === CUSTOM_MODEL_VALUE) {
    return getDefaultModelForProvider(feature, providerId);
  }
  // Allow reasonable model slugs (letters, digits, dot, dash, underscore, slash, colon), reject URLs
  if (clean.length <= 120 && MODEL_ID_SLUG_RE.test(clean) && !MODEL_URL_PREFIX_RE.test(clean)) {
    return clean;
  }
  return getDefaultModelForProvider(feature, providerId);
}

/**
 * Assess a custom (or selected) model ID before saving or testing:
 * - Stage 1 (format): blocks invalid slugs/URLs/spaces with `status: 'error'`
 * - Stage 2 (role): uses lightweight role patterns (no model blacklists) to return
 *   `status: 'warn'` when a model looks mismatched for AI Sync (STT) vs AI Chunk (text),
 *   allowing save while warning the user clearly.
 */
export function assessCustomModelCompatibility(feature, providerId, rawModel) {
  const feat = feature === 'sync' ? 'sync' : 'chunk';
  const pid = normalizeProviderId(feat, providerId);
  const clean = typeof rawModel === 'string' ? rawModel.trim() : '';

  if (!clean || clean === CUSTOM_MODEL_VALUE) {
    return {
      status: 'error',
      code: 'empty',
      message: t('apiFeedbackEnterCustomModel', undefined, 'Please enter a custom model ID.'),
    };
  }

  if (clean.length > 120 || !MODEL_ID_SLUG_RE.test(clean) || MODEL_URL_PREFIX_RE.test(clean)) {
    return {
      status: 'error',
      code: 'invalid-format',
      message: t(
        'apiModelInvalidFormat',
        undefined,
        'Invalid model ID format. Use only letters, numbers, and ._:/- without spaces.'
      ),
    };
  }

  if (isPresetModel(feat, pid, clean)) {
    return { status: 'ok', code: 'preset', message: '' };
  }

  if (feat === 'chunk' && pid === 'openrouter' && !clean.includes('/')) {
    return {
      status: 'warn',
      code: 'openrouter-no-slash',
      message: t(
        'apiModelOpenRouterFormatHint',
        undefined,
        "OpenRouter model IDs usually use 'provider/model' format (e.g. openai/gpt-4.1-nano)."
      ),
    };
  }

  if (feat === 'sync') {
    if ((pid === 'openai' || pid === 'groq') && !SYNC_STT_ALLOW_RE.test(clean)) {
      return {
        status: 'warn',
        code: 'sync-role-mismatch',
        message: t(
          'apiModelSyncRoleWarn',
          [clean],
          "AI Sync requires a speech-to-text (STT) model. '$1' may fail when running AI Sync."
        ),
      };
    }
    if (pid === 'gemini' && GEMINI_NON_SYNC_RE.test(clean)) {
      return {
        status: 'warn',
        code: 'sync-role-mismatch',
        message: t(
          'apiModelSyncRoleWarn',
          [clean],
          "AI Sync requires a speech-to-text (STT) model. '$1' may fail when running AI Sync."
        ),
      };
    }
    return { status: 'ok', code: 'compatible', message: '' };
  }

  if (CHUNK_NON_TEXT_RE.test(clean)) {
    return {
      status: 'warn',
      code: 'chunk-role-mismatch',
      message: t(
        'apiModelChunkRoleWarn',
        [clean],
        "AI Chunk requires a text model. '$1' looks like an audio or specialized model and may fail."
      ),
    };
  }

  return { status: 'ok', code: 'compatible', message: '' };
}

export function getProviderOrigin(providerId) {
  const meta = getProviderMeta(providerId);
  return meta ? meta.origin : '';
}

export function providerNeedsOptionalPermission(providerId) {
  const meta = getProviderMeta(providerId);
  return Boolean(meta && meta.requiresOptionalPermission);
}
