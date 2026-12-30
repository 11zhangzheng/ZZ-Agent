import type { Daily } from "./daily.ts";
import type { FollowTask } from "./loop.ts";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";

export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const hour = 3600000;
export function check(ok: unknown, msg = "资料不完整或操作无效"): asserts ok {
  if (!ok) throw new Error(msg);
}
export function month(now: number) {
  const d = new Date(now + 8 * hour),
    n = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 2, 0);
  d.setUTCDate(Math.min(n, d.getUTCDate()));
  return +d - 8 * hour;
}
export type Profile = {
  name: string;
  facts: string;
  days: number;
  months: number;
  graduate: string;
  start: string;
  pdf: string;
};
export type Post = {
  company: string;
  title: string;
  code: string;
  source: string;
  url: string;
  city: string;
  jd: string;
  deadline: string;
  email: string;
  days: number;
  months: number;
};
type Round = { time: string; note: string; review: string; attended: boolean; booked?: boolean };
type Job = Post & {
  id: string;
  rev: number;
  aliases: string[];
  evidence: Post[];
  advice?: { selected: string[]; gap: string; practice: string };
  conflict: boolean;
  bookedAt?: number;
  submittedBody?: string;
  submittedTo?: string;
  closed: boolean;
  distinct: boolean;
  status: string;
  created: number;
  updated: number;
  sent: number;
  confirmed: number;
  receipt: string;
  body: string;
  version: string;
  rounds: Round[];
  log: string[];
  approval?: { key: string; until: number; hash: string };
  attempt?: string;
  follow: number;
  lastMail: number;
};
export type Incoming = { id: string; job: string; kind: string; at: number; time: string; note: string };
export type SourceCheck = {
  name: string;
  identity: string;
  at: number;
  success?: number;
  trigger: string;
  status: string;
  count?: number;
};
export type State = {
  // Optional extensions keep the original SQLite JSON ledger readable in both directions.
  tasks?: FollowTask[];
  daily?: Daily[];
  stopGeneration?: number;
  lastTick?: { at: number; disabled: boolean; failed: boolean };
  leads?: { id: string; url: string; created: number }[];
  decisions?: Record<string, { version: string; until?: number; result?: string; at: number }>;
  checks?: Record<string, SourceCheck>;
  scanId?: string;

  profile: Profile;
  jobs: Job[];
  end: number;
  mode: string;
  seen: string[];
  inbox: Incoming[];
  cursor?: { folder: string; until: number };
  reports: Record<string, string>;
  notified: string[];
  revision: number;
};
export function fresh(): State {
  return {
    profile: { name: "", facts: "", days: 0, months: 0, graduate: "", start: "", pdf: "" },
    jobs: [],
    end: 0,
    mode: "未启用",
    seen: [],
    inbox: [],
    reports: {},
    notified: [],
    revision: 0,
  };
}
export class Ledger {
  db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(
      "PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,data TEXT NOT NULL)",
    );
    this.db.prepare("INSERT OR IGNORE INTO ledger VALUES(1,?)").run(JSON.stringify(fresh()));
  }
  read() {
    return JSON.parse((this.db.prepare("SELECT data FROM ledger WHERE id=1").get() as { data: string }).data) as State;
  }
  change<T>(fn: (s: State) => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const s = this.read(),
        out = fn(s);
      s.revision++;
      this.db.prepare("UPDATE ledger SET data=? WHERE id=1").run(JSON.stringify(s));
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
export function str(x: unknown, max = 300) {
  check(x == null || typeof x === "string");
  const v = String(x ?? "").trim();
  check(v.length <= max && !v.includes("\0"));
  return v;
}
function number(x: unknown, max: number) {
  const n = Number(x || 0);
  check(Number.isInteger(n) && n >= 0 && n <= max);
  return n;
}
function date(x: unknown) {
  const v = str(x);
  check(!v || (/(Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v))), "时间需要包含时区");
  return v;
}
export function profile(x: Record<string, unknown>): Profile {
  const pdf = str(x.pdf, 7000000);
  check(!pdf || /^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(pdf), "请上传 5 MB 以内 PDF");
  return {
    name: str(x.name),
    facts: str(x.facts, 12000),
    days: number(x.days, 7),
    months: number(x.months, 48),
    graduate: str(x.graduate),
    start: str(x.start),
    pdf,
  };
}
export function post(x: Record<string, unknown>): Post {
  const p = {
    company: str(x.company),
    title: str(x.title),
    code: str(x.code),
    source: str(x.source) || "个人笔记",
    url: str(x.url, 2000),
    city: str(x.city),
    jd: str(x.jd, 16000),
    deadline: date(x.deadline),
    email: str(x.email),
    days: number(x.days, 7),
    months: number(x.months, 48),
  };
  check(p.company && p.title && p.jd && !/[\r\n]/.test(p.company + p.title + p.code), "请填写公司、职位和岗位要求");
  check(!p.url || /^https:\/\/[^\s]+$/i.test(p.url), "原文须为 HTTPS");
  if (p.url) {
    const u = new URL(p.url);
    check(!u.username && !u.password);
  }
  check(!p.email || /^[a-z0-9_][a-z0-9_.+-]*@[a-z0-9.-]+\.[a-z]{2,}$/i.test(p.email), "邮箱格式错误");
  return p;
}
const norm = (x: string) => x.toLowerCase().replace(/\s+/g, "");
const same = (a: Post, b: Post) => norm(a.company) === norm(b.company);
export function duplicate(s: State, j: Job) {
  return (
    !j.distinct &&
    s.jobs.some(
      (k) =>
        k.id !== j.id &&
        same(k, j) &&
        ((k.code && j.code && k.code === j.code) ||
          (k.url && k.url === j.url) ||
          ((!k.code || !j.code) && norm(k.title) === norm(j.title))),
    )
  );
}
export function match(p: Profile, j: Post) {
  const text = j.title + " " + j.jd,
    bad: string[] = [],
    ask: string[] = [];
  if (!j.city) ask.push("工作地点");
  else if (!/北京|beijing/i.test(j.city)) bad.push("地点不含北京");
  if (!/实习|\bintern(ship)?\b/i.test(text)) ask.push("实习性质");
  if (/社招专岗|仅全职|非实习|不招实习|不接受实习/.test(text)) bad.push("非实习");
  const domain = /智能体|\bagents?\b|智能代理/i.test(text);
  const evidence = text.match(
    /agent\s*harness|工具调用|工具编排|轨迹|评测|运行时|上下文管理|沙箱|tool calling|evaluation|runtime/gi,
  );
  if (!domain) bad.push("缺少智能体职责依据");
  for (const [n, m, label] of [
    [j.days, p.days, "每周天数"],
    [j.months, p.months, "实习月数"],
  ] as const)
    if (n && !m) ask.push(label);
    else if (n > m) bad.push(label + "不足");
  if (!p.facts) ask.push("项目经历");
  if (!p.graduate || !p.start) ask.push("毕业与到岗日期");
  return {
    onlyMissingDomain: !domain && bad.length === 1,
    group: bad.length ? "已过滤" : ask.length ? "待核实" : evidence ? "核心方向" : "相邻方向",
    reason:
      [...bad, ...ask.map((x) => "待确认" + x), ...new Set(evidence ?? [])].join(" · ") || "智能体相关，需复核职责",
  };
}
export function draft(p: Profile, j: Post) {
  const lines = p.facts.split("\n").filter((l) => l.trim());
  const score = (l: string) =>
    new Set(
      l
        .toLowerCase()
        .match(/[a-z]{2,}|[一-龥]{2}/g)
        ?.filter((k) => (j.title + j.jd).toLowerCase().includes(k)),
    ).size;
  const facts = lines.sort((a, b) => score(b) - score(a)).slice(0, 3);
  return [
    "您好，我想申请" + j.company + "的" + j.title + (j.code ? "（" + j.code + "）" : "") + "。",
    p.graduate && "毕业及在校情况：" + p.graduate,
    p.start && "可到岗：" + p.start,
    p.days && "每周可到岗 " + p.days + " 天",
    p.months && "可实习 " + p.months + " 个月",
    ...facts,
    "感谢您的时间。",
    p.name,
  ]
    .filter(Boolean)
    .join("\n");
}
export function log(j: Job, now: number, what: string) {
  j.rev++;
  j.updated = now;
  j.log.unshift(new Date(now).toISOString() + " " + what);
  delete j.approval;
}
export function collect(s: State, p: Post, now: number) {
  const existing = s.jobs.find((k) => same(k, p) && (p.code ? k.code === p.code : !k.code && k.url && k.url === p.url));
  if (existing) {
    const previous = existing.evidence.find((e) => e.source === p.source);
    if (JSON.stringify(previous) !== JSON.stringify(p)) {
      if (!previous) existing.aliases.push(p.source);
      existing.evidence = existing.evidence.filter((e) => e.source !== p.source).concat(p);
      if (existing.source === p.source) {
        Object.assign(existing, p);
        existing.distinct = false;
      }
      delete existing.advice;
      existing.conflict = true;
      log(existing, now, "来源变化，需核对材料与原文 · " + p.source);
    }
    return existing;
  }
  check(s.end === 0 || now < s.end, "搜索期已结束");
  const j: Job = {
    ...p,
    id: randomUUID(),
    rev: 1,
    aliases: [p.source],
    evidence: [p],
    conflict: false,
    closed: false,
    distinct: false,
    status: "待审",
    created: now,
    updated: now,
    sent: 0,
    confirmed: 0,
    receipt: "",
    body: draft(s.profile, p),
    version: "",
    rounds: [],
    log: [],
    follow: 0,
    lastMail: 0,
  };
  s.jobs.unshift(j);
  return j;
}
export const ended = (j: Job) => ["拒绝", "放弃", "已接受录用"].includes(j.status);
export function canSend(s: State, j: Job, now: number) {
  const group = match(s.profile, j).group;
  return (
    s.mode === "运行中" &&
    j.status === "待审" &&
    !j.attempt &&
    !j.conflict &&
    !/(^|\.)zhipin\.com\.?$/i.test(j.url ? new URL(j.url).hostname : "") &&
    !duplicate(s, j) &&
    !ended(j) &&
    !j.closed &&
    (!j.deadline || Date.parse(j.deadline) > now) &&
    !!(j.url && j.email && j.body && s.profile.pdf && s.profile.name) &&
    ["核心方向", "相邻方向"].includes(group)
  );
}
export function material(s: State, j: Job) {
  return digest(JSON.stringify([post(j), j.body, digest(s.profile.pdf)]));
}
export function approve(s: State, j: Job, now: number) {
  check(canSend(s, j, now) && !j.approval, "请先核实条件、查重、补全官网依据和 PDF，或检查运行状态");
  log(j, now, "逐岗批准");
  j.approval = { key: randomUUID(), hash: material(s, j), until: now + 15 * 60000 };
}
export function reserve(s: State, id: string, key: string, now: number) {
  const j = s.jobs.find((x) => x.id === id);
  check(
    j &&
      canSend(s, j, now) &&
      j.approval?.key === key &&
      key &&
      j.approval.until > now &&
      material(s, j) === j.approval.hash,
    "授权已失效或已执行",
  );
  j.version = j.approval.hash;
  j.submittedTo = j.email;
  j.submittedBody = j.body;
  j.attempt = key;
  j.status = "提交待核实";
  log(j, now, "已占用授权，核实前禁止再发");
  return { to: j.email, body: j.body, title: j.title, code: j.code, pdf: s.profile.pdf, key };
}
export function workdays(now: number) {
  const d = new Date(now + 8 * hour);
  for (let i = 0; i < 5;) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() % 6) i++;
  }
  return +d - 8 * hour;
}
export function update(j: Job, kind: string, note: string, time: string, now: number) {
  check(!ended(j), "已经结案");
  const last = j.rounds.at(-1);
  if (kind === "停招") j.closed = true;
  else if (
    kind === "放弃" ||
    kind === "拒绝" ||
    kind === "录用意向" ||
    kind === "已接受录用" ||
    kind === "退信" ||
    kind === "已沟通"
  )
    j.status = kind;
  else if (kind === "收件") {
    check(note, "请提供回执依据");
    j.confirmed ||= now;
    j.receipt = note;
    j.follow = workdays(now);
    if (!j.rounds.length) j.status = "已投递";
  } else if (kind === "邀约" || kind === "改期") {
    check(date(time), "请填写面试时间");
    if (kind === "改期") {
      check(last && !last.attended);
      Object.assign(last, { time, note });
    } else {
      check(!last || last.attended, "已有未结束的面试，请使用改期");
      j.rounds.push({ time, note, review: "", attended: false });
    }
    j.status = "待确认面试";
    j.follow = 0;
  } else if (kind === "确认参加") {
    check(last && !last.attended);
    last.booked = true;
    j.bookedAt ||= now;
    j.status = "面试已约";
  } else if (kind === "实面复盘") {
    check(last && !last.attended && note && Date.parse(last.time) <= now, "请核实实际参加时间并填写复盘");
    last.attended = true;
    j.bookedAt ||= now;
    last.review = note;
    j.status = "等待结果";
    j.follow = workdays(now);
  } else if (kind === "复查") {
    j.follow = Date.parse(date(time));
    check(j.follow > now, "复查时间须晚于现在");
  } else if (kind === "区分岗位") j.distinct = true;
  else check(kind === "备注");
  log(j, now, kind + " " + note + " " + time);
}
export function mail(s: State, m: Incoming, now: number) {
  if (s.seen.includes(m.id)) return;
  check(m.id && m.at > 0 && m.at <= now && ["邀约", "改期", "退信", "拒绝", "收件", "录用意向"].includes(m.kind));
  s.seen.push(m.id);
  const j = s.jobs.find((x) => x.id === m.job);
  if (
    !j ||
    ended(j) ||
    Math.max(j.lastMail, j.updated) > m.at ||
    ((m.kind === "改期") === (!j.rounds.length || !!j.rounds.at(-1)?.attended) && ["改期", "邀约"].includes(m.kind))
  ) {
    s.inbox.push(m);
    return;
  }
  update(j, m.kind, m.note, m.time, m.at);
  j.lastMail = m.at;
}
export function reminders(s: State, now: number) {
  if (s.mode !== "运行中") return [];
  const rows: { id: string; label: string; job: string }[] = [];
  for (const j of s.jobs) {
    if (ended(j)) continue;
    if (j.status === "提交待核实" || j.status === "退信" || j.status === "录用意向")
      rows.push({ id: j.id + "-" + j.rev, label: j.status, job: j.id });
    const add = (label: string, t: number) => rows.push({ id: j.id + "-" + label + "-" + t, label, job: j.id });
    const r = j.rounds.at(-1);
    if (r && !r.attended) {
      const t = Date.parse(r.time),
        diff = t - now;
      if (j.status === "待确认面试") add("待确认邀约", t);
      else if (diff <= 0) add("待复盘", t);
      else if (diff <= hour) add("面试 1 小时内", t);
      else if (diff <= 24 * hour) add("明日内面试", t);
    } else if (j.follow && j.follow <= now) add("待跟进", j.follow);
    if (j.deadline && !j.closed && ["待审", "已沟通"].includes(j.status)) {
      const t = Date.parse(j.deadline),
        diff = t - now;
      if (diff > 0 && diff <= 48 * hour && match(s.profile, j).group !== "已过滤")
        add(diff <= 6 * hour ? "截止前 6 小时" : "截止前 48 小时", t);
    }
  }
  return rows;
}
