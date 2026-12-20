export function key(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘ʼ`]/gu, "'")
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96))
    .replace(/\s+/gu, " ")
    .trim();
}
