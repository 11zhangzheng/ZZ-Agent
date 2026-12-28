// Only ordinary Q&A lives in the in-memory history. Evidence and controls never become model messages.
const taskInput = $("#task"),
  log = $("#chatLog"),
  state = $("#chatState");
let talkPosition = 0,
  conversation = crypto.randomUUID(),
  consent = "",
  historyPairs = [],
  pending = false,
  lastResult;
function updateView(next) {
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
async function lookup(plan, card, fields = {}) {
  const result = await perform(plan.cached ? "正在核对本轮引用…" : "正在核对公开岗位…", () =>
    call("lookup", { token: plan.token, ...fields }),
  );
  if (!result) {
    if (card.isConnected && !card.querySelector("button")) button(card, "重试查询", () => lookup(plan, card, fields));
    return;
  }
  if (result.kind === "select") {
    const row = result.row;
    card.innerHTML = `<b>${esc(row.company)} · ${esc(row.title)}</b><p>勾选公开职责与要求供本机复核，避免联系方式和隐私。摘录不会发送给模型。</p><div class="passages"></div>`;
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
  } else displayResult(result, card);
  bottom();
}
async function sendChat(question, connection, preview) {
  if (pending || connection !== s.loop.chat?.id) return;
  consent = connection;
  const current = conversation;
  taskInput.value = "";
  taskInput.style.height = "";
  line("question").textContent = question;
  bottom();
  const result = await perform("正在理解请求…", () =>
    call("assist", {
      scope: "assist-v1",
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
    if (result.url) {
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
  if (consent === info.id && !preview) return sendChat(question, info.id);
  show(
    "发送给当前模型？",
    `<strong>${esc(info.model)}</strong> · ${esc(info.origin)}
 <pre id="chatPreview">${esc(preview || question)}</pre>
 <p>本页提问及最近最多三轮普通问答将发送给该服务，可能产生费用。请勿输入隐私或凭据。</p>
 <p>模型每轮可选择一次只读岗位查询。本机仅自动读取已获准的来源，新链接单独确认。链接、摘录、简历和台账不会附送。持续跟进需要另行确认。</p>`,
    "确认并发送",
    () => {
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
