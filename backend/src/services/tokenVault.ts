import { randomUUID } from "crypto";
import axios from "axios";
import jwt from "jsonwebtoken";
import type { AuditLogger } from "./auditLogger.js";
import type { WsEmitter } from "../websocket/wsEmitter.js";

export interface TokenExchangeResult {
  success: boolean;
  accessToken?: string;
  tokenId: string;
  providerExpiresAt?: string | null;
  denialReason?: string;
}

function normalizeDomain(raw: string): string {
  return raw.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

type VaultMode = "mock" | "access_token" | "privileged_jwt";

function resolveMode(): VaultMode {
  if (process.env.MOCK_TOKEN_VAULT === "true") return "mock";
  if (process.env.TOKEN_VAULT_MODE === "privileged_jwt") return "privileged_jwt";
  if (process.env.TOKEN_VAULT_MODE === "access_token") return "access_token";
  if (process.env.AUTH0_TOKEN_VAULT_CLIENT_ID && process.env.AUTH0_TOKEN_VAULT_CLIENT_SECRET) {
    if (process.env.AUTH0_TOKEN_VAULT_PRIVATE_KEY) return "privileged_jwt";
    return "access_token";
  }
  return "mock";
}

/**
 * Auth0 Token Vault — Access Token Exchange + optional Privileged Worker JWT exchange.
 * @see https://auth0.com/docs/secure/tokens/token-vault/access-token-exchange-with-token-vault
 * @see https://auth0.com/docs/secure/call-apis-on-users-behalf/token-vault/privileged-worker-token-exchange-with-token-vault
 */
export class TokenVaultService {
  constructor(
    private audit: AuditLogger,
    private ws: WsEmitter
  ) {}

  async exchangeTokenForAction(
    userId: string | undefined,
    service: "github" | "gmail" | "slack",
    requiredScopes: string[],
    intentId: string,
    subjectAccessToken?: string | null
  ): Promise<TokenExchangeResult> {
    const mode = resolveMode();
    const allowMockGithub =
      process.env.MOCK_GITHUB === "true" && service === "github";
    const connection =
      service === "github"
        ? (process.env.AUTH0_GITHUB_CONNECTION ?? "github")
        : service === "gmail"
          ? (process.env.AUTH0_GOOGLE_CONNECTION ?? "google-oauth2")
          : (process.env.AUTH0_SLACK_CONNECTION ?? "slack");

    // PRD §7.5: TOKEN_REQUESTED is the first lifecycle event — emitted before any exchange attempt.
    await this.audit.log({
      intentId,
      eventType: "TOKEN_REQUESTED",
      service,
      providerScopes: requiredScopes,
      userId,
      details: { mode },
    });
    this.ws.emit("token:requested", {
      intentId,
      service,
      scopes: requiredScopes,
      userId,
      requestedAt: new Date().toISOString(),
    });

    if (mode === "mock") {
      const devToken = process.env.GITHUB_DEV_TOKEN;
      if (service === "github" && (devToken || allowMockGithub)) {
        // For local demo we allow a fully mocked GitHub executor too, so we
        // don't hard-require a real PAT when MOCK_GITHUB=true.
        return this.mockGithubSuccess(
          intentId,
          userId,
          requiredScopes,
          devToken || "mock_access_token"
        );
      }
      return this.vaultDenied(
        intentId,
        userId,
        service,
        requiredScopes,
        "MOCK_TOKEN_VAULT without GITHUB_DEV_TOKEN"
      );
    }

    // If no subject token is present but GITHUB_DEV_TOKEN is set, use it as
    // a local dev/demo fallback so GREEN/AMBER agent flows work without a
    // user session.  RED approvals always go through Token Vault because the
    // dashboard step-up flow supplies a real subjectAccessToken.
    const devToken = process.env.GITHUB_DEV_TOKEN;
    if (!subjectAccessToken && devToken && service === "github") {
      return this.mockGithubSuccess(intentId, userId, requiredScopes, devToken);
    }

    // PRD: RED approval must be gated by Auth0 step-up re-auth.
    // If the caller provided a fresh Auth0 access token (approve flow),
    // prefer Token Vault Access Token Exchange so the token exchange is tied
    // to the re-authenticated user session.
    const useAccessTokenExchange =
      typeof subjectAccessToken === "string" && subjectAccessToken.length > 10;
    let effectiveMode: VaultMode = useAccessTokenExchange ? "access_token" : mode;

    const domain = normalizeDomain(process.env.AUTH0_DOMAIN ?? "");
    const clientId = process.env.AUTH0_TOKEN_VAULT_CLIENT_ID;
    const clientSecret = process.env.AUTH0_TOKEN_VAULT_CLIENT_SECRET;
    if (!domain || !clientId || !clientSecret) {
      return this.vaultDenied(intentId, userId, service, requiredScopes, "Missing AUTH0_DOMAIN or TOKEN_VAULT client credentials");
    }

    const tokenUrl = `https://${domain}/oauth/token`;

    try {
      let body: Record<string, string>;

      if (effectiveMode === "privileged_jwt") {
        const pem = process.env.AUTH0_TOKEN_VAULT_PRIVATE_KEY?.replace(/\\n/g, "\n");
        const sub = userId ?? process.env.DEFAULT_AIRLOCK_USER_ID;
        if (!pem || !sub) {
          return this.vaultDenied(
            intentId,
            userId,
            service,
            requiredScopes,
            "privileged_jwt requires AUTH0_TOKEN_VAULT_PRIVATE_KEY and user sub (or DEFAULT_AIRLOCK_USER_ID)"
          );
        }
        const subjectToken = jwt.sign(
          {
            iss: clientId,
            aud: `https://${domain}/`,
            sub,
          },
          pem,
          {
            algorithm: "RS256",
            expiresIn: 120,
            header: { typ: "token-vault-req+jwt", alg: "RS256" },
          }
        );
        body = {
          client_id: clientId,
          client_secret: clientSecret,
          subject_token: subjectToken,
          grant_type: "urn:auth0:params:oauth:grant-type:token-exchange:federated-connection-access-token",
          subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
          requested_token_type: "http://auth0.com/oauth/token-type/federated-connection-access-token",
          connection,
        };
      } else {
        if (!subjectAccessToken) {
          return this.vaultDenied(
            intentId,
            userId,
            service,
            requiredScopes,
            "access_token exchange requires user Auth0 access token (Authorization Bearer from dashboard session)"
          );
        }
        body = {
          client_id: clientId,
          client_secret: clientSecret,
          subject_token: subjectAccessToken,
          grant_type: "urn:auth0:params:oauth:grant-type:token-exchange:federated-connection-access-token",
          subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
          requested_token_type: "http://auth0.com/oauth/token-type/federated-connection-access-token",
          connection,
        };
      }

      const { data } = await axios.post<{
        access_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      }>(tokenUrl, body, {
        headers: { "Content-Type": "application/json" },
        validateStatus: () => true,
      });

      // If access-token exchange fails (e.g. tenant isn't configured for it),
      // and we have a privileged worker key+sub, retry with privileged JWT.
      let modeForAudit: VaultMode = effectiveMode;
      let exchangeData = data;
      if (
        (exchangeData.error || !exchangeData.access_token) &&
        modeForAudit === "access_token"
      ) {
        const pem = process.env.AUTH0_TOKEN_VAULT_PRIVATE_KEY?.replace(
          /\\n/g,
          "\n"
        );
        const sub = userId ?? process.env.DEFAULT_AIRLOCK_USER_ID;
        if (pem && sub) {
          const subjectToken = jwt.sign(
            {
              iss: clientId,
              aud: `https://${domain}/`,
              sub,
            },
            pem,
            {
              algorithm: "RS256",
              expiresIn: 120,
              header: { typ: "token-vault-req+jwt", alg: "RS256" },
            }
          );
          const privilegedBody: Record<string, string> = {
            client_id: clientId,
            client_secret: clientSecret,
            subject_token: subjectToken,
            grant_type:
              "urn:auth0:params:oauth:grant-type:token-exchange:federated-connection-access-token",
            subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
            requested_token_type:
              "http://auth0.com/oauth/token-type/federated-connection-access-token",
            connection,
          };

          const { data: retryData } = await axios.post<{
            access_token?: string;
            expires_in?: number;
            error?: string;
            error_description?: string;
          }>(tokenUrl, privilegedBody, {
            headers: { "Content-Type": "application/json" },
            validateStatus: () => true,
          });

          if (!retryData.error && retryData.access_token) {
            exchangeData = retryData;
            effectiveMode = "privileged_jwt";
            modeForAudit = "privileged_jwt";
          }
        }
      }

      if (exchangeData.error || !exchangeData.access_token) {
        const msg =
          exchangeData.error_description ??
          exchangeData.error ??
          "Token exchange failed";
        return this.vaultDenied(intentId, userId, service, requiredScopes, msg);
      }

      const tokenId = randomUUID();
      const providerExpiresAt =
        typeof exchangeData.expires_in === "number"
          ? new Date(Date.now() + exchangeData.expires_in * 1000).toISOString()
          : null;

      await this.audit.log({
        intentId,
        eventType: "TOKEN_EXCHANGED",
        service,
        tokenId,
        providerScopes: requiredScopes,
        userId,
        providerExpiresAt: providerExpiresAt ? new Date(providerExpiresAt) : undefined,
        details: { mode: modeForAudit, connection },
      });
      this.ws.emit("token:exchanged", {
        id: tokenId,
        type: "TOKEN_EXCHANGED",
        scopes: requiredScopes,
        service,
        userId,
        intentId,
        acquiredAt: new Date().toISOString(),
        providerExpiresAt,
      });

      return {
        success: true,
        accessToken: exchangeData.access_token,
        tokenId,
        providerExpiresAt,
      };
    } catch (e) {
      const msg = axios.isAxiosError(e)
        ? JSON.stringify(e.response?.data ?? e.message)
        : e instanceof Error
          ? e.message
          : String(e);
      return this.vaultDenied(intentId, userId, service, requiredScopes, msg);
    }
  }

  private mockGithubSuccess(
    intentId: string,
    userId: string | undefined,
    requiredScopes: string[],
    accessToken: string
  ): TokenExchangeResult {
    const tokenId = randomUUID();
    void this.audit.log({
      intentId,
      eventType: "TOKEN_EXCHANGED",
      service: "github",
      tokenId,
      providerScopes: requiredScopes,
      userId,
      details: { mode: "mock_dev_token" },
    });
    this.ws.emit("token:exchanged", {
      id: tokenId,
      type: "TOKEN_EXCHANGED",
      scopes: requiredScopes,
      service: "github",
      userId,
      intentId,
      acquiredAt: new Date().toISOString(),
      providerExpiresAt: null,
    });
    return {
      success: true,
      accessToken,
      tokenId,
      providerExpiresAt: null,
    };
  }

  private async vaultDenied(
    intentId: string,
    userId: string | undefined,
    service: "github" | "gmail" | "slack",
    requiredScopes: string[],
    reason: string
  ): Promise<TokenExchangeResult> {
    const tokenId = randomUUID();
    await this.audit.log({
      intentId,
      eventType: "TOKEN_DENIED",
      service,
      providerScopes: requiredScopes,
      userId,
      details: { reason },
    });
    this.ws.emit("token:denied", {
      id: tokenId,
      type: "TOKEN_DENIED",
      scopes: requiredScopes,
      service,
      userId,
      intentId,
      denialReason: reason,
      deniedAt: new Date().toISOString(),
    });
    return { success: false, tokenId, denialReason: reason };
  }

  async emitTokenUsed(
    intentId: string,
    tokenId: string,
    endpoint: string,
    status: number,
    userId?: string
  ): Promise<void> {
    await this.audit.log({
      intentId,
      eventType: "TOKEN_USED",
      tokenId,
      endpoint,
      userId,
      details: { response_status: status },
    });
    this.ws.emit("token:used", {
      intentId,
      tokenId,
      endpoint,
      response_status: status,
      usedAt: new Date().toISOString(),
    });
  }

  async clearTokenAfterUse(intentId: string, tokenId: string, userId?: string): Promise<void> {
    await this.audit.log({
      intentId,
      eventType: "TOKEN_CLEARED",
      tokenId,
      userId,
      details: {},
    });
    this.ws.emit("token:cleared", {
      intentId,
      tokenId,
      clearedAt: new Date().toISOString(),
    });
  }
}
