import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AuthRequiredError, TokenStore } from "./auth.js";
import { credentialsPath, readCredentials, writeCredentials } from "./credentials.js";

async function withTempConfig<T>(run: () => T | Promise<T>): Promise<T> {
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "mcp-vk-ads-test-"));
  try {
    return await run();
  } finally {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
  }
}

function storeLogin(overrides: Partial<Parameters<typeof writeCredentials>[0]> = {}): void {
  writeCredentials({
    client_id: "cid",
    client_secret: "secret",
    access_token: "stored",
    refresh_token: "rt",
    obtained_at: Date.now(),
    ...overrides,
  });
}

function tokenFetch(body: Record<string, unknown>): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    }) as unknown as Response) as unknown as typeof fetch;
}

test("with nothing configured, getToken explains how to connect in Svedum", async () => {
  await withTempConfig(async () => {
    const store = new TokenStore(undefined);
    assert.equal(store.hasToken(), false);
    await assert.rejects(() => store.getToken(), AuthRequiredError);
    await assert.rejects(() => store.getToken(), /Персонализация|VK_ADS_CREDENTIALS/);
  });
});

test("an env token wins and is never refreshed", async () => {
  await withTempConfig(async () => {
    storeLogin();
    const store = new TokenStore("from-env");
    assert.equal(await store.getToken(), "from-env");
    assert.equal(store.canRefresh(), false);
    assert.equal(store.status().source, "env");
  });
});

test("a stored token is used when no env token is set", async () => {
  await withTempConfig(async () => {
    storeLogin();
    const store = new TokenStore(undefined);
    assert.equal(await store.getToken(), "stored");
    assert.equal(store.status().source, "stored");
    assert.equal(store.status().clientId, "cid");
  });
});

test("app credentials mint a token when nothing is stored", async () => {
  await withTempConfig(async () => {
    const store = new TokenStore(undefined, {
      appCredentials: { clientId: "cid", clientSecret: "secret" },
      fetchImpl: tokenFetch({
        access_token: "fresh",
        refresh_token: "rt",
        expires_in: "86400",
      }),
    });
    assert.equal(store.hasToken(), true);
    assert.equal(await store.getToken(), "fresh");
    assert.equal(readCredentials()?.client_id, "cid");
    assert.equal(store.status().source, "stored");
  });
});

test("the credentials file is owner-only", async () => {
  await withTempConfig(() => {
    storeLogin();
    if (process.platform === "win32") return;
    assert.equal(statSync(credentialsPath()).mode & 0o777, 0o600);
  });
});

test("a truncated credentials file reads as 'not connected', not as an empty token", async () => {
  await withTempConfig(() => {
    storeLogin();
    writeFileSync(credentialsPath(), "{ oops");
    assert.equal(readCredentials(), undefined);
    assert.equal(new TokenStore(undefined).hasToken(), false);
  });
});

test("connect() mints a token, stores the app credentials and dates the expiry", async () => {
  await withTempConfig(async () => {
    const store = new TokenStore(undefined, {
      fetchImpl: tokenFetch({ access_token: "fresh", refresh_token: "rt", expires_in: "86400" }),
    });
    const stored = await store.connect({ clientId: "cid", clientSecret: "secret" });
    assert.equal(stored.access_token, "fresh");
    assert.equal(stored.client_id, "cid");
    assert.ok(stored.expires_at && stored.expires_at > Date.now());
  });
});

test("logout removes the stored login and reports whether there was one", async () => {
  await withTempConfig(() => {
    const store = new TokenStore(undefined);
    assert.equal(store.logout(), false);
    storeLogin();
    assert.equal(store.logout(), true);
    assert.equal(readCredentials(), undefined);
  });
});
