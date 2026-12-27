import { randomUUID } from "node:crypto";
import { type State, digest } from "./cases.ts";
import { prepare } from "./coach.ts";
import { readFolder, suggest } from "./mailbox.ts";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type Ledger, collect, post, check, str, log, mail, reminders, match, hour } from "./cases.ts";
type Feed = { name: string; url: string; company?: string };
export async function readFeed(feed: Feed, request = fetch) {
  const url = new URL(feed.url);
  check(url.protocol === "https:" && !/(^|\.)zhipin\.com\.?$/i.test(url.hostname) && !url.username && !url.password);
  const r = await request(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  check(r.ok);
  const raw = await r.text();
  check(raw.length < 5000000);
  if (raw.trim().startsWith("{")) {
    const data = JSON.parse(raw);
    check(data.complete === true && Array.isArray(data.jobs) && !data.next);
    return data.jobs.map((x: Record<string, unknown>) => ({
      ...post({ ...x, source: feed.name, company: feed.company || x.company }),
      closed: x.closed === true,
    }));
  }
  const jobs = [];
  for (const m of raw.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const data = JSON.parse(m[1]);
    for (const row of [data["@graph"] ?? data].flat()) {
      if (row["@type"] !== "JobPosting") continue;
      const addr = [row.jobLocation]
        .flat()
        .map((a) => a?.address?.addressLocality)
        .filter(Boolean)
        .join("/");
      const jd = str(row.description, 50000).replace(/<[^>]*>/g, " ");
      const deadline = row.validThrough;
      jobs.push({
        ...post({
          company: feed.company || row.hiringOrganization?.name,
          title: row.title,
          source: feed.name,
          url: row.url || url.href,
          city: addr,
          code: row.identifier?.value,
          jd,
          deadline: /(Z|[+-]\d\d:\d\d)$/.test(deadline) ? deadline : "",
        }),
        closed: false,
      });
    }
  }
  check(jobs.length, "没有可验证的结构化岗位");
  return jobs;
}
type Source = { name: string; identity: string; feed?: Feed; folder?: string; invalid?: boolean };
export function configured(dir: string) {
  const result: Source[] = [];
  const file = join(dir, "feeds.json");
  if (existsSync(file)) {
    try {
      const feeds: Feed[] = JSON.parse(readFileSync(file, "utf8"));
      check(Array.isArray(feeds));
      const names = new Set<string>();
      const parsed = feeds.map((feed) => {
        const name = str(feed.name);
        check(name && !names.has(name) && str(feed.url, 2000));
        names.add(name);
        return { name: "岗位 · " + name, identity: digest(JSON.stringify(feed)), feed };
      });
      result.push(...parsed);
    } catch {
      result.push({ name: "岗位来源配置", identity: "feeds", invalid: true });
    }
  }
  const mailbox = join(dir, "mailbox.json");
  if (existsSync(mailbox)) {
    try {
      const config = JSON.parse(readFileSync(mailbox, "utf8"));
      const folder = str(config.folder);
      check(config.readSubjects === true && folder);
      result.push({ name: "求职邮件", identity: digest(folder), folder });
    } catch {
      result.push({ name: "求职邮件", identity: "mailbox", invalid: true });
    }
  }
  if (existsSync(join(dir, "inbox.json"))) result.push({ name: "邮件快照", identity: "snapshot" });
  return result;
}
export function health(s: State, sources: Source[], now: number) {
  return sources.map(({ name, identity, invalid }) => {
    const item = s.checks?.[name];
    if (invalid || !item || item.identity !== identity)
      return { name, status: invalid ? "配置异常" : "尚未核实", at: 0 };
    // No active scheduler is inferred from a local rules file. 30 min cadence + 10 min grace.
    const status =
      item.status === "正常" && now - item.at > 40 * 60000
        ? "记录已过期"
        : item.status === "检查中" && now - item.at > 5 * 60000
          ? "检查中断"
          : item.status;
    return { name, status, at: item.at, success: item.success, trigger: item.trigger, count: item.count };
  });
}
export async function scan(db: Ledger, dir: string, request = fetch, now = Date.now(), trigger = "手动检查") {
  const base = db.read();
  if (base.mode !== "运行中") return [];
  const sources = configured(dir),
    run = randomUUID();
  const valid = (s: State) => s.mode === "运行中" && base.end === s.end && s.scanId === run;
  const active = () => valid(db.read());
  db.change((s) => {
    if (s.mode !== "运行中" || base.end !== s.end) return;
    s.scanId = run;
    const old = s.checks;
    s.checks = {};
    for (const { name, identity } of sources) {
      const prev = old?.[name];
      s.checks[name] = {
        name,
        identity,
        trigger,
        at: now,
        status: "检查中",
        success: prev?.identity === identity ? prev.success : undefined,
      };
    }
  });
  for (const { name, feed, folder, invalid } of sources) {
    if (!active()) return [];
    try {
      check(!invalid);
      let apply: (s: State) => number;
      if (feed) {
        const data = await readFeed(feed, request);
        apply = (s) => {
          for (const { closed, ...p } of data) {
            if (
              now >= s.end &&
              !s.jobs.some((j) => j.company === p.company && (p.code ? j.code === p.code : j.url === p.url))
            )
              continue;
            const j = collect(s, p, now);
            if (closed && !j.closed) {
              j.closed = true;
              log(j, now, "来源明确停招");
            }
          }
          return data.length;
        };
      } else if (folder) {
        const since = base.cursor?.folder === folder ? base.cursor.until : now - 24 * hour;
        check(since < now);
        const items = await readFolder(folder, since, now);
        apply = (s) => {
          suggest(s, items, now);
          s.cursor = { folder, until: now };
          return items.length;
        };
      } else {
        const doc = JSON.parse(readFileSync(join(dir, "inbox.json"), "utf8"));
        check(doc.complete === true && Array.isArray(doc.messages) && !doc.next);
        apply = (s) => {
          for (const m of doc.messages)
            mail(
              s,
              {
                id: str(m.id),
                job: str(m.job),
                at: Date.parse(m.at),
                kind: str(m.kind),
                time: str(m.time),
                note: str(m.note, 2000),
              },
              now,
            );
          return doc.messages.length;
        };
      }
      db.change((s) => {
        if (!valid(s)) return;
        const count = apply(s);
        Object.assign(s.checks![name], { status: "正常", success: now, count });
        s.reports[name] = new Date(now).toISOString() + " · 读取 " + count + (folder ? " 条标题，待本人核实" : "");
      });
    } catch (error) {
      db.change((s) => {
        if (!valid(s)) return;
        const status = invalid
          ? "配置异常"
          : error instanceof Error && error.name === "TimeoutError"
            ? "读取超时"
            : "读取失败或内容不完整";
        s.checks![name].status = status;
        s.reports[name] = "检查失败，" + status;
      });
    }
  }
  if (!active()) return [];
  await prepare(db, dir, now);
  if (!active()) return [];
  const s = db.read(),
    items = reminders(s, now);
  for (const j of s.jobs)
    if (
      j.status === "待审" &&
      !j.closed &&
      (!j.deadline || Date.parse(j.deadline) > now) &&
      match(s.profile, j).group !== "已过滤"
    )
      items.push({ id: j.id + "-" + j.rev, label: "岗位待审", job: j.id });
  for (const m of s.inbox) items.push({ id: "mail-" + m.id, label: "待核对邮件", job: "" });
  for (const [k, v] of Object.entries(s.reports))
    if ((s.checks?.[k] || k === "本地模型") && v.includes("失败"))
      items.push({ id: k + Math.floor(now / (24 * hour)), label: "来源异常", job: "" });
  return items.filter((r) => !s.notified.includes(r.id));
}
