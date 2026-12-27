import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  Ledger,
  check,
  month,
  match,
  duplicate,
  profile,
  post,
  draft,
  collect,
  approve,
  str,
  log,
  update,
  reminders,
  hour,
  digest,
  canSend,
} from "./cases.ts";
import { dispatch, send, subject } from "./dispatch.ts";
import { today, saveLink, completeLink, decide } from "./today.ts";
import { configured, health, scan } from "./sources.ts";

process.umask(0o077);
const demo = process.argv.includes("--demo");
const live = !demo && process.argv.includes("--enable-sendmail");
const dir = process.env.ZZ_JOBS_HOME || join(homedir(), ".zz-agent-jobs");
if (!demo) mkdirSync(dir, { recursive: true, mode: 0o700 });
const db = new Ledger(demo ? ":memory:" : join(dir, "jobs.db"));
if (demo)
  db.change((s) => {
    const t = Date.now();
    s.mode = "运行中";
    s.end = month(t);
    s.profile = profile({
      name: "示例同学",
      graduate: "在校生（演练）",
      start: "下月",
      facts: "在课程中学习了工具调用、轨迹回放与失败重试。",
      days: 4,
      months: 6,
      pdf: Buffer.from("%PDF-1.4 simulated").toString("base64"),
    });
    s.checks = {};
    for (const name of ["企业官网 A", "企业官网 B", "实习专栏", "校招页"]) {
      s.checks[name] = { identity: name, name, at: t, success: t, trigger: "演练", status: "正常", count: 2 };
    }
    for (let i = 0; i < 10; i++) {
      const j = collect(
        s,
        post({
          company: ["星图实验室", "原点科技", "青禾智能", "微光研究院", "云帆科技"][i % 5] + "（虚构）",
          code: "DEMO-" + i,
          title: [
            "Agent Harness 实习生",
            "智能体工具链开发实习",
            "Agent 评测实习",
            "智能体应用研发实习",
            "Agent Runtime 实习",
          ][i % 5],
          city: i === 8 ? "上海" : "北京",
          source: i % 2 ? "BOSS 笔记" : "企业官网",
          days: i === 6 ? 5 : 3,
          jd: "维护智能体工具调用，分析执行轨迹并编写评测用例。仅用于本地演练。",
          email: i % 2 ? "" : "intern@example.invalid",
          url: "https://example.invalid/" + i,
          deadline: new Date(t + (i + 2) * 6 * hour).toISOString(),
        }),
        t,
      );
      if (i === 2 || i === 3) update(j, "收件", "模拟回执", "", t);
      if (i >= 4 && i !== 6 && i !== 8) {
        j.deadline = "";
        update(j, "已沟通", "本人跟进", "", t);
      }
      if (i === 3) {
        update(j, "邀约", "视频面试", new Date(t + 2 * hour).toISOString(), t);
        update(j, "确认参加", "", "", t);
      }
    }
  });
function homepage(result: unknown) {
  const s = db.read(),
    now = Date.now();
  const sources = demo ? Object.values(s.checks ?? {}) : configured(dir);
  return {
    revision: s.revision,
    now,
    mode: s.mode,
    end: s.end,
    demo,
    live,
    result,
    ...today(s, now),
    sources: health(s, sources, now),
    leads: (s.leads ?? []).map((l) => ({ id: l.id, host: new URL(l.url).hostname, created: l.created })),
  };
}
function view() {
  const s = db.read(),
    now = Date.now();
  return {
    ...s,
    demo,
    live,
    alerts: reminders(s, now),
    pdfHash: s.profile.pdf ? digest(s.profile.pdf).slice(0, 12) : "",
    jobs: s.jobs.map((j) => ({
      ...j,
      subject: subject(j),
      duplicate: duplicate(s, j),
      ...match(s.profile, j),
      eligible: (demo || live) && canSend(s, j, now),
    })),
  };
}
async function action(x: Record<string, unknown>) {
  const now = Date.now(),
    op = x.op;
  if (op === "read" || op === "today") return;
  if (op === "scan") {
    check(!demo && db.read().mode === "运行中", "请先启用目标");
    await scan(db, dir);
    return;
  }
  if (op === "send") {
    check(demo || live, "外发未启用");
    dispatch(db, str(x.id), str(x.key), demo ? () => {} : send);
    return;
  }
  return db.change((s) => {
    check(s.revision === x.revision, "记录已变化，请刷新重看");
    if (op === "saveLink") return saveLink(s, x.text, now);
    if (op === "completeLink") return completeLink(s, x, now);
    if (op === "defer" || op === "restore" || op === "review") return decide(s, x, now);
    if (op === "demoHealth") {
      check(demo);
      for (const item of Object.values(s.checks!)) {
        item.at = now;
        if (item.name === "校招页" && x.fail === true) {
          item.status = "读取超时";
          delete item.count;
        } else {
          item.status = "正常";
          item.success = now;
          item.count = 2;
        }
      }
      return;
    }
    if (op === "mode") {
      delete s.scanId;
      const mode = str(x.mode);
      check(["运行中", "暂停", "停止"].includes(mode));
      if (mode === "运行中" && (!s.end || s.mode === "停止")) s.end = month(now);
      s.mode = mode;
      if (mode !== "运行中") for (const j of s.jobs) if (j.approval) log(j, now, "撤销授权");
      return;
    }
    if (op === "profile") {
      s.profile = profile({ ...x, pdf: x.pdf ?? s.profile.pdf });
      for (const j of s.jobs)
        if (j.status === "待审") {
          delete j.advice;
          j.body = draft(s.profile, j);
          log(j, now, "资料更新，草稿已重建");
        }
      return;
    }
    if (op === "add") {
      collect(s, post(x), now);
      return;
    }
    const j = s.jobs.find((j) => j.id === x.id);
    check(j);
    if (op === "edit") {
      check(j.status === "待审");
      const revised = post({ ...j, ...x });
      check(
        !revised.code ||
          !s.jobs.some(
            (k) =>
              k.id !== j.id && k.company.toLowerCase() === revised.company.toLowerCase() && k.code === revised.code,
          ),
        "该招聘编号已存在",
      );
      if (j.jd !== revised.jd || j.title !== revised.title) delete j.advice;
      Object.assign(j, revised);
      j.conflict = false;
      j.distinct = false;
      j.body = str(x.body, 15000);
      log(j, now, "更新申请内容");
    } else if (op === "approve") {
      check((demo || live) && x.verified === true);
      approve(s, j, now);
    } else if (op === "cancel") {
      log(j, now, "撤回授权");
    } else if (op === "resolve") {
      const m = s.inbox.find((m) => m.id === x.message);
      check(m);
      const kind = str(x.kind) || m.kind;
      check(["备注", "收件", "邀约", "改期", "退信", "拒绝", "录用意向"].includes(kind));
      update(j, kind, m.note, str(x.time) || m.time, now);
      s.inbox = s.inbox.filter((k) => k !== m);
    } else if (op === "update") update(j, str(x.kind), str(x.note, 3000), str(x.time), now);
    else check(false);
  });
}
if (process.argv.includes("--tick")) {
  check(!demo);
  const events = await scan(db, dir, fetch, Date.now(), "周期入口");
  if (!events.length) console.log("没事可做：暂无新的待办");
  else {
    const id = digest(JSON.stringify(events.map((e) => e.id))).slice(0, 20);
    console.log(
      "求职跟进有变化\n\n\`\`\`agent-autoloop\n" +
        JSON.stringify({
          notice: [
            {
              key: "jobs-" + id,
              title: "求职跟进",
              text: [...new Set(events.map((e) => e.label))].join("、") + "，请打开本地工作台核实。",
            },
          ],
        }) +
        "\n\`\`\`",
    );
    db.change((s) => {
      s.notified.push(...events.map((r) => r.id));
    });
  }
} else {
  const secret = randomBytes(32).toString("hex");
  let origin = "";
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      check(origin === "http://" + req.headers.host);
      if (req.method === "GET" && ["/", "/ui.js", "/ui.css"].includes(req.url!)) {
        const name = req.url === "/" ? "index.html" : req.url!.slice(1);
        res.setHeader(
          "Content-Type",
          { "index.html": "text/html", "ui.js": "text/javascript", "ui.css": "text/css" }[name] + "; charset=utf-8",
        );
        res.end(readFileSync(join(import.meta.dirname, name)));
        return;
      }
      check(
        req.method === "POST" &&
          req.url === "/api" &&
          req.headers.origin === origin &&
          req.headers.authorization === "Bearer " + secret,
      );
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        check(size < 8000000);
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString());
      const result = await action(input);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(input.op === "today" || input.home === true ? homepage(result) : { ...view(), result }));
    } catch (e) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: e instanceof Error && /^[一-龥]/.test(e.message) ? e.message : "请求无效，请重新打开本机入口",
        }),
      );
    }
  });
  server.listen(0, "127.0.0.1", () => {
    const a = server.address();
    check(a && typeof a !== "string");
    origin = "http://127.0.0.1:" + a.port;
    const url = origin + "/#" + secret;
    if (process.argv.includes("--open") && process.platform === "darwin") {
      spawn("/usr/bin/open", [url]);
      console.log("求职工作台已在默认浏览器打开。保持此窗口运行，按 Ctrl+C 结束。");
    } else console.log(url);
  });
}
