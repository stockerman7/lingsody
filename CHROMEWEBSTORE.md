# Chrome Web Store Listing — Lingsody

> Last Updated: 2027-01-02 (`v1.6.2` Release, Unified Disney+ & Netflix + Opt-In YouTube)

## Store Listing

**Extension Name** [REQUIRED]
`Lingsody — AI Chunk + Dual Subtitles Language Player` (unified across `_locales/en` and `_locales/ko`)

**Short Description** [REQUIRED]
- English (`_locales/en`, 126 / 132 chars):
  `Dual subtitles, AI Chunk hover dictionary, 1-click replay, bookmarks, AI sync & prosody rhythm for Disney+, Netflix & YouTube.`
- Korean (`_locales/ko`, 100 / 132 chars):
  `디즈니+·넷플릭스·유튜브 이중 자막, 청크 호버 사전, 자막 클릭 1회 재생, 북마크·AI 싱크·리듬 시각화로 영어 공부와 쉐도잉을 돕는 언어 학습 플레이어 Lingsody입니다.`

**Detailed Description (English — `en` Locale)** [REQUIRED]
Turn Disney+, Netflix, and YouTube (opt-in) into a language-learning and shadowing player with dual subtitles, English AI Chunk hover lookup, spoken rhythm visualization, a synced Side Panel transcript, bookmarks, unlimited local IndexedDB chunk storage, JSON backup/restore, and optional AI auto-sync.

What's New:
- v1.6.2: Polished Side Panel Style and API sub-tab spacing to match card margins consistently across all platforms, and updated bilingual guide visuals.
- v1.6.1: Linked YouTube auto-caption AI Chunking directly with Sentence Reflow (auto-enabling Reflow with Chunk and removing the extra prompt), reset AI Chunk & Sentence Reflow to OFF on every new YouTube video/tab, isolated YouTube's 16 hotkeys from Disney+/Netflix, preserved native `Shift` shortcuts (`Shift+,/.`, `Shift+/`, `Shift+N`), added an inline confirmation guard to `Reset All Cache`, and cleaned up obsolete v1.6.0 auto-caption caches automatically.
- v1.6.0: Added opt-in YouTube support (standard & live videos, Shorts excluded) with native player controls, auto-caption Sentence Reflow (`S`), YouTube-isolated styles, and per-tab AI OFF defaults; expanded chunk cache to unlimited local IndexedDB storage with safe JSON Backup & Restore (`API > Backup`, API keys excluded); enabled subtitle hover auto-pause even with AI Chunk OFF.

Key Features:
- Dual Subtitles (Disney+, Netflix & Opt-In YouTube): Combine any two subtitle languages with customizable size, color, weight, shadow, background, balanced multi-line wrapping, and drag-to-position. Per-platform ON/OFF and learning settings stay isolated across tabs, and YouTube keeps its own subtitle styles and `Aa` transcript size separate from Disney+/Netflix.
- YouTube Auto-Caption Sentence Reflow (`S`, Default OFF): Optional word-timestamp sentence regrouping for YouTube `[Auto]` captions (handling abbreviations, `>>` speaker changes, and silence pauses) with instant zero-network toggling. AI Chunking on `[Auto]` captions runs exclusively with Sentence Reflow enabled: turning AI Chunk ON automatically enables Sentence Reflow, turning Sentence Reflow OFF turns AI Chunk OFF, and both reset to OFF on every new video or tab.
- Unlimited Local IndexedDB Cache & JSON Backup (`API > Backup`): Store unlimited AI Chunk study history locally with zero 10MB cap, and export/merge settings, provider/model names, bookmarks, AI sync offsets, and chunk caches safely without ever exporting API keys.
- AI Chunk Hover Dictionary & 1× Line Replay: Highlights key phrasal verbs, idioms, and spoken expressions (with local cache and offline fallback). Hover to auto-pause and view concise English meanings + Google search, or click a line to replay once. Supports Google Gemini (default free tier), OpenAI, Anthropic Claude, and OpenRouter. *(English primary subtitles; secondary supports all languages.)*
- English Prosody Rhythm (`N`): Highlights stressed spoken words with smooth, zero-reflow micro-pulses synced to playback speed when both spoken audio and primary subtitles are English.
- Side Panel Transcript & Bookmarks: Synced cue list with `Aa` sizing, search (`Cmd/Ctrl+F`), click-to-seek, and starred clip shadowing (`B` / `V`).
- Custom Hotkeys & Optional AI Auto-Sync: IME-independent shortcuts (`Hotkeys` tab, global `Alt+Shift+L` / `Alt+Shift+S`), saved independently on YouTube while Disney+/Netflix stay shared; native `Shift` shortcuts (`Shift+,/.`, `Shift+/`, `Shift+N`) pass through untouched. Also includes manual sync (`0.10s`/`0.01s`) and optional `0.01s` AI Auto-Sync via Google Gemini, OpenAI Whisper, or Groq Whisper Turbo.

How to Use:
1. Play any video on Disney+ or Netflix—or click the Lingsody icon on YouTube to enable optional YouTube access once.
2. Open the Side Panel (`Alt+Shift+S` or player button) and toggle AI Chunk Mode (`C`).
3. Choose subtitle languages in `Style`, customize keys in `Hotkeys`, and optionally connect your AI provider or back up data in `API`.

Guide & Privacy:
- User Guide: https://stockerman7.github.io/lingsody/
- All settings, bookmarks, IndexedDB caches, and optional API keys stay locally on your device—no developer servers or tracking. Independent, unofficial tool not affiliated with Disney+, Netflix, or YouTube.

---

**상세 설명 (한국어 — `ko` 로캘)**
Disney+ · Netflix · YouTube(선택 활성화)를 이중 자막, AI 영어 청크 호버 사전, 영어 리듬 시각화, 실시간 사이드 패널 대본, 북마크 쉐도잉, 무제한 로컬 IndexedDB 캐시, JSON 백업·복원, 선택형 AI 자동 싱크를 갖춘 언어 학습 플레이어로 바꿔 주는 확장 프로그램입니다.

최근 업데이트:
- v1.6.2: 사이드 패널 [스타일]·[API] 하위 탭 상단 여백을 전체 카드 간격과 일관되게 다듬고, 한/영 사용 가이드 이미지를 최신 UI 기준으로 업데이트했습니다.
- v1.6.1: YouTube 자동 자막 AI 청크가 `문장 정리`와 함께 동작하도록 정리(청크 ON 시 문장 정리 자동 연동, 별도 확인 팝업 제거), YouTube 새 탭·다음 영상·재생목록 이동마다 청크·문장 정리 기본 OFF 리셋, YouTube 단축키 16개 별도 저장 및 `Shift` 조합 단축키(`Shift+,/.`, `Shift+/`, `Shift+N`) 지원, `전체 캐시 초기화` 확인창 추가 및 구 `v1.6.0` 자동 자막 캐시 1회성 자동 정리.
- v1.6.0: YouTube 선택형 지원 추가(일반·라이브 영상, Shorts 제외) — 플레이어 하단 컨트롤 바 통합, 자동 자막 `문장 정리`(단축키 `S`), YouTube 독립 스타일 및 새 탭 AI 기본 OFF 지원; 청크 캐시 무제한 로컬 저장(IndexedDB) 확장 및 안전한 JSON 백업·복원(`API > 백업`, API 키 제외) 추가; AI 청크 OFF에서도 자막 호버 일시정지 지원.

주요 기능:
- Disney+ · Netflix · YouTube(선택 활성) 통합 이중 자막: 원하는 두 언어 자막을 동시 표시하고 스타일·균형 줄바꿈·위치를 자유롭게 조절합니다. 플랫폼별 ON/OFF와 학습 설정이 독립 유지되며, YouTube는 자막 스타일과 `Aa` 대본 크기도 별도 저장됩니다.
- YouTube 자동 자막 문장 정리 (`S`, 기본 OFF): 단어 타임스탬프 기반으로 끊긴 자동 자막을 자연스러운 문장 단위로 정리하며 네트워크 재요청 없이 즉시 전환합니다. `[Auto]` 자막에서 AI 청크를 켜면 `문장 정리`가 함께 켜지고, `문장 정리`를 끄면 청크도 함께 꺼지며, 새 영상·새 탭마다 모두 OFF로 초기화됩니다.
- 무제한 로컬 IndexedDB 캐시 & JSON 백업(`[API] > [백업]`): 10MB 제한 없이 학습한 청크 캐시를 기기에 보관하며, API 키를 제외한 모든 설정·모델명·북마크·싱크·청크 캐시를 안전하게 내보내고 비파괴 병합 복원합니다.
- AI 청크 호버 사전 & 클릭 1회 재생: 핵심 구동사·관용구·구어 표현에 밑줄을 표시하며(로컬 캐시·오프라인 사전 내장), 호버 시 자동 일시정지 후 영문 뜻과 Google 검색을 제공합니다. Google Gemini(기본 무료 티어), OpenAI, Anthropic Claude, OpenRouter를 지원하며 주 자막 클릭 시 해당 대사만 1회 재생합니다. *(영어 주 자막 전용, 보조 자막 전 언어 지원)*
- 영어 리듬(Prosody) 시각화 (`N`): 영어 음성과 영어 주 자막이 함께 재생될 때 발화 강세 단어를 재생 속도에 맞춰 흔들림 없이 강조합니다.
- 사이드 패널 대본 & 북마크: 글자 크기(`Aa`), 검색(`Cmd/Ctrl+F`), 클릭 이동, 별표 북마크(`B`) 및 연속 구간 쉐도잉(`V`)을 지원합니다.
- 한/영 무관 단축키 & 선택형 AI 자동 싱크: `[단축키]` 커스터마이징(전역 `Alt+Shift+L` / `Alt+Shift+S`)을 지원하며 YouTube 단축키는 Disney+·Netflix와 독립 저장됩니다. `Shift` 조합(`Shift+,/.`, `Shift+/`, `Shift+N`)은 그대로 통과하며, 수동 싱크(`0.10s`/`0.01s`) 및 Google Gemini·OpenAI Whisper·Groq Whisper 기반 AI 자동 싱크를 지원합니다.

사용 방법:
1. Disney+ 또는 Netflix에서 영상을 재생하거나, YouTube에서 Lingsody 아이콘을 눌러 1회 권한을 활성화합니다.
2. 플레이어 버튼(또는 `Alt+Shift+S`)으로 사이드 패널을 열고 `C`로 AI 청크 모드를 전환합니다.
3. `[스타일]`에서 자막을 설정하고, 필요 시 `[API]`에서 AI 제공자 키 연결 또는 데이터 백업을 이용합니다.

사용법 및 개인정보 안내:
- 상세 가이드: https://stockerman7.github.io/lingsody/ko/
- 모든 설정·북마크·IndexedDB 캐시·API 키는 기기 내부에만 저장되며 개발자 서버나 추적을 사용하지 않습니다. Disney+, Netflix, YouTube와 제휴 관계가 없는 독립 비공식 도구입니다.

**Category** [REQUIRED]
Education (`교육`) — fallback: Productivity (`생산성`)

**Single Purpose** [REQUIRED]
Provides dual custom subtitles, interactive English AI Chunk hover lookup and one-shot line replay, English prosody rhythm visualization, a synced Side Panel transcript with bookmarks and local backup, and optional audio-based subtitle sync for language learning on Disney+, Netflix, and opt-in YouTube.

**Primary Language** [REQUIRED]
Korean (한국어) — English (`en`) & Korean (`ko`) listings both provided above

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Bilingual Visual Guide (EN/KO) | 2400×1640 / 3200×1960 (2× Retina) | ✅ Ready | `docs/assets/{en,ko}/guide-01..08.png`, `shortcut-keyboard-map.png` |
| CWS Store Screenshots [REQUIRED] | 1280×800 24-bit RGB PNG (no alpha) × 5 | ✅ Ready | `store-assets/v1.6.0/cws-01-dual-subtitles.png` .. `cws-05-ai-sync-hotkeys.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 24-bit RGB PNG (no alpha) | ✅ Ready | `store-assets/v1.6.0/cws-small-promo-440x280.png` |

---

## Permissions Justification

> **Status Guide (`v1.6.2`)**: Unified Lingsody Chrome Web Store submission covering Disney+, Netflix, and opt-in YouTube (`optional_host_permissions` + `scripting`). Static `host_permissions` are unchanged from `v1.5.2` (zero re-consent disable risk for existing users).

| Permission                                    | Type                      | Status             | Justification (Copy directly into CWS Privacy tab)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| :-------------------------------------------- | :------------------------ | :----------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                     | permissions               | Initial (`v1.3.7`) | Stores user subtitle styling preferences, per-platform language/learning settings (`lp_settings_v2`), custom keyboard shortcuts, per-episode subtitle bookmarks (`lp_bookmarks_v2`), cached AI sync offsets (`lp_ai_sync_cache_v2`), optional user-supplied AI API keys locally in `chrome.storage.local` (chunk analysis caches are stored locally in extension-origin IndexedDB with no 10MB cap), and a session-only search tab ID in `chrome.storage.session`. |
| `sidePanel`                                   | permissions               | Initial (`v1.3.7`) | Displays the interactive subtitle transcript, bookmark filter, style & rhythm controls, hotkey editor, AI Sync / AI Chunk settings, and Backup/Platform controls in Chrome's Side Panel scoped exclusively to Disney+, Netflix, and YouTube tabs.                                                                                                                                                                                                                  |
| `tabs`                                        | permissions               | Initial (`v1.3.7`) | Detects when the active tab is on `disneyplus.com`, `netflix.com`, or `youtube.com` to automatically enable/disable the tab-scoped Side Panel and toolbar icon state, routes messages between the Side Panel and the active playback tab, and opens or reuses a Google Search tab directly beside the active tab when the user clicks a lookup button or context menu item.                                                                                        |
| `tabCapture`                                  | permissions               | Initial (`v1.3.7`) | Only when the user explicitly enables and triggers the optional AI Auto-Sync feature, captures an 8.5-second audio sample from the active playback tab to align subtitle timestamps to spoken dialogue. Audio is never saved and capture stops immediately after analysis.                                                                                                                                                                                         |
| `offscreen`                                   | permissions               | Initial (`v1.3.7`) | Hosts a temporary offscreen audio processing context required in Manifest V3 to read the 8.5-second `tabCapture` audio stream when the user runs optional AI Auto-Sync. Closed automatically as soon as capture finishes.                                                                                                                                                                                                                                          |
| `contextMenus`                                | permissions               | Initial (`v1.3.7`) | Adds a single localized right-click context menu item ("Search Google Images for '%s'" / "Google 이미지에서 '%s' 검색") scoped strictly to supported playback pages and the extension's Side Panel so learners can visually look up selected subtitle words.                                                                                                                                                                                                              |
| `scripting`                                   | permissions               | Added (`v1.6.0`)   | Dynamically registers and injects Lingsody's YouTube bridge and subtitle overlay scripts (`youtube-bridge.js`, `loader.js`) ONLY after the user explicitly grants optional host permission for `https://www.youtube.com/*`, and unregisters them immediately when the user disables YouTube. Never executes on any other site.                                                                                                                                     |
| `https://*.disneyplus.com/*`                  | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below (CWS provides one 1,000-char field for all host permissions).                                                                                                                                                                                                                                                                                                                         |
| `https://www.netflix.com/*`                   | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below.                                                                                                                                                                                                                                                                                                                                                                                      |
| `https://*.nflxvideo.net/*`                   | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below.                                                                                                                                                                                                                                                                                                                                                                                      |
| `https://generativelanguage.googleapis.com/*` | host_permissions          | Initial (`v1.3.8`) | Covered in the single combined **Host permission justification** block below.                                                                                                                                                                                                                                                                                                                                                                                      |
| `https://www.youtube.com/*`                   | optional_host_permissions | Added (`v1.6.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user opts in to YouTube support).                                                                                                                                                                                                                                                                                                                     |
| `https://api.openai.com/*`                    | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects OpenAI).                                                                                                                                                                                                                                                                                                                                 |
| `https://api.anthropic.com/*`                 | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects Anthropic Claude).                                                                                                                                                                                                                                                                                                                       |
| `https://openrouter.ai/*`                     | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects OpenRouter).                                                                                                                                                                                                                                                                                                                             |
| `https://api.groq.com/*`                      | optional_host_permissions | Added (`v1.5.0`)   | Covered in the single combined **Host permission justification** block below (requested at runtime only when user selects Groq).                                                                                                                                                                                                                                                                                                                                   |

### Combined `Host permission justification` (Copy directly into CWS — 808 / 1,000 chars)

```text
- https://*.disneyplus.com/*, https://www.netflix.com/*, and optional https://www.youtube.com/* (only when user opts in): Render dual custom subtitles, AI Chunk hover lookup, and English rhythm visualization, read subtitle/audio metadata for the Side Panel transcript, and connect subtitle-level seek/replay controls.

- https://*.nflxvideo.net/*: Fetch Netflix's official IMSC/TTML/VTT subtitle streams directly from Netflix's timedtext CDN authorized by the user's active playback session.

- https://generativelanguage.googleapis.com/* (and optional api.openai.com, api.anthropic.com, openrouter.ai, api.groq.com): Only when the user enables optional AI Auto-Sync or AI Chunk Mode with their own API key, send temporary 8.5s tab audio or subtitle lines directly to their chosen AI provider's official API.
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
| 1.6.2 | 2027-01-02 | Polished Side Panel `Style` and `API` `.dlp-style-subtabs` top padding (`7px` → `12px`) for uniform spacing with card margins across all platforms; refreshed bilingual Step 8 guide PNGs (`docs/assets/{en,ko}/guide-08-youtube-and-reflow.png`) with the authentic 9-control `Style > Primary` UX, straight orthogonal callout lines, and jargon-free `English [Auto]` dropdown; shortened shortcut map headings to `단축키 배치도` / `Shortcut Layout` in both HTML and PNGs; 504/504 EN/KO i18n keys and 186/186 unit tests passing. | Ready to Upload |
| 1.6.1 | 2027-01-02 | Unified YouTube auto-caption (`[Auto]`) AI Chunking exclusively onto Sentence Reflow (`en-asr-sent`) — removed the separate Sentence Reflow prompt modal and `autoReflowOnChunk` checkbox, auto-enables Sentence Reflow when turning AI Chunk ON, disables AI Chunk when turning Sentence Reflow OFF (leaving Reflow ON when turning only Chunk OFF); isolated `sentenceReflow` per tab and reset both AI Chunk and Sentence Reflow to OFF on every new YouTube video/tab/playlist/non-playback route; isolated YouTube's 16 customizable hotkeys (`capabilities.isolatedHotkeys: true`) under `platforms.youtube.hotkeys` while Disney+/Netflix stay shared; passed through `Shift` key combinations (`Shift+,/.`, `Shift+/`, `Shift+N`) to preserve native YouTube shortcuts; added an inline confirmation guard to `Reset All Cache` (`API > AI Chunk`); added idempotent one-shot cleanup (`lp_chunk_db_pruned_yt_asr_v1`) pruning obsolete v1.6.0 YouTube raw `*-asr` chunk records while keeping `*-asr-sent`, manual `en`, Disney+, and Netflix intact; 504/504 EN/KO i18n keys and 186/186 unit tests passing. | Published |
| 1.6.0 | 2027-01-01 | Opt-in YouTube support (`/watch`, `/live/`, excluding `/shorts/`) via `optional_host_permissions` + `scripting` with 3-button native control-bar integration (`Settings`, `AI Chunk`, `Sentence Reflow`), Coral Red theme, per-tab AI Sync/AI Chunk OFF-by-default isolation, isolated YouTube display styles & `Aa` list size, automatic duplicate-secondary disable, and YouTube Auto-Caption `Sentence Reflow` (`Primary` header, control bar, `S` hotkey, midpoint balanced clause split, fresh-chunk prompt modal, `en-asr`/`en-asr-sent` cache isolation); unlimited extension-origin IndexedDB chunk cache with one-shot migration; Allow-List JSON Backup & non-destructive Restore (`API > Backup`, API keys excluded); always-on hover auto-pause (even with Chunk OFF), wider balanced 2-line wrap, auto-exit drag mode on tab switch, Bookmark Filter finished-clip highlight pin, and root-anchored OFF toolbar icons; 506/506 EN/KO i18n keys and 178/178 unit tests passing. | Superseded by 1.6.1 |
| 1.5.2 | 2026-12-31 | Moved `autoPreprocess` (Auto-analyze new chunks), `promptOnCachedEpisode` (Ask before reusing cached chunks), and `showSecondaryInList` (Show secondary subtitles in transcript) from `lp_settings_v2.shared` into per-platform `platforms[id]` buckets with seamless legacy fallback and v1 migration alignment; 453/453 EN/KO i18n keys and 145/145 unit tests passing. | Published |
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
