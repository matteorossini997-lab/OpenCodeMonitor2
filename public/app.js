const $ = id => document.getElementById(id);
const esc = s => String(s ?? "")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#039;");

const pct = n => Number.isFinite(n) ? Math.max(0,Math.min(100,n)) : 0;
const pctText = n => Number.isFinite(n) ? `${Math.round(n)}%` : "—";
const bytes = n => {
  if (!Number.isFinite(n)) return "—";
  const u=["B","KB","MB","GB","TB"]; let v=n,i=0;
  while(v>=1024&&i<u.length-1){v/=1024;i++}
  return `${v>=100?v.toFixed(0):v.toFixed(1)}${u[i]}`;
};
const tok = n => {
  if (!Number.isFinite(n)) return "0";
  if(n>=1e6)return `${(n/1e6).toFixed(1)}M`;
  if(n>=1e3)return `${(n/1e3).toFixed(1)}K`;
  return `${Math.round(n)}`;
};

function blocks(value, klass, count=12){
  const filled=Math.round(pct(value)/100*count);
  return `<div class="block-bar">${Array.from({length:count},(_,i)=>`<i class="block ${klass} ${i<filled?"fill":""}"></i>`).join("")}</div>`;
}
function segments(value, klass="green", count=20){
  const filled=Math.round(pct(value)/100*count);
  return `<div class="segment-bar">${Array.from({length:count},(_,i)=>`<i class="segment ${klass} ${i<filled?"fill":""}"></i>`).join("")}</div>`;
}

function activityIcon(action){
  const t=(action?.tool||"").toLowerCase();
  if(/search|grep|find/.test(t))return "⌕";
  if(/bash|shell|exec|command/.test(t))return "▥";
  if(/write|edit|patch/.test(t))return "</>";
  if(/read|file/.test(t))return "▤";
  if(/browser|web|fetch|http/.test(t))return "◎";
  if(/image|screenshot|vision/.test(t))return "▣";
  if(/git|diff|commit/.test(t))return "⑂";
  if(/agent|task|subagent/.test(t))return "◆";
  return action?.icon || "·";
}
function activityLabel(s){
  if(!s.active)return "idle";
  const a=s.action;
  if(!a)return "working";
  const t=(a.tool||"working").replaceAll("_"," ");
  const detail=(a.title||"").trim();
  return detail ? `${t}: ${detail}` : t;
}

function renderSessions(sessions=[]){
  const roots=sessions.filter(s=>!s.parentID);
  const childMap=new Map();
  for(const s of sessions){
    if(!s.parentID)continue;
    const arr=childMap.get(s.parentID)||[];
    arr.push(s); childMap.set(s.parentID,arr);
  }

  const groups=[];
  for(const root of roots.slice(0,4)){
    const children=(childMap.get(root.id)||[]).slice(0,4);
    groups.push({root,agents:children.length?children:[root]});
  }
  // orphan subagents / sessions where parent is outside visible window
  const known=new Set(groups.flatMap(g=>[g.root.id,...g.agents.map(a=>a.id)]));
  for(const s of sessions){
    if(groups.length>=4)break;
    if(!known.has(s.id))groups.push({root:s,agents:[s]});
  }

  $("sessionCounter").textContent=`[ ${groups.length} ]`;
  if(!groups.length){
    $("sessionGroups").innerHTML='<div class="empty">NESSUNA SESSIONE</div>';
    return;
  }

  $("sessionGroups").innerHTML=groups.map((g,gi)=>`
    <div class="session-group">
      <div class="group-title">
        <span>▼</span><span>${esc(g.root.title||`Sessione ${gi+1}`)}</span>
        <span class="count">[ ${g.agents.length} ]</span>
      </div>
      ${g.agents.map((s,i)=>`
        <div class="agent-row ${s.active?"working":"idle"}">
          <div class="agent-name">
            <span class="tree">${i===g.agents.length-1?"└─":"├─"}</span>
            ${esc(s.agent||s.title||`agent-${i+1}`)}
            <span class="agent-dot"></span>
          </div>
          <div><span class="state-badge">${s.active?"working":"idle"}</span></div>
          <div class="activity-cell">
            <span class="activity-icon">${esc(activityIcon(s.action))}</span>
            <span class="activity-label">${esc(activityLabel(s))}</span>
          </div>
        </div>`).join("")}
    </div>`).join("");
}

function providerBadge(id){
  const key=String(id||"").toLowerCase();
  if(key.includes("openai"))return "OAI";
  if(key.includes("anthropic"))return "AI";
  if(key.includes("openrouter"))return "OR";
  if(key.includes("google")||key.includes("gemini"))return "G";
  if(key.includes("github")||key.includes("copilot"))return "GH";
  if(key.includes("opencode"))return "OC";
  if(key.includes("deepseek"))return "DS";
  if(key.includes("qwen"))return "Q";
  return String(id||"?").slice(0,3).toUpperCase();
}

function providerDisplay(id){
  const key=String(id||"");
  const map={openai:"OpenAI",anthropic:"Anthropic",openrouter:"OpenRouter",google:"Gemini",gemini:"Gemini",github:"GitHub",copilot:"Copilot","opencode-go":"OpenCode Go"};
  return map[key.toLowerCase()]||key;
}

function renderProviderUsage(rows=[]){
  const merged=new Map();
  for(const row of rows){
    const key=row.providerID||"unknown";
    const x=merged.get(key)||{providerID:key,tokens:0,cost:0,contextPercent:null,tokenSharePercent:0,models:0};
    x.tokens+=(row.tokens?.total||0);
    x.cost+=(row.cost||0);
    x.tokenSharePercent+=(row.tokenSharePercent||0);
    if(Number.isFinite(row.contextPercent))x.contextPercent=x.contextPercent==null?row.contextPercent:Math.max(x.contextPercent,row.contextPercent);
    x.models++;
    merged.set(key,x);
  }
  const list=[...merged.values()].sort((a,b)=>b.tokens-a.tokens).slice(0,4);
  if(!list.length){
    $("providerUsageRows").innerHTML='<div class="empty">ATTESA DATI PROVIDER</div>';
    return;
  }
  $("providerUsageRows").innerHTML=list.map(p=>`
    <div class="provider-row">
      <div class="provider-id">
        <div class="provider-badge">${esc(providerBadge(p.providerID))}</div>
        <div class="provider-name">${esc(providerDisplay(p.providerID))}</div>
      </div>
      <div class="gauge-cell">
        <div class="gauge-title">TOKENS · ${tok(p.tokens)}</div>
        <div class="gauge-line">${blocks(p.tokenSharePercent,"green")}<span class="gauge-value">${pctText(p.tokenSharePercent)}</span></div>
      </div>
      <div class="gauge-cell context">
        <div class="gauge-title">CONTEXT</div>
        <div class="gauge-line">${blocks(p.contextPercent||0,"cyan")}<span class="gauge-value">${pctText(p.contextPercent)}</span></div>
      </div>
    </div>`).join("");
}

function quotaPercent(entry){return entry?.renderType==="percent"&&Number.isFinite(entry.percentRemaining)?entry.percentRemaining:null}
function pickWindow(entries, names){
  const norm=s=>String(s||"").toLowerCase().replace(/[\s-]+/g,"_");
  for(const e of entries){
    const hay=[norm(e.window),norm(e.name),norm(e.resultType)].join(" ");
    if(names.some(n=>hay.includes(n)))return e;
  }
  return null;
}
function quotaCell(entry, klass, label){
  const p=quotaPercent(entry);
  return `<div class="quota-cell ${klass}">
    <div class="quota-label">${label}</div>
    <div class="quota-line">
      ${blocks(p||0,klass==="week"?"cyan":klass==="month"?"yellow":"green",10)}
      <span class="quota-value">${p==null?"—":`${Math.round(p)}%`}</span>
    </div>
  </div>`;
}

function renderQuota(wrapper){
  const q=wrapper?.data;
  if(!q?.providers){
    $("quotaRows").innerHTML='<div class="empty">OPENCODE QUOTA NON DISPONIBILE</div>';
    return;
  }
  const rows=Object.entries(q.providers)
    .filter(([,p])=>p&&(p.status==="ok"||p.status==="partial"))
    .slice(0,4);

  if(!rows.length){
    $("quotaRows").innerHTML='<div class="empty">NESSUNA QUOTA IN CACHE</div>'; return;
  }
  $("quotaRows").innerHTML=rows.map(([id,p])=>{
    const entries=(p.entries||[]).filter(e=>quotaPercent(e)!=null);
    const five=pickWindow(entries,["five_hour","5h","5_hour","five hour"])||entries[0];
    const week=pickWindow(entries,["week","weekly"])||entries[1];
    const month=pickWindow(entries,["month","monthly"])||entries[2];
    return `<div class="quota-row">
      <div class="provider-id">
        <div class="provider-badge">${esc(providerBadge(id))}</div>
        <div class="provider-name">${esc(providerDisplay(id))}</div>
      </div>
      ${quotaCell(five,"five","5H")}
      ${quotaCell(week,"week","WEEKLY")}
      ${quotaCell(month,"month","MONTHLY")}
    </div>`;
  }).join("");
}

function renderResources(sys){
  if(!sys||sys.error){
    $("resourceRows").innerHTML='<div class="empty">RISORSE NON DISPONIBILI</div>';return;
  }
  const battery=sys.battery?.capacity;
  const rows=[
    ["CPU %",sys.cpu?.percent,"green",pctText(sys.cpu?.percent)],
    ["RAM %",sys.memory?.percent,"cyan",pctText(sys.memory?.percent)],
    ["BATTERIA",battery,"yellow",Number.isFinite(battery)?`${Math.round(battery)}%`:"—"],
    ["STORAGE OCCUPATO %",sys.storage?.percent,"green",pctText(sys.storage?.percent)]
  ];
  $("resourceRows").innerHTML=rows.map(([label,value,klass,text])=>`
    <div class="resource-row">
      <div class="resource-label">${esc(label)}</div>
      ${segments(value||0,klass)}
      <div class="resource-value">${esc(text)}</div>
    </div>`).join("");
}

function renderConnection(state){
  const cn=state.codenomad||{};
  const oc=state.opencode||{};
  $("cnVersion").textContent=cn.version?`v${String(cn.version).replace(/^v/,"")}`:"v--";
  $("serverAddress").textContent=cn.address||"—";
  $("cnDot").classList.toggle("on",Boolean(cn.connected));
  $("ocDot").classList.toggle("on",Boolean(oc.connected&&oc.events));
  $("cnStatus").textContent=cn.connected?"CONNECTED":"OFFLINE";
  $("ocStatus").textContent=(oc.connected&&oc.events)?"CONNECTED":oc.connected?"SYNCING":"OFFLINE";
}

function renderLive(sessions=[]){
  const active=sessions.filter(s=>s.active);
  $("liveCount").textContent=`[${active.length}]`;
  $("signalStage").classList.toggle("busy",active.length>0);
  const action=active[0]?.action;
  $("liveCaption").textContent=active.length
    ? `${active.length} AGENT${active.length===1?"":"S"} ACTIVE · ${(action?.tool||"processing").toUpperCase()}`
    : "AWAITING AGENT ACTIVITY";
}

function renderErrors(errors){
  const msgs=[errors?.sessions,errors?.quota].filter(Boolean);
  $("errorToast").classList.toggle("hidden",!msgs.length);
  $("errorToast").textContent=msgs.join(" · ");
}

function renderState(state){
  if(!state)return;
  renderSessions(state.sessions||[]);
  renderProviderUsage(state.providerUsage||[]);
  renderQuota(state.quota);
  renderResources(state.system);
  renderConnection(state);
  renderLive(state.sessions||[]);
  renderErrors(state.errors);
}
function connect(){
  const base=window.__MOTO_BASE_PATH__ || (location.pathname.endsWith("/")?location.pathname:location.pathname+"/");
  const es=new EventSource(base+"api/events");
  es.addEventListener("state",e=>{try{renderState(JSON.parse(e.data))}catch{}});
  es.addEventListener("system",e=>{try{renderResources(JSON.parse(e.data))}catch{}});
  es.addEventListener("quota",e=>{try{const x=JSON.parse(e.data);renderQuota(x.quota)}catch{}});
  es.addEventListener("codenomad",e=>{try{
    const x=JSON.parse(e.data);renderConnection({codenomad:x,opencode:{connected:true,events:true}})
  }catch{}});
  es.onerror=()=>setTimeout(()=>location.reload(),3500);
}
connect();

try{screen.orientation?.lock?.("landscape")}catch{}
setInterval(()=>{
  const x=Math.round((Math.random()-.5)*3),y=Math.round((Math.random()-.5)*3);
  $("pixelShift").style.transform=`translate(${x}px,${y}px)`;
},60000);
