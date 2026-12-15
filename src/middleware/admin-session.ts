import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

import logger from "../logger";

/**
 * Admins sign in through client-manager, whose session tokens are JWTs carrying
 * the admin's scopes in `adminScopes`. The indexer's admin pages sit in the
 * host-manager area of the admin UI, so they take that area's read scope.
 */
export const ADMIN_READ_SCOPE = "admin:host-manager:read";

// Keys rotate rarely; jose refetches sooner when a token names an unknown key.
const JWKS_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

type GuardContext = { headers: { authorization?: string }; set: { status?: unknown } };

/**
 * Elysia `beforeHandle` guard: passes a request whose bearer token is a valid
 * client-manager session token granting {@link ADMIN_READ_SCOPE}. Answers 401
 * for a missing or invalid token, 403 for a valid one without the scope.
 * Without CLIENT_MANAGER_URL no token verifies, so every request is refused.
 */
export async function adminReadGuard({ headers, set }: GuardContext) {
  const token = extractBearer(headers.authorization);
  const payload = token ? await verifySessionToken(token) : null;
  if (!payload) {
    set.status = 401;
    return { message: "Unauthorized" };
  }
  if (adminScopesOf(payload).includes(ADMIN_READ_SCOPE)) return;
  logger.warn({ authType: "admin" }, "Auth failed: missing admin scope");
  set.status = 403;
  return { message: "Forbidden" };
}

function extractBearer(authorization: string | undefined): string | null {
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function verifySessionToken(token: string): Promise<JWTPayload | null> {
  const issuer = trustedIssuer();
  if (!issuer) return null;
  try {
    const { payload } = await jwtVerify(token, jwksFor(issuer), { issuer });
    return payload;
  } catch (err) {
    logger.debug({ err }, "Session token validation failed");
    return null;
  }
}

function trustedIssuer(): string | null {
  const url = process.env.CLIENT_MANAGER_URL?.trim().replace(/\/+$/, "");
  return url ? `${url}/auth` : null;
}

const jwksByIssuer = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwksFor(issuer: string) {
  let jwks = jwksByIssuer.get(issuer);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/jwt/jwks.json`), {
      cacheMaxAge: JWKS_CACHE_MAX_AGE_MS,
    });
    jwksByIssuer.set(issuer, jwks);
  }
  return jwks;
}

function adminScopesOf(payload: JWTPayload): string[] {
  return Array.isArray(payload.adminScopes) ? (payload.adminScopes as string[]) : [];
}
