// Batch one page at a time. Share pending translations across review and publication
// screens, but keep the result on its private row, separate from public cards.
export function createTitleTranslations(api, text) {
  const pending = new Map();
  const requests = new WeakMap();

  function load(rows) {
    const missing = rows.filter(row => !row.translatedTitle && !requests.has(row));
    const unique = new Map(missing.map(row => [row.candidateKey, row]));
    const fresh = [...unique.values()].filter(row => pending.get(row.candidateKey)?.title !== row.title);
    if (fresh.length) {
      const batch = api("/api/review/v1/translations/titles", {
        method: "POST",
        body: JSON.stringify({ candidateKeys: fresh.map(row => row.candidateKey) }),
      }).then(({ data }) => new Map(data.map(item => [item.candidateKey, item])))
        .catch(error => new Map(fresh.map(row => [row.candidateKey, { errorCode: error.code }])));
      for (const { candidateKey, title } of fresh) {
        const result = batch.then(items => {
          if (pending.get(candidateKey)?.result === result) pending.delete(candidateKey);
          return items.get(candidateKey);
        });
        pending.set(candidateKey, { title, result });
      }
    }
    for (const row of missing) {
      requests.set(row, pending.get(row.candidateKey).result.then(item => {
        row.translatedTitle = item?.translatedText ?? "";
        return item?.errorCode;
      }));
    }
  }

  function render(row, privateLabel = "日本語参考訳") {
    const box = text("section", "", "title-translation");
    const label = text("span", privateLabel, "translation-label");
    const value = text("p", "", "translation-pending");
    value.lang = "ja";
    box.append(label, value);
    async function update() {
      value.textContent = "翻訳を読み込んでいます…";
      load([row]);
      const error = row.translatedTitle ? null : await requests.get(row);
      if (row.translatedTitle) {
        value.className = "";
        value.textContent = row.translatedTitle;
        return;
      }
      value.textContent = error === "translation_disabled"
        ? "翻訳APIの設定後に日本語訳を表示します。"
        : "日本語訳を取得できませんでした。";
      const retry = text("button", "再試行", "translation-retry");
      retry.type = "button";
      retry.onclick = () => {
        retry.remove();
        requests.delete(row);
        update();
      };
      box.append(retry);
    }
    update();
    return box;
  }

  return { load, render };
}
