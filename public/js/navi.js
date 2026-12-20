import { showExplanation } from "./navi-explanation.js";
import { facts, label, safeHttpUrl } from "./dom.js";
import { action, focusOn, icon, stateBox } from "./ui.js";

const steps = ["一覧", "原典と再掲載条件", "分類", "公開内容の確認", "承認"];
const rightsLabels = {
  unknown: "利用条件未確認", restricted: "利用制限あり", cc_by_nc: "CC BY-NC（非営利限定）",
  public_domain: "パブリックドメイン", cc_by: "CC BY", cc0: "CC0",
};
const el = id => document.getElementById(id);
const base = "/api/review/v1/navi/";

function classificationFields(card) {
  return [
    ["病名・症状", card.condition?.label], ["取り入れ方", card.administrationRoutes.map(label).join("、")],
    ["研究対象", label(card.speciesType)], ["研究の種類", label(card.studyDesign)],
    ["閲覧条件", [card.freeFullText && "無料全文あり", card.hasAbstract && "抄録あり"].filter(Boolean).join("、")],
  ].filter(([, value]) => value && value !== "未収録");
}

// A different signer requires a new server preview. Never use a new card silently.
export async function approvalPreview(preview, reviewer, post) {
  if (reviewer === preview.input.reviewer.trim()) return preview;
  const input = { ...preview.input, reviewer };
  const updated = await post("preview", input);
  return { ...updated, input, changed: JSON.stringify(updated.data) !== JSON.stringify(preview.data) };
}

export function initNavi({ api, openDialog, closeDialog, sourceLink, reviewerValue, text, titles, abstractButton, displayAbstract, clearAbstract }) {
  const search = el("navi-search"), list = el("navi-list"), edit = el("navi-edit"), confirm = el("navi-confirm");
  const heading = el("navi-heading"), errors = el("navi-errors"), notice = el("navi-notice");
  const revoke = el("revoke-dialog"), inline = el("inline-abstract");
  const post = (path, body) => api(base + path, { method: "POST", body: JSON.stringify(body) });
  // Only this document owns the drafts. Do not persist private rows or confirmation hashes.
  const drafts = new Map();
  let offset = 0, status = "pending", step = 0, generation = 0;
  let selected, returnTarget, preview, revoking;
  let saving = false;

  const flow = el("navi-flow");
  flow.replaceChildren(...steps.map((stepName, index) => {
    const item = text("li", "");
    item.append(text("span", `${index + 1} ${stepName}`));
    if (index < steps.length - 1) item.append(icon("chev-right"));
    return item;
  }));

  function section(publishing) {
    el("review-app").hidden = publishing;
    el("navi").hidden = !publishing;
    const active = publishing ? "navi-open" : "review-open";
    el(active).setAttribute("aria-current", "page");
    el(publishing ? "review-open" : "navi-open").removeAttribute("aria-current");
  }

  function view(id, title, lead, current = 0) {
    step = current;
    for (const part of ["directory", "edit", "preview", "confirm", "done"]) {
      el("navi-" + part).hidden = part !== id;
    }
    errors.hidden = notice.hidden = true;
    for (const input of el("navi").querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
    document.title = title + " · Candidate Review";
    heading.textContent = title;
    heading.parentElement.hidden = id === "done";
    flow.hidden = id !== "directory";
    el("navi-brand").textContent = current ? "掲載審査　" + selected.candidateKey : "水素論文ナビ";
    el("navi-lead").textContent = lead;
    el("navi-lead").hidden = Boolean(current);
    if (id === "edit") el("navi-fields").prepend(errors);
    else if (id === "confirm") el("summary").before(errors);
    else notice.before(errors);
    el("navi-back").closest("nav").hidden = id === "directory" || id === "done";
    el("breadcrumb").textContent = current ? selected.candidateKey + " の掲載審査" : title;
    el("steps").hidden = el("step-now").hidden = !current;
    if (current) {
      el("step-now").textContent = `手順 ${current + 1} ／ 5　${steps[current]}`;
      el("steps").replaceChildren(...steps.map((name, i) => {
        const li = text("li", "", i < current ? "done" : i === current ? "current" : "");
        const link = i < current ? action("", () => navigate(i), "") : text("span", "");
        const number = text("span", i + 1, "n");
        if (i < current) number.replaceChildren(icon("check"));
        if (i === current) li.setAttribute("aria-current", "step");
        link.append(number, text("span", name, "s-label"));
        li.append(link);
        return li;
      }));
    }
    focusOn(id === "done" ? el("navi-done").querySelector("h1") : heading, false);
    window.scrollTo(0, 0);
  }

  function report(message, problems = []) {
    const title = text("h2", message);
    title.prepend(icon("alert-circle"));
    errors.replaceChildren(title);
    const items = text("ul", "");
    for (const [input, problem] of problems) {
      input.setAttribute("aria-invalid", "true");
      const link = text("a", problem);
      link.href = "#" + input.id;
      link.onclick = event => { event.preventDefault(); focusOn(input); };
      const item = text("li", "");
      item.append(link);
      items.append(item);
    }
    if (problems.length) errors.append(items);
    errors.hidden = false;
    focusOn(errors);
  }

  function directory() {
    view("directory", "掲載管理",
      "候補レビューで「採用」した論文から、水素論文ナビに公開するものを審査します。公開APIに渡るのは、ここで掲載を承認した論文の書誌と分類だけです。");
  }

  function backToList() {
    if (saving) return;
    generation++;
    clearAbstract(inline);
    directory();
    if (returnTarget?.isConnected) {
      returnTarget.closest("article").classList.add("is-last");
      returnTarget.scrollIntoView({ block: "center" });
      focusOn(returnTarget, false);
    }
    selected = preview = returnTarget = null;
  }

  function filters(counts) {
    const tabs = el("navi-tabs");
    const current = tabs.contains(document.activeElement);
    tabs.replaceChildren(...[["pending", "審査待ち"], ["active", "掲載中"], ["all", "すべて"]].map(([value, name]) => {
      const pill = text("label", "", "pill");
      const radio = document.createElement("input");
      Object.assign(radio, { type: "radio", name: "status", value, checked: status === value });
      radio.onchange = () => { status = value; load(); };
      const count = counts && (counts[value] ?? counts.pending + counts.active);
      const caption = text("span", name + (counts ? ` ${count}件` : ""));
      caption.prepend(icon("check"));
      pill.append(radio, caption);
      return pill;
    }));
    if (current) focusOn(tabs.querySelector(":checked"), false);
  }

  function titleFor(row, style) {
    const title = text("h2", row.title, style + " en");
    title.lang = "en";
    return title;
  }

  function entry(row) {
    const active = Boolean(row.publicId);
    const article = text("article", "", "pub-item");
    const info = text("div", "");
    const meta = text("div", "", "pub-meta");
    meta.append(text("span", active ? "掲載中" : "審査待ち", active ? "badge badge-live" : "badge badge-wait"),
      text("span", row.candidateKey + "　" + row.publicationYear + "年", "small muted"));
    const source = text("p", "", "pub-source");
    source.append(text("span", "出典", "k-label"), [row.journal, row.source].filter(Boolean).join(" ／ "));
    info.append(meta, titleFor(row, "pub-title"), titles.render(row, "日本語参考訳　DeepL・管理画面のみ"), source);
    const tools = text("div", "", "pub-item__actions");
    const links = text("div", "", "tool-links");
    if (safeHttpUrl(row.source)) links.append(sourceLink("原典を開く", row.source), abstractButton(row));
    else links.append(text("p", "原典の識別子がありません。", "help"));
    const next = action(active ? "公開内容を見る" : "掲載審査へ進む", () => select(row, next),
      active ? "btn btn-secondary" : "btn btn-primary", active ? "eye" : "arrow-right");
    tools.append(text("span", "原典と要旨", "k-label"), links, next);
    if (active && status === "active") {
      const zone = text("div", "", "danger-zone");
      zone.append(text("p", "掲載を終了する場合"), action("掲載を取り消す", () => openRevoke(row), "btn btn-danger", "ban"));
      tools.append(zone);
    }
    article.append(info, tools);
    return article;
  }

  async function load(start = 0, message = "") {
    const version = ++generation;
    offset = start;
    const counts = el("navi-counts");
    errors.hidden = notice.hidden = true;
    counts.textContent = "読み込んでいます…";
    list.replaceChildren();
    const params = new URLSearchParams({ status, offset, query: el("navi-query").value.trim() });
    try {
      const page = await api(base + "candidates?" + params);
      if (generation !== version) return;
      filters(page.counts);
      counts.textContent = page.data.length ? `${offset + 1}〜${offset + page.data.length} 件を表示中` : "該当する論文はありません。";
      titles.load(page.data);
      list.replaceChildren(...page.data.map(entry));
      if (offset) list.append(action("前の20件", () => load(offset - 20)));
      if (page.hasMore) list.append(action("次の20件", () => load(offset + 20)));
      if (!search.contains(document.activeElement)) focusOn(counts);
    } catch (error) {
      if (version !== generation) return;
      counts.textContent = "";
      list.replaceChildren(stateBox("一覧を取得できませんでした", error.message, "cloud-off",
        [action("再試行する", () => load(offset))], true));
    }
    if (message) {
      notice.className = "result-panel is-danger";
      const title = text("h2", message);
      title.prepend(icon("ban"));
      notice.replaceChildren(title, text("p", "ナビの検索と詳細から非表示になりました。再掲載には審査が必要です。"),
        action("審査待ちの一覧を見る", () => {
          status = "pending";
          el("navi-query").value = "";
          openList();
        }, "btn btn-secondary"));
      notice.hidden = false;
      focusOn(notice);
    }
  }

  function saveDraft() {
    if (!selected || selected.publicId) return;
    drafts.set(selected.candidateKey, Object.fromEntries(new FormData(edit)));
  }

  async function select(row, target) {
    const version = ++generation;
    selected = row;
    returnTarget = target;
    list.querySelector(".is-last")?.classList.remove("is-last");
    if (row.publicId) {
      target.disabled = true;
      try {
        const { data } = await api("/api/v1/navi/studies/" + encodeURIComponent(row.publicId));
        if (version === generation) project(data, true);
      } catch (error) {
        if (version === generation) report(error.message);
      } finally {
        target.disabled = false;
      }
      return;
    }
    edit.reset();
    confirm.reset();
    const draft = drafts.get(row.candidateKey);
    el("draft-reviewer").value = reviewerValue();
    for (const [key, value] of Object.entries(draft ?? {})) {
      const input = edit.elements.namedItem(key);
      if (input.type === "checkbox") input.checked = true;
      else input.value = value;
    }
    const paper = el("navi-paper");
    const sources = row.sources.map(item => [item.provider, rightsLabels[item.rights] ?? rightsLabels.unknown, item.license].filter(Boolean).join(" ／ "));
    paper.replaceChildren(text("h2", "書誌と原典"), text("p", "英語原題", "k-label"), titleFor(row, "bib-title"),
      titles.render(row, "日本語参考訳（管理画面のみ）"),
      facts([["発行年", row.publicationYear], ["掲載誌", row.journal], ["収集元", sources.join("、")]]));
    if (safeHttpUrl(row.source)) {
      const link = sourceLink("原典を開く（別タブ）", row.source);
      link.className = "btn btn-secondary btn-sm";
      paper.append(link);
    }
    displayAbstract(row, inline);
    navigate(1);
  }

  function navigate(index) {
    if (saving) return;
    if (index === 0) return backToList();
    if (index === 3) return project(preview.data);
    generation++;
    preview = null;
    el("rights").hidden = index !== 1;
    el("classify").hidden = index !== 2;
    el("step-back").replaceChildren(icon("arrow-left"), index === 1 ? "一覧に戻る" : "前の手順に戻る");
    el("step-next").replaceChildren(index === 1 ? "分類の入力へ進む" : "公開内容のプレビューへ", icon("chev-right"));
    view("edit", index === 1 ? "原典と再掲載条件の確認" : "分類の入力", index === 1 ? "原典を開いて、書誌と再掲載の条件を確認してください。"
      : "原典で確認できた項目だけを選びます。判断できない項目は未指定にしてください。", index);
  }

  function project(card, active = false) {
    const classification = classificationFields(card);
    const table = facts([["発行年", card.publicationYear], ...classification], String);
    const external = text("span", "原典を開く（別タブ）", "link-ext");
    external.prepend(icon("external"));
    el("navi-projection").replaceChildren(titleFor(card, "bib-title"), table, text("span", "論文の詳細を見る", "navi-btn"), external);
    if (active && card.source === "https://pubmed.ncbi.nlm.nih.gov/22520831/" && !el("environment").hidden)
      showExplanation({card,host:el("navi-projection"),api,post,text,reviewerValue});
    const groups = [
      ["英語原題", ""],
      ["発行年・掲載誌・著者", [card.publicationYear, card.journal, card.authors.map(a => a.label).join("、")].filter(Boolean).join(" ／ ")],
      ["分類・閲覧条件", classification.map(([, value]) => value).join(" ／ ")],
      ["原典へのリンク", card.source],
      ["確認状態・出典", label(card.verificationStatus) + " ／ " + card.credit],
    ];
    el("visible-fields").replaceChildren(...groups.map(([term, value]) => {
      const item = text("li", "");
      const lines = text("div", term);
      if (value) lines.append(text("small", value));
      item.append(icon("check"), lines);
      return item;
    }));
    el("to-confirm").hidden = active;
    el("edit-fields").replaceChildren(icon("arrow-left"), active ? "一覧に戻る" : "分類を修正する");
    view("preview", active ? "掲載中の公開内容" : "公開内容のプレビュー", "公開される項目と、管理画面にだけ表示される情報を確認してください。", active ? 0 : 3);
  }

  edit.oninput = () => {
    saveDraft();
    generation++;
  };
  edit.onsubmit = async event => {
    event.preventDefault();
    const next = el("step-next");
    if (next.disabled) return;
    if (step === 1) {
      const problems = [];
      if (!el("license").value) problems.push([el("license"), "書誌の再掲載条件を選択してください。"]);
      if (!el("draft-reviewer").value.trim()) problems.push([el("draft-reviewer"), "審査担当者名を入力してください。"]);
      if (!el("source-checked").checked) problems.push([el("source-checked"), "原典の確認にチェックしてください。"]);
      if (problems.length) return report("入力内容を確認してください", problems);
      return navigate(2);
    }
    const version = ++generation;
    const input = { ...Object.fromEntries(new FormData(edit)), action: "approve", candidateKey: selected.candidateKey };
    next.disabled = true;
    el("navi-fields").setAttribute("aria-busy", "true");
    try {
      const result = await post("preview", input);
      if (version !== generation) return;
      preview = { ...result, input };
      el("approver").value = input.reviewer;
      el("navi-agree").checked = false;
      project(result.data);
    } catch (error) {
      if (version === generation) report(error.message);
    } finally {
      next.disabled = false;
      el("navi-fields").removeAttribute("aria-busy");
    }
  };

  for (const item of document.querySelectorAll(".plist-no li")) item.prepend(icon("x"));
  for (const id of ["narrow", "wide"]) {
    el(id).onclick = () => {
      el("preview-frame").classList.toggle("is-narrow", id === "narrow");
      el("narrow").setAttribute("aria-pressed", String(id === "narrow"));
      el("wide").setAttribute("aria-pressed", String(id === "wide"));
    };
  }

  el("to-confirm").onclick = () => {
    const { data } = preview;
    const target = text("div", data.title, "en");
    target.append(text("p", [selected.candidateKey, data.journal, data.publicationYear].filter(Boolean).join(" ／ "), "small muted"));
    function editable(value, index, label = "修正") {
      const line = text("span", value + "　");
      line.append(action(label, () => navigate(index), "btn-text"));
      return line;
    }
    const fields = [
      ["対象", target],
      ["再掲載条件", editable(edit.elements.license.selectedOptions[0].text, 1)],
      ["分類", editable(classificationFields(data).map(([, value]) => value).join("・") || "未指定", 2)],
      ["公開する範囲", editable("書誌・分類・原典へのリンク（参考訳と要旨は公開しません）", 3, "確認")],
    ];
    if (!el("environment").hidden) fields.push(["反映先", "ステージング　本番には反映されません"]);
    el("summary").replaceChildren(facts(fields, String));
    view("confirm", "掲載の承認", "内容を確認し、掲載を承認してください。この操作は記録されます。", 4);
  };

  function lock(value) {
    saving = value;
    for (const id of ["navi-save", "approver", "navi-agree", "navi-open", "review-open", "options-button"]) el(id).disabled = value;
  }

  confirm.onsubmit = async event => {
    event.preventDefault();
    if (saving || !preview || step !== 4) return;
    const reviewer = el("approver").value.trim();
    const problems = [];
    if (!reviewer) problems.push([el("approver"), "承認担当者名を入力してください。"]);
    if (!el("navi-agree").checked) problems.push([el("navi-agree"), "確認欄にチェックしてください。"]);
    if (problems.length) return report("入力内容を確認してください", problems);
    lock(true);
    try {
      const verified = await approvalPreview(preview, reviewer, post);
      if (verified.changed) {
        el("navi-agree").checked = false;
        preview = { ...verified, changed: false };
        project(verified.data);
        return report("掲載内容が変更されました。もう一度確認してください。");
      }
      preview = verified;
      const result = await post("decision", { ...preview.input, confirm: true, confirmHash: preview.hash });
      drafts.delete(selected.candidateKey);
      const approved = text("p", preview.data.title, "bib-title en");
      approved.lang = "en";
      clearAbstract(inline);
      selected = preview = returnTarget = null;
      const title = text("h1", "掲載を承認しました");
      title.prepend(icon("check"));
      const actions = text("div", "", "actions");
      const showList = () => {
        status = "active";
        el("navi-query").value = "";
        openList();
      };
      actions.append(action("掲載中の一覧に戻る", showList, "btn btn-primary"),
        action("公開内容を見る", () => {
          selected = verified.data;
          project(verified.data, true);
        }, "btn btn-secondary", "eye"));
      const details = [["公開ID", result.publicId], ["承認者", reviewer]];
      if (!el("environment").hidden) details.push(["反映先", "ステージング　本番には反映されません"]);
      el("navi-done").replaceChildren(title, approved,
        text("p", "水素論文ナビの検索と詳細に書誌と分類を反映しました。参考訳と要旨は公開されません。"),
        facts(details, String), actions, text("p", "掲載を取り消す場合は、掲載中の一覧から手続きしてください。", "help"));
      view("done", "掲載審査の結果", "");
    } catch (error) {
      report(error.message);
    } finally {
      lock(false);
    }
  };

  // Bind a cancellation to the revision seen in the dialog, before the final click.
  let revocation;
  const revokeButton = el("revoke-submit");

  async function prepareRevoke() {
    const target = revoking;
    const reviewer = el("revoker").value.trim();
    if (!target || !reviewer) return;
    const request = { action: "revoke", reviewer, candidateKey: target.candidateKey };
    revocation = request;
    revokeButton.disabled = true;
    try {
      const { data, hash } = await post("preview", request);
      if (revocation !== request) return;
      if (data.publicId !== target.publicId || data.title !== target.title || data.publicationYear !== target.publicationYear ||
          data.journal !== (target.journal || "")) {
        throw new Error("掲載内容が変更されました。一覧を更新して確認し直してください。");
      }
      revocation = { ...request, confirm: true, confirmHash: hash };
      el("revoke-error").textContent = "";
    } catch (error) {
      if (revocation === request) {
        revocation = null;
        el("revoke-error").textContent = error.message;
      }
    } finally {
      if (!revocation || revocation.confirm) revokeButton.disabled = false;
    }
  }

  el("revoker").oninput = () => {
    revocation = null;
    el("revoke-check").checked = false;
    revokeButton.disabled = false;
  };
  el("revoker").onchange = prepareRevoke;

  function openRevoke(row) {
    if (status !== "active" || !row.publicId) return;
    revoking = row;
    revokeButton.disabled = false;
    el("revoke-form").reset();
    for (const field of revoke.querySelectorAll("[aria-invalid]")) field.removeAttribute("aria-invalid");
    el("revoker").value = reviewerValue();
    el("revoke-error").textContent = "";
    const info = text("p", [row.publicationYear, row.journal].join(" ／ "), "small");
    info.prepend(text("span", "掲載中", "badge badge-live"));
    el("revoke-target").replaceChildren(text("p", "取り消す論文", "k-label"), text("p", row.publicId, "small muted"),
      titleFor(row, "t"), info);
    openDialog(revoke);
    prepareRevoke();
  }

  revoke.onclose = () => {
    revoking = revocation = null;
    el("revoke-form").reset();
  };
  el("close-revoke").onclick = el("cancel-revoke").onclick = () => closeDialog(revoke);
  el("revoke-form").onsubmit = async event => {
    event.preventDefault();
    if (saving || revokeButton.disabled || !revoking || status !== "active") return;
    const error = el("revoke-error");
    const reviewer = el("revoker").value.trim();
    const missing = [
      [!reviewer, "revoker", "担当者名を入力してください。"],
      [!el("revoke-reason").value.trim(), "revoke-reason", "取り消し理由を入力してください。"],
      [!el("revoke-check").checked, "revoke-check", "確認欄にチェックしてください。"],
    ].filter(([invalid]) => invalid);
    error.replaceChildren();
    if (missing.length) {
      const title = text("h2", "まだ取り消していません");
      title.prepend(icon("alert-circle"));
      error.append(title, text("p", missing.map(([, , message]) => message).join(" ")));
    }
    for (const id of ["revoker", "revoke-reason", "revoke-check"]) el(id).removeAttribute("aria-invalid");
    for (const [, id] of missing) el(id).setAttribute("aria-invalid", "true");
    if (missing.length) return focusOn(error);
    if (!revocation?.confirm || revocation.reviewer !== reviewer) {
      el("revoke-check").checked = false;
      await prepareRevoke();
      if (revocation?.confirm) error.textContent = "掲載内容を取得しました。確認欄に再度チェックしてください。";
      return;
    }
    lock(true);
    revoke.setAttribute("aria-busy", "true");
    for (const control of event.currentTarget.elements) control.disabled = true;
    try {
      await post("decision", revocation);
      revoke.removeAttribute("aria-busy");
      closeDialog(revoke);
      await load(0, "掲載を取り消しました。");
    } catch (failure) {
      error.textContent = failure.message;
      focusOn(error);
    } finally {
      lock(false);
      revoke.removeAttribute("aria-busy");
      for (const control of el("revoke-form").elements) control.disabled = false;
    }
  };

  function openList() {
    if (saving) return;
    clearAbstract(inline);
    section(true);
    selected = preview = returnTarget = null;
    directory();
    filters();
    load();
  }

  search.onsubmit = event => { event.preventDefault(); load(); };
  el("navi-back").onclick = () => returnTarget ? backToList() : openList();
  el("step-back").onclick = () => navigate(step - 1);
  el("edit-fields").onclick = () => el("to-confirm").hidden ? el("navi-back").click() : navigate(2);
  el("return-preview").onclick = () => navigate(3);
  el("navi-open").onclick = openList;
  el("review-open").onclick = () => {
    if (saving) return;
    generation++;
    clearAbstract(inline);
    section(false);
    document.title = "候補レビュー · Candidate Review";
    focusOn(el("review-heading"), false);
    window.scrollTo(0, 0);
  };
}
