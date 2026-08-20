(function () {
  try {
    var saved = localStorage.getItem("token-harbor-theme");
    if (saved === "light" || saved === "dark") {
      document.documentElement.dataset.theme = saved;
    }
  } catch (_) {
    // localStorage 可能在隐私模式中不可用；此时保留默认暗色主题。
  }
})();
