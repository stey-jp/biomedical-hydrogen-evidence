const LABELS = {
  human: "Human",
  animal: "Animal",
  in_vitro: "In-vitro",
  review: "Review",
  other: "Other",
  inhalation: "水素吸入",
  hydrogen_rich_water: "水素水",
  randomized_controlled_trial: "RCT",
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
  return LABELS[value] ?? String(value).replaceAll("_", " ");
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
    list.append(element("dt", { text: term }), detail);
  });
  return list;
}

export function section(title) {
  const node = element("section", { className: "study-section" });
  node.append(element("h2", { text: title }));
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
