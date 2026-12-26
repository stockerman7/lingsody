// Disney+ floating trigger anchor strategy.
// Locates Disney+'s native minimize button across Shadow DOM trees
// (button.mini-player-enter-icon / toggle-mini-player) and measures its real-time
// effective opacity and bounding box for 0ms-lag visual mirroring.

function queryDeepFirst(root, selector) {
  if (!root || typeof root.querySelector !== 'function') return null;
  const direct = root.querySelector(selector);
  if (direct) return direct;
  const all = root.querySelectorAll('*');
  for (const el of all) {
    if (el.shadowRoot) {
      const found = queryDeepFirst(el.shadowRoot, selector);
      if (found) return found;
    }
  }
  return null;
}

function findMiniPlayerButton(cachedBtn = null) {
  if (cachedBtn && cachedBtn.isConnected) return cachedBtn;
  if (typeof document === 'undefined') return null;
  return (
    queryDeepFirst(document, 'button.mini-player-enter-icon') ||
    queryDeepFirst(document, 'toggle-mini-player')
  );
}

/**
 * Inspect Disney+ native minimize button to measure both its real-time effective opacity
 * (product across Shadow DOM host ancestors) and its bounding rect.
 */
function inspectMiniPlayerAnchor(_playerEl = null, cachedBtn = null) {
  const btn = findMiniPlayerButton(cachedBtn);
  if (!btn || typeof btn.getBoundingClientRect !== 'function' || typeof window === 'undefined') {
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

  let effectiveOpacity = 1;
  let node = btn;
  while (node && node.nodeType === 1) {
    const cs = window.getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden') {
      effectiveOpacity = 0;
      break;
    }
    const op = Number(cs.opacity);
    if (Number.isFinite(op)) {
      effectiveOpacity *= op;
    }
    if (effectiveOpacity <= 0.005) {
      effectiveOpacity = 0;
      break;
    }
    node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
  }

  const visible = effectiveOpacity >= 0.05;
  let rect = null;
  const r = btn.getBoundingClientRect();
  if (
    r.width > 0 &&
    r.height > 0 &&
    r.top >= 12 &&
    r.top <= 160 &&
    r.right >= window.innerWidth * 0.5 &&
    r.right <= window.innerWidth + 2
  ) {
    rect = r;
  }

  return {
    found: true,
    visible,
    opacity: effectiveOpacity,
    rect,
    isSvgRect: false,
    svgSize: null,
    btn,
  };
}

/** @type {import('../contract.js').TriggerAnchorStrategy} */
export const disneyTriggerAnchor = Object.freeze({
  findPlayerRoot() {
    return null;
  },
  inspectAnchor: inspectMiniPlayerAnchor,
  opacityScale: 0.85,
  fixedButtonSize: 36,
  defaultPos: Object.freeze({ top: 76, right: 28 }),
  gapBelowAnchor: 16,
  gapBelowSvg: 16,
  hideWhenPlayerPresentWithoutAnchor: false,
  observePlayerMutations: false,
  showChunkDot: true,
});
