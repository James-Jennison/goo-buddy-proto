import { loadDashboardSource, renderDashboard } from "/dashboard.js";

function requiredElement(selector) {
  const node = document.querySelector(selector);
  if (node === null) throw new Error(`Dashboard shell is missing ${selector}`);
  return node;
}

const shell = requiredElement("#app-shell");
const sidebarToggle = requiredElement("#sidebar-toggle");
const mobileMenu = requiredElement("#mobile-menu");
const navScrim = requiredElement("#nav-scrim");
const activeNavigation = requiredElement(".nav-item.is-active");
const targets = {
  root: requiredElement("#dashboard-root"),
  selectedPrinter: requiredElement("#selected-printer"),
  sourceStatus: requiredElement("#source-status"),
  sourcePlatform: requiredElement("#source-platform")
};

function setDesktopNavigationCollapsed(collapsed) {
  shell.setAttribute("data-nav-collapsed", collapsed ? "true" : "false");
  sidebarToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  sidebarToggle.setAttribute(
    "aria-label",
    collapsed ? "Expand navigation" : "Collapse navigation"
  );
}

function setMobileNavigationOpen(open) {
  shell.setAttribute("data-mobile-nav", open ? "open" : "closed");
  mobileMenu.setAttribute("aria-expanded", open ? "true" : "false");
  mobileMenu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
  navScrim.hidden = !open;
  if (open) activeNavigation.focus();
}

sidebarToggle.addEventListener("click", () => {
  setDesktopNavigationCollapsed(shell.getAttribute("data-nav-collapsed") !== "true");
});

mobileMenu.addEventListener("click", () => {
  setMobileNavigationOpen(shell.getAttribute("data-mobile-nav") !== "open");
});

navScrim.addEventListener("click", () => setMobileNavigationOpen(false));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && shell.getAttribute("data-mobile-nav") === "open") {
    setMobileNavigationOpen(false);
    mobileMenu.focus();
  }
});

renderDashboard(targets, { kind: "loading" });
renderDashboard(targets, await loadDashboardSource());
