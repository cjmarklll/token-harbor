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
  for (const id of ["directory", "guide", "principles", "siteGrid", "archiveLog", "submitDialog"]) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  assert.match(html, /id="groupButton"/);
  assert.match(html, /776949306/);
  assert.match(html, /<link rel="canonical" href="https:\/\/token-harbor\.jxznai\.cc\.cd\/">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/token-harbor\.jxznai\.cc\.cd\/">/);
  assert.ok(html.indexOf('id="searchInput"') < html.indexOf('id="directory"'), "搜索框必须位于目录区之前的首屏");
  assert.equal((html.match(/data-quick-(?:query|filter)=/g) || []).length, 3);
});

test("站点数据允许为空，新增项必须结构完整且分类明确", async () => {
  const source = await read("sites.js");
  const sandbox = { window: {} };
  runInNewContext(source, sandbox, { filename: "sites.js" });
  const sites = sandbox.window.TOKEN_HARBOR_SITES;
  assert.ok(Array.isArray(sites));

  const ids = new Set();
  for (const site of sites) {
    assert.ok(site.id && site.name && site.description);
    assert.ok(Array.isArray(site.models) && site.models.length > 0);
    assert.equal(typeof site.isNonprofit, "boolean");
    assert.equal(typeof site.hasCheckIn, "boolean");
    assert.match(site.accent, /^#[0-9a-f]{6}$/i);
    const url = new URL(site.url);
    assert.ok(["http:", "https:"].includes(url.protocol));
    assert.equal(ids.has(site.id), false, `站点 ID 重复：${site.id}`);
    ids.add(site.id);
    if (site.pageStatus !== undefined) assert.ok(["pending", "reachable", "unreachable"].includes(site.pageStatus));
    if (site.registrationStatus !== undefined) assert.ok(["unknown", "open", "invite", "paused"].includes(site.registrationStatus));
    if (site.serviceStatus !== undefined) assert.ok(["unknown", "normal", "limited", "unstable"].includes(site.serviceStatus));
    if (site.verificationScope !== undefined) {
      assert.ok(Array.isArray(site.verificationScope));
      assert.ok(site.verificationScope.every((scope) => ["homepage", "registration", "checkin", "model"].includes(scope)));
    }
    if (site.archived !== undefined) assert.equal(typeof site.archived, "boolean");
  }
});

test("投稿直达 GitHub Issue，首屏搜索与历史归档入口完整", async () => {
  const [html, app] = await Promise.all(["index.html", "app.js"].map(read));
  assert.match(html, /前往 GitHub 提交 Issue/);
  assert.match(html, /id="submitSource" required/);
  assert.match(app, /https:\/\/github\.com\/cjmarklll\/token-harbor\/issues\/new/);
  assert.match(app, /searchParams\.set\("title"/);
  assert.match(app, /searchParams\.set\("body"/);
  assert.match(app, /window\.location\.assign\(issueUrl\.toString\(\)\)/);
  assert.match(app, /archivedSites/);
  assert.match(app, /createArchiveCard/);
});

test("全部动态卡片颜色都能选择至少 4.5:1 的前景色", async () => {
  const [source, app, css] = await Promise.all(["sites.js", "app.js", "styles.css"].map(read));
  const sandbox = { window: {} };
  runInNewContext(source, sandbox, { filename: "sites.js" });
  const accents = sandbox.window.TOKEN_HARBOR_SITES.map((site) => site.accent);
  accents.push("#000000", "#ffffff", "#777777", "#ad4f32");

  const luminance = (hex) => {
    const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
    const linear = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return (0.2126 * linear[0]) + (0.7152 * linear[1]) + (0.0722 * linear[2]);
  };
  const contrast = (left, right) => {
    const values = [luminance(left), luminance(right)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };

  for (const accent of accents) {
    assert.match(accent, /^#[0-9a-f]{6}$/i);
    const best = Math.max(contrast(accent, "#000000"), contrast(accent, "#ffffff"));
    assert.ok(best >= 4.5, `${accent} 的最佳前景对比度只有 ${best.toFixed(2)}:1`);
  }
  assert.match(app, /function accessibleInk/);
  assert.match(app, /--card-ink/);
  assert.match(css, /color:\s*var\(--card-ink/);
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
    const initialSites = initialSandbox.window.TOKEN_HARBOR_SITES;
    const initialCount = initialSites.length;
    const initialActiveCount = initialSites.filter((site) => site.archived !== true).length;
    const initialArchivedCount = initialSites.filter((site) => site.archived === true).length;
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
    assert.match(adminHtml, /id="archivedSiteList"/);
    assert.match(adminHtml, /name="pageStatus"/);
    assert.match(adminHtml, /name="verificationScope"/);
    assert.match(adminHtml, /归档/);
    assert.match(adminHtml, /恢复/);

    const payload = {
      name: "测试站点",
      initials: "测试",
      url: `https://test-${process.pid}-${Date.now()}.invalid/`,
      description: "仅用于临时目录中的自动化测试。",
      models: ["GPT"],
      features: ["测试"],
      isNonprofit: true,
      hasCheckIn: false,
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
    assert.equal(createdResult.activeCount, initialActiveCount + 1);
    assert.equal(createdResult.archivedCount, initialArchivedCount);
    assert.equal(createdResult.site.pageStatus, "pending");
    assert.equal(createdResult.site.registrationStatus, "unknown");
    assert.equal(createdResult.site.serviceStatus, "unknown");
    assert.deepEqual(createdResult.site.verificationScope, []);
    assert.equal(createdResult.site.lastVerified, "");
    assert.equal(createdResult.site.archived, false);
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
      body: JSON.stringify({
        ...payload,
        name: "已修改站点",
        hasCheckIn: true,
        pageStatus: "reachable",
        registrationStatus: "open",
        serviceStatus: "normal",
        verificationScope: ["homepage", "registration"],
        lastVerified: "2026-08-22"
      })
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
    assert.equal(generatedSite.pageStatus, "reachable");
    assert.deepEqual([...generatedSite.verificationScope], ["homepage", "registration"]);

    const archived = await fetch(`${started.baseUrl}/__api/sites/${encodeURIComponent(siteId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true, archiveReason: "自动化测试归档" })
    });
    assert.equal(archived.status, 200);
    const archivedResult = await archived.json();
    assert.equal(archivedResult.count, initialCount + 1);
    assert.equal(archivedResult.activeCount, initialActiveCount);
    assert.equal(archivedResult.archivedCount, initialArchivedCount + 1);
    assert.equal(archivedResult.site.archived, true);
    assert.match(archivedResult.site.archivedAt, /^\d{4}-\d{2}-\d{2}$/);

    const afterArchive = await readFile(join(temporaryRoot, "sites.js"), "utf8");
    const archivedSandbox = { window: {} };
    runInNewContext(afterArchive, archivedSandbox, { filename: "sites.js" });
    assert.equal(archivedSandbox.window.TOKEN_HARBOR_SITES.length, initialCount + 1);
    assert.equal(archivedSandbox.window.TOKEN_HARBOR_SITES.find((site) => site.id === siteId)?.archiveReason, "自动化测试归档");

    const restored = await fetch(`${started.baseUrl}/__api/sites/${encodeURIComponent(siteId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: false, archiveReason: "" })
    });
    assert.equal(restored.status, 200);
    const restoredResult = await restored.json();
    assert.equal(restoredResult.activeCount, initialActiveCount + 1);
    assert.equal(restoredResult.archivedCount, initialArchivedCount);
    assert.equal(restoredResult.site.archived, false);
    assert.equal(restoredResult.site.archivedAt, "");
  } finally {
    child?.kill();
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
