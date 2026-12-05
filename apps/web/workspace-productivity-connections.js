(() => {
  const $ = selector => document.querySelector(selector);
  const request = async (path, options = {}) => {
    const response = await fetch(path, {
      credentials: "same-origin", cache: "no-store", ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Integration request failed.");
    return data;
  };
  const setStatus = (id, connected, label) => {
    const node = $("#" + id);
    if (node) node.textContent = connected ? label || "Connected" : "Not connected";
  };
  const setNotice = (id, message, error = false) => {
    const node = $("#" + id);
    if (!node) return;
    node.textContent = message;
    node.classList.toggle("error", error);
  };
  const renderNotion = results => {
    const host = $("#workspace-notion-results");
    host.replaceChildren();
    for (const item of results || []) {
      const row = document.createElement("article");
      row.className = "google-result";
      const title = item.url ? document.createElement("a") : document.createElement("strong");
      title.textContent = item.title || "Untitled";
      if (item.url) { title.href = item.url; title.target = "_blank"; title.rel = "noopener noreferrer"; }
      const meta = document.createElement("small");
      meta.textContent = (item.object || "page") + (item.last_edited_time ? " · Edited " + item.last_edited_time : "");
      row.append(title, meta);
      host.append(row);
    }
    if (!host.childElementCount) host.textContent = "No matching Notion pages or databases were found.";
  };
  const renderSlackMessages = messages => {
    const host = $("#workspace-slack-results");
    host.replaceChildren();
    for (const message of messages || []) {
      const row = document.createElement("article");
      row.className = "google-result";
      const body = document.createElement("p");
      body.textContent = message.text || "(empty message)";
      const meta = document.createElement("small");
      meta.textContent = (message.user ? "User " + message.user : "Slack message") + (message.ts ? " · " + new Date(Number(message.ts) * 1000).toLocaleString() : "");
      row.append(body, meta);
      host.append(row);
    }
    if (!host.childElementCount) host.textContent = "No messages returned. Check that the bot is a member of this channel and has history scopes.";
  };

  async function loadNotionStatus() {
    try {
      const status = await request("/api/workspace/notion/status");
      setStatus("workspace-notion-status", status.connected);
      $("#workspace-notion-detail").textContent = status.connected ? "Connected read-only" + (status.workspace_name ? " · " + status.workspace_name : "") : "Read-only access. Share pages with the Notion integration to grant access.";
      $("#workspace-notion-disconnect").disabled = !status.connected;
      $("#workspace-notion-search-button").disabled = !status.connected;
      setNotice("workspace-notion-notice", status.connected ? "Notion connection verified." : "Connect a Notion internal integration.");
    } catch (error) { setStatus("workspace-notion-status", false, "Unavailable"); setNotice("workspace-notion-notice", error.message, true); }
  }
  async function loadSlackStatus() {
    try {
      const status = await request("/api/workspace/slack/status");
      setStatus("workspace-slack-status", status.connected);
      $("#workspace-slack-detail").textContent = status.connected ? "Read-only Slack workspace" + (status.team_name ? " · " + status.team_name : "") : "Read-only channel history. Invite the bot to the channels Megan should read.";
      $("#workspace-slack-disconnect").disabled = !status.connected;
      $("#workspace-slack-load-channels").disabled = !status.connected;
      setNotice("workspace-slack-notice", status.connected ? "Slack connection verified." : "Connect a Slack bot token.");
    } catch (error) { setStatus("workspace-slack-status", false, "Unavailable"); setNotice("workspace-slack-notice", error.message, true); }
  }

  $("#workspace-notion-connect-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-notion-connect-button");
    button.disabled = true;
    try {
      const token = $("#workspace-notion-token").value.trim();
      const result = await request("/api/workspace/notion/connect", { method: "POST", body: JSON.stringify({ access_token: token }) });
      $("#workspace-notion-token").value = "";
      setNotice("workspace-notion-notice", "Notion connected in read-only mode" + (result.workspace_name ? " · " + result.workspace_name : "") + ".");
      await loadNotionStatus();
    } catch (error) { setNotice("workspace-notion-notice", error.message, true); }
    finally { button.disabled = false; }
  });
  $("#workspace-notion-search-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-notion-search-button");
    button.disabled = true;
    try {
      const query = $("#workspace-notion-query").value.trim();
      const result = await request("/api/workspace/notion/search?q=" + encodeURIComponent(query));
      renderNotion(result.results);
      setNotice("workspace-notion-notice", (result.results || []).length + " Notion result(s) loaded.");
    } catch (error) { setNotice("workspace-notion-notice", error.message, true); }
    finally { button.disabled = false; }
  });
  $("#workspace-notion-disconnect")?.addEventListener("click", async () => {
    const button = $("#workspace-notion-disconnect");
    button.disabled = true;
    try { await request("/api/workspace/notion", { method: "DELETE" }); renderNotion([]); await loadNotionStatus(); }
    catch (error) { setNotice("workspace-notion-notice", error.message, true); button.disabled = false; }
  });

  $("#workspace-slack-connect-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-slack-connect-button");
    button.disabled = true;
    try {
      const botToken = $("#workspace-slack-token").value.trim();
      const result = await request("/api/workspace/slack/connect", { method: "POST", body: JSON.stringify({ bot_token: botToken }) });
      $("#workspace-slack-token").value = "";
      setNotice("workspace-slack-notice", "Slack connected read-only" + (result.team_name ? " · " + result.team_name : "") + ".");
      await loadSlackStatus();
    } catch (error) { setNotice("workspace-slack-notice", error.message, true); }
    finally { button.disabled = false; }
  });
  $("#workspace-slack-load-channels")?.addEventListener("click", async () => {
    const button = $("#workspace-slack-load-channels");
    button.disabled = true;
    try {
      const result = await request("/api/workspace/slack/channels");
      const selector = $("#workspace-slack-channel");
      selector.replaceChildren(new Option("Choose a channel", ""));
      for (const channel of result.channels || []) {
        const option = new Option("#" + channel.name + (channel.is_member ? "" : " · not joined"), channel.id);
        selector.add(option);
      }
      selector.disabled = !(result.channels || []).length;
      $("#workspace-slack-load-messages").disabled = true;
      setNotice("workspace-slack-notice", (result.channels || []).length + " Slack channel(s) available to the bot.");
    } catch (error) { setNotice("workspace-slack-notice", error.message, true); }
    finally { button.disabled = false; }
  });
  $("#workspace-slack-channel")?.addEventListener("change", () => {
    $("#workspace-slack-load-messages").disabled = !$("#workspace-slack-channel").value;
  });
  $("#workspace-slack-load-messages")?.addEventListener("click", async () => {
    const button = $("#workspace-slack-load-messages");
    button.disabled = true;
    try {
      const id = $("#workspace-slack-channel").value;
      const result = await request("/api/workspace/slack/messages?channel_id=" + encodeURIComponent(id));
      renderSlackMessages(result.messages);
      setNotice("workspace-slack-notice", (result.messages || []).length + " recent Slack message(s) loaded.");
    } catch (error) { setNotice("workspace-slack-notice", error.message, true); }
    finally { button.disabled = false; }
  });
  $("#workspace-slack-disconnect")?.addEventListener("click", async () => {
    const button = $("#workspace-slack-disconnect");
    button.disabled = true;
    try {
      await request("/api/workspace/slack", { method: "DELETE" });
      $("#workspace-slack-channel").replaceChildren(new Option("Load channels first", ""));
      $("#workspace-slack-channel").disabled = true;
      renderSlackMessages([]);
      await loadSlackStatus();
    } catch (error) { setNotice("workspace-slack-notice", error.message, true); button.disabled = false; }
  });

  loadNotionStatus();
  loadSlackStatus();
})();
