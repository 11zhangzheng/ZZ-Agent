// Only ordinary Q&A lives in the in-memory history. Evidence and controls never become model messages.
const taskInput = $("#task"),
  log = $("#chatLog"),
  state = $("#chatState");
let talkPosition = 0,
  conversation = crypto.randomUUID(),
  consent = "",
  publicWeb = false,
  historyPairs = [],
  pending = false,
  lastResult;
function updateView(next) {
  if (next.mode === "停止") publicWeb = false;
  if (consent && consent !== next.loop?.chat?.id) clearChat();
  s = next;
}
function setPage() {
  $("main").classList.toggle("talk", talking);
  if (!talking) delete $("#nav").dataset.talk;
  $("#app").hidden = talking;
  $("#topbar").hidden = !talking;
  if (!talking) $("#following").hidden = true;
  $("#dock").hidden = $("#chat").hidden = !talking;
}
function scheduleText() {
  const tick = s.loop.lastTick;
  if (s.mode === "停止") return "紧急停止中，需在设置解除";
  if (s.loop.disabled || tick?.disabled) return "单岗复查已禁用";
  if (!tick) return "后台未核实，需启用本机定时巡查";
  return (tick.failed || Date.now() - tick.at > 2400000 ? "后台未核实 · " : "") + "最近周期检查 " + dt(tick.at);
}
function renderHome() {
  setPage();
  const unread = s.loop.tasks.filter((t) => t.watch?.events.some((e) => !e.seen));
  const active = s.loop.tasks.filter((t) => t.phase === "tracking");
  const badge = unread.length || active.length;
  const nav =
    iconBtn("newChat", "新对话", "plus", "", "sel") +
    `<button type="button" data-op="tasks" aria-label="任务">${icon("tasks")}任务${badge ? `<span class="count" title="${unread.length ? "未读任务" : "正在跟进"}">${badge}</span>` : ""}</button>
     <button type="button" disabled title="对话仅保留在本页">${icon("clock")}历史记录<small>未开放</small></button>`;
  if ($("#nav").dataset.talk !== nav) {
    $("#nav").innerHTML = nav;
    $("#nav").dataset.talk = nav;
  }
  const following = $("#following");
  const rows = active
    .map(
      (t) =>
        `<button data-op="task" data-id="${esc(t.id)}" title="${esc(t.title)}"><span>${esc(t.title)}</span></button>`,
    )
    .join("");
  following.hidden = !rows;
  if (following.dataset.rows !== rows) {
    following.innerHTML = "<p>正在跟进</p>" + rows;
    following.dataset.rows = rows;
  }
  const model = $("#chatModel");
  const modelName = s.demo
    ? "离线演练"
    : s.loop.disabled
      ? "模型已禁用"
      : s.loop.chat
        ? s.loop.chat.model + (s.loop.chat.textOnly ? " · 仅文字" : "")
        : "连接模型";
  model.title = "模型设置 · " + modelName;
  model.setAttribute("aria-label", model.title);
  model.innerHTML =
    icon("sliders") +
    (s.loop.chat && !s.loop.chat.textOnly ? "" : `<span>${s.loop.chat?.textOnly ? "仅文字" : esc(modelName)}</span>`);
  const alerts = unread.map((t) =>
    btn("task", t.title + " · " + t.watch.events.filter((e) => !e.seen).at(-1).text, t.id, "compact"),
  );
  if (s.mode === "停止") alerts.unshift(btn("settings", "已紧急停止 · 查看设置", "", "warn"));
  if (s.demo) alerts.unshift(btn("go", "演练数据 · 进入求职工作台", "今日"));
  const updates = $("#updates");
  if (updates.dataset.snapshot !== alerts.join("")) {
    updates.dataset.snapshot = alerts.join("");
    updates.innerHTML = alerts.join("");
  }
  for (const card of log.querySelectorAll("[data-watch]")) {
    const t = s.loop.tasks.find((t) => t.id === card.dataset.watch);
    if (t)
      card.textContent =
        phaseLabel[t.phase] +
        (card.dataset.latest === t.reason ? "" : " · " + t.reason) +
        (t.next ? " · 计划 " + dt(t.next) : "");
  }
  for (const note of log.querySelectorAll(".schedule")) note.textContent = scheduleText();
}
function watchPanel(t) {
  const w = t.watch;
  const { evidence, trail } = taskHistory(t);
  const controls = [
    btn("resumeChat", w.needsReview ? "在对话中重新核对" : "在对话中查看", t.id, "link"),
    btn("go", "求职工作台", "今日", "link"),
  ];
  if (!["cancelled", "done"].includes(t.phase)) {
    if (t.phase !== "paused") controls.push(btn("pauseLoop", "暂停", t.id));
    if (!w.needsReview && s.mode !== "停止" && !s.loop.disabled && (t.phase !== "running" || t.expires <= Date.now()))
      controls.push(btn("retryLoop", t.phase === "paused" ? "恢复并复查" : "立即复查", t.id, "primary"));
    controls.push(btn("cancelLoop", "取消跟进", t.id, "danger"));
  }
  show(
    "单岗跟进 · " + phaseLabel[t.phase],
    `<h3>${esc(t.title)} · ${esc(w.code)}</h3>
 <div class="loopHint">${esc(t.reason)}<p>${t.next ? (t.next < Date.now() ? "计划已到期 " : "下次计划 ") + dt(t.next) : "暂无下次计划"} · ${esc(scheduleText())}</p></div>
 <p>已于 ${dt(w.confirmedAt)} 授权，仅复查<a href="${esc(w.url)}" target="_blank" rel="noopener noreferrer">此公开岗位</a>，不投递。</p>
 <div class="row">${controls.join("")}</div>
 ${
   w.events.length
     ? "<h3>任务动态</h3>" +
       w.events
         .slice()
         .reverse()
         .map((e) => "<p>" + (e.seen ? "" : "● ") + esc(e.text) + " · " + dt(e.at) + "</p>")
         .join("")
     : ""
 }
 ${w.events.some((e) => !e.seen) ? btn("markSeen", "标为已读", t.id) : ""}
 <h3>最近核实的证据</h3>${evidence}<ol class="trace">${trail}</ol><small>任务编号 ${esc(t.id)}</small>`,
  );
  modal.classList.add("drawer");
}
function resumeChat(id) {
  const t = s.loop.tasks.find((t) => t.id === id);
  if (!t?.watch || pending) return notify("请等待当前请求完成后重试");
  const w = t.watch;
  modal.close();
  talking = home = true;
  const card = line("queryCard");
  card.innerHTML = `<small>来自本机任务 · ${dt(w.confirmedAt)} 授权</small><h3>${esc(t.title)} · ${esc(w.code)}</h3>
 <p data-watch="${esc(id)}"></p><small class="schedule"></small>
 ${w.events
   .slice(-3)
   .map((e) => "<p>" + dt(e.at) + " · " + esc(e.text) + "</p>")
   .join("")}
 ${btn("task", "查看证据和任务设置", id, "link")}`;
  card.querySelector("[data-watch]").dataset.latest = w.events.at(-1)?.text || "";
  if (w.needsReview) card.insertAdjacentHTML("beforeend", "<p>原证据无法继续使用。请重新核对来源，确认后再恢复。</p>");
  button(card, "填写复查请求", () => {
    if (taskInput.value.trim()) return notify("请先处理输入框中的草稿");
    taskInput.value = "帮我核对这个岗位 " + (w.configured && !w.needsReview ? w.code : w.url);
    taskInput.dispatchEvent(new Event("input"));
    taskInput.focus();
  });
  lastResult = undefined;
  renderHome();
  bottom();
  api("today");
}
async function markSeen(id) {
  try {
    const events = s.loop.tasks.find((t) => t.id === id).watch.events.map((e) => e.id);
    await request("seen", { id, events });
    await api(home ? "today" : "read");
  } catch (e) {
    problem(e);
  }
}
function clearChat() {
  request("clearTurns", { conversation }).catch(() => notify("已清空本页，本机临时查询将在十分钟内过期"));
  conversation = crypto.randomUUID();
  historyPairs = [];
  consent = "";
  publicWeb = false;
  lastResult = undefined;
  log.replaceChildren();
  taskInput.value = "";
  taskInput.style.height = "";
  taskInput.placeholder = "问小诺，或交代一件事…";
  $("main").classList.add("empty");
  setStatus("");
  notify("已开启新对话，已确认的任务仍保留");
}
function setStatus(text, error = false) {
  state.textContent = text;
  if (text && !error) state.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true"><use href="#mark"/></svg>');
  state.className = error ? "warn" : "";
  pending = !!text && !error;
  taskInput.readOnly = $("#chatSend").disabled = pending;
}
function bottom() {
  if (talking) $("#scroll").scrollTop = $("#scroll").scrollHeight;
}
function line(cls = "reply") {
  $("main").classList.remove("empty");
  const node = document.createElement("div");
  node.className = cls;
  taskInput.placeholder = "继续提问，或交代一件事…";
  if (cls === "question") log.append(node);
  else {
    const message = document.createElement("div");
    message.className = "assistantMessage";
    message.innerHTML = '<div class="byline"><svg aria-hidden="true"><use href="#mark"/></svg>小诺</div>';
    message.append(node);
    log.append(message);
  }
  return node;
}
// Small non-recursive Markdown subset. Model text never reaches the HTML parser.
function markdown(node, value) {
  let code = null,
    list = null;
  for (const row of value.split("\n")) {
    if (row.startsWith("```")) {
      if (code) code = null;
      else {
        code = document.createElement("pre");
        node.append(code);
      }
      list = null;
      continue;
    }
    if (code) {
      code.append(row + "\n");
      continue;
    }
    const prefix = row.match(/^(?:[-*] |\d+\. |#{1,3} |> )/);
    const lead = prefix?.[0] || "";
    const type = /^[-*]/.test(lead) ? "ul" : /^\d/.test(lead) ? "ol" : "";
    if (!type) list = null;
    else if (list?.localName !== type) {
      list = document.createElement(type);
      node.append(list);
    }
    const part = document.createElement(type ? "li" : lead.startsWith("#") ? "h3" : lead ? "blockquote" : "p");
    for (const chunk of row
      .slice(lead.length)
      .split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g)
      .entries()) {
      const [i, text] = chunk;
      if (i % 2 === 0) {
        part.append(text);
        continue;
      }
      const tag = text.startsWith("`") ? "code" : text.startsWith("**") ? "strong" : "i";
      const mark = document.createElement(tag),
        n = tag === "strong" ? 2 : 1;
      mark.textContent = text.slice(n, -n);
      part.append(mark);
    }
    (list || node).append(part);
  }
}
function button(node, label, fn, primary = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (primary) b.className = "primary";
  b.onclick = () => {
    if (!pending) fn();
  };
  node.append(b);
}
function call(op, extra) {
  return request(op, { conversation, connection: consent, ...extra });
}
async function perform(message, work) {
  const current = conversation;
  setStatus(message);
  bottom();
  try {
    const result = await work();
    if (current !== conversation) return;
    setStatus("");
    return result;
  } catch (error) {
    if (current !== conversation) return;
    setStatus(error instanceof TypeError ? "连接中断，结果未核实。请先打开任务核对。" : error.message, true);
    bottom();
  }
}
function displayResult(result, card) {
  const { token, evidence: e, url, code } = result;
  lastResult = token;
  const ended = e.closed || (e.deadline && e.deadline <= Date.now());
  const time = new Date(e.at).toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  });
  const location = e.city && e.city !== "待核实" ? "工作地点在" + e.city : "";
  const conditions =
    location + (location ? "，" : "") + (e.days ? "每周至少到岗 " + e.days + " 天。" : "未能核实每周到岗天数。");
  const conclusion = e.closed ? "来源已标记该岗位关闭。" : ended ? "这个岗位已截止。" : conditions;
  const job = esc(e.company) + " · " + esc(e.title);
  card.classList.add("verified");
  card.innerHTML = `<div class="verifiedAt" title="${dt(e.at)} 北京时间">${icon("checked")}已核对公开岗位 · ${esc(time)}</div>
  <p class="finding">${!result.offer || ended ? job + "<br>" : ""}${esc(conclusion)}${e.deadline && !ended ? " 截止时间为 " + dt(e.deadline) + "（北京时间）。" : ""}</p>
  <details class="evidence"><summary>${icon("link")}查看来源</summary>
    <p>${job} · ${esc(code)} · ${esc(e.city)}</p>
    <small>核实于 ${dt(e.at)}（北京时间） · ${e.deadline ? dt(e.deadline) + " 截止" : "截止时间未核实"}</small>
    <blockquote>${esc(e.text)}</blockquote><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a></details>`;
  if (result.existing) card.insertAdjacentHTML("beforeend", btn("task", "查看原任务", result.existing, "link"));
  if (!result.offer || ended) return;
  const choice = document.createElement("div");
  choice.className = "choice";
  choice.innerHTML = `<div class="choiceHead"><span class="calendar">${icon("cal")}</span><div>
  <b>${result.replace ? "重新授权并转换原任务" : "持续跟进"}</b>
  <p>${job}</p><p>每天复查此页，有变化时提醒</p></div></div>
  <small>截止、关闭或取消后停止。仅复查，不投递。</small>
  <small class="schedule">${esc(scheduleText())}</small>`;
  card.querySelector("details").before(choice);
  button(
    choice,
    result.replace ? "确认重新跟进" : "确认跟进",
    async () => {
      const receipt = await perform("正在复核来源并保存任务…", () => call("confirmFollow", { token, confirmed: true }));
      if (!receipt) return;
      choice.classList.add("decided");
      choice.innerHTML = `<b>${job}</b><p data-watch="${esc(receipt.task)}">已保存跟进</p><small class="schedule">${esc(scheduleText())}</small>${btn("task", "任务详情 · " + receipt.task.slice(0, 8), receipt.task, "link")}`;
      await api(home ? "today" : "read");
    },
    true,
  );
  button(choice, "仅查这次", async () => {
    if (await perform("正在结束查询…", () => call("dismiss", { token }))) {
      choice.classList.add("decided");
      choice.innerHTML = `<b>${job}</b><p>仅查这次，未新增任务。</p>`;
      if (lastResult === token) lastResult = undefined;
    }
  });
}
function searchLink(item) {
  return `<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${icon("link")} ${esc(new URL(item.url).pathname.slice(1))}</a>`;
}
function searchPrompt(plan, card) {
  lastResult = undefined;
  const { keyword, city, internship } = plan.query;
  card.classList.add("discovery");
  card.innerHTML = `<b>搜索公开招聘页</b><p>${esc(keyword)} · ${esc(city || "不限地点")}${internship ? " · 本机筛选实习" : ""}</p>
  <small>向 SmartRecruiters 发送上方关键词和城市，搜索 ${esc(plan.boards.join("、"))} 的公开岗位。每家最多取前 20 条，展示最多 5 条线索，详情由你确认后读取。</small>
  <small>仅搜索这一次，不创建定时任务。卡片 10 分钟内有效。</small>`;
  const cancel = async () => {
    if (await perform("正在结束…", () => call("dismiss", { token: plan.token })))
      card.textContent = "已取消，未读取岗位详情。";
  };
  button(
    card,
    "确认搜索",
    async () => {
      const result = await perform("正在搜索企业公开岗位…", () =>
        call("searchJobs", { token: plan.token, authorized: true }),
      );
      if (!result) return;
      const { candidates, failed, limited } = result;
      const warning =
        (failed.length ? "未能搜索 " + failed.join("、") + "。" : "") + (limited ? "只展示部分线索。" : "");
      if (!candidates.length) {
        card.textContent =
          warning +
          (failed.length === plan.boards.length
            ? "本次搜索失败，请稍后重试。"
            : "已搜索的企业列表中未找到可展示的公开线索。");
        return;
      }
      card.innerHTML = `<b>找到 ${candidates.length} 条线索，尚未核实</b>
      <small>${esc(warning)}请勾选允许本机读取的公开页面。使用隔离的 Chrome 阅读网页副本，不携带登录信息，不向模型发送原文。</small>`;
      candidates.forEach((item, i) => {
        card.insertAdjacentHTML(
          "beforeend",
          `<div class="leadRow"><label><input type="checkbox" value="${i}"> ${esc(item.company)} · ${esc(item.title)}</label>
      <small>${esc([item.city, item.employment].filter(Boolean).join(" · "))}</small>${searchLink(item)}</div>`,
        );
      });
      button(
        card,
        "读取所选页面",
        async () => {
          const selected = [...card.querySelectorAll("input:checked")].map((el) => Number(el.value));
          if (!selected.length) return notify("请先勾选允许读取的岗位");
          const boxes = card.querySelectorAll("input");
          boxes.forEach((el) => (el.disabled = true));
          const pages = await perform("正在核对 " + selected.length + " 个公开页面…", () =>
            call("readJobs", { token: plan.token, authorized: true, selected }),
          );
          boxes.forEach((el) => (el.disabled = false));
          if (!pages) return;
          const reviews = pages.reviews;
          const matches = reviews.filter(({ summary: s }) => s && !s.issues.length && s.status !== "已结束");
          const failures = reviews.filter((item) => item.error).length;
          card.innerHTML = `<b>${matches.length ? matches.length + " 条符合检索条件，请核对招聘状态" : failures === reviews.length ? "未能核实所选岗位" : "已核对的页面中暂无确定匹配"}</b>
      <small>${esc(warning)}已读取 ${reviews.length - failures} 页${failures ? "，另有 " + failures + " 页未核实" : ""}。仅核对所选来源，未启动持续跟进。</small>`;
          const skipped = candidates.filter((_, i) => !selected.includes(i));
          const rest = reviews.filter((item) => !matches.includes(item));
          for (const item of matches) showReview(card, item);
          if (rest.length || skipped.length) {
            const details = document.createElement("details");
            details.open = !matches.length;
            details.innerHTML = "<summary>其他线索、已结束或未核实（" + (rest.length + skipped.length) + "）</summary>";
            for (const item of rest) showReview(details, item);
            for (const candidate of skipped) showReview(details, { candidate, error: "未授权读取" });
            card.append(details);
          }
          card.parentElement.scrollIntoView({ block: "start" });
        },
        true,
      );
      button(card, "取消", cancel);
      card.parentElement.scrollIntoView({ block: "start" });
    },
    true,
  );
  button(card, "取消", cancel);
}
function showReview(parent, { summary: s, error, candidate, jd, token }) {
  const node = document.createElement("div");
  node.className = "leadRow";
  parent.append(node);
  const item = s || candidate;
  node.innerHTML = `<strong>${esc(item.company)} · ${esc(item.title)}</strong>`;
  if (!s) {
    node.insertAdjacentHTML("beforeend", `<small>${esc(error)} · 仅搜索线索</small>${searchLink(item)}`);
    return;
  }
  node.insertAdjacentHTML(
    "beforeend",
    `<p>${esc([s.status, s.conflict || s.city, s.employment || (s.internship ? "实习" : "性质待核实")].join(" · "))}</p>
    ${s.issues.length ? "<small>" + esc(s.issues.join("、")) + "</small>" : ""}
    <small>${s.schedule ? "到岗原文 · " + esc(s.schedule) : "每周到岗天数待核实"}</small>
    ${s.excerpt ? "<blockquote>" + esc(s.excerpt) + "</blockquote>" : ""}
    <small>${s.notice ? "页面显示「" + esc(s.notice) + "」 · " : ""}${s.deadline ? "截止 " + dt(s.deadline) + " · " : ""}读取于 ${dt(s.at)}（北京时间）</small>
    ${searchLink(s)}`,
  );
  if (token)
    button(node, "核对原文与跟进选项", () => {
      const card = line("queryCard");
      selectPassages({ token }, card, { ...s, jd });
      card.parentElement.scrollIntoView({ block: "start" });
    });
}
function selectPassages(plan, card, row) {
  card.innerHTML = `<b>${esc(row.company)} · ${esc(row.title)}</b><p>勾选原文后，本机会再次读取该页并核对摘录。请避开联系方式和隐私。摘录不会发送给模型。</p><div class="passages"></div>`;
  const parts = row.jd
    .split(/[。；\n]+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 4 && p.length <= 1600);
  for (const p of parts) {
    const label = document.createElement("label");
    label.innerHTML = '<input type="checkbox"> ' + esc(p);
    card.querySelector(".passages").append(label);
  }
  if (!parts.length) card.append("没有可核实的短句，请手动核对。");
  else
    button(
      card,
      "核对选中摘录",
      () =>
        lookup(plan, card, {
          reviewed: true,
          passages: [...card.querySelectorAll("input")].flatMap((input, i) => (input.checked ? [parts[i]] : [])),
        }),
      true,
    );
}
async function lookup(plan, card, fields = {}) {
  const result = await perform(plan.cached ? "正在核对本轮引用…" : "正在核对公开岗位…", () =>
    call("lookup", { token: plan.token, ...fields }),
  );
  if (!result) {
    if (card.isConnected && !card.querySelector("button")) button(card, "重试查询", () => lookup(plan, card, fields));
    return;
  }
  if (result.kind === "select") {
    selectPassages(plan, card, result.row);
  } else displayResult(result, card);
  bottom();
}
function dailyScope(plan) {
  return (
    (plan.days ? "仅收录注明每周天数的岗位。" : "未注明天数的岗位也会收录。") +
    "千帆标准版、百度校园招聘" +
    (plan.boards.length ? "、SmartRecruiters（" + plan.boards.join("、") + "）" : "") +
    "。每天最多 1 次千帆查询和 8 次详情读取，可能产生费用。不调用模型，不投递或发信。"
  );
}
function dailyPanel(t) {
  const d = t.daily;
  const ended = ["done", "cancelled"].includes(t.phase);
  const controls = [];
  if (!ended) {
    if (t.phase !== "paused") controls.push(btn("dailyPause", "暂停", t.id));
    else if (s.mode !== "停止" && s.loop.webSearch && Date.now() < d.until)
      controls.push(btn("dailyResume", "恢复", t.id, "primary"));
    controls.push(btn("dailyCancel", "取消任务", t.id, "danger"));
  }
  if (t.watch.events.some((e) => !e.seen)) controls.push(btn("markSeen", "标为已读", t.id));
  show(
    "每日搜岗 · " + phaseLabel[t.phase],
    `<h3>${esc(t.title)}</h3>
    <div class="loopHint">${esc(t.reason)}
    <p>${t.next && t.phase !== "running" ? (t.next <= Date.now() ? "计划已到期 " : "下次计划 ") + dt(t.next) : t.phase === "running" ? "本轮执行中" : "暂无下次计划"} · 北京时间</p>
    <small>${ended ? "授权已结束，仅保留历史记录" : (s.mode === "停止" ? "已紧急停止" : !s.loop.webSearch ? "本机搜索配置不可用" : "本机服务运行时检查，离线期间不能保证覆盖") + " · 授权至 " + dt(d.until)}</small></div>
    <div class="row">${controls.join("")}</div>
    <details><summary>授权范围与记录</summary><p>仅按卡片中的条件搜索，其他要求不会自动沿用。${esc(dailyScope(d))}</p>
    <p>确认于 ${dt(t.watch.confirmedAt)} · 更改筛选条件请取消后重新委托。</p></details>
    <h3>岗位记录 · ${d.results.length}</h3>
    <div class="discovery">${d.results.map((r) => sourceRow(r, r.at > t.watch.confirmedAt ? "后续发现 · " : "初次查询 · ")).join("") || "<p>暂无已核实岗位</p>"}</div>
    <h3>任务动态</h3>
    ${t.watch.events
      .slice()
      .reverse()
      .map((e) => "<p>" + (e.seen ? "" : "● ") + esc(e.text) + " · " + dt(e.at) + "</p>")
      .join("")}
    <small>最近尝试 ${d.lastAttempt ? dt(d.lastAttempt) : "尚未执行"} · 最近成功 ${d.success ? dt(d.success) : "暂无"}</small>
    ${d.runs.map((r) => `<details><summary>${dt(r.at)} · ${esc(r.summary)}</summary>${executionLog(r.log)}</details>`).join("")}`,
  );
  modal.classList.add("drawer");
}
function offerDaily(card, result) {
  const { token, daily } = result;
  const choice = document.createElement("div");
  choice.className = "choice";
  choice.innerHTML = `<div class="choiceHead"><span class="calendar">${icon("cal")}</span><div>
    <b>每日搜岗 · ${esc(daily.title)}</b><p>北京时间每天 09:00 · 持续 30 天</p>
    <p>发现新岗位或遇到阻塞时提醒你。</p></div></div>
    <small>仅按卡片中的条件搜索，其他要求不会自动沿用。${esc(dailyScope(daily))}</small>
    <small>关闭对话后授权仍有效，需保持本机服务运行或另配巡查。可随时暂停或取消。</small>`;
  card.prepend(choice);
  button(
    choice,
    "确认每日搜索",
    async () => {
      const receipt = await perform("正在保存每日任务…", () => call("confirmDaily", { token, confirmed: true }));
      if (!receipt) return;
      choice.classList.add("decided");
      choice.innerHTML = `<b>每日搜岗 · ${esc(daily.title)}</b><p data-watch="${esc(receipt.task)}">已保存每日任务</p>${btn("task", "查看任务与证据", receipt.task, "link")}`;
      await api(home ? "today" : "read");
    },
    true,
  );
  button(choice, "仅查这次", async () => {
    if (await perform("正在结束查询…", () => call("dismiss", { token }))) choice.textContent = "仅查这次，未新增任务。";
  });
}
function executionLog(log) {
  return log
    .map((e) => `<small>${esc(dt(e.at))} · ${esc(e.action)} · ${esc(e.target)} · ${esc(e.outcome)}</small>`)
    .join("");
}
function sourceRow(source, label = "") {
  return `<div class="leadRow"><strong>${esc(source.title)}</strong>
    ${source.facts ? "<p>" + esc(source.facts.join(" · ")) + "</p>" : ""}
    <blockquote>${esc(source.quote)}</blockquote>
    <small>${label}核实于 ${dt(source.at)}（北京时间）</small>
    <a target="_blank" rel="noopener noreferrer" href="${esc(source.url)}">${icon("link")} ${esc(new URL(source.url).hostname)} · 查看原文</a></div>`;
}
function showWeb(result) {
  lastResult = undefined;
  const card = line("queryCard");
  card.classList.add("discovery");
  const { sources, discovered, attempted, log } = result;
  card.innerHTML = `<b>${sources.length ? "已核实 " + sources.length + " 个来源" : "本次未取得符合条件的可核实结果"}</b>
    <small>发现 ${discovered} 条线索 · 尝试读取 ${attempted} 页${result.daily ? "" : " · 仅本次查询"}</small>`;
  if (result.answer) {
    const paragraph = document.createElement("p");
    paragraph.textContent = result.answer;
    card.append(paragraph);
  }
  for (const source of sources) card.insertAdjacentHTML("beforeend", sourceRow(source));
  if (result.daily) offerDaily(card, result);
  card.insertAdjacentHTML(
    "beforeend",
    `<details ${!sources.length ? "open" : ""}><summary>搜索范围与执行记录</summary>
   ${executionLog(log)}</details>`,
  );
  card.parentElement.scrollIntoView({ block: "start" });
}
async function sendChat(question, connection, preview) {
  if (pending || connection !== s.loop.chat?.id) return;
  consent = connection;
  const current = conversation;
  taskInput.value = "";
  taskInput.style.height = "";
  line("question").textContent = question;
  bottom();
  const result = await perform(publicWeb ? "正在处理请求，可按授权检索和核对公开页面…" : "正在理解请求…", () =>
    call("assist", {
      scope: "assist-v1",
      publicWeb,
      confirmed: true,
      question,
      preview,
      history: historyPairs.slice(-3),
      last: lastResult,
    }),
  );
  if (!result) {
    if (current === conversation) taskInput.value = question;
    return;
  }
  if (result.kind === "web") {
    api("today", {}, true);
    showWeb(result);
    if (!result.daily && /每天|每日|天天/.test(question) && /实习/.test(question))
      setStatus(
        "仅完成本次请求，未创建每日任务。请确认已连接千帆，并指定一个城市和一个实习方向，暂不支持自定义时间或天数上限。",
        true,
      );
    return;
  }
  if (result.kind === "answer") {
    if (!preview) historyPairs.push({ question, answer: result.answer });
    const reply = line();
    markdown(reply, result.answer);
    reply.insertAdjacentHTML(
      "beforeend",
      result.textOnly ? "<small>当前模型仅支持文字 · 未执行操作</small>" : "<small>模型回答 · 未执行操作</small>",
    );
  } else {
    const card = line("queryCard");
    card.dataset.turn = result.turnId;
    if (result.kind === "search") searchPrompt(result, card);
    else if (result.url) {
      card.innerHTML = `<b>允许本机读取此公开招聘页？</b><p>${esc(result.url)}</p><small>不携带登录信息。请勿授权含私人信息或凭据的地址。</small><br>`;
      button(card, "允许读取", () => lookup(result, card, { authorized: true }), true);
    } else if (result.choices) {
      card.textContent = "找到多个来源，请选择要核对的岗位。";
      result.choices.forEach((c, choice) =>
        button(card, c.company + " · " + c.url, () => lookup(result, card, { choice })),
      );
    } else {
      card.textContent = "模型已选择单岗查询";
      await lookup(result, card);
    }
  }
  bottom();
  if (talking && !modal.open && [document.body, taskInput, $("#chatSend")].includes(document.activeElement))
    taskInput.focus({ preventScroll: true });
}
$("#composer").onsubmit = async (e) => {
  e.preventDefault();
  const question = taskInput.value.trim(),
    info = s.loop?.chat;
  if (!question || pending || modal.open) return;
  if (!info || s.demo || s.loop.disabled) return modelPanel();
  let preview;
  if (/https?:\/\//i.test(question)) {
    const safe = await perform("正在本机检查链接…", () => request("previewQuestion", { conversation, question }));
    if (!safe) return;
    preview = safe.question;
  }
  const dailyRequest =
    /每天|每日|天天/.test(question) && /实习/.test(question) && /查|找|搜|寻|看看|推荐/.test(question);
  if (consent === info.id && !preview && !(dailyRequest && !publicWeb && s.loop.webSearch))
    return sendChat(question, info.id);
  const canSearch = !info.textOnly && (s.loop.webSearch || s.loop.boards) && s.mode !== "停止";
  show(
    "发送给当前模型？",
    `<strong>${esc(info.model)}</strong> · ${esc(info.origin)}
 <pre id="chatPreview">${esc(preview || question)}</pre>
 ${dailyRequest ? "<p>" + (canSearch && s.loop.webSearch ? "请勾选联网授权以先查一次。之后可单独确认每日搜索。" : "当前无法创建每日搜索，请核对模型的工具支持、百度搜索配置和停止状态。") + "</p>" : ""}
 <p>本页提问及最近最多三轮普通问答将发送给该服务，可能产生费用。请勿输入隐私或凭据。</p>
 ${
   canSearch
     ? `<label><input type="checkbox" name="publicWeb" ${publicWeb ? "checked" : ""}> 允许本对话按需联网核实公开信息</label>
 <p class="muted">${s.loop.webSearch ? "百度千帆可搜索公开网页，查实习时也会检索百度校园招聘。" : ""}${s.loop.boards ? "SmartRecruiters 仅搜索已配置的企业岗位。" : ""}每次最多 3 轮搜索、8 个页面、8 次模型调用，可能产生费用。允许调整关键词、读取搜索结果及你提供的公开链接，并向当前模型发送标题与公开摘录。新对话撤销本次联网授权，已确认的任务不受影响。</p>`
     : ""
 }
 <p>未授权时只核查已批准的来源，新链接单独确认。不会附送简历或台账。持续跟进需另行确认。</p>`,
    "确认并发送",
    (data) => {
      publicWeb = !!canSearch && data.publicWeb === "on";
      modal.close();
      sendChat(question, info.id, preview);
    },
  );
};
taskInput.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
};
taskInput.oninput = () => {
  taskInput.style.height = "auto";
  taskInput.style.height = Math.min(160, taskInput.scrollHeight) + "px";
};
$("#examples").innerHTML = icon("preview") + "<span>演示预览</span>";
$("#addLead").innerHTML = icon("plus");
$("#chatSend").innerHTML = icon("send");
$("#settings").innerHTML = icon("gear") + "设置";
function poll() {
  if (home && !document.hidden && !modal.open && !busy) api("today", {}, true);
}
setInterval(poll, 30000);
document.addEventListener("visibilitychange", poll);
api("today");
