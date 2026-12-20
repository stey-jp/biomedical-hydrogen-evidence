export function initNavi({ api, openDialog, closeDialog, sourceLink, reviewerValue, text, titles, abstractButton }) {
  const rightsLabels = {
    unknown: "利用条件未確認", restricted: "利用制限あり", cc_by_nc: "CC BY-NC（非営利限定）",
    public_domain: "パブリックドメイン", cc_by: "CC BY", cc0: "CC0",
  };
  const el = id => document.getElementById("navi-" + id);
  const dialog = el("dialog");
  const search = el("search"), list = el("list"), edit = el("edit"), confirm = el("confirm");
  const note = el("note");
  const base = "/api/review/v1/navi/";
  const post = (path, body) => api(base + path, { method: "POST", body: JSON.stringify(body) });
  let offset = 0, selected, decision, generation = 0;

  function view(active, message = "") {
    for (const node of [search, edit, confirm]) node.hidden = node !== active;
    list.hidden = active !== search;
    note.textContent = message;
    const container = dialog.querySelector(".dialog-card");
    container.scrollTop = 0;
    if (dialog.open) container.focus({ preventScroll: true });
  }

  function button(label, handler, style = "secondary") {
    const node = text("button", label, style);
    node.type = "button";
    node.onclick = handler;
    return node;
  }

  function citation(row) {
    const box = document.createElement("article");
    box.append(text("strong", row.title));
    if (row.candidateKey) box.append(titles.render(row, "日本語参考訳（管理画面のみ）"));
    box.append(text("p", [row.publicationYear, row.journal].filter(Boolean).join(" · ")));
    if (row.source) box.append(sourceLink("原典を開く", row.source));
    if (row.candidateKey && row.source) box.append(abstractButton(row));
    return box;
  }

  function select(row) {
    selected = row;
    edit.reset();
    edit.elements.reviewer.value = reviewerValue();
    el("fields").disabled = el("fields").hidden = Boolean(row.publicId);
    el("preview").textContent = row.publicId ? "取り消す内容を確認する" : "掲載内容を確認する";
    const paper = citation(row);
    for (const item of row.sources) {
      paper.append(text("p", [item.provider, rightsLabels[item.rights] || "利用条件未確認", item.license].filter(Boolean).join(" · "), "dialog-help"));
    }
    el("paper").replaceChildren(paper);
    view(edit);
  }

  async function load(start = 0, message = "") {
    const version = ++generation;
    offset = start;
    list.replaceChildren();
    el("counts").textContent = "";
    view(search, "読込中…");
    const params = new URLSearchParams(new FormData(search));
    params.set("offset", offset);
    try {
      const page = await api(base + "candidates?" + params);
      if (generation !== version) return;
      el("counts").textContent = `全体　掲載待ち ${page.counts.pending}件 ／ 掲載中 ${page.counts.active}件`;
      note.textContent = message || (page.data.length ? "採用済みの論文から、掲載する書誌を選んでください。" : "該当する論文はありません。");
      titles.load(page.data);
      for (const row of page.data) {
        const entry = citation(row);
        entry.prepend(text("span", row.publicId ? "掲載中" : "掲載待ち", "navi-state"));
        entry.append(button(row.publicId ? "掲載取り消しへ" : "掲載審査へ", () => select(row)));
        list.append(entry);
      }
      if (offset) list.append(button("前の20件", () => load(offset - 20)));
      if (page.hasMore) list.append(button("次の20件", () => load(offset + 20)));
    } catch (error) {
      if (generation === version) view(search, error.message);
    }
  }

  function describe(card, revoke) {
    const box = citation(card);
    const label = (name, value) => Array.from(edit.elements[name].options).find(o => o.value === value)?.text;
    const classification = [
      card.condition?.label, ...card.administrationRoutes.map(v => label("administrationRoute", v)),
      label("speciesType", card.speciesType), label("studyDesign", card.studyDesign),
      card.freeFullText && "無料全文あり", card.hasAbstract && "抄録あり",
    ].filter(Boolean);
    if (card.authors.length) box.append(text("p", card.authors.map(a => a.label).join("、")));
    if (classification.length) box.append(text("p", classification.join(" ／ ")));
    box.append(text("p", card.credit), text("p", "研究内容の検証状態　未確認"));
    el("projection").replaceChildren(box);
    el("agree").textContent = revoke ? "この論文の掲載を取り消します。" : "水素研究の原典・書誌・分類・再掲載条件を確認しました。";
    el("save").textContent = revoke ? "掲載を取り消す" : "掲載を承認する";
    el("save").classList.toggle("navi-revoke", revoke);
    confirm.reset();
    view(confirm, revoke ? "掲載を取り消すと、ナビの検索と詳細から非表示になります。" : "掲載プレビュー");
  }

  edit.onsubmit = async event => {
    event.preventDefault();
    const version = ++generation;
    const input = Object.fromEntries(new FormData(edit));
    const revoke = Boolean(selected.publicId);
    input.candidateKey = selected.candidateKey;
    input.action = revoke ? "revoke" : "approve";
    el("preview").disabled = true;
    try {
      const { data, hash } = await post("preview", input);
      if (version !== generation) return;
      decision = { ...input, confirmHash: hash, confirm: true };
      describe(data, revoke);
    } catch (error) {
      if (generation === version) view(edit, error.message);
    } finally {
      el("preview").disabled = false;
    }
  };

  confirm.onsubmit = async event => {
    event.preventDefault();
    if (!decision) return;
    const version = ++generation;
    el("save").disabled = el("cancel").disabled = true;
    try {
      const result = await post("decision", decision);
      if (version === generation) await load(0, result.action === "approve" ? "掲載を承認しました。" : "掲載を取り消しました。");
    } catch (error) {
      if (generation === version) await load(0, error.message);
    } finally {
      el("save").disabled = el("cancel").disabled = false;
    }
  };
  search.onsubmit = event => { event.preventDefault(); load(); };
  el("back").onclick = () => load(offset);
  el("cancel").onclick = () => { decision = null; view(edit); };
  el("open").onclick = () => { openDialog(dialog); load(); };
  el("close").onclick = () => closeDialog(dialog);
  dialog.addEventListener("close", () => {
    generation++;
    selected = decision = null;
    list.replaceChildren();
    el("paper").replaceChildren();
    el("projection").replaceChildren();
    edit.reset();
    search.reset();
  });

  return session => {
    el("open").hidden = !session?.navi;
    el("environment").hidden = !session?.staging;
    if (session?.staging) document.querySelector(".eyebrow").textContent = "Staging · 本番には反映されません";
  };
}
