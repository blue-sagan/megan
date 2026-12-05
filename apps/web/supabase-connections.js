(() => {
  const statusNode = document.querySelector("#supabase-connection-status");
  const detailNode = document.querySelector("#supabase-connection-detail");
  const form = document.querySelector("#supabase-connect-form");
  const tokenInput = document.querySelector("#supabase-access-token");
  const connectButton = document.querySelector("#supabase-connect-button");
  const loadButton = document.querySelector("#supabase-load-projects");
  const disconnectButton = document.querySelector("#supabase-disconnect");
  const projectsNode = document.querySelector("#supabase-projects");
  const noticeNode = document.querySelector("#supabase-notice");
  if (!statusNode || !detailNode || !form || !tokenInput || !connectButton || !loadButton ||
      !disconnectButton || !projectsNode || !noticeNode) return;

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || `Supabase request failed (${response.status}).`);
    return payload;
  }

  function setNotice(message, isError = false) {
    noticeNode.textContent = message;
    noticeNode.classList.toggle("error", isError);
  }

  function setConnected(connected, lastVerifiedAt) {
    statusNode.textContent = connected ? "Connected · read-only" : "Not connected";
    detailNode.textContent = connected
      ? "This workspace has an encrypted token. Megan can list project metadata only; database and project changes are disabled."
      : "Connect a scoped Supabase Personal Access Token with Projects read-only access. The token is verified before it is encrypted in this workspace.";
    loadButton.disabled = !connected;
    disconnectButton.disabled = !connected;
    if (connected && lastVerifiedAt) {
      const verified = new Date(lastVerifiedAt);
      if (!Number.isNaN(verified.getTime())) {
        detailNode.textContent += " Last verified " + verified.toLocaleString() + ".";
      }
    }
    form.hidden = connected;
  }

  function renderProjects(projects) {
    projectsNode.replaceChildren();
    if (!Array.isArray(projects) || !projects.length) {
      const empty = document.createElement("p");
      empty.textContent = "No projects are visible to this token.";
      projectsNode.append(empty);
      return;
    }
    for (const project of projects) {
      const card = document.createElement("div");
      card.className = "google-result-item";
      const title = document.createElement("strong");
      title.textContent = project.name || "Unnamed project";
      const detail = document.createElement("p");
      detail.textContent = [
        project.ref ? "Ref: " + project.ref : "",
        project.organization,
        project.region,
        project.status,
        project.database_version ? "Postgres " + project.database_version : ""
      ].filter(Boolean).join(" · ");
      card.append(title, detail);
      projectsNode.append(card);
    }
  }

  async function refreshStatus() {
    statusNode.textContent = "Checking…";
    try {
      const status = await request("/api/integrations/supabase/status");
      setConnected(Boolean(status.connected), status.last_verified_at);
      if (status.connected) setNotice("Supabase connection is ready for read-only project inspection.");
      else setNotice("Connect Supabase to view projects in this workspace.");
    } catch (error) {
      statusNode.textContent = "Status unavailable";
      detailNode.textContent = error.message;
      loadButton.disabled = true;
      disconnectButton.disabled = true;
      setNotice(error.message, true);
    }
  }

  async function loadProjects() {
    loadButton.disabled = true;
    setNotice("Loading Supabase projects…");
    try {
      const data = await request("/api/integrations/supabase/projects");
      renderProjects(data.projects);
      setNotice(`Loaded ${data.projects?.length || 0} project(s). No database contents were accessed.`);
    } catch (error) {
      setNotice(error.message, true);
    } finally {
      loadButton.disabled = false;
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const accessToken = tokenInput.value.trim();
    if (!accessToken) {
      setNotice("Enter a Supabase read-only token first.", true);
      tokenInput.focus();
      return;
    }
    connectButton.disabled = true;
    setNotice("Verifying your token with Supabase and securing it for this workspace…");
    try {
      const result = await request("/api/integrations/supabase/connect", {
        method: "POST",
        body: JSON.stringify({ access_token: accessToken })
      });
      tokenInput.value = "";
      setConnected(true, new Date().toISOString());
      setNotice(result.message || "Supabase connected securely.");
      await loadProjects();
    } catch (error) {
      setNotice(error.message, true);
    } finally {
      connectButton.disabled = false;
    }
  });

  loadButton.addEventListener("click", loadProjects);
  disconnectButton.addEventListener("click", async () => {
    disconnectButton.disabled = true;
    setNotice("Disconnecting Supabase from this workspace…");
    try {
      await request("/api/integrations/supabase", { method: "DELETE" });
      renderProjects([]);
      setConnected(false, null);
      setNotice("Supabase disconnected. Its encrypted workspace token was deleted.");
    } catch (error) {
      setNotice(error.message, true);
      disconnectButton.disabled = false;
    }
  });

  refreshStatus();
})();
