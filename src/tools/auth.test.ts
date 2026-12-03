import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { TokenStore } from "../auth.js";
import { writeCredentials } from "../credentials.js";
import { registerAuthTools } from "./auth.js";

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>;

async function withTempConfig<T>(run: () => T | Promise<T>): Promise<T> {
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "mcp-vk-ads-tools-"));
  try {
    return await run();
  } finally {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
  }
}

function captureAuthTools(tokens: TokenStore): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _def: unknown, h: Handler) => {
      handlers.set(name, h);
    },
  } as unknown as McpServer;
  registerAuthTools(server, tokens);
  return handlers;
}

function payload(result: CallToolResult): Record<string, unknown> {
  return JSON.parse((result.content[0] as { text: string }).text);
}

test("auth_status never leaks the secret", async () => {
  await withTempConfig(async () => {
    writeCredentials({
      client_id: "cid",
      client_secret: "very-secret",
      access_token: "access-token-value",
      refresh_token: "refresh-token-value",
      obtained_at: Date.now(),
    });
    const tools = captureAuthTools(new TokenStore(undefined));
    assert.equal(tools.has("start_login"), false);
    assert.equal(tools.has("finish_login"), false);
    assert.equal(tools.has("logout"), false);
    const status = payload(await tools.get("auth_status")!({}));
    const dumped = JSON.stringify(status);
    assert.equal(status.configured, true);
    assert.equal(status.clientId, "cid");
    assert.ok(!dumped.includes("very-secret"));
    assert.ok(!dumped.includes("access-token-value"));
  });
});
