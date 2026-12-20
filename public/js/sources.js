const status = document.querySelector("#release");
function element(tag, text, url) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (url?.startsWith("https://")) node.href = url;
  return node;
}
try {
  const response = await fetch("/api/v1/meta/sources");
  if (!response.ok) throw new Error();
  const { data, dictionaryVersion } = await response.json();
  status.textContent = "辞書版 " + dictionaryVersion;
  for (const source of data) {
    const card = document.createElement("article");
    card.className = "result-card";
    const title = document.createElement("h2");
    title.append(element("a", source.title, source.url));
    card.append(
      title,
      element("p", source.publisher + " · " + source.version.replaceAll(",", ", ")),
      element("p", "取得日 " + source.retrieved),
      element("p", source.changes),
      element("a", source.license, source.licenseUrl),
    );
    document.querySelector("#sources").append(card);
  }
} catch {
  status.textContent = "出典を取得できませんでした。時間をおいて再度お試しください。";
}
