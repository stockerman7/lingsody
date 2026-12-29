// Shared HTTP error formatting, retry-after parsing, abortable sleep, and base64 helpers
// used across all background AI provider adapters.

import { t } from '../../core/i18n.js';

export const DEFAULT_REQUEST_TIMEOUT_MS = 25000;
export const CHUNK_BATCH_TIMEOUT_MS = 35000;
export const WORD_LOOKUP_TIMEOUT_MS = 10000;
export const TEST_CONNECTION_TIMEOUT_MS = 15000;

const MODEL_COMPAT_ERROR_RE =
  /not\s*found|decommissioned|deprecated|does\s*not\s*(?:exist|support)|invalid\s*model|unknown\s*model|unsupported|audio|transcription|speech|whisper/i;

export function formatProviderApiError(providerName, status, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail =
      parsed?.error?.message ||
      parsed?.message ||
      (typeof parsed?.error === 'string' ? parsed.error : '') ||
      '';
  } catch {
    detail = String(bodyText || '').slice(0, 140);
  }

  const cleanProvider = String(providerName || 'AI').trim() || 'AI';
  const suffix = detail ? `: ${detail}` : '';
  const compatHint = t(
    'errApiModelCompatHint',
    undefined,
    'Check for model ID typos, deprecation, or whether the model supports AI Sync (STT) / AI Chunk (text).'
  );
  if (status === 401 || status === 403) {
    return t('errApiAuth', [status, suffix], `API key authentication failed (${status})${suffix}`);
  }
  if (status === 400) {
    const base = t('errApiBadRequest', [suffix], `Invalid request (400)${suffix}`);
    return MODEL_COMPAT_ERROR_RE.test(detail) ? `${base}\n${compatHint}` : base;
  }
  if (status === 404) {
    const base = t('errApiNotFound', [status, suffix], `Selected model not found (${status})${suffix}`);
    return `${base}\n${compatHint}`;
  }
  if (status === 429) {
    return t('errApiRateLimit', [suffix], `Rate limit exceeded (429)${suffix}`);
  }
  return t('errProviderApiGeneric', [cleanProvider, status, suffix], `${cleanProvider} API error (${status})${suffix}`);
}

export function parseRetryAfterMs(headerVal) {
  if (!headerVal) return 4500;
  const trimmed = String(headerVal).trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.max(4500, Math.min(12000, Math.round(secs * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    return Math.max(4500, Math.min(12000, diff));
  }
  return 4500;
}

export function abortableSleep(ms, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function base64ToUint8Array(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function fetchWithTimeout(
  url,
  fetchInit,
  {
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    externalSignal = null,
    providerName = 'AI',
  } = {}
) {
  if (externalSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      aborted: true,
      error: t('errReqAborted', undefined, 'Request was cancelled.'),
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      ...fetchInit,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);

    const text = await res.text();
    if (!res.ok) {
      const retryAfterMs =
        res.status === 429 && res.headers
          ? parseRetryAfterMs(res.headers.get('retry-after'))
          : 0;
      return {
        ok: false,
        status: res.status,
        retryAfterMs,
        rawErrorBody: text,
        error: formatProviderApiError(providerName, res.status, text),
      };
    }

    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: res.status,
        error: t('errChunkParse', undefined, 'Failed to parse AI response JSON.'),
      };
    }
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    if (externalSignal?.aborted && !timedOut) {
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: t('errReqAborted', undefined, 'Request was cancelled.'),
      };
    }
    if (err && err.name === 'AbortError') {
      return {
        ok: false,
        status: 0,
        timeout: timedOut,
        aborted: !timedOut,
        error: timedOut
          ? t('errReqTimeout', undefined, 'AI API request timed out.')
          : t('errReqAborted', undefined, 'Request was cancelled.'),
      };
    }
    return {
      ok: false,
      status: 0,
      networkError: true,
      error: t(
        'errNetwork',
        [String(err && err.message ? err.message : err)],
        `Network error: ${String(err && err.message ? err.message : err)}`
      ),
    };
  }
}

export function normalizeWordLookupFailure(res, providerName = 'AI') {
  const status = Number(res.status || 0);
  const authError = status === 401 || status === 403;
  const rateLimited = status === 429;
  let error = res.error;
  if (authError) {
    error = t('errWordAuthError', undefined, 'Invalid API key. Check your key in the API tab.');
  } else if (rateLimited) {
    error = t('errWordRateLimited', undefined, 'API rate limit reached. Please retry in a moment.');
  } else if (status >= 500 || res.timeout) {
    error = t('errWordRetryLater', undefined, 'AI server is busy. Please try again shortly.');
  } else if (res.networkError || !error) {
    error = t('errWordConnFail', undefined, `Failed to connect to ${providerName} API.`);
  }
  return {
    ok: false,
    status,
    authError,
    rateLimited,
    serverOverloaded: status >= 500,
    error,
  };
}
