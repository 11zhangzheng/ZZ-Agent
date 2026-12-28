import { randomUUID } from "node:crypto";
import { type State, check, digest, post, collect, match, duplicate, ended, hour, str } from "./cases.ts";

const boss = (host: string) => /(^|\.)zhipin\.com\.?$/i.test(host);
export function linkText(value: unknown) {
  const raw = str(value, 4000);
  const links = raw.match(/https?:\/\/[^\s，。！；、【】「」“”<>"']+/gi) ?? [];
  check(links.length === 1 && raw.match(/https?:\/\//gi)?.length === 1, "请粘贴一条完整的 HTTPS 岗位链接");
  const text = links[0].replace(/[）。，！]+$/g, "");
  const msg = "请使用不含账号密码的 HTTPS 岗位详情链接";
  check(URL.canParse(text) && !text.includes("\\"), msg);
  const url = new URL(text);
  check(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.hostname.includes(".") &&
      (url.pathname !== "/" || url.search || url.hash) &&
      url.href.length <= 2000,
    msg,
  );
  return url.href;
}
export function key(raw: string) {
  if (!raw || !URL.canParse(raw)) return "";
  const u = new URL(raw);
  return boss(u.hostname) && /^\/job_detail\/[^/]+\.html$/.test(u.pathname) ? "boss:" + u.pathname : u.href;
}
function existing(s: State, url: string) {
  const k = key(url);
  return s.jobs.find((j) => key(j.url) === k || j.evidence.some((e) => key(e.url) === k));
}
export function saveLink(s: State, value: unknown, now: number) {
  const url = linkText(value),
    job = existing(s, url);
  if (job) return { job: job.id };
  const leads = (s.leads ??= []);
  const before = leads.find((x) => key(x.url) === key(url));
  if (before) return { lead: before.id };
  leads.unshift({ id: randomUUID(), url, created: now });
  return { saved: true };
}
export function completeLink(s: State, x: Record<string, unknown>, now: number) {
  const lead = s.leads?.find((l) => l.id === x.id);
  check(lead, "该线索已处理，请刷新");
  const job = existing(s, lead.url);
  if (!job) {
    const source = boss(new URL(lead.url).hostname) ? "BOSS 直聘 · 本人补充" : "本人补充";
    const p = post({ ...x, url: lead.url, source });
    check(
      !p.code || !s.jobs.some((j) => j.company.toLowerCase() === p.company.toLowerCase() && j.code === p.code),
      "该招聘编号已有记录，请先核对原岗位",
    );
    collect(s, p, now);
  }
  s.leads = s.leads!.filter((l) => l.id !== lead.id);
  return job ? { job: job.id } : { completed: true };
}

type Decision = {
  id: string;
  version: string;
  job: string;
  message?: string;
  title: string;
  company: string;
  source: string;
  kind: string;
  action: string;
  reason: string;
  detail: string;
  due: number;
  rank: number;
  until: number;
  later: number;
};
export function today(s: State, now: number) {
  const items: Decision[] = [];
  let tracking = 0;
  const schedule: { at: number; title: string; company: string; job: string }[] = [];
  function add(d: Omit<Decision, "until" | "later">) {
    const record = s.decisions?.[d.id];
    const saved = record?.version === d.version ? record : undefined;
    if (saved?.result) return;
    const cutoff = d.due ? d.due - 6 * hour : Infinity;
    const later = d.rank === 0 || cutoff <= now ? 0 : Math.min(now + 2 * hour, cutoff);
    const until = later && saved?.until && saved.until > now ? Math.min(saved.until, cutoff) : 0;
    items.push({ ...d, later, until });
  }
  for (const t of s.tasks ?? []) {
    if (t.phase !== "waiting") continue;
    const job = s.jobs.find((j) => j.id === t.job);
    add({
      id: t.id,
      version: String(t.version),
      job: t.job ?? "",
      title: job?.title || t.evidence[0]?.title || t.localNote?.company || "岗位核查待补充",
      company: job?.company || t.evidence[0]?.company || new URL(t.url).hostname,
      source: "单岗跟进",
      kind: "loop",
      action: "补充回答",
      reason:
        t.question === "days" && t.evidence.some((e) => e.days)
          ? "岗位要求每周至少 " + Math.max(...t.evidence.map((e) => e.days)) + " 天，你能到岗几天？"
          : t.reason,
      detail: "只保存在本机，不会将真实回答上传给模型。",
      due: Date.parse(job?.deadline ?? "") || 0,
      rank: 1,
    });
  }
  for (const m of s.inbox) {
    const id = "mail-" + digest(m.id);
    add({
      id,
      version: id,
      job: "",
      message: m.id,
      title: "核实邮件归属",
      company: "求职邮件",
      source: "收件箱",
      kind: "mail",
      action: "关联岗位",
      reason: "疑似" + m.kind + "，需要你核对对应岗位",
      detail: "核对后才会更新申请记录。",
      due: Date.parse(m.time) || 0,
      rank: ["邀约", "改期", "退信"].includes(m.kind) ? 1 : 3,
    });
  }
  for (const j of s.jobs) {
    if (ended(j)) continue;
    const m = match(s.profile, j),
      deadline = Date.parse(j.deadline) || 0;
    const candidate = ["待审", "已沟通"].includes(j.status);
    if (
      j.status === "待审" &&
      !j.approval &&
      s.tasks?.some(
        (t) => t.job === j.id && (t.phase === "waiting" || (t.phase === "rejected" && t.updated >= j.updated)),
      )
    ) {
      continue;
    }
    const semantic = s.tasks?.find(
      (t) => t.job === j.id && ["tracking", "done"].includes(t.phase) && t.updated >= j.updated,
    );
    // This only changes visibility. Never use a semantic verdict to authorize delivery.
    const recovered = semantic && m.onlyMissingDomain;
    if (candidate && (j.closed || (m.group === "已过滤" && !recovered) || (deadline && deadline <= now))) continue;
    tracking++;
    const base = { job: j.id, company: j.company, title: j.title, source: j.source, version: String(j.rev) };
    function decision(kind: string, action: string, reason: string, detail: string, rank: number, due = 0) {
      add({ ...base, id: j.id + "-" + kind, kind, action, reason, detail, rank, due });
    }
    const r = j.rounds.at(-1);
    if (j.status === "提交待核实" || j.status === "退信" || j.status === "录用意向") {
      decision(
        "result",
        "核对结果",
        j.status,
        j.status === "提交待核实" ? "请先核对实际发送记录，不会自动重试。" : "根据最新反馈登记下一步。",
        0,
      );
    } else if (r && !r.attended) {
      const at = Date.parse(r.time);
      if (j.status === "待确认面试")
        decision("invite", "确认面试", "需要你确认面试安排", "核对时间后登记参加或改期。", 1, at);
      else if (at <= now)
        decision("recap", "记录复盘", "面试已到结束复查时间", "请核对是否实际参加，再记录面试反馈。", 3);
      else schedule.push({ job: j.id, title: j.title, company: j.company, at });
    } else if (j.follow && j.follow <= now) {
      decision("follow", "登记进展", "已到跟进时间", "核对回执或设置下次复查时间。", 3);
    } else if (j.status === "待审" || (candidate && deadline && deadline - now <= 48 * hour)) {
      const urgent = deadline && deadline - now <= 6 * hour;
      if (j.approval) {
        decision(
          "approval",
          "核对授权",
          j.approval.until > now ? "已批准，等待执行" : "原授权已到期",
          "请进入申请核对，首页不会自动提交。",
          1,
          deadline,
        );
        continue;
      }
      const dup = duplicate(s, j);
      const askDays = j.days && !s.profile.days;
      const reason = j.conflict
        ? "来源发生变化，请核对材料"
        : dup
          ? "存在相似岗位，请先查重"
          : askDays
            ? "需要确认每周能否到岗 " + j.days + " 天"
            : m.group === "待核实"
              ? m.reason.split(" · ")[0]
              : "需要核对本次申请材料";
      const kind = j.conflict || dup ? "verify" : askDays ? "days" : "review";
      decision(
        kind,
        kind === "verify" ? "核对岗位" : askDays ? "确认到岗时间" : "审阅材料",
        reason,
        askDays
          ? "个人资料未填写每周天数，本次选择仅用于这个岗位。"
          : (recovered ? semantic.reason : m.reason) +
              (boss(j.url ? new URL(j.url).hostname : "") ? " · BOSS 需本人操作" : ""),
        urgent ? 1 : 2,
        deadline,
      );
    }
  }
  items.sort((a, b) => a.rank - b.rank || (a.due || Infinity) - (b.due || Infinity) || a.id.localeCompare(b.id));
  return {
    tracking,
    queue: items.filter((i) => !i.until),
    later: items.filter((i) => i.until),
    next: schedule.sort((a, b) => a.at - b.at)[0],
  };
}

export function decide(s: State, x: Record<string, unknown>, now: number) {
  const data = today(s, now);
  const d = (x.op === "restore" ? data.later : data.queue).find((i) => i.id === x.id);
  check(d && d.version === x.version, "决定已变化，请刷新重看");
  const records = (s.decisions ??= {});
  if (x.op === "restore") {
    delete records[d.id];
    return;
  }
  if (x.op === "defer") {
    const until = Number(x.until);
    check(Number.isInteger(until) && until > now && until <= d.later, "已进入紧急时段或恢复时间已过，请刷新");
    records[d.id] = { version: d.version, at: now, until };
    return;
  }
  check(x.op === "review" && ["review", "days"].includes(d.kind), "该事项需要登记实际进展");
  const j = s.jobs.find((v) => v.id === d.job)!;
  let result = "材料已审阅，未投递";
  if (d.kind === "days") {
    const days = Number(x.days);
    check(Number.isInteger(days) && days > 0 && days <= 7, "请确认每周天数");
    result = "每周 " + days + " 天 · " + (days < j.days ? "条件不符" : "符合到岗要求，未投递");
  }
  records[d.id] = { version: d.version, at: now, result };
  return { result };
}
