const API = "";
const labels = {
  read_messages: "Read messages",
  summarize_reviews: "Summarise information",
  research_web: "Web research",
  compare_prices: "Compare prices",
  prepare_form: "Prepare a form",
  prepare_booking: "Prepare a booking",
  prepare_expense_report: "Prepare an expense report",
  draft_reply: "Draft reply",
  send_message: "Send message",
  submit_form: "Submit form",
  book_travel: "Confirm travel booking",
  submit_expense_report: "Submit expense report",
  purchase_item: "Purchase item",
  publish_post: "Publish post",
  reply_review: "Reply to review"
};
const approvalKinds = new Set([
  "send_message", "submit_form", "book_travel", "submit_expense_report",
  "purchase_item", "publish_post", "reply_review"
]);
const $ = (selector) => document.querySelector(selector);
const modal = $("#task-modal");
let toastTimer;
let serviceMode = "cloudflare";

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}
function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function openModal(kind = "research_web") {
  $("#task-kind").value = kind;
  updatePermissionPreview();
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  $("#task-summary").focus();
}
function closeModal() {
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  $("#task-form").reset();
  updatePermissionPreview();
}
function updatePermissionPreview() {
  const kind = $("#task-kind").value;
  const requiresApproval = approvalKinds.has(kind);
  $("#permission-preview").innerHTML = requiresApproval
    ? '<span class="permission-dot approval"></span><span><strong>Approval required</strong><small>Megan will pause this external action until you approve it.</small></span>'
    : '<span class="permission-dot auto"></span><span><strong>Preparation task</strong><small>Research and preparation can be queued without submitting, sending or paying.</small></span>';
}
async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`);
  return data;
}
async function refreshGoogleConnection() {
  const gmail = $("#gmail-status");
  const calendar = $("#calendar-status");
  const account = $("#google-account-status");
  const disconnect = $("#google-disconnect");
  try {
    const connection = await request("/api/connections/google");
    const connected = Boolean(connection.connected);
    gmail.textContent = connection.services?.gmail ? "Connected" : "Not connected";
    calendar.textContent = connection.services?.calendar ? "Connected" : "Not connected";
    account.textContent = connected
      ? `Connected as ${connection.account_email || "Google account"}`
      : "Google account not connected.";
    disconnect.classList.toggle("hidden", !connected);
    $("#load-gmail").disabled = !connection.services?.gmail;
    $("#load-calendar").disabled = !connection.services?.calendar;
    document.querySelectorAll("[data-google-connect]").forEach(button => {
      button.textContent = connected ? "Google connected" : "Connect Google";
      button.disabled = connected;
    });
  } catch (error) {
    gmail.textContent = "Setup required";
    calendar.textContent = "Setup required";
    account.textContent = error.message || "Google connection setup is not available yet.";
    disconnect.classList.add("hidden");
    $("#load-gmail").disabled = true;
    $("#load-calendar").disabled = true;
    document.querySelectorAll("[data-google-connect]").forEach(button => { button.disabled = false; });
  }
}
function renderGooglePreview(title, rows) {
  const host = $("#google-preview");
  if (!rows.length) {
    host.innerHTML = `<p><strong>${escapeHtml(title)}</strong><br>No items found.</p>`;
    return;
  }
  host.innerHTML = `<strong class="google-preview-title">${escapeHtml(title)}</strong>` + rows.map(row => row).join("");
}
async function loadGmailPreview() {
  const button = $("#load-gmail");
  button.disabled = true;
  try {
    const data = await request("/api/google/gmail/messages?maxResults=10&q=in%3Ainbox");
    const rows = (data.messages || []).map(message => `
      <article class="google-preview-item">
        <div><strong>${escapeHtml(message.subject || "(no subject)")}</strong><small>${escapeHtml(message.from || "Unknown sender")} · ${escapeHtml(formatDate(message.date))}</small></div>
        <p>${escapeHtml(message.snippet || "")}</p>
        ${message.unread ? '<span class="google-unread">Unread</span>' : ""}
      </article>`);
    renderGooglePreview("Recent inbox messages", rows);
  } catch (error) {
    $("#google-preview").textContent = error.message;
  } finally {
    button.disabled = false;
  }
}
async function loadCalendarPreview() {
  const button = $("#load-calendar");
  button.disabled = true;
  try {
    const data = await request("/api/google/calendar/events?maxResults=15");
    const rows = (data.events || []).map(event => {
      const link = safeHttpUrl(event.html_link);
      return `
        <article class="google-preview-item">
          <div><strong>${escapeHtml(event.summary || "(untitled event)")}</strong><small>${escapeHtml(formatDate(event.start))} – ${escapeHtml(formatDate(event.end))}</small></div>
          <p>${escapeHtml(event.location || "No location")}</p>
          ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Open in Google Calendar</a>` : ""}
        </article>`;
    });
    renderGooglePreview("Upcoming calendar events", rows);
  } catch (error) {
    $("#google-preview").textContent = error.message;
  } finally {
    button.disabled = false;
  }
}
function renderSchedules(items) {
  const host = $("#schedules-list");
  if (!items.length) {
    host.innerHTML = '<div class="empty-state"><strong>No scheduled monitors</strong><p>Create a monitor to receive recurring research results in your workspace.</p></div>';
    return;
  }
  host.innerHTML = items.map(item => {
    const result = item.last_result?.text || item.last_result?.error || "";
    return `
      <article class="schedule-item">
        <div class="schedule-item-main">
          <div><strong>${escapeHtml(item.summary)}</strong><small>${escapeHtml(item.kind === "compare_prices" ? "Price comparison" : "Web research")} · Every ${escapeHtml(item.interval_minutes)} minutes</small></div>
          <span class="status-badge ${item.active ? "completed" : "denied"}">${item.active ? "Active" : "Paused"}</span>
        </div>
        <p>Next run: ${escapeHtml(formatDate(item.next_run_at))}${item.last_run_at ? ` · Last run: ${escapeHtml(formatDate(item.last_run_at))}` : ""}</p>
        ${result ? `<details class="task-result"><summary>Last result</summary><p>${escapeHtml(result)}</p></details>` : ""}
        ${item.active ? `<button class="text-button schedule-disable" type="button" data-schedule-id="${escapeHtml(item.id)}">Pause monitor</button>` : ""}
      </article>`;
  }).join("");
}
async function refreshSchedules() {
  const host = $("#schedules-list");
  try {
    const schedules = await request("/api/schedules");
    renderSchedules(schedules);
  } catch (error) {
    host.textContent = error.message || "Scheduled monitors are not available yet. Apply the scheduled-task database migration.";
  }
}
async function createSchedule(event) {
  event.preventDefault();
  const button = $("#schedule-save");
  button.disabled = true;
  try {
    const schedule = await request("/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        kind: $("#schedule-kind").value,
        summary: $("#schedule-summary").value.trim(),
        details: $("#schedule-details").value.trim(),
        interval_minutes: Number($("#schedule-interval").value)
      })
    });
    $("#schedule-form").reset();
    showToast("Scheduled monitor created. It will run at its next due time.");
    await refreshSchedules();
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
}
async function handleScheduleAction(event) {
  const button = event.target.closest("[data-schedule-id]");
  if (!button) return;
  button.disabled = true;
  try {
    await request(`/api/schedules/${encodeURIComponent(button.dataset.scheduleId)}`, { method: "DELETE" });
    showToast("Scheduled monitor paused.");
    await refreshSchedules();
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
  }
}
async function refresh() {
  try {
    const [health, summary, actions, capabilities] = await Promise.all([
      request("/api/health"),
      request("/api/summary"),
      request("/api/actions?limit=100"),
      request("/api/capabilities")
    ]);
    serviceMode = health.mode === "cloudflare" ? "cloudflare" : "unavailable";
    $("#system-status").textContent = health.status === "ok" ? "Megan cloud core is running" : "Megan needs attention";
    $("#system-detail").textContent = MeganServiceMode.getServiceDetail(serviceMode);
    $("#ai-status").textContent = health.ai_configured ? "Workers AI configured" : "Workers AI not configured";
    $("#chat-status").textContent = health.ai_configured ? "Cloud AI ready" : "Cloud AI setup required";
    document.querySelectorAll("#assistant-model option").forEach(option => {
      const available = Boolean(capabilities.chat_models?.[option.value]);
      option.disabled = !available;
      if (option.value !== "general") {
        const label = option.textContent.split(" · ")[0];
        option.textContent = available ? `${label} · ready` : `${label} · configure model`;
      }
    });
    if ($("#assistant-model").selectedOptions[0]?.disabled) $("#assistant-model").value = "general";
    $("#agent-status").textContent = health.preparation_execution_enabled ? "Research & preparation enabled" : "Task planning queue ready";
    $("#metric-total").textContent = summary.total;
    $("#metric-pending").textContent = summary.pending_approval;
    $("#metric-queued").textContent = summary.queued + summary.approved + summary.executing;
    $("#metric-completed").textContent = summary.completed;
    $("#nav-pending").textContent = summary.pending_approval;
    $("#approval-count").textContent = `${summary.pending_approval} pending`;
    renderApprovals(actions.filter(item => item.status === "pending_approval"));
    renderActivity(actions);
    await refreshGoogleConnection();
    await refreshSchedules();
  } catch {
    $("#system-status").textContent = "Megan cloud service is not reachable";
    $("#system-detail").textContent = "Sign in through the protected Megan cloud workspace.";
    $("#agent-status").textContent = "Cloud API disconnected";
    $("#ai-status").textContent = "Cloud AI status unavailable";
    $("#chat-status").textContent = "Cloud connection unavailable";
  }
}
function renderApprovals(items) {
  const host = $("#approval-list");
  if (!items.length) {
    host.innerHTML = '<div class="empty-state"><div class="empty-icon">✓</div><strong>You\'re all caught up</strong><p>Actions requiring your approval will appear here.</p></div>';
    return;
  }
  host.innerHTML = items.map(item => `
    <article class="approval-item">
      <div class="approval-item-top"><div><strong>${escapeHtml(item.summary)}</strong><p>${escapeHtml(item.details || "No additional context provided.")}</p></div><span class="approval-type">${escapeHtml(labels[item.kind] || item.kind)}</span></div>
      <div class="approval-buttons"><button class="approve-btn" data-action="approve" data-id="${escapeHtml(item.id)}">Approve</button><button class="deny-btn" data-action="deny" data-id="${escapeHtml(item.id)}">Decline</button></div>
    </article>`).join("");
}
function safeHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
function renderTaskResult(item) {
  if (!item.result) return "";
  let result;
  try {
    result = JSON.parse(item.result);
  } catch {
    result = { text: String(item.result) };
  }
  const text = typeof result.text === "string"
    ? result.text
    : typeof result.error === "string" ? result.error : "";
  const sources = Array.isArray(result.sources)
    ? result.sources.map(source => ({
        title: typeof source.title === "string" ? source.title : source.url,
        url: safeHttpUrl(source.url)
      })).filter(source => source.url)
    : [];
  if (!text && !sources.length) return "";
  const links = sources.length
    ? `<ul class="task-result-sources">${sources.map(source =>
        `<li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title)}</a></li>`
      ).join("")}</ul>`
    : "";
  return `<details class="task-result"><summary>View result${sources.length ? ` · ${sources.length} sources` : ""}</summary>${text ? `<p>${escapeHtml(text)}</p>` : ""}${links}</details>`;
}
function renderActivity(items) {
  const host = $("#activity-rows");
  if (!items.length) {
    host.innerHTML = '<tr><td colspan="4" class="table-empty">No activity yet. Create a task to get started.</td></tr>';
    return;
  }
  host.innerHTML = items.slice(0, 12).map(item => `
    <tr><td><strong>${escapeHtml(item.summary)}</strong>${renderTaskResult(item)}</td><td><span class="type-badge">${escapeHtml(labels[item.kind] || item.kind)}</span></td><td><span class="status-badge ${escapeHtml(item.status)}">${escapeHtml(item.status.replaceAll("_", " "))}</span></td><td>${formatDate(item.created_at)}</td></tr>`).join("");
}
async function createTask(event) {
  event.preventDefault();
  const body = {
    kind: $("#task-kind").value,
    summary: $("#task-summary").value.trim(),
    details: $("#task-details").value.trim()
  };
  $("#submit-task").disabled = true;
  try {
    const task = await request("/api/actions", { method: "POST", body: JSON.stringify(body) });
    closeModal();
    showToast(task.status === "pending_approval"
      ? "Task created. It is waiting for your approval."
      : task.status === "completed"
        ? "Megan completed the preparation. Review the result and source links in Recent activity."
        : task.status === "failed"
          ? "Megan could not complete this task. Review its result in Recent activity."
          : "Task added to the planning queue. It has not executed yet.");
    await refresh();
  } catch (error) {
    showToast(error.message);
  } finally {
    $("#submit-task").disabled = false;
  }
}
async function handleApproval(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  button.disabled = true;
  try {
    await request(`/api/actions/${id}/${action}`, { method: "POST" });
    showToast(action === "approve"
      ? "Approval recorded. No external action runs until its connector and executor are enabled."
      : "Task declined.");
    await refresh();
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
  }
}

$("#new-task-top").addEventListener("click", () => openModal());
$("#close-modal").addEventListener("click", closeModal);
$("#cancel-modal").addEventListener("click", closeModal);
$("#task-modal").addEventListener("click", event => { if (event.target === modal) closeModal(); });
$("#task-kind").addEventListener("change", updatePermissionPreview);
$("#task-form").addEventListener("submit", createTask);
$("#approval-list").addEventListener("click", handleApproval);
$("#refresh-btn").addEventListener("click", refresh);
$("#view-all").addEventListener("click", refresh);
$("#menu-toggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
document.querySelectorAll(".quick-action").forEach(button => {
  button.addEventListener("click", () => openModal(button.dataset.kind));
});
document.querySelectorAll("[data-google-connect]").forEach(button => {
  button.addEventListener("click", () => {
    button.disabled = true;
    window.location.assign("/api/connections/google/start");
  });
});
$("#schedule-form").addEventListener("submit", createSchedule);
$("#schedules-list").addEventListener("click", handleScheduleAction);
$("#load-gmail").addEventListener("click", loadGmailPreview);
$("#load-calendar").addEventListener("click", loadCalendarPreview);
$("#google-disconnect").addEventListener("click", async () => {
  if (!window.confirm("Disconnect Google from Megan? This removes the stored Google tokens.")) return;
  const button = $("#google-disconnect");
  button.disabled = true;
  try {
    const result = await request("/api/connections/google", { method: "DELETE" });
    showToast(result.provider_revoked
      ? "Google account disconnected and provider access revoked."
      : "Google disconnected locally. Check your Google Account security settings to revoke any remaining grant.");
    await refreshGoogleConnection();
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
});
const googleResult = new URLSearchParams(window.location.search).get("google");
if (googleResult === "connected") showToast("Google account connected. Gmail and Calendar are linked with read-only access.");
if (googleResult === "error") showToast("Google connection could not be completed.");
updatePermissionPreview();
refresh();
setInterval(refresh, 20000);
