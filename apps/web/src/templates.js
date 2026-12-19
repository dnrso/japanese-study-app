import {
  homeSentencePanel,
  homeSummaryPanel,
  icon,
  SENTENCE_PERIOD_FILTERS,
  SENTENCE_STATUS_FILTERS,
  sentenceEntryPanel
} from "@nihongo-study/ui";
import { DEFAULT_KANJI_WORD_LIMIT, DEFAULT_LIST_PAGE_SIZES, KANJI_WORD_LIMIT_OPTIONS, LIST_PAGE_SIZE_OPTIONS } from "@nihongo-study/core";

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function renderAppShell(byId) {
  byId("app").innerHTML = `
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">学</div>
          <div>
            <div class="brand-title">일본어공부노트</div>
            <div class="brand-subtitle">웹 미리보기</div>
          </div>
        </div>

        <nav class="tabbar" aria-label="주요 페이지 탭">
          <button class="tab active" type="button" data-page="home">홈</button>
          <button class="tab" type="button" data-page="today">오늘 공부</button>
          <button class="tab" type="button" data-page="sources">자료</button>
          <button class="tab" type="button" data-page="sentences">문장</button>
          <button class="tab" type="button" data-page="words">단어</button>
          <button class="tab" type="button" data-page="grammar">문법</button>
          <button class="tab" type="button" data-page="expressions">표현</button>
          <button class="tab" type="button" data-page="kanji">한자</button>
          <button class="tab" type="button" data-page="quiz">퀴즈</button>
          <button class="tab" type="button" data-page="review">복습 큐</button>
          <button class="tab" type="button" data-page="notes">노트</button>
          <button class="tab" type="button" data-page="stats">통계</button>
          <button class="tab" type="button" data-page="settings">설정</button>
        </nav>

        <label class="search" aria-label="전체 검색">
          <span class="search-icon">${icon("search")}</span>
          <input id="globalSearch" placeholder="단어, 문장, 문법, 표현, 한자, 자료 검색" />
          <button class="search-clear" id="searchClearBtn" type="button" data-clear-search aria-label="검색 지우기" hidden>✕</button>
          <span class="shortcut">Ctrl F</span>
        </label>

        <div class="top-actions">
          <div class="date-chip" id="todayDate"></div>
        </div>
      </header>

      <div class="layout">
        <aside class="sidebar">
          <div class="sidebar-section">
            <p class="sidebar-title">현재 페이지 목차</p>
            <div class="toc-list" id="tocList"></div>
          </div>

          <div class="sidebar-section">
            <p class="sidebar-title">빠른 필터</p>
            <div class="toc-list">
              <button class="toc-item filter-btn" type="button" data-filter="review"><span>복습 필요</span><span class="count" id="reviewFilterCount">0</span></button>
              <button class="toc-item filter-btn" type="button" data-filter="source"><span>문장 연결 단어</span><span class="count" id="sourceFilterCount">0</span></button>
              <button class="toc-item filter-btn" type="button" data-filter="pending"><span>미완료</span><span class="count" id="pendingFilterCount">0</span></button>
            </div>
          </div>

          <div class="mini-card">
            <strong>오늘의 초점</strong>
            <p id="focusText">새 항목을 추가하고 복습 큐를 정리하세요.</p>
          </div>
        </aside>

        <!-- Temporary mobile-only ad placeholder (see mobile.css). Shared
             across every tab since the layout shell renders once; hidden
             on desktop and positioned between main content and the
             sidebar/TOC via CSS order once the layout stacks on narrow
             screens. Single content-free element so a future AdMob/ad
             network integration can swap in real content without
             touching the shell markup. -->
        <div id="mobileAdSlot" class="mobile-ad-slot" aria-hidden="true">광고</div>

        <main class="main">
          <div id="searchStatus" class="search-status" hidden></div>
          ${homePageTemplate()}
          ${todayPageTemplate()}
          ${sourcesPageTemplate()}
          ${sentencesPageTemplate()}
          ${wordsPageTemplate()}
          ${cardPageTemplate("grammar", "grammar-detail", "문법 노트", "grammarCards", "+ 문법 추가")}
          ${cardPageTemplate("expression", "expressions-list", "표현 · 관용구", "expressionCards", "+ 표현 추가", "expressions")}
          ${noteDialogTemplate()}
          ${itemDialogTemplate()}
          ${taskDialogTemplate()}
          ${sentenceDialogTemplate()}
          ${confirmDialogTemplate()}
          ${kanjiPageTemplate()}
          ${quizPageTemplate()}
          ${reviewPageTemplate()}
          ${notesPageTemplate()}
          ${statsPageTemplate()}
          ${settingsPageTemplate()}
        </main>
      </div>
      ${appToastTemplate()}
    </div>
  `;
}

function homePageTemplate() {
  return `
    <section class="page" id="home">
      <div class="hero" id="home-overview">
        ${homeSummaryPanel()}
        <div class="stat-grid" id="home-stats"></div>
      </div>

      ${homeSentencePanel()}

      <div class="content-grid">
        <div>
          <section class="panel section" id="home-today">
            <div class="panel-header">
              <h2 class="panel-title">오늘 할 일</h2>
              <button class="ghost-btn" id="addTaskBtn" type="button">+ 할 일 추가</button>
            </div>
            <div class="task-list" id="taskList"></div>
          </section>

          <section class="panel section" id="home-recent">
            <div class="panel-header">
              <h2 class="panel-title">최근 추가 항목</h2>
              <button class="ghost-btn" type="button" data-open-page="words">전체 보기</button>
            </div>
            <div class="cards" id="recentItems"></div>
          </section>
        </div>

        <div>
          <section class="panel section" id="home-queue">
            <div class="panel-header">
              <h2 class="panel-title">복습 큐</h2>
              <button class="ghost-btn" type="button" data-open-page="review">복습 보기</button>
            </div>
            <div class="table-scroll">
              <table class="table">
                <thead><tr><th>유형</th><th>개수</th><th>상태</th></tr></thead>
                <tbody id="reviewSummary"></tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </section>
  `;
}

function todayPageTemplate() {
  return `
    <section class="page hidden-page" id="today">
      <div class="today-top-grid">
        ${sentenceEntryPanel()}

        <section class="panel section" id="today-calendar">
          <div class="panel-header">
            <h2 class="panel-title" id="calendarTitle">학습 캘린더</h2>
            <div class="calendar-actions">
              <button class="ghost-btn calendar-nav-btn" id="prevMonthBtn" type="button" title="이전 달" aria-label="이전 달">${icon("chevronLeft")}</button>
              <button class="ghost-btn" id="todayBtn" type="button">오늘</button>
              <button class="ghost-btn calendar-nav-btn" id="nextMonthBtn" type="button" title="다음 달" aria-label="다음 달">${icon("chevronRight")}</button>
              <button class="icon-btn calendar-toggle-btn" id="calendarToggleBtn" type="button" aria-expanded="true" aria-label="캘린더 접기/펼치기">⌄</button>
            </div>
          </div>
          <div class="calendar-body" id="calendarBody">
            <div class="calendar-weekdays"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>
            <div class="calendar-grid" id="calendarGrid"></div>
            <div class="calendar-legend">
              <span><i class="calendar-dot studied"></i>공부한 날</span>
              <span><i class="calendar-dot pending"></i>등록 필요</span>
            </div>
          </div>
        </section>
      </div>

      <div class="today-register-bar" id="todayRegisterBar" hidden>
        <p><strong>등록 안 된 항목 <span id="todayUnregisteredCount">0</span>개</strong><span>등록하면 단어장 · 복습 큐 · 퀴즈에서 이어서 쓸 수 있습니다.</span></p>
        <button class="primary-btn" id="registerLearnedBtn" type="button">전체 등록</button>
      </div>

      <section class="panel section" id="today-sentences">
        <div class="panel-header"><h2 class="panel-title">저장된 문장 카드</h2></div>
        <div class="cards daily-entry-list" id="dailyEntryCards"></div>
      </section>

      <section class="panel section" id="today-learned">
        <div class="panel-header">
          <h2 class="panel-title">오늘 배운 항목</h2>
        </div>
        <div class="learned-grid">
          <section class="learned-section"><h3>새 단어</h3><div class="cards compact-cards" id="learnedWordCards"></div></section>
          <section class="learned-section"><h3>새 문법</h3><div class="cards compact-cards" id="learnedGrammarCards"></div></section>
          <section class="learned-section"><h3>새 표현</h3><div class="cards compact-cards" id="learnedExpressionCards"></div></section>
        </div>
      </section>
    </section>
  `;
}

function sourcesPageTemplate() {
  return `
    <section class="page hidden-page" id="sources">
      <section class="panel section" id="sources-library">
        <div class="panel-header">
          <h2 class="panel-title">자료 라이브러리</h2>
          <button class="primary-btn" type="button" data-kind="source" data-add-item>+ 자료 추가</button>
        </div>
        <div class="cards" id="sourceCards"></div>
      </section>
    </section>
  `;
}

function sentencesPageTemplate() {
  const filterGroup = (name, filters) => `
    <div class="segmented" role="group">
      ${filters.map(([value, label], index) => `<button class="segmented-btn ${index ? "" : "active"}" type="button" data-sentence-${name}="${value}" aria-pressed="${index ? "false" : "true"}">${label}</button>`).join("")}
    </div>
  `;
  return `
    <section class="page hidden-page" id="sentences">
      <section class="panel section" id="sentences-list">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">문장 노트</h2>
            <p class="muted sentence-summary" id="sentencePageDate"></p>
          </div>
          <button class="primary-btn" type="button" data-open-page="today">+ 문장 추가</button>
        </div>
        <div class="sentence-toolbar">
          ${filterGroup("status", SENTENCE_STATUS_FILTERS)}
          ${filterGroup("period", SENTENCE_PERIOD_FILTERS)}
          <label class="sentence-hide-toggle"><input id="sentenceHideMeaning" type="checkbox" /> 해석 가리기</label>
        </div>
        <div class="today-register-bar" id="sentenceRegisterBar" hidden>
          <p><strong>등록 안 된 문장 <span id="sentenceUnregisteredCount">0</span>개</strong><span>문장과 연결된 단어 · 문법 · 표현을 한 번에 등록합니다.</span></p>
          <button class="primary-btn" id="registerSentencesBtn" type="button">전체 등록</button>
        </div>
        <div class="sentence-list" id="sentenceCards"></div>
        <div id="sentencePagination"></div>
      </section>
    </section>
  `;
}

function wordsPageTemplate() {
  const sortHeader = (key, label, className = "") => `<th${className ? ` class="${className}"` : ""}><button class="sort-btn" data-word-sort="${key}" type="button">${label} <span data-word-sort-indicator="${key}">↕</span></button></th>`;
  return `
    <section class="page hidden-page" id="words">
      <section class="panel section" id="words-list">
        <div class="panel-header">
          <h2 class="panel-title">단어장 <span class="panel-count" id="wordTotalCount"></span></h2>
          <button class="primary-btn" type="button" data-kind="word" data-add-item>+ 단어 추가</button>
        </div>
        <div class="table-tools">
          <select id="wordPartFilter" aria-label="품사"><option value="">전체 품사</option></select>
          <select id="wordScriptFilter" aria-label="문자"><option value="">전체 문자</option></select>
          <select id="wordReviewFilter" aria-label="복습"><option value="">전체 복습</option></select>
          <select id="wordSourceFilter" aria-label="출처">
            <option value="">전체 출처</option>
            <option value="sentence">문장에서 등록</option>
            <option value="manual">직접 추가</option>
          </select>
          <div class="segmented weak-toggle-group"><button class="segmented-btn weak-toggle" id="wordWeakToggle" type="button" data-weak-toggle="word" aria-pressed="false" disabled>약한 단어 0</button></div>
          <p class="table-tools-summary"><span id="wordFilterSummary"></span><button class="link-btn" id="wordFilterResetBtn" type="button" hidden>필터 초기화</button></p>
        </div>
        <div class="table-scroll">
          <table class="table word-table">
            <thead>
              <tr>
                ${sortHeader("title", "단어")}
                <th>읽기</th>
                ${sortHeader("meaning", "뜻", "word-meaning-col")}
                ${sortHeader("kanji", "한자")}
                ${sortHeader("part", "품사 · 문자", "word-meta-col")}
                ${sortHeader("sourceSentence", "원본 문장")}
                <th class="word-review-col">복습</th>
                <th class="word-edit-col">수정</th>
              </tr>
            </thead>
            <tbody id="wordRows"></tbody>
          </table>
        </div>
        <div id="wordsPagination"></div>
      </section>
    </section>

    <dialog class="item-dialog" id="wordDialog" aria-labelledby="wordDialogTitle">
      <form method="dialog" id="wordDialogForm">
        <h2 class="panel-title" id="wordDialogTitle">단어 추가</h2>
        <div id="wordDialogFields"></div>
        <div class="item-dialog-actions">
          <button class="ghost-btn" type="button" value="cancel" id="wordDialogCancel">취소</button>
          <button class="primary-btn" type="submit" value="save">저장</button>
        </div>
      </form>
    </dialog>
  `;
}

function cardPageTemplate(kind, sectionId, title, targetId, buttonLabel, pageId = kind) {
  return `
    <section class="page hidden-page" id="${pageId}">
      <section class="panel section" id="${sectionId}">
        <div class="panel-header">
          <h2 class="panel-title">${title} <span class="panel-count" id="${kind}TotalCount"></span></h2>
          <button class="primary-btn" type="button" data-kind="${kind}" data-add-item>${buttonLabel}</button>
        </div>
        <div class="card-tools">
          <select id="${kind}Sort" aria-label="정렬">
            <option value="recent">최근 등록순</option>
            <option value="oldest">오래된순</option>
            <option value="kana">가나다순</option>
            <option value="due">복습 필요순</option>
          </select>
          <div class="segmented" id="${kind}ReviewTabs" role="group" aria-label="복습 상태"></div>
          <div class="segmented" id="${kind}SourceTabs" role="group" aria-label="출처"></div>
          <p class="table-tools-summary"><span id="${kind}FilterSummary"></span></p>
        </div>
        <div class="cards study-card-grid" id="${targetId}"></div>
        <div id="${kind}Pagination"></div>
      </section>
    </section>
  `;
}

// One add/edit dialog shared by 문법 and 표현 (fields are filled per kind).
function noteDialogTemplate() {
  return `
    <dialog class="item-dialog" id="noteDialog" aria-labelledby="noteDialogTitle">
      <form method="dialog" id="noteDialogForm">
        <h2 class="panel-title" id="noteDialogTitle">문법 추가</h2>
        <div id="noteDialogFields"></div>
        <div class="item-dialog-actions">
          <button class="ghost-btn dialog-delete-btn" type="button" id="noteDialogDelete" hidden>삭제</button>
          <button class="ghost-btn" type="button" value="cancel" id="noteDialogCancel">취소</button>
          <button class="primary-btn" type="submit" value="save">저장</button>
        </div>
      </form>
    </dialog>
  `;
}

// Add/edit dialog for 자료 and general items outside wordDialog / noteDialog.
function itemDialogTemplate() {
  return `
    <dialog class="item-dialog" id="itemDialog" aria-labelledby="itemDialogTitle">
      <form method="dialog" id="itemDialogForm" novalidate>
        <h2 class="panel-title" id="itemDialogTitle">항목 추가</h2>
        <div id="itemDialogFields"></div>
        <p class="dialog-error" id="itemDialogError" role="alert" hidden></p>
        <div class="item-dialog-actions">
          <button class="ghost-btn dialog-delete-btn" type="button" id="itemDialogDelete" hidden>삭제</button>
          <button class="ghost-btn" type="button" value="cancel" id="itemDialogCancel">취소</button>
          <button class="primary-btn" type="submit" value="save">저장</button>
        </div>
      </form>
    </dialog>
  `;
}

function taskDialogTemplate() {
  return `
    <dialog class="item-dialog" id="taskDialog" aria-labelledby="taskDialogTitle">
      <form method="dialog" id="taskDialogForm" novalidate>
        <h2 class="panel-title" id="taskDialogTitle">할 일 추가</h2>
        <div class="form-grid" id="taskDialogFields">
          <label class="form-field form-field-wide"><span>할 일 <em>*</em></span><input name="title" required maxlength="120" placeholder="예: 단어 10개 복습하기" /></label>
          <label class="form-field"><span>태그</span><input name="tag" maxlength="30" placeholder="일반" /></label>
          <label class="form-field"><span>메모</span><input name="note" maxlength="200" placeholder="선택 입력" /></label>
        </div>
        <p class="dialog-error" id="taskDialogError" role="alert" hidden></p>
        <div class="item-dialog-actions">
          <button class="ghost-btn dialog-delete-btn" type="button" id="taskDialogDelete" hidden>삭제</button>
          <button class="ghost-btn" type="button" value="cancel" id="taskDialogCancel">취소</button>
          <button class="primary-btn" type="submit" value="save">저장</button>
        </div>
      </form>
    </dialog>
  `;
}

function sentenceDialogTemplate() {
  return `
    <dialog class="item-dialog" id="sentenceDialog" aria-labelledby="sentenceDialogTitle">
      <form method="dialog" id="sentenceDialogForm" novalidate>
        <h2 class="panel-title" id="sentenceDialogTitle">문장 수정</h2>
        <div class="form-grid" id="sentenceDialogFields">
          <label class="form-field form-field-wide"><span>일본어 원문 <em>*</em></span><input name="title" lang="ja" required maxlength="300" placeholder="예: 今日疲れた" /></label>
          <label class="form-field form-field-wide"><span>읽기</span><input name="reading" lang="ja" maxlength="400" placeholder="예: きょう つかれた" /></label>
          <label class="form-field form-field-wide"><span>해석</span><textarea name="meaning" rows="3" maxlength="600" placeholder="자연스러운 한국어 해석"></textarea></label>
        </div>
        <p class="dialog-error" id="sentenceDialogError" role="alert" hidden></p>
        <div class="item-dialog-actions">
          <button class="ghost-btn" type="button" value="cancel" id="sentenceDialogCancel">취소</button>
          <button class="primary-btn" type="submit" value="save">저장</button>
        </div>
      </form>
    </dialog>
  `;
}

function confirmDialogTemplate() {
  return `
    <dialog class="item-dialog confirm-dialog" id="confirmDialog" aria-labelledby="confirmDialogTitle" aria-describedby="confirmDialogMessage">
      <form method="dialog" id="confirmDialogForm">
        <h2 class="panel-title" id="confirmDialogTitle">확인</h2>
        <p class="confirm-dialog-message" id="confirmDialogMessage"></p>
        <div class="confirm-dialog-option" id="confirmDialogOption" hidden>
          <label class="confirm-dialog-checkbox">
            <input type="checkbox" id="confirmDialogCheckbox" />
            <span id="confirmDialogOptionLabel"></span>
          </label>
          <p class="confirm-dialog-option-detail" id="confirmDialogOptionDetail" hidden></p>
          <p class="confirm-dialog-option-hint" id="confirmDialogOptionHint" hidden></p>
        </div>
        <div class="item-dialog-actions">
          <button class="ghost-btn" type="button" value="cancel" id="confirmDialogCancel">취소</button>
          <button class="primary-btn" type="submit" value="confirm" id="confirmDialogConfirm">확인</button>
        </div>
      </form>
    </dialog>
  `;
}

function appToastTemplate() {
  return `
    <div class="app-toast-host" id="appToastHost" aria-live="polite" role="status">
      <div class="app-toast" id="appToast" hidden>
        <span class="app-toast-dot" aria-hidden="true"></span>
        <span class="app-toast-message" id="appToastMessage"></span>
        <button class="app-toast-action" id="appToastAction" type="button" hidden></button>
        <button class="app-toast-close" id="appToastClose" type="button" aria-label="알림 닫기">✕</button>
      </div>
    </div>
  `;
}

function kanjiPageTemplate() {
  return `
    <section class="page hidden-page" id="kanji">
      <section class="panel section" id="kanji-grid">
        <div class="panel-header">
          <h2 class="panel-title">한자 노트 <span class="panel-count" id="kanjiTotalCount"></span></h2>
          <button class="primary-btn" type="button" data-kind="kanji" data-add-item>+ 한자 추가</button>
        </div>
        <div class="table-tools">
          <select id="kanjiReviewFilter" aria-label="복습"><option value="">전체 복습 상태</option></select>
          <select id="kanjiMeaningFilter" aria-label="뜻">
            <option value="">전체</option>
            <option value="empty">뜻 미입력</option>
            <option value="filled">뜻 입력됨</option>
          </select>
          <div class="segmented weak-toggle-group"><button class="segmented-btn weak-toggle" id="kanjiWeakToggle" type="button" data-weak-toggle="kanji" aria-pressed="false" disabled>약한 한자 0</button></div>
          <p class="table-tools-summary"><span id="kanjiFilterSummary"></span><button class="link-btn" id="kanjiFilterResetBtn" type="button" hidden>필터 초기화</button></p>
        </div>
        <div class="kanji-grid" id="kanjiCards"></div>
        <div id="kanjiPagination"></div>
      </section>
    </section>
  `;
}

function quizPageTemplate() {
  return `
    <section class="page hidden-page" id="quiz">
      <section class="panel section" id="quiz-select">
        <div class="panel-header" id="quizSelectHeader">
          <h2 class="panel-title">퀴즈</h2>
        </div>
        <div class="quiz-weak-option" id="quizWeakOption">
          <label class="quiz-weak-toggle"><input type="checkbox" id="quizWeakOnlyCheckbox" data-quiz-weak-only /> <span>약한 항목만 풀기</span></label>
          <label class="quiz-weak-toggle"><input type="checkbox" id="quizHideReadingQuickCheckbox" data-quiz-hide-reading /> <span>문제에서 읽기 숨기기</span></label>
          <span class="quiz-weak-summary" id="quizWeakSummary"></span>
        </div>
        <div class="quiz-grid" id="quizSelectGrid">
          <article class="quiz-card">
            <span class="badge red">단어</span>
            <strong>단어 퀴즈</strong>
            <span class="quiz-card-desc">뜻·단어 고르기 (한자 포함 단어는 읽기 추가 출제)</span>
            <div class="quiz-card-pool" id="quizPool-word"></div>
            <div class="quiz-mode-options" aria-label="단어 퀴즈 유형">
              <label><input type="radio" name="wordQuizMode" value="random" checked /> 완전 랜덤</label>
              <label><input type="radio" name="wordQuizMode" value="jpToMeaning" /> 일본어 → 뜻</label>
              <label><input type="radio" name="wordQuizMode" value="meaningToJp" /> 뜻 → 일본어</label>
            </div>
            <button class="primary-btn quiz-start-btn" type="button" data-quiz-kind="word">시작</button>
          </article>
          <article class="quiz-card">
            <span class="badge yellow">한자</span>
            <strong>한자 퀴즈</strong>
            <span class="quiz-card-desc">한자를 보고 뜻(또는 뜻을 보고 한자) 고르기</span>
            <div class="quiz-card-pool" id="quizPool-kanji"></div>
            <div class="quiz-mode-options" aria-label="한자 퀴즈 유형">
              <label><input type="radio" name="kanjiQuizMode" value="random" checked /> 완전 랜덤</label>
              <label><input type="radio" name="kanjiQuizMode" value="kanjiToMeaning" /> 한자 → 뜻</label>
              <label><input type="radio" name="kanjiQuizMode" value="meaningToKanji" /> 뜻 → 한자</label>
            </div>
            <button class="primary-btn quiz-start-btn" type="button" data-quiz-kind="kanji">시작</button>
          </article>
          <article class="quiz-card">
            <span class="badge blue">문법</span>
            <strong>문법 퀴즈</strong>
            <span class="quiz-card-desc">문장 빈칸 채우기(Cloze) 또는 문법·설명 고르기</span>
            <div class="quiz-card-pool" id="quizPool-grammar"></div>
            <div class="quiz-mode-options" aria-label="문법 퀴즈 유형">
              <label><input type="radio" name="grammarQuizMode" value="auto" checked /> 자동 (빈칸 우선)</label>
              <label><input type="radio" name="grammarQuizMode" value="cloze" /> 문장 빈칸만</label>
              <label><input type="radio" name="grammarQuizMode" value="jpToMeaning" /> 문법 → 설명</label>
              <label><input type="radio" name="grammarQuizMode" value="meaningToJp" /> 설명 → 문법</label>
            </div>
            <button class="primary-btn quiz-start-btn" type="button" data-quiz-kind="grammar">시작</button>
          </article>
          <article class="quiz-card">
            <span class="badge green">표현</span>
            <strong>표현 퀴즈</strong>
            <span class="quiz-card-desc">문장 빈칸 채우기(Cloze) 또는 표현·뜻 고르기</span>
            <div class="quiz-card-pool" id="quizPool-expression"></div>
            <div class="quiz-mode-options" aria-label="표현 퀴즈 유형">
              <label><input type="radio" name="expressionQuizMode" value="auto" checked /> 자동 (빈칸 우선)</label>
              <label><input type="radio" name="expressionQuizMode" value="cloze" /> 문장 빈칸만</label>
              <label><input type="radio" name="expressionQuizMode" value="jpToMeaning" /> 표현 → 뜻</label>
              <label><input type="radio" name="expressionQuizMode" value="meaningToJp" /> 뜻 → 표현</label>
            </div>
            <button class="primary-btn quiz-start-btn" type="button" data-quiz-kind="expression">시작</button>
          </article>
          <article class="quiz-card">
            <span class="badge purple">문장</span>
            <strong>문장 뜻 고르기</strong>
            <span class="quiz-card-desc">일본어 문장을 보고 해석 고르기</span>
            <div class="quiz-card-pool" id="quizPool-sentence-meaning"></div>
            <button class="primary-btn quiz-start-btn" type="button" data-quiz-kind="sentence-meaning">시작</button>
          </article>
          <article class="quiz-card">
            <span class="badge purple">문장</span>
            <strong>듣고 문장 고르기</strong>
            <span class="quiz-card-desc">문장을 듣고 맞는 문장 고르기</span>
            <div class="quiz-card-pool" id="quizPool-sentence-listen"></div>
            <button class="primary-btn quiz-start-btn" type="button" data-quiz-kind="sentence-listen">시작</button>
          </article>
        </div>
        <div class="word-quiz-panel" id="wordQuizPanel" hidden></div>
        <div class="word-quiz-panel kanji-quiz-panel" id="kanjiQuizPanel" hidden></div>
        <div class="word-quiz-panel grammar-quiz-panel" id="grammarQuizPanel" hidden></div>
        <div class="word-quiz-panel expression-quiz-panel" id="expressionQuizPanel" hidden></div>
        <div class="word-quiz-panel sentence-quiz-panel" id="sentenceQuizPanel" hidden></div>
      </section>
    </section>
  `;
}

function reviewPageTemplate() {
  return `
    <section class="page hidden-page" id="review">
      <section class="panel section" id="review-queue">
        <div class="panel-header">
          <h2 class="panel-title">복습 큐 <span class="panel-count" id="reviewTotalCount"></span></h2>
        </div>
        <div class="table-tools review-toolbar">
          <div class="segmented" id="reviewKindTabs" role="group" aria-label="복습 종류"></div>
          <label class="sentence-hide-toggle"><input id="reviewHideMeaning" type="checkbox" checked /> 뜻 가리기</label>
        </div>
        <div class="review-progress" id="reviewProgress"></div>
        <div class="review-list" id="reviewCards"></div>
      </section>
    </section>
  `;
}

// 노트 tab: three views in one panel, switched by renderNotesPage() through
// their `hidden` flags. The list and the reader are re-rendered from state;
// the editor form is static markup that main.js fills once when editing
// starts, so a background re-render (sync, another save) never touches what
// is being typed.
function notesPageTemplate() {
  return `
    <section class="page hidden-page" id="notes">
      <section class="panel section" id="notes-list">
        <div id="notesListView">
          <div class="panel-header">
            <h2 class="panel-title">노트</h2>
            <button class="primary-btn" id="newNoteBtn" type="button">새 노트</button>
          </div>
          <div class="table-tools">
            <select id="noteSortSelect" aria-label="노트 정렬">
              <option value="edited">최근 수정순</option>
              <option value="created">만든 날짜순</option>
              <option value="title">제목순</option>
            </select>
            <p class="table-tools-summary" id="notesCount">노트 0개</p>
          </div>
          <div class="notebook-list" id="notesList"></div>
          <div id="notesPagination"></div>
        </div>

        <div id="notesReadView" hidden>
          <div class="notebook-toolbar">
            <button class="ghost-btn" type="button" data-notes-back>목록으로</button>
            <span class="notebook-toolbar-spacer"></span>
            <button class="ghost-btn" id="notePinBtn" type="button">고정</button>
            <button class="ghost-btn" id="noteDuplicateBtn" type="button">복제</button>
            <button class="ghost-btn" id="noteEditBtn" type="button">수정</button>
            <button class="danger-btn" id="noteDeleteBtn" type="button">삭제</button>
          </div>
          <h2 class="notebook-title" id="notesReadTitle"></h2>
          <p class="notebook-meta" id="notesReadMeta"></p>
          <div class="notebook-chips notebook-links" id="notesReadLinks" hidden></div>
          <div class="notebook-chips notebook-quiz-row" id="notesReadQuiz" hidden></div>
          <div class="notebook-body" id="notesReadBody"></div>
        </div>

        <form id="notesEditView" hidden novalidate>
          <div class="notebook-toolbar">
            <h2 class="panel-title" id="noteEditorHeading">새 노트</h2>
            <span class="notebook-toolbar-spacer"></span>
            <button class="ghost-btn" id="noteCancelBtn" type="button">취소</button>
            <button class="primary-btn" type="submit">저장</button>
          </div>
          <p class="notebook-editor-status" id="noteEditorStatus" aria-live="polite" hidden>
            <span id="noteEditorStatusText"></span>
            <button class="link-btn" id="noteDiscardDraftBtn" type="button" hidden>초안 버리기</button>
          </p>
          <input id="noteTitleInput" type="text" maxlength="200" aria-label="노트 제목" placeholder="제목 (비워 두면 본문 첫 줄을 제목으로 씁니다)" autocomplete="off" />
          <div class="notebook-link-editor">
            <div class="notebook-link-editor-head">
              <span class="notebook-links-label">연결된 카드 <span id="noteLinkCount"></span></span>
              <input id="noteLinkSearch" type="search" aria-label="연결할 카드 검색" placeholder="카드를 검색해서 추가" autocomplete="off" />
            </div>
            <div class="notebook-link-results" id="noteLinkResults" hidden></div>
            <div class="notebook-chips" id="noteLinkChips"></div>
            <div class="notebook-chips notebook-link-excluded" id="noteLinkExcluded" hidden></div>
          </div>
          <div class="notebook-editor-tabs" role="tablist" aria-label="편집 화면 전환">
            <button class="notebook-editor-tab active" type="button" role="tab" aria-selected="true" data-note-pane="write">편집</button>
            <button class="notebook-editor-tab" type="button" role="tab" aria-selected="false" data-note-pane="preview">미리보기</button>
          </div>
          <div class="notebook-editor" id="noteEditor" data-pane="write">
            <textarea id="noteBodyInput" aria-label="노트 본문 (Markdown)" spellcheck="false" placeholder="# 제목&#10;&#10;Markdown으로 적습니다. 표, 목록, **굵게**를 쓸 수 있습니다."></textarea>
            <div class="notebook-body notebook-preview" id="notePreview" aria-label="미리보기"></div>
          </div>
          <p class="muted notebook-editor-hint">Markdown 형식 · [[제목]]으로 카드 연결 · Ctrl+S로 저장 · 입력 중인 내용은 이 브라우저에 초안으로 보관됩니다.</p>
        </form>
      </section>
    </section>
  `;
}

function statsPageTemplate() {
  return `
    <section class="page hidden-page" id="stats">
      <section class="panel section" id="stats-overview">
        <div class="panel-header"><h2 class="panel-title">학습 통계</h2><span class="muted">샘플 state</span></div>
        <div class="stat-grid">
          <div class="stat-card"><div class="stat-label">총 공부 시간</div><div class="stat-value" id="totalMinutes">0분</div><div class="stat-note">누적 기록</div></div>
          <div class="stat-card"><div class="stat-label">등록 단어</div><div class="stat-value" id="totalWords">0</div><div class="stat-note">단어장 기준</div></div>
          <div class="stat-card"><div class="stat-label">문법/표현</div><div class="stat-value" id="totalGrammarExpression">0</div><div class="stat-note">노트 기준</div></div>
          <div class="stat-card"><div class="stat-label">완료 자료</div><div class="stat-value" id="completedSources">0</div><div class="stat-note">진행률 100%</div></div>
        </div>
      </section>
    </section>
  `;
}

// One labeled <select> per paginated list view, for the 설정 tab's
// "목록 표시" section - each view gets its own override (기본값 falls back
// to that view's constant from packages/core's DEFAULT_LIST_PAGE_SIZES).
// Wired up in apps/web/src/main.js via the shared data-list-page-size-view
// attribute (see bindEvents()).
function listPageSizeSelect(view, label, shortLabel) {
  const defaultValue = DEFAULT_LIST_PAGE_SIZES[view];
  const options = LIST_PAGE_SIZE_OPTIONS.map(size => `<option value="${size}">${size}</option>`).join("");
  return `
    <label class="page-size-field"><span>${escapeHtml(shortLabel)}</span>
      <select id="listPageSize-${view}" data-list-page-size-view="${view}" aria-label="${escapeHtml(label)}">
        <option value="">기본값 (${defaultValue})</option>
        ${options}
      </select>
    </label>
  `;
}

const KANJI_WORD_LIMIT_LABELS = { "0": "0개 (숨김)", all: "전체" };

function kanjiWordLimitSelect() {
  const options = KANJI_WORD_LIMIT_OPTIONS
    .map(value => `<option value="${value}"${Number(value) === DEFAULT_KANJI_WORD_LIMIT ? " selected" : ""}>${KANJI_WORD_LIMIT_LABELS[value] || `${value}개`}</option>`)
    .join("");
  return `<select id="kanjiWordLimit" aria-labelledby="kanjiWordLimitLabel">${options}</select>`;
}

// One row of the 설정 tab: label (+ optional description) on the left, the
// control on the right, plus a "저장됨" status slot that main.js fills in.
function settingRow({ label, labelId, description = "", control, extraClass = "", controlClass = "", rowId = "" }) {
  return `
    <div class="setting-row ${extraClass}"${rowId ? ` id="${rowId}"` : ""}>
      <div class="setting-row-text">
        <div class="setting-row-label"${labelId ? ` id="${labelId}"` : ""}>${label}</div>
        ${description ? `<p class="setting-row-desc">${description}</p>` : ""}
      </div>
      <div class="setting-row-control ${controlClass}">
        ${control}
        <span class="setting-saved" role="status"></span>
      </div>
    </div>
  `;
}

function settingsPageTemplate() {
  return `
    <section class="page hidden-page" id="settings">
      <section class="panel section" id="settings-display">
        <div class="panel-header settings-panel-header">
          <div>
            <h2 class="panel-title">화면 표시</h2>
            <p class="muted settings-panel-desc">목록에 한 번에 보여 줄 항목 수를 정합니다.</p>
          </div>
        </div>
        ${settingRow({
          label: "페이지당 항목 수",
          labelId: "listPageSizeLabel",
          description: "문장 · 단어 · 문법 · 표현 · 한자 · 노트 탭에 각각 적용됩니다.",
          controlClass: "setting-row-control-group",
          control: `<div class="page-size-grid" role="group" aria-labelledby="listPageSizeLabel">
          ${listPageSizeSelect("sentences", "문장 페이지당 항목 수", "문장")}
          ${listPageSizeSelect("words", "단어 페이지당 항목 수", "단어")}
          ${listPageSizeSelect("grammar", "문법 페이지당 항목 수", "문법")}
          ${listPageSizeSelect("expression", "표현 페이지당 항목 수", "표현")}
          ${listPageSizeSelect("kanji", "한자 페이지당 항목 수", "한자")}
          ${listPageSizeSelect("notes", "노트 페이지당 항목 수", "노트")}
        </div>`
        })}
        ${settingRow({
          label: "한자 카드 단어 표시 수",
          labelId: "kanjiWordLimitLabel",
          description: "한자 탭의 카드마다 보여 줄 '쓰인 단어' 개수입니다.",
          control: kanjiWordLimitSelect()
        })}
      </section>

      <section class="panel section" id="settings-quiz">
        <div class="panel-header settings-panel-header">
          <div>
            <h2 class="panel-title">퀴즈</h2>
            <p class="muted settings-panel-desc">문제 수, 문제 글자 크기, 퀴즈 결과의 복습 일정 반영을 정합니다.</p>
          </div>
        </div>
        ${settingRow({
          label: "퀴즈 문제 수",
          labelId: "quizSessionSizeLabel",
          description: "한 번에 풀 문제 수입니다. 항목이 모자라면 있는 만큼만 냅니다.",
          control: `<span class="quiz-session-size-control"><input id="quizSessionSizeInput" type="number" min="5" max="50" step="1" inputmode="numeric" value="10" aria-labelledby="quizSessionSizeLabel" /><span class="quiz-session-size-unit">문제</span></span>`
        })}
        ${settingRow({
          label: "문제 텍스트 크기",
          labelId: "quizQuestionFontSizeLabel",
          description: "퀴즈 문제에 쓰이는 글자 크기입니다.",
          controlClass: "setting-row-control-size",
          control: `<div class="quiz-size-control">
          <div class="quiz-size-preview" aria-hidden="true"><span id="quizQuestionFontSizePreview" lang="ja">日本語</span></div>
          <div class="quiz-size-slider">
            <input id="quizQuestionFontSizeRange" type="range" min="24" max="64" step="1" value="32" aria-labelledby="quizQuestionFontSizeLabel" />
            <span class="quiz-size-value" id="quizQuestionFontSizeValue">32px</span>
          </div>
        </div>`
        })}
        ${settingRow({
          label: "퀴즈 결과를 복습 일정에 반영",
          labelId: "quizReflectInReviewLabel",
          description: "틀리면 오늘 복습으로, 복습할 차례에 맞히면 다음 간격으로 넘깁니다.",
          control: `<input id="quizReflectInReviewCheckbox" type="checkbox" class="setting-switch" checked aria-labelledby="quizReflectInReviewLabel" />`
        })}
        ${settingRow({
          label: "문제에서 읽기(후리가나) 숨기기",
          labelId: "quizHideReadingLabel",
          description: "단어·표현·문장 퀴즈에서 정답을 고르기 전까지 읽기를 가리고, 정답 확인 후 보여 줍니다.",
          control: `<input id="quizHideReadingCheckbox" type="checkbox" class="setting-switch" aria-labelledby="quizHideReadingLabel" />`
        })}
      </section>

      <section class="panel section" id="settings-tts">
        <div class="panel-header settings-panel-header">
          <div>
            <h2 class="panel-title">음성</h2>
            <p class="muted settings-panel-desc">일본어 읽어 주기 방식입니다.</p>
          </div>
        </div>
        <p class="muted" id="ttsDescription">스피커 버튼을 누르면 일본어를 소리 내어 읽어 줍니다. 음성은 기기와 브라우저에 따라 다를 수 있습니다.</p>
      </section>

      <section class="panel section" id="settings-voicevox" hidden>
        <div class="panel-header"><h2 class="panel-title">VOICEVOX 음성 (데스크톱)</h2></div>
        <p class="muted">로컬 VOICEVOX 엔진이 실행 중이면 스피커 버튼이 VOICEVOX로 재생됩니다. 연결할 수 없으면 브라우저 음성으로 대체됩니다.</p>
        <div class="settings-grid">
          <label>엔진 URL<input id="voicevoxBaseUrlInput" type="text" spellcheck="false" placeholder="http://127.0.0.1:50021" /></label>
        </div>
        <div class="settings-actions">
          <button class="ghost-btn" id="voicevoxSaveUrlBtn" type="button">URL 저장</button>
          <button class="ghost-btn" id="voicevoxRecheckBtn" type="button">연결 다시 확인</button>
        </div>
        <p class="muted tts-status" id="voicevoxUrlStatus" aria-live="polite"></p>
        <p class="muted tts-status" id="voicevoxHealthStatus" aria-live="polite"></p>
        <div class="settings-grid">
          <label>Speaker<select id="voicevoxSpeakerSelect"></select></label>
          <label>재생 속도 <span id="voicevoxRateValue">1.0</span><input id="voicevoxRateRange" type="range" min="0.5" max="2" step="0.1" value="1" /></label>
        </div>
        <div class="settings-actions">
          <button class="ghost-btn" id="voicevoxTestBtn" type="button">테스트 재생</button>
        </div>
        <p class="muted tts-status" id="voicevoxTestStatus" aria-live="polite"></p>
      </section>

      <section class="panel section" id="settings-account">
        <div class="panel-header settings-panel-header">
          <div>
            <h2 class="panel-title">계정 및 동기화</h2>
            <p class="muted settings-panel-desc">로그인하면 다른 기기와 공부 데이터를 동기화합니다.</p>
          </div>
        </div>
        <div class="account-status" id="accountStatus" aria-live="polite"></div>
        <p class="muted account-last-sync" id="syncLastSuccess" hidden></p>
        <div class="settings-actions">
          <button class="ghost-btn" id="googleSignInBtn" type="button">Google로 로그인</button>
          <button class="ghost-btn" id="googleSignOutBtn" type="button" hidden>로그아웃</button>
          <button class="ghost-btn" id="syncRetryBtn" type="button" disabled>동기화 재시도</button>
        </div>
      </section>

      <section class="panel section" id="settings-data">
        <div class="panel-header settings-panel-header">
          <div>
            <h2 class="panel-title">데이터</h2>
            <p class="muted settings-panel-desc" id="storageNote">공부 데이터는 이 브라우저에만 저장됩니다. 브라우저의 사이트 데이터를 지우면 함께 사라지니 백업해 두세요.</p>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-row-text">
            <div class="setting-row-label">백업 다운로드</div>
            <p class="setting-row-desc">지금 데이터를 파일로 저장합니다.</p>
          </div>
          <div class="setting-row-control"><button class="ghost-btn" id="downloadBackupBtn" type="button">백업 다운로드</button></div>
        </div>
        <div class="setting-row">
          <div class="setting-row-text">
            <div class="setting-row-label">백업으로 교체</div>
            <p class="setting-row-desc">지금 데이터를 지우고 백업 파일의 내용으로 바꿉니다.</p>
          </div>
          <div class="setting-row-control"><button class="ghost-btn caution-btn" id="loadBackupBtn" type="button">백업으로 교체</button></div>
        </div>
        <div class="setting-row">
          <div class="setting-row-text">
            <div class="setting-row-label">백업 합치기</div>
            <p class="setting-row-desc">지금 데이터에 백업 파일의 내용을 더합니다. 겹치는 항목은 더 최근에 수정된 쪽을 남깁니다.</p>
          </div>
          <div class="setting-row-control"><button class="ghost-btn" id="mergeBackupBtn" type="button">백업 합치기</button></div>
        </div>
        <input id="backupFileInput" type="file" accept="application/json,.json" hidden />
        <input id="mergeBackupFileInput" type="file" accept="application/json,.json" hidden />
        <p class="muted settings-storage-status" id="storageStatus" role="status"></p>
        <div class="settings-danger-zone">
          <h3 class="settings-subtitle">데이터 초기화</h3>
          <div class="setting-row">
            <div class="setting-row-text">
              <div class="setting-row-label">모든 데이터 초기화</div>
              <p class="setting-row-desc">저장된 공부 데이터를 모두 지우고 샘플 데이터 상태로 되돌립니다. 되돌릴 수 없으니 먼저 백업해 두세요.</p>
            </div>
            <div class="setting-row-control"><button class="danger-btn danger-outline-btn" id="resetDataBtn" type="button">모든 데이터 초기화</button></div>
          </div>
        </div>
      </section>

    </section>
  `;
}
