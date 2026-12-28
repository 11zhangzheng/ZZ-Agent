import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type State, check, hour, str } from "./cases.ts";

// Only subjects from an explicitly configured folder. Mail cannot grant permissions or close an application.
async function list(args: string[]) {
  const { stdout } = await promisify(execFile)("lark-cli", args, { timeout: 20000, maxBuffer: 4000000 });
  const response = JSON.parse(stdout);
  check(response.ok === true && response.identity === "user");
  return response.data as {
    messages: { subject: string; message_id: string }[];
    page_token?: string;
    has_more?: boolean;
  };
}
export async function readFolder(folder: string, since: number, now: number, query = list) {
  check(folder && folder.toUpperCase() !== "INBOX" && since < now);
  const filter = {
    folder_id: folder,
    time_range: { start_time: new Date(since - hour).toISOString(), end_time: new Date(now).toISOString() },
  };
  const items: { id: string; note: string }[] = [];
  let page = "";
  const visited = new Set<string>();
  do {
    check(!visited.has(page) && visited.size < 30);
    visited.add(page);
    const data = await query([
      "mail",
      "+triage",
      "--format",
      "json",
      "--max",
      "50",
      "--filter",
      JSON.stringify(filter),
      ...(page ? ["--page-token", page] : []),
      "--as",
      "user",
    ]);
    check(Array.isArray(data.messages));
    for (const m of data.messages) {
      check(str(m.message_id, 250));
      items.push({ id: "mail:" + m.message_id, note: str(m.subject, 2000).slice(0, 200) });
    }
    page = data.has_more ? str(data.page_token, 4000) : "";
    check(!data.has_more || page);
  } while (page);
  return items;
}
export function suggest(s: State, items: { id: string; note: string }[], now: number) {
  for (const m of items) {
    if (s.seen.includes(m.id)) continue;
    const jobs = s.jobs.filter(
      (j) => m.note.includes(j.company) && (m.note.includes(j.title) || (j.code.length > 3 && m.note.includes(j.code))),
    );
    const kind = /改期|调整时间/.test(m.note)
      ? "改期"
      : /面试|interview/i.test(m.note)
        ? "邀约"
        : /退信|undeliverable/i.test(m.note)
          ? "退信"
          : /未通过|不合适/.test(m.note)
            ? "拒绝"
            : /录用|offer/i.test(m.note)
              ? "录用意向"
              : /已收到|申请成功/.test(m.note)
                ? "收件"
                : "备注";
    s.seen.push(m.id);
    s.inbox.push({ ...m, kind, at: now, time: "", job: jobs.length === 1 ? jobs[0].id : "" });
  }
}
