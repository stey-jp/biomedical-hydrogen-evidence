import { addTermFilters } from "../terminology/studies.js";
const SUMMARY_COLUMNS = `
  s.public_id,
  s.title,
  s.publication_year,
  s.record_kind,
  s.verification_status,
  s.updated_at,
  c.species_type,
  c.study_design,
  p.participant_count,
  (SELECT GROUP_CONCAT(DISTINCT i.administration_route) FROM interventions i WHERE i.study_id=s.id) AS administration_routes,
  (
    SELECT GROUP_CONCAT(author_row.display_name, char(31))
    FROM (
      SELECT a.display_name
      FROM study_authors summary_sa
      JOIN authors a ON a.id = summary_sa.author_id
      WHERE summary_sa.study_id = s.id
      ORDER BY summary_sa.author_order
    ) author_row
  ) AS author_names
`;

const NAVI_COLUMNS = `s.public_id,s.publication_year,s.title,s.journal,s.doi,s.pmid,
  s.rights,s.credit,s.free_full_text,s.has_abstract,c.species_type,c.study_design,
  p.condition_canonical,p.disease_or_condition,
  (SELECT json_group_array(json_object('value',a.public_id,'label',a.display_name) ORDER BY sa.author_order)
    FROM study_authors sa JOIN authors a ON a.id=sa.author_id WHERE sa.study_id=s.id) AS authors,
  (SELECT json_group_array(DISTINCT administration_route) FROM interventions WHERE study_id=s.id) AS routes`;

function rows(result) {
  return result?.results ?? [];
}

function encodeCursor(row) {
  if (!row) return null;
  return btoa(`${row.publication_year}:${row.public_id}`)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

export function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const base64 = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const match = /^(\d{4}):([A-Za-z0-9][A-Za-z0-9._-]{0,79})$/u.exec(decoded);
    if (!match) return null;
    return { publicationYear: Number(match[1]), publicId: match[2] };
  } catch {
    return null;
  }
}

export function buildSearchStatement(input) {
  const joins = [
    "JOIN classifications c ON c.study_id = s.id",
    "LEFT JOIN populations p ON p.study_id = s.id",
  ];
  const conditions = ["c.biomedical_relevance = 1"];
  const bindings = [];

  if (input.ftsQuery) {
    joins.push("JOIN study_search ON study_search.rowid = s.id");
    conditions.push("study_search MATCH ?");
    bindings.push(input.ftsQuery);
  }
  if (input.speciesType) {
    conditions.push("c.species_type = ?");
    bindings.push(input.speciesType);
  }
  if (input.studyDesign) {
    conditions.push("c.study_design = ?");
    bindings.push(input.studyDesign);
  }
  if (input.administrationRoute) {
    conditions.push("EXISTS (SELECT 1 FROM interventions route_filter WHERE route_filter.study_id = s.id AND route_filter.administration_route = ?)");
    bindings.push(input.administrationRoute);
  }
  if (input.condition) {
    conditions.push("p.condition_canonical = ?");
    bindings.push(input.condition);
  }
  if (input.authorId) {
    conditions.push("EXISTS (SELECT 1 FROM study_authors author_filter JOIN authors filter_author ON filter_author.id = author_filter.author_id WHERE author_filter.study_id = s.id AND filter_author.public_id = ?)");
    bindings.push(input.authorId);
  }
  if (input.yearFrom) {
    conditions.push("s.publication_year >= ?");
    bindings.push(input.yearFrom);
  }
  if (input.yearTo) {
    conditions.push("s.publication_year <= ?");
    bindings.push(input.yearTo);
  }
  if (input.humanVerifiedOnly) {
    conditions.push("s.verification_status = 'human_verified'");
  }
  if (input.navi && input.freeFullText) conditions.push("s.free_full_text=1");
  if (input.navi && input.hasAbstract) conditions.push("s.has_abstract=1");
  if (input.naviId) {
    conditions.push("s.public_id=?");
    bindings.push(input.naviId);
  }
  addTermFilters(input,conditions,bindings);
  if (input.cursor) {
    conditions.push("((s.publication_year,s.public_id)<(?,?))");
    bindings.push(input.cursor.publicationYear, input.cursor.publicId);
  }

  bindings.push(input.limit + 1);
  return {
    sql: `SELECT ${input.navi ? NAVI_COLUMNS : SUMMARY_COLUMNS}
      FROM ${input.navi ? "navi_studies" : "public_studies"} s
      ${joins.join("\n")}
      WHERE ${conditions.join(" AND ")}
      ORDER BY s.publication_year DESC, s.public_id DESC
      LIMIT ?`,
    bindings,
  };
}

async function runBatch(db, statements) {
  if (typeof db.batch === "function") return db.batch(statements);
  return Promise.all(statements.map((statement) => statement.all()));
}

export function createStudiesRepository(db) {
  if (!db?.prepare) throw new TypeError("A D1 DB binding is required");

  return {
    async search(input) {
      const { sql, bindings } = buildSearchStatement(input);
      const found = rows(await db.prepare(sql).bind(...bindings).all());
      const hasMore = found.length > input.limit;
      const page = hasMore ? found.slice(0, input.limit) : found;
      return {
        rows: page,
        nextCursor: hasMore ? encodeCursor(page.at(-1)) : null,
      };
    },

    async getByPublicId(publicId) {
      const study = await db.prepare(`
        SELECT
          s.id AS internal_id, s.public_id, s.title, s.doi, s.pmid, s.pmcid,
          s.journal, s.publication_year, s.publication_date, s.language,
          s.publisher, s.source_url, s.doi_url, s.pubmed_url, s.pmc_url,
          s.record_kind, s.verification_status, s.created_at, s.updated_at,
          c.biomedical_relevance, c.species_type, c.study_design, c.randomized,
          c.blinded, c.prospective, c.peer_reviewed,
          p.participant_count, p.analyzed_participant_count, p.age_description,
          p.sex_description, p.disease_or_condition, p.condition_canonical,
          p.inclusion_criteria, p.exclusion_criteria
        FROM public_studies s
        JOIN classifications c ON c.study_id = s.id
        LEFT JOIN populations p ON p.study_id = s.id
        WHERE s.public_id = ?
      `).bind(publicId).first();
      if (!study) return null;

      const id = study.internal_id;
      const statements = [
        db.prepare(`SELECT a.public_id, a.display_name, a.orcid, sa.author_order
          FROM study_authors sa JOIN authors a ON a.id = sa.author_id
          WHERE sa.study_id = ? ORDER BY sa.author_order`).bind(id),
        db.prepare(`SELECT id, molecular_hydrogen, administration_route,
          hydrogen_concentration, concentration_unit, flow_rate, flow_unit,
          dissolved_hydrogen_concentration, dissolved_hydrogen_unit, dose,
          duration_per_session, frequency, total_intervention_period,
          preparation_method, device_information, comparator
          FROM interventions WHERE study_id = ? ORDER BY id`).bind(id),
        db.prepare(`SELECT id, name, classification, measurement_method,
          intervention_value, control_value, effect_estimate, p_value,
          confidence_interval, statistically_significant, direction, time_point
          FROM outcomes WHERE study_id = ? ORDER BY id`).bind(id),
        db.prepare(`SELECT entity_type, entity_id, field_name, original_value,
          original_unit, normalized_value, normalized_unit
          FROM normalized_numeric_values WHERE study_id = ? ORDER BY id`).bind(id),
        db.prepare(`SELECT adverse_events, serious_adverse_events, withdrawals, safety_conclusion
          FROM safety WHERE study_id = ?`).bind(id),
        db.prepare(`SELECT funding, conflict_of_interest, trial_registration,
          registration_number, ethics_approval
          FROM research_transparency WHERE study_id = ?`).bind(id),
        db.prepare(`SELECT field_name, status, note, verified_at
          FROM field_verifications WHERE study_id = ? ORDER BY field_name`).bind(id),
      ];
      const results = await runBatch(db, statements);
      return {
        study,
        authors: rows(results[0]),
        interventions: rows(results[1]),
        outcomes: rows(results[2]),
        numericValues: rows(results[3]),
        safety: rows(results[4])[0] ?? null,
        transparency: rows(results[5])[0] ?? null,
        verifications: rows(results[6]),
      };
    },

    async getEvidence(publicId) {
      const result = await db.prepare(`
        SELECT
          s.public_id,
          ep.id AS evidence_id,
          ep.field_name, ep.source_document, ep.source_type, ep.section,
          ep.page_number, ep.locator, ep.evidence_snippet, ep.source_license,
          ep.rights_status, ep.created_at,
          fv.status AS verification_status, fv.note, fv.verified_at
        FROM public_studies s
        LEFT JOIN evidence_provenance ep ON ep.study_id = s.id
        LEFT JOIN field_verifications fv
          ON fv.study_id = s.id AND fv.field_name = ep.field_name
        WHERE s.public_id = ?
        ORDER BY ep.field_name, ep.id
      `).bind(publicId).all();
      const found = rows(result);
      if (!found.length) return null;
      return found.filter((row) => row.evidence_id !== null);
    },

    async getFilters() {
      const statements = [
        db.prepare("SELECT DISTINCT species_type AS value FROM classifications JOIN public_studies ON id=study_id ORDER BY value"),
        db.prepare("SELECT DISTINCT study_design AS value FROM classifications JOIN public_studies ON id=study_id ORDER BY value"),
        db.prepare("SELECT DISTINCT administration_route AS value FROM interventions i JOIN public_studies s ON s.id=i.study_id ORDER BY value"),
        db.prepare("SELECT DISTINCT condition_canonical AS value, disease_or_condition AS label FROM populations JOIN public_studies ON id=study_id WHERE condition_canonical IS NOT NULL ORDER BY value"),
        db.prepare("SELECT MIN(publication_year) AS year_min, MAX(publication_year) AS year_max FROM public_studies"),
        db.prepare(`SELECT a.public_id AS value, a.display_name AS label, COUNT(DISTINCT sa.study_id) AS study_count
          FROM authors a
          JOIN study_authors sa ON sa.author_id = a.id
          JOIN public_studies ps ON ps.id = sa.study_id
          WHERE a.public_id IS NOT NULL
          GROUP BY a.id
          ORDER BY a.display_name COLLATE NOCASE, a.id`),
      ];
      const result = await runBatch(db, statements);
      return {
        speciesTypes: rows(result[0]),
        studyDesigns: rows(result[1]),
        administrationRoutes: rows(result[2]),
        conditions: rows(result[3]),
        years: rows(result[4])[0] ?? { year_min: null, year_max: null },
        authors: rows(result[5]),
      };
    },

    async listAuthors(input) {
      const conditions = ["a.public_id IS NOT NULL"];
      const bindings = [];
      if (input.query) {
        conditions.push(`(
          a.display_name LIKE ? ESCAPE '\\' COLLATE NOCASE
          OR COALESCE(a.native_name, '') LIKE ? ESCAPE '\\' COLLATE NOCASE
          OR COALESCE(a.orcid, '') LIKE ? ESCAPE '\\' COLLATE NOCASE
        )`);
        const pattern = `%${input.query.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
        bindings.push(pattern, pattern, pattern);
      }
      bindings.push(input.limit);
      return rows(await db.prepare(`
        SELECT
          a.public_id, a.display_name, a.native_name, a.orcid,
          COUNT(DISTINCT sa.study_id) AS study_count,
          (
            SELECT CASE
              WHEN aa.department IS NULL THEN af.name
              ELSE aa.department || ', ' || af.name
            END
            FROM author_affiliations aa
            JOIN affiliations af ON af.id = aa.affiliation_id
            WHERE aa.author_id = a.id AND (aa.study_id IS NULL OR aa.study_id IN (SELECT id FROM public_studies))
            ORDER BY aa.is_current DESC, aa.id DESC
            LIMIT 1
          ) AS primary_affiliation
        FROM authors a
        JOIN study_authors sa ON sa.author_id = a.id
        JOIN public_studies ps ON ps.id=sa.study_id
        WHERE ${conditions.join(" AND ")}
        GROUP BY a.id
        ORDER BY a.display_name COLLATE NOCASE, a.id
        LIMIT ?
      `).bind(...bindings).all());
    },

    async getAuthorByPublicId(publicId) {
      const author = await db.prepare(`
        SELECT id AS internal_id, public_id, display_name, given_name, family_name, native_name,
          orcid, profile_url, created_at, updated_at
        FROM authors
        WHERE public_id = ? AND EXISTS (SELECT 1 FROM study_authors sa JOIN public_studies ps ON ps.id=sa.study_id WHERE sa.author_id=authors.id)
      `).bind(publicId).first();
      if (!author) return null;

      const id = author.internal_id;
      delete author.internal_id;
      const statements = [
        db.prepare(`SELECT
            af.name, af.ror_id, af.city, af.region, af.country_code, af.website_url,
            aa.department, aa.role_title, aa.start_year, aa.end_year, aa.is_current,
            aa.source_url, aa.verification_status, aa.verified_at,
            s.public_id AS study_public_id, s.title AS study_title, s.publication_year
          FROM author_affiliations aa
          JOIN affiliations af ON af.id = aa.affiliation_id
          LEFT JOIN public_studies s ON s.id = aa.study_id
          WHERE aa.author_id = ? AND (aa.study_id IS NULL OR s.id IS NOT NULL)
          ORDER BY aa.is_current DESC, s.publication_year DESC, aa.id DESC`).bind(id),
        db.prepare(`SELECT contact_type, label, contact_value, is_primary,
            source_url, verification_status, verified_at
          FROM author_contacts
          WHERE author_id = ? AND is_public = 1
          ORDER BY is_primary DESC, id`).bind(id),
        db.prepare(`SELECT s.public_id, s.title, s.journal, s.publication_year,
            s.verification_status, sa.author_order
          FROM study_authors sa
          JOIN public_studies s ON s.id = sa.study_id
          JOIN classifications c ON c.study_id = s.id AND c.biomedical_relevance = 1
          WHERE sa.author_id = ?
          ORDER BY s.publication_year DESC, s.public_id DESC`).bind(id),
      ];
      const result = await runBatch(db, statements);
      return {
        author,
        affiliations: rows(result[0]),
        contacts: rows(result[1]),
        studies: rows(result[2]),
      };
    },
  };
}
