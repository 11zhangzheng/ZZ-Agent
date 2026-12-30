// Explicit live acceptance only. Uses the real local HTTP entry point with a disposable ledger.
// No demo provider, injected completions, saved profile, background jobs or mail transport.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { check } from "./cases.ts";

const question = "帮我找北京的 Agent 实习，看看每周需要到岗几天";
const env = process.env;
const key =
  env.DEEPSEEK_API_KEY ||
  (env.ZZ_LOOP_ENDPOINT && new URL(env.ZZ_LOOP_ENDPOINT).origin === "https://api.deepseek.com"
    ? env.ZZ_LOOP_API_KEY
    : undefined);
const baidu = env.BAIDU_API_KEY || env.QIANFAN_API_KEY;
const missing = [!key && "DEEPSEEK_API_KEY", !baidu && "BAIDU_API_KEY"].filter(Boolean);
if (!process.argv.includes("--live") || missing.length) {
  console.error(missing.length ? "未运行真实验收，缺少 " + missing.join("、") : "真实验收会调用付费接口，需 --live");
  process.exitCode = 2;
} else {
  const dir = mkdtempSync(join(tmpdir(), "xiaonuo-live-"));
  const child = spawn(process.execPath, [join(import.meta.dirname, "main.ts")], {
    env: {
      PATH: env.PATH,
      HOME: env.HOME,
      TMPDIR: env.TMPDIR,
      USER: env.USER,
      LANG: env.LANG,
      LOGNAME: env.LOGNAME,
      SystemRoot: env.SystemRoot,
      ZZ_JOBS_HOME: dir,
      ZZ_CHROME_PATH: env.ZZ_CHROME_PATH,
      BAIDU_API_KEY: baidu,
      ZZ_SEARCH_QUOTA_HOME: env.ZZ_SEARCH_QUOTA_HOME || env.ZZ_JOBS_HOME || join(homedir(), ".zz-agent-jobs"),
      ZZ_SEARCH_DISABLED: env.ZZ_SEARCH_DISABLED,
      ZZ_LOOP_DISABLED: env.ZZ_LOOP_DISABLED,
      DEEPSEEK_API_KEY: key,
      DEEPSEEK_MODEL: env.DEEPSEEK_MODEL || (!env.DEEPSEEK_API_KEY ? env.ZZ_LOOP_MODEL : undefined),
      ZZ_SEARCH_BOARDS: env.ZZ_SEARCH_BOARDS,
    },
  });
  const closed = once(child, "close");
  try {
    const [line] = await once(child.stdout, "data", { signal: AbortSignal.timeout(10000) });
    const { origin, hash } = new URL(line.toString().trim());
    async function call(body: object) {
      const res = await fetch(origin + "/api", {
        method: "POST",
        headers: { origin, Authorization: "Bearer " + hash.slice(1) },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(135000),
      });
      const data = await res.json();
      check(res.ok, data.error || "服务异常");
      return data;
    }
    const { loop } = await call({ op: "today" });
    check(loop.chat?.origin === "https://api.deepseek.com" && loop.webSearch === "百度千帆", "未连接指定服务");
    console.log(JSON.stringify({ started: new Date(), model: loop.chat.model, provider: loop.webSearch, question }));
    const result = await call({
      op: "assist",
      conversation: crypto.randomUUID(),
      scope: "assist-v1",
      confirmed: true,
      publicWeb: true,
      connection: loop.chat.id,
      history: [],
      question,
    });
    check(result.kind === "web", "模型未执行联网工具，未通过验收");
    console.log(JSON.stringify(result, null, 2));
    check(
      result.log.some(
        (e: { action: string; target: string; outcome: string }) =>
          e.action === "搜索" && e.target.startsWith("百度千帆 · ") && e.outcome.startsWith("返回 "),
      ),
      "没有成功的百度千帆请求",
    );
    check(
      result.attempted > 0 && !result.log.some((e: { action: string }) => e.action === "停止"),
      "未完成读取或执行中断",
    );
    check(
      result.sources.length <= 5 &&
        result.sources.every(
          (r: { url: string; at: number; quote: string }) => r.url.startsWith("https://") && r.quote && r.at,
        ),
      "证据不完整",
    );
    check(result.sources.length > 0, "没有匹配项，保留覆盖记录，正例仍待验收");
    check(result.cited > 0, "真实模型未返回有效原文引用");
    console.log("已返回官网证据，请逐条核对原文。");
  } catch (e) {
    console.error(e instanceof Error && /^[一-龥]/.test(e.message) ? e.message : "本机服务未能完成真实验收");
    process.exitCode = 1;
  } finally {
    child.kill();
    await closed;
    rmSync(dir, { recursive: true, force: true });
  }
}
