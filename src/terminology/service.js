import { Conflict, input, parse, search, naviSearch } from "./schema.js";
import { dictionary } from "./store.js";
import { interpret } from "./interpret.js";
import { coverage, studyMatches } from "./studies.js";
import { ValidationError } from "../utils/validation.js";

export function terminologyService(db, studies) {
  async function analyze(body, suggest) {
    const data = parse(input, body);
    return interpret(await dictionary(db, data.locale), data, suggest);
  }
  return {
    suggest: (body) => analyze(body, true),
    normalize: (body) => analyze(body, false),
    async sources() {
      return (await dictionary(db)).sources();
    },
    async terminology(id, language) {
      return (await dictionary(db, language)).detail(id);
    },
    async listTerms(kind, params) {
      return (await dictionary(db, params.locale)).list(kind, params);
    },
    async searchStudies(body, navi = false) {
      const data = parse(navi ? naviSearch : search, body);
      const dict = await dictionary(db, data.locale);
      if (data.cursor) {
        const match = /^([a-f0-9]{16})\.([A-Za-z0-9_-]+)$/.exec(data.cursor);
        if (!match) throw new ValidationError("Invalid cursor.");
        if (match[1] !== dict.version) throw new Conflict("cursor_expired");
        data.cursor = match[2];
      }
      const normalized = await interpret(dict, data.keywordOnly ? { ...data, query: "" } : data);
      if (data.keywordOnly) normalized.remainingQuery = data.query ?? "";
      const filters = {
        ...data,
        groups: normalized.groups,
        administrationRoute: normalized.administrationRoute,
        query: normalized.remainingQuery,
        version: dict.version,
        navi,
      };
      const result = await studies.searchPage(filters);
      result.query.original = data.query ?? "";
      result.query.interpretation = normalized;
      if (result.pagination.nextCursor)
        result.pagination.nextCursor = dict.version + "." + result.pagination.nextCursor;
      result.meta = await coverage(db, dict, filters);
      if (navi) {
        return {
          data: result.data,
          nextCursor: result.pagination.nextCursor,
          preparing: result.meta.corpusState === "empty",
          meta: result.meta,
        };
      }
      await studyMatches(db, dict, result.data);
      return result;
    },
  };
}
