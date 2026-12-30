import { controlDaily, dailyRunner, tickDaily } from "./daily.ts";
import { BaiduSearchProvider, SearchQuota } from "./baidu.ts";
import { directory } from "./discovery.ts";
import { assistant, assistantOps } from "./assistant.ts";
import { cloudProvider, credential, endpointURL, listModels, validateStep } from "./model.ts";
import { createTask, command, runTask, pauseTasks, tickTasks, attachTask } from "./loop.ts";
import { runtime, rehearsal, demoURL, approvedSource, inspectListing } from "./tools.ts";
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
import { today, saveLink, completeLink, decide, linkText } from "./today.ts";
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
const rt = runtime(dir, demo);
const jobsSearch = demo || rt.disabled ? undefined : directory();
const searchKey = process.env.BAIDU_API_KEY || process.env.QIANFAN_API_KEY;
const webSearch =
  jobsEnabled() && searchKey
    ? new BaiduSearchProvider(searchKey, new SearchQuota(process.env.ZZ_SEARCH_QUOTA_HOME || dir))
    : undefined;
function jobsEnabled() {
  return !demo && !rt.disabled && process.env.ZZ_SEARCH_DISABLED !== "1";
}
const dailySearch = dailyRunner(webSearch, jobsSearch);
let testingSearch = false;
const assist = assistant(db, rt, inspectListing, jobsSearch, webSearch);
let testing = false;
let connection: { endpoint: string; apiKey: string; model: string } | undefined;
const previews = new Map<string, { at: number; row: Awaited<ReturnType<typeof inspectListing>> }>();
function loopInfo(s: ReturnType<Ledger["read"]>) {
  return {
    chat: rt.provider?.chat?.info,
    boards: jobsSearch?.boards,
    webSearch: webSearch?.name,
    baidu: webSearch?.status() ?? { state: jobsEnabled() ? "未配置 BAIDU_API_KEY" : "已停用" },
    lastTick: s.lastTick,
    endpoint: connection?.endpoint ?? "",
    selectedModel: connection?.model ?? "",
    model: rt.provider?.id ?? "",
    disabled: !!rt.disabled,
    sample: demo ? demoURL : undefined,
    tasks: [
      ...(s.daily ?? []).map((t) => ({
        id: t.id,
        version: t.version,
        phase: t.phase,
        next: t.next,
        reason: t.reason,
        title: "每日 · " + t.title,
        watch: { events: t.events, confirmedAt: t.confirmedAt },
        daily: {
          days: t.days,
          boards: t.boards,
          until: t.until,
          lastAttempt: t.lastAttempt,
          success: t.success,
          results: t.results,
          runs: t.runs,
        },
      })),
      ...(s.tasks ?? []).map((t) => ({
        id: t.id,
        version: t.version,
        watch: t.watch && {
          conversationId: t.watch.conversationId,
          needsReview: t.watch.needsReview,
          configured: t.watch.configured,
          confirmedAt: t.watch.confirmedAt,
          events: t.watch.events,
          url: t.url,
          code: t.approved?.code,
        },
        phase: t.phase,
        reason: t.reason,
        question: t.question,
        intent: t.intent,
        provider: t.provider,
        title:
          s.jobs.find((j) => j.id === t.job)?.title ||
          t.evidence[0]?.title ||
          t.localNote?.company ||
          t.approved?.company ||
          new URL(t.url).hostname,
        updated: t.updated,
        next: t.next,
        expires: t.lease?.until,
        reads: t.reads,
        calls: t.calls,
        evidence: t.evidence,
        quote: t.quote,
        trace: t.trace,
      })),
    ],
  };
}
function homepage(result: unknown) {
  const s = db.read(),
    now = Date.now();
  const sources = demo ? Object.values(s.checks ?? {}) : configured(dir);
  return {
    loop: loopInfo(s),
    revision: s.revision,
    now,
    mode: s.mode,
    end: s.end,
    demo,
    live,
    result,
    ...today(s, now),
    sources: health(s, sources, now),
    leads: (s.leads ?? [])
      .filter(
        (l) =>
          !s.tasks?.some((t) => t.lead === l.id && !["cancelled", "rejected", "done", "blocked"].includes(t.phase)),
      )
      .map((l) => ({ id: l.id, host: new URL(l.url).hostname, created: l.created })),
  };
}
function view() {
  const s = db.read(),
    now = Date.now();
  return {
    ...s,
    daily: undefined,
    tasks: undefined,
    loop: loopInfo(s),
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
  if (op === "dailyControl") {
    check(!demo && (x.action !== "resume" || webSearch), "请先配置百度搜索");
    return db.change((s) => controlDaily(s, x.id, x.version, x.action, Date.now()));
  }
  if (op === "testSearch") {
    check(
      webSearch && !testingSearch && x.confirmed === true && db.read().mode !== "停止",
      "请检查搜索配置、授权和停止状态",
    );
    testingSearch = true;
    try {
      await webSearch.search("百度智能云千帆", AbortSignal.timeout(12000));
    } finally {
      testingSearch = false;
    }
    return webSearch.status();
  }
  if (assistantOps.includes(String(op))) {
    check(!demo, "离线演练不连接模型");
    return assist(x);
  }
  if (op === "chat") {
    const chat = rt.provider?.chat;
    check(!demo && !rt.disabled && chat, "请先在设置中连接云端模型");
    const reply = await chat.send(x);
    check(rt.provider?.chat === chat, "模型连接已变化，已忽略原回复，请刷新并重新确认");
    return reply;
  }
  if (op === "inspectListing") {
    check(!demo && !rt.disabled && x.authorized === true, "请确认仅读取公开企业岗位");
    try {
      const row = await inspectListing(x.text);
      const token = randomBytes(16).toString("hex");
      for (const [key, value] of previews) if (value.at < now - 600000) previews.delete(key);
      if (previews.size >= 8) previews.clear();
      previews.set(token, { at: now, row });
      return { token, title: row.title, company: row.company, jd: row.jd };
    } catch {
      throw Error("无法核实单一公开岗位。请核对官网结构化详情页，BOSS 和登录页请手动补充。");
    }
  }
  if (op === "trialLoop") {
    check(!demo && rt.provider && rt.provider.id === x.provider && x.confirmed === true, "请重新确认要试跑的模型");
    check(!testing, "已有试跑进行中，请稍后再试");
    const scenario = x.scenario;
    check(scenario === "complete" || scenario === "alternate" || scenario === "unknown" || scenario === "conflict");
    const isolated = new Ledger(":memory:");
    testing = true;
    try {
      const { task } = isolated.change((s) => createTask(s, { text: demoURL, intent: "check" }, now));
      const sample = rehearsal(scenario);
      sample.provider = rt.provider;
      sample.profileDays = scenario === "alternate" || scenario === "unknown" ? 0 : 4;
      await runTask(isolated, task, sample);
      const { phase, reason, trace, calls, quote, evidence } = isolated.read().tasks![0];
      return { phase, reason, trace, calls, quote, evidence };
    } finally {
      testing = false;
      isolated.db.close();
    }
  }
  if (op === "testModel") {
    check(!demo && rt.provider, "请先设置云端模型");
    const obs = { intent: "check" as const, facts: [], attempts: [] };
    try {
      const step = await rt.provider.decide(obs, ["readSaved"], AbortSignal.timeout(20000));
      validateStep(step, ["readSaved"], obs);
      return { result: "模型已响应模拟工具请求，不代表已完成岗位核查" };
    } catch {
      throw Error("模型未返回有效工具请求，请核对地址、密钥、模型和工具支持");
    }
  }
  if (op === "configureModel" || op === "models" || op === "forgetModel") {
    check(!demo && !rt.disabled, "演练模式或已停用时不连接云端，请从启动本机入口配置");
    if (op !== "models")
      check(
        !testing && !db.read().tasks?.some((t) => t.lease && t.lease.until > now),
        "请先暂停正在核查的任务，或等待试跑结束",
      );
    if (op === "forgetModel") {
      delete rt.provider;
      connection = undefined;
      return { result: "已移除当前会话的模型连接" };
    }
    const endpoint = endpointURL(x.endpoint);
    // Never reuse an in-memory secret for a different destination (including a different path).
    const apiKey = credential(x.apiKey === "" && connection?.endpoint === endpoint ? connection.apiKey : x.apiKey);
    check(!endpoint.includes(apiKey), "请勿在接口地址中填写密钥");
    if (op === "models") return { models: await listModels(endpoint, apiKey) };
    const model = str(x.model, 128);
    check(/^[\w./:-]{1,128}$/.test(model) && !model.includes(apiKey), "请核实模型 ID 和接口地址");
    rt.provider = cloudProvider(endpoint, model, apiKey);
    connection = { endpoint, model, apiKey };
    return { result: "已设置本次会话的云端模型，尚未验证工具调用" };
  }
  if (["createLoop", "answerLoop", "retryLoop", "restartLoop", "pauseLoop", "cancelLoop"].includes(String(op))) {
    check(!rt.disabled || op === "cancelLoop" || op === "pauseLoop", "智能核查已禁用");
    const result = db.change((s) => {
      if (op === "createLoop") {
        check(s.mode !== "暂停" && s.mode !== "停止", "请先恢复目标");
        const created = createTask(s, x, now);
        check(!s.tasks!.find((t) => t.id === created.task)?.watch, "同一岗位已有独立跟进，请从任务中查看");
        if (x.preview) {
          const token = str(x.preview),
            item = previews.get(token);
          check(
            item && item.at + 600000 > now && item.row.url === linkText(x.text) && x.reviewed === true,
            "摘录已过期或链接变化，请重新核对",
          );
          const passages = str(x.passages, 3800)
            .split("\n")
            .map((v) => v.trim())
            .filter(Boolean);
          check(
            passages.every((p) => item.row.jd.includes(p)),
            "请逐行选用公开岗位中的连续原文",
          );
          const record = s.tasks!.find((t) => t.id === created.task)!;
          check(!record.lease && !["paused", "cancelled"].includes(record.phase), "请先恢复或等待原任务");
          const { url, company, code } = item.row;
          try {
            record.approved = approvedSource({ url, company, code, passages });
          } catch {
            throw Error("请核实摘录，只保留公开职责与条件，不含链接、联系方式或个人资料");
          }
          if (created.duplicate) command(s, { op: "retryLoop", id: record.id, version: record.version });
          previews.delete(token);
          return { task: record.id, run: true };
        }
        return created;
      }
      return command(s, x);
    });
    if (result.run)
      setImmediate(() => runTask(db, result.task, rt).catch(() => console.error("岗位核查中断，请从任务记录恢复")));
    return result;
  }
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
    check((op === "mode" && x.mode === "停止") || s.revision === x.revision, "记录已变化，请刷新重看");
    if (op === "saveLink") return saveLink(s, x.text, now);
    if (op === "completeLink") {
      const r = completeLink(s, x, now);
      attachTask(s, str(x.id), r.job ?? s.jobs[0].id);
      return r;
    }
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
      check(["运行中", "暂停", "停止"].includes(mode) || (s.mode === "停止" && mode === "未启用"));
      if (mode === "停止") s.stopGeneration = (s.stopGeneration ?? 0) + 1;
      if (mode === "未启用") s.end = 0;
      if (mode === "运行中" && (!s.end || s.mode === "停止")) s.end = month(now);
      s.mode = mode;
      if (mode !== "运行中") pauseTasks(s);
      if (mode === "停止")
        for (const t of s.daily ?? [])
          if (!["done", "cancelled", "paused"].includes(t.phase)) controlDaily(s, t.id, t.version, "pause", now);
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

  const events = db.read().mode === "运行中" ? await scan(db, dir, fetch, Date.now(), "周期入口") : [];
  try {
    await tickTasks(db, rt);
    // A worker without the search key can relay events but must not consume the server's daily slot.
    if (webSearch) await tickDaily(db, dailySearch);
  } catch (error) {
    db.change((s) => {
      s.lastTick = { at: Date.now(), disabled: !!rt.disabled, failed: true };
    });
    throw error;
  }
  // Reserve each watch notice once even when two workers finish together. An undelivered
  // desktop notice never clears the durable in-app event.
  const current = db.change((s) => {
    s.lastTick = { at: Date.now(), disabled: !!rt.disabled, failed: false };
    if (s.mode !== "停止" && !rt.disabled)
      for (const t of s.tasks ?? []) {
        if (!t.watch || t.phase === "cancelled" || t.phase === "paused") continue;
        for (const e of t.watch.events) {
          if (e.seen || s.notified.includes(e.id)) continue;
          events.push({ id: e.id, job: "", label: "单岗跟进有新动态" });
          s.notified.push(e.id);
        }
      }
    if (s.mode !== "停止" && jobsEnabled())
      for (const t of s.daily ?? []) {
        if (t.phase === "cancelled" || t.phase === "paused") continue;
        for (const e of t.events) {
          if (e.seen || s.notified.includes(e.id)) continue;
          events.push({ id: e.id, job: "", label: "每日搜岗有新动态" });
          s.notified.push(e.id);
        }
      }
    return s;
  });
  if (current.mode === "运行中")
    for (const t of current.tasks ?? []) {
      if (t.watch) continue;
      const id = "loop-" + t.id + "-" + t.version;
      if ((t.phase === "waiting" || t.phase === "blocked") && !current.notified.includes(id))
        events.push({ id, job: "", label: "岗位核查待处理" });
    }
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
              text: [...new Set(events.map((e) => e.label))].join("、") + "，请打开本机的「小诺」核实。",
            },
          ],
        }) +
        "\n\`\`\`",
    );
    db.change((s) => {
      s.notified.push(...events.map((r) => r.id).filter((id) => !s.notified.includes(id)));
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
      if (req.method === "GET" && ["/", "/ui.js", "/conversation.js", "/ui.css"].includes(req.url!)) {
        const name = req.url === "/" ? "index.html" : req.url!.slice(1);
        res.setHeader(
          "Content-Type",
          {
            "index.html": "text/html",
            "ui.js": "text/javascript",
            "conversation.js": "text/javascript",
            "ui.css": "text/css",
          }[name] + "; charset=utf-8",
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
      if (
        assistantOps.includes(input.op) ||
        input.op === "testSearch" ||
        input.op === "chat" ||
        input.op === "models" ||
        input.op === "inspectListing" ||
        input.op === "trialLoop"
      ) {
        res.end(JSON.stringify(result));
        return;
      }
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
  if (jobsEnabled()) {
    const wake = () => tickDaily(db, dailySearch).catch(() => console.error("每日搜索中断，请查看任务状态"));
    setInterval(wake, 60000).unref();
    void wake();
  }
  server.listen(0, "127.0.0.1", () => {
    const a = server.address();
    check(a && typeof a !== "string");
    origin = "http://127.0.0.1:" + a.port;
    const url = origin + "/#" + secret;
    if (process.argv.includes("--open") && process.platform === "darwin") {
      spawn("/usr/bin/open", [url]);
      console.log("小诺已在默认浏览器打开。保持此窗口运行，按 Ctrl+C 结束。");
    } else console.log(url);
  });
}
