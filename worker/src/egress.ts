import { retarget } from "./url.ts";

export const DEEPSEEK_HOST = "api.deepseek.com";

export function withApiKey(request: Request, origin: string, apiKey: string): Request | undefined {
  const url = new URL(request.url);
  // インターセプトは TLS の SNI で決まり、URL はコンテナが選べる Host ヘッダー由来なので別に確かめる
  if (url.protocol !== "https:" || url.host !== DEEPSEEK_HOST) return undefined;

  const authorized = new Request(retarget(request.url, origin), request);
  // モデル API は x-api-key、Web 検索 API は Bearer と、dsh が使い分ける
  if (authorized.headers.has("x-api-key")) authorized.headers.set("x-api-key", apiKey);
  if (authorized.headers.has("authorization")) authorized.headers.set("authorization", `Bearer ${apiKey}`);
  return authorized;
}
