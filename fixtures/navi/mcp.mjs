export function rpc(name, args) {
  const version = "2026-07-28";
  const method = name ? "tools/call" : "tools/list";
  const headers = { "mcp-protocol-version": version, "mcp-method": method };
  const params = {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientInfo": { name: "navi-contract", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  };
  if (name) {
    headers["mcp-name"] = name;
    Object.assign(params, { name, arguments: args });
  }
  return ["/mcp", { jsonrpc: "2.0", id: 1, method, params }, headers];
}
