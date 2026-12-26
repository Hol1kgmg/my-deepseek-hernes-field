import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface AccessConfig {
  teamDomain: string;
  audience: string;
  allowedEmail: string;
}

const keySets = new Map<string, JWTVerifyGetKey>();

function keySetFor(teamDomain: string): JWTVerifyGetKey {
  let keySet = keySets.get(teamDomain);
  if (!keySet) {
    keySet = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", teamDomain));
    keySets.set(teamDomain, keySet);
  }
  return keySet;
}

export async function isOwner(
  request: Request,
  config: AccessConfig,
  keySet?: JWTVerifyGetKey,
): Promise<boolean> {
  const { teamDomain, audience, allowedEmail } = config;
  // jose は audience が空だと検証自体を省くため、設定漏れをここで拒否する
  if (!teamDomain || !audience || !allowedEmail) return false;

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return false;

  try {
    const { payload } = await jwtVerify(token, keySet ?? keySetFor(teamDomain), {
      issuer: teamDomain,
      audience,
      requiredClaims: ["exp", "email"],
    });
    return String(payload.email).toLowerCase() === allowedEmail.toLowerCase();
  } catch {
    return false;
  }
}
