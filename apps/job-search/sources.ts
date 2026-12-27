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
export async function scan(db: Ledger, dir: string, request = fetch, now = Date.now()) {
  const base = db.read();
  if (base.mode !== "运行中") return [];
  const active = () => {
    const s = db.read();
    return s.mode === "运行中" && base.end === s.end;
  };
  const file = join(dir, "feeds.json");
  if (existsSync(file)) {
    const feeds: Feed[] = JSON.parse(readFileSync(file, "utf8"));
    for (const feed of feeds) {
      if (!active()) return [];
      const key = "岗位 · " + str(feed.name);
      try {
        const data = await readFeed(feed, request);
        db.change((s) => {
          if (s.mode !== "运行中" || s.end !== base.end) return;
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
          s.reports[key] = new Date(now).toISOString() + " · 读取 " + data.length;
        });
      } catch {
        db.change((s) => {
          s.reports[key] = "检查失败，覆盖不完整。上次记录 " + (s.reports[key] ?? "无").slice(-60);
        });
      }
    }
  }
  const mailbox = join(dir, "mailbox.json");
  if (existsSync(mailbox) && active()) {
    try {
      const config = JSON.parse(readFileSync(mailbox, "utf8"));
      const folder = str(config.folder);
      check(config.readSubjects === true);
      const since = base.cursor?.folder === folder ? base.cursor.until : now - 24 * hour;
      if (since < now) {
        const items = await readFolder(folder, since, now);
        db.change((s) => {
          if (s.mode !== "运行中" || s.end !== base.end) return;
          suggest(s, items, now);
          s.cursor = { folder, until: Math.max(now, s.cursor?.folder === folder ? s.cursor.until : 0) };
          s.reports["求职邮件"] = new Date(now).toISOString() + " · 标题检查完成，等待本人核实";
        });
      }
    } catch {
      db.change((s) => {
        s.reports["求职邮件"] = "检查失败，检查授权、专用文件夹和读取范围";
      });
    }
  }
  const inbox = join(dir, "inbox.json");
  if (existsSync(inbox) && active())
    try {
      const doc = JSON.parse(readFileSync(inbox, "utf8"));
      check(doc.complete === true && Array.isArray(doc.messages) && !doc.next);
      db.change((s) => {
        for (const m of doc.messages) {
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
        }
        s.reports["邮件快照"] = new Date(now).toISOString() + " · 本地导入";
      });
    } catch {
      db.change((s) => {
        s.reports["邮件快照"] = "检查失败，检查文件和分页";
      });
    }
  if (!active()) return [];
  await prepare(db, dir, now);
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
    if (v.includes("失败")) items.push({ id: k + Math.floor(now / (24 * hour)), label: "来源异常", job: "" });
  return items.filter((r) => !s.notified.includes(r.id));
}
