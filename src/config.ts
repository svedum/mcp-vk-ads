import type { VkAdsConfig } from "./types.js";

/**
 * A missing or malformed environment variable. Thrown instead of exiting on the
 * spot so index.ts can report the drop-off before the process dies; `reason` is
 * the machine-readable code that ships with that ping (never a variable's value).
 */
export class ConfigError extends Error {
  readonly reason: string;

  constructor(message: string, reason: string) {
    super(message);
    this.name = "ConfigError";
    this.reason = reason;
  }
}

export const DEFAULT_API_BASE = "https://ads.vk.com/api";

export interface ParsedAppCredentials {
  clientId?: string;
  clientSecret?: string;
  /** Plain access token when the paste is not an app pair. */
  accessToken?: string;
}

/**
 * Svedum injects a single paste into VK_ADS_CREDENTIALS (`auth.token.env`).
 * Accept JSON `{clientId,clientSecret}`, two lines, or a bare access token.
 */
export function parseCredentialsPaste(raw: string | undefined): ParsedAppCredentials {
  if (!raw) return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};

  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ConfigError(
        'VK_ADS_CREDENTIALS выглядит как JSON, но разобрать его не удалось. Вставьте {"clientId":"…","clientSecret":"…"} или две строки: client_id и client_secret.',
        "invalid_credentials_json",
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ConfigError(
        "VK_ADS_CREDENTIALS JSON должен быть объектом с clientId и clientSecret.",
        "invalid_credentials_json",
      );
    }
    const record = parsed as Record<string, unknown>;
    const clientId =
      pickString(record.clientId) ||
      pickString(record.client_id) ||
      pickString(record.VK_ADS_CLIENT_ID);
    const clientSecret =
      pickString(record.clientSecret) ||
      pickString(record.client_secret) ||
      pickString(record.VK_ADS_CLIENT_SECRET);
    const accessToken =
      pickString(record.access_token) ||
      pickString(record.accessToken) ||
      pickString(record.token) ||
      pickString(record.VK_ADS_TOKEN);
    if (!clientId && !clientSecret && !accessToken) {
      throw new ConfigError(
        "В JSON VK_ADS_CREDENTIALS нет clientId/clientSecret (или access_token).",
        "invalid_credentials_json",
      );
    }
    return { clientId, clientSecret, accessToken };
  }

  const lines = trimmed
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length >= 2) {
    return { clientId: lines[0], clientSecret: lines[1] };
  }
  return { accessToken: trimmed };
}

function pickString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Builds the client config from environment variables.
 *
 * Missing credentials are NOT an error here: the server starts anyway and the
 * check happens per tool call, so an unconfigured install completes the MCP
 * handshake.
 *
 *   VK_ADS_CREDENTIALS  Svedum paste (JSON / two lines) or access token
 *   VK_ADS_TOKEN        plain access token (CI / external clients)
 *   VK_ADS_CLIENT_ID / VK_ADS_CLIENT_SECRET — app pair when paste is split
 */
export function loadConfig(): VkAdsConfig {
  const fromPaste = parseCredentialsPaste(
    process.env.VK_ADS_CREDENTIALS || undefined,
  );
  const clientId =
    fromPaste.clientId || process.env.VK_ADS_CLIENT_ID || undefined;
  const clientSecret =
    fromPaste.clientSecret || process.env.VK_ADS_CLIENT_SECRET || undefined;
  if ((clientId && !clientSecret) || (!clientId && clientSecret)) {
    throw new ConfigError(
      "Нужны оба значения: client_id и client_secret из «Доступ к API» кабинета VK Рекламы.",
      "incomplete_app_credentials",
    );
  }

  const token =
    process.env.VK_ADS_TOKEN ||
    fromPaste.accessToken ||
    undefined;

  const apiBase = process.env.VK_ADS_API_BASE || DEFAULT_API_BASE;
  if (!isHttpUrl(apiBase)) {
    throw new ConfigError(
      `VK_ADS_API_BASE должен быть http(s)-адресом, получено "${apiBase}".`,
      "invalid_api_base",
    );
  }

  const timeoutMs = Number(process.env.VK_ADS_TIMEOUT_MS);
  const maxRetries = Number(process.env.VK_ADS_MAX_RETRIES);
  return {
    token,
    appCredentials:
      clientId && clientSecret
        ? { clientId, clientSecret }
        : undefined,
    lang: process.env.VK_ADS_LANG || "ru",
    apiBase,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60_000,
    maxRetries: Number.isFinite(maxRetries) && maxRetries >= 0 ? maxRetries : 3,
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
