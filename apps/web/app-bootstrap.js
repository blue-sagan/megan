const viewNames = ["overview", "schedules", "connections", "workspace", "memory", "activity"];
const scripts = [
  "service-mode.js",
  "provider-connections.js",
  "github-connections.js",
  "cloudflare-connections.js",
  "workspace-connections.js",
  "app.js",
  "chat.js",
  "memory.js",
  "google-connections.js",
  "schedules.js",
  "voice-core.js",
  "voice.js"
];

const root = document.querySelector("[data-app-root]");
const mount = document.querySelector("[data-app-views]");

async function loadViews() {
  const fragments = await Promise.all(viewNames.map(async (name) => {
    const response = await fetch("/assets/views/" + name + ".html", {
      credentials: "same-origin",
      headers: { Accept: "text/html" },
      cache: "no-cache"
    });
    if (!response.ok) throw new Error("Unable to load the " + name + " view.");
    return response.text();
  }));
  mount.innerHTML = fragments.join("\n");
}

async function loadScripts() {
  for (const source of scripts) {
    await import("/assets/" + source);
  }
}

const routeForView = {
  overview: "/app",
  activity: "/app/activity",
  schedules: "/app/schedules",
  connections: "/app/connections",
  workspace: "/app/workspace",
  memory: "/app/memory"
};

function resolveView() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/app";
  const route = Object.entries(routeForView).find(([, value]) => value === path);
  if (route) return route[0];
  const hash = window.location.hash.slice(1);
  if (hash === "activity" || hash === "schedules" || hash === "connections" || hash === "memory" || hash === "workspace") return hash;
  return "overview";
}

function showView(name, options = {}) {
  const selected = viewNames.includes(name) ? name : "overview";
  document.querySelectorAll("[data-app-view]").forEach((view) => {
    view.hidden = view.dataset.appView !== selected;
  });
  document.querySelectorAll("[data-app-link]").forEach((link) => {
    const linkView = link.dataset.appLink;
    link.classList.toggle("active", linkView === selected || (selected === "overview" && linkView === "approvals"));
    if (linkView === selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (!options.preserveScroll) window.scrollTo({ top: 0, behavior: "instant" });
  const title = {
    overview: "JARVIS COMMAND CENTER",
    activity: "ACTIVITY LOG",
    schedules: "SCHEDULED RESEARCH",
    connections: "CONNECTIONS & SETUP",
    workspace: "TEAM WORKSPACE",
    memory: "MEMORY"
  }[selected];
  const breadcrumb = document.querySelector(".breadcrumb strong");
  if (breadcrumb) breadcrumb.textContent = title;
  if (selected === "overview" && window.location.hash === "#approvals") {
    requestAnimationFrame(() => document.querySelector("#approvals")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  document.querySelector("#sidebar")?.classList.remove("open");
}

function navigate(name, options = {}) {
  if (name === "approvals") {
    if (!options.popstate) history.pushState({ view: "overview" }, "", "/app#approvals");
    else if (window.location.hash !== "#approvals") history.replaceState({ view: "overview" }, "", "/app#approvals");
    showView("overview", { preserveScroll: true });
    requestAnimationFrame(() => document.querySelector("#approvals")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    return;
  }
  const target = routeForView[name] || routeForView.overview;
  if (!options.popstate && window.location.pathname !== target) history.pushState({ view: name }, "", target);
  showView(name);
}

function installNavigation() {
  document.addEventListener("click", (event) => {
    const link = event.target.closest("[data-app-link]");
    if (!link) return;
    event.preventDefault();
    navigate(link.dataset.appLink);
    if (link.closest("#account-menu")) closeAccountMenu();
  });
  window.addEventListener("popstate", () => showView(resolveView()));
  window.addEventListener("hashchange", () => {
    if (window.location.hash === "#approvals") navigate("approvals", { popstate: true });
    else if (window.location.hash) showView(resolveView(), { preserveScroll: true });
  });
}

function closeAccountMenu() {
  const menu = document.querySelector("#account-menu");
  const toggle = document.querySelector("#account-menu-toggle");
  if (!menu || !toggle) return;
  menu.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
}

function installAccountMenu() {
  const menu = document.querySelector("#account-menu");
  const toggle = document.querySelector("#account-menu-toggle");
  if (!menu || !toggle) return;
  toggle.addEventListener("click", () => {
    const open = menu.hidden;
    menu.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  });
  fetch("/api/me", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then((response) => response.ok ? response.json() : null)
    .then((account) => {
      if (!account?.email) return;
      const email = String(account.email);
      const localPart = email.split("@")[0];
      const name = document.querySelector("#profile-name");
      const emailLabel = document.querySelector("#profile-email");
      const avatar = document.querySelector("#profile-avatar");
      if (name) name.textContent = localPart || "Account";
      if (emailLabel) emailLabel.textContent = email;
      if (avatar) avatar.textContent = (localPart || email).slice(0, 1).toUpperCase();
      const topbarAvatar = document.querySelector(".topbar-right .avatar");
      if (topbarAvatar) topbarAvatar.textContent = (localPart || email).slice(0, 1).toUpperCase();
    })
    .catch(() => {});
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".account-menu-wrap")) closeAccountMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAccountMenu();
  });
}

function installSidebarCollapse() {
  const toggle = document.querySelector("#sidebar-collapse-toggle");
  if (!toggle || !root) return;
  const key = "megan-sidebar-collapsed";
  const apply = (collapsed) => {
    root.classList.toggle("sidebar-collapsed", collapsed);
    toggle.setAttribute("aria-pressed", String(collapsed));
    toggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    toggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
    toggle.textContent = collapsed ? "›" : "‹";
  };
  let initial = false;
  try { initial = localStorage.getItem(key) === "true"; } catch {}
  apply(initial);
  toggle.addEventListener("click", () => {
    const collapsed = !root.classList.contains("sidebar-collapsed");
    apply(collapsed);
    try { localStorage.setItem(key, String(collapsed)); } catch {}
  });
}

async function start() {
  try {
    await loadViews();
    installNavigation();
    installAccountMenu();
    installSidebarCollapse();
    showView(resolveView(), { preserveScroll: true });
    await loadScripts();
  } catch (error) {
    console.error("Megan app bootstrap failed:", error);
    mount.innerHTML = '<section class="panel app-load-error"><h2>Unable to load Megan</h2><p id="app-load-error-message"></p><button type="button" class="secondary-button" id="app-retry">Try again</button></section>';
    mount.querySelector("#app-load-error-message").textContent = String(error.message || "A dashboard module could not be loaded.");
    mount.querySelector("#app-retry")?.addEventListener("click", () => location.reload());
  }
}

start();
