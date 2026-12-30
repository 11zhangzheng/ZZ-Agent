// SmartRecruiters exposes JobPosting microdata instead of a JSON-LD feed.
// Chromium receives an inert snapshot only. It never visits the remote URL or uses the user's profile.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { check, post, str } from "./cases.ts";

export function postingId(url: URL) {
  if (url.origin !== "https://jobs.smartrecruiters.com") return;
  const path = /^\/([A-Za-z0-9_-]+)\/(\d+)(?:-[^/]*)?$/.exec(url.pathname);
  if (path) return { board: path[1], code: path[2] };
}

const extract = `
const doc = new DOMParser().parseFromString(document.querySelector("textarea").value, "text/html");
const jobs = doc.querySelectorAll('main[itemtype$="/JobPosting"]');
if (jobs.length === 1 && !doc.querySelector('input[type=password], [data-sitekey], #captcha')) {
  const job = jobs[0];
  job.querySelectorAll("script,style,template,noscript,iframe,svg,[hidden]").forEach(n => n.remove());
  job.querySelectorAll("p,li,br,h2,h3").forEach(n => n.after("\\n"));
  function field(selector) {
    const n = job.querySelector(selector);
    return (n?.getAttribute("content") || n?.textContent || "").trim();
  }
  const description = [field('[itemprop=responsibilities]'), field('[itemprop=qualifications]'), field('#st-additionalInformation')].filter(Boolean).join("\\n");
  const output = {
    canonical: doc.querySelector('link[rel=canonical]')?.getAttribute("href"),
    title: field("[itemprop=title]"),
    company: field("[itemprop=hiringOrganization] [itemprop=name]"),
    city: field("[itemprop=addressLocality]"),
    address: job.querySelector("spl-job-location")?.getAttribute("formattedaddress"),
    employment: field("[itemprop=employmentType]"),
    deadline: field("[itemprop=validThrough]"),
    jd: description || field("[itemprop=description]"),
    notice: field('[data-test=empty-state] h2'),
    apply: doc.querySelector('#st-apply:not([disabled])[data-sr-track=apply]')?.textContent
  };
  document.body.textContent = encodeURIComponent(JSON.stringify(output));
} else document.body.textContent = "";
`;

const pageScript = String.raw`
const doc = new DOMParser().parseFromString(document.querySelector("textarea").value, "text/html");
const title = doc.title.trim().slice(0,240);
const password = !!doc.querySelector("input[type=password]");
const captcha = !!doc.querySelector("#captcha,[data-sitekey]");
doc.querySelectorAll("script,style,template,noscript,iframe,svg,[hidden],nav,footer").forEach(n=>n.remove());
const primary=doc.querySelector("main,article,[class*=detail-content__]") || doc.body;
const heading=primary.querySelector("h1,[class*=detail-title__]")?.textContent.trim().slice(0,240);
const fields=Array.from(primary.querySelectorAll('[class*=post-subtitle-item__]'), n=>n.textContent.trim()).slice(0,12);
primary.querySelectorAll("p,li,br,h1,h2,h3,section,div,td,button").forEach(n=>n.after("\n"));
const text=primary.textContent.replace(/[ \t]+/g," ").replace(/\n\s*/g,"\n").trim().slice(0,36000);
document.body.textContent=encodeURIComponent(JSON.stringify({title,heading,fields,text,password,captcha}));
`;
export async function readDocument(html: string, signal: AbortSignal) {
  const doc = await parseSnapshot(html, signal, pageScript);
  check(
    !doc.captcha &&
      !/验证码|人机验证|verify you are human|captcha challenge/i.test(doc.title + " " + doc.text.slice(0, 180)),
    "遇到验证码",
  );
  check(
    !doc.password &&
      !/^(请先登录|登录后查看|sign in to continue|login required)/i.test(doc.text) &&
      !/^(登录|sign in|log in)(\s*[-|]|$)/i.test(doc.title),
    "需要登录",
  );
  check(
    !/access denied|访问受限|拒绝访问|请求过于频繁|禁止访问|403 forbidden/i.test(
      doc.title + " " + doc.text.slice(0, 160),
    ),
    "访问受限",
  );
  check(doc.text.length >= 12, "正文不足或需要页面脚本");
  return doc as { title: string; heading?: string; fields: string[]; text: string };
}

async function parseSnapshot(html: string, signal: AbortSignal, script: string) {
  check(html.length <= 2_000_000);
  const chrome = [
    process.env.ZZ_CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ].find((file) => file && existsSync(file));
  check(chrome, "未找到本机 Chrome，请设置 ZZ_CHROME_PATH 后重试");
  const dir = await mkdtemp(join(tmpdir(), "xiaonuo-reader-"));
  try {
    // Encode all untrusted HTML as textarea text, never as executable markup or JavaScript.
    const file = join(dir, "read.html");
    await writeFile(
      file,
      `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-reader'; base-uri 'none'; form-action 'none'"><body><textarea>${html.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</textarea><script nonce="reader">${script}</script>`,
      { mode: 0o600 },
    );
    const { stdout } = await promisify(execFile)(
      chrome,
      [
        "--headless",
        "--disable-gpu",
        "--disable-component-update",
        "--no-proxy-server",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-sync",
        "--no-first-run",
        "--no-default-browser-check",
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--user-data-dir=" + join(dir, "profile"),
        "--dump-dom",
        pathToFileURL(file).href,
      ],
      {
        signal,
        timeout: 9000,
        maxBuffer: 500_000,
        env: {
          HOME: process.env.HOME,
          PATH: process.env.PATH,
          TMPDIR: process.env.TMPDIR,
          USER: process.env.USER,
          LANG: process.env.LANG,
          LOGNAME: process.env.LOGNAME,
          SystemRoot: process.env.SystemRoot,
        },
      },
    );
    const data = JSON.parse(decodeURIComponent(stdout.match(/<body>([^<]+)<\/body>/)?.[1] || ""));
    return data;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function readPosting(url: URL, html: string, signal: AbortSignal) {
  const expected = postingId(url);
  check(expected);
  const data = await parseSnapshot(html, signal, extract);
  const identity = postingId(new URL(data.canonical));
  check(identity?.board === expected.board && identity.code === expected.code, "详情页与搜索岗位编号不一致");
  const notice = str(data.notice);
  const closed =
    /^(?:this job (?:has expired|is (?:no longer available|closed))|(?:本|该)?职位已(?:过期|结束|关闭))[.!。！]?$/i.test(
      notice,
    );
  check(!notice || closed);
  const city = str(data.city);
  const address = str(data.address);
  const conflict = !!city && !!address && !address.toLowerCase().includes(city.toLowerCase());
  const row = post({
    company: data.company,
    title: data.title,
    city: conflict ? "待核实" : city || address,
    code: identity.code,
    url: url.href,
    deadline: data.deadline,
    jd: str(data.jd, 16000) || (closed ? notice : ""),
  });
  return {
    ...row,
    closed,
    conflict: conflict ? address + " / " + city : "",
    employment: str(data.employment),
    notice: notice || str(data.apply),
  };
}
