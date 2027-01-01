// In-page Shadow DOM UI orchestrator: custom dual subtitle overlay, platform-neutral
// top-right floating trigger (opens Chrome Side Panel & toggles AI Chunk),
// chunk hover popup, rewatch cache confirmation prompt, and transient feedback toast.

import { ShadowHost } from './host.js';
import { SubtitleOverlay } from './overlay.js';
import { FloatingTrigger } from './drawer.js';
import { ChunkHoverPopup } from './chunk-popup.js';
import { ChunkCachePrompt, SentenceReflowPrompt } from './chunk-cache-prompt.js';

export function createAppUI({
  settings,
  triggerAnchor = null,
  theme = null,
  onOpenSidePanel,
  onToggleChunk,
  onToggleSentenceReflow,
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

  const getOverlayBoundsFn =
    triggerAnchor && typeof triggerAnchor.getOverlayBounds === 'function'
      ? triggerAnchor.getOverlayBounds
      : null;

  const syncToastBounds = () => {
    if (!getOverlayBoundsFn) return;
    const b = getOverlayBoundsFn();
    if (!b || b.offscreen) {
      toastEl.style.left = '50%';
      toastEl.style.top = '24px';
      toastEl.style.maxWidth = '';
      toastEl.classList.remove('is-compact', 'is-medium');
      return;
    }

    const mode = b.viewMode || (b.width < 960 ? 'default' : 'theater');
    const isCompact = mode === 'default' || b.width < 960;
    const isMedium = !isCompact && mode === 'theater';
    const topOffset = isCompact ? 12 : isMedium ? 16 : 22;

    toastEl.classList.toggle('is-compact', isCompact);
    toastEl.classList.toggle('is-medium', isMedium);
    toastEl.style.left = `${Math.round(b.left + b.width / 2)}px`;
    toastEl.style.top = `${Math.max(10, Math.round(b.top + topOffset))}px`;
    toastEl.style.maxWidth = `${Math.max(160, Math.round(b.width - 28))}px`;
  };

  const showToast = (message, durationMs = null) => {
    const text = String(message || '');
    syncToastBounds();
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
    getOverlayBounds:
      triggerAnchor && typeof triggerAnchor.getOverlayBounds === 'function'
        ? triggerAnchor.getOverlayBounds
        : null,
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
    onToggleSentenceReflow: (nextEnabled) => {
      if (onToggleSentenceReflow) {
        onToggleSentenceReflow(nextEnabled);
      } else {
        settings.update({ sentenceReflow: Boolean(nextEnabled) });
      }
    },
    onRestorePlayerFocus,
  });

  const cachePrompt = new ChunkCachePrompt({ root, onRestorePlayerFocus });
  const reflowPrompt = new SentenceReflowPrompt({ root, onRestorePlayerFocus });

  const onLayoutChange = () => {
    host.ensureAttached();
    trigger.updateTriggerPosition({ force: true });
    overlay.syncContainerBounds?.();
    syncToastBounds();
    overlay.updateSettings(settings.get(), { forceLayout: true });
  };
  let scrollRafId = 0;
  const onScroll = () => {
    if (scrollRafId) return;
    scrollRafId = requestAnimationFrame(() => {
      scrollRafId = 0;
      overlay.syncContainerBounds?.();
      syncToastBounds();
    });
  };
  window.addEventListener('resize', onLayoutChange, { passive: true });
  if (getOverlayBoundsFn) {
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  }
  document.addEventListener('fullscreenchange', onLayoutChange);
  document.addEventListener('webkitfullscreenchange', onLayoutChange);

  const alignTimer = setInterval(() => {
    if (latestSyncPayload && latestSyncPayload.playbackActive) {
      trigger.updateTriggerPosition();
      overlay.syncContainerBounds?.();
      syncToastBounds();
    }
  }, 200);

  return {
    sync(payload) {
      latestSyncPayload = payload;
      const enabled = payload.settings ? payload.settings.enabled !== false : true;
      const chunkEnabled = Boolean(payload.settings && payload.settings.chunkEnabled);
      const sentenceReflow = Boolean(payload.settings && payload.settings.sentenceReflow);
      host.setVisible(payload.playbackActive);
      root.classList.toggle('is-disabled', !enabled);

      if ((!payload.playbackActive || !enabled) && overlay.getDragMode()) {
        overlay.setDragMode(null);
      }
      if (!enabled || !chunkEnabled) {
        cachePrompt.dismiss();
        reflowPrompt.dismiss();
      }

      if (payload.playbackActive && enabled) {
        trigger.setVisible?.(true);
        trigger.updateTriggerPosition();
        overlay.syncContainerBounds?.();
        syncToastBounds();
      } else {
        trigger.setVisible?.(false);
      }
      trigger.setChunkEnabled(chunkEnabled);
      trigger.setSentenceReflow?.(sentenceReflow);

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
      if (overlay.needsBoundsSync?.()) {
        overlay.syncContainerBounds?.();
      }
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

    showSentenceReflowPrompt(options = {}) {
      host.ensureAttached();
      host.setVisible(true);
      overlay.dismissHover({ resume: false });
      return reflowPrompt.show(options);
    },

    dismissSentenceReflowPrompt() {
      reflowPrompt.dismiss();
    },

    isSentenceReflowPromptOpen() {
      return reflowPrompt.isOpen();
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
      reflowPrompt.destroy();
      trigger.destroy();
      if (scrollRafId) cancelAnimationFrame(scrollRafId);
      window.removeEventListener('resize', onLayoutChange);
      if (triggerAnchor && typeof triggerAnchor.getOverlayBounds === 'function') {
        window.removeEventListener('scroll', onScroll, { capture: true });
      }
      document.removeEventListener('fullscreenchange', onLayoutChange);
      document.removeEventListener('webkitfullscreenchange', onLayoutChange);
      host.destroy();
    },
  };
}
