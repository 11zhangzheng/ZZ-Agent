// A cron tick must claim the jobs reader and create one generic card without leaking the candidate profile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { setup, at } from "./helpers.ts";
import { Ledger, post, collect, hour } from "../apps/job-search/cases.ts";
import { resultFrom, readMessage } from "../worker/contract.ts";
const dir = setup("jobs-schedule");
const app = join(import.meta.dirname, "..", "apps", "job-search");
const rules = JSON.parse(readFileSync(join(app, "rules.json"), "utf8"));
rules.rules[0].cwd = app;
process.env.AGENT_AUTOLOOP_RULES = join(dir, "rules.json");
writeFileSync(process.env.AGENT_AUTOLOOP_RULES, JSON.stringify(rules));
const hub = await import("./hub.ts");
test("AC12: scheduled work issues a private reminder, same state stays silent", () => {
  const db = new Ledger(join(dir, "jobs.db"));
  db.change((s) => {
    s.mode = "运行中";
    s.end = Date.now() + hour;
    collect(
      s,
      post({ company: "private-company", title: "Agent 工具实习", city: "北京", jd: "private-text" }),
      Date.now(),
    );
  });
  db.db.close();
  hub.tick(at(0));
  hub.tick(at(30));
  const job = hub.claimNext("my-computer", "one", at(30))!;
  assert.ok(job);
  const run = () =>
    execFileSync(process.execPath, [join(app, "main.ts"), "--tick"], {
      encoding: "utf8",
      env: { ...process.env, ZZ_JOBS_HOME: dir },
    });
  const raw = run();
  assert.doesNotMatch(raw, /private-/);
  const { result, problem } = resultFrom(readMessage(raw), {});
  assert.equal(problem, undefined);
  assert.deepEqual(hub.finish(job.run, job.token, result, at(31)).rejected, []);
  assert.ok(hub.nextCard("desktop", at(32)));
  assert.match(run(), /没事可做/);
});
