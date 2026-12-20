export async function jsonBody(request, maxBodyBytes) {
  const type = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/json") throw new TypeError("content-type must be application/json");
  const tooLarge = () => new RangeError("request body is too large");
  if (Number(request.headers.get("content-length")) > maxBodyBytes) throw tooLarge();
  if (!request.body) throw new TypeError("request body is required");
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxBodyBytes) throw tooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  let value;
  try {
    value = JSON.parse(text + decoder.decode());
  } catch {
    throw new SyntaxError("request body must contain valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("request body must be an object");
  }
  return value;
}
