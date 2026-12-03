const API = '';
const labels = {
  read_messages: 'Read messages', summarize_reviews: 'Summarise reviews', research_web: 'Research',
  draft_reply: 'Draft reply', send_message: 'Send message', publish_post: 'Publish post',
  reply_review: 'Reply to review', edit_file: 'Edit file', launch_app: 'Launch app',
  run_tests: 'Run tests'
};
const $ = (selector) => document.querySelector(selector);
const modal = $('#task-modal');
let toastTimer;
let serviceMode = 'local-only';

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'});
}
function openModal(kind = 'summarize_reviews') {
  $('#task-kind').value = kind;
  updatePermissionPreview();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  $('#task-summary').focus();
}
function closeModal() {
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  $('#task-form').reset();
  updatePermissionPreview();
}
function updatePermissionPreview() {
  const kind = $('#task-kind').value;
  const requires = ['send_message','publish_post','reply_review','edit_file','launch_app','run_tests'].includes(kind);
  $('#permission-preview').innerHTML = requires
    ? '<span class="permission-dot approval"></span><span><strong>Approval required</strong><small>Melyqra will wait for your approval before the action can run.</small></span>'
    : '<span class="permission-dot auto"></span><span><strong>Automatic task</strong><small>Routine preparation or read-only work can enter the queue automatically.</small></span>';
  $('#app-picker-wrap').classList.toggle('hidden', kind !== 'launch_app');
}
async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {'Content-Type':'application/json', ...(options.headers || {})}
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`);
  return data;
}
async function refresh() {
  try {
    const [health, summary, actions] = await Promise.all([
      request('/api/health'), request('/api/summary'), request('/api/actions?limit=100')
    ]);
    $('#system-status').textContent = health.status === 'ok' ? 'Melyqra core is running' : 'Melyqra needs attention';
    serviceMode = health.mode === 'cloudflare' ? 'cloudflare' : 'local-only';
    $('#system-detail').textContent = MelyqraServiceMode.getServiceDetail(serviceMode);
    $('#metric-total').textContent = summary.total;
    $('#metric-pending').textContent = summary.pending_approval;
    $('#metric-queued').textContent = summary.queued + summary.approved + summary.executing;
    $('#metric-completed').textContent = summary.completed;
    $('#nav-pending').textContent = summary.pending_approval;
    $('#approval-count').textContent = `${summary.pending_approval} pending`;
    renderApprovals(actions.filter(item => item.status === 'pending_approval'));
    renderActivity(actions);
  } catch (error) {
    $('#system-status').textContent = 'Local API not reachable';
    $('#system-detail').textContent = 'Start Melyqra using launch-local.ps1';
    $('#agent-status').textContent = 'API disconnected';
  }
}
function renderApprovals(items) {
  const host = $('#approval-list');
  if (!items.length) {
    host.innerHTML = '<div class="empty-state"><div class="empty-icon">✓</div><strong>You\'re all caught up</strong><p>New actions that need approval will appear here.</p></div>';
    return;
  }
  host.innerHTML = items.map(item => `
    <article class="approval-item">
      <div class="approval-item-top"><div><strong>${escapeHtml(item.summary)}</strong><p>${escapeHtml(item.details || 'No additional context provided.')}</p></div><span class="approval-type">${escapeHtml(labels[item.kind] || item.kind)}</span></div>
      <div class="approval-buttons"><button class="approve-btn" data-action="approve" data-id="${escapeHtml(item.id)}">Approve</button><button class="deny-btn" data-action="deny" data-id="${escapeHtml(item.id)}">Decline</button></div>
    </article>`).join('');
}
function renderActivity(items) {
  const host = $('#activity-rows');
  if (!items.length) {
    host.innerHTML = '<tr><td colspan="4" class="table-empty">No activity yet. Create a task to get started.</td></tr>';
    return;
  }
  host.innerHTML = items.slice(0, 12).map(item => `
    <tr><td><strong>${escapeHtml(item.summary)}</strong></td><td><span class="type-badge">${escapeHtml(labels[item.kind] || item.kind)}</span></td><td><span class="status-badge ${escapeHtml(item.status)}">${escapeHtml(item.status.replaceAll('_',' '))}</span></td><td>${formatDate(item.created_at)}</td></tr>`).join('');
}
async function createTask(event) {
  event.preventDefault();
  const kind = $('#task-kind').value;
  const body = {
    kind,
    summary: $('#task-summary').value.trim(),
    details: $('#task-details').value.trim()
  };
  if (kind === 'launch_app') body.app_id = $('#app-id').value;
  $('#submit-task').disabled = true;
  try {
    const task = await request('/api/actions', {method:'POST', body:JSON.stringify(body)});
    closeModal();
    showToast(task.status === 'pending_approval' ? 'Task created. It is waiting for your approval.' : 'Task added to the automatic queue.');
    await refresh();
  } catch (error) {
    showToast(error.message);
  } finally {
    $('#submit-task').disabled = false;
  }
}
async function handleApproval(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const {action, id} = button.dataset;
  button.disabled = true;
  try {
    const result = await request(`/api/actions/${id}/${action}`, {method:'POST'});
    const approvalMessage = result.kind === 'launch_app'
      ? MelyqraServiceMode.appApprovalMessage(serviceMode)
      : 'Approved. No external connector is active yet, so nothing was sent or published.';
    showToast(action === 'approve' ? approvalMessage : 'Task declined.');
    await refresh();
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
  }
}

$('#new-task-top').addEventListener('click', () => openModal());
$('#close-modal').addEventListener('click', closeModal);
$('#cancel-modal').addEventListener('click', closeModal);
$('#task-modal').addEventListener('click', event => { if (event.target === modal) closeModal(); });
$('#task-kind').addEventListener('change', updatePermissionPreview);
$('#task-form').addEventListener('submit', createTask);
$('#approval-list').addEventListener('click', handleApproval);
$('#refresh-btn').addEventListener('click', refresh);
$('#view-all').addEventListener('click', refresh);
$('.main-nav').addEventListener('click', event => { if (event.target.closest('.nav-item.disabled')) event.preventDefault(); });
$('#menu-toggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
document.querySelectorAll('.quick-action').forEach(button => button.addEventListener('click', () => openModal(button.dataset.kind)));
updatePermissionPreview();
refresh();
setInterval(refresh, 10000);
