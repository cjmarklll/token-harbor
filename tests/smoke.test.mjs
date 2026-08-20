import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = new URL("../", import.meta.url);

async function read(relativePath) {
  return readFile(new URL(relativePath, root), "utf8");
}

function startPreview(temporaryRoot) {
  return new Promise((resolve, reject) => {
    const script = fileURLToPath(new URL("../scripts/preview.mjs", import.meta.url));
    const child = spawn(process.execPath, [script], {
      cwd: fileURLToPath(root),
      env: { ...process.env, PORT: "0", TOKEN_HARBOR_ROOT: temporaryRoot },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`本地预览启动超时：${output}`));
    }, 8000);

    const onOutput = (chunk) => {
      output += chunk.toString();
      const match = output.match(/预览已启动：http:\/\/127\.0\.0\.1:(\d+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve({ child, baseUrl: `http://127.0.0.1:${match[1]}` });
    };
    child.stdout.on("data", onOutput);
    child.stderr.on("data", onOutput);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`本地预览提前退出（${code}）：${output}`));
      }
    });
  });
}

test("首页引用全部静态资源和关键区域", async () => {
  const html = await read("index.html");
  for (const resource of ["styles.css", "theme-boot.js", "sites.js", "app.js", "favicon.svg"]) {
    assert.match(html, new RegExp(resource.replace(".", "\\.")));
  }
  for (const id of ["directory", "guide", "principles", "siteGrid", "submitDialog"]) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  assert.match(html, /id="groupButton"/);
  assert.match(html, /776949306/);
});

test("站点数据允许为空，新增项必须结构完整且分类明确", async () => {
  const source = await read("sites.js");
  const sandbox = { window: {} };
  runInNewContext(source, sandbox, { filename: "sites.js" });
  const sites = sandbox.window.TOKEN_HARBOR_SITES;
  assert.ok(Array.isArray(sites));

  const ids = new Set();
  for (const site of sites) {
    assert.ok(site.id && site.name && site.description && site.lastVerified);
    assert.ok(Array.isArray(site.models) && site.models.length > 0);
    assert.equal(typeof site.isNonprofit, "boolean");
    assert.equal(typeof site.hasCheckIn, "boolean");
    assert.match(site.accent, /^#[0-9a-f]{6}$/i);
    const url = new URL(site.url);
    assert.ok(["http:", "https:"].includes(url.protocol));
    assert.equal(ids.has(site.id), false, `站点 ID 重复：${site.id}`);
    ids.add(site.id);
  }
});

test("页面没有远程运行时依赖或疑似硬编码密钥", async () => {
  const files = await Promise.all(["index.html", "styles.css", "app.js", "sites.js"].map(read));
  const combined = files.join("\n");
  assert.doesNotMatch(combined, /<script[^>]+https?:\/\//i);
  assert.doesNotMatch(combined, /sk-[a-z0-9_-]{20,}/i);
});

test("收藏功能已完整移除，主题切换从右上角扩散", async () => {
  const [html, css, app] = await Promise.all(["index.html", "styles.css", "app.js"].map(read));
  const combined = [html, css, app].join("\n");
  assert.doesNotMatch(combined, /favorite|收藏优先|data-favorite|token-harbor-favorites/i);
  assert.match(app, /startViewTransition/);
  assert.match(css, /clip-path:\s*circle\(0 at 100% 0\)/);
  assert.match(app, /groupNumber\s*=\s*"776949306"/);
});

test("本地预览注入新增入口并安全写入临时站点数据", async () => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "token-harbor-preview-"));
  let child;
  try {
    await Promise.all([
      copyFile(new URL("../index.html", import.meta.url), join(temporaryRoot, "index.html")),
      copyFile(new URL("../sites.js", import.meta.url), join(temporaryRoot, "sites.js"))
    ]);
    const initialSource = await readFile(join(temporaryRoot, "sites.js"), "utf8");
    const initialSandbox = { window: {} };
    runInNewContext(initialSource, initialSandbox, { filename: "sites.js" });
    const initialCount = initialSandbox.window.TOKEN_HARBOR_SITES.length;
    const started = await startPreview(temporaryRoot);
    child = started.child;

    const staticHtml = await read("index.html");
    assert.doesNotMatch(staticHtml, /__admin|本地新增|本地管理/);

    const localHome = await fetch(`${started.baseUrl}/`);
    assert.equal(localHome.status, 200);
    assert.match(await localHome.text(), /href="\/__admin"[^>]*data-local-only/);

    const admin = await fetch(`${started.baseUrl}/__admin`);
    assert.equal(admin.status, 200);
    const adminHtml = await admin.text();
    assert.match(adminHtml, /id="siteForm"/);
    assert.match(adminHtml, /id="siteList"/);

    const payload = {
      name: "测试站点",
      initials: "测试",
      url: `https://test-${process.pid}-${Date.now()}.invalid/`,
      description: "仅用于临时目录中的自动化测试。",
      models: ["GPT"],
      features: ["测试"],
      isNonprofit: true,
      hasCheckIn: false,
      status: "verified",
      lastVerified: "2026-08-20",
      accent: "#ad4f32"
    };
    const created = await fetch(`${started.baseUrl}/__api/sites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    assert.equal(created.status, 201);
    const createdResult = await created.json();
    assert.equal(createdResult.count, initialCount + 1);
    const siteId = createdResult.site.id;

    const duplicate = await fetch(`${started.baseUrl}/__api/sites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    assert.equal(duplicate.status, 409);

    const updated = await fetch(`${started.baseUrl}/__api/sites/${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, name: "已修改站点", hasCheckIn: true })
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).site.id, siteId);

    const listed = await fetch(`${started.baseUrl}/__api/sites`);
    const listedResult = await listed.json();
    assert.equal(listedResult.count, initialCount + 1);
    assert.equal(listedResult.sites.find((site) => site.id === siteId)?.name, "已修改站点");

    const generated = await readFile(join(temporaryRoot, "sites.js"), "utf8");
    const sandbox = { window: {} };
    runInNewContext(generated, sandbox, { filename: "sites.js" });
    assert.equal(sandbox.window.TOKEN_HARBOR_SITES.length, initialCount + 1);
    const generatedSite = sandbox.window.TOKEN_HARBOR_SITES.find((site) => site.id === siteId);
    assert.equal(generatedSite.isNonprofit, true);
    assert.equal(generatedSite.hasCheckIn, true);

    const removed = await fetch(`${started.baseUrl}/__api/sites/${encodeURIComponent(siteId)}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).count, initialCount);

    const afterDelete = await readFile(join(temporaryRoot, "sites.js"), "utf8");
    const emptySandbox = { window: {} };
    runInNewContext(afterDelete, emptySandbox, { filename: "sites.js" });
    assert.equal(emptySandbox.window.TOKEN_HARBOR_SITES.length, initialCount);
  } finally {
    child?.kill();
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
