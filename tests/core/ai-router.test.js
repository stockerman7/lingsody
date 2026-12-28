import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAudioForSyncWithProvider,
  analyzeChunkBatchWithProvider,
  lookupWordMeaningWithProvider,
  testProviderConnection,
} from '../../src/background/ai-router.js';
import { toStrictOpenAiSchema } from '../../src/background/providers/openai-compat.js';
import { CHUNK_RESPONSE_SCHEMA } from '../../src/core/chunk-engine.js';

const ORIGINAL_FETCH = globalThis.fetch;

function mockJsonResponse(bodyObj, status = 200, headers = {}) {
  const text = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => normalizedHeaders[String(name).toLowerCase()] ?? null,
    },
    text: async () => text,
  };
}

test.afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

test('toStrictOpenAiSchema recursively enforces additionalProperties: false on every object node', () => {
  const strict = toStrictOpenAiSchema(CHUNK_RESPONSE_SCHEMA);
  assert.equal(strict.additionalProperties, false);
  assert.equal(strict.properties.items.items.additionalProperties, false);
  assert.equal(
    strict.properties.items.items.properties.chunks.items.additionalProperties,
    false
  );
  // Original schema must remain unmutated
  assert.equal(CHUNK_RESPONSE_SCHEMA.additionalProperties, undefined);
});

test('OpenAI Whisper & Groq Whisper Turbo align word timestamps into AI Sync matches', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return mockJsonResponse({
      text: 'Hold on I will figure out what happened',
      words: [
        { word: 'Hold', start: 1.0, end: 1.2 },
        { word: 'on', start: 1.21, end: 1.35 },
        { word: 'I', start: 1.36, end: 1.45 },
        { word: 'will', start: 1.46, end: 1.6 },
        { word: 'figure', start: 1.61, end: 1.9 },
        { word: 'out', start: 1.91, end: 2.1 },
      ],
    });
  };

  const candidates = [{ id: 'cue-1', text: 'Hold on I will figure out' }];
  const wavBase64 = Buffer.from('RIFF0000WAVEfmt ').toString('base64');

  const openAiRes = await analyzeAudioForSyncWithProvider({
    provider: 'openai',
    apiKey: 'sk-test',
    model: 'whisper-1',
    wavBase64,
    candidates,
  });
  assert.equal(openAiRes.ok, true);
  assert.equal(openAiRes.source, 'transcribe');
  assert.equal(openAiRes.matches.length, 1);
  assert.equal(openAiRes.matches[0].audioStart, 1.0);
  assert.equal(openAiRes.matches[0].audioEnd, 2.1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/audio/transcriptions');

  const groqRes = await analyzeAudioForSyncWithProvider({
    provider: 'groq',
    apiKey: 'gsk-test',
    model: 'whisper-large-v3-turbo',
    wavBase64,
    candidates,
  });
  assert.equal(groqRes.ok, true);
  assert.equal(groqRes.usedModel, 'whisper-large-v3-turbo');
  assert.equal(groqRes.matches.length, 1);
  assert.equal(calls[1].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
});

test('OpenAI & Groq AI Sync connection tests probe GET /models/{model} without token cost', async () => {
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push({ url, method: init.method });
    return mockJsonResponse({ id: 'whisper-large-v3-turbo' });
  };

  const res = await testProviderConnection({
    provider: 'groq',
    feature: 'sync',
    apiKey: 'gsk-test',
    model: 'whisper-large-v3-turbo',
  });
  assert.equal(res.ok, true);
  assert.equal(res.provider, 'groq');
  assert.equal(urls[0].method, 'GET');
  assert.equal(urls[0].url, 'https://api.groq.com/openai/v1/models/whisper-large-v3-turbo');
});

test('OpenAI AI Chunk uses strict json_schema and parses chunks accurately', async () => {
  let capturedBody = null;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    capturedBody = JSON.parse(init.body);
    return mockJsonResponse({
      choices: [
        {
          message: {
            content: JSON.stringify({
              items: [
                {
                  cueId: 'c1',
                  chunks: [
                    {
                      surface: 'figure out',
                      baseForm: 'figure out',
                      meaningEn: 'to understand or solve something',
                      category: 'idiom_phrasal',
                      subChunks: [],
                    },
                  ],
                },
              ],
            }),
          },
        },
      ],
    });
  };

  const res = await analyzeChunkBatchWithProvider({
    provider: 'openai',
    apiKey: 'sk-test',
    model: 'gpt-4.1-nano',
    cues: [
      { id: 'c1', text: 'Let us figure out the plan.' },
      { id: 'c2', text: 'Okay.' },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(capturedBody.response_format.type, 'json_schema');
  assert.equal(capturedBody.response_format.json_schema.strict, true);
  assert.equal(res.entries.c1.chunks.length, 1);
  assert.equal(res.entries.c1.chunks[0].baseForm, 'figure out');
  assert.deepEqual(res.entries.c2.chunks, []);
});

test('OpenRouter sends referer headers and retries once without response_format on 400', async () => {
  const bodies = [];
  let capturedHeaders = null;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    capturedHeaders = init.headers;
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) {
      return mockJsonResponse({ error: { message: 'response_format json_object not supported' } }, 400);
    }
    return mockJsonResponse({
      choices: [
        {
          message: {
            content: JSON.stringify({
              items: [
                {
                  cueId: 'c1',
                  chunks: [
                    {
                      surface: 'worth a shot',
                      baseForm: 'worth a shot',
                      meaningEn: 'worth trying',
                      category: 'idiom_phrasal',
                      subChunks: [],
                    },
                  ],
                },
              ],
            }),
          },
        },
      ],
    });
  };

  const res = await analyzeChunkBatchWithProvider({
    provider: 'openrouter',
    apiKey: 'sk-or-test',
    model: 'x-ai/grok-3-mini',
    cues: [{ id: 'c1', text: 'It is worth a shot.' }],
  });

  assert.equal(res.ok, true);
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal(bodies[1].response_format, undefined);
  assert.equal(capturedHeaders['X-Title'], 'Lingsody');
  assert.equal(res.entries.c1.chunks[0].baseForm, 'worth a shot');
});

test('Anthropic Claude enforces tool_use structured JSON for chunk batch & word lookup', async () => {
  let lastReq = null;
  globalThis.fetch = async (url, init) => {
    lastReq = { url, headers: init.headers, body: JSON.parse(init.body) };
    const toolName = lastReq.body.tool_choice?.name;
    if (toolName === 'submit_chunks') {
      return mockJsonResponse({
        content: [
          {
            type: 'tool_use',
            name: 'submit_chunks',
            input: {
              items: [
                {
                  cueId: 'c1',
                  chunks: [
                    {
                      surface: 'put up with',
                      baseForm: 'put up with',
                      meaningEn: 'to tolerate something unpleasant',
                      category: 'idiom_phrasal',
                      subChunks: [],
                    },
                  ],
                },
              ],
            },
          },
        ],
      });
    }
    return mockJsonResponse({
      content: [
        {
          type: 'tool_use',
          name: 'submit_word_meaning',
          input: {
            baseForm: 'splintery',
            meaningEn: 'having sharp broken pieces of wood',
          },
        },
      ],
    });
  };

  const batchRes = await analyzeChunkBatchWithProvider({
    provider: 'anthropic',
    apiKey: 'sk-ant-test',
    model: 'claude-haiku-4-5',
    cues: [{ id: 'c1', text: 'I cannot put up with this.' }],
  });
  assert.equal(batchRes.ok, true);
  assert.equal(lastReq.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(lastReq.headers['x-api-key'], 'sk-ant-test');
  assert.equal(lastReq.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(batchRes.entries.c1.chunks[0].baseForm, 'put up with');

  const wordRes = await lookupWordMeaningWithProvider({
    provider: 'anthropic',
    apiKey: 'sk-ant-test',
    model: 'claude-haiku-4-5',
    word: 'splintery',
    sentence: 'Watch out for that splintery plank.',
  });
  assert.equal(wordRes.ok, true);
  assert.equal(wordRes.baseForm, 'splintery');
  assert.match(wordRes.meaningEn, /wood/);
});

test('Auth error (401) returns immediately with 0 retries across providers', async () => {
  let count = 0;
  globalThis.fetch = async () => {
    count += 1;
    return mockJsonResponse({ error: { message: 'Invalid API key' } }, 401);
  };

  const res = await analyzeChunkBatchWithProvider({
    provider: 'openai',
    apiKey: 'sk-bad',
    model: 'gpt-4.1-nano',
    cues: [{ id: 'c1', text: 'Hold on a second.' }],
  });

  assert.equal(res.ok, false);
  assert.equal(res.authError, true);
  assert.equal(count, 1);
});
