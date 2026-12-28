// ZZ-002: keep the dashboard separate from delivery, and never report an unverified source as healthy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  Ledger,
  fresh,
  post,
  collect,
  hour,
  update,
  log,
  canSend,
  approve,
  profile,
} from "../apps/job-search/cases.ts";
import { today, decide, linkText, saveLink, completeLink } from "../apps/job-search/today.ts";
import { configured, health, scan } from "../apps/job-search/sources.ts";

const now = Date.parse("2026-12-27T01:10:00Z");
const sample = post({
  title: "Agent Harness 实习",
  city: "北京",
  company: "测试",
  source: "官网",
  url: "https://example.invalid/job/1",
  email: "test@example.invalid",
  jd: "Agent 工具编排",
  deadline: new Date(now + 7 * hour).toISOString(),
});
function setup() {
  const s = fresh();
  s.mode = "运行中";
  s.end = now + 30 * 24 * hour;
  s.profile = profile({ name: "测试", facts: "智能体工作流", graduate: "在读", start: "下月", pdf: "JVBERi0x" });
  return s;
}
const dir = () => mkdtempSync(join(tmpdir(), "zz-today-"));
const url = "https://www.zhipin.com/job_detail/test.html";

test("ZZ-002 AC12: one HTTPS detail URL, BOSS tracking variants and distinct external query IDs", () => {
  const s = setup();
  for (const invalid of [
    "",
    "无链接",
    url + " " + url,
    "http://example.invalid/job",
    "https://example.invalid",
    "https://a:b@site.invalid/job",
    url + "x".repeat(2000),
    "javascript:alert(1)",
  ])
    assert.throws(() => linkText(invalid));
  assert.ok(saveLink(s, "转发 " + url + "?from=share。", now).saved);
  const id = s.leads![0].id;
  assert.equal(saveLink(s, url + "?from=two", now).lead, id);
  assert.equal(saveLink(s, url.replace("www.", "m."), now).lead, id);
  saveLink(s, "https://example.invalid/job?id=1", now);
  saveLink(s, "https://example.invalid/job?id=2", now);
  assert.equal(s.leads!.length, 3);
  assert.equal(today(s, now).tracking, 0);
  completeLink(s, { ...sample, id }, now);
  assert.equal(s.jobs.length, 1);
  assert.equal(s.jobs[0].url, url + "?from=share");
  assert.ok(!canSend(s, s.jobs[0], now));
  assert.equal(saveLink(s, url, now).job, s.jobs[0].id);
  assert.throws(() => completeLink(s, { ...sample, id }, now));
  assert.equal(s.jobs.length, 1);
});

test("ZZ-002 AC11/13: old SQLite ledger, interrupted promotion rolls back; old reader still sees receipts", () => {
  const tmp = dir(),
    file = join(tmp, "jobs.db");
  const original = setup();
  const j = collect(original, sample, now);
  update(j, "收件", "模拟回执", "", now);
  const before = new DatabaseSync(file);
  before.exec("CREATE TABLE ledger(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  before.prepare("INSERT INTO ledger VALUES(1,?)").run(JSON.stringify(original));
  before.close();
  let db = new Ledger(file);
  try {
    db.change((s) => saveLink(s, url, now));
    db.db.close();
    db = new Ledger(file);
    const id = db.read().leads![0].id;
    assert.throws(() => db.change((s) => completeLink(s, { id, company: "测试" }, now)));
    const details = { id, company: "新公司", title: "Agent 实习", jd: "Agent 评测" };
    assert.throws(() =>
      db.change((s) => {
        completeLink(s, details, now);
        throw Error("interrupt");
      }),
    );
    assert.equal(db.read().leads!.length, 1);
    assert.equal(db.read().jobs.length, 1);
    db.change((s) => completeLink(s, details, now));
    assert.equal(db.read().leads!.length, 0);
    const old = new DatabaseSync(file);
    const raw = old.prepare("SELECT data FROM ledger WHERE id=1").get()!;
    const s = JSON.parse(String(raw.data));
    assert.equal(s.jobs.length, 2);
    assert.equal(s.jobs[1].receipt, "模拟回执");
    old.close();
  } finally {
    db.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("ZZ-002 AC01/02/14: merge deadline into decision, invitation first, booked interview is an appointment", () => {
  const s = setup();
  const j = collect(s, sample, now);
  const k = collect(s, { ...sample, url: sample.url + "x", company: "二" }, now);
  update(k, "邀约", "视频", new Date(now + hour).toISOString(), now);
  const snapshot = today(s, now);
  assert.equal(snapshot.queue.length, 2);
  assert.equal(snapshot.queue[0].kind, "invite");
  assert.equal(snapshot.queue[1].job, j.id);
  assert.doesNotMatch(JSON.stringify(snapshot), /JVBERi|test@example|智能体工作流/);
  update(k, "确认参加", "", "", now);
  const { queue, next } = today(s, now);
  assert.equal(next?.job, k.id);
  assert.equal(queue.length, 1);
  decide(s, { ...queue[0], op: "review" }, now);
  assert.equal(today(s, now).queue.length, 0);
  assert.ok(!j.approval && !j.sent);
  log(j, now, "资料有变");
  assert.equal(today(s, now).queue.length, 1);
  assert.throws(() => decide(s, { ...queue[0], op: "review" }, now));
});
test("ZZ-002 AC03/04: precise cutoff, undo, urgent protection, changed evidence, no implicit authorizations", () => {
  const s = setup();
  const j = collect(s, sample, now);
  const d = today(s, now).queue[0];
  assert.equal(d.later, now + hour);
  const defer = { ...d, op: "defer", until: d.later };
  assert.throws(() => decide(s, { ...defer, until: now + 2 * hour }, now));
  decide(s, defer, now);
  assert.equal(today(s, now + hour - 1).later.length, 1);
  assert.equal(today(s, now + hour).queue[0].later, 0);
  assert.throws(() => decide(s, defer, now + hour));
  decide(s, { ...d, op: "restore" }, now + 1);
  assert.equal(today(s, now + 1).queue.length, 1);
  decide(s, defer, now + 2);
  assert.equal(j.rev, 1);
  log(j, now + 3, "来源变化");
  assert.equal(today(s, now + 3).later.length, 0);
  approve(s, j, now + 4);
  const approval = today(s, now + 4).queue[0];
  const saved = structuredClone(j.approval);
  decide(s, { ...approval, op: "defer", until: approval.later }, now + 4);
  assert.deepEqual(j.approval, saved);
  j.status = "提交待核实";
  log(j, now + 5, "未知结果");
  const unknown = today(s, now + 5).queue[0];
  assert.equal(unknown.kind, "result");
  assert.equal(unknown.later, 0);
  assert.throws(() => decide(s, { ...unknown, op: "review" }, now + 6));
});
test("ZZ-002 AC14: job-specific days, persistence within version, no profile edits", () => {
  const s = setup();
  const j = collect(s, { ...sample, days: 4 }, now);
  const d = today(s, now).queue[0];
  assert.equal(d.kind, "days");
  assert.throws(() => decide(s, { ...d, op: "review", days: 8 }, now));
  assert.equal(today(s, now).queue.length, 1);
  decide(s, { ...d, op: "review", days: 3 }, now);
  assert.equal(s.profile.days, 0);
  assert.match(s.decisions![d.id].result!, /条件不符/);
  assert.ok(!canSend(s, j, now));
});
test("ZZ-002 AC05/06/09: four sources, stale results, partial failures, late replies and malformed configuration", async () => {
  const tmp = dir(),
    db = new Ledger(":memory:");
  try {
    db.change((s) => Object.assign(s, setup()));
    const feeds = Array.from({ length: 4 }, (_, i) => ({ name: "来源" + i, url: sample.url + "/" + i }));
    const config = join(tmp, "feeds.json");
    writeFileSync(config, JSON.stringify(feeds));
    const read = () => health(db.read(), configured(tmp), now + 100);
    assert.ok(read().every((v) => v.status === "尚未核实"));
    const response = () => new Response(JSON.stringify({ complete: true, jobs: [] }));
    await scan(db, tmp, async () => response(), now);
    assert.ok(read().every((v) => v.status === "正常"));
    assert.ok(health(db.read(), configured(tmp), now + hour).every((v) => v.status === "记录已过期"));
    const pending = Promise.withResolvers<Response>();
    const old = scan(db, tmp, () => pending.promise, now + 1);
    const mock = async (url: Parameters<typeof fetch>[0]) =>
      String(url).endsWith("/2") ? new Response('{"complete":false}') : response();
    await scan(db, tmp, mock, now + 2);
    pending.resolve(new Response(JSON.stringify({ complete: true, jobs: [sample] })));
    await old;
    assert.equal(db.read().jobs.length, 0);
    const status = read();
    assert.equal(status.filter((v) => v.status === "正常").length, 3);
    assert.equal(status[2].at, now + 2);
    assert.equal(db.read().checks![status[2].name].success, now);
    assert.ok(!JSON.stringify(status).includes("https:"));
    writeFileSync(config, "bad config");
    assert.equal(read()[0].status, "配置异常");
    await scan(
      db,
      tmp,
      async () => {
        throw Error("unexpected fetch");
      },
      now + 3,
    );
    assert.equal(read()[0].status, "配置异常");
  } finally {
    db.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
