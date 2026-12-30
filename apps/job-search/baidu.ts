import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { check } from "./cases.ts";
import { QuotaExceeded, json, type Hit, type SearchProvider } from "./search-provider.ts";

export class SearchQuota {
  readonly db: DatabaseSync;
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dir, "baidu-search.db"));
    this.db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS usage(day TEXT PRIMARY KEY, calls INTEGER NOT NULL CHECK(calls BETWEEN 0 AND 40))",
    );
  }
  status(now = Date.now()) {
    const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
    const row = this.db
      .prepare(
        "SELECT coalesce(sum(calls) FILTER (WHERE day=?),0) AS today, coalesce(sum(calls),0) AS month FROM usage WHERE substr(day,1,7)=?",
      )
      .get(day, day.slice(0, 7))!;
    const today = Number(row.today),
      month = Number(row.month);
    return { day, today, month, remaining: Math.min(40 - today, 1200 - month) };
  }
  reserve(now?: number) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const usage = this.status(now);
      if (usage.remaining <= 0)
        throw new QuotaExceeded(usage.month >= 1200 ? "百度搜索本月额度已用尽" : "百度搜索今日额度已用尽");
      this.db.prepare("INSERT INTO usage VALUES(?,1) ON CONFLICT(day) DO UPDATE SET calls=calls+1").run(usage.day);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}

export class BaiduSearchProvider implements SearchProvider {
  readonly name = "百度千帆";
  #key: string;
  #request: typeof fetch;
  #quota: SearchQuota;
  #state = "已配置，未测试";
  constructor(key: string, quota: SearchQuota, request = fetch) {
    this.#key = key;
    this.#quota = quota;
    this.#request = request;
  }
  status() {
    const usage = this.#quota.status();
    return { ...usage, state: usage.remaining <= 0 ? "已达本地额度上限" : this.#state };
  }
  async search(query: string, signal: AbortSignal, sites?: string[]) {
    signal.throwIfAborted();
    check(/^[\x21-\x7e]{8,2048}$/.test(this.#key), "百度密钥格式无效");
    check(query.trim() && !query.includes(this.#key), "百度搜索词无效");
    this.#quota.reserve();
    let failure = "百度搜索请求或响应异常";
    try {
      const response = await this.#request("https://qianfan.baidubce.com/v2/ai_search/web_search", {
        method: "POST",
        redirect: "error",
        signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + this.#key },
        body: JSON.stringify({
          messages: [{ role: "user", content: query }],
          search_source: "baidu_search_v2",
          edition: "standard",
          ...(sites?.length ? { search_filter: { match: { site: sites } } } : {}),
          resource_type_filter: [{ type: "web", top_k: 10 }],
        }),
      });
      if ([401, 403].includes(response.status)) failure = "百度鉴权失败或无权限";
      if (response.status === 429) failure = "百度搜索限流或额度不足";
      if (response.status === 402) failure = "百度搜索余额不足";
      check(response.ok);
      const data = await json(response);
      check(!data.error_code && !data.error && Array.isArray(data.references));
      const hits: Hit[] = [];
      for (const item of data.references.slice(0, 10)) {
        if (
          typeof item?.url !== "string" ||
          typeof item.title !== "string" ||
          (item.type && item.type !== "web") ||
          JSON.stringify(item).includes(this.#key)
        )
          continue;
        hits.push({ url: item.url, title: item.title.slice(0, 220) });
      }
      this.#state = "最近请求成功";
      return { hits, notes: data.references.length !== hits.length ? ["部分无效结果已排除"] : [] };
    } catch {
      this.#state = signal.aborted ? "百度搜索超时" : failure;
      throw Error(this.#state);
    }
  }
}
