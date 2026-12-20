import { detailNavigation } from "./navigation.js";
import { focusOn, stateBox, action } from "./ui.js";
import { element, safeHttpUrl, facts as formatFacts, section } from "./dom.js";

const container = document.querySelector("#author-profile");
const statusElement = document.querySelector("#author-status");

const LABELS = {
  email: "メール",
  institutional_profile: "研究機関プロフィール",
  website: "Webサイト",
  other: "その他",
  human_verified: "人が確認済み",
  source_recorded: "出典を記録済み",
  unverified: "未確認",
};

function label(value) {
  if (value === null || value === undefined || value === "") return "未収録";
  return LABELS[value] ?? String(value).replaceAll("_", " ");
}

const facts = items => formatFacts(items, label);

function link(text, href) {
  const anchor = element("a", { text });
  anchor.href = href;
  if (/^https?:/u.test(href)) anchor.rel = "noopener noreferrer";
  return anchor;
}

function sourceLink(url) {
  const safeUrl = safeHttpUrl(url);
  return safeUrl ? link("出典を確認", safeUrl) : document.createTextNode("出典未収録");
}

function contactValue(contact) {
  if (contact.type === "email" && /^[^\s@]+@[^\s@]+$/u.test(contact.value)) {
    return link(contact.value, `mailto:${contact.value}`);
  }
  const safeUrl = safeHttpUrl(contact.value);
  return safeUrl ? link(contact.value, safeUrl) : document.createTextNode(contact.value);
}

function renderAuthor(author) {
  const fragment = element("div", { className: "container" });
  const badges = element("div", { className: "tags" });
  badges.append(element("span", { className: "tag", text: `収録研究 ${author.studies.length}件` }));
  if (author.orcid) badges.append(element("span", { className: "tag", text: `ORCID ${author.orcid}` }));
  fragment.append(element("h1", { className: "study-title", text: author.name }), badges);
  if (author.nativeName && author.nativeName !== author.name) {
    fragment.append(element("p", { className: "lead", text: author.nativeName }));
  }

  const overview = section("著者情報");
  const orcidUrl = author.orcid ? safeHttpUrl(`https://orcid.org/${author.orcid}`) : null;
  const profileUrl = safeHttpUrl(author.profileUrl);
  overview.append(facts([
    ["著者ID", author.publicId],
    ["名", author.givenName],
    ["姓", author.familyName],
    ["ORCID", orcidUrl ? link(author.orcid, orcidUrl) : author.orcid],
    ["プロフィール", profileUrl ? link("外部プロフィール", profileUrl) : null],
  ]));
  const filterLink = link("この著者の研究だけを検索", `/?authorId=${encodeURIComponent(author.publicId)}`);
  const filterParagraph = element("p");
  filterParagraph.append(filterLink);
  overview.append(filterParagraph);

  const affiliations = section("所属");
  if (!author.affiliations.length) {
    affiliations.append(element("p", { className: "empty-state", text: "所属は未収録です。" }));
  } else {
    const list = element("div", { className: "card-list" });
    author.affiliations.forEach((affiliation) => {
      const card = element("article", { className: "data-card" });
      card.append(element("h3", { text: affiliation.name }));
      const study = affiliation.study
        ? link(`${affiliation.study.publicationYear} · ${affiliation.study.title}`, `/study?id=${encodeURIComponent(affiliation.study.publicId)}`)
        : (affiliation.isCurrent ? "現所属として収録" : null);
      card.append(facts([
        ["部門", affiliation.department],
        ["役職", affiliation.roleTitle],
        ["所在地", [affiliation.city, affiliation.region, affiliation.countryCode].filter(Boolean).join("、")],
        ["関連研究", study],
        ["確認状態", label(affiliation.verificationStatus)],
        ["出典", sourceLink(affiliation.sourceUrl)],
      ]));
      list.append(card);
    });
    affiliations.append(list);
  }

  const contacts = section("公開連絡先");
  contacts.append(element("p", { className: "contact-notice", text: author.contactNotice }));
  if (!author.contacts.length) {
    contacts.append(element("p", { className: "empty-state", text: "公開連絡先は未収録です。" }));
  } else {
    author.contacts.forEach((contact) => contacts.append(facts([
      [contact.label || label(contact.type), contactValue(contact)],
      ["確認状態", label(contact.verificationStatus)],
      ["出典", sourceLink(contact.sourceUrl)],
    ])));
  }

  const studies = section(`この著者の収録研究（${author.studies.length}件）`);
  if (!author.studies.length) {
    studies.append(element("p", { className: "empty-state", text: "公開中の収録研究はありません。" }));
  } else {
    author.studies.forEach((study) => {
      const card = element("article", { className: "mini-study" });
      const heading = element("h3");
      heading.append(link(study.title, `/study?id=${encodeURIComponent(study.publicId)}`));
      heading.firstChild.className = "t";
      const meta = element("div", { className: "tags" });
      for (const text of [study.publicationYear, study.journal, `著者順 ${study.authorOrder}`].filter(Boolean)) {
        meta.append(element("span", { className: "tag", text }));
      }
      card.append(heading, meta);
      studies.append(card);
    });
  }
  const layout = element("div", { className: "author-layout" });
  const profile = element("div");
  profile.append(overview, affiliations, contacts);
  layout.append(profile, studies);
  fragment.append(layout);
  container.replaceChildren(fragment);
  focusOn(fragment.querySelector("h1"), false);
}

async function loadAuthor() {
  const publicId = new URL(location.href).searchParams.get("id");
  if (!publicId) throw new Error("著者IDが指定されていません。");
  const response = await fetch(`/api/v1/authors/${encodeURIComponent(publicId)}`);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message ?? "著者を取得できませんでした。");
  document.title = `${payload.data.name} · Biomedical Hydrogen Evidence`;
  renderAuthor(payload.data);
  statusElement.textContent = "著者プロフィール";
}

detailNavigation();
try {
  await loadAuthor();
} catch (error) {
  statusElement.textContent = "読み込みエラー";
  container.replaceChildren(stateBox("著者を取得できませんでした", error.message, "cloud-off", [action("再試行する", () => location.reload())], true));
}
