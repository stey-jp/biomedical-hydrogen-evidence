import { detailNavigation } from "./navigation.js";
import { focusOn, icon, stateBox, action } from "./ui.js";
import { element, safeHttpUrl, facts, section, label } from "./dom.js";

const container = document.querySelector("#study");
const statusElement = document.querySelector("#study-status");

function authorLinks(authors) {
  if (!authors.length) return document.createTextNode("未収録");
  const content = element("div", { className: "author-chips" });
  authors.forEach(author => {
    if (!author.publicId) {
      content.append(document.createTextNode(author.name));
      return;
    }
    const link = element("a", { className: "author-chip", text: author.name });
    link.prepend(icon("users"));
    link.href = `/author?id=${encodeURIComponent(author.publicId)}`;
    content.append(link);
  });
  return content;
}

function card(title, content) {
  const node = element("article", { className: "data-card" });
  node.append(element("h3", { text: title }), content);
  return node;
}

function renderStudy(study, evidence) {
  const top = element("div", { className: "container" });
  const layout = element("div", { className: "container study-layout" });
  const fragment = element("div");
  const toc = element("nav", { className: "toc" });
  toc.setAttribute("aria-label", "研究詳細の目次");
  const entries = element("ol");
  toc.append(element("h2", { text: "目次" }), entries);
  layout.append(toc, fragment);
  const badges = element("div", { className: "tags study-tags" });
  [study.bibliography.publicationYear, label(study.classification.speciesType), label(study.classification.studyDesign), label(study.verification.status)]
    .forEach((value) => badges.append(element("span", { className: "tag", text: value })));
  const title = element("h1", { className: "study-title en", text: study.bibliography.title });
  title.lang = "en";
  top.append(title, badges);
  if (study.recordKind === "fixture") {
    top.append(element("p", { className: "fixture-notice", text: study.fixtureNotice }));
  }

  const overview = section("研究概要");
  overview.append(facts([
    ["Public ID", study.publicId],
    ["著者", authorLinks(study.bibliography.authors)],
    ["掲載誌", study.bibliography.journal],
    ["公開日", study.bibliography.publicationDate],
    ["言語", study.bibliography.language],
  ]));
  const keybox = element("div", { className: "keybox" });
  const summary = element("div", { className: "box" });
  const side = element("div", { className: "keybox__side" });
  summary.append(facts([
    ["対象", study.classification.speciesType], ["研究方法", study.classification.studyDesign],
    ["取り入れ方", study.interventions.map(row => label(row.administrationRoute)).join("、")],
    ["確認状態", study.verification.status],
  ]));
  keybox.append(summary, side);
  top.append(keybox);
  fragment.append(overview);

  const design = section("研究対象・デザイン");
  design.append(facts([
    ["対象", study.classification.speciesType],
    ["研究デザイン", study.classification.studyDesign],
    ["参加者数", study.population.participantCount],
    ["解析対象数", study.population.analyzedParticipantCount],
    ["疾患・状態", study.population.diseaseOrCondition],
    ["年齢", study.population.ageDescription],
    ["性別", study.population.sexDescription],
    ["ランダム化", study.classification.randomized],
    ["盲検化", study.classification.blinded],
  ]));
  fragment.append(design);

  const interventions = section("水素条件・比較対象");
  study.interventions.forEach((item, index) => interventions.append(card(`介入 ${index + 1}`, facts([
    ["投与経路", item.administrationRoute],
    ["水素濃度", [item.hydrogenConcentration, item.concentrationUnit].filter(Boolean).join(" ")],
    ["溶存水素濃度", [item.dissolvedHydrogenConcentration, item.dissolvedHydrogenUnit].filter(Boolean).join(" ")],
    ["流量", [item.flowRate, item.flowUnit].filter(Boolean).join(" ")],
    ["1回の時間", item.durationPerSession],
    ["頻度", item.frequency],
    ["総介入期間", item.totalInterventionPeriod],
    ["調製方法", item.preparationMethod],
    ["機器情報", item.deviceInformation],
    ["比較対象", item.comparator],
  ]))));
  fragment.append(interventions);

  const outcomes = section("評価項目と結果");
  study.outcomes.forEach((item) => outcomes.append(card(item.name, facts([
    ["分類", item.classification],
    ["測定方法", item.measurementMethod],
    ["介入群", item.interventionValue],
    ["対照群", item.controlValue],
    ["効果推定", item.effectEstimate],
    ["p値", item.pValue],
    ["信頼区間", item.confidenceInterval],
    ["方向", item.direction],
    ["時点", item.timePoint],
  ]))));
  fragment.append(outcomes);

  const safety = section("安全性");
  safety.append(facts([
    ["有害事象", study.safety?.adverseEvents],
    ["重篤な有害事象", study.safety?.seriousAdverseEvents],
    ["中止・脱落", study.safety?.withdrawals],
    ["安全性の記載", study.safety?.conclusion],
  ]));
  fragment.append(safety);

  const transparency = section("資金提供と利益相反");
  transparency.append(facts([
    ["資金提供", study.researchTransparency?.funding],
    ["利益相反", study.researchTransparency?.conflictOfInterest],
    ["試験登録", study.researchTransparency?.trialRegistration],
    ["登録番号", study.researchTransparency?.registrationNumber],
    ["倫理承認", study.researchTransparency?.ethicsApproval],
  ]));
  fragment.append(transparency);

  const verification = section("検証の根拠");
  verification.append(element("p", { text: study.verification.note }));
  if (!evidence.length) verification.append(element("p", { text: "根拠スニペットは未収録です。" }));
  evidence.forEach((item) => verification.append(card(item.fieldName, facts([
    ["根拠種別", item.sourceType],
    ["セクション", item.section],
    ["位置", item.locator],
    ["短い根拠", item.evidenceSnippet],
    ["権利状態", item.rightsStatus],
    ["検証状態", item.verification.status],
    ["検証メモ", item.verification.note],
  ]))));
  fragment.append(verification);

  const authors = section("著者");
  authors.append(authorLinks(study.bibliography.authors));
  fragment.append(authors);
  const original = section("原典");
  const links = Object.entries(study.bibliography.links)
    .map(([name, url]) => [name, safeHttpUrl(url)])
    .filter(([, url]) => url);
  if (!links.length) {
    original.append(element("p", { text: "原論文リンクは未収録です。" }));
  } else {
    const source = element("a", { className: "btn btn-primary", text: "原典を開く（別タブ）" });
    source.href = links[0][1];
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.append(icon("external"));
    side.append(source);
    const list = element("ul");
    links.forEach(([name, url]) => {
      const item = element("li");
      const anchor = element("a", { text: name });
      anchor.href = url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      item.append(anchor);
      list.append(item);
    });
    original.append(list);
  }
  fragment.append(original);
  for (const [index, section] of [...fragment.children].entries()) {
    section.id = section === original ? "original" : "section-" + (index + 1);
    section.tabIndex = -1;
    if (section.childElementCount === 1 && section.children[0] === section.lastChild) {
      section.append(element("p", { text: "未収録" }));
    }
    const item = element("li");
    const link = element("a", { text: section.querySelector("h2").textContent });
    link.href = "#" + section.id;
    item.append(link);
    entries.append(item);
  }
  container.replaceChildren(top, layout);
  const target = document.getElementById(location.hash.slice(1));
  if (target?.classList.contains("sec")) {
    focusOn(target);
    target.scrollIntoView();
  } else focusOn(title, false);
}

async function loadStudy() {
  const publicId = new URL(location.href).searchParams.get("id");
  if (!publicId) throw new Error("研究のPublic IDが指定されていません。");
  const [studyResponse, evidenceResponse] = await Promise.all([
    fetch(`/api/v1/studies/${encodeURIComponent(publicId)}`),
    fetch(`/api/v1/studies/${encodeURIComponent(publicId)}/evidence`),
  ]);
  const studyPayload = await studyResponse.json();
  const evidencePayload = await evidenceResponse.json();
  if (!studyResponse.ok) throw new Error(studyPayload.error?.message ?? "研究を取得できませんでした。");
  if (!evidenceResponse.ok) throw new Error(evidencePayload.error?.message ?? "根拠を取得できませんでした。");
  document.title = `${studyPayload.data.bibliography.title} · Biomedical Hydrogen Evidence`;
  renderStudy(studyPayload.data, evidencePayload.data.evidence);
  statusElement.textContent = "構造化された研究情報";
}

detailNavigation();
try {
  await loadStudy();
} catch (error) {
  statusElement.textContent = "読み込みエラー";
  container.replaceChildren(stateBox("研究を取得できませんでした", error.message, "cloud-off", [action("再試行する", () => location.reload())], true));
}
