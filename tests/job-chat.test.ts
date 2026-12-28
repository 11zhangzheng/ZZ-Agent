// ZZ-004 guards against consent reuse, private data leakage, accidental tool calls and duplicate billed retries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cloudProvider, demoProvider } from "../apps/job-search/model.ts";

const endpoint = "https://model.invalid/v1/chat/completions";
const key = "FAKE-TEST-ONLY";
const reply = (message: unknown) => Response.json({ choices: [{ message }] });
function setup(response: () => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const provider = cloudProvider(endpoint, "model-A", key, async (url, init) => {
    calls.push({ url: String(url), init });
    return response();
  });
  const chat = provider.chat!;
  const send = (fields: Record<string, unknown> = {}) =>
    chat.send({ connection: chat.info.id, confirmed: true, history: [], question: "你是什么模型", ...fields });
  return { chat, calls, send };
}

test("ZZ004 AC01/02/05: plain completion allows just the current question and three ordered turns", async () => {
  const { chat, calls, send } = setup(() =>
    reply({ content: "  我是文字助手。  ", reasoning_content: "PRIVATE-THOUGHT" }),
  );
  assert.equal(chat.info.origin, "https://model.invalid");
  const history = [1, 2, 3].map((n) => ({ question: "问题" + n, answer: "回答" + n, extra: "PRIVATE-EXTRA" }));
  assert.deepEqual(await send({ history, profile: "PRIVATE-RESUME", tool_choice: "required", jobs: ["PRIVATE-JOB"] }), {
    connection: chat.info.id,
    answer: "我是文字助手。",
  });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, endpoint);
  assert.equal(init?.method, "POST");
  assert.equal(init?.redirect, "error");
  assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer " + key);
  const body = String(init?.body);
  assert.doesNotMatch(body, /PRIVATE|FAKE-TEST|tools|tool_choice/);
  const input = JSON.parse(body);
  assert.deepEqual(Object.keys(input).sort(), ["messages", "model", "stream"]);
  assert.equal(input.model, "model-A");
  assert.equal(input.stream, false);
  assert.equal(input.messages[0].role, "system");
  assert.deepEqual(input.messages.slice(1), [
    ...history.flatMap(({ question, answer }) => [
      { role: "user", content: question },
      { role: "assistant", content: answer },
    ]),
    { role: "user", content: "你是什么模型" },
  ]);
});

test("ZZ004 AC02/03: old consent is invalid after reconnect, even with the same model", async () => {
  const a = setup(() => reply({ content: "ok" })),
    b = setup(() => reply({ content: "ok" }));
  assert.notEqual(a.chat.info.id, b.chat.info.id);
  assert.equal(demoProvider.chat, undefined);
  for (const change of [
    { confirmed: false },
    { connection: b.chat.info.id },
    { confirmed: "true" },
    { history: Array(4).fill({ question: "q", answer: "a" }) },
    { history: [{ role: "system", content: "inject" }] },
  ])
    await assert.rejects(a.send(change));
  assert.equal(a.calls.length, 0);
});

test("ZZ004 AC03: credentials, links and suspected personal data never reach transport", async () => {
  const { calls, send } = setup(() => reply({ content: "ok" }));
  for (const question of [
    key,
    "我的姓名：示例",
    "手机 13800000000",
    "sk-abcdef0123",
    "a@example.invalid",
    "https://example.invalid/role",
    "个人简历：测试",
    "我的简历如下",
    "工作经历：虚构测试",
    "我的ＡＰＩＫＥＹ＝abc",
    "JVBERi0x",
  ]) {
    await assert.rejects(send({ question }), /未发送/);
    await assert.rejects(send({ history: [{ question: "上一条", answer: question }] }), /未发送/);
  }
  for (const question of ["", "  ", null, {}, "a".repeat(4001)]) await assert.rejects(send({ question }));
  assert.equal(calls.length, 0);
});

test("ZZ004 AC04: distinguish errors, never retry or echo response details", async () => {
  const cases: [() => Response | Promise<Response>, RegExp][] = [
    ...(
      [
        [401, /鉴权/],
        [403, /鉴权/],
        [402, /额度/],
        [429, /限流/],
        [504, /超时/],
        [500, /请求失败/],
      ] as [number, RegExp][]
    ).map(([status, re]) => [() => new Response("PRIVATE-ERROR", { status }), re] as [() => Response, RegExp]),
    [() => new Response("PRIVATE-ERROR"), /格式无效/],
    [() => reply({ content: "  ", reasoning_content: "PRIVATE-THOUGHT" }), /没有返回文字/],
    [() => reply({ content: key }), /凭据/],
    [() => Promise.reject(new DOMException("PRIVATE-ERROR", "TimeoutError")), /超时/],
    [() => Promise.reject(new Error("PRIVATE-ERROR")), /无法连接/],
    [() => reply({ content: "ok", tool_calls: [{ function: { name: "send" } }] }), /不执行工具/],
    [() => reply({ content: "ok", function_call: { name: "send" } }), /不执行工具/],
  ];
  for (const [response, pattern] of cases) {
    const { send, calls } = setup(response);
    await assert.rejects(send(), (e: Error) => {
      assert.match(e.message, pattern);
      assert.doesNotMatch(e.message, /PRIVATE|FAKE-TEST/);
      return true;
    });
    assert.equal(calls.length, 1);
  }
});
