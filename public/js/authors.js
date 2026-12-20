import { rememberList, restoreCard } from "./navigation.js";
import { focusOn, stateBox, action } from "./ui.js";
import { element, latestRequest } from "./dom.js";

const form = document.querySelector("#author-search-form");
const queryInput = document.querySelector("#author-query");
const resultsElement = document.querySelector("#authors");
const startRequest = latestRequest();
const statusElement = document.querySelector("#author-status");

function renderAuthor(author) {
  const article = element("article", { className: "author-card" });
  article.id = "author-" + author.publicId;
  const badges = element("div", { className: "tags" });
  badges.append(element("span", { className: "tag", text: `収録研究 ${author.studyCount}件` }));
  if (author.orcid) badges.append(element("span", { className: "tag", text: `ORCID ${author.orcid}` }));

  const heading = element("h3");
  const link = element("a", { text: author.name });
  link.href = `/author?id=${encodeURIComponent(author.publicId)}`;
  heading.append(link);
  article.append(heading);
  if (author.nativeName && author.nativeName !== author.name) {
    article.append(element("p", { className: "small", text: author.nativeName }));
  }
  const affiliation = element("p", { className: "small" });
  affiliation.append(element("span", { className: "muted", text: "所属" }), "　", author.primaryAffiliation || "未収録");
  article.append(affiliation);
  article.append(badges);
  return article;
}

async function loadAuthors() {
  const signal = startRequest();
  statusElement.textContent = "検索中…";
  const params = new URLSearchParams({ limit: "100" });
  if (queryInput.value.trim()) params.set("query", queryInput.value.trim());
  try {
    const response = await fetch(`/api/v1/authors?${params}`, { signal });
    const payload = await response.json();
    if (signal.aborted) return;
    if (!response.ok) throw new Error(payload.error?.message ?? "著者を取得できませんでした。");
    resultsElement.replaceChildren(...payload.data.map(renderAuthor));
    if (!payload.data.length) {
      resultsElement.append(stateBox("該当する著者はいません。", "検索語を変更してお試しください。", "users", [
        action("検索語を消す", () => { queryInput.value = ""; form.requestSubmit(); focusOn(queryInput); }),
      ]));
    }
    statusElement.textContent = `${payload.data.length}件を表示`;
  } catch (error) {
    if (signal.aborted) return;
    resultsElement.replaceChildren(stateBox("著者一覧を取得できませんでした", error.message, "cloud-off", [action("再試行する", loadAuthors)], true));
    statusElement.textContent = "エラー";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const url = new URL(location.href);
  if (queryInput.value.trim()) url.searchParams.set("query", queryInput.value.trim());
  else url.searchParams.delete("query");
  history.replaceState(null, "", url);
  loadAuthors();
});

queryInput.value = new URL(location.href).searchParams.get("query") ?? "";
rememberList(resultsElement, () => queryInput.value);
await loadAuthors();
restoreCard();
