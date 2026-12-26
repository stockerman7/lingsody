// Zero-dependency Chrome Extension i18n helper with safe fallback for Node unit tests.
// Uses chrome.i18n.getMessage() in browser contexts (auto-switching ko <-> en default).

function applySubstitutions(template, substitutions) {
  let out = String(template ?? '');
  if (substitutions === undefined || substitutions === null) return out;
  const arr = Array.isArray(substitutions) ? substitutions : [substitutions];
  if (arr.length === 0) return out;
  arr.forEach((val, idx) => {
    const strVal = String(val ?? '');
    out = out.split(`$${idx + 1}`).join(strVal);
  });
  // Also support named $PLATFORM$ placeholder in fallback strings when first arg is supplied
  if (out.includes('$PLATFORM$') && arr.length > 0) {
    out = out.split('$PLATFORM$').join(String(arr[0] ?? ''));
  }
  return out;
}

/**
 * Resolve a localized message by key from `_locales/{lang}/messages.json`.
 * Falls back cleanly to `fallback` (or `key`) when running outside Chrome (e.g. unit tests).
 */
export function t(key, substitutions = undefined, fallback = '') {
  const rawSubs =
    substitutions === undefined || substitutions === null
      ? undefined
      : Array.isArray(substitutions)
        ? substitutions.map((v) => String(v ?? ''))
        : [String(substitutions)];
  const subs = rawSubs && rawSubs.length > 0 ? rawSubs : undefined;

  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getMessage === 'function') {
      const msg = chrome.i18n.getMessage(key, subs);
      if (msg) return msg;
    }
  } catch {
    // Ignore runtime errors outside extension context
  }

  return applySubstitutions(fallback || key, subs);
}

/**
 * Return current browser UI language (e.g., 'ko', 'en-US') or 'en' in tests.
 */
export function getUiLanguage() {
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function') {
      return chrome.i18n.getUILanguage() || 'en';
    }
  } catch {
    // Ignore
  }
  return 'en';
}

/**
 * Hydrate declarative data-i18n attributes in an HTML document (e.g., sidepanel.html).
 * Supports: data-i18n, data-i18n-title, data-i18n-aria-label, data-i18n-placeholder.
 */
export function applyDocumentI18n(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;

  try {
    if (root.documentElement) {
      const lang = getUiLanguage();
      root.documentElement.lang = lang.toLowerCase().startsWith('ko') ? 'ko' : 'en';
    }
  } catch {
    // Ignore read-only documentElement in test mocks
  }

  for (const el of root.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    if (!key) continue;
    const msg = t(key, undefined, el.textContent);
    if (msg) el.textContent = msg;
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    const key = el.getAttribute('data-i18n-title');
    if (!key) continue;
    const msg = t(key, undefined, el.title);
    if (msg) el.title = msg;
  }
  for (const el of root.querySelectorAll('[data-i18n-aria-label]')) {
    const key = el.getAttribute('data-i18n-aria-label');
    if (!key) continue;
    const msg = t(key, undefined, el.getAttribute('aria-label') || '');
    if (msg) el.setAttribute('aria-label', msg);
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    const key = el.getAttribute('data-i18n-placeholder');
    if (!key) continue;
    const msg = t(key, undefined, el.getAttribute('placeholder') || '');
    if (msg) el.setAttribute('placeholder', msg);
  }
}

export const localizeDocument = applyDocumentI18n;
