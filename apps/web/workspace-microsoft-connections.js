(() => {
  const statusNode=document.querySelector("#workspace-microsoft-status");
  const detailNode=document.querySelector("#workspace-microsoft-detail");
  const form=document.querySelector("#workspace-microsoft-connect-form");
  const clientId=document.querySelector("#workspace-microsoft-client-id");
  const clientSecret=document.querySelector("#workspace-microsoft-client-secret");
  const authority=document.querySelector("#workspace-microsoft-authority");
  const connectButton=document.querySelector("#workspace-microsoft-connect-button");
  const reconnectButton=document.querySelector("#workspace-microsoft-reconnect");
  const mailButton=document.querySelector("#workspace-microsoft-load-mail");
  const calendarButton=document.querySelector("#workspace-microsoft-load-calendar");
  const tasksButton=document.querySelector("#workspace-microsoft-load-tasks");
  const contactsButton=document.querySelector("#workspace-microsoft-load-contacts");
  const disconnectButton=document.querySelector("#workspace-microsoft-disconnect");
  const noticeNode=document.querySelector("#workspace-microsoft-notice");
  const mailHost=document.querySelector("#workspace-microsoft-mail");
  const calendarHost=document.querySelector("#workspace-microsoft-calendar");
  const tasksHost=document.querySelector("#workspace-microsoft-tasks");
  const contactsHost=document.querySelector("#workspace-microsoft-contacts");
  if(!statusNode||!detailNode||!form||!clientId||!clientSecret||!authority||!connectButton||!reconnectButton||!mailButton||!calendarButton||!tasksButton||!contactsButton||!disconnectButton||!noticeNode||!mailHost||!calendarHost||!tasksHost||!contactsHost)return;

  async function request(path,options={}){
    const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options,headers:{Accept:"application/json",...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.detail||`Microsoft request failed (${response.status}).`);
    return data;
  }
  function notice(message,isError=false){noticeNode.textContent=message;noticeNode.classList.toggle("error",isError);}
  function addItem(host,title,detail,url){
    const row=document.createElement("article");row.className="google-result";
    const heading=document.createElement("strong");heading.textContent=title||"(No subject)";
    const body=document.createElement("p");body.textContent=detail||"";
    row.append(heading,body);
    if(typeof url==="string"&&url.startsWith("https://outlook.office.com/")){
      const link=document.createElement("a");link.href=url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open in Outlook";row.append(link);
    }
    host.append(row);
  }
  function setConnected(connected,configured,email,displayName){
    statusNode.textContent=connected?"Connected · read-only":configured?"App configured · not connected":"Setup required";
    detailNode.textContent=connected
      ?(displayName||"Microsoft account")+(email?" · "+email:"")+" · Mail, Calendar, To Do and Contacts (read-only)"
      : "Use a Microsoft Entra app registration for this workspace. Client credentials are encrypted in D1; the redirect URI and delegated read-only permissions are listed below.";
    form.hidden=connected;
    reconnectButton.hidden=!connected;
    mailButton.disabled=!connected;calendarButton.disabled=!connected;tasksButton.disabled=!connected;contactsButton.disabled=!connected;disconnectButton.disabled=!configured&&!connected;
  }
  async function loadStatus(){
    statusNode.textContent="Checking…";
    try{
      const status=await request("/api/workspace/microsoft/status");
      setConnected(Boolean(status.connected),Boolean(status.configured),status.email,status.display_name);
      notice(status.connected?"Microsoft is connected. Megan can read Outlook mail, calendar events, To Do tasks and contacts only.":status.configured?"Microsoft app credentials are saved. Connect the account to finish setup.":"Add a Microsoft Entra app registration to connect Outlook.");
    }catch(error){statusNode.textContent="Unavailable";detailNode.textContent=error.message;mailButton.disabled=true;calendarButton.disabled=true;tasksButton.disabled=true;contactsButton.disabled=true;disconnectButton.disabled=true;notice(error.message,true);}
  }
  async function loadMail(){
    mailButton.disabled=true;mailHost.textContent="Loading inbox preview…";
    try{
      const data=await request("/api/workspace/microsoft/messages?top=10");
      mailHost.replaceChildren();
      if(!Array.isArray(data.messages)||!data.messages.length){mailHost.textContent="No inbox messages returned.";return;}
      for(const message of data.messages){
        const detail=[message.from,message.received_at,message.is_read?"Read":"Unread",message.preview].filter(Boolean).join(" · ");
        addItem(mailHost,message.subject,detail,message.web_link);
      }
      notice("Loaded "+data.messages.length+" recent message preview(s). Message bodies and attachments are not downloaded.");
    }catch(error){mailHost.textContent=error.message;notice(error.message,true);}
    finally{mailButton.disabled=false;}
  }
  async function loadTasks(){
    tasksButton.disabled=true;tasksHost.textContent="Loading Microsoft To Do tasks…";
    try{
      const lists=await request("/api/workspace/microsoft/todo/lists?top=30");
      const list=Array.isArray(lists.lists)?(lists.lists.find(item=>item.well_known_name==="defaultList")||lists.lists[0]):null;
      if(!list?.id){tasksHost.textContent="No Microsoft To Do lists were returned.";return;}
      const data=await request("/api/workspace/microsoft/todo/tasks?"+new URLSearchParams({list_id:list.id,top:"30"}).toString());
      tasksHost.replaceChildren();
      if(!Array.isArray(data.tasks)||!data.tasks.length){tasksHost.textContent="No tasks in "+(list.display_name||"the selected list")+".";return;}
      for(const task of data.tasks){
        const detail=[task.status,task.importance,task.due_at].filter(Boolean).join(" · ");
        addItem(tasksHost,task.title,detail,null);
      }
      notice("Loaded "+data.tasks.length+" Microsoft To Do task(s) from "+(list.display_name||"the selected list")+". Tasks were not changed.");
    }catch(error){tasksHost.textContent=error.message;notice(error.message,true);}
    finally{tasksButton.disabled=false;}
  }
  async function loadContacts(){
    contactsButton.disabled=true;contactsHost.textContent="Loading Outlook contacts…";
    try{
      const data=await request("/api/workspace/microsoft/contacts?top=30");
      contactsHost.replaceChildren();
      if(!Array.isArray(data.contacts)||!data.contacts.length){contactsHost.textContent="No Outlook contacts returned.";return;}
      for(const contact of data.contacts){
        const detail=[contact.email,contact.company,contact.job_title].filter(Boolean).join(" · ");
        addItem(contactsHost,contact.display_name,detail,null);
      }
      notice("Loaded "+data.contacts.length+" Outlook contact(s). Private notes and contact bodies are not retrieved.");
    }catch(error){contactsHost.textContent=error.message;notice(error.message,true);}
    finally{contactsButton.disabled=false;}
  }
  async function loadCalendar(){
    calendarButton.disabled=true;calendarHost.textContent="Loading calendar events…";
    try{
      const data=await request("/api/workspace/microsoft/calendar/events?days=30");
      calendarHost.replaceChildren();
      if(!Array.isArray(data.events)||!data.events.length){calendarHost.textContent="No calendar events in the next 30 days.";return;}
      for(const event of data.events){
        const detail=[event.start,event.end,event.time_zone,event.location,event.cancelled?"Cancelled":""].filter(Boolean).join(" · ");
        addItem(calendarHost,event.subject,detail,event.web_link);
      }
      notice("Loaded "+data.events.length+" upcoming calendar event(s). No events were created or changed.");
    }catch(error){calendarHost.textContent=error.message;notice(error.message,true);}
    finally{calendarButton.disabled=false;}
  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    connectButton.disabled=true;
    notice("Securing the app credentials and preparing Microsoft sign-in…");
    try{
      const data=await request("/api/workspace/microsoft/connect",{method:"POST",body:JSON.stringify({client_id:clientId.value.trim(),client_secret:clientSecret.value,authority:authority.value})});
      clientSecret.value="";
      if(!data.authorization_url||!data.authorization_url.startsWith("https://login.microsoftonline.com/"))throw new Error("Microsoft returned an invalid sign-in URL.");
      window.location.assign(data.authorization_url);
    }catch(error){notice(error.message,true);}
    finally{clientSecret.value="";connectButton.disabled=false;}
  });
  reconnectButton.addEventListener("click",()=>{
    form.hidden=false;
    clientId.value="";
    clientSecret.value="";
    notice("Re-enter the Microsoft Entra client ID and secret to request the updated Tasks.Read and Contacts.Read consent. Existing connection data remains until the new sign-in completes.");
    clientId.focus();
  });
  mailButton.addEventListener("click",loadMail);
  calendarButton.addEventListener("click",loadCalendar);
  tasksButton.addEventListener("click",loadTasks);
  contactsButton.addEventListener("click",loadContacts);
  disconnectButton.addEventListener("click",async()=>{
    disconnectButton.disabled=true;notice("Removing the Microsoft app credentials and refresh token for this workspace…");
    try{await request("/api/workspace/microsoft",{method:"DELETE"});mailHost.replaceChildren();calendarHost.replaceChildren();tasksHost.replaceChildren();contactsHost.replaceChildren();clientId.value="";setConnected(false,false,null,null);notice("Microsoft disconnected. Encrypted app and account credentials were deleted.");}
    catch(error){notice(error.message,true);disconnectButton.disabled=false;}
  });
  const params=new URLSearchParams(window.location.search);
  if(params.get("microsoft")==="connected"||params.get("microsoft")==="denied"){
    const connected=params.get("microsoft")==="connected";
    window.history.replaceState({},"",window.location.pathname+window.location.hash);
    document.dispatchEvent(new CustomEvent("megan:toast",{detail:connected?"Microsoft connected with read-only Mail, Calendar, To Do and Contacts permissions.":"Microsoft connection was cancelled or denied."}));
  }
  loadStatus();
})();