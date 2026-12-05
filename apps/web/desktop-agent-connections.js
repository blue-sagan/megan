(() => {
  const root = document.querySelector("[data-desktop-agents]");
  if (!root) return;
  const $ = selector => root.querySelector(selector);
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[character]);
  const request = async (path, options = {}) => {
    const response = await fetch(path, {
      credentials:"same-origin",
      ...options,
      headers:{ ...(options.body ? { "Content-Type":"application/json" } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Windows companion request failed.");
    return data;
  };
  const notice = (message, isError = false) => {
    const host=$("#desktop-agent-notice");
    host.textContent=message;
    host.classList.toggle("error",isError);
  };

  async function loadAgents() {
    const status=$("#desktop-agent-status");
    const host=$("#desktop-agent-list");
    const data=await request("/api/desktop/agents");
    const agents=Array.isArray(data.agents)?data.agents:[];
    const active=agents.filter(agent=>agent.status==="active");
    status.textContent=active.length ? active.length+" paired" : "No device";
    host.innerHTML=agents.length ? agents.map(agent=>`
      <article class="google-result">
        <strong>${escapeHtml(agent.device_name)}</strong>
        <p>${escapeHtml(agent.status)} · Paired ${escapeHtml(agent.created_at)}</p>
        <small>Last seen: ${escapeHtml(agent.last_seen_at || "Not yet connected")}</small>
        ${agent.status==="active" ? '<button type="button" class="text-button" data-revoke-agent="'+escapeHtml(agent.id)+'">Revoke device</button>' : ""}
      </article>`).join("") : '<p class="workspace-empty">No Windows devices have been paired to this workspace.</p>';
    notice(active.length
      ? active.length+" Windows device(s) are paired. Execution mode is saved per device."
      : "No active device is paired. Generate a code, then enter it into the Windows companion.");
  }

  $("#desktop-agent-pairing-form").addEventListener("submit",async event=>{
    event.preventDefault();
    const button=$("#desktop-agent-pairing-button");
    const codeHost=$("#desktop-agent-pairing-code");
    button.disabled=true;
    codeHost.hidden=true;
    try{
      const deviceName=$("#desktop-agent-device-name").value.trim();
      const data=await request("/api/desktop/agents/pairing",{
        method:"POST",
        body:JSON.stringify({device_name:deviceName})
      });
      codeHost.replaceChildren();
      const heading=document.createElement("strong");
      heading.textContent="One-time pairing code";
      const code=document.createElement("code");
      code.className="desktop-pairing-code";
      code.textContent=data.code;
      const expiry=document.createElement("p");
      expiry.textContent="Expires at "+new Date(data.expires_at).toLocaleTimeString();
      const copy=document.createElement("button");
      copy.type="button";
      copy.className="secondary-button";
      copy.textContent="Copy pairing code";
      copy.addEventListener("click",async()=>{
        try{
          await navigator.clipboard.writeText(data.code);
          notice("Pairing code copied. It can be used once before it expires.");
        }catch{
          notice("Clipboard access is unavailable. Select and copy the code displayed above.",true);
        }
      });
      const steps=document.createElement("p");
      steps.textContent="On the Windows computer, run Megan-Windows-Companion.exe --pair and paste this code at its prompt. Do not send the code to anyone else.";
      codeHost.append(heading,code,expiry,copy,steps);
      codeHost.hidden=false;
      notice("Pairing code generated. It expires in ten minutes and is visible only here.");
    }catch(error){notice(error.message,true);}
    finally{button.disabled=false;}
  });

  $("#desktop-agent-list").addEventListener("change",async event=>{
    const selector=event.target.closest("[data-device-mode]");
    if(!selector)return;
    selector.disabled=true;
    try{
      const updated=await request("/api/desktop/agents/"+encodeURIComponent(selector.dataset.deviceMode)+"/mode",{
        method:"POST",body:JSON.stringify({mode:selector.value})
      });
      notice("Saved "+(updated.execution_mode==="x"?"X-Mode":"Work Mode")+" for "+updated.device_name+".");
      await loadAgents();
    }catch(error){notice(error.message,true);await loadAgents().catch(()=>{});}
  });

  $("#desktop-agent-list").addEventListener("click",async event=>{
    const button=event.target.closest("[data-revoke-agent]");
    if(!button)return;
    const id=button.dataset.revokeAgent;
    if(!window.confirm("Revoke this Windows companion? It will no longer be able to claim new approved actions."))return;
    button.disabled=true;
    try{
      await request("/api/desktop/agents/"+encodeURIComponent(id),{method:"DELETE"});
      notice("Windows device revoked. New action claims are blocked.");
      await loadAgents();
    }catch(error){notice(error.message,true);button.disabled=false;}
  });

  $("#desktop-agent-refresh").addEventListener("click",()=>loadAgents().catch(error=>notice(error.message,true)));
  $("#desktop-agent-launch-form").addEventListener("submit",async event=>{
    event.preventDefault();
    const button=$("#desktop-agent-launch-button");
    const appId=$("#desktop-agent-app").value;
    const labels={notepad:"Notepad",calculator:"Calculator",explorer:"File Explorer",vscode:"Visual Studio Code"};
    button.disabled=true;
    try{
      const action=await request("/api/actions",{
        method:"POST",
        body:JSON.stringify({
          kind:"launch_app",
          summary:"Launch "+(labels[appId]||"approved app")+" on paired Windows device",
          details:"Megan sends this allowlisted application launch to your active paired Windows device. Work Mode requires approval; X-Mode runs routine actions directly."
          ,payload:{app_id:appId}
        })
      });
      notice(action.decision==="auto"?"X-Mode task queued for direct execution.":"Work Mode task created. Review and approve it in the Approvals inbox.");
      if(action.decision!=="auto") document.querySelector('[data-app-link="approvals"]')?.click();
    }catch(error){notice(error.message,true);}
    finally{button.disabled=false;}
  });

  loadAgents().catch(error=>{
    $("#desktop-agent-status").textContent="Unavailable";
    notice(error.message,true);
  });
})();