# Chrome Web Store Listing — Lingsody

> Last Updated: 2026-12-26 (`v1.3.8`, Unified Disney+ & Netflix Release)

## Store Listing

**Extension Name** [REQUIRED]
`Lingsody — AI Chunk + Dual Subtitles Language Player` (unified across `_locales/en` and `_locales/ko`)

**Short Description** [REQUIRED]
- English (`_locales/en`, 110 / 132 chars):
  `Where language becomes rhythm. Master real-world English through AI Chunks, prosody pulse, and dual subtitles.`
- Korean (`_locales/ko`, 58 / 132 chars):
  `언어의 본질은 소리와 리듬입니다. AI 청크와 운율(Prosody) 시각화로 영상 속 살아있는 영어를 익히세요.`

**Detailed Description (English — `en` Locale)** [REQUIRED]
Where language becomes rhythm. Turn Disney+ and Netflix into a dedicated language-learning and shadowing player with dual subtitles, interactive English AI Chunk lookup, spoken rhythm visualization, a synced Side Panel transcript, bookmarks, and optional 0.01-second AI auto-sync.

What's New:

- v1.3.8 (Lingsody Unified CWS Release): Packaging & store-listing polish for initial Chrome Web Store submission (`1280×800` 5-slide global screenshots + `440×280` small promo tile, 24-bit RGB PNG) with unified Disney+ & Netflix support, dynamic per-platform theming and isolated per-platform learning settings, Side Panel pointer auto-blur, per-episode AI Auto-Sync default OFF reset, pinned `Aa` list text size slider beside Search, and the finalized frameless gradient `L` Lingsody icon.

Key Features:

- Unified Disney+ & Netflix Dual Subtitles: Show any two subtitle languages together on both Disney+ and Netflix with independent font size, color, weight, shadow, background, line wrap, and drag-to-position controls. Per-platform language and learning toggles stay neatly isolated even across simultaneous multi-tab sessions.

- AI Chunk Mode & Interactive Hover Dictionary: Automatically underlines key phrasal verbs, idioms, short spoken expressions, and cultural icons (with local fair-share caching and an offline built-in dictionary fallback). Filter displayed categories in 0ms anytime, and hover over a subtitle to auto-pause and view concise English meanings plus instant Google "means"/image search. Use `Alt(Option)+Hover` to look up and save any word, `Shift+Hover` to remove, and `Ctrl+Hover` to clear & re-analyze. *(AI Chunk analysis is for English primary subtitles; secondary subtitles support all languages offered by Disney+ and Netflix.)*

- One-Click Line Replay & English Prosody Rhythm: Click a primary subtitle in AI Chunk Mode to replay that line once and auto-pause at the end. Enable `Style > Rhythm` (hotkey `N`) to highlight stressed English words in sync with speech (`playbackRate`-aware, zero layout shift, customizable timing offset).

- Synced Side Panel & Shadowing Bookmarks: Follow the full episode transcript beside the video with 0.01s timestamps, chunk underlines, adjustable text size (`Aa`), instant search (`Cmd+F` / `Ctrl+F`), and click-to-seek. Star key sentences (`B`) and enable Bookmark Filter (`V`) to practice saved lines with contiguous one-shot replay.

- IME-Independent Hotkeys & Optional 0.01s AI Auto-Sync: Customize playback, bookmark, chunk (`C`), rhythm (`N`), subtitle hide, position, and manual sync (`0.10s`/`0.01s`) hotkeys in the `Hotkeys` tab (global shortcuts at `chrome://extensions/shortcuts`). Optionally connect your own Google Gemini API key for 0.01-second audio-based AI Auto-Sync.

How to Use:

1. Open any movie or episode on Disney+ or Netflix.

2. Click the top-right Lingsody button (or press `Alt+Shift+S`) to open the Side Panel, or the AI Chunk button right below it (or press `C`) to toggle AI Chunk Mode.

3. Pick your subtitle languages in `Style` and customize shortcuts in `Hotkeys`.

4. *(Optional)* Add your own Google Gemini API key in `API` (`AI Sync` / `AI Chunk`) for 0.01s AI Auto-Sync and contextual chunk lookup.

Guide & Privacy:

- Visual User Guide: https://stockerman7.github.io/lingsody/
- All settings, bookmarks, caches, and optional API keys stay locally on your device—no developer servers or tracking. API requests go directly to Google's official Gemini API only when you explicitly enable those features. Lingsody is an independent, unofficial tool and is not affiliated with Disney+ or Netflix.

---

**상세 설명 (한국어 — `ko` 로캘)**
언어의 본질은 소리와 리듬입니다. Disney+와 Netflix 시청 중 이중 자막, AI 영어 청크 호버 사전, 영어 리듬(Prosody) 시각화, 실시간 사이드 패널 대본, 북마크 쉐도잉, 선택형 0.01초 AI 자동 싱크로 살아있는 영어를 익히는 통합 언어 학습 플레이어입니다.

최근 업데이트:

- v1.3.8 (Lingsody 통합 CWS 출시): Chrome Web Store 신규 제출용 패키지(`v1.3.8`) 및 홍보 에셋(1280×800 글로벌 스크린샷 5장, 440×280 스몰 프로모 타일) 완비. Disney+·Netflix 통합 지원(플랫폼별 자동 테마·학습 설정 격리), 사이드 패널 클릭 직후 포커스 자동 해제, 다음 에피소드 AI 싱크 기본 OFF 초기화, 자막 탭 `Aa` 슬라이더 검색 버튼 옆 고정, 투명 배경 그라데이션 필기체 `L` 아이콘 포함.

주요 기능:

- Disney+ & Netflix 통합 이중 자막: 두 플랫폼이 제공하는 모든 언어를 주/보조 자막으로 조합해 띄우고 크기·색상·굵기·그림자·배경·줄바꿈·위치를 영상 위 드래그와 함께 자유롭게 조절할 수 있습니다. 두 플랫폼 탭을 동시에 열어도 언어·학습 상태가 서로 독립 유지됩니다.

- AI 청크 모드 & 말풍선 호버 사전: 핵심 구동사·관용구·짧은 구어 표현·문화 아이콘에 점선 밑줄을 표시합니다(플랫폼별 공정 할당 로컬 캐시·오프라인 사전 내장). 4대 카테고리 표시 필터를 API 재호출 없이 0ms로 바꾸고, 자막에 마우스를 올리면 자동 일시정지되며 영문 뜻과 Google 뜻/이미지 검색 팝업이 열립니다. `Alt(Option)+호버` 추가, `Shift+호버` 제거, `Ctrl+호버` 캐시 비우기를 지원합니다. *(청크·사전은 영어 주 자막 전용, 보조 자막은 전 언어 지원)*

- 1회 클릭 재생 & 영어 리듬(Prosody) 시각화: AI 청크 모드에서 영상 위 주 자막을 클릭하면 해당 대사만 1회 재생 후 자동 정지합니다. `[스타일] > [리듬]`(단축키 `N`)으로 발화 강세 단어를 흔들림 없는 미세 펄스로 강조하고 타이밍 오프셋을 조절할 수 있습니다.

- 실시간 사이드 패널 & 북마크 쉐도잉: 영상 옆 대본에서 글자 크기(`Aa`), 청크 밑줄, 검색(`Cmd+F` / `Ctrl+F`), 클릭 이동을 지원합니다. 중요한 문장을 북마크(`B`)하고 필터(`V`)로 모아 연속 구간 1회 재생으로 쉐도잉할 수 있습니다.

- 한/영 무관 단축키 & 선택형 0.01초 AI 자동 싱크: 자막 탐색, 북마크, 청크(`C`), 리듬(`N`), 자막 가리기, 싱크 단축키를 `[단축키]` 탭에서 자유롭게 설정할 수 있으며, 전역 단축키(`Alt+Shift+L`, `Alt+Shift+S`)는 `chrome://extensions/shortcuts`에서 변경 가능합니다. `0.10s`/`0.01s` 수동 싱크 및 본인 Gemini API 키 기반 AI 자동 싱크를 지원합니다.

사용 방법:

1. Disney+ 또는 Netflix에서 영상을 재생합니다.

2. 우측 상단 Lingsody 버튼(또는 `Alt+Shift+S`)으로 사이드 패널을 열고, 바로 아래 버튼(또는 `C`)으로 AI 청크 모드를 켜거나 끕니다.

3. `[스타일]`에서 주/보조 자막과 리듬을 설정하고, 필요 시 `[단축키]`에서 키를 바꿉니다.

4. *(선택)* `[API]` 탭에 본인 Google Gemini API 키를 입력하면 0.01초 AI 자동 싱크와 문맥 청크·단어 조회를 사용할 수 있습니다.

사용법 및 개인정보 안내:

- 기능별 상세 사용법: https://stockerman7.github.io/lingsody/ko/
- 모든 설정·북마크·캐시·API 키는 기기 내부에만 저장되며 개발자 서버나 추적을 사용하지 않습니다. API 요청은 사용자가 직접 기능을 켠 경우에만 Google 공식 Gemini API로 전송됩니다. Lingsody는 Disney+ 및 Netflix와 제휴·승인 관계가 없는 독립 비공식 도구입니다.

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

> **Status Guide (`v1.3.8`)**: Initial unified Lingsody Chrome Web Store submission covering Disney+ and Netflix.

| Permission | Type | Status | Justification (Copy directly into CWS Privacy tab) |
| :--- | :--- | :--- | :--- |
| `storage` | permissions | Initial (`v1.3.7`) | Stores user subtitle styling preferences, per-platform language/learning settings (`lp_settings_v2`), custom keyboard shortcuts, per-episode subtitle bookmarks (`lp_bookmarks_v2`), cached AI sync offsets (`lp_ai_sync_cache_v2`), per-episode compact cached chunk analysis (`lp_chunk_cache_v2`, fair-share LRU up to 200 episodes / 7.5MB max), optional user-supplied Gemini API keys locally in `chrome.storage.local`, and a session-only search tab ID in `chrome.storage.session`. |
| `sidePanel` | permissions | Initial (`v1.3.7`) | Displays the interactive subtitle transcript, bookmark filter, style & rhythm controls, hotkey editor, and AI Sync / AI Chunk API settings in Chrome's Side Panel scoped exclusively to Disney+ and Netflix tabs. |
| `tabs` | permissions | Initial (`v1.3.7`) | Detects when the active tab is on `disneyplus.com` or `netflix.com` to automatically enable/disable the tab-scoped Side Panel and toolbar icon state, routes messages between the Side Panel and the active playback tab, and opens or reuses a Google Search tab directly beside the active tab when the user clicks a lookup button or context menu item. |
| `tabCapture` | permissions | Initial (`v1.3.7`) | Only when the user explicitly enables and triggers the optional AI Auto-Sync feature, captures an 8.5-second audio sample from the active Disney+ or Netflix tab to align subtitle timestamps to spoken dialogue. Audio is never saved and capture stops immediately after analysis. |
| `offscreen` | permissions | Initial (`v1.3.7`) | Hosts a temporary offscreen audio processing context required in Manifest V3 to read the 8.5-second `tabCapture` audio stream when the user runs optional AI Auto-Sync. Closed automatically as soon as capture finishes. |
| `contextMenus` | permissions | Initial (`v1.3.7`) | Adds a single localized right-click context menu item ("Search Google Images for '%s'" / "Google 이미지에서 '%s' 검색") scoped strictly to Disney+ / Netflix pages and the extension's Side Panel so learners can visually look up selected subtitle words. |
| `https://*.disneyplus.com/*` | host_permissions | Initial (`v1.3.7`) | Injects the custom dual-subtitle overlay, interactive chunk hover popup, and prosody rhythm visualizer, reads HLS/VTT/SRT subtitle tracks for the Side Panel transcript, and connects subtitle-level playback/seek controls on Disney+ playback pages. |
| `https://www.netflix.com/*` | host_permissions | Initial (`v1.3.7`) | Injects the custom dual-subtitle overlay, interactive chunk hover popup, and prosody rhythm visualizer, reads timedtext track metadata via Netflix's playback session for the Side Panel transcript, and connects subtitle-level playback/seek controls on Netflix playback pages. |
| `https://*.nflxvideo.net/*` | host_permissions | Initial (`v1.3.7`) | Fetches Netflix's official IMSC/TTML/WebVTT subtitle files directly from Netflix's timedtext CDN (`*.nflxvideo.net`) authorized by the user's active playback session so Lingsody can render dual custom subtitles and the Side Panel transcript locally. |
| `https://generativelanguage.googleapis.com/*` | host_permissions | Initial (`v1.3.7`) | Sends temporary 8.5-second audio + nearby subtitle text (when the user explicitly triggers optional AI Auto-Sync) or sliding-window subtitle text / hovered word (when the user explicitly enables optional AI Chunk Mode with their own API key) directly to Google's official Gemini API. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (only optional user-triggered AI Auto-Sync or AI Chunk Mode with the user's own API key transmits temporary audio or subtitle text directly to Google Gemini API; all other data stays local)

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
| :--- | :--- | :--- | :--- | :--- |
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No (user's own Gemini API keys are stored locally only and sent only to Google Gemini API as auth header) | Only to `generativelanguage.googleapis.com` when user enables AI Auto-Sync or AI Chunk Mode | Authenticate user's optional Gemini API call | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | Yes (temporarily when optional AI Auto-Sync or AI Chunk Mode with API key is enabled) | Temporary 8.5s tab audio or subtitle lines / hovered word sent directly to Google Gemini API on explicit user action | Compute 0.01s subtitle timing offset or extract English learning chunks/meanings | Sent directly to Google Gemini API only; no developer server, no other third parties |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy & Links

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
| 1.3.8 | 2026-12-26 | CWS submission release bump (`dist/lingsody-unified-v1.3.8.zip`) + completed 24-bit RGB CWS store graphics (`store-assets/cws-01..05.png` 1280×800 + `cws-small-promo-440x280.png` 440×280) and synchronized GitHub Pages / listing metadata. | Ready for Upload |
| 1.3.7 | 2026-12-26 | Initial unified Chrome Web Store release of **Lingsody** combining Disney+ and Netflix under a single platform-isolated MV3 architecture: unified `lp_*_v2` storage with per-platform learning state isolation (`aiSync`, `chunkEnabled`, `chunkFilter`, `rhythm`) and fair-share 7.5MB/200ep chunk cache; dynamic per-platform theming (Disney+ Mint/Teal & Netflix Red); Side Panel pointer auto-blur (`focus-guard.js`) and `Space`/modifier forwarding; per-episode AI Auto-Sync auto-OFF reset on next episode/non-playback route; `[Subtitles]` toolbar pinning `Aa` text size slider beside Search with dynamic AI Sync button to its left; `playbackRate`-scaled English prosody rhythm visualization; frameless gradient cursive `L` Lingsody icons (active + OFF); 385/385 EN/KO i18n keys and 121/121 unit tests passing. | Superseded by 1.3.8 |

---

## Review Notes

### Reviewer Testing Guidance
- Reviewers testing playback features require an active Disney+ or Netflix subscription; please refer to the screenshots and bilingual visual guide (`https://stockerman7.github.io/lingsody/`) showing dual subtitles, AI Chunk hover lookup, Side Panel transcript/bookmarks, and Rhythm visualization.
- Both **AI Auto-Sync** and **AI Chunk Analysis** are completely optional (**OFF by default**) and require the user's own Google Gemini API key. AI Chunk Mode also works offline with a built-in English phrasal-verb & idiom fallback dictionary when no API key is configured.
- `https://*.nflxvideo.net/*` is used exclusively to fetch Netflix's IMSC/TTML/VTT subtitle streams authorized by the user's active Netflix playback session.

---

## Migration Notice Template (For Legacy `Language Player for Disney+` Listing — 4-Week Transition Before Unpublish)

> Lingsody 승인 후 새 CWS URL이 발급되면, 기존 `Language Player for Disney+` 스토어 설명 최상단에 아래 문구를 4주간 게시한 뒤 **게시 취소(Unpublish)** 합니다.

**Korean Notice:**
```text
📢 통합 후속작 [Lingsody] 출시 안내
이 확장 프로그램은 Disney+와 Netflix를 함께 지원하는 공식 통합 후속작 'Lingsody — AI Chunk + Dual Subtitles Language Player'로 이전되었습니다.
👉 Lingsody 설치하기: <LINGSODY_CWS_URL>
※ Lingsody를 설치하신 뒤에는 자막·단축키 중복을 방지하기 위해 기존 'Language Player for Disney+' 확장을 비활성화하거나 삭제해 주세요. 본 항목은 약 4주간의 이전 안내 기간 후 신규 게시가 중단될 예정입니다.
```

**English Notice:**
```text
📢 Moved to Our Unified Successor: Lingsody (Disney+ & Netflix)
This extension has been succeeded by 'Lingsody — AI Chunk + Dual Subtitles Language Player', supporting both Disney+ and Netflix in a single extension with all latest updates.
👉 Install Lingsody: <LINGSODY_CWS_URL>
* After installing Lingsody, please disable or remove 'Language Player for Disney+' to avoid overlapping subtitles or hotkeys. This legacy listing will be unpublished after a ~4-week migration notice period.
```
