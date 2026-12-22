# NihonGo Study

문장 중심의 개인 일본어 공부 앱입니다.
오늘 공부한 일본어 문장을 저장하고, 문장에서 단어·문법·표현·한자를 정리해 단어장, Markdown 노트, 퀴즈, 복습 큐(SRS)로 관리합니다.

npm workspaces 기반 monorepo로 구성되어 있으며, Electron 데스크톱 앱과 Vite 웹(+ Capacitor 안드로이드) 앱을 `apps/`에 두고 공통 로직·UI·저장소·동기화·TTS를 `packages/`로 분리했습니다.

---

## 주요 기능

### 오늘 공부 & 문장 입력
- 날짜별 오늘 공부 기록, 할 일 체크리스트, 학습 캘린더(미등록 항목 날짜 표시)
- **단일·복수 문장 파싱**: 첫 줄 원문은 `# 문장`, `#문장`, `문장` 3가지 형식을 모두 허용하며, `# 문장` 블록을 반복해 여러 문장을 한 번에 저장 가능
- 문장 입력 구조 진단(원문/읽기/해석 누락 안내) 및 단어·문법·표현·한자 후보 자동 파싱
- 저장된 문장·할 일 수정 및 삭제, 문장 삭제 시 연결된 등록 항목까지 함께 삭제할지 선택 가능(다른 문장·항목과 공유된 항목은 자동 보호, 삭제 후 토스트/`Ctrl+Z`로 되돌리기 지원)
- 오늘 배운 항목 일괄 등록 및 등록 필요 배지 표시
- **웹 AI 문장 분석**: Google 로그인 시 Supabase Edge Function(`analyze-sentence`, Gemini)으로 문장·단어·문법·표현 자동 분석(사용자별 분당 1회 · 하루 100회 · 최대 300자 제한)

### 학습 노트 & 관리
- 홈 대시보드 및 오늘의 문장 위젯(랜덤 표시·새로고침)
- 자료 라이브러리, 문장 노트, 단어장, 문법 노트, 표현 노트, 한자 노트(각 카드 추가·수정·직접 삭제 및 Undo 지원)
- 원본 문장 연결 표시 및 이동, 빠른 필터, 탭별 검색·필터·정렬·페이지네이션(설정에서 탭별 페이지당 항목 수 조정)
- **Markdown 노트**: 실시간 미리보기, 브라우저 초안 자동 저장, `[[제목]]` 위키 링크 및 카드 수동 연결, 카드 팝오버 미리보기, 노트 고정·복제·정렬, 노트에 연결된 카드만으로 바로 퀴즈 실행

### 복습 큐 (SRS)
- 날짜 기반 복습 일정 관리 및 예정일이 지난 항목의 자동 `오늘` 전환(`reviewStep` 보존으로 단계 초기화 없이 승격 유지)
- 항목별 이전 복습 단계와 다음 추천 간격 표시
- `다시`(단계 초기화), 5단계 간격(`내일` · `3일 후` · `일주일` · `2주일` · `한달`), `마스터`(복습 졸업) 지원
- 뜻 가리기 / 정답 보기 토글, 종류별 필터, 오늘 복습 진행률 표시 및 `Ctrl+Z` 되돌리기

### 퀴즈
- **6종 퀴즈**:
  - **단어 퀴즈**: 완전 랜덤 / 일본어 → 뜻 / 뜻 → 일본어 (한자가 포함된 단어는 1단계 정답 후 2단계 읽기 퀴즈 추가 출제)
  - **한자 퀴즈**: 완전 랜덤 / 한자 → 뜻 / 뜻 → 한자
  - **문법 · 표현 퀴즈**: 자동(문장 빈칸 우선) / 문장 빈칸만(Cloze) / 양방향 뜻·설명 고르기
  - **문장 퀴즈**: 문장 뜻 고르기 / 듣고 문장 고르기
- **3단계 문항 선정 우선순위**(`planQuizQuestionIds`, 세션 시작 시 중복 없이 일괄 계획):
  1. **미출제 항목** (무작위)
  2. **최근 틀린 약한 항목** (오답 1회 이상 & 연속 정답 2회 미만, 최근 오답 시각 최신순 → 오답 횟수 많은 순 → 오래된 순)
  3. **나머지 기존 출제 항목** (정답 횟수 낮은 순 60% + 마지막 출제 오래된 순 40% 혼합)
- 약한 항목만 풀기, 문제에서 읽기 숨기기, 틀린 문제만 다시 풀기, 노트 연결 카드 퀴즈
- 퀴즈 정답 시 SRS 복습 간격 자동 승격 옵션, 문제 텍스트 크기 및 세션 문제 수 설정

### 음성(TTS) · 동기화 · 플랫폼
- **TTS 폴백 체인**: 데스크톱 VOICEVOX → 안드로이드 Capacitor 네이티브 TTS → 브라우저 Web Speech API
- **로컬 우선 저장 + 백업**: 브라우저/WebView IndexedDB 저장, JSON 백업 내보내기 · 전체 로드 · 병합 로드(중복 제외)
- **클라우드 동기화(웹/안드로이드)**: Google 로그인 후 Supabase 스냅샷 양방향 병합 동기화(CAS 충돌 처리, 변경 없음 푸시 생략, 포커스/복귀 시 자동 동기화)
- **멀티 플랫폼**: Vite 웹 앱(GitHub Pages), Capacitor 안드로이드 앱, Electron Windows 무설치 데스크톱 앱(외부 링크 OS 브라우저 보안 가드 포함)

---

## 키보드 단축키

| 범위 | 단축키 | 동작 |
| --- | --- | --- |
| 전역 | `Ctrl + F` (`Cmd + F`) | 상단 검색창 포커스 및 기존 검색어 전체 선택 |
| 전역 | `Esc` | 검색어 초기화 |
| 전역 | `Ctrl + N` | 새 단어 추가 대화상자 열기 |
| 전역 | `Ctrl + Z` (`Cmd + Z`) | 복습 간격 변경 또는 항목 삭제 되돌리기 |
| 오늘 공부 | `Ctrl + Enter` (`Cmd + Enter`) | 입력 중인 문장/항목 저장 |
| 노트 편집 | `Ctrl + S` (`Cmd + S`) | 노트 저장 |
| 복습 큐 | `Space` / `1`–`7` / `Enter` / `S` | 정답 보기 / 간격 선택 / 추천 간격 적용 / 발음 듣기 |
| 퀴즈 | `1`–`4` / `Enter` | 선택지 고르기 / 다음 문제로 이동 |

---

## 실행 및 빌드

의존성 설치:

```powershell
npm.cmd install
```

Electron 데스크톱 앱 실행(웹 빌드 자동 수행 후 실행):

```powershell
npm.cmd start
```

Windows unpacked 데스크톱 빌드(`dist/win-unpacked/`, 기존 `user-data/`·`app-data/` 보존):

```powershell
npm.cmd run build
```

웹 앱 개발 서버 / 빌드 / 미리보기:

```powershell
npm.cmd run web:dev
npm.cmd run web:build
npm.cmd run web:preview
```

안드로이드 자산 동기화 / Android Studio 열기:

```powershell
npm.cmd run android:sync
npm.cmd run android:open
```

테스트 실행 / 감시 모드:

```powershell
npm.cmd test
npm.cmd run test:watch
```

`vitest`로 `packages/*`, `apps/web`, `apps/desktop`의 로직을 검증합니다.
의존성을 추가하거나 workspace 패키지를 새로 추가하는 경우에만 `package-lock.json`을 함께 갱신합니다.

---

## 안드로이드 앱 빌드

`apps/web`은 Capacitor로 감싸 안드로이드 네이티브 앱으로 빌드합니다. 네이티브 프로젝트는 `apps/web/android/`에 있습니다.

### 사전 준비

- Android Studio (최신 stable) — Android SDK, Platform Tools 포함
- JDK 21
- Gradle/AGP는 프로젝트에 고정되어 있어 별도 설치 불필요 (Gradle 8.14.3, AGP 8.13.0, wrapper가 자동 다운로드)
- `compileSdk`/`targetSdk` 36, `minSdk` 24 (`apps/web/android/variables.gradle`)

### 환경변수 설정 (빌드 전 필수)

Supabase 연동(`packages/sync`)을 쓰려면 `apps/web/.env`를 만들고 `apps/web/.env.example`을 참고해 값을 채웁니다.

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

Vite는 빌드 시점에 이 값을 번들에 굽습니다. 안드로이드 앱은 **빌드할 때 사용한 값으로 고정**되므로, 값을 바꾸면 웹 빌드부터 다시 해야 합니다.

### 빌드 & 동기화

```powershell
npm.cmd install
npm.cmd run android:sync
```

`android:sync`는 `npm run web:build` 후 `cap sync android`를 실행해 `apps/web/dist`를 `apps/web/android/app/src/main/assets/public`으로 복사하고 Capacitor 플러그인을 반영합니다. 웹 코드를 고칠 때마다 다시 실행해야 합니다(핫리로드 없음).

### Android Studio에서 실행

```powershell
npm.cmd run android:open
```

또는 Android Studio에서 `apps/web/android` 폴더를 직접 엽니다. 최초로 열면 `local.properties`가 자동 생성되어 로컬 SDK 경로(`sdk.dir`)가 채워집니다(gitignore 처리, 커밋되지 않음). 이후 에뮬레이터나 USB 디버깅 기기를 연결해 Run 하면 됩니다.

### 참고

- `google-services.json`은 선택 사항입니다. 없어도 정상 빌드되며, 있으면 Google Services 플러그인이 자동 적용됩니다(현재 Push Notifications 등 관련 기능은 미사용).
- 현재 release 빌드 타입에는 서명 설정(`signingConfig`)이 없어 **서명되지 않은 빌드**입니다. 배포용 서명 빌드가 필요해지면 keystore 생성과 `signingConfig` 추가가 별도로 필요합니다(`*.keystore`/`*.jks`는 이미 `.gitignore`에 등록되어 있음).

---

## Supabase 연동 설정

Google 로그인, 기기 간 데이터 동기화, AI 문장 분석은 Supabase 프로젝트가 있어야 동작합니다. 설정하지 않아도 로컬 IndexedDB 저장, 단어장, 노트, 퀴즈, 복습 큐 등 나머지 기능은 그대로 사용할 수 있습니다. Supabase CLI가 로컬에 설치되어 있어야 합니다.

### 환경변수

`apps/web/.env.example`을 복사해 `apps/web/.env`를 만들고 값을 채웁니다.

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

개발 전용 플래그도 같은 파일에서 설정합니다.

```env
VITE_SHOW_AD_PLACEHOLDER=
```

`true`로 설정하면 모바일 레이아웃에 광고 자리 표시용 placeholder 배너가 보입니다. 실제 광고 SDK 연동 전 임시 UI이며, 값이 없거나 `false`면 항상 숨겨집니다(릴리스 빌드 기본값).

### 데이터베이스 마이그레이션

```powershell
supabase db push
```

`supabase/migrations/`의 내용을 반영합니다.

- `study_snapshots`: 사용자별 전체 백업 스냅샷(JSON) 저장, RLS로 본인 행만 조회/수정 가능
- `ai_usage`: 사용자별 AI 문장 분석 사용량(분당/일별) 기록, service role(Edge Function)만 접근
- `consume_ai_usage` RPC: 분당/일일 제한을 원자적으로 검증·차감

### Edge Function 배포

```powershell
supabase functions deploy analyze-sentence
supabase secrets set GEMINI_API_KEY=발급받은-키
# 선택: 프로덕션 CORS 허용 origin 목록(미설정 시 "*")
supabase secrets set ALLOWED_ORIGINS=https://dnrso.github.io,http://localhost:5173,https://localhost,capacitor://localhost
```

`supabase/functions/analyze-sentence`가 Gemini로 일본어 문장을 분석하며, 입력 길이/공백 검증 후 사용자별 **분당 1회 · 하루 100회 · 입력 300자** 제한을 서버에서 강제합니다(같은 제한값이 클라이언트에도 안내용으로 표시됩니다 — `packages/core`의 `AI_ANALYSIS_LIMITS` 참고). 로컬 개발 시 환경변수는 `supabase/functions/.env.example`을 참고해 `supabase/functions/.env`에 넣습니다.

### 인증 리다이렉트 URL

Supabase 프로젝트의 **Authentication > URL Configuration**에 아래 리다이렉트 URL을 등록합니다.

- 웹: 배포 주소의 `origin + pathname` (예: GitHub Pages 서브경로 `https://<user>.github.io/japanese-study-app/` 및 로컬 `http://localhost:5173/`)
- 안드로이드 앱: `io.github.dnrso.nihongostudy://auth-callback` (Capacitor 딥링크로 Google 로그인 콜백을 앱으로 되돌립니다)

---

## 프로젝트 구조

```text
japanese-study-app/
├─ apps/
│  ├─ desktop/             # Electron 무설치 데스크톱 앱
│  └─ web/                 # Vite 기반 웹 앱 + Capacitor 안드로이드 앱, GitHub Pages 배포 대상
│
├─ packages/
│  ├─ core/                # 검색, 필터링, 노트/링크, 복습, 퀴즈 계획·출제, 3-way 병합, 통계
│  ├─ ui/                  # 공통 UI 렌더러, 컴포넌트, Markdown 뷰어, 스타일(모바일 반응형 포함)
│  ├─ storage-core/        # 저장소 공용 순수 헬퍼 (파서, 연쇄 삭제 규칙, 복습 단계, 퀴즈 통계, tombstone)
│  ├─ storage-idb/         # 웹/안드로이드 IndexedDB 저장소 구현
│  ├─ sync/                # Supabase 로그인, 스냅샷 동기화(CAS·자동 동기화), Edge Function 호출
│  └─ tts/                 # VOICEVOX client와 speaker option
│
├─ supabase/
│  ├─ functions/           # Supabase Edge Functions (analyze-sentence, _shared/ai.js, _shared/cors.ts)
│  └─ migrations/          # Postgres 마이그레이션 (study_snapshots, ai_usage, consume_ai_usage RPC)
│
├─ tests/                  # Vitest 테스트 (core, storage conformance, sync, UI, web controllers, desktop)
│
├─ .github/workflows/
│  ├─ test.yml             # Vitest 테스트 workflow (push/PR)
│  └─ static.yml           # PR 빌드 검증 및 Test 성공 후 GitHub Pages 자동 배포
│
├─ package.json            # npm workspaces, 공통 scripts, Electron Builder 설정
├─ package-lock.json       # npm lockfile
└─ README.md
```

---

## 앱

### `apps/desktop`

Electron 데스크톱 앱입니다. 별도 renderer 없이 `apps/web` 빌드를 그대로 사용합니다.

- `src/main.js`: Electron 앱 생명주기, BrowserWindow 생성, 포터블 경로 설정, IPC 등록
- `src/preload.js`: renderer에 안전한 `window.desktopBridge`(platform, VOICEVOX tts) 노출
- `src/appProtocol.js`: `apps/web/dist`를 `app://nihongo/`로 제공하는 프로토콜 핸들러
- `src/navigationGuard.js`: `setWindowOpenHandler` 및 `will-navigate` 가드(`http:`/`https:` 외부 링크는 OS 브라우저로 안전하게 열기)
- `src/ttsHandlers.js`, `src/ttsChannels.js`, `src/ttsConfig.js`: VOICEVOX IPC 핸들러 및 로컬 설정 관리
- `scripts/build-windows.js`: Windows unpacked 빌드(기존 `user-data/`·`app-data/` 자동 백업·복원)

### `apps/web`

Vanilla JS + Vite 웹 앱입니다.

- `index.html`, `vite.config.js`: Vite 진입점 및 GitHub Pages 호환 설정(`base: "./"`, vendor chunk 분리)
- `src/main.js`, `src/templates.js`: 앱 셸 초기화, 페이지 조립, 저장소/TTS/동기화 연결
- `src/router.js`, `src/renderScheduler.js`, `src/globalShortcuts.js`: `#/<pageId>` 해시 라우터(뒤로가기 지원), 페이지별 지연 렌더링 스케줄러, 전역 키보드 단축키
- `src/feedback.js`, `src/dialogs.js`: 확인/옵션 다이얼로그, 항목·문장·할 일 모달, Undo 토스트
- `src/quiz.js`, `src/*Controller.js`: 페이지별 컨트롤러(`today`, `sentences`, `words`, `studyCards`, `quiz`, `review`, `notes`, `settings`, `backup`)
- `src/ttsProviders.js`, `src/voicevoxSettings.js`: VOICEVOX → Capacitor TTS → 브라우저 Web Speech API 폴백 체인 및 음성 설정
- `src/syncSetup.js`, `src/desktopGating.js`, `src/platform.js`: Supabase 인증·자동 동기화 연결 및 플랫폼별 기능 분기
- `dist/`: `npm run web:build` 산출물
- `android/`: Capacitor 안드로이드 네이티브 프로젝트

---

## 공통 패키지

### `packages/core`

DOM, Electron, 브라우저 저장소에 의존하지 않는 순수 계산 로직입니다.

- 홈 개요, 오늘의 문장 랜덤 선택, 빠른 필터, 검색, 페이지네이션, 통계
- 단어장 정렬·필터링 및 문장 단어 정보 조회(`wordInfo.js`)
- 복습 큐 계산, 오늘 복습 완료 집계, `reviewStep` 기반 추천 간격 및 `마스터` 처리
- 6종 퀴즈 문제 생성, 한자 포함 단어 2단계 읽기 출제(`buildWordReadingStep`), 3단계 문항 선정(`planQuizQuestionIds`), 약한 항목 집계
- Markdown 노트 검색·카드 연결(`notes.js`) 및 노트 범위 퀴즈(`noteQuiz.js`)
- Tombstone 기반 스냅샷 3-way 병합(`merge.js`)
- 문장 입력 구조 진단, 등록 필요 여부 판별, AI 문장 분석 제한 표시값(`AI_ANALYSIS_LIMITS`)

### `packages/ui`

공통 UI 렌더링 패키지입니다.

- `render.js`, `config.js`: UI 진입점, 목차, 라벨, 배지, 복습 옵션, 품사/문자 옵션, 입력 예시
- `pages/`: 홈, 오늘 공부, 자료, 문장, 단어, 문법/표현, 한자, 퀴즈, 복습 큐, 노트, 통계, 설정 렌더러
- `components/`: 빈 상태, 음성 버튼, 출처 링크, 노트/학습 카드(편집·삭제 버튼 포함), 약한 항목 배지, 퀴즈 패널, 페이지네이션, `markdown-it` 기반 Markdown 렌더러
- `dom/applyPagePatch.js`: `{ text, html, value, style, hidden, disabled }` 패치를 DOM에 적용
- `styles/`: 공통 CSS(`base`, `layout`, `components`, `dialogs`, `pages`, `kanji`, `quiz`, `notebook`, `settings`, `mobile`)

### `packages/storage-core`

저장소와 코어가 공유하는 순수 도메인 헬퍼입니다.

- `dailyEntryParser.js`: 단일/복수 문장 및 단어·문법·표현 수동 입력 파서(AI 출력과 동일 형식)
- `dailyEntryDeletion.js`: 문장 삭제 시 연결된 등록 항목 조회 및 타 문장/항목 공유 보호 규칙
- `review.js`: 복습 간격, `reviewStep` 정규화, `마스터` 상수
- `quizStats.js`: 약한 항목 판정(`isWeakItem`), 오답/연속 정답/최근 오답 시각 기록
- `dates.js`, `kinds.js`, `tombstones.js`, `values.js`, `sampleState.js`

### `packages/storage-idb`

웹 앱과 안드로이드 앱용 IndexedDB 저장소 구현입니다.

- IndexedDB 스키마 생성·마이그레이션 및 누락 object store 복구
- 최초 실행 seed(안내용 예시 문장 카드 1개)
- `Map` 인덱싱 기반 `getState()` 조회 및 `reviewStep`을 보존하는 `promoteDueReviews()`
- 오늘 공부 기록, 할 일, 항목, 노트, 복습, 퀴즈 결과 저장·수정·삭제
- 문장 삭제 시 연결된 등록 항목 선택 연쇄 soft-delete 및 Undo 복원(`deleteDailyEntry` / `restoreDailyEntry`)
- JSON 백업 내보내기, 전체 로드, 중복 제외 병합 로드

### `packages/sync`

웹·안드로이드 앱의 Supabase 연동 공통 로직입니다.

- `config.js`, `client.js`: `.env` 기반 Supabase 지연 초기화 및 활성화 판별
- `auth.js`: Google OAuth 로그인/로그아웃(웹 서브경로 리다이렉트 지원), 안드로이드 딥링크 콜백 처리(PKCE 코드 교환 및 implicit flow 대응)
- `snapshot.js`, `syncRun.js`, `coordinator.js`: `study_snapshots` pull/push, `updated_at` CAS 낙관적 동시성 제어, 변경 없는 스냅샷 푸시 생략, 포커스/복귀 시 자동 동기화
- `invokeFunction`: `analyze-sentence` Edge Function 호출

### `packages/tts`

TTS 공통 패키지입니다.

- VOICEVOX client(`createVoicevoxClient`: speaker 조회, 음성 합성 — 데스크톱 main process 사용)
- VOICEVOX speaker option 생성(`voicevoxSpeakerOptions` — 설정 화면 사용)

---

## 데스크톱 앱 & 데이터 저장 위치

### 데스크톱 앱

데스크톱 앱은 `apps/web` Vite 빌드를 `app://nihongo/` 프로토콜로 불러오는 Electron 셸입니다. `apps/web/dist`가 없으면 오류 대화상자가 표시되므로 먼저 `npm run web:build`가 필요합니다(`npm start`, `npm run build`는 자동으로 빌드합니다).

- 개발/테스트 옵션: `NIHONGO_PORTABLE_ROOT=<디렉터리>`를 지정하면 `user-data/`를 그 디렉터리 아래에 만들어 실제 데이터를 건드리지 않고 실행할 수 있습니다.
- 데스크톱 앱에서는 계정/동기화와 AI 문장 분석 UI가 숨겨지고 Supabase는 초기화되지 않습니다.
- 설정 페이지에 데스크톱 전용 **VOICEVOX 음성** 섹션이 표시됩니다. 엔진 URL(기본 `http://127.0.0.1:50021`, 로컬 주소만 허용, `user-data/tts.json`에 저장), 연결 상태 확인, speaker/재생 속도 선택, 테스트 재생을 지원합니다. VOICEVOX에 연결할 수 없으면 브라우저 기본 음성으로 대체 재생됩니다.
- 자료 카드·노트 마크다운 등의 외부 `http:`/`https:` 링크는 Electron 창 내부가 아니라 OS 기본 브라우저로 열립니다.
- 데이터는 Chromium 프로필(`user-data/`)의 IndexedDB에 저장되며 origin `app://nihongo`에 묶입니다. 이 origin은 변경하면 안 됩니다.

### 데이터 저장 위치

- **데스크톱**: 개발 실행 시 프로젝트 루트의 `user-data/`, Windows unpacked 빌드에서는 실행 파일 옆 `user-data/`에 학습 데이터(IndexedDB), `tts.json`, 캐시, 세션 데이터가 저장됩니다. 폴더째 보관하면 무설치 포터블 앱처럼 사용할 수 있습니다.
- **웹 / 안드로이드**: 브라우저(또는 Capacitor WebView)의 IndexedDB에 저장됩니다. 사이트/앱 데이터를 지우면 로컬 데이터도 함께 삭제되므로 설정 탭의 JSON 백업이나 Google 로그인 동기화를 함께 활용하세요(로컬 IndexedDB가 항상 기준 원본).

---

## CI 및 GitHub Pages 배포

- `.github/workflows/test.yml`: `main` push 및 모든 `pull_request`에서 Node 22로 `npm test`(Vitest)를 실행합니다.
- `.github/workflows/static.yml`:
  - `pull_request`에서 `npm run web:build` 빌드 검증을 수행합니다.
  - `main` 브랜치에서 `Test` workflow가 성공(`workflow_run`)하거나 수동 실행(`workflow_dispatch`)될 때 웹 앱을 빌드해 `apps/web/dist`를 GitHub Pages에 자동 배포합니다.

---

## 주요 의존성

런타임:

- `@supabase/supabase-js`: `packages/sync`의 로그인·동기화·Edge Function 호출
- `markdown-it`: `packages/ui`의 Markdown 노트 렌더링
- `@capacitor/core`, `@capacitor/android`, `@capacitor/app`, `@capacitor/browser`, `@capacitor-community/text-to-speech`: 안드로이드 네이티브 wrapper, 딥링크, 시스템 브라우저 로그인, 네이티브 TTS

개발/빌드:

- `electron`: 데스크톱 앱 실행 환경
- `electron-builder`: Windows unpacked 빌드
- `vite`: 웹 앱 개발 서버 및 번들링
- `@capacitor/cli`: 안드로이드 프로젝트 동기화 및 열기
- `vitest`: 테스트 러너 (`npm test`)
- `fake-indexeddb`: 테스트 환경에서 브라우저 없이 `storage-idb` 검증

---

## 확장 후보

- 안드로이드 릴리스 서명(`signingConfig`) 및 스토어 배포 파이프라인 구성
- 브라우저 E2E 테스트 자동화
- SRS 스케줄링 고도화 및 퀴즈 마스터/복습 연계 정책 확장
- 중복 항목 통합·정리 UI 개선
