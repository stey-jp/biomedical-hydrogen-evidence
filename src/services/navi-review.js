import { sha256 } from "../utils/hash.js";
import { ValidationError, optionalBoolean, optionalEnum, optionalInteger } from "../utils/validation.js";
import { normalizeStructuredTerm } from "../search/normalize.js";
import { validateSearchInput } from "./studies.js";

const aliases = new Map([
  ["糖尿病", "diabetes"], ["高血圧", "hypertension"], ["不眠症", "insomnia"], ["不眠", "insomnia"],
  ["疲労", "fatigue"], ["がん", "cancer"], ["ガン", "cancer"], ["癌", "cancer"],
  ["酸化ストレス", "oxidative_stress"], ["アルツハイマー病", "alzheimer"],
  ["脳梗塞", "cerebral_infarction"], ["関節リウマチ", "rheumatoid_arthritis"],
]);

function required(value, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\p{Cc}/u.test(value)) {
    throw new ValidationError("入力内容を確認してください。");
  }
  return value.trim();
}

function displayText(value) {
  const text = required(value, 1000);
  if (/[@<>]|fixture|synthetic author|test only|\[Title unavailable\]/iu.test(text)) {
    throw new ValidationError("掲載対象外のデータです。");
  }
  return text;
}

function source(row) {
  if (/^[1-9]\d{0,9}$/u.test(row.pmid)) return `https://pubmed.ncbi.nlm.nih.gov/` + row.pmid + "/";
  if (/^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/iu.test(row.doi) && !/\/\.{1,2}(?:\/|$)/u.test(row.doi)) {
    return "https://doi.org/" + row.doi;
  }
  return null;
}

export async function listNaviCandidates(db, params) {
  const status = optionalEnum(params.get("status"), "status", ["pending", "active", "all"]) ?? "all";
  const offset = optionalInteger(params.get("offset"), "offset", { min: 0, max: 1000000 }) ?? 0;
  const query = params.get("query") ? required(params.get("query")) : "";
  const candidates = db.prepare(`SELECT c.candidate_key,c.title,c.publication_year,c.pmid,c.doi,c.journal,p.public_id,
    (SELECT json_group_array(json_object('provider',s.source,'rights',s.rights_status,'license',s.source_license))
      FROM candidate_sources s WHERE s.candidate_id=c.id) AS provenance
    FROM study_candidates c LEFT JOIN navi_publications p ON p.candidate_id=c.id
    WHERE c.review_status='include' AND (?='all' OR (p.public_id IS NOT NULL)=(?='active'))
    AND (?='' OR instr(lower(c.title),lower(?)) OR c.pmid=? OR lower(c.doi)=lower(?))
    ORDER BY c.publication_year DESC,c.id DESC LIMIT 21 OFFSET ?`)
    .bind(status, status, query, query, query, query, offset);
  const [rows, totals] = await db.batch([candidates, db.prepare(`SELECT
    (SELECT count(*) FROM study_candidates WHERE review_status='include') AS included,
    (SELECT count(*) FROM navi_publications) AS active`)]);
  const { included, active } = totals.results[0];
  return {
    counts: { pending: included - active, active },
    data: rows.results.slice(0, 20).map(row => ({
      candidateKey: row.candidate_key, title: row.title, publicationYear: row.publication_year,
      journal: row.journal, source: source(row), publicId: row.public_id, sources: JSON.parse(row.provenance),
    })),
    hasMore: rows.results.length > 20,
  };
}

async function project(row, input) {
  if (!source(row) || !row.publication_year || /fixture|synthetic|test only/iu.test(row.candidate_key + " " + row.title)) {
    throw new ValidationError("原題・発行年・PMIDまたはDOIの揃った実論文のみ掲載できます。");
  }
  const title = displayText(row.title);
  const authors = await Promise.all(JSON.parse(row.authors_json || "[]").map(async name => {
    const label = displayText(typeof name === "string" ? name : name.name);
    return { value: "AUT-" + (await sha256(label.normalize("NFKC").toLowerCase())).slice(0, 24), label };
  }));
  const fields = validateSearchInput({ speciesType: input.speciesType, administrationRoute: input.administrationRoute });
  const studyDesign = optionalEnum(input.studyDesign, "studyDesign", ["randomized_controlled_trial", "review", "case_report"]);
  const label = input.condition ? displayText(required(input.condition, 120)) : "";
  const canonical = aliases.get(label) ?? normalizeStructuredTerm(label);
  if (label && !/^[\p{L}\p{N}_.-]{1,120}$/u.test(canonical)) throw new ValidationError("病名・症状は1つ入力してください。");

  const rights = required(input.license);
  let credit, rightsStatus;
  if (rights === "public_domain") {
    rightsStatus = rights;
    credit = "パブリックドメイン";
  } else if (rights === "cc0") {
    rightsStatus = rights;
    credit = "CC0 1.0 https://creativecommons.org/publicdomain/zero/1.0/";
  } else if (/^cc_by_(?:[1-4]\.0|2\.5)$/u.test(rights) && authors.length) {
    rightsStatus = "cc_by";
    credit = "CC BY https://creativecommons.org/licenses/by/" + rights.slice(6) + "/";
  } else throw new ValidationError("書誌の再掲載条件を確認してください。CC BYには著者名が必要です。");

  return {
    publicId: "NAV-" + (await sha256(row.candidate_key)).slice(0, 24),
    naviApproved: true, recordKind: "published", title, publicationYear: row.publication_year,
    journal: row.journal ? displayText(row.journal) : "", source: source(row), authors,
    verificationStatus: "unverified", rightsStatus,
    credit: displayText(["書誌出典　Biomedical Hydrogen Evidence", rightsStatus === "cc_by" && authors.map(a => a.label).join(", "), credit].filter(Boolean).join(" · ")),
    condition: label ? { value: canonical, label } : null,
    speciesType: fields.speciesType, studyDesign,
    freeFullText: optionalBoolean(input.freeFullText, "freeFullText") || undefined,
    hasAbstract: optionalBoolean(input.hasAbstract, "hasAbstract") || undefined,
    administrationRoutes: fields.administrationRoute ? [fields.administrationRoute] : [],
  };
}

export async function decideNavi(db, input, commit, origin) {
  const key = required(input.candidateKey, 512);
  const reviewer = required(input.reviewer);
  const action = optionalEnum(required(input.action), "action", ["approve", "revoke"]);
  const row = await db.prepare(`SELECT c.candidate_key,c.title,c.pmid,c.doi,c.publication_year,c.journal,
    c.authors_json,c.navi_revision,p.card FROM study_candidates c
    LEFT JOIN navi_publications p ON p.candidate_id=c.id
    WHERE c.candidate_key=? AND c.review_status='include'`).bind(key).first();
  if (!row || Boolean(row.card) !== (action === "revoke")) return null;
  const card = row.card ? JSON.parse(row.card) : await project(row, input);
  const hash = await sha256(JSON.stringify([origin, key, row.navi_revision, action, reviewer, card]));
  if (!commit) return { data: card, hash };
  if (input.confirm !== true || input.confirmHash !== hash) return null;
  const terms = [card.title, card.condition?.value, card.condition?.label, card.journal,
    ...card.authors.map(a => a.label), ...card.administrationRoutes, card.speciesType, card.studyDesign]
    .filter(Boolean).join(" ").normalize("NFKC");
  // One conditional statement. The audit event, FTS and active projection commit together.
  const saved = await db.prepare(`INSERT INTO navi_events(candidate_id,action,reviewer,confirmed_hash,card,terms)
    SELECT id,?,?,?,?,? FROM study_candidates WHERE candidate_key=? AND review_status='include' AND navi_revision=?
    RETURNING action`).bind(action, reviewer, hash, JSON.stringify(card), action === "approve" ? terms : "", key, row.navi_revision).first();
  return saved ? { action, publicId: card.publicId } : null;
}
