// Confirmed, read-only searches. Persist only normalized public criteria, never the conversation or a model key.
import { randomUUID } from "node:crypto";
import { check, digest, hour, type State, type Ledger } from "./cases.ts";
import { filters, locations, webScope } from "./web-jobs.ts";
import { limits, reason, type WebScope, type Log } from "./web-agent.ts";
import { pageURL, QuotaExceeded, type Hit, type SearchProvider } from "./search-provider.ts";
import type { Directory } from "./discovery.ts";
import type { Watch } from "./watch.ts";

const day = 24 * hour;
const midnight = (at: number) => Math.floor((at + 8 * hour) / day) * day - 8 * hour;
function tomorrow(at: number) {
  return midnight(at) + day + 9 * hour;
}
function nextSlot(at: number) {
  const nine = midnight(at) + 9 * hour;
  return nine > at ? nine : nine + day;
}
type Plan = { title: string; days: boolean; boards: string[] };
type Evidence = { identity?: string; title: string; url: string; at: number; quote: string; facts?: string[] };
type Report = { log: Log[]; found: Evidence[]; issue: string; partial: boolean };
export type Daily = Plan & {
  id: string;
  conversationId: string;
  confirmationId: string;
  confirmedAt: number;
  until: number;
  phase: "tracking" | "running" | "paused" | "cancelled" | "blocked" | "done";
  version: number;
  next: number;
  reason: string;
  lastAttempt?: number;
  success?: number;
  lease?: { id: string; until: number };
  issue?: string;
  events: Watch["events"];
  results: Evidence[];
  runs: { at: number; summary: string; log: Log[] }[];
};

export function dailyPlan(question: string, boards: string[]): Plan | undefined {
  if (
    !/每天|每日|天天/.test(question) ||
    !/查|找|搜|寻|看看|推荐/.test(question) ||
    /取消|不要|不用|暂停|停止|不必|不想|别|只查|不需要|不再/.test(question)
  )
    return;
  const { city, keyword, internship, days } = filters(question);
  if (/[一二三四五六七八九十0-9]+\s*(天|个月|点|时|周)|工作日|远程|只要|只看|仅限|排除/.test(question)) return;
  if (!city || !keyword || !internship || locations(question).length !== 1) return;
  return { title: city + " " + keyword + " 实习", days, boards: [...boards] };
}
export function saveDaily(
  s: State,
  plan: Plan,
  conversationId: string,
  token: string,
  baseline: Evidence[],
  now: number,
) {
  const list = (s.daily ??= []);
  const confirmationId = digest(token);
  check(s.mode !== "停止", "紧急停止中");
  const prior = list.find((t) => t.confirmationId === confirmationId);
  if (prior) return prior.id;
  check(
    !list.some((t) => t.title === plan.title && t.days === plan.days && t.until > now && t.phase !== "cancelled"),
    "相同条件已有任务，请在任务中查看或恢复",
  );
  const id = randomUUID();
  list.unshift({
    ...plan,
    id,
    conversationId,
    confirmationId,
    confirmedAt: now,
    until: now + 30 * day,
    phase: "tracking",
    version: 1,
    next: nextSlot(now),
    reason: "已授权，等待首次定时搜索",
    events: [],
    results: baseline,
    runs: [],
  });
  return id;
}
function notify(t: Daily, text: string, at: number) {
  t.events.push({ id: randomUUID(), at, text });
}
function finish(t: Daily, at: number) {
  delete t.lease;
  t.phase = "done";
  t.reason = "30 天授权已到期，已停止搜索";
  t.next = 0;
  t.version++;
  notify(t, t.reason, at);
}
export function controlDaily(s: State, id: unknown, version: unknown, action: unknown, now: number) {
  const t = s.daily?.find((t) => t.id === id);
  check(t && t.version === version && !["cancelled", "done"].includes(t.phase), "任务状态已变化，请刷新");
  if (action === "resume") {
    check(s.mode !== "停止" && t.phase === "paused" && now < t.until, "请核对停止状态和授权期限");
    t.phase = "tracking";
    t.next = Math.max(nextSlot(now), t.lastAttempt === undefined ? 0 : tomorrow(t.lastAttempt));
    t.reason = "已恢复，等待下次定时搜索";
  } else {
    check(action === "cancel" || action === "pause");
    t.phase = action === "cancel" ? "cancelled" : "paused";
    t.reason = action === "cancel" ? "已取消每日搜索" : s.mode === "停止" ? "紧急停止，需手动恢复" : "已暂停每日搜索";
    t.next = 0;
    delete t.lease;
  }
  t.version++;
}

// A single fixed query avoids delegating recurring spend or access to a session model.
export async function searchDaily(
  scope: WebScope,
  plan: Plan,
  active: () => void,
  known: ReadonlySet<string> = new Set(),
): Promise<Report> {
  const budget = AbortSignal.timeout(limits.milliseconds);
  const log: Log[] = [],
    found: Evidence[] = [],
    hits = new Map<string, Hit>();
  const event = (action: string, target: string, outcome: string) =>
    log.push({ action, target, outcome, at: Date.now() });
  let issue = "",
    partial = false,
    successful = 0;
  for (const provider of scope.providers) {
    active();
    budget.throwIfAborted();
    const signal = AbortSignal.any([budget, AbortSignal.timeout(12000)]);
    try {
      const response = await provider.search(plan.title, signal);
      signal.throwIfAborted();
      successful++;
      let added = 0;
      for (const h of response.hits.slice(0, 10)) {
        try {
          const url = pageURL(h.url).href;
          if (!hits.has(url)) added++;
          if (!hits.has(url) || "company" in h) hits.set(url, { ...h, url });
        } catch {
          event("过滤", provider.name, "非公开或无效链接");
        }
      }
      partial ||= response.notes.some((n) => n.includes("失败"));
      event("搜索", provider.name + " · " + plan.title, ["新增 " + added + " 条", ...response.notes].join(" · "));
    } catch (e) {
      partial = true;
      const message = reason(e, signal);
      event("搜索", provider.name, message);
      if (provider === scope.providers[0]) issue = "百度千帆 · " + message;
      if (e instanceof QuotaExceeded) return { log, found, issue: message, partial };
    }
  }
  const rank = (h: Hit) =>
    Number("company" in h) * 4 +
    Number(!known.has(h.url)) * 4 +
    Number(/实习|intern/i.test(h.title)) * 2 +
    Number(/^(jobs|talent|join|careers|campus)\./.test(new URL(h.url).hostname)) * 3;
  let attempts = 0,
    rejected = 0;
  for (const h of [...hits.values()].sort((a, b) => rank(b) - rank(a))) {
    if (found.length >= limits.results || attempts >= limits.reads || budget.aborted) break;
    active();
    attempts++;
    const signal = AbortSignal.any([budget, AbortSignal.timeout(15000)]);
    const host = new URL(h.url).hostname;
    try {
      const page = await scope.read(h, signal);
      signal.throwIfAborted();
      check(page.url === h.url && page.identity && page.quote && page.facts, "岗位证据不完整");
      const { identity, url, title, at, quote, facts } = page;
      if (!found.some((p) => p.identity === identity)) found.push({ identity, url, title, at, quote, facts });
      event("读取", host, "已核实来源");
    } catch (e) {
      const message = reason(e, signal);
      if (/城市不匹配|未证实为实习|岗位方向未核实|已结束或截止|未明确每周到岗要求/.test(message)) rejected++;
      else partial = true;
      event("读取", host, message);
    }
  }
  active();
  if (attempts < hits.size) event("范围", "预算", "未读取 " + (hits.size - attempts) + " 条线索");
  if (!issue && (!successful || (!found.length && attempts > 0 && !rejected)))
    issue = "未能核实候选详情，请查看执行记录";
  if (budget.aborted) issue = "搜索超时，覆盖不完整";
  return { log, found, issue, partial };
}

export function dailyRunner(provider?: SearchProvider, dir?: Directory) {
  return async (plan: Plan, active: () => void, known: ReadonlySet<string>): Promise<Report> => {
    if (!provider || JSON.stringify(plan.boards) !== JSON.stringify(dir?.boards ?? []))
      return { log: [], found: [], issue: "搜索配置缺失或企业目录已变化，请核对配置", partial: true };
    const scope = webScope("找" + plan.title + (plan.days ? "，每周到岗几天" : ""), provider, dir, active);
    check(scope?.evidenceOnly);
    return searchDaily(scope, plan, active, known);
  };
}

function due(t: Daily, at: number) {
  return (
    !["done", "cancelled"].includes(t.phase) &&
    (at >= t.until || (t.phase === "running" ? !!t.lease && t.lease.until <= at : t.next > 0 && t.next <= at))
  );
}
export async function tickDaily(db: Ledger, run: ReturnType<typeof dailyRunner>, clock = Date.now) {
  const initial = db.read();
  if (initial.mode === "停止") return;
  for (const item of initial.daily ?? []) {
    if (!due(item, clock())) continue;
    const lease = randomUUID();
    const task = db.change((s) => {
      const now = clock(),
        t = s.daily?.find((v) => v.id === item.id);
      if (!t || s.mode === "停止" || !due(t, now)) return;
      if (now >= t.until) {
        finish(t, now);
        return;
      }
      if (t.lease) {
        delete t.lease;
        t.phase = "blocked";
        t.reason = "上次搜索中断，结果未核实";
        t.version++;
        t.next = tomorrow(t.lastAttempt!);
        notify(t, t.reason, now);
        return;
      }
      t.version++;
      t.phase = "running";
      t.reason = "正在搜索并核实官网";
      t.lastAttempt = now;
      t.lease = { id: lease, until: now + 3 * 60000 };
      return t;
    });
    if (!task) continue;
    const active = () => {
      const state = db.read(),
        t = state.daily?.find((v) => v.id === task.id),
        now = clock();
      check(
        t?.lease?.id === lease &&
          t.phase === "running" &&
          t.lease.until > now &&
          state.mode !== "停止" &&
          now < t.until,
        "授权或租约已失效",
      );
    };
    let report: Report;
    try {
      active();
      report = await run(
        { title: task.title, days: task.days, boards: task.boards },
        active,
        new Set(task.results.map((r) => r.url)),
      );
    } catch {
      report = { log: [], found: [], partial: true, issue: "搜索中断，结果未核实" };
    }
    db.change((s) => {
      const t = s.daily?.find((v) => v.id === task.id),
        now = clock();
      if (!t || t.lease?.id !== lease || t.lease.until <= now || s.mode === "停止") return;
      if (now >= t.until) return finish(t, now);
      const { log, found, issue, partial } = report;
      const fresh = found.filter(
        (f) => !t.results.some((p) => p.url === f.url || (f.identity && f.identity === p.identity)),
      );
      const missed = Math.floor((midnight(t.lastAttempt!) - midnight(t.next)) / day);
      const summary = [
        missed > 0 ? "错过 " + missed + " 次，未补查历史" : "",
        issue || (partial ? "部分来源未核实" : "已完成本轮搜索"),
        "核实 " + found.length + " 条，新增 " + fresh.length + " 条",
      ]
        .filter(Boolean)
        .join(" · ");
      t.runs.unshift({ at: now, summary, log });
      t.results.unshift(...fresh);
      if (fresh.length || (issue && t.issue !== issue) || missed > 0) notify(t, summary, now);
      t.issue = issue;
      if (!issue) t.success = now;
      t.phase = issue ? "blocked" : "tracking";
      t.reason = summary;
      t.next = Math.min(t.until, tomorrow(t.lastAttempt!));
      delete t.lease;
      t.version++;
    });
  }
}
