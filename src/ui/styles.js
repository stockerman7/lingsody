// Scoped Shadow DOM stylesheet — Lingsody Dark Charcoal + Emerald Mint theme.
// Contains only active in-page Shadow DOM styles (floating triggers, subtitle overlay,
// prosody rhythm visualization, chunk hover popup, rewatch cache modal, and toast).

export function getStyles() {
  return `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483640;
      pointer-events: none;
      color-scheme: dark;
      font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
      --bg-base: #111315;
      --bg-surface: #181b1f;
      --bg-elevated: #20242b;
      --bg-hover: #262b33;
      --popup-bg: rgba(17, 20, 24, 0.96);
      --border: #2a2f36;
      --border-strong: #373e47;
      --accent-rgb: 16, 185, 129;
      --accent-bright-rgb: 52, 211, 153;
      --accent: #10b981;
      --accent-bright: #34d399;
      --accent-soft: rgba(var(--accent-rgb), 0.14);
      --accent-border: rgba(var(--accent-bright-rgb), 0.45);
      --text-primary: #f3f4f6;
      --text-secondary: #9ca3af;
      --text-muted: #6b7280;
      --danger: #f87171;
      --danger-soft: rgba(248, 113, 113, 0.14);
      --warn: #fbbf24;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .dlp-root {
      position: fixed;
      inset: 0;
      pointer-events: none;
      display: none;
    }

    .dlp-root.is-visible {
      display: block;
    }

    .dlp-root.is-disabled .dlp-floating-stack,
    .dlp-root.is-disabled .dlp-trigger-stack,
    .dlp-root.is-disabled .dlp-trigger,
    .dlp-root.is-disabled .dlp-overlay-container,
    .dlp-root.is-disabled .dlp-chunk-popup {
      display: none !important;
    }

    /* ============ Top-right Minimal Floating Button Stack (Settings + AI Chunk) ============ */
    .dlp-floating-stack,
    .dlp-trigger-stack {
      position: fixed;
      top: 76px;
      right: 28px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      pointer-events: none;
      opacity: 0;
      z-index: 30;
    }

    .dlp-trigger {
      position: relative;
      width: 36px;
      height: 36px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: #f0f3f5;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      pointer-events: inherit;
      filter: drop-shadow(0 1px 4px rgba(0, 0, 0, 0.7));
      transition: transform 160ms ease, color 160ms ease, filter 160ms ease;
      padding: 0;
    }

    .dlp-floating-stack.is-controls-visible .dlp-trigger:hover,
    .dlp-trigger-stack.is-controls-visible .dlp-trigger:hover,
    .dlp-trigger.is-controls-visible:hover,
    .dlp-trigger:focus-visible,
    .dlp-trigger.is-open {
      transform: scale(1.08);
      outline: none;
    }

    .dlp-trigger.is-open,
    .dlp-chunk-trigger.is-active {
      color: var(--accent-bright);
      filter: drop-shadow(0 1px 6px rgba(var(--accent-bright-rgb), 0.58));
    }

    .dlp-chunk-trigger-dot {
      position: absolute;
      top: 3px;
      right: 3px;
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--accent-bright);
      box-shadow: 0 0 8px rgba(var(--accent-bright-rgb), 0.95);
      opacity: 0;
      transform: scale(0.5);
      transition: opacity 150ms ease, transform 150ms ease;
      pointer-events: none;
    }

    .dlp-chunk-trigger.is-active .dlp-chunk-trigger-dot {
      opacity: 1;
      transform: scale(1);
    }

    .dlp-trigger svg {
      width: 22px;
      height: 22px;
      display: block;
    }

    /* ============ Transient Sync / Status Toast ============ */
    .dlp-toast {
      position: fixed;
      top: 24px;
      left: 50%;
      transform: translateX(-50%) translateY(-6px);
      background: rgba(17, 19, 21, 0.9);
      border: 1px solid var(--accent-border);
      color: var(--accent-bright);
      font-size: 12.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      padding: 6px 14px;
      border-radius: 8px;
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
      pointer-events: none;
      opacity: 0;
      transition: opacity 150ms ease, transform 150ms ease;
      z-index: 35;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .dlp-toast.is-compact {
      font-size: 11px;
      padding: 4px 10px;
      border-radius: 7px;
    }

    .dlp-toast.is-medium {
      font-size: 11.5px;
      padding: 5px 12px;
      border-radius: 8px;
    }

    .dlp-toast.is-visible {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }

    /* ============ Custom Dual Subtitle Overlay ============ */
    .dlp-overlay-container {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 10;
      overflow: hidden;
    }

    .dlp-sub-layer {
      position: absolute;
      left: 50%;
      transform: translateX(-50%);
      width: max-content;
      max-width: 90%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      pointer-events: none;
      transition: opacity 100ms ease;
      user-select: none;
    }

    .dlp-sub-layer.is-hidden {
      display: none;
    }

    /* Draw drag box via ::before pseudo-element so entering/exiting drag mode adds ZERO padding/border layout shift */
    .dlp-sub-layer.is-draggable {
      pointer-events: auto;
      cursor: ns-resize;
      z-index: 25;
      touch-action: none;
    }

    .dlp-sub-layer.is-draggable::before {
      content: "";
      position: absolute;
      inset: -1px -12px 1px -12px;
      border-radius: 10px;
      border: 1.5px dashed var(--accent-bright);
      background: rgba(17, 19, 21, 0.65);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      z-index: -1;
      pointer-events: auto;
    }

    .dlp-drag-badge {
      display: none;
      position: absolute;
      bottom: calc(100% + 7px);
      left: 50%;
      transform: translateX(-50%);
      font-size: 11px;
      font-weight: 600;
      color: var(--accent-bright);
      background: rgba(17, 19, 21, 0.92);
      border: 1px solid var(--accent-border);
      padding: 2px 8px;
      border-radius: 999px;
      letter-spacing: 0.02em;
      white-space: nowrap;
      pointer-events: none;
    }

    .dlp-sub-layer.is-draggable .dlp-drag-badge {
      display: inline-block;
    }

    .dlp-sub-box,
    .dlp-sub-text {
      line-height: 1.38;
      border-radius: 6px;
      transition: background-color 120ms ease;
      word-break: keep-all;
      overflow-wrap: anywhere;
    }

    .dlp-sub-box.is-single,
    .dlp-sub-text.is-single {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }

    .dlp-sub-box.is-multi,
    .dlp-sub-text.is-multi {
      white-space: pre-wrap;
      max-width: 100%;
    }

    /* ============ Primary Subtitle Replay Hitbox & Chunk Hover Cushion ============ */
    .dlp-sub-layer.is-replay-clickable,
    .dlp-sub-layer.is-chunk-interactive,
    .dlp-sub-layer.is-rhythm-clickable {
      pointer-events: auto;
      cursor: pointer;
      z-index: 20;
    }

    .dlp-sub-layer.is-replay-clickable .dlp-sub-box,
    .dlp-sub-layer.is-replay-clickable .dlp-sub-text,
    .dlp-sub-layer.is-chunk-interactive .dlp-sub-box,
    .dlp-sub-layer.is-chunk-interactive .dlp-sub-text,
    .dlp-sub-layer.is-rhythm-clickable .dlp-sub-box,
    .dlp-sub-layer.is-rhythm-clickable .dlp-sub-text {
      pointer-events: auto;
      cursor: pointer;
    }

    /* Invisible expanded hover cushion around primary subtitle (zero layout/overlap shift) */
    .dlp-sub-layer.is-chunk-interactive::after {
      content: "";
      position: absolute;
      inset: -20px -36px;
      z-index: -1;
      pointer-events: auto;
      background: transparent;
    }

    .dlp-tok {
      display: inline;
      border-radius: 3px;
      padding: 0;
      transition: background-color 110ms ease, text-decoration-color 110ms ease, color 110ms ease;
    }

    .dlp-tok.is-chunk-member {
      text-decoration: underline;
      text-decoration-style: dotted;
      text-decoration-color: rgba(var(--accent-bright-rgb), 0.78);
      text-underline-offset: 4px;
      text-decoration-thickness: 2.2px;
    }

    .dlp-tok.is-hover-active,
    .dlp-tok.is-word-hover {
      background: rgba(var(--accent-rgb), 0.28);
      border-radius: 4px;
      text-decoration: underline;
      text-decoration-style: solid;
      text-decoration-color: var(--accent-bright);
      text-underline-offset: 4px;
      text-decoration-thickness: 2.4px;
      color: #ffffff;
    }

    .dlp-tok.is-hover-active.is-chunk-join-left,
    .dlp-tok.is-word-hover.is-chunk-join-left {
      border-top-left-radius: 0;
      border-bottom-left-radius: 0;
    }

    .dlp-tok.is-hover-active.is-chunk-join-right,
    .dlp-tok.is-word-hover.is-chunk-join-right {
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }

    .dlp-sub-noise {
      opacity: 0.85;
    }

    /* ============ Rhythm & Prosody Visualization (Zero-Reflow Transform Only) ============ */
    /* Lightweight inline-block word span (no permanent will-change or ::before layer bloat) */
    .dlp-tok.is-rhythm-word {
      display: inline-block;
      line-height: normal;
      transform-origin: center 65%;
      border-radius: 4px;
      transition:
        background-color var(--dlp-rhythm-transition-ms, 95ms) ease-out,
        opacity var(--dlp-rhythm-transition-ms, 95ms) ease-out,
        transform var(--dlp-rhythm-transition-ms, 95ms) cubic-bezier(0.22, 1, 0.36, 1),
        color var(--dlp-rhythm-transition-ms, 95ms) ease;
    }

    .dlp-sub-layer.is-rhythm-active .dlp-tok.is-rhythm-word.is-stress-unstressed:not(.is-hover-active):not(.is-word-hover) {
      opacity: var(--dlp-rhythm-unstressed-opacity, 0.62);
    }

    /* Borderless Emerald Mint highlight matching chunk hover (minus the solid underline) */
    .dlp-sub-layer.is-rhythm-active .dlp-tok.is-rhythm-word.is-stress-primary.is-active-beat:not(.is-hover-active):not(.is-word-hover) {
      background-color: rgba(var(--accent-rgb), var(--dlp-rhythm-box-alpha, 0.26));
    }

    .dlp-sub-layer.is-rhythm-active .dlp-tok.is-rhythm-word.is-stress-secondary.is-active-beat:not(.is-hover-active):not(.is-word-hover) {
      background-color: rgba(var(--accent-rgb), var(--dlp-rhythm-box-alpha-secondary, 0.16));
    }

    /* Micro-pulse: strictly GPU transform: scale() on the single active word — zero reflow */
    .dlp-sub-layer.is-rhythm-active.is-rhythm-pulse:not(.is-rhythm-hover-paused) .dlp-tok.is-rhythm-word.is-stress-primary.is-active-beat:not(.is-hover-active):not(.is-word-hover) {
      transform: scale(var(--dlp-rhythm-scale, 1.05));
    }

    .dlp-sub-layer.is-rhythm-active.is-rhythm-pulse:not(.is-rhythm-hover-paused) .dlp-tok.is-rhythm-word.is-stress-secondary.is-active-beat:not(.is-hover-active):not(.is-word-hover) {
      transform: scale(var(--dlp-rhythm-scale-secondary, 1.0275));
    }

    /* Pause pulse cleanly and revert to exact inline box while hovering a chunk so multi-word joins have zero notch */
    .dlp-sub-layer.is-rhythm-hover-paused .dlp-tok.is-rhythm-word.is-active-beat {
      transform: none;
    }

    .dlp-tok.is-rhythm-word.is-hover-active,
    .dlp-tok.is-rhythm-word.is-word-hover {
      display: inline;
      transform: none;
    }

    /* ============ Chunk Hover Speech-Bubble Popup ============ */
    .dlp-chunk-popup {
      position: fixed;
      z-index: 45;
      display: none;
      flex-direction: column;
      align-items: stretch;
      pointer-events: auto;
      max-width: min(340px, calc(100vw - 24px));
      min-width: 210px;
      user-select: none;
    }

    .dlp-chunk-popup.is-visible {
      display: flex;
    }

    .dlp-chunk-popup.is-below {
      flex-direction: column-reverse;
    }

    /* Speech-bubble SVG pointer tail fused cleanly to card edge and centered on hovered chunk */
    .dlp-chunk-popup-tail {
      position: absolute;
      left: var(--dlp-caret-x, 50%);
      bottom: 5px;
      width: 18px;
      height: 10px;
      transform: translateX(-50%);
      z-index: 2;
      pointer-events: none;
      filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.45));
    }

    .dlp-chunk-popup-tail svg,
    .dlp-chunk-popup-tail-svg {
      display: block;
      width: 18px;
      height: 10px;
    }

    .dlp-chunk-popup.is-below .dlp-chunk-popup-tail {
      bottom: auto;
      top: 5px;
      transform: translateX(-50%) rotate(180deg);
      filter: drop-shadow(0 -3px 5px rgba(0, 0, 0, 0.35));
    }

    /* 14px transparent Hover Bridge preventing flicker when sliding pointer from subtitle to popup */
    .dlp-chunk-popup-bridge {
      height: 14px;
      width: 100%;
      background: transparent;
      pointer-events: auto;
      flex-shrink: 0;
    }

    .dlp-chunk-popup-card {
      position: relative;
      z-index: 1;
      background: var(--popup-bg);
      border: 1px solid rgba(var(--accent-bright-rgb), 0.5);
      border-radius: 12px;
      padding: 10px 12px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      color: var(--text-primary);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .dlp-chunk-head {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding-bottom: 7px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
    }

    .dlp-chunk-term {
      font-size: 14px;
      font-weight: 700;
      color: var(--accent-bright);
      letter-spacing: -0.01em;
      line-height: 1.3;
    }

    .dlp-chunk-meaning {
      font-size: 12px;
      line-height: 1.4;
      color: #d1d5db;
    }

    .dlp-chunk-meaning.is-muted,
    .dlp-chunk-meaning.is-loading {
      color: var(--text-muted);
      font-style: italic;
    }

    .dlp-chunk-rows {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .dlp-chunk-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 4px 6px;
      border-radius: 7px;
      background: rgba(255, 255, 255, 0.04);
    }

    .dlp-chunk-row.is-primary {
      background: rgba(var(--accent-rgb), 0.12);
    }

    .dlp-chunk-row-term {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }

    .dlp-chunk-row-actions {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .dlp-chunk-action-btn {
      height: 24px;
      padding: 0 7px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(32, 36, 43, 0.9);
      color: #e5e7eb;
      font-size: 11px;
      font-weight: 600;
      font-family: inherit;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      cursor: pointer;
      transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
    }

    .dlp-chunk-action-btn.dlp-chunk-img-btn {
      width: 26px;
      padding: 0;
    }

    .dlp-chunk-action-btn:hover {
      background: rgba(var(--accent-rgb), 0.25);
      border-color: var(--accent-bright);
      color: var(--accent-bright);
    }

    .dlp-chunk-action-btn svg {
      width: 13px;
      height: 13px;
      display: block;
      flex-shrink: 0;
    }

    /* ============ Rewatch Cached Chunk Confirmation Mini-Modal ============ */
    .dlp-cache-prompt-backdrop {
      position: fixed;
      inset: 0;
      z-index: 60;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(11, 13, 16, 0.56);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      pointer-events: none;
    }

    .dlp-cache-prompt-backdrop.is-visible {
      display: flex;
      pointer-events: auto;
    }

    .dlp-cache-prompt-card {
      width: min(350px, calc(100vw - 32px));
      padding: 16px 18px 14px;
      border-radius: 12px;
      background: rgba(24, 27, 31, 0.96);
      border: 1px solid var(--border-strong);
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.62);
      display: flex;
      flex-direction: column;
      gap: 12px;
      color: var(--text-primary);
      font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
    }

    .dlp-cache-prompt-header {
      display: flex;
      align-items: center;
      gap: 7px;
    }

    .dlp-cache-prompt-icon {
      width: 15px;
      height: 15px;
      color: var(--accent-bright);
      flex-shrink: 0;
    }

    .dlp-cache-prompt-title {
      font-size: 13.5px;
      font-weight: 650;
      letter-spacing: -0.01em;
      color: var(--text-primary);
    }

    .dlp-cache-prompt-body {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.55;
      color: var(--text-secondary);
      white-space: pre-line;
      word-break: keep-all;
    }

    .dlp-cache-prompt-actions {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .dlp-cache-prompt-sub-actions {
      display: flex;
      align-items: center;
      gap: 7px;
    }

    .dlp-cache-prompt-btn {
      flex: 1;
      height: 32px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid var(--border-strong);
      background: var(--bg-elevated);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .dlp-cache-prompt-btn.is-full {
      flex: none;
      width: 100%;
    }

    .dlp-cache-prompt-btn:hover {
      background: var(--bg-hover);
      border-color: var(--text-muted);
    }

    .dlp-cache-prompt-btn.is-primary {
      background: var(--accent-soft);
      border-color: var(--accent-border);
      color: var(--accent-bright);
    }

    .dlp-cache-prompt-btn.is-primary:hover {
      background: rgba(var(--accent-rgb), 0.24);
      border-color: var(--accent-bright);
    }

    .dlp-cache-prompt-check {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 11.5px;
      color: var(--text-muted);
      cursor: pointer;
      user-select: none;
      padding-top: 2px;
    }

    .dlp-cache-prompt-check:hover {
      color: var(--text-secondary);
    }

    .dlp-cache-prompt-checkbox {
      width: 13px;
      height: 13px;
      margin: 0;
      accent-color: var(--accent);
      cursor: pointer;
      flex-shrink: 0;
    }

    .dlp-cache-prompt-hint {
      margin: -4px 0 0;
      font-size: 11px;
      line-height: 1.45;
      color: var(--text-muted);
    }
  `;
}
