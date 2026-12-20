// Explicit projection. Only the approved bibliography is eligible for Navi.
export function naviCard(row) {
  const authors = JSON.parse(row.authors);
  const pubmed = /^[1-9]\d{0,9}$/.test(row.pmid);
  const doi = /^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/i.test(row.doi) && !/\/\.{1,2}(?:\/|$)/.test(row.doi);
  if (
    (!pubmed && !doi) ||
    /fixture|synthetic|test only|\[Title unavailable\]/i.test(row.title) ||
    (row.rights === "cc_by" &&
      (!authors.length ||
        !row.credit.includes(authors.map((a) => a.label).join(", ")) ||
        !/CC BY https:\/\/creativecommons\.org\/licenses\/by\/(?:[1-4]\.0|2\.5)\/$/.test(row.credit))) ||
    (row.rights === "cc0" && !row.credit.endsWith("https://creativecommons.org/publicdomain/zero/1.0/"))
  ) {
    throw new Error("Invalid publication grant");
  }
  return {
    publicId: row.public_id,
    title: row.title,
    publicationYear: row.publication_year,
    journal: row.journal ?? "",
    naviApproved: true,
    recordKind: "published",
    verificationStatus: "unverified",
    rightsStatus: row.rights,
    credit: row.credit,
    source: pubmed ? "https://pubmed.ncbi.nlm.nih.gov/" + row.pmid + "/" : "https://doi.org/" + row.doi,
    authors,
    speciesType: row.species_type,
    studyDesign: row.study_design,
    freeFullText: Boolean(row.free_full_text),
    hasAbstract: Boolean(row.has_abstract),
    administrationRoutes: JSON.parse(row.routes),
    condition: row.condition_canonical
      ? {
          value: row.condition_canonical,
          label: row.disease_or_condition || row.condition_canonical,
        }
      : null,
  };
}

export async function naviFilters(db) {
  const authors = await db
    .prepare(
      `SELECT DISTINCT a.public_id AS value, a.display_name AS label
    FROM navi_studies s JOIN study_authors sa ON sa.study_id=s.id JOIN authors a ON a.id=sa.author_id
    ORDER BY label,value LIMIT 100`,
    )
    .all();
  const conditions = await db
    .prepare(
      `SELECT p.condition_canonical AS value,
    min(coalesce(nullif(p.disease_or_condition,''),p.condition_canonical)) AS label
    FROM navi_studies s JOIN populations p ON p.study_id=s.id
    WHERE p.condition_canonical IS NOT NULL GROUP BY p.condition_canonical ORDER BY label,value LIMIT 100`,
    )
    .all();
  return { naviApproved: true, authors: authors.results, conditions: conditions.results };
}
