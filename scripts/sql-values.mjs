export function sqlValue(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Non-finite numbers cannot be written to SQL");
    return String(value);
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function jsonValue(value) {
  return sqlValue(JSON.stringify(value));
}

export function studyId(publicId) {
  return `(SELECT id FROM studies WHERE public_id = ${sqlValue(publicId)})`;
}
