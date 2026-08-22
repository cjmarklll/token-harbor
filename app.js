(function () {
  "use strict";

  const rawSites = Array.isArray(window.TOKEN_HARBOR_SITES) ? window.TOKEN_HARBOR_SITES : [];
  const meta = window.TOKEN_HARBOR_META || {};
  const issueEndpoint = "https://github.com/cjmarklll/token-harbor/issues/new";

  const pageStatuses = {
    pending: { label: "页面待核", tone: "warn" },
    reachable: { label: "页面可达", tone: "ok" },
    unreachable: { label: "页面异常", tone: "danger" }
  };
  const registrationStatuses = {
    unknown: { label: "注册待核", tone: "muted" },
    open: { label: "注册开放", tone: "ok" },
    invite: { label: "需邀请码", tone: "warn" },
    paused: { label: "注册暂停", tone: "danger" }
  };
  const serviceStatuses = {
    unknown: { label: "服务待核", tone: "muted" },
    normal: { label: "服务正常", tone: "ok" },
    limited: { label: "有限可用", tone: "warn" },
    unstable: { label: "服务波动", tone: "danger" }
  };
  const scopeLabels = {
    homepage: "主页",
    registration: "注册",
    checkin: "签到",
    model: "模型"
  };

  function normalizeSiteRecord(site) {
    const legacyStatus = String(site.status || "");
    const pageStatus = Object.hasOwn(pageStatuses, site.pageStatus)
      ? site.pageStatus
      : (["verified", "limited"].includes(legacyStatus) ? "reachable" : "pending");
    const registrationStatus = Object.hasOwn(registrationStatuses, site.registrationStatus)
      ? site.registrationStatus
      : "unknown";
    const serviceStatus = Object.hasOwn(serviceStatuses, site.serviceStatus)
      ? site.serviceStatus
      : (legacyStatus === "limited" ? "limited" : "unknown");
    const verificationScope = Array.isArray(site.verificationScope)
      ? [...new Set(site.verificationScope.filter((scope) => Object.hasOwn(scopeLabels, scope)))]
      : (["verified", "limited"].includes(legacyStatus) ? ["homepage"] : []);

    return {
      ...site,
      pageStatus,
      registrationStatus,
      serviceStatus,
      verificationScope,
      archived: site.archived === true,
      archivedAt: String(site.archivedAt || ""),
      archiveReason: String(site.archiveReason || "")
    };
  }

  const allSites = rawSites.map(normalizeSiteRecord);
  const sites = allSites.filter((site) => !site.archived);
  const archivedSites = allSites.filter((site) => site.archived);

  const elements = {
    grid: document.querySelector("#siteGrid"),
    search: document.querySelector("#searchInput"),
    clearSearch: document.querySelector("#clearSearch"),
    sort: document.querySelector("#sortSelect"),
    filters: document.querySelector("#filters"),
    resultLabel: document.querySelector("#resultLabel"),
    emptyState: document.querySelector("#emptyState"),
    emptyEyebrow: document.querySelector("#emptyEyebrow"),
    emptyTitle: document.querySelector("#emptyTitle"),
    emptyDescription: document.querySelector("#emptyDescription"),
    emptyAction: document.querySelector("#emptyAction"),
    archiveLog: document.querySelector("#archiveLog"),
    archiveGrid: document.querySelector("#archiveGrid"),
    archiveCount: document.querySelector("#archiveCount"),
    groupButton: document.querySelector("#groupButton"),
    themeToggle: document.querySelector("#themeToggle"),
    themeColor: document.querySelector('meta[name="theme-color"]'),
    shareButton: document.querySelector("#shareButton"),
    siteCount: document.querySelector("#siteCount"),
    nonprofitCount: document.querySelector("#nonprofitCount"),
    checkInCount: document.querySelector("#checkInCount"),
    updatedDate: document.querySelector("#updatedDate"),
    dialog: document.querySelector("#submitDialog"),
    submitForm: document.querySelector("#submitForm"),
    submitError: document.querySelector("#submitError"),
    toast: document.querySelector("#toast")
  };

  const state = {
    query: "",
    filters: {
      nonprofit: "all",
      checkIn: "all"
    },
    sort: "recommended"
  };

  let toastTimer;
  const groupNumber = "776949306";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "'": "&#39;",
      '"': "&quot;"
    })[character]);
  }

  function safeUrl(value) {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "#";
    } catch (_) {
      return "#";
    }
  }

  function safeAccent(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : "#d8ff3e";
  }

  function relativeLuminance(hex) {
    const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
    const linear = channels.map((channel) => channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4);
    return (0.2126 * linear[0]) + (0.7152 * linear[1]) + (0.0722 * linear[2]);
  }

  function contrastRatio(left, right) {
    const first = relativeLuminance(left);
    const second = relativeLuminance(right);
    const lighter = Math.max(first, second);
    const darker = Math.min(first, second);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function accessibleInk(accent) {
    const dark = "#000000";
    const light = "#ffffff";
    return contrastRatio(accent, dark) >= contrastRatio(accent, light) ? dark : light;
  }

  function formatDate(value) {
    if (!value) return "未记录";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return "日期待补";
    const [year, month, day] = value.split("-");
    return `${month} / ${day} / ${year}`;
  }

  function verificationFreshness(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
      return { label: "尚未核验", tone: "expired" };
    }
    const verified = new Date(`${value}T00:00:00`);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.floor((today - verified) / 86400000);
    if (days < 0) return { label: "日期异常", tone: "expired" };
    if (days === 0) return { label: "今天核验", tone: "current" };
    if (days <= 7) return { label: `${days} 天前`, tone: "current" };
    if (days <= 30) return { label: `需复核 · ${days} 天前`, tone: "stale" };
    return { label: `已过期 · ${days} 天前`, tone: "expired" };
  }

  function scopeSummary(site) {
    const labels = site.verificationScope.map((scope) => scopeLabels[scope]).filter(Boolean);
    return labels.length ? `已核：${labels.join(" / ")}` : "核验范围未记录";
  }

  function searchableText(site) {
    return [
      site.name,
      site.description,
      site.isNonprofit ? "公益站" : "非公益站",
      site.hasCheckIn ? "可签到" : "不可签到",
      pageStatuses[site.pageStatus].label,
      registrationStatuses[site.registrationStatus].label,
      serviceStatuses[site.serviceStatus].label,
      scopeSummary(site),
      ...(site.models || []),
      ...(site.features || [])
    ].join(" ").toLocaleLowerCase("zh-CN");
  }

  function matchesDimension(site, group, value) {
    if (value === "all") return true;
    const field = group === "nonprofit" ? "isNonprofit" : "hasCheckIn";
    return site[field] === (value === "true");
  }

  function matchesFilters(site) {
    return matchesDimension(site, "nonprofit", state.filters.nonprofit)
      && matchesDimension(site, "checkIn", state.filters.checkIn);
  }

  function visibleSites() {
    const query = state.query.trim().toLocaleLowerCase("zh-CN");
    const result = sites.filter((site) => {
      const matchesQuery = !query || searchableText(site).includes(query);
      return matchesQuery && matchesFilters(site);
    });

    const pageRank = { reachable: 0, pending: 1, unreachable: 2 };
    const serviceRank = { normal: 0, limited: 1, unstable: 2, unknown: 3 };
    return result.sort((left, right) => {
      if (state.sort === "name") return left.name.localeCompare(right.name, "zh-CN");
      if (state.sort === "verified") return String(right.lastVerified || "").localeCompare(String(left.lastVerified || ""));
      return (pageRank[left.pageStatus] ?? 9) - (pageRank[right.pageStatus] ?? 9)
        || (serviceRank[left.serviceStatus] ?? 9) - (serviceRank[right.serviceStatus] ?? 9)
        || String(right.lastVerified || "").localeCompare(String(left.lastVerified || ""));
    });
  }

  function stateChip(stateMeta) {
    return `<span class="status-chip status-${stateMeta.tone}">${escapeHtml(stateMeta.label)}</span>`;
  }

  function createSiteCard(site, index) {
    const url = safeUrl(site.url);
    const domain = url === "#" ? "链接待修复" : new URL(url).hostname.replace(/^www\./, "");
    const models = (site.models || []).map((model) => `<span class="model-chip">${escapeHtml(model)}</span>`).join("");
    const derivedFeatures = new Set(["公益站", "非公益", "非公益站", "可签到", "不可签到"]);
    const features = (site.features || [])
      .filter((feature) => !derivedFeatures.has(String(feature).trim()))
      .slice(0, 2)
      .map((feature) => `<span class="feature-chip">${escapeHtml(feature)}</span>`)
      .join("");
    const classifications = [
      `<span class="classification-chip type-${site.isNonprofit ? "nonprofit" : "commercial"}">${site.isNonprofit ? "公益站" : "非公益"}</span>`,
      `<span class="classification-chip checkin-${site.hasCheckIn ? "yes" : "no"}">${site.hasCheckIn ? "可签到" : "不可签到"}</span>`
    ].join("");
    const accent = safeAccent(site.accent);
    const cardInk = accessibleInk(accent);
    const freshness = verificationFreshness(site.lastVerified);

    return `
      <article class="site-card" data-site-id="${escapeHtml(site.id)}" style="--card-accent:${accent};--card-ink:${cardInk};animation-delay:${Math.min(index * 45, 360)}ms">
        <div class="card-top">
          <div class="card-identity">
            <span class="site-avatar" aria-hidden="true">${escapeHtml(site.initials || site.name.slice(0, 2))}</span>
            <div class="card-title">
              <h3 title="${escapeHtml(site.name)}">${escapeHtml(site.name)}</h3>
              <span class="card-domain">${escapeHtml(domain)}</span>
            </div>
          </div>
        </div>
        <div class="card-status-row" aria-label="核验状态">
          ${stateChip(pageStatuses[site.pageStatus])}
          ${stateChip(registrationStatuses[site.registrationStatus])}
          ${stateChip(serviceStatuses[site.serviceStatus])}
        </div>
        <div class="card-classification-row">${classifications}${features}</div>
        <p class="card-description">${escapeHtml(site.description)}</p>
        <div class="model-list" aria-label="支持或涉及的模型">${models}</div>
        <footer class="card-footer">
          <span class="verification-date">
            <span>核验记录</span>
            <b>${escapeHtml(formatDate(site.lastVerified))}</b>
            <small class="freshness freshness-${freshness.tone}">${escapeHtml(freshness.label)} · ${escapeHtml(scopeSummary(site))}</small>
          </span>
          <div class="card-actions">
            <button class="copy-button" type="button" data-copy-url="${escapeHtml(url)}" aria-label="复制 ${escapeHtml(site.name)} 的网址" title="复制网址">⌘</button>
            <a class="visit-button" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="打开 ${escapeHtml(site.name)}（新窗口）">打开 <span>↗</span></a>
          </div>
        </footer>
      </article>`;
  }

  function createArchiveCard(site) {
    const url = safeUrl(site.url);
    const domain = url === "#" ? "原链接不可用" : new URL(url).hostname.replace(/^www\./, "");
    const reason = site.archiveReason || "未记录归档原因";
    return `
      <article class="archive-card">
        <div>
          <span class="archive-domain">${escapeHtml(domain)}</span>
          <h3>${escapeHtml(site.name)}</h3>
          <p>${escapeHtml(reason)}</p>
        </div>
        <footer>
          <span>归档 ${escapeHtml(formatDate(site.archivedAt))}</span>
          ${url === "#" ? "" : `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow">查看原地址 ↗</a>`}
        </footer>
      </article>`;
  }

  function renderStats() {
    elements.siteCount.textContent = String(sites.length);
    elements.nonprofitCount.textContent = String(sites.filter((site) => site.isNonprofit === true).length);
    elements.checkInCount.textContent = String(sites.filter((site) => site.hasCheckIn === true).length);
    elements.updatedDate.textContent = formatDate(meta.updatedAt);

    elements.filters.querySelectorAll("[data-filter]").forEach((button) => {
      const group = button.dataset.filterGroup;
      const filter = button.dataset.filter;
      const count = sites.filter((site) => matchesDimension(site, group, filter)).length;
      const countElement = button.querySelector("b");
      if (countElement) countElement.textContent = String(count);
    });
  }

  function renderSites() {
    const results = visibleSites();
    elements.grid.innerHTML = results.map(createSiteCard).join("");
    elements.grid.hidden = results.length === 0;
    elements.emptyState.hidden = results.length !== 0;
    elements.resultLabel.textContent = `${results.length} / ${sites.length} ACTIVE ROUTES`;

    const hasNoData = sites.length === 0;
    elements.emptyEyebrow.textContent = hasNoData ? "EMPTY MANIFEST" : "NO SIGNAL";
    elements.emptyTitle.textContent = hasNoData ? "当前没有在列站点" : "这条航线上暂时没有站点";
    elements.emptyDescription.textContent = hasNoData
      ? "可以提交一条新航线，归档记录仍会保留在下方。"
      : "换个关键词，或清除筛选条件再试试。";
    elements.emptyAction.dataset.action = hasNoData ? "submit" : "reset";
    elements.emptyAction.innerHTML = hasNoData ? "投稿新站点 <span>↗</span>" : "重置搜索 <span>↺</span>";

    elements.archiveLog.hidden = archivedSites.length === 0;
    elements.archiveCount.textContent = String(archivedSites.length);
    elements.archiveGrid.innerHTML = archivedSites.map(createArchiveCard).join("");
  }

  function render() {
    renderStats();
    renderSites();
    elements.clearSearch.hidden = state.query.length === 0;
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    elements.toast.textContent = message;
    elements.toast.hidden = false;
    toastTimer = setTimeout(() => {
      elements.toast.hidden = true;
    }, 2600);
  }

  async function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return;
    }
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    if (!copied) throw new Error("copy-failed");
  }

  function updateFilterButtons() {
    elements.filters.querySelectorAll("[data-filter]").forEach((button) => {
      const group = button.dataset.filterGroup;
      const active = state.filters[group] === button.dataset.filter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function clearSearchAndFilters() {
    state.query = "";
    state.filters.nonprofit = "all";
    state.filters.checkIn = "all";
    elements.search.value = "";
    updateFilterButtons();
    render();
    elements.search.focus();
  }

  function scrollToResults() {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.querySelector("#directory").scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  }

  function setTheme(theme) {
    if (theme === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    const isLight = theme === "light";
    elements.themeToggle.setAttribute("aria-label", isLight ? "切换至暗色主题" : "切换至亮色主题");
    elements.themeToggle.title = isLight ? "切换至暗色主题" : "切换至亮色主题";
    elements.themeToggle.querySelector("span").textContent = isLight ? "◐" : "☼";
    elements.themeColor.setAttribute("content", isLight ? "#f4eee6" : "#0b1214");
    try {
      localStorage.setItem("token-harbor-theme", isLight ? "light" : "dark");
    } catch (_) {
      // 主题仍可在当前页面使用。
    }
  }

  function openSubmitDialog() {
    elements.submitError.textContent = "";
    if (typeof elements.dialog.showModal === "function") elements.dialog.showModal();
    else elements.dialog.setAttribute("open", "");
  }

  function closeSubmitDialog() {
    if (typeof elements.dialog.close === "function") elements.dialog.close();
    else elements.dialog.removeAttribute("open");
  }

  elements.search.addEventListener("input", (event) => {
    state.query = event.target.value;
    render();
  });

  elements.clearSearch.addEventListener("click", () => {
    state.query = "";
    elements.search.value = "";
    render();
    elements.search.focus();
  });

  document.querySelectorAll("[data-quick-query], [data-quick-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.query = button.dataset.quickQuery || "";
      state.filters.nonprofit = button.dataset.quickFilter === "nonprofit-checkin" ? "true" : "all";
      state.filters.checkIn = button.dataset.quickFilter === "nonprofit-checkin" ? "true" : "all";
      elements.search.value = state.query;
      updateFilterButtons();
      render();
      scrollToResults();
    });
  });

  elements.sort.addEventListener("change", (event) => {
    state.sort = event.target.value;
    renderSites();
  });

  elements.filters.addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    const group = button.dataset.filterGroup;
    if (!Object.hasOwn(state.filters, group)) return;
    state.filters[group] = button.dataset.filter;
    updateFilterButtons();
    renderSites();
  });

  elements.grid.addEventListener("click", async (event) => {
    const copyButton = event.target.closest("[data-copy-url]");
    if (copyButton) {
      try {
        await copyText(copyButton.dataset.copyUrl);
        showToast("网址已复制");
      } catch (_) {
        showToast("复制失败，请手动复制网址");
      }
    }
  });

  elements.emptyAction.addEventListener("click", () => {
    if (elements.emptyAction.dataset.action === "submit") openSubmitDialog();
    else clearSearchAndFilters();
  });

  elements.groupButton.addEventListener("click", async () => {
    try {
      await copyText(groupNumber);
      showToast(`QQ 交流群号 ${groupNumber} 已复制`);
    } catch (_) {
      showToast(`QQ 交流群：${groupNumber}`);
    }
  });

  elements.themeToggle.addEventListener("click", () => {
    const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    const nextTheme = current === "light" ? "dark" : "light";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reducedMotion) {
      setTheme(nextTheme);
      return;
    }
    document.startViewTransition(() => setTheme(nextTheme));
  });

  elements.shareButton.addEventListener("click", async () => {
    const shareData = {
      title: document.title,
      text: "一份带核验记录的 AI 中转站公开导航",
      url: window.location.href
    };
    try {
      if (navigator.share) await navigator.share(shareData);
      else {
        await copyText(window.location.href);
        showToast("页面链接已复制");
      }
    } catch (error) {
      if (error.name !== "AbortError") showToast("分享未完成，请复制浏览器地址");
    }
  });

  document.querySelectorAll("[data-open-submit]").forEach((button) => {
    button.addEventListener("click", openSubmitDialog);
  });

  document.querySelectorAll("[data-close-submit]").forEach((button) => {
    button.addEventListener("click", closeSubmitDialog);
  });

  elements.dialog.addEventListener("click", (event) => {
    const bounds = elements.dialog.getBoundingClientRect();
    const outside = event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom;
    if (outside) closeSubmitDialog();
  });

  elements.submitForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = document.querySelector("#submitName").value.trim();
    const rawUrl = document.querySelector("#submitUrl").value.trim();
    const description = document.querySelector("#submitDescription").value.trim();
    const rawSource = document.querySelector("#submitSource").value.trim();
    const nonprofit = document.querySelector("#submitNonprofit").value;
    const checkIn = document.querySelector("#submitCheckIn").value;
    const url = safeUrl(rawUrl);
    const source = safeUrl(rawSource);

    if (!name || url === "#" || !nonprofit || !checkIn || source === "#") {
      elements.submitError.textContent = "请填写站点名称、有效网址、两项分类和可访问的公开来源。";
      return;
    }

    const markdown = [
      "## 新站投稿",
      "",
      `- 站点名称：${name}`,
      `- 公开网址：${url}`,
      `- 站点属性：${nonprofit === "true" ? "公益站" : "非公益站"}`,
      `- 签到能力：${checkIn === "true" ? "可签到" : "不可签到"}`,
      `- 已知特点：${description || "待补充"}`,
      `- 公开来源：${source}`,
      `- 提交日期：${new Date().toISOString().slice(0, 10)}`,
      "- 核验状态：待站长核验",
      "",
      "> 请勿在 Issue 中粘贴 API Key、Cookie、账号或兑换码。"
    ].join("\n");

    const issueUrl = new URL(issueEndpoint);
    issueUrl.searchParams.set("title", `[站点投稿] ${name}`);
    issueUrl.searchParams.set("body", markdown);
    window.location.assign(issueUrl.toString());
  });

  document.addEventListener("keydown", (event) => {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (event.key === "/" && !typing && !elements.dialog.open) {
      event.preventDefault();
      elements.search.focus();
    }
    if (event.key === "Escape" && document.activeElement === elements.search && state.query) {
      state.query = "";
      elements.search.value = "";
      render();
    }
  });

  const initialTheme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  setTheme(initialTheme);
  render();
})();
