// Platform Adapter Contract for Lingsody.
// Shared layers (src/content/, src/core/, src/ui/, src/sidepanel/, src/storage/, src/background/)
// must interact with OTT platforms exclusively via PlatformDescriptor instances from registry.js.

/**
 * @typedef {Object} PlatformCapabilities
 * @property {boolean} progressiveSegments        // Disney+: true (HLS), Netflix: false (whole TTML/VTT)
 * @property {boolean} lazyTrackUrls              // Disney+: false, Netflix: true
 * @property {boolean} seekHonorsResume           // Disney+: true (bridge handles resume), Netflix: false (Cadmium)
 * @property {boolean} supportsIntraBufferSeek    // Disney+: true (2-stage + playbackControlSeq), Netflix: false
 * @property {boolean} [isolatedDisplayStyle]     // YouTube: true (keeps display style & listTextSize isolated from Disney+/Netflix)
 * @property {boolean} [isolatedHotkeys]          // YouTube: true (keeps customizable 16 hotkeys isolated from Disney+/Netflix)
 * @property {boolean} [supportsSentenceReflow]   // YouTube: true (auto-caption sentence reflow toggle + hotkey)
 * @property {boolean} [tabScopedAiModes]         // YouTube: true (AI Sync & AI Chunk start OFF per tab without affecting other tabs)
 * @property {number}  autoSyncReadyDelayMs       // Delay before auto AI Sync trigger
 * @property {number}  rhythmRepeatSeekTimeoutMs  // Max wait window for repeat seek arrival (ms)
 * @property {number}  pausedSeekSafetyOffsetSec  // Frame-safe nudge when seeking while paused (+0.06s)
 */

/**
 * @typedef {Object} TriggerAnchorStrategy
 * @property {(cachedPlayer: Element|null) => Element|null} findPlayerRoot
 * @property {(playerEl: Element|null, cachedBtn: Element|null) => {
 *   found: boolean,
 *   visible: boolean,
 *   opacity: number,
 *   rect: DOMRect|null,
 *   isSvgRect: boolean,
 *   svgSize: number|null,
 *   btn: Element|null
 * }} inspectAnchor
 * @property {number} opacityScale
 * @property {boolean} hideWhenPlayerPresentWithoutAnchor
 * @property {boolean} observePlayerMutations
 * @property {number|null} fixedButtonSize
 * @property {{ top: number, right: number }} defaultPos
 * @property {number} gapBelowAnchor
 * @property {number} gapBelowSvg
 * @property {boolean} [showChunkDot]
 */

/**
 * @typedef {Object} PlatformTheme
 * @property {string} accent
 * @property {string} accentBright
 * @property {string} accentRgb
 * @property {string} accentBrightRgb
 * @property {string} accentSoft
 * @property {string} accentBorder
 * @property {string} accentGlow
 * @property {string} danger
 * @property {string} dangerRgb
 * @property {string} dangerSoft
 */

/**
 * @typedef {Object} PlatformDescriptor
 * @property {'disney'|'netflix'|string} id
 * @property {string} displayName
 * @property {RegExp} urlPattern
 * @property {string[]} matchPatterns
 * @property {string[]} hostPermissions
 * @property {RegExp} playbackPathRe
 * @property {(url: string) => boolean} matchesUrl
 * @property {(pathname: string) => boolean} isPlaybackRoute
 * @property {(pathname: string) => string} extractEpisodeId
 * @property {(pathname: string) => string} buildNamespacedEpisodeKey
 * @property {(track: object|null) => string} getStableTrackKey
 * @property {(options?: object) => object} createClock
 * @property {(options?: object) => object} createSubtitleAdapter
 * @property {(video: Element|null) => Element|null} getPlayerFocusTarget
 * @property {TriggerAnchorStrategy} triggerAnchor
 * @property {PlatformCapabilities} capabilities
 * @property {PlatformTheme} [theme]
 */

export const REQUIRED_DESCRIPTOR_FIELDS = Object.freeze([
  'id',
  'displayName',
  'urlPattern',
  'matchPatterns',
  'hostPermissions',
  'playbackPathRe',
  'matchesUrl',
  'isPlaybackRoute',
  'extractEpisodeId',
  'buildNamespacedEpisodeKey',
  'getStableTrackKey',
  'createClock',
  'createSubtitleAdapter',
  'getPlayerFocusTarget',
  'triggerAnchor',
  'capabilities',
]);

export const REQUIRED_CLOCK_METHODS = Object.freeze([
  'start',
  'destroy',
  'requestSync',
  'getVideo',
  'getTime',
  'getContentToRawOffset',
  'isPaused',
  'isSeeking',
  'getSnapshot',
  'seek',
  'pause',
  'resume',
  'onUpdate',
  'onUserSeek',
  'onVideoChange',
]);

export const REQUIRED_ADAPTER_METHODS = Object.freeze([
  'start',
  'destroy',
  'bindVideo',
  'setNativeSuppression',
  'requestSync',
  'subscribe',
  'getState',
  'setPreferences',
  'getManualSyncOffset',
  'setManualSyncOffset',
  'nudgeManualSync',
  'syncCueToTime',
  'setAiSyncEnabled',
  'setAiSyncStatus',
  'applyAiSyncResult',
  'clearAiSync',
  'resetAllSync',
  'getBasePrimaryCues',
]);

/**
 * Normalizes a subtitle track into a stable, URL-free cache key (e.g. 'en').
 * Prevents expiring signed CDN URLs from causing chunk cache misses across sessions.
 *
 * @param {object|null|undefined} track
 * @returns {string}
 */
export function normalizeStableTrackKey(track) {
  if (!track || typeof track !== 'object') return 'primary';
  const rawLang = String(track.bcp47 || track.language || '').trim().toLowerCase();
  if (rawLang === 'en' || rawLang.startsWith('en-') || rawLang.startsWith('en_') || rawLang === 'eng') {
    return 'en';
  }
  if (rawLang) {
    return rawLang.split(/[-_]/)[0] || rawLang;
  }
  const label = String(track.label || '').trim().toLowerCase();
  if (label.includes('english') || label.includes('영어')) {
    return 'en';
  }
  return 'primary';
}

/**
 * Builds a collision-free `<platformId>:<episodeId>` storage key.
 *
 * @param {string} platformId
 * @param {string} episodeId
 * @returns {string}
 */
export function formatNamespacedEpisodeKey(platformId, episodeId) {
  const pid = String(platformId || '').trim().toLowerCase();
  const eid = String(episodeId || '').trim();
  if (!eid) return '';
  if (eid.startsWith(`${pid}:`)) return eid;
  return pid ? `${pid}:${eid}` : eid;
}

const THEME_CSS_VAR_MAP = Object.freeze([
  ['accent', '--accent'],
  ['accentBright', '--accent-bright'],
  ['accentRgb', '--accent-rgb'],
  ['accentBrightRgb', '--accent-bright-rgb'],
  ['accentSoft', '--accent-soft'],
  ['accentBorder', '--accent-border'],
  ['accentGlow', '--accent-glow'],
  ['danger', '--danger'],
  ['dangerRgb', '--danger-rgb'],
  ['dangerSoft', '--danger-soft'],
]);

/**
 * Applies a platform's theme tokens as CSS custom properties on a target element
 * (e.g., Shadow DOM root or Side Panel documentElement). Passing null/undefined resets
 * inline overrides back to stylesheet defaults.
 *
 * @param {HTMLElement|null|undefined} el
 * @param {PlatformTheme|null|undefined} theme
 */
export function applyThemeToElement(el, theme) {
  if (!el || !el.style) return;
  for (const [key, cssVar] of THEME_CSS_VAR_MAP) {
    const val = theme && typeof theme[key] === 'string' ? theme[key].trim() : '';
    if (val) {
      el.style.setProperty(cssVar, val);
    } else {
      el.style.removeProperty(cssVar);
    }
  }
}

/**
 * Validates that an object conforms to the PlatformDescriptor contract.
 *
 * @param {PlatformDescriptor} descriptor
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validatePlatformDescriptor(descriptor) {
  const errors = [];
  if (!descriptor || typeof descriptor !== 'object') {
    return { ok: false, errors: ['Descriptor must be a non-null object'] };
  }

  for (const field of REQUIRED_DESCRIPTOR_FIELDS) {
    if (descriptor[field] === undefined || descriptor[field] === null) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  if (typeof descriptor.id !== 'string' || !descriptor.id.trim()) {
    errors.push('Descriptor.id must be a non-empty string');
  }
  if (!(descriptor.urlPattern instanceof RegExp)) {
    errors.push('Descriptor.urlPattern must be a RegExp');
  }
  if (!Array.isArray(descriptor.matchPatterns) || descriptor.matchPatterns.length === 0) {
    errors.push('Descriptor.matchPatterns must be a non-empty array');
  }
  if (!Array.isArray(descriptor.hostPermissions) || descriptor.hostPermissions.length === 0) {
    errors.push('Descriptor.hostPermissions must be a non-empty array');
  }

  const fnFields = [
    'matchesUrl',
    'isPlaybackRoute',
    'extractEpisodeId',
    'buildNamespacedEpisodeKey',
    'getStableTrackKey',
    'createClock',
    'createSubtitleAdapter',
    'getPlayerFocusTarget',
  ];
  for (const fn of fnFields) {
    if (typeof descriptor[fn] !== 'function') {
      errors.push(`Descriptor.${fn} must be a function`);
    }
  }

  const anchor = descriptor.triggerAnchor;
  if (!anchor || typeof anchor !== 'object') {
    errors.push('Descriptor.triggerAnchor must be an object');
  } else {
    if (typeof anchor.findPlayerRoot !== 'function') {
      errors.push('triggerAnchor.findPlayerRoot must be a function');
    }
    if (typeof anchor.inspectAnchor !== 'function') {
      errors.push('triggerAnchor.inspectAnchor must be a function');
    }
  }

  return { ok: errors.length === 0, errors };
}
