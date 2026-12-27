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
    s = next;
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
    if (result?.job || result?.lead) {
      const full = await request("read");
      if (full.revision !== next.revision) throw Error("记录已变化，请刷新");
      s = full;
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
function capture(value = "") {
  show(
    "添加岗位",
    field("text", "粘贴一条 HTTPS 岗位链接或分享文字", value, "area") +
      '<p class="muted">先存为待核实线索，稍后可从机会补齐。不会访问网站、联系招聘方或投递。</p>' +
      btn("add", "直接录入完整岗位"),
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
  if (op === "capture") return capture();
  if (op === "settings") {
    return show(
      "设置",
      `<p>${s.demo ? "演练 · 关闭服务后清空" : s.live ? "本机 · 已开放邮件执行" : "本机 · 外发关闭"} · 目标${esc(s.mode)}</p>
   <div class="row">${btn("profile", "个人资料")}${s.mode === "运行中" ? btn("mode", "暂停", "暂停") : btn("mode", s.mode === "暂停" ? "恢复" : "启用一个月", "运行中")}${btn("mode", "全部停止", "停止", "danger")}</div>
   <p>定时巡查需单独启用。本页只读取状态。</p><div class="row">${btn("sources", "来源与收件")}${!s.demo && s.mode === "运行中" ? btn("scan", "检查已配置来源") : ""}${btn("refresh", "刷新记录")}</div>`,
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
    if (
      home &&
      !s.jobs &&
      ["proof", "choose", "details", "lead", "leads", "sources", "profile", "settings", "add"].includes(op)
    ) {
      busy = true;
      const full = await request("read");
      if (full.revision !== summary.revision) throw Error("记录已变化，请刷新重看");
      s = full;
    }
    busy = false;
    action(op, id);
  } catch (error) {
    busy = false;
    problem(error);
  }
});
$("#composer").onsubmit = (e) => {
  e.preventDefault();
  const value = $("#task").value.trim();
  if (!value) return;
  if (/https?:\/\//i.test(value)) return capture(value);
  show(
    "任务草稿",
    field("draft", "任务内容", value, "area") + "<p>仅保留在当前页面。没有安排执行时间，自动执行未启用。</p>",
    "保留在输入框",
    (x) => {
      $("#task").value = x.draft;
      modal.close();
    },
  );
};
$("#task").addEventListener("keydown", (e) => {
  if (e.isComposing && e.key === "Enter") e.preventDefault();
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
