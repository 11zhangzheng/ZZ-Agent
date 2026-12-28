const $ = (s) => document.querySelector(s),
  app = $("#app"),
  modal = $("dialog"),
  form = $("dialog form");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const secret = location.hash.slice(1) || sessionStorage.zz;
history.replaceState(null, "", "/");
sessionStorage.zz = secret;
let s = {},
  tab = "全部",
  filter = "";
const dt = (t) => (t ? new Date(t).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "未指定");
const btn = (op, title, id = "", style = "") =>
  `<button type="button" class="${style}" data-op="${op}" data-id="${esc(id)}">${esc(title)}</button>`;
const paths = {
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1Z",
  bag: "M4 7h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Zm4 0V5q0-2 2-2h4q2 0 2 2v2M2 11q10 2 20 0",
  doc: "M5 2h14q2 0 2 2v16q0 2-2 2H5q-2 0-2-2V4q0-2 2-2ZM8 8h8M8 12h8M8 16h4",
  cal: "M4 5h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm3-3v6m10-6v6M2 11h20",
  chart: "M4 21v-6m8 6V8m8 13V3",
  gear: "M10 2h4l.6 2.6 2 .9L19 4.3l2.7 3-1.4 2.2.6 2.1 2.1.9-.5 3.6-2.6.3-1.4 1.8.4 2.4-3.6 1.6-1.6-2-2.4.1-1.7 2-3.5-1.7.4-2.5-1.6-1.8-2.5-.3L2 12.4l2.3-1 .6-2L3.5 7l2.8-2.7L8.5 5.5l1.1-.6ZM16 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  target: "M19.2 9A9.1 9.1 0 1 1 15 4.8M14.5 13A4.3 4.3 0 1 1 11 8.7M10.5 13 18 5.5m0 0V3.6l2.7-2.7v2.9h2.8L21 6.1Z",
  layers: "M2 7 12 2l10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10v.5",
  link: "M10 13a4.7 4.7 0 0 0 6.7 0l4-4a4.7 4.7 0 0 0-6.6-6.6l-2.2 2.2M14 11a4.7 4.7 0 0 0-6.7 0l-4 4a4.7 4.7 0 0 0 6.6 6.6l2.2-2.2",
  next: "M9 5l7 7-7 7",
  star: "M12 1c2 8 3 9 10 11-7 2-8 3-10 11-2-8-3-9-10-11 7-2 8-3 10-11Z",
  send: "M2 10 22 2l-8 20-3-9ZM11 13 22 2",
  close: "M6 6l12 12M6 18 18 6",
};
function icon(k) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
    (k === "target" ? 1.45 : k === "layers" ? 1.65 : 1.96) +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[k] +
    '"/></svg>'
  );
}

paths.plus = "M12 5v14M5 12h14";
paths.clock = "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2";
let home = true,
  summary,
  busy = false,
  noticeTimer;
function notify(message) {
  clearTimeout(noticeTimer);
  $("#toast").textContent = message;
  noticeTimer = setTimeout(() => ($("#toast").textContent = ""), 3600);
}
async function request(op, x = {}, compact = false) {
  const response = await fetch("/api", {
    method: "POST",
    headers: { Authorization: "Bearer " + secret },
    body: JSON.stringify({ ...x, op, revision: s?.revision, home: compact }),
  });
  const next = await response.json();
  if (!response.ok) throw new Error(next.error);
  return next;
}
function problem(error) {
  const message = error instanceof TypeError ? "工作台连接中断，操作结果未核实。请刷新核对。" : error.message;
  if (modal.open) {
    const bar = form.querySelector(".bar");
    let note = $("#problem");
    if (!note) {
      note = document.createElement("p");
      note.id = "problem";
      note.className = "warn";
      note.setAttribute("role", "alert");
      bar.before(note);
    }
    note.textContent = message;
    note.scrollIntoView({ block: "nearest" });
  } else {
    $("#connection").hidden = false;
    $("#connection span").textContent = message;
    if (home && error instanceof TypeError)
      app.innerHTML = "<h1>检查结果未核实</h1><p>无法连接本机服务，请确认工作台仍在运行。</p>";
  }
}
async function api(op, x = {}, background = false) {
  if (busy) return;
  busy = true;
  const compact = home && op !== "read";
  try {
    const next = await request(op, x, compact);
    if (background && (modal.open || !home)) return;
    const focused = background ? document.activeElement : null;
    const target = focused?.closest("[data-op]")?.dataset;
    $("#connection").hidden = true;
    updateView(next);
    modal.close();
    if (compact) {
      summary = s;
      drawToday();
      if (target) {
        const replacement = [...document.querySelectorAll("[data-op]")].find(
          (b) => b.dataset.op === target.op && b.dataset.id === target.id,
        );
        (replacement || $("h1")).focus({ preventScroll: true });
      }
    } else draw();
    const result = next.result;
    if (op === "createLoop") {
      if ($("#task").value.trim() === x.text.trim()) $("#task").value = "";
      if (result?.duplicate) loopPanel(s.loop.tasks.find((t) => t.id === result.task));
      else notify("委托已保存，可在单岗核查中查看进度");
    }
    if (result?.job || result?.lead) {
      const full = await request("read");
      if (full.revision !== next.revision) throw Error("记录已变化，请刷新");
      updateView(full);
      action(result.job ? "details" : "lead", result.job || result.lead);
      const p = document.createElement("p");
      p.className = "warn";
      p.textContent = "该链接已有记录，已打开原记录。";
      form.querySelector("h2").after(p);
    }
    if (op === "saveLink" && $("#task").value.trim() === x.text.trim()) $("#task").value = "";
    if (result?.saved) notify("已收下链接，岗位内容待核实");
    if (result?.completed) notify("已加入机会，可在机会中查看筛选结果");
    if (result?.result) notify(result.result);
    if (op === "restore") notify("已恢复待办");
    if (compact && !background && !modal.open) {
      $("#scroll").scrollTop = 0;
      if (["review", "defer", "restore", "resolve", "update"].includes(op))
        ($(".decision") || $("h1"))?.focus({ preventScroll: true });
    }
  } catch (error) {
    problem(error);
  } finally {
    busy = false;
  }
}
const iconBtn = (op, label, iconName, id = "", style = "link") =>
  `<button type="button" class="${style}" data-op="${op}" data-id="${esc(id)}">${icon(iconName)}${esc(label)}</button>`;
const short = (t, clock = true) => {
  if (!t) return "未核实";
  const d = new Date(t + 28800000),
    days = Math.floor(+d / 86400000) - Math.floor(((summary?.now || Date.now()) + 28800000) / 86400000);
  const date =
    days === 0
      ? "今天"
      : days === 1
        ? "明天"
        : days === -1
          ? "昨天"
          : d.getUTCMonth() + 1 + " 月 " + d.getUTCDate() + " 日";
  return date + (clock ? " " + d.toISOString().slice(11, 16) : "");
};
const addButton = () => iconBtn("capture", "添加岗位", "plus", "", "add");
function healthText() {
  const { sources, mode } = summary;
  const bad = sources.filter((a) => a.status !== "正常"),
    ok = sources.length - bad.length;
  const last = sources.reduce((t, a) => Math.max(t, a.at), 0);
  let hint = mode !== "运行中" ? "目标" + mode : !sources.length ? "未配置检查来源" : ok + " 个来源正常";
  if (bad.length) hint += " · " + bad.length + " 个来源待核实";
  const schedule = mode === "运行中" && sources.length ? "待核实" : "未安排";
  return { hint, bad, last, schedule };
}
function laterButton(d) {
  return d.later
    ? `<button type="button" class="later" data-op="defer" data-id="${esc(d.id)}">稍后处理 <small>${short(d.later)} 恢复</small></button>`
    : "";
}
function due(d) {
  if (d.kind === "loop") return "需要补充";
  if (d.kind === "invite" || d.kind === "mail") return d.due ? short(d.due) + " 面试" : d.action;
  return d.due ? short(d.due) + " 截止" : ["review", "verify", "days"].includes(d.kind) ? "截止时间未核实" : d.action;
}
function decision(d) {
  return `<article class="decision" tabindex="-1">
 <div class="between"><span class="tag ${d.rank > 1 && !d.due ? "mint" : ""}">${icon("clock")}${due(d)}</span><small>${esc(d.source)}</small></div>
 <h3>${esc(d.title)}</h3><p class="company">${esc(d.company)}</p>
 <div class="why">${icon("info")}<div><strong>${esc(d.reason)}</strong><p>${esc(d.detail)}</p></div></div>
 <div class="actions">${iconBtn("proof", "查看证据", "layers", d.id)}${laterButton(d)}${btn("choose", d.action, d.id, "primary")}</div></article>`;
}
function leadRows(rows) {
  return rows
    .map(
      (l) =>
        `<div class="resume"><span>${esc(l.host || new URL(l.url).hostname)} · ${short(l.created)} 收下 · 内容待核实</span>${btn("lead", "补充资料", l.id, "link")}</div>`,
    )
    .join("");
}
function sidebar() {
  $("#nav").innerHTML = [
    ["今日", "home", "今日"],
    ["机会", "bag", "全部"],
    ["申请", "doc", "申请"],
    ["面试", "cal", "面试日程"],
    ["复盘", "chart", "复盘"],
  ]
    .map(([label, key, id]) => iconBtn("go", label, key, id, (home ? id === "今日" : tab === id) ? "sel" : ""))
    .join("");
  $("#nav .sel")?.setAttribute("aria-current", "page");
}
function drawToday() {
  sidebar();
  const { queue, later, tracking, next, leads, mode, demo, live, end } = summary,
    n = queue.length;
  const { bad, hint, last, schedule } = healthText();
  const healthy = mode === "运行中" && summary.sources.length > 0 && !bad.length;
  const title = n
    ? `今天，需要你决定 <b>${n}</b> 件事`
    : bad.length
      ? "有 " + bad.length + " 个来源未能核实"
      : !healthy
        ? mode === "未启用" && !tracking && !leads.length
          ? "先添加一个感兴趣的岗位"
          : mode !== "运行中"
            ? "求职目标" + mode
            : "尚未配置自动检查"
        : later.length
          ? "目前没有需要立即处理的事"
          : "今天，暂时无需你处理";
  let html = `<div class="between top"><span>${dt(summary.now).split(" ")[0]}　北京时间</span>${btn("status", demo ? "演练数据 · 检查详情" : live ? "本机 · 已开放邮件执行" : "本机 · 外发关闭", "", "env")}</div>
 <div class="headline"><h1 tabindex="-1">${title}</h1>${addButton()}</div>
 <div class="overview"><div>${icon("target")}<div><strong>北京 · Agent 实习</strong><small>${tracking} 个岗位跟进中 · ${!end ? "搜索尚未启用" : end <= summary.now ? "搜索期已结束" : "搜索至 " + short(end, false).replaceAll(" ", "")}</small></div></div>
 <button class="pulse" data-op="status"><span><span class="time">${bad.length ? "上次检查" : "上次核实"}：${short(last)}</span><span class="separator">　·　</span><span class="time">下次检查：${schedule}</span><small>${hint}　·　查看动态</small></span>${icon("next")}</button></div>`;
  if (bad.length) {
    const a = bad[0];
    html += `<div class="resume warn"><div><strong>${esc(a.name)} · ${esc(a.status)}</strong><div>上次成功：${short(a.success)}。最新变化尚未核实。</div></div>${btn("status", "查看原因", "", "link")}</div>`;
  }
  if (mode !== "运行中" || !summary.sources.length)
    html += `<div class="resume"><span>${mode !== "运行中" ? "目标" + mode + "，自动检查尚未运行。" : "未配置检查来源，目前仅跟进手动记录。"}</span>${btn("settings", "查看设置", "", "link")}</div>`;
  html += later
    .map(
      (d) =>
        `<div class="resume"><span>${esc(d.title)} · ${short(d.until)} 恢复</span>${btn("restore", "撤销暂缓", d.id, "link")}</div>`,
    )
    .join("");
  if (leads.length)
    html += `<div class="resume"><span>已收下 ${leads.length} 条岗位链接 · 内容待核实</span>${btn("leads", "补充资料", "", "link")}</div>`;
  if (n) {
    html +=
      `<div class="between sectionTitle"><h2>待你确认</h2><small>${n > 1 ? "处理后自动展示下一项" : "最后一项"}</small></div>` +
      decision(queue[0]);
    if (n > 1) {
      const d = queue[1];
      html += `<button class="compact" data-op="choose" data-id="${esc(d.id)}"><span><strong>${esc(d.title)}</strong><small>${esc(d.company)} · ${due(d)} · ${esc(d.reason)}</small></span><span>查看详情 ${icon("next")}</span></button>`;
    }
    if (n > 2) html += btn("more", "查看其余 " + (n - 2) + " 项", "", "link");
  } else if (next)
    html += `<div class="calm"><h2>下一场面试在${short(next.at)}</h2><p>${esc(next.company)} · ${esc(next.title)}</p>${btn("details", "查看安排", next.job, "link")}</div>`;
  else if (healthy) html += '<div class="calm"><p>暂无其他安排。</p></div>';
  const work = summary.loop.tasks;
  const current = work.filter((t) => !["done", "cancelled", "rejected"].includes(t.phase));
  if (work.length) {
    html +=
      '<div class="between sectionTitle"><h2>单岗核查</h2>' +
      btn("tasks", "全部任务 · " + work.length, "", "link") +
      "</div>" +
      loopRows((current.length ? current : work).slice(0, 2));
  }
  app.innerHTML = html;
}
function statusPanel() {
  const { bad, schedule } = healthText(),
    demo = summary.demo;
  const rows = summary.sources
    .map(
      (a) =>
        `<section><strong>${esc(a.name)} · ${esc(a.status)}</strong><p>最近尝试：${short(a.at)}　上次成功：${short(a.success)}</p><small>${esc(a.trigger)}${a.count != null ? " · 读取 " + a.count + " 条记录" : ""}</small></section>`,
    )
    .join("");
  show(
    "检查详情",
    `<p>下次检查：${schedule}</p><p class="muted">仅显示最近一次检查结果。调度模板不能证明定时任务已启用。超过 40 分钟没有更新时，结果标为待核实。</p>${rows || "<p>没有已配置的来源。仅收下链接不会自动访问网站。</p>"}` +
      (demo
        ? btn("demoHealth", bad.length ? "模拟恢复正常" : "模拟校招页超时", "", "primary")
        : summary.mode === "运行中" && rows
          ? btn("scan", "检查已配置来源", "", "primary")
          : "") +
      btn("refresh", "刷新记录"),
  );
  modal.classList.add("drawer");
}
function reviewPanel(d, j, proof) {
  const evidence = j.evidence
    .map((e) => "<pre>" + esc([e.source, e.title, e.city, e.url, e.deadline, e.jd].join("\n")) + "</pre>")
    .join("");
  const actionable = ["days", "review"].includes(d.kind);
  const days = d.kind === "days" && !proof;
  const body = `<strong>${esc(j.title)} · ${esc(j.company)}</strong><p>${due(d)} · ${esc(j.source)}</p><p>${esc(d.reason)}</p>
 <details ${proof ? "open" : ""}><summary>完整岗位要求</summary><pre>${esc(j.jd)}</pre></details>
 <details ${proof || !days ? "open" : ""}><summary>申请材料与简历</summary><pre>${esc(j.body || "尚无申请正文")}</pre><p>没有可比的简历版本。</p>${s.pdfHash ? btn("pdf", s.demo ? "演练附件" : "查看当前 PDF · " + s.pdfHash) : "未上传 PDF"}</details>
 <details ${proof ? "open" : ""}><summary>原始证据</summary>${evidence}${j.url ? `<a href="${esc(j.url)}" rel="noreferrer noopener" target="_blank">打开原文</a>` : ""}</details>
 ${days ? '<label>每周能到岗几天？<input type="number" name="days" min="1" max="7" required></label><small>只记录本岗位，不修改个人资料。</small>' : ""}
 <p class="muted">审阅不会授权或投递。后续可从申请中逐岗确认。</p>
 <div class="row">${proof ? btn("choose", d.action, d.id, "primary") : laterButton(d)}${j.status === "待审" ? btn("edit", "修改材料", j.id) : ""}${!actionable ? btn("update", "登记进展", j.id) : ""}</div>`;
  show(proof ? "岗位证据" : d.action, body, !proof && actionable ? (days ? "确认并继续" : "完成审阅") : "", (x) =>
    api("review", { ...x, id: d.id, version: d.version }),
  );
}
function metrics(rows) {
  const rounds = rows.flatMap((j) => j.rounds);
  return [
    ["发现", rows.length],
    ["确认收件", rows.filter((j) => j.confirmed).length],
    ["收到邀约", rows.filter((j) => j.rounds.length).length],
    ["已约机会", rows.filter((j) => j.rounds.some((r) => r.attended || r.booked)).length],
    ["实面场次", rounds.filter((r) => r.attended).length],
    ["录用", rows.filter((j) => ["录用意向", "已接受录用"].includes(j.status)).length],
  ];
}
function draw() {
  sidebar();
  app.innerHTML = `<div class="headline"><h1>${tab === "全部" ? "机会" : tab}</h1>${addButton()}</div>
 <div class="row">${btn("refresh", "刷新进度")}${btn("sources", "来源与异常 · " + s.inbox.length)}<small>${s.demo ? "演练数据" : s.live ? "已开放邮件执行" : "本机 · 外发关闭"} · 目标${esc(s.mode)}</small></div>
 ${tab === "全部" ? leadRows(s.leads ?? []) : ""}
 <input id="search" placeholder="按公司、职位、来源、方向或进度筛选" value="${esc(filter)}"><div id="list"></div>`;
  $("#search").oninput = (e) => {
    filter = e.target.value;
    list();
  };
  list();
}
function list() {
  const reviewed = new Map();
  for (const [key, record] of Object.entries(s.decisions ?? {})) {
    if (record.result) reviewed.set(key.slice(0, key.lastIndexOf("-")) + ":" + record.version, record.result);
  }
  const reviewOf = (j) => reviewed.get(j.id + ":" + j.rev);
  const rows = s.jobs
    .filter((j) =>
      [j.title, j.company, j.group, j.status, j.aliases.join("")].join("").toLowerCase().includes(filter.toLowerCase()),
    )
    .filter((j) => {
      if (tab === "申请") return j.status !== "待审" || j.approval || reviewOf(j) || j.eligible;
      if (tab === "面试日程" || tab === "复盘") return j.rounds.length;
      return true;
    });
  const order = (j) => Date.parse(tab === "面试日程" ? j.rounds.at(-1)?.time : j.deadline) || Infinity;
  rows.sort((a, b) => order(a) - order(b));
  let extra = "";
  if (tab === "复盘") {
    const sets = [...new Set(s.jobs.map((j) => j.source))];
    const mature = s.jobs.filter((j) => j.confirmed && Date.now() - j.confirmed >= 7 * 86400000);
    const booked = mature.filter((j) => j.bookedAt >= j.confirmed && j.bookedAt <= j.confirmed + 7 * 86400000);
    const queued = s.jobs.filter((j) => j.sent && !j.confirmed).length;
    extra = `<section><h3>7 日约面率　${mature.length ? Math.round((booked.length * 100) / mature.length) + "%" : "暂无完整样本"}</h3>
    <small>确认收件已满 7 天的 ${mature.length} 个机会中，${booked.length} 个在首周约面。另有 ${queued} 份邮件已交队列，未计入确认收件。</small><h3>按首次发现来源查看</h3>${sets
      .map(
        (k) =>
          `<p>${esc(k)} ｜ ${metrics(s.jobs.filter((j) => j.source === k))
            .map(([n, v]) => n + " " + v)
            .join(" · ")}</p>`,
      )
      .join("")}<small>同一机会只计一次。改期不增加面试场次。复盘记录会出现在新面试的准备清单中。</small></section>`;
  }
  $("#list").innerHTML =
    extra +
    (rows
      .map((j) => {
        const result = reviewOf(j);
        const r = j.rounds.at(-1),
          exp = j.deadline && Date.parse(j.deadline) <= Date.now();
        return `<article><div class="row"><em>${j.group}</em><small>${esc(j.company)} · ${esc(j.city)} · ${esc(j.aliases.join(" / "))}</small><b class="push">${esc(j.status)}${j.approval ? " · 已批准待执行" : ""}</b></div>
 <div class="row"><h3>${esc(j.title)}</h3><small>${esc(j.code)}</small></div><p>${esc(j.reason)}</p>${result ? "<p>" + esc(result) + "</p>" : ""}
 <p class="muted">${j.closed ? "已停招" : exp ? "已过截止" : "截止 " + dt(j.deadline)}${j.follow ? "　复查 " + dt(j.follow) : ""}${j.duplicate ? "　疑似重复，请核对" : ""}${j.conflict ? "　来源有更新，请在详情核对后修改材料" : ""}</p>
 ${r ? `<p>第 ${j.rounds.length} 轮 · ${dt(r.time)}　${esc(r.note)}</p>` : ""}
 ${tab === "复盘" ? j.rounds.map((r) => `<pre>${esc(r.review || "尚未记录复盘")}</pre>`).join("") : ""}
 <div class="row">${btn("details", "详情与记录", j.id)}${btn("update", "登记进展", j.id)}
 ${j.status === "待审" ? btn("edit", "修改材料", j.id) : ""}
 ${j.approval ? btn("cancel", "撤销授权", j.id) + btn("send", s.demo ? "模拟执行" : "执行提交", j.id, "primary") : j.eligible ? btn("approve", "逐岗审阅", j.id, "primary") : ""}</div></article>`;
      })
      .join("") ||
      "<section>这里暂时没有记录。先填写个人资料，再录入一个真实机会。已过滤和停招岗位可在“机会”查看。</section>");
}
const field = (n, title, v = "", type = "text") =>
  `<label>${title}${type === "area" ? `<textarea name="${n}">${esc(v)}</textarea>` : `<input name="${n}" type="${type}" value="${esc(v)}">`}</label>`;
function show(title, body, save = "", submit) {
  modal.classList.remove("drawer");
  form.innerHTML = `<h2 id="modal-title">${esc(title)}</h2>${body}<div class="row bar">${btn("back", "返回")}${save ? `<button class="primary">${esc(save)}</button>` : ""}</div>`;
  form.onsubmit = (e) => {
    e.preventDefault();
    submit?.(Object.fromEntries(new FormData(form)));
  };
  if (!modal.open) modal.showModal();
  else form.querySelector("input,textarea,select,button,summary")?.focus();
  modal.scrollTop = 0;
}
const localDate = (x) => (x ? new Date(Date.parse(x) + 28800000).toISOString().slice(0, 16) : "");
const saved = (x) => (x ? x + ":00+08:00" : "");

const phaseLabel = {
  ready: "已收下",
  running: "核查中",
  waiting: "等你补充",
  blocked: "待恢复",
  tracking: "持续跟进",
  done: "已完成",
  rejected: "不匹配",
  paused: "已暂停",
  cancelled: "已取消",
};
const toolLabel = {
  readSaved: "核对本机线索",
  readListing: "读取岗位",
  lookupOfficial: "查证同岗官网",
  readProfile: "核对模拟资料",
  askUser: "请你补充",
  proposeOutcome: "模型建议",
  model: "模型",
  policy: "程序核验",
};
function modelPanel() {
  if (s.demo)
    return show(
      "云端模型",
      "<p>当前是离线演练，使用模拟模型和虚构岗位。请双击「启动本机.command」，从设置配置云端模型。</p>" +
        btn("demoLoop", "体验单岗核查", "", "primary"),
    );
  if (s.loop.disabled) return show("云端模型", "<p>本机已禁用智能核查。</p>");
  const current = s.loop.selectedModel || s.loop.model;
  const body = `<div class="loopHint">${current ? "当前连接　" + esc(current) : "尚未设置模型"}<p>文字对话需要兼容 Chat Completions 的服务。岗位核查还需支持工具调用。请核对地址，密钥只发给你选择的服务商。</p></div>
 <label>接口地址<input name="endpoint" type="url" autocomplete="off" required placeholder="https://服务商域名/v1" value="${esc(s.loop.endpoint)}"></label>
 <label>API 密钥<input name="apiKey" ${s.loop.endpoint ? "" : "required"} type="password" autocomplete="new-password" minlength="8" maxlength="2048" placeholder="${s.loop.endpoint ? "留空沿用当前密钥，输入新密钥可替换" : "仅本次启动有效"}"></label>
 <div class="row">${btn("loadModels", "获取可用模型")}<small id="modelStatus" role="status">也可以直接输入模型 ID</small></div>
 <label>调用模型<input list="availableModels" autocomplete="off" name="model" required value="${esc(s.loop.selectedModel)}" placeholder="手动填写或从列表选择" maxlength="128"><datalist id="availableModels"></datalist></label>
 <p class="muted">密钥不写入磁盘。关闭服务后需要重新输入，独立的定时进程无法读取本次会话。切换模型后，旧任务需明确重开。</p>
 ${current ? btn("testModel", "测试当前模型工具调用") + btn("trialLoop", "用虚构岗位试跑") + btn("forgetModel", "移除本次连接", "", "danger") : ""}`;
  show("云端模型", body, "用于本次会话", (x) => api("configureModel", x));
  const reset = () => {
    $("#availableModels").replaceChildren();
    $("#modelStatus").textContent = "也可以直接输入模型 ID";
  };
  form.elements.endpoint.oninput = () => {
    reset();
    form.elements.apiKey.value = "";
    const reuse = !!s.loop.endpoint && form.elements.endpoint.value === s.loop.endpoint;
    form.elements.apiKey.required = !reuse;
    form.elements.apiKey.placeholder = reuse ? "留空沿用当前密钥" : "新接口需要重新输入密钥";
    form.elements.model.value = "";
  };
  form.elements.apiKey.oninput = reset;
}
async function fetchModels() {
  const { endpoint, apiKey, model } = form.elements;
  if (!endpoint.reportValidity() || !apiKey.reportValidity()) return;
  const status = $("#modelStatus"),
    button = form.querySelector('[data-op="loadModels"]');
  const host = endpoint.value,
    key = apiKey.value;
  button.disabled = true;
  status.textContent = "读取中…";
  try {
    const { models } = await request("models", { endpoint: host, apiKey: key });
    if (!status.isConnected || endpoint.value !== host || apiKey.value !== key) return;
    $("#availableModels").replaceChildren(...models.map((m) => new Option(m, m)));
    status.textContent = models.length
      ? "已读取 " + models.length + " 个模型，点击下方选择"
      : "没有返回模型，请手动填写";
    model.focus();
    model.select();
  } catch {
    status.textContent = "没能获取列表，请检查地址与密钥或手填 ID。";
  } finally {
    button.disabled = false;
  }
}

async function inspectPublic() {
  const text = form.elements.text.value,
    intent = form.elements.intent.value;
  const url = text.match(/https?:\/\/[^\s，。！；、【】「」“”<>"']+/i)?.[0];
  if (!url) return problem(Error("请先填写一条公开岗位链接"));
  if (!confirm("允许本机仅读取下列公开企业招聘页？不会携带登录信息。请勿提交私人或含凭据的链接。\n" + url)) return;
  const button = form.querySelector('[data-op="inspect"]');
  button.disabled = true;
  button.textContent = "正在读取…";
  try {
    const item = await request("inspectListing", { text, authorized: true });
    if (!button.isConnected || !modal.open) return;
    const parts = item.jd
      .split(/[\n。；]+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 4 && p.length <= 1600);
    show(
      "核对可公开的岗位摘录",
      `<strong>${esc(item.company)} · ${esc(item.title)}</strong>
    <p>仅勾选公开的职责、地点和硬条件。岗位名称与链接不发送给模型。请跳过姓名、联系方式、标识符和任何非公开信息。</p>
    <div class="passages">${parts.map((p, i) => `<label><input type="checkbox" value="${i}" name="passage"> ${esc(p)}</label>`).join("") || "没有可用的短句，请返回手动核查。"}</div>
    <p class="muted">确认后，仅授权此任务读取刚才的详情地址。每次读取都核对原文和岗位身份，再发出选中内容、地点类别、到岗要求与虚构经历。${intent === "track" ? "适合则跟进。" : "仅查一次。"}不投递。</p>`,
      "授权摘录并开始",
      () => {
        const passages = new FormData(form)
          .getAll("passage")
          .map((i) => parts[Number(i)])
          .join("\n");
        if (!passages) return problem(Error("请至少勾选一条公开职责"));
        api("createLoop", { intent, text, preview: item.token, reviewed: true, passages });
      },
    );
  } catch (e) {
    problem(e);
  } finally {
    button.disabled = false;
    button.textContent = "读取官网并选择公开摘录";
  }
}

function delegate(text) {
  const phrase = text.replace(/https?:\/\/\S+/gi, "");
  const once = /仅核实|只[看查]|不要跟进|不持续|是否适合/.test(phrase) && !/持续跟进|合适就跟进/.test(phrase);
  show(
    "交给助手核查",
    field("text", "本机委托与岗位链接", text, "area") +
      `<label>确认任务范围<select name="intent"><option value="track">适合就跟进，定期复查</option><option value="check">仅核查一次</option></select></label>
 <div class="loopHint"><strong>北京 · Agent Harness 研发实习</strong><p>${s.demo ? "离线演练使用虚构资料和模拟工具。" : "测试期只发送预先核准的公开岗位摘录和虚构候选人资料。原始委托、链接、真实经历和回答不上传。"}</p>
 <p>不会投递。无公开来源时先等你补充，后台调度单独启用。</p></div>
 ${!s.demo ? btn("inspect", "读取官网并选择公开摘录", "", "link") : ""}
 ${!s.loop.model ? '<p class="warn">尚未连接云端模型，可以先保存任务。</p>' : ""}`,
    "确认委托",
    (x) => api("createLoop", x),
  );
  form.elements.intent.value = once ? "check" : "track";
}
function loopRows(tasks) {
  return tasks
    .map(
      (t) =>
        `<button class="compact taskRow" data-op="task" data-id="${esc(t.id)}"><span><strong>${esc(t.title)}</strong><small>${esc(t.reason)}</small></span><span>${phaseLabel[t.phase]} ${icon("next")}</span></button>`,
    )
    .join("");
}
function taskHistory(t) {
  const evidence = t.evidence
    .map(
      (e) =>
        `<section><b>${e.id} · ${e.id === "E1" ? "原帖" : "同岗来源"}</b><p>${esc(e.text)}</p><small>${short(e.at)} · ${e.city} · ${e.days ? "每周至少 " + e.days + " 天" : "未核实天数"}${e.deadline ? " · " + short(e.deadline) + " 截止" : ""}</small></section>`,
    )
    .join("");
  const trail = t.trace
    .slice()
    .reverse()
    .map(
      (a) =>
        `<li><small>${short(a.at)} · ${toolLabel[a.tool]} ${esc(a.refs.join(" "))}</small><p>${esc(a.summary)}</p></li>`,
    )
    .join("");
  return { evidence, trail };
}
function trialLoop() {
  const provider = s.loop.model;
  const name = esc(s.loop.selectedModel || provider);
  show(
    "用虚构岗位试跑",
    `
    <div class="loopHint"><strong>当前模型　${name}</strong><p>只核查一个虚构的研发实习。模型可选用模拟官网、校招页和虚构候选人资料。不会访问招聘网站、写入个人台账或投递。</p></div>
    <label>选择一种情况<select name="scenario">
      <option value="alternate">原帖缺要求，校招页有补充，本人天数未知</option>
      <option value="complete">原帖条件齐全，虚构候选人满足要求</option>
      <option value="unknown">两个来源都没有写到岗天数</option>
      <option value="conflict">工作地点为上海，与北京目标冲突</option>
    </select></label>
    <p>将向当前服务商发送虚构数据，最多调用模型 6 次，可能产生费用。返回不会撤销已经开始的试跑。</p>
    <p id="trialStatus" role="status"></p>`,
    "确认并试跑一次",
    async ({ scenario }) => {
      const status = $("#trialStatus");
      const submit = form.querySelector(".bar .primary");
      if (submit.disabled) return;
      submit.disabled = true;
      form.elements.scenario.disabled = true;
      status.textContent = "模型正在选择工具，最多等待 90 秒…";
      try {
        const t = await request("trialLoop", { provider, scenario, confirmed: true });
        if (!status.isConnected || !modal.open) return;
        const { evidence, trail } = taskHistory(t);
        show(
          "试跑结果 · " + phaseLabel[t.phase],
          `
          <small>${name} · 虚构数据 · 模型请求 ${t.calls}/6 次</small>
          <div class="loopHint">${esc(t.reason)}${t.quote ? "<p>原文　“" + esc(t.quote) + "”</p>" : ""}</div>
          <h3>模拟岗位证据</h3>${evidence || "<p>未取得岗位证据</p>"}
          <h3>执行记录</h3><ol class="trace">${trail}</ol>
          <p>试跑到此结束，结果仅在此显示。</p>${btn("trialLoop", "换个场景")}${btn("modelPanel", "模型设置")}`,
        );
      } catch (e) {
        if (status.isConnected && modal.open) {
          status.textContent = "";
          problem(e);
          submit.disabled = false;
          form.elements.scenario.disabled = false;
        }
      }
    },
  );
}
function loopPanel(t) {
  if (!t) return notify("任务已变化，请刷新");
  const canResume = t.phase !== "running" || t.expires <= Date.now();
  const done = ["cancelled", "done", "rejected"].includes(t.phase);
  const questions =
    t.question === "days"
      ? '<label>每周能到岗几天？<input name="days" type="number" required min="1" max="7"></label>'
      : t.question === "source"
        ? field("company", "公司名称") +
          field("code", "招聘编号（用于同岗核对）") +
          field("jd", "原帖职责 · 仅保存在本机", "", "area")
        : "";
  const btnFor = (op, title, style = "") => btn(op, title, t.id, style);
  const { evidence, trail } = taskHistory(t);
  show(
    "单岗核查 · " + phaseLabel[t.phase],
    `<h3>${esc(t.title)}</h3>
 <div class="loopHint">${esc(t.reason)}${t.quote ? "<p>原文　“" + esc(t.quote) + "”</p>" : ""}</div>
 <p>${t.intent === "track" ? "适合则跟进" : "只核查一次"} · 不投递</p>
 ${t.next ? "<p>建议复查时间　" + short(t.next) + "</p><small>未验证调度，请到时手动继续或启用单独配置的周期入口。</small>" : ""}
 ${questions ? questions + "<p class='muted'>回答只用于本机当前任务，不发往云端。</p>" : ""}
 <div class="row">${!done && t.phase !== "paused" ? btnFor("pauseLoop", "暂停") : ""}${!done ? btnFor("cancelLoop", "取消任务", "danger") : ""}
 ${canResume && !done && !questions ? btnFor("retryLoop", "继续核查", "primary") : ""}${canResume ? btnFor("restartLoop", "重开任务") : ""}
 ${t.phase === "running" ? btn("refresh", "刷新状态") : ""}</div>
 <h3>已核实证据</h3>${evidence || "<p>暂无获准的公开岗位摘录。</p>"}
 <h3>执行记录</h3><small>${esc(t.provider || "未配置模型")} · 本轮决策 ${t.calls}/6 · 来源读取 ${t.reads}/4</small>
 <ol class="trace">${trail}</ol>`,
    questions ? "保存并继续" : "",
    (x) => api("answerLoop", { ...x, id: t.id, version: t.version }),
  );
  modal.classList.add("drawer");
}
function taskAction(op, id) {
  const t = s.loop.tasks.find((t) => t.id === id);
  if (op === "task") return loopPanel(t);
  if (op === "restartLoop" && !confirm("使用当前模型重新核查？保留记录，重新获取证据。")) return;
  if (op === "cancelLoop" && !confirm("确定取消这项跟进？")) return;
  return api(op, { id, version: t.version });
}
function refreshWhileRunning() {
  if (document.hidden || busy || modal.open || !home) return;
  if (summary?.loop?.tasks.some((t) => ["ready", "running"].includes(t.phase))) poll();
}
setInterval(refreshWhileRunning, 1800);
modal.addEventListener("close", () => {
  if (form.elements.apiKey) form.elements.apiKey.value = "";
  if (!modal.open && form.querySelector("#chatPreview")) {
    form.onsubmit = null;
    form.replaceChildren();
  }
});

function capture(value = "") {
  show(
    "添加岗位",
    field("text", "粘贴一条 HTTPS 岗位链接或分享文字", value, "area") +
      '<p class="muted">先存为待核实线索，稍后可从机会补齐。不会访问网站、联系招聘方或投递。</p>' +
      btn("delegate", "让助手核查", "", "link") +
      btn("add", "直接录入完整岗位") +
      (s.demo ? btn("demoLoop", "试一条模拟委托", "", "link") : ""),
    "收下链接",
    (x) => api("saveLink", x),
  );
  form.elements.text.focus();
}
function action(op, id) {
  const j = s.jobs?.find((k) => k.id === id),
    p = s.profile;
  if (op === "back") return modal.close();
  if (op === "go") {
    home = id === "今日";
    filter = "";
    tab = id;
    return api(home ? "today" : "read");
  }
  if (op === "refresh") return api(home ? "today" : "read");
  if (op === "status") return statusPanel();
  if (op === "demoHealth") return api(op, { fail: !healthText().bad.length });
  if (op === "inspect") return inspectPublic();
  if (op === "testModel") return api(op);
  if (op === "trialLoop") return trialLoop();
  if (op === "modelPanel") return modelPanel();
  if (op === "loadModels") return fetchModels();
  if (op === "forgetModel") return api(op);
  if (op === "demoLoop") return delegate("帮我核查这个岗位，适合就持续跟进，先别投。 " + s.loop.sample);
  if (op === "delegate") return delegate(form.elements.text.value);
  if (op === "tasks") return show("全部核查任务", loopRows(s.loop.tasks));
  if (["task", "pauseLoop", "cancelLoop", "retryLoop", "restartLoop"].includes(op)) return taskAction(op, id);
  if (op === "capture") return capture();
  if (op === "settings") {
    return show(
      "设置",
      `<p>${s.demo ? "演练 · 关闭服务后清空" : s.live ? "本机 · 已开放邮件执行" : "本机 · 外发关闭"} · 目标${esc(s.mode)}</p>
   <div class="row">${btn("modelPanel", "云端模型", "", "primary")}${btn("profile", "个人资料")}${s.mode === "运行中" ? btn("mode", "暂停", "暂停") : btn("mode", s.mode === "暂停" ? "恢复" : "启用一个月", "运行中")}${btn("mode", "全部停止", "停止", "danger")}</div>
   <p class="muted">核查模型　${s.demo ? "离线演练" : esc(s.loop.selectedModel || s.loop.model || "未配置")}</p> <p>定时巡查需单独启用。本页只读取状态。</p><div class="row">${btn("sources", "来源与收件")}${!s.demo && s.mode === "运行中" ? btn("scan", "检查已配置来源") : ""}${btn("refresh", "刷新记录")}</div>`,
    );
  }
  if (op === "leads")
    return summary.leads.length === 1
      ? action("lead", summary.leads[0].id)
      : show("待核实的岗位链接", leadRows(summary.leads));
  if (op === "lead") {
    const l = s.leads?.find((v) => v.id === id);
    if (!l) return notify("线索已变化，请刷新");
    return show(
      "补充岗位资料",
      `<p><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.url)}</a></p><small>请对照原帖填写。记录为本人补充，未自动核实。</small>` +
        field("company", "公司（必填）") +
        field("title", "职位（必填）") +
        field("jd", "岗位要求（必填）", "", "area") +
        field("city", "城市") +
        field("code", "招聘编号") +
        field("days", "每周要求天数", "", "number") +
        field("deadline", "截止时间（北京时间）", "", "datetime-local"),
      "加入机会",
      (x) => api("completeLink", { ...x, id, deadline: saved(x.deadline) }),
    );
  }
  if (op === "more")
    return show(
      "其他待决事项",
      summary.queue
        .slice(2)
        .map((d) => `<p>${btn("choose", d.title + " · " + d.reason, d.id)}</p>`)
        .join(""),
    );
  if (["choose", "proof", "defer", "restore"].includes(op)) {
    const d = [...summary.queue, ...summary.later].find((i) => i.id === id);
    if (!d) return notify("事项已变化，请刷新");
    if (op === "defer" || op === "restore") return api(op, { id, version: d.version, until: d.later });
    if (d.kind === "loop") return taskAction("task", d.id);
    if (d.kind === "mail") return action("link", d.message);
    const job = s.jobs.find((k) => k.id === d.job);
    if (op === "proof" || ["review", "days", "verify"].includes(d.kind)) return reviewPanel(d, job, op === "proof");
    if (d.kind === "approval") return action("go", "申请");
    action("update", d.job);
    form.elements.kind.value =
      { invite: "确认参加", recap: "实面复盘", follow: "复查", result: "收件" }[d.kind] || "备注";
    const context = document.createElement("p");
    context.textContent = job.title + " · " + job.company + " · " + d.reason + (d.due ? " · " + dt(d.due) : "");
    form.querySelector("h2").after(context);
    return;
  }
  if (op === "mode") {
    if (confirm(id + "求职目标？暂停或停止将撤销未用授权，不会撤回已发邮件。")) api(op, { mode: id });
    return;
  }
  if (op === "profile")
    return show(
      "个人资料",
      field("name", "姓名", p.name) +
        field("graduate", "毕业与在校情况", p.graduate) +
        field("start", "可到岗日期", p.start) +
        field("days", "每周天数", p.days, "number") +
        field("months", "可实习月数", p.months, "number") +
        field("facts", "可引用的真实项目经历，每行一条", p.facts, "area") +
        '<input type="file" accept="application/pdf" name="file"><small>保存后重建所有待审草稿，撤销未执行授权。未选新文件则保留原 PDF。</small>',
      "保存并重建",
      async (x) => {
        const { file, ...info } = x;
        if (file.size) {
          if (file.size > 5e6) return alert("PDF 超过 5 MB");
          const r = new FileReader();
          r.onload = () => api(op, { ...info, pdf: r.result.split(",")[1] });
          r.readAsDataURL(file);
        } else api(op, info);
      },
    );
  if (op === "sources")
    return show(
      "来源与异常",
      `<p>本机读取已配置来源，未接入的邮箱和站内对话需要手动登记。BOSS 仅记本人笔记。</p><pre>${esc(
        Object.entries(s.reports)
          .map(([k, v]) => k + "　" + v)
          .join("\n") || "暂无自动读取记录",
      )}</pre>` + s.inbox.map((m) => `<p>${esc(m.kind + " " + m.note)}</p>${btn("link", "指定机会", m.id)}`).join(""),
    );
  if (op === "link") {
    const m = s.inbox.find((k) => k.id === id);
    return show(
      "核实邮件与对应岗位",
      `<p>${esc(m.note)}</p><select required name="id"><option value="">选择对应岗位</option>` +
        s.jobs
          .map(
            (k) =>
              `<option value="${k.id}" ${m.job === k.id ? "selected" : ""}>${esc(k.company + " " + k.title + " " + k.code)}</option>`,
          )
          .join("") +
        '</select><select name="kind">' +
        ["备注", "收件", "邀约", "改期", "退信", "拒绝", "录用意向"]
          .map((k) => `<option ${m.kind === k ? "selected" : ""}>${k}</option>`)
          .join("") +
        "</select>" +
        field("time", "邀约或改期时间（北京时间）", localDate(m.time), "datetime-local"),
      "关联并登记",
      (x) => api("resolve", { ...x, time: saved(x.time), message: id }),
    );
  }
  if (op === "add" || op === "edit")
    return show(
      j ? "核对岗位与外发正文" : "录入机会",
      ["company", "title", "code", "source", "city", "url", "email", "days", "months"]
        .map((k, i) =>
          field(
            k,
            [
              "公司",
              "岗位",
              "招聘编号",
              "来源",
              "城市",
              "官方原文 HTTPS 链接",
              "原文明示的投递邮箱（可空）",
              "要求每周天数",
              "要求月数",
            ][i],
            j?.[k] ?? "",
            i > 6 ? "number" : "text",
          ),
        )
        .join("") +
        field("deadline", "截止时间（北京时间）", localDate(j?.deadline), "datetime-local") +
        field("jd", "岗位要求", j?.jd, "area") +
        (j ? field("body", "对外正文", j.body, "area") : ""),
      "保存",
      (x) => api(op, { ...x, id, deadline: saved(x.deadline) }),
    );
  if (op === "update")
    return show(
      "登记进展",
      '<select name="kind">' +
        [
          "备注",
          "已沟通",
          "收件",
          "邀约",
          "确认参加",
          "改期",
          "实面复盘",
          "复查",
          "停招",
          "退信",
          "拒绝",
          "录用意向",
          "已接受录用",
          "放弃",
          "区分岗位",
        ]
          .map((t) => "<option>" + t + "</option>")
          .join("") +
        "</select>" +
        field("time", "邀约、改期或复查时间（北京时间）", "", "datetime-local") +
        field("note", "回执编号、面试地点或复盘（问了什么 / 卡点 / 下次怎么答）", "", "area"),
      "登记",
      (x) => api(op, { id, ...x, time: saved(x.time) }),
    );
  if (op === "pdf") {
    const a = document.createElement("a");
    a.href = "data:application/pdf;base64," + p.pdf;
    a.download = "resume.pdf";
    a.click();
    return;
  }
  if (["details", "approve", "send"].includes(op)) {
    const review = op !== "details";
    const body =
      `<p>${esc(j.company + " · " + j.code + " · " + j.city)}</p>${j.url ? `<a href="${esc(j.url)}" rel="noreferrer noopener" target="_blank">核对原文</a>` : ""}<pre>${esc(j.jd)}</pre>${j.advice ? "<h3>本地模型建议 · 不外发</h3><p>" + esc(j.advice.gap) + "</p><p>" + esc(j.advice.practice) + "</p><small>经历原句</small><pre>" + esc(j.advice.selected.join("\n") || "缺少相关经历") + "</pre>" : ""}<p>收件地址　${esc(j.email || "需本人提交")}<br>主题　${esc(j.subject)}</p><pre>${esc(j.body)}</pre>` +
      (s.pdfHash ? btn("pdf", s.demo ? "虚构附件" : "查看当前 PDF · " + s.pdfHash) : "未上传 PDF");
    if (review)
      return show(
        j.title,
        body +
          `<p class="warn">${s.demo ? "演练不会实际发信" : "使用本机 sendmail，请核实默认发件身份"}。批准有效期 15 分钟，执行一次。</p><label><input type="checkbox" required>已核实原文、允许邮件投递、收件人和全部材料</label>`,
        op === "approve" ? "仅批准这一岗" : s.demo ? "模拟提交" : "立即发送",
        () => api(op, { id, verified: true, key: j.approval?.key }),
      );
    return show(
      j.title,
      body +
        `<details><summary>来源对照 · ${j.evidence.length} 份记录</summary>${j.evidence.map((e) => "<pre>" + esc([e.source, e.title, e.code, e.city, e.url, e.deadline, e.email, e.jd].join("\n")) + "</pre>").join("")}</details>
        ${j.follow ? "<h3>跟进草稿 · 请自行复核</h3><pre>" + esc("您好，想跟进一下" + j.title + "（" + j.code + "）的进度。如需补充材料，我可以随时提供。谢谢！") + "</pre>" : ""}
        ${j.attempt ? "<p>发送记录 " + esc(j.attempt) + " · " + esc(j.submittedTo) + "</p><pre>" + esc(j.submittedBody) + "</pre>" : ""}
        <h3>面试准备 · 最近复盘</h3><pre>${esc(
          s.jobs
            .flatMap((k) => k.rounds)
            .filter((r) => r.review)
            .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
            .slice(0, 3)
            .map((r) => r.review)
            .join("\n") || "暂无记录",
        )}</pre><small>机会编号 ${j.id} · 版本 ${j.rev}</small><pre>${esc(j.log.join("\n"))}</pre>`,
    );
  }
  api(op, { id });
}
document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-op]");
  if (!button || busy) return;
  notify("");
  const { op, id } = button.dataset;
  try {
    if (home && !s.jobs && ["proof", "choose", "details", "lead", "leads", "sources", "profile", "add"].includes(op)) {
      busy = true;
      const full = await request("read");
      if (full.revision !== summary.revision) throw Error("记录已变化，请刷新重看");
      updateView(full);
    }
    busy = false;
    action(op, id);
  } catch (error) {
    busy = false;
    problem(error);
  }
});
// This page owns the whole chat session. No transcript goes into the job ledger or browser storage.
const chatSession = { id: "", turns: [], pending: null };
const taskInput = $("#task");
function updateView(next) {
  if (chatSession.id && chatSession.id !== next.loop?.chat?.id) clearChat();
  s = next;
}
function expandChat(expanded) {
  $("#chatBody").hidden = !expanded;
  $("#chatToggle").textContent = expanded ? "收起" : "展开";
  $("#chatToggle").setAttribute("aria-expanded", String(expanded));
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
}
function clearChat() {
  chatSession.id = "";
  chatSession.turns = [];
  chatSession.pending = null;
  $("#chat").hidden = true;
  $("#chatLog").replaceChildren();
  $("#chatState").textContent = "";
  $("#chatSend").disabled = false;
  taskInput.readOnly = false;
}
$("#chatClear").onclick = () => {
  taskInput.value = "";
  clearChat();
  taskInput.focus();
  notify("已清空对话，再次发送前会重新确认");
};
$("#chatToggle").onclick = () => expandChat($("#chatBody").hidden);
function chatLine(value, question = false) {
  const line = document.createElement("p");
  line.textContent = value;
  if (question) line.className = "question";
  $("#chatLog").append(line);
}
function drawChat(message = "", error = false) {
  const label = s.loop.chat.model;
  $("#chat").hidden = false;
  $("#chatModel").textContent = "ZZ-Agent · " + label;
  $("#chatModel").title = label;
  $("#chatLog").replaceChildren();
  for (const turn of chatSession.turns) {
    chatLine(turn.question, true);
    chatLine(turn.answer);
  }
  if (chatSession.pending) chatLine(chatSession.pending.question, true);
  $("#chatState").className = error ? "warn" : "";
  $("#chatState").textContent = message;
  $("#chatSend").disabled = !!chatSession.pending;
  taskInput.readOnly = !!chatSession.pending;
  expandChat(true);
}
async function sendChat(question, connection) {
  if (chatSession.pending) return;
  if (connection !== s.loop?.chat?.id) return notify("连接已变化，请重新确认");
  chatSession.id = connection;
  const pending = { question };
  chatSession.pending = pending;
  taskInput.value = "";
  drawChat("正在等待模型回复…");
  const start = performance.now();
  try {
    const result = await request("chat", {
      confirmed: true,
      connection,
      question,
      history: chatSession.turns.slice(-3),
    });
    if (chatSession.pending !== pending) return;
    if (result.connection !== connection) throw Error("模型已变化，请刷新后重新确认");
    chatSession.turns.push({ question, answer: result.answer });
    chatSession.pending = null;
    drawChat("已回复 · " + ((performance.now() - start) / 1000).toFixed(1) + " 秒");
  } catch (error) {
    if (chatSession.pending !== pending) return;
    chatSession.pending = null;
    taskInput.value = question;
    drawChat(error instanceof TypeError ? "本机连接中断，结果未核实。请检查工作台后手动重试。" : error.message, true);
  }
  if (!modal.open && (document.activeElement === document.body || document.activeElement === taskInput))
    taskInput.focus();
}
function askChat(question) {
  notify("");
  const info = s.loop?.chat;
  if (!info || s.demo || s.loop.disabled) {
    const reason = s.demo
      ? "离线演练不会发送消息。请用「启动本机.command」连接模型。"
      : s.loop?.disabled
        ? "此服务已禁用云端模型。"
        : s.loop?.model
          ? "当前服务不支持文字对话，请用新版「启动本机.command」重新打开并配置模型。"
          : "先在设置中选择云端模型。你的问题仍保留在输入框。";
    return show(
      "消息尚未发送",
      "<p>" +
        esc(reason) +
        "</p>" +
        (!s.demo && !s.loop?.disabled ? btn("modelPanel", "云端模型设置", "", "primary") : ""),
    );
  }
  if (chatSession.id === info.id) return sendChat(question, info.id);
  show(
    "发送给当前模型？",
    `
    <div class="loopHint"><strong>${esc(info.model)}</strong><p>${esc(info.origin)}</p></div>
    <strong>本次发送的内容</strong><pre id="chatPreview">${esc(question)}</pre>
    <p>确认后，本页普通提问会发送到上面的服务，每次附带最近 3 轮问答，可能产生费用。仅用于对话，不会创建任务、设置提醒或投递。</p>
    <p class="muted">不附带个人资料、简历或岗位台账。请勿输入隐私或密钥。清空对话、刷新或更换模型后需要重新确认。</p>`,
    "确认并发送",
    () => {
      if (!modal.open || chatSession.pending) return;
      modal.close();
      sendChat(question, info.id);
    },
  );
  form.querySelector('[data-op="back"]').textContent = "仅保留草稿";
}
$("#composer").onsubmit = (e) => {
  e.preventDefault();
  const value = taskInput.value.trim();
  if (!value || chatSession.pending || modal.open) return;
  if (/https?:\/\//i.test(value)) {
    const words = value.replace(/https?:\/\/\S+/gi, "");
    if (/核查|核实|帮我看|帮我查|是否适合|跟进|匹配|适合|分析/.test(words) && !/只收藏|仅保存|只保存/.test(words))
      return delegate(value);
    return capture(value);
  }
  askChat(value);
};
$("#task").addEventListener("keydown", (e) => {
  if ((e.isComposing || e.keyCode === 229) && e.key === "Enter") e.preventDefault();
});
$("#composer").insertAdjacentHTML("afterbegin", icon("star"));
$("#composer button").innerHTML = icon("send");
$("#settings").innerHTML = icon("gear") + "设置";
function poll() {
  if (home && !document.hidden && !modal.open && !busy) api("today", {}, true);
}
setInterval(poll, 30000);
document.addEventListener("visibilitychange", poll);
api("today");
