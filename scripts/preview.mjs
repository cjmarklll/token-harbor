import { createServer } from "node:http";
import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { runInNewContext } from "node:vm";

const root = resolve(process.env.TOKEN_HARBOR_ROOT || process.cwd());
const sitesFile = resolve(root, "sites.js");
const requestedPort = Number(process.env.PORT || 4180);
const maxRequestBytes = 64 * 1024;
const allowedStatuses = new Set(["verified", "limited", "watch"]);
const statusLabels = {
  verified: "近期可访问",
  limited: "有限可用",
  watch: "待核验"
};
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8"
};
let mutationQueue = Promise.resolve();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(response, status, body, contentType = "text/plain; charset=utf-8") {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(body);
}

function sendJson(response, status, value) {
  send(response, status, JSON.stringify(value), "application/json; charset=utf-8");
}

function queueMutation(callback) {
  const operation = mutationQueue.then(callback, callback);
  mutationQueue = operation.catch(() => {});
  return operation;
}

function localDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function cleanText(value, label, maximum, { required = true } = {}) {
  const text = String(value ?? "").trim();
  if (required && !text) throw new HttpError(400, `请填写${label}。`);
  if (text.length > maximum) throw new HttpError(400, `${label}不能超过 ${maximum} 个字符。`);
  return text;
}

function cleanList(value, label, { required = false, maximum = 12 } = {}) {
  if (!Array.isArray(value)) throw new HttpError(400, `${label}格式无效。`);
  const list = [...new Set(value.map((item) => cleanText(item, label, 40, { required: false })).filter(Boolean))];
  if (required && list.length === 0) throw new HttpError(400, `请至少填写一个${label}。`);
  if (list.length > maximum) throw new HttpError(400, `${label}最多填写 ${maximum} 项。`);
  return list;
}

function cleanUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw new HttpError(400, "请输入有效的站点网址。");
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new HttpError(400, "站点网址只能使用 HTTP 或 HTTPS。 ");
  }
  url.hash = "";
  return url.href;
}

function cleanDate(value) {
  const date = cleanText(value, "核验日期", 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)
    || Number.isNaN(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== date) {
    throw new HttpError(400, "核验日期格式无效。");
  }
  return date;
}

function slugFromUrl(url) {
  return new URL(url).hostname
    .replace(/^www\./, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "site";
}

function uniqueId(base, sites) {
  const ids = new Set(sites.map((site) => site.id));
  if (!ids.has(base)) return base;
  let suffix = 2;
  while (ids.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

async function readSiteData() {
  const source = await readFile(sitesFile, "utf8");
  const sandbox = { window: {} };
  runInNewContext(source, sandbox, { filename: sitesFile, timeout: 1000 });
  return {
    meta: sandbox.window.TOKEN_HARBOR_META && typeof sandbox.window.TOKEN_HARBOR_META === "object"
      ? sandbox.window.TOKEN_HARBOR_META
      : {},
    sites: Array.isArray(sandbox.window.TOKEN_HARBOR_SITES) ? sandbox.window.TOKEN_HARBOR_SITES : []
  };
}

function normalizeSite(input, sites, existingId = "") {
  const url = cleanUrl(input.url);
  if (sites.some((site) => {
    try { return site.id !== existingId && new URL(site.url).href === url; } catch { return false; }
  })) {
    throw new HttpError(409, "这个网址已经收录，请不要重复添加。");
  }

  const name = cleanText(input.name, "站点名称", 60);
  const status = cleanText(input.status, "可用状态", 20);
  if (!allowedStatuses.has(status)) throw new HttpError(400, "可用状态无效。");
  if (typeof input.isNonprofit !== "boolean" || typeof input.hasCheckIn !== "boolean") {
    throw new HttpError(400, "请明确选择站点属性和签到能力。");
  }

  const accent = cleanText(input.accent, "卡片颜色", 7);
  if (!/^#[0-9a-f]{6}$/i.test(accent)) throw new HttpError(400, "卡片颜色格式无效。");

  return {
    id: existingId || uniqueId(slugFromUrl(url), sites),
    name,
    initials: cleanText(input.initials, "站点简称", 8, { required: false }) || Array.from(name).slice(0, 2).join(""),
    url,
    description: cleanText(input.description, "站点说明", 500),
    models: cleanList(input.models, "模型", { required: true }),
    features: cleanList(input.features, "特点", { maximum: 8 }),
    isNonprofit: input.isNonprofit,
    hasCheckIn: input.hasCheckIn,
    status,
    statusLabel: statusLabels[status],
    lastVerified: cleanDate(input.lastVerified),
    accent: accent.toLowerCase()
  };
}

function serializeSiteData(meta, sites) {
  const nextMeta = {
    updatedAt: localDate(),
    sourceLabel: cleanText(meta.sourceLabel, "资料来源标签", 60, { required: false }) || "站长维护",
    sourceUrl: cleanText(meta.sourceUrl, "资料来源网址", 300, { required: false })
  };
  return `/*
 * 站点数据只在这里维护。
 * 请仅添加已经人工核验的公开信息，不要写入 API Key、Cookie、账号或兑换码。
 */

window.TOKEN_HARBOR_META = ${JSON.stringify(nextMeta, null, 2)};

window.TOKEN_HARBOR_SITES = ${JSON.stringify(sites, null, 2)};
`;
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxRequestBytes) throw new HttpError(413, "提交内容过大。");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "提交内容不是有效的 JSON。");
  }
}

async function handleSiteApi(request, response, siteId = "") {
  if (!siteId && request.method === "GET") {
    const { sites } = await readSiteData();
    sendJson(response, 200, { count: sites.length, sites });
    return;
  }

  const isCreate = !siteId && request.method === "POST";
  const isUpdate = Boolean(siteId) && request.method === "PUT";
  const isDelete = Boolean(siteId) && request.method === "DELETE";
  if (!isCreate && !isUpdate && !isDelete) throw new HttpError(405, "不支持这个请求方法。");

  let input;
  if (!isDelete) {
    if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      throw new HttpError(415, "提交内容必须使用 JSON 格式。");
    }
    input = await readJsonBody(request);
  }

  const result = await queueMutation(async () => {
    const { meta, sites } = await readSiteData();
    if (siteId) {
      cleanText(siteId, "站点 ID", 100);
      const index = sites.findIndex((site) => site.id === siteId);
      if (index < 0) throw new HttpError(404, "没有找到要操作的站点。");
      if (isDelete) {
        const removed = sites[index];
        const nextSites = sites.filter((site) => site.id !== siteId);
        await writeFile(sitesFile, serializeSiteData(meta, nextSites), "utf8");
        return { status: 200, body: { message: `已删除「${removed.name}」`, count: nextSites.length } };
      }

      const site = normalizeSite(input, sites, siteId);
      const nextSites = sites.map((candidate) => candidate.id === siteId ? site : candidate);
      await writeFile(sitesFile, serializeSiteData(meta, nextSites), "utf8");
      return { status: 200, body: { message: `已更新「${site.name}」`, site, count: nextSites.length } };
    }

    const site = normalizeSite(input, sites);
    const nextSites = [...sites, site];
    await writeFile(sitesFile, serializeSiteData(meta, nextSites), "utf8");
    return { status: 201, body: { message: `已添加「${site.name}」`, site, count: nextSites.length } };
  });

  sendJson(response, result.status, result.body);
}

function injectLocalEntry(html) {
  const entry = '<a class="button button-compact" href="/__admin" data-local-only>本地管理 <span>＋</span></a>';
  return html.replace('<div class="header-actions">', `<div class="header-actions">${entry}`);
}

function adminPage() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>本地站点管理 · 渡口</title>
  <style>
    :root{color-scheme:dark;--bg:#0b1214;--panel:#111c1f;--paper:#f0eddf;--muted:#94a09e;--line:rgba(224,233,224,.18);--accent:#d8ff3e;--accent-ink:#11180c;--flare:#ff6b3d;--error:#ff8a82;--display:"Songti SC","STSong",Georgia,serif;--body:"Microsoft YaHei UI","PingFang SC",sans-serif}
    :root[data-theme="light"]{color-scheme:light;--bg:#f4eee6;--panel:#fffaf4;--paper:#2d2926;--muted:#70665e;--line:rgba(72,58,47,.18);--accent:#ad4f32;--accent-ink:#fffaf4;--flare:#93422c;--error:#a43c34}
    *{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;min-width:320px;color:var(--paper);background:var(--bg);font-family:var(--body);line-height:1.6}body:before{position:fixed;inset:0;pointer-events:none;content:"";background:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px),radial-gradient(circle at 85% 8%,color-mix(in srgb,var(--accent) 12%,transparent),transparent 30%);background-size:72px 72px,72px 72px,100% 100%;mask-image:linear-gradient(#000,transparent 80%);opacity:.55}
    .shell{position:relative;width:min(1040px,calc(100% - 32px));margin:0 auto;padding:34px 0 70px}.topbar{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:52px}.brand{font-family:var(--display);font-size:24px;font-weight:700}.brand small{display:block;color:var(--muted);font:700 9px/1.2 Bahnschrift,sans-serif;letter-spacing:.18em}.back{color:var(--muted);font-size:12px;text-decoration:none}.back:hover{color:var(--accent)}
    .layout{display:grid;grid-template-columns:minmax(220px,.7fr) minmax(0,1.3fr);gap:clamp(36px,7vw,90px)}.intro{position:sticky;top:30px;align-self:start}.eyebrow{margin:0 0 12px;color:var(--accent);font:700 10px/1 Bahnschrift,sans-serif;letter-spacing:.18em}.intro h1{margin:0;font-family:var(--display);font-size:clamp(46px,7vw,76px);font-weight:500;line-height:1.02}.intro p{max-width:340px;margin:26px 0;color:var(--muted);font-size:13px}.local-note{padding:15px 16px;border-left:3px solid var(--flare);background:color-mix(in srgb,var(--flare) 9%,transparent);font-size:12px}.count{color:var(--accent);font-weight:800}
    form{scroll-margin-top:24px;padding:clamp(24px,5vw,46px);border:1px solid var(--line);border-radius:28px 28px 8px 28px;background:color-mix(in srgb,var(--panel) 94%,transparent);box-shadow:0 30px 80px rgba(0,0,0,.15)}.form-head{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:24px;padding-bottom:18px;border-bottom:1px solid var(--line)}.form-mode{margin:0;color:var(--accent);font:700 10px/1 Bahnschrift,sans-serif;letter-spacing:.16em}.cancel-edit{padding:7px 12px;cursor:pointer;color:var(--muted);border:1px solid var(--line);border-radius:999px;background:transparent;font:700 10px var(--body)}.cancel-edit:hover{color:var(--paper);border-color:var(--paper)}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:17px}.wide{grid-column:1/-1}label>span,legend{display:block;margin-bottom:7px;color:var(--muted);font-size:10px;letter-spacing:.06em}input,textarea,select{width:100%;min-height:48px;padding:11px 13px;color:var(--paper);border:1px solid var(--line);border-radius:10px;background:var(--bg);font:inherit;outline:none}textarea{min-height:110px;resize:vertical}input:focus,textarea:focus,select:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 14%,transparent)}input[type="color"]{padding:6px;cursor:pointer}fieldset{min-width:0;margin:0;padding:0;border:0}.choice-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}.choice{position:relative}.choice input{position:absolute;opacity:0;pointer-events:none}.choice span{display:grid;place-items:center;min-height:48px;margin:0;cursor:pointer;border:1px solid var(--line);border-radius:10px;background:var(--bg);font-size:12px}.choice input:checked+span{color:var(--accent-ink);border-color:var(--accent);background:var(--accent);font-weight:700}
    .actions{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-top:26px;padding-top:24px;border-top:1px solid var(--line)}.message{min-height:22px;margin:0;color:var(--muted);font-size:12px}.message.error{color:var(--error)}.message.success{color:var(--accent)}.primary-button{min-width:150px;height:48px;padding:0 20px;cursor:pointer;color:var(--accent-ink);border:1px solid var(--accent);border-radius:999px;background:var(--accent);font:700 12px var(--body)}.primary-button:hover{filter:brightness(1.06)}button:disabled{cursor:wait;opacity:.6}
    .desk{margin-top:70px;padding-top:34px;border-top:1px solid var(--line)}.desk-head{display:flex;align-items:end;justify-content:space-between;gap:20px;margin-bottom:22px}.desk-head h2{margin:5px 0 0;font-family:var(--display);font-size:clamp(32px,5vw,48px);font-weight:500}.desk-head p{margin:0;color:var(--muted);font-size:12px}.site-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.manage-card{position:relative;display:grid;grid-template-columns:1fr auto;gap:18px;min-width:0;padding:22px;border:1px solid var(--line);border-radius:18px;background:color-mix(in srgb,var(--panel) 90%,transparent);overflow:hidden}.manage-card:before{position:absolute;top:0;right:0;left:0;height:3px;content:"";background:var(--card-accent,var(--accent))}.manage-copy{min-width:0}.manage-title{display:flex;align-items:center;gap:11px;min-width:0}.manage-avatar{display:grid;flex:0 0 auto;place-items:center;width:38px;height:38px;color:#11180c;background:var(--card-accent,var(--accent));border-radius:11px 11px 11px 3px;font:800 11px Bahnschrift,sans-serif}.manage-title h3{overflow:hidden;margin:0;font-family:var(--display);font-size:19px;text-overflow:ellipsis;white-space:nowrap}.manage-domain{display:block;overflow:hidden;color:var(--muted);font:9px Bahnschrift,sans-serif;letter-spacing:.05em;text-overflow:ellipsis;white-space:nowrap}.manage-meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:16px}.manage-chip{padding:3px 7px;color:var(--muted);border:1px solid var(--line);border-radius:999px;font-size:9px}.manage-actions{display:flex;align-items:flex-start;gap:7px}.manage-button{height:34px;padding:0 11px;cursor:pointer;border-radius:999px;background:transparent;font:700 10px var(--body)}.manage-edit{color:var(--accent);border:1px solid var(--accent)}.manage-delete{color:var(--error);border:1px solid color-mix(in srgb,var(--error) 50%,transparent)}.manage-delete:hover{color:#fff;background:var(--error)}.empty-list{grid-column:1/-1;margin:0;padding:50px 20px;color:var(--muted);border:1px dashed var(--line);border-radius:18px;text-align:center;font-size:13px}
    @media(max-width:760px){.layout{grid-template-columns:1fr}.intro{position:static}.form-grid{grid-template-columns:1fr}.wide{grid-column:auto}.actions{align-items:stretch;flex-direction:column}.actions .primary-button{width:100%}.site-list{grid-template-columns:1fr}}@media(max-width:440px){.shell{width:min(100% - 22px,1040px)}form{padding:22px 16px}.choice-row{grid-template-columns:1fr}.topbar{margin-bottom:34px}.desk-head{align-items:flex-start;flex-direction:column}.manage-card{grid-template-columns:1fr}.manage-actions{justify-content:flex-end}}
  </style>
  <script>try{const t=localStorage.getItem("token-harbor-theme");if(t==="light")document.documentElement.dataset.theme="light"}catch{}</script>
</head>
<body>
  <main class="shell">
    <header class="topbar"><div class="brand">渡口<small>LOCAL ROUTE DESK</small></div><a class="back" href="/">← 返回站点清单</a></header>
    <div class="layout">
      <aside class="intro">
        <p class="eyebrow">LOCAL ONLY / 仅本机</p>
        <h1>管理每一条<br>新航线。</h1>
        <p>新增、修改和删除都会直接写入本地 <code>sites.js</code>。返回清单并刷新即可看到结果。</p>
        <div class="local-note">这个入口只由本地预览服务器生成，不会出现在 GitHub Pages。当前已收录 <b id="siteCount" class="count">—</b> 个站点。</div>
      </aside>
      <form id="siteForm">
        <div class="form-head"><p id="formMode" class="form-mode">NEW ROUTE / 新增站点</p><button id="cancelEdit" class="cancel-edit" type="button" hidden>取消编辑</button></div>
        <div class="form-grid">
          <label><span>站点名称 *</span><input name="name" required maxlength="60" placeholder="例如：某某 API"></label>
          <label><span>站点简称</span><input name="initials" maxlength="8" placeholder="不填则自动取前两个字"></label>
          <label class="wide"><span>站点网址 *</span><input name="url" required type="url" placeholder="https://example.com/"></label>
          <label class="wide"><span>站点说明 *</span><textarea name="description" required maxlength="500" placeholder="只填写已经核验的信息、额度和使用限制。"></textarea></label>
          <label><span>支持模型 *（逗号分隔）</span><input name="models" required placeholder="GPT, Claude, Gemini"></label>
          <label><span>站点特点（逗号分隔）</span><input name="features" placeholder="低倍率, 支持充值"></label>
          <fieldset><legend>站点属性 *</legend><div class="choice-row"><label class="choice"><input type="radio" name="isNonprofit" value="true" required><span>公益站</span></label><label class="choice"><input type="radio" name="isNonprofit" value="false"><span>非公益站</span></label></div></fieldset>
          <fieldset><legend>签到能力 *</legend><div class="choice-row"><label class="choice"><input type="radio" name="hasCheckIn" value="true" required><span>可签到</span></label><label class="choice"><input type="radio" name="hasCheckIn" value="false"><span>不可签到</span></label></div></fieldset>
          <label><span>可用状态 *</span><select name="status" required><option value="verified">近期可访问</option><option value="limited">有限可用</option><option value="watch">待核验</option></select></label>
          <label><span>核验日期 *</span><input name="lastVerified" required type="date"></label>
          <label><span>卡片颜色</span><input name="accent" type="color" value="#ad4f32"></label>
        </div>
        <div class="actions"><p id="message" class="message" role="status" aria-live="polite"></p><button id="submitButton" class="primary-button" type="submit">写入站点清单 ＋</button></div>
      </form>
    </div>
    <section class="desk" aria-labelledby="deskTitle">
      <header class="desk-head"><div><p class="eyebrow">ROUTE CONTROL / 航线维护</p><h2 id="deskTitle">已收录站点</h2></div><p>编辑会保留原 ID 与列表位置；删除后不可从页面撤销。</p></header>
      <div id="siteList" class="site-list"><p id="emptyList" class="empty-list">暂时没有站点，先填写上方表单。</p></div>
    </section>
  </main>
  <script>
    const form=document.querySelector("#siteForm");
    const message=document.querySelector("#message");
    const button=document.querySelector("#submitButton");
    const count=document.querySelector("#siteCount");
    const formMode=document.querySelector("#formMode");
    const cancelEdit=document.querySelector("#cancelEdit");
    const siteList=document.querySelector("#siteList");
    const emptyList=document.querySelector("#emptyList");
    const dateInput=form.elements.lastVerified;
    let sites=[];
    let editingId="";
    const splitList=(value)=>value.split(/[,，]/).map((item)=>item.trim()).filter(Boolean);
    const setToday=()=>{const now=new Date();dateInput.value=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-")};
    const setMessage=(text,type="")=>{message.className="message"+(type?" "+type:"");message.textContent=text};
    const makeChip=(text)=>{const chip=document.createElement("span");chip.className="manage-chip";chip.textContent=text;return chip};
    const renderSites=()=>{
      siteList.textContent="";
      if(sites.length===0){siteList.appendChild(emptyList);return}
      sites.forEach((site)=>{
        const card=document.createElement("article");card.className="manage-card";card.style.setProperty("--card-accent",site.accent||"var(--accent)");
        const copy=document.createElement("div");copy.className="manage-copy";
        const title=document.createElement("div");title.className="manage-title";
        const avatar=document.createElement("span");avatar.className="manage-avatar";avatar.textContent=site.initials||site.name.slice(0,2);
        const titleCopy=document.createElement("div");titleCopy.style.minWidth="0";
        const heading=document.createElement("h3");heading.textContent=site.name;
        const domain=document.createElement("span");domain.className="manage-domain";try{domain.textContent=new URL(site.url).hostname}catch{domain.textContent=site.url}
        titleCopy.append(heading,domain);title.append(avatar,titleCopy);
        const meta=document.createElement("div");meta.className="manage-meta";
        meta.append(makeChip(site.isNonprofit?"公益站":"非公益"),makeChip(site.hasCheckIn?"可签到":"不可签到"),makeChip(site.statusLabel||"待核验"));
        copy.append(title,meta);
        const actions=document.createElement("div");actions.className="manage-actions";
        const edit=document.createElement("button");edit.type="button";edit.className="manage-button manage-edit";edit.textContent="编辑";edit.addEventListener("click",()=>startEdit(site));
        const remove=document.createElement("button");remove.type="button";remove.className="manage-button manage-delete";remove.textContent="删除";remove.addEventListener("click",()=>deleteSite(site));
        actions.append(edit,remove);card.append(copy,actions);siteList.appendChild(card);
      });
    };
    const loadSites=async()=>{
      try{
        const response=await fetch("/__api/sites");const data=await response.json();
        if(!response.ok)throw new Error(data.message||"读取站点失败");
        sites=Array.isArray(data.sites)?data.sites:[];count.textContent=data.count;renderSites();
      }catch(error){count.textContent="?";setMessage(error.message||"读取站点失败。","error")}
    };
    const resetForm=(clearMessage=true)=>{
      editingId="";form.reset();setToday();form.elements.accent.value="#ad4f32";
      formMode.textContent="NEW ROUTE / 新增站点";cancelEdit.hidden=true;button.textContent="写入站点清单 ＋";
      if(clearMessage)setMessage("");
    };
    const startEdit=(site)=>{
      editingId=site.id;
      form.elements.name.value=site.name||"";form.elements.initials.value=site.initials||"";form.elements.url.value=site.url||"";
      form.elements.description.value=site.description||"";form.elements.models.value=(site.models||[]).join(", ");form.elements.features.value=(site.features||[]).join(", ");
      const nonprofit=form.querySelector('[name="isNonprofit"][value="'+String(Boolean(site.isNonprofit))+'"]');if(nonprofit)nonprofit.checked=true;
      const checkIn=form.querySelector('[name="hasCheckIn"][value="'+String(Boolean(site.hasCheckIn))+'"]');if(checkIn)checkIn.checked=true;
      form.elements.status.value=site.status||"watch";form.elements.lastVerified.value=site.lastVerified||"";form.elements.accent.value=site.accent||"#ad4f32";
      formMode.textContent="EDIT ROUTE / 编辑「"+site.name+"」";cancelEdit.hidden=false;button.textContent="保存修改 ✓";setMessage("修改后保存会直接更新 sites.js。 ");
      form.scrollIntoView({behavior:"smooth",block:"start"});
    };
    const deleteSite=async(site)=>{
      if(!window.confirm("确定删除「"+site.name+"」吗？删除后页面内无法撤销。"))return;
      setMessage("正在删除「"+site.name+"」…");
      try{
        const response=await fetch("/__api/sites/"+encodeURIComponent(site.id),{method:"DELETE"});const result=await response.json();
        if(!response.ok)throw new Error(result.message||"删除失败");
        if(editingId===site.id)resetForm(false);setMessage(result.message,"success");await loadSites();
      }catch(error){setMessage(error.message||"删除失败，请重试。","error")}
    };
    cancelEdit.addEventListener("click",()=>resetForm());
    resetForm();loadSites();
    form.addEventListener("submit",async(event)=>{
      event.preventDefault();
      setMessage(editingId?"正在保存修改…":"正在写入…");button.disabled=true;
      const data=new FormData(form);
      const payload={name:data.get("name"),initials:data.get("initials"),url:data.get("url"),description:data.get("description"),models:splitList(data.get("models")),features:splitList(data.get("features")),isNonprofit:data.get("isNonprofit")==="true",hasCheckIn:data.get("hasCheckIn")==="true",status:data.get("status"),lastVerified:data.get("lastVerified"),accent:data.get("accent")};
      try{
        const endpoint=editingId?"/__api/sites/"+encodeURIComponent(editingId):"/__api/sites";
        const response=await fetch(endpoint,{method:editingId?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
        const result=await response.json();
        if(!response.ok)throw new Error(result.message||"写入失败");
        resetForm(false);setMessage(result.message+"，返回清单即可查看。","success");await loadSites();
      }catch(error){setMessage(error.message||"写入失败，请重试。","error")}
      finally{button.disabled=false}
    });
  </script>
</body>
</html>`;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  try {
    if (url.pathname === "/__admin") {
      if (request.method !== "GET") throw new HttpError(405, "不支持这个请求方法。");
      send(response, 200, adminPage(), "text/html; charset=utf-8");
      return;
    }
    if (url.pathname === "/__api/sites") {
      await handleSiteApi(request, response);
      return;
    }
    const siteRoute = url.pathname.match(/^\/__api\/sites\/([^/]+)$/);
    if (siteRoute) {
      let siteId;
      try {
        siteId = decodeURIComponent(siteRoute[1]);
      } catch {
        throw new HttpError(400, "站点 ID 格式无效。");
      }
      await handleSiteApi(request, response, siteId);
      return;
    }

    const requested = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = resolve(root, `.${requested}`);
    if (file !== root && !file.startsWith(`${root}${sep}`)) throw new HttpError(403, "Forbidden");
    if (!(await stat(file)).isFile()) throw new HttpError(404, "Not found");
    let body = await readFile(file);
    if (requested === "/index.html") body = injectLocalEntry(body.toString("utf8"));
    send(response, 200, body, contentTypes[extname(file)] || "application/octet-stream");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof HttpError ? error.message : "本地预览服务发生错误。";
    if (url.pathname.startsWith("/__api/")) sendJson(response, status, { message });
    else send(response, status, message);
    if (!(error instanceof HttpError)) console.error(error);
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`端口 ${requestedPort} 已被占用。若页面可以打开，请勿重复运行 npm run preview。`);
    process.exitCode = 1;
    return;
  }
  throw error;
});

server.listen(requestedPort, "127.0.0.1", () => {
  const address = server.address();
  const activePort = typeof address === "object" && address ? address.port : requestedPort;
  console.log(`渡口预览已启动：http://127.0.0.1:${activePort}`);
  console.log(`本地管理入口：http://127.0.0.1:${activePort}/__admin`);
});
