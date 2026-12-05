(() => {
  const statusNode = document.querySelector("#workspace-github-status");
  const detailNode = document.querySelector("#workspace-github-detail");
  const form = document.querySelector("#workspace-github-connect-form");
  const tokenInput = document.querySelector("#workspace-github-token");
  const connectButton = document.querySelector("#workspace-github-connect-button");
  const loadButton = document.querySelector("#workspace-github-load-repos");
  const disconnectButton = document.querySelector("#workspace-github-disconnect");
  const repositoriesNode = document.querySelector("#workspace-github-repositories");
  const noticeNode = document.querySelector("#workspace-github-notice");
  if (!statusNode || !detailNode || !form || !tokenInput || !connectButton || !loadButton ||
      !disconnectButton || !repositoriesNode || !noticeNode) return;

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
    if (!response.ok) throw new Error(payload.detail || `GitHub request failed (${response.status}).`);
    return payload;
  }

  function setNotice(message, isError = false) {
    noticeNode.textContent = message;
    noticeNode.classList.toggle("error", isError);
  }

  function setConnected(connected, accountLogin, lastVerifiedAt) {
    statusNode.textContent = connected ? "Connected · read-only" : "Not connected";
    detailNode.textContent = connected
      ? `Connected to ${accountLogin || "your GitHub account"}. Only repositories selected in the fine-grained token are visible to this workspace.`
      : "Connect a fine-grained token restricted to selected repositories and read-only permissions. The token is encrypted for this workspace.";
    loadButton.disabled = !connected;
    disconnectButton.disabled = !connected;
    form.hidden = connected;
    if (connected && lastVerifiedAt) {
      const verified = new Date(lastVerifiedAt);
      if (!Number.isNaN(verified.getTime())) {
        detailNode.textContent += " Last verified " + verified.toLocaleString() + ".";
      }
    }
  }

  function makeButton(label, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }

  function appendLinkedItem(container, title, url, detail) {
    const row = document.createElement("div");
    row.className = "google-result-item";
    if (typeof url === "string" && url.startsWith("https://github.com/")) {
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = title;
      row.append(link);
    } else {
      const strong = document.createElement("strong");
      strong.textContent = title;
      row.append(strong);
    }
    if (detail) {
      const text = document.createElement("p");
      text.textContent = detail;
      row.append(text);
    }
    container.append(row);
  }

  async function loadRepositoryResource(repository, kind, container) {
    container.replaceChildren();
    const loading = document.createElement("p");
    loading.textContent = "Loading " + kind.replace("-", " ") + "…";
    container.append(loading);
    try {
      const data = await request(
        "/api/workspace/github/" + kind + "?repository=" + encodeURIComponent(repository)
      );
      container.replaceChildren();
      const items = kind === "issues" ? data.issues
        : kind === "pull-requests" ? data.pull_requests
        : kind === "branches" ? data.branches
        : data.commits;
      if (!Array.isArray(items) || !items.length) {
        const empty = document.createElement("p");
        empty.textContent = "No " + kind.replace("-", " ") + " found.";
        container.append(empty);
        return;
      }
      for (const item of items) {
        if (kind === "issues") {
          appendLinkedItem(container, "#" + item.number + " · " + item.title, item.html_url,
            item.state + " · " + (item.author || "Unknown author"));
        } else if (kind === "pull-requests") {
          appendLinkedItem(container, "#" + item.number + " · " + item.title, item.html_url,
            item.state + " · " + (item.author || "Unknown author") +
            " · " + (item.head_branch || "unknown") + " → " + (item.base_branch || "unknown"));
        } else if (kind === "branches") {
          appendLinkedItem(container, item.name, null,
            (item.protected ? "Protected" : "Unprotected") + " · " + (item.commit_sha || "No commit SHA"));
        } else {
          appendLinkedItem(container, item.message || item.sha, item.html_url,
            (item.author || "Unknown author") + " · " + (item.date || ""));
        }
      }
    } catch (error) {
      container.replaceChildren();
      const message = document.createElement("p");
      message.textContent = error.message;
      container.append(message);
      setNotice(error.message, true);
    }
  }

  function renderRepositories(repositories) {
    repositoriesNode.replaceChildren();
    if (!Array.isArray(repositories) || !repositories.length) {
      const empty = document.createElement("p");
      empty.textContent = "No repositories are visible to this token. Check its selected repositories and Metadata read permission.";
      repositoriesNode.append(empty);
      return;
    }
    for (const repository of repositories) {
      const card = document.createElement("div");
      card.className = "google-result-item workspace-github-repo";
      const heading = document.createElement("div");
      heading.className = "workspace-github-repo-heading";
      if (repository.html_url) {
        const link = document.createElement("a");
        link.href = repository.html_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = repository.full_name;
        heading.append(link);
      } else {
        heading.textContent = repository.full_name || repository.name || "Repository";
      }
      const visibility = document.createElement("span");
      visibility.textContent = repository.private ? "Private" : "Public";
      heading.append(visibility);
      const description = document.createElement("p");
      description.textContent = [
        repository.description || "No description",
        repository.default_branch ? "Default branch: " + repository.default_branch : "",
        repository.updated_at ? "Updated: " + new Date(repository.updated_at).toLocaleDateString() : ""
      ].filter(Boolean).join(" · ");
      const actions = document.createElement("div");
      actions.className = "connector-actions";
      const output = document.createElement("div");
      output.className = "google-results";
      for (const [kind, label] of [
        ["issues", "Issues"],
        ["pull-requests", "Pull requests"],
        ["branches", "Branches"],
        ["commits", "Recent commits"]
      ]) {
        actions.append(makeButton(label, () => loadRepositoryResource(repository.full_name, kind, output)));
      }
      card.append(heading, description, actions, output);
      repositoriesNode.append(card);
    }
  }

  async function refreshStatus() {
    statusNode.textContent = "Checking…";
    try {
      const status = await request("/api/workspace/github/status");
      setConnected(Boolean(status.connected), status.account_login, status.last_verified_at);
      setNotice(status.connected
        ? "GitHub is connected to this workspace with read-only repository access."
        : "Connect a fine-grained GitHub token to inspect this workspace's repositories.");
    } catch (error) {
      statusNode.textContent = "Status unavailable";
      detailNode.textContent = error.message;
      loadButton.disabled = true;
      disconnectButton.disabled = true;
      setNotice(error.message, true);
    }
  }

  async function loadRepositories() {
    loadButton.disabled = true;
    setNotice("Loading repositories granted to this workspace…");
    try {
      const data = await request("/api/workspace/github/repos");
      renderRepositories(data.repositories);
      setNotice(`Loaded ${data.repositories?.length || 0} authorized repository/repositories.`);
    } catch (error) {
      setNotice(error.message, true);
    } finally {
      loadButton.disabled = false;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const accessToken = tokenInput.value.trim();
    if (!accessToken) {
      setNotice("Paste a GitHub fine-grained token first.", true);
      tokenInput.focus();
      return;
    }
    connectButton.disabled = true;
    setNotice("Verifying your GitHub token and encrypting it for this workspace…");
    try {
      const result = await request("/api/workspace/github/connect", {
        method: "POST",
        body: JSON.stringify({ access_token: accessToken })
      });
      tokenInput.value = "";
      setConnected(true, result.account_login, new Date().toISOString());
      setNotice(result.message || "GitHub connected securely.");
      await loadRepositories();
    } catch (error) {
      setNotice(error.message, true);
    } finally {
      connectButton.disabled = false;
    }
  });

  loadButton.addEventListener("click", loadRepositories);
  disconnectButton.addEventListener("click", async () => {
    disconnectButton.disabled = true;
    setNotice("Disconnecting GitHub from this workspace…");
    try {
      await request("/api/workspace/github", { method: "DELETE" });
      repositoriesNode.replaceChildren();
      setConnected(false, null, null);
      setNotice("GitHub disconnected. Its encrypted workspace token was deleted.");
    } catch (error) {
      setNotice(error.message, true);
      disconnectButton.disabled = false;
    }
  });

  refreshStatus();
})();