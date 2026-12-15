import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";

import { ADMIN_READ_SCOPE } from "../../../src/middleware/admin-session";

const KEY_ID = "test-key";

/**
 * A stand-in for client-manager's session token issuer: a fresh signing key,
 * the JWKS that publishes it, and a signer for tokens from `issuerUrl`/auth.
 */
export async function testTokenIssuer(clientManagerUrl: string) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: KEY_ID, alg: "RS256" }] };
  const sign = (claims: JWTPayload, issuer = `${clientManagerUrl}/auth`) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey);
  const adminHeader = async () =>
    `Bearer ${await sign({ sub: "admin", adminScopes: [ADMIN_READ_SCOPE] })}`;
  return { jwks, sign, adminHeader };
}
