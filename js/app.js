"use strict";
/* My Day — core: storage, helpers, data feeds, theme, router, Today, More, Lesson, Knowledge.
   Everything the user enters stays in localStorage on the device. The storage keys and the
   report formats below are a contract with the CoWork inbox task — do not rename them. */

/* ---------- storage keys (unchanged since v1) ---------- */
const LS_INSP="myday.inspection.v1",LS_INSPH="myday.insphistory.v1",LS_SYNC="myday.syncemail.v1";
const LS_CYC="myday.cycles.v1",LS_EVLOG="myday.evlog.v1",LS_HO="myday.handover.v1";
const LS_BCMHIST="myday.bcmhist.v1",LS_FAU="myday.fleetau.v1",LS_INCIDENT="myday.lastincident.v1";
/* added in the redesign */
const LS_THEME="myday.theme.v1",LS_CACHE="myday.cache.v1.",LS_LASTSYNC="myday.lastsync.v1",LS_SW="myday.cyclewatch.v1";

/* SYNC_EMAIL: build-time DEFAULT for "Send to CoWork". Blanked in the public
   build so the address isn't exposed on a public URL — there the user sets it
   once on-device via More → Settings (stored in localStorage, never in the source). */
const SYNC_EMAIL="";
const SUPER_NAME="Peter Anthony",SUPER_ROLE="Mining Superintendent";
function getSyncEmail(){return (localStorage.getItem(LS_SYNC)||SYNC_EMAIL||"").trim();}

/* ---------- helpers ---------- */
const $=(s,r)=>(r||document).querySelector(s);
const $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
function load(key,fallback){const r=localStorage.getItem(key);if(r){try{return JSON.parse(r);}catch(e){}}return fallback;}
function save(key,val){try{localStorage.setItem(key,JSON.stringify(val));return true;}catch(e){return false;}}
function pad2(n){return String(n).padStart(2,"0");}
function dateStr(d){return d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate());}
function todayStr(){return dateStr(new Date());}
function parseD(s){return new Date(s+"T00:00:00");}
function addDays(s,n){const d=parseD(s);d.setDate(d.getDate()+n);return dateStr(d);}
function fmtDay(s,opts){const d=typeof s==="string"?parseD(s):s;if(isNaN(d))return String(s||"");return d.toLocaleDateString("en-AU",opts||{weekday:"short",day:"numeric",month:"short"});}
function nowHM(){const d=new Date();return pad2(d.getHours())+":"+pad2(d.getMinutes());}
function stampNow(){return new Date().toLocaleString("en-AU",{dateStyle:"medium",timeStyle:"short"});}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function mdInline(s){return esc(s).replace(/\*\*(.+?)\*\*/g,"<b>$1</b>").replace(/`([^`]+)`/g,"<code>$1</code>");}
function parseNum(s){const m=String(s==null?"":s).replace(/,/g,"").match(/-?\d+(\.\d+)?/);return m?parseFloat(m[0]):null;}
function fmtInt(n){return Math.round(n).toLocaleString("en-US");}
function signed(n,f){return (n>0?"+":"")+(f?f(n):n);}
function vibe(p){if(navigator.vibrate)navigator.vibrate(p);}
function currentShift(){const h=new Date().getHours();return h>=6&&h<18?"Day":"Night";}

const ICONS={
  timer:'<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 2.5h5M12 2.5V6"/>',
  focus:'<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  shovel:'<path d="M3 19h18M5 19v-4h7v4M8 15V9l8-4 3 5-4 2M16 5l-1 7"/>',
  today:'<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  dash:'<path d="M3 20h18M7 20v-9M12 20V4M17 20v-7"/>',
  inspect:'<path d="m9 11 3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
  log:'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/>',
  more:'<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  bolt:'<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  cycle:'<path d="M21 4v6h-6M3 20v-6h6"/><path d="M5.5 9A8 8 0 0 1 19 6l2 4M3 14l2 4a8 8 0 0 0 13.5-3"/>',
  swap:'<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
  book:'<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  library:'<path d="M4 19.500A2.5 2.5 0 0 1 6.5 17H20V3H6.500A2.5 2.5 0 0 0 4 5.500zM4 19.500A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  history:'<path d="M3 12a9 9 0 1 0 3-6.700L3 8M3 3v5h5M12 7v5l3 2"/>',
  right:'<path d="m9 6 6 6-6 6"/>',left:'<path d="m15 6-6 6 6 6"/>',plus:'<path d="M12 5v14M5 12h14"/>',
  note:'<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.500l4 4"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  wallet:'<path d="M3 7a2 2 0 0 1 2-2h13v4M3 7v10a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zM16.5 14h.01"/>',
  shield:'<path d="M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6z"/>',
  empty:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 10h8M8 14h5"/>',
  stop:'<rect x="6" y="6" width="12" height="12" rx="2"/>'
};
function icon(n){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]||""}</svg>`;}
function emptyHTML(ic,title,sub){return `<div class="empty">${icon(ic)}<b>${title}</b>${sub||""}</div>`;}
function segHTML(items,active){return items.map(([k,l,href])=>href?`<a class="${k===active?"on":""}" href="${href}">${l}</a>`:`<button type="button" class="${k===active?"on":""}" data-k="${k}">${l}</button>`).join("");}

/* ---------- toast (with optional action, e.g. Undo) ---------- */
let toastTimer=null;
function toast(msg,actionLabel,onAction){
  const t=$("#toast");t.innerHTML=`<span>${esc(msg)}</span>`+(actionLabel?`<button type="button">${esc(actionLabel)}</button>`:"");
  if(actionLabel)t.querySelector("button").onclick=()=>{t.classList.remove("show");onAction();};
  t.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("show"),actionLabel?5000:2100);
}

/* ---------- copy / share ---------- */
function copySync(text){
  const ta=document.createElement("textarea");ta.value=text;ta.style.cssText="position:fixed;top:0;opacity:0";document.body.appendChild(ta);ta.select();
  let ok=false;try{ok=document.execCommand("copy");}catch(e){}
  document.body.removeChild(ta);return ok;
}
async function copyText(text,msg){
  let ok=false;
  try{await navigator.clipboard.writeText(text);ok=true;}catch(e){ok=copySync(text);}
  if(msg!==null)toast(ok?(msg||"Copied"):"Couldn't copy — long-press to select");
  return ok;
}
/* "Send to CoWork": opens a pre-addressed email that the CoWork task reads. subjectOnly is for
   reports too long for a mailto: URL — the body goes to the clipboard instead. */
async function shareReport(subj,md,subjectOnly){
  const email=getSyncEmail();
  if(subjectOnly){
    if(!copySync(md))await copyText(md,null);
    if(email){location.href="mailto:"+encodeURIComponent(email)+"?subject="+encodeURIComponent(subj);toast("Report copied — paste into the email body");}
    else toast("Report copied — set a sync email in More");
    return;
  }
  if(email){location.href="mailto:"+encodeURIComponent(email)+"?subject="+encodeURIComponent(subj)+"&body="+encodeURIComponent(md);toast("Opening email — just press Send");return;}
  if(navigator.share){try{await navigator.share({title:subj,text:md});}catch(e){}return;}
  copyText(md,"Copied — set a sync email in More for one-tap send");
}

/* ---------- sheets ---------- */
function openSheet(id,focusId){
  closeSheets();$("#scrim").classList.add("show");$("#"+id).classList.add("show");
  if(focusId)setTimeout(()=>{const f=$("#"+focusId);if(f)f.focus();},320);
}
function closeSheets(){$("#scrim").classList.remove("show");$$(".sheet.show").forEach(s=>s.classList.remove("show"));}
$("#scrim").addEventListener("click",closeSheets);
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeSheets();});
$$("[data-close]").forEach(b=>b.addEventListener("click",closeSheets));
let viewerText="";
function openViewer(title,text){$("#text-photos").innerHTML="";viewerText=text;$("#text-title").textContent=title;$("#text-body").textContent=text;openSheet("sheet-text");}
$("#text-copy").addEventListener("click",()=>copyText(viewerText,"Report copied"));

/* ---------- theme ---------- */
function themePref(){return localStorage.getItem(LS_THEME)||"auto";}
function applyTheme(){
  const p=themePref(),dark=p==="dark"||(p==="auto"&&matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme",dark?"dark":"light");
  $("#meta-theme").setAttribute("content",dark?"#0D0F12":"#F3F2EE");
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change",applyTheme);

/* ---------- data feeds (published into the repo by the CoWork sync tasks) ---------- */
const FEEDS={insights:"insights.json",planning:"planning.json",lesson:"lesson.json",knowledge:"knowledge.json"};
const DATA={insights:null,planning:null,lesson:null,knowledge:null};
let lastSync=load(LS_LASTSYNC,0),syncing=false,lastFetchOk=null;
function loadCachedFeeds(){Object.keys(FEEDS).forEach(k=>{DATA[k]=load(LS_CACHE+k,null);});}
function recordBcm(){ // keeps a device-side MTD history as a fallback when the feed has no trend
  const d=DATA.insights;if(!d||!d.date)return;
  const k=(d.kpis||[]).find(x=>/bcm/i.test(x.label||""));if(!k)return;
  const mtd=parseNum(k.value);if(mtd==null)return;
  const h=load(LS_BCMHIST,{});h[d.date]=mtd;
  const keys=Object.keys(h).sort();while(keys.length>45)delete h[keys.shift()];
  save(LS_BCMHIST,h);
}
async function refreshFeeds(manual){
  if(!location.protocol.startsWith("http")||syncing)return;
  syncing=true;updateSyncChip();
  const res=await Promise.all(Object.keys(FEEDS).map(async k=>{
    try{
      const r=await fetch(FEEDS[k]+"?t="+Date.now(),{cache:"no-store"});
      if(!r.ok)return false;
      const d=await r.json();
      if(r.headers.get("x-myday-offline"))return false; // served from the offline cache
      DATA[k]=d;save(LS_CACHE+k,d);return true;
    }catch(e){return false;}
  }));
  syncing=false;lastFetchOk=res.some(Boolean);
  if(lastFetchOk){lastSync=Date.now();save(LS_LASTSYNC,lastSync);recordBcm();fillUnitLists();}
  updateSyncChip();
  if(["today","dash","lesson","knowledge","more"].includes(cur.view))renderView();
  if(manual)toast(lastFetchOk?"Data refreshed":"Offline — showing saved data");
}
function updateSyncChip(){
  const c=$("#sync-chip"),ins=DATA.insights;
  let cls="off",txt="No data";
  if(syncing){cls="busy";txt="Syncing";}
  else if(lastFetchOk===false&&lastSync){cls="off";txt="Offline";}
  else if(ins&&ins.date){
    const stale=ins.date<addDays(todayStr(),-1);
    cls=stale?"stale":"";txt="Data "+fmtDay(ins.date,{day:"numeric",month:"short"});
  }
  c.className="sync-chip "+cls;c.querySelector("span").textContent=txt;
}
$("#sync-chip").addEventListener("click",()=>refreshFeeds(true));
function fillUnitLists(){
  const eq=(DATA.insights&&DATA.insights.equipment)||[],ex=((DATA.insights&&DATA.insights.fleet)||{}).excavators||[];
  const units=[...new Set([...ex.map(e=>e.unit),...eq.map(e=>e.unit)].filter(Boolean))];
  const opt=a=>a.map(u=>`<option value="${esc(u)}">`).join("");
  $("#dl-units").innerHTML=opt(units);
  $("#dl-ex").innerHTML=opt(units.filter(u=>/^(EX|AGC)/i.test(u)));
  $("#dl-dt").innerHTML=opt(units.filter(u=>/^DT/i.test(u)));
}

/* ---------- router ---------- */
const TABS=[["today","Today"],["dash","Dashboard"],["inspect","Inspect"],["log","Log"],["more","More"]];
const ROUTES={
  today:{title:"Today",tab:"today"},
  dash:{title:"Dashboard",tab:"dash",subs:["production","fleet","planning","safety"]},
  inspect:{title:"Inspection",tab:"inspect",subs:["ops","lsr"]},
  log:{title:"Field log",tab:"log",subs:["events","cycles","loading"]},
  timer:{title:"Cycle stopwatch",tab:"log",back:"log",subs:["haul","load"]},
  focus:{title:"Focus timer",tab:"more",back:"more"},
  crew:{title:"Pre-start",tab:"more",back:"more"},
  week:{title:"Weekly summary",tab:"more",back:"more"},
  reminders:{title:"Reminders",tab:"more",back:"more"},
  overspill:{title:"Blast overspill",tab:"more",back:"more"},
  more:{title:"More",tab:"more"},
  handover:{title:"Shift handover",tab:"more",back:"more"},
  lesson:{title:"Daily lesson",tab:"more",back:"more"},
  knowledge:{title:"Knowledge",tab:"more",back:"more"},
  history:{title:"Filed inspections",tab:"inspect",back:"inspect"}
};
const cur={view:"",sub:""};
const lastSub={};
function parseHash(){
  const parts=location.hash.replace(/^#\/?/,"").split("/");
  const view=ROUTES[parts[0]]?parts[0]:"today",r=ROUTES[view];
  let sub=parts.slice(1).join("/");
  if(r.subs){if(!r.subs.includes(sub))sub=lastSub[view]||r.subs[0];lastSub[view]=sub;}
  return {view,sub};
}
function go(path){if(location.hash==="#"+path)route();else location.hash="#"+path;}
const RENDER={}; // view -> render fn, registered by each module
const EYEBROW={};
function renderView(){
  const r=ROUTES[cur.view];
  $("#hdr-title").textContent=r.title;
  const eb=EYEBROW[cur.view]?EYEBROW[cur.view]():"";
  $("#hdr-eyebrow").innerHTML=eb?esc(eb):"&nbsp;";
  if(RENDER[cur.view])RENDER[cur.view]();
}
function route(){
  const next=parseHash(),changed=next.view!==cur.view,r=ROUTES[next.view];
  cur.view=next.view;cur.sub=next.sub;
  closeSheets();$("#fab").hidden=true; // only the log view shows the action button
  $$(".view").forEach(s=>s.classList.toggle("active",s.id==="view-"+cur.view));
  $$(".tab").forEach(t=>t.classList.toggle("active",t.dataset.tab===r.tab));
  const back=$("#back-btn");back.hidden=!r.back;$("#sync-chip").hidden=!["today","dash","more"].includes(cur.view);
  if(!["timer","focus"].includes(cur.view))wakeOff();
  if(r.back){
    const deep=(cur.view==="knowledge"||cur.view==="lesson")&&cur.sub;
    back.onclick=()=>go(deep?cur.view:cur.view==="timer"?(cur.sub==="load"?"log/loading":"log/cycles"):r.back);
  }
  renderView();
  if(changed)window.scrollTo(0,0);
}
window.addEventListener("hashchange",route);
function buildTabbar(){
  $("#tabbar").insertAdjacentHTML("beforeend",TABS.map(([k,l])=>`<button class="tab" data-tab="${k}">${icon(k)}<span>${l}</span></button>`).join(""));
  $$(".tab").forEach(t=>t.addEventListener("click",()=>{
    const k=t.dataset.tab;
    if(cur.view===k)window.scrollTo({top:0,behavior:"smooth"});
    go(k+(lastSub[k]?"/"+lastSub[k]:""));
  }));
  $("#back-btn").innerHTML=icon("left");
}
function updateBadges(){
  const live=evlog.some(e=>!e.stopIso),t=$('.tab[data-tab="log"]');if(!t)return;
  const d=t.querySelector(".dot");
  if(live&&!d)t.insertAdjacentHTML("beforeend",'<i class="dot"></i>');else if(!live&&d)d.remove();
}
/* any element with data-go navigates; keeps templates free of inline handlers */
document.addEventListener("click",e=>{const g=e.target.closest("[data-go]");if(g){e.preventDefault();go(g.dataset.go);}});

/* ---------- TODAY ---------- */
EYEBROW.today=()=>fmtDay(todayStr(),{weekday:"short",day:"numeric",month:"long"})+" · "+currentShift()+" shift";
function dueActions(){
  const p=DATA.planning,t=todayStr();if(!p||!p.actions)return [];
  return p.actions.filter(a=>a.status!=="Done"&&(a.overdue||((a.deadline||a.do)&&(a.deadline||a.do)<=t)))
    .sort((a,b)=>String(a.deadline||a.do||"").localeCompare(String(b.deadline||b.do||"")));
}
function actionHTML(a){
  const due=a.deadline||a.do;
  return `<div class="act">${esc(a.name)}<small>${a.overdue?'<span class="chip bad">Overdue</span>':""}${a.urgent?'<span class="chip bad">Urgent</span>':""}${a.important?'<span class="chip warn">Important</span>':""}<span class="chip">${esc(a.status)}</span>${due?"Due "+esc(fmtDay(due,{day:"numeric",month:"short"})):"No date"}${a.owner?" · "+esc(a.owner):""}</small></div>`;
}
RENDER.today=function(){
  const el=$("#view-today"),ins=DATA.insights,pl=DATA.planning;
  let h="";
  /* production hero */
  const s=ins?prodSnapshot():null;
  if(s){
    const pct=Math.min(100,s.mtd/s.monthlyTarget*100),exp=Math.min(100,s.targetToDate/s.monthlyTarget*100),on=s.mtd>=s.targetToDate;
    h+=`<a class="hero" href="#dash/production">
      <div class="eyebrow">Month to date · reported to ${esc(s.asOf||ins.date||"")}</div>
      <div class="hero-v">${fmtInt(s.mtd)}<small>BCM</small></div>
      <div class="hero-d ${on?"good":"bad"}">${on?"▲":"▼"} ${signed(s.mtd-s.targetToDate,fmtInt)} BCM vs plan to date</div>
      <div class="bar"><i class="${on?"good":"bad"}" style="width:${pct.toFixed(1)}%"></i><span class="mark" style="left:${exp.toFixed(1)}%"></span></div>
      <div class="hero-cap"><span>${pct.toFixed(0)}% of ${fmtInt(s.monthlyTarget)}</span><span>${s.daysRemain!=null?s.daysRemain+" days left":""}${s.needFull?" · need "+fmtInt(s.needFull)+"/day":""}</span></div>
    </a>`;
  }else{
    h+=`<div class="card">${emptyHTML("dash","No production data yet","The daily insights sync hasn't reached this device.")}</div>`;
  }
  /* headline tiles */
  const tiles=[];
  if(s&&s.last){const v=s.last.actual-s.last.target;tiles.push(`<a class="tile ${v<0?"bad":"good"}" href="#dash/production"><div class="l">${esc(s.last.label)} BCM</div><div class="v">${fmtInt(s.last.actual)}</div><div class="s">${signed(v/s.last.target*100,x=>x.toFixed(1))}% vs ${fmtInt(s.last.target)}</div></a>`);}
  if(ins){
    const f=ins.fleet||{},eq=ins.equipment||[],down=eq.filter(e=>(e.status||"").toLowerCase()==="down");
    if(f.availDaily)tiles.push(`<a class="tile" href="#dash/fleet"><div class="l">Fleet availability</div><div class="v">${esc(f.availDaily)}</div><div class="s">MTD ${esc(f.availMtd||"—")}</div></a>`);
    tiles.push(`<a class="tile ${down.length?"bad":"good"}" href="#dash/fleet"><div class="l">Units down</div><div class="v">${down.length}</div><div class="s">${down.length?esc(down.slice(0,3).map(e=>e.unit).join(", "))+(down.length>3?" +"+(down.length-3):""):"All reported units running"}</div></a>`);
  }
  if(pl&&pl.rates){const r=pl.rates;tiles.push(`<a class="tile ${r.pct>=100?"good":r.pct>=95?"warn":"bad"}" href="#dash/planning"><div class="l">Week ${pl.week?pl.week.no:""} to date</div><div class="v">${r.pct}%</div><div class="s">${fmtInt(r.wtdActual)} of ${fmtInt(r.wtdPlan)} t</div></a>`);}
  if(tiles.length)h+=`<div class="tiles">${tiles.join("")}</div>`;
  /* live events */
  const live=evlog.filter(e=>!e.stopIso);
  if(live.length){
    h+=`<div class="sect"><h2>Live now</h2><a href="#log/events">Events log</a></div>`+live.map(ev=>eventCardHTML(ev)).join("");
  }
  h+=remindersHTML()+shiftCardHTML();
  /* timers still running */
  const run=[];
  if(sw)run.push(["#timer/haul","timer","Haul cycle running",(sw.holdAt?"On hold · ":"Timing · ")+PHASES[sw.phase][1]+([studyCfg.exc,studyCfg.dt].filter(Boolean).length?" · "+esc([studyCfg.exc,studyCfg.dt].filter(Boolean).join(" → ")):"")]);
  if(ld)run.push(["#timer/load","shovel","Loading study running",ld.trucks.length+" truck"+(ld.trucks.length===1?"":"s")+" timed"+(studyCfg.exc?" · "+esc(studyCfg.exc):"")]);
  if(fr)run.push(["#focus","focus",(fr.kind==="break"?"Break":"Focus")+(fr.endAt?"":" · paused")+" — <span data-focus-left>"+mmss(frLeft(Date.now())+999)+"</span>",esc(fr.label||"Focus session")]);
  if(run.length)h+=`<div class="sect"><h2>Running</h2></div><div class="list">`+run.map(r=>`<a class="row" href="${r[0]}"><span class="ic">${icon(r[1])}</span><div class="bd"><div class="t">${r[2]}</div><div class="d">${r[3]}</div></div><span class="chev">${icon("right")}</span></a>`).join("")+`</div>`;
  /* quick actions */
  const ip=inspProgress(INSPECT_SECTIONS);
  h+=`<div class="sect"><h2>Quick actions</h2></div><div class="quick">
    <button class="qa" data-qa="event"><span class="ic">${icon("bolt")}</span>Log event</button>
    <a class="qa" href="#timer/haul"><span class="ic">${icon("timer")}</span>Time a cycle</a>
    <a class="qa" href="#timer/load"><span class="ic">${icon("shovel")}</span>Loading study</a>
    <a class="qa" href="#inspect/ops"><span class="ic">${icon("inspect")}</span>Inspect<small>${ip.answered}/${ip.total}</small></a>
    <a class="qa" href="#handover"><span class="ic">${icon("swap")}</span>Handover</a>
    <a class="qa" href="#focus"><span class="ic">${icon("focus")}</span>Focus</a>
  </div>`;
  /* follow-ups from the daily compile */
  const fups=(ins&&ins.followUps)||[];
  if(fups.length){
    h+=`<div class="sect"><h2>Follow-up areas</h2><a href="#dash/production">All ${fups.length}</a></div><div class="list">`+
      fups.slice(0,3).map(f=>{const p=(f.priority||"monitor").toLowerCase();return `<a class="row" href="#dash/production"><div class="bd"><span class="chip ${p==="critical"?"bad":p==="high"?"warn":"info"}">${esc(p)}</span><div class="t" style="margin-top:6px">${esc(f.title||"")}</div></div><span class="chev">${icon("right")}</span></a>`;}).join("")+`</div>`;
  }
  /* actions due */
  const due=dueActions();
  if(pl&&pl.actions){
    h+=`<div class="sect"><h2>Actions due</h2><a href="#dash/planning">Tracker</a></div>`;
    h+=due.length?`<div class="card">${due.slice(0,5).map(actionHTML).join("")}${due.length>5?`<div class="note">+ ${due.length-5} more in the action tracker</div>`:""}</div>`
      :`<div class="card"><div class="rowline"><span>Nothing due or overdue today.</span></div></div>`;
  }
  /* brief: toolbox talk + lesson */
  const tb=TOOLBOX[dayOfYear()%TOOLBOX.length],l=DATA.lesson||todayLesson();
  h+=`<div class="sect"><h2>Today's brief</h2></div><div class="list">
    <a class="row" href="#dash/safety"><span class="ic">${icon("shield")}</span><div class="bd"><div class="d">Toolbox talk</div><div class="t">${esc(tb.t)}</div></div><span class="chev">${icon("right")}</span></a>
    <a class="row" href="#lesson"><span class="ic">${icon("book")}</span><div class="bd"><div class="d">Daily lesson</div><div class="t">${esc(l.topic||l.title||"")}</div></div><span class="chev">${icon("right")}</span></a>
  </div>`;
  if(ins&&ins.date&&ins.date<addDays(todayStr(),-1))h+=`<p class="note c">Dashboard data is from ${esc(fmtDay(ins.date))} — the daily compile hasn't published since.</p>`;
  el.innerHTML=h;
  $$("[data-qa]",el).forEach(b=>b.addEventListener("click",()=>{openLogSheet();}));
};

/* ---------- LESSON ---------- */
function todayLesson(){return LESSONS[(new Date().getDate()-1)%LESSONS.length];}
function dayOfYear(){const n=new Date();return Math.floor((n-new Date(n.getFullYear(),0,0))/86400000);}
EYEBROW.lesson=()=>cur.sub!==""&&LESSONS[+cur.sub]?"Lesson library":(DATA.lesson&&DATA.lesson.date?fmtDay(DATA.lesson.date,{weekday:"long",day:"numeric",month:"long"}):fmtDay(todayStr(),{weekday:"long",day:"numeric",month:"long"}));
RENDER.lesson=function(){
  const el=$("#view-lesson"),fromLib=cur.sub!==""&&LESSONS[+cur.sub];
  const l=fromLib||DATA.lesson||todayLesson(),isLive=!fromLib&&!!DATA.lesson;
  let h=`<div class="card"><div class="eyebrow">${fromLib?"Library · lesson "+(+cur.sub+1)+" of "+LESSONS.length:isLive?"Generated from the mining knowledge base":"Built-in lesson"}</div>
    <div class="lede">${esc(l.topic||l.title||"")}</div>
    ${l.title&&l.title!==l.topic?`<p class="muted" style="font-weight:600;margin:-6px 0 12px">${esc(l.title)}</p>`:""}
    ${l.body?`<div class="prose"><p>${esc(l.body)}</p></div>`:""}</div>`;
  const kps=l.keyPoints||[];
  if(kps.length)h+=`<div class="sect"><h2>Core lesson</h2><span class="meta">${kps.length} points</span></div><div class="list">${kps.map((k,i)=>`<div class="row"><span class="n">${i+1}</span><div class="tx">${esc(k)}</div></div>`).join("")}</div>`;
  if(l.apply)h+=`<div class="callout"><div class="eyebrow">Watch for today</div><p>${esc(l.apply)}</p></div>`;
  h+=`<div class="actions"><button class="btn alt" id="les-copy">Copy for crew brief</button></div>`;
  h+=`<div class="sect"><h2>Lesson library</h2><span class="meta">${LESSONS.length} built in</span></div><div class="list">${LESSONS.map((x,i)=>`<a class="row" href="#lesson/${i}"><span class="n">${i+1}</span><div class="bd"><div class="t">${esc(x.topic)}</div><div class="d">${esc(x.title)}</div></div><span class="chev">${icon("right")}</span></a>`).join("")}</div>`;
  el.innerHTML=h;
  $("#les-copy").addEventListener("click",()=>copyText(`${l.topic||l.title}\n\n${l.body||""}\n\n${kps.map(k=>"• "+k).join("\n")}${l.apply?"\n\nWatch for today: "+l.apply:""}`,"Lesson copied"));
  if(fromLib)window.scrollTo(0,0);
};

/* ---------- KNOWLEDGE ---------- */
const GROUP_LABELS={MSHEM:"Maaden MSHEM · Safety, Health & Environment Management",Training:"Training · Maaden courses and study programs"};
let kbQuery="";
EYEBROW.knowledge=()=>{const n=((DATA.knowledge&&DATA.knowledge.articles)||[]).length;return n?n+" article"+(n===1?"":"s")+" · MSHEM & training":"MSHEM & training";};
function kbBlock(b){return b.type==="ul"?`<ul>${(b.items||[]).map(i=>`<li>${mdInline(i)}</li>`).join("")}</ul>`:`<p>${mdInline(b.text)}</p>`;}
function kbText(a){return [a.title,a.summary,a.group,(a.related||[]).join(" "),(a.sections||[]).map(s=>s.heading+" "+(s.blocks||[]).map(b=>b.text||(b.items||[]).join(" ")).join(" ")).join(" ")].join(" ").toLowerCase();}
function kbStatusChip(st){return `<span class="chip ${st==="established"?"good":st==="emerging"?"warn":""}">${esc(st||"")}</span>`;}
function kbListHTML(arts){
  const q=kbQuery.trim().toLowerCase(),list=q?arts.filter(a=>kbText(a).includes(q)):arts;
  if(!list.length)return emptyHTML("search","No matches","Try a different word.");
  let h="",last=null;
  list.forEach(a=>{
    const g=a.group||"MSHEM";
    if(g!==last){if(last!==null)h+=`</div>`;h+=`<div class="sect"><h2>${esc(GROUP_LABELS[g]||g)}</h2></div><div class="list">`;last=g;}
    h+=`<a class="row" href="#knowledge/${encodeURIComponent(a.slug)}"><div class="bd"><div class="t">${esc(a.title)}</div><div class="d">${esc((a.summary||"").slice(0,150))}${(a.summary||"").length>150?"…":""}</div><div class="tags">${kbStatusChip(a.status)}${a.lastUpdated?`<span class="chip">Updated ${esc(a.lastUpdated)}</span>`:""}</div></div><span class="chev">${icon("right")}</span></a>`;
  });
  return h+`</div>`;
}
RENDER.knowledge=function(){
  const el=$("#view-knowledge"),arts=(DATA.knowledge&&DATA.knowledge.articles)||[];
  if(!arts.length){el.innerHTML=emptyHTML("library","No knowledge articles yet","They'll appear here as the mining KB compiles them.");return;}
  const a=cur.sub?arts.find(x=>x.slug===decodeURIComponent(cur.sub)):null;
  if(a){
    $("#hdr-eyebrow").textContent=GROUP_LABELS[a.group]?a.group:"Knowledge";
    el.innerHTML=`<div class="card"><div class="tags" style="margin:0 0 8px">${kbStatusChip(a.status)}${a.lastUpdated?`<span class="chip">Updated ${esc(a.lastUpdated)}</span>`:""}</div>
      <div class="lede">${esc(a.title)}</div>${a.summary?`<div class="prose"><p>${mdInline(a.summary)}</p></div>`:""}</div>
      <div class="card prose">${(a.sections||[]).map((s,i)=>`<h3${i?"":' style="margin-top:0"'}>${esc(s.heading)}</h3>${(s.blocks||[]).map(kbBlock).join("")}`).join("")}
      ${a.related&&a.related.length?`<h3>Related</h3><div class="tags">${a.related.map(r=>`<span class="chip">${esc(r)}</span>`).join("")}</div>`:""}</div>`;
    window.scrollTo(0,0);return;
  }
  el.innerHTML=`<div class="search">${icon("search")}<input class="inp" id="kb-q" type="search" placeholder="Search articles" value="${esc(kbQuery)}" autocomplete="off" /></div><div id="kb-list">${kbListHTML(arts)}</div>`;
  $("#kb-q").addEventListener("input",e=>{kbQuery=e.target.value;$("#kb-list").innerHTML=kbListHTML(arts);});
};

/* ---------- MORE (navigation + settings + backup) ---------- */
EYEBROW.more=()=>"Tools & settings";
async function exportBackup(){
  const out={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k.startsWith("myday.")&&!k.startsWith(LS_CACHE))out[k]=localStorage.getItem(k);}
  const blob=new Blob([JSON.stringify({app:"my-day",exported:new Date().toISOString(),data:out,photos:await phAll()},null,1)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="my-day-backup-"+todayStr()+".json";document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),4000);toast("Backup downloaded");
}
function importBackup(file){
  const fr=new FileReader();
  fr.onload=()=>{
    try{
      const j=JSON.parse(fr.result);if(!j||j.app!=="my-day"||!j.data)throw 0;
      const keys=Object.keys(j.data).filter(k=>k.startsWith("myday."));
      if(!confirm("Restore "+keys.length+" saved items from "+(j.exported||"").slice(0,10)+"? This replaces the logs and drafts on this device."))return;
      keys.forEach(k=>localStorage.setItem(k,j.data[k]));
      Promise.all((j.photos||[]).map(p=>phPut(p.id,p.data).catch(()=>{}))).then(()=>location.reload());
    }catch(e){toast("That file isn't a My Day backup");}
  };
  fr.readAsText(file);
}
RENDER.more=function(){
  const el=$("#view-more"),hist=load(LS_INSPH,[]),l=DATA.lesson||todayLesson(),nk=((DATA.knowledge&&DATA.knowledge.articles)||[]).length;
  const link=(href,ic,t,d)=>`<a class="row" href="${href}"><span class="ic">${icon(ic)}</span><div class="bd"><div class="t">${t}</div><div class="d">${d}</div></div><span class="chev">${icon("right")}</span></a>`;
  const feed=(n,d)=>`<div class="kv"><span class="k">${n}</span><span class="v" style="font-weight:600">${d?esc(String(d).slice(0,16).replace("T"," ")):"not loaded"}</span></div>`;
  el.innerHTML=`<div class="list">
      ${link("#handover","swap","Shift handover","Write and send the "+esc(ho.shift.toLowerCase())+" shift handover")}
      ${link("#focus","focus","Focus timer",fr?"Session running":"Pomodoro and deep-work sessions")}
      ${link("#timer/haul","timer","Cycle stopwatch","Haul cycle and excavator loading study")}
      ${link("#overspill","blast","Blast overspill calculator","Overspill, edge cleaning and ramp closure for an open-edge blast")}
      ${link("#crew","crew","Pre-start attendance",crew.length?crew.length+" on the crew":"Tick off the crew at the toolbox talk")}
      ${link("#week","week","Weekly summary","Events, downtime, cycles and inspections for the week")}
      ${link("#reminders","bell","Reminders",remind.items.filter(r=>r.on).length+" switched on")}
      ${link("#lesson","book","Daily lesson",esc(l.topic||l.title||""))}
      ${link("#knowledge","library","Knowledge",nk?nk+" MSHEM and training articles":"MSHEM and training articles")}
      ${link("#history","history","Inspection history",hist.length?hist.length+" filed inspection"+(hist.length===1?"":"s"):"Filed inspections appear here")}
      ${link("finance/","wallet","Finance","Open the finance app")}
    </div>
    <div class="sect"><h2>Appearance</h2></div>
    <div class="seg" id="theme-seg">${segHTML([["auto","Auto"],["light","Light"],["dark","Dark"]],themePref())}</div>
    <div class="sect"><h2>Send to CoWork</h2></div>
    <div class="card"><div class="field"><label for="in-sync">Sync email</label><input type="email" id="in-sync" placeholder="you@example.com" autocomplete="off" inputmode="email" value="${esc(getSyncEmail())}" /></div>
      <button class="btn alt" id="btn-save-sync">Save</button>
      <p class="note">Saved only on this device. "Send to CoWork" opens a pre-addressed email here; your CoWork task reads that inbox and logs the report. Leave blank to share or copy instead.</p></div>
    <div class="sect"><h2>Data on this device</h2></div>
    <div class="card"><div class="btn-row"><button class="btn alt" id="bk-export">Export backup</button><button class="btn alt" id="bk-import">Restore backup</button></div>
      <input type="file" id="bk-file" accept="application/json,.json" hidden />
      <p class="note">Inspections, events, cycles, loading studies, photos, crew, focus sessions and handovers live only in this browser. Export a backup before changing phones or clearing Safari data.</p></div>
    <div class="sect"><h2>Data feeds</h2><a href="#" id="feeds-refresh">Refresh now</a></div>
    <div class="card">${feed("Daily insights",DATA.insights&&DATA.insights.generatedAt)}${feed("Weekly planning",DATA.planning&&DATA.planning.generatedAt)}${feed("Daily lesson",DATA.lesson&&DATA.lesson.generatedAt)}${feed("Knowledge base",DATA.knowledge&&DATA.knowledge.generatedAt)}
      <div class="kv"><span class="k">Last checked</span><span class="v" style="font-weight:600">${lastSync?esc(new Date(lastSync).toLocaleString("en-AU",{dateStyle:"medium",timeStyle:"short"})):"never"}</span></div></div>
    <p class="note c">My Day works offline once opened — the last synced dashboards stay available in the pit.</p>`;
  $("#theme-seg").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;localStorage.setItem(LS_THEME,b.dataset.k);applyTheme();RENDER.more();});
  $("#btn-save-sync").addEventListener("click",()=>{const v=$("#in-sync").value.trim();if(v)localStorage.setItem(LS_SYNC,v);else localStorage.removeItem(LS_SYNC);vibe(15);toast(v?"Sync email saved":"Sync email cleared");});
  $("#bk-export").addEventListener("click",exportBackup);
  $("#bk-import").addEventListener("click",()=>$("#bk-file").click());
  $("#bk-file").addEventListener("change",e=>{if(e.target.files[0])importBackup(e.target.files[0]);});
  $("#feeds-refresh").addEventListener("click",e=>{e.preventDefault();refreshFeeds(true);});
};

/* ---------- INSPECTION HISTORY ---------- */
EYEBROW.history=()=>"Filed on this device";
RENDER.history=function(){
  const el=$("#view-history"),hist=load(LS_INSPH,[]);
  if(!hist.length){el.innerHTML=emptyHTML("history","No filed inspections yet",'Use "Finish &amp; start new inspection" to file one.');return;}
  el.innerHTML=`<div class="list">${hist.map((h,i)=>{
    const m=/\*\*Compliance: ([^*]+)\*\*/.exec(h.report||""),pc=m?m[1]:"—",n=parseNum(pc);
    return `<button class="row" data-h="${i}"><div class="bd"><div class="t">${esc(fmtDay(h.date,{weekday:"short",day:"numeric",month:"short",year:"numeric"}))} · ${esc(h.shift||"")} shift</div><div class="d">Filed ${esc(new Date(h.closedAt).toLocaleString("en-AU",{dateStyle:"medium",timeStyle:"short"}))}${h.lsrReport?" · includes LSR & SOPs":""}</div></div><span class="chip ${n==null?"":n>=90?"good":n>=75?"warn":"bad"}">${esc(pc)}</span></button>`;
  }).join("")}</div><p class="note c">The last 60 inspections are kept on this device.</p>`;
  $$("[data-h]",el).forEach(b=>b.addEventListener("click",()=>{const h=hist[+b.dataset.h];openViewer("Inspection — "+h.date,h.report+(h.lsrReport?"\n\n"+h.lsrReport:""));if(h.photos&&h.photos.length)$("#text-photos").innerHTML=photoStripHTML("hist:"+b.dataset.h,h.photos,false);}));
};
