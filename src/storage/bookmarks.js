// Per-episode starred subtitle bookmarks stored in chrome.storage.local under `lp_bookmarks_v2`.
// Keys are namespaced `<platformId>:<episodeId>` with a fair per-platform LRU cap (200 episodes/platform).
// Uses cue.baseStart + cue.text so bookmarks remain stable across manual sync & AI Auto-Sync shifts.

import { fnv1a } from '../core/subtitles.js';
import { targetCue } from '../core/playback.js';
import { inferPlatformIdFromEpisodeId } from '../platforms/registry.js';
import { extractEpisodeKey } from './ai-sync-cache.js';
import { ensureStorageMigrated } from './migrate.js';

export const BOOKMARKS_STORAGE_KEY = 'lp_bookmarks_v2';
export const MAX_BOOKMARKED_EPISODES = 200;
export const BOOKMARK_CONTIGUOUS_GAP_SEC = 1.5;
export const BOOKMARK_CLIP_STOP_TAIL_SEC = 0.08;
export const SUBTITLE_REPLAY_STOP_TAIL_SEC = -0.025;
export const BOOKMARK_CLIP_ENTRY_LEAD_SEC = 2.0;
export const BOOKMARK_CLIP_LANDING_TIMEOUT_MS = 12_000;

/**
 * Compute a sync-invariant deterministic bookmark key for a subtitle cue.
 */
export function cueBookmarkKey(cue) {
  if (!cue || typeof cue !== 'object') return '';
  const baseStart = Number.isFinite(Number(cue.baseStart))
    ? Math.max(0, Number(cue.baseStart))
    : Number.isFinite(Number(cue.start))
      ? Math.max(0, Number(cue.start))
      : 0;
  const text = typeof cue.text === 'string' ? cue.text.trim() : '';
  if (!text) return '';
  return fnv1a(`${baseStart.toFixed(3)}|${text}`);
}

function getPlatformBucket(episodeKey) {
  const idx = episodeKey.indexOf(':');
  if (idx > 0) return episodeKey.slice(0, idx).toLowerCase();
  return inferPlatformIdFromEpisodeId(episodeKey) || '_default';
}

/**
 * Trim bookmark store with a fair per-platform LRU cap (`maxPerPlatform`, default 200 per platform)
 * so heavy bookmarking on one OTT platform never evicts another platform's bookmarks.
 */
export function trimBookmarkStore(storeObj, maxPerPlatform = MAX_BOOKMARKED_EPISODES) {
  if (!storeObj || typeof storeObj !== 'object') return {};
  const limit = Math.max(1, Number(maxPerPlatform) || MAX_BOOKMARKED_EPISODES);
  const buckets = new Map();

  for (const [epKey, val] of Object.entries(storeObj)) {
    if (!epKey || !val || typeof val !== 'object' || !Array.isArray(val.keys)) continue;
    const deduped = Array.from(
      new Set(val.keys.filter((k) => typeof k === 'string' && k.length > 0))
    );
    if (deduped.length === 0) continue;

    const bucket = getPlatformBucket(epKey);
    let list = buckets.get(bucket);
    if (!list) {
      list = [];
      buckets.set(bucket, list);
    }
    list.push([
      epKey,
      {
        keys: deduped,
        updatedAt: Number.isFinite(Number(val.updatedAt)) ? Number(val.updatedAt) : 0,
      },
    ]);
  }

  const out = {};
  for (const list of buckets.values()) {
    list.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    for (const [epKey, entry] of list.slice(0, limit)) {
      out[epKey] = entry;
    }
  }
  return out;
}

async function readBookmarkMap() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await ensureStorageMigrated().catch(() => {});
      const res = await chrome.storage.local.get(BOOKMARKS_STORAGE_KEY);
      if (res && res[BOOKMARKS_STORAGE_KEY] && typeof res[BOOKMARKS_STORAGE_KEY] === 'object') {
        return res[BOOKMARKS_STORAGE_KEY];
      }
    }
  } catch {
    // Ignore storage read failures
  }
  return {};
}

async function writeBookmarkMap(map) {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [BOOKMARKS_STORAGE_KEY]: map });
    }
  } catch {
    // Ignore storage write failures
  }
}

export async function loadEpisodeBookmarks(pathnameOrKey, platformId = '') {
  const episodeKey = extractEpisodeKey(pathnameOrKey, platformId);
  if (!episodeKey) return new Set();
  const map = await readBookmarkMap();
  const entry = map[episodeKey];
  if (!entry || !Array.isArray(entry.keys)) return new Set();
  return new Set(entry.keys.filter((k) => typeof k === 'string' && k.length > 0));
}

export async function saveEpisodeBookmarks(pathnameOrKey, keysIterable, platformId = '') {
  const episodeKey = extractEpisodeKey(pathnameOrKey, platformId);
  if (!episodeKey) return new Set();

  const uniqueKeys = Array.from(
    new Set(Array.from(keysIterable || []).filter((k) => typeof k === 'string' && k.length > 0))
  );
  const map = await readBookmarkMap();

  if (uniqueKeys.length === 0) {
    if (Object.prototype.hasOwnProperty.call(map, episodeKey)) {
      delete map[episodeKey];
      await writeBookmarkMap(map);
    }
    return new Set();
  }

  map[episodeKey] = {
    keys: uniqueKeys,
    updatedAt: Date.now(),
  };

  const trimmed = trimBookmarkStore(map, MAX_BOOKMARKED_EPISODES);
  await writeBookmarkMap(trimmed);
  return new Set(uniqueKeys);
}

/**
 * Starting from `clickedIndex` in `cues`, merge immediately following bookmarked cues
 * separated by at most `maxGapSec` (default 1.5s) into a single continuous playback clip.
 */
export function computeBookmarkClipRange(
  cues,
  clickedIndex,
  starredKeys,
  maxGapSec = BOOKMARK_CONTIGUOUS_GAP_SEC
) {
  if (!Array.isArray(cues) || clickedIndex < 0 || clickedIndex >= cues.length) {
    return null;
  }
  const startCue = cues[clickedIndex];
  if (!startCue || !Number.isFinite(startCue.start)) return null;

  const hasStar = (cue) => {
    if (!starredKeys) return false;
    const key = cueBookmarkKey(cue);
    if (!key) return false;
    return typeof starredKeys.has === 'function' ? starredKeys.has(key) : false;
  };

  let endIndex = clickedIndex;
  while (endIndex + 1 < cues.length) {
    const curr = cues[endIndex];
    const next = cues[endIndex + 1];
    if (!next || !Number.isFinite(next.start) || !Number.isFinite(curr.end)) break;
    if (!hasStar(next)) break;
    if (next.start - curr.end > maxGapSec) break;
    endIndex += 1;
  }

  const endCue = cues[endIndex];
  const end = Math.max(
    startCue.start + 0.15,
    Number.isFinite(endCue.end) ? endCue.end : startCue.start + 0.15
  );

  return {
    start: startCue.start,
    end,
    cueId: startCue.id || null,
    startIndex: clickedIndex,
    endIndex,
    cueCount: endIndex - clickedIndex + 1,
  };
}

/**
 * Build an ordered array of merged bookmarked clips compatible with `targetCue()`.
 */
export function buildBookmarkClips(cues, starredKeys, maxGapSec = BOOKMARK_CONTIGUOUS_GAP_SEC) {
  if (!Array.isArray(cues) || cues.length === 0 || !starredKeys) return [];
  const hasStar = (key) => (typeof starredKeys.has === 'function' ? starredKeys.has(key) : false);

  const clips = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const key = cueBookmarkKey(cue);
    if (!key || !hasStar(key)) continue;

    const range = computeBookmarkClipRange(cues, i, starredKeys, maxGapSec);
    if (!range) continue;

    clips.push({
      ...range,
      id: cue.id || key,
      text: cue.text || '',
    });
    i = range.endIndex;
  }
  return clips;
}

/**
 * Create a state-machine tracker for 1-shot bookmark clip playback + auto-pause.
 * Accepts either a numeric `stopTailSec` or `{ stopTailSec, isSubtitleReplay }` options object.
 */
export function createBookmarkClipTracker(
  clip,
  token = 1,
  nowMs = Date.now(),
  tailOrOptions = BOOKMARK_CLIP_STOP_TAIL_SEC
) {
  if (!clip || !Number.isFinite(clip.start)) return null;
  const start = Math.max(0, Number(clip.start));
  const end = Math.max(
    start + 0.15,
    Number.isFinite(clip.end) ? Number(clip.end) : start + 0.15
  );
  const opts = tailOrOptions && typeof tailOrOptions === 'object' ? tailOrOptions : null;
  const rawTail = opts ? opts.stopTailSec : tailOrOptions;
  const effectiveTail = Number.isFinite(Number(rawTail)) ? Number(rawTail) : BOOKMARK_CLIP_STOP_TAIL_SEC;
  const isSubtitleReplay = Boolean(opts ? opts.isSubtitleReplay : clip.isSubtitleReplay);
  return {
    token,
    clipId: clip.id || clip.cueId || null,
    startIndex: Number.isFinite(clip.startIndex) ? clip.startIndex : null,
    endIndex: Number.isFinite(clip.endIndex) ? clip.endIndex : null,
    start,
    end,
    stopAt: Math.max(start + 0.08, end + effectiveTail),
    createdAt: Number.isFinite(nowMs) ? nowMs : Date.now(),
    armed: false,
    armedAt: 0,
    enteredClip: false,
    sawPlaying: false,
    resumeRetried: false,
    isSubtitleReplay,
  };
}

/**
 * Advance the bookmark clip playback tracker by one tick.
 * Returns: 'wait' | 'resume' | 'pause' | 'cancel'
 */
export function stepBookmarkClipTracker(
  tracker,
  { currentTime, paused, seeking = false, nowMs = Date.now() } = {}
) {
  if (!tracker || !tracker.armed) return 'wait';
  if (!Number.isFinite(currentTime)) return 'wait';

  if (!tracker.enteredClip && nowMs - tracker.createdAt > BOOKMARK_CLIP_LANDING_TIMEOUT_MS) {
    return 'cancel';
  }

  if (seeking) return 'wait';

  if (!tracker.enteredClip) {
    const entryMin = Math.max(0, tracker.start - BOOKMARK_CLIP_ENTRY_LEAD_SEC);
    const entryMax = tracker.stopAt + 0.5;
    if (currentTime < entryMin || currentTime > entryMax) {
      return 'wait';
    }
    tracker.enteredClip = true;
  }

  if (!paused) {
    tracker.sawPlaying = true;
    if (currentTime >= tracker.stopAt) {
      return 'pause';
    }
    return 'wait';
  }

  if (tracker.sawPlaying) {
    return 'cancel';
  }

  if (currentTime < tracker.stopAt && !tracker.resumeRetried) {
    tracker.resumeRetried = true;
    return 'resume';
  }

  if (tracker.armedAt > 0 && nowMs - tracker.armedAt > 3500) {
    return 'cancel';
  }

  return 'wait';
}

/**
 * Decide whether a seek event should cancel an active bookmark clip tracker (or finished clip guard).
 * User-initiated seeks always cancel; timeline jumps inside the clip landing window are ignored.
 */
export function shouldCancelBookmarkClipOnSeek(tracker, seekEvent) {
  if (!tracker) return false;
  if (!seekEvent || seekEvent.owner === 'user') return true;
  if (seekEvent.owner === 'timeline') {
    const target = Number(seekEvent.targetTime);
    if (!Number.isFinite(target)) return true;
    const minBound = Math.max(0, tracker.start - Math.max(5.0, BOOKMARK_CLIP_ENTRY_LEAD_SEC + 0.5));
    const maxBound = tracker.stopAt + 0.5;
    return target < minBound || target > maxBound;
  }
  return true;
}

/**
 * Resolve the next bookmark clip target for previous/repeat/next hotkeys.
 * Right after a clip finishes and auto-pauses:
 *  - 1st 'previous' (,) or 'repeat' (/) replays that just-finished clip from its start.
 *  - 2nd consecutive 'previous' (,) steps to the preceding clip via activeAnchor.
 *  - 'next' (.) steps directly to the following clip.
 */
export function resolveBookmarkSeekTarget(
  clips,
  { time, activeAnchor = null, finishedClip = null, direction } = {}
) {
  if (!Array.isArray(clips) || clips.length === 0) return null;

  if (finishedClip) {
    let idx = -1;
    const fId = finishedClip.id || finishedClip.cueId || null;
    if (fId) {
      idx = clips.findIndex((c) => c.id === fId || c.cueId === fId);
    }
    if (idx === -1 && Number.isFinite(finishedClip.startIndex)) {
      idx = clips.findIndex(
        (c) =>
          Number.isFinite(c.startIndex) &&
          Number.isFinite(c.endIndex) &&
          finishedClip.startIndex >= c.startIndex &&
          finishedClip.startIndex <= c.endIndex
      );
    }
    if (idx === -1 && Number.isFinite(finishedClip.start) && Number.isFinite(finishedClip.end)) {
      idx = clips.findIndex(
        (c) =>
          finishedClip.start <= c.end + 0.05 &&
          finishedClip.end >= c.start - 0.05
      );
    }

    if (idx >= 0) {
      if (direction === 'previous' || direction === 'repeat') {
        return clips[idx];
      }
      if (direction === 'next') {
        return clips[Math.min(clips.length - 1, idx + 1)];
      }
    }
  }

  return targetCue(clips, time, activeAnchor, direction);
}

/**
 * Keep the Side Panel active highlight pinned on the just-finished (or tail-completing)
 * bookmarked clip's last cue when Bookmark Filter is ON, so stopping at `end + 0.08s`
 * (a gap or a hidden non-bookmarked cue) never drops the highlight box.
 */
export function resolveBookmarkPanelHighlightIndex(
  primaryCues,
  rawPrimaryIndex,
  {
    bookmarkFilterActive = false,
    adShowing = false,
    currentTime = 0,
    activeClip = null,
    finishedClip = null,
  } = {}
) {
  if (adShowing) return -1;
  if (!bookmarkFilterActive || !Array.isArray(primaryCues) || primaryCues.length === 0) {
    return rawPrimaryIndex;
  }

  const resolveBounds = (clip) => {
    if (!clip || typeof clip !== 'object') return null;
    let endIdx =
      Number.isInteger(clip.endIndex) && clip.endIndex >= 0 && clip.endIndex < primaryCues.length
        ? clip.endIndex
        : -1;
    let startIdx =
      Number.isInteger(clip.startIndex) &&
      clip.startIndex >= 0 &&
      clip.startIndex < primaryCues.length
        ? clip.startIndex
        : endIdx;

    if (endIdx < 0) {
      const targetId = clip.id || clip.clipId || clip.cueId || null;
      if (targetId) {
        const found = primaryCues.findIndex((c) => c && c.id === targetId);
        if (found >= 0) {
          startIdx = found;
          endIdx = found;
        }
      }
    }
    if (endIdx < 0) return null;
    return { startIdx: Math.min(startIdx, endIdx), endIdx };
  };

  // 1) After clip auto-paused: keep highlighting the finished clip's last cue until resumed/seeked
  if (finishedClip) {
    const bounds = resolveBounds(finishedClip);
    if (bounds) {
      if (rawPrimaryIndex >= bounds.startIdx && rawPrimaryIndex <= bounds.endIdx) {
        return rawPrimaryIndex;
      }
      return bounds.endIdx;
    }
  }

  // 2) During the +0.08s audio tail right after `end` before auto-pause triggers: prevent 1-frame blink
  if (activeClip && !activeClip.isSubtitleReplay) {
    const bounds = resolveBounds(activeClip);
    if (
      bounds &&
      Number.isFinite(currentTime) &&
      currentTime >= activeClip.end - 0.005 &&
      (rawPrimaryIndex < bounds.startIdx || rawPrimaryIndex > bounds.endIdx)
    ) {
      return bounds.endIdx;
    }
  }

  return rawPrimaryIndex;
}
