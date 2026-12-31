# Lingsody — AI Chunk + Dual Subtitles Language Player

> **언어의 본질은 소리와 리듬입니다.**  
> *Where language becomes rhythm. Master real-world English through AI Chunks, prosody pulse, and dual subtitles.*

**Lingsody**는 **Disney+와 Netflix** 시청 중 영어 공부와 외국어 쉐도잉을 돕기 위해 제작된 초경량 **Chrome Extension (Manifest V3)** 입니다.  
외부 런타임 의존성·빌드 과정 없이 순수 JavaScript로 동작하며, **이중 커스텀 자막**, **AI 영어 청크 호버 사전 & 자막 클릭 1회 재생**, **영어 리듬(강세·운율) 시각화**, **Chrome 사이드 패널 대본 & 북마크**, **0.01초 정밀 AI 자동 싱크**, **한/영 IME 독립 단축키**를 하나의 확장 프로그램으로 제공합니다.

- **Chrome Web Store 설치**: [Install Lingsody](https://chromewebstore.google.com/detail/kmhgphdkmgkjgcfonjfcgefjhcdjeeig)
- **사용법 안내 (GitHub Pages)**: [English Guide](https://stockerman7.github.io/lingsody/) · [한국어 안내](https://stockerman7.github.io/lingsody/ko/)
- **개인정보처리방침**: [Privacy Policy](https://stockerman7.github.io/lingsody/privacy/) · [PRIVACY.md](PRIVACY.md)

---

## 지원 플랫폼 & 플랫폼별 독립 학습 상태

- **지원 OTT**: **Disney+** (`https://*.disneyplus.com/*`) · **Netflix** (`https://www.netflix.com/*`)
- **동적 플랫폼 테마**: 현재 활성 탭에 맞춰 사이드 패널 포인트 컬러와 배지가 자동 전환됩니다 (`Lingsody · Disney+` 민트/틸 / `Lingsody · Netflix` 레드).
- **플랫폼별 학습 설정 & ON/OFF 격리 (`lp_settings_v2`)**: 플랫폼별 확장 전원(`enabled`), 주/보조 자막 언어·위치·가림, 대본 리스트 보조 자막 표시(`showSecondaryInList`), `AI Sync`, `AI Chunk`, 새 구간 청크 자동 분석(`autoPreprocess`), 재시청 청크 확인 묻기(`promptOnCachedEpisode`), 청크 표시 필터, 리듬 설정은 Disney+와 Netflix별로 독립 저장되며, API 키·단축키·공통 스타일은 공유됩니다. (툴바 아이콘 클릭 및 `Alt+Shift+L`은 지원 OTT 탭에서 해당 플랫폼만 전환하며 일반 웹 탭에서는 무시됩니다.)
- **멀티탭 독립 제어**: Disney+와 Netflix 탭을 동시에 열어 두어도 탭별 사이드 패널·오디오 캡처·스토리지가 서로 간섭하지 않습니다.
- **공정 할당 캐시 (Fair-Share Quota)**: 통합 7.5MB / 최대 200편 청크 LRU 캐시 내에서 플랫폼당 최소 3.0MB / 80편을 보장해 한쪽 OTT의 캐시가 다른 쪽 캐시를 밀어내지 않습니다.

---

## 주요 기능

### 1. 이중 커스텀 자막 오버레이 & 스타일 커스터마이징
- **주 자막(Primary) + 보조 자막(Secondary)** 동시 표시 및 플랫폼 기본 자막 자동 숨김 (강제 자막 트랙 자동 필터링)
- 주/보조 자막이 겹치지 않도록 자동 세로 간격 보정 및 영상 위 직접 드래그 배치
- `[스타일]` 탭의 `[ 주 자막 | 보조 자막 | 리듬 ]` 3분할 서브탭에서 크기·색상·굵기(5단계)·그림자(6단계)·배경 투명도·줄바꿈(한 줄/여러 줄)·세로 위치를 개별 설정
- 자막 가리기 ON 시 하단 푸터 배지 표시, 대본 리스트와 자막 Seek는 정상 동작

### 2. AI 영어 청크 모드 & 인터랙티브 호버 · 클릭 1회 재생
- **플로팅 청크 버튼 · 단축키(`C`) · 사이드 패널 헤더 스위치** 실시간 양방향 동기화
- **0ms 청크 표시 필터 (AI 1회 태깅)**:
  - `[API] > [AI 청크]`에서 3종 프리셋(`전체` / `실전 몰입`*(기본)* / `핵심 숙어`)과 4개 카테고리(`구동사·관용구·연어`, `짧은 구어 표현·감탄문`, `유명인·역사·문화 아이콘`, `고급 어휘·생소한 단어`)를 API 재호출 없이 즉시 조절 (`Alt(Option)+호버` 사용자 추가 청크는 항상 보호)
- **2~3분 슬라이딩 윈도우 사전 분석 · 멀티 AI 제공자 & 모델 무관 영구 캐시**:
  - **지원 제공자**: `Google Gemini`*(기본 · 무료 티어, `gemini-3.5-flash-lite` 기본)*, `OpenAI`(`gpt-4.1-nano` 등), `Anthropic (Claude)`(`claude-haiku-4-5` 등), `OpenRouter`(Grok·DeepSeek 등 멀티 모델) + 모든 제공자 `직접 입력 (Custom model ID)` 및 제공자별 키 독립 보관 지원
  - 현재 재생 위치 앞 약 60줄씩 분석해 API 할당량을 절약하고, 에피소드별 컴팩트 LRU 캐시에 영구 보관
  - 저장된 청크가 있는 에피소드 재시청 시 확인 모달(`이어서 청크 분석` / `기존 청크 사용` / `다시 청크 분석`) 제공
  - API 키가 없거나 한도 초과 시에도 150+ 내장 영어 구동사·관용구 오프라인 사전으로 중단 없이 동작
- **호버 자동 정지 & 말풍선 검색 팝업**:
  - 주 자막 호버 시 자동 일시정지 후 원형(`baseForm`) + 1줄 영문 뜻(`meaningEn`) + 하위 표현 + Google 영문 뜻(`? means`) / 이미지 검색 제공
  - `Alt(Option) + 호버` 개별 단어·복합어·분리형 구동사 즉시 청크 승격, `Shift + 호버` 청크 제거, `Ctrl + 호버` 선택 캐시 비우기 지원
- **자막 좌클릭 1회 재생**: 청크 모드 ON 상태에서 영상 위 주 자막을 좌클릭하면 해당 대사만 1회 재생 후 문장 끝에서 자동 일시정지

### 3. 영어 리듬(강세·운율) 시각화 (`[스타일]` > `[리듬]`)
- **추가 권한 0건 · 리플로우 0px · 영어 음성+자막 자동 일치**: 순수 JS/CSS(`src/core/prosody.js`)로 영어 음성과 영어 주 자막이 동시에 재생될 때만 기능어·내용어·초점어(AI 청크 포함) 3단계 강세를 분류하고, `transform: scale()` 전용 미세 펄스로 주변 글자 흔들림 없이 강조 (비영어 더빙 시청 시 자동 비활성화)
- **재생 속도(`playbackRate`) 연동 & 2화자 줄바꿈 가중치**: 배속 변경 시에도 자연스러운 전환 속도 유지
- **3가지 모드 & 단축키 `N`**: `항상 펄스` / `반복 시 펄스` / `반복 시만`, 미세 펄스 강도(`1.00×~1.08×`), 비강세 투명도(`50%~100%`), 박스 불투명도(`10%~50%`), 타이밍 미세 보정(`±0.50s`), `기본값으로 초기화` 버튼 지원

### 4. Chrome 사이드 패널 (`자막` · `스타일` · `단축키` · `API`) & 다국어 자동 전환
- **다국어 UI 자동 전환 (`chrome.i18n`)**: 브라우저 언어에 따라 영어(기본 `en`) ↔ 한국어(`ko`) 자동 전환 (453개 키 1:1 패리티)
- **기존 Disney+ 확장 데이터 자동 이관**: 기존 `Language Player for Disney+` (`v1.3.8+`)를 삭제하지 않고 Lingsody를 설치하면 설정·북마크·AI 싱크·청크 캐시를 `disney:*` 네임스페이스로 1회 자동 비파괴 병합(동일 에피소드 큐 단위 병합 지원)
- **여백 클릭 없는 포인터 자동 포커스 해제 (`focus-guard.js`)**: 스위치·버튼·드롭다운·슬라이더 클릭 직후 자동 `blur()` 처리 및 사이드 패널 포커스 상태 `Space`·호버 수식키(`Alt`/`Shift`/`Ctrl`) 중계로 단축키 즉시 동작
- **실시간 대본 & 북마크 쉐도잉**: `0.01초` 타임스탬프, 검색(`⌘F`/`Ctrl+F`), 검색 버튼 옆 고정 `Aa` 3단계 글자 크기 슬라이더, 청크 점선 밑줄, 별표 북마크(`B`) 및 북마크 필터(`V`) 연속 구간 1회 재생, 우클릭 Google 이미지 검색 지원

### 5. 0.01초 정밀 수동 싱크 & 선택형 멀티 제공자 AI 자동 싱크
- 단축키(`±0.10s`, `±0.01s`, 초기화) 또는 자막 행 동기화 버튼으로 즉시 보정
- **AI 자동 싱크**: 현재 탭 음성 `8.5초` 샘플링 + `Google Gemini`*(기본 · 무료 티어 `gemini-3.5-transcribe`)*, `OpenAI Whisper`(`whisper-1`), 또는 `Groq Whisper Turbo`(`whisper-large-v3-turbo` 무료 티어·초고속) 단어 타임스탬프 + 음성 대역(`300~3400Hz`) `10ms` RMS 에너지 스냅으로 `0.01초` 단위 정밀 정렬
- **에피소드별 기본 OFF**: 이전 에피소드에서 AI 싱크를 켰더라도 다음 에피소드 이동 시 자동으로 `OFF` 초기화되며, 같은 에피소드 새로고침 시 유지 및 이전 에피소드 재활성화 시 캐시 0ms 재사용

---

## 기본 단축키

모든 영상 내 단축키는 물리 키 코드(`event.code`) 기준으로 동작해 **한/영 IME 상태와 무관하게 작동**하며 `[단축키]` 탭에서 자유롭게 수정할 수 있습니다.

| 분류 | 기능 | 기본 키 |
| :--- | :--- | :---: |
| **자막 탐색** | 이전 자막 / 현재 자막 반복 / 다음 자막 | `,` / `/` / `.` |
| **자막 북마크** | 현재 자막 북마크 / 북마크 필터 On/Off | `B` / `V` |
| **AI 청크 · 리듬** | AI 청크 모드 On/Off / 리듬 모드 On/Off | `C` / `N` |
| **자막 표시 · 위치** | 주·보조 자막 가리기 / 위치 위·아래 조절 | `;` `'` / `O` `L` |
| **자막 싱크 조절** | ±0.10초 / ±0.01초 / 원본 초기화 | `[` `]` / `-` `=` / `\` |
| **청크 호버 편집** | 단어 분석·승격 / 청크 제거 / 캐시 비우기 | `Alt(Opt)` / `Shift` / `Ctrl` + 호버 |

### 전역 단축키 (`chrome://extensions/shortcuts`에서 변경 가능)

| 기능 | 기본 키 |
| :--- | :---: |
| 확장 프로그램 On/Off 전환 | `Alt+Shift+L` |
| 사이드 패널 열기/닫기 | `Alt+Shift+S` |
| AI 자동 싱크 실행 (0.01초 정밀) | 미지정 (직접 지정 가능) |

---

## 설치 및 빌드 (Chrome 개발자 모드)

외부 npm 패키지나 번들러가 필요 없는 Zero-Build MV3 구조입니다.

```bash
git clone git@github.com:stockerman7/lingsody.git
```

1. Chrome 주소창에 `chrome://extensions` 입력 후 우측 상단 **개발자 모드**를 켭니다.
2. **압축해제된 확장 프로그램을 로드합니다(Load unpacked)** 로 프로젝트 루트 폴더를 선택합니다.
3. [Disney+](https://www.disneyplus.com/) 또는 [Netflix](https://www.netflix.com/)에서 영상을 재생하고 우측 상단 트리거 버튼 또는 `Alt+Shift+S`로 사이드 패널을 엽니다.

### 타겟별 매니페스트 & CWS ZIP 패키징

```bash
# 통합(Disney+ & Netflix) 매니페스트 생성
npm run build:manifest

# 통합 CWS 제출용 ZIP 패키징 -> dist/lingsody-unified-v1.5.2.zip
npm run package
```

---

## 프로젝트 구조

```text
.
├── manifest.base.json           # 공통 MV3 매니페스트 베이스 (권한, 아이콘, 버전)
├── manifest.json                # 통합(Disney+ & Netflix) 생성 매니페스트
├── package.json                 # Node 내장 테스트 및 빌드/검증 스크립트 (외부 의존성 0)
├── _locales/                    # 다국어(en 기본 / ko) 로캘 카탈로그 (453개 키 1:1 패리티)
├── icons/                       # Lingsody 활성(4종) · OFF(4종) PNG 아이콘
├── docs/                        # GitHub Pages 한/영 가이드 및 개인정보처리방침
├── scripts/                     # verify-all.sh (5-Gate 검증), build-manifest.mjs, package-cws.sh
├── src/
│   ├── platforms/               # 플랫폼 Contract, Registry, Disney+ / Netflix 격리 어댑터 & MAIN 브리지
│   ├── content/                 # 플랫폼 중립 오케스트레이터, loader.js, IME 독립 hotkeys.js
│   ├── core/                    # i18n, AI 제공자 레지스트리, VTT/SRT 파서, 자막 탐색, 오디오 캡처, AI 싱크, 청크·폴백 사전, 리듬 엔진
│   ├── storage/                 # lp_*_v2 플랫폼 격리 설정(제공자별 키 보존), 북마크, AI 싱크 캐시, 공정 할당 청크 캐시, v1→v2 마이그레이션
│   ├── background/              # Service Worker 및 멀티 AI 어댑터 라우터 (Gemini, OpenAI, Groq, Anthropic, OpenRouter)
│   ├── offscreen/               # 탭 오디오 캡처용 Offscreen Document
│   ├── sidepanel/               # Chrome Side Panel 컨트롤러, focus-guard.js, 스타일
│   └── ui/                      # Shadow DOM 오버레이, 청크 팝업, 재시청 모달, 플로팅 트리거, 4개 탭 UI
└── tests/                       # Node 내장 테스트 러너 기반 단위 테스트 (145개)
```

---

## 검증 및 테스트

Node.js (v18+) 환경에서 외부 패키지 설치 없이 5-Gate 통합 검증을 실행할 수 있습니다.

```bash
npm run verify
```

1. **구문 검증**: `src/`, `tests/`, `scripts/` 전체 71개 JS/MJS 파일 `node --check`
2. **Trusted Types CSP**: `src/` 전역 `innerHTML` / `outerHTML` / `insertAdjacentHTML` **0건**
3. **플랫폼 어댑터 격리**: 공통 계층에서 `platforms/disney` 또는 `platforms/netflix` 직접 import **0건**
4. **다국어 패리티**: `_locales/{en,ko}/messages.json` **453/453 키** 및 플레이스홀더 1:1 일치 + Chromium `MessageBundle` 문법 검증
5. **단위 테스트**: `npm test` **145 / 145 통과** (17개 테스트 파일)

---

## 면책 조항

**Lingsody**는 독립적으로 제작된 비공식 언어 학습 도구이며, The Walt Disney Company(Disney+) 또는 Netflix, Inc.(Netflix)와 제휴·승인·후원 관계가 없습니다.
