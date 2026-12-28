import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, str, digest } from "./cases.ts";
import { readFeed } from "./sources.ts";
import { linkText } from "./today.ts";
import { endpointURL, credential, cloudProvider, demoProvider, sensitive, type ModelProvider } from "./model.ts";

export type PublicSource = { url: string; company: string; code: string; passages: string[] };
export type Evidence = {
  id: "E1" | "E2";
  text: string;
  title: string;
  company: string;
  at: number;
  city: string;
  days: number;
  deadline: number;
  closed: boolean;
  source: string;
};
export type Runtime = {
  provider?: ModelProvider;
  sources: PublicSource[];
  currentSources?: () => PublicSource[];
  read: (source: PublicSource, signal: AbortSignal) => Promise<string>;
  profileDays: number;
  disabled?: boolean;
};
export const demoURL = "https://example.invalid/zz-loop/R17";
const sample = "北京研发工具实习生，维护大模型多步任务的工具编排、失败恢复与轨迹回放。";
export function rehearsal(scenario: "complete" | "alternate" | "unknown" | "conflict" = "alternate"): Runtime {
  const requirement = "每周至少 4 天。";
  const sources = [
    sample + (scenario === "complete" ? requirement : ""),
    sample + (scenario === "unknown" ? "" : requirement),
  ].map((text, i) => ({
    url: i ? demoURL + "-campus" : demoURL,
    company: "模拟企业",
    code: "R17",
    passages: [scenario === "conflict" ? text.replace("北京", "上海") : text],
  }));
  return {
    provider: demoProvider,
    profileDays: 0,
    sources,
    async read(source) {
      return JSON.stringify({
        complete: true,
        jobs: [
          {
            title: "研发工具实习生",
            city: scenario === "conflict" ? "上海" : "北京",
            url: source.url,
            company: source.company,
            code: source.code,
            jd: source.passages.join(" "),
            days: source.passages[0].includes(requirement) ? 4 : 0,
          },
        ],
      });
    },
  };
}
export function publicURL(input: string) {
  const url = new URL(linkText(input));
  check(
    url.href === input &&
      !url.port &&
      !url.hash &&
      !isIP(url.hostname) &&
      !/(^|\.)(localhost|local|internal|zhipin\.com)\.?$/i.test(url.hostname),
  );
  return url;
}
export function approvedSource(x: PublicSource) {
  const url = publicURL(x.url);
  check(
    str(x.company) &&
      typeof x.code === "string" &&
      x.code.length <= 300 &&
      Array.isArray(x.passages) &&
      x.passages.length > 0 &&
      x.passages.length <= 10,
  );
  check(x.passages.every((p) => str(p, 1600).length >= 4 && !sensitive.test(p)) && x.passages.join(" ").length <= 3800);
  return { url: url.href, company: x.company, code: x.code, passages: x.passages };
}
export function externalIPv4(ip: string) {
  if (isIP(ip) !== 4) return false;
  const [a, b, c] = ip.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
// Resolve once, connect to the checked address with the original TLS hostname. No redirects or account cookies.
async function download(url: URL, signal: AbortSignal) {
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  check(addresses.length && addresses.every((a) => externalIPv4(a.address)));
  signal.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const req = get(
      url,
      { signal, agent: false, family: 4, lookup: (_name, _opts, cb) => cb(null, addresses[0].address, 4) },
      (res) => {
        const type = res.headers["content-type"] ?? "";
        if (res.statusCode !== 200 || !/^(application\/(ld\+)?json|text\/html)(;|$)/i.test(type)) {
          res.destroy();
          reject(Error("读取失败"));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (part: Buffer) => {
          size += part.length;
          if (size > 2_000_000) res.destroy(Error("页面过大"));
          else chunks.push(part);
        });
        res.on("error", reject);
        res.on("end", () =>
          res.complete ? resolve(Buffer.concat(chunks).toString("utf8")) : reject(Error("读取中断")),
        );
      },
    );
    req.on("error", reject);
  });
}
export async function inspectListing(text: unknown) {
  const url = publicURL(linkText(text));
  const raw = await download(url, AbortSignal.timeout(15000));
  const rows = await readFeed({ name: "公开岗位", url: url.href }, async () => new Response(raw));
  check(rows.length === 1, "请选择单个岗位的详情页");
  const { company, code, title, jd } = rows[0];
  check(typeof jd === "string" && jd.length > 0);
  return { company, code, title, jd, url: url.href };
}
export function runtime(dir: string, demo: boolean): Runtime {
  if (demo) return rehearsal();
  const env = process.env;
  const empty: Runtime = {
    sources: [],
    read: (source, signal) => download(publicURL(source.url), signal),
    profileDays: 0,
  };
  if (env.ZZ_LOOP_DISABLED === "1") return { ...empty, disabled: true };
  try {
    empty.currentSources = () => {
      const path = join(dir, "loop.json");
      if (!existsSync(path)) return [];
      const config = JSON.parse(readFileSync(path, "utf8"));
      check(Array.isArray(config.sources) && config.sources.length <= 100);
      const sources: PublicSource[] = config.sources.map(approvedSource);
      check(new Set(sources.map((s) => s.url)).size === sources.length);
      return sources;
    };
    empty.sources = empty.currentSources();
    if (env.ZZ_LOOP_API_KEY && env.ZZ_LOOP_MODEL && env.ZZ_LOOP_ENDPOINT)
      empty.provider = cloudProvider(
        endpointURL(env.ZZ_LOOP_ENDPOINT),
        env.ZZ_LOOP_MODEL,
        credential(env.ZZ_LOOP_API_KEY),
      );
    return empty;
  } catch {
    return { ...empty, sources: [], provider: undefined };
  }
}
export function identity(s: PublicSource) {
  return digest(JSON.stringify([s.company, s.code]));
}
export class EvidenceChanged extends Error {}
export async function readEvidence(
  rt: Runtime,
  source: PublicSource,
  id: Evidence["id"],
  signal: AbortSignal,
  localOnly = false,
): Promise<Evidence> {
  const raw = await rt.read(source, signal);
  const rows = await readFeed({ name: "公开岗位", url: source.url }, async () => new Response(raw));
  const matches = rows.filter(
    (p: { company: string; code: string }) => p.company === source.company && p.code === source.code,
  );
  if (matches.length !== 1) throw new EvidenceChanged();
  const p = matches[0];
  // Fail closed when a reviewed passage is edited or missing. Never forward the rest of a page.
  if (!source.passages.every((part) => p.jd.includes(part) && !sensitive.test(part))) throw new EvidenceChanged();
  const city = /北京|beijing/i.test(p.city) ? "北京" : p.city ? "非北京" : "待核实";
  const text = source.passages.join("\n");
  const explicit = text.match(/每周\s*(?:至少|不低于|不少于|要求|须|需)\s*([1-7])\s*天/);
  const days = p.days || Number(explicit?.[1] ?? 0);
  if (p.days && explicit && p.days !== Number(explicit[1])) throw new EvidenceChanged();
  return {
    id,
    text,
    title: p.title,
    company: p.company,
    city: localOnly ? p.city || "待核实" : city,
    days,
    deadline: Date.parse(p.deadline) || 0,
    closed: p.closed,
    at: Date.now(),
    source: digest(source.url),
  };
}
