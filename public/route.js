(() => {
  const currentPath = window.location.pathname;
  const path = currentPath.endsWith("/") && currentPath !== "/"
    ? currentPath.slice(0, -1)
    : currentPath;

  // Register the root-scoped PWA shell on the public entry point as well, so installability
  // audits can discover the service worker before a user signs in. API/auth paths are never cached.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("/app-sw.js", { scope: "/" }).catch(() => {});
  }

  // Native file, share and protocol launch data is consumed only inside Megan.
  if (path === "/app" || path === "/login") {
    const capabilities = document.createElement("script");
    capabilities.src = "/store-capabilities.js";
    capabilities.async = false;
    document.head.append(capabilities);
  }

  // The public landing page has no need to download the authenticated workspace.
  if (path !== "/login" && path !== "/app") return;

  const script = document.createElement("script");
  script.src = "/app.js?v=20261210-static-recovery";
  script.async = false;
  script.onerror = () => {
    const landing = document.getElementById("landingPage");
    const auth = document.getElementById("authScreen");
    const status = document.getElementById("authStatus");
    if (landing) landing.hidden = true;
    if (auth) auth.hidden = false;
    if (status) {
      status.textContent = "Megan could not load. Check your connection and refresh.";
      status.classList.add("error");
    }
  };
  document.head.append(script);
})();
