import { limits, runWeb, webPrompt, webTools, type WebScope } from "./web-agent.ts";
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
        "你是小诺，个人 AI 助手。本机配置的模型 ID 为 " +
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
  const info = { id: randomUUID(), model, origin: url.origin, textOnly: false };
  async function complete(
    input: Record<string, unknown>,
    context?: string,
    discovery = false,
    web?: WebScope,
    steps: object[] = [],
    final = false,
    deadline?: AbortSignal,
  ) {
    check(input.confirmed === true && input.connection === info.id, "模型连接已变化或尚未确认，请刷新并重新确认");
    const turns = messages(input.question, input.history, key, model);
    if (context !== undefined)
      turns[0].content =
        "你是小诺，个人 AI 助手。用中文自然回答，支持 Markdown。普通问答直接回答。明确查询单个岗位或请求跟进时，选 lookupJob。" +
        (discovery
          ? "用户想发现相关岗位（例如找北京的 Agent 实习）时选 searchJobs，提取本轮城市、核心职位词和实习条件。仅搜索部分企业公开招聘页，不能每日自动搜岗。"
          : "没有明确对象时询问岗位编号或企业官网链接。只能查已获准的单个公开岗位。") +
        "每轮至多选一次工具。不支持全网搜索、私人资料、代投、发信或其他操作。不能声称已执行或会自动处理，跟进须用户另行确认。不要索取隐私。当前本机引用：" +
        context;
    if (web)
      turns[0].content =
        "你是小诺，用中文自然回答。仅可从本轮提问中提取非敏感搜索主题，禁止把历史记录、个人信息或工具原文写入查询。普通问题直接回复。明确核对已给的单岗链接或编号时用 lookupJob。不能操作账户、发信或创建任务。当前本机引用：" +
        context +
        "。" +
        webPrompt +
        web.instruction;
    const tools = web
      ? [...(steps.length ? [] : [lookup]), ...webTools.filter((t) => !web.direct || t.function.name === "read_page")]
      : discovery
        ? [lookup, search]
        : [lookup];
    const body = JSON.stringify({
      model,
      messages: [...turns, ...steps],
      ...(context !== undefined && !final ? { tools, tool_choice: "auto" } : {}),
      ...(web && url.origin === "https://api.deepseek.com" ? { thinking: { type: "disabled" } } : {}),
      stream: false,
    });
    check(!body.includes(key), "消息可能含有凭据，未发送");
    const signal = AbortSignal.any([AbortSignal.timeout(60_000), ...(deadline ? [deadline] : [])]);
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
    if (context !== undefined && [400, 422].includes(response.status)) {
      const error = await response.json().catch(() => null);
      if (
        ["tools", "tool_choice"].includes(error?.error?.param) ||
        /(?:tools?|tool_choice).{0,50}(?:unsupported|not supported)|(?:does not support|unsupported).{0,50}tools?/i.test(
          error?.error?.message ?? "",
        )
      ) {
        info.textOnly = true;
        throw Error("当前模型不接受工具请求。已保留文字问答，请手动重试或更换模型");
      }
    }
    check(response.ok, "模型服务请求失败，请核对接口与模型 ID 或稍后重试");
    let message;
    try {
      message = (await response.json())?.choices?.[0]?.message;
    } catch {
      throw Error(signal.aborted ? "模型响应超时，请稍后手动重试" : "模型回复格式无效，请核对接口");
    }
    check(!message || !JSON.stringify(message).includes(key), "模型回复可能包含凭据");
    return message;
  }
  function plain(message: { content?: unknown; tool_calls?: unknown[]; function_call?: unknown }) {
    const answer = message?.content;
    check(!message?.tool_calls?.length && !message?.function_call, "对话不执行工具请求，请重新提问");
    check(typeof answer === "string" && answer.trim(), "模型没有返回文字，请稍后手动重试");
    check(answer.length <= 16000 && !answer.includes(key), "回复过长或可能包含凭据，未展示");
    return { answer: answer.trim(), connection: info.id };
  }
  return {
    info,
    async send(input: Record<string, unknown>) {
      return plain(await complete(input));
    },
    async assist(input: Record<string, unknown>, context: string, discovery = false, web?: WebScope) {
      check(input.scope === "assist-v1", "请确认使用对话与单岗查询");
      if (info.textOnly) return { kind: "answer" as const, ...plain(await complete(input)), textOnly: true };
      const deadline = AbortSignal.timeout(limits.milliseconds);
      const message = await complete(input, context, discovery, web, [], false, deadline);
      const calls = message?.tool_calls;
      if (!calls || (Array.isArray(calls) && !calls.length)) {
        if (web?.evidenceOnly)
          return {
            kind: "answer" as const,
            answer: "本轮模型没有选择搜索工具，未核实任何结果。请补充搜索条件或重新提问。",
            connection: info.id,
          };
        return { kind: "answer" as const, ...plain(message) };
      }
      const error = "模型返回了无效或未授权的工具请求，未执行";
      check(
        !message.function_call && Array.isArray(calls) && calls.length === 1 && calls[0]?.type === "function",
        error,
      );
      const fn = calls[0].function;
      if (web && webTools.some((t) => t.function.name === fn?.name)) {
        return runWeb(
          web,
          message,
          (steps, final, signal) => complete({ ...input, history: [] }, context, false, web, steps, final, signal),
          deadline,
        );
      }
      check(
        (fn?.name === "lookupJob" || (discovery && fn?.name === "searchJobs")) &&
          typeof fn.arguments === "string" &&
          fn.arguments.length < 1024 &&
          !fn.arguments.includes(key),
        error,
      );
      let args;
      try {
        args = JSON.parse(fn.arguments);
      } catch {
        throw Error(error);
      }
      if (fn.name === "searchJobs") {
        check(
          args &&
            Object.keys(args).length === 3 &&
            typeof args.keyword === "string" &&
            typeof args.city === "string" &&
            typeof args.internship === "boolean",
          error,
        );
        return {
          kind: "search" as const,
          query: { keyword: args.keyword as string, city: args.city as string, internship: args.internship as boolean },
        };
      }
      check(
        args &&
          Object.keys(args).length === 2 &&
          typeof args.target === "string" &&
          args.target.trim() &&
          args.target.length <= 300 &&
          typeof args.offer === "boolean",
        error,
      );
      return { kind: "lookup" as const, target: args.target as string, offer: args.offer as boolean };
    },
  };
}

const lookup = {
  type: "function",
  function: {
    name: "lookupJob",
    description: "查询一个公开岗位。只读，无法创建任务或执行外发。",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "本轮用户原文中的完整岗位编号，或用 @link 表示本轮链接，@last 表示上一个查询结果",
        },
        offer: { type: "boolean", description: "是否提供持续跟进确认卡。仅查一次或不要跟进时为 false，否则为 true" },
      },
      required: ["target", "offer"],
      additionalProperties: false,
    },
  },
};

const search = {
  type: "function",
  function: {
    name: "searchJobs",
    description: "按本轮用户明确提出的岗位条件，准备一次公开招聘搜索。仅生成确认卡，不创建任务。",
    parameters: {
      type: "object",
      properties: {
        keyword: {
          type: "string",
          description: "本轮原文中连续的核心职位关键词，例如 Agent。不含城市、实习条件或个人信息。",
        },
        city: { type: "string", description: "本轮原文的城市，例如北京，无则为空字符串。" },
        internship: { type: "boolean", description: "仅当用户要求实习岗位时为 true。" },
      },
      required: ["keyword", "city", "internship"],
      additionalProperties: false,
    },
  },
};
