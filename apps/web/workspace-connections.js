(() => {
  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
  const request = async (path, options = {}) => {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "Workspace request failed.");
    return payload;
  };
  const notice = (message, isError = false) => {
    const element = $("#workspace-notice");
    if (!element) return;
    element.textContent = message;
    element.classList.toggle("error", isError);
  };
  const refresh = async () => {
    const data = await request("/api/workspace");
    const selector = $("#workspace-selector");
    selector.innerHTML = (data.workspaces || []).map((workspace) =>
      '<option value="' + escapeHtml(workspace.id) + '"' + (workspace.id === data.workspace.id ? " selected" : "") + ">" +
      escapeHtml(workspace.name) + " · " + escapeHtml(workspace.role) + "</option>"
    ).join("");
    $("#workspace-current-name").textContent = data.workspace.name;
    $("#workspace-current-role").textContent = data.current_role;
    $("#workspace-members").innerHTML = (data.members || []).map((member) =>
      '<div class="workspace-person"><div class="workspace-person-avatar">' + escapeHtml((member.display_name || member.email || "?").slice(0,1).toUpperCase()) +
      '</div><div class="workspace-person-copy"><strong>' + escapeHtml(member.display_name || member.email) +
      '</strong><small>' + escapeHtml(member.email) + '</small></div><span class="workspace-role">' + escapeHtml(member.role) + '</span></div>'
    ).join("") || '<p class="workspace-empty">No members found.</p>';
    const canManage = ["owner", "admin"].includes(data.current_role);
    $("#workspace-invite-form").hidden = !canManage;
    $("#workspace-invitations").innerHTML = (data.invitations || []).map((invite) =>
      '<div class="workspace-invite-row"><div><strong>' + escapeHtml(invite.email) + '</strong><small>' +
      escapeHtml(invite.role) + ' · Expires ' + escapeHtml(new Date(invite.expires_at).toLocaleDateString()) +
      '</small></div><button type="button" class="text-button" data-revoke-invite="' + escapeHtml(invite.id) + '">Revoke</button></div>'
    ).join("") || '<p class="workspace-empty">No pending invitations.</p>';
    $("#workspace-members-count").textContent = String((data.members || []).length) + " members";
    return data;
  };

  async function acceptInviteFromUrl() {
    const url = new URL(window.location.href);
    const token = url.searchParams.get("workspace_invite");
    if (!token) return;
    notice("Accepting your workspace invitation…");
    try {
      const result = await request("/api/workspace/invitations/accept", {
        method: "POST", body: JSON.stringify({ token })
      });
      url.searchParams.delete("workspace_invite");
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      notice("Invitation accepted. Switch to the invited workspace using the workspace selector.");
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function initializeWorkspaceControls() {
    if (!$("#workspace-panel")) return;
    try {
      await acceptInviteFromUrl();
      await refresh();
      notice($("#workspace-notice").textContent || "Workspace is ready.");
    } catch (error) {
      notice(error.message, true);
    }

    $("#workspace-selector").addEventListener("change", async (event) => {
      try {
        await request("/api/workspace/switch", {
          method: "POST", body: JSON.stringify({ tenant_id: event.target.value })
        });
        window.location.reload();
      } catch (error) {
        notice(error.message, true);
        await refresh().catch(() => {});
      }
    });

    $("#workspace-invite-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const email = $("#workspace-invite-email").value.trim();
      const role = $("#workspace-invite-role").value;
      const submit = $("#workspace-invite-submit");
      submit.disabled = true;
      try {
        const invitation = await request("/api/workspace/invitations", {
          method: "POST", body: JSON.stringify({ email, role })
        });
        $("#workspace-invite-link").value = invitation.invite_url;
        $("#workspace-invite-link-wrap").hidden = false;
        notice("Invitation created. Copy the secure link and share it with " + invitation.email + ".");
        $("#workspace-invite-email").value = "";
        await refresh();
      } catch (error) {
        notice(error.message, true);
      } finally {
        submit.disabled = false;
      }
    });

    $("#workspace-copy-invite").addEventListener("click", async () => {
      const field = $("#workspace-invite-link");
      try {
        await navigator.clipboard.writeText(field.value);
        notice("Invitation link copied.");
      } catch {
        field.focus();
        field.select();
        notice("Select and copy the invitation link.");
      }
    });

    $("#workspace-invitations").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-revoke-invite]");
      if (!button) return;
      button.disabled = true;
      try {
        await request("/api/workspace/invitations/" + encodeURIComponent(button.dataset.revokeInvite), { method: "DELETE" });
        notice("Invitation revoked.");
        await refresh();
      } catch (error) {
        notice(error.message, true);
        button.disabled = false;
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeWorkspaceControls, { once: true });
  } else {
    initializeWorkspaceControls();
  }
})();
