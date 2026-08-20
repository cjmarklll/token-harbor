(function () {
  "use strict";

  const sites = Array.isArray(window.TOKEN_HARBOR_SITES) ? window.TOKEN_HARBOR_SITES : [];
  const meta = window.TOKEN_HARBOR_META || {};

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
    return /^#[0-9a-f]{6}$/i.test(String(value)) ? value : "#d8ff3e";
  }

  function formatDate(value) {
    if (!value) return "—";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return "日期待补";
    const [year, month, day] = value.split("-");
    return `${month} / ${day} / ${year}`;
  }

  function searchableText(site) {
    return [
      site.name,
      site.description,
      site.isNonprofit ? "公益站" : "非公益站",
      site.hasCheckIn ? "可签到" : "不可签到",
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

    const statusRank = { verified: 0, limited: 1, watch: 2 };
    return result.sort((left, right) => {
      if (state.sort === "name") return left.name.localeCompare(right.name, "zh-CN");
      if (state.sort === "verified") return String(right.lastVerified).localeCompare(String(left.lastVerified));
      return (statusRank[left.status] ?? 9) - (statusRank[right.status] ?? 9)
        || String(right.lastVerified).localeCompare(String(left.lastVerified));
    });
  }

  function statusClass(status) {
    return ["verified", "limited", "watch"].includes(status) ? status : "watch";
  }

  function createSiteCard(site, index) {
    const url = safeUrl(site.url);
    const domain = url === "#" ? "链接待修复" : new URL(url).hostname.replace(/^www\./, "");
    const models = (site.models || []).map((model) => `<span class="model-chip">${escapeHtml(model)}</span>`).join("");
    const features = (site.features || []).slice(0, 2).map((feature) => `<span class="feature-chip">${escapeHtml(feature)}</span>`).join("");
    const classifications = [
      `<span class="classification-chip type-${site.isNonprofit ? "nonprofit" : "commercial"}">${site.isNonprofit ? "公益站" : "非公益"}</span>`,
      `<span class="classification-chip checkin-${site.hasCheckIn ? "yes" : "no"}">${site.hasCheckIn ? "可签到" : "不可签到"}</span>`
    ].join("");
    const accent = safeAccent(site.accent);

    return `
      <article class="site-card" data-site-id="${escapeHtml(site.id)}" style="--card-accent:${accent};animation-delay:${Math.min(index * 45, 360)}ms">
        <div class="card-top">
          <div class="card-identity">
            <span class="site-avatar" aria-hidden="true">${escapeHtml(site.initials || site.name.slice(0, 2))}</span>
            <div class="card-title">
              <h3 title="${escapeHtml(site.name)}">${escapeHtml(site.name)}</h3>
              <span class="card-domain">${escapeHtml(domain)}</span>
            </div>
          </div>
        </div>
        <div class="card-status-row">
          <span class="status-chip status-${statusClass(site.status)}">${escapeHtml(site.statusLabel)}</span>
          ${classifications}
          ${features}
        </div>
        <p class="card-description">${escapeHtml(site.description)}</p>
        <div class="model-list" aria-label="支持或涉及的模型">${models}</div>
        <footer class="card-footer">
          <span class="verification-date">资料核验 <b>${escapeHtml(formatDate(site.lastVerified))}</b></span>
          <div class="card-actions">
            <button class="copy-button" type="button" data-copy-url="${escapeHtml(url)}" aria-label="复制 ${escapeHtml(site.name)} 的网址" title="复制网址">⌘</button>
            <a class="visit-button" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="打开 ${escapeHtml(site.name)}（新窗口）">打开 <span>↗</span></a>
          </div>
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
    elements.resultLabel.textContent = `${results.length} / ${sites.length} ROUTES`;

    const hasNoData = sites.length === 0;
    elements.emptyEyebrow.textContent = hasNoData ? "EMPTY MANIFEST" : "NO SIGNAL";
    elements.emptyTitle.textContent = hasNoData ? "站点清单已清空" : "这条航线上暂时没有站点";
    elements.emptyDescription.textContent = hasNoData
      ? "请在 sites.js 中添加你自己核验过的站点资料。"
      : "换个关键词，或清除筛选条件再试试。";
    elements.emptyAction.dataset.action = hasNoData ? "submit" : "reset";
    elements.emptyAction.innerHTML = hasNoData ? "打开投稿模板 <span>↗</span>" : "重置搜索 <span>↺</span>";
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

  function clearSearchAndFilters() {
    state.query = "";
    state.filters.nonprofit = "all";
    state.filters.checkIn = "all";
    elements.search.value = "";
    elements.filters.querySelectorAll("[data-filter]").forEach((button) => {
      const active = button.dataset.filter === "all";
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    render();
    elements.search.focus();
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
    elements.dialog.close();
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
    elements.filters.querySelectorAll(`[data-filter-group="${group}"]`).forEach((candidate) => {
      const active = candidate === button;
      candidate.classList.toggle("is-active", active);
      candidate.setAttribute("aria-pressed", String(active));
    });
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

  elements.submitForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = document.querySelector("#submitName").value.trim();
    const rawUrl = document.querySelector("#submitUrl").value.trim();
    const description = document.querySelector("#submitDescription").value.trim();
    const rawSource = document.querySelector("#submitSource").value.trim();
    const nonprofit = document.querySelector("#submitNonprofit").value;
    const checkIn = document.querySelector("#submitCheckIn").value;
    const url = safeUrl(rawUrl);
    const source = rawSource ? safeUrl(rawSource) : "";

    if (!name || url === "#" || !nonprofit || !checkIn) {
      elements.submitError.textContent = "请填写站点名称、有效网址和两项站点分类。";
      return;
    }
    if (rawSource && source === "#") {
      elements.submitError.textContent = "公开来源需要是有效的 HTTP(S) 网址。";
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
      `- 公开来源：${source || "待补充"}`,
      `- 提交日期：${new Date().toISOString().slice(0, 10)}`,
      "",
      "> 请勿在 Issue 中粘贴 API Key、Cookie、账号或兑换码。"
    ].join("\n");

    try {
      await copyText(markdown);
      elements.submitForm.reset();
      closeSubmitDialog();
      showToast("投稿内容已复制，可粘贴到 GitHub Issue");
    } catch (_) {
      elements.submitError.textContent = "自动复制失败，请检查浏览器剪贴板权限。";
    }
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
