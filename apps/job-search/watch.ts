// A confirmed single-page watch has no access to the model, profile, mailbox or outbound transport.
import { randomUUID } from "node:crypto";
import { check, hour, type State } from "./cases.ts";
import { type FollowTask } from "./loop.ts";
import { type Evidence, type PublicSource, type Runtime, identity, EvidenceChanged, readEvidence } from "./tools.ts";

export type Watch = {
  conversationId: string;
  originTurnId: string;
  confirmedAt: number;
  confirmationId: string;
  configured: boolean;
  needsReview?: boolean;
  events: { id: string; at: number; text: string; seen?: boolean }[];
};
export function sources(rt: Runtime) {
  try {
    return rt.currentSources?.() ?? rt.sources;
  } catch {
    throw Error("岗位来源配置无效，请检查 loop.json");
  }
}
export function authorized(rt: Runtime, src: PublicSource, configured: boolean) {
  return !rt.disabled && (!configured || sources(rt).some((s) => JSON.stringify(s) === JSON.stringify(src)));
}
export function dueAt(e: Evidence, now: number) {
  return Math.min(
    now + 24 * hour,
    !e.deadline ? Infinity : e.deadline - now > 6 * hour ? e.deadline - 6 * hour : e.deadline,
  );
}
export function facts(e: Evidence) {
  return JSON.stringify([e.company, e.title, e.city, e.days, e.deadline, e.closed, e.source, e.text]);
}
export function existing(s: State, src: PublicSource) {
  return s.tasks?.find(
    (t) =>
      t.url === src.url ||
      (t.approved && identity(t.approved) === identity(src)) ||
      s.jobs.some((j) => t.job === j.id && (j.url === src.url || (j.company === src.company && j.code === src.code))),
  );
}
export function announce(t: FollowTask, text: string) {
  const w = t.watch!;
  w.events = [
    ...w.events.filter((a, i, list) => !a.seen || i >= list.length - 19),
    { id: randomUUID(), at: Date.now(), text },
  ];
}
export async function recheck(t: FollowTask, rt: Runtime) {
  const src = t.approved!;
  if (!src || !t.watch || !authorized(rt, src, t.watch.configured)) throw new EvidenceChanged();
  const signal = AbortSignal.timeout(15000);
  const result = await readEvidence(rt, src, "E1", signal, true);
  signal.throwIfAborted();
  if (!authorized(rt, src, t.watch.configured)) throw new EvidenceChanged();
  return result;
}
export function recordCheck(t: FollowTask, e?: Evidence, changed = false) {
  const now = Date.now(),
    old = t.evidence[0];
  const last = t.trace.at(-1)?.summary;
  delete t.lease;
  t.reads = 1;
  t.next = 0;
  let event = "";
  if (!e) {
    if (changed) t.watch!.needsReview = true;
    t.phase = "blocked";
    t.reason = changed ? "来源授权、身份或摘录已变化，请重新查询并确认" : "暂时无法核实公开岗位，保留上次证据";
    if (!changed) t.next = now + hour / 2;
    if (last !== t.reason) event = t.reason;
  } else {
    const closed = e.closed || (e.deadline && e.deadline <= now);
    t.phase = closed ? "done" : "tracking";
    if (!closed) t.next = dueAt(e, now);
    const changes = [];
    if (old.days !== e.days) changes.push("每周天数 " + (old.days || "未知") + " → " + (e.days || "未知"));
    if (old.city !== e.city) changes.push("地点 " + old.city + " → " + e.city);
    if (old.deadline !== e.deadline) changes.push("截止时间有变");
    if (old.title !== e.title) changes.push("岗位名称有变");
    if (e.deadline && e.deadline - now <= 6 * hour && (old.deadline !== e.deadline || old.deadline - old.at > 6 * hour))
      changes.push("距离截止不足 6 小时");
    event = closed ? (e.closed ? "来源明确标记岗位关闭" : "岗位已截止") : changes.join("，");
    t.reason = event || "已复查，公开条件未变";
    t.evidence = [e];
  }
  t.trace = [...t.trace.slice(-23), { at: now, tool: "readListing", summary: t.reason, refs: e ? ["E1"] : [] }];
  if (event) announce(t, event);
}
