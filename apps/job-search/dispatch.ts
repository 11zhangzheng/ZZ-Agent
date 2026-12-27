import { spawnSync } from "node:child_process";
import { type Ledger, reserve, log, workdays, check } from "./cases.ts";
type Packet = ReturnType<typeof reserve>;
const enc = (v: string) => Buffer.from(v).toString("base64");
export const subject = (p: { title: string; code: string }) => "应聘 " + p.title + " " + p.code;
export function send(p: Packet) {
  const b = "zz-" + p.key,
    wrap = (s: string) => s.match(/.{1,76}/g)?.join("\r\n") || "";
  const msg = [
    "To: " + p.to,
    "Subject: =?UTF-8?B?" + enc(subject(p)) + "?=",
    "Message-ID: <" + p.key + "@zz-agent.local>",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + b + '"',
    "",
    "--" + b,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(enc(p.body)),
    "--" + b,
    "Content-Type: application/pdf",
    "Content-Disposition: attachment; filename=resume.pdf",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(p.pdf),
    "--" + b + "--",
    "",
  ].join("\r\n");
  const result = spawnSync("/usr/sbin/sendmail", ["-i", "--", p.to], { input: msg, timeout: 20000 });
  check(result.status === 0, "请核对发件记录");
}
export function dispatch(db: Ledger, id: string, key: string, transport: (p: Packet) => void, now = Date.now()) {
  const p = db.change((s) => reserve(s, id, key, now));
  try {
    transport(p);
  } catch {
    throw new Error("提交结果未知，请检查发送记录，禁止自动重发");
  }
  db.change((s) => {
    const j = s.jobs.find((j) => j.id === id)!;
    if (j.attempt !== key || j.status !== "提交待核实") return;
    j.sent = now;
    j.status = "已交邮件队列";
    j.follow = workdays(now);
    log(j, now, "本机接受邮件，尚未确认收件");
  });
}
