# Privacy Policy for Lingsody

**Last updated:** 2027-01-01

**Lingsody** (`Lingsody — AI Chunk + Dual Subtitles Language Player`) is a Chrome extension designed for language learning while watching videos on **Disney+**, **Netflix**, and opt-in **YouTube**. This policy explains what data the extension accesses, how it is stored, and when any data leaves your device.

## 1. What Data Is Stored Locally

The extension stores the following data **locally on your device only** (using Chrome's local extension storage and extension-origin IndexedDB):

- **Subtitle & UI preferences (`lp_settings_v2`)**: Selected primary/secondary subtitle languages, font size, color, shadow, background opacity, vertical position, Side Panel subtitle list text size (isolated separately for YouTube), custom keyboard shortcuts, per-platform AI Sync / AI Chunk / Chunk Display Filter / Rhythm / YouTube Sentence Reflow settings, and search tab preference.
- **Subtitle bookmarks (`lp_bookmarks_v2`)**: Per-platform, per-episode hashed identifiers of subtitle lines you explicitly star/bookmark (fair per-platform LRU cap).
- **Cached AI sync offsets (`lp_ai_sync_cache_v2`)**: Per-platform, per-episode subtitle timing offset values (in seconds) computed by the optional AI Auto-Sync feature.
- **Cached chunk analysis (Extension-Origin IndexedDB `lingsody_db` + legacy `lp_chunk_cache_v2`)**: Per-platform, per-episode compact linguistic chunk metadata (phrasal verbs, idioms, spoken expressions, definitions) computed by the optional AI Chunk feature, stored locally in browser IndexedDB with no 10MB cap to avoid redundant API requests.
- **AI Provider API keys (optional)**: Only if you choose to enter your own API key(s) for AI Auto-Sync (Google Gemini, OpenAI, or Groq) and/or AI Chunk Mode (Google Gemini, OpenAI, Anthropic Claude, or OpenRouter). **API keys are strictly excluded from JSON Backup exports and are never overwritten during Restore.**
- **Session tab ID (`chrome.storage.session`)**: A temporary browser tab ID used only to reuse a single Google Search tab during the current browser session when search tab reuse is enabled. Cleared automatically when the browser closes.

No personal profile, account credentials, browsing history, analytics, or tracking telemetry are collected by the developer.

## 2. When Data Leaves Your Device (Optional Features Only)

By default, **all core features (dual subtitles, Side Panel transcript, search, bookmarks, hotkeys, manual sync, English rhythm visualization, built-in offline phrasal verb fallback dictionary, and subtitle click replay) operate 100% locally on your device** without transmitting any data to external servers.

Data is transmitted off your device **only when you explicitly use one of the following optional features**:

1. **AI Auto-Sync (Optional, Off by Default)**
   - When you enter your own API key for your chosen speech provider (**Google Gemini** `https://generativelanguage.googleapis.com` by default, or optionally **OpenAI** `https://api.openai.com` or **Groq** `https://api.groq.com` after granting runtime host permission) and trigger AI Auto-Sync, the extension temporarily captures an 8.5-second audio clip from your active Disney+, Netflix, or opt-in YouTube tab along with nearby subtitle lines and sends them directly from your browser to that chosen provider's official API to compute subtitle timing alignment.
   - The audio clip is held only in memory during analysis and is immediately discarded afterward. It is never stored locally or sent to any developer-operated server.

2. **AI Chunk Analysis & `Alt`/`Option` Single-Word Meaning Lookup (Optional, Off by Default)**
   - When you enable AI Chunk Mode and enter your own API key in `[API] > AI Chunk` (**Google Gemini** `https://generativelanguage.googleapis.com` by default, or optionally **OpenAI** `https://api.openai.com`, **Anthropic Claude** `https://api.anthropic.com`, or **OpenRouter** `https://openrouter.ai` after granting runtime host permission), the extension sends sliding-window subtitle dialogue lines (~60 lines around your playback position) — or a single hovered word with its subtitle sentence when you hold `Alt`/`Option` — directly from your browser to your selected provider's official API to extract English idioms, phrasal verbs, and concise English definitions.
   - Each provider's handling of API requests is governed by that provider's respective privacy policy and API terms (e.g., [Google Privacy Policy](https://policies.google.com/privacy) & [Gemini API Terms](https://ai.google.dev/gemini-api/terms), OpenAI, Anthropic, OpenRouter, or Groq API terms).

3. **Subtitle Track Retrieval on Supported Streaming Sites**
   - On Disney+ (`https://*.disneyplus.com/*`), Netflix (`https://www.netflix.com/*`, `https://*.nflxvideo.net/*`), and—only after you explicitly grant optional host permission—YouTube (`https://www.youtube.com/*` watch/live pages, Shorts excluded), the extension reads subtitle track files already authorized for your active playback session in your browser solely to render dual custom subtitles and the Side Panel transcript locally. Subtitle content is never sent to any developer server.

4. **Google Search Lookup (Optional, User-Triggered)**
   - When you click a `? means` or image icon inside the Chunk hover popup, or right-click selected text and choose *"Search Google Images for '...'"* (*"Google 이미지에서 '...' 검색"*), the browser opens (or reuses) a tab to Google Search (`https://www.google.com/search?...`) with your chosen phrase or word.

## 3. Data Sharing & Sale

- The developer operates **no backend servers** and receives **none** of your data.
- Your data is **never sold**, rented, or shared with third-party advertisers, data brokers, or analytics providers.

## 4. Data Retention & User Controls

- Local settings, bookmarks, cached sync offsets, cached chunk analysis, and your optional AI API keys remain on your device until you clear them or uninstall the extension.
- You can clear bookmarks per episode (`Alt/Option + Click` on the star filter button), re-analyze the current episode or clear all cached chunk analysis (`Re-analyze Chunks` / `Reset All Cache` in `[API] > AI Chunk`), remove your saved API key(s) from the `[API]` tab, or uninstall the extension at any time to permanently delete all locally stored data.

## 5. Disclaimer

Lingsody is an independent, unofficial tool and is not affiliated with, endorsed by, or sponsored by The Walt Disney Company (Disney+), Netflix, Inc. (Netflix), or Google LLC (YouTube).

## 6. Changes to This Policy

If this privacy policy changes, the updated version will be published at this URL with a revised "Last updated" date.

## 7. Contact

For privacy questions or support, please contact: **stockerman7@gmail.com** or open an issue at https://github.com/stockerman7/lingsody/issues.

---

# 개인정보처리방침 (한국어 요약)

**최종 수정일:** 2027-01-01

- **로컬 저장 전용**: 자막 스타일·플랫폼별 학습 설정(`lp_settings_v2`), 단축키 설정, 에피소드별 북마크(`lp_bookmarks_v2`), AI 싱크 보정값(`lp_ai_sync_cache_v2`), 에피소드별 컴팩트 청크 분석 캐시(확장 전용 로컬 IndexedDB `lingsody_db`, 10MB 제한 없음), 그리고 사용자가 선택적으로 입력한 AI API 키(Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Groq)는 오직 사용자의 브라우저 로컬 저장소에만 보관됩니다. (`[API] > 백업`의 JSON 내보내기에는 API 키가 절대 포함되지 않으며, 복원 시에도 기존 키를 덮어쓰지 않습니다.)
- **개발자 서버 미운영**: 개발자는 어떠한 개인정보·시청 기록·분석 로그도 수집하거나 별도 서버로 전송하지 않습니다.
- **자막 트랙 읽기**: Disney+(`*.disneyplus.com`), Netflix(`www.netflix.com`, 자막 CDN `*.nflxvideo.net`), 그리고 사용자가 선택적 권한을 허용한 경우에 한해 YouTube(`www.youtube.com` 일반/라이브 영상, Shorts 제외)에서 현재 시청 세션의 자막·오디오 트랙 메타데이터를 브라우저 내부로만 읽어 이중 자막과 사이드 패널 대본을 렌더링합니다.
- **선택 기능 사용 시 외부 전송**:
  - **AI 자동 싱크(기본 OFF)**: 사용자가 선택한 음성 AI 제공자(기본 Google Gemini `generativelanguage.googleapis.com`, 선택 시 권한 허용 후 OpenAI `api.openai.com` 또는 Groq `api.groq.com`)에 본인의 API 키를 등록하고 실행한 경우에만 현재 탭의 8.5초 음성 샘플과 인근 자막 텍스트가 해당 공식 API로 직접 전송되며, 분석 직후 메모리에서 즉시 폐기됩니다.
  - **AI 청크 분석 및 `Alt`/`Option` 단어 뜻 조회(기본 OFF)**: 사용자가 AI 청크 모드를 켜고 선택한 제공자(기본 Google Gemini, 선택 시 권한 허용 후 OpenAI, Anthropic Claude `api.anthropic.com`, 또는 OpenRouter `openrouter.ai`)에 본인의 API 키를 등록한 경우에만 현재 재생 구간 인근 대사(약 60줄) 또는 `Alt`/`Option`으로 조회한 단어와 해당 문장이 해당 공식 API로 직접 전송됩니다.
  - **Google 검색 열기**: 사용자가 팝업 내 `? means`/이미지 검색 아이콘을 클릭하거나 우클릭 이미지 검색 메뉴를 선택한 경우에만 Google 검색 탭이 열립니다.
- **데이터 삭제**: 북마크 전체 삭제(`Option/Alt + 클릭`), `[API] > AI 청크`의 `다시 청크 분석` 또는 `전체 캐시 초기화`, `[API] > 백업`에서 YouTube 권한 해제, `[API]` 탭에서 키 삭제, 또는 확장 프로그램 제거 시 로컬 데이터가 즉시 삭제됩니다.
- **면책 고지**: Lingsody는 Disney+, Netflix, YouTube와 제휴·승인 관계가 없는 독립 비공식 도구입니다.
- **문의**: `stockerman7@gmail.com` · https://github.com/stockerman7/lingsody/issues
