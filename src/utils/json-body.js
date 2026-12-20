import { ValidationError } from "./validation.js";

export async function readBody(request) {
  const invalid = new ValidationError("Invalid JSON request.");
  if (
    !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "") ||
    Number(request.headers.get("content-length")) > 16384 ||
    !request.body
  )
    throw invalid;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0,
    text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16384) {
        void reader.cancel();
        throw invalid;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    throw invalid;
  }
}
