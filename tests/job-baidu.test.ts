// Offline only. Standard edition must not upgrade, expose credentials or exceed the same quota across workers.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { BaiduSearchProvider, SearchQuota } from "../apps/job-search/baidu.ts";
import { QuotaExceeded } from "../apps/job-search/search-provider.ts";
import { duration } from "../apps/job-search/web-jobs.ts";
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "quota-"));
  const quota = new SearchQuota(dir);
  t.after(() => {
    quota.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, quota };
}
test("Qianfan sends standard web only; failed tests count, error bodies and key never escape", async (t) => {
  const { quota } = setup(t);
  const secret = "TEST-BAIDU-KEY";
  let count = 0;
  const service = new BaiduSearchProvider(secret, quota, async (url, init) => {
    count++;
    assert.equal(url, "https://qianfan.baidubce.com/v2/ai_search/web_search");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + secret);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      messages: [{ role: "user", content: "北京" }],
      edition: "standard",
      search_source: "baidu_search_v2",
      resource_type_filter: [{ type: "web", top_k: 10 }],
    });
    if (count === 2) return new Response(secret, { status: 401 });
    return Response.json({
      references: [
        { url: "https://example.com/job", title: "职位", type: "web" },
        { title: secret, url: "https://example.com/secret" },
      ],
    });
  });
  const signal = AbortSignal.timeout(5000);
  const results = await service.search("北京", signal);
  assert.equal(results.hits.length, 1);
  await assert.rejects(service.search("北京", signal), /鉴权/);
  assert(!JSON.stringify([service, service.status(), results]).includes(secret));
  assert.equal(service.status().today, 2);
  for (let i = 2; i < 40; i++) quota.reserve();
  await assert.rejects(service.search("北京", signal), QuotaExceeded);
  assert.equal(count, 2);
});
test("Separate processes racing for last slots cannot exceed 40; reopening preserves usage", async (t) => {
  const { dir, quota } = setup(t);
  for (let i = 0; i < 37; i++) quota.reserve();
  const src = `import {SearchQuota} from "./apps/job-search/baidu.ts";const q=new SearchQuota(process.argv[1]);try{q.reserve();console.log("ok")}catch(e){if(e.name!=="Error"||!e.message.includes("额度"))throw e;console.log("limit")}q.db.close()`;
  const results = await Promise.all(
    Array.from({ length: 8 }, () => promisify(execFile)(process.execPath, ["--input-type=module", "-e", src, dir])),
  );
  assert.equal(results.filter((r) => r.stdout.trim() === "ok").length, 3);
  const reopened = new SearchQuota(dir);
  assert.equal(reopened.status().today, 40);
  reopened.db.close();
});
test("Both caps reset at Shanghai midnight; a 31st day cannot exceed 1200", (t) => {
  const { quota } = setup(t);
  for (let day = 1; day <= 30; day++) for (let i = 0; i < 40; i++) quota.reserve(Date.UTC(2026, 0, day));
  assert.throws(() => quota.reserve(Date.parse("2026-01-31T15:59:59Z")), /本月/);
  quota.reserve(Date.parse("2026-01-31T16:00:00Z"));
  assert.equal(quota.status(Date.UTC(2026, 1, 1)).month, 1);
});
test("Internship duration is explicit, separate from weekly attendance, conflicting ranges fail closed", () => {
  assert.equal(duration("实习期至少3个月，每周能够保证4天以上的出勤时间"), "至少3个月");
  assert.equal(duration("实习 3-6 个月"), "3-6 个月");
  assert.equal(duration("每周4天"), "待核实");
  assert.throws(() => duration("实习3个月。实习6个月"), /冲突/);
});
