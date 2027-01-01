// Central OTT Platform Registry for Lingsody.
// The ONLY module allowed to import concrete platform descriptors under src/platforms/<id>/.

import { disneyPlatform } from './disney/index.js';
import { netflixPlatform } from './netflix/index.js';
import { youtubePlatform } from './youtube/index.js';

const PLATFORMS = Object.freeze([disneyPlatform, netflixPlatform, youtubePlatform]);
const PLATFORM_MAP = new Map(PLATFORMS.map((p) => [p.id, p]));

/**
 * Returns all registered PlatformDescriptors.
 * @returns {readonly import('./contract.js').PlatformDescriptor[]}
 */
export function getAllPlatforms() {
  return PLATFORMS;
}

/**
 * Returns all registered platform IDs (e.g. ['disney', 'netflix']).
 * @returns {string[]}
 */
export function getPlatformIds() {
  return PLATFORMS.map((p) => p.id);
}

/**
 * Looks up a PlatformDescriptor by its ID ('disney' | 'netflix' | 'youtube').
 * @param {string} id
 * @returns {import('./contract.js').PlatformDescriptor | null}
 */
export function getPlatformById(id) {
  if (!id || typeof id !== 'string') return null;
  return PLATFORM_MAP.get(id.trim().toLowerCase()) || null;
}

/**
 * Detects the matching PlatformDescriptor for a given tab/page URL.
 * @param {string} url
 * @returns {import('./contract.js').PlatformDescriptor | null}
 */
export function detectPlatform(url) {
  if (!url || typeof url !== 'string') return null;
  for (const platform of PLATFORMS) {
    try {
      if (platform.matchesUrl(url)) return platform;
    } catch {
      // Ignore invalid URL checks
    }
  }
  return null;
}

/**
 * Alias for detectPlatform(url).
 * @param {string} url
 * @returns {import('./contract.js').PlatformDescriptor | null}
 */
export const resolvePlatformByUrl = detectPlatform;

/**
 * Returns true if the URL belongs to any supported streaming platform.
 * @param {string} url
 * @returns {boolean}
 */
export function isSupportedPlatformUrl(url) {
  return Boolean(detectPlatform(url));
}

/**
 * Returns a deduplicated list of all matchPatterns across registered platforms
 * (used for contextMenus documentUrlPatterns and tab checks).
 * @returns {string[]}
 */
export function getAllMatchPatterns() {
  const seen = new Set();
  for (const platform of PLATFORMS) {
    for (const pattern of platform.matchPatterns) {
      seen.add(pattern);
    }
  }
  return Array.from(seen);
}

/**
 * Detects a platform ID from a legacy un-namespaced v1 episode ID heuristic
 * (UUID -> 'disney', pure digits >= 5 -> 'netflix').
 * @param {string} rawEpisodeId
 * @returns {'disney' | 'netflix' | null}
 */
export function inferPlatformIdFromEpisodeId(rawEpisodeId) {
  const id = String(rawEpisodeId || '').trim();
  if (!id) return null;
  if (id.includes(':')) {
    const prefix = id.split(':')[0].toLowerCase();
    return PLATFORM_MAP.has(prefix) ? prefix : null;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return 'disney';
  if (/^\d{5,}$/.test(id)) return 'netflix';
  return null;
}
