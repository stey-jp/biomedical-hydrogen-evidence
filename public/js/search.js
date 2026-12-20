import { element, label, latestRequest } from "./dom.js";
import { action, focusOn, icon, stateBox } from "./ui.js";
import { rememberList, restoreCard } from "./navigation.js";

const byId = id => document.getElementById(id);
const form = byId("search-form");
const results = byId("results");
const status = byId("result-status");
const more = byId("load-more");
const toggle = byId("filters-toggle");
const panel = byId("filters-body");
const chips = byId("active-filters");
const query = byId("query");
const startRequest = latestRequest();
const fields = {
  speciesType: "研究対象", studyDesign: "研究デザイン", administrationRoute: "取り入れ方",
  condition: "疾患・状態", authorId: "著者", yearFrom: "開始年", yearTo: "終了年",
  humanVerifiedOnly: "人が確認済みのみ",
};
// These two Japanese examples use the existing index terms.
const exampleTerms = new Map([["動物実験", "animal"], ["総説", "review"]]);
const sort = byId("sort");
sort.value = history.state?.sort || "new";

function orderResults() {
  const direction = sort.value === "old" ? 1 : -1;
  const cards = [...results.querySelectorAll("article")];
  cards.sort((a, b) => direction * (a.dataset.year - b.dataset.year));
  if (cards.length) results.prepend(...cards);
}

sort.onchange = () => {
  history.replaceState({ ...history.state, sort: sort.value }, "");
  orderResults();
};

let nextCursor;
let lastParams;

function renderCard(study) {
  const article = element("article", { className: "result" });
  article.dataset.year = study.publicationYear;
  article.id = "study-" + study.publicId;
  const heading = element("h3", { className: "result__title en" });
  heading.lang = "en";
  const link = element("a", { text: study.title });
  link.href = `/study?id=${encodeURIComponent(study.publicId)}`;
  heading.append(link);
  article.append(heading);
  const facts = element("dl", { className: "rfacts" });
  const verified = study.verificationStatus === "human_verified";
  const badge = element("span", {
    className: "badge " + (verified ? "badge-verified" : "badge-unverified"),
    text: label(study.verificationStatus),
  });
  badge.prepend(icon(verified ? "check" : "alert-circle"));
  for (const [term, value] of [
    ["発行年", study.publicationYear + "年"], ["研究対象", label(study.speciesType)],
    ["研究方法", label(study.studyDesign)], ["取り入れ方", study.administrationRoutes.map(label).join("、") || "未収録"],
    ["確認状態", badge],
  ]) {
    const dd = element("dd");
    dd.append(value);
    facts.append(element("dt", { text: term }), dd);
  }
  const source = element("p", { className: "result__source" });
  source.append(element("span", { className: "k", text: "著者" }), study.authors?.join("、") || "未収録");
  if (study.participantCount != null) source.append(`　参加者数 ${study.participantCount}人`);
  const actions = element("div", { className: "result__actions" });
  const detail = element("a", { className: "btn btn-secondary btn-sm", text: "研究の詳細を見る" });
  detail.href = link.href;
  detail.append(icon("chev-right"));
  actions.append(detail);
  // Summaries have no source URL. Link directly to the validated sources in the detail.
  const original = element("a", { className: "link-ext", text: "原典の情報を見る（別タブ）" });
  original.href = link.href + "#original";
  original.target = "_blank";
  original.rel = "noopener noreferrer";
  original.prepend(icon("external"));
  actions.append(original);
  article.append(facts, source, actions);
  if (study.recordKind === "fixture") article.append(element("p", { className: "fixture-notice", text: study.fixtureNotice }));
  return article;
}

function params() {
  const data = new URLSearchParams();
  for (const [key, value] of new FormData(form)) if (value.trim()) data.set(key, value.trim());
  data.set("limit", "10");
  return data;
}

function reset(name) {
  const input = form.elements.namedItem(name);
  if (!input) return;
  if (input instanceof RadioNodeList) { input[0].checked = true; return; }
  if (input.type === "checkbox") input.checked = false;
  else input.value = "";
}

function clearFilters() {
  Object.keys(fields).forEach(reset);
  paintChips();
  search();
  focusOn(toggle);
}

function active(data = params()) {
  return [...data].filter(([name]) => Object.hasOwn(fields, name)).map(([key, value]) => {
    const selected = form.elements.namedItem(key)?.selectedOptions?.[0];
    const description = selected?.textContent || label(value);
    return [key, fields[key] + (key === "humanVerifiedOnly" ? "" : "：" + description)];
  });
}

function paintChips() {
  const list = active();
  const count = byId("filters-count");
  count.textContent = list.length + "件指定中";
  count.hidden = !list.length;
  chips.replaceChildren(element("span", {
    className: "active-filters__label", text: list.length ? "指定中の条件" : "絞り込み条件の指定はありません",
  }));
  list.forEach(([name, text], i) => {
    const chip = action(text, () => {
      reset(name);
      paintChips();
      search();
      focusOn(chips.querySelectorAll(".chip-on")[i] || toggle);
    }, "chip-on");
    const x = element("span", { className: "x" });
    x.append(icon("x"));
    chip.append(x);
    chip.setAttribute("aria-label", text + " を解除");
    chips.append(chip);
  });
  if (list.length) chips.append(action("すべて解除", clearFilters, "btn-text"));
}

function expand(open) {
  toggle.setAttribute("aria-expanded", String(open));
  panel.hidden = !open;
  if (open) ensureFilters();
  focusOn(open ? panel.querySelector("input:checked,select") : toggle);
}

async function search({ append = false, restore = false, move = false } = {}) {
  const data = params();
  append = Boolean(append && nextCursor && data.toString() === lastParams);
  if (append) data.set("cursor", nextCursor);
  else {
    nextCursor = null;
    lastParams = data.toString();
    if (!restore) history.replaceState({ filters: lastParams, sort: sort.value }, "");
    results.replaceChildren(...Array.from({ length: 3 }, () => {
      const box = element("div", { className: "result" });
      box.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 4; i++) box.append(element("span", { className: "skeleton" }));
      return box;
    }));
  }
  const conditions = active(data);
  const keyword = data.get("query");
  if (exampleTerms.has(keyword)) data.set("query", exampleTerms.get(keyword));
  const signal = startRequest();
  status.textContent = "検索しています…";
  more.hidden = true;
  if (move) focusOn(byId("results-title"));
  try {
    const response = await fetch(`/api/v1/search?${data}`, { signal });
    const payload = await response.json();
    if (signal.aborted) return;
    if (!response.ok) throw new Error(payload.error?.message || "検索に失敗しました。");
    if (!append) results.replaceChildren();
    const items = payload.data.map(renderCard);
    results.append(...items);
    nextCursor = payload.pagination.nextCursor;
    more.hidden = !nextCursor;
    const count = results.childElementCount;
    byId("sort-label").textContent = nextCursor ? "表示中の並び順" : "並び順";
    if (sort.value === "old") orderResults();
    const terms = [keyword && `キーワード「${keyword}」`, ...conditions.map(([, text]) => text)];
    status.replaceChildren(element("b", { text: terms.filter(Boolean).join("・") || "すべての研究" }),
      count ? `　${count}件${nextCursor ? "を表示" : ""}` : " に合う研究は 0件 です");
    if (!count) {
      const preparing = !keyword && !conditions.length;
      if (preparing) status.textContent = "検索の準備中です";
      results.append(preparing
        ? stateBox("検索の準備をしています", "現在、公開できる研究を準備しています。しばらくしてから、もう一度お試しください。", "clock",
          [action("もう一度読み込む", () => search({ move: true }), "btn btn-secondary", "refresh")])
        : stateBox("条件に合う研究は見つかりませんでした", "キーワードを短くするか、絞り込み条件を減らしてお試しください。", "search", [
          ...(conditions.length ? [action("絞り込み条件をすべて解除", clearFilters, "btn btn-secondary", "x")] : []),
          ...(keyword ? [action("キーワードを消して探す", () => { query.value = ""; focusOn(query); search(); }, "btn btn-secondary", "search")] : []),
        ]));
    }
    if (restore && nextCursor && count < history.state?.count && items.length) return search({ restore, append: true });
    if (restore) restoreCard();
    else if (append) focusOn(items[0]);
  } catch (error) {
    if (signal.aborted) return;
    if (!append) results.replaceChildren();
    status.textContent = "検索結果を読み込めませんでした";
    results.append(stateBox("検索結果を取得できませんでした", error.message, "cloud-off", [
      action("再試行する", event => {
        event.currentTarget.closest(".state").remove();
        search({ append, move: true });
      }, "btn btn-primary", "refresh"),
    ], true));
  }
}

function pills(container, name, values, selected) {
  container.replaceChildren();
  for (const value of ["", ...new Set(values)]) {
    const pill = element("label", { className: "pill" });
    const input = element("input");
    Object.assign(input, { type: "radio", name, value, checked: value === (selected || "") });
    const caption = element("span", { text: value ? label(value) : "すべて" });
    caption.prepend(icon("check"));
    pill.append(input, caption);
    container.append(pill);
  }
}

async function loadFilters() {
  const meta = byId("meta-status");
  meta.textContent = "絞り込み条件を読み込んでいます…";
  try {
    const response = await fetch("/api/v1/meta/filters");
    if (!response.ok) throw new Error();
    const { data } = await response.json();
    pills(byId("species-type"), "speciesType", data.speciesTypes, initial.get("speciesType"));
    pills(byId("administration-route"), "administrationRoute", data.administrationRoutes, initial.get("administrationRoute"));
    for (const [id, values] of [["study-design", data.studyDesigns], ["condition", data.conditions], ["author", data.authors]]) {
      const select = byId(id);
      const options = document.createDocumentFragment();
      for (const item of values) options.append(new Option(item.label ?? label(item), item.value ?? item));
      select.append(options);
    }
    byId("year-from").placeholder = data.publicationYear.min ?? "";
    byId("year-to").placeholder = data.publicationYear.max ?? "";
    meta.replaceChildren();
  } catch {
    meta.replaceChildren("絞り込み条件を取得できませんでした。", action("再試行する", () => location.reload(), "btn-text"));
  }
}

toggle.onclick = () => expand(panel.hidden);
panel.onkeydown = event => {
  if (event.key === "Escape") { event.preventDefault(); expand(false); }
};
panel.oninput = paintChips;
panel.querySelector("[data-clear]").onclick = clearFilters;
form.onsubmit = event => {
  event.preventDefault();
  if (!panel.hidden) expand(false);
  search({ move: true });
};
document.querySelectorAll(".example").forEach(button => {
  button.onclick = () => { query.value = button.textContent; search({ move: true }); };
});
more.onclick = () => search({ append: true });
rememberList(results, () => [query.value, ...active().map(([, text]) => text)].filter(Boolean).join(" ／ "));

const initial = new URLSearchParams(history.state?.filters ?? location.search);
let filters;
function ensureFilters() {
  filters ??= loadFilters();
  return filters;
}
if ([...initial.keys()].some(key => Object.hasOwn(fields, key))) await ensureFilters();
for (const [name, value] of initial) {
  if (!Object.hasOwn(fields, name) && name !== "query") continue;
  const input = form.elements.namedItem(name);
  if (!input) continue;
  if (input.type === "checkbox") input.checked = ["1", "true"].includes(value);
  else input.value = value;
}
paintChips();
await search({ restore: true });
