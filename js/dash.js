"use strict";
/* My Day — Dashboard: Production · Fleet · Planning · Safety (reads insights.json / planning.json). */

const DASH_TABS=[["production","Production"],["fleet","Fleet"],["planning","Planning"],["safety","Safety"]];
EYEBROW.dash=()=>{
  if(cur.sub==="planning"){const w=DATA.planning&&DATA.planning.week;return w?"Week "+w.no+" · "+fmtDay(w.start,{day:"numeric",month:"short"})+" – "+fmtDay(w.end,{day:"numeric",month:"short"}):"Weekly planning";}
  const d=DATA.insights;return d&&d.date?fmtDay(d.date,{weekday:"long",day:"numeric",month:"long"})+(d.runNumber?" · run #"+d.runNumber:""):"Daily dashboard";
};
RENDER.dash=function(){
  $("#dash-seg").innerHTML=segHTML(DASH_TABS.map(([k,l])=>[k,l,"#dash/"+k]),cur.sub);
  const el=$("#dash-content");
  if(!DATA.insights&&cur.sub!=="planning"){el.innerHTML=emptyHTML("dash","No dashboard data yet","The daily insights sync hasn't reached this device. Tap the status chip to retry.");return;}
  ({production:renderProduction,fleet:renderFleet,planning:renderPlanning,safety:renderSafety}[cur.sub]||renderProduction)(el);
};
function staleNote(){const d=DATA.insights;return d&&d.date&&d.date<todayStr()?`<p class="note c">Report from ${esc(fmtDay(d.date))} — today's compile hasn't run yet.</p>`:"";}

/* ---------- chart tooltips (hover on desktop, tap on touch) ---------- */
function showTip(hit){
  const chart=hit.closest(".chart");if(!chart)return;
  let tip=chart.querySelector(".tip");if(!tip){tip=document.createElement("div");tip.className="tip";chart.appendChild(tip);}
  const parts=(hit.dataset.tip||"").split("|");
  tip.innerHTML=`<b>${esc(parts[0])}</b>`+parts.slice(1).map(esc).join("<br>");
  const r=hit.getBoundingClientRect(),c=chart.getBoundingClientRect(),half=tip.offsetWidth/2+2;
  tip.style.left=Math.max(half,Math.min(c.width-half,r.left+r.width/2-c.left))+"px";
  tip.style.top=Math.max(0,r.top-c.top+6)+"px";
  $$(".hit.on",chart).forEach(h=>h.classList.remove("on"));hit.classList.add("on");
}
function hideTips(){$$(".tip").forEach(t=>t.remove());$$(".hit.on").forEach(h=>h.classList.remove("on"));}
document.addEventListener("pointerover",e=>{const h=e.target.closest&&e.target.closest(".hit");if(h)showTip(h);});
document.addEventListener("click",e=>{const h=e.target.closest&&e.target.closest(".hit");if(h)showTip(h);else hideTips();});
document.addEventListener("pointerout",e=>{if(e.pointerType==="mouse"&&e.target.closest&&e.target.closest(".hit"))hideTips();});

/* ---------- production maths (unchanged logic) ---------- */
function planCycle(){ // cycle window from insights.json plan (handles non-standard cycles, e.g. Dec 2026 = 25 Nov -> 31 Dec)
  const p=DATA.insights&&DATA.insights.plan;
  if(!p||!p.cycleStart||!p.cycleEnd)return null;
  const s=parseD(p.cycleStart),e=parseD(p.cycleEnd);
  if(isNaN(s)||isNaN(e))return null;
  return {start:s,end:e,days:Math.round((e-s)/86400000)+1};
}
function prodMonthTotalDays(){ // production month runs 25th -> 24th unless the plan says otherwise
  const pc=planCycle();if(pc)return pc.days;
  const now=new Date();let y=now.getFullYear(),m=now.getMonth();
  if(now.getDate()<25){m-=1;if(m<0){m=11;y-=1;}}
  return new Date(y,m+1,0).getDate();
}
function prodMonthEnd(){ // the day that closes the current production month (24th unless the plan says otherwise)
  const pc=planCycle();if(pc)return pc.end;
  const now=new Date();let y=now.getFullYear(),m=now.getMonth();
  if(now.getDate()>=25)m+=1;
  return new Date(y,m,24);
}
function remainingFridays(daysRemain){ // Fridays among the final `daysRemain` days of the month
  const end=prodMonthEnd();let fri=0;
  for(let i=0;i<daysRemain;i++){if(new Date(end.getFullYear(),end.getMonth(),end.getDate()-i).getDay()===5)fri++;}
  return fri;
}
/* Monthly BCM plan target for the production month. NOT the JRAR internal forecast, NOT derived.
   Fallback only — insights.json plan.monthlyTarget wins. Update this one line each month. */
const PLAN_MONTHLY_BCM=783349; // Dec 2026 plan per DPR/CMR (22,706 x 34.5 days)
function computeProjection(kpis){
  const bcm=kpis.find(k=>/bcm/i.test(k.label||""));
  const dr=kpis.find(k=>/days?\s*remain/i.test(k.label||""));
  if(!bcm||!dr)return null;
  const mtd=parseNum(bcm.value),daysRemain=parseNum(dr.value);
  if(mtd==null||daysRemain==null)return null;
  const total=prodMonthTotalDays(),elapsed=total-daysRemain;
  if(elapsed<=0)return null;
  const ins=DATA.insights;
  const monthlyTarget=(ins&&ins.plan&&ins.plan.monthlyTarget)||PLAN_MONTHLY_BCM; // plan of record from insights.json
  const pace=mtd/elapsed,proj=pace*total;
  // Catch-up weighted for Fridays (single/shift-change day = half a day's target): remaining
  // effective days = full days + half the Fridays.
  const friRemain=remainingFridays(daysRemain);
  const fullRemain=Math.max(0,daysRemain-friRemain);
  const effDays=fullRemain+friRemain*0.5;
  const remaining=Math.max(0,monthlyTarget-mtd);
  const needFull=effDays>0?remaining/effDays:0;
  const needFri=needFull/2;
  const projPct=(proj/monthlyTarget-1)*100;
  // Target-to-date comes from the MTD KPI's own "-X% vs target" delta (already Friday-weighted at
  // the source) rather than a naive elapsed/total calendar fraction.
  const vsPct=parseNum(bcm.delta);
  const targetToDate=(vsPct!=null)?mtd/(1+vsPct/100):monthlyTarget*elapsed/total;
  return {daysRemain,total,elapsed,mtd,monthlyTarget,pace,proj,need:needFull,needFull,needFri,friRemain,fullRemain,projPct,targetToDate};
}
function trendPoints(){const d=DATA.insights;return ((d&&d.trend)||[]).filter(p=>p&&p.actual>0&&p.target>0);}
/* One snapshot of month-to-date production, shared by Today and the dashboard. Prefers the
   plan block the sync publishes; falls back to the projection derived from the KPIs. */
function prodSnapshot(){
  const d=DATA.insights;if(!d)return null;
  const kpis=d.kpis||[],p=d.plan||{},proj=computeProjection(kpis),bcm=kpis.find(k=>/bcm/i.test(k.label||""));
  const mtd=p.mtd!=null?p.mtd:proj?proj.mtd:bcm?parseNum(bcm.value):null;
  if(mtd==null)return null;
  const pts=trendPoints();
  return {mtd,proj,bcm,
    monthlyTarget:p.monthlyTarget||(proj&&proj.monthlyTarget)||PLAN_MONTHLY_BCM,
    targetToDate:p.targetToDate||(proj?proj.targetToDate:mtd),
    daysRemain:p.daysRemain!=null?p.daysRemain:proj?proj.daysRemain:null,
    needFull:p.requiredNormal||(proj?proj.needFull:null),
    last:pts[pts.length-1]||null,asOf:p.lastLabel||null};
}
function summaryPoints(text){ // split the compile-summary prose on its inline "N. " numbering
  if(!text)return [];
  return String(text).split(/\s+(?=[1-9]\.\s)/).map(p=>p.replace(/^[1-9]\.\s*/,"").trim()).filter(Boolean);
}
function bcmDailySeries(){
  const h=load(LS_BCMHIST,{}),dates=Object.keys(h).sort(),out=[];
  for(let i=1;i<dates.length;i++){const c=h[dates[i]],p=h[dates[i-1]];out.push({date:dates[i],daily:c>=p?c-p:c});} // c<p = production-month reset
  return out.slice(-14);
}

/* ---------- production charts ---------- */
function dailyChartHTML(pts,proj){ // daily actual (bars) vs the per-day target line + Friday-aware catch-up line
  const need=proj&&proj.needFull>0?proj.needFull:null;
  const W=340,H=176,pL=30,pR=6,pT=10,pB=22,plotW=W-pL-pR,plotH=H-pT-pB;
  const maxV=Math.max(...pts.flatMap(p=>[p.actual,p.target]),need||0),step=10000,yMax=Math.ceil(maxV/step)*step||1;
  const bw=plotW/pts.length,barW=Math.max(3,Math.min(22,bw-2)),cx=i=>pL+bw*(i+.5),y=v=>pT+(1-v/yMax)*plotH,base=y(0);
  let g="";
  for(let v=0;v<=yMax;v+=step){const yy=y(v).toFixed(1);g+=`<line x1="${pL}" y1="${yy}" x2="${W-pR}" y2="${yy}" stroke="var(--line)"/><text x="${pL-5}" y="${(y(v)+3).toFixed(1)}" text-anchor="end">${v/1000}k</text>`;}
  const bars=pts.map((p,i)=>{const top=y(p.actual),h=Math.max(1,base-top),r=Math.min(3,barW/2),x=cx(i)-barW/2;
    return `<path d="M${x.toFixed(1)},${base.toFixed(1)}V${(top+r).toFixed(1)}q0,${-r} ${r},${-r}h${(barW-2*r).toFixed(1)}q${r},0 ${r},${r}V${base.toFixed(1)}z" fill="${p.actual>=p.target?"var(--good-fill)":"var(--series)"}"/>`;}).join("");
  const tline=pts.map((p,i)=>`${i?"L":"M"}${(cx(i)-bw/2).toFixed(1)},${y(p.target).toFixed(1)}H${(cx(i)+bw/2).toFixed(1)}`).join("");
  let cu="";if(need!=null&&need<=yMax){const yy=y(need).toFixed(1);cu=`<line x1="${pL}" y1="${yy}" x2="${W-pR}" y2="${yy}" stroke="var(--warn-fill)" stroke-width="2" stroke-dasharray="1.5 4" stroke-linecap="round"/>`;}
  const every=Math.ceil(pts.length/6);let xl="";
  pts.forEach((p,i)=>{if(i%every===0||i===pts.length-1){if(i!==pts.length-1&&pts.length-1-i<every*.6)return;xl+=`<text x="${cx(i).toFixed(1)}" y="${H-6}" text-anchor="middle">${esc(p.label||"")}</text>`;}});
  const hits=pts.map((p,i)=>{const v=p.actual-p.target;return `<rect class="hit" x="${(cx(i)-bw/2).toFixed(1)}" y="${pT}" width="${bw.toFixed(1)}" height="${plotH}" data-tip="${esc((p.label||"")+(p.half?" · half day":""))}|Actual ${fmtInt(p.actual)} BCM|Target ${fmtInt(p.target)} BCM|${signed(v,fmtInt)} (${signed(v/p.target*100,x=>x.toFixed(1))}%)"/>`;}).join("");
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily BCM actual versus target">${g}${bars}<path d="${tline}" fill="none" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="4 3"/>${cu}${xl}${hits}</svg></div>`;
}
function cumulativeChartHTML(pts,snap){ // burn-up: cumulative actual vs cumulative plan across the whole production cycle
  const p=DATA.insights.plan||{},pc=planCycle();
  if(!pc||!p.normalTarget||pts.length<2||!pts[0].date)return "";
  const tByDate={};pts.forEach(x=>{tByDate[x.date]=x;});
  const days=[];let cp=0,ca=0,lastIdx=-1;
  for(let i=0;i<pc.days;i++){
    const ds=addDays(p.cycleStart,i),t=tByDate[ds],fri=parseD(ds).getDay()===5;
    cp+=t?t.target:(fri?(p.fridayTarget||p.normalTarget/2):p.normalTarget);
    if(t){ca+=t.actual;lastIdx=i;}
    days.push({ds,plan:cp,act:t?ca:null});
  }
  if(lastIdx<1)return "";
  const total=snap.monthlyTarget,scale=total/cp; // close the plan line exactly on the plan of record
  days.forEach(d=>{d.plan*=scale;});
  const projEnd=snap.proj?snap.proj.proj:null;
  const W=340,H=170,pL=30,pR=44,pT=12,pB=22,plotW=W-pL-pR,plotH=H-pT-pB;
  const yMax=Math.ceil(Math.max(total,projEnd||0)/200000)*200000,x=i=>pL+plotW*i/(days.length-1),y=v=>pT+(1-v/yMax)*plotH;
  let g="";for(let v=0;v<=yMax;v+=200000){const yy=y(v).toFixed(1);g+=`<line x1="${pL}" y1="${yy}" x2="${W-pR}" y2="${yy}" stroke="var(--line)"/><text x="${pL-5}" y="${(y(v)+3).toFixed(1)}" text-anchor="end">${v/1000}k</text>`;}
  const planPath=days.map((d,i)=>`${i?"L":"M"}${x(i).toFixed(1)},${y(d.plan).toFixed(1)}`).join("");
  const act=days.filter(d=>d.act!=null),actPath=act.map(d=>{const i=days.indexOf(d);return `${i===days.indexOf(act[0])?"M":"L"}${x(i).toFixed(1)},${y(d.act).toFixed(1)}`;}).join("");
  const la=days[lastIdx],lx=x(lastIdx),ly=y(la.act),ex=x(days.length-1);
  let pj="",pjLab="";
  const planY=y(total);
  if(projEnd){let py=y(projEnd);pj=`<line x1="${lx.toFixed(1)}" y1="${ly.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${py.toFixed(1)}" stroke="var(--series)" stroke-width="2" stroke-dasharray="1.5 4" stroke-linecap="round"/>`;
    let ty=py+3;if(Math.abs(py-planY)<11)ty=py<planY?planY-9:planY+15; // keep the two end labels apart
    pjLab=`<text class="lab" x="${(ex+5).toFixed(1)}" y="${ty.toFixed(1)}">${Math.round(projEnd/1000)}k</text>`;}
  const xl=[0,Math.round((days.length-1)/2),days.length-1].map(i=>`<text x="${x(i).toFixed(1)}" y="${H-6}" text-anchor="${i===0?"start":i===days.length-1?"end":"middle"}">${esc(fmtDay(days[i].ds,{day:"numeric",month:"short"}))}</text>`).join("");
  const bw=plotW/(days.length-1);
  const hits=days.map((d,i)=>`<rect class="hit" x="${(x(i)-bw/2).toFixed(1)}" y="${pT}" width="${bw.toFixed(1)}" height="${plotH}" data-tip="${esc(fmtDay(d.ds))}|Plan ${fmtInt(d.plan)} BCM${d.act!=null?"|Actual "+fmtInt(d.act)+" BCM|"+signed(d.act-d.plan,fmtInt)+" vs plan":""}"/>`).join("");
  return `<div class="sect"><h2>Cumulative — actual vs plan</h2><span class="meta">${pc.days}-day cycle</span></div>
    <div class="card"><div class="legend"><span><i style="background:var(--series)"></i>Actual</span><span><i class="ln"></i>Plan</span>${projEnd?`<span><i class="ln c" style="border-color:var(--series)"></i>At current pace</span>`:""}</div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative BCM actual versus plan">${g}
      <path d="${planPath}" fill="none" stroke="var(--ink-3)" stroke-width="1.5" stroke-dasharray="4 3"/>${pj}
      <path d="${actPath}" fill="none" stroke="var(--series)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.5" fill="var(--series)" stroke="var(--surface)" stroke-width="2"/>
      <text x="${(ex+5).toFixed(1)}" y="${(planY+3).toFixed(1)}" ${projEnd?"":'class="lab"'}>${Math.round(total/1000)}k${projEnd?"":" plan"}</text>${pjLab}${xl}${hits}</svg></div>
    <p class="note">Plan line follows the daily targets (Fridays half) to the ${fmtInt(total)} BCM plan of record.${projEnd?` Holding the current pace lands <b class="${projEnd<total?"bad":"good"}">${fmtInt(projEnd)} BCM</b> (${signed((projEnd/total-1)*100,v=>v.toFixed(1))}%).`:""}</p></div>`;
}

/* ---------- Production ---------- */
function renderProduction(el){
  const d=DATA.insights,kpis=d.kpis||[],s=prodSnapshot(),proj=s&&s.proj,pts=trendPoints();
  let h="";
  if(s){
    const pct=Math.min(100,s.mtd/s.monthlyTarget*100),exp=Math.min(100,s.targetToDate/s.monthlyTarget*100),on=s.mtd>=s.targetToDate;
    h+=`<div class="card"><div class="eyebrow">${esc(s.bcm?s.bcm.label:"MTD BCM")}${s.asOf?" · to "+esc(s.asOf):""}</div>
      <div class="big" style="margin:4px 0 2px">${fmtInt(s.mtd)}<small>of ${fmtInt(s.monthlyTarget)}</small></div>
      <div class="rowline" style="margin-bottom:10px"><b class="${on?"good":"bad"}">${on?"▲":"▼"} ${signed(s.mtd-s.targetToDate,fmtInt)} BCM vs plan to date${s.bcm&&s.bcm.delta?" ("+esc(s.bcm.delta.replace(/\s*vs target/i,""))+")":""}</b></div>
      <div class="bar"><i class="${on?"good":"bad"}" style="width:${pct.toFixed(1)}%"></i><span class="mark" style="left:${exp.toFixed(1)}%"></span></div>
      <div class="rowline"><span>${pct.toFixed(0)}% of monthly target</span><span>▏plan to date</span></div></div>`;
  }
  const rest=kpis.filter(k=>!/bcm/i.test(k.label||""));
  if(rest.length)h+=`<div class="tiles ${rest.length===3?"three":""}">`+rest.map(k=>`<div class="tile ${k.good===true?"good":k.good===false?"bad":""}"><div class="l">${esc(k.label)}</div><div class="v">${esc(k.value)}</div>${k.delta?`<div class="s">${esc(k.delta)}</div>`:""}</div>`).join("")+`</div>`;
  if(pts.length){
    const last=pts[pts.length-1],lv=last.actual-last.target;
    const rows=pts.slice().reverse().map(p=>{const v=p.actual-p.target;return `<tr><td>${esc(p.label||"")}${p.half?' <span class="chip warn">½</span>':""}</td><td>${fmtInt(p.actual)}</td><td>${fmtInt(p.target)}</td><td class="${v<0?"bad":"good"}">${signed(v/p.target*100,x=>x.toFixed(1))}%</td></tr>`;}).join("");
    h+=`<div class="sect"><h2>Daily production — actual vs target</h2><span class="meta">${pts.length} days</span></div>
      <div class="card"><div class="legend"><span><i style="background:var(--good-fill)"></i>At or above target</span><span><i style="background:var(--series)"></i>Below</span><span><i class="ln"></i>Target</span>${proj&&proj.needFull>0?`<span><i class="ln c"></i>Catch-up</span>`:""}</div>
      ${dailyChartHTML(pts,proj)}
      <p class="note">Latest: <b class="${lv<0?"bad":"good"}">${signed(lv,fmtInt)} BCM (${signed(lv/last.target*100,x=>x.toFixed(1))}%)</b> vs target on ${esc(last.label||"")}. Fridays carry half the target (single shift).${proj&&proj.needFull>0?` To still land the plan: <b>${fmtInt(proj.needFull)} BCM</b> on each of ${proj.fullRemain} full days${proj.friRemain>0?`, <b>${fmtInt(proj.needFri)}</b> on ${proj.friRemain} Friday${proj.friRemain===1?"":"s"}`:""}.`:""}</p>
      <details class="more"><summary>Daily table</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Actual</th><th>Target</th><th>Var</th></tr></thead><tbody>${rows}</tbody></table></div></details></div>`;
    if(s)h+=cumulativeChartHTML(pts,s);
  }else{
    const series=bcmDailySeries();
    if(series.length>=2){
      const max=Math.max(...series.map(x=>x.daily))||1,avg=series.reduce((a,x)=>a+x.daily,0)/series.length;
      h+=`<div class="sect"><h2>Daily BCM — last ${series.length} days</h2></div><div class="card"><div style="display:flex;align-items:flex-end;gap:3px;height:70px">${series.map(x=>`<i style="flex:1;background:var(--series);border-radius:3px 3px 0 0;height:${Math.max(6,Math.round(x.daily/max*100))}%"></i>`).join("")}</div><div class="rowline" style="margin-top:8px"><span>Latest <b>${fmtInt(series[series.length-1].daily)}</b></span><span>Avg <b>${fmtInt(avg)}</b> BCM/day</span></div></div>`;
    }
  }
  if(proj){
    const onPace=proj.pace>=proj.need;
    h+=`<div class="sect"><h2>Run-rate to month end</h2></div><div class="card" style="padding-top:6px;padding-bottom:6px">
      <div class="kv"><span class="k">Days remaining</span><span class="v">${proj.daysRemain} of ${proj.total}</span></div>
      <div class="kv"><span class="k">Current daily pace</span><span class="v">${fmtInt(proj.pace)} BCM/day</span></div>
      <div class="kv"><span class="k">Needed — full day (×${proj.fullRemain})</span><span class="v ${onPace?"good":"bad"}">${fmtInt(proj.needFull)} BCM</span></div>
      ${proj.friRemain>0?`<div class="kv"><span class="k">Needed — Friday (×${proj.friRemain})</span><span class="v ${onPace?"good":"bad"}">${fmtInt(proj.needFri)} BCM</span></div>`:""}
      <div class="kv"><span class="k">Projected month-end</span><span class="v ${proj.projPct<0?"bad":"good"}">${fmtInt(proj.proj)} BCM</span></div>
      <div class="kv"><span class="k">vs monthly target</span><span class="v ${proj.projPct<0?"bad":"good"}">${signed(proj.projPct,v=>v.toFixed(1))}%</span></div></div>
      <p class="note">"Needed" is the BCM required per remaining day to reach the ${fmtInt(proj.monthlyTarget)} BCM monthly plan, with Fridays counted as half. Projected month-end holds the current calendar-day pace.</p>`;
  }
  const fups=d.followUps||[];
  if(fups.length){
    h+=`<div class="sect"><h2>Follow-up areas</h2><span class="meta">${fups.length}</span></div>`;
    fups.forEach(f=>{const raw=(f.priority||"monitor").toLowerCase(),p=raw==="critical"?"critical":raw==="high"?"high":"monitor";
      h+=`<div class="fup ${p}"><span class="chip ${p==="critical"?"bad":p==="high"?"warn":"info"}">${p}</span><div class="t">${esc(f.title||"")}</div>${f.body?`<div class="b">${esc(f.body)}</div>`:""}${f.action?`<div class="a">→ ${esc(f.action)}</div>`:""}</div>`;});
  }
  if(d.summary){
    const sp=summaryPoints(d.summary);
    h+=`<div class="sect"><h2>Compile summary</h2>${sp.length>1?`<span class="meta">${sp.length} points</span>`:""}</div>`;
    h+=sp.length>1?`<div class="list">${sp.map((p,i)=>`<div class="row"><span class="n">${i+1}</span><div class="tx">${mdInline(p)}</div></div>`).join("")}</div>`:`<div class="card prose"><p>${mdInline(d.summary)}</p></div>`;
  }
  el.innerHTML=h+staleNote();
}

/* ---------- Fleet ---------- */
const FAULT_KEYS=[["Overheating",/over\s?heat|cooling|coolant|temp/i],["Tyres",/tyre|tire/i],["Electrical",/electric|wiring|alternator|starter|battery|switch/i],["Hydraulic",/hydraulic|hose|cylinder|leak/i],["Brakes",/brake/i],["Engine",/engine|motor/i],["Drivetrain",/axle|transmission|final drive|\bgear|track/i],["GET",/\bget\b|tooth|teeth|bucket/i],["Tyre pressure",/pressure/i]];
const STATUS_CHIP={down:"bad",partial:"warn",warning:"warn",scheduled:"info",returned:"good"};
const STATUS_ORDER={down:0,partial:1,warning:2,scheduled:3,returned:4};
let fleetFilter="all",fleetQuery="";
function eqStatus(e){return (e.status||"warning").toLowerCase();}
function fleetListHTML(equip){
  const q=fleetQuery.trim().toLowerCase();
  const list=equip.filter(e=>(fleetFilter==="all"||eqStatus(e)===fleetFilter)&&(!q||((e.unit||"")+" "+(e.type||"")+" "+(e.note||"")+" "+(e.comment||"")).toLowerCase().includes(q)))
    .sort((a,b)=>((STATUS_ORDER[eqStatus(a)]??9)-(STATUS_ORDER[eqStatus(b)]??9)));
  if(!list.length)return `<div class="card">${emptyHTML("search","No units match","Clear the filter or search.")}</div>`;
  return `<div class="list">`+list.map(e=>{
    const st=eqStatus(e),m=[];
    if(e.avail!=null&&e.avail!=="")m.push(`Avail <b>${esc(e.avail)}</b>`);
    if(e.util!=null&&e.util!=="")m.push(`Util <b>${esc(e.util)}</b>`);
    if(e.bd_hrs!=null&&e.bd_hrs!=="")m.push(`Breakdown <b>${esc(e.bd_hrs)} h</b>`);
    return `<div class="eq"><div class="u"><span class="unit">${esc(e.unit)}</span><br><span class="chip ${STATUS_CHIP[st]||""}">${esc(st)}</span></div>
      <div class="bd">${e.type?`<div class="ty">${esc(e.type)}</div>`:""}${esc(e.note||"")}${e.comment&&e.comment!==e.note?`<div class="muted" style="font-size:.76rem;margin-top:3px">${esc(e.comment)}</div>`:""}${m.length?`<div class="m">${m.map(x=>`<span>${x}</span>`).join("")}</div>`:""}</div></div>`;
  }).join("")+`</div>`;
}
function renderFleet(el){
  const d=DATA.insights,equip=d.equipment||[];
  if(!equip.length){el.innerHTML=emptyHTML("dash","No fleet data in today's report");return;}
  const f=d.fleet||{},fau=load(LS_FAU,{});
  const counts={};equip.forEach(e=>{const s=eqStatus(e);counts[s]=(counts[s]||0)+1;});
  const down=counts.down||0,part=(counts.partial||0)+(counts.warning||0),other=equip.length-down-part;
  const totalBD=Math.round(equip.reduce((a,e)=>a+(parseFloat(e.bd_hrs)||0),0)*10)/10;
  let h=`<div class="tiles">
    <div class="tile"><div class="l">Fleet availability</div><div class="v">${esc(f.availDaily||"—")}</div><div class="s">MTD ${esc(f.availMtd||"—")}</div></div>
    <div class="tile ${totalBD>24?"bad":""}"><div class="l">Breakdown hours</div><div class="v">${totalBD}<small style="font-size:.8rem;font-weight:700"> h</small></div><div class="s">${equip.length} units in report</div></div>
    <button class="tile" data-fau><div class="l">Excavators${f.exUnits?" ("+f.exUnits+")":""}${fau.ex?" · yours":""}</div><div class="v">${esc(fau.ex||f.exAvail||"—")}</div><div class="s">${f.exBasis?esc(f.exBasis)+" reported":"availability"}</div></button>
    <button class="tile" data-fau><div class="l">Trucks${f.dtUnits?" ("+f.dtUnits+")":""}${fau.dt?" · yours":""}</div><div class="v">${esc(fau.dt||f.dtAvail||"—")}</div><div class="s">${esc(f.dtBasis||"active fleet")}</div></button>
  </div><p class="note" style="margin:-4px 2px 4px">Read from the daily report${f.pdfDate?" "+esc(f.pdfDate):""}. Tap Excavators or Trucks to override with your own figure.</p>`;
  h+=`<div class="sect"><h2>Status of reported units</h2><span class="meta">${equip.length}</span></div><div class="card">
    <div class="stack">${down?`<i style="flex:${down};background:var(--bad-fill)"></i>`:""}${part?`<i style="flex:${part};background:var(--warn-fill)"></i>`:""}${other?`<i style="flex:${other};background:var(--ink-3)"></i>`:""}</div>
    <div class="legend" style="margin:0"><span><i style="background:var(--bad-fill)"></i><b>${down}</b>&nbsp;down</span><span><i style="background:var(--warn-fill)"></i><b>${part}</b>&nbsp;partial / warning</span><span><i style="background:var(--ink-3)"></i><b>${other}</b>&nbsp;other</span></div></div>`;
  if(f.excavators&&f.excavators.length){
    h+=`<div class="sect"><h2>Excavator availability</h2></div><div class="card">`+f.excavators.map(e=>{const n=e.avail?parseFloat(e.avail):null,c=n==null?"mute":n>=85?"good":n>=60?"warn":"bad";
      return `<div class="sbar" style="margin:0 0 9px"><div class="rowline"><span class="unit" style="color:var(--ink)">${esc(e.unit)}</span><b class="${n==null?"muted":c}">${esc(e.avail||"—")}</b></div><div class="bar thin"><i class="${c}" style="width:${n==null?0:Math.min(100,n)}%"></i></div></div>`;}).join("")+`<p class="note" style="margin-top:2px">Green ≥ 85% · amber ≥ 60% · red below.</p></div>`;
  }
  const faults={};
  equip.forEach(e=>{const note=((e.note||"")+" "+(e.comment||"")).toLowerCase();FAULT_KEYS.forEach(([label,rx])=>{if(rx.test(note))faults[label]=(faults[label]||0)+1;});});
  const fl=Object.entries(faults).sort((a,b)=>b[1]-a[1]);
  if(fl.length){
    const mx=fl[0][1];
    h+=`<div class="sect"><h2>Fault patterns</h2><span class="meta">units mentioning</span></div><div class="card">`+fl.map(([l,n])=>`<div class="rowline" style="align-items:center;margin:5px 0"><span style="width:104px;flex-shrink:0">${esc(l)}</span><div class="bar thin" style="flex:1;margin:0"><i style="width:${(n/mx*100).toFixed(0)}%"></i></div><b style="width:18px;text-align:right">${n}</b></div>`).join("")+`</div>`;
  }
  const present=Object.keys(counts).sort((a,b)=>(STATUS_ORDER[a]??9)-(STATUS_ORDER[b]??9));
  if(fleetFilter!=="all"&&!counts[fleetFilter])fleetFilter="all";
  h+=`<div class="sect"><h2>Units</h2></div>
    <div class="search">${icon("search")}<input class="inp" id="flt-q" type="search" placeholder="Search unit or fault" value="${esc(fleetQuery)}" autocomplete="off" /></div>
    <div class="filters" id="flt-f">${[["all","All "+equip.length],...present.map(s=>[s,s.charAt(0).toUpperCase()+s.slice(1)+" "+counts[s]])].map(([k,l])=>`<button class="filt ${k===fleetFilter?"on":""}" data-f="${k}">${esc(l)}</button>`).join("")}</div>
    <div id="flt-list">${fleetListHTML(equip)}</div>`;
  el.innerHTML=h+staleNote();
  $("#flt-q").addEventListener("input",e=>{fleetQuery=e.target.value;$("#flt-list").innerHTML=fleetListHTML(equip);});
  $("#flt-f").addEventListener("click",e=>{const b=e.target.closest(".filt");if(!b)return;fleetFilter=b.dataset.f;$$(".filt",$("#flt-f")).forEach(x=>x.classList.toggle("on",x===b));$("#flt-list").innerHTML=fleetListHTML(equip);});
  $$("[data-fau]",el).forEach(b=>b.addEventListener("click",()=>{const s=load(LS_FAU,{});$("#fau-ex").value=(s.ex||"").replace("%","");$("#fau-dt").value=(s.dt||"").replace("%","");openSheet("sheet-fau");}));
}
$("#fau-save").addEventListener("click",()=>{
  const s={};[["ex","#fau-ex"],["dt","#fau-dt"]].forEach(([k,id])=>{const v=$(id).value.trim().replace(/[^0-9.]/g,"");if(v!=="")s[k]=v+"%";});
  save(LS_FAU,s);closeSheets();renderView();toast("Availability saved");
});

/* ---------- Planning (weekly tracker + meeting intel + actions) ---------- */
function plKt(n){return n==null?"–":(n/1000).toFixed(1)+"k";}
function plPct(a,b){return b>0?Math.round(a/b*100):0;}
function plCls(p,hi,lo){return p>=hi?"good":p>=lo?"warn":"bad";}
function plBridgeSVG(steps){
  const W=340,H=190,pL=6,pR=6,pT=20,pB=34;
  let run=0;const bars=steps.map(s=>{if(s.kind==="total"){run=s.value;return{lo:0,hi:s.value,s,tot:true};}const a=run;run+=s.value;return{lo:Math.min(a,run),hi:Math.max(a,run),s};});
  const max=Math.max(...bars.map(b=>b.hi))*1.05||1,bw=(W-pL-pR)/bars.length,y=v=>pT+(1-v/max)*(H-pT-pB);
  let o=`<line x1="${pL}" y1="${y(0)}" x2="${W-pR}" y2="${y(0)}" stroke="var(--line-2)"/>`;
  bars.forEach((b,i)=>{
    const x=pL+i*bw+bw*.14,w=bw*.72,col=b.tot?"var(--series)":(b.s.value>=0?"var(--good-fill)":"var(--bad-fill)");
    const lab=b.tot?plKt(b.s.value):signed(b.s.value,plKt),words=String(b.s.label).split(" ");
    o+=`<rect x="${x.toFixed(1)}" y="${y(b.hi).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(2,y(b.lo)-y(b.hi)).toFixed(1)}" rx="3" fill="${col}"/>`;
    o+=`<text class="lab" x="${(x+w/2).toFixed(1)}" y="${(y(b.hi)-5).toFixed(1)}" text-anchor="middle" style="font-size:8.500px">${lab}</text>`;
    o+=`<text x="${(x+w/2).toFixed(1)}" y="${H-21+(i%2)*11}" text-anchor="middle" style="font-size:8px">${esc(words.slice(0,2).join(" "))}</text>`;
    o+=`<rect class="hit" x="${(pL+i*bw).toFixed(1)}" y="${pT}" width="${bw.toFixed(1)}" height="${H-pT-pB}" data-tip="${esc(b.s.label)}|${b.tot?fmtInt(b.s.value):signed(b.s.value,fmtInt)} t"/>`;
  });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bridge from planned to actual tonnes">${o}</svg></div>`;
}
function plPvaCard(pv){
  if(!pv)return "";
  const fmt=(v,u)=>v==null?"–":u==="t"?plKt(v):u==="kt"?v.toFixed(0)+"k":fmtInt(v);
  const one=(l,o,note)=>{const p=plPct(o.wtdAct,o.wtdPlan),c=plCls(p,100,85);
    return `<div class="sbar"><div class="rowline"><span>${l}${note?` <span class="chip">${note}</span>`:""}</span><span><b>${fmt(o.wtdAct,o.unit)}</b> of ${fmt(o.wtdPlan,o.unit)}${o.unit==="m"?" m":" t"} · <b class="${c}">${p}%</b></span></div><div class="bar"><i class="${c}" style="width:${Math.min(100,p)}%"></i></div></div>`;};
  const cell=(a,pl,u)=>{if(a==null)return `<td>–/${fmt(pl,u)}</td>`;const v=a-pl;return `<td>${fmt(a,u)}/${fmt(pl,u)} <span class="${v<0?"bad":"good"}">${signed(v,x=>fmt(x,u))}</span></td>`;};
  const rows=pv.days.map(d=>d.done?`<tr><td>${esc(d.dow)}</td>${cell(d.actT,d.planT,"t")}${cell(d.actDrillM,d.planDrillM,"m")}${cell(d.estBlastKt,d.planBlastKt,"kt")}</tr>`
    :`<tr class="muted"><td>${esc(d.dow)}</td><td>plan ${fmt(d.planT,"t")}</td><td>plan ${fmt(d.planDrillM,"m")}</td><td>plan ${fmt(d.planBlastKt,"kt")}</td></tr>`).join("");
  return `<div class="card">${one("Mining",pv.mining)}${one("Drilling",pv.drilling)}${one("Blasting",pv.blasting,"est.")}
    <details class="more"><summary>Day by day</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Mined act/plan</th><th>Drilled m</th><th>Blasted t*</th></tr></thead><tbody>${rows}</tbody></table></div></details>
    <p class="note">Plan = Maaden weekly plan. Mining and drilling actuals from the Client Meeting Report. *Blasted is an estimate (change in broken stock + tonnes mined), compared only on days it can be worked out. Week plan: ${fmt(pv.mining.weekPlan,"t")} t mined · ${fmtInt(pv.drilling.weekPlan)} m drilled · ${fmt(pv.blasting.weekPlan,"kt")} t blasted.</p></div>`;
}
function plOreWasteCard(ow){
  const one=(l,o)=>{const p=plPct(o.actual,o.plan),c=plCls(p,100,85);return `<div class="sbar"><div class="rowline"><span>${l}</span><span><b>${plKt(o.actual)}</b> of ${plKt(o.plan)} t · <b class="${c}">${p}%</b></span></div><div class="bar"><i class="${c}" style="width:${Math.min(100,p)}%"></i></div></div>`;};
  const rows=ow.daily.filter(d=>d.status==="complete"||d.actOre>0).map(d=>{
    const vo=(d.actOre||0)-(d.planOre||0),vw=(d.actWaste||0)-(d.planWaste||0);
    return `<tr><td>${esc(d.dow)}</td><td>${plKt(d.actOre)}/${plKt(d.planOre)}</td><td class="${vo<0?"bad":"good"}">${signed(vo,plKt)}</td><td>${plKt(d.actWaste)}/${plKt(d.planWaste)}</td><td class="${vw<0?"bad":"good"}">${signed(vw,plKt)}</td></tr>`;}).join("");
  return `<div class="card">${one("Ore (week to date)",ow.ore)}${one("Waste (week to date)",ow.waste)}
    <details class="more"><summary>Day by day</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Ore act/plan</th><th>Var</th><th>Waste act/plan</th><th>Var</th></tr></thead><tbody>${rows}</tbody></table></div></details></div>`;
}
function plEquipCard(eq,next){
  const units=eq.map(u=>{const p=plPct(u.actT,u.planT),c=plCls(p,95,70);
    return `<div class="act"><div class="rowline"><span class="unit" style="color:var(--ink)">${esc(u.unit)}</span><span><b>${plKt(u.actT)}</b> / ${plKt(u.planT)} t · <b class="${c}">${p}%</b></span></div>
      <div class="bar thin"><i class="${c}" style="width:${Math.min(100,p)}%"></i></div>
      <small style="display:block">${u.opH} h run of ${u.planH} planned · breakdown ${u.bdH} h · standby ${u.standbyH} h</small>
      <small style="display:block">Planned ${esc((u.planBlocks||[]).join(", ")||"–")} · Dug ${esc(u.dugBlocks||"–")}</small></div>`;}).join("");
  const nx=(next||[]).map(d=>`<tr><td>${esc(d.dow)}</td><td>${plKt(d.planT)}</td><td class="l">${Object.entries(d.ex||{}).map(([k,v])=>`<span class="unit">${esc(k.replace("EX-",""))}</span> ${esc(v.blocks)}`).join(" · ")}</td></tr>`).join("");
  return `<div class="card">${units}</div>`+(nx?`<div class="card"><div class="eyebrow">Rest of week plan</div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Plan t</th><th style="text-align:left">Excavator: block (kt)</th></tr></thead><tbody>${nx}</tbody></table></div></div>`:"");
}
function plRateCard(r){
  const mx=Math.max(r.required,r.current,r.planPerDay)||1,gap=r.required-r.current,short=r.projectedWeek-r.weekPlan;
  const bar=(l,v,c)=>`<div class="sbar"><div class="rowline"><span>${l}</span><b>${fmtInt(v)} t/day</b></div><div class="bar thin"><i class="${c}" style="width:${(v/mx*100).toFixed(0)}%"></i></div></div>`;
  return `<div class="card"><div style="display:flex;justify-content:space-between;gap:12px;margin-bottom:4px"><div><div class="eyebrow">Required rate</div><div class="big ${gap>0?"bad":"good"}" style="font-size:1.7rem">${fmtInt(r.required)}</div></div><div style="text-align:right"><div class="eyebrow">Current average</div><div class="big" style="font-size:1.7rem">${fmtInt(r.current)}</div></div></div>
    ${bar("Current average (days done)",r.current,"")}${bar("Plan per remaining day",r.planPerDay,"mute")}${bar("Required to land the week",r.required,gap>0?"bad":"good")}
    <p class="note">Need <b class="${gap>0?"bad":"good"}">${signed(gap,fmtInt)} t/day</b> versus current pace over ${r.restDays} remaining weighted days (Fri = half). At the current pace the week lands <b class="${short<0?"bad":"good"}">${fmtInt(r.projectedWeek)} t</b> vs ${fmtInt(r.weekPlan)} t plan (<b class="${short<0?"bad":"good"}">${signed(short,fmtInt)} t</b>).</p></div>`;
}
function plMeetings(ms){
  const intel=ms.filter(m=>m.decisions),rest=ms.filter(m=>!m.decisions);
  let h=intel.map((m,i)=>`<details class="card mtg" ${i===0?"open":""}><summary><span>${esc(fmtDay(m.date,{day:"numeric",month:"short"}))} · ${esc(m.title)}</span><span class="chip info">${m.actions} actions</span></summary>
    <p class="note" style="font-size:.84rem;color:var(--ink-2)">${esc(m.headline)}</p><h4>Decisions</h4><ul>${m.decisions.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>${(m.questions||[]).length?`<h4>Open questions</h4><ul>${m.questions.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
    <p class="note"><a href="${esc(m.url)}" target="_blank" rel="noopener">Open in Notion ↗</a></p></details>`).join("");
  if(rest.length)h+=`<details class="more" style="margin:-4px 2px 12px"><summary>${rest.length} earlier meeting${rest.length===1?"":"s"} this week</summary><div class="list" style="margin-top:8px">${rest.map(m=>`<a class="row" href="${esc(m.url)}" target="_blank" rel="noopener"><div class="bd"><div class="t">${esc(m.title)}</div><div class="d">${esc(fmtDay(m.date))} · ${esc(m.type)}</div></div><span class="chev">${icon("right")}</span></a>`).join("")}</div></details>`;
  return h;
}
let actFilter="due",actQuery="";
function plActionsListHTML(acts){
  const open=acts.filter(a=>a.status!=="Done"),t=todayStr(),q=actQuery.trim().toLowerCase();
  const sets={due:open.filter(a=>a.overdue||((a.deadline||a.do)&&(a.deadline||a.do)<=t)),flight:open.filter(a=>a.status!=="Inbox"&&!a.overdue),inbox:open.filter(a=>a.status==="Inbox"&&!a.overdue),all:open};
  const list=(sets[actFilter]||open).filter(a=>!q||(a.name+" "+(a.owner||"")).toLowerCase().includes(q));
  return list.length?`<div class="card">${list.map(actionHTML).join("")}</div>`:`<div class="card">${emptyHTML("inspect","Nothing here",actFilter==="due"?"No actions are due or overdue.":"")}</div>`;
}
function plActions(acts){
  const open=acts.filter(a=>a.status!=="Done"),od=open.filter(a=>a.overdue).length,inbox=open.filter(a=>a.status==="Inbox"&&!a.overdue).length,urg=open.filter(a=>a.urgent).length,t=todayStr();
  const due=open.filter(a=>a.overdue||((a.deadline||a.do)&&(a.deadline||a.do)<=t)).length,flight=open.filter(a=>a.status!=="Inbox"&&!a.overdue).length;
  const st=(n,l,c)=>`<div class="tile ${c||""}"><div class="l">${l}</div><div class="v">${n}</div></div>`;
  return `<div class="tiles four">${st(open.length,"Open")}${st(od,"Overdue",od?"bad":"good")}${st(inbox,"Untriaged")}${st(urg,"Urgent",urg?"bad":"")}</div>
    <div class="search">${icon("search")}<input class="inp" id="act-q" type="search" placeholder="Search actions or owner" value="${esc(actQuery)}" autocomplete="off" /></div>
    <div class="filters" id="act-f">${[["due","Due & overdue "+due],["flight","In flight "+flight],["inbox","Inbox "+inbox],["all","All open "+open.length]].map(([k,l])=>`<button class="filt ${k===actFilter?"on":""}" data-f="${k}">${l}</button>`).join("")}</div>
    <div id="act-list">${plActionsListHTML(acts)}</div>`;
}
function renderPlanning(el){
  const d=DATA.planning;
  if(!d){el.innerHTML=emptyHTML("dash","No planning data yet","The weekly planning sync hasn't reached this device.");return;}
  const w=d.week||{},r=d.rates||{},sec=(t,m)=>`<div class="sect"><h2>${t}</h2>${m?`<span class="meta">${m}</span>`:""}</div>`;
  const p=r.pct||0;
  let h=`<div class="card"><div class="eyebrow">Week ${w.no} to date · ${w.daysDone} day${w.daysDone===1?"":"s"} complete</div>
    <div class="big" style="margin:4px 0 2px">${fmtInt(r.wtdActual||0)}<small>of ${fmtInt(r.wtdPlan||0)} t</small></div>
    <div class="rowline" style="margin-bottom:8px"><b class="${p>=100?"good":"bad"}">${p>=100?"▲":"▼"} ${signed((r.wtdActual||0)-(r.wtdPlan||0),fmtInt)} t vs plan (${p}%)</b></div>
    <div class="bar"><i class="${p>=100?"good":"bad"}" style="width:${Math.min(100,(r.wtdActual||0)/(r.weekPlan||1)*100).toFixed(1)}%"></i><span class="mark" style="left:${Math.min(100,(r.wtdPlan||0)/(r.weekPlan||1)*100).toFixed(1)}%"></span></div>
    <div class="rowline"><span>Week plan ${fmtInt(r.weekPlan||0)} t</span><span>${w.missing&&w.missing.length?w.missing.length+" data item(s) missing":""}</span></div></div>`;
  if(d.bridge)h+=sec("Plan → actual bridge","tonnes")+`<div class="card">${plBridgeSVG(d.bridge)}<p class="note">Green adds, red costs tonnes versus plan. Reconcile closes the bridge to the official Client Meeting Report total.</p></div>`;
  if(d.planVsActual)h+=sec("Mining, drilling, blasting","week to date")+plPvaCard(d.planVsActual);
  if(d.oreWaste)h+=sec("Ore / waste")+plOreWasteCard(d.oreWaste);
  if(d.equipment)h+=sec("Equipment vs plan")+plEquipCard(d.equipment,d.nextDays);
  if(d.rates)h+=sec("Current vs required rate")+plRateCard(r);
  if(d.meetings)h+=sec("Meeting intelligence")+plMeetings(d.meetings);
  if(d.actions)h+=sec("Action tracker")+plActions(d.actions);
  h+=`<p class="note c">Production data ${esc((d.generatedAt||"").slice(0,16).replace("T"," "))} · Notion snapshot ${esc((d.notionAsOf||"").slice(0,16).replace("T"," "))}</p>`;
  el.innerHTML=h;
  if(d.actions){
    $("#act-q").addEventListener("input",e=>{actQuery=e.target.value;$("#act-list").innerHTML=plActionsListHTML(d.actions);});
    $("#act-f").addEventListener("click",e=>{const b=e.target.closest(".filt");if(!b)return;actFilter=b.dataset.f;$$(".filt",$("#act-f")).forEach(x=>x.classList.toggle("on",x===b));$("#act-list").innerHTML=plActionsListHTML(d.actions);});
  }
}

/* ---------- Safety ---------- */
let tbShift=0;
function daysSince(dstr){if(!dstr)return null;return Math.max(0,Math.floor((new Date()-parseD(dstr))/86400000));}
function renderSafety(el){
  const inc=localStorage.getItem(LS_INCIDENT)||"",ds=daysSince(inc);
  const n=TOOLBOX.length,idx=(((dayOfYear()+tbShift)%n)+n)%n,tb=TOOLBOX[idx];
  let h=`<div class="card since"><div class="big${ds==null?" muted":""}"${ds==null?' style="color:var(--ink-3)"':""}>${ds==null?"–":ds}</div><div class="eyebrow" style="margin-top:6px">Days since last recordable</div>
    <input class="inp" type="date" id="saf-date" value="${esc(inc)}" max="${todayStr()}" aria-label="Date of last recordable incident" />${ds==null?'<p class="note">Set the date of the last recordable incident.</p>':""}</div>`;
  h+=`<div class="sect"><h2>${tbShift===0?"Today's toolbox talk":"Toolbox talk"}</h2><span class="meta">${idx+1} of ${n}</span></div>
    <div class="card"><div class="lede" style="font-size:1.15rem">${esc(tb.t)}</div><div class="prose"><ul>${tb.p.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>
    <div class="btn-row" style="margin-top:14px"><button class="btn alt sm" id="tb-prev" aria-label="Previous talk">${icon("left")}</button><button class="btn sm" id="tb-copy" style="flex:4">Copy for crew brief</button><button class="btn alt sm" id="tb-next" aria-label="Next talk">${icon("right")}</button></div></div>`;
  h+=`<div class="sect"><h2>Life Saving Rules</h2><span class="meta">${LSR9.length}</span></div><div class="list">${LSR9.map((r,i)=>`<div class="row"><span class="n">${i+1}</span><div class="bd"><div class="t">${esc(r[0])}</div><div class="d">${esc(r[1])}</div></div></div>`).join("")}</div>`;
  const sops=LSR_SOP_SECTIONS.filter(s=>s.key.indexOf("sop_")===0);
  if(sops.length){
    h+=`<div class="sect"><h2>SOPs — key points</h2><a href="#inspect/lsr">Run the check</a></div>`;
    sops.forEach(s=>{h+=`<details class="card mtg"><summary><span>${esc(s.title.replace(/^SOP — /,""))}</span><span class="chev muted">${icon("right")}</span></summary><div class="prose" style="margin-top:10px"><ul>${((s.subs[0]&&s.subs[0].items)||[]).map(it=>`<li>${esc(it)}</li>`).join("")}</ul></div></details>`;});
  }
  el.innerHTML=h;
  $("#saf-date").addEventListener("change",e=>{localStorage.setItem(LS_INCIDENT,e.target.value);renderSafety(el);});
  $("#tb-prev").addEventListener("click",()=>{tbShift--;renderSafety(el);});
  $("#tb-next").addEventListener("click",()=>{tbShift++;renderSafety(el);});
  $("#tb-copy").addEventListener("click",()=>copyText(`Toolbox Talk — ${tb.t}\n\n${tb.p.map(x=>"• "+x).join("\n")}\n\n(${todayStr()} — ${SUPER_NAME}, ${SUPER_ROLE})`,"Toolbox talk copied"));
}
