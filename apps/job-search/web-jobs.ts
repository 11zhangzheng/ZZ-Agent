// Job-specific proof rules sit outside the tool loop. A keyword hit is never proof of a vacancy.
import { check } from "./cases.ts";
import { type Directory, searchBoards } from "./discovery.ts";
import { pageURL, type Hit, type SearchProvider } from "./search-provider.ts";
import { readDocument, postingId, readPosting } from "./reader.ts";
import { download, type Listing } from "./tools.ts";
import { type WebScope, type Page, readPublic } from "./web-agent.ts";
import { readFeed } from "./sources.ts";

const cities = new Map(
  Object.entries({
    北京: "Beijing",
    上海: "Shanghai",
    深圳: "Shenzhen",
    杭州: "Hangzhou",
    广州: "Guangzhou",
    苏州: "Suzhou",
    南京: "Nanjing",
    武汉: "Wuhan",
    西安: "Xi'an",
    成都: "Chengdu",
    天津: "Tianjin",
    重庆: "Chongqing",
    长沙: "Changsha",
    合肥: "Hefei",
    东莞: "Dongguan",
    济南: "Jinan",
    厦门: "Xiamen",
  }),
);
const employers = new Map(
  Object.entries({
    "talent.baidu.com": "百度",
    "jobs.bytedance.com": "字节跳动",
    "job.xiaohongshu.com": "小红书",
    "join.qq.com": "腾讯",
    "careers.tencent.com": "腾讯",
    "jobs.apple.com": "Apple",
    "talent.alibaba.com": "阿里巴巴",
    "campus.meituan.com": "美团",
    "zhaopin.jd.com": "京东",
    "career.huawei.com": "华为",
    "jobs.didiglobal.com": "滴滴",
    "hr.xiaomi.com": "小米",
    "career.kuaishou.cn": "快手",
    "careers.microsoft.com": "Microsoft",
  }),
);
const internship = /实习|\bintern(?:ship)?s?\b/i;
const agent = /\bagent(?:ic|s)?\b|智能体/i;
const has = (text: string, value: string) => text.toLowerCase().includes(value.toLowerCase());
export function locations(text: string) {
  return [...cities].filter(([cn, en]) => text.includes(cn) || has(text, en)).map(([cn]) => cn);
}
export function filters(question: string) {
  const city = locations(question)[0] || "";
  const keyword = agent.test(question)
    ? "Agent"
    : question.match(
        /大模型|算法|机器学习|后端|前端|产品经理|数据分析|人工智能|软件工程|\b(?:Java|Python|AI|LLM)\b/i,
      )?.[0] || "";
  return {
    city,
    keyword,
    internship: internship.test(question),
    days: /每周|到岗|出勤|几天|days? per week/i.test(question),
  };
}
type Criteria = ReturnType<typeof filters>;
const digits = (s: string) =>
  s.normalize("NFKC").replace(/[一二三四五六七]/g, (c) => String("一二三四五六七".indexOf(c) + 1));
export function attendance(text: string) {
  const found: string[] = [],
    values = new Set<string>();
  for (const line of text.split(/[。；;！\n]+/)) {
    const s = digits(line);
    const re =
      /(?:每(?:周|星期)|一周|周出勤)[^。；;\n\d]{0,18}([1-7])(?:\s*[-~～至到]\s*([1-7]))?\s*(?:个工作日|天|日)|\b([1-7])(?:\s*[-–]\s*([1-7]))?\s*days?\s*(?:a|per|\/)\s*week\b/gi;
    for (const m of s.matchAll(re)) {
      const around = s.slice(Math.max(0, m.index - 14), m.index + m[0].length + 14);
      if (/双休|休息|年假|远程办公|居家办公|带薪假|days? off/i.test(around)) continue;
      const n = m[1] || m[3],
        hi = m[2] || m[4];
      if (hi && Number(hi) < Number(n)) continue;
      values.add(n + (hi ? "–" + hi : ""));
      found.push(line.trim());
    }
  }
  return { quote: found[0], conflict: values.size > 1 };
}

export function duration(text: string) {
  const spans = new Map<string, string>();
  for (const line of text.split(/[。；;！\n]+/)) {
    if (!/实习|持续|连续|internship|commitment|duration/i.test(line)) continue;
    for (const m of line.matchAll(
      /(?:至少|最少|不少于|不低于|持续|连续|at least |minimum )?([一二三四五六七八九十两]|\d{1,2})(?:\s*[-~～至到–]\s*(?:\d{1,2}|[一二三四五六七八九十两]))?\s*(?:个月|周以上|months?\b|weeks?\b)(?:以上|及以上|起)?/gi,
    )) {
      const key = digits(m[0]).replace(/[^0-9]/g, "") + (/周|week/i.test(m[0]) ? "周" : "月");
      spans.set(key, m[0]);
    }
  }
  check(spans.size <= 1, "实习周期冲突，待核实");
  return [...spans.values()][0] || "待核实";
}

export function qualify(criteria: Criteria, row: Listing, text: string, at: number): Page {
  const full = row.jd + "\n" + text;
  const title = row.title.trim(),
    identity = row.company.toLowerCase().replace(/\s/g, "") + "/" + row.code.toLowerCase();
  check(row.code && title && row.company, "岗位身份待核实");
  check(
    !row.closed &&
      !(row.deadline && Date.parse(row.deadline) <= at) &&
      !/已下线|停止招聘|职位已关闭|已停止申请|停止投递|岗位已失效|已截止|已过期|job has expired|no longer accepting/i.test(
        full + " " + (row.notice || ""),
      ),
    "已结束或截止",
  );
  const known = locations(row.city || "");
  const stated = locations(
    full
      .split(/[。；\n]/)
      .filter((s) => /工作地|办公地|实习地|工作城市|工作位置|based in|location|工作地址|工作地点|坐标/i.test(s))
      .join(" "),
  );
  const places = new Set([...known, ...stated, ...locations(title)]);
  check(
    !row.conflict &&
      places.size <= 1 &&
      !(row.city && known.length === 0 && places.size > 0) &&
      !(known.length && stated.some((city) => !known.includes(city))),
    "地点冲突，待核实",
  );
  check(!criteria.city || places.has(criteria.city), "城市不匹配或缺失");
  const isIntern = internship.test(title + " " + (row.employment || ""));
  check(!(isIntern && /正式|社招|permanent|regular employee/i.test(row.employment || "")), "岗位性质冲突，待核实");
  check(
    !(
      isIntern &&
      /非实习|不招实习|正式员工岗位|社会招聘|正职岗位|permanent position/i.test(full + " " + (row.employment || ""))
    ),
    "岗位性质冲突，待核实",
  );
  check(!criteria.internship || isIntern, "未证实为实习");
  const keyword = criteria.keyword;
  const relevant = (s: string) =>
    keyword === "Agent"
      ? agent.test(s) && !/客服坐席|travel agent|insurance agent|sales agent/i.test(s)
      : has(s, keyword);
  const subject = full.split(/[。；\n]+/).find((s) => s.length > 5 && relevant(s));
  check(keyword && (relevant(title) || subject), "岗位方向未核实");
  const days = attendance(full);
  check(!days.conflict, "到岗要求冲突，待核实");
  check(!criteria.days || days.quote, "未明确每周到岗要求");
  const quote = days.quote || subject || title;
  check(
    quote.length <= 350 && !/https?:|@|(?:\d[ -]*){7}|微信|联系方式|手机号|密码|密钥|api[_ -]?key/i.test(quote),
    "原文过长或包含联系方式，待核实",
  );
  const location = [...places][0] || row.city || "地点待核实";
  const status = /^(?:招聘中|正在招聘|accepting applications)$/i.test(row.notice || "") ? "在招" : "招聘状态待核实";
  return {
    identity,
    url: row.url,
    title: row.company + " · " + title,
    at,
    quote: quote.slice(0, 350),
    facts: [
      location,
      isIntern ? "实习" : row.employment || "性质待核实",
      "实习周期 " + duration(full),
      ...(!days.quote ? ["到岗天数待核实"] : []),
      status,
    ],
    text: [title, location, quote, subject || ""].join("\n"),
  };
}

// Read only the public list's serialized array. Never execute embedded scripts or trust list URLs.
export function campusHits(raw: string, keyword: string, city: string) {
  const data = raw.split('"listDetailData":', 2)[1]?.split(',"pageNum"', 1)[0];
  check(
    data,
    /验证码|人机验证/.test(raw)
      ? "遇到验证码"
      : /<input[^>]+type=["']password/i.test(raw)
        ? "需要登录"
        : "无法读取校招列表",
  );
  const rows = JSON.parse(data);
  check(Array.isArray(rows), "无法读取校招列表");
  const hits = [];
  for (const row of rows.slice(0, 10)) {
    if (
      typeof row?.name !== "string" ||
      !has(row.name, keyword) ||
      typeof row.postId !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.postId) ||
      typeof row.workPlace !== "string" ||
      (city && locations(row.workPlace).join() !== city)
    )
      continue;
    hits.push({
      title: row.name,
      city: row.workPlace,
      company: "百度",
      url: "https://talent.baidu.com/jobs/detail/INTERN/" + row.postId,
    });
  }
  return hits;
}

function campus(criteria: Criteria): SearchProvider {
  const keyword = criteria.keyword === "Agent" ? "智能体" : criteria.keyword;
  let searched = false;
  return {
    name: "百度校园招聘",
    async search(_, signal) {
      if (searched) return { hits: [], notes: ["本轮已查，未重复请求"] };
      searched = true;
      const url = new URL("https://talent.baidu.com/jobs/list?recruitType=INTERN");
      url.searchParams.set("search", keyword);
      const raw = await download(url, signal);
      return { hits: campusHits(raw, keyword, criteria.city), notes: ["实习目录 · " + keyword + " · 仅首批岗位"] };
    },
  };
}

export function smartRecruiters(dir: Directory, criteria: Criteria): SearchProvider {
  return {
    name: "SmartRecruiters",
    async search(query, signal) {
      const keyword = criteria.keyword === "Agent" && query.includes("智能体") ? "智能体" : criteria.keyword;
      const result = await searchBoards(
        dir,
        { ...criteria, city: cities.get(criteria.city) || criteria.city, keyword: keyword || query },
        signal,
      );
      return {
        hits: result.candidates,
        notes: [
          ...dir.boards.map((board) => board + (result.failed.includes(board) ? " 读取失败" : " 已查询")),
          ...(result.limited ? ["仅首批岗位"] : []),
        ],
      };
    },
  };
}

export async function readJob(hit: Hit, criteria: Criteria, boards: string[], signal: AbortSignal) {
  const url = pageURL(hit.url),
    posting = postingId(url);
  let name = employers.get(url.hostname);
  const domain = /^(?:jobs|careers?|talent|recruit|join|campus)\.([a-z0-9-]+\.(?:com|cn|com\.cn|ai|io))$/.exec(
    url.hostname,
  )?.[1];
  check(name || (domain && !posting) || (posting && boards.includes(posting.board)), "非已核准的企业招聘官网，待核实");
  const raw = await download(url, signal);
  if (posting) {
    if (/<title[^>]*>[^<]*(captcha|验证码|人机验证)/i.test(raw)) throw Error("遇到验证码");
    if (/<input[^>]+type=["']password/i.test(raw)) throw Error("需要登录");
    const row = await readPosting(url, raw, signal);
    check(!row.closed, "已结束或截止");
    if ("company" in hit) check(hit.company === row.company, "企业身份冲突，待核实");
    if ("employment" in hit && typeof hit.employment === "string" && hit.employment && row.employment)
      check(internship.test(hit.employment) === internship.test(row.employment), "实习性质冲突，待核实");
    if ("city" in hit && hit.city && row.city) check(hit.city === row.city, "列表与详情地点冲突，待核实");
    return qualify(criteria, row, row.jd, Date.now());
  }
  const doc = await readDocument(raw, signal);
  if (url.hostname === "talent.baidu.com") {
    const path = /^\/jobs\/detail\/(\w+)\/([\da-f-]{36})\/?$/i.exec(url.pathname);
    check(
      path &&
        doc.heading &&
        doc.fields.length &&
        raw.includes('"postId":"' + path[2] + '"') &&
        /工作职责|职责要求/.test(doc.text),
      "无法核实百度单岗身份",
    );
    const code = doc.heading.match(/\bJ\d+\b/)?.[0] || path[2];
    const statedCity = doc.fields.find((value) => locations(value).length);
    check(statedCity, "官网岗位地点待核实");
    if ("company" in hit) {
      check(hit.title === doc.heading && "city" in hit && hit.city === statedCity, "列表与详情冲突，待核实");
    }
    const row = {
      url: url.href,
      company: name!,
      title: doc.heading,
      code,
      city: statedCity,
      employment: path[1] + " " + doc.fields.join(" "),
      jd: doc.text,
      closed: /"isValid":false/.test(raw),
    };
    return qualify(criteria, row, doc.text, Date.now());
  }
  if (!name) {
    // For previously unknown boards require the employer's own domain, not an aggregator's claim.
    for (const script of raw.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      const job = JSON.parse(script[1]);
      if (job["@type"] !== "JobPosting") continue;
      const org = job.hiringOrganization;
      const site = pageURL(org?.sameAs || org?.url);
      check(site.hostname === domain || site.hostname === "www." + domain, "招聘主体与官网域名不一致");
      check(
        job.url && pageURL(job.url).href === url.href && typeof org.name === "string" && doc.text.includes(org.name),
        "招聘主体或链接待核实",
      );
      name = org.name;
    }
    check(name, "未验证招聘官网归属");
  }
  const rows = await readFeed({ name: "招聘官网", url: url.href }, async () => new Response(raw));
  check(rows.length === 1 && rows[0].code && doc.text.includes(rows[0].title), "缺少可核实的单岗原文");
  const job = rows[0];
  check(has(job.company, name!) || has(name!, job.company), "招聘主体与官网不一致");
  check(pageURL(new URL(job.url, url).href).href === url.href, "岗位链接不一致");
  return qualify(criteria, { ...job, company: name!, url: url.href }, doc.text, Date.now());
}

export function webScope(
  question: string,
  provider: SearchProvider | undefined,
  dir: Directory | undefined,
  validate: () => void,
  direct?: string,
): WebScope | undefined {
  const providers = provider ? [provider] : [];
  const jobs =
    /实习|求职|岗位|招聘|找工作|internship|job openings/i.test(question) &&
    /找|寻|搜|查|哪些|看看|推荐|招聘信息|find|search/i.test(question);
  if (direct)
    return {
      providers: [],
      direct,
      read: readPublic,
      validate,
      instruction: "用户授权的公开链接编号为 1。普通网页选 read_page，核查单个岗位或跟进用 lookupJob。",
    };
  if (jobs) {
    const c = filters(question);
    if (provider) {
      let round = 0;
      const sites = [...employers.keys()].slice(0, 8);
      providers[0] = {
        name: provider.name,
        async search(query, signal) {
          const targeted = ++round === 2;
          const response = await provider.search(query, signal, targeted ? sites : undefined);
          if (targeted) response.notes.push("官网专项 " + sites.join("、"));
          return response;
        },
      };
    }
    if (provider?.name === "百度千帆" && c.internship && c.keyword) providers.push(campus(c));
    if (dir) providers.push(smartRecruiters(dir, c));
    if (!providers.length) return;
    return {
      providers,
      validate,
      evidenceOnly: true,
      instruction:
        "找新岗位必须选 web_search。保留城市、岗位方向和实习条件。优先找企业招聘官网单岗详情。使用简短关键词，仅文字和空格，不写网址。优先用 read_page 批量核实校招实习目录和企业官网单岗编号。不要选微信、媒体及第三方招聘平台。第二次搜索会定向检索官网，可用简短的方向词和实习，不得自行添加具体天数。最多3次搜索，找不到就如实结束。要求每天搜索时也先执行本次搜索，后续由本机单独请求确认。核实到岗要求，不能代投或自行创建定时搜索。",
      acceptQuery: (q) => !c.keyword || (c.keyword === "Agent" ? agent.test(q) : has(q, c.keyword)),
      read: (hit, signal) => readJob(hit, c, dir?.boards || [], signal),
    };
  }
  if (provider)
    return {
      providers,
      validate,
      read: readPublic,
      instruction: "只有用户要求搜索或需要实时核实的公开信息才使用搜索工具。",
    };
}
