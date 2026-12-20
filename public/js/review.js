import { action, focusOn, icon, stateBox } from "./ui.js";
import { facts, safeHttpUrl as safeUrl } from "./dom.js";
import { createTitleTranslations } from "./review-titles.js";

const state = {
  queue: [],
  loading: false,
  progress: null,
  lastSaved: null,
  duplicateTarget: null,
  abstracts: new Map(),
  bookmarks: new Map(),
  bookmarkReviewer: "",
  selectedBookmarks: new Set(),
  colloquialCandidates: [],
  colloquialResponses: new Map(),
  colloquialResponse: null,
  reviewers: [],
  transitioning: false,
};

const elements = Object.fromEntries([
  "admin-nav", "judge", "last-verdict", "current-verdict", "queue-filter", "apply-options", "review-open",
  "token-error", "pw-toggle", "environment", "review-heading", "login-heading", "navi",
  "options-button", "options-dialog", "close-options", "login-panel", "login-form", "admin-token", "login-error",
  "review-app", "review-status", "screening-hint", "reviewer", "reviewer-history", "logout", "export-csv", "show-bookmarks", "bookmark-count", "progress-text",
  "progress-detail", "progress", "candidate", "previous", "skip", "queue-status",
  "revise-last", "include", "exclude", "needs-review", "duplicate",
  "exclude-dialog", "exclude-form", "duplicate-dialog", "duplicate-form", "duplicate-results",
  "duplicate-query", "search-duplicate", "confirm-duplicate", "reason-dialog", "close-reason",
  "reason-form", "reason-text", "toast",
  "abstract-dialog", "abstract-content", "close-abstract",
  "bookmark-dialog", "bookmark-results", "bookmark-summary", "bookmark-export", "bookmark-generate",
  "bookmark-selected-count", "close-bookmarks",
  "colloquial-dialog", "colloquial-dialog-title", "colloquial-sources", "colloquial-form",
  "colloquial-level", "colloquial-generate", "colloquial-status",
  "colloquial-result", "colloquial-items", "colloquial-copy-all", "close-colloquial",
].map((id) => [id, document.getElementById(id)]));

const excludeReasons = {
  not_h2: "分子状水素H₂を扱っていない。",
  non_biomedical: "植物・農業・食品保存など、生物医学研究の対象外。",
  industrial: "産業用水素・燃料電池・水素製造等で対象外。",
  not_report: "研究結果を報告する文献ではない。",
};

const reviewStatusLabels = {
  pending: "未判定",
  include: "採用済み",
  exclude: "対象外",
  duplicate: "重複",
  needs_review: "保留済み",
};

const decisionToastFeedback = {
  include: { message: "「採用」として保存しました", tone: "include" },
  exclude: { message: "「対象外」として保存しました", tone: "exclude" },
  duplicate: { message: "「重複」として保存しました", tone: "duplicate" },
  needs_review: { message: "「保留」として保存しました", tone: "needs-review" },
};

const abstractErrorMessages = {
  translation_disabled: "翻訳APIの設定後に要旨対訳を表示します。",
  pubmed_abstract_missing: "PubMedには要旨が収録されていません。原資料を確認してください。",
  abstract_missing: "利用可能な要旨が収録されていません。原資料を確認してください。",
  abstract_unavailable: "利用可能な要旨が収録されていません。原資料を確認してください。",
  abstract_fetch_failed: "要旨の取得に失敗しました。時間をおいて再試行してください。",
  translation_provider_failed: "要旨は取得できましたが、翻訳に失敗しました。時間をおいて再試行してください。",
};

const colloquialErrorMessages = {
  generation_disabled: "OPENAI_REVIEW_API_KEYの設定後に生成できます。",
  generation_rate_limited: "OpenAI APIの利用上限に達しました。時間をおいて再試行してください。",
  generation_timeout: "生成がタイムアウトしました。時間をおいて再試行してください。",
  generation_refused: "選択した論文の口語訳を作成できませんでした。",
  generation_incomplete: "生成が完了しませんでした。もう一度お試しください。",
  generation_invalid_output: "生成結果の形式を確認できませんでした。もう一度お試しください。",
  generation_provider_failed: "口語訳を作成できませんでした。時間をおいて再試行してください。",
  invalid_selection: "口語訳にする論文を1〜10件選択してください。",
  bookmark_not_found: "この論文は現在のReviewerのブックマークにありません。",
  pubmed_abstract_missing: "PubMedには抄録が収録されていないため生成できません。",
  abstract_missing: "利用可能な抄録が収録されていないため生成できません。",
  abstract_fetch_failed: "抄録を取得できませんでした。時間をおいて再試行してください。",
};

const colloquialLevels = [
  { value: "elementary", label: "小学生" },
  { value: "junior_high", label: "中学生" },
  { value: "high_school", label: "高校生" },
];
const maxColloquialSelection = 10;

async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("content-type", "application/json");
  const response = await fetch(path, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error?.message ?? `Request failed: ${response.status}`);
    error.status = response.status;
    error.code = body.error?.code;
    throw error;
  }
  return body;
}

let toastVisibilityTimer;

function showToast(message, tone = "default") {
  window.clearTimeout(toastVisibilityTimer);
  elements.toast.textContent = message;
  elements.toast.dataset.tone = tone;
  elements.toast.hidden = false;
  toastVisibilityTimer = window.setTimeout(() => { elements.toast.hidden = true; }, 3000);
}

function reviewStatus() {
  return elements["review-status"].querySelector("input:checked").value;
}

function showLogin(message = "") {
  document.body.classList.add("is-login");
  document.title = "ログイン · Candidate Review";
  elements.navi.hidden = elements["admin-nav"].hidden = true;
  elements["review-app"].hidden = true;
  elements["options-button"].hidden = true;
  if (elements["options-dialog"].open) closeDialog(elements["options-dialog"]);
  elements["login-panel"].hidden = false;
  document.getElementById("login-message").textContent = message;
  elements["login-error"].hidden = !message;
  focusOn(elements[message ? "login-error" : "login-heading"], false);
}

function showApp() {
  document.body.classList.remove("is-login");
  document.title = "候補レビュー · Candidate Review";
  elements["admin-nav"].hidden = false;
  elements["login-panel"].hidden = true;
  elements["review-app"].hidden = false;
  elements["options-button"].hidden = false;
  focusOn(elements["review-heading"], false);
}

function text(tag, value, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value;
  return node;
}

new ResizeObserver(() => {
  const fixed = getComputedStyle(elements.judge).position === "fixed";
  document.documentElement.style.setProperty("--judge-h", (fixed ? elements.judge.offsetHeight : 0) + "px");
}).observe(elements.judge);

function updateModalScrollLock() {
  const locked = Boolean(document.querySelector("dialog[open]"));
  document.documentElement.classList.toggle("modal-open", locked);
  document.body.classList.toggle("modal-open", locked);
}

function openDialog(dialog) {
  if (dialog.open) return;
  const active = document.querySelector("dialog[open]");
  if (active) closeDialog(active);
  if (active?.open) return;
  dialog.returnValue = "";
  dialog.showModal();
  updateModalScrollLock();
  const card = dialog.querySelector(".dlg__body, .dialog-card");
  card.scrollTop = 0;
  focusOn(card, false);
}

function closeDialog(dialog, returnValue = "cancel") {
  if (dialog.getAttribute("aria-busy") === "true") return;
  if (dialog.open) dialog.close(returnValue);
  updateModalScrollLock();
}

function requireReviewer() {
  if (reviewerValue()) return true;
  openDialog(elements["options-dialog"]);
  elements.reviewer.focus();
  elements.reviewer.setCustomValidity("先に担当者名を入力してください。");
  elements.reviewer.reportValidity();
  return false;
}

function sourceLink(label, url) {
  const anchor = document.createElement("a");
  anchor.className = "btn-text";
  anchor.append(label, icon("external"));
  anchor.href = url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  return anchor;
}

function currentCandidate() {
  return state.queue[0];
}

const journalMetricNumber = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 3 });

function journalMetricLabel(candidate, missing = "引用指標 未収録") {
  const metric = candidate?.journalMetric;
  if (!Number.isFinite(metric?.value)) return missing;
  const year = Number.isInteger(metric.year) ? `・${metric.year}` : "";
  return `引用指標 ${journalMetricNumber.format(metric.value)}（OpenAlex${year}）`;
}

function journalMetricDescription(candidate) {
  const metric = candidate?.journalMetric;
  if (!Number.isFinite(metric?.value)) return "";
  const year = Number.isInteger(metric.year) ? `（${metric.year}年）` : "";
  return `OpenAlex 2年平均被引用数${year}。Clarivate JIFではありません。`;
}

function reviewerValue() {
  return elements.reviewer.value.trim();
}

function renderReviewerOptions() {
  const options = state.reviewers.map((entry) => {
    const option = document.createElement("option");
    option.value = entry.reviewer;
    option.label = `${entry.reviewCount}件 · 最終 ${entry.lastReviewedAt?.slice(0, 10) ?? "不明"}`;
    return option;
  });
  elements["reviewer-history"].replaceChildren(...options);
}

async function loadReviewers() {
  const result = await api("/api/review/v1/reviewers");
  state.reviewers = result.data;
  renderReviewerOptions();
}

function rememberReviewer(reviewer, reviewedAt) {
  const existing = state.reviewers.find((entry) => entry.reviewer === reviewer);
  state.reviewers = [
    {
      reviewer,
      reviewCount: (existing?.reviewCount ?? 0) + 1,
      lastReviewedAt: reviewedAt,
    },
    ...state.reviewers.filter((entry) => entry.reviewer !== reviewer),
  ].slice(0, 200);
  renderReviewerOptions();
}

function isBookmarked(candidateKey) {
  return state.bookmarkReviewer === reviewerValue() && state.bookmarks.has(candidateKey);
}

function updateBookmarkButton(bookmark) {
  if (!bookmark || !currentCandidate()) return;
  const saved = isBookmarked(currentCandidate().candidateKey);
  bookmark.setAttribute("aria-pressed", String(saved));
  bookmark.replaceChildren(icon(saved ? "bookmark-fill" : "bookmark"), saved ? "保存済み" : "ブックマーク");
}

function updateBookmarkCount() {
  updateBookmarkButton(elements.candidate.querySelector(".bm"));
  const count = state.bookmarkReviewer === reviewerValue() ? state.bookmarks.size : 0;
  elements["bookmark-count"].textContent = String(count);
  elements["bookmark-count"].setAttribute("aria-label", `${count}件`);
  elements["show-bookmarks"].setAttribute("aria-label", `ブックマーク ${count}件`);
}

const decisionButtons = document.querySelectorAll(".decision");

function updateCandidateControls(candidate) {
  const navigationDisabled = state.transitioning || !candidate || state.queue.length < 2;
  elements.previous.disabled = navigationDisabled;
  elements.skip.disabled = navigationDisabled;
  const status = candidate?.reviewStatus;
  for (const button of decisionButtons) {
    const active = button.id.replace("-", "_") === status;
    button.setAttribute("aria-pressed", String(active));
    button.disabled = state.transitioning || !candidate || (active && ["include", "needs_review"].includes(status));
  }
  const editing = status && status !== "pending";
  elements["current-verdict"].textContent = candidate
    ? candidate.candidateKey + (editing ? "・現在「" + reviewStatusLabels[status] + "」" : "") : "";
  const hint = elements["screening-hint"].selectedOptions[0].text;
  elements["queue-filter"].textContent = `対象：${hint}　表示：${reviewStatusLabels[reviewStatus()]}`;
  const last = state.lastSaved;
  elements["revise-last"].hidden = !last;
  elements["revise-last"].disabled = state.transitioning;
  elements["last-verdict"].textContent = last
    ? `直前　${last.candidate.candidateKey} を「${reviewStatusLabels[last.decision]}」` : editing ? "判定済みの候補です。別の判定を選ぶと上書きします。" : "直前の判定はありません";
}

async function transitionCurrentCandidate(updateQueue, loadWhenEmpty = false) {
  await updateQueue();
  if (state.queue.length) renderCandidate();
  else if (loadWhenEmpty) await loadQueue();
  if (!elements["review-app"].hidden && !document.querySelector("dialog[open]")) {
    focusOn(elements.candidate.querySelector("h2") ?? elements.candidate, false);
    window.scrollTo(0, 0);
  }
}

async function moveCandidate(direction) {
  if (state.transitioning || state.queue.length < 2) return;
  state.transitioning = true;
  updateCandidateControls(currentCandidate());
  try {
    await transitionCurrentCandidate(() => {
      if (direction === "previous") state.queue.unshift(state.queue.pop());
      else state.queue.push(state.queue.shift());
    });
  } finally {
    state.transitioning = false;
    updateCandidateControls(currentCandidate());
  }
}

const titles = createTitleTranslations(api, text);

function abstractButton(candidate) {
  return action("要旨対訳を見る", () => openAbstract(candidate), "btn-text abstract-button", "translate");
}

function renderCandidate() {
  const candidate = currentCandidate();
  if (!candidate) {
    const emptyLabel = reviewStatusLabels[reviewStatus()];
    const message = state.loading ? "候補を読み込んでいます…" : `このキューの${emptyLabel}候補はありません。`;
    elements.candidate.replaceChildren(text("p", message));
    elements["queue-status"].textContent = state.loading ? "読込中" : "完了";
    updateCandidateControls(null);
    return;
  }

  const head = text("div", "", "cand-head");
  const bookmark = action("", () => toggleBookmark(candidate), "bm");
  updateBookmarkButton(bookmark);
  const pending = candidate.reviewStatus === "pending";
  head.append(text("span", `候補 ${state.queue.length}件`, "tag"),
    text("span", pending ? "未判定" : "現在の判定：" + reviewStatusLabels[candidate.reviewStatus],
      pending ? "badge badge-wait" : "badge badge-judge"),
    text("span", candidate.candidateKey, "small muted"), bookmark);
  const heading = text("h2", candidate.title, "cand-title en");
  heading.lang = candidate.language || "en";
  const meta = facts([
    ["発行年", candidate.publicationYear && candidate.publicationYear + "年"], ["掲載誌", candidate.journal], ["著者", candidate.authors.join("、")],
    ["PMID", candidate.pmid], ["DOI", candidate.doi], ["PMCID", candidate.pmcid],
    ["引用指標", journalMetricLabel(candidate).replace(/^引用指標 /u, "")],
    ["判定の参考", candidate.screeningReasons.join(" ／ ")],
  ].filter(([, value]) => value), String);
  meta.classList.add("facts-stack");
  meta.title = journalMetricDescription(candidate);
  const links = text("div", "", "actions");
  const original = bookmarkSourceUrl(candidate);
  if (original) {
    const link = sourceLink("原資料を開く（別タブ）", original);
    link.className = "btn btn-secondary btn-sm";
    links.append(link);
  }
  if (candidate.pmid || candidate.pmcid || candidate.doi) {
    const abstract = abstractButton(candidate);
    abstract.className = "btn btn-secondary btn-sm abstract-button";
    links.append(abstract);
  }
  const sources = [
    ["DOI", candidate.doi, "https://doi.org/"],
    ["PubMed", candidate.pmid, "https://pubmed.ncbi.nlm.nih.gov/"],
    ["PMC", candidate.pmcid, "https://pmc.ncbi.nlm.nih.gov/articles/"],
  ];
  for (const [label, id, base] of sources) {
    if (!id) continue;
    const url = base + encodeURIComponent(id) + (label === "DOI" ? "" : "/");
    if (url !== original) links.append(sourceLink(label, url));
  }
  elements.candidate.replaceChildren(head, text("p", "英語原題（原文）", "k-label"), heading,
    titles.render(candidate, "日本語参考訳　DeepL・管理画面のみ"), meta, links);

  elements["queue-status"].textContent = "判定せずに移動できます";
  updateCandidateControls(candidate);
}

function renderProgress() {
  if (!state.progress) return;
  const completed = state.progress.total - state.progress.pending;
  elements.progress.max = Math.max(state.progress.total, 1);
  elements.progress.value = completed;
  elements["progress-text"].replaceChildren(text("b", completed),
    ` / ${state.progress.total}件 判定済み　`, text("span", `残り ${state.progress.pending}件`, "muted"));
  elements["progress-detail"].replaceChildren(...["include", "exclude", "duplicate", "needs_review"].map(key => {
    const item = text("span", reviewStatusLabels[key].replace("済み", "") + " ");
    item.append(text("b", state.progress[key]));
    return item;
  }));
}

async function loadProgress() {
  const hint = elements["screening-hint"].value;
  const result = await api(`/api/review/v1/progress?screeningHint=${encodeURIComponent(hint)}`);
  if (hint !== elements["screening-hint"].value) return;
  state.progress = result.data;
  renderProgress();
}

let queueRequest;
async function loadQueue({ reset = false } = {}) {
  if (state.loading && !reset) return;
  queueRequest?.abort();
  const request = queueRequest = new AbortController();
  state.loading = true;
  if (reset) state.queue = [];
  renderCandidate();
  try {
    const hint = elements["screening-hint"].value;
    const status = reviewStatus();
    const result = await api(`/api/review/v1/queue?screeningHint=${encodeURIComponent(hint)}&reviewStatus=${encodeURIComponent(status)}&limit=20`, { signal: request.signal });
    if (request.signal.aborted) return;
    const existing = new Set(state.queue.map((candidate) => candidate.candidateKey));
    const added = result.data.filter(candidate => !existing.has(candidate.candidateKey));
    state.queue.push(...added);
    titles.load(added);
  } catch (error) {
    if (!request.signal.aborted) throw error;
  } finally {
    if (queueRequest === request) {
      queueRequest = null;
      state.loading = false;
      renderCandidate();
    }
  }
}

function bookmarkSourceUrl(candidate) {
  const direct = safeUrl(candidate.sourceUrl);
  if (direct) return direct;
  if (candidate.doi) return `https://doi.org/${encodeURIComponent(candidate.doi)}`;
  if (candidate.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(candidate.pmid)}/`;
  if (candidate.pmcid) return `https://pmc.ncbi.nlm.nih.gov/articles/${encodeURIComponent(candidate.pmcid)}/`;
  return null;
}

async function showBookmarkedCandidate(candidate) {
  const existing = state.queue.find((item) => item.candidateKey === candidate.candidateKey);
  const viewed = existing ?? { ...candidate };
  state.queue = [viewed, ...state.queue.filter((item) => item.candidateKey !== candidate.candidateKey)];
  await closeDialog(elements["bookmark-dialog"]);
  elements["review-open"].click();
  renderCandidate();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function bookmarkJapaneseTitle(candidate) {
  return candidate.titleJa || candidate.translatedTitle || "";
}

function updateBookmarkSelection() {
  const selectedCount = state.selectedBookmarks.size;
  elements["bookmark-summary"].textContent = `全 ${state.bookmarks.size}件 · 選択中 ${selectedCount}件`;
  elements["bookmark-selected-count"].textContent = String(selectedCount);
  elements["bookmark-selected-count"].setAttribute("aria-label", `${selectedCount}件選択`);
  elements["bookmark-generate"].disabled = selectedCount === 0;
}

function bookmarkItem(candidate) {
  const item = document.createElement("article");
  item.className = "bookmark-item";

  const selection = document.createElement("label");
  selection.className = "bookmark-selection";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = state.selectedBookmarks.has(candidate.candidateKey);
  checkbox.setAttribute("aria-label", `${candidate.title}を口語訳の対象に選択`);
  checkbox.addEventListener("change", () => {
    if (checkbox.checked && state.selectedBookmarks.size >= maxColloquialSelection) {
      checkbox.checked = false;
      showToast(`一度に選択できるのは${maxColloquialSelection}件までです`);
      return;
    }
    if (checkbox.checked) state.selectedBookmarks.add(candidate.candidateKey);
    else state.selectedBookmarks.delete(candidate.candidateKey);
    updateBookmarkSelection();
  });
  const titles = document.createElement("span");
  titles.className = "bookmark-titles";
  const originalTitle = text("strong", candidate.title, "bookmark-title-original");
  originalTitle.lang = candidate.language || "en";
  const translation = bookmarkJapaneseTitle(candidate);
  const japaneseTitle = text(
    "span",
    translation || "日本語訳を準備中です…",
    `bookmark-title-ja${translation ? "" : " is-pending"}`,
  );
  japaneseTitle.lang = "ja";
  titles.append(originalTitle, japaneseTitle);
  selection.append(checkbox, titles);
  item.append(selection);

  const metadata = text(
    "span",
    [
      candidate.publicationYear,
      candidate.journal,
      candidate.journal ? journalMetricLabel(candidate) : null,
      reviewStatusLabels[candidate.reviewStatus] || candidate.reviewStatus,
      candidate.candidateKey,
    ].filter(Boolean).join(" · "),
    "bookmark-item-meta",
  );
  const metricDescription = journalMetricDescription(candidate);
  if (metricDescription) metadata.title = metricDescription;
  item.append(metadata);
  const actions = document.createElement("div");
  actions.className = "bookmark-item-actions";
  const sourceUrl = bookmarkSourceUrl(candidate);
  if (sourceUrl) actions.append(sourceLink("原資料を開く", sourceUrl));
  const show = text("button", "レビュー画面", "btn btn-secondary btn-sm");
  show.type = "button";
  show.addEventListener("click", () => showBookmarkedCandidate(candidate));
  actions.append(show);
  const remove = text("button", "ブックマーク解除", "bookmark-remove");
  remove.type = "button";
  remove.addEventListener("click", () => toggleBookmark(candidate, false));
  actions.append(remove);
  item.append(actions);
  return item;
}

function renderBookmarks() {
  updateBookmarkSelection();
  const candidates = [...state.bookmarks.values()];
  if (!candidates.length) {
    elements["bookmark-results"].replaceChildren(text("p", "この担当者のブックマークはありません。", "abstract-status"));
    return;
  }
  elements["bookmark-results"].replaceChildren(...candidates.map(bookmarkItem));
}

async function loadBookmarks() {
  const reviewer = reviewerValue();
  if (!reviewer) {
    state.bookmarks.clear();
    state.selectedBookmarks.clear();
    state.bookmarkReviewer = "";
    updateBookmarkCount();
    return;
  }
  const result = await api(`/api/review/v1/bookmarks?reviewer=${encodeURIComponent(reviewer)}`);
  if (reviewerValue() !== reviewer) return;
  state.bookmarks = new Map(result.data.map((candidate) => [candidate.candidateKey, candidate]));
  if (reviewer !== state.bookmarkReviewer) state.selectedBookmarks.clear();
  for (const key of state.selectedBookmarks) if (!state.bookmarks.has(key)) state.selectedBookmarks.delete(key);
  state.bookmarkReviewer = reviewer;
  updateBookmarkCount();
  if (elements["bookmark-dialog"].open) renderBookmarks();
}

async function ensureBookmarks(reviewer) {
  if (state.bookmarkReviewer !== reviewer) await loadBookmarks();
}

async function toggleBookmark(candidate, bookmarked) {
  const reviewer = reviewerValue();
  if (!requireReviewer()) return;
  try {
    await ensureBookmarks(reviewer);
    if (reviewer !== reviewerValue()) return;
    const next = typeof bookmarked === "boolean" ? bookmarked : !isBookmarked(candidate.candidateKey);
    const result = await api("/api/review/v1/bookmarks", {
      method: "POST",
      body: JSON.stringify({ candidateKey: candidate.candidateKey, reviewer, bookmarked: next }),
    });
    if (reviewerValue() !== reviewer) {
      await loadBookmarks();
      return;
    }
    if (next) {
      state.bookmarks.set(candidate.candidateKey, {
        ...candidate,
        titleJa: candidate.titleJa || candidate.translatedTitle || null,
        bookmarkedAt: result.bookmarkedAt,
      });
    } else {
      state.bookmarks.delete(candidate.candidateKey);
      state.selectedBookmarks.delete(candidate.candidateKey);
    }
    state.bookmarkReviewer = reviewer;
    updateBookmarkCount();
    if (elements["bookmark-dialog"].open) renderBookmarks();
    else if (candidate === currentCandidate()) focusOn(elements.candidate.querySelector(".bm"), false);
    showToast(next ? "ブックマークしました。日本語訳を準備します" : "ブックマークを解除しました");
  } catch (error) {
    showToast(error.message);
  }
}

function selectedColloquialLevel() {
  return colloquialLevels[Number(elements["colloquial-level"].value)] ?? colloquialLevels[1];
}

function updateColloquialLevel() {
  const level = selectedColloquialLevel();
  const range = elements["colloquial-level"];
  const trackPositions = ["11px", "50%", "calc(100% - 11px)"];
  range.style.setProperty("--range-position", trackPositions[Number(range.value)] ?? "50%");
  range.setAttribute("aria-valuetext", level.label);
}

function colloquialCacheKey(candidates) {
  return `${selectedColloquialLevel().value}\u0000${candidates.map((candidate) => candidate.candidateKey).join("\u0000")}`;
}

function resetColloquialResult() {
  state.colloquialResponse = null;
  elements["colloquial-status"].hidden = true;
  elements["colloquial-result"].hidden = true;
}

function renderColloquialSources(candidates) {
  const sources = candidates.map((candidate, index) => {
    const item = document.createElement("article");
    item.className = "colloquial-source";
    item.append(text("span", `${index + 1}`, "colloquial-source-number"));
    const copy = document.createElement("div");
    copy.append(text("span", "原文", "translation-label"));
    const original = text("p", candidate.title, "colloquial-original");
    original.lang = candidate.language || "en";
    copy.append(original, text("span", "日本語参考訳", "translation-label"));
    const japanese = text("p", bookmarkJapaneseTitle(candidate) || "日本語訳を準備中です…", "colloquial-ja");
    japanese.lang = "ja";
    copy.append(japanese);
    item.append(copy);
    return item;
  });
  elements["colloquial-sources"].replaceChildren(...sources);
}

function formatColloquialItem(item) {
  return [
    `【${item.titleJa || item.originalTitle}】`,
    item.colloquialText,
    item.sourceUrl ? `出典: ${item.sourceUrl}` : null,
  ].filter(Boolean).join("\n\n");
}

async function copyText(value, successMessage) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const field = document.createElement("textarea");
      field.value = value;
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.append(field);
      field.select();
      if (!document.execCommand("copy")) throw new Error("Copy failed");
      field.remove();
    }
    showToast(successMessage, "include");
  } catch {
    showToast("コピーできませんでした。本文を選択してコピーしてください");
  }
}

function renderColloquialResult(result) {
  state.colloquialResponse = result;
  const cards = result.items.map((item, index) => {
    const card = document.createElement("article");
    card.className = "colloquial-result-item";
    card.append(text("strong", `${index + 1}. ${item.titleJa || item.originalTitle}`));
    const output = document.createElement("textarea");
    output.rows = 9;
    output.readOnly = true;
    output.value = formatColloquialItem(item);
    const copy = text("button", "この口語訳をコピー", "btn btn-secondary btn-sm");
    copy.type = "button";
    copy.addEventListener("click", () => copyText(output.value, "口語訳をコピーしました"));
    card.append(output, copy);
    return card;
  });
  elements["colloquial-items"].replaceChildren(...cards);
  elements["colloquial-status"].textContent = `${result.items.length}件の口語訳を作成しました · ${selectedColloquialLevel().label}`;
  elements["colloquial-status"].hidden = false;
  elements["colloquial-result"].hidden = false;
}

async function openColloquialTranslations() {
  await loadBookmarks();
  const candidates = [...state.selectedBookmarks]
    .map((key) => state.bookmarks.get(key))
    .filter(Boolean);
  if (!candidates.length) {
    showToast("口語訳にする論文を選択してください");
    return;
  }
  state.colloquialCandidates = candidates;
  await closeDialog(elements["bookmark-dialog"]);
  renderColloquialSources(candidates);
  resetColloquialResult();
  updateColloquialLevel();
  openDialog(elements["colloquial-dialog"]);
  const cached = state.colloquialResponses.get(colloquialCacheKey(candidates));
  if (cached) renderColloquialResult(cached);
}

async function generateColloquialTranslations() {
  const candidates = state.colloquialCandidates;
  if (!candidates.length) return;
  const reviewer = reviewerValue();
  if (!reviewer) {
    elements["colloquial-status"].textContent = "Reviewerを入力してください。";
    elements["colloquial-status"].hidden = false;
    return;
  }
  const cacheKey = colloquialCacheKey(candidates);
  const cached = state.colloquialResponses.get(cacheKey);
  if (cached) {
    renderColloquialResult(cached);
    return;
  }
  elements["colloquial-result"].hidden = true;
  elements["colloquial-status"].textContent = `選択した${candidates.length}件の口語訳を作成しています…`;
  elements["colloquial-status"].hidden = false;
  elements["colloquial-generate"].disabled = true;
  const originalLabel = elements["colloquial-generate"].textContent;
  elements["colloquial-generate"].textContent = "作成中…";
  try {
    const result = await api("/api/review/v1/colloquial-translations", {
      method: "POST",
      body: JSON.stringify({
        candidateKeys: candidates.map((candidate) => candidate.candidateKey),
        reviewer,
        level: selectedColloquialLevel().value,
      }),
    });
    cacheResult(state.colloquialResponses, cacheKey, result.data);
    renderColloquialResult(result.data);
  } catch (error) {
    elements["colloquial-status"].textContent = colloquialErrorMessages[error.code]
      ?? "口語訳を作成できませんでした。時間をおいて再試行してください。";
    elements["colloquial-status"].hidden = false;
  } finally {
    elements["colloquial-generate"].disabled = false;
    elements["colloquial-generate"].textContent = originalLabel;
  }
}

function renderAbstract(root, abstract) {
  const head = text("div", "", "abs__head");
  const modes = text("div", "", "seg");
  function toggle(original) {
    root.classList.toggle("is-en-only", original);
    modes.children[0].setAttribute("aria-pressed", String(!original));
    modes.children[1].setAttribute("aria-pressed", String(original));
  }
  modes.append(action("対訳で表示", () => toggle(false), ""), action("原文のみ", () => toggle(true), ""));
  toggle(false);
  head.append(text("h2", "要旨の原文と参考訳"), modes);
  const meta = facts([["原文", abstract.source], ["参考訳", "DeepL・管理画面のみ"],
    ["掲載誌", abstract.journal], ["引用指標", journalMetricLabel(abstract, "未収録").replace(/^引用指標 /u, "")]]);
  meta.classList.add("facts-stack", "abs__meta");
  meta.title = journalMetricDescription(abstract);
  const sources = text("div", "", "tool-links");
  for (const [name, url] of [["原文を開く", abstract.sourceUrl], ["引用指標の出典", abstract.journalMetric?.sourceUrl]]) {
    if (safeUrl(url)) sources.append(sourceLink(name, url));
  }
  const pairs = text("div", "", "pairs");
  abstract.sentences.forEach((sentence, index) => {
    const pair = text("div", "", "pair");
    for (const [lang, label, content] of [["en", "原文", sentence.source], ["ja", "参考訳", sentence.translation]]) {
      const side = text("div", "", "pair__" + lang);
      const paragraph = text("p", content);
      paragraph.lang = lang;
      side.append(text("span", label + (index + 1), "k-label"), paragraph);
      pair.append(side);
    }
    pairs.append(pair);
  });
  root.replaceChildren(head, meta, sources, pairs, text("p", "要旨はこの画面で一時表示するだけで、D1には保存しません。原資料の著作権・ライセンスを確認してください。", "help"));
}

// Keep sensitive translation results in memory only, bounded across long review sessions.
function cacheResult(cache, key, value) {
  cache.set(key, value);
  if (cache.size > 20) cache.delete(cache.keys().next().value);
}

const requests = new WeakMap();
function clearAbstract(root) {
  requests.get(root)?.abort();
  root.replaceChildren();
}

async function displayAbstract(candidate, root, requested = false) {
  clearAbstract(root);
  const cached = state.abstracts.get(candidate.candidateKey);
  if (cached) return renderAbstract(root, cached);
  const retry = () => displayAbstract(candidate, root, true);
  if (!requested) {
    root.append(text("h2", "要旨対訳"), text("p", "必要なときだけ原文を取得し、管理画面用の参考訳を作成します。", "help"),
      action("要旨対訳を見る", retry, "btn-text", "translate"));
    return;
  }
  const request = new AbortController();
  requests.set(root, request);
  const loading = stateBox("要旨を取得しています", "ほかの項目は続けて入力できます。", "clock");
  loading.querySelector(".state__icon").replaceChildren(text("span", "", "spinner"));
  root.replaceChildren(text("h2", "要旨の原文と参考訳"), loading);
  try {
    const { data } = await api("/api/review/v1/translations/abstract", {
      method: "POST", body: JSON.stringify({ candidateKey: candidate.candidateKey }), signal: request.signal,
    });
    if (request.signal.aborted) return;
    cacheResult(state.abstracts, candidate.candidateKey, data);
    renderAbstract(root, data);
  } catch (error) {
    if (request.signal.aborted) return;
    const missing = ["pubmed_abstract_missing", "abstract_missing", "abstract_unavailable"].includes(error.code);
    const commands = missing ? [] : [action("再試行する", retry, "btn btn-secondary", "refresh")];
    const source = safeUrl(candidate.source) || bookmarkSourceUrl(candidate);
    if (source) commands.push(sourceLink("原典を開く", source));
    root.replaceChildren(text("h2", "要旨の原文と参考訳"), stateBox(missing ? "要旨がありません" : "要旨対訳の取得に失敗しました",
      abstractErrorMessages[error.code] ?? "時間をおいて再試行してください。",
      missing ? "doc" : "cloud-off", commands, !missing));
  }
}

elements["abstract-dialog"].addEventListener("close", () => clearAbstract(elements["abstract-content"]));
function openAbstract(candidate) {
  const heading = text("p", candidate.title, "en");
  heading.lang = "en";
  document.getElementById("abstract-paper").replaceChildren(text("p", "英語原題", "k-label"), heading, titles.render(candidate));
  document.getElementById("abstract-key").textContent = candidate.candidateKey;
  const original = document.getElementById("abstract-original");
  const source = safeUrl(candidate.source) || bookmarkSourceUrl(candidate);
  original.hidden = !source;
  if (source) original.href = source;
  else original.removeAttribute("href");
  openDialog(elements["abstract-dialog"]);
  displayAbstract(candidate, elements["abstract-content"], true);
}

let naviInitialized = false;

async function loadReview(session) {
  // The isolated staging import contains bibliography only, with the default screening hint.
  if (session?.navi && session.staging) elements["screening-hint"].value = "needs_review";
  if (session.navi && !naviInitialized) {
    const { initNavi } = await import("./navi.js");
    initNavi({ api, openDialog, closeDialog, sourceLink, reviewerValue, text, titles, abstractButton, displayAbstract, clearAbstract });
    naviInitialized = true;
  }
  if (session.staging) elements.environment.hidden = false;
  document.getElementById("open-publications").hidden = !session.navi;
  document.getElementById("navi-open").hidden = !session.navi;
  showApp();
  await Promise.all([loadProgress(), loadQueue({ reset: true }), loadBookmarks(), loadReviewers()]);
}

function adjustProgress(previousStatus, decision) {
  if (!state.progress) return;
  if (previousStatus in state.progress) state.progress[previousStatus] -= 1;
  state.progress[decision] += 1;
  renderProgress();
}

async function saveDecision(decision, reason, duplicateOf) {
  if (!requireReviewer()) return;
  const reviewer = reviewerValue();
  const candidate = currentCandidate();
  if (!candidate || state.transitioning) return;
  state.transitioning = true;
  updateCandidateControls(candidate);
  try {
    const result = await api("/api/review/v1/decisions", {
      method: "POST",
      body: JSON.stringify({ candidateKey: candidate.candidateKey, decision, reason, reviewer, duplicateOf }),
    });
    state.lastSaved = { candidate: { ...candidate, reviewStatus: decision }, decision };
    adjustProgress(result.previousStatus, decision);
    rememberReviewer(reviewer, result.reviewedAt);
    const feedback = decisionToastFeedback[decision];
    showToast(feedback?.message ?? "判定を保存しました", feedback?.tone);
    if (currentCandidate() === candidate) await transitionCurrentCandidate(() => state.queue.shift(), true);
    state.transitioning = false;
    updateCandidateControls(currentCandidate());
    if (state.queue.length && state.queue.length <= 5) await loadQueue();
  } catch (error) {
    state.transitioning = false;
    showToast(error.message);
    updateCandidateControls(currentCandidate());
  }
}

function duplicateOption(candidate) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "duplicate-option";
  button.setAttribute("aria-pressed", String(state.duplicateTarget?.candidateKey === candidate.candidateKey));
  button.append(text("strong", candidate.title));
  button.append(text("span", [candidate.publicationYear, candidate.journal, candidate.candidateKey].filter(Boolean).join(" · ")));
  button.addEventListener("click", () => {
    state.duplicateTarget = candidate;
    renderDuplicateResults([candidate]);
  });
  return button;
}

function renderDuplicateResults(candidates) {
  if (!candidates.length) {
    elements["duplicate-results"].replaceChildren(text("p", "同一タイトル候補はありません。識別子が分かる場合だけ検索してください。", "empty-duplicates"));
  } else {
    elements["duplicate-results"].replaceChildren(...candidates.map(duplicateOption));
  }
  elements["confirm-duplicate"].disabled = !state.duplicateTarget;
}

async function loadDuplicates(query = "") {
  const candidate = currentCandidate();
  if (!candidate) return;
  state.duplicateTarget = null;
  elements["duplicate-results"].replaceChildren(text("p", "検索中…", "empty-duplicates"));
  elements["confirm-duplicate"].disabled = true;
  const queryPart = query ? `&q=${encodeURIComponent(query)}` : "";
  try {
    const result = await api(`/api/review/v1/duplicates?candidateKey=${encodeURIComponent(candidate.candidateKey)}${queryPart}`);
    renderDuplicateResults(result.data);
  } catch (error) {
    renderDuplicateResults([]);
    showToast(error.message);
  }
}

const token = elements["admin-token"];
const toggle = elements["pw-toggle"];
toggle.addEventListener("click", () => {
  const reveal = token.type === "password";
  token.type = reveal ? "text" : "password";
  toggle.setAttribute("aria-pressed", String(reveal));
  toggle.replaceChildren(icon(reveal ? "eye-off" : "eye"));
});

elements["login-form"].addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type=submit]");
  if (button.disabled) return;
  elements["login-error"].hidden = true;
  elements["token-error"].hidden = token.validity.valid;
  token.setAttribute("aria-invalid", String(!token.validity.valid));
  if (!token.validity.valid) {
    elements["token-error"].textContent = token.value ? "管理トークンの長さを確認してください。" : "管理トークンを入力してください。";
    token.focus();
    return;
  }
  button.disabled = true;
  try {
    const session = await api("/api/review/v1/session", {
      method: "POST", body: JSON.stringify({ token: token.value }),
    });
    token.value = "";
    if (token.type === "text") toggle.click();
    await loadReview(session);
  } catch (error) {
    if (error.status === 401) {
      token.value = "";
      token.setAttribute("aria-invalid", "true");
      if (token.type === "text") toggle.click();
    }
    showLogin(error.status === 401 ? "管理トークンが正しくありません。管理者から受け取ったトークンを確認してください。" : error.message);
  } finally {
    button.disabled = false;
  }
});

elements["apply-options"].addEventListener("click", () => {
  closeDialog(elements["options-dialog"]);
  elements["review-open"].click();
});
elements["options-button"].addEventListener("click", () => openDialog(elements["options-dialog"]));
document.getElementById("open-publications").onclick = () => document.getElementById("navi-open").click();
for (const name of ["options", "abstract"]) {
  const close = () => closeDialog(elements[name + "-dialog"]);
  elements["close-" + name].onclick = close;
  document.getElementById("dismiss-" + name).onclick = close;
}
elements.logout.addEventListener("click", async () => {
  try {
    await api("/api/review/v1/session", { method: "DELETE" });
    location.reload();
  } catch {
    showToast("ログアウトできませんでした。再試行してください。");
  }
});
elements["export-csv"].addEventListener("click", () => {
  const hint = encodeURIComponent(elements["screening-hint"].value);
  location.assign(`/api/review/v1/export?screeningHint=${hint}`);
});
elements["close-bookmarks"].addEventListener("click", () => closeDialog(elements["bookmark-dialog"]));
elements["close-colloquial"].addEventListener("click", () => closeDialog(elements["colloquial-dialog"]));
elements["close-reason"].addEventListener("click", () => closeDialog(elements["reason-dialog"]));
elements["show-bookmarks"].addEventListener("click", async () => {
  if (!requireReviewer()) return;
  await closeDialog(elements["options-dialog"]);
  openDialog(elements["bookmark-dialog"]);
  elements["bookmark-results"].replaceChildren(text("p", "ブックマークを読み込んでいます…", "abstract-status"));
  try {
    await loadBookmarks();
  } catch (error) {
    elements["bookmark-results"].replaceChildren(text("p", error.message, "abstract-status"));
  }
});
elements["bookmark-export"].addEventListener("click", () => {
  const reviewer = reviewerValue();
  if (!reviewer) return;
  location.assign(`/api/review/v1/bookmarks/export?reviewer=${encodeURIComponent(reviewer)}`);
});
elements["bookmark-generate"].addEventListener("click", openColloquialTranslations);
elements["colloquial-form"].addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem("candidate-review-colloquial-level", elements["colloquial-level"].value);
  generateColloquialTranslations();
});
elements["colloquial-level"].addEventListener("input", () => {
  updateColloquialLevel();
  resetColloquialResult();
});
elements["colloquial-copy-all"].addEventListener("click", () => {
  if (!state.colloquialResponse) return;
  const value = state.colloquialResponse.items.map(formatColloquialItem).join("\n\n---\n\n");
  copyText(value, `${state.colloquialResponse.items.length}件の口語訳をコピーしました`);
});

elements.reviewer.value = localStorage.getItem("candidate-reviewer") ?? "";
const savedColloquialLevelValue = localStorage.getItem("candidate-review-colloquial-level");
const savedColloquialLevel = savedColloquialLevelValue == null ? null : Number(savedColloquialLevelValue);
if (Number.isInteger(savedColloquialLevel) && savedColloquialLevel >= 0 && savedColloquialLevel <= 2) {
  elements["colloquial-level"].value = String(savedColloquialLevel);
}
updateColloquialLevel();
const savedHint = localStorage.getItem("candidate-review-hint");
if ([...elements["screening-hint"].options].some((option) => option.value === savedHint)) {
  elements["screening-hint"].value = savedHint;
}
const savedReviewStatus = localStorage.getItem("candidate-review-status");
for (const input of elements["review-status"].querySelectorAll("input")) {
  if (input.value === savedReviewStatus) input.checked = true;
}
elements.reviewer.addEventListener("input", () => {
  elements.reviewer.setCustomValidity("");
  localStorage.setItem("candidate-reviewer", reviewerValue());
  updateBookmarkCount();
});
elements.reviewer.addEventListener("change", () => loadBookmarks().catch((error) => showToast(error.message)));
elements["screening-hint"].addEventListener("change", () => {
  localStorage.setItem("candidate-review-hint", elements["screening-hint"].value);
  state.lastSaved = null;
  elements["revise-last"].hidden = true;
  Promise.all([loadProgress(), loadQueue({ reset: true })]).catch((error) => showToast(error.message));
});
elements["review-status"].addEventListener("change", () => {
  localStorage.setItem("candidate-review-status", reviewStatus());
  state.lastSaved = null;
  elements["revise-last"].hidden = true;
  loadQueue({ reset: true }).catch((error) => showToast(error.message));
});
elements.previous.addEventListener("click", () => moveCandidate("previous"));
elements.skip.addEventListener("click", () => moveCandidate("next"));
elements["revise-last"].addEventListener("click", () => {
  if (!state.lastSaved) return;
  const last = state.lastSaved.candidate;
  state.queue = [last, ...state.queue.filter(row => row.candidateKey !== last.candidateKey)];
  state.lastSaved = null;
  elements["revise-last"].hidden = true;
  renderCandidate();
  focusOn(elements.candidate.querySelector("h2"));
  showToast("直前の候補を再表示しました。判定を選び直せます。");
});
elements.include.addEventListener("click", () => saveDecision("include", "分子状水素H₂の生物医学研究で、タイトルと書誌情報を原資料で確認。"));
elements["needs-review"].addEventListener("click", () => saveDecision("needs_review", "metadataだけでは対象判定に必要な情報が不足。"));
elements.exclude.addEventListener("click", () => openDialog(elements["exclude-dialog"]));
elements.duplicate.addEventListener("click", () => {
  elements["duplicate-query"].value = "";
  openDialog(elements["duplicate-dialog"]);
  loadDuplicates();
});

document.querySelectorAll("dialog").forEach((dialog) => {
  dialog.addEventListener("close", updateModalScrollLock);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog(dialog);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    const insideDialog = event.clientX >= bounds.left && event.clientX <= bounds.right
      && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    if (!insideDialog) closeDialog(dialog);
  });
});

let candidateSwipe;
elements.candidate.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || state.transitioning || state.queue.length < 2) return;
  if (event.target instanceof Element && event.target.closest("a, button, input, select, textarea, label")) return;
  candidateSwipe = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    startedAt: performance.now(),
  };
  if (typeof elements.candidate.setPointerCapture === "function") {
    elements.candidate.setPointerCapture(event.pointerId);
  }
});
elements.candidate.addEventListener("pointercancel", (event) => {
  if (elements.candidate.hasPointerCapture?.(event.pointerId)) {
    elements.candidate.releasePointerCapture(event.pointerId);
  }
  candidateSwipe = null;
});
elements.candidate.addEventListener("pointerup", (event) => {
  if (!candidateSwipe || event.pointerId !== candidateSwipe.pointerId) return;
  if (elements.candidate.hasPointerCapture?.(event.pointerId)) {
    elements.candidate.releasePointerCapture(event.pointerId);
  }
  const deltaX = event.clientX - candidateSwipe.x;
  const deltaY = event.clientY - candidateSwipe.y;
  const elapsed = performance.now() - candidateSwipe.startedAt;
  candidateSwipe = null;
  if (elapsed > 800 || Math.abs(deltaX) < 56 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return;
  moveCandidate(deltaX > 0 ? "previous" : "next");
});

elements["exclude-form"].addEventListener("submit", (event) => {
  event.preventDefault();
  closeDialog(elements["exclude-dialog"], event.submitter?.value ?? "cancel");
});

elements["exclude-dialog"].addEventListener("close", () => {
  const selected = elements["exclude-dialog"].returnValue;
  if (excludeReasons[selected]) saveDecision("exclude", excludeReasons[selected]);
  else if (selected === "other") {
    elements["reason-text"].value = "";
    openDialog(elements["reason-dialog"]);
  }
});

elements["reason-form"].addEventListener("submit", async (event) => {
  event.preventDefault();
  const reason = elements["reason-text"].value.trim();
  if (!reason) return;
  await closeDialog(elements["reason-dialog"], "save");
  saveDecision("exclude", reason);
});

elements["search-duplicate"].addEventListener("click", () => {
  const query = elements["duplicate-query"].value.trim();
  if (query) loadDuplicates(query);
});
elements["duplicate-query"].addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    elements["search-duplicate"].click();
  }
});
elements["duplicate-form"].addEventListener("submit", async (event) => {
  event.preventDefault();
  if (event.submitter?.value !== "confirm") {
    closeDialog(elements["duplicate-dialog"]);
    return;
  }
  if (!state.duplicateTarget) return;
  const target = state.duplicateTarget;
  await closeDialog(elements["duplicate-dialog"], "confirm");
  saveDecision("duplicate", "タイトルと書誌識別子を比較して同一報告と確認。", target.candidateKey);
});

const shortcuts = new Map([
  ["1", "exclude"], ["2", "duplicate"], ["3", "needs-review"], ["4", "include"],
  ["arrowleft", "previous"], ["arrowright", "skip"],
  ["i", "include"], ["e", "exclude"], ["n", "needs-review"], ["d", "duplicate"],
]);
document.addEventListener("keydown", (event) => {
  if (event.repeat || event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
    elements["review-app"].hidden || event.target.isContentEditable ||
    event.target.matches("input, textarea, select") || document.querySelector("dialog[open]")) return;
  const target = shortcuts.get(event.key.toLowerCase());
  if (!target) return;
  event.preventDefault();
  elements[target].click();
});

api("/api/review/v1/session")
  .then(loadReview)
  .catch((error) => {
    if (error.status === 401) showLogin();
    else showLogin(error.message);
  });
