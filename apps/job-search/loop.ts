import { type Watch, announce, existing, dueAt, recheck, recordCheck } from "./watch.ts";
import { randomUUID } from "node:crypto";
import { type State, type Ledger, check, digest, hour, str } from "./cases.ts";
import { key, linkText, saveLink } from "./today.ts";
import { type Action, type Step, type Observation, TransientFailure, validateStep } from "./model.ts";
import { EvidenceChanged, type Runtime, type Evidence, type PublicSource, readEvidence, identity } from "./tools.ts";

export type Phase =
  "ready" | "running" | "waiting" | "blocked" | "tracking" | "done" | "rejected" | "paused" | "cancelled";
type Trace = { at: number; tool: Action | "policy" | "model"; summary: string; refs: string[] };
export type FollowTask = {
  id: string;
  version: number;
  url: string;
  approved?: PublicSource;
  watch?: Watch;
  job?: string;
  lead?: string;
  intent: Observation["intent"];
  phase: Phase;
  localNote?: { company: string; code: string; jd: string };
  created: number;
  updated: number;
  next: number;
  provider?: string;
  reason: string;
  question?: "days" | "source";
  answerDays?: number;
  target?: string;
  lease?: { id: string; until: number };
  wakes: number[];
  evidence: Evidence[];
  attempts: Observation["attempts"];
  trace: Trace[];
  quote?: string;
  calls: number;
  reads: number;
};
const active = (s: State, t: FollowTask) => s.mode !== "停止" && (!!t.watch || s.mode !== "暂停");
const closed = (t: FollowTask) => ["done", "cancelled", "rejected"].includes(t.phase);
export const questionText = {
  source: "请补充公司、岗位编号和原帖职责，便于在本机核对同岗来源。",
  days: "这个岗位你每周可以到岗几天？",
};
function trace(t: FollowTask, tool: Trace["tool"], summary: string, refs: string[] = []) {
  t.trace = [...t.trace.slice(-23), { at: Date.now(), tool, summary, refs }];
}
function move(t: FollowTask, phase: Phase, reason: string, next = 0) {
  t.phase = phase;
  t.reason = reason;
  t.next = next;
  if (phase !== "running") delete t.lease;
  if (phase !== "waiting") delete t.question;
}
export function createTask(s: State, x: Record<string, unknown>, now: number) {
  const url = linkText(x.text);
  check(x.intent === "check" || x.intent === "track", "请明确选择核查或持续跟进");
  const tasks = (s.tasks ??= []);
  const result = saveLink(s, url, now);
  const lead = result.lead ?? (result.saved ? s.leads![0].id : undefined);
  const old = tasks.find((t) => key(t.url) === key(url) || (result.job && t.job === result.job));
  if (old) return { task: old.id, duplicate: true };
  const task: FollowTask = {
    id: randomUUID(),
    url,
    lead,
    job: result.job,
    version: 1,
    intent: x.intent,
    phase: "ready",
    created: now,
    updated: now,
    next: 0,
    reason: "已收下，等待核查",
    wakes: [],
    evidence: [],
    attempts: [],
    trace: [],
    calls: 0,
    reads: 0,
  };
  tasks.unshift(task);
  return { task: task.id, run: true };
}
export function follow(s: State, src: PublicSource, e: Evidence, grant: Omit<Watch, "events">, replace?: string) {
  const now = Date.now();
  check(s.mode !== "停止" && !e.closed && dueAt(e, now) > now, "已停止或岗位已截止，未创建跟进");
  const old = existing(s, src);
  if (old) {
    if (old.watch?.confirmationId === grant.confirmationId) return old.id;
    check(
      replace === old.id + "/" + old.version &&
        ["done", "cancelled", "rejected", "blocked", "paused"].includes(old.phase) &&
        !old.lease,
      "已有任务或记录已变，请先查看原任务",
    );
    check(
      old.url === src.url && (!old.approved || identity(old.approved) === identity(src)),
      "与历史任务身份不一致，请核对",
    );
  }
  const created = old ? undefined : createTask(s, { text: src.url, intent: "track" }, now);
  check(!created?.duplicate, "已有同岗任务，请先核实");
  const id = old?.id ?? created!.task;
  const t = s.tasks!.find((t) => t.id === id)!;

  t.watch = { ...grant, events: old?.watch?.events ?? [] };
  t.approved = src;
  t.intent = "track";
  t.phase = "tracking";
  t.reason = "已确认仅复查此岗位，不投递";
  t.updated = now;
  t.next = dueAt(e, now);
  t.evidence = [e];
  t.calls = t.reads = 0;
  t.attempts = [];
  delete t.provider;
  delete t.quote;
  delete t.question;
  t.version++;
  return id;
}
export function attachTask(s: State, lead: string, job: string) {
  const t = s.tasks?.find((t) => t.lead === lead);
  if (t) {
    t.job = job;
    delete t.lead;
    t.version++;
    if (t.phase === "running") move(t, "blocked", "岗位资料有更新，请重新核查");
  }
}
export function pauseTasks(s: State) {
  for (const t of s.tasks ?? [])
    if (!closed(t) && t.phase !== "paused" && (!t.watch || s.mode === "停止")) {
      move(t, "paused", t.watch ? "紧急停止，需手动恢复" : "随求职目标暂停，需手动继续");
      t.version++;
    }
}
export function command(s: State, x: Record<string, unknown>) {
  const t = s.tasks?.find((t) => t.id === x.id);
  check(t && t.version === x.version, "任务已变化，请刷新查看");
  if (x.op === "pauseLoop" || x.op === "cancelLoop") {
    check(!closed(t));
    if (x.op === "pauseLoop") move(t, "paused", "已暂停，等待手动继续");
    else move(t, "cancelled", "本人已取消");
  } else {
    check(active(s, t), "请先解除停止或恢复求职目标");
    if (t.watch) {
      check(
        !t.watch.needsReview &&
          x.op === "retryLoop" &&
          (["paused", "blocked", "tracking"].includes(t.phase) ||
            (t.phase === "running" && t.lease && t.lease.until <= Date.now())),
        "请通过对话重新核对并确认",
      );
      move(t, "ready", "已请求复查");
      t.updated = Date.now();
      t.version++;
      return { task: t.id, run: true };
    }
    check(!t.lease || t.lease.until <= Date.now(), "任务正在执行");
    check(t.phase !== "cancelled" || x.op === "restartLoop", "任务已经取消");
    if (x.op === "answerLoop") {
      check(t.phase === "waiting");
      if (t.question === "days") {
        const days = Number(x.days);
        check(Number.isInteger(days) && days >= 1 && days <= 7, "请填写 1 至 7 天");
        t.answerDays = days;
      } else {
        const company = str(x.company),
          code = str(x.code),
          jd = str(x.jd, 16000);
        check(company && jd, "请填写公司和岗位职责");
        const job = s.jobs.find((j) => j.id === t.job);
        if (job) check(job.company === company && (!job.code || job.code === code), "与原岗位不一致，请核对公司和编号");
        t.target = code ? digest(JSON.stringify([company, code])) : undefined;
        t.localNote = { company, code, jd };
        t.attempts = [];
        t.evidence = [];
      }
    } else {
      check(x.op === "retryLoop" || x.op === "restartLoop");
      if (x.op === "restartLoop") {
        delete t.provider;
        delete t.answerDays;
      }
      t.attempts = [];
      t.evidence = [];
      delete t.quote;
    }
    move(t, "ready", "等待核查");
  }
  t.updated = Date.now();
  t.version++;
  return { task: t.id, run: t.phase === "ready" };
}
function candidates(s: State, t: FollowTask, rt: Runtime) {
  const job = s.jobs.find((j) => j.id === t.job);
  const direct = t.approved ?? rt.sources.find((a) => a.url === t.url);
  const target = job?.code ? digest(JSON.stringify([job.company, job.code])) : t.target;
  const conflict = direct && target && target !== identity(direct);
  const same = direct ? identity(direct) : target;
  const other = rt.sources.find((a) => a.code && a.url !== direct?.url && identity(a) === same);
  return { direct: conflict ? undefined : direct, other: conflict ? undefined : other, conflict, job };
}
function constraints(t: FollowTask, rt: Runtime) {
  const e = t.evidence;
  if (e.some((f) => f.closed || (f.deadline && f.deadline <= Date.now()))) return "岗位已关闭或截止";
  if (
    new Set(e.map((f) => f.city).filter((v) => v !== "待核实")).size > 1 ||
    new Set(e.map((f) => f.days).filter(Boolean)).size > 1 ||
    new Set(e.map((f) => f.deadline).filter(Boolean)).size > 1
  )
    return "来源冲突";
  if (e.some((f) => f.city === "非北京")) return "工作地点不含北京";
  const days = t.answerDays ?? rt.profileDays;
  if (days && e.some((f) => f.days > days)) return "最低到岗天数超过可到岗天数";
  return "";
}
function observation(t: FollowTask, rt: Runtime): Observation {
  const facts = t.evidence.map((e) => ({
    id: String(e.id),
    text: e.text + " · " + e.city + (e.days ? " · 每周至少 " + e.days + " 天" : " · 天数未说明"),
  }));
  if (t.attempts.some((a) => a.tool === "readProfile"))
    facts.push({
      id: "E3",
      text:
        "虚构资料：在校生，做过多步任务失败恢复与轨迹测试。" +
        (rt.profileDays ? "每周可到岗 " + rt.profileDays + " 天。" : "可到岗天数未知。"),
    });
  return { intent: t.intent, facts, attempts: t.attempts, remaining: { calls: 6 - t.calls, reads: 4 - t.reads } };
}
function allowed(t: FollowTask, rt: Runtime, source: ReturnType<typeof candidates>) {
  const used = (tool: Action) => t.attempts.some((a) => a.tool === tool);
  const result: Action[] = [];
  if (!used("readSaved")) result.push("readSaved");
  if (source.direct && !used("readListing")) result.push("readListing");
  if (source.other && !used("lookupOfficial")) result.push("lookupOfficial");
  if (t.evidence.length && !used("readProfile")) result.push("readProfile");
  const untried = result.includes("lookupOfficial") || result.includes("readListing");
  if (!t.evidence.length) {
    if (!untried && used("readSaved") && !t.localNote) result.push("askUser");
  } else if (used("readProfile")) {
    if (t.evidence.some((e) => e.days) && !rt.profileDays && !t.answerDays) result.push("askUser");
    result.push("proposeOutcome");
  }
  return result;
}
function finish(t: FollowTask, step: Step, available: Action[]) {
  if (step.action === "askUser") {
    const question = t.evidence.length ? "days" : "source";
    check(step.question === question);
    t.question = question;
    move(t, "waiting", questionText[question]);
    return;
  }
  check(step.action === "proposeOutcome");
  if (step.outcome === "uncertain") {
    move(t, "blocked", "未核实 · " + step.reason);
    return;
  }
  check(
    t.evidence.length &&
      step.refs.includes("E3") &&
      t.evidence.some((e) => step.refs.includes(e.id) && e.text.includes(step.quote!)),
  );
  if (step.outcome === "follow") {
    check(t.evidence.some((e) => e.city === "北京") && !available.includes("askUser"));
    check(t.evidence.some((e) => e.days) || !available.some((a) => a === "readListing" || a === "lookupOfficial"));
  }
  t.quote = step.quote;
  if (step.outcome === "reject") move(t, "rejected", "方向不符 · " + step.reason);
  else if (t.intent === "check") move(t, "done", "已核实 · " + step.reason);
  else {
    const now = Date.now();
    const deadline = Math.min(...t.evidence.filter((e) => e.deadline).map((e) => e.deadline));
    const due = Math.min(now + 24 * hour, deadline - now > 6 * hour ? deadline - 6 * hour : deadline);
    check(due > now);
    move(t, "tracking", "建议跟进 · " + step.reason, due);
  }
}
function updateTask(db: Ledger, id: string, lease: string, write: (t: FollowTask) => void) {
  return db.change((s) => {
    const t = s.tasks?.find((t) => t.id === id);
    if (!t || !active(s, t) || t.lease?.id !== lease || t.lease.until <= Date.now()) return false;
    write(t);
    t.updated = Date.now();
    t.version++;
    return true;
  });
}
export async function runTask(db: Ledger, id: string, rt: Runtime, automatic = false) {
  const lease = randomUUID(),
    started = Date.now();
  const ok = db.change((s) => {
    const t = s.tasks?.find((t) => t.id === id);
    if (
      !t ||
      !active(s, t) ||
      (t.watch && (rt.disabled || t.watch.needsReview)) ||
      closed(t) ||
      ["waiting", "paused"].includes(t.phase) ||
      t.next > started ||
      (t.lease && t.lease.until > started)
    )
      return false;
    if (automatic) {
      if ((!t.watch && s.mode !== "运行中") || (!t.next && t.phase !== "running" && t.phase !== "ready")) return false;
      t.wakes = t.wakes.filter((a) => a > started - 24 * hour);
      if (t.wakes.length >= 3) {
        move(t, "blocked", "已达到每日自动核查上限，请手动继续");
        if (t.watch) announce(t, t.reason);
        t.version++;
        return false;
      }
      t.wakes.push(started);
    }
    if (!t.watch && (t.phase === "tracking" || t.phase === "blocked")) {
      t.evidence = [];
      t.attempts = [];
      delete t.quote;
    }
    if (t.phase !== "running") {
      t.calls = 0;
      t.reads = 0;
    }
    t.phase = "running";
    t.lease = { id: lease, until: started + 95_000 };
    t.reason = "核查中";
    t.next = 0;
    t.version++;
    t.updated = started;
    if (!t.watch && rt.provider && !t.provider) t.provider = rt.provider.id;
    return true;
  });
  if (!ok) return;
  const commit = (fn: (t: FollowTask) => void) => updateTask(db, id, lease, fn);
  const stop = (msg: string, next = 0) =>
    commit((t) => {
      move(t, "blocked", msg, next);
      trace(t, "policy", msg);
    });
  const timer = AbortSignal.timeout(90_000);
  let retry = false;
  for (;;) {
    const s = db.read(),
      t = s.tasks?.find((v) => v.id === id);
    if (!t || !active(s, t) || t.lease?.id !== lease) return;
    if (t.watch) {
      let evidence: Evidence | undefined,
        changed = false;
      try {
        evidence = await recheck(t, rt);
      } catch (error) {
        changed = error instanceof EvidenceChanged;
      }
      commit((v) => recordCheck(v, evidence, changed));
      return;
    }
    const source = candidates(s, t, rt);
    if (source.conflict) {
      stop("公司或招聘编号不一致，请核对来源");
      return;
    }
    if (source.job && (source.job.closed || (source.job.deadline && Date.parse(source.job.deadline) <= Date.now()))) {
      commit((v) => move(v, "rejected", "岗位已关闭或截止"));
      return;
    }
    const hard = constraints(t, rt);
    if (hard) {
      commit((v) => {
        trace(
          v,
          "policy",
          hard,
          v.evidence.map((e) => e.id),
        );
        move(v, hard === "来源冲突" ? "blocked" : "rejected", hard);
      });
      return;
    }
    if (!source.direct && !source.other) {
      if (t.localNote || source.job) stop("资料已留在本机，暂无同编号的获准公开来源");
      else
        commit((v) => {
          v.question = "source";
          move(v, "waiting", questionText.source);
          trace(v, "policy", "无获准详情，未访问原链接");
        });
      return;
    }
    if (!rt.provider || rt.disabled) {
      stop("未启用云端模型或来源配置无效，请检查本机设置");
      return;
    }
    if (t.provider !== rt.provider.id) {
      stop("模型配置变化，请明确重新核查");
      return;
    }
    if (
      t.evidence.some((e) => {
        const src = e.id === "E1" ? source.direct : source.other;
        return !src || digest(src.url) !== e.source || src.passages.join("\n") !== e.text;
      })
    ) {
      stop("来源授权或证据改变，请重新核查");
      return;
    }
    if (timer.aborted || t.calls >= 6) {
      stop("核查预算已用完，已保留证据");
      return;
    }
    const options = allowed(t, rt, source);
    if (
      !options.length ||
      (!t.evidence.length &&
        !options.some((a) => a === "readListing" || a === "lookupOfficial") &&
        t.attempts.some((a) => a.status === "failed"))
    ) {
      stop("公开来源无法核实，稍后可重试", started + hour / 2);
      return;
    }
    const obs = observation(t, rt);
    if (!commit((v) => v.calls++)) return;
    let step: Step;
    try {
      const signal = AbortSignal.any([timer, AbortSignal.timeout(20_000)]);
      const result = await rt.provider.decide(obs, options, signal);
      signal.throwIfAborted();
      step = validateStep(result, options, obs);
    } catch (e) {
      const temporary =
        e instanceof TransientFailure || e instanceof TypeError || (e instanceof Error && e.name === "TimeoutError");
      if (temporary && !retry && !timer.aborted) {
        retry = true;
        commit((v) => trace(v, "model", "临时错误，重试一次"));
        continue;
      }
      stop(
        temporary ? "模型暂时不可用，请稍后重试" : "模型响应无效或动作越权，已停止",
        temporary ? started + hour / 2 : 0,
      );
      return;
    }
    if (timer.aborted) {
      stop("核查超时");
      return;
    }
    const tool = step.action;
    if (tool === "readListing" || tool === "lookupOfficial") {
      const src = tool === "readListing" ? source.direct! : source.other!;
      if (t.reads >= 4) {
        stop("读取次数已达上限");
        return;
      }
      if (
        !commit((v) => {
          v.reads++;
          trace(v, tool, step.reason, step.refs);
        })
      )
        return;
      let evidence: Evidence | undefined;
      try {
        const signal = AbortSignal.any([timer, AbortSignal.timeout(15_000)]);
        evidence = await readEvidence(rt, src, tool === "readListing" ? "E1" : "E2", signal);
        signal.throwIfAborted();
      } catch {
        evidence = undefined;
      }
      if (timer.aborted) {
        stop("核查超时");
        return;
      }
      commit((v) => {
        v.attempts.push({ tool, status: evidence ? "ok" : "failed" });
        if (evidence) v.evidence.push(evidence);
        trace(v, tool, evidence ? "已核对公司、编号和公开摘录" : "读取失败或证据不一致", evidence ? [evidence.id] : []);
      });
    } else if (tool === "readProfile" || tool === "readSaved") {
      commit((v) => {
        v.attempts.push({ tool, status: tool === "readSaved" && !v.evidence.length ? "missing" : "ok" });
        trace(
          v,
          tool,
          tool === "readSaved" ? "已检查现有记录，仅使用获准公开证据" : "已读取虚构候选人资料",
          tool === "readProfile" ? ["E3"] : [],
        );
      });
    } else {
      try {
        commit((v) => {
          trace(v, tool, step.reason, step.refs);
          finish(v, step, options);
        });
      } catch {
        stop("结论缺乏有效证据，保留资料供复核");
      }
      return;
    }
  }
}
export async function tickTasks(db: Ledger, rt: Runtime) {
  const s = db.read(),
    now = Date.now();
  if (s.mode === "停止" || rt.disabled) return;
  const due = s.tasks
    ?.filter(
      (t) =>
        (t.watch || (s.mode === "运行中" && rt.provider)) &&
        (t.phase === "ready" ||
          (t.phase === "running" && t.lease && t.lease.until <= now) ||
          (t.next && t.next <= now)),
    )
    .sort((a, b) => a.updated - b.updated)[0];
  if (due) await runTask(db, due.id, rt, true);
}
