import {
  clearCredentials,
  credentialsPath,
  readCredentials,
  writeCredentials,
  type StoredCredentials,
} from "./credentials.js";
import { expiresAtFrom, mintToken, refreshAccessToken, type TokenResponse } from "./oauth.js";

/**
 * Raised when a tool needs a token and none is available. The message is the
 * whole point of the class: it is what the calling model reads and relays, so
 * it names the fix instead of the failure.
 */
export class AuthRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthRequiredError";
  }
}

/** Refresh this long before the stated expiry, so a call never races the clock. */
const REFRESH_LEEWAY_MS = 60_000;

export type TokenSource = "env" | "stored" | "app";

export interface AuthStatus {
  configured: boolean;
  source?: TokenSource;
  /** ISO date the stored access token expires; absent for env tokens. */
  expiresAt?: string;
  /** ISO date the stored token was obtained. */
  obtainedAt?: string;
  canRefresh: boolean;
  /** client_id the stored token was minted with (not a secret). */
  clientId?: string;
  /** VK Ads username the token resolved to at login. */
  username?: string;
  path: string;
}

export const NOT_CONNECTED_MESSAGE =
  "VK Реклама не подключена: нет токена доступа. " +
  "Это не сбой сети — повторный вызов не поможет, нужно подключение. " +
  "В Сведуме: Персонализация → Подключения → VK Реклама — вставьте JSON " +
  '{"clientId":"…","clientSecret":"…"} или две строки из кабинета ' +
  "(Настройки → Общие → Доступ к API). " +
  "Вне Сведума — VK_ADS_CREDENTIALS / VK_ADS_CLIENT_ID+VK_ADS_CLIENT_SECRET " +
  "или готовый VK_ADS_TOKEN.";

/** Options for {@link TokenStore}; both have working defaults. */
export interface TokenStoreOptions {
  /** API root the OAuth endpoint lives on — same host as the REST API. */
  apiBase?: string;
  fetchImpl?: typeof fetch;
  /** App pair from Svedum paste — mints/refreshes without in-chat login. */
  appCredentials?: { clientId: string; clientSecret: string };
}

/**
 * Resolves the access token for every request. Sources, in this order:
 *
 *   env    — VK_ADS_TOKEN / bare paste; never touched or refreshed
 *   stored — ~/.config/mcp-vk-ads/credentials.json (minted from app credentials)
 *   app    — client_id+secret from paste; mints on first need and on expiry
 */
export class TokenStore {
  private readonly apiBase?: string;
  private readonly fetchImpl?: typeof fetch;
  private readonly appCredentials?: { clientId: string; clientSecret: string };

  constructor(
    private readonly envToken?: string,
    options: TokenStoreOptions = {},
  ) {
    this.apiBase = options.apiBase;
    this.fetchImpl = options.fetchImpl;
    this.appCredentials = options.appCredentials;
  }

  /** True when a token or app pair exists without touching the network. */
  hasToken(): boolean {
    return (
      Boolean(this.envToken) ||
      Boolean(this.appCredentials) ||
      Boolean(readCredentials())
    );
  }

  async getToken(): Promise<string> {
    if (this.envToken) return this.envToken;

    const stored = readCredentials();
    if (stored && this.appCredentialsMatch(stored) && !isExpired(stored)) {
      return stored.access_token;
    }

    if (
      stored &&
      this.appCredentialsMatch(stored) &&
      stored.refresh_token &&
      stored.client_id &&
      stored.client_secret
    ) {
      const refreshed = await this.refresh();
      return refreshed.access_token;
    }

    if (this.appCredentials) {
      const minted = await this.connect(this.appCredentials);
      return minted.access_token;
    }

    if (!stored) throw new AuthRequiredError(NOT_CONNECTED_MESSAGE);

    if (!stored.refresh_token || !stored.client_id || !stored.client_secret) {
      throw new AuthRequiredError(
        "Срок действия сохранённого токена VK Рекламы истёк, а обновить его нечем. " +
          "Вставьте client_id и client_secret заново в подключении Сведума.",
      );
    }
    const refreshed = await this.refresh();
    return refreshed.access_token;
  }

  /**
   * Mints the first token for an app and stores it. Every call creates a new
   * token on VK's side (cap: 5 live tokens per client_id + user).
   */
  async connect(params: { clientId: string; clientSecret: string }): Promise<StoredCredentials> {
    const response = await mintToken({
      clientId: params.clientId,
      clientSecret: params.clientSecret,
      apiBase: this.apiBase,
      fetchImpl: this.fetchImpl,
    });
    return this.save(response, { clientId: params.clientId, clientSecret: params.clientSecret });
  }

  /**
   * Re-mints the access token from the stored refresh token. Called on expiry and
   * once more when the API answers 401.
   */
  async refresh(): Promise<StoredCredentials> {
    const stored = readCredentials();
    const clientId = this.appCredentials?.clientId ?? stored?.client_id;
    const clientSecret = this.appCredentials?.clientSecret ?? stored?.client_secret;
    if (!stored?.refresh_token || !clientId || !clientSecret) {
      throw new AuthRequiredError(
        "Нет сохранённых данных для обновления токена VK Рекламы — вставьте client_id и client_secret заново.",
      );
    }
    const response = await refreshAccessToken({
      refreshToken: stored.refresh_token,
      clientId,
      clientSecret,
      apiBase: this.apiBase,
      fetchImpl: this.fetchImpl,
    });
    return this.save(response, {
      clientId,
      clientSecret,
      username: stored.username,
      fallbackRefreshToken: stored.refresh_token,
    });
  }

  /** True when a stored refresh is possible — i.e. a retry after 401 is worth trying. */
  canRefresh(): boolean {
    if (this.envToken) return false;
    const stored = readCredentials();
    const clientId = this.appCredentials?.clientId ?? stored?.client_id;
    const clientSecret = this.appCredentials?.clientSecret ?? stored?.client_secret;
    return Boolean(stored?.refresh_token && clientId && clientSecret);
  }

  /** Persists a token response; returns what was stored (never logged). */
  save(
    response: TokenResponse,
    app: {
      clientId: string;
      clientSecret: string;
      username?: string;
      fallbackRefreshToken?: string;
    },
    now = Date.now(),
  ): StoredCredentials {
    const credentials: StoredCredentials = {
      client_id: app.clientId,
      client_secret: app.clientSecret,
      access_token: response.access_token,
      refresh_token: response.refresh_token ?? app.fallbackRefreshToken,
      expires_at: expiresAtFrom(response.expires_in, now),
      obtained_at: now,
      username: app.username,
    };
    writeCredentials(credentials);
    return credentials;
  }

  /** Records the account the token resolved to, so auth_status can name it. */
  rememberUsername(username: string): void {
    const stored = readCredentials();
    if (!stored || !username) return;
    writeCredentials({ ...stored, username });
  }

  logout(): boolean {
    return clearCredentials();
  }

  status(): AuthStatus {
    const stored = readCredentials();
    const path = credentialsPath();
    if (this.envToken) {
      return { configured: true, source: "env", canRefresh: false, path };
    }
    if (stored && this.appCredentialsMatch(stored)) {
      return {
        configured: true,
        source: "stored",
        expiresAt: stored.expires_at ? new Date(stored.expires_at).toISOString() : undefined,
        obtainedAt: new Date(stored.obtained_at).toISOString(),
        canRefresh: this.canRefresh(),
        clientId: stored.client_id,
        username: stored.username,
        path,
      };
    }
    if (this.appCredentials) {
      return {
        configured: true,
        source: "app",
        canRefresh: false,
        clientId: this.appCredentials.clientId,
        path,
      };
    }
    if (!stored) return { configured: false, canRefresh: false, path };
    return {
      configured: true,
      source: "stored",
      expiresAt: stored.expires_at ? new Date(stored.expires_at).toISOString() : undefined,
      obtainedAt: new Date(stored.obtained_at).toISOString(),
      canRefresh: this.canRefresh(),
      clientId: stored.client_id,
      username: stored.username,
      path,
    };
  }

  /** Stored file belongs to the current paste; a different client_id must remint. */
  private appCredentialsMatch(stored: StoredCredentials): boolean {
    if (!this.appCredentials) return true;
    return stored.client_id === this.appCredentials.clientId;
  }
}

function isExpired(stored: StoredCredentials, now = Date.now()): boolean {
  if (!stored.expires_at) return false;
  return stored.expires_at - REFRESH_LEEWAY_MS <= now;
}
