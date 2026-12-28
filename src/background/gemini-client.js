// Backward-compatible re-export shim for legacy imports of gemini-client.js.
// Multi-provider routing now lives in src/background/ai-router.js and src/background/providers/*.js.

export {
  analyzeAudioForSync,
  analyzeChunkBatch,
  extractTranscribeWords,
  lookupWordMeaning,
  parseRetryAfterMs,
  testGeminiConnection,
} from './providers/gemini.js';
