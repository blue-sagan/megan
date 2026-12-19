(() => {
  const MAX_SHARE_LENGTH = 4000;
  const MAX_URL_LENGTH = 2048;
  const pending = [];
  let frameReady = false;
  const frame = () => document.getElementById("commandCenterFrame");
  const deliver = (detail) => {
    const target = frame();
    if (frameReady && target?.contentWindow) {
      target.contentWindow.postMessage({ type: "MEGAN_NATIVE_ACTION", detail }, window.location.origin);
    } else {
      pending.push(detail);
    }
  };
  const emit = (detail) => {
    if (!detail || typeof detail !== "object") return;
    deliver(detail);
  };
  const safeWebUrl = (value) => {
    try {
      const parsed = new URL(String(value || "").slice(0, MAX_URL_LENGTH));
      return ["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : "";
    } catch { return ""; }
  };

  window.addEventListener("message", (event) => {
    const target = frame();
    if (event.origin !== window.location.origin || event.source !== target?.contentWindow) return;
    if (event.data?.type === "MEGAN_DASHBOARD_READY") {
      frameReady = true;
      for (const detail of pending.splice(0)) {
        target.contentWindow.postMessage({ type: "MEGAN_NATIVE_ACTION", detail }, window.location.origin);
      }
    }
  });

  const params = new URLSearchParams(window.location.search);
  const title = (params.get("share_title") || "").trim().slice(0, 200);
  const text = (params.get("share_text") || "").trim().slice(0, MAX_SHARE_LENGTH);
  const sharedUrl = safeWebUrl(params.get("share_url"));
  const deepLink = (params.get("megan_url") || "").trim().slice(0, MAX_URL_LENGTH);
  const chunks = [];
  if (title) chunks.push(title);
  if (text) chunks.push(text);
  if (sharedUrl) chunks.push(sharedUrl);

  if (deepLink) {
    try {
      const parsed = new URL(deepLink);
      if (parsed.protocol === "web+megan:") {
        const deepText = (parsed.searchParams.get("text") || "").trim().slice(0, MAX_SHARE_LENGTH);
        const deepUrl = safeWebUrl(parsed.searchParams.get("url"));
        if (deepText) chunks.push(deepText);
        if (deepUrl) chunks.push(deepUrl);
      } else {
        const safeUrl = safeWebUrl(deepLink);
        if (safeUrl) chunks.push("Open this link: " + safeUrl);
      }
    } catch { /* Ignore malformed protocol payloads. */ }
  }
  if (chunks.length) emit({ type: "share", text: chunks.join("\n") });
  const widgetAction = params.get("megan_action");
  if (["companion", "new_chat", "notes", "new_note"].includes(widgetAction)) emit({ type: "navigate", action: widgetAction });

  if (params.has("share_title") || params.has("share_text") || params.has("share_url") || params.has("megan_url") || params.has("megan_action")) {
    for (const key of ["share_title", "share_text", "share_url", "megan_url", "megan_action"]) params.delete(key);
    const query = params.toString();
    history.replaceState(history.state, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
  }

  if ("launchQueue" in window && typeof window.launchQueue?.setConsumer === "function") {
    window.launchQueue.setConsumer((launchParams) => {
      const files = Array.from(launchParams?.files || []).filter((handle) => handle && typeof handle.getFile === "function");
      if (files.length) emit({ type: "files", handles: files });
    });
  }

  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.type === "MEGAN_BACKGROUND_SYNC") {
      const target = frame();
      if (frameReady && target?.contentWindow) {
        target.contentWindow.postMessage({ type: "MEGAN_BACKGROUND_SYNC" }, window.location.origin);
      }
    }
  });
})();
