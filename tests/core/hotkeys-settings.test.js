import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HotkeyManager,
  NON_REPEATABLE_ACTIONS,
  REPEAT_THROTTLE_MS,
  isEditableEvent,
} from '../../src/content/hotkeys.js';
import {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  applyTabScopedModes,
  formatKeyCode,
  isPlatformEnabled,
  sanitizeRhythm,
  sanitizeSettingsV2,
  setPlatformEnabledInV2,
  shouldAutoEnableSentenceReflowForChunk,
  shouldDisableChunkOnSentenceReflowOff,
  shouldResetTabScopedModesForRoute,
} from '../../src/storage/settings.js';
import { attachSidePanelPointerAutoBlur } from '../../src/sidepanel/focus-guard.js';

function createMockEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
    dispatch(type, event) {
      const fn = listeners.get(type);
      if (fn) fn(event);
    },
  };
}

function createKeyEvent(code, extra = {}) {
  let prevented = false;
  let stopped = false;
  return {
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    repeat: false,
    target: { tagName: 'DIV', isContentEditable: false },
    composedPath: () => [],
    preventDefault() {
      prevented = true;
    },
    stopImmediatePropagation() {
      stopped = true;
    },
    get prevented() {
      return prevented;
    },
    get stopped() {
      return stopped;
    },
    ...extra,
  };
}

function createMockChromeStorage(initial = {}) {
  const data = { lp_schema_version: 2, ...initial };
  const changeListeners = new Set();
  return {
    data,
    emitChange(changes, areaName = 'local') {
      for (const fn of changeListeners) fn(changes, areaName);
    },
    local: {
      async get(keys) {
        if (Array.isArray(keys)) {
          const out = {};
          for (const k of keys) out[k] = data[k];
          return out;
        }
        if (typeof keys === 'string') return { [keys]: data[keys] };
        return { ...data };
      },
      async set(obj) {
        Object.assign(data, obj);
      },
    },
    onChanged: {
      addListener(fn) {
        changeListeners.add(fn);
      },
      removeListener(fn) {
        changeListeners.delete(fn);
      },
    },
  };
}

test('DEFAULT_HOTKEYS defines all 16 actions including KeyC (toggleChunk) and KeyN (toggleRhythm)', () => {
  assert.equal(HOTKEY_ACTIONS.length, 16);
  assert.equal(DEFAULT_HOTKEYS.previous.code, 'Comma');
  assert.equal(DEFAULT_HOTKEYS.repeat.code, 'Slash');
  assert.equal(DEFAULT_HOTKEYS.next.code, 'Period');
  assert.equal(DEFAULT_HOTKEYS.toggleBookmark.code, 'KeyB');
  assert.equal(DEFAULT_HOTKEYS.toggleBookmarkFilter.code, 'KeyV');
  assert.equal(DEFAULT_HOTKEYS.toggleChunk.code, 'KeyC');
  assert.equal(DEFAULT_HOTKEYS.toggleRhythm.code, 'KeyN');
  assert.equal(DEFAULT_HOTKEYS.syncReset.code, 'Backslash');

  assert.equal(formatKeyCode('Comma'), ',');
  assert.equal(formatKeyCode('KeyC'), 'C');
  assert.equal(formatKeyCode('Digit5'), '5');
  assert.equal(formatKeyCode('Numpad1'), 'Num 1');
  assert.equal(formatKeyCode(''), '—');
});

test('NON_REPEATABLE_ACTIONS and REPEAT_THROTTLE_MS match exact contract', () => {
  assert.equal(REPEAT_THROTTLE_MS, 220);
  const expected = [
    'toggleBookmark',
    'toggleBookmarkFilter',
    'toggleChunk',
    'toggleRhythm',
    'togglePrimaryHide',
    'toggleSecondaryHide',
    'syncReset',
  ];
  assert.equal(NON_REPEATABLE_ACTIONS.size, expected.length);
  for (const action of expected) {
    assert.equal(NON_REPEATABLE_ACTIONS.has(action), true, `Missing non-repeatable action: ${action}`);
  }
});

test('HotkeyManager selectively intercepts active keys while preserving native player keys and editable fields', () => {
  const target = createMockEventTarget();
  const fired = [];
  let active = true;
  const mgr = new HotkeyManager({
    getHotkeys: () => DEFAULT_HOTKEYS,
    isActive: () => active,
    onAction: (a) => fired.push(a),
  });
  mgr.attach(target);

  // Active hotkey intercepted
  const eChunk = createKeyEvent('KeyC');
  target.dispatch('keydown', eChunk);
  assert.deepEqual(fired, ['toggleChunk']);
  assert.equal(eChunk.prevented, true);
  assert.equal(eChunk.stopped, true);

  // Native OTT keys untouched
  const eSpace = createKeyEvent('Space');
  const eArrow = createKeyEvent('ArrowLeft');
  target.dispatch('keydown', eSpace);
  target.dispatch('keydown', eArrow);
  assert.equal(eSpace.prevented, false);
  assert.equal(eArrow.prevented, false);
  assert.deepEqual(fired, ['toggleChunk']);

  // Modifier combinations ignored
  const eCtrlC = createKeyEvent('KeyC', { ctrlKey: true });
  target.dispatch('keydown', eCtrlC);
  assert.equal(eCtrlC.prevented, false);

  // Editable target via Shadow DOM composedPath ignored
  const eInput = createKeyEvent('KeyN', {
    composedPath: () => [{ tagName: 'INPUT' }, { tagName: 'DIV' }],
  });
  assert.equal(isEditableEvent(eInput), true);
  target.dispatch('keydown', eInput);
  assert.equal(eInput.prevented, false);

  // Recording mode suspends handling
  mgr.setRecording(true);
  assert.equal(mgr.isRecording(), true);
  target.dispatch('keydown', createKeyEvent('KeyN'));
  assert.deepEqual(fired, ['toggleChunk']);
  mgr.setRecording(false);

  // Inactive player suspends handling
  active = false;
  target.dispatch('keydown', createKeyEvent('KeyN'));
  assert.deepEqual(fired, ['toggleChunk']);

  mgr.detach();
});

test('HotkeyManager blocks repeats on NON_REPEATABLE_ACTIONS and throttles repeatable actions at 220ms', () => {
  const target = createMockEventTarget();
  const fired = [];
  let nowMs = 1000;
  const mgr = new HotkeyManager({
    getHotkeys: () => DEFAULT_HOTKEYS,
    isActive: () => true,
    onAction: (a) => fired.push(a),
    now: () => nowMs,
  });
  mgr.attach(target);

  // Non-repeatable toggleChunk fires once; repeat is swallowed (yet prevented so OTT doesn't see it)
  target.dispatch('keydown', createKeyEvent('KeyC', { repeat: false }));
  const repToggle = createKeyEvent('KeyC', { repeat: true });
  target.dispatch('keydown', repToggle);
  assert.equal(repToggle.prevented, true);
  assert.deepEqual(fired, ['toggleChunk']);

  // Repeatable action (`previous`) throttled below 220ms, allowed at >= 220ms
  target.dispatch('keydown', createKeyEvent('Comma', { repeat: false }));
  nowMs += 150;
  target.dispatch('keydown', createKeyEvent('Comma', { repeat: true })); // throttled
  nowMs += 70; // total +220ms
  target.dispatch('keydown', createKeyEvent('Comma', { repeat: true })); // fires
  assert.deepEqual(fired, ['toggleChunk', 'previous', 'previous']);

  mgr.detach();
});

test('SettingsStore v2 isolates per-platform learning state (tracks, aiSync.enabled, chunkEnabled, chunkFilter, rhythm) while sharing global preferences & styles', async () => {
  const prevChrome = globalThis.chrome;
  const mockStorage = createMockChromeStorage();
  globalThis.chrome = { storage: mockStorage };

  try {
    const store = new SettingsStore({ platformId: 'disney' });
    await store.load();

    // Update Disney+ specific overrides + shared style together
    await store.updateTrack(
      'primary',
      { language: 'en|English [CC]|', verticalPos: 14, hidden: true, scale: 1.35, color: '#ffe066' },
      'disney'
    );
    // Update Netflix specific overrides separately
    await store.updateTrack(
      'primary',
      { language: 'en-cc|English [CC]|', verticalPos: 8, hidden: false },
      'netflix'
    );
    await store.updateTrack('secondary', { language: 'ko', verticalPos: 26 }, 'netflix');

    // Update Disney+ enabled & learning state (platform-scoped)
    await store.update({ enabled: false, chunkEnabled: true });
    await store.updateRhythm({ enabled: true, mode: 'always', pulseScale: 1.07, timingOffset: -0.15 });
    await store.updateChunkFilter({ preset: 'minimal' });
    await store.updateAiSync({ enabled: true, apiKey: 'AIza-test-key' });
    await store.updateChunkApi({ apiKey: 'AIza-chunk-key', searchTabMode: 'new' });
    await store.updateHotkey('toggleChunk', { code: 'KeyX' });

    // Update Netflix learning state independently (enabled stays true on Netflix while Disney+ is false)
    await store.update({ enabled: true, chunkEnabled: false }, 'netflix');
    await store.updateAiSync({ enabled: false }, 'netflix');
    await store.updateChunkFilter({ preset: 'all' }, 'netflix');
    await store.updateRhythm({ enabled: false, mode: 'repeat_only', timingOffset: -0.25 }, 'netflix');

    const disneyView = store.getForPlatform('disney');
    const netflixView = store.getForPlatform('netflix');

    // Per-platform fields strictly isolated
    assert.equal(disneyView.enabled, false);
    assert.equal(disneyView.primary.language, 'en|English [CC]|');
    assert.equal(disneyView.primary.verticalPos, 14);
    assert.equal(disneyView.primary.hidden, true);
    assert.equal(disneyView.secondary.language, 'none');
    assert.equal(disneyView.aiSync.enabled, true);
    assert.equal(disneyView.chunkEnabled, true);
    assert.equal(disneyView.chunkFilter.preset, 'minimal');
    assert.equal(disneyView.rhythm.enabled, true);
    assert.equal(disneyView.rhythm.mode, 'always');
    assert.equal(disneyView.rhythm.pulseScale, 1.07);
    assert.equal(disneyView.rhythm.timingOffset, -0.15);

    assert.equal(netflixView.enabled, true);
    assert.equal(netflixView.primary.language, 'en-cc|English [CC]|');
    assert.equal(netflixView.primary.verticalPos, 8);
    assert.equal(netflixView.primary.hidden, false);
    assert.equal(netflixView.secondary.language, 'ko');
    assert.equal(netflixView.secondary.verticalPos, 26);
    assert.equal(netflixView.aiSync.enabled, false);
    assert.equal(netflixView.chunkEnabled, false);
    assert.equal(netflixView.chunkFilter.preset, 'all');
    assert.equal(netflixView.rhythm.enabled, false);
    assert.equal(netflixView.rhythm.mode, 'repeat_only');
    assert.equal(netflixView.rhythm.timingOffset, -0.25);

    // Shared fields identical across both platforms
    for (const view of [disneyView, netflixView]) {
      assert.equal(view.primary.scale, 1.35);
      assert.equal(view.primary.color, '#ffe066');
      assert.equal(view.aiSync.apiKey, 'AIza-test-key');
      assert.equal(view.chunkApi.apiKey, 'AIza-chunk-key');
      assert.equal(view.chunkApi.searchTabMode, 'new');
      assert.equal(view.hotkeys.toggleChunk.code, 'KeyX');
    }

    // Stored under unified v2 key with clean shared/platform separation
    const rawV2 = mockStorage.data[SETTINGS_STORAGE_KEY];
    assert.equal(rawV2.schemaVersion, 2);
    assert.equal('enabled' in rawV2.shared, false);
    assert.equal('chunkEnabled' in rawV2.shared, false);
    assert.equal('chunkFilter' in rawV2.shared, false);
    assert.equal('rhythm' in rawV2.shared, false);
    assert.equal('enabled' in rawV2.shared.aiSync, false);
    store.destroy();
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('Settings sanitizers clamp bounds and upgrade legacy implicit flash-lite AI Sync default', () => {
  const rhythm = sanitizeRhythm({
    enabled: true,
    mode: 'invalid_mode',
    pulseScale: 9.9,
    unstressedOpacity: 10,
    boxOpacity: 99,
    timingOffset: -2.0,
  });
  assert.deepEqual(rhythm, {
    enabled: true,
    mode: 'repeat_pulse',
    pulseScale: 1.08,
    unstressedOpacity: 50,
    boxOpacity: 50,
    timingOffset: -0.5,
  });

  // Implicit legacy flash-lite upgrades to gemini-3.5-transcribe
  const upgraded = sanitizeSettingsV2({
    aiSync: { model: 'gemini-3.5-flash-lite', modelExplicitlyChosen: false },
  });
  assert.equal(upgraded.shared.aiSync.model, 'gemini-3.5-transcribe');

  // Explicit user selection of flash-lite is preserved
  const preserved = sanitizeSettingsV2({
    aiSync: { model: 'gemini-3.5-flash-lite', modelExplicitlyChosen: true },
  });
  assert.equal(preserved.shared.aiSync.model, 'gemini-3.5-flash-lite');
});

test('SettingsStore syncs live changes from chrome.storage.onChanged and supports resetHotkey', async () => {
  const prevChrome = globalThis.chrome;
  const mockStorage = createMockChromeStorage();
  globalThis.chrome = { storage: mockStorage };

  try {
    const store = new SettingsStore({ platformId: 'netflix' });
    await store.load();

    const snapshots = [];
    const unsub = store.subscribe((s) => snapshots.push(s));

    await store.updateHotkey('toggleRhythm', { code: 'KeyM' });
    assert.equal(store.get().hotkeys.toggleRhythm.code, 'KeyM');
    await store.resetHotkey('toggleRhythm');
    assert.equal(store.get().hotkeys.toggleRhythm.code, 'KeyN');

    // Cross-tab storage update event
    const nextV2 = sanitizeSettingsV2({
      schemaVersion: 2,
      shared: { enabled: false },
      platforms: { netflix: { primary: { verticalPos: 19 } } },
    });
    mockStorage.emitChange({ [SETTINGS_STORAGE_KEY]: { newValue: nextV2 } }, 'local');

    assert.equal(store.get().enabled, false);
    assert.equal(store.get().primary.verticalPos, 19);
    assert.ok(snapshots.length >= 3);

    unsub();
    store.destroy();
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('sanitizeSettingsV2 seeds legacy shared feature toggles into existing platform buckets without cross-platform collisions', async () => {
  const prevChrome = globalThis.chrome;
  const mockStorage = createMockChromeStorage({
    [SETTINGS_STORAGE_KEY]: {
      schemaVersion: 2,
      shared: {
        enabled: true,
        chunkEnabled: true,
        aiSync: { enabled: true, apiKey: 'AIza-legacy-key', model: 'gemini-3.5-transcribe' },
        chunkFilter: { preset: 'minimal' },
        rhythm: { enabled: true, mode: 'always', timingOffset: -0.15 },
      },
      platforms: {
        disney: { primary: { verticalPos: 12 } },
      },
    },
  });
  globalThis.chrome = { storage: mockStorage };

  try {
    const store = new SettingsStore({ platformId: 'disney' });
    await store.load();

    // Existing Disney+ bucket inherits legacy shared values seamlessly
    const d = store.getForPlatform('disney');
    assert.equal(d.aiSync.enabled, true);
    assert.equal(d.aiSync.apiKey, 'AIza-legacy-key');
    assert.equal(d.chunkEnabled, true);
    assert.equal(d.chunkFilter.preset, 'minimal');
    assert.equal(d.rhythm.enabled, true);
    assert.equal(d.rhythm.timingOffset, -0.15);

    // Unconfigured Netflix bucket starts clean (OFF defaults) while still sharing API credentials
    const n = store.getForPlatform('netflix');
    assert.equal(n.aiSync.apiKey, 'AIza-legacy-key');
    assert.equal(n.aiSync.enabled, false);
    assert.equal(n.chunkEnabled, false);
    assert.equal(n.chunkFilter.preset, 'immersion');
    assert.equal(n.rhythm.enabled, false);
    assert.equal(n.enabled, true);

    // Toggling Disney+ AI Sync OFF leaves Netflix unaffected and strips legacy keys from shared
    await store.updateAiSync({ enabled: false });
    assert.equal(store.getForPlatform('disney').aiSync.enabled, false);
    assert.equal(store.getForPlatform('netflix').aiSync.enabled, false);

    store.destroy();
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('per-platform enabled helpers isolate OTT toggles and preserve legacy shared.enabled=false', () => {
  // Fresh defaults: all platforms enabled
  const fresh = sanitizeSettingsV2(null);
  assert.equal(isPlatformEnabled(fresh, 'disney'), true);
  assert.equal(isPlatformEnabled(fresh, 'netflix'), true);

  // Turning Disney+ OFF leaves Netflix ON
  const disneyOff = setPlatformEnabledInV2(fresh, 'disney', false);
  assert.equal(isPlatformEnabled(disneyOff, 'disney'), false);
  assert.equal(isPlatformEnabled(disneyOff, 'netflix'), true);

  // Turning Netflix OFF independently leaves Disney+ unchanged
  const bothOff = setPlatformEnabledInV2(disneyOff, 'netflix', false);
  assert.equal(isPlatformEnabled(bothOff, 'disney'), false);
  assert.equal(isPlatformEnabled(bothOff, 'netflix'), false);

  // Legacy v1.3.8 doc with shared.enabled=false preserves OFF across both platforms until toggled
  const upgradedOff = sanitizeSettingsV2({
    schemaVersion: 2,
    shared: { enabled: false },
    platforms: { disney: { primary: { verticalPos: 12 } } },
  });
  assert.equal('enabled' in upgradedOff.shared, false);
  assert.equal(isPlatformEnabled(upgradedOff, 'disney'), false);
  assert.equal(isPlatformEnabled(upgradedOff, 'netflix'), false);

  // Subsequently re-enabling Disney+ alone leaves Netflix OFF
  const disneyBackOn = setPlatformEnabledInV2(upgradedOff, 'disney', true);
  assert.equal(isPlatformEnabled(disneyBackOn, 'disney'), true);
  assert.equal(isPlatformEnabled(disneyBackOn, 'netflix'), false);
});

test('attachSidePanelPointerAutoBlur blurs pointer-activated controls while preserving keyboard nav and text inputs', () => {
  const createBus = () => {
    const map = new Map();
    return {
      addEventListener(type, fn, capture = false) {
        const key = `${type}:${Boolean(capture)}`;
        if (!map.has(key)) map.set(key, new Set());
        map.get(key).add(fn);
      },
      removeEventListener(type, fn, capture = false) {
        const key = `${type}:${Boolean(capture)}`;
        map.get(key)?.delete(fn);
      },
      emit(type, event = {}, capture = false) {
        const key = `${type}:${Boolean(capture)}`;
        for (const fn of map.get(key) || []) fn(event);
      },
    };
  };

  const docBus = createBus();
  const winBus = createBus();
  const doc = {
    activeElement: null,
    addEventListener: docBus.addEventListener,
    removeEventListener: docBus.removeEventListener,
  };
  const win = {
    addEventListener: winBus.addEventListener,
    removeEventListener: winBus.removeEventListener,
  };

  const makeEl = (tagName, type = '') => {
    const el = {
      tagName,
      type,
      blurred: 0,
      blur() {
        this.blurred += 1;
        if (doc.activeElement === this) doc.activeElement = null;
      },
      closest(selector) {
        const parts = selector.split(',').map((s) => s.trim().toLowerCase());
        const tag = tagName.toLowerCase();
        const t = type.toLowerCase();
        for (const part of parts) {
          if (part === tag) return el;
          const m = /^([a-z]+)\[type="([^"]+)"\]$/.exec(part);
          if (m && m[1] === tag && m[2] === t) return el;
        }
        return null;
      },
    };
    return el;
  };

  const detach = attachSidePanelPointerAutoBlur(doc, win);

  // 1) Mouse click on a button / switch blurs it immediately
  const switchBtn = makeEl('BUTTON', 'button');
  doc.activeElement = switchBtn;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: switchBtn, detail: 1 }, false);
  assert.equal(switchBtn.blurred, 1);
  assert.equal(doc.activeElement, null);

  // 2) Label-forwarded synthetic click (detail === 0 after pointerdown) blurs checkbox/switch
  const checkbox = makeEl('INPUT', 'checkbox');
  doc.activeElement = checkbox;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: checkbox, detail: 0 }, false);
  assert.equal(checkbox.blurred, 1);
  assert.equal(doc.activeElement, null);

  // 3) Keyboard Tab + Enter activation (detail === 0, keyboard modality) preserves focus
  const subTabBtn = makeEl('BUTTON', 'button');
  doc.activeElement = subTabBtn;
  docBus.emit('keydown', { key: 'Tab' }, true);
  docBus.emit('click', { target: subTabBtn, detail: 0 }, false);
  assert.equal(subTabBtn.blurred, 0);
  assert.equal(doc.activeElement, subTabBtn);

  // 4) Modifier-only key (Alt) before pointer click does NOT block auto-blur
  const starBtn = makeEl('BUTTON', 'button');
  doc.activeElement = starBtn;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('keydown', { key: 'Alt' }, true);
  docBus.emit('click', { target: starBtn, detail: 0 }, false);
  assert.equal(starBtn.blurred, 1);

  // 5) <select> does NOT blur on click (keeps native menu open), blurs on pointer change,
  //    and preserves focus on keyboard change
  const langSelect = makeEl('SELECT');
  doc.activeElement = langSelect;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: langSelect, detail: 1 }, false);
  assert.equal(langSelect.blurred, 0);
  docBus.emit('change', { target: langSelect }, false);
  assert.equal(langSelect.blurred, 1);
  assert.equal(doc.activeElement, null);

  doc.activeElement = langSelect;
  docBus.emit('keydown', { key: 'ArrowDown' }, true);
  docBus.emit('change', { target: langSelect }, false);
  assert.equal(langSelect.blurred, 1);
  assert.equal(doc.activeElement, langSelect);

  // 6) Range slider blurs on pointerup release (even when dragged and returned to same value)
  const rangeInput = makeEl('INPUT', 'range');
  doc.activeElement = rangeInput;
  docBus.emit('pointerdown', {}, true);
  winBus.emit('pointerup', {}, false);
  assert.equal(rangeInput.blurred, 1);
  assert.equal(doc.activeElement, null);

  // 7) Color picker blurs on pointer change without blocking initial picker open on click
  const colorInput = makeEl('INPUT', 'color');
  doc.activeElement = colorInput;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: colorInput, detail: 1 }, false);
  assert.equal(colorInput.blurred, 0);
  docBus.emit('change', { target: colorInput }, false);
  assert.equal(colorInput.blurred, 1);
  assert.equal(doc.activeElement, null);

  // 8) Text & password inputs are never auto-blurred
  const textInput = makeEl('INPUT', 'text');
  doc.activeElement = textInput;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: textInput, detail: 1 }, false);
  docBus.emit('change', { target: textInput }, false);
  winBus.emit('pointerup', {}, false);
  assert.equal(textInput.blurred, 0);
  assert.equal(doc.activeElement, textInput);

  // 9) Clicking a button that already moved focus to a text input does NOT blur the input
  const findBtn = makeEl('BUTTON', 'button');
  doc.activeElement = textInput;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: findBtn, detail: 1 }, false);
  assert.equal(findBtn.blurred, 0);
  assert.equal(textInput.blurred, 0);
  assert.equal(doc.activeElement, textInput);

  // 10) Detach cleanly removes listeners
  detach();
  const afterBtn = makeEl('BUTTON', 'button');
  doc.activeElement = afterBtn;
  docBus.emit('pointerdown', {}, true);
  docBus.emit('click', { target: afterBtn, detail: 1 }, false);
  assert.equal(afterBtn.blurred, 0);
});

test('SettingsStore preserves independent per-provider keys/models and migrates v1.4.0 Gemini settings', async () => {
  // 1) Legacy v1.4.0 settings without provider / providerConfigs hydrate Gemini cleanly
  const legacyV2 = sanitizeSettingsV2({
    schemaVersion: 2,
    shared: {
      aiSync: {
        apiKey: 'AIzaLegacySync',
        model: 'gemini-3.6-flash',
        modelExplicitlyChosen: true,
      },
      chunkApi: {
        provider: 'gemini',
        apiKey: 'AIzaLegacyChunk',
        model: 'gemini-3.6-flash',
      },
    },
    platforms: {},
  });

  assert.equal(legacyV2.shared.aiSync.provider, 'gemini');
  assert.equal(legacyV2.shared.aiSync.apiKey, 'AIzaLegacySync');
  assert.equal(legacyV2.shared.aiSync.providerConfigs.gemini.apiKey, 'AIzaLegacySync');
  assert.equal(legacyV2.shared.aiSync.providerConfigs.gemini.model, 'gemini-3.6-flash');
  assert.equal(legacyV2.shared.aiSync.providerConfigs.groq.model, 'whisper-large-v3-turbo');
  assert.equal(legacyV2.shared.chunkApi.providerConfigs.gemini.apiKey, 'AIzaLegacyChunk');
  assert.equal(legacyV2.shared.chunkApi.providerConfigs.openai.model, 'gpt-4.1-nano');

  // 2) Switching providers in SettingsStore retains keys/models per provider without bleeding
  const store = new SettingsStore('disney');
  await store.updateAiSync({
    provider: 'gemini',
    apiKey: 'AIzaSync1',
    model: 'gemini-3.5-transcribe',
    modelExplicitlyChosen: true,
  });
  await store.updateAiSync({
    provider: 'groq',
    apiKey: 'gsk_sync_key',
    model: 'whisper-large-v3-turbo',
  });
  assert.equal(store.get().aiSync.provider, 'groq');
  assert.equal(store.get().aiSync.apiKey, 'gsk_sync_key');
  assert.equal(store.get().aiSync.providerConfigs.gemini.apiKey, 'AIzaSync1');

  // Switch back to Gemini without passing apiKey -> restores Gemini key cleanly (no Groq bleed!)
  await store.updateAiSync({ provider: 'gemini' });
  assert.equal(store.get().aiSync.provider, 'gemini');
  assert.equal(store.get().aiSync.apiKey, 'AIzaSync1');
  assert.equal(store.get().aiSync.providerConfigs.groq.apiKey, 'gsk_sync_key');

  // 3) AI Chunk multi-provider retention + custom model ID support
  await store.updateChunkApi({
    provider: 'openrouter',
    apiKey: 'sk-or-custom',
    model: 'deepseek/deepseek-r1:free',
  });
  await store.updateChunkApi({
    provider: 'anthropic',
    apiKey: 'sk-ant-key',
    model: 'claude-sonnet-4-5',
  });
  assert.equal(store.get().chunkApi.provider, 'anthropic');
  assert.equal(store.get().chunkApi.apiKey, 'sk-ant-key');
  assert.equal(store.get().chunkApi.model, 'claude-sonnet-4-5');

  await store.updateChunkApi({ provider: 'openrouter' });
  assert.equal(store.get().chunkApi.apiKey, 'sk-or-custom');
  assert.equal(store.get().chunkApi.model, 'deepseek/deepseek-r1:free');
});

test('autoPreprocess, promptOnCachedEpisode, and showSecondaryInList are strictly isolated per platform with seamless legacy shared fallback', async () => {
  // 1) Legacy v2 doc where autoPreprocess, promptOnCachedEpisode & showSecondaryInList lived under shared
  const legacyV2 = sanitizeSettingsV2({
    schemaVersion: 2,
    shared: {
      showSecondaryInList: false,
      chunkApi: {
        provider: 'gemini',
        apiKey: 'AIzaTest',
        autoPreprocess: false,
        promptOnCachedEpisode: false,
      },
    },
    platforms: {
      disney: { chunkEnabled: true },
    },
  });
  // Migrated cleanly into per-platform buckets (and removed from shared)
  assert.equal(legacyV2.shared.showSecondaryInList, undefined);
  assert.equal(legacyV2.shared.chunkApi.autoPreprocess, undefined);
  assert.equal(legacyV2.shared.chunkApi.promptOnCachedEpisode, undefined);
  assert.equal(legacyV2.platforms.disney.showSecondaryInList, false);
  assert.equal(legacyV2.platforms.netflix.showSecondaryInList, false);
  assert.equal(legacyV2.platforms.disney.autoPreprocess, false);
  assert.equal(legacyV2.platforms.netflix.autoPreprocess, false);
  assert.equal(legacyV2.platforms.disney.promptOnCachedEpisode, false);
  assert.equal(legacyV2.platforms.netflix.promptOnCachedEpisode, false);

  // 2) Toggling on Disney+ does NOT affect Netflix (and vice versa)
  const store = new SettingsStore('disney');
  assert.equal(store.get('disney').showSecondaryInList, true);
  assert.equal(store.get('netflix').showSecondaryInList, true);
  assert.equal(store.get('disney').chunkApi.autoPreprocess, true);
  assert.equal(store.get('netflix').chunkApi.autoPreprocess, true);
  assert.equal(store.get('disney').chunkApi.promptOnCachedEpisode, true);
  assert.equal(store.get('netflix').chunkApi.promptOnCachedEpisode, true);

  await store.update({ showSecondaryInList: false });
  await store.updateChunkApi({ autoPreprocess: false, promptOnCachedEpisode: false });
  assert.equal(store.get('disney').showSecondaryInList, false);
  assert.equal(store.get('netflix').showSecondaryInList, true);
  assert.equal(store.get('disney').chunkApi.autoPreprocess, false);
  assert.equal(store.get('netflix').chunkApi.autoPreprocess, true);
  assert.equal(store.get('disney').chunkApi.promptOnCachedEpisode, false);
  assert.equal(store.get('netflix').chunkApi.promptOnCachedEpisode, true);

  // Switching active platform to Netflix and updating shared chunkApi key preserves per-platform flags
  store.setPlatformId('netflix');
  await store.updateChunkApi({ apiKey: 'AIzaSharedKey', autoPreprocess: true, promptOnCachedEpisode: true });
  assert.equal(store.get('disney').showSecondaryInList, false);
  assert.equal(store.get('netflix').showSecondaryInList, true);
  assert.equal(store.get('disney').chunkApi.autoPreprocess, false);
  assert.equal(store.get('netflix').chunkApi.autoPreprocess, true);
  assert.equal(store.get('disney').chunkApi.promptOnCachedEpisode, false);
  assert.equal(store.get('netflix').chunkApi.promptOnCachedEpisode, true);
  assert.equal(store.get('disney').chunkApi.apiKey, 'AIzaSharedKey');
  assert.equal(store.get('netflix').chunkApi.apiKey, 'AIzaSharedKey');

  // Updating independently per platform
  await store.update({ showSecondaryInList: false }, 'netflix');
  await store.update({ showSecondaryInList: true }, 'disney');
  await store.updateChunkApi({ autoPreprocess: false, promptOnCachedEpisode: false }, 'netflix');
  await store.updateChunkApi({ autoPreprocess: true, promptOnCachedEpisode: true }, 'disney');
  assert.equal(store.get('disney').showSecondaryInList, true);
  assert.equal(store.get('netflix').showSecondaryInList, false);
  assert.equal(store.get('disney').chunkApi.autoPreprocess, true);
  assert.equal(store.get('netflix').chunkApi.autoPreprocess, false);
  assert.equal(store.get('disney').chunkApi.promptOnCachedEpisode, true);
  assert.equal(store.get('netflix').chunkApi.promptOnCachedEpisode, false);
});

test('YouTube isolates listTextSize and primary/secondary subtitle styles while Disney+ and Netflix continue sharing them', async () => {
  const store = new SettingsStore('disney');

  // 1) Updating style & listTextSize on Disney+ propagates to Netflix, but NOT YouTube
  await store.update({ listTextSize: 3 });
  await store.updateTrack('primary', {
    scale: 1.3,
    color: '#ffe066',
    weightLevel: 5,
    shadowLevel: 4,
    bgOpacity: 40,
    lineWrap: 'single',
  });
  await store.updateTrack('secondary', {
    scale: 0.95,
    color: '#99e6ff',
    weightLevel: 2,
    shadowLevel: 1,
    bgOpacity: 20,
    lineWrap: 'single',
  });

  // Disney+ & Netflix stay 100% shared
  assert.equal(store.get('disney').listTextSize, 3);
  assert.equal(store.get('netflix').listTextSize, 3);
  assert.equal(store.get('netflix').primary.scale, 1.3);
  assert.equal(store.get('netflix').primary.color, '#ffe066');
  assert.equal(store.get('netflix').primary.weightLevel, 5);
  assert.equal(store.get('netflix').primary.shadowLevel, 4);
  assert.equal(store.get('netflix').primary.bgOpacity, 40);
  assert.equal(store.get('netflix').primary.lineWrap, 'single');
  assert.equal(store.get('netflix').secondary.scale, 0.95);
  assert.equal(store.get('netflix').secondary.color, '#99e6ff');

  // YouTube remains completely isolated at its own defaults
  assert.equal(store.get('youtube').listTextSize, 2);
  assert.equal(store.get('youtube').primary.scale, 1.0);
  assert.equal(store.get('youtube').primary.color, '#ffffff');
  assert.equal(store.get('youtube').primary.lineWrap, 'multi');
  assert.equal(store.get('youtube').secondary.scale, 0.8);

  // 2) Updating YouTube style & listTextSize does NOT affect Disney+ or Netflix
  store.setPlatformId('youtube');
  await store.update({ listTextSize: 1 });
  await store.updateTrack('primary', {
    scale: 0.85,
    color: '#ffccd5',
    weightLevel: 4,
    shadowLevel: 3,
    bgOpacity: 60,
    lineWrap: 'multi',
  });
  await store.updateTrack('secondary', {
    scale: 0.7,
    color: '#ffba42',
    lineWrap: 'multi',
  });

  assert.equal(store.get('youtube').listTextSize, 1);
  assert.equal(store.get('youtube').primary.scale, 0.85);
  assert.equal(store.get('youtube').primary.color, '#ffccd5');
  assert.equal(store.get('youtube').primary.bgOpacity, 60);
  assert.equal(store.get('youtube').secondary.scale, 0.7);
  assert.equal(store.get('youtube').secondary.color, '#ffba42');

  // Disney+ & Netflix remain untouched
  assert.equal(store.get('disney').listTextSize, 3);
  assert.equal(store.get('netflix').listTextSize, 3);
  assert.equal(store.get('disney').primary.scale, 1.3);
  assert.equal(store.get('netflix').primary.scale, 1.3);
  assert.equal(store.get('disney').primary.color, '#ffe066');
  assert.equal(store.get('netflix').secondary.color, '#99e6ff');

  // 3) Updating Netflix still syncs back to Disney+ without touching YouTube
  await store.updateTrack('primary', { scale: 1.15 }, 'netflix');
  assert.equal(store.get('disney').primary.scale, 1.15);
  assert.equal(store.get('netflix').primary.scale, 1.15);
  assert.equal(store.get('youtube').primary.scale, 0.85);
});

test('applyTabScopedModes isolates chunkEnabled, sentenceReflow, and aiSync.enabled on tab-scoped platforms only', () => {
  const persisted = {
    chunkEnabled: true,
    sentenceReflow: true,
    sentenceReflowHotkey: { code: 'KeyR', enabled: true },
    aiSync: {
      enabled: true,
      enabledEpisodeKey: 'youtube:oldVid',
      apiKey: 'AIza-secret-key',
      model: 'gemini-3.5-transcribe',
    },
  };

  // Fresh YouTube tab overrides persisted ON flags to OFF while preserving user prefs/credentials
  const freshTab = applyTabScopedModes(
    persisted,
    { chunkEnabled: false, sentenceReflow: false, aiSync: { enabled: false, enabledEpisodeKey: '' } },
    true
  );
  assert.equal(freshTab.chunkEnabled, false);
  assert.equal(freshTab.sentenceReflow, false);
  assert.equal(freshTab.aiSync.enabled, false);
  assert.equal(freshTab.aiSync.enabledEpisodeKey, '');
  assert.deepEqual(freshTab.sentenceReflowHotkey, { code: 'KeyR', enabled: true });
  assert.equal(freshTab.aiSync.apiKey, 'AIza-secret-key');
  assert.equal(freshTab.aiSync.model, 'gemini-3.5-transcribe');

  // In-tab toggle reflects tab-local ON values without mutating persisted settings
  const activeTab = applyTabScopedModes(
    persisted,
    {
      chunkEnabled: true,
      sentenceReflow: true,
      aiSync: { enabled: true, enabledEpisodeKey: 'youtube:newVid' },
    },
    true
  );
  assert.equal(activeTab.chunkEnabled, true);
  assert.equal(activeTab.sentenceReflow, true);
  assert.equal(activeTab.aiSync.enabled, true);
  assert.equal(activeTab.aiSync.enabledEpisodeKey, 'youtube:newVid');

  // Disabling tab aiSync forces enabledEpisodeKey empty
  const syncOffTab = applyTabScopedModes(
    persisted,
    {
      chunkEnabled: false,
      sentenceReflow: false,
      aiSync: { enabled: false, enabledEpisodeKey: 'youtube:staleVid' },
    },
    true
  );
  assert.equal(syncOffTab.aiSync.enabled, false);
  assert.equal(syncOffTab.aiSync.enabledEpisodeKey, '');

  // Disney+ / Netflix (isTabScoped = false) return rawSettings untouched
  const nonTabScoped = applyTabScopedModes(
    persisted,
    { chunkEnabled: false, sentenceReflow: false, aiSync: { enabled: false, enabledEpisodeKey: '' } },
    false
  );
  assert.equal(nonTabScoped, persisted);
  assert.equal(nonTabScoped.chunkEnabled, true);
  assert.equal(nonTabScoped.sentenceReflow, true);
  assert.equal(nonTabScoped.aiSync.enabled, true);
});

test('shouldResetTabScopedModesForRoute resets on video change or non-playback routes, not same-video updates', () => {
  // Video-to-video (e.g. click, end-screen, playlist auto-advance)
  assert.equal(
    shouldResetTabScopedModesForRoute({
      prevEpisodeKey: 'youtube:vidA',
      nextEpisodeKey: 'youtube:vidB',
      inPlayback: true,
    }),
    true
  );
  // Leaving watch to /live/<id>
  assert.equal(
    shouldResetTabScopedModesForRoute({
      prevEpisodeKey: 'youtube:vidA',
      nextEpisodeKey: 'youtube:live123',
      inPlayback: true,
    }),
    true
  );
  // Leaving playback (Home / Search / Shorts)
  assert.equal(
    shouldResetTabScopedModesForRoute({
      prevEpisodeKey: 'youtube:vidA',
      nextEpisodeKey: '',
      inPlayback: false,
    }),
    true
  );
  assert.equal(
    shouldResetTabScopedModesForRoute({
      prevEpisodeKey: 'youtube:vidA',
      nextEpisodeKey: 'youtube:vidA',
      inPlayback: false,
    }),
    true
  );
  // Same-video query update (e.g. timestamp &t=120s) must NOT reset
  assert.equal(
    shouldResetTabScopedModesForRoute({
      prevEpisodeKey: 'youtube:vidA',
      nextEpisodeKey: 'youtube:vidA',
      inPlayback: true,
    }),
    false
  );
});

test('shouldAutoEnableSentenceReflowForChunk and shouldDisableChunkOnSentenceReflowOff unify YouTube [Auto] AI Chunk on en-asr-sent', () => {
  // Enabling AI Chunk on YouTube [Auto] while Sentence Reflow is OFF -> auto-enables reflow
  assert.equal(
    shouldAutoEnableSentenceReflowForChunk({
      supportsSentenceReflow: true,
      isAutoGenerated: true,
      sentenceReflow: false,
    }),
    true
  );
  // Already reflowed, manual caption, or Disney+/Netflix -> no auto-enable
  assert.equal(
    shouldAutoEnableSentenceReflowForChunk({
      supportsSentenceReflow: true,
      isAutoGenerated: true,
      sentenceReflow: true,
    }),
    false
  );
  assert.equal(
    shouldAutoEnableSentenceReflowForChunk({
      supportsSentenceReflow: true,
      isAutoGenerated: false,
      sentenceReflow: false,
    }),
    false
  );
  assert.equal(
    shouldAutoEnableSentenceReflowForChunk({
      supportsSentenceReflow: false,
      isAutoGenerated: true,
      sentenceReflow: false,
    }),
    false
  );

  // Turning Sentence Reflow OFF while AI Chunk is ON on YouTube [Auto] -> disables AI Chunk too
  assert.equal(
    shouldDisableChunkOnSentenceReflowOff({
      supportsSentenceReflow: true,
      isAutoGenerated: true,
      chunkEnabled: true,
      nextSentenceReflow: false,
    }),
    true
  );
  // Reflow turning ON, Chunk already OFF, manual track, or non-reflow platform -> leave Chunk alone
  assert.equal(
    shouldDisableChunkOnSentenceReflowOff({
      supportsSentenceReflow: true,
      isAutoGenerated: true,
      chunkEnabled: true,
      nextSentenceReflow: true,
    }),
    false
  );
  assert.equal(
    shouldDisableChunkOnSentenceReflowOff({
      supportsSentenceReflow: true,
      isAutoGenerated: false,
      chunkEnabled: false,
      nextSentenceReflow: false,
    }),
    false
  );
  assert.equal(
    shouldDisableChunkOnSentenceReflowOff({
      supportsSentenceReflow: true,
      isAutoGenerated: false,
      chunkEnabled: true,
      nextSentenceReflow: false,
    }),
    false
  );
  assert.equal(
    shouldDisableChunkOnSentenceReflowOff({
      supportsSentenceReflow: false,
      isAutoGenerated: true,
      chunkEnabled: true,
      nextSentenceReflow: false,
    }),
    false
  );
});

test('HotkeyManager ignores Shift combinations so native YouTube Shift shortcuts pass through', () => {
  const target = createMockEventTarget();
  const fired = [];
  const mgr = new HotkeyManager({
    getHotkeys: () => DEFAULT_HOTKEYS,
    isActive: () => true,
    onAction: (a) => fired.push(a),
  });
  mgr.attach(target);

  for (const code of ['Comma', 'Period', 'Slash', 'KeyN']) {
    const ev = createKeyEvent(code, { shiftKey: true });
    target.dispatch('keydown', ev);
    assert.equal(ev.prevented, false, `Expected Shift+${code} to pass through`);
    assert.equal(ev.stopped, false, `Expected Shift+${code} not to stop propagation`);
  }
  assert.deepEqual(fired, []);

  // Unshifted keys still trigger Lingsody actions normally
  const plainPrev = createKeyEvent('Comma', { shiftKey: false });
  target.dispatch('keydown', plainPrev);
  assert.equal(plainPrev.prevented, true);
  assert.deepEqual(fired, ['previous']);

  mgr.detach();
});

test('SettingsStore isolates YouTube hotkeys under platforms.youtube while Disney+ and Netflix stay shared', async () => {
  const prevChrome = globalThis.chrome;
  const mockStorage = createMockChromeStorage();
  globalThis.chrome = { storage: mockStorage };

  try {
    const store = new SettingsStore({ platformId: 'youtube' });
    await store.load();

    // YouTube starts with DEFAULT_HOTKEYS
    assert.equal(store.get('youtube').hotkeys.moveSubtitlesDown.code, 'KeyL');
    assert.equal(store.get('youtube').hotkeys.moveSubtitlesDown.enabled, true);

    // Disable L and remap O on YouTube -> Disney+ & Netflix unaffected
    await store.updateHotkey('moveSubtitlesDown', { enabled: false }, 'youtube');
    await store.updateHotkey('moveSubtitlesUp', { code: 'KeyU' }, 'youtube');

    assert.equal(store.get('youtube').hotkeys.moveSubtitlesDown.enabled, false);
    assert.equal(store.get('youtube').hotkeys.moveSubtitlesUp.code, 'KeyU');
    assert.equal(store.get('disney').hotkeys.moveSubtitlesDown.enabled, true);
    assert.equal(store.get('disney').hotkeys.moveSubtitlesUp.code, 'KeyO');
    assert.equal(store.get('netflix').hotkeys.moveSubtitlesDown.enabled, true);
    assert.equal(store.get('netflix').hotkeys.moveSubtitlesUp.code, 'KeyO');

    // Changing a hotkey on Disney+ syncs with Netflix without touching YouTube
    await store.updateHotkey('toggleChunk', { code: 'KeyX' }, 'disney');
    assert.equal(store.get('disney').hotkeys.toggleChunk.code, 'KeyX');
    assert.equal(store.get('netflix').hotkeys.toggleChunk.code, 'KeyX');
    assert.equal(store.get('youtube').hotkeys.toggleChunk.code, 'KeyC');

    // Resetting YouTube hotkey restores YouTube default without affecting Disney+/Netflix
    await store.resetHotkey('moveSubtitlesDown', 'youtube');
    assert.equal(store.get('youtube').hotkeys.moveSubtitlesDown.enabled, true);
    assert.equal(store.get('disney').hotkeys.toggleChunk.code, 'KeyX');
    assert.equal(store.get('netflix').hotkeys.toggleChunk.code, 'KeyX');

    // Verify stored schema isolation
    const rawV2 = mockStorage.data[SETTINGS_STORAGE_KEY];
    assert.equal(rawV2.platforms.youtube.hotkeys.moveSubtitlesUp.code, 'KeyU');
    assert.equal(rawV2.shared.hotkeys.moveSubtitlesUp.code, 'KeyO');
    assert.equal(rawV2.shared.hotkeys.toggleChunk.code, 'KeyX');

    store.destroy();
  } finally {
    globalThis.chrome = prevChrome;
  }
});
