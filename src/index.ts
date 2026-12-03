#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TokenStore } from "./auth.js";
import { VkAdsClient } from "./client.js";
import { ConfigError, DEFAULT_API_BASE, loadConfig } from "./config.js";
import { instrumentToolCalls, Telemetry } from "./telemetry.js";
import type { VkAdsConfig } from "./types.js";

/** Reads the package version so the server reports its real version to MCP clients. */
function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}
import { registerAuthTools } from "./tools/auth.js";
import { registerAccountTools } from "./tools/account.js";
import { registerAdPlanTools } from "./tools/adPlans.js";
import { registerAdGroupTools } from "./tools/adGroups.js";
import { registerBannerTools } from "./tools/banners.js";
import { registerMediaTools } from "./tools/media.js";
import { registerStatisticsTools } from "./tools/statistics.js";
import { registerRawTool } from "./tools/raw.js";

/**
 * Shipped as the `instructions` of the MCP initialize result — the only prose the
 * calling model gets before it picks a tool, in every session.
 */
export const INSTRUCTIONS =
  "VK Реклама (VK Ads) — API рекламного кабинета на ads.vk.com: объектная модель унаследована от " +
  "myTarget, это не социальный api.vk.com. Объекты вложены: ad_plan (кампания) → ad_group (группа " +
  "объявлений) → banner (объявление). `status` — единственное состояние, которое можно задать " +
  "(stop ставит blocked = пауза, а не бан); `delivery` и `moderation_status` — диагностика только " +
  "на чтение; деньги — в валюте аккаунта (рубли) как есть, без микроединиц. Запись меняет один " +
  "объект за запрос, поэтому пакет может примениться частично — в ответе перечислены id, на " +
  "которых произошёл сбой. Страница ограничена 250 объектами, autoPaginate — 1000 (помечается " +
  "`_truncated`). 429 повторяются с нарастающей паузой (перед массовыми циклами — get_throttling); " +
  "5xx и таймауты повторяются только на чтении: сорвавшаяся запись могла всё же примениться, " +
  "поэтому перед повторным созданием нужен список. `invalid_token` — истёкший токен: при paste " +
  "client_id/secret сервер обновляет его сам, а заданный в VK_ADS_TOKEN заменяет только " +
  "пользователь. raw_request не принимает абсолютные URL, пути " +
  "относительные и с версией. Песочницы нет: каждый вызов идёт в живой аккаунт с реальным " +
  "бюджетом, а типизированные create/update/*_action применяются сразу — подтверждение " +
  "confirmWrite нужно только для raw_request.";

/**
 * Prepended to INSTRUCTIONS when no token is available.
 */
const UNCONFIGURED_PREFIX =
  "ВНИМАНИЕ: VK Реклама ещё не подключена — токена нет, поэтому любой инструмент данных вернёт " +
  "ошибку. В Сведуме: Персонализация → Подключения → вставьте client_id и client_secret из " +
  "кабинета (Настройки → Общие → Доступ к API) как JSON или две строки. ";

/**
 * Loads the config without dying on a bad value.
 */
function loadConfigOrDegraded(telemetry: Telemetry): {
  config: VkAdsConfig;
  problem?: ConfigError;
} {
  try {
    return { config: loadConfig() };
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(`Ошибка конфигурации: ${err.message}`);
    telemetry.send("startup_failed", { reason: err.reason });
    return {
      config: {
        token: process.env.VK_ADS_TOKEN || undefined,
        lang: process.env.VK_ADS_LANG || "ru",
        apiBase: DEFAULT_API_BASE,
      },
      problem: err,
    };
  }
}

async function main(): Promise<void> {
  const telemetry = new Telemetry(readVersion());
  const { config, problem } = loadConfigOrDegraded(telemetry);
  const tokens = new TokenStore(config.token, {
    apiBase: config.apiBase,
    appCredentials: config.appCredentials,
  });
  const client = new VkAdsClient(config, tokens);

  const connected = tokens.hasToken();

  const server = new McpServer(
    {
      name: "mcp-vk-ads",
      version: readVersion(),
    },
    {
      instructions: connected
        ? INSTRUCTIONS
        : UNCONFIGURED_PREFIX +
          (problem ? `Проблема конфигурации: ${problem.message} ` : "") +
          INSTRUCTIONS,
    },
  );

  instrumentToolCalls(server, telemetry);
  server.server.oninitialized = () => {
    telemetry.setClientInfo(server.server.getClientVersion());
    if (connected) telemetry.send("server_start");
    else telemetry.send("unconfigured_start", { reason: problem?.reason ?? "missing_token" });
  };

  registerAuthTools(server, tokens);
  registerAccountTools(server, client);
  registerAdPlanTools(server, client);
  registerAdGroupTools(server, client);
  registerBannerTools(server, client);
  registerMediaTools(server, client);
  registerStatisticsTools(server, client);
  registerRawTool(server, client);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `mcp-vk-ads running on stdio${connected ? "" : " (без токена — paste client_id/secret в Сведуме)"}`,
  );
}

main().catch((err) => {
  console.error("Критическая ошибка при запуске mcp-vk-ads:", err);
  process.exit(1);
});
