"use strict";
/* Shared chrome: theme toggle, mobile menu, keyboard shortcuts. */
(() => {
  const root = document.documentElement;
  const KEY = "dlima-theme";
  const themeButton = document.getElementById("theme-toggle");
  const dark = () => root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  function label() {
    if (!themeButton) return;
    const next = dark() ? "light" : "dark";
    themeButton.title = `Switch to ${next} theme (T)`;
    themeButton.setAttribute("aria-label", `Switch to ${next} theme`);
  }
  function toggleTheme() {
    root.dataset.theme = dark() ? "light" : "dark";
    try { localStorage.setItem(KEY, root.dataset.theme); } catch (error) { /* private mode */ }
    label();
    document.dispatchEvent(new CustomEvent("dlima:theme", {detail: root.dataset.theme}));
  }
  themeButton?.addEventListener("click", toggleTheme);
  label();

  const menu = document.getElementById("menu-toggle");
  const tabs = document.getElementById("site-nav");
  function setMenu(open) {
    if (!menu || !tabs) return;
    tabs.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
  }
  menu?.addEventListener("click", () => setMenu(!tabs.classList.contains("open")));
  document.addEventListener("click", event => {
    if (tabs?.classList.contains("open") && !event.target.closest("#site-nav, #menu-toggle")) setMenu(false);
  });

  const dialog = document.getElementById("shortcuts");
  document.getElementById("shortcuts-close")?.addEventListener("click", () => dialog.close());

  function pageSearch() {
    return document.querySelector("[data-primary-search]")
      || document.getElementById("document-search")
      || (getComputedStyle(document.querySelector(".bar-search") || document.body).display !== "none"
          ? document.querySelector(".bar-search input") : null)
      || document.querySelector(".tabs-search input");
  }
  document.addEventListener("keydown", event => {
    const typing = event.target.closest("input, textarea, select, [contenteditable]");
    if (event.key === "Escape") {
      setMenu(false);
      if (typing && event.target.closest(".bar-search")) event.target.blur();
      return;
    }
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "/") {
      const input = pageSearch();
      if (!input) return;
      event.preventDefault();
      if (input.closest(".tabs-search")) setMenu(true);
      input.focus();
      input.select?.();
    } else if (event.key === "t" || event.key === "T") {
      toggleTheme();
    } else if (event.key === "?" && dialog?.showModal) {
      dialog.open ? dialog.close() : dialog.showModal();
    }
  });

  // Infinite scroll for result lists: a visible [data-autoload] button is pressed once it comes within reach of the
  // viewport. The button stays as the keyboard fallback; the fixed footer keeps the site links in view meanwhile.
  let pending = 0;
  function autoload() {
    pending = 0;
    for (const button of document.querySelectorAll("[data-autoload]")) {
      if (button.hidden || button.disabled || button.closest("[hidden]") || !button.offsetParent) continue;
      if (button.getBoundingClientRect().top < innerHeight + 600) {
        button.click();
        schedule();
        return;
      }
    }
  }
  function schedule() {
    if (!pending) pending = setTimeout(autoload, 30);
  }
  addEventListener("scroll", schedule, {passive: true});
  addEventListener("resize", schedule);
})();
