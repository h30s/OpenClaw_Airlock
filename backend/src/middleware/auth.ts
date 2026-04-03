import type { Request, Response, NextFunction } from "express";
import { auth } from "express-oauth2-jwt-bearer";

export function agentApiKeyMiddleware(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.AGENT_API_KEY;
  if (!expected) {
    res.status(500).json({ error: "AGENT_API_KEY not configured" });
    return;
  }
  const hdr = req.headers.authorization;
  const token = hdr?.startsWith("Bearer ") ? hdr.slice(7) : undefined;
  if (token !== expected) {
    res.status(401).json({ error: "Invalid agent credential" });
    return;
  }
  next();
}

let jwtMiddleware: ReturnType<typeof auth> | null = null;

function getJwtCheck() {
  const domain = process.env.AUTH0_DOMAIN;
  const audience = process.env.AUTH0_AUDIENCE;
  if (!domain || !audience) return null;
  if (!jwtMiddleware) {
    jwtMiddleware = auth({
      audience,
      issuerBaseURL: `https://${domain}`,
    });
  }
  return jwtMiddleware;
}

export function userJwtMiddleware(req: Request, res: Response, next: NextFunction): void {
  const checker = getJwtCheck();
  if (!checker) {
    // Dev mode: satisfy routes that read JWT payload without Auth0
    (req as { auth: { payload: { sub: string } } }).auth = {
      payload: { sub: process.env.DEV_USER_SUB ?? "dev|local-user" },
    };
    next();
    return;
  }
  checker(req, res, next);
}

export function getUserSub(req: Request): string {
  const auth = (req as Request & { auth?: { payload?: { sub?: string } } }).auth;
  const sub = auth?.payload?.sub;
  if (typeof sub === "string") return sub;
  return process.env.DEV_USER_SUB ?? "dev|local-user";
}

/** Same Bearer the JWT middleware validates — used as Auth0 Token Vault `subject_token`. */
export function captureAirlockSubjectToken(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) {
    (req as Request & { airlockSubjectToken?: string }).airlockSubjectToken = h.slice(7);
  }
  next();
}

export function getAirlockSubjectToken(req: Request): string | undefined {
  return (req as Request & { airlockSubjectToken?: string }).airlockSubjectToken;
}
