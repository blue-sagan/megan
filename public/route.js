(() => {
  const currentPath = window.location.pathname;
  const path = currentPath.endsWith("/") && currentPath !== "/"
    ? currentPath.slice(0, -1)
    : currentPath;

  // The public landing page has no need to download the authenticated workspace.
  if (path !== "/login" && path !== "/app") return;

  const script = document.createElement("script");
  script.src = "/app.js?v=20261209-sw-retirement";
  script.async = true;
  script.onerror = () => {
    if (path === "/app") {
      window.location.replace("/login");
      return;
    }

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
