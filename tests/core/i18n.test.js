import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyDocumentI18n, getUiLanguage, t } from '../../src/core/i18n.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

const EN_MESSAGES = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, '_locales/en/messages.json'), 'utf8'));
const KO_MESSAGES = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, '_locales/ko/messages.json'), 'utf8'));

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('_locales/en and _locales/ko have >= 350 keys with strict 1:1 key and placeholder parity', () => {
  const enKeys = Object.keys(EN_MESSAGES).sort();
  const koKeys = Object.keys(KO_MESSAGES).sort();

  assert.ok(enKeys.length >= 350, `Expected >= 350 locale keys, found ${enKeys.length}`);
  assert.deepEqual(enKeys, koKeys, 'en and ko locale keys must match 1:1');

  for (const key of enKeys) {
    const enEntry = EN_MESSAGES[key];
    const koEntry = KO_MESSAGES[key];
    assert.equal(typeof enEntry.message, 'string', `en.${key} missing message string`);
    assert.equal(typeof koEntry.message, 'string', `ko.${key} missing message string`);
    assert.ok(enEntry.message.length > 0, `en.${key} message is empty`);
    assert.ok(koEntry.message.length > 0, `ko.${key} message is empty`);

    const enPh = enEntry.placeholders || {};
    const koPh = koEntry.placeholders || {};
    assert.deepEqual(
      Object.keys(enPh).sort(),
      Object.keys(koPh).sort(),
      `Placeholder keys mismatch for ${key}`
    );
    for (const phName of Object.keys(enPh)) {
      assert.equal(
        enPh[phName].content,
        koPh[phName].content,
        `Placeholder content mismatch for ${key}.${phName}`
      );
    }
  }
});

test('$PLATFORM$ named placeholder is properly declared in both locales and substituted cleanly', () => {
  const platformKeys = [];
  for (const [locale, messages] of [
    ['en', EN_MESSAGES],
    ['ko', KO_MESSAGES],
  ]) {
    for (const [key, entry] of Object.entries(messages)) {
      const usesNamedPlatform = entry.message.includes('$PLATFORM$');
      const declaresPlatform = Boolean(entry.placeholders && entry.placeholders.platform);
      assert.equal(
        usesNamedPlatform,
        declaresPlatform,
        `${locale}.${key}: $PLATFORM$ usage and placeholders.platform declaration must match`
      );
      if (declaresPlatform) {
        assert.equal(
          entry.placeholders.platform.content,
          '$1',
          `${locale}.${key}: placeholders.platform.content must be "$1"`
        );
        if (locale === 'en') platformKeys.push(key);
      }
    }
  }
  assert.ok(platformKeys.length >= 8, `Expected >= 8 $PLATFORM$ keys, found ${platformKeys.length}`);

  // Fallback helper substitutes $PLATFORM$ when chrome.i18n is absent
  assert.equal(t('connChecking', ['Disney+'], 'Checking $PLATFORM$ tab…'), 'Checking Disney+ tab…');
  assert.equal(t('connChecking', 'Netflix', 'Checking $PLATFORM$ tab…'), 'Checking Netflix tab…');
});

test('Chromium MessageBundle guard: zero adjacent raw placeholders matching /\\$\\d+\\$/ in en/ko', () => {
  const violations = [];
  for (const [locale, messages] of [
    ['en', EN_MESSAGES],
    ['ko', KO_MESSAGES],
  ]) {
    for (const [key, entry] of Object.entries(messages)) {
      if (/\$\d+\$/.test(entry.message)) {
        violations.push(`${locale}.${key}: ${entry.message}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Chromium MessageBundle syntax violation: ${violations.join('; ')}`);
});

test('Zero missing t(...) or data-i18n* keys across all of src/ and manifest __MSG_*__ placeholders', () => {
  const srcFiles = walkFiles(path.join(ROOT_DIR, 'src'), ['.js', '.html']);
  const missing = [];

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT_DIR, file);
    for (const m of content.matchAll(/\bt\(\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      const key = m[1];
      if (!EN_MESSAGES[key] || !KO_MESSAGES[key]) {
        missing.push(`${rel}: t('${key}')`);
      }
    }
    for (const m of content.matchAll(/data-i18n(?:-[a-z-]+)?="([A-Za-z0-9_]+)"/g)) {
      const key = m[1];
      if (!EN_MESSAGES[key] || !KO_MESSAGES[key]) {
        missing.push(`${rel}: data-i18n="${key}"`);
      }
    }
  }

  // Also verify manifest.base.json and manifest.json __MSG_*__ keys
  for (const mf of ['manifest.base.json', 'manifest.json']) {
    const full = path.join(ROOT_DIR, mf);
    if (!fs.existsSync(full)) continue;
    const raw = fs.readFileSync(full, 'utf8');
    for (const m of raw.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
      const key = m[1];
      if (!EN_MESSAGES[key] || !KO_MESSAGES[key]) {
        missing.push(`${mf}: __MSG_${key}__`);
      }
    }
  }

  assert.deepEqual(missing, [], `Missing i18n keys: ${missing.join(', ')}`);
});

test('Zero Disney+/Netflix hardcoding outside extDescription and extDescription <= 132 chars in both locales', () => {
  assert.ok(
    EN_MESSAGES.extDescription.message.length <= 132,
    `en.extDescription exceeds 132 chars (${EN_MESSAGES.extDescription.message.length})`
  );
  assert.ok(
    KO_MESSAGES.extDescription.message.length <= 132,
    `ko.extDescription exceeds 132 chars (${KO_MESSAGES.extDescription.message.length})`
  );

  const hardcoded = [];
  for (const [locale, messages] of [
    ['en', EN_MESSAGES],
    ['ko', KO_MESSAGES],
  ]) {
    for (const [key, entry] of Object.entries(messages)) {
      if (key === 'extDescription') continue;
      if (/disney|netflix|디즈니|넷플릭스/i.test(entry.message)) {
        hardcoded.push(`${locale}.${key}: ${entry.message}`);
      }
    }
  }
  assert.deepEqual(hardcoded, [], `Hardcoded OTT brand names found: ${hardcoded.join('; ')}`);
});

test('t(), getUiLanguage(), and applyDocumentI18n() work with mocked chrome.i18n and fallback mode', () => {
  assert.equal(getUiLanguage(), 'en');
  assert.equal(t('demoKey', ['A', 'B'], 'Hello $1 and $2'), 'Hello A and B');

  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    i18n: {
      getUILanguage: () => 'ko-KR',
      getMessage: (key) => (key === 'extName' ? 'Lingsody' : ''),
    },
  };

  try {
    assert.equal(getUiLanguage(), 'ko-KR');
    assert.equal(t('extName', undefined, 'Fallback'), 'Lingsody');

    const elText = {
      attrs: { 'data-i18n': 'extName' },
      textContent: 'old',
      getAttribute(k) {
        return this.attrs[k] ?? null;
      },
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
    };
    const root = {
      documentElement: { lang: 'en' },
      querySelectorAll(sel) {
        return sel === '[data-i18n]' ? [elText] : [];
      },
    };
    applyDocumentI18n(root);
    assert.equal(root.documentElement.lang, 'ko');
    assert.equal(elText.textContent, 'Lingsody');
  } finally {
    globalThis.chrome = prevChrome;
  }
});
