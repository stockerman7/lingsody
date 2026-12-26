// Netflix PlatformDescriptor for Lingsody.

import { formatNamespacedEpisodeKey, normalizeStableTrackKey } from '../contract.js';
import { NetflixClock } from './clock.js';
import { NetflixSubtitleAdapter } from './adapter.js';
import { netflixTriggerAnchor } from './anchor.js';

const URL_PATTERN = /^https:\/\/www\.netflix\.com\//i;
const PLAYBACK_PATH_RE = /(?:^|\/)watch(?:\/|$)/i;
const WATCH_ID_RE = /(?:^|\/)watch\/([^/?#]+)/i;

function extractEpisodeId(pathname) {
  if (!pathname || typeof pathname !== 'string') return '';
  const trimmed = pathname.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('netflix:')) {
    return trimmed.slice('netflix:'.length).trim();
  }
  const match = trimmed.match(WATCH_ID_RE);
  return match && match[1] ? match[1].trim() : '';
}

/** @type {import('../contract.js').PlatformDescriptor} */
export const netflixPlatform = Object.freeze({
  id: 'netflix',
  displayName: 'Netflix',
  urlPattern: URL_PATTERN,
  matchPatterns: Object.freeze(['https://www.netflix.com/*']),
  hostPermissions: Object.freeze(['https://www.netflix.com/*', 'https://*.nflxvideo.net/*']),
  playbackPathRe: PLAYBACK_PATH_RE,

  matchesUrl(url) {
    return typeof url === 'string' && URL_PATTERN.test(url);
  },

  isPlaybackRoute(pathname) {
    return typeof pathname === 'string' && PLAYBACK_PATH_RE.test(pathname);
  },

  extractEpisodeId,

  buildNamespacedEpisodeKey(pathname) {
    return formatNamespacedEpisodeKey('netflix', extractEpisodeId(pathname));
  },

  getStableTrackKey(track) {
    return normalizeStableTrackKey(track);
  },

  createClock(options) {
    return new NetflixClock(options);
  },

  createSubtitleAdapter(options) {
    return new NetflixSubtitleAdapter(options);
  },

  getPlayerFocusTarget(video) {
    const player =
      typeof document !== 'undefined'
        ? document.querySelector('[data-uia="player"]') ||
          document.querySelector('.watch-video--player-view')
        : null;
    const target = player || video || null;
    if (target && typeof target.hasAttribute === 'function' && !target.hasAttribute('tabindex')) {
      try {
        target.setAttribute('tabindex', '-1');
      } catch {
        // Ignore readonly or detached element errors
      }
    }
    return target;
  },

  triggerAnchor: netflixTriggerAnchor,

  theme: Object.freeze({
    accent: '#e50914',
    accentBright: '#ff4b55',
    accentRgb: '229, 9, 20',
    accentBrightRgb: '255, 75, 85',
    accentSoft: 'rgba(229, 9, 20, 0.16)',
    accentBorder: 'rgba(255, 75, 85, 0.5)',
    accentGlow: 'rgba(229, 9, 20, 0.72)',
    danger: '#fb923c',
    dangerRgb: '251, 146, 60',
    dangerSoft: 'rgba(251, 146, 60, 0.14)',
  }),

  capabilities: Object.freeze({
    progressiveSegments: false,
    lazyTrackUrls: true,
    seekHonorsResume: false,
    supportsIntraBufferSeek: false,
    autoSyncReadyDelayMs: 400,
    rhythmRepeatSeekTimeoutMs: 4000,
    pausedSeekSafetyOffsetSec: 0.06,
  }),
});
