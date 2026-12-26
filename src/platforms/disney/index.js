// Disney+ PlatformDescriptor for Lingsody.

import { formatNamespacedEpisodeKey, normalizeStableTrackKey } from '../contract.js';
import { DisneyClock } from './clock.js';
import { DisneySubtitleAdapter } from './adapter.js';
import { disneyTriggerAnchor } from './anchor.js';

const URL_PATTERN = /^https:\/\/([^/]+\.)?disneyplus\.com\//i;
const PLAYBACK_PATH_RE = /(?:^|\/)(?:play|watch)(?:\/|$)/i;
const PLAYBACK_ID_RE = /(?:^|\/)(?:play|watch)\/([^/?#]+)/i;

function extractEpisodeId(pathname) {
  if (!pathname || typeof pathname !== 'string') return '';
  const trimmed = pathname.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('disney:')) {
    return trimmed.slice('disney:'.length).trim();
  }
  const match = trimmed.match(PLAYBACK_ID_RE);
  return match && match[1] ? match[1].trim() : '';
}

/** @type {import('../contract.js').PlatformDescriptor} */
export const disneyPlatform = Object.freeze({
  id: 'disney',
  displayName: 'Disney+',
  urlPattern: URL_PATTERN,
  matchPatterns: Object.freeze(['https://*.disneyplus.com/*']),
  hostPermissions: Object.freeze(['https://*.disneyplus.com/*']),
  playbackPathRe: PLAYBACK_PATH_RE,

  matchesUrl(url) {
    return typeof url === 'string' && URL_PATTERN.test(url);
  },

  isPlaybackRoute(pathname) {
    return typeof pathname === 'string' && PLAYBACK_PATH_RE.test(pathname);
  },

  extractEpisodeId,

  buildNamespacedEpisodeKey(pathname) {
    return formatNamespacedEpisodeKey('disney', extractEpisodeId(pathname));
  },

  getStableTrackKey(track) {
    return normalizeStableTrackKey(track);
  },

  createClock(options) {
    return new DisneyClock(options);
  },

  createSubtitleAdapter(options) {
    return new DisneySubtitleAdapter(options);
  },

  getPlayerFocusTarget(video) {
    return (
      (video && typeof video.closest === 'function' && video.closest('[tabindex]')) ||
      video ||
      (typeof document !== 'undefined' ? document.body : null)
    );
  },

  triggerAnchor: disneyTriggerAnchor,

  theme: Object.freeze({
    accent: '#14b8a6',
    accentBright: '#2dd4bf',
    accentRgb: '20, 184, 166',
    accentBrightRgb: '45, 212, 191',
    accentSoft: 'rgba(20, 184, 166, 0.14)',
    accentBorder: 'rgba(45, 212, 191, 0.45)',
    accentGlow: 'rgba(45, 212, 191, 0.65)',
    danger: '#f87171',
    dangerRgb: '248, 113, 113',
    dangerSoft: 'rgba(248, 113, 113, 0.14)',
  }),

  capabilities: Object.freeze({
    progressiveSegments: true,
    lazyTrackUrls: false,
    seekHonorsResume: true,
    supportsIntraBufferSeek: true,
    autoSyncReadyDelayMs: 400,
    rhythmRepeatSeekTimeoutMs: 1600,
    pausedSeekSafetyOffsetSec: 0.06,
  }),
});
