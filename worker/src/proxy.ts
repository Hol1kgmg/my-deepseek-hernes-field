import { retarget } from "./url.ts";

function isPageNavigation(request: Request): boolean {
  return (
    request.method === "GET" &&
    request.headers.get("sec-fetch-mode") === "navigate" &&
    request.headers.get("sec-fetch-dest") === "document" &&
    new URL(request.url).pathname === "/"
  );
}

// dsh の Cookie をこちらで付けるので、dsh の SameSite=Strict によるクロスサイト防御は効かない
export function isSameSiteRequest(request: Request, publicHost: string): boolean {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== `https://${publicHost}`) return false;
  return request.headers.get("sec-fetch-site") !== "cross-site" || isPageNavigation(request);
}

export function toContainerRequest(request: Request, publicHost: string, dshCookie: string): Request {
  const url = retarget(request.url, `http://${publicHost}`);

  const forwarded = new Request(url, request);
  for (const name of [...forwarded.headers.keys()]) {
    if (name.startsWith("cf-access-")) forwarded.headers.delete(name);
  }
  // Access のログイン画面から戻る遷移は cross-site になり、dsh が拒否する
  if (isPageNavigation(request)) forwarded.headers.delete("sec-fetch-site");
  // 差し替えて、Access の Cookie をコンテナに渡さない
  forwarded.headers.set("cookie", dshCookie);
  return forwarded;
}

export function toBrowserResponse(response: Response): Response {
  if (response.status === 101) return response;
  const forwarded = new Response(response.body, response);
  forwarded.headers.delete("set-cookie");
  return forwarded;
}
