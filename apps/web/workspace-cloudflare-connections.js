(() => {
  const statusNode=document.querySelector("#workspace-cloudflare-status");
  const detailNode=document.querySelector("#workspace-cloudflare-detail");
  const form=document.querySelector("#workspace-cloudflare-connect-form");
  const accountInput=document.querySelector("#workspace-cloudflare-account-id");
  const tokenInput=document.querySelector("#workspace-cloudflare-token");
  const connectButton=document.querySelector("#workspace-cloudflare-connect-button");
  const loadButton=document.querySelector("#workspace-cloudflare-load-workers");
  const disconnectButton=document.querySelector("#workspace-cloudflare-disconnect");
  const workersNode=document.querySelector("#workspace-cloudflare-workers");
  const noticeNode=document.querySelector("#workspace-cloudflare-notice");
  if(!statusNode||!detailNode||!form||!accountInput||!tokenInput||!connectButton||!loadButton||!disconnectButton||!workersNode||!noticeNode)return;

  async function request(path,options={}){
    const response=await fetch(path,{credentials:"same-origin",...options,headers:{Accept:"application/json",...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.detail||`Cloudflare request failed (${response.status}).`);
    return data;
  }
  function notice(message,isError=false){noticeNode.textContent=message;noticeNode.classList.toggle("error",isError);}
  function setConnected(connected,accountId,lastVerified){
    statusNode.textContent=connected?"Connected · read-only":"Not connected";
    detailNode.textContent=connected
      ?"Connected to Cloudflare account "+accountId+". Megan can inspect Worker metadata and deployment history only."
      :"Connect a scoped Cloudflare API token with Workers Scripts Read. The token is verified and encrypted for this workspace.";
    loadButton.disabled=!connected;disconnectButton.disabled=!connected;form.hidden=connected;
    if(connected&&lastVerified){const d=new Date(lastVerified);if(!Number.isNaN(d.getTime()))detailNode.textContent+=" Last verified "+d.toLocaleString()+".";}
  }
  async function loadDeployments(scriptName,container){
    container.replaceChildren();const loading=document.createElement("p");loading.textContent="Loading deployments…";container.append(loading);
    try{
      const data=await request("/api/workspace/cloudflare/deployments?script="+encodeURIComponent(scriptName));
      container.replaceChildren();
      if(!Array.isArray(data.deployments)||!data.deployments.length){const empty=document.createElement("p");empty.textContent="No deployment history returned.";container.append(empty);return;}
      for(const deployment of data.deployments){
        const row=document.createElement("div");row.className="google-result-item";
        const title=document.createElement("strong");title.textContent=deployment.id||"Deployment";
        const detail=document.createElement("p");detail.textContent=[deployment.source,deployment.strategy,deployment.created_on,deployment.versions?.map(v=>(v.percentage??0)+"% · "+(v.version_id||"version")).join(", ")].filter(Boolean).join(" · ");
        row.append(title,detail);container.append(row);
      }
    }catch(error){container.replaceChildren();const p=document.createElement("p");p.textContent=error.message;container.append(p);notice(error.message,true);}
  }
  function renderWorkers(workers){
    workersNode.replaceChildren();
    if(!Array.isArray(workers)||!workers.length){const p=document.createElement("p");p.textContent="No Workers are visible to this token. Check its Workers Scripts Read permission and account scope.";workersNode.append(p);return;}
    for(const worker of workers){
      const card=document.createElement("div");card.className="google-result-item workspace-github-repo";
      const heading=document.createElement("div");heading.className="workspace-github-repo-heading";
      const title=document.createElement("strong");title.textContent=worker.id||"Worker";
      const tag=document.createElement("span");tag.textContent=worker.usage_model||"Worker";
      heading.append(title,tag);
      const detail=document.createElement("p");detail.textContent=[worker.compatibility_date?"Compatibility "+worker.compatibility_date:"",worker.handlers?.join(", "),worker.modified_on?"Updated "+new Date(worker.modified_on).toLocaleDateString():"",worker.tags?.join(", ")].filter(Boolean).join(" · ");
      const actions=document.createElement("div");actions.className="connector-actions";
      const button=document.createElement("button");button.type="button";button.className="text-button";button.textContent="Deployment history";
      const output=document.createElement("div");output.className="google-results";
      button.addEventListener("click",()=>loadDeployments(worker.id,output));
      actions.append(button);card.append(heading,detail,actions,output);workersNode.append(card);
    }
  }
  async function refreshStatus(){
    statusNode.textContent="Checking…";
    try{const status=await request("/api/workspace/cloudflare/status");setConnected(Boolean(status.connected),status.account_id,status.last_verified_at);notice(status.connected?"Cloudflare is connected for read-only Worker inspection.":"Connect a Cloudflare account to inspect Workers in this workspace.");}
    catch(error){statusNode.textContent="Status unavailable";detailNode.textContent=error.message;loadButton.disabled=true;disconnectButton.disabled=true;notice(error.message,true);}
  }
  async function loadWorkers(){
    loadButton.disabled=true;notice("Loading Workers available to this workspace…");
    try{const data=await request("/api/workspace/cloudflare/workers");renderWorkers(data.workers);notice("Loaded "+(data.workers?.length||0)+" Worker(s). Source code and secrets were not accessed.");}
    catch(error){notice(error.message,true);}finally{loadButton.disabled=false;}
  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();const accountId=accountInput.value.trim(),accessToken=tokenInput.value.trim();
    if(!/^[a-fA-F0-9]{32}$/.test(accountId)){notice("Enter the 32-character Cloudflare account ID.",true);accountInput.focus();return;}
    if(!accessToken){notice("Enter a Cloudflare API token first.",true);tokenInput.focus();return;}
    connectButton.disabled=true;notice("Verifying the token and Workers Scripts Read permission…");
    try{const result=await request("/api/workspace/cloudflare/connect",{method:"POST",body:JSON.stringify({account_id:accountId,access_token:accessToken})});tokenInput.value="";setConnected(true,result.account_id,new Date().toISOString());notice(result.message||"Cloudflare connected securely.");await loadWorkers();}
    catch(error){notice(error.message,true);}finally{connectButton.disabled=false;}
  });
  loadButton.addEventListener("click",loadWorkers);
  disconnectButton.addEventListener("click",async()=>{
    disconnectButton.disabled=true;notice("Disconnecting Cloudflare from this workspace…");
    try{await request("/api/workspace/cloudflare",{method:"DELETE"});workersNode.replaceChildren();accountInput.value="";setConnected(false,null,null);notice("Cloudflare disconnected. Its encrypted workspace token was deleted.");}
    catch(error){notice(error.message,true);disconnectButton.disabled=false;}
  });
  refreshStatus();
})();