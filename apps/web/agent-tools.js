(() => {
  const root = document.querySelector("[data-agent-tools]");
  if (!root) return;
  const $ = selector => root.querySelector(selector);
  const labels = {
    programmatic_tool_calling: "Programmatic tool calling",
    image_generation: "Image generation",
    code_execution: "Code execution",
    file_access: "Workspace file access",
    apply_patch: "Apply patch",
    view_images: "Image understanding",
    video_creation: "Video creation",
    browser_automation: "Browser automation"
  };
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  async function request(path, options = {}) {
    const response = await fetch(path, { credentials: "same-origin", ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Megan tool request failed.");
    return data;
  }
  async function refresh() {
    const status = $("#agent-tools-status");
    const host = $("#agent-tools-capabilities");
    try {
      const data = await request("/api/tools");
      const capabilities = Array.isArray(data.capabilities) ? data.capabilities : [];
      host.innerHTML = '<div class="provider-rows">' + capabilities.map(item =>
        '<div class="provider-row"><div><strong>' + escapeHtml(labels[item.id] || item.name) + '</strong><small>' + escapeHtml(item.description) + '</small></div><span class="' + (item.available ? "provider-active" : "approval-type") + '">' + (item.available ? "Available" : "Needs setup") + '</span></div>'
      ).join("") + '</div>';
      const available = capabilities.filter(item => item.available).length;
      status.textContent = available + " / " + capabilities.length + " ready";
    } catch (error) {
      status.textContent = "Unavailable";
      host.textContent = error.message;
    }
  }
  const form = $("#agent-tool-form");
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#agent-tool-submit");
    const tool = $("#agent-tool-name").value;
    let args;
    try { args = JSON.parse($("#agent-tool-arguments").value || "{}"); }
    catch { $("#agent-tools-status").textContent = "Tool arguments must be valid JSON."; return; }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      $("#agent-tools-status").textContent = "Tool arguments must be a JSON object.";
      return;
    }
    button.disabled = true;
    $("#agent-tools-status").textContent = "Preparing approval request…";
    try {
      const result = await request("/api/actions", {
        method: "POST",
        body: JSON.stringify({
          kind: "agent_tool_execution",
          summary: "Run " + (labels[tool] || tool),
          details: "Requested tool: " + tool + ". Review the arguments and approve before execution.",
          payload: { tool, arguments: args }
        })
      });
      $("#agent-tools-status").textContent = result.status === "pending_approval"
        ? "Approval request created. Review it in the Approval Inbox."
        : "Tool request created.";
      document.dispatchEvent(new CustomEvent("megan:toast", { detail: "Tool request added to the approval inbox." }));
      window.location.hash = "approvals";
    } catch (error) {
      $("#agent-tools-status").textContent = error.message;
    } finally { button.disabled = false; }
  });
  const imageForm = $("#agent-image-view-form");
  imageForm?.addEventListener("submit", async event => {
    event.preventDefault();
    const file = $("#agent-image-file").files?.[0];
    const resultHost = $("#agent-image-view-result");
    const button = $("#agent-image-view-button");
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      resultHost.textContent = "Choose a PNG, JPEG or WebP image no larger than 5 MB.";
      return;
    }
    button.disabled = true;
    resultHost.textContent = "Analyzing image…";
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const data = await request("/api/tools/view-image", {
        method: "POST",
        body: JSON.stringify({
          image_base64: btoa(binary),
          mime_type: file.type,
          prompt: $("#agent-image-question").value.trim()
        })
      });
      resultHost.textContent = data.description || "No image description was returned.";
    } catch (error) {
      resultHost.textContent = error.message;
    } finally { button.disabled = false; }
  });
  const browserSessionForm = $("#browser-session-form");
  const browserSessionStatus = $("#browser-session-status");
  const browserSessionLink = $("#browser-session-live-view");
  let activeBrowserSessionId = "";
  function showBrowserSession(session) {
    if (!session) {
      activeBrowserSessionId = "";
      browserSessionLink.hidden = true;
      browserSessionLink.removeAttribute("href");
      browserSessionStatus.textContent = "No active remote browser session. Open a public HTTPS site above to start one.";
      return;
    }
    activeBrowserSessionId = session.id;
    $("#browser-session-url").value = session.url || $("#browser-session-url").value;
    browserSessionLink.href = session.live_view_url;
    browserSessionLink.hidden = false;
    browserSessionStatus.textContent = "Connected to " + (session.title || session.url) + ". Session expires: " + new Date(session.expires_at).toLocaleTimeString() + ".";
  }
  async function refreshBrowserSession() {
    browserSessionStatus.textContent = "Checking remote browser session…";
    try {
      const data = await request("/api/browser/sessions");
      showBrowserSession(data.session || null);
    } catch (error) {
      browserSessionStatus.textContent = error.message;
      browserSessionLink.hidden = true;
    }
  }
  browserSessionForm?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#browser-session-open");
    button.disabled = true;
    browserSessionStatus.textContent = "Starting a guarded remote browser…";
    try {
      const session = await request("/api/browser/sessions", {
        method: "POST",
        body: JSON.stringify({ url: $("#browser-session-url").value.trim() })
      });
      showBrowserSession(session);
      document.dispatchEvent(new CustomEvent("megan:toast", { detail: "Cloud Browser Mode is ready. Open Live View to see the remote page." }));
    } catch (error) {
      browserSessionStatus.textContent = error.message;
    } finally { button.disabled = false; }
  });
  $("#browser-session-refresh")?.addEventListener("click", refreshBrowserSession);
  $("#browser-session-close")?.addEventListener("click", async () => {
    if (!activeBrowserSessionId) return;
    const button = $("#browser-session-close");
    button.disabled = true;
    try {
      await request("/api/browser/sessions/" + activeBrowserSessionId, { method: "DELETE" });
      showBrowserSession(null);
    } catch (error) {
      browserSessionStatus.textContent = error.message;
    } finally { button.disabled = false; }
  });
  refreshBrowserSession();
  refresh();
})();
