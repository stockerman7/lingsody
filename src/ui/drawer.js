// Platform-neutral top-right 2-button vertical floating trigger stack:
//   1) Settings button (opens Chrome Side Panel)
//   2) AI Chunk toggle button (speech-bubble SVG, Lingsody Emerald Mint active glow)
// Delegates ALL platform DOM discovery, measurement, and sizing rules strictly to
// the injected `triggerAnchor` (TriggerAnchorStrategy from PlatformDescriptor).
// Uses ResizeObserver + optional MutationObserver + 500ms settle + 2-frame lock (0% idle CPU).

import { t } from '../core/i18n.js';

const ISOLATED_EVENTS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'wheel', 'contextmenu'];
const DEFAULT_SVG_SIZE = 32;
const MIN_SVG_SIZE = 26;
const MAX_SVG_SIZE = 38;
const BUTTON_PADDING_PX = 10;
const FALLBACK_IDLE_MS = 3000;
const TRANSITION_WATCH_MS = 700;
const RESIZE_SETTLE_MS = 500;
const STABLE_FRAMES_TO_LOCK = 2;

const DEFAULT_ANCHOR_STRATEGY = Object.freeze({
  findPlayerRoot() {
    return null;
  },
  inspectAnchor() {
    return {
      found: false,
      visible: false,
      opacity: 0,
      rect: null,
      isSvgRect: false,
      svgSize: null,
      btn: null,
    };
  },
  opacityScale: 1.0,
  fixedButtonSize: 36,
  defaultPos: Object.freeze({ top: 76, right: 28 }),
  gapBelowAnchor: 16,
  gapBelowSvg: 16,
  hideWhenPlayerPresentWithoutAnchor: false,
  observePlayerMutations: false,
  showChunkDot: true,
});

function createSettingsIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.15');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const segments = [
    ['3', '6.5', '6.3', '6.5'],
    ['10.7', '6.5', '21', '6.5'],
    ['3', '12', '13.3', '12'],
    ['17.7', '12', '21', '12'],
    ['3', '17.5', '8.3', '17.5'],
    ['12.7', '17.5', '21', '17.5'],
  ];
  for (const [x1, y1, x2, y2] of segments) {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', x1);
    l.setAttribute('y1', y1);
    l.setAttribute('x2', x2);
    l.setAttribute('y2', y2);
    svg.appendChild(l);
  }

  const circles = [
    ['8.5', '6.5', '2.2'],
    ['15.5', '12', '2.2'],
    ['10.5', '17.5', '2.2'],
  ];
  for (const [cx, cy, r] of circles) {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', cx);
    c.setAttribute('cy', cy);
    c.setAttribute('r', r);
    svg.appendChild(c);
  }
  return svg;
}

function createChunkBubbleIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  // Bold, legible rounded-rectangle speech bubble with phrase-chunk highlight bars inside
  const bubble = document.createElementNS(ns, 'path');
  bubble.setAttribute(
    'd',
    'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5v-8Z'
  );

  const line1 = document.createElementNS(ns, 'line');
  line1.setAttribute('x1', '8');
  line1.setAttribute('y1', '8.2');
  line1.setAttribute('x2', '16');
  line1.setAttribute('y2', '8.2');

  const line2 = document.createElementNS(ns, 'line');
  line2.setAttribute('x1', '8');
  line2.setAttribute('y1', '11.8');
  line2.setAttribute('x2', '13');
  line2.setAttribute('y2', '11.8');

  svg.append(bubble, line1, line2);
  return svg;
}

export class FloatingTrigger {
  constructor({
    root,
    triggerAnchor = null,
    onClick,
    onToggleChunk,
    onToggleSentenceReflow = null,
    onRestorePlayerFocus = null,
  }) {
    this._anchor = {
      ...DEFAULT_ANCHOR_STRATEGY,
      ...(triggerAnchor && typeof triggerAnchor === 'object' ? triggerAnchor : {}),
    };
    this._onRestorePlayerFocus = onRestorePlayerFocus;
    this._lastTriggerPos = '';
    this._lockedViewport = '';
    this._candidatePosKey = '';
    this._stableFrames = 0;
    this._settleUntil = Date.now() + RESIZE_SETTLE_MS;
    this._hasFixedSize = Number.isFinite(this._anchor.fixedButtonSize) && this._anchor.fixedButtonSize > 0;
    this._appliedSvgSize = DEFAULT_SVG_SIZE;
    this._cachedPlayer = null;
    this._cachedBtn = null;
    this._playerObserver = null;
    this._playerResizeObserver = null;
    this._docResizeObserver = null;
    this._hovered = false;
    this._chunkEnabled = false;
    this._sentenceReflow = false;
    this._appliedOpacity = -1;
    this._appliedInteractive = false;
    this._lastActivityAt = Date.now();
    this._syncRafId = 0;
    this._destroyed = false;
    this._inlineCtrl = null;
    this._visible = true;

    // Platform-native inline control bar mode (e.g., YouTube .ytp-right-controls)
    if (typeof this._anchor.mountInlineControls === 'function') {
      this._stack = document.createElement('div');
      this._stack.className = 'dlp-floating-stack dlp-trigger-stack';
      this._stack.style.display = 'none';
      this._trigger = document.createElement('button');
      this._chunkBtn = document.createElement('button');
      this._inlineCtrl = this._anchor.mountInlineControls({
        onClick,
        onToggleChunk,
        onToggleSentenceReflow,
        onRestorePlayerFocus,
      });
      return;
    }

    // 2-button vertical stack container
    this._stack = document.createElement('div');
    this._stack.className = 'dlp-floating-stack dlp-trigger-stack';

    this._trigger = document.createElement('button');
    this._trigger.type = 'button';
    this._trigger.className = 'dlp-trigger';
    const openSidePanelLabel = t('drawerOpenSidePanel', undefined, 'Open Lingsody Side Panel');
    this._trigger.title = openSidePanelLabel;
    this._trigger.setAttribute('aria-label', openSidePanelLabel);
    this._svg = createSettingsIconSvg();
    this._trigger.appendChild(this._svg);

    this._chunkBtn = document.createElement('button');
    this._chunkBtn.type = 'button';
    this._chunkBtn.className = 'dlp-trigger dlp-chunk-trigger';
    this._chunkBtn.title = t('drawerChunkOffTitle', undefined, 'AI Chunk Mode OFF (Click to turn on)');
    this._chunkBtn.setAttribute('aria-label', t('drawerChunkToggleAria', undefined, 'Toggle AI Chunk Mode'));
    this._chunkBtn.setAttribute('aria-pressed', 'false');
    this._chunkSvg = createChunkBubbleIconSvg();
    this._chunkBtn.appendChild(this._chunkSvg);

    if (this._anchor.showChunkDot !== false) {
      const chunkDot = document.createElement('span');
      chunkDot.className = 'dlp-chunk-trigger-dot';
      chunkDot.setAttribute('aria-hidden', 'true');
      this._chunkBtn.appendChild(chunkDot);
    }

    if (this._hasFixedSize) {
      const fixedSize = Math.round(this._anchor.fixedButtonSize);
      for (const btn of [this._trigger, this._chunkBtn]) {
        btn.style.width = `${fixedSize}px`;
        btn.style.height = `${fixedSize}px`;
      }
    } else {
      this._applyIconSize(DEFAULT_SVG_SIZE, true);
    }

    this._stack.append(this._trigger, this._chunkBtn);

    for (const ev of ISOLATED_EVENTS) {
      this._stack.addEventListener(ev, (e) => {
        e.stopPropagation();
      });
    }

    this._stack.addEventListener('pointerenter', () => {
      this._hovered = true;
      this._lastActivityAt = Date.now();
      if (this._appliedOpacity > 0.05) {
        this._applyVisualOpacity(1, true);
      }
    });

    this._stack.addEventListener('pointerleave', () => {
      this._hovered = false;
      this._lastActivityAt = Date.now();
      this._syncOnceAndSchedule();
    });

    // Prevent floating buttons from stealing keyboard focus so Space always controls video playback
    const preventFocusSteal = (e) => {
      e.preventDefault();
    };
    this._trigger.addEventListener('mousedown', preventFocusSteal);
    this._chunkBtn.addEventListener('mousedown', preventFocusSteal);

    this._trigger.addEventListener('click', () => {
      this._trigger.blur();
      if (onClick) onClick();
      if (this._onRestorePlayerFocus) this._onRestorePlayerFocus();
    });

    this._chunkBtn.addEventListener('click', () => {
      this._chunkBtn.blur();
      if (onToggleChunk) onToggleChunk(!this._chunkEnabled);
      if (this._onRestorePlayerFocus) this._onRestorePlayerFocus();
    });

    this._onUserActivity = () => {
      this._lastActivityAt = Date.now();
      this._ensureSyncLoop();
    };

    window.addEventListener('pointermove', this._onUserActivity, { passive: true });
    window.addEventListener('pointerdown', this._onUserActivity, { passive: true });
    window.addEventListener('keydown', this._onUserActivity, { passive: true });

    if (typeof ResizeObserver === 'function' && document.documentElement) {
      this._docResizeObserver = new ResizeObserver(() => {
        if (!this._destroyed) {
          this._beginResizeSettle();
          this.updateTriggerPosition();
        }
      });
      this._docResizeObserver.observe(document.documentElement);
    }

    root.appendChild(this._stack);
    this._ensurePlayerObserver();
    this.updateTriggerPosition({ force: true });
  }

  setVisible(visible) {
    this._visible = Boolean(visible);
    if (this._inlineCtrl) {
      this._inlineCtrl.sync({
        visible: this._visible,
        chunkEnabled: this._chunkEnabled,
        sentenceReflow: this._sentenceReflow,
      });
    }
  }

  setChunkEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === this._chunkEnabled) return;
    this._chunkEnabled = next;
    if (this._inlineCtrl) {
      this._inlineCtrl.sync({
        visible: this._visible,
        chunkEnabled: next,
        sentenceReflow: this._sentenceReflow,
      });
      return;
    }
    this._chunkBtn.classList.toggle('is-active', next);
    this._chunkBtn.setAttribute('aria-pressed', String(next));
    this._chunkBtn.title = next
      ? t('drawerChunkOnTitle', undefined, 'AI Chunk Mode ON (Click to turn off)')
      : t('drawerChunkOffTitle', undefined, 'AI Chunk Mode OFF (Click to turn on)');
  }

  setSentenceReflow(enabled) {
    const next = Boolean(enabled);
    if (next === this._sentenceReflow) return;
    this._sentenceReflow = next;
    if (this._inlineCtrl) {
      this._inlineCtrl.sync({
        visible: this._visible,
        chunkEnabled: this._chunkEnabled,
        sentenceReflow: next,
      });
    }
  }

  _beginResizeSettle() {
    this._lockedViewport = '';
    this._candidatePosKey = '';
    this._stableFrames = 0;
    const now = Date.now();
    this._settleUntil = Math.max(this._settleUntil, now + RESIZE_SETTLE_MS);
    this._lastActivityAt = now;
  }

  _ensurePlayerObserver() {
    const playerEl =
      typeof this._anchor.findPlayerRoot === 'function'
        ? this._anchor.findPlayerRoot(this._cachedPlayer)
        : null;
    if (playerEl === this._cachedPlayer) return playerEl;

    if (this._playerObserver) {
      this._playerObserver.disconnect();
      this._playerObserver = null;
    }
    if (this._playerResizeObserver) {
      this._playerResizeObserver.disconnect();
      this._playerResizeObserver = null;
    }

    this._cachedPlayer = playerEl;
    this._cachedBtn = null;

    if (playerEl && this._anchor.observePlayerMutations && typeof MutationObserver === 'function') {
      this._playerObserver = new MutationObserver(() => {
        this._lastActivityAt = Date.now();
        this.updateTriggerPosition();
      });
      this._playerObserver.observe(playerEl, {
        attributes: true,
        attributeFilter: ['class', 'style'],
        childList: true,
        subtree: true,
      });
    }

    if (playerEl && typeof ResizeObserver === 'function') {
      this._playerResizeObserver = new ResizeObserver(() => {
        this._beginResizeSettle();
        this.updateTriggerPosition();
      });
      this._playerResizeObserver.observe(playerEl);
    }
    return playerEl;
  }

  _applyIconSize(svgSize, force = false) {
    if (this._hasFixedSize) return;
    const size = Number.isFinite(svgSize)
      ? Math.max(MIN_SVG_SIZE, Math.min(MAX_SVG_SIZE, Math.round(svgSize)))
      : DEFAULT_SVG_SIZE;
    if (!force && size === this._appliedSvgSize) return;
    this._appliedSvgSize = size;
    const btnSize = size + BUTTON_PADDING_PX;
    for (const svg of [this._svg, this._chunkSvg]) {
      svg.style.width = `${size}px`;
      svg.style.height = `${size}px`;
    }
    for (const btn of [this._trigger, this._chunkBtn]) {
      btn.style.width = `${btnSize}px`;
      btn.style.height = `${btnSize}px`;
    }
  }

  _applyVisualOpacity(opacity, interactive) {
    const clamped = Math.max(0, Math.min(1, Math.round(opacity * 1000) / 1000));
    if (Math.abs(clamped - this._appliedOpacity) >= 0.005) {
      this._appliedOpacity = clamped;
      this._stack.style.opacity = String(clamped);
    }
    const nextInteractive = Boolean(interactive);
    if (nextInteractive !== this._appliedInteractive) {
      this._appliedInteractive = nextInteractive;
      this._stack.style.pointerEvents = nextInteractive ? 'auto' : 'none';
      this._trigger.style.pointerEvents = nextInteractive ? 'auto' : 'none';
      this._chunkBtn.style.pointerEvents = nextInteractive ? 'auto' : 'none';
      this._stack.classList.toggle('is-controls-visible', nextInteractive);
      this._trigger.classList.toggle('is-controls-visible', nextInteractive);
      this._chunkBtn.classList.toggle('is-controls-visible', nextInteractive);
    }
  }

  _ensureSyncLoop() {
    if (this._destroyed || this._syncRafId) return;
    const step = () => {
      this._syncRafId = 0;
      if (this._destroyed) return;
      const keepGoing = this._syncOnce();
      if (keepGoing) {
        this._syncRafId = requestAnimationFrame(step);
      }
    };
    this._syncRafId = requestAnimationFrame(step);
  }

  _syncOnceAndSchedule() {
    if (this._syncOnce()) {
      this._ensureSyncLoop();
    }
  }

  _applyAnchorGeometry(anchor) {
    const vpW = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth;
    const vpH = (document.documentElement && document.documentElement.clientHeight) || window.innerHeight;
    const vpKey = `${vpW}x${vpH}`;
    const now = Date.now();

    if (this._lockedViewport && this._lockedViewport !== vpKey) {
      this._beginResizeSettle();
    }

    if (this._lockedViewport === vpKey && now > this._settleUntil) {
      return false; // locked -> 0% idle CPU
    }

    const rect = anchor && anchor.rect;
    if (!rect) {
      if (!this._lastTriggerPos) {
        const defaultTop = Number(this._anchor.defaultPos?.top) || 76;
        const defaultRight = Number(this._anchor.defaultPos?.right) || 28;
        this._lastTriggerPos = `${defaultTop}:${defaultRight}`;
        this._stack.style.top = `${defaultTop}px`;
        this._stack.style.right = `${defaultRight}px`;
      }
      this._candidatePosKey = '';
      this._stableFrames = 0;
      return now < this._settleUntil;
    }

    if (!this._hasFixedSize && anchor.svgSize) {
      this._applyIconSize(anchor.svgSize);
    }

    const btnSize = this._hasFixedSize
      ? Math.round(this._anchor.fixedButtonSize)
      : this._appliedSvgSize + BUTTON_PADDING_PX;
    const centerX = rect.left + rect.width / 2;
    const gapBelow = anchor.isSvgRect
      ? Number(this._anchor.gapBelowSvg ?? 16)
      : Number(this._anchor.gapBelowAnchor ?? 16);
    const topPx = Math.round(rect.bottom + gapBelow);
    const rightPx = Math.max(8, Math.round(vpW - centerX - btnSize / 2));

    const posKey = `${topPx}:${rightPx}:${btnSize}`;
    if (posKey !== this._lastTriggerPos) {
      this._lastTriggerPos = posKey;
      this._stack.style.top = `${topPx}px`;
      this._stack.style.right = `${rightPx}px`;
    }

    // Lock only after settle window AND 2 consecutive identical frames while controls are settled
    const opacityReady = anchor.opacity >= 0.95 || !anchor.found;
    if (opacityReady && now >= this._settleUntil) {
      if (posKey === this._candidatePosKey) {
        this._stableFrames += 1;
      } else {
        this._candidatePosKey = posKey;
        this._stableFrames = 1;
      }
      if (this._stableFrames >= STABLE_FRAMES_TO_LOCK) {
        this._lockedViewport = vpKey;
        return false;
      }
    } else {
      this._candidatePosKey = '';
      this._stableFrames = 0;
    }

    return true;
  }

  _inspectAnchor(playerEl) {
    if (typeof this._anchor.inspectAnchor !== 'function') {
      return DEFAULT_ANCHOR_STRATEGY.inspectAnchor();
    }
    return this._anchor.inspectAnchor(playerEl, this._cachedBtn) || DEFAULT_ANCHOR_STRATEGY.inspectAnchor();
  }

  _syncOnce(precomputedAnchor = null) {
    const playerEl = this._ensurePlayerObserver();
    const anchor = precomputedAnchor || this._inspectAnchor(playerEl);
    if (anchor.btn) {
      this._cachedBtn = anchor.btn;
    } else if (this._cachedBtn && !this._cachedBtn.isConnected) {
      this._cachedBtn = null;
    }

    const needsGeometrySettle = this._applyAnchorGeometry(anchor);

    if (this._hovered && this._appliedOpacity > 0.05) {
      this._applyVisualOpacity(1, true);
      return true;
    }

    const scale = Number.isFinite(this._anchor.opacityScale) ? this._anchor.opacityScale : 1.0;

    if (anchor.found) {
      const targetOp = anchor.opacity <= 0.005 ? 0 : anchor.opacity * scale;
      this._applyVisualOpacity(targetOp, anchor.opacity >= 0.15);

      const isMidFade = anchor.opacity > 0.005 && anchor.opacity < 0.995;
      const recentlyActive = Date.now() - this._lastActivityAt < TRANSITION_WATCH_MS;
      return needsGeometrySettle || isMidFade || recentlyActive;
    }

    if (playerEl && this._anchor.hideWhenPlayerPresentWithoutAnchor) {
      this._applyVisualOpacity(0, false);
      return needsGeometrySettle || Date.now() - this._lastActivityAt < TRANSITION_WATCH_MS;
    }

    const recentlyMoved = Date.now() - this._lastActivityAt < FALLBACK_IDLE_MS;
    this._applyVisualOpacity(recentlyMoved ? scale : 0, recentlyMoved);
    return needsGeometrySettle || recentlyMoved;
  }

  updateTriggerPosition({ force = false } = {}) {
    if (this._inlineCtrl) {
      this._inlineCtrl.sync({
        visible: this._visible,
        chunkEnabled: this._chunkEnabled,
        sentenceReflow: this._sentenceReflow,
      });
      return;
    }
    if (force) {
      this._cachedBtn = null;
      this._beginResizeSettle();
    }
    const playerEl = this._ensurePlayerObserver();
    const anchor = this._inspectAnchor(playerEl);
    if (anchor.btn) {
      this._cachedBtn = anchor.btn;
    } else if (this._cachedBtn && !this._cachedBtn.isConnected) {
      this._cachedBtn = null;
    }

    if (this._syncOnce(anchor)) {
      this._ensureSyncLoop();
    }
  }

  destroy() {
    this._destroyed = true;
    if (this._inlineCtrl) {
      this._inlineCtrl.destroy();
      this._inlineCtrl = null;
      return;
    }
    if (this._playerObserver) {
      this._playerObserver.disconnect();
      this._playerObserver = null;
    }
    if (this._playerResizeObserver) {
      this._playerResizeObserver.disconnect();
      this._playerResizeObserver = null;
    }
    if (this._docResizeObserver) {
      this._docResizeObserver.disconnect();
      this._docResizeObserver = null;
    }
    if (this._syncRafId) {
      cancelAnimationFrame(this._syncRafId);
      this._syncRafId = 0;
    }
    window.removeEventListener('pointermove', this._onUserActivity);
    window.removeEventListener('pointerdown', this._onUserActivity);
    window.removeEventListener('keydown', this._onUserActivity);
  }
}
