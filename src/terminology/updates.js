// Weekly metadata checks only. No clinical content, user input or activation.
const headers = { "user-agent": "BHE/1.0 (https://github.com/stey-jp/biomedical-hydrogen-evidence)" };
export async function checkReleases(db, fetcher = fetch) {
  const current = await db
    .prepare("SELECT sources FROM dictionary_versions JOIN dictionary_active USING(version)")
    .first();
  if (!current) return;
  const ledger = new Map(JSON.parse(current.sources).map((x) => [x.id, x]));
  async function get(url) {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("Source unavailable");
    return response;
  }
  const checks = {
    async mondo(s) {
      const info = await (
        await get("https://api.github.com/repos/monarch-initiative/mondo/releases/latest")
      ).json();
      return info.tag_name === "v" + s.version;
    },
    async symp(s) {
      const info = await (
        await get(
          "https://api.github.com/repos/DiseaseOntology/SymptomOntology/commits?path=src/ontology/symp.obo&per_page=1",
        )
      ).json();
      // A revision can change without changing the projected labels.
      const data = await (
        await get(
          "https://raw.githubusercontent.com/DiseaseOntology/SymptomOntology/" +
            info[0].sha +
            "/src/ontology/symp.obo",
        )
      ).arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", data);
      return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("") === s.checksum;
    },
    async nando(s) {
      const page = await (await get("https://nanbyodata.jp/download/")).text();
      return (
        [...page.matchAll(/href="(\d{4}-\d\d-\d\d)\/"/g)]
          .map((x) => x[1])
          .sort()
          .at(-1) === s.version
      );
    },
    async mesh(s) {
      const page = await (await get("https://nlmpubs.nlm.nih.gov/projects/mesh/MESH_FILES/xmlmesh/")).text();
      return (
        [...page.matchAll(/href="desc(\d+)\.xml"/g)]
          .map((x) => x[1])
          .sort()
          .at(-1) === s.version
      );
    },
    async mhlw(s) {
      const page = await (
        await get("https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/0000084783.html")
      ).text();
      const files = [...page.matchAll(/href="([^"]+\.xlsx)"[^>]*>\s*指定難病病名一覧表/g)];
      return files.length === 1 && new URL(files[0][1], s.url).href === s.download;
    },
    async wikidata(s) {
      const pairs = s.version.split(",").map((value) => value.slice("WIKIDATA:".length).split("@"));
      const ids = pairs.map(([id]) => id).join("|");
      const response = await get(
        "https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=info&ids=" +
          encodeURIComponent(ids),
      );
      const data = await response.json();
      return pairs.every(([id, rev]) => String(data.entities[id]?.lastrevid) === rev);
    },
  };
  for (const [source, check] of Object.entries(checks)) {
    if (!ledger.has(source)) continue;
    let state = "unknown";
    try {
      state = (await check(ledger.get(source))) ? "current" : "review";
    } catch {
      /* Retain active data. */
    }
    await db
      .prepare(
        "INSERT OR REPLACE INTO dictionary_checks(source,state,checked_at) VALUES (?,?,CURRENT_TIMESTAMP)",
      )
      .bind(source, state)
      .run();
  }
}
