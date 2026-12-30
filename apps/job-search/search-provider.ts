// Keys stay inside the provider closure. Only the fixed API origin receives Authorization.
import { check } from "./cases.ts";
import { publicURL } from "./tools.ts";

export type Hit = { title: string; url: string; snippet?: string };
export type SearchResponse = { hits: Hit[]; notes: string[] };
export interface SearchProvider {
  name: string;
  search(query: string, signal: AbortSignal, sites?: string[]): Promise<SearchResponse>;
}

export function pageURL(value: string) {
  const url = new URL(value);
  check(
    !url.username && !url.password && url.protocol === "https:" && !url.port && !value.includes("\\"),
    "拒绝非公开来源",
  );
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) {
    check(
      !/token|sign|secret|password|api[-_]?key|auth|session|credential|ticket|^key$|^code_verifier$/i.test(name),
      "链接可能含凭据",
    );
    if (/^utm_|^(?:gclid|fbclid|trid|gh_src)$/i.test(name)) url.searchParams.delete(name);
  }
  check(
    !/[\[\]]/.test(url.hostname) && !/(^|\.)(localhost|local|internal|zhipin\.com)\.?$/.test(url.hostname),
    "拒绝非公开来源",
  );
  if (url.pathname === "/" && !url.search) publicURL(url.origin + "/index");
  else publicURL(url.href);
  return url;
}

export async function json(response: Response) {
  check(response.body, "搜索未返回内容");
  const reader = response.body.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      check((size += value.length) <= 2000000, "搜索响应过大");
      parts.push(value);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function bocha(key: string, request = fetch): SearchProvider {
  check(/^[\x21-\x7e]{8,2048}$/.test(key), "博查密钥格式无效");
  return {
    name: "博查",
    async search(query, signal) {
      check(!query.includes(key), "拒绝包含凭据的查询");
      const res = await request("https://api.bocha.cn/v1/web-search", {
        method: "POST",
        signal,
        redirect: "error",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ query, count: 10, summary: false, freshness: "noLimit" }),
      });
      const data = res.ok ? await json(res) : null;
      const status = res.ok ? Number(data?.code) : res.status;
      check(status !== 401 && status !== 403, "博查鉴权失败或无权限");
      check(status !== 402, "博查余额不足");
      check(status !== 429, "博查限流");
      const rows = data?.data?.webPages?.value;
      check(status === 200 && Array.isArray(rows), "博查请求失败或响应格式无效");
      const hits: Hit[] = [];
      for (const item of rows.slice(0, 10)) {
        if (typeof item?.url !== "string" || typeof item.name !== "string" || JSON.stringify(item).includes(key))
          continue;
        hits.push({
          title: item.name.slice(0, 220),
          url: item.url,
          snippet: typeof item.snippet === "string" ? item.snippet.slice(0, 220) : "",
        });
      }
      return { hits, notes: rows.length !== hits.length ? ["部分结果字段无效，已排除"] : [] };
    },
  };
}

export class QuotaExceeded extends Error {}
