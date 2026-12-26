import assert from "node:assert/strict";
import { test } from "node:test";
import { withApiKey } from "../src/egress.ts";
import { isSameSiteRequest, toBrowserResponse, toContainerRequest } from "../src/proxy.ts";

const HOST = "chat.example";

function fakeRequest(path: string, headers: Record<string, string> = {}, method = "GET"): Request {
  const request = new Request(`https://${HOST}${path}`, { method });
  // Node の Request は sec-* と cookie の設定を黙って捨てる
  Object.defineProperty(request, "headers", { value: new Headers(headers) });
  return request;
}

const navigation = {
  "sec-fetch-site": "cross-site",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
};

test("同一オリジンと、ログイン画面から戻るページ遷移を通す", () => {
  assert.equal(isSameSiteRequest(fakeRequest("/"), HOST), true);
  assert.equal(isSameSiteRequest(fakeRequest("/api/x", { origin: `https://${HOST}` }, "POST"), HOST), true);
  assert.equal(isSameSiteRequest(fakeRequest("/", navigation), HOST), true);
});

test("他サイトからの API 呼び出し・WebSocket・埋め込みを拒否する", () => {
  for (const request of [
    fakeRequest("/api/x", { origin: "https://evil.example" }, "POST"),
    fakeRequest("/api/remote.mux", { origin: "https://evil.example", upgrade: "websocket" }),
    fakeRequest("/", { origin: "null" }, "POST"),
    fakeRequest("/api/x", navigation),
    fakeRequest("/", { ...navigation, "sec-fetch-dest": "iframe" }),
    fakeRequest("/api/x", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" }),
  ]) {
    assert.equal(isSameSiteRequest(request, HOST), false);
  }
});

test("コンテナに Access の資格情報を渡さず、クエリは書き換えない", () => {
  const request = new Request(`https://${HOST}/plugins/??@a/b.js,@c/d.js&rev=1`, {
    headers: { "cf-access-jwt-assertion": "jwt", "cf-access-authenticated-user-email": "a@b", accept: "*/*" },
  });
  const forwarded = toContainerRequest(request, HOST, "dsh-auth-x=1");
  assert.equal(forwarded.url, `http://${HOST}/plugins/??@a/b.js,@c/d.js&rev=1`);
  assert.equal(forwarded.headers.has("cf-access-jwt-assertion"), false);
  assert.equal(forwarded.headers.has("cf-access-authenticated-user-email"), false);
  assert.equal(forwarded.headers.get("accept"), "*/*");
});

test("どのホスト・ポートで受けても、公開ホスト宛てに揃える", () => {
  const cookie = "dsh-auth-x=1";
  assert.equal(toContainerRequest(new Request("http://127.0.0.1:8787/a?b=1"), HOST, cookie).url, `http://${HOST}/a?b=1`);
  assert.equal(toContainerRequest(new Request(`https://${HOST}//evil.example/x`), HOST, cookie).url, `http://${HOST}//evil.example/x`);
});

test("dsh の Cookie をブラウザに渡さない", () => {
  const response = toBrowserResponse(new Response("ok", { headers: { "set-cookie": "dsh-auth-x=1", etag: "e" } }));
  assert.equal(response.headers.has("set-cookie"), false);
  assert.equal(response.headers.get("etag"), "e");
});

test("DeepSeek 宛てのときだけ、送られてきた形式に合わせて API キーを付ける", () => {
  const to = (url: string, headers: Record<string, string>) =>
    withApiKey(new Request(url, { headers }), "https://api.deepseek.com", "real");

  const model = to("https://api.deepseek.com/anthropic/v1/messages?b=1", { "x-api-key": "dummy" });
  assert.equal(model?.url, "https://api.deepseek.com/anthropic/v1/messages?b=1");
  assert.equal(model?.headers.get("x-api-key"), "real");
  assert.equal(model?.headers.has("authorization"), false);

  const search = to("https://api.deepseek.com/v1/tools/search", { authorization: "Bearer dummy" });
  assert.equal(search?.headers.get("authorization"), "Bearer real");

  const tricky = to("https://api.deepseek.com//evil.example/x", { "x-api-key": "dummy" });
  assert.equal(tricky && new URL(tricky.url).host, "api.deepseek.com");

  assert.equal(to("https://evil.example/", { "x-api-key": "dummy" }), undefined);
  assert.equal(to("http://api.deepseek.com/", { "x-api-key": "dummy" }), undefined);
  assert.equal(to("https://api.deepseek.com:8443/", { "x-api-key": "dummy" }), undefined);
});
