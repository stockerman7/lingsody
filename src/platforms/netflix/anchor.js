// Netflix floating trigger anchor strategy.
// Locates Netflix's native top-right flag control inside [data-uia="player"]
// with upper-right SVG scoring fallback, :hover/transform guard, and dynamic icon sizing.

const MIN_SVG_SIZE = 26;
const MAX_SVG_SIZE = 38;

function findPlayerRoot(cachedPlayer = null) {
  if (cachedPlayer && cachedPlayer.isConnected) return cachedPlayer;
  if (typeof document === 'undefined') return null;
  return (
    document.querySelector('[data-uia="player"]') ||
    document.querySelector('.watch-video--player-view') ||
    null
  );
}

function findTopRightAnchor(playerEl, cachedBtn = null) {
  if (cachedBtn && cachedBtn.isConnected) return cachedBtn;
  if (typeof document === 'undefined') return null;

  const scope = playerEl || document;
  const direct =
    scope.querySelector('[data-uia="control-flag"]') ||
    scope.querySelector('button[data-uia*="flag"]') ||
    scope.querySelector('.watch-video--flag-container button') ||
    scope.querySelector('.watch-video--flag-container');
  if (direct) return direct;

  if (!playerEl || typeof window === 'undefined') return null;

  const videoCanvas = playerEl.querySelector('[data-uia="video-canvas"]');
  const buttons = playerEl.querySelectorAll('button');
  let best = null;
  let bestScore = -Infinity;

  for (const btn of buttons) {
    if (videoCanvas && videoCanvas.contains(btn)) continue;
    if (!btn.querySelector('svg')) continue;
    const r = btn.getBoundingClientRect();
    if (
      r.width >= 20 &&
      r.width <= 96 &&
      r.height >= 20 &&
      r.height <= 96 &&
      r.top >= 4 &&
      r.top <= 160 &&
      r.right >= window.innerWidth * 0.72 &&
      r.right <= window.innerWidth + 4
    ) {
      const score = r.right - r.top * 2;
      if (score > bestScore) {
        bestScore = score;
        best = btn;
      }
    }
  }

  return best;
}

function measureEffectiveOpacity(node) {
  let effectiveOpacity = 1;
  let cur = node;
  while (cur && cur.nodeType === 1) {
    const cs = window.getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden') {
      return 0;
    }
    const op = Number(cs.opacity);
    if (Number.isFinite(op)) {
      effectiveOpacity *= op;
    }
    if (effectiveOpacity <= 0.005) {
      return 0;
    }
    cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
  }
  return effectiveOpacity;
}

function hasActiveTransform(node, stopEl = null) {
  let cur = node;
  while (cur && cur.nodeType === 1) {
    const tf = window.getComputedStyle(cur).transform;
    if (
      tf &&
      tf !== 'none' &&
      tf !== 'matrix(1, 0, 0, 1, 0, 0)' &&
      tf !== 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)'
    ) {
      return true;
    }
    if (cur === stopEl) break;
    cur = cur.parentElement;
  }
  return false;
}

function inspectControlAnchor(playerEl = null, cachedBtn = null) {
  const btn = findTopRightAnchor(playerEl, cachedBtn);
  if (
    !btn ||
    typeof btn.getBoundingClientRect !== 'function' ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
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

  const effectiveOpacity = measureEffectiveOpacity(btn);
  const visible = effectiveOpacity >= 0.05;
  const isHovered = typeof btn.matches === 'function' && btn.matches(':hover');
  let rect = null;
  let isSvgRect = false;
  let svgSize = null;

  const canMeasure =
    !isHovered && (effectiveOpacity >= 0.99 || !hasActiveTransform(btn, playerEl));

  if (canMeasure) {
    const vpW = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth;
    const btnRect = btn.getBoundingClientRect();
    const svgEl = btn.querySelector('svg');
    const svgRect =
      svgEl && typeof svgEl.getBoundingClientRect === 'function'
        ? svgEl.getBoundingClientRect()
        : null;
    const useSvg = Boolean(svgRect && svgRect.width >= 16 && svgRect.height >= 16);
    const visualRect = useSvg ? svgRect : btnRect;

    if (
      visualRect.width > 0 &&
      visualRect.height > 0 &&
      visualRect.top >= 4 &&
      visualRect.top <= 160 &&
      visualRect.right >= vpW * 0.5 &&
      visualRect.right <= vpW + 4
    ) {
      rect = visualRect;
      isSvgRect = useSvg;
      const maxDim = Math.max(visualRect.width, visualRect.height);
      if (Number.isFinite(maxDim) && maxDim >= 18) {
        svgSize = Math.max(MIN_SVG_SIZE, Math.min(MAX_SVG_SIZE, Math.round(maxDim * 0.88)));
      }
    }
  }

  return {
    found: true,
    visible,
    opacity: effectiveOpacity,
    rect,
    isSvgRect,
    svgSize,
    btn,
  };
}

/** @type {import('../contract.js').TriggerAnchorStrategy} */
export const netflixTriggerAnchor = Object.freeze({
  findPlayerRoot,
  inspectAnchor: inspectControlAnchor,
  opacityScale: 1.0,
  fixedButtonSize: null,
  defaultPos: Object.freeze({ top: 86, right: 26 }),
  gapBelowAnchor: 12,
  gapBelowSvg: 16,
  hideWhenPlayerPresentWithoutAnchor: true,
  observePlayerMutations: true,
  showChunkDot: true,
});
