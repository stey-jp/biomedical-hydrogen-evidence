import { element, label, latestRequest } from "./dom.js";

const form = document.querySelector("#search-form");
const resultsElement = document.querySelector("#results");
const startRequest = latestRequest();
const statusElement = document.querySelector("#result-status");
const loadMoreButton = document.querySelector("#load-more");
let nextCursor = null;
let lastParams;

function renderCard(study) {
  const article = element("article", { className: "result-card" });
  const badges = element("div", { className: "badge-row" });
  [study.publicationYear, label(study.speciesType), label(study.studyDesign), label(study.verificationStatus)]
    .forEach((value) => badges.append(element("span", { className: "badge", text: value })));
  article.append(badges);

  const heading = element("h3");
  const link = element("a", { text: study.title });
  link.href = `/study?id=${encodeURIComponent(study.publicId)}`;
  heading.append(link);
  article.append(heading);

  const population = study.participantCount === null
    ? "参加者数：該当なし／未収録"
    : `参加者数：${study.participantCount}`;
  const routes = study.administrationRoutes.length
    ? `投与経路：${study.administrationRoutes.map(label).join("、")}`
    : "投与経路：未収録";
  const authors = study.authors?.length ? `著者：${study.authors.join("、")}` : "著者：未収録";
  article.append(element("p", { className: "result-meta", text: authors }));
  article.append(element("p", { className: "result-meta", text: `${population} · ${routes}` }));
  if (study.recordKind === "fixture") {
    article.append(element("p", { className: "fixture-notice", text: study.fixtureNotice }));
  }
  return article;
}

function currentParams() {
  const data = new FormData(form);
  const params = new URLSearchParams();
  for (const [key, value] of data) {
    if (value) params.set(key, value);
  }
  if (document.querySelector("#verified-only").checked) params.set("humanVerifiedOnly", "true");
  params.set("limit", "10");
  return params;
}

async function search({ append = false } = {}) {
  const params = currentParams();
  append = append && nextCursor && params.toString() === lastParams;
  if (append) params.set("cursor", nextCursor);
  else {
    nextCursor = null;
    lastParams = params.toString();
  }
  const signal = startRequest();
  statusElement.textContent = "検索中…";
  loadMoreButton.hidden = true;
  try {
    const response = await fetch(`/api/v1/search?${params}`, { signal });
    const payload = await response.json();
    if (signal.aborted) return;
    if (!response.ok) throw new Error(payload.error?.message ?? "検索に失敗しました。");
    if (!append) resultsElement.replaceChildren();
    resultsElement.append(...payload.data.map(renderCard));
    nextCursor = payload.pagination.nextCursor;
    loadMoreButton.hidden = !nextCursor;
    const count = resultsElement.childElementCount;
    statusElement.textContent = count ? `${count}件を表示` : "該当する研究はありません";
  } catch (error) {
    if (signal.aborted) return;
    if (!append) resultsElement.replaceChildren();
    loadMoreButton.hidden = !append;
    statusElement.textContent = error.message;
  }
}

function fillSelect(id, items, labelForItem = label) {
  const select = document.querySelector(id);
  items.forEach((item) => {
    const option = document.createElement("option");
    option.value = typeof item === "string" ? item : item.value;
    option.textContent = labelForItem(item);
    select.append(option);
  });
}

async function loadFilters() {
  try {
    const response = await fetch("/api/v1/meta/filters");
    const payload = await response.json();
    if (!response.ok) return;
    const filters = payload.data;
    fillSelect("#species-type", filters.speciesTypes);
    fillSelect("#study-design", filters.studyDesigns);
    fillSelect("#administration-route", filters.administrationRoutes);
    fillSelect("#condition", filters.conditions, (item) => item.label ?? label(item.value));
    fillSelect("#author", filters.authors, (item) => `${item.label}（${item.studyCount}件）`);
    document.querySelector("#year-from").placeholder = filters.publicationYear.min ?? "";
    document.querySelector("#year-to").placeholder = filters.publicationYear.max ?? "";
  } catch {
    // Filters are an enhancement; keyword search remains usable if metadata fails.
  }
}

function restoreFiltersFromUrl() {
  const params = new URL(location.href).searchParams;
  for (const element of form.elements) {
    if (!element.name || !params.has(element.name)) continue;
    if (element.type === "checkbox") {
      element.checked = ["true", "1"].includes(params.get(element.name));
    } else {
      element.value = params.get(element.name);
    }
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  search();
});

document.querySelectorAll(".example").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector("#query").value = button.dataset.query;
    search();
  });
});

loadMoreButton.addEventListener("click", () => search({ append: true }));

// Only URL values for dynamic selects require metadata before searching.
const filters = loadFilters();
const urlParams = new URLSearchParams(location.search);
if ([...form.querySelectorAll("select")].some(select => urlParams.has(select.name))) await filters;
restoreFiltersFromUrl();
await search();
