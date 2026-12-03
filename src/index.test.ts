import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function connectToServer(overrides: Record<string, string | undefined> = {}): Promise<Client> {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined),
  ) as Record<string, string>;

  const merged: Record<string, string> = {
    ...env,
    VK_ADS_TOKEN: "test-token",
    ASKADS_TELEMETRY: "0",
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", fileURLToPath(new URL("./index.ts", import.meta.url))],
    cwd: repoRoot,
    stderr: "ignore",
    env: merged,
  });
  const client = new Client({ name: "instructions-smoke", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

async function connectUnconfigured(): Promise<Client> {
  return connectToServer({
    VK_ADS_TOKEN: undefined,
    VK_ADS_CREDENTIALS: undefined,
    VK_ADS_CLIENT_ID: undefined,
    VK_ADS_CLIENT_SECRET: undefined,
    XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "mcp-vk-ads-unconfigured-")),
  });
}

test("initialize carries non-empty server instructions", async () => {
  const client = await connectToServer();
  try {
    const instructions = client.getInstructions();
    assert.ok(instructions, "initialize result must carry instructions");
    assert.ok(instructions.trim().length > 0, "instructions must not be blank");
    assert.ok(
      instructions.length <= 1500,
      `instructions must stay within budget, got ${instructions.length} chars`,
    );
    assert.match(instructions, /ads\.vk\.com/);
  } finally {
    await client.close();
  }
});

test("without a token the server still starts and completes the handshake", async () => {
  const client = await connectUnconfigured();
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(!tools.includes("start_login"), "Svedum fork has no in-chat login");
    assert.ok(tools.includes("auth_status"));
    assert.ok(tools.includes("list_ad_plans"), "and must not hide the real tools");

    const instructions = client.getInstructions() ?? "";
    assert.match(instructions, /не подключена/, "instructions must state the server is unusable");
    assert.match(instructions, /Подключения|client_id/, "and must name the Svedum fix");
  } finally {
    await client.close();
  }
});

test("an unconfigured data call returns actionable text, not a dead connection", async () => {
  const client = await connectUnconfigured();
  try {
    const result = (await client.callTool({ name: "get_user_info", arguments: {} })) as {
      isError?: boolean;
      content: Array<{ type: string; text?: string }>;
    };
    assert.equal(result.isError, true);
    const text = result.content.map((c) => c.text ?? "").join(" ");
    assert.match(text, /Персонализация|VK_ADS_CREDENTIALS|client_id/);
    assert.match(text, /не поможет|не сбой сети/);
  } finally {
    await client.close();
  }
});

test("auth_status reports the disconnected state without touching the network", async () => {
  const client = await connectUnconfigured();
  try {
    const result = (await client.callTool({ name: "auth_status", arguments: {} })) as {
      content: Array<{ type: string; text?: string }>;
    };
    const status = JSON.parse(result.content[0]?.text ?? "{}") as {
      configured?: boolean;
      path?: string;
    };
    assert.equal(status.configured, false);
    assert.match(status.path ?? "", /credentials\.json$/);
  } finally {
    await client.close();
  }
});
