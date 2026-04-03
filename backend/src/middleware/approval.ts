/**
 * Approval verification middleware — PRD §12.2 / §7.3 / §16.5
 *
 * Validates that an approve request carries a usable subject token.
 * In production (no bypass), the dashboard redirects through Auth0 Universal Login
 * with `prompt=login` before calling this endpoint, so the Bearer token here is
 * guaranteed to be freshly issued.  The backend passes that same token as
 * `subject_token` to Auth0 Token Vault for the delegated federated-connection exchange.
 *
 * The middleware is intentionally non-blocking: if no subject token is present it
 * still allows the request through so `intentProcessor.approveIntent` can fall back
 * to the privileged-worker-JWT path (useful when MOCK_TOKEN_VAULT=true or
 * TOKEN_VAULT_MODE=privileged_jwt).
 */

import type { Request, Response, NextFunction } from "express";

export interface ApprovalContext {
  /** Auth0 access token from the dashboard — used as subject_token for Token Vault. */
  subjectToken: string | null;
  /** True when AUTH0_BYPASS=true and no real token is available (dev mode only). */
  devBypass: boolean;
  /** ISO timestamp of when this approval request was received. */
  receivedAt: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      approvalContext?: ApprovalContext;
    }
  }
}

/**
 * Attaches an `ApprovalContext` to the request so the intents router and
 * intent processor can access the subject token without re-reading headers.
 */
export function approvalContextMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  const subjectToken =
    typeof authHeader === "string" && authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : null;

  req.approvalContext = {
    subjectToken,
    devBypass: process.env.AUTH0_BYPASS === "true",
    receivedAt: new Date().toISOString(),
  };

  next();
}

/**
 * Guard that rejects approval requests when no subject token is present AND the
 * deployment is not in dev-bypass mode.
 *
 * Usage: add after `captureAirlockSubjectToken` on the approve route when you
 * want to strictly enforce that the user completed Auth0 step-up re-auth.
 */
export function requireSubjectToken(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const ctx = req.approvalContext;
  if (!ctx) {
    next();
    return;
  }

  // Allow in dev bypass or when a real token is present.
  if (ctx.devBypass || ctx.subjectToken) {
    next();
    return;
  }

  // Privileged JWT mode doesn't need a user subject token.
  if (
    process.env.TOKEN_VAULT_MODE === "privileged_jwt" &&
    process.env.AUTH0_TOKEN_VAULT_PRIVATE_KEY &&
    process.env.DEFAULT_AIRLOCK_USER_ID
  ) {
    next();
    return;
  }

  res.status(401).json({
    error: "step_up_required",
    message:
      "Approve requires a fresh Auth0 session. Complete step-up re-authentication via the dashboard approval panel before calling this endpoint.",
    hint: "Redirect the user to /api/auth/login?prompt=login&returnTo=/approve?intentId=ID&stepped_up=true",
  });
}
