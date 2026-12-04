(() => {
  const statusNode = document.querySelector("#github-connection-status");
  const detailNode = document.querySelector("#github-connection-detail");
  const resultsNode = document.querySelector("#github-results");
  const loadButton = document.querySelector("#github-load-repos");
  if (!statusNode || !detailNode || !resultsNode || !loadButton) return;

  async function request(path) {
    const response = await fetch(path, { headers: { Accept: "application/json" } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || `GitHub request failed (${response.status}).`);
    return data;
  }

  function message(text) {
    resultsNode.replaceChildren();
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    resultsNode.append(paragraph);
  }

  function makeButton(label, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }

  async function loadResource(repository, kind, container) {
    container.textContent = "Loading…";
    try {
      const endpoint = kind === "issues" ? "issues" : "pull-requests";
      const data = await request(`/api/integrations/github/${endpoint}?repository=${encodeURIComponent(repository)}`);
      const items = kind === "issues" ? data.issues : data.pull_requests;
      container.replaceChildren();
      if (!items?.length) {
        container.textContent = `No open ${kind}.`;
        return;
      }
      for (const item of items) {
        const row = document.createElement("div");
        row.className = "google-result-item";
        const link = document.createElement("a");
        link.href = item.html_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = `#${item.number} · ${item.title}`;
        row.append(link);
        container.append(row);
      }
    } catch (error) {
      container.textContent = error.message;
    }
  }

  async function loadRepositories() {
    loadButton.disabled = true;
    message("Loading repositories…");
    try {
      const data = await request("/api/integrations/github/repos");
      resultsNode.replaceChildren();
      if (!data.repositories?.length) {
        message("No repositories were returned for this GitHub account.");
        return;
      }
      for (const repository of data.repositories) {
        const card = document.createElement("div");
        card.className = "google-result-item";
        const title = document.createElement("strong");
        title.textContent = repository.full_name;
        const description = document.createElement("p");
        description.textContent = repository.description || "No description";
        const actions = document.createElement("div");
        actions.className = "github-result-actions";
        const issues = document.createElement("div");
        const pulls = document.createElement("div");
        actions.append(
          makeButton("Open issues", () => loadResource(repository.full_name, "issues", issues)),
          makeButton("Pull requests", () => loadResource(repository.full_name, "pull requests", pulls))
        );
        card.append(title, description, actions, issues, pulls);
        resultsNode.append(card);
      }
    } catch (error) {
      message(error.message);
    } finally {
      loadButton.disabled = false;
    }
  }

  loadButton.addEventListener("click", loadRepositories);
  request("/api/integrations/github/status").then(status => {
    statusNode.textContent = status.connected ? "Connected · read-only" : "Setup required";
    detailNode.textContent = status.connected
      ? "Server-side token active · repository changes are disabled."
      : "Add a fine-grained GitHub token as the Worker secret GITHUB_TOKEN with read-only Metadata, Contents, Issues and Pull requests permissions.";
    loadButton.disabled = !status.connected;
  }).catch(error => {
    statusNode.textContent = "Status unavailable";
    detailNode.textContent = error.message;
    loadButton.disabled = true;
  });
})();
