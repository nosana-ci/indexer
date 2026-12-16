import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const activity = vi.hoisted(() => ({ runningNodes: vi.fn() }));

vi.mock("../../../src/repositories/network-activity.repository", () => ({
  default: class {
    runningNodes = activity.runningNodes;
  },
}));

import jobsRouter from "../../../src/modules/jobs/route";
import { testTokenIssuer } from "../utils/admin-session-token";

const CLIENT_MANAGER_URL = "http://client-manager.test";
const issuer = await testTokenIssuer(CLIENT_MANAGER_URL);

const getWith = (authorization?: string) =>
  jobsRouter.handle(
    new Request("http://localhost/jobs/network", {
      headers: authorization ? { authorization } : {},
    }),
  );
const get = async () => getWith(await issuer.adminHeader());

// client-manager's JWKS, served to jose's key fetch.
beforeAll(() => {
  vi.stubEnv("CLIENT_MANAGER_URL", CLIENT_MANAGER_URL);
  vi.stubGlobal("fetch", async (url: URL | string) =>
    String(url) === `${CLIENT_MANAGER_URL}/auth/jwt/jwks.json`
      ? Response.json(issuer.jwks)
      : new Response("not found", { status: 404 }),
  );
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /jobs/network access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("answers 401 without a token, without reading anything", async () => {
    const res = await getWith(undefined);

    expect(res.status).toBe(401);
    expect(activity.runningNodes).not.toHaveBeenCalled();
  });

  it("answers 401 for a token that is not a bearer token, badly signed, or from another issuer", async () => {
    const stranger = await testTokenIssuer(CLIENT_MANAGER_URL);
    const forged = await stranger.adminHeader();
    const otherIssuer = await issuer.sign(
      { adminScopes: ["admin:host-manager:read"] },
      "http://elsewhere.test/auth",
    );

    for (const header of [await issuer.sign({}), forged, `Bearer ${otherIssuer}`, "Bearer x.y.z"]) {
      expect((await getWith(header)).status).toBe(401);
    }
    expect(activity.runningNodes).not.toHaveBeenCalled();
  });

  it("answers 403 for a valid token without the host-manager read scope", async () => {
    const token = await issuer.sign({ adminScopes: ["admin:client-manager:read"] });

    const res = await getWith(`Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(activity.runningNodes).not.toHaveBeenCalled();
  });

  it("refuses every token when CLIENT_MANAGER_URL is not set", async () => {
    vi.stubEnv("CLIENT_MANAGER_URL", "");
    try {
      expect((await get()).status).toBe(401);
    } finally {
      vi.stubEnv("CLIENT_MANAGER_URL", CLIENT_MANAGER_URL);
    }
  });
});
