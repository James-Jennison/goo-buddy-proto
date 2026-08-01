import { loadDashboardSource, renderDashboard } from "/dashboard.js";
import { loadSetup, renderSettings, submitSetup } from "/settings.js";

function requiredElement(selector) {
  const node = document.querySelector(selector);
  if (node === null) throw new Error(`Goo Buddy shell is missing ${selector}`);
  return node;
}

const shell = requiredElement("#app-shell");
const sidebarToggle = requiredElement("#sidebar-toggle");
const mobileMenu = requiredElement("#mobile-menu");
const navScrim = requiredElement("#nav-scrim");
const dashboardNavigation = requiredElement("#nav-dashboard");
const settingsNavigation = requiredElement("#nav-settings");
const dashboardPage = requiredElement("#dashboard-page");
const settingsPage = requiredElement("#settings-page");
const pageLocation = requiredElement("#page-location");
const settingsRoot = requiredElement("#settings-root");
const targets = {
  root: requiredElement("#dashboard-root"),
  selectedPrinter: requiredElement("#selected-printer"),
  sourceStatus: requiredElement("#source-status"),
  sourcePlatform: requiredElement("#source-platform")
};

let csrfToken;

function setDesktopNavigationCollapsed(collapsed) {
  shell.setAttribute("data-nav-collapsed", collapsed ? "true" : "false");
  sidebarToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  sidebarToggle.setAttribute("aria-label", collapsed ? "Expand navigation" : "Collapse navigation");
}

function setMobileNavigationOpen(open) {
  shell.setAttribute("data-mobile-nav", open ? "open" : "closed");
  mobileMenu.setAttribute("aria-expanded", open ? "true" : "false");
  mobileMenu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
  navScrim.hidden = !open;
  if (open) dashboardNavigation.focus();
}

async function refreshDashboard() {
  renderDashboard(targets, await loadDashboardSource());
}

async function refreshSettings() {
  renderSettings(settingsRoot, { kind: "loading" });
  const presentation = await loadSetup();
  if (presentation.kind === "setup") csrfToken = presentation.csrfToken;
  renderSettings(settingsRoot, presentation);
}

async function selectPage(page) {
  const settings = page === "settings";
  dashboardPage.hidden = settings;
  settingsPage.hidden = !settings;
  dashboardNavigation.classList.toggle("is-active", !settings);
  settingsNavigation.classList.toggle("is-active", settings);
  dashboardNavigation.toggleAttribute("aria-current", !settings);
  settingsNavigation.toggleAttribute("aria-current", settings);
  pageLocation.textContent = settings ? "Settings" : "Dashboard";
  setMobileNavigationOpen(false);
  if (settings) await refreshSettings();
  else await refreshDashboard();
}

sidebarToggle.addEventListener("click", () => {
  setDesktopNavigationCollapsed(shell.getAttribute("data-nav-collapsed") !== "true");
});
mobileMenu.addEventListener("click", () => {
  setMobileNavigationOpen(shell.getAttribute("data-mobile-nav") !== "open");
});
navScrim.addEventListener("click", () => setMobileNavigationOpen(false));
dashboardNavigation.addEventListener("click", (event) => {
  event.preventDefault();
  void selectPage("dashboard");
});
settingsNavigation.addEventListener("click", () => { void selectPage("settings"); });

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && shell.getAttribute("data-mobile-nav") === "open") {
    setMobileNavigationOpen(false);
    mobileMenu.focus();
  }
});

settingsRoot.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-setup-form='draft']");
  if (form === null || csrfToken === undefined) return;
  event.preventDefault();
  const data = new FormData(form);
  renderSettings(settingsRoot, { kind: "loading" });
  const presentation = await submitSetup("/api/v1/setup/draft", {
    displayLabel: data.get("displayLabel"),
    ipv4Address: data.get("ipv4Address")
  }, csrfToken);
  renderSettings(settingsRoot, presentation);
  await refreshDashboard();
});

settingsRoot.addEventListener("click", async (event) => {
  const control = event.target.closest("[data-setup-action]");
  if (control === null || csrfToken === undefined) return;
  const action = control.getAttribute("data-setup-action");
  const routes = {
    preview: ["/api/v1/setup/preview", {}],
    confirm: ["/api/v1/setup/confirm", {}],
    enable: ["/api/v1/setup/enable", {}],
    disable: ["/api/v1/setup/disable", {}],
    revoke: ["/api/v1/setup/revoke", {}],
    "mode-simulator": ["/api/v1/setup/mode", { mode: "simulator" }],
    "mode-authorized": ["/api/v1/setup/mode", { mode: "authorized_printer" }],
    reset: ["/api/v1/setup/reset", {}]
  };
  const route = routes[action];
  if (route === undefined) return;
  renderSettings(settingsRoot, { kind: "loading" });
  const presentation = await submitSetup(route[0], route[1], csrfToken);
  renderSettings(settingsRoot, presentation);
  await refreshDashboard();
});

renderDashboard(targets, { kind: "loading" });
await refreshDashboard();
setInterval(() => {
  if (!dashboardPage.hidden) void refreshDashboard();
}, 2_000);
