import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import {
  TimezoneCache,
  VerifiedTokenCache,
  createAuthenticatedClient,
  verifyAccessTokenDirect,
} from "../src/auth";

function makeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "user-1", exp: expSeconds })).toString("base64url");
  return `${header}.${payload}.sig`;
}

test("VerifiedTokenCache clamps TTL to JWT exp and invalidates immediately", () => {
  const cache = new VerifiedTokenCache(30_000, 2);
  const now = 1_700_000_000_000;
  const shortJwt = makeJwt(Math.floor((now + 5_000) / 1000));

  cache.set(shortJwt, "user-1", now);
  assert.equal(cache.get(shortJwt, now + 4_000), "user-1");
  assert.equal(cache.get(shortJwt, now + 5_001), null);

  const longJwt = makeJwt(Math.floor((now + 3_600_000) / 1000));
  cache.set(longJwt, "user-2", now);
  assert.equal(cache.get(longJwt, now + 10_000), "user-2");
  cache.invalidate(longJwt);
  assert.equal(cache.get(longJwt, now + 10_000), null);
});

test("verifyAccessTokenDirect hits /auth/v1/user once, caches valid user, and never caches 401", async () => {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    res.setHeader("content-type", "application/json");
    if (req.headers.authorization === "Bearer valid-token") {
      res.end(JSON.stringify({ id: "user-valid" }));
      return;
    }
    res.statusCode = 401;
    res.end(JSON.stringify({ message: "invalid" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

  try {
    const cache = new VerifiedTokenCache(30_000);
    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", "valid-token", cache), "user-valid");
    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", "valid-token", cache), "user-valid");
    assert.equal(hits, 1);

    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", "bad-token", cache), null);
    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", "bad-token", cache), null);
    assert.equal(hits, 3);
  } finally {
    server.close();
  }
});

test("TimezoneCache caches user_time_context reads and invalidates on upsert", async () => {
  let restHits = 0;
  const server = http.createServer((req, res) => {
    restHits += 1;
    res.setHeader("content-type", "application/json");
    if (req.method === "POST") {
      res.end(JSON.stringify({ iana_timezone: "UTC" }));
      return;
    }
    res.end(JSON.stringify({ iana_timezone: "Africa/Casablanca" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

  try {
    const tzCache = new TimezoneCache(60_000);
    const client = createAuthenticatedClient(baseUrl, "anon", "tok", tzCache);

    const first = await client.from("user_time_context").select("iana_timezone").eq("user_id", "u1").maybeSingle();
    const second = await client.from("user_time_context").select("iana_timezone").eq("user_id", "u1").maybeSingle();
    assert.equal((first.data as { iana_timezone: string }).iana_timezone, "Africa/Casablanca");
    assert.equal((second.data as { iana_timezone: string }).iana_timezone, "Africa/Casablanca");
    assert.equal(restHits, 1);

    await client.from("user_time_context").upsert({ user_id: "u1", iana_timezone: "UTC" }).select("iana_timezone").single();
    await client.from("user_time_context").select("iana_timezone").eq("user_id", "u1").maybeSingle();
    assert.equal(restHits, 3);
  } finally {
    server.close();
  }
});

test("verifyAccessTokenDirect verifies ES256 JWTs locally via JWKS with zero /auth/v1/user calls", async () => {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1", alg: "ES256" };

  async function signEs256(payload: Record<string, unknown>): Promise<string> {
    const header = Buffer.from(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "k1" })).toString("base64url");
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const sig = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      new TextEncoder().encode(`${header}.${body}`),
    );
    return `${header}.${body}.${Buffer.from(sig).toString("base64url")}`;
  }

  let authUserHits = 0;
  let jwksHits = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/auth/v1/.well-known/jwks.json") {
      jwksHits += 1;
      res.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }
    authUserHits += 1;
    res.statusCode = 500;
    res.end(JSON.stringify({ message: "should not hit /auth/v1/user" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = await signEs256({ sub: "user-es256", exp: nowSec + 300 });
    const expiredJwt = await signEs256({ sub: "user-es256", exp: nowSec - 10 });
    const signatureStart = validJwt.lastIndexOf(".") + 1;
    const replacement = validJwt[signatureStart] === "A" ? "B" : "A";
    const tamperedJwt = `${validJwt.slice(0, signatureStart)}${replacement}${validJwt.slice(signatureStart + 1)}`;

    const cache = new VerifiedTokenCache(30_000);
    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", validJwt, cache), "user-es256");
    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", expiredJwt, cache), null);
    assert.equal(await verifyAccessTokenDirect(baseUrl, "anon", tamperedJwt, cache), null);
    assert.equal(jwksHits, 1);
    assert.equal(authUserHits, 0);
  } finally {
    server.close();
  }
});
