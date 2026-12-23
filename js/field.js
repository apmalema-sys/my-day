"use strict";
/* My Day — field tools: Inspection (Operation + LSR & SOPs), Events log, Cycle time log,
   Shift handover, and app boot. Report text formats are read by the CoWork inbox task. */

/* =====================================================================
   INSPECTION
   ===================================================================== */
function blankInsp(){return {date:todayStr(),shift:currentShift(),weather:"",blockId:"",dumping:"",yn:{},comments:{},hazards:[],counts:{},mgmt:"",lsrNotes:""};}
function inspHasContent(i){return Object.values(i.yn||{}).some(Boolean)||(i.hazards||[]).length>0||Object.values(i.counts||{}).some(v=>v!==""&&v!=null)||!!(i.weather||i.blockId||i.dumping||i.mgmt||i.lsrNotes)||Object.values(i.comments||{}).some(Boolean);}
let insp=load(LS_INSP,null);
if(!insp||(insp.date!==todayStr()&&!inspHasContent(insp)))insp=blankInsp(); // an untouched draft from an earlier day just rolls forward
["yn","comments","counts"].forEach(k=>{if(!insp[k])insp[k]={};});if(!insp.hazards)insp.hazards=[];
function saveInsp(){save(LS_INSP,insp);}
const collapsed=new Set(),noteOpen=new Set();

function stdItems(sec){ // [{k,label}] for the Yes/No/N-A rows of a section, in key order
  const out=[];let idx=0;
  sec.subs.forEach(sub=>{if(sub.type==="hazards"||sub.type==="counts")return;sub.items.forEach(label=>{out.push({k:sec.key+"."+idx,label});idx++;});});
  return out;
}
function secStats(sec){let yes=0,no=0,na=0;const items=stdItems(sec);items.forEach(({k})=>{const v=insp.yn[k];if(v==="yes")yes++;else if(v==="no")no++;else if(v==="na")na++;});return {yes,no,na,ans:yes+no+na,total:items.length};}
function inspProgress(sections){
  const t={yes:0,no:0,na:0,answered:0,total:0};
  sections.forEach(s=>{const x=secStats(s);t.yes+=x.yes;t.no+=x.no;t.na+=x.na;t.answered+=x.ans;t.total+=x.total;});
  t.pct=t.answered>0?Math.round(t.yes/t.answered*100):null;return t;
}
function pctCls(p){return p==null?"mute":p>=90?"good":p>=75?"":p>=50?"warn":"bad";}

function rowHTML(k,label){
  const yn=insp.yn[k],c=insp.comments[k]||"",show=yn==="no"||c||noteOpen.has(k);
  return `<div class="irow${yn==="no"?" is-no":""}" data-row="${k}">
    <div class="irow-l">${esc(label)}</div>
    <div class="yn-row">
      <button type="button" class="yn yes${yn==="yes"?" on":""}" data-yn="yes">Yes</button>
      <button type="button" class="yn no${yn==="no"?" on":""}" data-yn="no">No</button>
      <button type="button" class="yn na${yn==="na"?" on":""}" data-yn="na">N/A</button>
      <button type="button" class="yn yn-note${c?" has":""}" data-note aria-label="Add a comment">${icon("note")}</button>
    </div>
    <input class="inp icomment" type="text" data-ck="${k}" value="${esc(c)}" placeholder="${yn==="no"?"Action required…":"Comment…"}" autocomplete="off"${show?"":" hidden"} />
    ${photoStripHTML("insp:"+k,(insp.photos||{})[k],true,!(yn==="no"||((insp.photos||{})[k]||[]).length))}
  </div>`;
}
function checklistHTML(sections){
  return sections.map(sec=>{
    let idx=0;
    const subs=sec.subs.map(sub=>{
      if(sub.type==="hazards"){
        const hz=(insp.hazards||[]).map((h,i)=>`<div class="hz"><div class="bd"><div class="t">${esc(h.text)}</div><input class="inp icomment" style="margin-top:0" type="text" placeholder="Corrective action…" value="${esc(h.action||"")}" data-ha="${i}" autocomplete="off" /></div><button type="button" class="icon-btn" data-hd="${i}" aria-label="Remove hazard">✕</button></div>`).join("");
        return `<div class="isub"><span>${esc(sub.label)}</span><span>${(insp.hazards||[]).length||""}</span></div>${hz}
          <div class="hz-add"><input class="inp" type="text" placeholder="Describe hazard observed…" data-hz-text autocomplete="off" /><button type="button" class="btn sm" data-hz-add>Add</button></div>`;
      }
      if(sub.type==="counts"){
        return `<div class="isub"><span>${esc(sub.label)}</span></div>`+sub.items.map(ci=>{const v=(insp.counts||{})[ci.key];
          return `<div class="count-row"><span>${esc(ci.label)}</span><div class="stepper"><button type="button" data-step="-1" aria-label="Decrease">−</button><input type="number" min="0" inputmode="numeric" data-count="${ci.key}" value="${esc(v==null?"":v)}" placeholder="0" /><button type="button" data-step="1" aria-label="Increase">+</button></div></div>`;}).join("");
      }
      const start=idx,rows=sub.items.map(item=>rowHTML(sec.key+"."+(idx++),item)).join("");
      return `<div class="isub"><span>${esc(sub.label)}</span><button type="button" data-allyes="${sec.key}:${start}:${sub.items.length}">Mark rest Yes</button></div>${rows}`;
    }).join("");
    const st=secStats(sec);
    return `<details class="isect" data-sec="${sec.key}"${collapsed.has(sec.key)?"":" open"}><summary><h3>${esc(sec.title)}</h3>${st.total?`<span class="chip" data-cnt="${sec.key}"></span>`:""}</summary>${subs}</details>`;
  }).join("");
}
function ringHTML(pct,cls){
  const r=34,c=2*Math.PI*r,col={good:"var(--good-fill)",warn:"var(--warn-fill)",bad:"var(--bad-fill)",mute:"var(--line-2)","":"var(--series)"}[cls];
  return `<svg class="ring" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="9"/><circle cx="42" cy="42" r="${r}" fill="none" stroke="${col}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(c*(pct||0)/100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 42 42)"/><text x="42" y="49" text-anchor="middle">${pct==null?"—":pct+"%"}</text></svg>`;
}
function updateInspMeta(kind){ // refresh counts, progress and summary without rebuilding the checklist
  const sections=kind==="lsr"?LSR_SOP_SECTIONS:INSPECT_SECTIONS,pre=kind==="lsr"?"lsr":"insp",t=inspProgress(sections);
  sections.forEach(sec=>{const st=secStats(sec),el=$(`[data-cnt="${sec.key}"]`);if(el){el.textContent=st.ans+"/"+st.total;el.className="chip "+(st.no?"bad":st.ans===st.total?"good":"");}});
  $("#"+pre+"-prog").innerHTML=`<div class="rowline"><span>${t.answered} of ${t.total} answered${t.no?` · <span class="bad">${t.no} No</span>`:""}</span><span class="${pctCls(t.pct)==="mute"?"muted":pctCls(t.pct)}">${t.pct==null?"Not started":t.pct+"% compliant"}</span></div><div class="bar thin"><i class="${t.no?"warn":"good"}" style="width:${(t.answered/t.total*100).toFixed(0)}%"></i></div>`;
  const bars=sections.map(sec=>{const st=secStats(sec),p=st.ans?Math.round(st.yes/st.ans*100):null;
    return `<div class="sbar"><div class="rowline"><span>${esc(sec.title)}</span><b class="${p==null?"muted":pctCls(p)}">${p==null?"—":p+"%"}</b></div><div class="bar thin"><i class="${pctCls(p)}" style="width:${p||0}%"></i></div></div>`;}).join("");
  const rows=sections.map(sec=>{const st=secStats(sec);return `<tr><td>${esc(sec.title)}</td><td>${st.yes||"—"}</td><td class="${st.no?"bad":""}">${st.no||"—"}</td><td>${st.na||"—"}</td><td>${st.ans||"—"}/${st.total}</td></tr>`;}).join("");
  $("#"+pre+"-summary").innerHTML=`<div class="sect"><h2>${kind==="lsr"?"LSR &amp; SOP summary":"Inspection summary"}</h2></div><div class="card">
    <div class="score">${ringHTML(t.pct,pctCls(t.pct))}<div class="bd"><div class="t">${t.pct==null?"No answers yet":"Compliance"}</div><div class="d">${t.yes} Yes · ${t.no} No · ${t.na} N/A · ${t.total-t.answered} open</div></div></div>
    ${bars}
    <details class="more"><summary>Section table</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Section</th><th>Yes</th><th>No</th><th>N/A</th><th>Done</th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td>Total</td><td>${t.yes||"—"}</td><td class="${t.no?"bad":""}">${t.no||"—"}</td><td>${t.na||"—"}</td><td>${t.answered}/${t.total}</td></tr></tfoot></table></div></details></div>`;
}
function renderChecklist(kind){
  const sections=kind==="lsr"?LSR_SOP_SECTIONS:INSPECT_SECTIONS;
  $(kind==="lsr"?"#lsr-sections":"#insp-sections").innerHTML=checklistHTML(sections);
  updateInspMeta(kind);
}
EYEBROW.inspect=()=>fmtDay(insp.date,{weekday:"short",day:"numeric",month:"short"})+" · "+insp.shift+" shift";
RENDER.inspect=function(){
  const lsr=cur.sub==="lsr";
  $("#insp-seg").innerHTML=segHTML([["ops","Operation","#inspect/ops"],["lsr","LSR &amp; SOPs","#inspect/lsr"]],cur.sub);
  $("#insp-ops").hidden=lsr;$("#insp-lsr").hidden=!lsr;
  $("#insp-banner").innerHTML=insp.date!==todayStr()?`<div class="banner"><div class="bx">This draft was started on ${esc(fmtDay(insp.date))}. Reports will carry that date.</div><button class="btn sm" id="insp-redate">Use today</button></div>`:"";
  const rd=$("#insp-redate");if(rd)rd.onclick=()=>{insp.date=todayStr();saveInsp();renderView();toast("Draft moved to today");};
  $("#insp-shift").innerHTML=segHTML([["Day","☀︎ Day"],["Night","☾ Night"]],insp.shift);
  $("#insp-weather").value=insp.weather||"";$("#insp-blockid").value=insp.blockId||"";$("#insp-dumping").value=insp.dumping||"";
  $("#insp-mgmt").value=insp.mgmt||"";$("#lsr-notes").value=insp.lsrNotes||"";
  const e=getSyncEmail();
  $("#insp-syncnote").innerHTML=(e?"Sends to "+esc(e)+". ":"No sync email set, so reports are copied or shared. ")+'<a href="#more">Change in More</a> · <a href="#history">Filed inspections</a>';
  renderChecklist(lsr?"lsr":"ops");
};
function setYN(row,val,kind){
  const k=row.dataset.row;insp.yn[k]=insp.yn[k]===val?undefined:val;
  const v=insp.yn[k],inp=$(".icomment",row);
  $$(".yn[data-yn]",row).forEach(b=>b.classList.toggle("on",b.dataset.yn===v));
  row.classList.toggle("is-no",v==="no");
  inp.placeholder=v==="no"?"Action required…":"Comment…";
  inp.hidden=!(v==="no"||inp.value||noteOpen.has(k));
  const ps=$(".pstrip",row);if(ps)ps.hidden=!(v==="no"||((insp.photos||{})[k]||[]).length);
  if(v==="no")inp.focus({preventScroll:false});
  vibe(8);saveInsp();updateInspMeta(kind);
}
function bindChecklist(rootId,kind){
  const root=$(rootId);
  root.addEventListener("click",e=>{
    const yn=e.target.closest("[data-yn]");
    if(yn){setYN(yn.closest(".irow"),yn.dataset.yn,kind);return;}
    const nt=e.target.closest("[data-note]");
    if(nt){const row=nt.closest(".irow"),k=row.dataset.row,inp=$(".icomment",row);if(noteOpen.has(k)&&!inp.value&&insp.yn[k]!=="no"){noteOpen.delete(k);inp.hidden=true;}else{noteOpen.add(k);inp.hidden=false;inp.focus();}return;}
    const ay=e.target.closest("[data-allyes]");
    if(ay){e.preventDefault();const [sk,start,n]=ay.dataset.allyes.split(":");let set=0;
      for(let i=+start;i<+start+ +n;i++){const k=sk+"."+i;if(!insp.yn[k]){insp.yn[k]="yes";set++;}}
      if(set){saveInsp();renderChecklist(kind);vibe(8);toast(set+" marked Yes");}else toast("Already answered");return;}
    const sum=e.target.closest(".isect>summary");
    if(sum){const d=sum.parentElement,k=d.dataset.sec;setTimeout(()=>{if(d.open)collapsed.delete(k);else collapsed.add(k);},0);return;}
    const st=e.target.closest("[data-step]");
    if(st){const inp=$("input",st.parentElement),v=Math.max(0,(parseInt(inp.value)||0)+ +st.dataset.step);inp.value=v;insp.counts[inp.dataset.count]=String(v);saveInsp();vibe(6);return;}
    if(e.target.closest("[data-hz-add]")){const inp=$("[data-hz-text]",root),text=(inp?inp.value:"").trim();if(!text){inp.focus();return;}insp.hazards.push({text,action:""});saveInsp();renderChecklist(kind);vibe(8);return;}
    const hd=e.target.closest("[data-hd]");
    if(hd){const i=+hd.dataset.hd,gone=insp.hazards.splice(i,1)[0];saveInsp();renderChecklist(kind);toast("Hazard removed","Undo",()=>{insp.hazards.splice(i,0,gone);saveInsp();renderChecklist(kind);});}
  });
  root.addEventListener("input",e=>{
    const t=e.target;
    if(t.dataset.ha!==undefined){if(insp.hazards[+t.dataset.ha])insp.hazards[+t.dataset.ha].action=t.value;saveInsp();}
    else if(t.dataset.ck!==undefined){insp.comments[t.dataset.ck]=t.value;saveInsp();const nb=$("[data-note]",t.closest(".irow"));if(nb)nb.classList.toggle("has",!!t.value);}
    else if(t.dataset.count!==undefined){insp.counts[t.dataset.count]=t.value;saveInsp();}
  });
  root.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.matches("[data-hz-text]")){e.preventDefault();$("[data-hz-add]",root).click();}});
}
bindChecklist("#insp-sections","ops");bindChecklist("#lsr-sections","lsr");
$("#insp-shift").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;insp.shift=b.dataset.k;saveInsp();renderView();});
[["insp-weather","weather"],["insp-blockid","blockId"],["insp-dumping","dumping"],["insp-mgmt","mgmt"],["lsr-notes","lsrNotes"]].forEach(([id,f])=>$("#"+id).addEventListener("input",e=>{insp[f]=e.target.value;saveInsp();}));

/* ---- reports (format is a contract with the CoWork inbox task) ---- */
function ynLines(sec,sub,idxRef,tot){
  let md="";
  sub.items.forEach(item=>{
    const k=sec.key+"."+idxRef.i,yn=insp.yn[k],comment=(insp.comments[k]||"").trim();
    tot.items++;if(yn==="yes")tot.yes++;else if(yn==="no")tot.no++;else if(yn==="na")tot.na++;
    md+=`**${item}:** ${yn==="yes"?"YES":yn==="no"?"NO":yn==="na"?"N/A":"—"}`+(comment?` — ${comment}`:"")+photoCountNote((insp.photos||{})[k])+`\n`;
    idxRef.i++;
  });
  return md+`\n`;
}
function inspReport(){
  let md=`# Operation Inspection — ${insp.date}\n\n`;
  md+=`**Shift:** ${insp.shift}  \n**Superintendent:** ${SUPER_NAME}  \n`;
  if(insp.weather)md+=`**Weather / visibility:** ${insp.weather}  \n`;
  if(insp.blockId)md+=`**Block ID:** ${insp.blockId}  \n`;
  if(insp.dumping)md+=`**Dumping:** ${insp.dumping}  \n`;
  md+=`**Logged:** ${stampNow()}\n\n---\n\n`;
  const tot={items:0,yes:0,no:0,na:0};
  INSPECT_SECTIONS.forEach(sec=>{
    md+=`## ${sec.title}\n\n`;const idxRef={i:0};
    sec.subs.forEach(sub=>{
      if(sub.type==="hazards"){
        md+=`### Hazard identification\n\n`;
        const hl=insp.hazards||[];
        if(hl.length)hl.forEach(h=>{md+=`- **${h.text}**`+((h.action||"").trim()?` — Action: ${h.action.trim()}`:"")+`\n`;});
        else md+=`_No hazards identified_\n`;
        md+=`\n`;return;
      }
      if(sub.type==="counts"){
        md+=`### Observations\n\n`;
        sub.items.forEach(ci=>{const v=(insp.counts||{})[ci.key];md+=`**${ci.label}:** ${v!==undefined&&v!==""?v:"—"}\n`;});
        md+=`\n`;return;
      }
      md+=`### ${sub.label}\n\n`+ynLines(sec,sub,idxRef,tot);
    });
  });
  const ans=tot.yes+tot.no+tot.na; // N/A counted for this inspection only (LSR answers no longer leak in)
  md+=`---\n\n**Compliance: ${ans>0?Math.round(tot.yes/ans*100)+"%":"—"}** (${tot.yes} YES · ${tot.no} NO)\n\n`;
  if((insp.mgmt||"").trim())md+=`## Notes for management\n${insp.mgmt.trim()}\n\n`;
  md+=`---\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
  return md;
}
function lsrReport(){
  let md=`# LSR & SOP Inspection — ${insp.date}\n\n`;
  md+=`**Shift:** ${insp.shift}  \n**Superintendent:** ${SUPER_NAME}  \n**Logged:** ${stampNow()}\n\n---\n\n`;
  const tot={items:0,yes:0,no:0,na:0};
  LSR_SOP_SECTIONS.forEach(sec=>{
    md+=`## ${sec.title}\n\n`;const idxRef={i:0};
    sec.subs.forEach(sub=>{md+=`### ${sub.label}\n\n`+ynLines(sec,sub,idxRef,tot);});
  });
  const ans=tot.yes+tot.no+tot.na;
  md+=`---\n\n**Compliance: ${ans>0?Math.round(tot.yes/ans*100)+"%":"—"}** (${tot.yes} YES · ${tot.no} NO · ${tot.na} N/A / ${tot.items} checks)\n\n`;
  if((insp.lsrNotes||"").trim())md+=`## Shift notes\n${insp.lsrNotes.trim()}\n\n`;
  md+=`---\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
  return md;
}
$("#insp-copy").addEventListener("click",()=>copyText(inspReport(),"Report copied — paste into CoWork"));
$("#insp-share").addEventListener("click",()=>shareReport("[Pit Inspection] "+insp.date+" — "+insp.shift,inspReport(),true));
$("#lsr-copy").addEventListener("click",()=>copyText(lsrReport(),"LSR report copied"));
$("#lsr-share").addEventListener("click",()=>shareReport("[LSR & SOPs] "+insp.date+" — "+insp.shift,lsrReport()));
$("#insp-finish").addEventListener("click",()=>{
  if(!inspHasContent(insp)){toast("Nothing to file yet");return;}
  const prevInsp=JSON.stringify(insp),prevHist=localStorage.getItem(LS_INSPH);
  const entry={date:insp.date,shift:insp.shift,closedAt:Date.now(),report:inspReport()};
  const allPh=[].concat(...Object.values(insp.photos||{}));if(allPh.length)entry.photos=allPh;
  if(inspProgress(LSR_SOP_SECTIONS).answered||(insp.lsrNotes||"").trim())entry.lsrReport=lsrReport();
  const hist=load(LS_INSPH,[]);hist.unshift(entry);save(LS_INSPH,hist.slice(0,60));
  insp=blankInsp();saveInsp();noteOpen.clear();collapsed.clear();renderView();window.scrollTo(0,0);
  vibe([10,30,10]);
  toast("Inspection filed — new one started","Undo",()=>{insp=JSON.parse(prevInsp);saveInsp();if(prevHist==null)localStorage.removeItem(LS_INSPH);else localStorage.setItem(LS_INSPH,prevHist);renderView();});
});

/* =====================================================================
   FIELD LOG — events + cycles
   ===================================================================== */
let evlog=load(LS_EVLOG,[]),cycles=load(LS_CYC,[]);
function saveEvlog(){save(LS_EVLOG,evlog);updateBadges();}
function saveCycles(){save(LS_CYC,cycles);}
let logDay=todayStr();
function fmtDur(ms){if(ms<0||isNaN(ms))return "—";const h=Math.floor(ms/3600000),m=Math.floor((ms%3600000)/60000);return h>0?`${h}h ${m}m`:`${m}m`;}
function clock(ms){ms=Math.max(0,ms);const s=Math.floor(ms/1000);return pad2(Math.floor(s/3600))+":"+pad2(Math.floor(s%3600/60))+":"+pad2(s%60);}
function isoToHM(iso){const d=new Date(iso);return pad2(d.getHours())+":"+pad2(d.getMinutes());}
function evDur(ev){return (ev.stopIso?new Date(ev.stopIso):new Date())-new Date(ev.startIso);}
function eventsFor(day){return evlog.filter(e=>e.startDate===day||(day===todayStr()&&!e.stopIso));} // anything still running shows on today
function eventCardHTML(ev){
  const run=!ev.stopIso,bd=ev.type==="breakdown";
  return `<div class="ev${run?" running":""}">
    <div class="ev-top"><span class="chip ${bd?"bad":"warn"}">${bd?"Breakdown":"Delay"}</span><span class="unit">${esc(ev.equipment||"—")}</span>${run?'<span class="chip live">Live</span>':`<span class="ev-dur">${fmtDur(evDur(ev))}</span>`}</div>
    ${run?`<div class="ev-clock" data-live="${new Date(ev.startIso).getTime()}">${clock(evDur(ev))}</div>`:""}
    <div class="ev-desc">${esc(ev.description)}</div>
    <div class="ev-meta">${run?"Started "+isoToHM(ev.startIso):isoToHM(ev.startIso)+" → "+isoToHM(ev.stopIso)}${ev.startDate!==todayStr()?" · "+esc(fmtDay(ev.startDate)):""}${ev.notes?` · <i>${esc(ev.notes)}</i>`:""}</div>
    ${(ev.photos||[]).length?photoStripHTML("ev:"+ev.id,ev.photos,false):""}
    <div class="btn-row">${run?`<button class="btn stop" data-ev-stop="${ev.id}">${icon("stop")}Stop timer</button>`:""}<button class="btn alt sm" data-ev-edit="${ev.id}"${run?' style="flex:0 0 auto;min-height:50px"':""}>Edit</button></div>
  </div>`;
}
function evTotalsHTML(list){
  let b=0,d=0;list.forEach(ev=>{if(ev.type==="breakdown")b+=evDur(ev);else d+=evDur(ev);});
  return `<div class="tile"><div class="l">Events</div><div class="v">${list.length}</div></div><div class="tile ${b?"bad":""}"><div class="l">Breakdown</div><div class="v">${fmtDur(b)}</div></div><div class="tile ${d?"warn":""}"><div class="l">Delay</div><div class="v">${fmtDur(d)}</div></div>`;
}
document.addEventListener("click",e=>{ // event cards also appear on Today, so handle them globally
  const s=e.target.closest("[data-ev-stop]");
  if(s){const ev=evlog.find(x=>x.id===Number(s.dataset.evStop));
    if(ev&&!ev.stopIso){ev.stopIso=new Date().toISOString();saveEvlog();renderView();vibe([10,30,10]);toast("Event stopped — "+fmtDur(evDur(ev)),"Undo",()=>{ev.stopIso=null;saveEvlog();renderView();});}return;}
  const ed=e.target.closest("[data-ev-edit]");
  if(ed)openLogSheet(Number(ed.dataset.evEdit));
});

/* ---- event sheet (new + edit) ---- */
let newLogType="breakdown",editEvId=null;
function setLogType(t){newLogType=t;$("#log-type").innerHTML=segHTML([["breakdown","Breakdown"],["delay","Delay"]],t);}
$("#log-type").addEventListener("click",e=>{const b=e.target.closest("button");if(b)setLogType(b.dataset.k);});
function openLogSheet(id){
  const ev=id?evlog.find(x=>x.id===id):null;editEvId=ev?ev.id:null;
  setLogType(ev?ev.type:"breakdown");
  $("#log-sheet-title").textContent=ev?"Edit event":"Log event";
  $("#in-equip").value=ev?ev.equipment||"":"";$("#in-evdesc").value=ev?ev.description||"":"";$("#in-evnotes").value=ev?ev.notes||"":"";
  $("#in-evstart").value=ev?isoToHM(ev.startIso):nowHM();$("#in-evdate").value=ev?ev.startDate:todayStr();
  $("#in-evstop-wrap").hidden=!(ev&&ev.stopIso);$("#in-evstop").value=ev&&ev.stopIso?isoToHM(ev.stopIso):"";
  $("#btn-save-log").textContent=ev?"Save changes":"Start event timer";$("#btn-del-log").hidden=!ev;
  if(!ev)pendingEvPhotos=[];$("#ev-photos").innerHTML=photoStripHTML(ev?"ev:"+ev.id:"ev:new",ev?ev.photos:pendingEvPhotos,true);
  openSheet("sheet-log",ev?null:"in-equip");
}
function hmToIso(date,hm){const [hh,mm]=hm?hm.split(":").map(Number):[new Date().getHours(),new Date().getMinutes()];return new Date(date+"T"+pad2(hh)+":"+pad2(mm)+":00");}
$("#btn-save-log").addEventListener("click",()=>{
  const desc=$("#in-evdesc").value.trim();
  if(!desc){toast("Add a description");$("#in-evdesc").focus();return;}
  const startDate=$("#in-evdate").value||todayStr(),start=hmToIso(startDate,$("#in-evstart").value);
  if(isNaN(start)){toast("Check the start time");return;}
  const fields={type:newLogType,equipment:$("#in-equip").value.trim(),description:desc,startDate,startIso:start.toISOString(),notes:$("#in-evnotes").value.trim()};
  if(editEvId){
    const ev=evlog.find(x=>x.id===editEvId);if(!ev)return;
    Object.assign(ev,fields);
    if(ev.stopIso&&$("#in-evstop").value){let stop=hmToIso(startDate,$("#in-evstop").value);if(stop<start)stop.setDate(stop.getDate()+1);ev.stopIso=stop.toISOString();} // past midnight
    saveEvlog();closeSheets();renderView();toast("Event updated");
  }else{
    if(start>new Date(Date.now()+60000)){toast("Start time is in the future");return;}
    evlog.push(Object.assign({id:Date.now(),stopIso:null,photos:pendingEvPhotos.splice(0)},fields));
    saveEvlog();closeSheets();if(cur.view==="log")logDay=todayStr();renderView();vibe(15);toast("Event started — tap Stop when done");
  }
});
$("#btn-del-log").addEventListener("click",()=>{
  const i=evlog.findIndex(x=>x.id===editEvId);if(i<0)return;
  const gone=evlog.splice(i,1)[0];saveEvlog();closeSheets();renderView();
  toast("Event deleted","Undo",()=>{evlog.splice(i,0,gone);saveEvlog();renderView();});
});
function evlogReport(day){
  day=day||todayStr();const list=evlog.filter(e=>e.startDate===day);
  let md=`# Events Log — ${day}\n\n**Superintendent:** ${SUPER_NAME}  \n**Logged:** ${stampNow()}\n\n---\n\n`;
  if(!list.length){md+=`_No events logged today._\n`;return md;}
  let b=0,d=0;
  list.forEach((ev,i)=>{
    const dur=evDur(ev);if(ev.type==="breakdown")b+=dur;else d+=dur;
    md+=`## ${i+1}. ${ev.description} (${ev.type==="breakdown"?"Breakdown":"Delay"})\n`;
    if(ev.equipment)md+=`**Equipment:** ${ev.equipment}  \n`;
    md+=`**Start:** ${isoToHM(ev.startIso)}  \n`;
    md+=ev.stopIso?`**Stop:** ${isoToHM(ev.stopIso)}  \n**Duration:** ${fmtDur(dur)}\n`:`**Status:** In progress\n`;
    if(ev.notes)md+=`**Notes:** ${ev.notes}\n`;
    if((ev.photos||[]).length)md+=`**Photos:** ${ev.photos.length} on device\n`;
    md+=`\n`;
  });
  md+=`---\n## Summary\n- Total events: ${list.length}\n- Total breakdown time: ${fmtDur(b)}\n- Total delay time: ${fmtDur(d)}\n\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
  return md;
}

/* ---- cycles ---- */
const PHASES=[["spot","Spot"],["load","Load"],["haul","Haul"],["tip","Tip"],["ret","Return"]];
function cyNum(id){const v=parseFloat($("#"+id).value);return isNaN(v)?0:v;}
function cycleCalc(c){
  const total=(c.spot||0)+(c.load||0)+(c.haul||0)+(c.tip||0)+(c.ret||0),loadT=(c.spot||0)+(c.load||0);
  return {total,loadT,trucks:loadT>0?Math.ceil(total/loadT):0}; // trucks needed = ceil(total cycle ÷ loading time)
}
function cycleCardHTML(c){
  const r=cycleCalc(c),parts=PHASES.map(([k,l],i)=>[l,c[k]||0,i]).filter(p=>p[1]>0);
  const route=[c.block?"Block "+esc(c.block):"",c.dump?"Dump "+esc(c.dump):""].filter(Boolean).join(" → ");
  return `<div class="ev"><div class="ev-top"><span class="unit">${[c.exc,c.dt].filter(Boolean).map(esc).join(" → ")||"—"}</span><button class="icon-btn" style="width:32px;height:32px;margin:-6px -8px -6px 0" data-cyc-del="${c.id}" aria-label="Delete cycle">✕</button></div>
    ${route?`<div class="ev-meta" style="margin-top:-2px">${route}</div>`:""}
    <div class="cyc-metrics"><div><b>${r.total.toFixed(1)}</b><span>min cycle</span></div><div><b>${r.loadT>0?r.trucks:"—"}</b><span>trucks</span></div>${c.passes?`<div><b>${c.passes}</b><span>passes</span></div>`:""}${c.dist?`<div><b>${fmtInt(c.dist)}</b><span>m haul</span></div>`:""}${c.wait?`<div><b>${c.wait}</b><span>min held</span></div>`:""}</div>${cycleTargetHTML(c)}
    ${parts.length?`<div class="split">${parts.map(p=>`<i class="p${p[2]}" style="flex:${p[1]}"></i>`).join("")}</div><div class="split-key">${parts.map(p=>`<span><i class="p${p[2]}"></i>${p[0]} ${+p[1].toFixed(2)}</span>`).join("")}</div>`:""}
  </div>`;
}
function cycleReport(day){
  day=day||todayStr();const list=cycles.filter(c=>c.date===day);
  let md=`# Cycle Time Log — ${day}\n\n**Superintendent:** ${SUPER_NAME}  \n**Logged:** ${stampNow()}\n\n---\n\n`;
  if(!list.length){md+=`_No cycles logged today._\n`;return md;}
  let sumTotal=0,sumTrucks=0,nT=0;
  list.forEach((c,i)=>{
    const r=cycleCalc(c);sumTotal+=r.total;if(r.loadT>0){sumTrucks+=r.trucks;nT++;}
    md+=`## ${i+1}. ${c.exc||"—"}${c.dt?" → "+c.dt:""}\n`;
    md+=`**Block:** ${c.block||"—"}  **Dump:** ${c.dump||"—"}${c.dist?`  **Haul:** ${c.dist} m`:""}${c.passes?`  **Passes:** ${c.passes}`:""}\n`;
    md+=`**Cycle components (min):** Spot ${c.spot||0} · Load ${c.load||0} · Haul ${c.haul||0} · Tip ${c.tip||0} · Return ${c.ret||0}\n`;
    if(c.wait)md+=`**Held (queue / delay, excluded from cycle):** ${c.wait} min\n`;
    md+=cycleTargetMD(c);
    md+=`**Total cycle:** ${r.total.toFixed(1)} min  ·  **Loading time:** ${r.loadT.toFixed(1)} min  ·  **Trucks needed:** ${r.loadT>0?r.trucks:"—"}\n\n`;
  });
  md+=`---\n## Summary\n- Cycles logged: ${list.length}\n- Average cycle time: ${(sumTotal/list.length).toFixed(1)} min\n- Average trucks needed: ${nT?Math.round(sumTrucks/nT):"—"}\n\n_Trucks needed = ceil(total cycle ÷ loading time), loading time = spot + load._\n\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
  return md;
}

const CY_FIELDS=["cy-exc","cy-dt","cy-block","cy-dump","cy-dist","cy-passes","cy-spot","cy-load","cy-haul","cy-tip","cy-ret"];
function openCycleSheet(){updateCyclePreview();openSheet("sheet-cyc");}
function updateCyclePreview(){
  const r=cycleCalc({spot:cyNum("cy-spot"),load:cyNum("cy-load"),haul:cyNum("cy-haul"),tip:cyNum("cy-tip"),ret:cyNum("cy-ret")});
  $("#cy-preview").textContent=r.total>0?`Total cycle: ${r.total.toFixed(1)} min · Trucks needed: ${r.loadT>0?r.trucks:"—"}`:"Total cycle: — · Trucks needed: —";
}
PHASES.forEach(p=>$("#cy-"+p[0]).addEventListener("input",updateCyclePreview));
$("#cy-save").addEventListener("click",()=>{
  const c={id:Date.now(),date:todayStr(),exc:$("#cy-exc").value.trim(),dt:$("#cy-dt").value.trim(),block:$("#cy-block").value.trim(),dump:$("#cy-dump").value.trim(),
    dist:cyNum("cy-dist"),passes:cyNum("cy-passes"),spot:cyNum("cy-spot"),load:cyNum("cy-load"),haul:cyNum("cy-haul"),tip:cyNum("cy-tip"),ret:cyNum("cy-ret")};
  if(cycleCalc(c).total<=0){toast("Enter at least one cycle time");return;}
  cycles.push(c);saveCycles();
  ["cy-dt","cy-dist","cy-passes","cy-spot","cy-load","cy-haul","cy-tip","cy-ret"].forEach(id=>{$("#"+id).value="";}); // keep excavator, block and dump for the next truck
  closeSheets();logDay=todayStr();renderView();vibe(15);toast("Cycle logged");
});

/* ---- log view ---- */
EYEBROW.log=()=>cur.sub==="cycles"?"Cycle times · trucks needed":cur.sub==="loading"?"Excavator loading studies":"Breakdowns & delays";
RENDER.log=function(){
  const isCyc=cur.sub==="cycles",isLd=cur.sub==="loading",today=todayStr();
  $("#log-seg").innerHTML=segHTML([["events","Events","#log/events"],["cycles","Cycles","#log/cycles"],["loading","Loading","#log/loading"]],cur.sub);
  $("#log-daynav").innerHTML=`<button class="icon-btn" id="dn-prev" aria-label="Previous day">${icon("left")}</button><div class="dn-l" style="text-align:center">${logDay===today?"Today":logDay===addDays(today,-1)?"Yesterday":esc(fmtDay(logDay,{weekday:"long"}))}<small>${esc(fmtDay(logDay,{day:"numeric",month:"long",year:"numeric"}))}</small></div><button class="icon-btn" id="dn-next" aria-label="Next day"${logDay>=today?" disabled":""}>${icon("right")}</button>`;
  $("#dn-prev").onclick=()=>{logDay=addDays(logDay,-1);RENDER.log();};
  $("#dn-next").onclick=()=>{if(logDay<today){logDay=addDays(logDay,1);RENDER.log();}};
  const el=$("#log-content"),fab=$("#fab");
  let h="";
  if(isLd){
    const list=loadStudies.filter(x=>x.date===logDay),all=list.reduce((a,x)=>a.concat(x.trucks),[]);
    const st=loadStats({trucks:all});
    h+=`<div class="tiles three"><div class="tile"><div class="l">Trucks</div><div class="v">${all.length}</div></div><div class="tile"><div class="l">Avg load</div><div class="v">${secFmt(st.load)}</div></div><div class="tile"><div class="l">Exchange</div><div class="v">${secFmt(st.exch)}</div></div></div>`;
    if(ld&&logDay===today)h+=`<a class="card" href="#timer/load" style="display:block"><div class="rowline"><span><b>Study in progress</b> — ${ld.trucks.length} truck${ld.trucks.length===1?"":"s"} timed</span><b style="color:var(--accent)">Resume</b></div></a>`;
    h+=list.length?list.slice().reverse().map(loadStudyCardHTML).join(""):emptyHTML("cycle","No loading studies",logDay===today?"Tap <b style=\"display:inline\">Time loading</b> and stand where you can see the bucket.":"Nothing was logged on this day.");
    h+=truckMatchHTML(logDay);
  }else if(isCyc){
    const list=cycles.filter(c=>c.date===logDay);
    if(sw&&logDay===today)h+=`<a class="card" href="#timer/haul" style="display:block"><div class="rowline"><span><b>Cycle in progress</b> — ${PHASES[sw.phase][1]}</span><b style="color:var(--accent)">Resume</b></div></a>`;
    let sumT=0,sumK=0,nK=0;list.forEach(c=>{const r=cycleCalc(c);sumT+=r.total;if(r.loadT>0){sumK+=r.trucks;nK++;}});
    h+=`<div class="tiles three"><div class="tile"><div class="l">Cycles</div><div class="v">${list.length}</div></div><div class="tile"><div class="l">Avg min</div><div class="v">${list.length?(sumT/list.length).toFixed(1):"—"}</div></div><div class="tile"><div class="l">Avg trucks</div><div class="v">${nK?Math.round(sumK/nK):"—"}</div></div></div>`;
    h+=list.length?list.slice().reverse().map(cycleCardHTML).join(""):emptyHTML("cycle","No cycles logged",logDay===today?"Tap <b style=\"display:inline\">Time a cycle</b> and follow a truck round.":"Nothing was logged on this day.");
    if(list.length)h+=`<p class="note c">Trucks needed = total cycle ÷ loading time (spot + load), rounded up.</p>`;
    h+=cycleTrendHTML();
  }else{
    const list=eventsFor(logDay);
    h+=`<div class="tiles three" id="ev-totals">${evTotalsHTML(list)}</div>`;
    h+=list.length?list.slice().sort((a,b)=>(!a.stopIso)===(!b.stopIso)?new Date(b.startIso)-new Date(a.startIso):a.stopIso?1:-1).map(eventCardHTML).join(""):emptyHTML("bolt","No events logged",logDay===today?"Log a breakdown or delay and the timer starts.":"Nothing was logged on this day.");
  }
  h+=`<div class="actions"><button class="btn" id="log-share">${isLd?"Send loading study to CoWork":isCyc?"Send cycle log to CoWork":"Send report to CoWork"}</button><button class="btn alt" id="log-copy">${isLd?"Copy loading study":isCyc?"Copy cycle log":"Copy report"}</button>${isCyc?`<button class="btn ghost" id="log-manual">Enter a cycle by hand</button>`:""}</div>`;
  el.innerHTML=h;
  fab.hidden=false;fab.innerHTML=icon(isLd||isCyc?"timer":"plus")+(isLd?"Time loading":isCyc?"Time a cycle":"Log event");
  fab.onclick=()=>{if(isLd)go("timer/load");else if(isCyc)go("timer/haul");else openLogSheet();};
  const rep=()=>isLd?loadReport(logDay):isCyc?cycleReport(logDay):evlogReport(logDay);
  $("#log-copy").onclick=()=>copyText(rep(),isLd?"Loading study copied":isCyc?"Cycle log copied":"Report copied");
  $("#log-share").onclick=()=>shareReport((isLd?"[Loading Study] ":isCyc?"[Cycle Log] ":"[Events Log] ")+logDay,rep());
  const mb=$("#log-manual");if(mb)mb.onclick=openCycleSheet;
  $$("[data-ld-del]",el).forEach(b=>b.addEventListener("click",()=>{
    const i=loadStudies.findIndex(x=>x.id===Number(b.dataset.ldDel));if(i<0)return;
    const gone=loadStudies.splice(i,1)[0];saveLoadStudies();RENDER.log();vibe(10);
    toast("Loading study removed","Undo",()=>{loadStudies.splice(i,0,gone);saveLoadStudies();renderView();});
  }));
  $$("[data-cyc-del]",el).forEach(b=>b.addEventListener("click",()=>{
    const i=cycles.findIndex(x=>x.id===Number(b.dataset.cycDel));if(i<0)return;
    const gone=cycles.splice(i,1)[0];saveCycles();RENDER.log();vibe(10);
    toast("Cycle removed","Undo",()=>{cycles.splice(i,0,gone);saveCycles();renderView();});
  }));
};

/* =====================================================================
   SHIFT HANDOVER
   ===================================================================== */
const HO_FIELDS=["prod","equip","issues","actions","plan"];
function blankHo(shift){return {date:todayStr(),shift:shift||currentShift(),prod:"",equip:"",issues:"",actions:"",plan:""};}
let ho=load(LS_HO,null);
if(!ho||ho.date!==todayStr())ho=blankHo(ho&&ho.shift);
function saveHo(){ho.date=todayStr();save(LS_HO,ho);}
EYEBROW.handover=()=>ho.shift+" shift · "+fmtDay(todayStr(),{weekday:"short",day:"numeric",month:"short"});
RENDER.handover=function(){
  $("#ho-shift").innerHTML=segHTML([["Day","☀︎ Day"],["Night","☾ Night"]],ho.shift);
  HO_FIELDS.forEach(f=>{$("#ho-"+f).value=ho[f]||"";});
};
$("#ho-shift").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;ho.shift=b.dataset.k;saveHo();renderView();});
HO_FIELDS.forEach(f=>$("#ho-"+f).addEventListener("input",e=>{ho[f]=e.target.value;saveHo();}));
function hoAppend(field,lines,what){
  if(!lines.length){toast("Nothing to pull — "+what);return;}
  const el=$("#ho-"+field),have=el.value,add=lines.filter(l=>!have.includes(l));
  if(!add.length){toast("Already in the handover");return;}
  el.value=(have.trim()?have.trim()+"\n":"")+add.join("\n");ho[field]=el.value;saveHo();vibe(10);
  toast("Pulled "+add.length+" line"+(add.length===1?"":"s"));
}
const HO_PULL={
  prod(){
    const s=prodSnapshot(),lines=[];
    if(s){
      lines.push(`MTD ${fmtInt(s.mtd)} BCM of ${fmtInt(s.monthlyTarget)} plan (${signed(s.mtd-s.targetToDate,fmtInt)} BCM vs plan to date)`);
      if(s.last)lines.push(`${s.last.label}: ${fmtInt(s.last.actual)} BCM vs ${fmtInt(s.last.target)} target (${signed((s.last.actual/s.last.target-1)*100,v=>v.toFixed(1))}%)`);
      if(s.daysRemain!=null&&s.needFull)lines.push(`${s.daysRemain} days remain — need ${fmtInt(s.needFull)} BCM per full day`);
    }
    const r=DATA.planning&&DATA.planning.rates;if(r)lines.push(`Week to date: ${fmtInt(r.wtdActual)} t of ${fmtInt(r.wtdPlan)} t plan (${r.pct}%)`);
    hoAppend("prod",lines,"no dashboard data yet");
  },
  fleet(){
    const eq=(DATA.insights&&DATA.insights.equipment)||[];
    hoAppend("equip",eq.filter(e=>["down","partial"].includes((e.status||"").toLowerCase())).map(e=>`${e.unit}${e.type?" ("+e.type+")":""} — ${e.status}${e.bd_hrs?", "+e.bd_hrs+"h":""}${e.note?": "+e.note:""}`),"no units down in today's report");
  },
  events(){
    hoAppend("equip",eventsFor(todayStr()).map(ev=>`${ev.equipment||"—"} — ${ev.type==="breakdown"?"Breakdown":"Delay"} ${isoToHM(ev.startIso)}${ev.stopIso?"–"+isoToHM(ev.stopIso)+" ("+fmtDur(evDur(ev))+")":" (ongoing)"}: ${ev.description}`),"no events logged today");
  },
  hazards(){
    const lines=(insp.hazards||[]).map(h=>`Hazard: ${h.text}${(h.action||"").trim()?" — Action: "+h.action.trim():""}`);
    [...INSPECT_SECTIONS,...LSR_SOP_SECTIONS].forEach(sec=>stdItems(sec).forEach(({k,label})=>{if(insp.yn[k]==="no")lines.push(`NO — ${label}${(insp.comments[k]||"").trim()?": "+insp.comments[k].trim():""}`);}));
    hoAppend("issues",lines,"no hazards or No answers in the inspection");
  },
  actions(){hoAppend("actions",dueActions().map(a=>`${a.name}${a.owner?" — "+a.owner:""}${(a.deadline||a.do)?" — due "+fmtDay(a.deadline||a.do,{day:"numeric",month:"short"}):""}`),"no actions due or overdue");},
  plan(){
    const nd=(DATA.planning&&DATA.planning.nextDays)||[],t=todayStr(),d=nd.find(x=>x.date>t)||nd.find(x=>x.date===t);
    hoAppend("plan",d?[`${fmtDay(d.date)} plan ${fmtInt(d.planT)} t`,...Object.entries(d.ex||{}).map(([u,v])=>`${u}: ${v.blocks}`)]:[],"no dig plan in the weekly data");
  }
};
$("#view-handover").addEventListener("click",e=>{const b=e.target.closest("[data-pull]");if(b&&HO_PULL[b.dataset.pull])HO_PULL[b.dataset.pull]();});
function handoverReport(){
  let md=`# Shift Handover — ${todayStr()} (${ho.shift} shift)\n\n**Superintendent:** ${SUPER_NAME}  \n**Prepared:** ${stampNow()}\n\n---\n\n`;
  const sec=(t,v)=>{md+=`## ${t}\n${v&&v.trim()?v.trim():"_—_"}\n\n`;};
  sec("Production summary",ho.prod);sec("Equipment down / at risk",ho.equip);sec("Safety / issues this shift",ho.issues);sec("Carry-over actions",ho.actions);sec("Plan for next shift",ho.plan);
  md+=attendanceMD(todayStr(),ho.shift);
  md+=`---\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
  return md;
}
$("#ho-copy").addEventListener("click",()=>{remindDone("ho");copyText(handoverReport(),"Handover copied");});
$("#ho-share").addEventListener("click",()=>{remindDone("ho");shareReport("[Shift Handover] "+todayStr()+" "+ho.shift,handoverReport());});
$("#ho-clear").addEventListener("click",()=>{
  if(!HO_FIELDS.some(f=>(ho[f]||"").trim())){toast("Handover is already empty");return;}
  const prev=JSON.stringify(ho);ho=blankHo(ho.shift);saveHo();renderView();
  toast("Handover cleared","Undo",()=>{ho=JSON.parse(prev);saveHo();renderView();});
});

/* =====================================================================
   BOOT
   ===================================================================== */
function tick(){
  const now=Date.now();
  $$("[data-live]").forEach(el=>{el.textContent=clock(now-Number(el.dataset.live));});
  timerTick(now);extrasTick(now);
  if(Math.floor(now/1000)%30===0){const t=$("#ev-totals");if(t&&cur.view==="log"&&cur.sub==="events")t.innerHTML=evTotalsHTML(eventsFor(logDay));}
}
applyTheme();loadCachedFeeds();buildTabbar();fillUnitLists();updateSyncChip();
if(!ROUTES[location.hash.replace(/^#\/?/,"").split("/")[0]])history.replaceState(null,"","#today");
route();updateBadges();
setInterval(tick,1000);
refreshFeeds();
document.addEventListener("visibilitychange",()=>{
  if(document.hidden)return;
  if(insp.date!==todayStr()&&!inspHasContent(insp)){insp=blankInsp();saveInsp();}
  if(ho.date!==todayStr()){ho=blankHo(ho.shift);save(LS_HO,ho);}
  if(["today","log","dash"].includes(cur.view))renderView();
  refreshFeeds();
});
if("serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost"))navigator.serviceWorker.register("sw.js").catch(()=>{});
setTimeout(()=>{gcPhotos().catch(()=>{});remindCheck();},3000);
