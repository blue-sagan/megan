import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

function encodeBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

export async function createAccessFixture() {
  const issuer = `https://team-${crypto.randomUUID()}.cloudflareaccess.com`;
  const audience = `aud-${crypto.randomUUID()}`;
  const kid = `key-${crypto.randomUUID()}`;
  const keyPair = await webcrypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256"
    },
    true,
    ["sign", "verify"]
  );

  const jwk = await webcrypto.subtle.exportKey("jwk", keyPair.publicKey);
  jwk.kid = kid;
  jwk.use = "sig";
  jwk.alg = "RS256";

  async function signToken(overrides = {}) {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "RS256", typ: "JWT", kid };
    const claims = {
      iss: issuer,
      aud: [audience],
      sub: "user-subject-123",
      email: "owner@example.test",
      iat: now,
      nbf: now - 5,
      exp: now + 300,
      ...overrides
    };
    const encodedHeader = encodeBase64Url(Buffer.from(JSON.stringify(header)));
    const encodedClaims = encodeBase64Url(Buffer.from(JSON.stringify(claims)));
    const signingInput = `${encodedHeader}.${encodedClaims}`;
    const signature = await webcrypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      keyPair.privateKey,
      new TextEncoder().encode(signingInput)
    );
    return `${signingInput}.${encodeBase64Url(signature)}`;
  }

  const fetchImpl = async (url) => {
    assert.equal(String(url), `${issuer}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  const env = {
    CF_ACCESS_TEAM_DOMAIN: issuer,
    CF_ACCESS_AUD: audience
  };

  return { issuer, audience, kid, env, signToken, fetchImpl };
}
