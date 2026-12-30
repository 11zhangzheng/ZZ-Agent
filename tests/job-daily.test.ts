// Isolated ledger and offline providers. A confirmation must not replay, expand its scope or notify twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Ledger, hour } from "../apps/job-search/cases.ts";
import { saveDaily, dailyPlan, tickDaily, controlDaily, searchDaily, dailyRunner } from "../apps/job-search/daily.ts";
import { assistant } from "../apps/job-search/assistant.ts";
import { cloudProvider } from "../apps/job-search/model.ts";
import { QuotaExceeded } from "../apps/job-search/search-provider.ts";
import type { WebScope } from "../apps/job-search/web-agent.ts";

const prompt = "每天帮我找北京的 Agent 实习";
const plan = dailyPlan(prompt, [])!;
const now = Date.parse("2026-12-31T08:59:00+08:00"),
  nine = now + 60000,
  day = 24 * hour;
const post = {
  title: "示例 · Agent 实习",
  at: nine,
  identity: "co/j1",
  facts: ["北京", "实习"],
  url: "https://jobs.example.org/one",
  quote: "每周四天",
};
const report = { log: [], found: [post], partial: false, issue: "" };
const read = (db: Ledger) => db.read().daily![0];
function create(db: Ledger) {
  return db.change((s) => saveDaily(s, plan, "tab", "confirmation", [], now));
}
test("Daily eligibility requires explicit recurring internship, one city, direction and supported conditions", () => {
  assert.deepEqual(plan, { title: "北京 Agent 实习", days: false, boards: [] });
  assert.equal(dailyPlan(prompt + "，看看每周要到岗几天", [])?.days, true);
  for (const s of [
    "找北京 Agent 实习",
    "取消" + prompt,
    "每天找北京上海 Agent 实习",
    "每天找北京实习",
    prompt + "，每周最多3天",
    "每天找北京Agent全职",
  ])
    assert.equal(dailyPlan(s, []), undefined);
});

test("Only a fresh conversation-bound card can enable daily search, no client criteria or history persisted", async (t) => {
  const db = new Ledger(":memory:");
  t.after(() => db.db.close());
  const provider = cloudProvider("https://model.invalid/v1/chat/completions", "test", "FAKE-KEY");
  const chat = provider.chat!;
  chat.assist = async () => ({
    kind: "web" as const,
    log: [],
    sources: [],
    attempted: 0,
    cited: 0,
    answer: "",
    discovered: 0,
  });
  const run = assistant(db, { provider, profileDays: 0, sources: [], read: async () => "" }, undefined, undefined, {
    name: "百度千帆",
    search: async () => {
      throw Error("unexpected");
    },
  });
  const input = {
    op: "assist",
    connection: chat.info.id,
    conversation: "local",
    question: prompt + " 个人备注PRIVATE",
    confirmed: true,
    scope: "assist-v1",
  };
  assert(!("daily" in (await run(input))));
  const card = await run({ ...input, publicWeb: true });
  assert("daily" in card && card.daily);
  const confirm = { ...input, op: "confirmDaily", token: card.token, title: "上海" };
  await assert.rejects(run({ ...confirm, confirmed: false }));
  await assert.rejects(run({ ...confirm, conversation: "other" }));
  assert.equal(db.read().daily, undefined);
  const first = await run(confirm);
  assert.deepEqual(await run(confirm), first);
  assert.equal(read(db).title, plan.title);
  assert(!JSON.stringify(db.read()).includes("PRIVATE"));
  await run({ ...input, op: "clearTurns" });
  await assert.rejects(run(confirm));
  const old = await run({ ...input, publicWeb: true });
  assert("daily" in old);
  db.change((s) => {
    s.stopGeneration = 1;
  });
  await assert.rejects(run({ ...confirm, token: old.token }));
  assert.equal(db.read().daily?.length, 1);
});

test("Two workers, restart, new day, duplicate opportunity via a different URL, and missed cycles", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daily-")),
    path = join(dir, "jobs.db");
  const db = new Ledger(path);
  assert.equal(create(db), create(db));
  assert.throws(() => db.change((s) => saveDaily(s, plan, "tab", "other", [], now)));
  assert.equal(read(db).next, nine);
  db.db.close();
  const a = new Ledger(path),
    b = new Ledger(path);
  t.after(() => {
    a.db.close();
    b.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let count = 0;
  const run = async () => {
    count++;
    return report;
  };
  await tickDaily(a, run, () => now);
  assert.equal(count, 0);
  await Promise.all([tickDaily(a, run, () => nine), tickDaily(b, run, () => nine)]);
  assert.equal(count, 1);
  assert.equal(read(a).events.length, 1);
  assert.equal(read(a).next, nine + day);
  const alias = { ...post, url: "https://jobs.example.org/alias" };
  await tickDaily(
    b,
    async () => ({ ...report, found: [alias] }),
    () => nine + day,
  );
  assert.equal(read(a).events.length, 1);
  assert.equal(read(a).results.length, 1);
  await tickDaily(
    a,
    async () => ({ ...report, found: [alias, { ...post, url: "https://jobs.example.org/two", identity: "co/j2" }] }),
    () => nine + 4 * day,
  );
  assert.equal(read(a).events.length, 2);
  assert.match(read(a).reason, /错过 2 次.*新增 1 条/);
  assert.equal(read(a).results.length, 2);
  assert.equal(a.read().mode, "未启用");
  await tickDaily(b, run, () => now + 30 * day);
  assert.equal(read(b).phase, "done");
  assert.equal(count, 1);
});

test("Cancellation invalidates a running lease, pause and emergency stop deny work and stale commands", async (t) => {
  const db = new Ledger(":memory:");
  t.after(() => db.db.close());
  const id = create(db);
  const control = (action: string, time: number, version = read(db).version) =>
    db.change((s) => controlDaily(s, id, version, action, time));
  control("pause", now);
  assert.throws(() => control("resume", now, 1));
  let calls = 0;
  const run = async () => {
    calls++;
    return report;
  };
  await tickDaily(db, run, () => nine);
  db.change((s) => {
    s.mode = "停止";
  });
  assert.throws(() => control("resume", now));
  db.change((s) => {
    s.mode = "暂停";
  });
  control("resume", now);
  await tickDaily(
    db,
    async (_, active) => {
      control("cancel", nine);
      assert.throws(active);
      return report;
    },
    () => nine,
  );
  await tickDaily(db, run, () => nine + day);
  assert.equal(calls, 0);
  assert.equal(read(db).phase, "cancelled");
  assert.equal(read(db).results.length, 0);
  assert.equal(read(db).events.length, 0);
});

test("Interrupted worker never repeats a paid request that day; repeated missing config alerts only once", async (t) => {
  const db = new Ledger(":memory:");
  t.after(() => db.db.close());
  create(db);
  db.change((s) => {
    const task = s.daily![0];
    task.phase = "running";
    task.lastAttempt = nine;
    task.lease = { id: "dead", until: nine + hour };
  });
  await tickDaily(db, dailyRunner(), () => nine + hour);
  assert.equal(read(db).next, nine + day);
  for (const i of [1, 2]) await tickDaily(db, dailyRunner(), () => nine + i * day);
  assert.equal(read(db).events.length, 2);
  assert.equal(read(db).phase, "blocked");
  assert.equal(read(db).success, undefined);
});

test("Daily budget, untrusted URLs, duplicate identity, partial reads and hard quota stop", async () => {
  let reads = 0,
    calls = 0;
  const scope: WebScope = {
    instruction: "",
    validate() {},
    providers: [
      {
        name: "test",
        async search(query) {
          calls++;
          assert.equal(query, plan.title);
          return {
            hits: [
              { title: "", url: "http://localhost/" },
              ...Array.from({ length: 9 }, (_, i) => ({ url: post.url + i, title: "实习" })),
            ],
            notes: [],
          };
        },
      },
    ],
    read: async (h) => {
      reads++;
      if (reads === 1) throw Error("遇到验证码");
      return { ...post, url: h.url, text: post.quote };
    },
  };
  const r = await searchDaily(scope, plan, () => {});
  assert.equal(r.found.length, 1);
  assert.equal(reads, 8);
  assert(r.partial);
  scope.providers.unshift({
    name: "limit",
    async search() {
      throw new QuotaExceeded("百度搜索今日额度已用尽");
    },
  });
  assert.match((await searchDaily(scope, plan, () => {})).issue, /额度/);
  assert.equal(calls, 1);
});

test("An unseen official link can displace previously verified hits in the bounded daily round", async () => {
  const hits = Array.from({ length: 9 }, (_, i) => ({ title: post.title, url: post.url + i, company: "示例" }));
  const scope: WebScope = {
    instruction: "",
    validate() {},
    providers: [
      {
        name: "目录",
        async search() {
          return { hits, notes: [] };
        },
      },
    ],
    read: async (h) => ({ ...post, url: h.url, identity: h.url, text: post.quote }),
  };
  const r = await searchDaily(scope, plan, () => {}, new Set(hits.slice(0, 8).map((h) => h.url)));
  assert.equal(r.found.length, 5);
  assert.equal(r.found[0].url, hits[8].url);
  assert.match(r.log.at(-1)!.outcome, /未读取 4 条/);
});
