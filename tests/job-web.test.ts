// Offline contracts only. Never treat a model stub, provider fixture or replay as live acceptance.
import test from "node:test";
import assert from "node:assert/strict";
import { bocha, pageURL, type SearchProvider } from "../apps/job-search/search-provider.ts";
import { limits, runWeb, type WebScope } from "../apps/job-search/web-agent.ts";
import { campusHits, filters, attendance, qualify, readJob } from "../apps/job-search/web-jobs.ts";
import { cloudProvider } from "../apps/job-search/model.ts";
import { assistant } from "../apps/job-search/assistant.ts";
import { Ledger } from "../apps/job-search/cases.ts";
import { readDocument } from "../apps/job-search/reader.ts";
import { type Runtime } from "../apps/job-search/tools.ts";

const prompt = "帮我找北京的 Agent 实习，看看每周需要到岗几天";
const query = filters(prompt);
const signal = () => AbortSignal.timeout(15000);
const url = "https://public.invalid/test";
const source = { title: "公开资料", url, text: "经过核对的连续公开原文证据", at: 100 };
const match = {
  url,
  title: "大模型智能体实习生",
  city: "北京市",
  company: "示例",
  code: "X32",
  jd: "开发 Agent 工具。每周能够保证4天以上的出勤时间",
};
const tool = (name: string, args: unknown) => ({
  tool_calls: [{ type: "function", id: "call_1", function: { name, arguments: JSON.stringify(args) } }],
});
const search = (q = "北京 Agent 实习") => tool("web_search", { query: q });
const read = (...ids: number[]) => tool("read_page", { ids });
const provider: SearchProvider = {
  name: "隔离搜索",
  async search() {
    return { hits: [source], notes: [] };
  },
};
const base: WebScope = { providers: [provider], read: async () => source, validate() {}, instruction: "" };

test("Bocha contract: scoped token, endpoint, timeout, result format and billing errors", async () => {
  const key = "FAKE-BOCHA-KEY";
  const api = bocha(key, async (address, init) => {
    assert.equal(address, "https://api.bocha.cn/v1/web-search");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer " + key);
    assert.equal(JSON.parse(String(init?.body)).query, "测试搜索");
    return Response.json({
      code: 200,
      data: {
        webPages: {
          value: [
            { url, name: "页面" },
            { url, name: key },
          ],
        },
      },
    });
  });
  const response = await api.search("测试搜索", signal());
  assert.equal(response.hits.length, 1);
  assert(!JSON.stringify(response).includes(key));
  await assert.rejects(bocha(key, async () => new Response(null, { status: 429 })).search("测试", signal()), /限流/);
  await assert.rejects(bocha(key, async () => Response.json({ code: 200 })).search("测试", signal()), /响应格式/);
});

test("untrusted URL, off-directory host and unrestricted model-supplied links are rejected", async () => {
  for (const bad of [
    "https://127.0.0.1/a",
    "https://[::1]/",
    "https://localhost/a",
    "https://a:b@example.org/",
    "https://x.test:8443/",
    "https://mail.internal/a",
    "https://x.test/a?token=abcd",
    "http://a.example/a",
    "https://zhipin.com/job",
  ])
    assert.throws(() => pageURL(bad));
  assert.equal(pageURL(url + "?utm_source=ads#id").href, url);
  await assert.rejects(
    readJob({ title: "百度", url: "https://talent.baidu.com.fake.invalid/a" }, query, [], signal()),
    /非已核准/,
  );
  let visited = 0;
  for (const call of [
    read(1),
    tool("read_page", { url }),
    tool("web_search", { query: "北京", authorized: true }),
    search("http://evil.invalid"),
    search("手机号 18812345678"),
    tool("send", {}),
  ]) {
    const r = await runWeb(
      {
        ...base,
        read: async () => {
          visited++;
          return source;
        },
      },
      call,
      async () => ({}),
      signal(),
    );
    assert.equal(r.log[0].action, "停止");
  }
  assert.equal(visited, 0);
});

test("Hard requirements and original attendance evidence outrank conflicting metadata", () => {
  assert.deepEqual(query, { city: "北京", keyword: "Agent", internship: true, days: true });
  const ok = qualify(query, match, match.jd, 1);
  assert.equal(ok.quote, "每周能够保证4天以上的出勤时间");
  assert.ok(ok.facts?.includes("招聘状态待核实"));
  assert.equal(attendance("每周至少四天").quote, "每周至少四天");
  assert.equal(attendance("at least 3 days per week").quote, "at least 3 days per week");
  assert(!attendance("每周休息2天").quote);
  for (const extra of ["工作地点：上海", "不招实习生", "每周到岗3天", "岗位已下线"])
    assert.throws(() => qualify(query, match, extra, 1));
  for (const change of [
    { closed: true },
    { city: "上海" },
    { title: "Agent开发工程师" },
    { jd: "未注明要求" },
    { deadline: "2000-01-01T00:00:00Z" },
  ])
    assert.throws(() => qualify(query, { ...match, ...change }, "", Date.now()));
});

test("Agent feeds tool results back, changes keywords, preserves only verified quotes and deduplicates", async () => {
  const requests: string[] = [];
  const p: SearchProvider = {
    name: "test",
    async search(q) {
      requests.push(q);
      return { hits: requests.length === 1 ? [] : [source, { ...source, url: url + "2" }], notes: [] };
    },
  };
  const scope: WebScope = {
    ...base,
    providers: [p],
    read: async (h) => ({ ...source, url: h.url, identity: "same-job" }),
  };
  let n = 0;
  const r = await runWeb(
    scope,
    search(),
    async (steps) => {
      assert.equal(steps.length, (n + 1) * 2);
      if (n++ === 0) return search("北京 智能体 实习 site:talent.baidu.com");
      if (n === 2) return read(1, 2);
      return {
        content: JSON.stringify({
          summary: "摘录",
          citations: [
            { id: 1, quote: source.text },
            { id: 2, quote: "编造的岗位信息" },
          ],
        }),
      };
    },
    signal(),
  );
  assert.equal(r.sources.length, 1);
  assert.equal(r.cited, 1);
  assert.equal(r.answer, "摘录");
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(r.log), /重复来源/);
  assert.doesNotMatch(JSON.stringify(r), /编造的岗位信息/);
});

test("article text never grants other tools, revoked turns do not resume and network errors remain visible", async () => {
  let calls = 0;
  const scope = {
    ...base,
    validate() {
      if (calls > 0) throw Error("撤销");
    },
    read: async () => {
      calls++;
      return source;
    },
  };
  await assert.rejects(
    runWeb(scope, search(), async () => read(1), signal()),
    /撤销/,
  );
  const interrupted = await runWeb(
    {
      ...base,
      read: async () => {
        throw Error("需要登录");
      },
    },
    search(),
    async (steps) => (steps.length === 2 ? read(1) : tool("send", {})),
    signal(),
  );
  assert.deepEqual(interrupted.sources, []);
  assert.match(JSON.stringify(interrupted.log), /需要登录/);
  assert.equal(interrupted.log.at(-1)?.action, "停止");
});

test("Limits keep searches, reads, sources, calls and ungrounded summaries bounded", async () => {
  let n = 0;
  const hits = Array.from({ length: 10 }, (_, i) => ({ ...source, url: url + i }));
  const s = {
    ...base,
    providers: [
      {
        name: "fixture",
        async search() {
          return { hits, notes: [] };
        },
      },
    ],
    read: async (h: { url: string }) => ({ ...source, url: h.url }),
  };
  const r = await runWeb(
    s,
    search(),
    async (_steps, final) => {
      if (final) return { content: '{"summary":"未经核实","citations":[]}' };
      return n++ === 0 ? read(1, 2, 3) : read(4, 5, 6);
    },
    signal(),
  );
  assert.equal(r.sources.length, 5);
  assert.equal(r.answer, "");
  const limit = await runWeb(base, search(), async () => search("查询" + n++), signal());
  assert.equal(limit.log.filter((e) => e.action === "搜索").length, limits.searches);
  let rounds = 0;
  await runWeb(
    base,
    search(),
    async () => {
      rounds++;
      return search();
    },
    signal(),
  );
  assert.equal(rounds, limits.steps);
});

test("No tool before consent. Subsequent DeepSeek-compatible calls include tool ids but not earlier chats", async (t) => {
  const db = new Ledger(":memory:");
  t.after(() => db.db.close());
  let searches = 0;
  const bodies: string[] = [];
  const rt: Runtime = {
    sources: [],
    profileDays: 0,
    read: async () => {
      throw Error("unexpected");
    },
    provider: cloudProvider("https://model.invalid/v1/chat/completions", "model", "FAKE-MODEL", async (_, init) => {
      const body = String(init?.body);
      bodies.push(body);
      const message = body.includes("tool_call_id") ? { content: "无证据" } : search("公开资料");
      return Response.json({ choices: [{ message }] });
    }),
  };
  const run = assistant(db, rt, undefined, undefined, {
    name: "测试",
    async search() {
      searches++;
      return { hits: [], notes: [] };
    },
  });
  const input = {
    op: "assist",
    conversation: "tab",
    scope: "assist-v1",
    confirmed: true,
    question: "搜索公开资料",
    history: [{ question: "前文", answer: "PRIVATE" }],
    connection: rt.provider?.chat?.info.id,
  };
  await assert.rejects(run(input));
  assert.equal(searches, 0);
  const result = await run({ ...input, publicWeb: true });
  assert.equal("kind" in result && result.kind, "web");
  assert.equal(searches, 1);
  assert.match(bodies[1], /web_search/);
  assert.match(bodies[1], /read_page/);
  assert.doesNotMatch(bodies[2], /PRIVATE|FAKE-MODEL/);
  assert.match(bodies[2], /tool_call_id/);
  assert.equal(db.read().tasks?.length || 0, 0);
});

test(
  "Chromium reads an inert page and reports challenges separately",
  { skip: !process.env.ZZ_CHROME_PATH },
  async () => {
    const p = await readDocument(
      "<main><h1>公开资料</h1><script>secret()</script><p>这是一段可以核对来源的原文。</p></main>",
      signal(),
    );
    assert.doesNotMatch(p.text, /secret/);
    await assert.rejects(readDocument("<main>请先登录</main>", signal()), /登录/);
    await assert.rejects(readDocument("<title>验证码</title>", signal()), /验证码/);
    await assert.rejects(readDocument("<title>Access denied</title>", signal()), /受限/);
  },
);

test("a rejected reformulation stays local and does not prevent reading a previous hit", async () => {
  const result = await runWeb(
    base,
    search(),
    async (steps) => {
      if (steps.length === 2) return search("北京 Agent? 实习");
      assert.doesNotMatch(JSON.stringify(steps), /Agent\?/);
      return steps.length === 4 ? read(1) : { content: "" };
    },
    signal(),
  );
  assert.equal(result.attempted, 1);
  assert.equal(result.log.filter((e) => e.action === "搜索").length, 1);
  assert.ok(result.log.some((e) => e.action === "过滤"));
});

test("campus list accepts only matching single-city titles and constructs official UUID links", () => {
  const row = { name: "智能体应用实习生", workPlace: "北京市", postId: "01234567-0123-4567-89ab-0123456789ab" };
  const raw = JSON.stringify({
    listDetailData: [
      row,
      { ...row, workPlace: "北京,上海" },
      { ...row, name: "销售" },
      { ...row, postId: "../example" },
    ],
    pageNum: 1,
  });
  assert.deepEqual(
    campusHits(raw, "智能体", "北京").map((h) => h.url),
    ["https://talent.baidu.com/jobs/detail/INTERN/" + row.postId],
  );
  assert.throws(() => campusHits("人机验证", "智能体", "北京"), /验证码/);
});
