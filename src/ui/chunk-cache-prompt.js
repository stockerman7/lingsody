// Shadow DOM mini confirmation modal shown once per tab session when rewatching
// an episode that already has cached AI chunks. Pure DOM (Trusted Types safe).

import { t } from '../core/i18n.js';

const ISOLATED_EVENTS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'wheel', 'contextmenu'];

function createSparkleIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'dlp-cache-prompt-icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M8 1.2 9.55 5.45 13.8 7 9.55 8.55 8 12.8 6.45 8.55 2.2 7 6.45 5.45 8 1.2Zm4.4 9.1.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9Z'
  );
  svg.appendChild(path);
  return svg;
}

export class ChunkCachePrompt {
  constructor({ root, onRestorePlayerFocus = null }) {
    this._root = root;
    this._onRestorePlayerFocus = onRestorePlayerFocus;
    this._resolver = null;
    this._keyHandler = null;

    this._backdrop = document.createElement('div');
    this._backdrop.className = 'dlp-cache-prompt-backdrop';
    this._backdrop.setAttribute('role', 'dialog');
    this._backdrop.setAttribute('aria-modal', 'true');

    const card = document.createElement('div');
    card.className = 'dlp-cache-prompt-card';

    const header = document.createElement('div');
    header.className = 'dlp-cache-prompt-header';
    const title = document.createElement('span');
    title.className = 'dlp-cache-prompt-title';
    title.textContent = t('chunkPromptTitle', undefined, 'Saved Chunk Cache Found');
    header.append(createSparkleIconSvg(), title);

    this._bodyEl = document.createElement('p');
    this._bodyEl.className = 'dlp-cache-prompt-body';

    const actions = document.createElement('div');
    actions.className = 'dlp-cache-prompt-actions';

    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'dlp-cache-prompt-btn is-primary is-full';
    continueBtn.textContent = t('chunkPromptContinue', undefined, 'Continue Chunk Analysis');
    continueBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._finish('continue');
    });

    const subActions = document.createElement('div');
    subActions.className = 'dlp-cache-prompt-sub-actions';

    const useCachedBtn = document.createElement('button');
    useCachedBtn.type = 'button';
    useCachedBtn.className = 'dlp-cache-prompt-btn';
    useCachedBtn.textContent = t('chunkPromptCacheOnly', undefined, 'Use Existing Chunks');
    useCachedBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._finish('cacheOnly');
    });

    const reanalyzeBtn = document.createElement('button');
    reanalyzeBtn.type = 'button';
    reanalyzeBtn.className = 'dlp-cache-prompt-btn';
    reanalyzeBtn.textContent = t('chunkPromptReanalyze', undefined, 'Re-analyze Chunks');
    reanalyzeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._finish('reanalyze');
    });

    subActions.append(useCachedBtn, reanalyzeBtn);
    actions.append(continueBtn, subActions);

    const checkRow = document.createElement('label');
    checkRow.className = 'dlp-cache-prompt-check';
    this._dontAskCheckbox = document.createElement('input');
    this._dontAskCheckbox.type = 'checkbox';
    this._dontAskCheckbox.className = 'dlp-cache-prompt-checkbox';
    const checkText = document.createElement('span');
    checkText.textContent = t(
      'chunkPromptDontAsk',
      undefined,
      "Don't ask again — always reuse saved chunks"
    );
    checkRow.append(this._dontAskCheckbox, checkText);

    const hintEl = document.createElement('p');
    hintEl.className = 'dlp-cache-prompt-hint';
    hintEl.textContent = t(
      'chunkPromptHint',
      undefined,
      'You can also re-analyze or switch models anytime in API > AI Chunk.'
    );

    card.append(header, this._bodyEl, actions, checkRow, hintEl);
    this._backdrop.appendChild(card);

    for (const ev of ISOLATED_EVENTS) {
      this._backdrop.addEventListener(ev, (e) => {
        e.stopPropagation();
      });
    }

    this._root.appendChild(this._backdrop);
  }

  isOpen() {
    return this._backdrop.classList.contains('is-visible');
  }

  show({ cachedCount = 0, totalCount = 0 } = {}) {
    if (this._resolver) {
      this._finish('dismissed');
    }

    const safeTotal = Math.max(Number(cachedCount) || 0, Number(totalCount) || 0);
    this._dontAskCheckbox.checked = false;
    this._bodyEl.textContent = t(
      'chunkPromptBody',
      [String(cachedCount), String(safeTotal)],
      'Found cached AI chunks for this episode ($1 / $2). How would you like to proceed?'
    );
    this._backdrop.classList.add('is-visible');

    this._keyHandler = (e) => {
      if (!this.isOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this._finish('cacheOnly');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this._finish('continue');
      }
    };
    window.addEventListener('keydown', this._keyHandler, true);

    return new Promise((resolve) => {
      this._resolver = resolve;
    });
  }

  dismiss() {
    if (!this._resolver && !this.isOpen()) return;
    this._finish('dismissed');
  }

  _finish(action) {
    const dontAskAgain = Boolean(this._dontAskCheckbox.checked);
    // Blur focused control inside Shadow DOM before hiding so Space/Enter never re-triggers modal buttons
    try {
      const rootNode = this._root && typeof this._root.getRootNode === 'function'
        ? this._root.getRootNode()
        : null;
      if (rootNode && rootNode.activeElement && typeof rootNode.activeElement.blur === 'function') {
        rootNode.activeElement.blur();
      }
      for (const btn of this._backdrop.querySelectorAll('button, input')) {
        if (typeof btn.blur === 'function') btn.blur();
      }
    } catch {
      // Ignore
    }
    this._backdrop.classList.remove('is-visible');
    if (this._keyHandler) {
      window.removeEventListener('keydown', this._keyHandler, true);
      this._keyHandler = null;
    }
    const resolve = this._resolver;
    this._resolver = null;
    if (this._onRestorePlayerFocus) {
      this._onRestorePlayerFocus();
    }
    if (resolve) {
      resolve({ action, dontAskAgain });
    }
  }

  destroy() {
    this.dismiss();
    this._backdrop.remove();
  }
}

/**
 * Shadow DOM mini confirmation modal shown on YouTube auto-captions ([Auto]) when
 * turning on AI Chunk freshly while Sentence Reflow is OFF, asking whether to enable
 * Sentence Reflow first so chunks are analyzed and cached in natural sentence units.
 */
export class SentenceReflowPrompt {
  constructor({ root, onRestorePlayerFocus = null }) {
    this._root = root;
    this._onRestorePlayerFocus = onRestorePlayerFocus;
    this._resolver = null;
    this._keyHandler = null;

    this._backdrop = document.createElement('div');
    this._backdrop.className = 'dlp-cache-prompt-backdrop';
    this._backdrop.setAttribute('role', 'dialog');
    this._backdrop.setAttribute('aria-modal', 'true');

    const card = document.createElement('div');
    card.className = 'dlp-cache-prompt-card';

    const header = document.createElement('div');
    header.className = 'dlp-cache-prompt-header';
    const title = document.createElement('span');
    title.className = 'dlp-cache-prompt-title';
    title.textContent = t(
      'reflowPromptTitle',
      undefined,
      'Enable Sentence Reflow with AI Chunks?'
    );
    header.append(createSparkleIconSvg(), title);

    this._bodyEl = document.createElement('p');
    this._bodyEl.className = 'dlp-cache-prompt-body';
    this._bodyEl.textContent = t(
      'reflowPromptBody',
      undefined,
      'YouTube auto-captions ([Auto]) split lines mid-sentence. Turning on Sentence Reflow first analyzes and saves AI chunks in natural sentence units.'
    );

    const actions = document.createElement('div');
    actions.className = 'dlp-cache-prompt-actions';

    const enableBtn = document.createElement('button');
    enableBtn.type = 'button';
    enableBtn.className = 'dlp-cache-prompt-btn is-primary is-full';
    enableBtn.textContent = t(
      'reflowPromptEnable',
      undefined,
      'Enable Sentence Reflow & Start'
    );
    enableBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._finish('enableReflow');
    });

    const keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.className = 'dlp-cache-prompt-btn is-full';
    keepBtn.textContent = t(
      'reflowPromptKeepOriginal',
      undefined,
      'Keep Original Captions'
    );
    keepBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._finish('keepOriginal');
    });

    actions.append(enableBtn, keepBtn);

    const checkRow = document.createElement('label');
    checkRow.className = 'dlp-cache-prompt-check';
    this._dontAskCheckbox = document.createElement('input');
    this._dontAskCheckbox.type = 'checkbox';
    this._dontAskCheckbox.className = 'dlp-cache-prompt-checkbox';
    const checkText = document.createElement('span');
    checkText.textContent = t(
      'reflowPromptDontAsk',
      undefined,
      "Don't ask again — start directly with current mode"
    );
    checkRow.append(this._dontAskCheckbox, checkText);

    const hintEl = document.createElement('p');
    hintEl.className = 'dlp-cache-prompt-hint';
    hintEl.textContent = t(
      'reflowPromptHint',
      undefined,
      'You can toggle anytime via the control bar icon, Style > Primary, or shortcut S.'
    );

    card.append(header, this._bodyEl, actions, checkRow, hintEl);
    this._backdrop.appendChild(card);

    for (const ev of ISOLATED_EVENTS) {
      this._backdrop.addEventListener(ev, (e) => {
        e.stopPropagation();
      });
    }

    this._root.appendChild(this._backdrop);
  }

  isOpen() {
    return this._backdrop.classList.contains('is-visible');
  }

  show() {
    if (this._resolver) {
      this._finish('dismissed');
    }

    this._dontAskCheckbox.checked = false;
    this._backdrop.classList.add('is-visible');

    this._keyHandler = (e) => {
      if (!this.isOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this._finish('cancel');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this._finish('enableReflow');
      }
    };
    window.addEventListener('keydown', this._keyHandler, true);

    return new Promise((resolve) => {
      this._resolver = resolve;
    });
  }

  dismiss() {
    if (!this._resolver && !this.isOpen()) return;
    this._finish('dismissed');
  }

  _finish(action) {
    const dontAskAgain = Boolean(this._dontAskCheckbox.checked);
    try {
      const rootNode =
        this._root && typeof this._root.getRootNode === 'function'
          ? this._root.getRootNode()
          : null;
      if (rootNode && rootNode.activeElement && typeof rootNode.activeElement.blur === 'function') {
        rootNode.activeElement.blur();
      }
      for (const btn of this._backdrop.querySelectorAll('button, input')) {
        if (typeof btn.blur === 'function') btn.blur();
      }
    } catch {
      // Ignore
    }
    this._backdrop.classList.remove('is-visible');
    if (this._keyHandler) {
      window.removeEventListener('keydown', this._keyHandler, true);
      this._keyHandler = null;
    }
    const resolve = this._resolver;
    this._resolver = null;
    if (this._onRestorePlayerFocus) {
      this._onRestorePlayerFocus();
    }
    if (resolve) {
      resolve({ action, dontAskAgain });
    }
  }

  destroy() {
    this.dismiss();
    this._backdrop.remove();
  }
}
