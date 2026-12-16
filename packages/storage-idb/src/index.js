import {
  addDays,
  createSampleState,
  itemToRawText,
  kindLabel,
  linkedRegisteredItemsForDailyEntry,
  normalizeDailyKind,
  normalizeDate,
  normalizeDeletedAt,
  normalizeOptionalDate,
  normalizeReview,
  normalizeReviewStep,
  normalizeReviewCompletionTargets,
  missingDailyEntryMessage,
  parseDailyEntry as parseCanonicalDailyEntry,
  pruneStaleTombstones,
  recordQuizStat,
  reviewIntervals,
  splitSentenceBlocks,
  text,
  todayKey,
  toNumber,
  withKanjiItems
} from "@nihongo-study/storage-core";

const databaseVersion = 3;

const storeDefinitions = [
  { name: "meta", options: { keyPath: "key" }, indexes: [] },
  { name: "studyDays", options: { keyPath: "studyDate" }, indexes: [] },
  {
    name: "dailyEntries",
    options: { keyPath: "id" },
    indexes: [
      { name: "studyDate", keyPath: "studyDate" },
      { name: "kind", keyPath: "kind" },
      { name: "parentId", keyPath: "parentId" }
    ]
  },
  {
    name: "dailyEntryLinks",
    options: { keyPath: "id" },
    indexes: [
      { name: "entryId", keyPath: "entryId" },
      { name: "sentenceId", keyPath: "sentenceId" }
    ]
  },
  {
    name: "tasks",
    options: { keyPath: "id" },
    indexes: [{ name: "studyDate", keyPath: "studyDate" }]
  },
  {
    name: "items",
    options: { keyPath: "id" },
    indexes: [{ name: "kind", keyPath: "kind" }]
  },
  // 노트 탭의 자유 필기(Markdown 원문). 이 스토어가 없는 기존 DB는 버전 3으로
  // 올라가면서 ensureDatabaseSchema()가 만들어 준다.
  { name: "notes", options: { keyPath: "id" }, indexes: [] }
];
const stores = storeDefinitions.map(store => store.name);

export function createIdbStorage(options = {}) {
  const dbName = options.dbName || "nihongo-study";
  // First-run seeding stays opt-in (the host has to ask for it), but
  // resetSampleData() - the "샘플 데이터" button - always restores sample data,
  // falling back to the shared seed in @nihongo-study/storage-core when the
  // host injected none.
  const seedState = typeof options.seedState === "function" ? options.seedState : null;
  const sampleState = seedState || createSampleState;
  let dbPromise = null;
  // promoteDueReviews() scans the entire items store. Track whether a due item
  // could have appeared since the last pass (boot, day rollover, import/sync,
  // or a write with reviewDueDate <= today) so routine writes skip the extra
  // full-store read.
  let lastPromotedDate = "";
  let duePromotionDirty = true;

  function markDuePromotionDirty() {
    duePromotionDirty = true;
  }

  function markDuePromotionDirtyIfDue(item) {
    if (item && item.kind !== "source" && item.reviewDueDate && item.reviewDueDate <= todayKey()) {
      duePromotionDirty = true;
    }
  }

  async function initDatabase() {
    const db = await getDb();
    const meta = await getValue("meta", "initialized");
    if (!meta && seedState) {
      await seedDatabase(seedState());
    }
    return db;
  }

  async function getState(studyDate = todayKey()) {
    const today = todayKey();
    if (duePromotionDirty || lastPromotedDate !== today) {
      await promoteDueReviews(today);
      lastPromotedDate = today;
      duePromotionDirty = false;
    }
    const selectedDate = normalizeDate(studyDate);
    const [studyDays, allDailyEntries, tasks, items, links, notes] = await Promise.all([
      getAllActive("studyDays"),
      getAllActive("dailyEntries"),
      getAllActive("tasks"),
      getAllActive("items"),
      getAllActive("dailyEntryLinks"),
      getAllActive("notes")
    ]);

    const sortedEntries = allDailyEntries.sort(sortNewest);
    const indexes = buildDailyEntryIndexes(sortedEntries, links);
    const sourceSentencesByEntryId = new Map();
    const allDailyEntriesWithLinks = sortedEntries.map(entry => {
      const sourceSentences = sourceSentencesForEntryIndexed(entry, indexes);
      sourceSentencesByEntryId.set(entry.id, sourceSentences);
      return { ...entry, sourceSentences };
    });

    const dailyEntries = allDailyEntriesWithLinks
      .filter(entry => entry.studyDate === selectedDate);

    const itemsWithLinks = items
      .sort(sortNewest)
      .map(item => ({
        ...item,
        sourceSentences: sourceSentencesForItemIndexed(item, indexes, sourceSentencesByEntryId)
      }));

    const studyDaysWithCounts = studyDays
      .map(day => ({
        ...day,
        entryCount: indexes.entryCountByDate.get(day.studyDate) || 0
      }))
      .sort((left, right) => right.studyDate.localeCompare(left.studyDate));

    return {
      selectedDate,
      studyLog: studyLogForDate(studyDays, selectedDate),
      studyDays: studyDaysWithCounts,
      dailyEntries,
      allDailyEntries: allDailyEntriesWithLinks,
      tasks: tasks.sort(sortNewest),
      items: itemsWithLinks,
      notes: notes.sort(sortRecentlyUpdated)
    };
  }

  async function saveStudyLog(studyLog = {}) {
    const payload = normalizeStudyLog(studyLog);
    const existing = await getValue("studyDays", payload.studyDate);
    await putValue("studyDays", {
      ...existing,
      ...payload,
      updatedAt: now()
    });
    return getState(payload.studyDate);
  }

  async function addDailyEntry(entry = {}) {
    const studyDate = normalizeDate(entry.studyDate);
    const kind = normalizeDailyKind(entry.kind);
    const parentId = text(entry.parentId);
    const rawSource = entry.rawText || entry.title || "";
    const blocks = kind === "sentence" && !parentId ? splitSentenceBlocks(rawSource) : [];

    if (blocks.length > 1) {
      const baseMs = Date.now();
      const sentencePayloads = blocks.map((block, index) => {
        const parsed = parseDailyEntry("sentence", block);
        const stamp = new Date(baseMs + (blocks.length - 1 - index)).toISOString();
        const payload = normalizeDailyEntry({
          id: createId(),
          studyDate,
          parentId: "",
          kind: "sentence",
          title: parsed.title,
          reading: parsed.reading,
          meaning: parsed.meaning,
          rawText: block,
          parsed,
          registered: false,
          createdAt: stamp,
          updatedAt: stamp
        });
        return {
          sentence: payload,
          candidates: [
            ...parsed.words.map(item => ["word", item]),
            ...parsed.grammar.map(item => ["grammar", item]),
            ...parsed.expressions.map(item => ["expression", item])
          ]
        };
      });

      await runTransaction(["studyDays", "dailyEntries", "dailyEntryLinks"], "readwrite", transaction => {
        transaction.objectStore("studyDays").put(ensureStudyDayPayload(studyDate));
        const entryStore = transaction.objectStore("dailyEntries");
        sentencePayloads.forEach(({ sentence }) => entryStore.put(sentence));
        putDailyCandidatesBatch(transaction, studyDate, sentencePayloads);
      });

      return getState(studyDate);
    }

    const parsed = parseDailyEntry(kind, rawSource);
    const payload = normalizeDailyEntry({
      id: createId(),
      studyDate,
      parentId,
      kind,
      title: parsed.title,
      reading: parsed.reading,
      meaning: parsed.meaning,
      rawText: entry.rawText,
      parsed,
      registered: false
    });

    await runTransaction(["studyDays", "dailyEntries", "dailyEntryLinks"], "readwrite", transaction => {
      transaction.objectStore("studyDays").put(ensureStudyDayPayload(studyDate));
      transaction.objectStore("dailyEntries").put(payload);
      if (parentId) {
        transaction.objectStore("dailyEntryLinks").put(linkPayload(payload.id, parentId));
      }
      if (kind === "sentence") {
        putDailyCandidatesBatch(transaction, studyDate, [{
          sentence: payload,
          candidates: [
            ...parsed.words.map(item => ["word", item]),
            ...parsed.grammar.map(item => ["grammar", item]),
            ...parsed.expressions.map(item => ["expression", item])
          ]
        }]);
      }
    });

    return getState(studyDate);
  }

  async function updateDailyEntry(id, patch = {}, studyDate = todayKey()) {
    const entryId = typeof id === "string" ? id : "";
    const entry = entryId ? await getValue("dailyEntries", entryId) : null;
    if (!entry || entry.deletedAt || !patch || typeof patch !== "object") {
      return getState(studyDate);
    }
    const nextTitle = patch.title !== undefined ? text(patch.title) || entry.title : entry.title;
    const nextReading = patch.reading !== undefined ? text(patch.reading) : entry.reading;
    const nextMeaning = patch.meaning !== undefined ? text(patch.meaning) : entry.meaning;
    const updatedAt = now();
    const nextParsed = entry.parsed && typeof entry.parsed === "object"
      ? { ...entry.parsed, title: nextTitle, reading: nextReading, meaning: nextMeaning }
      : { kind: entry.kind, title: nextTitle, reading: nextReading, meaning: nextMeaning };
    const updatedEntry = {
      ...entry,
      title: nextTitle,
      reading: nextReading,
      meaning: nextMeaning,
      parsed: nextParsed,
      updatedAt
    };

    const activeItems = entry.kind === "sentence" ? await getAllActive("items") : [];
    const itemsToUpdate = [];
    if (entry.kind === "sentence") {
      activeItems.forEach(item => {
        if (item.kind === "sentence" && item.title === entry.title) {
          itemsToUpdate.push({
            ...item,
            title: nextTitle,
            reading: nextReading,
            meaning: nextMeaning,
            updatedAt
          });
        } else if (entry.title && entry.title !== nextTitle && item.source === entry.title) {
          itemsToUpdate.push({
            ...item,
            source: nextTitle,
            updatedAt
          });
        }
      });
    }

    await runTransaction(["dailyEntries", "items"], "readwrite", transaction => {
      transaction.objectStore("dailyEntries").put(updatedEntry);
      if (itemsToUpdate.length) {
        const itemStore = transaction.objectStore("items");
        itemsToUpdate.forEach(item => itemStore.put(item));
      }
    });

    return getState(studyDate || entry.studyDate);
  }

  async function deleteDailyEntry(id, studyDate = todayKey(), options = {}) {
    const entry = await getValue("dailyEntries", id);
    if (!entry || entry.deletedAt) {
      return getState(studyDate);
    }
    const deleteLinkedItems = Boolean(options && typeof options === "object" && options.deleteLinkedItems);
    const [allEntries, allLinks, allItems] = await Promise.all([
      getAll("dailyEntries"),
      getAll("dailyEntryLinks"),
      deleteLinkedItems ? getAll("items") : Promise.resolve([])
    ]);
    const removeIds = new Set([id]);
    if (entry.kind === "sentence") {
      allEntries
        .filter(candidate => candidate.parentId === id && !candidate.deletedAt)
        .forEach(candidate => removeIds.add(candidate.id));
    }

    const linkedItemsToRemove = deleteLinkedItems
      ? linkedRegisteredItemsForDailyEntry({
          entryId: id,
          entries: allEntries,
          links: allLinks,
          items: allItems
        }).removable
      : [];

    const tombstoneAt = now();
    const txStores = linkedItemsToRemove.length
      ? ["dailyEntries", "dailyEntryLinks", "items"]
      : ["dailyEntries", "dailyEntryLinks"];
    await runTransaction(txStores, "readwrite", transaction => {
      const entryStore = transaction.objectStore("dailyEntries");
      const linkStore = transaction.objectStore("dailyEntryLinks");
      removeIds.forEach(removeId => {
        const candidate = allEntries.find(item => item.id === removeId);
        if (candidate) {
          entryStore.put({ ...candidate, deletedAt: tombstoneAt, updatedAt: tombstoneAt });
        }
      });
      allLinks
        .filter(link => (removeIds.has(link.entryId) || removeIds.has(link.sentenceId)) && !link.deletedAt)
        .forEach(link => linkStore.put({ ...link, deletedAt: tombstoneAt, updatedAt: tombstoneAt }));
      if (linkedItemsToRemove.length) {
        const itemStore = transaction.objectStore("items");
        linkedItemsToRemove.forEach(item => {
          itemStore.put({ ...item, deletedAt: tombstoneAt, updatedAt: tombstoneAt });
        });
      }
    });

    return getState(studyDate || entry.studyDate);
  }

  // Undo for deleteDailyEntry: clears deletedAt on the entry, its cascaded
  // children, links and any linked registered items only where they share the
  // exact tombstone timestamp written by that delete, bumping updatedAt so the
  // restore wins a sync merge.
  async function restoreDailyEntry(id, studyDate = todayKey()) {
    const entryId = typeof id === "string" ? id : "";
    const entry = entryId ? await getValue("dailyEntries", entryId) : null;
    if (!entry || !entry.deletedAt) {
      return getState(studyDate);
    }
    const tombstoneAt = entry.deletedAt;
    const [allEntries, allLinks, allItems] = await Promise.all([
      getAll("dailyEntries"),
      getAll("dailyEntryLinks"),
      getAll("items")
    ]);
    const restoreIds = new Set([entryId]);
    if (entry.kind === "sentence") {
      allEntries
        .filter(candidate => candidate.parentId === entryId && candidate.deletedAt === tombstoneAt)
        .forEach(candidate => restoreIds.add(candidate.id));
    }
    const itemsToRestore = allItems.filter(item => item.deletedAt === tombstoneAt);

    const restoredAt = now();
    const txStores = itemsToRestore.length
      ? ["dailyEntries", "dailyEntryLinks", "items"]
      : ["dailyEntries", "dailyEntryLinks"];
    await runTransaction(txStores, "readwrite", transaction => {
      const entryStore = transaction.objectStore("dailyEntries");
      const linkStore = transaction.objectStore("dailyEntryLinks");
      restoreIds.forEach(restoreId => {
        const candidate = allEntries.find(item => item.id === restoreId);
        if (candidate && candidate.deletedAt === tombstoneAt) {
          entryStore.put({ ...candidate, deletedAt: null, updatedAt: restoredAt });
        }
      });
      allLinks
        .filter(link => (restoreIds.has(link.entryId) || restoreIds.has(link.sentenceId)) && link.deletedAt === tombstoneAt)
        .forEach(link => linkStore.put({ ...link, deletedAt: null, updatedAt: restoredAt }));
      if (itemsToRestore.length) {
        const itemStore = transaction.objectStore("items");
        itemsToRestore.forEach(item => {
          itemStore.put({ ...item, deletedAt: null, updatedAt: restoredAt });
        });
      }
    });
    if (itemsToRestore.length) {
      markDuePromotionDirty();
    }

    return getState(studyDate || entry.studyDate);
  }

  // ONE TRANSACTION PER ENTRY, on purpose: a failure in
  // one entry must not abort the others. The catch used to sit inside a single
  // runTransaction callback spanning the whole batch, where it could only ever
  // see a synchronous throw: an IndexedDB request fails asynchronously, so a
  // failed put aborted the transaction, rejected runTransaction's promise and
  // rejected this function - leaving `errors` empty and the caller with nothing
  // to show. IndexedDB gives no way to continue past a failed request inside
  // the same transaction (an unhandled request error aborts it), so "report the
  // failure AND keep going" requires a transaction boundary per entry. That is
  // so a mid-batch failure leaves the entries before it committed and the
  // entries after it still processed - atomic per entry, not per batch.
  async function registerDailyEntries(ids = [], studyDate = todayKey()) {
    const entries = await getAllActive("dailyEntries");
    const links = await getAllActive("dailyEntryLinks");
    const items = await getAllActive("items");
    const registered = [];
    const duplicates = [];
    const linked = [];
    const errors = [];
    // kind::title of everything already collected. Seeded from the snapshot
    // read above and extended as rows are written, because an IDB write is
    // not readable again inside the same transaction: without it a batch that
    // derives the same 한자 twice (two words sharing a character, or a word
    // whose 한자 is also being registered) would insert it twice.
    const existingKeys = new Set(items.map(item => `${item.kind}::${item.title}`));
    const entryIndexes = buildDailyEntryIndexes(entries, links);

    for (const id of ids) {
      // Matched against the in-memory snapshot rather than a store.get(id):
      // a non-string id (a dropped/garbled IPC argument) is not a valid IDB
      // key and would throw DataError instead of reporting anything.
      const entry = typeof id === "string" ? entryIndexes.entriesById.get(id) : undefined;
      if (!entry) {
        // An unknown id is an error, not a duplicate.
        errors.push(missingDailyEntryMessage);
        continue;
      }

      const pending = [];
      const claimedKeys = [];
      let duplicateCount = 0;
      itemsFromDailyEntry(entry, parentSentenceTitleIndexed(entry, entryIndexes)).forEach(candidate => {
        if (!candidate.title) {
          return;
        }
        const key = `${candidate.kind}::${candidate.title}`;
        if (existingKeys.has(key)) {
          duplicates.push(`${kindLabel(candidate.kind)}: ${candidate.title}`);
          duplicateCount += 1;
          return;
        }
        existingKeys.add(key);
        claimedKeys.push(key);
        pending.push(candidate);
      });

      // Nothing to write and nothing to report: leave `registered` alone
      // (the flag is only stamped when something happened).
      if (!pending.length && !duplicateCount) {
        continue;
      }

      try {
        await runTransaction(["dailyEntries", "items"], "readwrite", transaction => {
          const itemStore = transaction.objectStore("items");
          pending.forEach(candidate => itemStore.put(candidate));
          transaction.objectStore("dailyEntries").put({ ...entry, registered: true, updatedAt: now() });
        });
        pending.forEach(candidate => registered.push(`${kindLabel(candidate.kind)}: ${candidate.title}`));
      } catch (error) {
        errors.push(error?.message || String(error));
        // The transaction rolled back, so nothing was collected after all: give
        // the titles back so a later entry in the same batch can still claim
        // them, and report nothing as registered.
        claimedKeys.forEach(key => existingKeys.delete(key));
      }
    }

    return {
      state: await getState(studyDate),
      result: { registered, duplicates, linked, errors }
    };
  }

  async function addTask(task = {}) {
    const payload = normalizeTask({ ...task, id: task.id || createId() });
    await putValue("tasks", payload);
    return getState(task.studyDate);
  }

  async function updateTask(id, patch = {}, studyDate = todayKey()) {
    const taskId = typeof id === "string" ? id : "";
    const task = taskId ? await getValue("tasks", taskId) : null;
    if (task && !task.deletedAt && patch && typeof patch === "object") {
      const nextTitle = patch.title !== undefined ? text(patch.title) || task.title : task.title;
      const nextTag = patch.tag !== undefined ? text(patch.tag) || "일반" : task.tag;
      const nextNote = patch.note !== undefined ? text(patch.note) : task.note;
      const nextDone = patch.done !== undefined ? Boolean(patch.done) : task.done;
      await putValue("tasks", {
        ...task,
        title: nextTitle,
        tag: nextTag,
        note: nextNote,
        done: nextDone,
        updatedAt: now()
      });
    }
    return getState(studyDate);
  }

  async function updateTaskDone(id, done, studyDate = todayKey()) {
    const task = await getValue("tasks", id);
    if (task) {
      await putValue("tasks", { ...task, done: Boolean(done), updatedAt: now() });
    }
    return getState(studyDate);
  }

  async function deleteTask(id, studyDate = todayKey()) {
    const taskId = typeof id === "string" ? id : "";
    const task = taskId ? await getValue("tasks", taskId) : null;
    if (task && !task.deletedAt) {
      const tombstoneAt = now();
      await putValue("tasks", { ...task, deletedAt: tombstoneAt, updatedAt: tombstoneAt });
    }
    return getState(studyDate);
  }

  function restoreTask(id, studyDate = todayKey()) {
    return restoreRecord("tasks", id, studyDate);
  }

  async function upsertItem(item = {}) {
    const existing = item.id ? await getValue("items", item.id) : null;
    const merged = {
      ...existing,
      ...item,
      id: item.id || createId()
    };
    // An explicit review change away from a scheduled interval (e.g. resetting
    // to "오늘" or "대기") clears any carried reviewStep unless the caller also
    // supplied reviewStep. Unrelated partial edits keep existing.reviewStep.
    if (existing && item.review !== undefined && item.reviewStep === undefined) {
      const nextReview = normalizeReview(item.review);
      if (nextReview !== existing.review && !reviewIntervals[nextReview]) {
        merged.reviewStep = "";
      }
    }
    const payload = normalizeItem(merged);
    await putValue("items", payload);
    markDuePromotionDirtyIfDue(payload);
    return getState(item.studyDate);
  }

  async function deleteItem(id, studyDate = todayKey()) {
    const item = await getValue("items", id);
    if (item && !item.deletedAt) {
      const tombstoneAt = now();
      await putValue("items", { ...item, deletedAt: tombstoneAt, updatedAt: tombstoneAt });
    }
    return getState(studyDate);
  }

  async function restoreRecord(storeName, id, studyDate = todayKey()) {
    const recordId = typeof id === "string" ? id : "";
    const record = recordId ? await getValue(storeName, recordId) : null;
    if (record && record.deletedAt) {
      await putValue(storeName, { ...record, deletedAt: null, updatedAt: now() });
    }
    return getState(studyDate);
  }

  function restoreItem(id, studyDate = todayKey()) {
    markDuePromotionDirty();
    return restoreRecord("items", id, studyDate);
  }

  // The caller may choose the id of a new note (the UI opens the note it just
  // saved, so it has to know the id up front). An existing row is merged into,
  // and updatedAt is always re-stamped so the newest edit wins a sync merge.
  async function upsertNote(note = {}, studyDate = todayKey()) {
    const id = text(note.id) || createId();
    const existing = await getValue("notes", id);
    const stamp = now();
    const payload = normalizeNote({
      ...existing,
      ...note,
      id,
      deletedAt: null,
      updatedAt: stamp
    });
    // editedAt is what the list shows and sorts by: it only moves when the
    // text or the links change, so pinning a note does not make it look
    // freshly edited. updatedAt always moves - it is the sync merge clock.
    const previous = existing && !existing.deletedAt ? normalizeNote(existing) : null;
    const contentChanged = !previous || ["title", "body", "links", "excludedLinks"]
      .some(field => JSON.stringify(payload[field]) !== JSON.stringify(previous[field]));
    payload.editedAt = contentChanged ? stamp : previous.editedAt;
    await putValue("notes", payload);
    return getState(studyDate);
  }

  async function deleteNote(id, studyDate = todayKey()) {
    const noteId = text(id);
    const note = noteId ? await getValue("notes", noteId) : null;
    if (note && !note.deletedAt) {
      const tombstoneAt = now();
      await putValue("notes", { ...note, deletedAt: tombstoneAt, updatedAt: tombstoneAt });
    }
    return getState(studyDate);
  }

  function restoreNote(id, studyDate = todayKey()) {
    return restoreRecord("notes", id, studyDate);
  }

  async function updateItemReview(id, review, studyDate = todayKey()) {
    const item = await getValue("items", id);
    if (item) {
      const nextReview = normalizeReview(review);
      await putValue("items", {
        ...item,
        review: nextReview,
        // Due dates are scheduled from today, not from the browsed studyDate
        // (otherwise reviewing while viewing a past
        // date yields an already-past due date that promoteDueReviews
        // immediately flips back to "오늘").
        reviewDueDate: reviewDueDateFor(nextReview),
        // Manual reset or quiz miss ("오늘"/"대기") resets the carried SRS step;
        // picking a scheduled interval stamps that interval as the active step.
        reviewStep: reviewIntervals[nextReview] ? nextReview : "",
        updatedAt: now()
      });
    }
    return getState(studyDate);
  }

  async function completeReview(targets = [], studyDate = todayKey()) {
    const normalized = normalizeReviewCompletionTargets(targets);
    if (!normalized.length) {
      return getState(studyDate);
    }
    const items = await getAllActive("items");
    const reviewedAt = now();
    await runTransaction(["items"], "readwrite", transaction => {
      const store = transaction.objectStore("items");
      normalized.forEach(target => {
        const item = items.find(candidate => candidate.id === target.id && candidate.kind !== "source");
        if (item) {
          store.put({
            ...item,
            review: target.review,
            // Scheduled from today, not the browsed studyDate (see updateItemReview).
            reviewDueDate: reviewDueDateFor(target.review),
            reviewStep: reviewIntervals[target.review] ? target.review : "",
            lastReviewedAt: reviewedAt,
            updatedAt: reviewedAt
          });
        }
      });
    });
    return getState(studyDate);
  }

  // Undo for completeReview/updateItemReview: puts back exactly the review
  // fields a completion writes (review, reviewDueDate, reviewStep,
  // lastReviewedAt) on top of the CURRENT record, so unrelated edits made in
  // between are kept. updatedAt is bumped rather than restored so the undo
  // still wins a last-write-wins sync merge against the completion it reverts.
  async function restoreItemReview(id, snapshot = {}, studyDate = todayKey()) {
    const item = await getValue("items", id);
    if (item && !item.deletedAt && item.kind !== "source" && snapshot && typeof snapshot === "object") {
      const restoredReview = normalizeReview(snapshot.review || "대기");
      const restoredStep = snapshot.reviewStep !== undefined
        ? (reviewIntervals[restoredReview] ? restoredReview : restoredReview === "오늘" ? normalizeReviewStep(snapshot.reviewStep) : "")
        : (reviewIntervals[restoredReview] ? restoredReview : "");
      const restoredPayload = {
        ...item,
        review: restoredReview,
        reviewDueDate: normalizeOptionalDate(snapshot.reviewDueDate),
        reviewStep: restoredStep,
        lastReviewedAt: text(snapshot.lastReviewedAt),
        updatedAt: now()
      };
      await putValue("items", restoredPayload);
      markDuePromotionDirtyIfDue(restoredPayload);
    }
    return getState(studyDate);
  }

  async function submitWordQuizAnswer(payload = {}) {
    const rawKind = text(payload.quizKind);
    const quizKind = ["word", "kanji", "grammar", "expression"].includes(rawKind) ? rawKind : "word";
    const item = await getValue("items", text(payload.itemId));
    if (!item || item.deletedAt || item.kind !== quizKind) {
      return { state: await getState(payload.studyDate), result: { correct: false, missing: true } };
    }

    const rawAnswerType = text(payload.answerType);
    const answerType = ["title", "reading", "meaning"].includes(rawAnswerType) ? rawAnswerType : "meaning";
    const correctAnswer = answerType === "title"
      ? item.title
      : answerType === "reading"
        ? item.reading
        : item.meaning;
    const correct = text(payload.selectedAnswer ?? payload.selectedMeaning) === text(correctAnswer);
    const nextReview = normalizeReview(payload.correctReview || payload.reviewAfterCorrect);
    const answeredAt = now();
    const nextItem = {
      ...item,
      quizCorrectCount: Number(item.quizCorrectCount || 0) + (correct ? 1 : 0),
      // quizWrongCount / quizCorrectStreak / lastQuizWrongAt: one write with
      // the counters (core's recordQuizStat is the single definition).
      ...recordQuizStat(item, correct, answeredAt),
      lastQuizzedAt: answeredAt,
      updatedAt: answeredAt
    };

    let reviewUpdated = false;
    if (correct && payload.updateReviewOnCorrect && nextReview) {
      nextItem.review = nextReview;
      // Scheduled from today, not the browsed payload.studyDate (see updateItemReview).
      nextItem.reviewDueDate = reviewDueDateFor(nextReview);
      nextItem.reviewStep = reviewIntervals[nextReview] ? nextReview : "";
      nextItem.lastReviewedAt = nextItem.updatedAt;
      reviewUpdated = true;
    }

    await putValue("items", nextItem);
    return {
      state: await getState(payload.studyDate),
      result: {
        correct,
        correctAnswer,
        correctMeaning: item.meaning,
        reviewUpdated,
        nextReview: reviewUpdated ? nextReview : "",
        nextReviewDueDate: reviewUpdated ? nextItem.reviewDueDate : ""
      }
    };
  }

  // Records one quiz answer for an item that submitWordQuizAnswer does not
  // cover (sentence quizzes: the question is a daily entry, the item is the
  // registered sentence). Same stat fields as submitWordQuizAnswer; the review
  // schedule is untouched. Unknown/deleted/source ids are ignored.
  async function recordQuizItemStat(payload = {}) {
    const item = await getValue("items", text(payload.itemId));
    if (item && !item.deletedAt && item.kind !== "source") {
      const answeredAt = now();
      const correct = Boolean(payload.correct);
      await putValue("items", {
        ...item,
        quizCorrectCount: Number(item.quizCorrectCount || 0) + (correct ? 1 : 0),
        ...recordQuizStat(item, correct, answeredAt),
        lastQuizzedAt: answeredAt,
        updatedAt: answeredAt
      });
    }
    return getState(payload.studyDate);
  }

  async function clearAllData() {
    await runTransaction(stores, "readwrite", transaction => {
      stores.forEach(name => transaction.objectStore(name).clear());
      transaction.objectStore("meta").put({ key: "initialized", value: true });
    });
    markDuePromotionDirty();
    return getState();
  }

  async function resetSampleData() {
    const seed = sampleState();
    // seedDatabase() clears every store (and re-stamps the "initialized" meta
    // flag) inside the same transaction before it writes the seed.
    await seedDatabase(seed);
    // The seed's own date, not today: identical for the shared sample (which
    // is built around today) and correct for an injected seed that is not.
    return getState(normalizeDate(seed.selectedDate));
  }

  async function exportData() {
    const data = {
      selectedDate: todayKey(),
      studyDays: pruneStaleTombstones(await getAll("studyDays")),
      dailyEntries: pruneStaleTombstones(await getAll("dailyEntries")),
      dailyEntryLinks: pruneStaleTombstones(await getAll("dailyEntryLinks")),
      tasks: pruneStaleTombstones(await getAll("tasks")),
      items: pruneStaleTombstones(await getAll("items")),
      notes: pruneStaleTombstones(await getAll("notes"))
    };
    return { data };
  }

  async function importCsvExports(importData = null, studyDate = todayKey()) {
    if (typeof importData === "string") {
      return getState(importData);
    }

    const rows = normalizeCsvImportRows(importData);
    if (!rows.length) {
      return getState(studyDate);
    }

    await runTransaction(["items"], "readwrite", transaction => {
      const itemStore = transaction.objectStore("items");
      rows.forEach(row => {
        const normalized = normalizeItem({ ...row, id: row.id || createId() });
        markDuePromotionDirtyIfDue(normalized);
        itemStore.put(normalized);
      });
    });
    return getState(studyDate);
  }

  async function importFullBackup(backup = null) {
    if (!backup || typeof backup !== "object") {
      return getState();
    }

    const source = backup.data && typeof backup.data === "object" ? backup.data : backup;
    const selectedDate = normalizeDate(source.selectedDate || backup.selectedDate);
    await seedDatabase(source);
    return getState(selectedDate);
  }

  // Merges "remote" into the CURRENT local rows inside a single readwrite
  // transaction, so a write that lands while the caller was pulling is part of
  // "local" (or commits after us and triggers a follow-up sync). Nothing may be
  // awaited between the reads and the writes or the transaction auto-commits.
  async function applyRemoteSnapshot(remote, merge) {
    if (!remote || typeof remote !== "object") {
      return { state: await getState(), data: (await exportData()).data };
    }

    const db = await getDb();
    const dataStores = ["studyDays", "dailyEntries", "dailyEntryLinks", "tasks", "items", "notes"];
    const data = await new Promise((resolve, reject) => {
      const transaction = db.transaction(stores, "readwrite");
      const rows = {};
      let merged = null;
      let failure = null;
      const fail = error => {
        failure = error;
        try {
          transaction.abort();
        } catch {
          // Already finished or aborting.
        }
        reject(error);
      };
      transaction.oncomplete = () => resolve(merged);
      transaction.onerror = () => reject(failure || transaction.error);
      transaction.onabort = () => reject(failure || transaction.error);

      let pending = dataStores.length;
      dataStores.forEach(name => {
        const request = transaction.objectStore(name).getAll();
        request.onsuccess = () => {
          rows[name] = request.result;
          pending -= 1;
          if (pending > 0) {
            return;
          }
          try {
            const local = {
              selectedDate: todayKey(),
              studyDays: pruneStaleTombstones(rows.studyDays),
              dailyEntries: pruneStaleTombstones(rows.dailyEntries),
              dailyEntryLinks: pruneStaleTombstones(rows.dailyEntryLinks),
              tasks: pruneStaleTombstones(rows.tasks),
              items: pruneStaleTombstones(rows.items),
              notes: pruneStaleTombstones(rows.notes)
            };
            const result = merge(local, remote);
            if (result && typeof result.then === "function") {
              throw new TypeError("applyRemoteSnapshot merge must be synchronous.");
            }
            if (!result || !result.data || typeof result.data !== "object") {
              throw new TypeError("applyRemoteSnapshot merge must return { data }.");
            }
            merged = result.data;
            writeNormalizedSeed(transaction, normalizeSeedState(merged));
          } catch (error) {
            fail(error);
          }
        };
      });
    });

    markDuePromotionDirty();
    return { state: await getState(normalizeDate(data.selectedDate)), data };
  }

  async function seedDatabase(seed) {
    const normalized = normalizeSeedState(seed);
    await runTransaction(stores, "readwrite", transaction => writeNormalizedSeed(transaction, normalized));
    markDuePromotionDirty();
  }

  // Closes the IDBDatabase (so deleteDatabase / tab teardown is not blocked) and
  // forgets it; a later call lazily reopens. Idempotent.
  async function close() {
    const pending = dbPromise;
    dbPromise = null;
    lastPromotedDate = "";
    duePromotionDirty = true;
    if (pending) {
      try {
        (await pending).close();
      } catch {
        // The open itself failed; there is no handle to release.
      }
    }
  }

  function getDb() {
    if (!dbPromise) {
      dbPromise = openDatabase(dbName);
    }
    return dbPromise;
  }

  async function getAll(storeName) {
    const db = await getDb();
    return requestToPromise(db.transaction(storeName, "readonly").objectStore(storeName).getAll());
  }

  async function getAllActive(storeName) {
    return (await getAll(storeName)).filter(record => !record.deletedAt);
  }

  async function getValue(storeName, key) {
    const db = await getDb();
    return requestToPromise(db.transaction(storeName, "readonly").objectStore(storeName).get(key));
  }

  async function putValue(storeName, value) {
    await runTransaction([storeName], "readwrite", transaction => {
      transaction.objectStore(storeName).put(value);
    });
  }

  async function runTransaction(storeNames, mode, callback) {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeNames, mode);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      try {
        callback(transaction);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  }

  async function promoteDueReviews(today = todayKey()) {
    const dueItems = (await getAllActive("items")).filter(item =>
      item.reviewDueDate && item.reviewDueDate <= today && item.kind !== "source"
    );
    if (!dueItems.length) {
      return;
    }
    await runTransaction(["items"], "readwrite", transaction => {
      const store = transaction.objectStore("items");
      dueItems.forEach(item => {
        // Remember which scheduled interval brought this item due so a correct
        // quiz answer climbs to the next rung instead of restarting at "내일".
        const previousStep = reviewIntervals[item.review]
          ? item.review
          : normalizeReviewStep(item.reviewStep);
        store.put({
          ...item,
          review: "오늘",
          reviewDueDate: "",
          reviewStep: previousStep,
          updatedAt: now()
        });
      });
    });
  }

  const storage = {
    initDatabase,
    getState,
    saveStudyLog,
    addDailyEntry,
    updateDailyEntry,
    deleteDailyEntry,
    restoreDailyEntry,
    registerDailyEntries,
    addTask,
    updateTask,
    updateTaskDone,
    deleteTask,
    restoreTask,
    upsertItem,
    deleteItem,
    restoreItem,
    upsertNote,
    deleteNote,
    restoreNote,
    updateItemReview,
    completeReview,
    restoreItemReview,
    submitWordQuizAnswer,
    recordQuizItemStat,
    resetSampleData,
    clearAllData,
    exportData,
    importCsvExports,
    importFullBackup,
    applyRemoteSnapshot,
    close
  };
  return storage;
}

function writeNormalizedSeed(transaction, normalized) {
  stores.forEach(name => transaction.objectStore(name).clear());
  const metaStore = transaction.objectStore("meta");
  metaStore.put({ key: "initialized", value: true });
  normalized.studyDays.forEach(day => transaction.objectStore("studyDays").put(day));
  normalized.dailyEntries.forEach(entry => transaction.objectStore("dailyEntries").put(entry));
  normalized.dailyEntryLinks.forEach(link => transaction.objectStore("dailyEntryLinks").put(link));
  normalized.tasks.forEach(task => transaction.objectStore("tasks").put(task));
  normalized.items.forEach(item => transaction.objectStore("items").put(item));
  normalized.notes.forEach(note => transaction.objectStore("notes").put(note));
}

function openDatabase(dbName) {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error("IndexedDB is not available in this browser."));
  }
  return openDatabaseWithVersion(dbName, databaseVersion, true);
}

function openDatabaseWithVersion(dbName, version, allowRepair) {
  return new Promise((resolve, reject) => {
    const request = version
      ? globalThis.indexedDB.open(dbName, version)
      : globalThis.indexedDB.open(dbName);
    request.onupgradeneeded = () => {
      const db = request.result;
      const transaction = request.transaction;
      ensureDatabaseSchema(db, transaction);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      const missingStores = missingObjectStores(db);
      if (missingStores.length) {
        if (allowRepair) {
          const repairVersion = db.version + 1;
          db.close();
          openDatabaseWithVersion(dbName, repairVersion, false).then(resolve, reject);
          return;
        }
        db.close();
        reject(new Error(`IndexedDB schema is incomplete. Missing object stores: ${missingStores.join(", ")}`));
        return;
      }
      resolve(db);
    };
    request.onerror = () => {
      if (allowRepair && version && request.error?.name === "VersionError") {
        openDatabaseWithVersion(dbName, undefined, true).then(resolve, reject);
        return;
      }
      reject(request.error);
    };
    request.onblocked = () => reject(new Error("IndexedDB upgrade is blocked by another open tab."));
  });
}

function ensureDatabaseSchema(db, transaction) {
  storeDefinitions.forEach(definition => {
    const store = createStore(db, transaction, definition.name, definition.options);
    definition.indexes.forEach(index => createIndex(store, index.name, index.keyPath));
  });
}

function missingObjectStores(db) {
  return stores.filter(name => !db.objectStoreNames.contains(name));
}

function createStore(db, transaction, name, options) {
  if (db.objectStoreNames.contains(name)) {
    return transaction.objectStore(name);
  }
  return db.createObjectStore(name, options);
}

function createIndex(store, name, keyPath) {
  if (store && !store.indexNames.contains(name)) {
    store.createIndex(name, keyPath, { unique: false });
  }
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function normalizeSeedState(seed = {}) {
  const selectedDate = normalizeDate(seed.selectedDate);
  const dailyEntries = (seed.allDailyEntries || seed.dailyEntries || []).map(normalizeDailyEntry);
  const importedLinks = Array.isArray(seed.dailyEntryLinks)
    ? seed.dailyEntryLinks.map(normalizeDailyEntryLink).filter(link => link.entryId && link.sentenceId)
    : [];
  const dailyEntryLinks = importedLinks.length
    ? importedLinks
    : dailyEntries
      .flatMap(entry => (entry.sourceSentences || []).map(sentence => linkPayload(entry.id, sentence.id)))
      .filter(link => link.entryId && link.sentenceId);
  const studyDays = normalizeStudyDays(seed.studyDays || [], dailyEntries, seed.studyLog, selectedDate);
  return {
    studyDays,
    dailyEntries,
    dailyEntryLinks,
    tasks: (seed.tasks || []).map(normalizeTask),
    items: (seed.items || []).map(normalizeItem),
    notes: (Array.isArray(seed.notes) ? seed.notes : []).map(normalizeNote)
  };
}

function normalizeCsvImportRows(importData) {
  if (!importData || typeof importData !== "object") {
    return [];
  }

  const source = importData.data && typeof importData.data === "object" ? importData.data : importData;
  if (Array.isArray(source.items)) {
    return source.items;
  }

  const kindAliases = {
    source: ["source", "sources"],
    word: ["word", "words"],
    grammar: ["grammar", "grammars"],
    expression: ["expression", "expressions"],
    kanji: ["kanji", "kanjis"]
  };

  return Object.entries(kindAliases).flatMap(([kind, aliases]) =>
    aliases.flatMap(alias => Array.isArray(source[alias])
      ? source[alias].map(row => ({ ...row, kind: row.kind || kind }))
      : [])
  );
}

function normalizeDailyEntryLink(link = {}) {
  const entryId = text(link.entryId || link.entry_id);
  const sentenceId = text(link.sentenceId || link.sentence_id);
  return {
    id: text(link.id || `${entryId}::${sentenceId}`),
    entryId,
    sentenceId,
    createdAt: text(link.createdAt || link.created_at || now()),
    updatedAt: text(link.updatedAt || link.updated_at || link.createdAt || link.created_at || now()),
    deletedAt: normalizeDeletedAt(link.deletedAt || link.deleted_at)
  };
}

function normalizeStudyDays(studyDays, dailyEntries, studyLog = {}, selectedDate) {
  const days = new Map(studyDays.map(day => [normalizeDate(day.studyDate), normalizeStudyDay(day)]));
  dailyEntries.forEach(entry => {
    if (!days.has(entry.studyDate)) {
      days.set(entry.studyDate, ensureStudyDayPayload(entry.studyDate));
    }
  });
  const selected = days.get(selectedDate) || ensureStudyDayPayload(selectedDate);
  days.set(selectedDate, {
    ...selected,
    minutes: toNumber(studyLog.minutes ?? selected.minutes),
    summary: text(studyLog.summary ?? selected.summary),
    note: text(studyLog.note ?? selected.note),
    updatedAt: now()
  });
  return [...days.values()];
}

function normalizeStudyDay(day = {}) {
  return {
    studyDate: normalizeDate(day.studyDate),
    minutes: toNumber(day.minutes),
    summary: text(day.summary),
    note: text(day.note),
    createdAt: text(day.createdAt || now()),
    updatedAt: text(day.updatedAt || now()),
    deletedAt: normalizeDeletedAt(day.deletedAt)
  };
}

function ensureStudyDayPayload(studyDate) {
  return {
    studyDate,
    minutes: 0,
    summary: "",
    note: "",
    createdAt: now(),
    updatedAt: now(),
    deletedAt: null
  };
}

function studyLogForDate(studyDays, selectedDate) {
  const day = studyDays.find(candidate => candidate.studyDate === selectedDate) || ensureStudyDayPayload(selectedDate);
  return {
    minutes: toNumber(day.minutes),
    summary: text(day.summary),
    note: text(day.note),
    totalMinutes: studyDays.reduce((sum, candidate) => sum + toNumber(candidate.minutes), 0)
  };
}

function putDailyCandidatesBatch(transaction, studyDate, sentenceEntries) {
  const batches = sentenceEntries
    .map(({ sentence, candidates }) => ({
      sentence,
      pending: (candidates || [])
        .filter(([, item]) => item.title)
        .map(([kind, item]) => dailyCandidatePayload(sentence, kind, item))
    }))
    .filter(batch => batch.pending.length > 0);
  if (!batches.length) {
    return;
  }

  const entryStore = transaction.objectStore("dailyEntries");
  const linkStore = transaction.objectStore("dailyEntryLinks");
  // One read seeds the whole multi-sentence batch so shared candidates across
  // sentences added together merge cleanly and link to every source sentence.
  const request = entryStore.index("studyDate").getAll(studyDate);
  request.onsuccess = () => {
    const existingByKey = new Map();
    request.result
      .filter(entry => !entry.deletedAt)
      .sort(compareDailyCandidatePriority)
      .forEach(entry => {
        const key = dailyCandidateKey(entry);
        if (!existingByKey.has(key)) {
          existingByKey.set(key, entry);
        }
      });

    batches.forEach(({ sentence, pending }) => {
      pending.forEach(candidate => {
        const key = dailyCandidateKey(candidate);
        const existing = existingByKey.get(key);
        const entry = existing ? mergeDailyCandidate(existing, candidate) : candidate;
        entryStore.put(entry);
        linkStore.put(linkPayload(entry.id, sentence.id));
        existingByKey.set(key, entry);
      });
    });
  };
}

function dailyCandidatePayload(sentence, kind, item) {
  return normalizeDailyEntry({
    id: createId(),
    studyDate: sentence.studyDate,
    parentId: sentence.id,
    kind,
    title: item.title,
    reading: item.reading,
    meaning: item.meaning,
    // The shared parser returns structured items, not the source bullet line,
    // so regenerate the candidate's raw text from the item.
    rawText: itemToRawText(item),
    parsed: { ...item, kind },
    registered: false,
    sourceSentences: [{ id: sentence.id, title: sentence.title, studyDate: sentence.studyDate }]
  });
}

function dailyCandidateKey(entry) {
  return [
    normalizeDate(entry.studyDate),
    normalizeDailyKind(entry.kind),
    text(entry.title).trim().normalize("NFC")
  ].join("::");
}

function compareDailyCandidatePriority(left, right) {
  const parentPriority = Number(!text(left.parentId)) - Number(!text(right.parentId));
  if (parentPriority) {
    return parentPriority;
  }
  return text(left.createdAt).localeCompare(text(right.createdAt))
    || text(left.id).localeCompare(text(right.id));
}

function mergeDailyCandidate(existing, candidate) {
  const existingParsed = existing.parsed && typeof existing.parsed === "object" ? existing.parsed : {};
  const candidateParsed = candidate.parsed && typeof candidate.parsed === "object" ? candidate.parsed : {};
  const parsed = { ...candidateParsed, ...existingParsed };
  ["reading", "meaning", "kanji", "part", "script", "note"].forEach(key => {
    if (!text(existingParsed[key]) && text(candidateParsed[key])) {
      parsed[key] = candidateParsed[key];
    }
  });

  return {
    ...candidate,
    ...existing,
    reading: text(existing.reading) || candidate.reading,
    meaning: text(existing.meaning) || candidate.meaning,
    rawText: text(existing.rawText) || candidate.rawText,
    parsed,
    updatedAt: now()
  };
}

// Every collection item a single daily entry registers into: the entry itself
// plus, for a word carrying 한자=..., one 한자 item per character.
//
// A sentence entry registers as a `sentence` item: fixed part 문장 / script 혼합,
// note = the parsed raw text, no `source` (a sentence has no parent sentence to
// name, so it keeps an empty one rather than gaining the "오늘 공부" fallback)
// and no 한자 items
// (withKanjiItems only derives them from a `word`).
//
// The 한자 derivation is withKanjiItems from @nihongo-study/storage-core - the
// same shared helper upsertItem runs.
// Re-registering an entry is a no-op because the duplicate check below already
// covers the derived items.
//
// `source` is the provenance: the title of the
// sentence this entry came from, resolved by parentSentenceTitle below and
// passed in. `level` is deliberately NOT set - this adapter used to stamp "웹"
// on every registered item, encoding the platform in a field the UI presents as
// a free-text 레벨/난이도. The field stays user-editable; nothing invents a
// value for it any more.
function itemsFromDailyEntry(entry, parentTitle) {
  const isSentence = entry.kind === "sentence";
  // A manually typed 단어/문법/표현 entry is parsed with `note` = the whole raw
  // input line; a sentence keeps that on purpose, but for the others it would
  // just repeat the title and meaning, so it is not a note.
  const parsedNote = entry.parsed?.note || "";
  const note = !isSentence && parsedNote.trim() === text(entry.rawText).trim() ? "" : parsedNote;
  const item = {
    kind: entry.kind,
    title: entry.title,
    reading: entry.reading,
    meaning: entry.meaning,
    part: isSentence ? "문장" : entry.parsed?.part,
    script: isSentence ? "혼합" : entry.parsed?.script,
    kanji: isSentence ? "" : entry.parsed?.kanji,
    review: "대기",
    source: isSentence ? "" : parentTitle || "오늘 공부",
    note,
    sourceSentences: entry.sourceSentences || []
  };
  // Derived from the un-normalized shape on purpose: withKanjiItems reads
  // kind/kanji/level/title/reading straight off it, so the 한자 items inherit
  // the word's (now empty) level and get source = the word's own title.
  return withKanjiItems([item]).map(normalizeItem);
}

// Accepts either the canonical exchange shape (structured `parsed` object)
// or a legacy desktop-backup entry that only carries a `parsedJson`/
// `parsed_json` string, so older desktop backup files still import
// without losing the parsed word/grammar/expression breakdown.
function normalizeDailyEntry(entry = {}) {
  const parsed = entry.parsed && typeof entry.parsed === "object"
    ? entry.parsed
    : parseLegacyParsedJson(entry.parsedJson ?? entry.parsed_json);
  return {
    id: text(entry.id || createId()),
    studyDate: normalizeDate(entry.studyDate),
    parentId: text(entry.parentId),
    parentTitle: text(entry.parentTitle),
    kind: normalizeDailyKind(entry.kind),
    title: text(entry.title || parsed.title),
    reading: text(entry.reading || parsed.reading),
    meaning: text(entry.meaning || parsed.meaning),
    rawText: text(entry.rawText),
    parsed,
    registered: Boolean(entry.registered),
    sourceSentences: entry.sourceSentences || [],
    createdAt: text(entry.createdAt || now()),
    updatedAt: text(entry.updatedAt || now()),
    deletedAt: normalizeDeletedAt(entry.deletedAt)
  };
}

function normalizeTask(task = {}) {
  return {
    id: text(task.id || createId()),
    title: text(task.title),
    note: text(task.note),
    tag: text(task.tag),
    done: Boolean(task.done),
    studyDate: normalizeDate(task.studyDate),
    createdAt: text(task.createdAt || now()),
    updatedAt: text(task.updatedAt || now()),
    deletedAt: normalizeDeletedAt(task.deletedAt)
  };
}

function normalizeItem(item = {}) {
  const kind = text(item.kind || "word");
  const review = kind === "source" ? "" : normalizeReview(item.review || "대기");
  const reviewStep = kind === "source"
    ? ""
    : reviewIntervals[review]
      ? review
      : review === "오늘"
        ? normalizeReviewStep(item.reviewStep)
        : "";
  return {
    id: text(item.id || createId()),
    kind,
    title: text(item.title),
    reading: text(item.reading),
    meaning: text(item.meaning),
    level: text(item.level),
    part: text(item.part),
    script: text(item.script),
    review,
    reviewDueDate: item.reviewDueDate === undefined ? reviewDueDateFor(review) : normalizeOptionalDate(item.reviewDueDate),
    reviewStep,
    kanji: text(item.kanji),
    source: text(item.source),
    note: text(item.note),
    quizCorrectCount: toNumber(item.quizCorrectCount),
    quizWrongCount: toNumber(item.quizWrongCount),
    quizCorrectStreak: Math.max(0, Math.trunc(toNumber(item.quizCorrectStreak))),
    lastQuizWrongAt: text(item.lastQuizWrongAt),
    lastQuizzedAt: text(item.lastQuizzedAt),
    lastReviewedAt: text(item.lastReviewedAt),
    createdAt: text(item.createdAt || now()),
    updatedAt: text(item.updatedAt || now()),
    deletedAt: normalizeDeletedAt(item.deletedAt)
  };
}

function normalizeNote(note = {}) {
  return {
    id: text(note.id || createId()),
    title: text(note.title),
    // The body is Markdown source: line breaks and indentation carry meaning,
    // so it is stored as typed rather than trimmed through text().
    body: typeof note.body === "string" ? note.body : "",
    pinned: Boolean(note.pinned),
    // Cards linked by hand, and auto-detected ones the user switched off, as
    // { kind, title } pairs (see noteCardLinks in @nihongo-study/core).
    links: normalizeNoteLinkList(note.links),
    excludedLinks: normalizeNoteLinkList(note.excludedLinks),
    createdAt: text(note.createdAt || now()),
    editedAt: text(note.editedAt || note.updatedAt || now()),
    updatedAt: text(note.updatedAt || now()),
    deletedAt: normalizeDeletedAt(note.deletedAt)
  };
}

function normalizeNoteLinkList(links) {
  const seen = new Set();
  return (Array.isArray(links) ? links : [])
    .map(link => ({ kind: text(link?.kind), title: text(link?.title) }))
    .filter(link => {
      const key = `${link.kind}::${link.title}`;
      if (!link.kind || !link.title || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

function normalizeStudyLog(studyLog = {}) {
  return {
    studyDate: normalizeDate(studyLog.studyDate),
    minutes: toNumber(studyLog.minutes),
    summary: text(studyLog.summary),
    note: text(studyLog.note)
  };
}

function parseLegacyParsedJson(value) {
  if (typeof value !== "string" || !value) {
    return {};
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// Thin wrapper over the shared parser in @nihongo-study/storage-core.
//
// The one extra bit: for word/grammar/expression entries this
// adapter persists 품사/문자/한자 as flat fields on the entry's `parsed` blob
// and reads them back in itemsFromDailyEntry when registering. The canonical
// parser exposes them per-bullet in `parsed.words`, so lift the first inline
// match up (parsed.note is the trimmed raw text `parsed.words` was parsed from, so
// parsed.words[0] and parseWordLines(parsed.note)[0] are the same object).
function parseDailyEntry(kind, rawText) {
  const parsed = parseCanonicalDailyEntry(kind, rawText);
  if (parsed.kind === "sentence") {
    return parsed;
  }
  const [inlineWord] = parsed.words;
  return {
    ...parsed,
    kanji: inlineWord?.kanji || "",
    part: inlineWord?.part || "",
    script: inlineWord?.script || ""
  };
}

// The title of the sentence a word/grammar/expression entry came from - the
// `source` every registered item gets. Resolution order is the one
// the legacy desktop backups used, so imported data produces the
// same string: a stored parentTitle (only legacy desktop imports carry one), else
// the parent entry looked up by parentId, else the first linked sentence.
//
// Returns "" for a manually added standalone entry (the 단어/문법/표현 input has
// no parent sentence at all); the caller supplies the "오늘 공부" fallback.
//
// Known limitation, deliberate for now: this copies the title, so renaming a
// sentence orphans the items registered from it.
// One-pass O(E + L) index over active dailyEntries and dailyEntryLinks so
// getState() and registerDailyEntries() resolve source sentences, parent titles
// and per-day counts in O(1) lookups instead of nested O(I * E * L) scans.
function buildDailyEntryIndexes(allEntries, links) {
  const entriesById = new Map();
  const entriesByKindTitle = new Map();
  const entryCountByDate = new Map();
  allEntries.forEach(entry => {
    entriesById.set(entry.id, entry);
    const kindTitleKey = `${entry.kind}\0${entry.title}`;
    let matches = entriesByKindTitle.get(kindTitleKey);
    if (!matches) {
      matches = [];
      entriesByKindTitle.set(kindTitleKey, matches);
    }
    matches.push(entry);
    entryCountByDate.set(entry.studyDate, (entryCountByDate.get(entry.studyDate) || 0) + 1);
  });

  const linksByEntryId = new Map();
  links.forEach(link => {
    let list = linksByEntryId.get(link.entryId);
    if (!list) {
      list = [];
      linksByEntryId.set(link.entryId, list);
    }
    list.push(link);
  });

  return { entriesById, entriesByKindTitle, entryCountByDate, linksByEntryId };
}

function parentSentenceTitleIndexed(entry, indexes) {
  if (entry.parentTitle) {
    return text(entry.parentTitle);
  }
  if (entry.parentId) {
    const parent = indexes.entriesById.get(entry.parentId);
    if (parent?.title) {
      return text(parent.title);
    }
  }
  const [first] = sourceSentencesForEntryIndexed(entry, indexes);
  return text(first?.title);
}

function sourceSentencesForEntryIndexed(entry, indexes) {
  const entryLinks = indexes.linksByEntryId.get(entry.id);
  const sourceSentences = entryLinks
    ? entryLinks
      .map(link => indexes.entriesById.get(link.sentenceId))
      .filter(Boolean)
      .map(sentence => ({ id: sentence.id, title: sentence.title, studyDate: sentence.studyDate }))
    : [];
  if (!sourceSentences.length && entry.parentId) {
    const parent = indexes.entriesById.get(entry.parentId);
    return parent ? [{ id: parent.id, title: parent.title, studyDate: parent.studyDate }] : [];
  }
  return uniqueSourceSentences(sourceSentences);
}

function sourceSentencesForItemIndexed(item, indexes, sourceSentencesByEntryId) {
  const dailyMatches = indexes.entriesByKindTitle.get(`${item.kind}\0${item.title}`);
  if (!dailyMatches?.length) {
    return [];
  }
  if (dailyMatches.length === 1) {
    return sourceSentencesByEntryId.get(dailyMatches[0].id) || [];
  }
  return uniqueSourceSentences(dailyMatches.flatMap(entry => sourceSentencesByEntryId.get(entry.id) || []));
}

function uniqueSourceSentences(sourceSentences) {
  const seen = new Set();
  return sourceSentences.filter(sentence => {
    const key = `${sentence.studyDate || ""}::${sentence.title || ""}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function linkPayload(entryId, sentenceId) {
  const createdAt = now();
  return {
    id: `${entryId}::${sentenceId}`,
    entryId,
    sentenceId,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null
  };
}

function reviewDueDateFor(review, baseDate = todayKey()) {
  const days = reviewIntervals[review];
  return days ? addDays(normalizeDate(baseDate), days) : "";
}

function sortNewest(left, right) {
  return text(right.createdAt).localeCompare(text(left.createdAt));
}

function sortRecentlyUpdated(left, right) {
  return text(right.updatedAt).localeCompare(text(left.updatedAt));
}

function now() {
  return new Date().toISOString();
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
