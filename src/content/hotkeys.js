// IME-independent (event.code) hotkey manager with strict selective interception.
// Captures only enabled user-configured shortcuts while leaving native OTT player keys untouched.

import { HOTKEY_ACTIONS } from '../storage/settings.js';

export const NON_REPEATABLE_ACTIONS = new Set([
  'toggleBookmark',
  'toggleBookmarkFilter',
  'toggleChunk',
  'toggleRhythm',
  'togglePrimaryHide',
  'toggleSecondaryHide',
  'syncReset',
]);

export const REPEAT_THROTTLE_MS = 220;

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditableElement(el) {
  if (!el || typeof el !== 'object') return false;
  if (el.tagName && EDITABLE_TAGS.has(String(el.tagName).toUpperCase())) {
    return true;
  }
  if (el.isContentEditable) return true;
  return false;
}

export function isEditableEvent(event) {
  if (!event) return false;
  if (isEditableElement(event.target)) return true;
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    for (const node of path) {
      if (isEditableElement(node)) return true;
    }
  }
  return false;
}

export class HotkeyManager {
  /**
   * @param {object} options
   * @param {() => object} options.getHotkeys Returns map of action -> { code, enabled }
   * @param {() => boolean} options.isActive Returns whether playback hotkey handling should run
   * @param {(action: string) => void} options.onAction Callback invoked with matched action name
   * @param {() => number} [options.now] Optional clock injection for deterministic unit tests
   */
  constructor({ getHotkeys, getExtraHotkeys = null, isActive, onAction, now }) {
    this._getHotkeys = getHotkeys;
    this._getExtraHotkeys = typeof getExtraHotkeys === 'function' ? getExtraHotkeys : null;
    this._isActive = isActive;
    this._onAction = onAction;
    this._now = typeof now === 'function' ? now : () => Date.now();
    this._recording = false;
    this._boundHandler = this._handleKeyDown.bind(this);
    this._attached = false;
    this._lastActionCode = '';
    this._lastActionAt = 0;
  }

  attach(target = window) {
    if (this._attached) return;
    this._target = target;
    this._target.addEventListener('keydown', this._boundHandler, { capture: true });
    this._attached = true;
  }

  detach() {
    if (!this._attached || !this._target) return;
    this._target.removeEventListener('keydown', this._boundHandler, { capture: true });
    this._attached = false;
  }

  setRecording(active) {
    this._recording = Boolean(active);
  }

  isRecording() {
    return this._recording;
  }

  _handleKeyDown(event) {
    if (this._recording) return;
    if (!this._isActive || !this._isActive()) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (isEditableEvent(event)) return;

    const hotkeys = this._getHotkeys();
    if (!hotkeys) return;

    const code = event.code;
    if (!code) return;

    let matchedAction = null;
    for (const action of HOTKEY_ACTIONS) {
      const entry = hotkeys[action];
      if (entry && entry.enabled && entry.code === code) {
        matchedAction = action;
        break;
      }
    }
    if (!matchedAction && this._getExtraHotkeys) {
      const extra = this._getExtraHotkeys();
      if (extra && typeof extra === 'object') {
        for (const [action, entry] of Object.entries(extra)) {
          if (entry && entry.enabled && entry.code === code) {
            matchedAction = action;
            break;
          }
        }
      }
    }

    // ONLY intercept when matching one of the active user-assigned hotkeys.
    // Never touch Space, ArrowLeft, ArrowRight, F, M, or other native player shortcuts.
    if (!matchedAction) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    const nowMs = this._now();
    if (event.repeat) {
      if (NON_REPEATABLE_ACTIONS.has(matchedAction) || matchedAction === 'toggleSentenceReflow') {
        return;
      }
      if (this._lastActionCode === code && nowMs - this._lastActionAt < REPEAT_THROTTLE_MS) {
        return;
      }
    }

    this._lastActionCode = code;
    this._lastActionAt = nowMs;
    this._onAction(matchedAction);
  }
}
