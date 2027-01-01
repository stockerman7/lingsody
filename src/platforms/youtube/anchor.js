// YouTube player control bar integration & overlay bounds strategy.
// - Mounts native `.ytp-button` Settings & AI Chunk buttons directly inside `.ytp-right-controls`
//   so YouTube's own hover pill background, opacity, radius, and .ytp-big-mode scaling match 1:1.
// - Measures neighboring native YouTube button SVG centers to align icon baseline pixel-for-pixel.
// - Provides `getOverlayBounds()` so Lingsody's subtitle overlay stays pinned inside `#movie_player`
//   across Default, Theater, Fullscreen, and page scroll (never drifting into the description area).

import { t } from '../../core/i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CONTROLS_STYLE_ID = 'lingsody-yt-controls-style';

function findPlayerRoot(cachedPlayer = null) {
  if (cachedPlayer && cachedPlayer.isConnected) return cachedPlayer;
  if (typeof document === 'undefined') return null;
  return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
}

function ensureControlsStyle(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(CONTROLS_STYLE_ID)) return;
  try {
    const style = doc.createElement('style');
    style.id = CONTROLS_STYLE_ID;
    style.textContent = `
      .ytp-right-controls > .dlp-yt-ctrl-btn {
        position: relative !important;
        color: #ffffff !important;
        transition: color 120ms ease !important;
        --dlp-yt-icon-dx: 0px;
        --dlp-yt-icon-dy: 0px;
      }
      .ytp-right-controls > .dlp-yt-ctrl-btn svg {
        position: absolute !important;
        inset: 0 !important;
        margin: auto !important;
        padding: 0 !important;
        box-sizing: border-box !important;
        width: 100% !important;
        height: 100% !important;
        transform: translate(var(--dlp-yt-icon-dx, 0px), var(--dlp-yt-icon-dy, 0px)) !important;
        display: block !important;
        pointer-events: none !important;
      }
      .ytp-right-controls > .dlp-yt-ctrl-btn.is-active {
        color: #ff4e6a !important;
      }
      .ytp-right-controls > .dlp-yt-ctrl-btn.is-active::after {
        content: "" !important;
        position: absolute !important;
        left: calc(50% + var(--dlp-yt-icon-dx, 0px)) !important;
        bottom: 6px !important;
        transform: translateX(-50%) !important;
        width: 22px !important;
        height: 2.5px !important;
        border-radius: 999px !important;
        background: #ff4e6a !important;
        pointer-events: none !important;
      }
      .ytp-big-mode .ytp-right-controls > .dlp-yt-ctrl-btn.is-active::after {
        bottom: 8px !important;
        width: 26px !important;
        height: 3px !important;
      }
      .ytp-right-controls > .dlp-yt-ctrl-btn.is-hidden {
        display: none !important;
      }
    `;
    doc.head.appendChild(style);
  } catch {
    // Ignore DOM errors
  }
}

function createSettingsIcon36() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', 'translate(7 7) scale(0.9167)');
  g.setAttribute('fill', 'none');
  g.setAttribute('stroke', 'currentColor');
  g.setAttribute('stroke-width', '2.05');
  g.setAttribute('stroke-linecap', 'round');
  g.setAttribute('stroke-linejoin', 'round');

  const segments = [
    ['3', '6.5', '6.3', '6.5'],
    ['10.7', '6.5', '21', '6.5'],
    ['3', '12', '13.3', '12'],
    ['17.7', '12', '21', '12'],
    ['3', '17.5', '8.3', '17.5'],
    ['12.7', '17.5', '21', '17.5'],
  ];
  for (const [x1, y1, x2, y2] of segments) {
    const l = document.createElementNS(SVG_NS, 'line');
    l.setAttribute('x1', x1);
    l.setAttribute('y1', y1);
    l.setAttribute('x2', x2);
    l.setAttribute('y2', y2);
    g.appendChild(l);
  }

  const circles = [
    ['8.5', '6.5', '2.2'],
    ['15.5', '12', '2.2'],
    ['10.5', '17.5', '2.2'],
  ];
  for (const [cx, cy, r] of circles) {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', cx);
    c.setAttribute('cy', cy);
    c.setAttribute('r', r);
    g.appendChild(c);
  }

  svg.appendChild(g);
  return svg;
}

function createChunkBubbleIcon36() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const g = document.createElementNS(SVG_NS, 'g');
  // Optically center the speech bubble body onto y=18 in 36px YouTube viewBox
  g.setAttribute('transform', 'translate(7 8.4) scale(0.9167)');
  g.setAttribute('fill', 'none');
  g.setAttribute('stroke', 'currentColor');
  g.setAttribute('stroke-width', '2.0');
  g.setAttribute('stroke-linecap', 'round');
  g.setAttribute('stroke-linejoin', 'round');

  const bubble = document.createElementNS(SVG_NS, 'path');
  bubble.setAttribute(
    'd',
    'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5v-8Z'
  );
  const line1 = document.createElementNS(SVG_NS, 'line');
  line1.setAttribute('x1', '8');
  line1.setAttribute('y1', '8.2');
  line1.setAttribute('x2', '16');
  line1.setAttribute('y2', '8.2');
  const line2 = document.createElementNS(SVG_NS, 'line');
  line2.setAttribute('x1', '8');
  line2.setAttribute('y1', '11.8');
  line2.setAttribute('x2', '13');
  line2.setAttribute('y2', '11.8');

  g.append(bubble, line1, line2);
  svg.appendChild(g);
  return svg;
}

function createSentenceReflowIcon36() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', 'translate(7 7.4) scale(0.9167)');
  g.setAttribute('fill', 'none');
  g.setAttribute('stroke', 'currentColor');
  g.setAttribute('stroke-width', '2.05');
  g.setAttribute('stroke-linecap', 'round');
  g.setAttribute('stroke-linejoin', 'round');

  // Clean paragraph/sentence lines paired with a crisp 4-point polish sparkle
  const lines = [
    ['3.5', '6.2', '20.5', '6.2'],
    ['3.5', '11.6', '17.2', '11.6'],
    ['3.5', '17.0', '11.6', '17.0'],
  ];
  for (const [x1, y1, x2, y2] of lines) {
    const l = document.createElementNS(SVG_NS, 'line');
    l.setAttribute('x1', x1);
    l.setAttribute('y1', y1);
    l.setAttribute('x2', x2);
    l.setAttribute('y2', y2);
    g.appendChild(l);
  }

  const sparkle = document.createElementNS(SVG_NS, 'path');
  sparkle.setAttribute('d', 'M17.8 13.0 18.8 15.8 21.6 16.8 18.8 17.8 17.8 20.6 16.8 17.8 14.0 16.8 16.8 15.8 Z');
  sparkle.setAttribute('fill', 'currentColor');
  sparkle.setAttribute('stroke', 'none');
  g.appendChild(sparkle);

  svg.appendChild(g);
  return svg;
}

function syncNativeIconAlignment(rightControls, buttons) {
  if (!rightControls || !buttons.length) return;
  const selectors = [
    '.ytp-fullscreen-button',
    '.ytp-size-button',
    '.ytp-settings-button',
    '.ytp-subtitles-button',
  ];

  let dx = 0;
  let dy = 0;

  for (const sel of selectors) {
    const refBtn = rightControls.querySelector(sel);
    const refSvg = refBtn && refBtn.querySelector('svg');
    if (!refBtn || !refSvg) continue;

    const btnRect = refBtn.getBoundingClientRect();
    const svgRect = refSvg.getBoundingClientRect();
    if (btnRect.width <= 0 || btnRect.height <= 0 || svgRect.width <= 0 || svgRect.height <= 0) {
      continue;
    }

    const rawDx = svgRect.left + svgRect.width / 2 - (btnRect.left + btnRect.width / 2);
    const rawDy = svgRect.top + svgRect.height / 2 - (btnRect.top + btnRect.height / 2);
    if (Math.abs(rawDx) <= 20 && Math.abs(rawDy) <= 20) {
      dx = Math.round(rawDx * 2) / 2;
      dy = Math.round(rawDy * 2) / 2;
      break;
    }
  }

  for (const btn of buttons) {
    if (!btn) continue;
    btn.style.setProperty('--dlp-yt-icon-dx', `${dx}px`);
    btn.style.setProperty('--dlp-yt-icon-dy', `${dy}px`);
  }
}

function mountInlineControls({
  onClick,
  onToggleChunk,
  onToggleSentenceReflow,
  onRestorePlayerFocus,
} = {}) {
  let settingsBtn = null;
  let chunkBtn = null;
  let reflowBtn = null;
  let visible = true;
  let chunkEnabled = false;
  let sentenceReflow = false;
  let destroyed = false;

  const doc = typeof document !== 'undefined' ? document : null;
  if (doc) ensureControlsStyle(doc);

  const applyButtonState = () => {
    const player = findPlayerRoot();
    const isAd = Boolean(
      player &&
        player.classList &&
        (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))
    );
    const hidden = !visible || isAd;

    if (settingsBtn) {
      settingsBtn.classList.toggle('is-hidden', hidden);
    }
    if (chunkBtn) {
      chunkBtn.classList.toggle('is-hidden', hidden);
      chunkBtn.classList.toggle('is-active', chunkEnabled);
      chunkBtn.setAttribute('aria-pressed', String(chunkEnabled));
      chunkBtn.title = chunkEnabled
        ? t('drawerChunkOnTitle', undefined, 'AI Chunk Mode ON (Click to turn off)')
        : t('drawerChunkOffTitle', undefined, 'AI Chunk Mode OFF (Click to turn on)');
    }
    if (reflowBtn) {
      reflowBtn.classList.toggle('is-hidden', hidden);
      reflowBtn.classList.toggle('is-active', sentenceReflow);
      reflowBtn.setAttribute('aria-pressed', String(sentenceReflow));
      reflowBtn.title = sentenceReflow
        ? t('drawerReflowOnTitle', undefined, 'Sentence Reflow (Auto) ON (Click to turn off)')
        : t('drawerReflowOffTitle', undefined, 'Sentence Reflow (Auto) OFF (Click to turn on)');
    }
  };

  const ensureMounted = () => {
    if (destroyed || !doc) return false;
    ensureControlsStyle(doc);
    const player = findPlayerRoot();
    const rightControls = player && player.querySelector('.ytp-right-controls');
    if (!rightControls) return false;

    if (
      settingsBtn &&
      chunkBtn &&
      reflowBtn &&
      settingsBtn.parentNode === rightControls &&
      chunkBtn.parentNode === rightControls &&
      reflowBtn.parentNode === rightControls
    ) {
      applyButtonState();
      syncNativeIconAlignment(rightControls, [settingsBtn, chunkBtn, reflowBtn]);
      return true;
    }

    // Remove any stale Lingsody control bar buttons before mounting
    rightControls.querySelectorAll('.dlp-yt-ctrl-btn').forEach((n) => n.remove());

    const preventFocusSteal = (e) => {
      e.preventDefault();
    };

    settingsBtn = doc.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'ytp-button dlp-yt-ctrl-btn dlp-yt-settings-btn';
    const openLabel = t('drawerOpenSidePanel', undefined, 'Open Lingsody Side Panel');
    settingsBtn.title = openLabel;
    settingsBtn.setAttribute('aria-label', openLabel);
    settingsBtn.appendChild(createSettingsIcon36());
    settingsBtn.addEventListener('mousedown', preventFocusSteal);
    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      settingsBtn.blur();
      if (onClick) onClick();
      if (onRestorePlayerFocus) onRestorePlayerFocus();
    });

    chunkBtn = doc.createElement('button');
    chunkBtn.type = 'button';
    chunkBtn.className = 'ytp-button dlp-yt-ctrl-btn dlp-yt-chunk-btn';
    chunkBtn.setAttribute('aria-label', t('drawerChunkToggleAria', undefined, 'Toggle AI Chunk Mode'));
    chunkBtn.setAttribute('aria-pressed', String(chunkEnabled));
    chunkBtn.appendChild(createChunkBubbleIcon36());
    chunkBtn.addEventListener('mousedown', preventFocusSteal);
    chunkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      chunkBtn.blur();
      if (onToggleChunk) onToggleChunk(!chunkEnabled);
      if (onRestorePlayerFocus) onRestorePlayerFocus();
    });

    reflowBtn = doc.createElement('button');
    reflowBtn.type = 'button';
    reflowBtn.className = 'ytp-button dlp-yt-ctrl-btn dlp-yt-reflow-btn';
    reflowBtn.setAttribute(
      'aria-label',
      t('drawerReflowToggleAria', undefined, 'Toggle Sentence Reflow (Auto)')
    );
    reflowBtn.setAttribute('aria-pressed', String(sentenceReflow));
    reflowBtn.appendChild(createSentenceReflowIcon36());
    reflowBtn.addEventListener('mousedown', preventFocusSteal);
    reflowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      reflowBtn.blur();
      if (onToggleSentenceReflow) onToggleSentenceReflow(!sentenceReflow);
      if (onRestorePlayerFocus) onRestorePlayerFocus();
    });

    // Insert as direct native `.ytp-button` children at the left edge of `.ytp-right-controls`:
    // [Settings] [AI Chunk] [Sentence Reflow] ... [YouTube CC] ...
    const anchor = rightControls.firstChild;
    rightControls.insertBefore(reflowBtn, anchor);
    rightControls.insertBefore(chunkBtn, reflowBtn);
    rightControls.insertBefore(settingsBtn, chunkBtn);

    applyButtonState();
    syncNativeIconAlignment(rightControls, [settingsBtn, chunkBtn, reflowBtn]);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (!destroyed && settingsBtn && chunkBtn && reflowBtn) {
          syncNativeIconAlignment(rightControls, [settingsBtn, chunkBtn, reflowBtn]);
        }
      });
    }
    return true;
  };

  ensureMounted();

  return {
    sync(next = {}) {
      if (typeof next.visible === 'boolean') visible = next.visible;
      if (typeof next.chunkEnabled === 'boolean') chunkEnabled = next.chunkEnabled;
      if (typeof next.sentenceReflow === 'boolean') sentenceReflow = next.sentenceReflow;
      ensureMounted();
      applyButtonState();
    },
    destroy() {
      destroyed = true;
      if (settingsBtn && settingsBtn.parentNode) settingsBtn.parentNode.removeChild(settingsBtn);
      if (chunkBtn && chunkBtn.parentNode) chunkBtn.parentNode.removeChild(chunkBtn);
      if (reflowBtn && reflowBtn.parentNode) reflowBtn.parentNode.removeChild(reflowBtn);
      settingsBtn = null;
      chunkBtn = null;
      reflowBtn = null;
    },
  };
}

/**
 * Returns the viewport-relative bounding rectangle of YouTube's `#movie_player`
 * so dual subtitles render strictly inside the video frame across Default, Theater,
 * Fullscreen, and page scrolling.
 */
function getOverlayBounds(cachedPlayer = null) {
  const player = findPlayerRoot(cachedPlayer);
  if (!player || typeof player.getBoundingClientRect !== 'function') return null;
  const rect = player.getBoundingClientRect();
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return null;
  if (rect.width < 120 || rect.height < 80) return null;

  const vpW = (typeof window !== 'undefined' && window.innerWidth) || 0;
  const vpH = (typeof window !== 'undefined' && window.innerHeight) || 0;
  const offscreen =
    (vpH > 0 && (rect.bottom <= 0 || rect.top >= vpH)) ||
    (vpW > 0 && (rect.right <= 0 || rect.left >= vpW));

  const doc = typeof document !== 'undefined' ? document : null;
  const isFullscreen = Boolean(
    (doc && (doc.fullscreenElement || doc.webkitFullscreenElement)) ||
      (player.classList && player.classList.contains('ytp-fullscreen'))
  );
  const isTheater = Boolean(
    !isFullscreen &&
      ((doc && typeof doc.querySelector === 'function' && doc.querySelector('ytd-watch-flexy[theater]')) ||
        (vpW > 0 && rect.width >= vpW * 0.85))
  );
  const viewMode = isFullscreen ? 'fullscreen' : isTheater ? 'theater' : 'default';

  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    bottom: rect.bottom,
    right: rect.right,
    offscreen,
    viewMode,
  };
}

function inspectControlAnchor() {
  return {
    found: false,
    visible: false,
    opacity: 0,
    rect: null,
    isSvgRect: false,
    svgSize: null,
    btn: null,
  };
}

/** @type {import('../contract.js').TriggerAnchorStrategy} */
export const youtubeTriggerAnchor = Object.freeze({
  findPlayerRoot,
  inspectAnchor: inspectControlAnchor,
  mountInlineControls,
  getOverlayBounds,
  opacityScale: 1.0,
  fixedButtonSize: 34,
  defaultPos: Object.freeze({ top: 72, right: 20 }),
  gapBelowAnchor: 8,
  gapBelowSvg: 8,
  hideWhenPlayerPresentWithoutAnchor: true,
  observePlayerMutations: true,
  showChunkDot: false,
});
