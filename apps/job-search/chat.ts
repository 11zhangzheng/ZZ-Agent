import { randomUUID } from "node:crypto";
import { check } from "./cases.ts";

// Only explicit question/answer pairs from this page can enter the text channel.
// The tool loop and job ledger are deliberately not dependencies of this module.
const privateText =
  /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+|(?:\d[\s()-]*){7}|(?:sk-|ghp_|github_pat_|AKIA)[\w-]{6,}|-----BEGIN [^\n]*PRIVATE KEY|bearer\s+\S+|(?:api[ _-]?key|access[ _-]?token|password|secret|token|密码|密钥|口令|微信号?|手机号?|电话|邮箱|住址|姓名|身份证)\s*(?:是|为|[：:=])\s*(?!什么)\S|(?:我的|本人|个人|真实)简历\s*(?:如下|[：:])|(?:简历|教育背景|工作经历|项目经历|联系方式)\s*[：:]|简历附件|data:application\/pdf|JVBERi0)/i;

function text(input: unknown, limit: number, key: string) {
  check(
    typeof input === "string" && input.trim() && input.length <= limit && !input.includes("\0"),
    "消息为空或过长，请缩短后重试",
  );
  const normalized = input.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "");
  check(
    !privateText.test(normalized) && !normalized.includes(key),
    "未发送。提问或近期对话可能含有隐私、凭据或链接，请删去相关内容或清空对话",
  );
  return input.trim();
}

function messages(question: unknown, history: unknown, key: string, model: string) {
  check(Array.isArray(history) && history.length <= 3, "最多允许最近三轮对话");
  const result = [
    {
      role: "system",
      content:
        "你是 ZZ-Agent 的文字对话助手。本机配置的模型 ID 为 " +
        model +
        "。用中文自然、简洁地回答。这里不能访问用户资料、查询真实岗位、调用工具、设置提醒或执行投递。请求操作时说明未执行，勿声称已完成或会后台处理。不要索要隐私或凭据。",
    },
  ];
  for (const pair of history) {
    check(pair && typeof pair === "object" && !Array.isArray(pair), "对话记录无效");
    result.push(
      { role: "user", content: text(pair.question, 4000, key) },
      { role: "assistant", content: text(pair.answer, 16000, key) },
    );
  }
  result.push({ role: "user", content: text(question, 4000, key) });
  return result;
}

export function textChat(url: URL, model: string, key: string, request = fetch) {
  // A new connection (including a new key at the same URL) invalidates prior page consent.
  const info = { id: randomUUID(), model, origin: url.origin };
  return {
    info,
    async send(input: Record<string, unknown>) {
      check(input.confirmed === true && input.connection === info.id, "模型连接已变化或尚未确认，请刷新并重新确认");
      const body = JSON.stringify({
        model,
        messages: messages(input.question, input.history, key, model),
        stream: false,
      });
      check(!body.includes(key), "消息可能含有凭据，未发送");
      const signal = AbortSignal.timeout(60_000);
      let response: Response;
      try {
        response = await request(url, {
          method: "POST",
          redirect: "error",
          signal,
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
          body,
        });
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.name === "TimeoutError"))
          throw Error("模型响应超时，请稍后手动重试");
        throw Error("无法连接模型服务，请核对接口地址和网络");
      }
      check(response.status !== 401 && response.status !== 403, "鉴权失败，请核对 API 密钥和模型权限");
      check(response.status !== 402, "模型服务额度不足，请检查余额");
      check(response.status !== 429, "模型请求受到限流，请稍后手动重试");
      check(response.status !== 408 && response.status !== 504, "模型响应超时，请稍后手动重试");
      check(response.ok, "模型服务请求失败，请核对接口与模型 ID 或稍后重试");
      let message;
      try {
        message = (await response.json())?.choices?.[0]?.message;
      } catch {
        throw Error(signal.aborted ? "模型响应超时，请稍后手动重试" : "模型回复格式无效，请核对接口");
      }
      const answer = message?.content;
      check(!message?.tool_calls?.length && !message?.function_call, "对话不执行工具请求，请重新提问");
      check(typeof answer === "string" && answer.trim(), "模型没有返回文字，请稍后手动重试");
      check(answer.length <= 16000 && !answer.includes(key), "回复过长或可能包含凭据，未展示");
      return { answer: answer.trim(), connection: info.id };
    },
  };
}
