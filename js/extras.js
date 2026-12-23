"use strict";
/* My Day — extras: photos, cycle targets & trends, truck match, shift targets, reminders,
   pre-start attendance and the weekly summary. Loaded before field.js (which boots the app). */

const LS_CTARGET="myday.cycletargets.v1",LS_TMATCH="myday.truckmatch.v1",LS_SHIFT="myday.shift.v1";
const LS_REMIND="myday.reminders.v1",LS_CREW="myday.crew.v1",LS_ATTEND="myday.attend.v1";

Object.assign(ICONS,{
  camera:'<path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
  crew:'<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.2a3.2 3.2 0 0 1 0 6.1M17.5 14.3c2.1.8 3.5 2.9 3.5 5.7"/>',
  week:'<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h3M7.5 17h6"/>',
  bell:'<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/>'
});

/* generic sheet with dynamic content */
function openX(title,html){$("#x-title").textContent=title;const b=$("#x-body");b.innerHTML=html;openSheet("sheet-x");return b;}
function numOrNull(v){const n=parseFloat(v);return isNaN(n)?null:n;}

/* =====================================================================
   1 · PHOTOS — kept in IndexedDB (too big for localStorage), shrunk on capture
   ===================================================================== */
let phDbP=null;const phCache={};
function phDb(){return phDbP||(phDbP=new Promise((res,rej)=>{const r=indexedDB.open("myday",1);r.onupgradeneeded=()=>r.result.createObjectStore("photos",{keyPath:"id"});r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);}));}
function phTx(mode,fn){return phDb().then(db=>new Promise((res,rej)=>{const tx=db.transaction("photos",mode),rq=fn(tx.objectStore("photos"));tx.oncomplete=()=>res(rq&&rq.result);tx.onerror=()=>rej(tx.error);}));}
async function phGet(id){if(phCache[id])return phCache[id];const r=await phTx("readonly",s=>s.get(id));if(r)phCache[id]=r.data;return r?r.data:null;}
function phPut(id,data){phCache[id]=data;return phTx("readwrite",s=>s.put({id,data,t:Date.now()}));}
function phDel(id){delete phCache[id];return phTx("readwrite",s=>s.delete(id));}
function phAll(){return phTx("readonly",s=>s.getAll()).catch(()=>[]);}
function shrinkPhoto(file){
  return new Promise((res,rej)=>{
    const u=URL.createObjectURL(file),im=new Image();
    im.onload=()=>{const k=Math.min(1,1400/Math.max(im.width,im.height)),c=document.createElement("canvas");c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);
      c.getContext("2d").drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);res(c.toDataURL("image/jpeg",.72));};
    im.onerror=()=>{URL.revokeObjectURL(u);rej(new Error("unreadable"));};im.src=u;
  });
}
let pendingEvPhotos=[]; // photos added to an event that hasn't been saved yet
function phList(owner,create){
  const i=owner.indexOf(":"),t=owner.slice(0,i),k=owner.slice(i+1);
  if(t==="insp"){insp.photos=insp.photos||{};if(create&&!insp.photos[k])insp.photos[k]=[];return insp.photos[k]||[];}
  if(t==="ev"){if(k==="new")return pendingEvPhotos;const ev=evlog.find(x=>String(x.id)===k);if(!ev)return [];if(create&&!ev.photos)ev.photos=[];return ev.photos||[];}
  return [];
}
function phSaveOwner(owner){if(owner.startsWith("insp:"))saveInsp();else if(owner.startsWith("ev:")&&owner!=="ev:new")saveEvlog();}
function photoStripHTML(owner,ids,canAdd,hidden){
  return `<div class="pstrip" data-ph-owner="${esc(owner)}"${canAdd?' data-can-add="1"':""}${hidden?" hidden":""}>${(ids||[]).map(id=>`<button type="button" class="pthumb" data-ph-view="${esc(id)}" aria-label="View photo"><img data-ph="${esc(id)}" alt="" /></button>`).join("")}${canAdd?`<button type="button" class="padd" data-ph-add>${icon("camera")}<span>Photo</span></button>`:""}</div>`;
}
function refreshStrips(owner){$$(".pstrip").filter(s=>s.dataset.phOwner===owner).forEach(s=>{s.outerHTML=photoStripHTML(owner,phList(owner),!!s.dataset.canAdd,false);});}
function hydratePhotos(){$$("img[data-ph]:not([src])").forEach(async im=>{const d=await phGet(im.dataset.ph).catch(()=>null);if(d)im.src=d;else{const b=im.closest(".pthumb");if(b)b.classList.add("gone");}});}
let hydT=null;new MutationObserver(()=>{clearTimeout(hydT);hydT=setTimeout(hydratePhotos,30);}).observe(document.body,{childList:true,subtree:true});
function addPhotos(owner){
  const inp=document.createElement("input");inp.type="file";inp.accept="image/*";inp.multiple=true;
  inp.onchange=async()=>{
    let n=0;
    for(const f of Array.from(inp.files||[])){
      try{const data=await shrinkPhoto(f),id="p"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);await phPut(id,data);phList(owner,true).push(id);n++;}catch(e){}
    }
    if(n){phSaveOwner(owner);refreshStrips(owner);vibe(10);toast(n+" photo"+(n===1?"":"s")+" added");}else toast("Couldn't read that photo");
  };
  inp.click();
}
async function openLightbox(id,owner,canDelete){
  const data=await phGet(id).catch(()=>null);if(!data){toast("Photo not found on this device");return;}
  let lb=$("#lightbox");if(!lb){lb=document.createElement("div");lb.id="lightbox";document.body.appendChild(lb);}
  lb.innerHTML=`<img src="${data}" alt="Photo" /><div class="btn-row"><button class="btn alt" id="lb-share">Share</button>${canDelete?`<button class="btn danger" id="lb-del">Delete</button>`:""}<button class="btn" id="lb-close">Close</button></div>`;
  lb.classList.add("show");
  const close=()=>lb.classList.remove("show");
  $("#lb-close").onclick=close;lb.onclick=e=>{if(e.target===lb)close();};
  $("#lb-share").onclick=async()=>{
    try{const blob=await (await fetch(data)).blob(),file=new File([blob],"my-day-photo-"+todayStr()+".jpg",{type:"image/jpeg"});
      if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file]});return;}
      const a=document.createElement("a");a.href=data;a.download=file.name;document.body.appendChild(a);a.click();a.remove();toast("Photo downloaded");
    }catch(e){}
  };
  if(canDelete)$("#lb-del").onclick=()=>{const l=phList(owner),i=l.indexOf(id);if(i>=0){l.splice(i,1);phSaveOwner(owner);refreshStrips(owner);}close();toast("Photo removed");};
}
document.addEventListener("click",e=>{
  const add=e.target.closest("[data-ph-add]");
  if(add){e.preventDefault();addPhotos(add.closest(".pstrip").dataset.phOwner);return;}
  const v=e.target.closest("[data-ph-view]");
  if(v){e.preventDefault();const s=v.closest(".pstrip");openLightbox(v.dataset.phView,s.dataset.phOwner,!!s.dataset.canAdd);}
});
function photoCountNote(ids){const n=(ids||[]).length;return n?` _(${n} photo${n===1?"":"s"} on device)_`:"";}
/* drop photos nothing points to any more (deleted events, inspections aged out of history) */
async function gcPhotos(){
  const keep=new Set(pendingEvPhotos);
  Object.values(insp.photos||{}).forEach(l=>l.forEach(id=>keep.add(id)));
  evlog.forEach(ev=>(ev.photos||[]).forEach(id=>keep.add(id)));
  load(LS_INSPH,[]).forEach(h=>(h.photos||[]).forEach(id=>keep.add(id)));
  const all=await phAll(),old=Date.now()-2*86400000;
  all.filter(p=>!keep.has(p.id)&&p.t<old).forEach(p=>phDel(p.id).catch(()=>{}));
}

/* =====================================================================
   2 · CYCLE TARGETS & TRENDS
   ===================================================================== */
let cycTargets=load(LS_CTARGET,{def:null,routes:{}});
function routeKey(c){const b=(c.block||"").trim().toUpperCase(),d=(c.dump||"").trim().toUpperCase();return b||d?b+" → "+d:"";}
function cycleTarget(c){const k=routeKey(c);return k&&cycTargets.routes[k]!=null?cycTargets.routes[k]:cycTargets.def;}
function vsTargetCls(diff,t){return diff<=0?"good":diff<=t*.1?"warn":"bad";}
function cycleTargetHTML(c){
  const t=cycleTarget(c);if(t==null)return "";
  const tot=cycleCalc(c).total,d=tot-t;
  return `<div class="rowline" style="margin-bottom:8px"><span>Target ${t} min</span><b class="${vsTargetCls(d,t)}">${d>0?"+":d<0?"−":""}${Math.abs(d).toFixed(1)} min ${d>0?"over":d<0?"under":"on target"}</b></div>`;
}
function cycleTargetMD(c){const t=cycleTarget(c);if(t==null)return "";const d=cycleCalc(c).total-t;return `**Target:** ${t} min  ·  **Against target:** ${d>0?"+":""}${d.toFixed(1)} min\n`;}
function cycleTrendHTML(){
  const t=todayStr(),from=addDays(t,-6),wk=cycles.filter(c=>c.date>=from&&c.date<=t);
  let h=`<div class="sect"><h2>Last 7 days</h2><a href="#" id="ct-set">${cycTargets.def!=null||Object.keys(cycTargets.routes).length?"Edit targets":"Set targets"}</a></div>`;
  if(!wk.length)return h+`<div class="card"><div class="rowline"><span>No cycles timed in the last week.</span></div></div>`;
  const days=[];for(let i=6;i>=0;i--){const d=addDays(t,-i),l=wk.filter(c=>c.date===d);days.push([d,l.length?avg(l.map(c=>cycleCalc(c).total)):null,l.length]);}
  const mx=Math.max(...days.map(d=>d[1]||0),cycTargets.def||0)*1.1||1;
  h+=`<div class="card"><div class="flabel">Average cycle (min) by day</div><div class="wk" style="position:relative">${cycTargets.def!=null?`<span class="wk-line" style="bottom:calc(${(cycTargets.def/mx*100).toFixed(1)}% * .78 + 19px)" title="Target"></span>`:""}${days.map(([d,a,n])=>`<div><b>${a==null?"":a.toFixed(1)}</b><i style="height:${a==null?2:Math.max(4,a/mx*78).toFixed(0)}%" class="${a==null?"":"on"}" title="${n} cycle${n===1?"":"s"}"></i><span>${esc(fmtDay(d,{weekday:"narrow"}))}</span></div>`).join("")}</div>${cycTargets.def!=null?`<p class="note">Dashed line = default target ${cycTargets.def} min.</p>`:""}</div>`;
  const by={};wk.forEach(c=>{const k=c.exc||"—";(by[k]=by[k]||[]).push(c);});
  h+=`<div class="card"><div class="flabel">By excavator</div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Excavator</th><th>Cycles</th><th>Avg min</th><th>Trucks</th><th>vs target</th></tr></thead><tbody>${Object.keys(by).sort().map(k=>{
    const l=by[k],a=avg(l.map(c=>cycleCalc(c).total)),tr=avg(l.filter(c=>cycleCalc(c).loadT>0).map(c=>cycleCalc(c).trucks)),dv=avg(l.filter(c=>cycleTarget(c)!=null).map(c=>cycleCalc(c).total-cycleTarget(c)));
    return `<tr><td class="unit">${esc(k)}</td><td>${l.length}</td><td>${a.toFixed(1)}</td><td>${tr==null?"—":Math.round(tr)}</td><td>${dv==null?"—":`<b class="${dv<=0?"good":"bad"}">${dv>0?"+":""}${dv.toFixed(1)}</b>`}</td></tr>`;}).join("")}</tbody></table></div></div>`;
  return h;
}
function openTargetSheet(){
  const routes=Array.from(new Set(cycles.map(routeKey).filter(Boolean).concat(Object.keys(cycTargets.routes)))).sort();
  const b=openX("Cycle time targets",`<div class="field"><label for="ct-def">Default target (min)</label><input id="ct-def" type="number" inputmode="decimal" step="0.1" placeholder="e.g. 12" value="${cycTargets.def==null?"":cycTargets.def}" /></div>
    ${routes.length?`<div class="flabel">By route — leave blank to use the default</div>`+routes.map((r,i)=>`<div class="kv"><span class="k unit">${esc(r)}</span><input class="inp" style="width:96px;text-align:right" type="number" inputmode="decimal" step="0.1" data-rt="${i}" placeholder="${cycTargets.def==null?"min":cycTargets.def}" value="${cycTargets.routes[r]==null?"":cycTargets.routes[r]}" /></div>`).join(""):`<p class="note">Routes appear here once you've timed a cycle with a block and a dump.</p>`}
    <div class="actions"><button class="btn" id="ct-save">Save targets</button><button class="btn ghost" id="ct-cancel">Cancel</button></div>`);
  $("#ct-cancel",b).onclick=closeSheets;
  $("#ct-save",b).onclick=()=>{
    cycTargets.def=numOrNull($("#ct-def",b).value);cycTargets.routes={};
    $$("[data-rt]",b).forEach(i=>{const v=numOrNull(i.value);if(v!=null)cycTargets.routes[routes[+i.dataset.rt]]=v;});
    save(LS_CTARGET,cycTargets);closeSheets();renderView();toast("Targets saved");
  };
}
document.addEventListener("click",e=>{if(e.target.closest("#ct-set")){e.preventDefault();openTargetSheet();}});

/* =====================================================================
   3 · TRUCK MATCH — loading study + haul cycle = are we over- or under-trucked?
   ===================================================================== */
let truckAssigned=load(LS_TMATCH,{});
function truckMatch(exc,day){
  const st=loadStudies.filter(s=>s.date===day&&(s.exc||"")===exc);if(!st.length)return null;
  const trucks=st.reduce((a,s)=>a.concat(s.trucks),[]),ls=loadStats({trucks});
  let hc=cycles.filter(c=>(c.exc||"")===exc&&c.date===day),src="today";
  if(!hc.length){hc=cycles.filter(c=>(c.exc||"")===exc&&c.date>addDays(day,-7)&&c.date<=day);src="last 7 days";}
  if(!hc.length||ls.load==null)return {exc,need:true};
  const away=avg(hc.map(c=>(c.haul||0)+(c.tip||0)+(c.ret||0)))*60; // seconds the truck is away from the face
  const ex=trucks.map(t=>t.exch).filter(x=>x!=null),spot=ex.length?Math.min(...ex):(avg(hc.map(c=>c.spot||0))||0)*60; // quickest exchange seen = no waiting
  const perTruck=ls.load+spot,cyc=away+perTruck,ideal=cyc/perTruck,n=truckAssigned[exc]||null,payload=parseFloat(st[st.length-1].payload)||0;
  const r={exc,src,nHaul:hc.length,nLoad:trucks.length,perTruck,away,cyc,ideal,n,payload,capHr:3600/perTruck};
  if(n){r.mf=n/ideal;r.fleetHr=n*3600/cyc;r.actHr=Math.min(r.capHr,r.fleetHr);r.queue=Math.max(0,n*perTruck-cyc);r.idle=Math.max(0,1-r.mf)*100;}
  return r;
}
function truckMatchHTML(day){
  const excs=Array.from(new Set(loadStudies.filter(s=>s.date===day).map(s=>s.exc||""))).filter(Boolean);
  if(!excs.length)return "";
  let h=`<div class="sect"><h2>Truck match</h2></div>`;
  excs.forEach(exc=>{
    const m=truckMatch(exc,day);if(!m)return;
    if(m.need){h+=`<a class="card" href="#timer/haul" style="display:block"><div class="rowline"><span><b class="unit">${esc(exc)}</b> — time a haul cycle for this excavator to work out the truck match.</span><b style="color:var(--accent)">Time</b></div></a>`;return;}
    const step=`<div class="stepper"><button type="button" data-tm="${esc(exc)}" data-d="-1" aria-label="Fewer trucks">−</button><b>${m.n||"—"}</b><button type="button" data-tm="${esc(exc)}" data-d="1" aria-label="More trucks">+</button></div>`;
    let verdict="",cls="";
    if(m.n){
      const diff=m.n-m.ideal;
      if(m.mf<.92){cls="warn";verdict=`Under-trucked. The excavator waits about ${m.idle.toFixed(0)}% of the time — ${Math.ceil(m.ideal)-m.n>0?"add "+(Math.ceil(m.ideal)-m.n)+" truck"+(Math.ceil(m.ideal)-m.n===1?"":"s")+" to keep it digging":"close to matched"}.`;}
      else if(m.mf>1.08){cls="bad";verdict=`Over-trucked. Each truck queues about ${secFmt(m.queue)} a cycle — ${Math.floor(diff)>=1?Math.floor(diff)+" truck"+(Math.floor(diff)===1?"":"s")+" could go elsewhere":"slightly more trucks than the face can load"}.`;}
      else{cls="good";verdict="Matched. Trucks and excavator are in balance.";}
    }
    h+=`<div class="card"><div class="ev-top"><span class="unit">${esc(exc)}</span>${m.n?`<span class="chip ${cls}">Match factor ${m.mf.toFixed(2)}</span>`:""}</div>
      <div class="cyc-metrics"><div><b>${m.ideal.toFixed(1)}</b><span>trucks to match</span></div><div><b>${secFmt(m.perTruck)}</b><span>per truck at face</span></div><div><b>${(m.cyc/60).toFixed(1)}</b><span>min truck cycle</span></div></div>
      <div class="kv"><span class="k">Trucks assigned</span>${step}</div>
      ${m.n?`<div class="callout ${cls}" style="margin:10px 0 0">${verdict}</div>
        <div class="kv"><span class="k">Excavator can load</span><span class="v">${m.capHr.toFixed(1)} trucks/h${m.payload?" · "+fmtInt(m.capHr*m.payload)+" t/h":""}</span></div>
        <div class="kv"><span class="k">${m.n} trucks deliver</span><span class="v">${m.fleetHr.toFixed(1)} trucks/h${m.payload?" · "+fmtInt(m.fleetHr*m.payload)+" t/h":""}</span></div>`
        :`<p class="note">Set how many trucks are on this excavator to see whether it is over- or under-trucked.</p>`}
      <p class="note">From ${m.nLoad} truck${m.nLoad===1?"":"s"} in the loading study and ${m.nHaul} haul cycle${m.nHaul===1?"":"s"} (${m.src}). Match factor 1.0 = balanced.</p></div>`;
  });
  return h;
}
function truckMatchMD(day){
  const excs=Array.from(new Set(loadStudies.filter(s=>s.date===day).map(s=>s.exc||""))).filter(Boolean);
  const rows=excs.map(e=>truckMatch(e,day)).filter(m=>m&&!m.need);if(!rows.length)return "";
  let md=`## Truck match\n`;
  rows.forEach(m=>{md+=`- **${m.exc}:** ${m.ideal.toFixed(1)} trucks to match (truck cycle ${(m.cyc/60).toFixed(1)} min, ${Math.round(m.perTruck)} s per truck at the face)`+(m.n?` — ${m.n} assigned, match factor ${m.mf.toFixed(2)} (${m.mf<.92?"under-trucked":m.mf>1.08?"over-trucked":"matched"})`:"")+`\n`;});
  return md+`\n`;
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-tm]");if(!b)return;
  const exc=b.dataset.tm,m=truckMatch(exc,logDay),curN=truckAssigned[exc]||(m&&m.ideal?Math.round(m.ideal)-(+b.dataset.d):0);
  truckAssigned[exc]=Math.max(1,curN+ +b.dataset.d);save(LS_TMATCH,truckAssigned);vibe(6);renderView();
});

/* =====================================================================
   4 · SHIFT TARGET on Today
   ===================================================================== */
let shiftSt=load(LS_SHIFT,{cfg:{start:"06:00",hours:12,share:50,manual:""},log:{}});
function shiftInfo(now){
  const c=shiftSt.cfg,hm=String(c.start||"06:00").split(":").map(Number),len=(+c.hours||12)*3600000,d=new Date(now);
  let s=new Date(d.getFullYear(),d.getMonth(),d.getDate(),hm[0]||0,hm[1]||0).getTime();
  if(now<s)s-=86400000; // before the day shift starts we're still in last night's shift
  const night=now>=s+len;
  return {name:night?"Night":"Day",start:night?s+len:s,end:night?s+86400000:s+len,key:dateStr(new Date(s))+"|"+(night?"Night":"Day")};
}
function shiftTarget(si){
  const c=shiftSt.cfg,man=numOrNull(c.manual);if(man!=null&&man>0)return {v:man,src:"set by you"};
  const s=DATA.insights?prodSnapshot():null,day=s?(s.needFull||(s.last&&s.last.target)||null):null;if(!day)return null;
  const share=(si.name==="Day"?+c.share:100-(+c.share))/100;
  return {v:day*share,src:Math.round(share*100)+"% of "+fmtInt(day)+" BCM/day needed"};
}
function shiftCardHTML(){
  const now=Date.now(),si=shiftInfo(now),t=shiftTarget(si),rec=shiftSt.log[si.key];
  let h=`<div class="sect"><h2>This shift</h2><a href="#" id="sh-edit">${rec?"Update BCM":"Enter BCM"}</a></div>`;
  if(!t)return h+`<div class="card"><div class="rowline"><span>No shift target yet — set one, or wait for the dashboard to sync.</span></div></div>`;
  const total=(si.end-si.start)/3600000,left=Math.max(0,(si.end-now)/3600000),done=rec?rec.bcm:0,rem=Math.max(0,t.v-done);
  const exp=t.v*(1-left/total),need=left>0.05?rem/left:null,flat=t.v/total,ahead=done-exp,pct=Math.min(100,done/t.v*100);
  const cls=!rec?"":ahead>=0?"good":need!=null&&need<=flat*1.15?"warn":"bad";
  h+=`<div class="card"><div class="cyc-metrics" style="margin-top:2px"><div><b class="${cls}">${rem<=0?"Done":need==null?"—":fmtInt(need)}</b><span>${rem<=0?"target met":"BCM / h needed"}</span></div><div><b>${fmtInt(rem)}</b><span>BCM to go</span></div><div><b>${left.toFixed(1)}</b><span>hours left</span></div></div>
    <div class="bar"><i class="${cls||"good"}" style="width:${pct.toFixed(1)}%"></i><span class="mark" style="left:${Math.min(100,exp/t.v*100).toFixed(1)}%"></span></div>
    <div class="rowline"><span>${rec?fmtInt(done)+" of "+fmtInt(t.v)+" BCM · entered "+isoToHM(rec.at):"Target "+fmtInt(t.v)+" BCM · "+si.name.toLowerCase()+" shift"}</span><b class="${cls}">${rec?(ahead>=0?"▲ ":"▼ ")+signed(ahead,fmtInt)+" vs pace":fmtInt(flat)+" / h flat"}</b></div>
    <p class="note">${rec?"Pace line assumes an even rate of "+fmtInt(flat)+" BCM/h. ":"Enter the BCM moved so far to see the rate needed for the rest of the shift. "}Target: ${esc(t.src)}.</p></div>`;
  return h;
}
function openShiftSheet(){
  const si=shiftInfo(Date.now()),rec=shiftSt.log[si.key],c=shiftSt.cfg;
  const b=openX(si.name+" shift target",`<div class="field"><label for="sh-bcm">BCM moved so far this shift</label><input id="sh-bcm" type="number" inputmode="decimal" placeholder="e.g. 6400" value="${rec?rec.bcm:""}" /></div>
    <details class="more"><summary>Shift settings</summary>
      <div class="row2" style="margin-top:10px"><div class="field"><label for="sh-start">Day shift starts</label><input id="sh-start" type="time" value="${esc(c.start)}" /></div><div class="field"><label for="sh-hours">Day shift hours</label><input id="sh-hours" type="number" inputmode="decimal" value="${esc(c.hours)}" /></div></div>
      <div class="row2"><div class="field"><label for="sh-share">Day shift share of the day (%)</label><input id="sh-share" type="number" inputmode="decimal" value="${esc(c.share)}" /></div><div class="field"><label for="sh-man">Fixed shift target (BCM)</label><input id="sh-man" type="number" inputmode="decimal" placeholder="from plan" value="${esc(c.manual||"")}" /></div></div>
    </details>
    <div class="actions"><button class="btn" id="sh-save">Save</button><button class="btn ghost" id="sh-cancel">Cancel</button></div>`);
  $("#sh-cancel",b).onclick=closeSheets;
  $("#sh-save",b).onclick=()=>{
    const v=numOrNull($("#sh-bcm",b).value);
    c.start=$("#sh-start",b).value||"06:00";c.hours=Math.min(23,Math.max(1,numOrNull($("#sh-hours",b).value)||12));c.share=Math.min(100,Math.max(0,numOrNull($("#sh-share",b).value)??50));c.manual=$("#sh-man",b).value.trim();
    const k=shiftInfo(Date.now()).key;if(v!=null&&v>=0)shiftSt.log[k]={bcm:v,at:new Date().toISOString()};else delete shiftSt.log[k];
    Object.keys(shiftSt.log).sort().slice(0,-30).forEach(x=>delete shiftSt.log[x]);
    save(LS_SHIFT,shiftSt);closeSheets();renderView();toast("Shift target updated");
  };
  setTimeout(()=>{const f=$("#sh-bcm");if(f)f.focus();},320);
}
document.addEventListener("click",e=>{if(e.target.closest("#sh-edit")){e.preventDefault();openShiftSheet();}});

/* =====================================================================
   5 · REMINDERS (work while the app is open; iOS can't wake a closed web app)
   ===================================================================== */
const REMIND_DEFAULT=[{id:"act",label:"Check overdue actions",time:"07:00",on:true,go:"dash/planning"},{id:"prestart",label:"Pre-start attendance",time:"06:15",on:true,go:"crew"},{id:"insp",label:"Pit inspection",time:"09:00",on:true,go:"inspect/ops"},{id:"ho",label:"Shift handover",time:"17:15",on:true,go:"handover"}];
let remind=load(LS_REMIND,null);
if(!remind)remind={items:JSON.parse(JSON.stringify(REMIND_DEFAULT)),done:{},fired:{}};
function saveRemind(){const t=todayStr();[remind.done,remind.fired].forEach(o=>Object.keys(o).forEach(k=>{if(k!==t)delete o[k];}));save(LS_REMIND,remind);}
function remindCleared(r){ // some reminders clear themselves once the job is done
  const t=todayStr();
  if(r.id==="insp")return load(LS_INSPH,[]).some(h=>h.date===t);
  if(r.id==="act")return !!DATA.planning&&dueActions().length===0;
  if(r.id==="prestart")return Object.keys(attend).some(k=>k.startsWith(t+"|")&&attend[k].present.length>0);
  return false;
}
function remindDue(){
  const t=todayStr(),n=new Date(),hm=pad2(n.getHours())+":"+pad2(n.getMinutes()),done=remind.done[t]||{};
  return remind.items.filter(r=>r.on&&r.time&&r.time<=hm&&!done[r.id]&&!remindCleared(r));
}
function remindDone(id){const t=todayStr();(remind.done[t]=remind.done[t]||{})[id]=1;saveRemind();}
function remindersHTML(){
  const due=remindDue();if(!due.length)return "";
  return `<div class="sect"><h2>Reminders</h2><a href="#reminders">Settings</a></div><div class="list">`+due.map(r=>`<div class="row"><span class="ic">${icon("bell")}</span><a class="bd" href="#${esc(r.go||"today")}" style="color:inherit;text-decoration:none"><div class="t">${esc(r.label)}</div><div class="d">Due ${esc(r.time)}</div></a><button class="btn alt sm" data-rm-done="${esc(r.id)}">Done</button></div>`).join("")+`</div>`;
}
document.addEventListener("click",e=>{const b=e.target.closest("[data-rm-done]");if(b){remindDone(b.dataset.rmDone);renderView();}});
function remindCheck(){
  const t=todayStr(),f=remind.fired[t]=remind.fired[t]||{},fresh=remindDue().filter(r=>!f[r.id]);
  if(!fresh.length)return;
  fresh.forEach(r=>{f[r.id]=1;});saveRemind();
  const r=fresh[0];vibe([120,60,120]);beep();
  toast("Reminder — "+r.label+(fresh.length>1?" (+"+(fresh.length-1)+" more)":""),"Open",()=>go(r.go||"today"));
  try{if("Notification" in window&&Notification.permission==="granted"&&document.hidden)new Notification("My Day reminder",{body:fresh.map(x=>x.label).join(", ")});}catch(e){}
  if(cur.view==="today")renderView();
}
EYEBROW.reminders=()=>"While the app is open";
RENDER.reminders=function(){
  const el=$("#view-reminders"),perm=("Notification" in window)?Notification.permission:"unsupported";
  if(el.contains(document.activeElement)&&["INPUT"].includes(document.activeElement.tagName))return;
  el.innerHTML=`<div class="card">${remind.items.map((r,i)=>`<div class="kv rem"><label class="tgl"><input type="checkbox" data-rm-on="${i}"${r.on?" checked":""} /><i></i></label><span class="k" style="flex:1;color:var(--ink);font-weight:700">${esc(r.label)}</span><input class="inp" type="time" data-rm-time="${i}" value="${esc(r.time)}" style="width:136px;padding-left:10px;padding-right:8px" />${r.custom?`<button class="icon-btn" data-rm-del="${i}" aria-label="Delete reminder" style="width:34px;height:34px">✕</button>`:""}</div>`).join("")}</div>
    <div class="card"><div class="flabel">Add your own</div><div class="btn-row"><input class="inp" id="rm-label" type="text" placeholder="e.g. Call the crusher" style="flex:1" autocomplete="off" /><input class="inp" id="rm-time" type="time" style="width:136px;flex:0 0 auto;padding-left:10px;padding-right:8px" /></div><button class="btn alt" id="rm-add" style="margin-top:10px">Add reminder</button></div>
    ${perm==="default"?`<button class="btn alt" id="rm-perm">Allow notifications</button>`:""}
    <p class="note c">Reminders show on Today, with a sound and vibration, once their time has passed and the app is open. An installed web app on iPhone can't alert you while it is closed${perm==="denied"?" — and notifications are blocked for this site in the browser settings":""}. Inspection, pre-start and overdue-action reminders clear themselves when the job is done.</p>`;
  $$("[data-rm-on]",el).forEach(c=>c.onchange=()=>{remind.items[+c.dataset.rmOn].on=c.checked;saveRemind();});
  $$("[data-rm-time]",el).forEach(c=>c.onchange=()=>{const r=remind.items[+c.dataset.rmTime];r.time=c.value;const t=todayStr();if(remind.fired[t])delete remind.fired[t][r.id];if(remind.done[t])delete remind.done[t][r.id];saveRemind();});
  $$("[data-rm-del]",el).forEach(b=>b.onclick=()=>{remind.items.splice(+b.dataset.rmDel,1);saveRemind();RENDER.reminders();});
  $("#rm-add").onclick=()=>{const l=$("#rm-label").value.trim(),t=$("#rm-time").value;if(!l||!t){toast("Add a label and a time");return;}remind.items.push({id:"c"+Date.now(),label:l,time:t,on:true,custom:true,go:"today"});saveRemind();document.activeElement.blur();RENDER.reminders();toast("Reminder added");};
  const p=$("#rm-perm");if(p)p.onclick=async()=>{try{await Notification.requestPermission();}catch(e){}RENDER.reminders();};
};

/* =====================================================================
   6 · PRE-START & TOOLBOX ATTENDANCE
   ===================================================================== */
let crew=load(LS_CREW,[]);     // ["Name", …]
let attend=load(LS_ATTEND,{}); // {"date|Shift":{present:[names],topic,notes,at}}
let crewShift=null,crewEdit=false;
function attKey(shift){return todayStr()+"|"+shift;}
function attRec(shift,create){const k=attKey(shift);if(!attend[k]&&create)attend[k]={present:[],topic:TOOLBOX[dayOfYear()%TOOLBOX.length].t,notes:""};return attend[k]||null;}
function saveAttend(){Object.keys(attend).sort().slice(0,-90).forEach(k=>delete attend[k]);save(LS_ATTEND,attend);}
function attendanceMD(day,shift,heading){
  const a=attend[day+"|"+shift];if(!a||(!a.present.length&&!a.notes))return "";
  const absent=crew.filter(n=>!a.present.includes(n));
  let md=`${heading||"##"} Pre-start attendance\n**Toolbox talk:** ${a.topic||"—"}  \n**Present:** ${a.present.length}${crew.length?" of "+crew.length:""}\n\n`;
  md+=a.present.length?a.present.map(n=>`- ${n}`).join("\n")+"\n\n":"";
  if(absent.length)md+=`**Absent:** ${absent.join(", ")}\n\n`;
  if(a.notes&&a.notes.trim())md+=`**Notes:** ${a.notes.trim()}\n\n`;
  return md;
}
function prestartReport(shift){
  return `# Pre-start — ${todayStr()} (${shift} shift)\n\n**Superintendent:** ${SUPER_NAME}  \n**Logged:** ${stampNow()}\n\n---\n\n`+(attendanceMD(todayStr(),shift)||"_No attendance recorded._\n\n")+`---\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
}
EYEBROW.crew=()=>(crewShift||currentShift())+" shift · "+fmtDay(todayStr(),{weekday:"short",day:"numeric",month:"short"});
RENDER.crew=function(){
  const el=$("#view-crew");crewShift=crewShift||currentShift();
  if(el.contains(document.activeElement)&&["INPUT","TEXTAREA"].includes(document.activeElement.tagName))return;
  const a=attRec(crewShift,false)||{present:[],topic:TOOLBOX[dayOfYear()%TOOLBOX.length].t,notes:""},n=a.present.length;
  el.innerHTML=`<div class="seg" id="cr-shift">${segHTML([["Day","Day shift"],["Night","Night shift"]],crewShift)}</div>
    <div class="card"><div class="field"><label for="cr-topic">Toolbox talk</label><input id="cr-topic" type="text" value="${esc(a.topic||"")}" autocomplete="off" /></div>
      <div class="rowline" style="font-weight:700;color:var(--ink)"><span>${n}${crew.length?" of "+crew.length:""} present</span><b>${crew.length?Math.round(n/crew.length*100)+"%":""}</b></div><div class="bar thin"><i class="good" style="width:${crew.length?(n/crew.length*100).toFixed(0):0}%"></i></div></div>
    <div class="sect"><h2>Crew</h2><a href="#" id="cr-edit">${crewEdit?"Done":"Edit crew"}</a></div>
    ${crew.length?`<div class="list">${crew.map((nm,i)=>`<div class="row cr${a.present.includes(nm)?" on":""}" data-cr="${i}"><span class="cbox">${a.present.includes(nm)?"✓":""}</span><div class="bd"><div class="t">${esc(nm)}</div></div>${crewEdit?`<button class="icon-btn" data-cr-del="${i}" aria-label="Remove ${esc(nm)}" style="width:34px;height:34px">✕</button>`:""}</div>`).join("")}</div>
      <div class="btn-row" style="margin-bottom:12px"><button class="btn alt sm" id="cr-all" style="flex:1">All present</button><button class="btn alt sm" id="cr-none" style="flex:1">Clear</button></div>`
      :emptyHTML("crew","No crew yet","Add the names on your crew below — they're kept for every shift.")}
    <div class="card"><div class="flabel">Add to crew</div><div class="btn-row"><input class="inp" id="cr-name" type="text" placeholder="Name — or several, separated by commas" style="flex:1" autocomplete="off" autocapitalize="words" /><button class="btn sm" id="cr-add" style="min-height:48px;flex:0 0 auto;padding:0 20px">Add</button></div></div>
    <div class="field"><label for="cr-notes">Notes</label><textarea id="cr-notes" placeholder="Fitness for work, visitors, points raised">${esc(a.notes||"")}</textarea></div>
    <div class="actions"><button class="btn" id="cr-share">Send pre-start to CoWork</button><button class="btn alt" id="cr-copy">Copy pre-start</button></div>
    <p class="note c">Attendance for the shift is also added to the shift handover report automatically.</p>`;
  $("#cr-shift").onclick=e=>{const b=e.target.closest("button");if(b){crewShift=b.dataset.k;renderView();}};
  $("#cr-edit").onclick=e=>{e.preventDefault();crewEdit=!crewEdit;RENDER.crew();};
  $("#cr-topic").oninput=e=>{attRec(crewShift,true).topic=e.target.value;saveAttend();};
  $("#cr-notes").oninput=e=>{attRec(crewShift,true).notes=e.target.value;saveAttend();};
  const add=()=>{const names=$("#cr-name").value.split(/[,\n]/).map(s=>s.trim()).filter(Boolean).filter(x=>!crew.includes(x));if(!names.length){$("#cr-name").focus();return;}crew.push(...names);save(LS_CREW,crew);document.activeElement.blur();RENDER.crew();toast(names.length+" added to crew");};
  $("#cr-add").onclick=add;$("#cr-name").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();add();}};
  $$("[data-cr]",el).forEach(r=>r.onclick=e=>{
    const i=+r.dataset.cr,nm=crew[i];
    if(e.target.closest("[data-cr-del]")){crew.splice(i,1);save(LS_CREW,crew);RENDER.crew();toast(nm+" removed","Undo",()=>{crew.splice(i,0,nm);save(LS_CREW,crew);renderView();});return;}
    const rec=attRec(crewShift,true),j=rec.present.indexOf(nm);if(j>=0)rec.present.splice(j,1);else rec.present.push(nm);rec.at=Date.now();saveAttend();vibe(6);RENDER.crew();
  });
  const all=$("#cr-all");if(all){all.onclick=()=>{const rec=attRec(crewShift,true);rec.present=crew.slice();rec.at=Date.now();saveAttend();RENDER.crew();};
    $("#cr-none").onclick=()=>{const rec=attRec(crewShift,true);rec.present=[];saveAttend();RENDER.crew();};}
  $("#cr-copy").onclick=()=>copyText(prestartReport(crewShift),"Pre-start copied");
  $("#cr-share").onclick=()=>shareReport("[Pre-start] "+todayStr()+" "+crewShift,prestartReport(crewShift));
};

/* =====================================================================
   7 · WEEKLY SUMMARY
   ===================================================================== */
let weekEnd=null;
function weekData(end){
  const start=addDays(end,-6),inR=d=>d>=start&&d<=end;
  const ev=evlog.filter(e=>inR(e.startDate)),cy=cycles.filter(c=>inR(c.date)),ls=loadStudies.filter(s=>inR(s.date)),hist=load(LS_INSPH,[]).filter(h=>inR(h.date)),fo=focusLog.filter(f=>inR(f.date));
  let bd=0,dl=0;const unit={};
  ev.forEach(e=>{const d=evDur(e);if(e.type==="breakdown")bd+=d;else dl+=d;const k=e.equipment||"No unit";unit[k]=unit[k]||{ms:0,n:0};unit[k].ms+=d;unit[k].n++;});
  const units=Object.keys(unit).map(k=>({k,ms:unit[k].ms,n:unit[k].n})).sort((a,b)=>b.ms-a.ms);
  const byExc={};cy.forEach(c=>{const k=c.exc||"—";(byExc[k]=byExc[k]||[]).push(c);});
  const comp=hist.map(h=>{const m=/\*\*Compliance: (\d+)%/.exec(h.report||"");return m?+m[1]:null;}).filter(x=>x!=null);
  const nos=hist.reduce((a,h)=>a+((h.report||"").match(/:\*\* NO/g)||[]).length,0);
  const att=Object.keys(attend).filter(k=>inR(k.split("|")[0])&&attend[k].present.length).map(k=>attend[k].present.length);
  const trucks=ls.reduce((a,s)=>a.concat(s.trucks),[]);
  return {start,end,ev,bd,dl,units,cy,byExc,cyAvg:avg(cy.map(c=>cycleCalc(c).total)),ls,lst:loadStats({trucks}),nTrucks:trucks.length,hist,comp:avg(comp),nos,att,foMin:fo.reduce((a,f)=>a+f.min,0)};
}
function weekReport(end){
  const w=weekData(end);
  let md=`# Weekly Summary — ${w.start} to ${w.end}\n\n**Superintendent:** ${SUPER_NAME}  \n**Prepared:** ${stampNow()}\n\n---\n\n`;
  md+=`## Events and downtime\n- Events logged: ${w.ev.length}\n- Breakdown time: ${fmtDur(w.bd)}\n- Delay time: ${fmtDur(w.dl)}\n\n`;
  if(w.units.length)md+=`| Unit | Events | Downtime |\n|---|---|---|\n`+w.units.map(u=>`| ${u.k} | ${u.n} | ${fmtDur(u.ms)} |`).join("\n")+`\n\n`;
  md+=`## Haul cycles\n- Cycles timed: ${w.cy.length}\n- Average cycle: ${w.cyAvg==null?"—":w.cyAvg.toFixed(1)+" min"}\n\n`;
  if(w.cy.length)md+=`| Excavator | Cycles | Avg cycle (min) | Avg trucks needed |\n|---|---|---|---|\n`+Object.keys(w.byExc).sort().map(k=>{const l=w.byExc[k],tr=avg(l.filter(c=>cycleCalc(c).loadT>0).map(c=>cycleCalc(c).trucks));return `| ${k} | ${l.length} | ${avg(l.map(c=>cycleCalc(c).total)).toFixed(1)} | ${tr==null?"—":Math.round(tr)} |`;}).join("\n")+`\n\n`;
  md+=`## Loading studies\n- Studies: ${w.ls.length} (${w.nTrucks} trucks)\n- Average load time: ${w.lst.load==null?"—":Math.round(w.lst.load)+" s"}\n- Average swing cycle: ${w.lst.swing==null?"—":w.lst.swing.toFixed(1)+" s"}\n- Average truck exchange: ${w.lst.exch==null?"—":Math.round(w.lst.exch)+" s"}\n\n`;
  md+=`## Inspections\n- Filed: ${w.hist.length}\n- Average compliance: ${w.comp==null?"—":Math.round(w.comp)+"%"}\n- "No" answers: ${w.nos}\n\n`;
  md+=`## Pre-starts\n- Held: ${w.att.length}\n- Average attendance: ${w.att.length?avg(w.att).toFixed(1):"—"}\n\n`;
  return md+`---\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
}
EYEBROW.week=()=>"Seven days of field records";
RENDER.week=function(){
  const el=$("#view-week"),today=todayStr();weekEnd=weekEnd||today;
  const w=weekData(weekEnd),tile=(l,v,s,c)=>`<div class="tile ${c||""}"><div class="l">${l}</div><div class="v">${v}</div>${s?`<div class="s">${s}</div>`:""}</div>`;
  let h=`<div class="daynav"><button class="icon-btn" id="wk-prev" aria-label="Previous week">${icon("left")}</button><div class="dn-l" style="text-align:center">${weekEnd===today?"Last 7 days":"Week to "+esc(fmtDay(weekEnd,{day:"numeric",month:"short"}))}<small>${esc(fmtDay(w.start,{day:"numeric",month:"short"}))} – ${esc(fmtDay(w.end,{day:"numeric",month:"long",year:"numeric"}))}</small></div><button class="icon-btn" id="wk-next" aria-label="Next week"${weekEnd>=today?" disabled":""}>${icon("right")}</button></div>`;
  h+=`<div class="sect"><h2>Events and downtime</h2></div><div class="tiles three">${tile("Events",w.ev.length)}${tile("Breakdown",fmtDur(w.bd),"",w.bd?"bad":"")}${tile("Delay",fmtDur(w.dl),"",w.dl?"warn":"")}</div>`;
  if(w.units.length){const mx=w.units[0].ms||1;h+=`<div class="card"><div class="flabel">Downtime by unit</div>${w.units.slice(0,8).map(u=>`<div class="rowline"><span class="unit">${esc(u.k)}</span><b>${fmtDur(u.ms)} · ${u.n}</b></div><div class="bar thin" style="margin-bottom:10px"><i class="bad" style="width:${Math.max(2,u.ms/mx*100).toFixed(0)}%"></i></div>`).join("")}${w.units.length>8?`<p class="note">+ ${w.units.length-8} more in the report</p>`:""}</div>`;}
  h+=`<div class="sect"><h2>Cycles and loading</h2></div><div class="tiles three">${tile("Cycles",w.cy.length)}${tile("Avg cycle",w.cyAvg==null?"—":w.cyAvg.toFixed(1),"min")}${tile("Avg load",secFmt(w.lst.load),w.nTrucks+" trucks")}</div>`;
  if(w.cy.length)h+=`<div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Excavator</th><th>Cycles</th><th>Avg min</th><th>Trucks</th></tr></thead><tbody>${Object.keys(w.byExc).sort().map(k=>{const l=w.byExc[k],tr=avg(l.filter(c=>cycleCalc(c).loadT>0).map(c=>cycleCalc(c).trucks));return `<tr><td class="unit">${esc(k)}</td><td>${l.length}</td><td>${avg(l.map(c=>cycleCalc(c).total)).toFixed(1)}</td><td>${tr==null?"—":Math.round(tr)}</td></tr>`;}).join("")}</tbody></table></div></div>`;
  h+=`<div class="sect"><h2>Inspections and crew</h2></div><div class="tiles three">${tile("Inspections",w.hist.length,w.nos+" No answers")}${tile("Compliance",w.comp==null?"—":Math.round(w.comp)+"%","average",w.comp==null?"":w.comp>=90?"good":w.comp>=75?"warn":"bad")}${tile("Pre-starts",w.att.length,w.att.length?"avg "+avg(w.att).toFixed(1)+" present":"held")}</div>`;
  h+=`<div class="actions"><button class="btn" id="wk-share">Send weekly summary to CoWork</button><button class="btn alt" id="wk-copy">Copy weekly summary</button></div><p class="note c">Built from what is logged on this device: events, cycles, loading studies, filed inspections and pre-starts.</p>`;
  el.innerHTML=h;
  $("#wk-prev").onclick=()=>{weekEnd=addDays(weekEnd,-7);RENDER.week();};
  $("#wk-next").onclick=()=>{weekEnd=addDays(weekEnd,7)>today?today:addDays(weekEnd,7);RENDER.week();};
  $("#wk-copy").onclick=()=>copyText(weekReport(weekEnd),"Weekly summary copied");
  $("#wk-share").onclick=()=>shareReport("[Weekly Summary] "+w.start+" to "+w.end,weekReport(weekEnd));
};

/* ---------- called once a second from the app tick ---------- */
function extrasTick(now){
  const s=Math.floor(now/1000);
  if(s%20===0)remindCheck();
  if(s%60===0&&cur.view==="today"&&!$(".sheet.show"))renderView(); // keeps hours-left and rate-needed current
}
