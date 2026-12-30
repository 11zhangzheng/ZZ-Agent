// ZZ-005: single-choice routing, no hidden writes, no authority inherited from the global job search.
// All model and public-page responses here are fixtures. No external accounts or real mail.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assistant, prepareQuestion } from "../apps/job-search/assistant.ts";
import { Ledger, hour } from "../apps/job-search/cases.ts";
import { cloudProvider } from "../apps/job-search/model.ts";
import { command, pauseTasks, tickTasks, createTask } from "../apps/job-search/loop.ts";
import { type Runtime } from "../apps/job-search/tools.ts";

const src = {
  code: "R17",
  company: "PRIVATE-COMPANY",
  url: "https://posting.invalid/job",
  passages: ["公开职责仅用于本地核实"],
};
const call = (target = "R17", offer = true, name = "lookupJob") => ({
  type: "function",
  function: { name, arguments: JSON.stringify({ target, offer }) },
});
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "zz005-"));
  const file = join(dir, "jobs.db");
  const db = new Ledger(file);
  t.after(() => {
    db.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const model: { message: unknown; requests: string[] } = { message: { tool_calls: [call()] }, requests: [] };
  const provider = cloudProvider("https://model.invalid/v1/chat/completions", "test", "FAKE-KEY", async (_, init) => {
    model.requests.push(String(init?.body));
    return Response.json({ choices: [{ message: model.message }] });
  });
  const job = {
    ...src,
    jd: src.passages[0] + "。PRIVATE-EXTRA",
    title: "岗位",
    city: "北京",
    days: 3,
    closed: false,
    deadline: "",
  };
  const counts = { reads: 0, inspects: 0 };
  const rt: Runtime = {
    provider,
    sources: [src],
    profileDays: 0,
    async read() {
      counts.reads++;
      return JSON.stringify({ complete: true, jobs: [job] });
    },
  };
  const run = assistant(db, rt, async () => {
    counts.inspects++;
    return job;
  });
  const common = { conversation: "thread", confirmed: true, scope: "assist-v1", connection: provider.chat!.info.id };
  const ask = (x = {}) => run({ ...common, op: "assist", question: "看看 R17 可以吗", history: [], ...x });
  async function plan(x = {}) {
    const output = await ask(x);
    assert.ok("token" in output && output.token);
    return output.token;
  }
  const act = (token: string, op = "lookup", x = {}) => run({ ...common, token, op, ...x });
  async function query() {
    const token = await plan();
    await act(token);
    return token;
  }
  const track = async () => act(await query(), "confirmFollow");
  const task = () => db.read().tasks![0];
  const due = () =>
    db.change((s) => {
      s.tasks![0].next = Date.now() - 1000;
    });
  const user = (op: string) => db.change((s) => command(s, { op, id: task().id, version: task().version }));
  return { dir, file, db, rt, ask, plan, act, query, track, job, counts, model, task, due, user };
}
test("ZZ005 AC01/02/03: same text, model chooses answer or one validated tool. History is explicit", async (t) => {
  const { ask, plan, act, counts, model, db } = setup(t);
  await assert.rejects(ask({ scope: undefined }));
  await assert.rejects(ask({ confirmed: false }));
  await assert.rejects(ask({ question: "我的简历如下：PRIVATE" }));
  assert.equal(model.requests.length, 0);
  model.message = { content: "**你好**", reasoning_content: "PRIVATE" };
  const result = await ask({ history: [{ question: "上文", answer: "回答" }], profile: "PRIVATE" });
  assert.equal("answer" in result && result.answer, "**你好**");
  const body = JSON.parse(model.requests[0]);
  assert.equal(body.tool_choice, "auto");
  assert.deepEqual(
    body.tools.map((v: { function: { name: string } }) => v.function.name),
    ["lookupJob"],
  );
  assert.equal(body.messages.length, 4);
  for (const calls of [
    [call("R17", true, "send")],
    [call(), call()],
    [call("R1")],
    [call("@last")],
    [call("@link")],
    [
      {
        type: "function",
        function: { name: "lookupJob", arguments: '{"target":"R17","offer":true,"authorized":true}' },
      },
    ],
  ]) {
    model.message = { tool_calls: calls };
    await assert.rejects(ask());
  }
  assert.equal(counts.reads, 0);
  model.message = { tool_calls: [call("R17", false)] };
  const token = await plan();
  const row = await act(token);
  assert.ok("evidence" in row && row.evidence?.days === 3);
  await assert.rejects(act(token, "confirmFollow"));
  assert.equal(db.read().tasks, undefined);
  assert.equal(db.read().leads, undefined);
  assert.equal(counts.reads, 1);
  assert.doesNotMatch(model.requests.join(""), /PRIVATE|FAKE-KEY|posting.invalid|公开职责/);
});
test("ZZ005 AC04: links stay local, separate page and excerpt consent, one-shot dismissal", async (t) => {
  const { plan, act, model, counts, db } = setup(t);
  const question = "帮忙看看 " + src.url;
  model.message = { tool_calls: [call("@link")] };
  await assert.rejects(plan({ question }));
  const token = await plan({ question, preview: prepareQuestion(question).question });
  assert.doesNotMatch(model.requests[0], /posting.invalid/);
  await assert.rejects(act(token));
  assert.equal(counts.inspects, 0);
  await act(token, "lookup", { authorized: true });
  await assert.rejects(act(token, "lookup", { reviewed: true, passages: ["伪造"] }));
  assert.equal(counts.reads, 0);
  await act(token, "lookup", { reviewed: true, passages: src.passages });
  await act(token, "dismiss");
  await assert.rejects(act(token, "confirmFollow"));
  assert.equal(db.read().revision, 0);
});
test("ZZ005 AC05: stale, changed, revoked, cross-thread and duplicate decisions", async (t) => {
  const { query, act, job, task, db, rt, counts } = setup(t);
  const token = await query();
  await assert.rejects(act(token, "confirmFollow", { conversation: "other" }));
  await assert.rejects(act(token, "confirmFollow", { confirmed: false }));
  await assert.rejects(act(token, "confirmFollow", { connection: "other" }));
  job.days = 4;
  await assert.rejects(act(token, "confirmFollow"), /变化/);
  assert.equal(db.read().tasks, undefined);
  const fresh = await query();
  const results = await Promise.allSettled([act(fresh, "confirmFollow"), act(fresh, "confirmFollow")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const before = counts.reads;
  assert.deepEqual(await act(fresh, "confirmFollow"), { task: task().id });
  assert.equal(counts.reads, before);
  assert.equal(db.read().tasks?.length, 1);
  assert.equal(task().watch?.conversationId, "thread");
  assert.doesNotMatch(JSON.stringify(task()), /看看 R17|FAKE-KEY|PRIVATE-EXTRA/);
  const next = await query();
  rt.sources = [];
  await assert.rejects(act(next, "confirmFollow"));
  assert.equal(task().version, 2);
});
test("ZZ005 AC06/07: independent watch across restart without provider, no scan, quiet unless changed", async (t) => {
  const { file, track, model, task, db, rt, due, job, user } = setup(t);
  await track();
  assert.equal(model.requests.length, 1);
  assert.equal(db.read().mode, "未启用");
  assert.equal(db.read().jobs.length, 0);
  delete rt.provider;
  const reopened = new Ledger(file);
  t.after(() => reopened.db.close());
  due();
  await Promise.all([tickTasks(db, rt), tickTasks(reopened, rt)]);
  assert.equal(task().wakes.length, 1);
  assert.equal(task().watch?.events.length, 0);
  db.change((s) => {
    s.mode = "暂停";
    pauseTasks(s);
  });
  assert.equal(task().phase, "tracking");
  job.days = 4;
  due();
  await tickTasks(reopened, rt);
  assert.equal(task().watch!.events.length, 1);
  assert.match(task().reason, /3 → 4/);
  due();
  await tickTasks(reopened, rt);
  assert.equal(task().watch!.events.length, 1);
  assert.equal(task().next > Date.now(), true);
  user("pauseLoop");
  await tickTasks(reopened, rt);
  assert.equal(task().phase, "paused");
  user("retryLoop");
  job.closed = true;
  db.change((s) => {
    s.tasks![0].wakes = [];
  });
  await tickTasks(reopened, rt);
  assert.equal(task().phase, "done");
  assert.equal(task().watch!.events.length, 2);
  assert.equal(db.read().mode, "暂停");
});
test("ZZ005 AC06/07: real --tick with withdrawn source, no full search or cloud, one private notice", async (t) => {
  const { dir, track, task, db, due } = setup(t);
  await track();
  due();
  writeFileSync(join(dir, "feeds.json"), "broken");
  const run = () =>
    execFileSync(process.execPath, [join(import.meta.dirname, "../apps/job-search/main.ts"), "--tick"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, ZZ_JOBS_HOME: dir },
    });
  const text = run();
  assert.match(text, /单岗跟进/);
  assert.doesNotMatch(text, /PRIVATE|posting.invalid|R17|公开职责/);
  assert.equal(task().phase, "blocked");
  assert.equal(task().next, 0);
  assert.ok(db.read().lastTick?.at);
  assert.equal(db.read().checks, undefined);
  assert.match(run(), /没事可做/);
});
test("ZZ005 AC08: global stop, disabled switch and cancellation fence in-flight reads", async (t) => {
  const { track, rt, task, db, due, user, counts } = setup(t);
  await track();
  due();
  const before = counts.reads;
  rt.disabled = true;
  await tickTasks(db, rt);
  assert.equal(counts.reads, before);
  rt.disabled = false;
  const read = rt.read;
  let finish!: () => void;
  rt.read = async (...args) => {
    await new Promise<void>((r) => (finish = r));
    return read(...args);
  };
  const run = tickTasks(db, rt);
  db.change((s) => {
    s.mode = "停止";
    pauseTasks(s);
  });
  finish();
  await run;
  assert.equal(task().phase, "paused");
  assert.throws(() => user("retryLoop"));
  db.change((s) => {
    s.mode = "未启用";
  });
  user("retryLoop");
  const next = tickTasks(db, rt);
  user("cancelLoop");
  finish();
  await next;
  assert.equal(task().phase, "cancelled");
  assert.equal(task().watch?.events.length, 0);
  assert.equal(task().trace.length, 0);
  assert.throws(() => user("restartLoop"));
});
test("ZZ005 AC05: prior one-shot record needs explicit new confirmation and matching version", async (t) => {
  const { db, task, query, act } = setup(t);
  db.change((s) => {
    createTask(s, { text: src.url, intent: "check" }, Date.now());
    s.tasks![0].phase = "done";
  });
  const stale = await query();
  db.change((s) => s.tasks![0].version++);
  await assert.rejects(act(stale, "confirmFollow"));
  assert.equal(task().intent, "check");
  const id = task().id;
  await act(await query(), "confirmFollow");
  assert.equal(task().id, id);
  assert.equal(task().phase, "tracking");
});
test("ZZ005 AC02: unsupported tools never silently retry a billed request, next turn supports text", async () => {
  const bodies: string[] = [];
  const chat = cloudProvider("https://model.invalid/v1/chat/completions", "test", "FAKE-KEY", async (_, init) => {
    bodies.push(String(init?.body));
    return bodies.length === 1
      ? Response.json({ error: { param: "tools" } }, { status: 400 })
      : Response.json({ choices: [{ message: { content: "普通回答" } }] });
  }).chat!;
  const input = { scope: "assist-v1", confirmed: true, connection: chat.info.id, question: "你好", history: [] };
  await assert.rejects(chat.assist(input, "无"), /手动重试/);
  assert.equal(bodies.length, 1);
  const next = await chat.assist(input, "无");
  assert.equal(next.kind, "answer");
  assert.equal(JSON.parse(bodies[1]).tools, undefined);
});
test("ZZ005 AC04/05: explicit choice of ambiguous listing, stop invalidates outstanding confirmation even after reset", async (t) => {
  const { act, rt, plan, db, counts } = setup(t);
  rt.sources.push({ ...src, url: "https://another.invalid/job" });
  const token = await plan();
  await assert.rejects(act(token), /具体来源/);
  assert.equal(counts.reads, 0);
  await act(token, "lookup", { choice: 1 });
  db.change((s) => {
    s.mode = "停止";
    s.stopGeneration = 1;
  });
  db.change((s) => {
    s.mode = "未启用";
  });
  await assert.rejects(act(token, "confirmFollow"));
  assert.equal(db.read().tasks, undefined);
});
test("ZZ005 AC05/07: expiring card, paused global search, source changes require fresh consent", async (t) => {
  const { act, query, track, job, db, rt, due, task, user } = setup(t);
  const token = await query();
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + hour);
  await assert.rejects(act(token, "confirmFollow"), /过期/);
  clock.mock.restore();
  db.change((s) => {
    s.mode = "暂停";
  });
  await track();
  job.jd = "变更后的其他原文";
  due();
  await tickTasks(db, rt);
  assert.equal(task().phase, "blocked");
  assert.equal(task().watch?.needsReview, true);
  assert.equal(task().evidence[0].text, src.passages[0]);
  assert.throws(() => user("retryLoop"));
  user("pauseLoop");
  assert.throws(() => user("retryLoop"));
});
test("ZZ005 AC04/05: reference to the previous result does not grant an extra network read", async (t) => {
  const { model, query, plan, act, counts, task } = setup(t);
  model.message = { tool_calls: [call("R17", false)] };
  const last = await query();
  model.message = { tool_calls: [call("@last")] };
  const token = await plan({ question: "就跟进刚才那个", last });
  await act(token);
  assert.equal(counts.reads, 1);
  assert.doesNotMatch(model.requests[1], /PRIVATE|R17|posting.invalid|公开职责/);
  await act(token, "confirmFollow");
  assert.equal(counts.reads, 2);
  assert.equal(task().phase, "tracking");
});
