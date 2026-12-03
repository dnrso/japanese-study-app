import { empty, icon, sourceSentenceLinks, speakerButton, weakBadge } from "../components/index.js";

export function renderWordsPage({ rows, reviewOptions = [], emptyMessage = "조건에 맞는 단어가 없습니다.", helpers }) {
  return {
    html: {
      wordRows: rows.length
        ? rows.map(item => wordRow(item, reviewOptions, helpers)).join("")
        : `<tr class="word-table-empty"><td colspan="8">${empty(emptyMessage)}</td></tr>`
    }
  };
}

function wordRow(item, reviewOptions, helpers) {
  const id = helpers.escapeHtml(item.id);
  const review = item.review || "대기";
  // Kana-only words read the same as they're written: skip the duplicate.
  const reading = item.reading && item.reading !== item.title ? helpers.highlight(item.reading) : "";
  const meaning = item.meaning ? helpers.highlight(item.meaning) : "";
  const kanji = item.kanji ? helpers.highlight(item.kanji) : "";
  const meta = [item.part, item.script].filter(Boolean).map(value => helpers.highlight(value)).join(" · ");
  const hasSources = Boolean(helpers.core?.uniqueSourceSentences(item.sourceSentences).length);
  return `
    <tr data-item-id="${id}">
      <td class="word-title-col"><div class="japanese word-table-title">${speakerButton(item.title, helpers)}<span lang="ja">${helpers.highlight(item.title)}</span>${weakBadge(item, helpers)}</div></td>
      <td class="word-reading${reading ? "" : " is-empty"}" lang="ja">${reading}</td>
      <td class="word-meaning word-meaning-col${meaning ? "" : " is-empty"}">${meaning}</td>
      <td class="word-kanji${kanji ? "" : " is-empty"}" data-label="한자" lang="ja">${kanji || `<span class="muted">–</span>`}</td>
      <td class="word-meta-cell word-meta-col${meta ? "" : " is-empty"}" data-label="품사 · 문자">${meta || `<span class="muted">–</span>`}</td>
      <td class="word-source-cell${hasSources ? "" : " is-empty"}" data-label="원본 문장">${sourceSentenceLinks(item.sourceSentences, helpers)}</td>
      <td class="word-review-col" data-label="복습">
        <div class="review-cell">
          <select class="review-select ${review === "오늘" ? "is-today" : ""}" data-review-select="${id}" aria-label="복습 시기">
            ${reviewOptions.map(option => `<option value="${helpers.escapeHtml(option)}" ${option === review ? "selected" : ""}>${helpers.escapeHtml(option)}</option>`).join("")}
          </select>
        </div>
      </td>
      <td class="word-edit-col">
        <div class="word-row-actions">
          <button class="icon-btn row-action-btn" type="button" data-edit-item="${id}" title="수정" aria-label="수정">${icon("pencil")}</button>
          <button class="icon-btn row-delete-btn" type="button" data-delete-item="${id}" title="삭제" aria-label="삭제">${icon("trash")}</button>
        </div>
      </td>
    </tr>
  `;
}

// 단어 추가/수정 dialog fields; `word` is empty for a new word.
export function wordFormFields({ word = {}, partOptions = [], scriptOptions = [], escapeHtml }) {
  const value = key => escapeHtml(word[key] || "");
  const select = (name, label, options, current) => `
    <label class="form-field">
      <span>${label}</span>
      <select name="${name}">
        <option value="">선택 안 함</option>
        ${options.map(option => `<option value="${escapeHtml(option)}" ${option === current ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}
      </select>
    </label>
  `;
  return `
    <div class="form-grid">
      <label class="form-field"><span>단어 <em>*</em></span><input name="title" lang="ja" required value="${value("title")}" placeholder="例) 傘" /></label>
      <label class="form-field"><span>읽기</span><input name="reading" lang="ja" value="${value("reading")}" placeholder="かさ" /></label>
      <label class="form-field form-field-wide"><span>뜻 <em>*</em></span><input name="meaning" required value="${value("meaning")}" placeholder="우산" /></label>
      <label class="form-field"><span>한자</span><input name="kanji" lang="ja" value="${value("kanji")}" placeholder="傘" /></label>
      ${select("part", "품사", partOptions, word.part)}
      ${select("script", "문자", scriptOptions, word.script)}
    </div>
  `;
}
