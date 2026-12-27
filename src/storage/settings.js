// Persistent user settings stored in chrome.storage.local under unified v2 schema (`lp_settings_v2`).
// Global shared preferences (subtitle styles, hotkeys, AI/Chunk API credentials/models, list UI)
// are shared across OTT platforms, while per-platform playback & learning state (enabled, track overrides,
// aiSyncEnabled, chunkEnabled, chunkFilter, rhythm) are strictly isolated under `platforms[platformId]`.

import { t } from '../core/i18n.js';
import { getPlatformIds } from '../platforms/registry.js';
import { ensureStorageMigrated } from './migrate.js';

export const SETTINGS_STORAGE_KEY = 'lp_settings_v2';
export const STORAGE_KEY = SETTINGS_STORAGE_KEY;

export const WEIGHT_MAP = {
  1: 300,
  2: 400,
  3: 500,
  4: 600,
  5: 700,
};

export const SHADOW_MAP = {
  0: 'none',
  1: '0 1px 2px rgba(0, 0, 0, 0.65)',
  2: '0 1px 3px rgba(0, 0, 0, 0.85), 0 0 6px rgba(0, 0, 0, 0.55)',
  3: '0 2px 4px rgba(0, 0, 0, 0.92), 0 0 10px rgba(0, 0, 0, 0.72)',
  4: '0 2px 6px rgba(0, 0, 0, 0.96), 0 0 14px rgba(0, 0, 0, 0.85), 0 1px 2px rgba(0, 0, 0, 0.95)',
  5: '0 3px 8px rgba(0, 0, 0, 1), 0 0 18px rgba(0, 0, 0, 0.95), 0 1px 3px rgba(0, 0, 0, 1)',
};

export const DEFAULT_HOTKEYS = {
  previous: { code: 'Comma', enabled: true },
  repeat: { code: 'Slash', enabled: true },
  next: { code: 'Period', enabled: true },
  toggleBookmark: { code: 'KeyB', enabled: true },
  toggleBookmarkFilter: { code: 'KeyV', enabled: true },
  toggleChunk: { code: 'KeyC', enabled: true },
  toggleRhythm: { code: 'KeyN', enabled: true },
  togglePrimaryHide: { code: 'Semicolon', enabled: true },
  toggleSecondaryHide: { code: 'Quote', enabled: true },
  moveSubtitlesUp: { code: 'KeyO', enabled: true },
  moveSubtitlesDown: { code: 'KeyL', enabled: true },
  syncBack01: { code: 'BracketLeft', enabled: true },
  syncForward01: { code: 'BracketRight', enabled: true },
  syncBack001: { code: 'Minus', enabled: true },
  syncForward001: { code: 'Equal', enabled: true },
  syncReset: { code: 'Backslash', enabled: true },
};

export const HOTKEY_ACTIONS = Object.keys(DEFAULT_HOTKEYS);

export const GEMINI_MODELS = [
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

export const CHUNK_MODELS = [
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

export const DEFAULT_AI_SYNC = {
  enabled: false,
  enabledEpisodeKey: '',
  apiKey: '',
  model: 'gemini-3.5-transcribe',
  modelExplicitlyChosen: false,
};

export const DEFAULT_CHUNK_API = {
  provider: 'gemini',
  model: 'gemini-3.5-flash-lite',
  apiKey: '',
  autoPreprocess: true,
  promptOnCachedEpisode: true,
  searchTabMode: 'reuse', // 'reuse' | 'new'
};

export const CHUNK_CATEGORY_KEYS = [
  'idiom_phrasal',
  'spoken_expr',
  'cultural_icon',
  'advanced_vocab',
];

export const CHUNK_FILTER_PRESETS = {
  all: {
    idiom_phrasal: true,
    spoken_expr: true,
    cultural_icon: true,
    advanced_vocab: true,
  },
  immersion: {
    idiom_phrasal: true,
    spoken_expr: true,
    cultural_icon: true,
    advanced_vocab: false,
  },
  minimal: {
    idiom_phrasal: true,
    spoken_expr: false,
    cultural_icon: false,
    advanced_vocab: false,
  },
};

export const DEFAULT_CHUNK_FILTER = {
  preset: 'immersion',
  categories: { ...CHUNK_FILTER_PRESETS.immersion },
};

export function resolveChunkFilterPreset(categories) {
  const cats = categories && typeof categories === 'object' ? categories : {};
  for (const [presetName, presetCats] of Object.entries(CHUNK_FILTER_PRESETS)) {
    const matches = CHUNK_CATEGORY_KEYS.every((k) => Boolean(cats[k]) === Boolean(presetCats[k]));
    if (matches) return presetName;
  }
  return 'custom';
}

export function sanitizeChunkFilter(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const hasExplicitCats = Boolean(src.categories && typeof src.categories === 'object');
  const presetSeed =
    !hasExplicitCats &&
    typeof src.preset === 'string' &&
    Object.prototype.hasOwnProperty.call(CHUNK_FILTER_PRESETS, src.preset)
      ? CHUNK_FILTER_PRESETS[src.preset]
      : DEFAULT_CHUNK_FILTER.categories;

  const categories = {};
  for (const key of CHUNK_CATEGORY_KEYS) {
    categories[key] =
      hasExplicitCats && typeof src.categories[key] === 'boolean'
        ? src.categories[key]
        : Boolean(presetSeed[key]);
  }
  return {
    preset: resolveChunkFilterPreset(categories),
    categories,
  };
}

export const RHYTHM_MODES = ['always', 'repeat_pulse', 'repeat_only'];

export const DEFAULT_RHYTHM = {
  enabled: false,
  mode: 'repeat_pulse', // 'always' | 'repeat_pulse' | 'repeat_only'
  pulseScale: 1.05, // 1.00 .. 1.08 (step 0.01)
  unstressedOpacity: 62, // 50 .. 100 (step 2)
  boxOpacity: 26, // 10 .. 50 (step 1)
  timingOffset: 0, // -0.50 .. +0.50 (step 0.05; negative = earlier, positive = later)
};

export const DEFAULT_PRIMARY_STYLE = {
  scale: 1.0, // 0.5..2.5
  color: '#ffffff',
  weightLevel: 3, // 1..5 -> 300..700
  shadowLevel: 2, // 0..5
  bgOpacity: 0, // 0..100
  lineWrap: 'multi', // 'single' | 'multi'
};

export const DEFAULT_SECONDARY_STYLE = {
  scale: 0.8,
  color: '#c9c9c9',
  weightLevel: 3,
  shadowLevel: 2,
  bgOpacity: 0,
  lineWrap: 'multi',
};

export const DEFAULT_PLATFORM_OVERRIDES = {
  enabled: true,
  primary: {
    language: '', // '' = auto (English preferred, else first non-forced track)
    hidden: false,
    verticalPos: 10, // % from bottom (0..90)
  },
  secondary: {
    language: 'none', // 'none' = disabled by default
    hidden: false,
    verticalPos: 22,
  },
  aiSyncEnabled: DEFAULT_AI_SYNC.enabled,
  aiSyncEnabledEpisodeKey: DEFAULT_AI_SYNC.enabledEpisodeKey,
  chunkEnabled: false,
  chunkFilter: {
    preset: DEFAULT_CHUNK_FILTER.preset,
    categories: { ...DEFAULT_CHUNK_FILTER.categories },
  },
  rhythm: { ...DEFAULT_RHYTHM },
};

export const DEFAULT_SETTINGS = {
  enabled: true,
  chunkEnabled: false,
  listTextSize: 2, // 1 = small, 2 = default, 3 = large
  aiSync: { ...DEFAULT_AI_SYNC },
  chunkApi: { ...DEFAULT_CHUNK_API },
  chunkFilter: {
    preset: DEFAULT_CHUNK_FILTER.preset,
    categories: { ...DEFAULT_CHUNK_FILTER.categories },
  },
  rhythm: { ...DEFAULT_RHYTHM },
  primary: {
    ...DEFAULT_PLATFORM_OVERRIDES.primary,
    ...DEFAULT_PRIMARY_STYLE,
  },
  secondary: {
    ...DEFAULT_PLATFORM_OVERRIDES.secondary,
    ...DEFAULT_SECONDARY_STYLE,
  },
  showSecondaryInList: true,
  hotkeys: Object.fromEntries(HOTKEY_ACTIONS.map((k) => [k, { ...DEFAULT_HOTKEYS[k] }])),
};

const PLATFORM_OVERRIDE_FIELDS = new Set(['language', 'hidden', 'verticalPos']);
const TRACK_STYLE_FIELDS = new Set(['scale', 'color', 'weightLevel', 'shadowLevel', 'bgOpacity', 'lineWrap']);
const FALLBACK_PLATFORM_BUCKET = '_default';

const CODE_LABELS = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: 'Space',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Tab: 'Tab',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

export function formatKeyCode(code) {
  if (!code || typeof code !== 'string') return '—';
  if (Object.prototype.hasOwnProperty.call(CODE_LABELS, code)) {
    return CODE_LABELS[code];
  }
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3);
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad')) {
    return `Num ${code.slice(6)}`;
  }
  return code;
}

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeHex(val, fallback) {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function normalizePlatformId(platformId) {
  return typeof platformId === 'string' ? platformId.trim().toLowerCase() : '';
}

function sanitizeTrackStyle(raw, defaults) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    scale: Math.round(clamp(src.scale, 0.5, 2.5, defaults.scale) * 100) / 100,
    color: sanitizeHex(src.color, defaults.color),
    weightLevel: Math.round(clamp(src.weightLevel, 1, 5, defaults.weightLevel)),
    shadowLevel: Math.round(clamp(src.shadowLevel, 0, 5, defaults.shadowLevel)),
    bgOpacity: Math.round(clamp(src.bgOpacity, 0, 100, defaults.bgOpacity)),
    lineWrap: src.lineWrap === 'single' ? 'single' : 'multi',
  };
}

function sanitizeTrackOverride(raw, defaults) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    language: typeof src.language === 'string' ? src.language : defaults.language,
    hidden: typeof src.hidden === 'boolean' ? src.hidden : defaults.hidden,
    verticalPos: clamp(src.verticalPos, 0, 90, defaults.verticalPos),
  };
}

function sanitizeHotkeyEntry(raw, defaults) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    code: typeof src.code === 'string' && src.code.length > 0 ? src.code : defaults.code,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : defaults.enabled,
  };
}

function sanitizeSharedAiSync(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validIds = new Set(GEMINI_MODELS.map((m) => m.id));
  const explicit = Boolean(src.modelExplicitlyChosen);
  let model = typeof src.model === 'string' && validIds.has(src.model)
    ? src.model
    : DEFAULT_AI_SYNC.model;

  // One-time default upgrade from legacy flash-lite default to gemini-3.5-transcribe
  if (!explicit && model === 'gemini-3.5-flash-lite') {
    model = DEFAULT_AI_SYNC.model;
  }

  return {
    apiKey: typeof src.apiKey === 'string' ? src.apiKey.trim() : '',
    model,
    modelExplicitlyChosen: explicit,
  };
}

function sanitizeChunkApi(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validIds = new Set(CHUNK_MODELS.map((m) => m.id));
  const model = typeof src.model === 'string' && validIds.has(src.model)
    ? src.model
    : DEFAULT_CHUNK_API.model;

  return {
    provider: 'gemini',
    model,
    apiKey: typeof src.apiKey === 'string' ? src.apiKey.trim() : '',
    autoPreprocess:
      typeof src.autoPreprocess === 'boolean'
        ? src.autoPreprocess
        : DEFAULT_CHUNK_API.autoPreprocess,
    promptOnCachedEpisode:
      typeof src.promptOnCachedEpisode === 'boolean'
        ? src.promptOnCachedEpisode
        : DEFAULT_CHUNK_API.promptOnCachedEpisode,
    searchTabMode: src.searchTabMode === 'new' ? 'new' : 'reuse',
  };
}

export function sanitizeRhythm(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = RHYTHM_MODES.includes(src.mode) ? src.mode : DEFAULT_RHYTHM.mode;
  const pulseScale =
    Math.round(clamp(src.pulseScale, 1.0, 1.08, DEFAULT_RHYTHM.pulseScale) * 100) / 100;
  const unstressedOpacity = Math.round(
    clamp(src.unstressedOpacity, 50, 100, DEFAULT_RHYTHM.unstressedOpacity)
  );
  const boxOpacity = Math.round(clamp(src.boxOpacity, 10, 50, DEFAULT_RHYTHM.boxOpacity));
  const rawOffset = clamp(src.timingOffset, -0.5, 0.5, DEFAULT_RHYTHM.timingOffset);
  const timingOffset = Math.round(rawOffset * 100) / 100 || 0;
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_RHYTHM.enabled,
    mode,
    pulseScale,
    unstressedOpacity,
    boxOpacity,
    timingOffset,
  };
}

function sanitizeHotkeys(raw) {
  const hk = raw && typeof raw === 'object' ? raw : {};
  const hotkeys = {};
  for (const action of HOTKEY_ACTIONS) {
    hotkeys[action] = sanitizeHotkeyEntry(hk[action], DEFAULT_HOTKEYS[action]);
  }
  return hotkeys;
}

/**
 * Returns true when AI Auto-Sync is currently enabled from a different episode
 * (or outside a playback episode) and should reset to OFF by default.
 */
export function shouldResetAiSyncForEpisode(aiSync, currentEpisodeKey) {
  if (!aiSync || !aiSync.enabled) return false;
  const currentKey = typeof currentEpisodeKey === 'string' ? currentEpisodeKey.trim() : '';
  if (!currentKey) return true;
  const enabledKey =
    typeof aiSync.enabledEpisodeKey === 'string' ? aiSync.enabledEpisodeKey.trim() : '';
  return enabledKey !== currentKey;
}

/**
 * Extract sanitized per-platform settings:
 * - per-platform master `enabled` toggle
 * - primary/secondary track overrides (`language`, `hidden`, `verticalPos`)
 * - per-platform learning feature toggles & profiles (`aiSyncEnabled`, `aiSyncEnabledEpisodeKey`, `chunkEnabled`, `chunkFilter`, `rhythm`)
 */
export function extractPlatformOverrides(raw, legacyFallbacks = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fb = legacyFallbacks && typeof legacyFallbacks === 'object' ? legacyFallbacks : {};

  const enabled =
    typeof src.enabled === 'boolean'
      ? src.enabled
      : typeof fb.enabled === 'boolean'
        ? fb.enabled
        : DEFAULT_PLATFORM_OVERRIDES.enabled;

  const aiSyncEnabled =
    typeof src.aiSyncEnabled === 'boolean'
      ? src.aiSyncEnabled
      : src.aiSync && typeof src.aiSync.enabled === 'boolean'
        ? src.aiSync.enabled
        : typeof fb.aiSyncEnabled === 'boolean'
          ? fb.aiSyncEnabled
          : DEFAULT_PLATFORM_OVERRIDES.aiSyncEnabled;

  const rawAiSyncEpisodeKey =
    typeof src.aiSyncEnabledEpisodeKey === 'string'
      ? src.aiSyncEnabledEpisodeKey
      : src.aiSync && typeof src.aiSync.enabledEpisodeKey === 'string'
        ? src.aiSync.enabledEpisodeKey
        : typeof fb.aiSyncEnabledEpisodeKey === 'string'
          ? fb.aiSyncEnabledEpisodeKey
          : '';
  const aiSyncEnabledEpisodeKey = aiSyncEnabled ? rawAiSyncEpisodeKey.trim() : '';

  const chunkEnabled =
    typeof src.chunkEnabled === 'boolean'
      ? src.chunkEnabled
      : typeof fb.chunkEnabled === 'boolean'
        ? fb.chunkEnabled
        : DEFAULT_PLATFORM_OVERRIDES.chunkEnabled;

  const rawChunkFilter =
    src.chunkFilter && typeof src.chunkFilter === 'object'
      ? src.chunkFilter
      : fb.chunkFilter && typeof fb.chunkFilter === 'object'
        ? fb.chunkFilter
        : null;

  const rawRhythm =
    src.rhythm && typeof src.rhythm === 'object'
      ? src.rhythm
      : fb.rhythm && typeof fb.rhythm === 'object'
        ? fb.rhythm
        : null;

  return {
    enabled,
    primary: sanitizeTrackOverride(src.primary, DEFAULT_PLATFORM_OVERRIDES.primary),
    secondary: sanitizeTrackOverride(src.secondary, DEFAULT_PLATFORM_OVERRIDES.secondary),
    aiSyncEnabled,
    aiSyncEnabledEpisodeKey,
    chunkEnabled,
    chunkFilter: sanitizeChunkFilter(rawChunkFilter),
    rhythm: sanitizeRhythm(rawRhythm),
  };
}

function sanitizeSharedSection(rawShared, flatFallback = null) {
  const src = rawShared && typeof rawShared === 'object' ? rawShared : {};
  const fb = flatFallback && typeof flatFallback === 'object' ? flatFallback : {};
  const pick = (key) => (src[key] !== undefined ? src[key] : fb[key]);

  return {
    showSecondaryInList:
      typeof pick('showSecondaryInList') === 'boolean'
        ? pick('showSecondaryInList')
        : DEFAULT_SETTINGS.showSecondaryInList,
    listTextSize: Math.round(clamp(pick('listTextSize'), 1, 3, DEFAULT_SETTINGS.listTextSize)),
    aiSync: sanitizeSharedAiSync(pick('aiSync')),
    chunkApi: sanitizeChunkApi(pick('chunkApi')),
    hotkeys: sanitizeHotkeys(pick('hotkeys')),
    primaryStyle: sanitizeTrackStyle(
      src.primaryStyle !== undefined ? src.primaryStyle : fb.primary,
      DEFAULT_PRIMARY_STYLE
    ),
    secondaryStyle: sanitizeTrackStyle(
      src.secondaryStyle !== undefined ? src.secondaryStyle : fb.secondary,
      DEFAULT_SECONDARY_STYLE
    ),
  };
}

/**
 * Sanitize into canonical v2 storage document: `{ schemaVersion: 2, shared, platforms }`.
 * Transparently accepts either v2 nested objects (including legacy v2 docs where feature toggles
 * lived under `shared`) or legacy flat v1 objects.
 */
export function sanitizeSettingsV2(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const isV2Shape = Boolean(src.schemaVersion === 2 || (src.shared && typeof src.shared === 'object'));

  const shared = isV2Shape
    ? sanitizeSharedSection(src.shared, src)
    : sanitizeSharedSection(src, src);

  // Seamless one-time seed for existing v2 docs that stored per-platform feature state under `shared`
  const legacySrc =
    isV2Shape && src.shared && typeof src.shared === 'object' ? src.shared : src;
  const legacyFallbacks = {
    enabled: typeof legacySrc.enabled === 'boolean' ? legacySrc.enabled : undefined,
    aiSyncEnabled:
      legacySrc.aiSync && typeof legacySrc.aiSync.enabled === 'boolean'
        ? legacySrc.aiSync.enabled
        : undefined,
    aiSyncEnabledEpisodeKey:
      legacySrc.aiSync && typeof legacySrc.aiSync.enabledEpisodeKey === 'string'
        ? legacySrc.aiSync.enabledEpisodeKey
        : undefined,
    chunkEnabled:
      typeof legacySrc.chunkEnabled === 'boolean' ? legacySrc.chunkEnabled : undefined,
    chunkFilter:
      legacySrc.chunkFilter && typeof legacySrc.chunkFilter === 'object'
        ? legacySrc.chunkFilter
        : undefined,
    rhythm:
      legacySrc.rhythm && typeof legacySrc.rhythm === 'object' ? legacySrc.rhythm : undefined,
  };

  const platforms = {};
  if (src.platforms && typeof src.platforms === 'object') {
    for (const [rawPid, rawOverrides] of Object.entries(src.platforms)) {
      const pid = normalizePlatformId(rawPid);
      if (!pid || !rawOverrides || typeof rawOverrides !== 'object') continue;
      platforms[pid] = extractPlatformOverrides(rawOverrides, legacyFallbacks);
    }
  } else if (
    !isV2Shape &&
    (src.enabled !== undefined ||
      src.primary ||
      src.secondary ||
      src.chunkEnabled !== undefined ||
      src.chunkFilter !== undefined ||
      src.rhythm !== undefined ||
      (src.aiSync && typeof src.aiSync.enabled === 'boolean'))
  ) {
    platforms[FALLBACK_PLATFORM_BUCKET] = extractPlatformOverrides(src);
  }

  // If upgrading a legacy v2 doc whose global `shared.enabled` was explicitly false,
  // preserve OFF across all registered platforms that don't have an explicit bucket yet.
  if (isV2Shape && legacyFallbacks.enabled === false) {
    for (const rawPid of getPlatformIds()) {
      const pid = normalizePlatformId(rawPid);
      if (pid && !platforms[pid]) {
        platforms[pid] = extractPlatformOverrides(null, legacyFallbacks);
      }
    }
  }

  return {
    schemaVersion: 2,
    shared,
    platforms,
  };
}

/**
 * Returns whether the given platform is currently enabled (defaults to true).
 */
export function isPlatformEnabled(v2OrFlat, platformId = '') {
  const v2 = sanitizeSettingsV2(v2OrFlat);
  const pid = normalizePlatformId(platformId);
  const override =
    (pid && v2.platforms[pid]) ||
    (!pid && v2.platforms[FALLBACK_PLATFORM_BUCKET]) ||
    null;
  return override ? override.enabled !== false : DEFAULT_PLATFORM_OVERRIDES.enabled;
}

/**
 * Pure immutable update: sets `platforms[platformId].enabled` on a v2 settings document.
 */
export function setPlatformEnabledInV2(v2OrFlat, platformId, enabled) {
  const v2 = sanitizeSettingsV2(v2OrFlat);
  const pid = normalizePlatformId(platformId) || FALLBACK_PLATFORM_BUCKET;
  const prevBucket = v2.platforms[pid] || extractPlatformOverrides(null);
  return sanitizeSettingsV2({
    ...v2,
    platforms: {
      ...v2.platforms,
      [pid]: {
        ...prevBucket,
        enabled: Boolean(enabled),
      },
    },
  });
}

/**
 * Merge v2 `shared` settings with `platforms[platformId]` overrides into the flat settings view
 * consumed by UI and Content scripts.
 */
export function mergePlatformSettings(v2OrFlat, platformId = '') {
  const v2 = sanitizeSettingsV2(v2OrFlat);
  const pid = normalizePlatformId(platformId);
  const override =
    (pid && v2.platforms[pid]) ||
    (!pid && v2.platforms[FALLBACK_PLATFORM_BUCKET]) ||
    extractPlatformOverrides(null);

  return {
    enabled: override.enabled,
    chunkEnabled: override.chunkEnabled,
    showSecondaryInList: v2.shared.showSecondaryInList,
    listTextSize: v2.shared.listTextSize,
    aiSync: {
      ...v2.shared.aiSync,
      enabled: override.aiSyncEnabled,
      enabledEpisodeKey: override.aiSyncEnabled ? override.aiSyncEnabledEpisodeKey : '',
    },
    chunkApi: { ...v2.shared.chunkApi },
    chunkFilter: {
      preset: override.chunkFilter.preset,
      categories: { ...override.chunkFilter.categories },
    },
    rhythm: { ...override.rhythm },
    primary: {
      ...v2.shared.primaryStyle,
      ...override.primary,
    },
    secondary: {
      ...v2.shared.secondaryStyle,
      ...override.secondary,
    },
    hotkeys: Object.fromEntries(
      HOTKEY_ACTIONS.map((action) => [action, { ...v2.shared.hotkeys[action] }])
    ),
  };
}

/**
 * Sanitize settings into the flat merged view (accepts either flat settings or v2 nested settings).
 */
export function sanitizeSettings(raw, platformId = '') {
  return mergePlatformSettings(raw, platformId);
}

function splitTrackPatch(patch) {
  const stylePatch = {};
  const overridePatch = {};
  if (!patch || typeof patch !== 'object') {
    return { stylePatch, overridePatch };
  }
  for (const [key, val] of Object.entries(patch)) {
    if (PLATFORM_OVERRIDE_FIELDS.has(key)) {
      overridePatch[key] = val;
    } else if (TRACK_STYLE_FIELDS.has(key)) {
      stylePatch[key] = val;
    }
  }
  return { stylePatch, overridePatch };
}

export class SettingsStore {
  constructor(options = {}) {
    const initialPid =
      typeof options === 'string'
        ? options
        : options && typeof options.platformId === 'string'
          ? options.platformId
          : '';
    this._platformId = normalizePlatformId(initialPid);
    this._v2 = sanitizeSettingsV2(null);
    this._state = mergePlatformSettings(this._v2, this._platformId);
    this._listeners = new Set();
    this._storageListener = null;
  }

  setPlatformId(platformId) {
    this._platformId = normalizePlatformId(platformId);
    this._state = mergePlatformSettings(this._v2, this._platformId);
    this._notify();
    return this._state;
  }

  getPlatformId() {
    return this._platformId;
  }

  getRawV2() {
    return this._v2;
  }

  get(platformId = '') {
    const pid = normalizePlatformId(platformId);
    if (pid && pid !== this._platformId) {
      return mergePlatformSettings(this._v2, pid);
    }
    return this._state;
  }

  getForPlatform(platformId) {
    return mergePlatformSettings(this._v2, platformId);
  }

  async load() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        await ensureStorageMigrated().catch(() => {});
        const result = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
        if (result && result[SETTINGS_STORAGE_KEY]) {
          this._v2 = sanitizeSettingsV2(result[SETTINGS_STORAGE_KEY]);
          this._state = mergePlatformSettings(this._v2, this._platformId);
        }
        this._attachStorageListener();
      }
    } catch {
      // Fallback to defaults if storage is unavailable
    }
    this._notify();
    return this._state;
  }

  _attachStorageListener() {
    if (this._storageListener) return;
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) return;
    this._storageListener = (changes, areaName) => {
      if (areaName !== 'local' || !changes[SETTINGS_STORAGE_KEY]) return;
      this._v2 = sanitizeSettingsV2(changes[SETTINGS_STORAGE_KEY].newValue);
      this._state = mergePlatformSettings(this._v2, this._platformId);
      this._notify();
    };
    chrome.storage.onChanged.addListener(this._storageListener);
  }

  async _persist() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: this._v2 });
      }
    } catch {
      // Ignore transient storage write errors
    }
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notify() {
    for (const fn of this._listeners) {
      try {
        fn(this._state);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  _applyV2(nextV2) {
    this._v2 = sanitizeSettingsV2(nextV2);
    this._state = mergePlatformSettings(this._v2, this._platformId);
    this._notify();
  }

  _resolveTargetBucket(platformId) {
    return normalizePlatformId(platformId) || this._platformId || FALLBACK_PLATFORM_BUCKET;
  }

  async update(patch, platformId = '') {
    const src = patch && typeof patch === 'object' ? patch : {};
    const targetPid = this._resolveTargetBucket(platformId);

    const nextShared = { ...this._v2.shared };
    const nextPlatforms = { ...this._v2.platforms };

    for (const key of [
      'showSecondaryInList',
      'listTextSize',
      'chunkApi',
      'hotkeys',
      'primaryStyle',
      'secondaryStyle',
    ]) {
      if (src[key] !== undefined) {
        nextShared[key] = src[key];
      }
    }

    const ensureBucket = () => {
      if (!nextPlatforms[targetPid]) {
        nextPlatforms[targetPid] = extractPlatformOverrides(null);
      }
      return nextPlatforms[targetPid];
    };

    if (typeof src.enabled === 'boolean') {
      const prevBucket = ensureBucket();
      nextPlatforms[targetPid] = {
        ...prevBucket,
        enabled: src.enabled,
      };
    }

    if (src.aiSync && typeof src.aiSync === 'object') {
      const {
        enabled: aiEnabled,
        enabledEpisodeKey: aiEpisodeKey,
        ...sharedAiPatch
      } = src.aiSync;
      if (Object.keys(sharedAiPatch).length > 0) {
        nextShared.aiSync = {
          ...nextShared.aiSync,
          ...sharedAiPatch,
        };
      }
      if (typeof aiEnabled === 'boolean' || typeof aiEpisodeKey === 'string') {
        const prevBucket = ensureBucket();
        const nextEnabled =
          typeof aiEnabled === 'boolean' ? aiEnabled : prevBucket.aiSyncEnabled;
        const nextEpisodeKey = nextEnabled
          ? typeof aiEpisodeKey === 'string'
            ? aiEpisodeKey.trim()
            : prevBucket.aiSyncEnabledEpisodeKey
          : '';
        nextPlatforms[targetPid] = {
          ...prevBucket,
          aiSyncEnabled: nextEnabled,
          aiSyncEnabledEpisodeKey: nextEpisodeKey,
        };
      }
    }

    if (typeof src.chunkEnabled === 'boolean') {
      const prevBucket = ensureBucket();
      nextPlatforms[targetPid] = {
        ...prevBucket,
        chunkEnabled: src.chunkEnabled,
      };
    }

    if (src.chunkFilter && typeof src.chunkFilter === 'object') {
      const prevBucket = ensureBucket();
      nextPlatforms[targetPid] = {
        ...prevBucket,
        chunkFilter: sanitizeChunkFilter(src.chunkFilter),
      };
    }

    if (src.rhythm && typeof src.rhythm === 'object') {
      const prevBucket = ensureBucket();
      nextPlatforms[targetPid] = {
        ...prevBucket,
        rhythm: {
          ...prevBucket.rhythm,
          ...src.rhythm,
        },
      };
    }

    for (const slot of ['primary', 'secondary']) {
      if (src[slot] && typeof src[slot] === 'object') {
        const { stylePatch, overridePatch } = splitTrackPatch(src[slot]);
        const styleKey = slot === 'primary' ? 'primaryStyle' : 'secondaryStyle';
        if (Object.keys(stylePatch).length > 0) {
          nextShared[styleKey] = {
            ...nextShared[styleKey],
            ...stylePatch,
          };
        }
        if (Object.keys(overridePatch).length > 0) {
          const prevBucket = ensureBucket();
          nextPlatforms[targetPid] = {
            ...prevBucket,
            [slot]: {
              ...prevBucket[slot],
              ...overridePatch,
            },
          };
        }
      }
    }

    this._applyV2({
      schemaVersion: 2,
      shared: nextShared,
      platforms: nextPlatforms,
    });
    await this._persist();
    return this.get(platformId);
  }

  async updateAiSync(patch, platformId = '') {
    const src = patch && typeof patch === 'object' ? patch : {};
    return this.update({ aiSync: src }, platformId);
  }

  async updateChunkApi(patch) {
    this._applyV2({
      ...this._v2,
      shared: {
        ...this._v2.shared,
        chunkApi: {
          ...this._v2.shared.chunkApi,
          ...(patch && typeof patch === 'object' ? patch : {}),
        },
      },
    });
    await this._persist();
    return this._state;
  }

  async updateChunkFilter(patch, platformId = '') {
    const src = patch && typeof patch === 'object' ? patch : {};
    const targetPid = this._resolveTargetBucket(platformId);
    const prevBucket = this._v2.platforms[targetPid] || extractPlatformOverrides(null);
    let nextFilter;
    if (
      typeof src.preset === 'string' &&
      Object.prototype.hasOwnProperty.call(CHUNK_FILTER_PRESETS, src.preset) &&
      !src.categories
    ) {
      nextFilter = sanitizeChunkFilter({
        preset: src.preset,
        categories: { ...CHUNK_FILTER_PRESETS[src.preset] },
      });
    } else {
      const mergedCats = {
        ...(prevBucket.chunkFilter?.categories || DEFAULT_CHUNK_FILTER.categories),
        ...(src.categories && typeof src.categories === 'object' ? src.categories : {}),
      };
      nextFilter = sanitizeChunkFilter({ categories: mergedCats });
    }
    this._applyV2({
      ...this._v2,
      platforms: {
        ...this._v2.platforms,
        [targetPid]: {
          ...prevBucket,
          chunkFilter: nextFilter,
        },
      },
    });
    await this._persist();
    return this.get(platformId);
  }

  async updateTrack(slot, patch, platformId = '') {
    if (slot !== 'primary' && slot !== 'secondary') return this.get(platformId);
    return this.update({ [slot]: patch }, platformId);
  }

  async updateRhythm(patch, platformId = '') {
    const src = patch && typeof patch === 'object' ? patch : {};
    return this.update({ rhythm: src }, platformId);
  }

  async updateHotkey(action, patch) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_HOTKEYS, action)) {
      return this._state;
    }
    this._applyV2({
      ...this._v2,
      shared: {
        ...this._v2.shared,
        hotkeys: {
          ...this._v2.shared.hotkeys,
          [action]: {
            ...this._v2.shared.hotkeys[action],
            ...(patch && typeof patch === 'object' ? patch : {}),
          },
        },
      },
    });
    await this._persist();
    return this._state;
  }

  async resetHotkey(action) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_HOTKEYS, action)) {
      return this._state;
    }
    return this.updateHotkey(action, { ...DEFAULT_HOTKEYS[action] });
  }

  destroy() {
    if (
      this._storageListener &&
      typeof chrome !== 'undefined' &&
      chrome.storage &&
      chrome.storage.onChanged
    ) {
      chrome.storage.onChanged.removeListener(this._storageListener);
      this._storageListener = null;
    }
    this._listeners.clear();
  }
}
