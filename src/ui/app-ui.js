// In-page Shadow DOM UI orchestrator: custom dual subtitle overlay, platform-neutral
// top-right floating trigger (opens Chrome Side Panel & toggles AI Chunk),
// chunk hover popup, rewatch cache confirmation prompt, and transient feedback toast.

import { ShadowHost } from './host.js';
import { SubtitleOverlay } from './overlay.js';
import { FloatingTrigger } from './drawer.js';
import { ChunkHoverPopup } from './chunk-popup.js';
import { ChunkCachePrompt } from './chunk-cache-prompt.js';

export function createAppUI({
  settings,
  triggerAnchor = null,
  theme = null,
  onOpenSidePanel,
  onToggleChunk,
  getCueChunks,
  onHoverPause,
  onHoverResume,
  onLookupWord,
  onPromoteWord,
  onRemoveChunk,
  onClearChunkCacheItem,
  onOpenSearch,
  onSearchLookup,
  onReplayCue,
  onRestorePlayerFocus,
}) {
  const host = new ShadowHost({ theme });
  const root = host.mount();

  let latestSyncPayload = null;
  let toastTimer = null;

  const toastEl = document.createElement('div');
  toastEl.className = 'dlp-toast';
  toastEl.setAttribute('role', 'status');
  toastEl.setAttribute('aria-live', 'polite');
  root.appendChild(toastEl);

  const showToast = (message, durationMs = null) => {
    const text = String(message || '');
    toastEl.textContent = text;
    toastEl.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    // Scale display duration by message length: snappy for short feedback, readable for longer notices
    const autoMs = Math.min(5200, Math.max(1800, 1800 + Math.max(0, text.length - 18) * 65));
    const finalMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : autoMs;
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('is-visible');
      toastTimer = null;
    }, finalMs);
  };

  const searchHandler = onOpenSearch || onSearchLookup || null;
  let overlay = null;
  const popup = new ChunkHoverPopup({
    root,
    onOpenSearch: (payload) => {
      if (overlay) overlay.markSearchClicked();
      if (searchHandler) searchHandler(payload);
    },
    onPointerEnter: () => {
      if (overlay) overlay.onPopupPointerEnter();
    },
    onPointerLeave: () => {
      if (overlay) overlay.onPopupPointerLeave();
    },
  });

  overlay = new SubtitleOverlay({
    root,
    popup,
    onChangeVerticalPos: (slot, verticalPos) => {
      settings.updateTrack(slot, { verticalPos });
    },
    getCueChunks,
    onHoverPause,
    onHoverResume,
    onLookupWord,
    onPromoteWord,
    onRemoveChunk,
    onClearChunkCacheItem,
    onReplayCue,
  });

  const trigger = new FloatingTrigger({
    root,
    triggerAnchor,
    onClick: () => {
      if (onOpenSidePanel) onOpenSidePanel();
    },
    onToggleChunk: (nextEnabled) => {
      if (onToggleChunk) {
        onToggleChunk(nextEnabled);
      } else {
        settings.update({ chunkEnabled: nextEnabled });
      }
    },
    onRestorePlayerFocus,
  });

  const cachePrompt = new ChunkCachePrompt({ root, onRestorePlayerFocus });

  const onLayoutChange = () => {
    host.ensureAttached();
    trigger.updateTriggerPosition({ force: true });
    overlay.updateSettings(settings.get(), { forceLayout: true });
  };
  window.addEventListener('resize', onLayoutChange, { passive: true });
  document.addEventListener('fullscreenchange', onLayoutChange);
  document.addEventListener('webkitfullscreenchange', onLayoutChange);

  const alignTimer = setInterval(() => {
    if (latestSyncPayload && latestSyncPayload.playbackActive) {
      trigger.updateTriggerPosition();
    }
  }, 200);

  return {
    sync(payload) {
      latestSyncPayload = payload;
      const enabled = payload.settings ? payload.settings.enabled !== false : true;
      const chunkEnabled = Boolean(payload.settings && payload.settings.chunkEnabled);
      host.setVisible(payload.playbackActive);
      root.classList.toggle('is-disabled', !enabled);

      if ((!payload.playbackActive || !enabled) && overlay.getDragMode()) {
        overlay.setDragMode(null);
      }
      if (!enabled || !chunkEnabled) {
        cachePrompt.dismiss();
      }

      if (payload.playbackActive && enabled) {
        trigger.updateTriggerPosition();
      }
      trigger.setChunkEnabled(chunkEnabled);

      overlay.updateSettings(payload.settings);
    },

    renderTime({
      currentTime,
      primaryCue,
      secondaryCue,
      primaryIsEnglish,
      isRepeatReplay,
      isReplayActive,
      playbackRate = 1,
    }) {
      overlay.updateCues({ primaryCue, secondaryCue, primaryIsEnglish });
      overlay.updateRhythmTime(currentTime, { isRepeatReplay, isReplayActive, playbackRate });
    },

    refreshChunks(options = {}) {
      overlay.refreshChunks(options);
    },

    dismissHover(options = {}) {
      overlay.dismissHover(options);
    },

    dismissChunkHover(options = {}) {
      overlay.dismissHover(options);
    },

    handleExternalModifierKey(payload) {
      overlay.handleExternalModifierKey(payload);
    },

    showChunkCachePrompt(options = {}) {
      host.ensureAttached();
      host.setVisible(true);
      overlay.dismissHover({ resume: false });
      return cachePrompt.show(options);
    },

    dismissChunkCachePrompt() {
      cachePrompt.dismiss();
    },

    isChunkCachePromptOpen() {
      return cachePrompt.isOpen();
    },

    toggleDragMode(slot) {
      if (slot === null) {
        overlay.setDragMode(null);
      } else {
        const next = overlay.getDragMode() === slot ? null : slot;
        overlay.setDragMode(next);
      }
      return overlay.getDragMode();
    },

    getDragMode() {
      return overlay.getDragMode();
    },

    showToast,

    destroy() {
      clearInterval(alignTimer);
      if (toastTimer) clearTimeout(toastTimer);
      overlay.destroy();
      popup.destroy();
      cachePrompt.destroy();
      trigger.destroy();
      window.removeEventListener('resize', onLayoutChange);
      document.removeEventListener('fullscreenchange', onLayoutChange);
      document.removeEventListener('webkitfullscreenchange', onLayoutChange);
      host.destroy();
    },
  };
}
