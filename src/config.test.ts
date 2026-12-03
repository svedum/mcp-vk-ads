import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ConfigError,
  DEFAULT_API_BASE,
  loadConfig,
  parseCredentialsPaste,
} from "./config.js";

function withEnv(vars: Record<string, string | undefined>, run: () => void): void {
  const saved = new Map(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    run();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function reasonOf(vars: Record<string, string | undefined>): string {
  let caught: unknown;
  withEnv(vars, () => {
    try {
      loadConfig();
    } catch (err) {
      caught = err;
    }
  });
  assert.ok(caught instanceof ConfigError, "config problems must throw ConfigError, not exit");
  return caught.reason;
}

test("a missing token is not a config error — paste happens in Svedum", () => {
  withEnv(
    {
      VK_ADS_TOKEN: undefined,
      VK_ADS_CREDENTIALS: undefined,
      VK_ADS_CLIENT_ID: undefined,
      VK_ADS_CLIENT_SECRET: undefined,
      VK_ADS_API_BASE: undefined,
    },
    () => {
      const config = loadConfig();
      assert.equal(config.token, undefined);
      assert.equal(config.appCredentials, undefined);
      assert.equal(config.apiBase, DEFAULT_API_BASE);
    },
  );
});

test("a configured access token loads without throwing", () => {
  withEnv({ VK_ADS_TOKEN: "t0ken", VK_ADS_CREDENTIALS: undefined }, () => {
    assert.equal(loadConfig().token, "t0ken");
  });
});

test("JSON paste yields app credentials", () => {
  withEnv(
    {
      VK_ADS_TOKEN: undefined,
      VK_ADS_CREDENTIALS: '{"clientId":"cid","clientSecret":"sec"}',
    },
    () => {
      const config = loadConfig();
      assert.deepEqual(config.appCredentials, { clientId: "cid", clientSecret: "sec" });
      assert.equal(config.token, undefined);
    },
  );
});

test("two-line paste yields app credentials", () => {
  assert.deepEqual(parseCredentialsPaste("cid\nsec"), {
    clientId: "cid",
    clientSecret: "sec",
  });
});

test("incomplete app pair reports incomplete_app_credentials", () => {
  assert.equal(
    reasonOf({
      VK_ADS_CLIENT_ID: "cid",
      VK_ADS_CLIENT_SECRET: undefined,
      VK_ADS_CREDENTIALS: undefined,
      VK_ADS_TOKEN: undefined,
    }),
    "incomplete_app_credentials",
  );
});

test("a malformed API base reports invalid_api_base", () => {
  assert.equal(reasonOf({ VK_ADS_API_BASE: "ads.vk.com" }), "invalid_api_base");
  assert.equal(reasonOf({ VK_ADS_API_BASE: "ftp://ads.vk.com/api" }), "invalid_api_base");
});
