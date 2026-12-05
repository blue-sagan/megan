const API = "";
const labels = {
  workflow_run: "Multi-step workflow",
  read_messages: "Read messages",
  summarize_reviews: "Summarise information",
  research_web: "Web research",
  compare_prices: "Compare prices",
  prepare_form: "Prepare a form",
  prepare_booking: "Prepare a booking",
  prepare_expense_report: "Prepare an expense report",
  draft_reply: "Draft reply",
  send_message: "Send message",
  send_whatsapp_message: "WhatsApp reply",
  launch_app: "Windows app launch",
  agent_tool_execution: "Workspace tool",
  submit_form: "Submit form",
  book_travel: "Confirm travel booking",
  submit_expense_report: "Submit expense report",
  purchase_item: "Purchase item",
  publish_post: "Publish post",
  reply_review: "Reply to review"
};
const approvalKinds = new Set([
  "send_message", "send_whatsapp_message", "launch_app", "submit_form", "book_travel", "submit_expense_report",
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
    : '<span class="permission-dot auto"></span><span><strong>Bounded workflow</strong><small>Megan can run up to five research, analysis and explicitly requested read-only connected-service steps. External actions still require separate approval.</small></span>';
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
async function refresh() {
  try {
    const [health, summary, actions, usage] = await Promise.all([
      request("/api/health"),
      request("/api/summary"),
      request("/api/actions?limit=100"),
      request("/api/usage")
    ]);
    serviceMode = health.mode === "cloudflare" ? "cloudflare" : "unavailable";
    $("#system-status").textContent = health.status === "ok" ? "Megan cloud core is running" : "Megan needs attention";
    $("#system-detail").textContent = MeganServiceMode.getServiceDetail(serviceMode);
    const coreState = $("#core-state");
    coreState.classList.remove("offline");
    coreState.innerHTML = '<span class="live-dot"></span> ' + (health.status === "ok" ? "SYSTEM ONLINE" : "SYSTEM ATTENTION");
    const modelLabel = (value) => typeof value === "string" ? value.split("/").pop().replaceAll("-", " ") : "not configured";
    $("#core-model").textContent = health.ai_configured ? "ACTIVE BRAIN · " + modelLabel(health.model) : "AI MODEL NOT CONFIGURED";
    $("#ai-status").textContent = health.ai_configured ? `Primary: ${modelLabel(health.model)} · backup: ${modelLabel(health.fallback_model)}` : "Workers AI not configured";
    $("#chat-status").textContent = health.ai_configured ? `AI ready · ${modelLabel(health.model)} + backup ${health.fallback_model ? "ready" : "off"}` : "Cloud AI setup required";
    $("#usage-status").textContent = `${usage.requests_today}/${usage.daily_limit} requests today · ${usage.remaining_today} left`;
    $("#agent-status").textContent = health.preparation_execution_enabled ? "Research & preparation enabled" : "Task planning queue ready";
    $("#metric-total").textContent = summary.total;
    $("#metric-pending").textContent = summary.pending_approval;
    $("#metric-queued").textContent = summary.queued + summary.approved + summary.executing;
    $("#metric-completed").textContent = summary.completed;
    $("#nav-pending").textContent = summary.pending_approval;
    $("#approval-count").textContent = `${summary.pending_approval} pending`;
    renderApprovals(actions.filter(item => item.status === "pending_approval" || (item.status === "approved" && ["send_whatsapp_message", "agent_tool_execution"].includes(item.kind))));
    renderActivity(actions);
  } catch {
    $("#system-status").textContent = "Megan cloud service is not reachable";
    $("#system-detail").textContent = "Sign in through the protected Megan cloud workspace.";
    $("#agent-status").textContent = "Cloud API disconnected";
    $("#ai-status").textContent = "Cloud AI status unavailable";
    $("#chat-status").textContent = "Cloud connection unavailable";
    const coreState = $("#core-state");
    coreState.classList.add("offline");
    coreState.textContent = "SYSTEM OFFLINE";
    $("#core-model").textContent = "Cloud service unavailable";
  }
}
function renderApprovals(items) {
  const host = $("#approval-list");
  if (!items.length) {
    host.innerHTML = '<div class="empty-state"><div class="empty-icon">✓</div><strong>You\'re all caught up</strong><p>Actions requiring your approval will appear here.</p></div>';
    return;
  }
  host.innerHTML = items.map(item => {
    const approvedWhatsApp = item.status === "approved" && item.kind === "send_whatsapp_message";
    const approvedTool = item.status === "approved" && item.kind === "agent_tool_execution";
    const tool = item.payload?.tool || "";
    const args = item.payload?.arguments || {};
    const toolReview = item.kind !== "agent_tool_execution" ? "" :
      tool === "file_access"
        ? '<p><strong>File:</strong> ' + escapeHtml(args.path || "") + '</p><p><strong>Mode:</strong> ' + (args.overwrite ? "Replace existing file" : "Create new file only") + '</p><details><summary>Review exact file content</summary><pre>' + escapeHtml(args.content || "") + '</pre></details>'
        : tool === "apply_patch"
          ? '<p><strong>Patch target:</strong> ' + escapeHtml(args.path || "") + '</p><details><summary>Review exact replacement</summary><strong>Replace:</strong><pre>' + escapeHtml(args.oldText || "") + '</pre><strong>With:</strong><pre>' + escapeHtml(args.newText || "") + '</pre></details>'
          : tool === "image_generation"
            ? '<p><strong>Image prompt:</strong></p><pre>' + escapeHtml(args.prompt || "") + '</pre><p class="approval-ready-note">Uses Cloudflare Workers AI and consumes account usage.</p>'
            : '<p>Unknown workspace tool. Execution will be blocked.</p>';
    const controls = approvedWhatsApp
      ? '<p class="approval-ready-note">Approved. The message will be sent only after you explicitly confirm the send action.</p><div class="approval-buttons"><button class="approve-btn" data-action="execute" data-id="' + escapeHtml(item.id) + '">Send approved reply</button></div>'
      : approvedTool
        ? '<p class="approval-ready-note">Approved. Megan will execute this workspace change only after you confirm it below.</p><div class="approval-buttons"><button class="approve-btn" data-action="execute" data-id="' + escapeHtml(item.id) + '">Execute approved workspace tool</button></div>'
        : '<div class="approval-buttons"><button class="approve-btn" data-action="approve" data-id="' + escapeHtml(item.id) + '">Approve</button><button class="deny-btn" data-action="deny" data-id="' + escapeHtml(item.id) + '">Decline</button></div>';
    return `
    <article class="approval-item" data-kind="${escapeHtml(item.kind)}">
      <div class="approval-item-top"><div><strong>${escapeHtml(item.summary)}</strong><p>${escapeHtml(item.details || "No additional context provided.")}</p>
      ${item.kind === "send_whatsapp_message" ? '<p><strong>Recipient:</strong> ' + escapeHtml(item.payload?.to || "Not set") + '</p><p><strong>Exact message:</strong> ' + escapeHtml(item.payload?.text || "Not set") + '</p>' : item.kind === "launch_app" ? '<p><strong>Application:</strong> ' + escapeHtml(({notepad:"Notepad",calculator:"Calculator",explorer:"File Explorer",vscode:"Visual Studio Code"})[item.payload?.app_id] || "Unrecognized app") + '</p>' : toolReview}</div><span class="approval-type">${escapeHtml(labels[item.kind] || item.kind)}</span></div>
      ${controls}
    </article>`;
  }).join("");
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
  const workflowSteps = Array.isArray(result.steps) ? result.steps : [];
  if (!text && !sources.length && !workflowSteps.length) return "";
  const links = sources.length
    ? `<ul class="task-result-sources">${sources.map(source =>
        `<li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title)}</a></li>`
      ).join("")}</ul>`
    : "";
  const workflow = workflowSteps.length
    ? `<ol class="task-workflow-steps">${workflowSteps.map(step => {
        const stepText = typeof step.result?.text === "string"
          ? step.result.text
          : typeof step.error === "string" ? step.error : "No result details returned.";
        const stepSources = Array.isArray(step.result?.sources)
          ? step.result.sources.map(source => {
              const url = safeHttpUrl(source.url);
              return url ? `<li><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title || url)}</a></li>` : "";
            }).join("")
          : "";
        return `<li><strong>${escapeHtml(step.summary || step.kind || "Workflow step")}</strong> · ${escapeHtml(step.status || "unknown")}<p>${escapeHtml(stepText)}</p>${stepSources ? `<ul class="task-result-sources">${stepSources}</ul>` : ""}</li>`;
      }).join("")}</ol>`
    : "";
  const totalSources = sources.length + workflowSteps.reduce((count, step) => count + (Array.isArray(step.result?.sources) ? step.result.sources.length : 0), 0);
  return `<details class="task-result"><summary>View result${totalSources ? ` · ${totalSources} sources` : ""}${workflowSteps.length ? ` · ${workflowSteps.length} steps` : ""}</summary>${text ? `<p>${escapeHtml(text)}</p>` : ""}${links}${workflow}</details>`;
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
  const kind = button.closest(".approval-item")?.dataset.kind || "";
  if (action === "execute") {
    const prompt = kind === "send_whatsapp_message"
      ? "Send this approved WhatsApp reply now?"
      : "Execute this approved workspace tool now? The operation may change a file or consume AI usage.";
    if (!window.confirm(prompt)) return;
  }
  button.disabled = true;
  try {
    const updated = await request(`/api/actions/${id}/${action === "execute" ? "execute" : action}`, { method: "POST" });
    if (action === "execute" && kind === "agent_tool_execution") {
      document.dispatchEvent(new CustomEvent("megan:workspace-tool-completed", { detail: { action: updated } }));
      let outcome = {};
      try { outcome = JSON.parse(updated.result || "{}"); } catch {}
      showToast(updated.status === "completed"
        ? (outcome.image_path ? "Image generated and saved privately to your workspace." : "Approved workspace tool completed.")
        : (outcome.error || "Workspace tool execution failed."));
    } else {
      showToast(action === "execute"
        ? "WhatsApp message accepted by Meta. Delivery status will update when its webhook arrives."
        : action === "approve" && kind === "launch_app"
          ? "Approval recorded. A paired Windows device may now launch the selected application."
          : action === "approve" && kind === "send_whatsapp_message"
            ? "Approval recorded. Review the recipient and message, then separately confirm sending."
            : action === "approve"
              ? "Approval recorded. The action is waiting for its authorized executor."
              : "Task declined.");
    }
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
updatePermissionPreview();
refresh();
setInterval(refresh, 20000);


document.addEventListener("megan:toast", event => {
  if (typeof event.detail === "string") showToast(event.detail);
});
