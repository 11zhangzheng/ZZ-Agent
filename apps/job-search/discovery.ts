// Search replies are untrusted leads. Construct links only from a configured board and a public posting ID.
import { check, str } from "./cases.ts";
import { download, publicURL, type Listing } from "./tools.ts";
import { sensitive } from "./model.ts";

export type Query = { keyword: string; city: string; internship: boolean };
export type Candidate = { company: string; code: string; title: string; city: string; url: string; employment: string };
export type Directory = { boards: string[]; read: typeof download };

export function directory(env = process.env): Directory | undefined {
  if (env.ZZ_SEARCH_DISABLED === "1") return;
  const boards = [
    ...new Set((env.ZZ_SEARCH_BOARDS ?? "BoschGroup,RenesasElectronics,Grab").split(",").map((x) => x.trim())),
  ];
  if (boards.length > 6 || boards.some((b) => !/^[a-zA-Z0-9_-]{1,64}$/.test(b))) return;
  return { boards, read: download };
}

const cities = new Map(
  Object.entries({
    北京: "Beijing",
    上海: "Shanghai",
    深圳: "Shenzhen",
    广州: "Guangzhou",
    杭州: "Hangzhou",
    南京: "Nanjing",
    苏州: "Suzhou",
    成都: "Chengdu",
    武汉: "Wuhan",
    西安: "Xi'an",
    天津: "Tianjin",
  }),
);
const intern = /实习|\bintern(?:ship)?s?\b/i;
const normalized = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export function searchQuery(input: Query, question: string) {
  const { keyword, city, internship } = input;
  const q = normalized(question);
  for (const value of [keyword, city]) {
    check(
      value.length <= 32 &&
        value === value.trim() &&
        /^[\p{L}\p{N} +#-]*$/u.test(value) &&
        !sensitive.test(value) &&
        q.includes(normalized(value)),
      "请用本轮提问中的城市、职位关键词搜索，不要包含链接或个人资料",
    );
  }
  check(/[\p{L}]/u.test(keyword) && (!internship || intern.test(question)), "请说明想找的岗位方向和实习要求");
  return { keyword, city: cities.get(city.replace(/市$/, "")) ?? city, internship };
}

export async function searchBoards(directory: Directory, query: Query, parent?: AbortSignal) {
  const signal = AbortSignal.any([AbortSignal.timeout(12000), ...(parent ? [parent] : [])]);
  const replies = await Promise.allSettled(
    directory.boards.map(async (board) => {
      const endpoint = new URL("https://api.smartrecruiters.com/v1/companies/" + board + "/postings");
      endpoint.searchParams.set("q", query.keyword);
      if (query.city) endpoint.searchParams.set("city", query.city);
      endpoint.searchParams.set("limit", "20");
      const data = JSON.parse(await directory.read(endpoint, signal));
      check(
        Array.isArray(data.content) && Number.isSafeInteger(data.totalFound) && data.totalFound >= data.content.length,
      );
      const rows: Candidate[] = [];
      for (const job of data.content.slice(0, 20)) {
        if (job.visibility !== "PUBLIC") continue;
        const code = str(job.id);
        check(job.company?.identifier === board && /^\d{5,24}$/.test(code));
        const url = publicURL("https://jobs.smartrecruiters.com/" + board + "/" + code).href;
        const company = str(job.company.name),
          title = str(job.name);
        check(company && title);
        rows.push({
          url,
          code,
          company,
          title,
          city: str(job.location?.city),
          employment: str(job.typeOfEmployment?.label),
        });
      }
      return { rows, limited: data.totalFound > rows.length };
    }),
  );
  const failed: string[] = [],
    byId = new Map<string, Candidate>();
  let limited = false;
  for (const [i, result] of replies.entries()) {
    if (result.status === "rejected") {
      failed.push(directory.boards[i]);
      continue;
    }
    limited ||= result.value.limited;
    for (const row of result.value.rows) byId.set(JSON.stringify([normalized(row.company), row.code]), row);
  }
  const rank = (row: Candidate) =>
    Number(normalized(row.title).includes(normalized(query.keyword))) +
    (query.internship && intern.test(row.title + " " + row.employment) ? 2 : 0);
  const candidates = [...byId.values()].sort((a, b) => rank(b) - rank(a)).slice(0, 5);
  return { candidates, failed, limited: limited || byId.size > candidates.length };
}

export function review(query: Query, candidate: Candidate, row: Listing, at: number) {
  check(
    row.url === candidate.url &&
      row.code === candidate.code &&
      normalized(row.company) === normalized(candidate.company),
    "详情与列表身份不一致",
  );
  const ended = row.closed || (row.deadline && Date.parse(row.deadline) <= at);
  const city = row.city || "待核实",
    employment = row.employment || "";
  const conflict =
    row.conflict ||
    (candidate.city && normalized(candidate.city) !== normalized(city) ? candidate.city + " / " + city : "");
  const excerpt = row.jd
    .split(/[。；\n]+/)
    .map((s) => s.trim())
    .filter((s) => s && !sensitive.test(s));
  const term = normalized(query.keyword);
  const contains = (s: string) => {
    const value = normalized(s);
    if (!/^[a-z0-9]{1,3}$/.test(term)) return value.includes(term);
    return value.split(/[^a-z0-9]+/).includes(term);
  };
  const line = excerpt.find(contains);
  const schedule = excerpt.find((s) =>
    /每周.{0,12}[1-7一二三四五六七].{0,5}天|[1-7]\s*days?\s*(?:a|per|\/)\s*week/i.test(s),
  );
  function quote(value: string, key: string) {
    if (value.length <= 115) return value;
    const start = Math.max(0, value.toLowerCase().indexOf(key.toLowerCase()) - 40);
    return (start ? "…" : "") + value.slice(start, start + 115) + (start + 115 < value.length ? "…" : "");
  }
  const issues: string[] = [];
  if (conflict) issues.push("地点信息冲突");
  else if (query.city && !normalized(city).includes(normalized(query.city))) issues.push("地点未匹配");
  if (!contains(row.title) && !line) issues.push("未核实关键词");
  const isIntern = intern.test(row.title + " " + employment);
  if (query.internship && !isIntern) issues.push("未核实为实习");
  const notice = row.notice || "";
  const accepting = /^(?:accepting applications|applications open|正在招聘|招聘中)$/i.test(notice);
  return {
    url: row.url,
    company: row.company,
    title: row.title,
    code: row.code,
    city,
    conflict,
    employment,
    internship: isIntern,
    at,
    notice,
    status: ended ? "已结束" : accepting ? "在招" : "状态待核实",
    deadline: row.deadline,
    excerpt: quote(line || excerpt[0] || "", query.keyword),
    schedule: schedule && quote(schedule, schedule.includes("每周") ? "每周" : "day"),
    issues,
    canReview: !ended && !conflict && !!row.jd,
  };
}
