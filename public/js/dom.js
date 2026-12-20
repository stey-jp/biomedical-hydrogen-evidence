const LABELS = {
  human: "人",
  animal: "動物",
  in_vitro: "細胞",
  review: "総説",
  other: "その他",
  inhalation: "水素吸入",
  case_report: "症例報告",
  observational: "観察研究",
  bath: "水素風呂",
  saline: "水素を含む生理食塩水",
  injection: "注射",
  topical: "外用",
  dialysis: "透析",
  hydrogen_rich_water: "水素水",
  randomized_controlled_trial: "ランダム化比較試験",
  human_verified: "人が確認済み",
  machine_checked: "モデル間一致を確認",
  needs_human_review: "人による確認が必要",
  machine_extracted: "機械抽出",
  unverified: "未確認",
  disputed: "見解相違あり",
};

export function label(value) {
  if (value === null || value === undefined || value === "") return "未収録";
  if (typeof value === "boolean") return value ? "はい" : "いいえ";
  return Object.hasOwn(LABELS, value) ? LABELS[value] : String(value).replaceAll("_", " ");
}

export function element(tag, { className, text } = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function safeHttpUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function facts(items, format = label) {
  const list = element("dl", { className: "facts" });
  items.forEach(([term, description]) => {
    const detail = element("dd");
    if (description instanceof Node) detail.append(description);
    else detail.textContent = format(description);
    const row = element("div");
    row.append(element("dt", { text: term }), detail);
    list.append(row);
  });
  return list;
}

export function section(title) {
  const node = element("section", { className: "study-section sec" });
  node.append(element("h2", { className: "h-sec accent-line", text: title }));
  return node;
}

// A slower search should not replace a newer one, even if JSON parsing has started.
export function latestRequest() {
  let current;
  return () => {
    current?.abort();
    current = new AbortController();
    return current.signal;
  };
}
