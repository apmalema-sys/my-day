"use strict";
/* My Day — blast overspill calculator (open-edge blast estimator).
   Forecasts overspill, edge cleaning, ramp closure and resources for a planned blast on an open edge.
   Factors come from the overspill study on the ramp below 830 level (two open-edge blasts,
   24-Dec and 27-Dec-2026). They are the means of the two blasts and can be changed on the device
   after a new study. Loaded before field.js (which boots the app). */

const LS_BLAST="myday.overspill.v1";

ICONS.blast='<path d="M12 2.5 13.8 8l5-2.6-2.6 5 5.3 1.6-5.3 1.6 2.6 5-5-2.6L12 21.5 10.200 16l-5 2.600 2.600-5L2.500 12l5.300-1.600-2.600-5 5 2.600z"/>';

/* Study factors. Rates are for the CAT 6020 (the machine used in the study); other machines are
   scaled by their dispatch target rate. */
const BLAST_F0={
  factor:(9579/113508+4433/50904)/2*100, // overspill, % of blast volume (8.4% and 8.7%)
  perM:(9579/220+4433/85)/2,             // overspill per metre of crest, BCM/m (43.5 and 52.2)
  edge:1/((11.75/220+5/85)/2),           // edge cleaning, m of crest per excavator hour (18.7 and 17.0)
  slot:((9579-1705)/37.5+4433/22.5)/2,   // mining rate with stops, BCM per slot hour (210 and 197)
  elapsed:(9579/65+4433/26.1)/2,         // clean-up progress, BCM per elapsed hour
  trucks:4.47,                           // dump trucks per loaded hour
  density:2.7,                           // t per BCM
  shiftH:11                              // slot hours per shift
};
const BLAST_FACTORS=[
  ["factor","Overspill factor (% of blast)","8.4% and 8.7% on the two blasts",2],
  ["perM","Overspill per metre of crest (BCM/m)","43.5 and 52.2, crests of 220 m and 85 m",1],
  ["edge","Edge cleaning, CAT 6020 (m per excavator hour)","18.7 and 17.0",1],
  ["slot","Mining rate with stops, CAT 6020 (BCM per slot hour)","210 and 197. While loading only: 277 and 261",1],
  ["elapsed","Clean-up progress, CAT 6020 (BCM per elapsed hour)","9,579 BCM in 65 h and 4,433 BCM in 26.1 h",1],
  ["trucks","Dump trucks per loaded hour, CAT 6020","Mean of the logged shifts",2],
  ["density","Density (t/BCM)","Dispatch report setup",2],
  ["shiftH","Slot hours per shift","12 slots, meal hour excluded",1]
];
const BLAST_MACHINES=[["CAT 6020",400],["PC 2000",400],["CAT 6015",310],["PC 1250",260]]; // dispatch target BCM/h
const BLAST_REF=400; // target rate of the study machine

let blastSt=Object.assign({vol:"",crest:"",edgeM:"CAT 6020",n:"1",loadM:"CAT 6020",when:"",f:{}},load(LS_BLAST,{}));
if(!blastSt.f||typeof blastSt.f!=="object")blastSt.f={};

function blastFactor(k){const v=numOrNull(blastSt.f[k]);return v!=null&&v>0?v:BLAST_F0[k];}
function blastTarget(name){const m=BLAST_MACHINES.find(x=>x[0]===name);return m?m[1]:BLAST_REF;}

/* Pure calculation: inputs + factors -> forecast. Returns null until there is a blast volume. */
function blastCalc(s){
  const vol=numOrNull(s.vol),crest=numOrNull(s.crest);
  if(vol==null||vol<=0)return null;
  const F={};Object.keys(BLAST_F0).forEach(k=>F[k]=blastFactor(k));
  const n=Math.max(1,Math.round(numOrNull(s.n)||1));
  const tEdge=blastTarget(s.edgeM),tLoad=blastTarget(s.loadM),rEdge=tEdge/BLAST_REF,rLoad=tLoad/BLAST_REF;
  const bcm=vol*F.factor/100;
  const r={vol,crest:crest>0?crest:null,n,tEdge,tLoad,F,bcm,tons:bcm*F.density};
  r.loadH=bcm/(F.slot*rLoad);            // slot hours on the ramp
  r.shifts=r.loadH/F.shiftH;
  r.cleanH=bcm/(F.elapsed*rLoad);        // elapsed, first to last load
  r.trucks=F.trucks*rLoad;
  r.truckH=r.loadH*r.trucks;
  r.belowBcm=Math.max(0,tLoad*r.loadH-bcm);
  if(r.crest){
    r.crossBcm=r.crest*F.perM;
    r.edgeMH=r.crest/(F.edge*rEdge);     // excavator hours on the crest
    r.edgeH=r.edgeMH/n;
    r.closedH=r.edgeH+r.cleanH;
    r.lostBcm=r.edgeMH*tEdge;
  }
  const t0=s.when?new Date(s.when).getTime():NaN;
  if(!isNaN(t0)){r.t0=t0;if(r.crest){r.safeAt=t0+r.edgeH*3600000;r.openAt=t0+r.closedH*3600000;}}
  return r;
}

const blastH=h=>h==null?"—":h.toFixed(1)+" h";
const blastN=(v,d)=>v==null?"—":d?v.toFixed(d):fmtInt(v);
function blastWhen(ms){return ms==null?null:new Date(ms).toLocaleString("en-AU",{weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false});}
function blastDays(h){return h==null?"":(h/24).toFixed(1)+" days";}

function blastResultsHTML(){
  const r=blastCalc(blastSt);
  if(!r)return emptyHTML("blast","Enter the blast volume","Add the planned shot above — the forecast updates as you type.");
  const kv=(k,v,sub)=>`<div class="kv"><span class="k">${k}${sub?`<small>${sub}</small>`:""}</span><span class="v">${v}</span></div>`;
  const needCrest=`<p class="note">Enter the crest length to forecast edge cleaning and the ramp closure.</p>`;
  const safe=blastWhen(r.safeAt),open=blastWhen(r.openAt);
  let h=`<div class="card"><div class="cyc-metrics" style="margin-top:2px">
      <div><b>${fmtInt(r.bcm)}</b><span>BCM overspill</span></div>
      <div><b>${r.crest?r.edgeH.toFixed(1):"—"}</b><span>h edge cleaning</span></div>
      <div><b>${r.shifts.toFixed(1)}</b><span>clean-up shifts</span></div>
      <div><b class="${r.crest?"warn":""}">${r.crest?r.closedH.toFixed(0):"—"}</b><span>h ramp closed</span></div>
    </div>
    ${r.crest?`<div class="rowline"><span>${open?"Ramp forecast open":"Ramp closed, blast to open"}</span><b>${open?esc(open):blastDays(r.closedH)}</b></div>`:needCrest}</div>`;

  h+=`<div class="sect"><h2>Overspill</h2></div><div class="card">
    ${kv("Expected overspill",fmtInt(r.bcm)+" BCM",fmtInt(r.vol)+" BCM × "+r.F.factor.toFixed(1)+"%")}
    ${kv("Expected overspill",fmtInt(r.tons)+" t","BCM × "+r.F.density.toFixed(2))}
    ${kv("Cross-check by crest length",r.crest?fmtInt(r.crossBcm)+" BCM":"—",r.crest?fmtInt(r.crest)+" m × "+r.F.perM.toFixed(1)+" BCM/m":"Needs the crest length")}</div>`;

  h+=`<div class="sect"><h2>Making the crest safe</h2></div><div class="card">
    ${kv("Edge cleaning, excavator hours",blastH(r.edgeMH),"Crest length ÷ edge cleaning rate")}
    ${kv("Edge cleaning, elapsed",blastH(r.edgeH),r.n+" machine"+(r.n===1?"":"s")+" on the edge")}
    ${kv("Crest safe, loading can start",safe?esc(safe):r.crest?"Blast + "+blastH(r.edgeH):"—",safe?"Blast time + edge cleaning":"")}</div>`;

  h+=`<div class="sect"><h2>Mining the overspill</h2></div><div class="card">
    ${kv("Loading time on the ramp",blastH(r.loadH),"Overspill ÷ mining rate with stops")}
    ${kv("Clean-up shifts, one loading machine",r.shifts.toFixed(1),"Loading hours ÷ "+blastN(r.F.shiftH,r.F.shiftH%1?1:0)+" slot hours")}
    ${kv("Clean-up elapsed time",blastH(r.cleanH)+" · "+blastDays(r.cleanH),"First to last load, day and night shift")}</div>`;

  h+=`<div class="sect"><h2>Access</h2></div><div class="card">
    ${kv("Ramp closed, blast to open",r.crest?blastH(r.closedH)+" · "+blastDays(r.closedH):"—","Edge cleaning + clean-up elapsed time")}
    ${kv("Ramp forecast open",open?esc(open):r.crest?"Blast + "+blastH(r.closedH):"—",open?"":"Add the blast date and time for a clock time")}</div>`;

  h+=`<div class="sect"><h2>Resources</h2></div><div class="card">
    ${kv("Edge cleaning",r.n+" × "+esc(blastSt.edgeM))}
    ${kv("Loading on the ramp","1 × "+esc(blastSt.loadM),"Day and night shift")}
    ${kv("Dump trucks on the ramp",r.trucks.toFixed(1),"Per loaded hour")}
    ${kv("Dump truck hours",fmtInt(r.truckH),"Loading hours × trucks")}
    ${kv("Support equipment","Dozer + rock breaker","Boulders or a confined face in 62–79% of loading hours")}</div>`;

  h+=`<div class="sect"><h2>Effect on output</h2></div><div class="card">
    ${kv("Not loaded during edge cleaning",r.crest?fmtInt(r.lostBcm)+" BCM · "+fmtInt(r.lostBcm*r.F.density)+" t":"—","Excavator hours × "+r.tEdge+" BCM/h target")}
    ${kv("Below target during clean-up",fmtInt(r.belowBcm)+" BCM · "+fmtInt(r.belowBcm*r.F.density)+" t",r.tLoad+" BCM/h target × loading hours, less overspill")}</div>`;
  return h;
}

function blastReport(){
  const r=blastCalc(blastSt);if(!r)return "";
  const safe=blastWhen(r.safeAt),open=blastWhen(r.openAt),d=r.F.density;
  let md=`# Open-edge blast estimate\n\n**Prepared:** ${stampNow()} — ${SUPER_NAME}\n\n## Inputs\n`;
  md+=`- Blast volume: ${fmtInt(r.vol)} BCM\n- Crest length on the open edge: ${r.crest?fmtInt(r.crest)+" m":"not entered"}\n- Edge cleaning: ${r.n} × ${blastSt.edgeM}\n- Loading the overspill: 1 × ${blastSt.loadM}\n- Blast: ${r.t0?blastWhen(r.t0):"date and time not set"}\n\n`;
  md+=`## Overspill\n- Expected overspill: ${fmtInt(r.bcm)} BCM (${fmtInt(r.tons)} t) at ${r.F.factor.toFixed(1)}% of the blast\n`;
  if(r.crest)md+=`- Cross-check by crest length: ${fmtInt(r.crossBcm)} BCM\n`;
  md+=`\n## Access\n`;
  if(r.crest)md+=`- Edge cleaning: ${blastH(r.edgeMH)} excavator time, ${blastH(r.edgeH)} elapsed\n- Crest safe, loading can start: ${safe||"blast + "+blastH(r.edgeH)}\n`;
  md+=`- Loading on the ramp: ${blastH(r.loadH)} (${r.shifts.toFixed(1)} shifts, one machine)\n- Clean-up elapsed: ${blastH(r.cleanH)} (${blastDays(r.cleanH)})\n`;
  if(r.crest)md+=`- Ramp closed, blast to open: ${blastH(r.closedH)} (${blastDays(r.closedH)})\n- Ramp forecast open: ${open||"blast + "+blastH(r.closedH)}\n`;
  md+=`\n## Resources\n- Dump trucks on the ramp: ${r.trucks.toFixed(1)} per loaded hour (${fmtInt(r.truckH)} truck hours)\n- Support: dozer + rock breaker\n\n## Effect on output\n`;
  if(r.crest)md+=`- Not loaded during edge cleaning: ${fmtInt(r.lostBcm)} BCM (${fmtInt(r.lostBcm*d)} t)\n`;
  md+=`- Below target during clean-up: ${fmtInt(r.belowBcm)} BCM (${fmtInt(r.belowBcm*d)} t)\n\n`;
  md+=`_First estimate from the overspill study (two open-edge blasts, Dec 2026). Keep the access closed until the crest is confirmed safe._\n`;
  return md;
}

EYEBROW.overspill=()=>"Open-edge blast estimator";
RENDER.overspill=function(){
  const el=$("#view-overspill");
  if(el.contains(document.activeElement)&&["INPUT","SELECT"].includes(document.activeElement.tagName))return;
  const s=blastSt,opts=sel=>BLAST_MACHINES.map(([m])=>`<option${m===sel?" selected":""}>${m}</option>`).join("");
  const changed=Object.keys(s.f).some(k=>numOrNull(s.f[k])!=null);
  el.innerHTML=`<div class="card">
      <div class="row2">
        <div class="field"><label for="bl-vol">Blast volume (BCM)</label><input id="bl-vol" data-bl="vol" type="number" inputmode="decimal" min="0" placeholder="e.g. 100000" value="${esc(s.vol)}" /></div>
        <div class="field"><label for="bl-crest">Crest length (m)</label><input id="bl-crest" data-bl="crest" type="number" inputmode="decimal" min="0" placeholder="e.g. 150" value="${esc(s.crest)}" /></div>
      </div>
      <div class="row2">
        <div class="field"><label for="bl-edgem">Edge cleaning machine</label><select id="bl-edgem" data-bl="edgeM">${opts(s.edgeM)}</select></div>
        <div class="field"><label for="bl-n">Machines on the edge</label><input id="bl-n" data-bl="n" type="number" inputmode="numeric" min="1" step="1" value="${esc(s.n)}" /></div>
      </div>
      <div class="row2">
        <div class="field" style="margin-bottom:0"><label for="bl-loadm">Loading machine</label><select id="bl-loadm" data-bl="loadM">${opts(s.loadM)}</select></div>
        <div class="field" style="margin-bottom:0"><label for="bl-when">Blast date and time</label><input id="bl-when" data-bl="when" type="datetime-local" value="${esc(s.when)}" /></div>
      </div>
    </div>
    <div id="bl-results">${blastResultsHTML()}</div>
    <div class="actions"><button class="btn" id="bl-share">Send to CoWork</button><button class="btn alt" id="bl-copy">Copy estimate</button><button class="btn alt" id="bl-plan">Add to handover plan</button><button class="btn danger" id="bl-clear">Clear inputs</button></div>
    <div class="card"><details class="more"${changed?" open":""}><summary style="padding-top:0">Study factors</summary>
      <p class="note" style="margin:8px 0 12px">Means of the two studied blasts. Change only after a new study; leave a field blank to use the study value.</p>
      ${BLAST_FACTORS.map(([k,l,basis,dp])=>`<div class="field"><label for="bl-f-${k}">${l}</label><input id="bl-f-${k}" data-blf="${k}" type="number" inputmode="decimal" min="0" step="any" placeholder="${BLAST_F0[k].toFixed(dp)}" value="${esc(s.f[k]==null?"":s.f[k])}" /><p class="note" style="margin-top:5px">Study: ${BLAST_F0[k].toFixed(dp)} · ${basis}</p></div>`).join("")}
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Machine</th><th>Target BCM/h</th><th>× CAT 6020</th></tr></thead><tbody>${BLAST_MACHINES.map(([m,t])=>`<tr><td>${m}</td><td>${t}</td><td>${(t/BLAST_REF).toFixed(2)}</td></tr>`).join("")}</tbody></table></div>
      <button class="btn alt sm" id="bl-reset" style="margin-top:12px"${changed?"":" hidden"}>Reset to study values</button>
    </details></div>
    <p class="note c">Basis: overspill study, ramp below 830 level — two open-edge blasts, 24 and 27 Dec 2026. Dispatch tally at 31 BCM per load, not surveyed. Elapsed times assume one loading machine on the ramp, day and night shift. Machines other than the CAT 6020 were not measured: their rates are the study rates scaled by dispatch target rate. Treat results as a first estimate, and keep the access closed until the crest is confirmed safe.<br><b>Restricted: for production use only, JRAR ADW site.</b></p>`;
  const refresh=()=>{save(LS_BLAST,blastSt);$("#bl-results").innerHTML=blastResultsHTML();};
  const onIn=e=>{
    const t=e.target;
    if(t.dataset.bl)blastSt[t.dataset.bl]=t.value;
    else if(t.dataset.blf){if(t.value.trim()==="")delete blastSt.f[t.dataset.blf];else blastSt.f[t.dataset.blf]=t.value;$("#bl-reset").hidden=!Object.keys(blastSt.f).length;}
    else return;
    refresh();
  };
  el.oninput=onIn;el.onchange=onIn;
  $("#bl-copy").onclick=()=>{const md=blastReport();if(!md){toast("Enter the blast volume first");return;}copyText(md,"Estimate copied");};
  $("#bl-share").onclick=()=>{const md=blastReport();if(!md){toast("Enter the blast volume first");return;}shareReport("[Blast Estimate] "+(blastSt.when?blastSt.when.slice(0,10):todayStr()),md);};
  $("#bl-plan").onclick=()=>{
    const r=blastCalc(blastSt);if(!r){toast("Enter the blast volume first");return;}
    const open=blastWhen(r.openAt),safe=blastWhen(r.safeAt);
    let line=`Open-edge blast${r.t0?" "+blastWhen(r.t0):""}: ${fmtInt(r.vol)} BCM — expect ~${fmtInt(r.bcm)} BCM (${fmtInt(r.tons)} t) overspill`;
    if(r.crest)line+=`; edge cleaning ${blastH(r.edgeH)} with ${r.n} × ${blastSt.edgeM}${safe?" (crest safe ~"+safe+")":""}; ramp closed ~${blastH(r.closedH)} (${blastDays(r.closedH)})${open?", forecast open "+open:""}`;
    line+=`; clean-up ${r.shifts.toFixed(1)} shifts with 1 × ${blastSt.loadM}, ${r.trucks.toFixed(1)} trucks, dozer + rock breaker.`;
    ho.plan=(ho.plan&&ho.plan.trim()?ho.plan.replace(/\s+$/,"")+"\n":"")+line;saveHo();
    const f=$("#ho-plan");if(f)f.value=ho.plan;
    vibe(15);toast("Added to the handover plan","Open",()=>go("handover"));
  };
  $("#bl-clear").onclick=()=>{
    const old=JSON.stringify(blastSt);
    Object.assign(blastSt,{vol:"",crest:"",n:"1",when:""});save(LS_BLAST,blastSt);RENDER.overspill();
    toast("Inputs cleared","Undo",()=>{blastSt=JSON.parse(old);save(LS_BLAST,blastSt);renderView();});
  };
  $("#bl-reset").onclick=()=>{blastSt.f={};save(LS_BLAST,blastSt);RENDER.overspill();toast("Study values restored");};
};
