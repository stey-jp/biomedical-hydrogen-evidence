import { element } from "./dom.js";
import { focusOn, icon } from "./ui.js";

// Keep terms and the results position on the history entry, out of referral URLs.
export function rememberList(container, summary) {
  container.addEventListener("click", event => {
    const card = event.target.closest("article");
    if (!card || event.target.closest("a")?.target !== "" || event.metaKey || event.ctrlKey) return;
    const items = [...container.querySelectorAll("article")];
    history.replaceState({ ...history.state, last: card.id, count: items.length }, "");
    saveOrigin(event, `${summary()}　表示中${items.length}件中${items.indexOf(card)+1}件目`);
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) restoreCard();
  });
}

export function restoreCard() {
  const card = history.state?.last && document.getElementById(history.state.last);
  if (!card) return;
  for (const old of document.querySelectorAll(".result.is-last")) {
    old.classList.remove("is-last");
    old.querySelector(".result__last")?.remove();
  }
  const marker = element("span", { className: "badge badge-live result__last", text: "直前に見た項目" });
  marker.prepend(icon("arrow-left"));
  card.classList.add("result", "is-last");
  card.prepend(marker);
  card.scrollIntoView({ block: "center" });
  focusOn(card.querySelector("h3 a"), false);
}

function saveOrigin(event, summary) {
  const link = event.target.closest("a");
  if (!link || link.origin !== location.origin || !["/study", "/author"].includes(link.pathname)) return;
  try {
    sessionStorage.setItem("bhe-origin", JSON.stringify({ to: link.href, from: location.href, summary }));
  } catch { /* Storage is optional. */ }
}

export function detailNavigation() {
  const names = { "/": "検索結果", "/authors": "著者一覧", "/study": "研究詳細", "/author": "著者詳細" };
  document.querySelector("main").addEventListener("click", event => saveOrigin(event, document.querySelector("h1")?.textContent));
  let origin = history.state?.origin;
  try {
    const saved = JSON.parse(sessionStorage.getItem("bhe-origin"));
    sessionStorage.removeItem("bhe-origin");
    if (saved?.to === location.href) origin = saved;
  } catch { /* Use the static back link. */ }
  if (!origin || origin.to !== location.href) return;
  const from = new URL(origin.from);
  if (from.origin !== location.origin || !Object.hasOwn(names, from.pathname)) return;
  history.replaceState({ ...history.state, origin }, "");
  const link = document.querySelector(".back-link");
  link.href = from.href;
  link.querySelector("span").textContent = names[from.pathname] + "に戻る";
  document.querySelector(".back-context").textContent = origin.summary;
  if (history.length > 1) link.addEventListener("click", event => {
    if (!event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      history.back();
    }
  });
}
