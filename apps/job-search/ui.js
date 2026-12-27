const $ = (s) => document.querySelector(s),
  app = $("#app"),
  modal = $("dialog"),
  form = $("form");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const secret = location.hash.slice(1) || sessionStorage.zz;
history.replaceState(null, "", "/");
sessionStorage.zz = secret;
let s,
  tab = "待审阅",
  filter = "";
const dt = (t) => (t ? new Date(t).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "未指定");
const btn = (op, title, id = "", style = "") =>
  `<button type="button" class="${style}" data-op="${op}" data-id="${esc(id)}">${esc(title)}</button>`;
async function api(op, x = {}) {
  const response = await fetch("/api", {
    method: "POST",
    headers: { Authorization: "Bearer " + secret },
    body: JSON.stringify({ ...x, op, revision: s?.revision }),
  });
  const next = await response.json();
  if (!response.ok) {
    alert(next.error);
    return;
  }
  s = next;
  modal.close();
  draw();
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
  $("#mode").textContent =
    (s.demo ? "演练 · 虚构数据" : s.live ? "已开放邮件执行" : "本机 · 外发关闭") + " / " + s.mode;
  const rows = s.jobs;
  app.innerHTML = `<div class="eyebrow">BEIJING　 /　 INTERNSHIP</div><div class="row"><h1>Agent Harness 实习</h1><div class="push">${btn("profile", "个人资料")} ${btn("add", "＋ 录入机会", "", "primary")}</div></div>
 <div class="muted">北京时间 · ${s.end ? "发现期至 " + dt(s.end) : "尚未开始搜索期"} · ${s.demo ? "所有提交均为本机模拟，关闭进程即清空" : "定时检查需单独启动 Autoloop 规则"}</div>
 <div class="stats">${metrics(rows)
   .map(([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`)
   .join("")}</div>
 <div class="row">${s.mode === "运行中" ? btn("mode", "暂停", "暂停") : btn("mode", s.mode === "暂停" ? "恢复" : "启用一个月", "运行中")}${btn("mode", "全部停止", "停止", "danger")}${s.demo ? "" : btn("scan", "检查已配置来源")}<span class="push">${btn("sources", "来源与异常 · " + s.inbox.length)}</span></div>
 ${s.alerts.length ? `<div class="warn">需要留意　${s.alerts.map((a) => btn("details", rows.find((j) => j.id === a.job).title + " · " + a.label, a.job)).join(" ")}</div>` : ""}
 <nav>${["待审阅", "待跟进", "面试日程", "复盘", "全部"].map((t) => btn("tab", t, t, t === tab ? "sel" : "")).join("")}</nav>
 <input id="search" placeholder="按公司、职位、来源、方向或进度筛选" value="${esc(filter)}"><div id="list"></div>`;
  $("#search").oninput = (e) => {
    filter = e.target.value;
    list();
  };
  list();
}
function list() {
  const rows = s.jobs
    .filter((j) =>
      [j.title, j.company, j.group, j.status, j.aliases.join("")].join("").toLowerCase().includes(filter.toLowerCase()),
    )
    .filter((j) =>
      tab === "待审阅"
        ? j.status === "待审" && !j.closed && j.group !== "已过滤"
        : tab === "待跟进"
          ? !["待审", "放弃", "拒绝", "已接受录用"].includes(j.status)
          : tab === "面试日程"
            ? j.rounds.length
            : tab === "复盘"
              ? j.rounds.length
              : true,
    );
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
        const r = j.rounds.at(-1),
          exp = j.deadline && Date.parse(j.deadline) <= Date.now();
        return `<article><div class="row"><em>${j.group}</em><small>${esc(j.company)} · ${esc(j.city)} · ${esc(j.aliases.join(" / "))}</small><b class="push">${esc(j.status)}${j.approval ? " · 已批准待执行" : ""}</b></div>
 <div class="row"><h3>${esc(j.title)}</h3><small>${esc(j.code)}</small></div><p>${esc(j.reason)}</p>
 <p class="muted">${j.closed ? "已停招" : exp ? "已过截止" : "截止 " + dt(j.deadline)}${j.follow ? "　复查 " + dt(j.follow) : ""}${j.duplicate ? "　疑似重复，请核对" : ""}${j.conflict ? "　来源有更新，请在详情核对后修改材料" : ""}</p>
 ${r ? `<p>第 ${j.rounds.length} 轮 · ${dt(r.time)}　${esc(r.note)}</p>` : ""}
 ${tab === "复盘" ? j.rounds.map((r) => `<pre>${esc(r.review || "尚未记录复盘")}</pre>`).join("") : ""}
 <div class="row">${btn("details", "详情与记录", j.id)}${btn("update", "登记进展", j.id)}
 ${j.status === "待审" ? btn("edit", "修改材料", j.id) : ""}
 ${j.approval ? btn("cancel", "撤销授权", j.id) + btn("send", s.demo ? "模拟执行" : "执行提交", j.id, "primary") : j.eligible ? btn("approve", "逐岗审阅", j.id, "primary") : ""}</div></article>`;
      })
      .join("") ||
      "<section>这里暂时没有记录。先填写个人资料，再录入一个真实机会。已过滤和停招岗位可在“全部”查看。</section>");
}
const field = (n, title, v = "", type = "text") =>
  `<label>${title}${type === "area" ? `<textarea name="${n}">${esc(v)}</textarea>` : `<input name="${n}" type="${type}" value="${esc(v)}">`}</label>`;
function show(title, body, save = "", submit) {
  form.innerHTML = `<h2>${esc(title)}</h2>${body}<div class="row bar">${btn("back", "返回")}${save ? `<button class="primary">${esc(save)}</button>` : ""}</div>`;
  form.onsubmit = (e) => {
    e.preventDefault();
    submit?.(Object.fromEntries(new FormData(form)));
  };
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
const localDate = (x) => (x ? new Date(Date.parse(x) + 28800000).toISOString().slice(0, 16) : "");
const saved = (x) => (x ? x + ":00+08:00" : "");
document.addEventListener("click", (e) => {
  const { op, id } = e.target.dataset;
  if (!op) return;
  const j = s.jobs.find((k) => k.id === id),
    p = s.profile;
  if (op === "back") return modal.close();
  if (op === "tab") {
    tab = id;
    filter = "";
    return draw();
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
});
api("read");
