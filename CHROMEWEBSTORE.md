# Chrome Web Store Listing — Lingsody

> Last Updated: 2026-12-31 (`v1.5.2`, Unified Disney+ & Netflix Release)

## Store Listing

**Extension Name** [REQUIRED]
`Lingsody — AI Chunk + Dual Subtitles Language Player` (unified across `_locales/en` and `_locales/ko`)

**Short Description** [REQUIRED]
- English (`_locales/en`, 110 / 132 chars):
  `Where language becomes rhythm. Master real-world English through AI Chunks, prosody pulse, and dual subtitles.`
- Korean (`_locales/ko`, 58 / 132 chars):
  `언어의 본질은 소리와 리듬입니다. AI 청크와 운율(Prosody) 시각화로 영상 속 살아있는 영어를 익히세요.`

**Detailed Description (English — `en` Locale)** [REQUIRED]
Turn Disney+ and Netflix into a language-learning and shadowing player with dual subtitles, English AI Chunk hover lookup, spoken rhythm visualization, a synced Side Panel transcript, bookmarks, and optional AI auto-sync.

What's New:
- v1.5.2: Isolated AI Chunk pre-analysis (`Auto-analyze new chunks`), rewatch cache prompt (`Ask before reusing cached chunks`), and Side Panel secondary subtitle toggle (`Show secondary in transcript`) independently per platform (Disney+ vs. Netflix) with lossless legacy fallback.
- v1.5.1: Added 3-stage Custom Model ID validation in `[API]` — blocks invalid slug/URL formats, shows non-blocking yellow role warnings (`is-warn`) when STT vs. text models appear mismatched (including honest warnings on OpenAI/Groq Sync connection tests), clarifies STT vs. text custom model descriptions, and appends model compatibility hints to 400/404 API errors.
- v1.5.0: Multi-provider AI support — AI Sync adds OpenAI Whisper and Groq Whisper Turbo alongside Google Gemini (default free tier), while AI Chunk adds OpenAI, Anthropic Claude, and OpenRouter with per-provider key retention, custom model IDs, and on-demand optional host permissions; Rhythm now activates only when both spoken audio and primary subtitles are English; hardened legacy Disney+ Gemini key migration.

Key Features:
- Dual Subtitles (Disney+ & Netflix): Combine any two subtitle languages with customizable size, color, weight, shadow, background, and drag-to-position. Per-platform ON/OFF and learning settings stay isolated across tabs.
- AI Chunk Hover Dictionary & 1× Line Replay: Highlights key phrasal verbs, idioms, and spoken expressions (with local cache and offline fallback). Hover to auto-pause and view concise English meanings + Google search, or click a line to replay once. Supports Google Gemini (default free tier), OpenAI, Anthropic Claude, and OpenRouter. *(English primary subtitles; secondary supports all languages.)*
- English Prosody Rhythm (`N`): Highlights stressed spoken words with smooth, zero-reflow micro-pulses synced to playback speed when both spoken audio and primary subtitles are English.
- Side Panel Transcript & Bookmarks: Synced cue list with `Aa` sizing, search (`Cmd/Ctrl+F`), click-to-seek, and starred clip shadowing (`B` / `V`).
- Custom Hotkeys & Optional AI Auto-Sync: IME-independent shortcuts (`Hotkeys` tab, global `Alt+Shift+L` / `Alt+Shift+S`), manual sync (`0.10s`/`0.01s`), and optional `0.01s` AI Auto-Sync via Google Gemini, OpenAI Whisper, or Groq Whisper Turbo.

How to Use:
1. Play any video on Disney+ or Netflix.
2. Open the Side Panel (`Alt+Shift+S` or top-right button) and toggle AI Chunk Mode (`C`).
3. Choose subtitle languages in `Style`, customize keys in `Hotkeys`, and optionally connect your preferred AI provider key in `API`.

Guide & Privacy:
- User Guide: https://stockerman7.github.io/lingsody/
- All settings, bookmarks, caches, and optional API keys stay locally on your device—no developer servers or tracking. Independent, unofficial tool not affiliated with Disney+ or Netflix.

---

**상세 설명 (한국어 — `ko` 로캘)**
Disney+와 Netflix를 이중 자막, AI 영어 청크 호버 사전, 영어 리듬 시각화, 실시간 사이드 패널 대본, 북마크 쉐도잉, 선택형 AI 자동 싱크를 갖춘 언어 학습 플레이어로 바꿔 주는 확장 프로그램입니다.

최근 업데이트:
- v1.5.2: `새 구간 청크 자동 분석`, `재시청 시 저장된 청크 사용 여부 묻기`, `대본 리스트 보조 자막 표시` 3가지 옵션을 Disney+와 Netflix별로 완전 독립 분리(기존 설정 자동 승계).
- v1.5.1: `[API]` 탭 직접 입력(Custom Model ID) 3단계 호환성 판별 추가 — 형식 오류·URL 입력 즉시 차단, AI 싱크(STT)/AI 청크(텍스트) 역할 불일치 시 저장 허용 + 노란색(`is-warn`) 경고 안내(연결 테스트 포함), 기능별 입력 안내 문구 구분 및 400/404 오류 1줄 호환성 힌트 보강.
- v1.5.0: 멀티 AI 제공자 지원 — AI 싱크에 OpenAI Whisper·Groq Whisper Turbo 추가, AI 청크에 OpenAI·Anthropic Claude·OpenRouter 추가(기본 Google Gemini 무료 티어, 제공자별 키 독립 보관·직접 모델 ID 입력·선택형 호스트 권한 지원), 영어 음성+영어 주 자막 일치 시에만 리듬 작동하도록 개선 및 레거시 Disney+ 키 이관 안정성 보강.

주요 기능:
- Disney+ & Netflix 통합 이중 자막: 원하는 두 언어 자막을 동시 표시하고 스타일·위치를 자유롭게 조절합니다. 플랫폼별 ON/OFF와 학습 설정은 서로 간섭 없이 독립 유지됩니다.
- AI 청크 호버 사전 & 클릭 1회 재생: 핵심 구동사·관용구·구어 표현에 밑줄을 표시하며(로컬 캐시·오프라인 사전 내장), 호버 시 자동 일시정지 후 영문 뜻과 Google 검색을 제공합니다. Google Gemini(기본 무료 티어), OpenAI, Anthropic Claude, OpenRouter를 지원하며 주 자막 클릭 시 해당 대사만 1회 재생합니다. *(영어 주 자막 전용, 보조 자막 전 언어 지원)*
- 영어 리듬(Prosody) 시각화 (`N`): 영어 음성과 영어 주 자막이 함께 재생될 때 발화 강세 단어를 재생 속도에 맞춰 흔들림 없이 강조합니다.
- 사이드 패널 대본 & 북마크: 글자 크기(`Aa`), 검색(`Cmd/Ctrl+F`), 클릭 이동, 별표 북마크(`B`) 및 연속 구간 쉐도잉(`V`)을 지원합니다.
- 한/영 무관 단축키 & 선택형 AI 자동 싱크: `[단축키]` 커스터마이징(전역 `Alt+Shift+L` / `Alt+Shift+S`), 수동 싱크(`0.10s`/`0.01s`), Google Gemini·OpenAI Whisper·Groq Whisper 기반 AI 자동 싱크를 지원합니다.

사용 방법:
1. Disney+ 또는 Netflix에서 영상을 재생합니다.
2. 우측 상단 버튼(또는 `Alt+Shift+S`)으로 사이드 패널을 열고 `C`로 AI 청크 모드를 전환합니다.
3. `[스타일]`에서 자막을 설정하고, 필요 시 `[API]`에 원하는 AI 제공자 키를 연결합니다.

사용법 및 개인정보 안내:
- 상세 가이드: https://stockerman7.github.io/lingsody/ko/
- 모든 설정·북마크·캐시·API 키는 기기 내부에만 저장되며 개발자 서버나 추적을 사용하지 않습니다. Disney+ 및 Netflix와 제휴 관계가 없는 독립 비공식 도구입니다.

**Category** [REQUIRED]
Education (`교육`) — fallback: Productivity (`생산성`)

**Single Purpose** [REQUIRED]
Provides dual custom subtitles, interactive English AI Chunk hover lookup and one-shot line replay, English prosody rhythm visualization, a synced Side Panel transcript with bookmarks, and optional audio-based subtitle sync for language learning on Disney+ and Netflix.

**Primary Language** [REQUIRED]
Korean (한국어) — English (`en`) & Korean (`ko`) listings both provided above

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Bilingual Visual Guide (EN/KO) | 2400×1640 / 3200×1960 (2× Retina) | ✅ Ready | `docs/assets/{en,ko}/guide-01..07.png`, `shortcut-keyboard-map.png` |
| CWS Store Screenshots [REQUIRED] | 1280×800 24-bit RGB PNG (no alpha) × 5 | ✅ Ready | `store-assets/cws-01-dual-subtitles.png` .. `cws-05-ai-sync-hotkeys.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 24-bit RGB PNG (no alpha) | ✅ Ready | `store-assets/cws-small-promo-440x280.png` |

---

## Permissions Justification

> **Status Guide (`v1.5.2`)**: Unified Lingsody Chrome Web Store submission covering Disney+ and Netflix. No new permissions or host permissions added in `v1.5.2` (identical to `v1.5.0`).

| Permission                                    | Type                      | Status             | Justification (Copy directly into CWS Privacy tab)                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| :-------------------------------------------- | :------------------------ | :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                     | permissions               | Initial (`v1.3.7`) | Stores user subtitle styling preferences, per-platform language/learning settings (`lp_settings_v2`), custom keyboard shortcuts, per-episode subtitle bookmarks (`lp_bookmarks_v2`), cached AI sync offsets (`lp_ai_sync_cache_v2`), per-episode compact cached chunk analysis (`lp_chunk_cache_v2`, fair-share LRU up to 200 episodes / 7.5MB max), optional user-supplied AI API keys locally in `chrome.storage.local`, and a session-only search tab ID in `chrome.storage.session`. |
| `sidePanel`                                   | permissions               | Initial (`v1.3.7`) | Displays the interactive subtitle transcript, bookmark filter, style & rhythm controls, hotkey editor, and AI Sync / AI Chunk API settings in Chrome's Side Panel scoped exclusively to Disney+ and Netflix tabs.                                                                                                                                                                                                                                                                            |
| `tabs`                                        | permissions               | Initial (`v1.3.7`) | Detects when the active tab is on `disneyplus.com` or `netflix.com` to automatically enable/disable the tab-scoped Side Panel and toolbar icon state, routes messages between the Side Panel and the active playback tab, and opens or reuses a Google Search tab directly beside the active tab when the user clicks a lookup button or context menu item.                                                                                                                                  |
| `tabCapture`                                  | permissions               | Initial (`v1.3.7`) | Only when the user explicitly enables and triggers the optional AI Auto-Sync feature, captures an 8.5-second audio sample from the active Disney+ or Netflix tab to align subtitle timestamps to spoken dialogue. Audio is never saved and capture stops immediately after analysis.                                                                                                                                                                                                         |
| `offscreen`                                   | permissions               | Initial (`v1.3.7`) | Hosts a temporary offscreen audio processing context required in Manifest V3 to read the 8.5-second `tabCapture` audio stream when the user runs optional AI Auto-Sync. Closed automatically as soon as capture finishes.                                                                                                                                                                                                                                                                    |
| `contextMenus`                                | permissions               | Initial (`v1.3.7`) | Adds a single localized right-click context menu item ("Search Google Images for '%s'" / "Google 이미지에서 '%s' 검색") scoped strictly to Disney+ / Netflix pages and the extension's Side Panel so learners can visually look up selected subtitle words.                                                                                                                                                                                                                                         |
| `https://*.disneyplus.com/*`                  | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below (CWS provides one 1,000-char field for all host permissions).                                                                                                                                                                                                                                                                                                                                                   |
| `https://www.netflix.com/*`                   | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `https://*.nflxvideo.net/*`                   | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `https://generativelanguage.googleapis.com/*` | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `https://api.openai.com/*`                    | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects OpenAI).                                                                                                                                                                                                                                                                                                                                                           |
| `https://api.anthropic.com/*`                 | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects Anthropic Claude).                                                                                                                                                                                                                                                                                                                                                 |
| `https://openrouter.ai/*`                     | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects OpenRouter).                                                                                                                                                                                                                                                                                                                                                       |
| `https://api.groq.com/*`                      | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects Groq).                                                                                                                                                                                                                                                                                                                                                             |

### Combined `Host permission justification` (Copy directly into CWS — 910 / 1,000 chars)

```text
- https://*.disneyplus.com/* and https://www.netflix.com/*: Inject the custom dual-subtitle overlay, interactive AI Chunk hover popup, and prosody rhythm visualizer, read subtitle/audio track metadata for the Side Panel transcript, and connect subtitle-level playback/seek controls on playback pages.

- https://*.nflxvideo.net/*: Fetch Netflix's official IMSC/TTML/WebVTT subtitle files directly from Netflix's timedtext CDN authorized by the user's active playback session to render dual subtitles and the Side Panel transcript locally.

- https://generativelanguage.googleapis.com/* (plus optional_host_permissions https://api.openai.com/*, https://api.anthropic.com/*, https://openrouter.ai/*, https://api.groq.com/*): Only when the user enables optional AI Auto-Sync or AI Chunk Mode with their own API key, send temporary 8.5s tab audio or subtitle lines directly to their selected AI provider's official API.
```

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (only optional user-triggered AI Auto-Sync or AI Chunk Mode with the user's own API key transmits temporary audio or subtitle text directly to the user's chosen official AI provider API; all other data stays local)

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
| :--- | :--- | :--- | :--- | :--- |
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No (user's own AI API keys are stored locally only and sent only to the selected provider's official API as auth header) | Only to the user-selected provider (`generativelanguage.googleapis.com`, `api.openai.com`, `api.anthropic.com`, `openrouter.ai`, or `api.groq.com`) when user enables AI Auto-Sync or AI Chunk Mode | Authenticate user's optional AI API call | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | Yes (temporarily when optional AI Auto-Sync or AI Chunk Mode with API key is enabled) | Temporary 8.5s tab audio or subtitle lines / hovered word sent directly to the user's selected AI provider API on explicit user action | Compute 0.01s subtitle timing offset or extract English learning chunks/meanings | Sent directly to the user's selected AI provider API only; no developer server, no other third parties |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy & Links

- **Chrome Web Store URL (Published)**: `https://chromewebstore.google.com/detail/kmhgphdkmgkjgcfonjfcgefjhcdjeeig` (`ID: kmhgphdkmgkjgcfonjfcgefjhcdjeeig`)
- **Privacy Policy URL** [REQUIRED]: `https://stockerman7.github.io/lingsody/privacy/` *(mirror: `https://github.com/stockerman7/lingsody/blob/main/PRIVACY.md`)*
- **Homepage URL**: `https://stockerman7.github.io/lingsody/`
- **Support URL**: `https://github.com/stockerman7/lingsody/issues`
- **Publisher Name**: `stockerman7`
- **Contact Email**: `stockerman7@gmail.com`
- **Visibility / Regions**: Public / All regions

---

## Version History

| Version | Date | Changes | Status |
| :--- | :--- | :--- | :--- |
| 1.5.2 | 2026-12-31 | Moved `autoPreprocess` (Auto-analyze new chunks), `promptOnCachedEpisode` (Ask before reusing cached chunks), and `showSecondaryInList` (Show secondary subtitles in transcript) from `lp_settings_v2.shared` into per-platform `platforms[id]` buckets with seamless legacy fallback and v1 migration alignment; 453/453 EN/KO i18n keys and 145/145 unit tests passing. | Ready for Upload |
| 1.5.1 | 2026-12-30 | 3-stage Custom Model ID validation (`assessCustomModelCompatibility()` in `src/core/ai-providers.js`): blocks malformed slugs/URLs (`is-error`), surfaces non-blocking yellow role warnings (`is-warn`, save allowed) when STT vs. text models appear mismatched (including honest Sync test warnings and OpenRouter `provider/model` hints), distinguishes STT vs. text custom model field descriptions, and appends model compatibility hints on 404 & model-related 400 API errors; 453/453 EN/KO i18n keys and 144/144 unit tests passing. | Published |
| 1.5.0 | 2026-12-29 | Multi-provider AI Sync (`Google Gemini` default free tier, `OpenAI Whisper`, `Groq Whisper Turbo`) and AI Chunk (`Google Gemini` default free tier, `OpenAI`, `Anthropic Claude`, `OpenRouter`) with per-provider key retention (`providerConfigs`), custom model ID escape hatch, inline zero-CLS key copy button, and `optional_host_permissions` runtime requests; gated English Prosody Rhythm to require both English audio and English primary subtitles across Disney+ and Netflix; hardened legacy Disney+ Gemini key migration into `providerConfigs.gemini`; 445/445 EN/KO i18n keys and 142/142 unit tests passing. | Published |
| 1.4.0 | 2026-12-27 | Automatic one-shot cross-extension migration (`LP_EXPORT_LEGACY_V1` → `{ ok, version, data }`) from legacy `Language Player for Disney+` (`apkfpbmgeejmlgceglflmekcnmnmkpgg` `v1.3.8+`) into `lp_*_v2` (`disney:*` namespace) with non-destructive union bookmark merge, cue-level episode chunk cache merge, write-failure retry safety, and dismissible Side Panel confirmation banner; hardened `DLP_CHUNK_ANALYZE_BATCH` `sendMessage` calls with `safeRuntimeSendAsync` against synchronous `Extension context invalidated.` errors; 392/392 EN/KO i18n keys and 125/125 unit tests passing. | Published |
| 1.3.9 | 2026-12-27 | Per-platform ON/OFF (`enabled`) isolation in `lp_settings_v2.platforms[platformId]` with seamless `shared.enabled` legacy fallback; tab-scoped toolbar icon/badge/tooltip (per-platform toggle on OTT tabs, ignored with idle icon on non-OTT tabs); platform-scoped Side Panel header switch tooltip; simplified CWS listing copy; 390/390 EN/KO i18n keys and 122/122 unit tests passing. | Superseded by 1.4.0 |
| 1.3.8 | 2026-12-26 | Initial Published Chrome Web Store release (`dist/lingsody-unified-v1.3.8.zip`) + completed 24-bit RGB CWS store graphics (`store-assets/cws-01..05.png` 1280×800 + `cws-small-promo-440x280.png` 440×280) and synchronized GitHub Pages / listing metadata. | Published |
| 1.3.7 | 2026-12-26 | Initial unified Chrome Web Store release of **Lingsody** combining Disney+ and Netflix under a single platform-isolated MV3 architecture: unified `lp_*_v2` storage with per-platform learning state isolation (`aiSync`, `chunkEnabled`, `chunkFilter`, `rhythm`) and fair-share 7.5MB/200ep chunk cache; dynamic per-platform theming (Disney+ Mint/Teal & Netflix Red); Side Panel pointer auto-blur (`focus-guard.js`) and `Space`/modifier forwarding; per-episode AI Auto-Sync auto-OFF reset on next episode/non-playback route; `[Subtitles]` toolbar pinning `Aa` text size slider beside Search with dynamic AI Sync button to its left; `playbackRate`-scaled English prosody rhythm visualization; frameless gradient cursive `L` Lingsody icons (active + OFF); 385/385 EN/KO i18n keys and 121/121 unit tests passing. | Superseded by 1.3.8 |

---

## Review Notes

### Reviewer Testing Guidance
- Reviewers testing playback features require an active Disney+ or Netflix subscription; please refer to the screenshots and bilingual visual guide (`https://stockerman7.github.io/lingsody/`) showing dual subtitles, AI Chunk hover lookup, Side Panel transcript/bookmarks, and Rhythm visualization.
- Both **AI Auto-Sync** and **AI Chunk Analysis** are completely optional (**OFF by default**) and require the user's own API key (Google Gemini by default, or optional OpenAI, Anthropic Claude, OpenRouter, or Groq upon runtime permission grant). AI Chunk Mode also works offline with a built-in English phrasal-verb & idiom fallback dictionary when no API key is configured.
- `https://*.nflxvideo.net/*` is used exclusively to fetch Netflix's IMSC/TTML/VTT subtitle streams authorized by the user's active Netflix playback session.

---

## Migration Notice Template (For Legacy `Language Player for Disney+` Listing — 4-Week Transition Before Unpublish)

> Lingsody 승인 후 새 CWS URL이 발급되면, 기존 `Language Player for Disney+` 스토어 설명 최상단에 아래 문구를 4주간 게시한 뒤 **게시 취소(Unpublish)** 합니다.

**Korean Notice:**
```text
📢 통합 후속작 [Lingsody] 출시 및 데이터 자동 이관 안내
이 확장 프로그램은 Disney+와 Netflix를 함께 지원하는 공식 통합 후속작 'Lingsody — AI Chunk + Dual Subtitles Language Player'로 이전됩니다.

⚠️ 기존 설정·북마크·AI 싱크·청크 캐시를 유지하려면 아래 순서로 진행해 주세요:
1) 기존 'Language Player for Disney+' 확장을 먼저 삭제하지 마세요.
2) Lingsody 설치: https://chromewebstore.google.com/detail/kmhgphdkmgkjgcfonjfcgefjhcdjeeig
3) Lingsody를 열면 기존 데이터가 자동 이관됩니다. 이관 완료 안내를 확인한 뒤 기존 확장을 삭제(또는 비활성화)해 주세요.

※ 본 항목은 약 4주간의 이전 안내 기간 후 게시가 중단될 예정입니다.
```

**English Notice:**
```text
📢 Moved to Our Unified Successor: Lingsody (Disney+ & Netflix)
This extension is moving to 'Lingsody — AI Chunk + Dual Subtitles Language Player', supporting both Disney+ and Netflix in one extension.

⚠️ To keep your saved settings, bookmarks, AI sync, and chunk cache, please follow this exact order:
1) Do NOT uninstall 'Language Player for Disney+' yet.
2) Install Lingsody: https://chromewebstore.google.com/detail/kmhgphdkmgkjgcfonjfcgefjhcdjeeig
3) Open Lingsody so your existing data transfers automatically. Once you see the transfer confirmation, remove or disable this old extension.

* This legacy listing will be unpublished after a ~4-week migration notice period.
```
