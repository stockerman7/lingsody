// [API] Tab — Fixed top 2-column segmented subtabs ([ • AI Sync | • AI Chunk ])
// with multi-provider selector (Gemini default free tier, OpenAI, Groq for Sync;
// Gemini, OpenAI, Anthropic Claude, OpenRouter for Chunk), per-provider key/model retention,
// dynamic Get API Key console links, inline zero-layout-shift "Use Sync Key" button,
// Custom model ID escape hatch, optional_host_permissions check, eye masking toggle,
// and AI Chunk preprocessing/search-tab/cache/filter controls.

import {
  CUSTOM_MODEL_VALUE,
  DEFAULT_AI_SYNC_PROVIDER,
  DEFAULT_CHUNK_PROVIDER,
  assessCustomModelCompatibility,
  findModelMeta,
  getDefaultModelForProvider,
  getModelsForProvider,
  getProviderMeta,
  getProvidersForFeature,
  isPresetModel,
  normalizeProviderId,
} from '../core/ai-providers.js';
import {
  CHUNK_CATEGORY_KEYS,
  DEFAULT_CHUNK_FILTER,
  sanitizeChunkFilter,
} from '../storage/settings.js';
import { t } from '../core/i18n.js';

function formatDelta001(n) {
  const rounded = Math.round(Number(n || 0) * 100) / 100;
  const sign = rounded >= 0 ? '+' : '';
  return `${sign}${rounded.toFixed(2)}s`;
}

function createEyeIconSvg(visible) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  if (visible) {
    const paths = [
      'M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68',
      'M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61',
      'M9.88 9.88a3 3 0 1 0 4.24 4.24',
    ];
    for (const d of paths) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    const slash = document.createElementNS(ns, 'line');
    slash.setAttribute('x1', '2');
    slash.setAttribute('y1', '2');
    slash.setAttribute('x2', '22');
    slash.setAttribute('y2', '22');
    svg.appendChild(slash);
  } else {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z');
    svg.appendChild(p);
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '12');
    c.setAttribute('cy', '12');
    c.setAttribute('r', '3');
    svg.appendChild(c);
  }

  return svg;
}

function createExternalLinkIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '15 3 21 3 21 9');
  const line = document.createElementNS(ns, 'line');
  line.setAttribute('x1', '10');
  line.setAttribute('y1', '14');
  line.setAttribute('x2', '21');
  line.setAttribute('y2', '3');

  svg.append(p, poly, line);
  return svg;
}

function createKeyIssueLink(providerMeta) {
  const meta = providerMeta || getProviderMeta('gemini');
  const link = document.createElement('a');
  link.className = 'dlp-api-key-link';
  link.href = meta.keyUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = t('apiGetKeyTitleProvider', [meta.displayName], `Get an API key for ${meta.displayName}`);
  const text = document.createElement('span');
  text.textContent = t('apiGetKeyLink', undefined, 'Get API Key');
  link.append(text, createExternalLinkIconSvg());
  return link;
}

function createTipParagraph(title, body, { warn = false } = {}) {
  const p = document.createElement('p');
  p.className = warn ? 'dlp-tip-p dlp-tip-warn' : 'dlp-tip-p';
  const s = document.createElement('strong');
  const titleStr = String(title || '');
  s.textContent = /:\s*$/.test(titleStr) ? titleStr : `${titleStr}: `;
  const bodyNode = document.createTextNode(body);
  p.append(s, bodyNode);
  return { p, bodyNode };
}

function createChevronIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'dlp-filter-chevron');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '6 9 12 15 18 9');
  svg.appendChild(poly);
  return svg;
}

function getFilterPresetLabel(preset) {
  if (preset === 'all') return t('apiChunkFilterPresetAll', undefined, 'All');
  if (preset === 'immersion') return t('apiChunkFilterPresetImmersion', undefined, 'Immersion');
  if (preset === 'minimal') return t('apiChunkFilterPresetMinimal', undefined, 'Core Only');
  return t('apiChunkFilterPresetCustom', undefined, 'Custom');
}

export class ApiTab {
  constructor({
    platformDisplayName = 'streaming',
    onSaveApiConfig,
    onEnsurePermission,
    onTestConnection,
    onRunAiSync,
    onSaveChunkConfig,
    onSaveChunkApiConfig,
    onUpdateChunkOptions,
    onSaveChunkFilter,
    onClearChunkCache,
    onContinueChunkAnalysis,
    onReanalyzeEpisode,
    onGetBackupStats,
    onExportBackup,
    onImportBackup,
    onEnableYouTube,
    onDisableYouTube,
  }) {
    this._platformDisplayName = String(platformDisplayName || 'streaming').trim() || 'streaming';
    this._onSaveApiConfig = onSaveApiConfig;
    this._onEnsurePermission = onEnsurePermission || null;
    this._onTestConnection = onTestConnection;
    this._onRunAiSync = onRunAiSync;
    this._onSaveChunkConfig = onSaveChunkConfig || onSaveChunkApiConfig || null;
    this._onUpdateChunkOptions = onUpdateChunkOptions;
    this._onSaveChunkFilter = onSaveChunkFilter;
    this._onClearChunkCache = onClearChunkCache;
    this._onContinueChunkAnalysis = onContinueChunkAnalysis;
    this._onReanalyzeEpisode = onReanalyzeEpisode;
    this._onGetBackupStats = onGetBackupStats || null;
    this._onExportBackup = onExportBackup || null;
    this._onImportBackup = onImportBackup || null;
    this._onEnableYouTube = onEnableYouTube || null;
    this._onDisableYouTube = onDisableYouTube || null;

    this._continuingChunk = false;
    this._reanalyzingChunk = false;
    this._exportingBackup = false;
    this._importingBackup = false;
    this._togglingYouTube = false;
    this._youtubeGranted = false;
    this._filterAccordionOpen = false;
    this._filterPresetBtns = {};
    this._filterCatChecks = {};

    this._activeSubtab = 'sync';
    this._subtabs = {};
    this._panes = {};

    this._latestSettings = null;

    this._selectedSyncProvider = DEFAULT_AI_SYNC_PROVIDER;
    this._lastSavedSyncProvider = DEFAULT_AI_SYNC_PROVIDER;
    this._lastSavedKey = '';
    this._lastSavedModel = getDefaultModelForProvider('sync', DEFAULT_AI_SYNC_PROVIDER);

    this._selectedChunkProvider = DEFAULT_CHUNK_PROVIDER;
    this._lastSavedChunkProvider = DEFAULT_CHUNK_PROVIDER;
    this._lastSavedChunkKey = '';
    this._lastSavedChunkModel = getDefaultModelForProvider('chunk', DEFAULT_CHUNK_PROVIDER);

    this._testingSync = false;
    this._testingChunk = false;
    this._runningSync = false;
    this._clearingCache = false;
    this._aiTipHowBodyNode = null;

    this.el = document.createElement('div');
    this.el.className = 'dlp-panel';
    this.el.setAttribute('role', 'tabpanel');

    // Fixed top 3-column segmented subtab bar ([ • AI Sync | • AI Chunk | • Backup ])
    const subtabsWrap = document.createElement('div');
    subtabsWrap.className = 'dlp-style-subtabs';

    const segBar = document.createElement('div');
    segBar.className = 'dlp-style-seg is-3';
    segBar.setAttribute('role', 'tablist');
    segBar.setAttribute('aria-label', t('apiSubtabAria', undefined, 'Choose API settings section'));

    const subtabDefs = [
      { id: 'sync', label: t('hdrAiSyncLabel', undefined, 'AI Sync') },
      { id: 'chunk', label: t('hdrAiChunkLabel', undefined, 'AI Chunk') },
      { id: 'backup', label: t('settingsSubtabBackup', undefined, 'Backup') },
    ];
    const subtabOrder = subtabDefs.map((d) => d.id);

    for (const def of subtabDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dlp-style-subtab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');

      const dot = document.createElement('span');
      dot.className = 'dlp-style-subtab-dot';
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = def.label;

      btn.append(dot, label);
      btn.addEventListener('click', () => this.selectSubtab(def.id));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const idx = subtabOrder.indexOf(def.id);
          const delta = e.key === 'ArrowRight' ? 1 : -1;
          const next = subtabOrder[(idx + delta + subtabOrder.length) % subtabOrder.length];
          this.selectSubtab(next);
          this._subtabs[next].btn.focus();
        }
      });

      this._subtabs[def.id] = { btn, dot };
      segBar.appendChild(btn);
    }

    subtabsWrap.appendChild(segBar);

    this._scrollEl = document.createElement('div');
    this._scrollEl.className = 'dlp-scroll';

    this._panes.sync = this._buildSyncPane();
    this._panes.chunk = this._buildChunkPane();
    this._panes.backup = this._buildBackupPane();

    this._scrollEl.append(this._panes.sync, this._panes.chunk, this._panes.backup);
    this.el.append(subtabsWrap, this._scrollEl);

    this.selectSubtab('sync');
  }

  setPlatformDisplayName(name) {
    const clean = String(name || '').trim() || 'streaming';
    if (clean === this._platformDisplayName) return;
    this._platformDisplayName = clean;
    if (this._aiTipHowBodyNode) {
      this._aiTipHowBodyNode.nodeValue = t(
        'apiAiTipHowBody',
        [this._platformDisplayName],
        'Samples 8.5 seconds of $PLATFORM$ tab audio without interruption and combines AI audio analysis with 300–3400Hz voice energy onset detection (10ms) to align subtitle timing.'
      );
    }
  }

  selectSubtab(id) {
    const next = id === 'chunk' ? 'chunk' : id === 'backup' ? 'backup' : 'sync';
    this._activeSubtab = next;
    this._dismissClearCacheConfirm();

    for (const key of ['sync', 'chunk', 'backup']) {
      const active = key === next;
      const tab = this._subtabs[key];
      if (tab) {
        tab.btn.classList.toggle('is-active', active);
        tab.btn.setAttribute('aria-selected', String(active));
      }
      if (this._panes[key]) {
        this._panes[key].style.display = active ? '' : 'none';
      }
    }

    if (next === 'backup') {
      this.refreshBackupStats();
    }

    if (this._scrollEl) {
      this._scrollEl.scrollTop = 0;
    }
  }

  _buildProviderField(feature, onChange) {
    const field = document.createElement('div');
    field.className = 'dlp-field';

    const labelRow = document.createElement('div');
    labelRow.className = 'dlp-field-row';
    const label = document.createElement('span');
    label.className = 'dlp-field-label';
    label.textContent = t('apiProviderLabel', undefined, 'Provider');

    const badge = document.createElement('span');
    badge.className = 'dlp-api-provider-badge is-free';

    labelRow.append(label, badge);

    const select = document.createElement('select');
    select.className = 'dlp-select';
    for (const meta of getProvidersForFeature(feature)) {
      const opt = document.createElement('option');
      opt.value = meta.id;
      opt.textContent = feature === 'sync' ? meta.syncLabel : meta.chunkLabel;
      select.appendChild(opt);
    }
    select.addEventListener('change', () => onChange(select.value));

    field.append(labelRow, select);
    return { field, select, badge };
  }

  _updateProviderBadge(badgeEl, providerId) {
    const meta = getProviderMeta(providerId);
    badgeEl.textContent = meta.badgeLabel;
    badgeEl.className = `dlp-api-provider-badge is-${meta.badgeType}`;
  }

  _buildApiKeyField({ allowSyncKeyImport = false, onImportSyncKey = null, onInput = null } = {}) {
    const keyField = document.createElement('div');
    keyField.className = 'dlp-field';

    const keyLabelRow = document.createElement('div');
    keyLabelRow.className = 'dlp-field-row dlp-field-row-inline dlp-api-key-header';
    const keyLabel = document.createElement('span');
    keyLabel.className = 'dlp-field-label';
    keyLabel.textContent = t('apiKeyShortLabel', undefined, 'API Key');
    const keyStateVal = document.createElement('span');
    keyStateVal.className = 'dlp-field-val';
    keyStateVal.textContent = t('apiKeyUnset', undefined, 'Not set');

    // Right-aligned inline action group on the exact same baseline as "Get API Key ↗" (0px vertical shift)
    const actionsGroup = document.createElement('div');
    actionsGroup.className = 'dlp-api-key-actions';

    let importBtn = null;
    let actionSep = null;
    if (allowSyncKeyImport) {
      importBtn = document.createElement('button');
      importBtn.type = 'button';
      importBtn.className = 'dlp-api-import-btn';
      importBtn.textContent = t('apiUseSyncKeyBtn', undefined, 'Use Sync Key');
      importBtn.title = t('apiUseSyncKeyTitle', undefined, 'Copy the saved API key from AI Sync');
      importBtn.hidden = true;
      importBtn.addEventListener('click', () => {
        if (onImportSyncKey) onImportSyncKey();
      });

      actionSep = document.createElement('span');
      actionSep.className = 'dlp-api-action-sep';
      actionSep.setAttribute('aria-hidden', 'true');
      actionSep.textContent = '·';
      actionSep.hidden = true;

      actionsGroup.append(importBtn, actionSep);
    }

    const issueLink = createKeyIssueLink(getProviderMeta('gemini'));
    actionsGroup.appendChild(issueLink);

    keyLabelRow.append(keyLabel, keyStateVal, actionsGroup);

    const keyInputRow = document.createElement('div');
    keyInputRow.className = 'dlp-api-input-row';
    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.className = 'dlp-hex-input';
    keyInput.placeholder = 'AIzaSy...';
    keyInput.autocomplete = 'off';
    keyInput.spellcheck = false;
    if (onInput) {
      keyInput.addEventListener('input', () => onInput(keyInput.value));
    }

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'dlp-btn dlp-icon-btn';
    const renderEyeBtn = (visible) => {
      eyeBtn.textContent = '';
      eyeBtn.appendChild(createEyeIconSvg(visible));
      const label = visible
        ? t('apiKeyHide', undefined, 'Hide API key')
        : t('apiKeyShow', undefined, 'Show API key');
      eyeBtn.title = label;
      eyeBtn.setAttribute('aria-label', label);
      eyeBtn.setAttribute('aria-pressed', String(visible));
      eyeBtn.classList.toggle('is-active', visible);
    };
    renderEyeBtn(false);
    eyeBtn.addEventListener('click', () => {
      const nextVisible = keyInput.type === 'password';
      keyInput.type = nextVisible ? 'text' : 'password';
      renderEyeBtn(nextVisible);
    });

    keyInputRow.append(keyInput, eyeBtn);
    keyField.append(keyLabelRow, keyInputRow);

    return { keyField, keyStateVal, keyInput, eyeBtn, issueLink, importBtn, actionSep };
  }

  _updateKeyFieldForProvider(parts, providerId, savedKeyForProvider) {
    const meta = getProviderMeta(providerId);
    parts.keyInput.placeholder = meta.keyPlaceholder;
    parts.issueLink.href = meta.keyUrl;
    parts.issueLink.title = t(
      'apiGetKeyTitleProvider',
      [meta.displayName],
      `Get an API key for ${meta.displayName}`
    );
    parts.keyStateVal.textContent = savedKeyForProvider
      ? t('apiKeySaved', undefined, 'Saved')
      : t('apiKeyUnset', undefined, 'Not set');
  }

  _populateModelOptions(selectEl, feature, providerId, selectedModel) {
    const models = getModelsForProvider(feature, providerId);
    selectEl.textContent = '';

    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      selectEl.appendChild(opt);
    }

    const customOpt = document.createElement('option');
    customOpt.value = CUSTOM_MODEL_VALUE;
    customOpt.textContent = t('apiModelCustomOption', undefined, 'Custom model ID…');
    selectEl.appendChild(customOpt);

    const cleanModel = String(selectedModel || '').trim() || getDefaultModelForProvider(feature, providerId);
    if (isPresetModel(feature, providerId, cleanModel)) {
      selectEl.value = cleanModel;
      return { isCustom: false, customValue: '' };
    }
    selectEl.value = CUSTOM_MODEL_VALUE;
    return { isCustom: true, customValue: cleanModel };
  }

  _updateModelMetaUi(feature, providerId, selectEl, customInputEl, descEl) {
    const meta = getProviderMeta(providerId);
    const isCustom = selectEl.value === CUSTOM_MODEL_VALUE;
    customInputEl.hidden = !isCustom;
    customInputEl.placeholder =
      feature === 'sync'
        ? meta.customModelPlaceholderSync || 'model-id'
        : meta.customModelPlaceholderChunk || 'model-id';

    if (isCustom) {
      descEl.textContent =
        feature === 'sync'
          ? t(
              'apiModelCustomDescSync',
              [meta.displayName],
              `Enter a supported ${meta.displayName} speech-to-text (STT) model ID directly.`
            )
          : t(
              'apiModelCustomDescChunk',
              [meta.displayName],
              `Enter a supported ${meta.displayName} text model ID directly.`
            );
      return;
    }

    const found = findModelMeta(feature, providerId, selectEl.value);
    descEl.textContent = found ? found.description : '';
  }

  _getSavedProviderEntry(feature, providerId) {
    const cfg = feature === 'sync' ? this._latestSettings?.aiSync : this._latestSettings?.chunkApi;
    const pid = normalizeProviderId(feature, providerId);
    const entry = cfg?.providerConfigs?.[pid];
    if (entry && typeof entry === 'object') {
      return {
        apiKey: typeof entry.apiKey === 'string' ? entry.apiKey : '',
        model: typeof entry.model === 'string' && entry.model ? entry.model : getDefaultModelForProvider(feature, pid),
      };
    }
    if (cfg && normalizeProviderId(feature, cfg.provider) === pid) {
      return {
        apiKey: typeof cfg.apiKey === 'string' ? cfg.apiKey : '',
        model: typeof cfg.model === 'string' && cfg.model ? cfg.model : getDefaultModelForProvider(feature, pid),
      };
    }
    return {
      apiKey: '',
      model: getDefaultModelForProvider(feature, pid),
    };
  }

  _refreshChunkImportBtnVisibility() {
    if (!this._chunkKeyParts?.importBtn || !this._chunkKeyParts?.actionSep) return;
    const chunkProvider = this._selectedChunkProvider;
    const syncEntry = this._getSavedProviderEntry('sync', chunkProvider);
    const syncSupportsSameProvider =
      chunkProvider === 'gemini' || chunkProvider === 'openai';
    const currentInput = this._chunkKeyInput ? this._chunkKeyInput.value.trim() : '';
    const canImport = Boolean(syncSupportsSameProvider && syncEntry.apiKey && !currentInput);

    this._chunkKeyParts.importBtn.hidden = !canImport;
    this._chunkKeyParts.actionSep.hidden = !canImport;
  }

  _handleImportSyncKey() {
    const chunkProvider = this._selectedChunkProvider;
    const syncEntry = this._getSavedProviderEntry('sync', chunkProvider);
    if (!syncEntry.apiKey) return;
    this._chunkKeyInput.value = syncEntry.apiKey;
    this._refreshChunkImportBtnVisibility();
    const meta = getProviderMeta(chunkProvider);
    this.showChunkNotice(
      t(
        'apiFeedbackImportedSyncKey',
        [meta.shortName],
        `Copied ${meta.shortName} key from AI Sync. Click Save to apply.`
      ),
      'ok'
    );
  }

  _applySyncProviderSelection(providerId, { loadSaved = true } = {}) {
    const pid = normalizeProviderId('sync', providerId);
    this._selectedSyncProvider = pid;
    this._syncProviderSelect.value = pid;
    this._updateProviderBadge(this._syncProviderBadge, pid);

    const saved = this._getSavedProviderEntry('sync', pid);
    if (loadSaved) {
      this._keyInput.value = saved.apiKey;
      const modelRes = this._populateModelOptions(this._modelSelect, 'sync', pid, saved.model);
      this._syncCustomModelInput.value = modelRes.customValue;
    } else {
      const currentModel = this._getEffectiveSyncModel() || saved.model;
      const modelRes = this._populateModelOptions(this._modelSelect, 'sync', pid, currentModel);
      this._syncCustomModelInput.value = modelRes.customValue;
    }

    this._updateKeyFieldForProvider(this._syncKeyParts, pid, saved.apiKey);
    this._updateModelMetaUi(
      'sync',
      pid,
      this._modelSelect,
      this._syncCustomModelInput,
      this._modelDesc
    );
  }

  _applyChunkProviderSelection(providerId, { loadSaved = true } = {}) {
    const pid = normalizeProviderId('chunk', providerId);
    this._selectedChunkProvider = pid;
    this._chunkProviderSelect.value = pid;
    this._updateProviderBadge(this._chunkProviderBadge, pid);

    const saved = this._getSavedProviderEntry('chunk', pid);
    if (loadSaved) {
      this._chunkKeyInput.value = saved.apiKey;
      const modelRes = this._populateModelOptions(this._chunkModelSelect, 'chunk', pid, saved.model);
      this._chunkCustomModelInput.value = modelRes.customValue;
    } else {
      const currentModel = this._getEffectiveChunkModel() || saved.model;
      const modelRes = this._populateModelOptions(this._chunkModelSelect, 'chunk', pid, currentModel);
      this._chunkCustomModelInput.value = modelRes.customValue;
    }

    this._updateKeyFieldForProvider(this._chunkKeyParts, pid, saved.apiKey);
    this._updateModelMetaUi(
      'chunk',
      pid,
      this._chunkModelSelect,
      this._chunkCustomModelInput,
      this._chunkModelDesc
    );
    this._refreshChunkImportBtnVisibility();
  }

  _getEffectiveSyncModel() {
    if (this._modelSelect.value === CUSTOM_MODEL_VALUE) {
      return this._syncCustomModelInput.value.trim();
    }
    return this._modelSelect.value;
  }

  _getEffectiveChunkModel() {
    if (this._chunkModelSelect.value === CUSTOM_MODEL_VALUE) {
      return this._chunkCustomModelInput.value.trim();
    }
    return this._chunkModelSelect.value;
  }

  _buildSyncPane() {
    const list = document.createElement('div');
    list.className = 'dlp-section-list';

    // Card 1: AI Sync API Settings
    const apiCard = document.createElement('section');
    apiCard.className = 'dlp-card';

    const cardHeader = document.createElement('div');
    cardHeader.className = 'dlp-card-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'dlp-card-title';
    const titleText = document.createElement('span');
    titleText.textContent = t('apiAiSyncCardTitle', undefined, 'AI Sync API Settings');
    const tag = document.createElement('span');
    tag.className = 'dlp-card-tag';
    tag.textContent = 'AI SYNC';
    titleWrap.append(titleText, tag);
    cardHeader.appendChild(titleWrap);

    const providerParts = this._buildProviderField('sync', (nextProvider) => {
      this._applySyncProviderSelection(nextProvider, { loadSaved: true });
    });
    this._syncProviderSelect = providerParts.select;
    this._syncProviderBadge = providerParts.badge;

    this._syncKeyParts = this._buildApiKeyField({});
    this._keyStateVal = this._syncKeyParts.keyStateVal;
    this._keyInput = this._syncKeyParts.keyInput;

    const modelField = document.createElement('div');
    modelField.className = 'dlp-field';
    const modelLabelRow = document.createElement('div');
    modelLabelRow.className = 'dlp-field-row';
    const modelLabel = document.createElement('span');
    modelLabel.className = 'dlp-field-label';
    modelLabel.textContent = t('apiModelLabel', undefined, 'Model');
    modelLabelRow.appendChild(modelLabel);

    this._modelSelect = document.createElement('select');
    this._modelSelect.className = 'dlp-select';

    this._syncCustomModelInput = document.createElement('input');
    this._syncCustomModelInput.type = 'text';
    this._syncCustomModelInput.className = 'dlp-hex-input dlp-api-custom-model';
    this._syncCustomModelInput.autocomplete = 'off';
    this._syncCustomModelInput.spellcheck = false;
    this._syncCustomModelInput.hidden = true;

    this._modelDesc = document.createElement('div');
    this._modelDesc.className = 'dlp-api-desc';

    this._modelSelect.addEventListener('change', () => {
      this._updateModelMetaUi(
        'sync',
        this._selectedSyncProvider,
        this._modelSelect,
        this._syncCustomModelInput,
        this._modelDesc
      );
      if (this._modelSelect.value === CUSTOM_MODEL_VALUE) {
        this._syncCustomModelInput.focus();
      }
    });

    modelField.append(modelLabelRow, this._modelSelect, this._syncCustomModelInput, this._modelDesc);

    const btnRow = document.createElement('div');
    btnRow.className = 'dlp-hotkey-actions';

    this._saveBtn = document.createElement('button');
    this._saveBtn.type = 'button';
    this._saveBtn.className = 'dlp-btn dlp-btn-primary';
    this._saveBtn.textContent = t('apiBtnSave', undefined, 'Save');
    this._saveBtn.addEventListener('click', () => this._handleSaveSync());

    this._testBtn = document.createElement('button');
    this._testBtn.type = 'button';
    this._testBtn.className = 'dlp-btn';
    this._testBtn.textContent = t('apiBtnTest', undefined, 'Test Connection');
    this._testBtn.addEventListener('click', () => this._handleTestSync());

    btnRow.append(this._saveBtn, this._testBtn);

    this._feedbackEl = document.createElement('div');
    this._feedbackEl.className = 'dlp-api-feedback';

    apiCard.append(
      cardHeader,
      providerParts.field,
      this._syncKeyParts.keyField,
      modelField,
      btnRow,
      this._feedbackEl
    );

    this._applySyncProviderSelection(DEFAULT_AI_SYNC_PROVIDER, { loadSaved: true });

    // Card 2: AI Auto-Sync Status
    const syncCard = document.createElement('section');
    syncCard.className = 'dlp-card';

    const syncHeader = document.createElement('div');
    syncHeader.className = 'dlp-card-header';
    const syncTitle = document.createElement('div');
    syncTitle.className = 'dlp-card-title';
    syncTitle.textContent = t('apiAiStatusCardTitle', undefined, 'AI Auto-Sync Status');
    syncHeader.appendChild(syncTitle);

    this._aiStatusSummary = document.createElement('div');
    this._aiStatusSummary.className = 'dlp-api-status-box';
    this._aiStatusSummary.textContent = t(
      'apiAiStatusOff',
      undefined,
      'AI Auto-Sync is off (turn on the top AI Sync switch to re-apply)'
    );

    this._runNowBtn = document.createElement('button');
    this._runNowBtn.type = 'button';
    this._runNowBtn.className = 'dlp-btn dlp-btn-primary';
    this._runNowBtn.textContent = t('apiRunAiSyncBtn', undefined, 'Run AI Auto-Sync Now (0.01s)');
    this._runNowBtn.addEventListener('click', () => this._handleRunNow());

    syncCard.append(syncHeader, this._aiStatusSummary, this._runNowBtn);

    // Tip box
    const tip = document.createElement('div');
    tip.className = 'dlp-tip-box';
    const howTip = createTipParagraph(
      t('apiAiTipHowTitle', undefined, 'How it works: '),
      t(
        'apiAiTipHowBody',
        [this._platformDisplayName],
        'Samples 8.5 seconds of $PLATFORM$ tab audio without interruption and combines AI audio analysis with 300–3400Hz voice energy onset detection (10ms) to align subtitle timing.'
      )
    );
    this._aiTipHowBodyNode = howTip.bodyNode;

    const customModelTip = createTipParagraph(
      t('apiAiTipCustomModelTitle', undefined, 'Custom model ID: '),
      t(
        'apiAiTipCustomModelBody',
        undefined,
        'Supports audio/speech-to-text (STT) model IDs only (e.g. whisper-large-v3-turbo, whisper-1). Text-only models (such as llama-* or gpt-oss-*) cannot align audio—use Custom model ID only for newly released speech models.'
      )
    );

    const secTip = createTipParagraph(
      t('apiAiTipSecTitle', undefined, 'Privacy: '),
      t(
        'apiAiTipSecBody',
        undefined,
        'Your API keys stay strictly in local browser storage (chrome.storage.local) and are sent only to the official API of your chosen provider.'
      )
    );
    tip.append(howTip.p, customModelTip.p, secTip.p);

    list.append(apiCard, syncCard, tip);
    return list;
  }

  _buildChunkPane() {
    const list = document.createElement('div');
    list.className = 'dlp-section-list';

    // Card 1: AI Chunk API Settings
    const chunkCard = document.createElement('section');
    chunkCard.className = 'dlp-card';

    const header = document.createElement('div');
    header.className = 'dlp-card-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'dlp-card-title';
    const titleText = document.createElement('span');
    titleText.textContent = t('apiChunkCardTitle', undefined, 'AI Chunk API Settings');
    const tag = document.createElement('span');
    tag.className = 'dlp-card-tag';
    tag.textContent = 'AI CHUNK';
    titleWrap.append(titleText, tag);
    header.appendChild(titleWrap);

    const providerParts = this._buildProviderField('chunk', (nextProvider) => {
      this._applyChunkProviderSelection(nextProvider, { loadSaved: true });
    });
    this._chunkProviderSelect = providerParts.select;
    this._chunkProviderBadge = providerParts.badge;

    this._chunkKeyParts = this._buildApiKeyField({
      allowSyncKeyImport: true,
      onImportSyncKey: () => this._handleImportSyncKey(),
      onInput: () => this._refreshChunkImportBtnVisibility(),
    });
    this._chunkKeyStateVal = this._chunkKeyParts.keyStateVal;
    this._chunkKeyInput = this._chunkKeyParts.keyInput;

    const modelField = document.createElement('div');
    modelField.className = 'dlp-field';
    const modelLabelRow = document.createElement('div');
    modelLabelRow.className = 'dlp-field-row';
    const modelLabel = document.createElement('span');
    modelLabel.className = 'dlp-field-label';
    modelLabel.textContent = t('apiModelLabel', undefined, 'Model');
    modelLabelRow.appendChild(modelLabel);

    this._chunkModelSelect = document.createElement('select');
    this._chunkModelSelect.className = 'dlp-select';

    this._chunkCustomModelInput = document.createElement('input');
    this._chunkCustomModelInput.type = 'text';
    this._chunkCustomModelInput.className = 'dlp-hex-input dlp-api-custom-model';
    this._chunkCustomModelInput.autocomplete = 'off';
    this._chunkCustomModelInput.spellcheck = false;
    this._chunkCustomModelInput.hidden = true;

    this._chunkModelDesc = document.createElement('div');
    this._chunkModelDesc.className = 'dlp-api-desc';

    this._chunkModelSelect.addEventListener('change', () => {
      this._updateModelMetaUi(
        'chunk',
        this._selectedChunkProvider,
        this._chunkModelSelect,
        this._chunkCustomModelInput,
        this._chunkModelDesc
      );
      if (this._chunkModelSelect.value === CUSTOM_MODEL_VALUE) {
        this._chunkCustomModelInput.focus();
      }
    });

    modelField.append(
      modelLabelRow,
      this._chunkModelSelect,
      this._chunkCustomModelInput,
      this._chunkModelDesc
    );

    const btnRow = document.createElement('div');
    btnRow.className = 'dlp-hotkey-actions';

    this._chunkSaveBtn = document.createElement('button');
    this._chunkSaveBtn.type = 'button';
    this._chunkSaveBtn.className = 'dlp-btn dlp-btn-primary';
    this._chunkSaveBtn.textContent = t('apiBtnSave', undefined, 'Save');
    this._chunkSaveBtn.addEventListener('click', () => this._handleSaveChunk());

    this._chunkTestBtn = document.createElement('button');
    this._chunkTestBtn.type = 'button';
    this._chunkTestBtn.className = 'dlp-btn';
    this._chunkTestBtn.textContent = t('apiBtnTest', undefined, 'Test Connection');
    this._chunkTestBtn.addEventListener('click', () => this._handleTestChunk());

    btnRow.append(this._chunkSaveBtn, this._chunkTestBtn);

    this._chunkFeedbackEl = document.createElement('div');
    this._chunkFeedbackEl.className = 'dlp-api-feedback';

    chunkCard.append(
      header,
      providerParts.field,
      this._chunkKeyParts.keyField,
      modelField,
      btnRow,
      this._chunkFeedbackEl
    );

    this._applyChunkProviderSelection(DEFAULT_CHUNK_PROVIDER, { loadSaved: true });

    // Card 2: Pre-Analysis & Search Tab Options
    const optCard = document.createElement('section');
    optCard.className = 'dlp-card';

    const optHeader = document.createElement('div');
    optHeader.className = 'dlp-card-header';
    const optTitle = document.createElement('div');
    optTitle.className = 'dlp-card-title';
    optTitle.textContent = t('apiChunkOptCardTitle', undefined, 'Pre-Analysis & Search Tab Options');
    optHeader.appendChild(optTitle);

    const checkRow = document.createElement('label');
    checkRow.className = 'dlp-check-row';
    this._autoPreprocessCheck = document.createElement('input');
    this._autoPreprocessCheck.type = 'checkbox';
    this._autoPreprocessCheck.checked = true;
    this._autoPreprocessCheck.addEventListener('change', () => {
      if (this._onUpdateChunkOptions) {
        this._onUpdateChunkOptions({ autoPreprocess: this._autoPreprocessCheck.checked });
      }
    });
    const checkLabel = document.createElement('span');
    checkLabel.textContent = t(
      'apiChunkAutoLabel',
      undefined,
      'Auto-analyze new chunks (off: cached chunks only)'
    );
    checkRow.append(this._autoPreprocessCheck, checkLabel);

    const promptRow = document.createElement('label');
    promptRow.className = 'dlp-check-row';
    this._promptOnCachedCheck = document.createElement('input');
    this._promptOnCachedCheck.type = 'checkbox';
    this._promptOnCachedCheck.checked = true;
    this._promptOnCachedCheck.addEventListener('change', () => {
      if (this._onUpdateChunkOptions) {
        this._onUpdateChunkOptions({ promptOnCachedEpisode: this._promptOnCachedCheck.checked });
      }
    });
    const promptLabel = document.createElement('span');
    promptLabel.textContent = t(
      'apiChunkPromptLabel',
      undefined,
      'Ask before reusing cached chunks on rewatch'
    );
    promptRow.append(this._promptOnCachedCheck, promptLabel);

    const actionsStack = document.createElement('div');
    actionsStack.className = 'dlp-chunk-actions-stack';

    this._continueChunkBtn = document.createElement('button');
    this._continueChunkBtn.type = 'button';
    this._continueChunkBtn.className = 'dlp-btn dlp-btn-primary';
    this._continueChunkBtn.textContent = t('apiContinueChunkBtn', undefined, 'Continue Chunk Analysis');
    this._continueChunkBtn.addEventListener('click', () => this._handleContinueChunk());

    const actionRow = document.createElement('div');
    actionRow.className = 'dlp-hotkey-actions';

    this._reanalyzeBtn = document.createElement('button');
    this._reanalyzeBtn.type = 'button';
    this._reanalyzeBtn.className = 'dlp-btn';
    this._reanalyzeBtn.textContent = t('apiReanalyzeEpBtn', undefined, 'Re-analyze Chunks');
    this._reanalyzeBtn.addEventListener('click', () => this._handleReanalyzeEpisode());

    this._clearCacheBtn = document.createElement('button');
    this._clearCacheBtn.type = 'button';
    this._clearCacheBtn.className = 'dlp-btn';
    this._clearCacheBtn.textContent = t('apiClearCacheBtn', undefined, 'Reset All Cache');
    this._clearCacheBtn.addEventListener('click', () => this._handleClearChunkCache());

    actionRow.append(this._reanalyzeBtn, this._clearCacheBtn);
    actionsStack.append(this._continueChunkBtn, actionRow);

    this._clearConfirmBox = document.createElement('div');
    this._clearConfirmBox.className = 'dlp-cache-confirm-box';
    const confirmText = document.createElement('p');
    confirmText.className = 'dlp-cache-confirm-text';
    confirmText.textContent = t(
      'apiClearCacheConfirmText',
      undefined,
      'Delete all saved chunk cache across all platforms? (Bookmarks, AI Sync, API keys & settings are kept)'
    );
    const confirmActions = document.createElement('div');
    confirmActions.className = 'dlp-hotkey-actions';
    this._clearConfirmCancelBtn = document.createElement('button');
    this._clearConfirmCancelBtn.type = 'button';
    this._clearConfirmCancelBtn.className = 'dlp-btn';
    this._clearConfirmCancelBtn.textContent = t('apiClearCacheConfirmCancel', undefined, 'Cancel');
    this._clearConfirmCancelBtn.addEventListener('click', () => this._dismissClearCacheConfirm());
    this._clearConfirmYesBtn = document.createElement('button');
    this._clearConfirmYesBtn.type = 'button';
    this._clearConfirmYesBtn.className = 'dlp-btn dlp-btn-danger';
    this._clearConfirmYesBtn.textContent = t('apiClearCacheConfirmYes', undefined, 'Delete All');
    this._clearConfirmYesBtn.addEventListener('click', () => this._executeClearChunkCache());
    confirmActions.append(this._clearConfirmCancelBtn, this._clearConfirmYesBtn);
    this._clearConfirmBox.append(confirmText, confirmActions);

    this._cacheFeedbackEl = document.createElement('div');
    this._cacheFeedbackEl.className = 'dlp-api-feedback';

    const tabModeField = document.createElement('div');
    tabModeField.className = 'dlp-field';
    const tabModeLabelRow = document.createElement('div');
    tabModeLabelRow.className = 'dlp-field-row';
    const tabModeLabel = document.createElement('span');
    tabModeLabel.className = 'dlp-field-label';
    tabModeLabel.textContent = t('apiSearchTabLabel', undefined, 'Search tab behavior');
    tabModeLabelRow.appendChild(tabModeLabel);

    const seg = document.createElement('div');
    seg.className = 'dlp-segmented';
    this._tabReuseBtn = document.createElement('button');
    this._tabReuseBtn.type = 'button';
    this._tabReuseBtn.className = 'dlp-seg-btn is-active';
    this._tabReuseBtn.textContent = t('apiSearchTabReuse', undefined, 'Reuse 1 Search Tab');
    this._tabReuseBtn.addEventListener('click', () => {
      if (this._onUpdateChunkOptions) this._onUpdateChunkOptions({ searchTabMode: 'reuse' });
    });

    this._tabNewBtn = document.createElement('button');
    this._tabNewBtn.type = 'button';
    this._tabNewBtn.className = 'dlp-seg-btn';
    this._tabNewBtn.textContent = t('apiSearchTabNew', undefined, 'Open New Tab');
    this._tabNewBtn.addEventListener('click', () => {
      if (this._onUpdateChunkOptions) this._onUpdateChunkOptions({ searchTabMode: 'new' });
    });

    seg.append(this._tabReuseBtn, this._tabNewBtn);
    tabModeField.append(tabModeLabelRow, seg);

    optCard.append(
      optHeader,
      checkRow,
      promptRow,
      actionsStack,
      this._clearConfirmBox,
      this._cacheFeedbackEl,
      tabModeField
    );

    // Card 3: Chunk Display Filter
    const filterCard = document.createElement('section');
    filterCard.className = 'dlp-card';

    const filterHeader = document.createElement('div');
    filterHeader.className = 'dlp-card-header';
    const filterTitle = document.createElement('div');
    filterTitle.className = 'dlp-card-title';
    filterTitle.textContent = t('apiChunkFilterCardTitle', undefined, 'Chunk Display Filter');
    this._filterPresetBadge = document.createElement('span');
    this._filterPresetBadge.className = 'dlp-card-tag dlp-filter-badge';
    this._filterPresetBadge.textContent = getFilterPresetLabel(DEFAULT_CHUNK_FILTER.preset);
    filterHeader.append(filterTitle, this._filterPresetBadge);

    const presetSeg = document.createElement('div');
    presetSeg.className = 'dlp-segmented dlp-segmented-3';
    const presetDefs = [
      { id: 'all', label: t('apiChunkFilterPresetAll', undefined, 'All') },
      { id: 'immersion', label: t('apiChunkFilterPresetImmersion', undefined, 'Immersion') },
      { id: 'minimal', label: t('apiChunkFilterPresetMinimal', undefined, 'Core Only') },
    ];
    for (const p of presetDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dlp-seg-btn';
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        if (this._onSaveChunkFilter) {
          this._onSaveChunkFilter({ preset: p.id });
        }
      });
      this._filterPresetBtns[p.id] = btn;
      presetSeg.appendChild(btn);
    }

    this._filterAccordionBtn = document.createElement('button');
    this._filterAccordionBtn.type = 'button';
    this._filterAccordionBtn.className = 'dlp-filter-accordion-btn';
    this._filterAccordionBtn.setAttribute('aria-expanded', 'false');

    const accLabel = document.createElement('span');
    accLabel.textContent = t('apiChunkFilterDetailToggle', undefined, 'Filter Categories');
    const accRight = document.createElement('span');
    accRight.className = 'dlp-filter-accordion-right';
    this._filterCountEl = document.createElement('span');
    this._filterCountEl.className = 'dlp-filter-count';
    this._filterCountEl.textContent = '3/4';
    accRight.append(this._filterCountEl, createChevronIconSvg());
    this._filterAccordionBtn.append(accLabel, accRight);

    this._filterAccordionBody = document.createElement('div');
    this._filterAccordionBody.className = 'dlp-filter-accordion-body';

    this._filterAccordionBtn.addEventListener('click', () => {
      this._filterAccordionOpen = !this._filterAccordionOpen;
      this._filterAccordionBtn.classList.toggle('is-open', this._filterAccordionOpen);
      this._filterAccordionBtn.setAttribute('aria-expanded', String(this._filterAccordionOpen));
      this._filterAccordionBody.classList.toggle('is-open', this._filterAccordionOpen);
    });

    const catDefs = [
      {
        key: 'idiom_phrasal',
        title: t('apiChunkFilterCatIdiomTitle', undefined, 'Phrasal Verbs · Idioms · Collocations'),
        desc: t('apiChunkFilterCatIdiomDesc', undefined, 'e.g. put up with, worth a shot, make sense'),
      },
      {
        key: 'spoken_expr',
        title: t('apiChunkFilterCatSpokenTitle', undefined, 'Spoken Expressions · Exclamations'),
        desc: t('apiChunkFilterCatSpokenDesc', undefined, 'e.g. What the hell, Fair enough, Beats me'),
      },
      {
        key: 'cultural_icon',
        title: t('apiChunkFilterCatCulturalTitle', undefined, 'Famous People · Cultural Icons'),
        desc: t('apiChunkFilterCatCulturalDesc', undefined, 'e.g. Albert Einstein, Shakespeare, Taylor Swift'),
      },
      {
        key: 'advanced_vocab',
        title: t('apiChunkFilterCatVocabTitle', undefined, 'Advanced Vocab · Uncommon Words'),
        desc: t('apiChunkFilterCatVocabDesc', undefined, 'e.g. grenade, splintery, chandelier'),
      },
    ];

    for (const def of catDefs) {
      const row = document.createElement('label');
      row.className = 'dlp-check-row dlp-filter-check-row';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = Boolean(DEFAULT_CHUNK_FILTER.categories[def.key]);
      chk.addEventListener('change', () => {
        if (this._onSaveChunkFilter) {
          this._onSaveChunkFilter({ categories: { [def.key]: chk.checked } });
        }
      });
      const textWrap = document.createElement('span');
      textWrap.className = 'dlp-filter-check-text';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'dlp-filter-check-title';
      titleSpan.textContent = def.title;
      const descSpan = document.createElement('span');
      descSpan.className = 'dlp-checkbox-desc';
      descSpan.textContent = def.desc;
      textWrap.append(titleSpan, descSpan);
      row.append(chk, textWrap);
      this._filterCatChecks[def.key] = chk;
      this._filterAccordionBody.appendChild(row);
    }

    const filterHint = document.createElement('div');
    filterHint.className = 'dlp-api-desc';
    filterHint.textContent = t(
      'apiChunkFilterHint',
      undefined,
      'Filter changes apply instantly with 0 API calls. Chunks added via Alt(Option)+Hover are always shown.'
    );

    filterCard.append(
      filterHeader,
      presetSeg,
      this._filterAccordionBtn,
      this._filterAccordionBody,
      filterHint
    );

    // Bottom 4-paragraph guidance box
    const tip = document.createElement('div');
    tip.className = 'dlp-tip-box';
    tip.append(
      createTipParagraph(
        t('apiChunkTipHowTitle', undefined, 'How it works: '),
        t(
          'apiChunkTipHowBody',
          undefined,
          'Analyzes ~60 cues (2–3 min) ahead using a sliding window to minimize API usage. Analyzed episodes are cached locally so reloads and rewatches use 0 API calls.'
        )
      ).p,
      createTipParagraph(
        t('apiChunkTipHoverTitle', undefined, 'Hover tips: '),
        t(
          'apiChunkTipHoverBody',
          undefined,
          "Hover underlined chunks for instant definitions. Hold Alt(Option)+Hover to analyze & add words/phrases, Shift+Hover to remove a chunk, or Ctrl+Hover to clear a word/chunk's cache for fresh Alt(Option)+Hover re-analysis."
        )
      ).p,
      createTipParagraph(
        t('apiChunkTipFallbackTitle', undefined, 'Independent & offline fallback: '),
        t(
          'apiChunkTipFallbackBody',
          undefined,
          'The Chunk API key is stored separately per provider from AI Sync. Without a key or when quota is reached, a built-in phrasal verb & idiom dictionary keeps Chunk Mode working.'
        )
      ).p,
      createTipParagraph(
        t('apiChunkTipCustomModelTitle', undefined, 'Custom model ID: '),
        t(
          'apiChunkTipCustomModelBody',
          undefined,
          'Enter any text model ID slug supported by your selected provider (e.g. gpt-5-mini, deepseek/deepseek-r1:free) to use newly released models without updating. Audio-only models (such as whisper-*) are not compatible.'
        )
      ).p,
      createTipParagraph(
        t('apiChunkTipCacheWarnTitle', undefined, 'Cache reset warning: '),
        t(
          'apiChunkTipCacheWarnBody',
          undefined,
          'Resetting the chunk cache deletes saved episode analyses, causing API calls (and RPM/RPD quota) to be consumed again when rewatching those episodes.'
        ),
        { warn: true }
      ).p
    );

    list.append(chunkCard, optCard, filterCard, tip);
    return list;
  }

  _buildBackupPane() {
    const list = document.createElement('div');
    list.className = 'dlp-section-list';

    // Card 1: Data Backup & Restore
    const backupCard = document.createElement('section');
    backupCard.className = 'dlp-card';

    const backupHeader = document.createElement('div');
    backupHeader.className = 'dlp-card-header';
    const backupTitleWrap = document.createElement('div');
    backupTitleWrap.className = 'dlp-card-title';
    const backupTitleText = document.createElement('span');
    backupTitleText.textContent = t('backupCardTitle', undefined, 'Data Backup & Restore');
    const backupTag = document.createElement('span');
    backupTag.className = 'dlp-card-tag';
    backupTag.textContent = 'JSON';
    backupTitleWrap.append(backupTitleText, backupTag);
    backupHeader.appendChild(backupTitleWrap);

    const statsBox = document.createElement('div');
    statsBox.className = 'dlp-backup-stats';
    this._backupStatsMain = document.createElement('div');
    this._backupStatsMain.className = 'dlp-backup-stats-main';
    this._backupStatsMain.textContent = t('backupStatsLoading', undefined, 'Checking saved chunks…');
    this._backupStatsBreakdown = document.createElement('div');
    this._backupStatsBreakdown.className = 'dlp-backup-stats-breakdown';
    statsBox.append(this._backupStatsMain, this._backupStatsBreakdown);

    const scopeNote = document.createElement('div');
    scopeNote.className = 'dlp-backup-scope-note';
    scopeNote.textContent = t(
      'backupScopeNote',
      undefined,
      'Includes styles, hotkeys, platform settings, provider/model names, bookmarks, AI sync offsets, and chunk cache. API keys are never exported and your local keys stay intact on restore.'
    );

    const actionRow = document.createElement('div');
    actionRow.className = 'dlp-hotkey-actions';

    this._exportBtn = document.createElement('button');
    this._exportBtn.type = 'button';
    this._exportBtn.className = 'dlp-btn dlp-btn-primary';
    this._exportBtn.textContent = t('backupExportBtn', undefined, 'Export Backup');
    this._exportBtn.addEventListener('click', () => this._handleExportBackup());

    this._importBtn = document.createElement('button');
    this._importBtn.type = 'button';
    this._importBtn.className = 'dlp-btn';
    this._importBtn.textContent = t('backupImportBtn', undefined, 'Import Backup');
    this._importBtn.addEventListener('click', () => {
      if (this._importFileInput) {
        this._importFileInput.value = '';
        this._importFileInput.click();
      }
    });

    this._importFileInput = document.createElement('input');
    this._importFileInput.type = 'file';
    this._importFileInput.accept = 'application/json,.json';
    this._importFileInput.hidden = true;
    this._importFileInput.addEventListener('change', () => {
      const file = this._importFileInput.files && this._importFileInput.files[0];
      if (file) {
        this._handleImportBackup(file);
      }
    });

    actionRow.append(this._exportBtn, this._importBtn);

    this._backupFeedbackEl = document.createElement('div');
    this._backupFeedbackEl.className = 'dlp-api-feedback';

    backupCard.append(
      backupHeader,
      statsBox,
      scopeNote,
      actionRow,
      this._importFileInput,
      this._backupFeedbackEl
    );

    // Card 2: Supported Platforms (Disney+, Netflix, YouTube optional permission)
    const platCard = document.createElement('section');
    platCard.className = 'dlp-card';

    const platHeader = document.createElement('div');
    platHeader.className = 'dlp-card-header';
    const platTitle = document.createElement('div');
    platTitle.className = 'dlp-card-title';
    platTitle.textContent = t('platformsCardTitle', undefined, 'Supported Platforms');
    platHeader.appendChild(platTitle);

    const platList = document.createElement('div');
    platList.className = 'dlp-platform-list';

    const buildStaticPlatformRow = (name) => {
      const row = document.createElement('div');
      row.className = 'dlp-platform-row';
      const info = document.createElement('div');
      info.className = 'dlp-platform-info';
      const dot = document.createElement('span');
      dot.className = 'dlp-platform-dot is-active';
      const label = document.createElement('span');
      label.className = 'dlp-platform-name';
      label.textContent = name;
      info.append(dot, label);

      const right = document.createElement('div');
      right.className = 'dlp-platform-right';
      const pill = document.createElement('span');
      pill.className = 'dlp-platform-status-pill is-active';
      pill.textContent = t('platformStatusActive', undefined, 'Active');
      right.appendChild(pill);

      row.append(info, right);
      return row;
    };

    const ytRow = document.createElement('div');
    ytRow.className = 'dlp-platform-row';
    const ytInfo = document.createElement('div');
    ytInfo.className = 'dlp-platform-info';
    this._ytDot = document.createElement('span');
    this._ytDot.className = 'dlp-platform-dot';
    const ytName = document.createElement('span');
    ytName.className = 'dlp-platform-name';
    ytName.textContent = 'YouTube';
    ytInfo.append(this._ytDot, ytName);

    const ytRight = document.createElement('div');
    ytRight.className = 'dlp-platform-right';
    this._ytStatusPill = document.createElement('span');
    this._ytStatusPill.className = 'dlp-platform-status-pill is-inactive';
    this._ytStatusPill.textContent = t('platformStatusNotConnected', undefined, 'Not connected');

    this._ytToggleBtn = document.createElement('button');
    this._ytToggleBtn.type = 'button';
    this._ytToggleBtn.className = 'dlp-btn dlp-btn-primary dlp-btn-sm';
    this._ytToggleBtn.textContent = t('platformYoutubeEnableBtn', undefined, 'Enable YouTube');
    this._ytToggleBtn.addEventListener('click', () => this._handleToggleYouTube());

    ytRight.append(this._ytToggleBtn, this._ytStatusPill);
    ytRow.append(ytInfo, ytRight);

    platList.append(
      buildStaticPlatformRow('Disney+'),
      buildStaticPlatformRow('Netflix'),
      ytRow
    );

    this._youtubeFeedbackEl = document.createElement('div');
    this._youtubeFeedbackEl.className = 'dlp-api-feedback';

    platCard.append(platHeader, platList, this._youtubeFeedbackEl);

    // Tip box
    const tip = document.createElement('div');
    tip.className = 'dlp-tip-box';
    tip.append(
      createTipParagraph(
        t('backupTipSecurityTitle', undefined, 'API Key Security: '),
        t(
          'backupTipSecurityBody',
          undefined,
          'Backup files exclude all API keys for safety while keeping your selected AI providers and model names. Restoring never overwrites locally saved API keys.'
        )
      ).p,
      createTipParagraph(
        t('backupTipStorageTitle', undefined, 'Local Unlimited Storage: '),
        t(
          'backupTipStorageBody',
          undefined,
          'Chunk caches are stored locally in IndexedDB with no 10MB cap, and are removed if you uninstall the extension or Chrome. Export periodically to keep your study history safe.'
        )
      ).p,
      createTipParagraph(
        t('backupTipYoutubeTitle', undefined, 'YouTube Optional Access: '),
        t(
          'backupTipYoutubeBody',
          undefined,
          'YouTube support uses Chrome optional permissions and only activates on youtube.com watch/live pages when enabled (Shorts excluded).'
        )
      ).p
    );

    list.append(backupCard, platCard, tip);
    return list;
  }

  _showBackupFeedback(message, variant = 'info') {
    if (!this._backupFeedbackEl) return;
    this._backupFeedbackEl.textContent = message;
    this._backupFeedbackEl.className = `dlp-api-feedback is-visible is-${variant}`;
  }

  showYouTubeFeedback(message, variant = 'info') {
    if (!this._youtubeFeedbackEl) return;
    if (!message) {
      this._youtubeFeedbackEl.textContent = '';
      this._youtubeFeedbackEl.className = 'dlp-api-feedback';
      return;
    }
    this._youtubeFeedbackEl.textContent = message;
    this._youtubeFeedbackEl.className = `dlp-api-feedback is-visible is-${variant}`;
  }

  async refreshBackupStats() {
    if (!this._onGetBackupStats || !this._backupStatsMain) return;
    try {
      const stats = await this._onGetBackupStats();
      if (!stats || !stats.ok) return;
      const total = Number(stats.totalEpisodes) || 0;
      const totalCues = Number(stats.totalCues) || 0;
      const by = stats.byPlatform || {};
      this._backupStatsMain.textContent =
        total > 0
          ? t(
              'backupStatsSummary',
              [String(total), String(totalCues)],
              `Saved chunks: ${total} episodes (${totalCues} cues)`
            )
          : t('backupStatsEmpty', undefined, 'No saved chunk episodes yet');

      this._backupStatsBreakdown.textContent = '';
      const entries = [
        { label: 'Disney+', count: Number(by.disney) || 0 },
        { label: 'Netflix', count: Number(by.netflix) || 0 },
        { label: 'YouTube', count: Number(by.youtube) || 0 },
      ];
      for (const item of entries) {
        const pill = document.createElement('span');
        pill.className = 'dlp-backup-stat-pill';
        pill.textContent = `${item.label} ${item.count}`;
        this._backupStatsBreakdown.appendChild(pill);
      }
    } catch {
      // Ignore transient stats error
    }
  }

  async _handleExportBackup() {
    if (this._exportingBackup || !this._onExportBackup) return;
    this._exportingBackup = true;
    this._exportBtn.disabled = true;
    this._exportBtn.textContent = t('backupExportBusy', undefined, 'Exporting…');
    try {
      const res = await this._onExportBackup();
      if (res && res.ok) {
        this._showBackupFeedback(
          t(
            'backupExportDone',
            [res.filename || 'lingsody-backup.json', String(res.episodeCount || 0)],
            `Exported ${res.filename || 'lingsody-backup.json'} (${res.episodeCount || 0} chunk episodes).`
          ),
          'ok'
        );
      } else {
        this._showBackupFeedback(
          res?.error || t('backupExportFail', undefined, 'Failed to export backup.'),
          'error'
        );
      }
    } finally {
      this._exportingBackup = false;
      this._exportBtn.disabled = false;
      this._exportBtn.textContent = t('backupExportBtn', undefined, 'Export Backup');
    }
  }

  async _handleImportBackup(file) {
    if (this._importingBackup || !this._onImportBackup || !file) return;
    this._importingBackup = true;
    this._importBtn.disabled = true;
    this._importBtn.textContent = t('backupImportBusy', undefined, 'Importing…');
    try {
      const text = await file.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        this._showBackupFeedback(
          t('backupImportInvalidJson', undefined, 'Invalid JSON file. Please choose a Lingsody backup file.'),
          'error'
        );
        return;
      }
      const res = await this._onImportBackup(parsed);
      if (res && res.ok) {
        const s = res.summary || {};
        this._showBackupFeedback(
          t(
            'backupImportDone',
            [
              String(s.chunkEpisodesMerged || 0),
              String(s.bookmarkEpisodesMerged || 0),
              String(s.aiSyncEpisodesAdded || 0),
            ],
            `Restored! Merged ${s.chunkEpisodesMerged || 0} chunk episodes, ${s.bookmarkEpisodesMerged || 0} bookmark lists, ${s.aiSyncEpisodesAdded || 0} AI sync offsets. (Local API keys preserved)`
          ),
          'ok'
        );
        this.refreshBackupStats();
      } else {
        this._showBackupFeedback(
          res?.error || t('backupImportFail', undefined, 'Failed to restore backup file.'),
          'error'
        );
      }
    } catch (err) {
      this._showBackupFeedback(
        String(err && err.message ? err.message : t('backupImportFail', undefined, 'Failed to restore backup file.')),
        'error'
      );
    } finally {
      this._importingBackup = false;
      this._importBtn.disabled = false;
      this._importBtn.textContent = t('backupImportBtn', undefined, 'Import Backup');
    }
  }

  async _handleToggleYouTube() {
    if (this._togglingYouTube) return;
    this._togglingYouTube = true;
    this._ytToggleBtn.disabled = true;
    try {
      if (this._youtubeGranted) {
        if (this._onDisableYouTube) {
          const res = await this._onDisableYouTube();
          if (res && res.ok) {
            this._youtubeGranted = false;
            this._renderYouTubeStatus();
            this.showYouTubeFeedback(
              t('platformYoutubeDisabledMsg', undefined, 'YouTube access disabled.'),
              'info'
            );
          } else {
            this.showYouTubeFeedback(
              res?.error || t('platformYoutubeDisableFail', undefined, 'Could not disable YouTube access.'),
              'error'
            );
          }
        }
      } else if (this._onEnableYouTube) {
        const res = await this._onEnableYouTube();
        if (res && res.ok) {
          this._youtubeGranted = true;
          this._renderYouTubeStatus();
          if (res.needsRefreshHint) {
            this.showYouTubeFeedback(
              t(
                'platformYoutubeEnabledRefreshMsg',
                undefined,
                'YouTube enabled! If captions do not appear on an already-open YouTube tab, please refresh that tab once.'
              ),
              'warn'
            );
          } else {
            this.showYouTubeFeedback(
              t('platformYoutubeEnabledMsg', undefined, 'YouTube enabled! Ready on youtube.com watch & live pages.'),
              'ok'
            );
          }
        } else if (res && res.declined) {
          this.showYouTubeFeedback(
            t('platformYoutubeDeclinedMsg', undefined, 'YouTube permission request was declined.'),
            'info'
          );
        } else {
          this.showYouTubeFeedback(
            res?.error || t('platformYoutubeEnableFail', undefined, 'Could not enable YouTube access.'),
            'error'
          );
        }
      }
    } finally {
      this._togglingYouTube = false;
      this._ytToggleBtn.disabled = false;
      this._renderYouTubeStatus();
    }
  }

  _renderYouTubeStatus() {
    if (!this._ytDot || !this._ytStatusPill || !this._ytToggleBtn) return;
    const on = Boolean(this._youtubeGranted);
    this._ytDot.classList.toggle('is-active', on);
    this._ytStatusPill.classList.toggle('is-active', on);
    this._ytStatusPill.classList.toggle('is-inactive', !on);
    this._ytStatusPill.textContent = on
      ? t('platformStatusConnected', undefined, 'Connected')
      : t('platformStatusNotConnected', undefined, 'Not connected');
    this._ytToggleBtn.className = on
      ? 'dlp-btn dlp-btn-sm'
      : 'dlp-btn dlp-btn-primary dlp-btn-sm';
    this._ytToggleBtn.textContent = on
      ? t('platformYoutubeDisableBtn', undefined, 'Disable')
      : t('platformYoutubeEnableBtn', undefined, 'Enable YouTube');
  }

  showNotice(message, variant = 'info') {
    this.selectSubtab('sync');
    this._feedbackEl.textContent = message;
    this._feedbackEl.className = `dlp-api-feedback is-visible is-${variant}`;
  }

  showChunkNotice(message, variant = 'info') {
    this._chunkFeedbackEl.textContent = message;
    this._chunkFeedbackEl.className = `dlp-api-feedback is-visible is-${variant}`;
  }

  _showCacheFeedback(message, variant = 'info') {
    this._cacheFeedbackEl.textContent = message;
    this._cacheFeedbackEl.className = `dlp-api-feedback is-visible is-${variant}`;
  }

  async _ensurePermissionFor(providerId) {
    if (!this._onEnsurePermission) return { ok: true };
    return this._onEnsurePermission(providerId);
  }

  async _autoSaveUnsavedChunkConfig() {
    const provider = this._selectedChunkProvider;
    const selectedModel = this._getEffectiveChunkModel();
    const enteredKey = this._chunkKeyInput.value.trim();
    const assessment = assessCustomModelCompatibility('chunk', provider, selectedModel);
    if (assessment.status === 'error') return;
    if (
      this._onSaveChunkConfig &&
      (provider !== this._lastSavedChunkProvider ||
        selectedModel !== this._lastSavedChunkModel ||
        enteredKey !== this._lastSavedChunkKey)
    ) {
      if (enteredKey) {
        const perm = await this._ensurePermissionFor(provider);
        if (!perm || !perm.ok) return;
      }
      await this._onSaveChunkConfig({ provider, apiKey: enteredKey, model: selectedModel });
      this._lastSavedChunkProvider = provider;
      this._lastSavedChunkModel = selectedModel;
      this._lastSavedChunkKey = enteredKey;
    }
  }

  async _handleSaveSync() {
    const provider = this._selectedSyncProvider;
    const apiKey = this._keyInput.value.trim();
    const model = this._getEffectiveSyncModel();
    const assessment = assessCustomModelCompatibility('sync', provider, model);
    if (assessment.status === 'error') {
      this.showNotice(assessment.message, 'error');
      return;
    }

    if (apiKey) {
      const perm = await this._ensurePermissionFor(provider);
      if (!perm || !perm.ok) {
        this.showNotice(
          perm?.error || t('apiErrPermissionDeniedGeneric', undefined, 'Host permission is required for this provider.'),
          'error'
        );
        return;
      }
    }

    if (this._onSaveApiConfig) {
      await this._onSaveApiConfig({ provider, apiKey, model });
    }
    this._lastSavedSyncProvider = provider;
    this._lastSavedKey = apiKey;
    this._lastSavedModel = model;

    const baseMsg = apiKey
      ? t('apiFeedbackSaved', undefined, 'API key and model settings saved.')
      : t('apiFeedbackCleared', undefined, 'API key cleared.');
    if (assessment.status === 'warn') {
      this.showNotice(`${baseMsg}\n${assessment.message}`, 'warn');
    } else {
      this.showNotice(baseMsg, apiKey ? 'ok' : 'info');
    }
  }

  async _handleTestSync() {
    if (this._testingSync) return;
    const provider = this._selectedSyncProvider;
    const meta = getProviderMeta(provider);
    const apiKey = this._keyInput.value.trim();
    const model = this._getEffectiveSyncModel();
    if (!apiKey) {
      this.showNotice(
        t('apiFeedbackEnterKey', undefined, 'Please enter your API key first.'),
        'error'
      );
      return;
    }
    const assessment = assessCustomModelCompatibility('sync', provider, model);
    if (assessment.status === 'error') {
      this.showNotice(assessment.message, 'error');
      return;
    }

    const perm = await this._ensurePermissionFor(provider);
    if (!perm || !perm.ok) {
      this.showNotice(
        perm?.error || t('apiErrPermissionDeniedGeneric', undefined, 'Host permission is required for this provider.'),
        'error'
      );
      return;
    }

    this._testingSync = true;
    this._testBtn.disabled = true;
    this._testBtn.textContent = t('apiBtnTesting', undefined, 'Testing…');
    const displayTarget = `${meta.shortName} · ${model}`;
    this.showNotice(t('apiFeedbackTesting', [displayTarget], 'Checking connection to $1…'), 'info');

    try {
      const res = await this._onTestConnection({ provider, feature: 'sync', apiKey, model });
      if (res && res.ok) {
        if (assessment.status === 'warn' && assessment.code === 'sync-role-mismatch') {
          this.showNotice(
            t(
              'apiFeedbackTestSyncWarn',
              [String(res.latencyMs)],
              'Key and model verified ($1ms), but AI Sync requires a speech-to-text (STT) model. Running AI Sync may fail.'
            ),
            'warn'
          );
        } else if (assessment.status === 'warn') {
          const okMsg = t(
            'apiFeedbackTestOk',
            [`${meta.shortName} · ${res.model || model}`, String(res.latencyMs)],
            'Connected · $1 ($2ms)'
          );
          this.showNotice(`${okMsg}\n${assessment.message}`, 'warn');
        } else {
          this.showNotice(
            t('apiFeedbackTestOk', [`${meta.shortName} · ${res.model || model}`, String(res.latencyMs)], 'Connected · $1 ($2ms)'),
            'ok'
          );
        }
      } else {
        this.showNotice(
          res?.error || t('apiFeedbackTestFail', undefined, 'Connection test failed.'),
          'error'
        );
      }
    } finally {
      this._testingSync = false;
      this._testBtn.disabled = false;
      this._testBtn.textContent = t('apiBtnTest', undefined, 'Test Connection');
    }
  }

  async _handleRunNow() {
    if (this._runningSync) return;
    const provider = this._selectedSyncProvider;
    const apiKey = this._keyInput.value.trim();
    const model = this._getEffectiveSyncModel();

    if (!apiKey) {
      this.showNotice(
        t('apiFeedbackEnterAndSaveKey', undefined, 'Please enter and save your API key first.'),
        'error'
      );
      return;
    }
    const assessment = assessCustomModelCompatibility('sync', provider, model);
    if (assessment.status === 'error') {
      this.showNotice(assessment.message, 'error');
      return;
    }

    // Fire-and-forget save BEFORE calling _onRunAiSync synchronously so getDisplayMedia keeps user gesture
    if (
      this._onSaveApiConfig &&
      (provider !== this._lastSavedSyncProvider ||
        apiKey !== this._lastSavedKey ||
        model !== this._lastSavedModel)
    ) {
      this._onSaveApiConfig({ provider, apiKey, model });
      this._lastSavedSyncProvider = provider;
      this._lastSavedKey = apiKey;
      this._lastSavedModel = model;
    }

    this._runningSync = true;
    this._runNowBtn.disabled = true;
    this._runNowBtn.textContent = t('apiRunAiSyncBusy', undefined, 'Analyzing AI Sync…');
    try {
      const res = await this._onRunAiSync();
      if (res && res.ok) {
        this.showNotice(
          t(
            'apiFeedbackAiDone',
            [formatDelta001(res.startOffset), String(res.matchedCount)],
            'Synced · AI Sync $1 ($2 lines matched)'
          ),
          'ok'
        );
      } else if (res && res.error) {
        this.showNotice(res.error, 'error');
      }
    } finally {
      this._runningSync = false;
      this._runNowBtn.disabled = false;
      this._runNowBtn.textContent = t('apiRunAiSyncBtn', undefined, 'Run AI Auto-Sync Now (0.01s)');
    }
  }

  async _handleSaveChunk() {
    const provider = this._selectedChunkProvider;
    const apiKey = this._chunkKeyInput.value.trim();
    const model = this._getEffectiveChunkModel();
    const assessment = assessCustomModelCompatibility('chunk', provider, model);
    if (assessment.status === 'error') {
      this.showChunkNotice(assessment.message, 'error');
      return;
    }

    if (apiKey) {
      const perm = await this._ensurePermissionFor(provider);
      if (!perm || !perm.ok) {
        this.showChunkNotice(
          perm?.error || t('apiErrPermissionDeniedGeneric', undefined, 'Host permission is required for this provider.'),
          'error'
        );
        return;
      }
    }

    if (this._onSaveChunkConfig) {
      await this._onSaveChunkConfig({ provider, apiKey, model });
    }
    this._lastSavedChunkProvider = provider;
    this._lastSavedChunkKey = apiKey;
    this._lastSavedChunkModel = model;

    const baseMsg = apiKey
      ? t('apiFeedbackChunkSaved', undefined, 'Chunk API key and model settings saved.')
      : t(
          'apiFeedbackChunkCleared',
          undefined,
          'Chunk API key cleared (using built-in dictionary fallback).'
        );
    if (assessment.status === 'warn') {
      this.showChunkNotice(`${baseMsg}\n${assessment.message}`, 'warn');
    } else {
      this.showChunkNotice(baseMsg, apiKey ? 'ok' : 'info');
    }
  }

  async _handleTestChunk() {
    if (this._testingChunk) return;
    const provider = this._selectedChunkProvider;
    const meta = getProviderMeta(provider);
    const apiKey = this._chunkKeyInput.value.trim();
    const model = this._getEffectiveChunkModel();
    if (!apiKey) {
      this.showChunkNotice(
        t('apiFeedbackEnterChunkKey', undefined, 'Please enter your Chunk API key first.'),
        'error'
      );
      return;
    }
    const assessment = assessCustomModelCompatibility('chunk', provider, model);
    if (assessment.status === 'error') {
      this.showChunkNotice(assessment.message, 'error');
      return;
    }

    const perm = await this._ensurePermissionFor(provider);
    if (!perm || !perm.ok) {
      this.showChunkNotice(
        perm?.error || t('apiErrPermissionDeniedGeneric', undefined, 'Host permission is required for this provider.'),
        'error'
      );
      return;
    }

    this._testingChunk = true;
    this._chunkTestBtn.disabled = true;
    this._chunkTestBtn.textContent = t('apiBtnTesting', undefined, 'Testing…');
    const displayTarget = `${meta.shortName} · ${model}`;
    this.showChunkNotice(t('apiFeedbackTesting', [displayTarget], 'Checking connection to $1…'), 'info');

    try {
      const res = await this._onTestConnection({ provider, feature: 'chunk', apiKey, model });
      if (res && res.ok) {
        const okMsg = t(
          'apiFeedbackTestOk',
          [`${meta.shortName} · ${res.model || model}`, String(res.latencyMs)],
          'Connected · $1 ($2ms)'
        );
        if (assessment.status === 'warn') {
          this.showChunkNotice(`${okMsg}\n${assessment.message}`, 'warn');
        } else {
          this.showChunkNotice(okMsg, 'ok');
        }
      } else {
        this.showChunkNotice(
          res?.error || t('apiFeedbackTestFail', undefined, 'Connection test failed.'),
          'error'
        );
      }
    } finally {
      this._testingChunk = false;
      this._chunkTestBtn.disabled = false;
      this._chunkTestBtn.textContent = t('apiBtnTest', undefined, 'Test Connection');
    }
  }

  async _handleContinueChunk() {
    if (this._continuingChunk) return;
    this._dismissClearCacheConfirm();
    this._continuingChunk = true;
    this._continueChunkBtn.disabled = true;
    this._continueChunkBtn.textContent = t('apiContinueChunkBusy', undefined, 'Continuing…');
    try {
      await this._autoSaveUnsavedChunkConfig();
      const res = this._onContinueChunkAnalysis ? await this._onContinueChunkAnalysis() : null;
      if (res && res.ok) {
        this._showCacheFeedback(
          t(
            'apiFeedbackContinueStarted',
            undefined,
            'Keeping saved chunks and continuing analysis for remaining lines.'
          ),
          'ok'
        );
      } else {
        this._showCacheFeedback(
          res?.error ||
            t(
              'apiNoticeContinueFailed',
              [this._platformDisplayName],
              'Could not start chunk analysis. Check that a $PLATFORM$ episode is active with AI Chunk ON.'
            ),
          'error'
        );
      }
    } catch {
      this._showCacheFeedback(
        t(
          'apiNoticeContinueFailed',
          [this._platformDisplayName],
          'Could not start chunk analysis. Check that a $PLATFORM$ episode is active with AI Chunk ON.'
        ),
        'error'
      );
    } finally {
      this._continuingChunk = false;
      this._continueChunkBtn.disabled = false;
      this._continueChunkBtn.textContent = t('apiContinueChunkBtn', undefined, 'Continue Chunk Analysis');
    }
  }

  async _handleReanalyzeEpisode() {
    if (this._reanalyzingChunk) return;
    this._dismissClearCacheConfirm();
    this._reanalyzingChunk = true;
    this._reanalyzeBtn.disabled = true;
    this._reanalyzeBtn.textContent = t('apiReanalyzeEpBusy', undefined, 'Re-analyzing…');
    try {
      await this._autoSaveUnsavedChunkConfig();
      const res = this._onReanalyzeEpisode ? await this._onReanalyzeEpisode() : null;
      if (res && res.ok) {
        this._showCacheFeedback(
          t(
            'apiFeedbackReanalyzeStarted',
            undefined,
            "Cleared this episode's cache and started re-analysis."
          ),
          'ok'
        );
      } else {
        this._showCacheFeedback(
          res?.error ||
            t(
              'apiNoticeReanalyzeFailed',
              [this._platformDisplayName],
              'Could not re-analyze this episode. Check that a $PLATFORM$ episode is active with AI Chunk ON.'
            ),
          'error'
        );
      }
    } catch {
      this._showCacheFeedback(
        t(
          'apiNoticeReanalyzeFailed',
          [this._platformDisplayName],
          'Could not re-analyze this episode. Check that a $PLATFORM$ episode is active with AI Chunk ON.'
        ),
        'error'
      );
    } finally {
      this._reanalyzingChunk = false;
      this._reanalyzeBtn.disabled = false;
      this._reanalyzeBtn.textContent = t('apiReanalyzeEpBtn', undefined, 'Re-analyze Chunks');
    }
  }

  _dismissClearCacheConfirm() {
    if (this._clearConfirmBox) {
      this._clearConfirmBox.classList.remove('is-visible');
    }
  }

  _handleClearChunkCache() {
    if (this._clearingCache || !this._clearConfirmBox) return;
    this._clearConfirmBox.classList.toggle('is-visible');
  }

  async _executeClearChunkCache() {
    if (this._clearingCache) return;
    this._dismissClearCacheConfirm();
    this._clearingCache = true;
    this._clearCacheBtn.disabled = true;
    this._clearCacheBtn.textContent = t('apiClearCacheBusy', undefined, 'Resetting…');
    try {
      if (this._onClearChunkCache) {
        await this._onClearChunkCache();
      }
      this._showCacheFeedback(
        t('apiFeedbackCacheCleared', undefined, 'Saved chunk cache has been reset.'),
        'ok'
      );
    } catch {
      this._showCacheFeedback(
        t('apiNoticeCacheClearError', undefined, 'An error occurred while clearing the chunk cache.'),
        'error'
      );
    } finally {
      this._clearingCache = false;
      this._clearCacheBtn.disabled = false;
      this._clearCacheBtn.textContent = t('apiClearCacheBtn', undefined, 'Reset All Cache');
    }
  }

  _syncSubtabDots(settings) {
    const syncTab = this._subtabs.sync;
    const chunkTab = this._subtabs.chunk;
    const syncOn = Boolean(settings.aiSync?.enabled);
    const syncHasKey = Boolean(settings.aiSync?.apiKey);
    const syncProviderMeta = getProviderMeta(settings.aiSync?.provider);
    const chunkOn = Boolean(settings.chunkEnabled);
    const chunkHasKey = Boolean(settings.chunkApi?.apiKey);
    const chunkProviderMeta = getProviderMeta(settings.chunkApi?.provider);

    if (syncTab) {
      syncTab.dot.classList.toggle('is-on', syncOn);
      syncTab.dot.classList.remove('is-hidden');
      syncTab.btn.title = syncOn
        ? syncHasKey
          ? `${t('apiSubtabSyncActive', undefined, 'AI Sync · Active')} (${syncProviderMeta.shortName})`
          : t('apiSubtabSyncNoKey', undefined, 'AI Sync · No API Key')
        : t('apiSubtabSyncOff', undefined, 'AI Sync · Off');
    }

    if (chunkTab) {
      chunkTab.dot.classList.toggle('is-on', chunkOn);
      chunkTab.dot.classList.remove('is-hidden');
      chunkTab.btn.title = chunkOn
        ? chunkHasKey
          ? `${t('apiSubtabChunkActive', undefined, 'AI Chunk · Active')} (${chunkProviderMeta.shortName})`
          : t('apiSubtabChunkFallback', undefined, 'AI Chunk · Local Dict Fallback')
        : t('apiSubtabChunkOff', undefined, 'AI Chunk · Off');
    }
    const backupTab = this._subtabs.backup;
    if (backupTab) {
      backupTab.dot.classList.toggle('is-on', Boolean(this._youtubeGranted));
      backupTab.dot.classList.remove('is-hidden');
      backupTab.btn.title = t('settingsSubtabBackupTitle', undefined, 'Backup, Restore & Platforms');
    }
  }

  sync({ settings, adapterState, platformDisplayName, youtubeGranted }) {
    this._latestSettings = settings;
    if (platformDisplayName) {
      this.setPlatformDisplayName(platformDisplayName);
    }
    if (typeof youtubeGranted === 'boolean') {
      this._youtubeGranted = youtubeGranted;
      this._renderYouTubeStatus();
    }
    this._syncSubtabDots(settings);

    // Sync AI Sync fields
    const aiCfg = settings.aiSync || {};
    const savedSyncProvider = normalizeProviderId('sync', aiCfg.provider);
    const savedKey = aiCfg.apiKey || '';
    const savedModel = aiCfg.model || getDefaultModelForProvider('sync', savedSyncProvider);

    const editingSync =
      document.activeElement === this._syncProviderSelect ||
      document.activeElement === this._keyInput ||
      document.activeElement === this._modelSelect ||
      document.activeElement === this._syncCustomModelInput;

    const syncChangedExternally =
      savedSyncProvider !== this._lastSavedSyncProvider ||
      savedKey !== this._lastSavedKey ||
      savedModel !== this._lastSavedModel;

    if (!editingSync && syncChangedExternally) {
      this._lastSavedSyncProvider = savedSyncProvider;
      this._lastSavedKey = savedKey;
      this._lastSavedModel = savedModel;
      this._applySyncProviderSelection(savedSyncProvider, { loadSaved: true });
    } else {
      const currentSaved = this._getSavedProviderEntry('sync', this._selectedSyncProvider);
      this._updateKeyFieldForProvider(
        this._syncKeyParts,
        this._selectedSyncProvider,
        currentSaved.apiKey
      );
    }

    const aiState = adapterState?.aiSync || {};
    if (aiState.status === 'capturing') {
      this._aiStatusSummary.textContent =
        aiState.message || t('apiAiStatusCapturing', undefined, 'Capturing audio sample (8.5s)…');
    } else if (aiState.status === 'analyzing') {
      this._aiStatusSummary.textContent =
        aiState.message || t('apiAiStatusAnalyzing', undefined, 'Analyzing audio with AI…');
    } else if (aiState.status === 'error' && aiState.error) {
      this._aiStatusSummary.textContent = t('apiAiStatusError', [aiState.error], 'Error: $1');
    } else if (aiState.active && aiCfg.enabled) {
      this._aiStatusSummary.textContent = t(
        'apiAiStatusApplied',
        [aiState.model || savedModel, formatDelta001(aiState.startOffset)],
        'Active ($1) · AI Sync $2'
      );
    } else if (!aiCfg.enabled) {
      this._aiStatusSummary.textContent = t(
        'apiAiStatusOff',
        undefined,
        'AI Auto-Sync is off (turn on the top AI Sync switch to re-apply)'
      );
    } else {
      this._aiStatusSummary.textContent = t(
        'apiAiStatusIdle',
        undefined,
        'Idle · Turn on the top AI Sync switch or click below to run.'
      );
    }

    // Sync AI Chunk fields
    const chunkCfg = settings.chunkApi || {};
    const savedChunkProvider = normalizeProviderId('chunk', chunkCfg.provider);
    const savedChunkKey = chunkCfg.apiKey || '';
    const savedChunkModel =
      chunkCfg.model || getDefaultModelForProvider('chunk', savedChunkProvider);

    const editingChunk =
      document.activeElement === this._chunkProviderSelect ||
      document.activeElement === this._chunkKeyInput ||
      document.activeElement === this._chunkModelSelect ||
      document.activeElement === this._chunkCustomModelInput;

    const chunkChangedExternally =
      savedChunkProvider !== this._lastSavedChunkProvider ||
      savedChunkKey !== this._lastSavedChunkKey ||
      savedChunkModel !== this._lastSavedChunkModel;

    if (!editingChunk && chunkChangedExternally) {
      this._lastSavedChunkProvider = savedChunkProvider;
      this._lastSavedChunkKey = savedChunkKey;
      this._lastSavedChunkModel = savedChunkModel;
      this._applyChunkProviderSelection(savedChunkProvider, { loadSaved: true });
    } else {
      const currentSaved = this._getSavedProviderEntry('chunk', this._selectedChunkProvider);
      this._updateKeyFieldForProvider(
        this._chunkKeyParts,
        this._selectedChunkProvider,
        currentSaved.apiKey
      );
      this._refreshChunkImportBtnVisibility();
    }

    this._autoPreprocessCheck.checked = chunkCfg.autoPreprocess !== false;
    this._promptOnCachedCheck.checked = chunkCfg.promptOnCachedEpisode !== false;
    const isReuse = chunkCfg.searchTabMode !== 'new';
    this._tabReuseBtn.classList.toggle('is-active', isReuse);
    this._tabNewBtn.classList.toggle('is-active', !isReuse);

    // Sync Chunk Display Filter card
    const chunkFilter = sanitizeChunkFilter(settings.chunkFilter);
    if (this._filterPresetBadge) {
      this._filterPresetBadge.textContent = getFilterPresetLabel(chunkFilter.preset);
      this._filterPresetBadge.classList.toggle('is-custom', chunkFilter.preset === 'custom');
    }
    for (const [presetId, btn] of Object.entries(this._filterPresetBtns)) {
      btn.classList.toggle('is-active', chunkFilter.preset === presetId);
    }
    let enabledCount = 0;
    for (const key of CHUNK_CATEGORY_KEYS) {
      const on = Boolean(chunkFilter.categories[key]);
      if (on) enabledCount += 1;
      if (this._filterCatChecks[key]) {
        this._filterCatChecks[key].checked = on;
      }
    }
    if (this._filterCountEl) {
      this._filterCountEl.textContent = `${enabledCount}/${CHUNK_CATEGORY_KEYS.length}`;
    }
  }
}
