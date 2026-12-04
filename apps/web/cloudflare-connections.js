(() => {
  const statusNode = document.querySelector("#cloudflare-connection-status");
  const detailNode = document.querySelector("#cloudflare-connection-detail");
  const resultsNode = document.querySelector("#cloudflare-results");
  const loadButton = document.querySelector("#cloudflare-load-workers");
  if (!statusNode || !detailNode || !resultsNode || !loadButton) return;

  async function request(path) {
    const response = await fetch(path, { headers: { Accept: "application/json" } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || data.error || `Cloudflare request failed (${response.status}).`);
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

  async function loadDeployments(scriptName, container) {
    container.textContent = "Loading deployment history…";
    try {
      const data = await request(`/api/integrations/cloudflare/deployments?script=${encodeURIComponent(scriptName)}`);
      container.replaceChildren();
      if (!data.deployments?.length) {
        container.textContent = "No deployment history was returned.";
        return;
      }
      for (const deployment of data.deployments) {
        const row = document.createElement("div");
        row.className = "google-result-item";
        const title = document.createElement("strong");
        title.textContent = deployment.id;
        const detail = document.createElement("p");
        const rollout = (deployment.versions || []).map(version => `${version.version_id || "version"}: ${version.percentage ?? "?"}%`).join(" · ");
        detail.textContent = [deployment.created_on, deployment.strategy, rollout].filter(Boolean).join(" · ");
        row.append(title, detail);
        container.append(row);
      }
    } catch (error) {
      container.textContent = error.message;
    }
  }

  async function loadWorkers() {
    loadButton.disabled = true;
    message("Loading Cloudflare Workers…");
    try {
      const data = await request("/api/integrations/cloudflare/workers");
      resultsNode.replaceChildren();
      if (!data.workers?.length) {
        message("No Workers were returned for this Cloudflare account.");
        return;
      }
      for (const worker of data.workers) {
        const card = document.createElement("div");
        card.className = "google-result-item";
        const title = document.createElement("strong");
        title.textContent = worker.id;
        const detail = document.createElement("p");
        detail.textContent = [worker.usage_model, worker.compatibility_date, worker.modified_on].filter(Boolean).join(" · ");
        const deployments = document.createElement("div");
        const button = makeButton("View deployments", () => loadDeployments(worker.id, deployments));
        card.append(title, detail, button, deployments);
        resultsNode.append(card);
      }
    } catch (error) {
      message(error.message);
    } finally {
      loadButton.disabled = false;
    }
  }

  loadButton.addEventListener("click", loadWorkers);
  request("/api/integrations/cloudflare/status").then(status => {
    statusNode.textContent = status.connected ? "Connected · read-only" : "Setup required";
    detailNode.textContent = status.connected
      ? "Server-side token active · Worker configuration and deployments are read-only."
      : "Add CLOUDFLARE_API_TOKEN as a Worker Secret and CLOUDFLARE_ACCOUNT_ID as a plain-text Worker variable. Grant Workers Scripts Read and Workers Scripts Deployments Read only.";
    loadButton.disabled = !status.connected;
  }).catch(error => {
    statusNode.textContent = "Status unavailable";
    detailNode.textContent = error.message;
    loadButton.disabled = true;
  });
})();
