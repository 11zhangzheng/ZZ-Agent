import { dailyPlan, saveDaily, type Daily } from "./daily.ts";
import { review, searchBoards, searchQuery, type Candidate, type Query, type Directory } from "./discovery.ts";
import { webScope } from "./web-jobs.ts";
import type { SearchProvider } from "./search-provider.ts";
import { randomUUID } from "node:crypto";
import { check, digest, str, type Ledger } from "./cases.ts";
import { follow } from "./loop.ts";
import { linkText } from "./today.ts";
import {
  approvedSource,
  inspectListing,
  readEvidence,
  type Evidence,
  type PublicSource,
  type Runtime,
} from "./tools.ts";
import { authorized, dueAt, existing, facts, sources } from "./watch.ts";

type Turn = {
  id: string;
  turnId: string;
  conversation: string;
  connection: string;
  expires: number;
  generation: number;
  offer: boolean;
  url?: string;
  choices?: PublicSource[];
  search?: { query: Query; candidates?: Candidate[] };
  source?: PublicSource;
  row?: Awaited<ReturnType<typeof inspectListing>>;
  configured: boolean;
  evidence?: Evidence;
  previous?: Evidence;
  replace?: string;
  daily?: { plan: NonNullable<ReturnType<typeof dailyPlan>>; baseline: Daily["results"] };
  busy?: boolean;
};
type Input = Record<string, unknown>;
const expired = "卡片已过期或连接已变化，请重新查询";
export function prepareQuestion(value: unknown) {
  const raw = str(value, 4000);
  if (!/https?:\/\//i.test(raw)) return { question: raw };
  const url = linkText(raw);
  check(
    ![...new URL(url).searchParams.keys()].some((k) =>
      /password|signature|secret|token|api[-_]?key|auth|session/i.test(k),
    ),
    "链接可能包含凭据，请改用公开官网地址",
  );
  const question = raw.replace(/https?:\/\/[^\s，。！；、【】「」“”<>"']+/i, "[本机链接]");
  return { question, url };
}
export const assistantOps = [
  "assist",
  "searchJobs",
  "readJobs",
  "previewQuestion",
  "lookup",
  "confirmDaily",
  "confirmFollow",
  "dismiss",
  "clearTurns",
  "seen",
];
export function assistant(
  db: Ledger,
  rt: Runtime,
  inspect = inspectListing,
  directory?: Directory,
  provider?: SearchProvider,
) {
  const turns = new Map<string, Turn>();
  const running = new Map<string, string>();
  function valid(t: Turn) {
    const s = db.read();
    check(
      t.expires > Date.now() && turns.get(t.id) === t && t.connection === rt.provider?.chat?.info.id && !rt.disabled,
      expired,
    );
    check(s.mode !== "停止" && t.generation === (s.stopGeneration ?? 0), "已紧急停止，请解除后重新查询");
  }
  return async (x: Input) => {
    const op = x.op;
    if (op === "seen") {
      db.change((s) => {
        const events =
          s.tasks?.find((t) => t.id === x.id)?.watch?.events ?? s.daily?.find((t) => t.id === x.id)?.events;
        check(events && Array.isArray(x.events));
        for (const e of events) if (x.events.includes(e.id)) e.seen = true;
      });
      return {};
    }
    const conversation = str(x.conversation, 64);
    check(conversation && /^[a-zA-Z0-9-]+$/.test(conversation));
    for (const [id, t] of turns)
      if (t.expires <= Date.now() || (op === "clearTurns" && t.conversation === conversation)) turns.delete(id);
    if (op === "clearTurns") {
      running.delete(conversation);
      return {};
    }
    const chat = rt.provider?.chat;
    check(chat && !rt.disabled, "请先连接云端模型");
    const connection = chat.info.id;
    if (op === "previewQuestion") return prepareQuestion(x.question);
    check(x.connection === connection, expired);
    if (op === "assist") {
      const { question, url } = prepareQuestion(x.question);
      if (url) check(x.preview === question, "请先确认脱敏后的问题");
      const previous = turns.get(str(x.last));
      const last =
        previous?.conversation === conversation && previous.connection === connection && previous.evidence
          ? previous
          : undefined;
      const start = db.read();
      const requestId = randomUUID();
      const validate = () => {
        const current = db.read();
        check(running.get(conversation) === requestId && chat === rt.provider?.chat && !rt.disabled, expired);
        check(
          start.mode !== "停止" && current.mode !== "停止" && start.stopGeneration === current.stopGeneration,
          "已紧急停止，联网授权失效",
        );
      };
      const web =
        x.publicWeb === true && (provider || directory) && start.mode !== "停止"
          ? webScope(question, provider, directory, validate, url)
          : undefined;
      check(!running.has(conversation) && running.size < 4, "请等待当前请求完成");
      running.set(conversation, requestId);
      let result;
      try {
        result = await chat.assist(
          { ...x, question },
          url ? "@link" : last ? "@last" : "无",
          !!directory && !url && !web,
          web,
        );
        check(running.get(conversation) === requestId && rt.provider?.chat === chat, expired);
      } finally {
        if (running.get(conversation) === requestId) running.delete(conversation);
      }
      if (result.kind === "answer") return result;
      if (result.kind === "web") {
        const plan =
          web?.evidenceOnly && provider?.name === "百度千帆" && !url
            ? dailyPlan(question, directory?.boards ?? [])
            : undefined;
        if (!plan) return result;
        check(turns.size < 64, "待处理查询过多，请清空对话或稍后再试");
        const id = randomUUID();
        const offer: Turn = {
          id,
          turnId: requestId,
          conversation,
          connection,
          expires: Date.now() + 600000,
          generation: start.stopGeneration ?? 0,
          configured: false,
          offer: false,
          daily: { plan, baseline: result.sources },
        };
        turns.set(id, offer);
        valid(offer);
        return { ...result, daily: plan, token: id };
      }
      const t: Turn = {
        conversation,
        connection,
        id: randomUUID(),
        turnId: randomUUID(),
        generation: start.stopGeneration ?? 0,
        expires: Date.now() + 600000,
        configured: true,
        offer: result.kind === "lookup" && result.offer,
      };
      check(turns.size < 64, "待处理查询过多，请清空对话或稍后再试");
      check(start.mode !== "停止", "已紧急停止，未读取岗位");
      if (result.kind === "search") {
        check(directory && !url, expired);
        const query = searchQuery(result.query, question);
        t.search = { query };
        turns.set(t.id, t);
        valid(t);
        return { kind: "search", token: t.id, turnId: t.turnId, query, boards: directory.boards };
      }
      const target = result.target;
      if (url) {
        check(target === "@link", "查询对象不明确，请确认岗位链接");
        t.url = url;
        t.configured = false;
      } else if (target === "@last") {
        check(last?.source, "请先提供一个明确的岗位编号或官网链接");
        valid(last);
        t.source = last.source;
        t.configured = last.configured;
        // Referring back to an earlier result does not grant a new network read.
        t.previous = last.evidence;
        t.expires = last.expires;
      } else {
        check(
          /^[\w.-]+$/.test(target) && question.split(/[^\w.-]+/).includes(target),
          "模型未指向本轮的完整岗位编号，未执行",
        );
        const matches = sources(rt).filter((a) => a.code === target);
        check(matches.length, "未找到该编号的已授权来源，请提供一个企业官网公开详情页。未进行全网搜索");
        if (matches.length === 1) t.source = matches[0];
        else t.choices = matches;
      }
      turns.set(t.id, t);
      valid(t);
      return {
        kind: "lookup",
        token: t.id,
        turnId: t.turnId,
        cached: !!t.previous,
        url: t.url,
        choices: t.choices?.map((a) => ({ company: a.company, url: a.url })),
      };
    }
    const token = str(x.token);
    const t = turns.get(token);
    check(t && t.conversation === conversation, expired);
    if (op === "dismiss") {
      turns.delete(token);
      return {};
    }
    valid(t);
    check(!t.busy, "当前操作尚未结束");
    t.busy = true;
    try {
      if (t.daily) {
        check(op === "confirmDaily" && x.confirmed === true && provider?.name === "百度千帆", expired);
        const { plan, baseline } = t.daily;
        return {
          task: db.change((s) => {
            check((s.stopGeneration ?? 0) === t.generation, expired);
            return saveDaily(s, plan, conversation, token, baseline, Date.now());
          }),
        };
      }
      if (t.search) {
        check(directory && x.authorized === true, "请先确认此次搜索或读取范围");
        const { query, candidates } = t.search;
        if (op === "searchJobs") {
          check(!candidates, expired);
          const result = await searchBoards(directory, query);
          valid(t);
          t.search.candidates = result.candidates;
          if (!result.candidates.length) turns.delete(token);
          return result;
        }
        const selected = x.selected;
        check(
          op === "readJobs" &&
            candidates &&
            Array.isArray(selected) &&
            selected.length > 0 &&
            selected.length <= 5 &&
            new Set(selected).size === selected.length &&
            selected.every((i) => Number.isInteger(i) && candidates[i]),
          "请选择本次搜索返回的岗位",
        );
        check(turns.size + selected.length <= 64, "待处理查询过多，请清空对话或稍后再试");
        const results = [];
        const budget = AbortSignal.timeout(45000);
        for (const index of selected) {
          valid(t);
          const candidate = candidates[index];
          try {
            budget.throwIfAborted();
            const row = await inspect(candidate.url, AbortSignal.any([budget, AbortSignal.timeout(15000)]));
            valid(t);
            const summary = review(query, candidate, row, Date.now());
            results.push({ summary, row });
          } catch (e) {
            valid(t);
            const error =
              e instanceof Error && e.message.startsWith("未找到本机 Chrome")
                ? e.message
                : "未能核实详情、身份或页面访问受限";
            results.push({ candidate, error });
          }
        }
        valid(t);
        check(turns.size + results.length <= 64, expired);
        turns.delete(token);
        return {
          reviews: results.map((item) => {
            if (!item.summary) return { candidate: item.candidate, error: item.error };
            const { summary, row } = item;
            if (!summary.canReview) return { summary };
            const id = randomUUID();
            turns.set(id, {
              id,
              conversation,
              connection,
              turnId: t.turnId,
              expires: t.expires,
              generation: t.generation,
              configured: false,
              offer: true,
              url: row.url,
              row,
            });
            return { summary, token: id, jd: row.jd };
          }),
        };
      }
      if (op === "lookup") {
        check(!t.evidence, expired);
        if (t.choices) {
          check(typeof x.choice === "number" && Number.isInteger(x.choice) && t.choices[x.choice], "请选择具体来源");
          t.source = t.choices[x.choice];
        }
        if (t.url) {
          if (!t.row) {
            check(x.authorized === true, "请先授权读取此公开页面");
            try {
              t.row = await inspect(t.url);
            } catch {
              throw Error("无法核实单个公开岗位。请使用带结构化信息的企业官网详情页，登录页和 BOSS 请手动核实");
            }
            valid(t);
            if (!t.row.code) {
              turns.delete(token);
              throw Error("缺少招聘编号，无法核实身份");
            }
            return { kind: "select", row: t.row, token };
          }
          const { company, code, url, jd } = t.row;
          check(
            x.reviewed === true &&
              Array.isArray(x.passages) &&
              x.passages.every((p) => typeof p === "string" && jd.includes(p)),
            "请勾选公开原文",
          );
          t.source = approvedSource({ company, code, url, passages: x.passages });
        }
      } else {
        check(op === "confirmFollow" && x.confirmed === true && t.evidence && t.offer, expired);
        const prior = db.read().tasks?.find((a) => a.watch?.confirmationId === digest(token));
        if (prior) return { task: prior.id };
      }
      const src = t.source;
      check(src && authorized(rt, src, t.configured), "来源已撤销或变化，请重新核对");
      let evidence: Evidence;
      try {
        const signal = AbortSignal.timeout(15000);
        evidence = op === "lookup" && t.previous ? t.previous : await readEvidence(rt, src, "E1", signal, true);
        signal.throwIfAborted();
      } catch {
        throw Error("未能核实岗位身份与公开摘录，请核对来源后重试");
      }
      valid(t);
      check(authorized(rt, src, t.configured), "来源已变化，请重新核对");
      if (op === "lookup") {
        t.evidence = evidence;
        const old = existing(db.read(), src);
        const replace = old && ["done", "blocked", "paused", "cancelled", "rejected"].includes(old.phase) && !old.lease;
        if (replace) t.replace = old.id + "/" + old.version;
        t.offer = t.offer && !evidence.closed && dueAt(evidence, Date.now()) > Date.now() && (!old || !!replace);
        return {
          kind: "result",
          token,
          evidence,
          url: src.url,
          code: src.code,
          offer: t.offer,
          existing: old?.id,
          replace: !!replace,
        };
      }
      if (!t.evidence || facts(evidence) !== facts(t.evidence)) {
        turns.delete(token);
        throw Error("岗位内容变化，未开始跟进。请重新查询");
      }
      const task = db.change((s) => {
        check(s.mode !== "停止" && t.generation === (s.stopGeneration ?? 0), expired);
        return follow(
          s,
          src,
          evidence,
          {
            conversationId: conversation,
            originTurnId: t.turnId,
            confirmationId: digest(token),
            confirmedAt: Date.now(),
            configured: t.configured,
          },
          t.replace,
        );
      });
      return { task };
    } finally {
      t.busy = false;
    }
  };
}
