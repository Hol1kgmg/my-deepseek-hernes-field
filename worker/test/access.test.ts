import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { isOwner } from "../src/access.ts";

const config = {
  teamDomain: "https://team.cloudflareaccess.com",
  audience: "app-aud",
  allowedEmail: "owner@example.com",
};
const { publicKey, privateKey } = await generateKeyPair("RS256");
const keySet = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: "RS256" }] });

async function requestWith(
  claims: { email?: string; aud?: string; iss?: string; exp?: string } = {},
  key = privateKey,
): Promise<Request> {
  const token = await new SignJWT({ email: claims.email ?? config.allowedEmail })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(claims.iss ?? config.teamDomain)
    .setAudience(claims.aud ?? config.audience)
    .setExpirationTime(claims.exp ?? "5m")
    .sign(key);
  return new Request("https://chat.example/", { headers: { "cf-access-jwt-assertion": token } });
}

test("本人の有効なトークンを通す", async () => {
  assert.equal(await isOwner(await requestWith(), config, keySet), true);
  assert.equal(await isOwner(await requestWith({ email: "Owner@Example.com" }), config, keySet), true);
});

test("トークンが無ければ拒否する", async () => {
  assert.equal(await isOwner(new Request("https://chat.example/"), config, keySet), false);
});

test("別人・別アプリ・別チーム・期限切れ・別の鍵を拒否する", async () => {
  const other = await generateKeyPair("RS256");
  for (const request of [
    await requestWith({ email: "other@example.com" }),
    await requestWith({ aud: "other-aud" }),
    await requestWith({ iss: "https://other.cloudflareaccess.com" }),
    await requestWith({ exp: "-5m" }),
    await requestWith({}, other.privateKey),
  ]) {
    assert.equal(await isOwner(request, config, keySet), false);
  }
});

test("設定が欠けていれば、有効なトークンでも拒否する", async () => {
  for (const key of ["teamDomain", "audience", "allowedEmail"] as const) {
    assert.equal(await isOwner(await requestWith(), { ...config, [key]: "" }, keySet), false);
  }
});
