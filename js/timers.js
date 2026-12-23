"use strict";
/* My Day — timers: full-screen haul-cycle stopwatch, excavator loading study, and focus timer.
   All running state is stored as timestamps so a timer survives the phone locking or the app closing. */

const LS_STUDYCFG="myday.studycfg.v1",LS_LOADRUN="myday.loadrun.v1",LS_LOADS="myday.loadstudy.v1";
const LS_FOCUS="myday.focus.v1",LS_FOCUSRUN="myday.focusrun.v1";

function mmss(ms){ms=Math.max(0,ms);const s=Math.floor(ms/1000);return pad2(Math.floor(s/60))+":"+pad2(s%60);}
function mmssT(ms){return mmss(ms)+"."+Math.floor(Math.max(0,ms)%1000/100);}
function secFmt(s){return s==null||isNaN(s)?"—":s>=60?Math.floor(s/60)+":"+pad2(Math.round(s%60)):(+s.toFixed(1))+"s";}
function avg(a){const v=a.filter(x=>x!=null&&!isNaN(x));return v.length?v.reduce((x,y)=>x+y,0)/v.length:null;}

/* ---------- keep the screen awake while timing ---------- */
let wakeLock=null;
async function wakeOn(){try{if("wakeLock" in navigator&&!wakeLock){wakeLock=await navigator.wakeLock.request("screen");wakeLock.addEventListener("release",()=>{wakeLock=null;});}}catch(e){}}
function wakeOff(){try{if(wakeLock)wakeLock.release();}catch(e){}wakeLock=null;}

/* ---------- shared study setup (remembered between cycles) ---------- */
let studyCfg=load(LS_STUDYCFG,{exc:"",dt:"",block:"",dump:"",dist:"",payload:""});
function cfgFieldsHTML(fields){
  const F={exc:["Excavator","EX-263","dl-ex","text"],dt:["Truck","DT-128","dl-dt","text"],block:["Block","840-509","","text"],dump:["Dump","RL-120","","text"],dist:["Haul distance (m)","1800","","number"],payload:["Truck payload (t)","e.g. 55","","number"]};
  let h="";
  for(let i=0;i<fields.length;i+=2){
    h+=`<div class="row2">`+fields.slice(i,i+2).map(k=>`<div class="field"><label for="cfg-${k}">${F[k][0]}</label><input id="cfg-${k}" data-cfg="${k}" type="${F[k][3]}" ${F[k][3]==="number"?'inputmode="decimal"':'autocapitalize="characters"'} ${F[k][2]?`list="${F[k][2]}"`:""} placeholder="${F[k][1]}" value="${esc(studyCfg[k]||"")}" autocomplete="off" /></div>`).join("")+`</div>`;
  }
  return h;
}
document.addEventListener("input",e=>{const k=e.target.dataset&&e.target.dataset.cfg;if(k){studyCfg[k]=e.target.value.trim();save(LS_STUDYCFG,studyCfg);}});

/* =====================================================================
   HAUL CYCLE STOPWATCH — follow one truck: Spot → Load → Haul → Tip → Return
   ===================================================================== */
let sw=load(LS_SW,null); // {t0, phase, laps:[min], phHold, hold, holdAt, passes, startedAt}
if(sw&&!sw.startedAt)sw=Object.assign({startedAt:sw.t0,phHold:0,hold:0,holdAt:null,passes:0},sw); // stopwatch started in the previous version
function saveSw(){if(sw)save(LS_SW,sw);else localStorage.removeItem(LS_SW);}
function swPhaseMs(now){return now-sw.t0-(sw.phHold||0)-(sw.holdAt?now-sw.holdAt:0);}
function swHoldMs(now){return (sw.hold||0)+(sw.phHold||0)+(sw.holdAt?now-sw.holdAt:0);}
function swEndHold(now){if(sw.holdAt){sw.phHold=(sw.phHold||0)+(now-sw.holdAt);sw.holdAt=null;}}
function swStart(){sw={t0:Date.now(),startedAt:Date.now(),phase:0,laps:[],phHold:0,hold:0,holdAt:null,passes:0};saveSw();vibe(15);}
function swNext(startNext){
  const now=Date.now();swEndHold(now);
  sw.laps.push(Math.round(swPhaseMs(now)/600)/100);
  sw.hold=(sw.hold||0)+(sw.phHold||0);sw.phHold=0;sw.phase++;sw.t0=now;
  if(sw.phase<PHASES.length){saveSw();vibe(12);return;}
  const c={id:now,date:todayStr(),exc:studyCfg.exc||"",dt:studyCfg.dt||"",block:studyCfg.block||"",dump:studyCfg.dump||"",dist:parseFloat(studyCfg.dist)||0,passes:sw.passes||0,timed:true};
  PHASES.forEach((p,i)=>{c[p[0]]=sw.laps[i]||0;});
  const w=Math.round(sw.hold/600)/100;if(w>0)c.wait=w;
  cycles.push(c);saveCycles();
  const r=cycleCalc(c);
  sw=null;if(startNext)swStart();else saveSw();
  vibe([10,30,10]);toast(`Cycle saved — ${r.total.toFixed(1)} min${r.loadT>0?", "+r.trucks+" trucks needed":""}`);
}
function haulTimerHTML(){
  const now=Date.now(),today=cycles.filter(c=>c.date===todayStr());
  const steps=`<div class="sw-steps">${PHASES.map((p,j)=>`<span class="${sw&&j<sw.phase?"done":sw&&j===sw.phase?"cur":""}">${p[1]}${sw&&j<sw.phase?"<br><b>"+sw.laps[j]+"</b>":""}</span>`).join("")}</div>`;
  let h=`<details class="card mtg" ${sw?"":"open"}><summary><span>${esc([studyCfg.exc,studyCfg.dt].filter(Boolean).join(" → ")||"Set up the study")}</span><span class="muted" style="font-size:.78rem;font-weight:600">${esc([studyCfg.block&&"Block "+studyCfg.block,studyCfg.dump&&"Dump "+studyCfg.dump].filter(Boolean).join(" · ")||"Details")}</span></summary><div style="margin-top:14px">${cfgFieldsHTML(["exc","dt","block","dump","dist"])}</div></details>`;
  if(!sw){
    h+=`<div class="tm"><div class="sw-phase">Ready</div><div class="tm-clock" id="tm-clock">00:00.0</div>${steps}</div>
      <button class="bigbtn" id="tm-start">Start<small>tap as the truck arrives to spot</small></button>`;
  }else{
    const last=sw.phase===PHASES.length-1,holding=!!sw.holdAt;
    h+=`<div class="tm${holding?" holding":""}"><div class="sw-phase">${holding?"On hold · ":"Timing · "}${PHASES[sw.phase][1]}</div><div class="tm-clock" id="tm-clock">${mmssT(swPhaseMs(now))}</div>${steps}
      <div class="rowline" style="justify-content:center;gap:18px;margin-top:10px"><span>Cycle <b id="tm-total">${mmss(now-sw.startedAt-swHoldMs(now))}</b></span><span>Hold <b id="tm-hold">${mmss(swHoldMs(now))}</b></span>${sw.passes?`<span>Buckets <b>${sw.passes}</b></span>`:""}${cycleTarget(studyCfg)!=null?`<span>Target <b>${cycleTarget(studyCfg)} min</b></span>`:""}</div></div>
      ${last?`<button class="bigbtn" id="tm-next" data-again="1">Truck back — save &amp; time next<small>ends Return, starts the next Spot</small></button><button class="btn alt" id="tm-finish" style="margin-bottom:10px">Finish &amp; save this cycle</button>`
        :`<button class="bigbtn" id="tm-next">${["Truck spotted","Loaded — hauling","At dump — tipping","Tipped — returning"][sw.phase]}<small>ends ${PHASES[sw.phase][1]}, starts ${PHASES[sw.phase+1][1]}</small></button>`}
      <div class="btn-row">${sw.phase===1?`<button class="btn alt" id="tm-bucket">＋ Bucket${sw.passes?" ("+sw.passes+")":""}</button>`:""}<button class="btn ${holding?"stop":"alt"}" id="tm-hold-btn">${holding?"Resume":"Hold · queue / delay"}</button></div>
      <button class="linkbtn" id="tm-reset" style="display:block;margin:10px auto 0">Discard this cycle</button>`;
  }
  if(today.length){
    let sT=0,sK=0,nK=0;today.forEach(c=>{const r=cycleCalc(c);sT+=r.total;if(r.loadT>0){sK+=r.trucks;nK++;}});
    h+=`<div class="sect"><h2>Today</h2><a href="#log/cycles">Cycle log</a></div><div class="tiles three"><div class="tile"><div class="l">Cycles</div><div class="v">${today.length}</div></div><div class="tile"><div class="l">Avg min</div><div class="v">${(sT/today.length).toFixed(1)}</div></div><div class="tile"><div class="l">Avg trucks</div><div class="v">${nK?Math.round(sK/nK):"—"}</div></div></div>`;
  }
  h+=`<p class="note c">Hold pauses the clock for queuing or a delay; held time is recorded separately and left out of the cycle. <a href="#" id="tm-manual">Enter a cycle by hand</a></p>`;
  return h;
}
function bindHaulTimer(el){
  const on=(id,fn)=>{const b=$("#"+id,el);if(b)b.onclick=fn;};
  on("tm-start",()=>{swStart();renderView();});
  on("tm-next",e=>{swNext(!!e.currentTarget.dataset.again);renderView();});
  on("tm-finish",()=>{swNext(false);renderView();});
  on("tm-bucket",()=>{sw.passes=(sw.passes||0)+1;saveSw();vibe(8);renderView();});
  on("tm-hold-btn",()=>{const now=Date.now();if(sw.holdAt)swEndHold(now);else sw.holdAt=now;saveSw();vibe(10);renderView();});
  on("tm-reset",()=>{const prev=JSON.stringify(sw);sw=null;saveSw();renderView();toast("Cycle discarded","Undo",()=>{sw=JSON.parse(prev);saveSw();renderView();});});
  on("tm-manual",e=>{e.preventDefault();openCycleSheet();});
}

/* =====================================================================
   LOADING STUDY — stand at the face: truck spotted → each bucket → truck away
   ===================================================================== */
let ld=load(LS_LOADRUN,null); // {id, start, trucks:[{load,passes,swing,first,exch}], cur:{arr,passes:[ts],exch}, lastAway}
let loadStudies=load(LS_LOADS,[]);
function saveLd(){if(ld)save(LS_LOADRUN,ld);else localStorage.removeItem(LS_LOADRUN);}
function saveLoadStudies(){save(LS_LOADS,loadStudies);}
function r1(x){return Math.round(x*10)/10;}
function loadStats(s){ // s.trucks times are in seconds
  const t=s.trucks||[],sumLoad=t.reduce((a,x)=>a+(x.load||0),0),sumEx=t.reduce((a,x)=>a+(x.exch||0),0);
  const span=s.end&&s.start?(s.end-s.start)/3600000:0,perHr=span>0?t.length/span:null,pay=parseFloat(s.payload)||0;
  return {n:t.length,load:avg(t.map(x=>x.load)),passes:avg(t.map(x=>x.passes)),swing:avg(t.map(x=>x.swing)),first:avg(t.map(x=>x.first)),exch:avg(t.map(x=>x.exch)),
    hang:sumLoad+sumEx>0?sumEx/(sumLoad+sumEx)*100:null,perHr,tph:perHr&&pay?perHr*pay:null};
}
function ldSpotted(){
  const now=Date.now();
  if(!ld)ld={id:now,start:now,trucks:[],cur:null,lastAway:null};
  ld.cur={arr:now,passes:[],exch:ld.lastAway?r1((now-ld.lastAway)/1000):null};saveLd();vibe(15);
}
function ldBucket(){ld.cur.passes.push(Date.now());saveLd();vibe(8);}
function ldAway(){
  const now=Date.now(),c=ld.cur,p=c.passes;
  ld.trucks.push({load:r1((now-c.arr)/1000),passes:p.length,swing:p.length>1?r1((p[p.length-1]-p[0])/1000/(p.length-1)):null,first:p.length?r1((p[0]-c.arr)/1000):null,exch:c.exch});
  ld.cur=null;ld.lastAway=now;saveLd();vibe([10,30,10]);
}
function ldEnd(){
  if(ld.cur&&ld.cur.passes.length)ldAway();
  if(!ld.trucks.length){ld=null;saveLd();toast("Study discarded — no trucks timed");return;}
  loadStudies.push({id:ld.id,date:todayStr(),exc:studyCfg.exc||"",block:studyCfg.block||"",payload:studyCfg.payload||"",start:ld.start,end:ld.lastAway||Date.now(),trucks:ld.trucks});
  saveLoadStudies();const n=ld.trucks.length;ld=null;saveLd();toast("Loading study saved — "+n+" truck"+(n===1?"":"s"));
}
function loadTimerHTML(){
  const now=Date.now();
  let h=`<details class="card mtg" ${ld?"":"open"}><summary><span>${esc(studyCfg.exc||"Set up the study")}</span><span class="muted" style="font-size:.78rem;font-weight:600">${esc([studyCfg.block&&"Block "+studyCfg.block,studyCfg.payload&&studyCfg.payload+" t trucks"].filter(Boolean).join(" · ")||"Details")}</span></summary><div style="margin-top:14px">${cfgFieldsHTML(["exc","block","payload"])}</div></details>`;
  if(!ld){
    h+=`<div class="tm"><div class="sw-phase">Ready</div><div class="tm-clock" id="tm-clock">00:00.0</div><p class="note" style="margin:0">Stand where you can see the bucket. Tap once per truck spotted, once per bucket dumped, once as the truck pulls away.</p></div>
      <button class="bigbtn" id="ld-spot">Truck spotted<small>starts the study</small></button>`;
  }else if(ld.cur){
    const n=ld.cur.passes.length;
    h+=`<div class="tm"><div class="sw-phase">Loading · truck ${ld.trucks.length+1}</div><div class="tm-clock" id="tm-clock" data-from="${ld.cur.arr}">${mmssT(now-ld.cur.arr)}</div>
      <div class="rowline" style="justify-content:center;gap:18px"><span>Buckets <b>${n}</b></span>${n>1?`<span>Swing <b>${secFmt((ld.cur.passes[n-1]-ld.cur.passes[0])/1000/(n-1))}</b></span>`:""}${ld.cur.exch!=null?`<span>Exchange <b>${secFmt(ld.cur.exch)}</b></span>`:""}</div></div>
      <button class="bigbtn" id="ld-bucket">Bucket ${n+1}<small>tap as each bucket dumps</small></button>
      <button class="btn stop" id="ld-away" style="min-height:64px;margin-bottom:10px">Truck away</button>`;
  }else{
    h+=`<div class="tm holding"><div class="sw-phase">Waiting for the next truck</div><div class="tm-clock" id="tm-clock" data-from="${ld.lastAway||ld.start}">${mmssT(now-(ld.lastAway||ld.start))}</div><div class="rowline" style="justify-content:center">Exchange time is running</div></div>
      <button class="bigbtn" id="ld-spot">Truck spotted<small>truck ${ld.trucks.length+1} in position</small></button>`;
  }
  if(ld){
    const st=loadStats({trucks:ld.trucks,start:ld.start,end:ld.lastAway,payload:studyCfg.payload});
    h+=`<div class="btn-row"><button class="btn alt" id="ld-undo">Undo last tap</button><button class="btn alt" id="ld-end">End &amp; save study</button></div>`;
    if(st.n)h+=`<div class="sect"><h2>This study</h2><span class="meta">${st.n} truck${st.n===1?"":"s"}</span></div><div class="tiles three"><div class="tile"><div class="l">Avg load</div><div class="v">${secFmt(st.load)}</div></div><div class="tile"><div class="l">Avg swing</div><div class="v">${secFmt(st.swing)}</div></div><div class="tile"><div class="l">Exchange</div><div class="v">${secFmt(st.exch)}</div></div></div>`;
  }
  return h+`<p class="note c">Load = spotted to away · Swing = average time between bucket dumps · Exchange = one truck away to the next spotted.</p>`;
}
function bindLoadTimer(el){
  const on=(id,fn)=>{const b=$("#"+id,el);if(b)b.onclick=fn;};
  on("ld-spot",()=>{ldSpotted();renderView();});
  on("ld-bucket",()=>{ldBucket();renderView();});
  on("ld-away",()=>{ldAway();renderView();});
  on("ld-end",()=>{ldEnd();if(!ld)go("log/loading");else renderView();});
  on("ld-undo",()=>{
    if(ld.cur&&ld.cur.passes.length)ld.cur.passes.pop();
    else if(ld.cur){ld.cur=null;if(!ld.trucks.length&&!ld.lastAway)ld=null;}
    else if(ld.trucks.length){ld.trucks.pop();ld.lastAway=null;toast("Last truck removed");}
    else ld=null;
    saveLd();vibe(8);renderView();
  });
}
function loadStudyCardHTML(s){
  const st=loadStats(s),m=(v,l)=>`<div><b>${v}</b><span>${l}</span></div>`;
  return `<div class="ev"><div class="ev-top"><span class="unit">${esc(s.exc||"Excavator")}</span><span class="ev-dur muted" style="font-weight:600;font-size:.78rem">${isoToHM(s.start)}–${isoToHM(s.end)}</span><button class="icon-btn" style="width:32px;height:32px;margin:-6px -8px -6px 0" data-ld-del="${s.id}" aria-label="Delete study">✕</button></div>
    ${s.block?`<div class="ev-meta" style="margin-top:-2px">Block ${esc(s.block)}${s.payload?" · "+esc(s.payload)+" t trucks":""}</div>`:""}
    <div class="cyc-metrics" style="flex-wrap:wrap;gap:12px 22px">${m(st.n,"trucks")}${m(secFmt(st.load),"avg load")}${m(st.passes==null?"—":st.passes.toFixed(1),"passes")}${m(secFmt(st.swing),"swing")}${m(secFmt(st.exch),"exchange")}${st.perHr?m(st.perHr.toFixed(1),"trucks / h"):""}${st.tph?m(fmtInt(st.tph),"t / h"):""}</div>
    ${st.hang!=null?`<div class="rowline"><span>Excavator waiting on trucks</span><b class="${st.hang>25?"bad":st.hang>15?"warn":"good"}">${st.hang.toFixed(0)}%</b></div><div class="bar thin"><i class="${st.hang>25?"bad":st.hang>15?"warn":"good"}" style="width:${Math.min(100,st.hang).toFixed(0)}%"></i></div>`:""}
    <details class="more"><summary>Truck by truck</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Load</th><th>Passes</th><th>Swing</th><th>1st bucket</th><th>Exchange</th></tr></thead><tbody>${s.trucks.map((t,i)=>`<tr><td>${i+1}</td><td>${secFmt(t.load)}</td><td>${t.passes}</td><td>${secFmt(t.swing)}</td><td>${secFmt(t.first)}</td><td>${secFmt(t.exch)}</td></tr>`).join("")}</tbody></table></div></details></div>`;
}
function loadReport(day){
  day=day||todayStr();const list=loadStudies.filter(s=>s.date===day),f=v=>v==null?"—":(+v.toFixed(1))+" s";
  let md=`# Loading Study — ${day}\n\n**Superintendent:** ${SUPER_NAME}  \n**Logged:** ${stampNow()}\n\n---\n\n`;
  if(!list.length)return md+`_No loading studies logged today._\n`;
  list.forEach((s,i)=>{
    const st=loadStats(s);
    md+=`## ${i+1}. ${s.exc||"Excavator"}${s.block?" — Block "+s.block:""} (${isoToHM(s.start)}–${isoToHM(s.end)})\n`;
    md+=`**Trucks loaded:** ${st.n}  \n**Average load time:** ${f(st.load)}  \n**Average passes:** ${st.passes==null?"—":st.passes.toFixed(1)}  \n**Average swing cycle:** ${f(st.swing)}  \n**Average first-bucket delay:** ${f(st.first)}  \n**Average truck exchange:** ${f(st.exch)}  \n`;
    if(st.hang!=null)md+=`**Excavator waiting on trucks:** ${st.hang.toFixed(0)}%  \n`;
    if(st.perHr)md+=`**Trucks per hour:** ${st.perHr.toFixed(1)}${st.tph?`  \n**Estimated rate:** ${fmtInt(st.tph)} t/h at ${s.payload} t per truck`:""}\n`;
    md+=`\n| Truck | Load (s) | Passes | Swing (s) | First bucket (s) | Exchange (s) |\n|---|---|---|---|---|---|\n`+s.trucks.map((t,j)=>`| ${j+1} | ${t.load} | ${t.passes} | ${t.swing==null?"—":t.swing} | ${t.first==null?"—":t.first} | ${t.exch==null?"—":t.exch} |`).join("\n")+`\n\n`;
  });
  md+=truckMatchMD(day);
  return md+`---\n_Load = truck spotted to truck away. Swing = average time between bucket dumps. Exchange = truck away to next truck spotted._\n\n_Sign-off: ${SUPER_NAME} — ${SUPER_ROLE}_\n`;
}

/* ---------- timer view ---------- */
EYEBROW.timer=()=>cur.sub==="load"?"Loading study · at the face":"Haul cycle · follow one truck";
RENDER.timer=function(){
  const el=$("#view-timer"),isLoad=cur.sub==="load";
  // don't rebuild while the user is typing in the setup fields
  if(document.activeElement&&document.activeElement.dataset&&document.activeElement.dataset.cfg&&el.contains(document.activeElement)&&el.dataset.sub===cur.sub)return;
  el.dataset.sub=cur.sub;
  el.innerHTML=`<div class="seg">${segHTML([["haul","Haul cycle","#timer/haul"],["load","Loading study","#timer/load"]],cur.sub)}</div>`+(isLoad?loadTimerHTML():haulTimerHTML());
  if(isLoad)bindLoadTimer(el);else bindHaulTimer(el);
  if((isLoad&&ld)||(!isLoad&&sw))wakeOn();else wakeOff();
};

/* =====================================================================
   FOCUS TIMER
   ===================================================================== */
let focusLog=load(LS_FOCUS,[]); // [{id,date,label,min}]
let fr=load(LS_FOCUSRUN,null);  // {kind:"focus"|"break", total, endAt | left (paused), label, startedAt}
let focusLabel="",audioCtx=null;
function saveFr(){if(fr)save(LS_FOCUSRUN,fr);else localStorage.removeItem(LS_FOCUSRUN);}
function frLeft(now){return fr?(fr.endAt?fr.endAt-now:fr.left):0;}
function beep(){
  try{
    audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();
    [0,.35,.7].forEach(t=>{const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.frequency.value=880;o.connect(g);g.connect(audioCtx.destination);
      g.gain.setValueAtTime(.0001,audioCtx.currentTime+t);g.gain.exponentialRampToValueAtTime(.25,audioCtx.currentTime+t+.02);g.gain.exponentialRampToValueAtTime(.0001,audioCtx.currentTime+t+.25);
      o.start(audioCtx.currentTime+t);o.stop(audioCtx.currentTime+t+.27);});
  }catch(e){}
}
function focusStart(min,kind){
  if(!(min>0))return;
  try{audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();audioCtx.resume();}catch(e){} // unlock sound on the tap
  try{if("Notification" in window&&Notification.permission==="default")Notification.requestPermission();}catch(e){}
  const now=Date.now();fr={kind:kind||"focus",total:min*60000,endAt:now+min*60000,label:kind==="break"?"Break":focusLabel.trim(),startedAt:now};
  saveFr();vibe(15);renderView();
}
function focusLogAdd(ms,when){const min=Math.round(ms/60000);if(min<1)return;focusLog.push({id:Date.now(),date:dateStr(new Date(when)),label:fr.label||"",min});save(LS_FOCUS,focusLog.slice(-400));}
function focusComplete(){
  const done=fr,now=Date.now(),late=now-done.endAt>120000;
  if(done.kind==="focus")focusLogAdd(done.total,done.endAt);
  fr=null;saveFr();
  if(!late){beep();vibe([200,100,200,100,200]);try{if("Notification" in window&&Notification.permission==="granted"&&document.hidden)new Notification(done.kind==="focus"?"Focus session done":"Break over",{body:done.label||"My Day"});}catch(e){}}
  if(["focus","today"].includes(cur.view))renderView();
  const br=done.total>=45*60000?10:5;
  if(done.kind==="focus")toast("Focus session done — "+Math.round(done.total/60000)+" min logged","Start "+br+" min break",()=>{focusStart(br,"break");if(cur.view!=="focus")go("focus");});
  else toast("Break over — ready for the next one");
}
function focusRingHTML(left,total,kind){
  const r=104,c=2*Math.PI*r,frac=Math.max(0,Math.min(1,left/total));
  return `<svg class="fring" viewBox="0 0 240 240" aria-hidden="true"><circle cx="120" cy="120" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="12"/><circle id="fo-arc" cx="120" cy="120" r="${r}" fill="none" stroke="${kind==="break"?"var(--good-fill)":"var(--accent)"}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${(c*frac).toFixed(1)} ${c.toFixed(1)}" data-c="${c.toFixed(1)}" transform="rotate(-90 120 120)"/></svg>`;
}
function focusStatsHTML(){
  const t=todayStr(),today=focusLog.filter(s=>s.date===t),wk=focusLog.filter(s=>s.date>addDays(t,-7));
  const days=[];for(let i=6;i>=0;i--){const d=addDays(t,-i);days.push([d,focusLog.filter(s=>s.date===d).reduce((a,s)=>a+s.min,0)]);}
  const mx=Math.max(60,...days.map(d=>d[1]));
  let h=`<div class="tiles three"><div class="tile"><div class="l">Today</div><div class="v">${today.length}</div><div class="s">session${today.length===1?"":"s"}</div></div><div class="tile"><div class="l">Focused</div><div class="v">${today.reduce((a,s)=>a+s.min,0)}</div><div class="s">minutes</div></div><div class="tile"><div class="l">Last 7 days</div><div class="v">${(wk.reduce((a,s)=>a+s.min,0)/60).toFixed(1)}</div><div class="s">hours</div></div></div>`;
  h+=`<div class="card"><div class="wk">${days.map(([d,m])=>`<div><i style="height:${Math.max(3,m/mx*100).toFixed(0)}%" class="${d===t?"on":""}" title="${m} min"></i><span>${esc(fmtDay(d,{weekday:"narrow"}))}</span></div>`).join("")}</div></div>`;
  if(today.length)h+=`<div class="sect"><h2>Today's sessions</h2></div><div class="list">${today.slice().reverse().map(s=>`<div class="row"><span class="n">${s.min}</span><div class="bd"><div class="t">${esc(s.label||"Focus session")}</div><div class="d">${s.min} min · finished ${esc(new Date(s.id).toLocaleTimeString("en-AU",{hour:"2-digit",minute:"2-digit"}))}</div></div></div>`).join("")}</div>`;
  return h;
}
EYEBROW.focus=()=>fr?(fr.kind==="break"?"Break":"In session")+(fr.endAt?"":" · paused"):"One thing at a time";
RENDER.focus=function(){
  const el=$("#view-focus"),now=Date.now();
  if(fr&&fr.endAt&&fr.endAt<=now){focusComplete();return;}
  if(fr){
    const left=frLeft(now),paused=!fr.endAt;
    el.innerHTML=`<div class="focus-run"><div class="fwrap">${focusRingHTML(left,fr.total,fr.kind)}<div class="fmid"><div class="fclock" id="fo-clock">${mmss(left+999)}</div><div class="eyebrow">${paused?"Paused":fr.kind==="break"?"Break":"of "+Math.round(fr.total/60000)+" min"}</div></div></div>
      <div class="lede" style="text-align:center;font-size:1.1rem;margin:14px 0 18px">${esc(fr.label||"Focus session")}</div>
      <div class="btn-row"><button class="btn ${paused?"":"alt"}" id="fo-pause">${paused?"Resume":"Pause"}</button><button class="btn alt" id="fo-add">+5 min</button></div>
      <div class="btn-row" style="margin-top:10px"><button class="btn alt" id="fo-done">${fr.kind==="break"?"End break":"Finish early"}</button><button class="btn danger" id="fo-cancel">Cancel</button></div></div>`+focusStatsHTML();
    $("#fo-pause").onclick=()=>{const n=Date.now();if(fr.endAt){fr.left=fr.endAt-n;fr.endAt=null;}else{fr.endAt=n+fr.left;fr.left=null;}saveFr();renderView();};
    $("#fo-add").onclick=()=>{fr.total+=300000;if(fr.endAt)fr.endAt+=300000;else fr.left+=300000;saveFr();renderView();};
    $("#fo-done").onclick=()=>{const spent=fr.total-frLeft(Date.now());if(fr.kind==="focus"){focusLogAdd(spent,Date.now());toast(Math.round(spent/60000)>=1?Math.round(spent/60000)+" min logged":"Under a minute — not logged");}fr=null;saveFr();renderView();};
    $("#fo-cancel").onclick=()=>{const prev=JSON.stringify(fr);fr=null;saveFr();renderView();toast("Session cancelled","Undo",()=>{fr=JSON.parse(prev);saveFr();renderView();});};
    wakeOn();return;
  }
  wakeOff();
  const due=typeof dueActions==="function"?dueActions().slice(0,4):[];
  el.innerHTML=`<div class="card"><div class="field"><label for="fo-label">What are you focusing on?</label><input id="fo-label" type="text" placeholder="e.g. Weekly forecast review" value="${esc(focusLabel)}" autocomplete="off" /></div>
      ${due.length?`<div class="flabel">Or pick an action that's due</div><div class="picks">${due.map((a,i)=>`<button class="filt" data-pick="${i}">${esc(a.name.length>46?a.name.slice(0,44)+"…":a.name)}</button>`).join("")}</div>`:""}</div>
    <div class="presets">${[[25,"Pomodoro","then a 5 min break"],[50,"Deep work","then a 10 min break"],[15,"Quick","clear one small job"]].map(([m,t,d])=>`<button class="preset" data-min="${m}"><b>${m}</b><span>min</span><em>${t}</em><small>${d}</small></button>`).join("")}</div>
    <div class="card"><div class="flabel">Custom length</div><div class="btn-row"><input class="inp" id="fo-custom" type="number" inputmode="numeric" min="1" max="240" placeholder="Minutes" style="flex:1" /><button class="btn sm" id="fo-go" style="min-height:48px;flex:0 0 auto;padding:0 22px">Start</button></div>
      <div class="btn-row" style="margin-top:10px"><button class="btn alt sm" data-break="5">5 min break</button><button class="btn alt sm" data-break="10">10 min break</button></div></div>`+focusStatsHTML()+
    `<p class="note c">The timer keeps counting if you lock the phone or switch apps. Sound and vibration play when you return to the app or leave it open.</p>`;
  $("#fo-label").oninput=e=>{focusLabel=e.target.value;};
  $$("[data-pick]",el).forEach(b=>b.onclick=()=>{focusLabel=due[+b.dataset.pick].name;$("#fo-label").value=focusLabel;});
  $$("[data-min]",el).forEach(b=>b.onclick=()=>focusStart(+b.dataset.min));
  $$("[data-break]",el).forEach(b=>b.onclick=()=>focusStart(+b.dataset.break,"break"));
  $("#fo-go").onclick=()=>{const m=parseFloat($("#fo-custom").value);if(!(m>0)){toast("Enter the minutes");$("#fo-custom").focus();return;}focusStart(Math.min(240,m));};
};

/* ---------- once-a-second updates (called from the app tick) ---------- */
function timerTick(now){
  const c=$("#tm-clock");
  if(c&&cur.view==="timer"){
    if(cur.sub==="haul"&&sw){c.textContent=mmssT(swPhaseMs(now));const t=$("#tm-total"),h=$("#tm-hold");if(t)t.textContent=mmss(now-sw.startedAt-swHoldMs(now));if(h)h.textContent=mmss(swHoldMs(now));}
    else if(c.dataset.from)c.textContent=mmssT(now-Number(c.dataset.from));
  }
  if(fr&&fr.endAt){
    const left=fr.endAt-now;
    if(left<=0){focusComplete();return;}
    const fc=$("#fo-clock"),arc=$("#fo-arc");
    if(fc)fc.textContent=mmss(left+999);
    if(arc)arc.setAttribute("stroke-dasharray",(Number(arc.dataset.c)*left/fr.total).toFixed(1)+" "+arc.dataset.c);
    $$("[data-focus-left]").forEach(e=>{e.textContent=mmss(left+999);});
  }
}
