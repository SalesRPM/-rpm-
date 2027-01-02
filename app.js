
/* =============== constants =============== */
const BASE_KP = ['low','high','vf','term','conn','adsl'];
const BASE_KPIS = [
  {k:'acq', label:'Total acquisition', short:'Acquisition', unit:'lines', w:'acq'},
  {k:'low', label:'Low lines', short:'Low lines', unit:'lines'},
  {k:'high', label:'High lines', short:'High lines', unit:'lines'},
  {k:'vf', label:'VF Cash (VMT)', short:'VF Cash', unit:'lines'},
  {k:'term', label:'Terminal (EGP)', short:'Terminal', unit:'EGP', money:true, w:'term'},
  {k:'conn', label:'Connectivity points', short:'Connectivity', unit:'points', w:'conn'},
  {k:'adsl', label:'ADSL', short:'ADSL', unit:'ADSLs', dec:true, w:'adsl'}
];
let KP=BASE_KP.slice(), KPIS=BASE_KPIS.slice(), KMAP={}, WK=[], FU=[];
function rebuildKpis(){ const bx=(typeof st!=='undefined'&&st&&st.boxes)||[];
  KP=[...BASE_KP,...bx.map(b=>b.id)]; KPIS=[...BASE_KPIS,...bx.map(b=>({k:b.id,label:b.name,short:b.name,unit:b.unit||'units',money:!!b.money,w:b.id}))];
  KMAP=Object.fromEntries(KPIS.map(x=>[x.k,x])); FU=['term','conn','adsl',...bx.map(b=>b.id)]; WK=['acq',...FU];
  if(typeof st!=='undefined'&&st) WK.forEach(x=>{ if(st.set.weights[x]==null) st.set.weights[x]=0; }); }
/* =============== state and server sync =============== */
let st=null, ADMIN=false, VERSION=0, ETAG=null, DIRTY=false, SYNC='idle';
const LOCAL_KEY='rpm-local-v1';
const API=((window.RPM_CONFIG||{}).API_URL||'').trim().replace(/^PASTE_.*$/,'');
const TOKEN_KEY='rpm-admin-token', CACHE_KEY='rpm-state-cache';
const getToken=()=>{ try{ return localStorage.getItem(TOKEN_KEY)||''; }catch(e){ return ''; } };
const setToken=t=>{ try{ if(t) localStorage.setItem(TOKEN_KEY,t); else localStorage.removeItem(TOKEN_KEY); }catch(e){} };
function writeCache(j){ try{ localStorage.setItem(CACHE_KEY,JSON.stringify({version:j.version,state:j.state})); }catch(e){} }
function readCache(){ try{ const c=JSON.parse(localStorage.getItem(CACHE_KEY)||'null'); return c&&c.state?c:null; }catch(e){ return null; } }
/* POST as text/plain so the browser sends a simple request (no CORS preflight; Apps Script cannot answer one). */
async function api(action,payload){
  const r=await fetch(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(Object.assign({action,token:getToken()},payload||{}))});
  if(!r.ok) throw new Error('http '+r.status); return r.json(); }
const S = ()=>st.set;
function readLocal(){ try{ return JSON.parse(localStorage.getItem(LOCAL_KEY)||'{}')||{}; }catch(e){ return {}; } }
function writeLocal(){ try{ localStorage.setItem(LOCAL_KEY, JSON.stringify({mine:st.mine,mineStore:st.mineStore})); }catch(e){} }
function applyServer(s){
  const keep = st?{mine:st.mine,mineStore:st.mineStore}:readLocal();
  st=Object.assign({stores:[],boxes:[],areaName:'Cairo Area',agentBase:[],agentDaily:{},storeBase:{},daily:{},targets:{},prepaid:{},notes:{},owners:{},flexCap:null,finals:{},mh:null,tn:null},s);
  st.mine=keep.mine||{}; st.mineStore=keep.mineStore||{}; rebuildKpis(); }
function shared(){ const o=Object.assign({},st); delete o.mine; delete o.mineStore; return o; }
function setSync(v){ SYNC=v; if(typeof renderStatus==='function') renderStatus(); }
let pushT=null, NOTIFY=null;
function save(){ writeLocal(); if(!ADMIN) return; DIRTY=true; setSync('saving'); clearTimeout(pushT); pushT=setTimeout(push,350); }
async function push(){
  if(!ADMIN||!DIRTY) return;
  try{ const j=await api('put',{version:VERSION,state:shared()});
    if(j.code===401){ ADMIN=false; setToken(''); DIRTY=false; setSync('idle'); route(); return; }
    if(j.code===409){ setSync('conflict'); return; }
    if(!j.ok) throw new Error(j.error||'save failed');
    VERSION=j.version; DIRTY=false; setSync('saved'); setTimeout(syncStoreSnaps,300);
    if(NOTIFY){ const m=NOTIFY; NOTIFY=null; api('notify',{title:st.areaName||'RPM',message:m}).catch(()=>{}); }
  }catch(e){ setSync('offline'); clearTimeout(pushT); pushT=setTimeout(push,8000); } }
window.addEventListener('online',()=>{ if(DIRTY) push(); });
async function fetchState(){
  const r=await fetch(API+'?action=state&v='+VERSION,{cache:'no-store'}); if(!r.ok) throw new Error('http '+r.status);
  const j=await r.json(); if(j.hv!==undefined && j.hv!==HV) HIST_STALE=true; if(j.unchanged) return false; if(!j.state) throw new Error(j.error||'no state');
  VERSION=j.version; applyServer(j.state); writeCache(j); return true; }
async function checkAdmin(){ if(!getToken()){ ADMIN=false; return; } try{ const j=await api('me'); ADMIN=!!j.admin; if(!ADMIN) setToken(''); }catch(e){ ADMIN=false; } }
async function login(pw){
  try{ const j=await api('login',{password:pw}); if(!j.ok){ UI.loginErr=j.error||'Sign-in failed.'; return false; }
    setToken(j.token); ADMIN=true; UI.loginErr=''; await fetchState(); ensureSnap(); return true;
  }catch(e){ UI.loginErr='Cannot reach the server.'; return false; } }
async function logout(){ setToken(''); ADMIN=false; DIRTY=false; setSync('idle'); route(); }
/* =============== saved snapshots of each company agents file (rank and score trends) =============== */
let HIST=[], HV=-1, HIST_STALE=false, HIST_BUSY=false;
try{ const hc=JSON.parse(localStorage.getItem('rpm-hist')||'null'); if(hc&&Array.isArray(hc.snaps)){ HIST=hc.snaps; HV=hc.hv; } }catch(e){}
async function fetchHistory(){ const r=await fetch(API+'?action=history',{cache:'no-store'}); if(!r.ok) throw new Error('http '+r.status);
  const j=await r.json(); if(!Array.isArray(j.snaps)) throw new Error('bad history'); HIST=j.snaps; HV=j.hv;
  try{ localStorage.setItem('rpm-hist',JSON.stringify({hv:HV,snaps:HIST})); }catch(e){} }
async function refreshHist(){ if(HIST_BUSY||!HIST_STALE) return; HIST_BUSY=true; HIST_STALE=false;
  try{ await fetchHistory(); ensureSnap(); if(!typing()&&!DIRTY) route(); }catch(e){ } HIST_BUSY=false; }
function makeSnap(){ const AG=computeAgents(), a={}; AG.list.forEach(o=>{ a[o.key]=[Math.round(o.overall*1000),Math.round(o.comm*1000),Math.round(o.k.acq.m),o.rank,o.rankStore]; }); return {date:AG.upto,snap:{a}}; }
async function pushSnap(){ if(!ADMIN||!st.agentBase.length) return; try{ const m=makeSnap(); const j=await api('snap',{date:m.date,snap:m.snap}); if(j.ok){ HIST_STALE=true; HV=-1; refreshHist(); } }catch(e){} }
function ensureSnap(){ try{ if(!ADMIN||!st) return; if(st.agentBase&&st.agentBase.length){ const d=lastAgentDate(); if(d&&d!==st.closedOn&&!HIST.some(h=>h.d===d&&h.s&&h.s.a)) pushSnap(); } syncStoreSnaps(); }catch(e){} }
function histSeries(key){ return HIST.filter(h=>h.s&&h.s.a&&h.s.a[key]).map(h=>({d:h.d,ov:h.s.a[key][0]/1000,rank:h.s.a[key][3],rs:h.s.a[key][4]})); }
/* =============== saved store snapshots: one per date (company report date or a day of sales), kept in History next to the agents' ones =============== */
const SSn=h=>h.s&&h.s.s;
function storeSnapOf(d){ const R=computeStores(d); if(!R.T.elapsed) return null; const o={};
  R.stores.forEach(x=>{ o[x.name]={o:Math.round(x.overall*1000),c:Math.round(x.comm*1000),r:x.rank,p:Math.round(x.k.acq.proj*1000),a:Math.round(x.k.acq.m),m:Object.fromEntries(KP.map(k=>[k,Math.round(x.k[k].m)]))}; }); return o; }
let SS_BUSY=false, SS_LAST='';
async function syncStoreSnaps(){ if(!ADMIN||!st||SS_BUSY||!st.stores||!st.stores.length) return; SS_BUSY=true;
  try{ const want={}; [st.baseDate,...entryDates()].forEach(d=>{ const o=storeSnapOf(d); if(o) want[d]=o; });
    const have={}; HIST.forEach(h=>{ if(SSn(h)) have[h.d]=h.s.s; });
    const items=[], dels=[];
    Object.keys(want).forEach(d=>{ if(JSON.stringify(have[d])!==JSON.stringify(want[d])) items.push({date:d,part:'s',data:want[d]}); });
    Object.keys(have).forEach(d=>{ if(d>st.baseDate&&!want[d]) dels.push({date:d,part:'s'}); });
    const sig=JSON.stringify([items,dels]);
    if((items.length||dels.length)&&sig!==SS_LAST){ SS_LAST=sig; const j=await api('snaps',{items,dels}); if(j.ok){ HIST_STALE=true; HV=-1; refreshHist(); } }
  }catch(e){} SS_BUSY=false; }
function storeSeries(name){ return HIST.filter(h=>SSn(h)&&h.s.s[name]).map(h=>Object.assign({d:h.d},h.s.s[name])); }
function snapPrev(asOf){ let p=null; for(const h of HIST){ if(h.d<asOf&&SSn(h)) p=h; } if(!p) return null;
  return {T:{asOf:p.d},stores:st.stores.filter(x=>p.s.s[x.name]).map(x=>{ const v=p.s.s[x.name]; return {name:x.name,overall:v.o/1000,rank:v.r,k:{acq:{proj:v.p/1000}}}; })}; }
function moveOf(a){ const up=a.T.asOf; let p=null; for(const h of HIST){ if(h.d<up && h.s && h.s.a && h.s.a[a.key]) p=h; } if(!p) return null; const x=p.s.a[a.key]; return {d:p.d, rank:x[3]-a.rank, rs:x[4]-a.rankStore, ov:a.overall-x[0]/1000}; }
const moveCell = m=> !m||m.rank===0 ? '<span class="mv">–</span>' : m.rank>0 ? '<span class="mv up">▲'+m.rank+'</span>' : '<span class="mv dn">▼'+(-m.rank)+'</span>';
function spark(vals){ if(vals.length<2) return ''; const w=120,h=28,mn=Math.min(...vals),mx=Math.max(...vals),r=(mx-mn)||1;
  const pts=vals.map((v,i)=>((i/(vals.length-1))*w).toFixed(1)+','+(h-3-((v-mn)/r)*(h-6)).toFixed(1)).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true" style="vertical-align:middle"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }

/* =============== agent analysis helpers =============== */
const firstName = full=>String(full).split('-')[0].trim();
const rawAcq = o=> o.k.acq.t&&o.T.elapsed ? o.k.acq.m/o.T.elapsed*o.T.total/o.k.acq.t : 0;
/* What if this agent sells `units` more acquisition lines by month-end? Units follow the agent's own Low/High/VF mix; the app's acquisition cap rule is applied. */
function simLines(o,units){
  const k={}; Object.keys(o.k).forEach(x=>k[x]={...o.k[x]});
  if(k.acq.t && units>0){
    const ids=['low','high','vf'], mixM=ids.map(x=>o.k[x].m), totM=mixM.reduce((p,q)=>p+q,0), tg=ids.map(x=>o.k[x].t), totT=tg.reduce((p,q)=>p+q,0)||1;
    const sh=totM>0?mixM.map(v=>v/totM):tg.map(v=>v/totT);
    ids.forEach((x,i)=>{ if(k[x].t) k[x].proj+=units*sh[i]/k[x].t; });
    k.acq.proj=rawAcq(o)+units/k.acq.t;
  } else k.acq.proj=rawAcq(o);
  applyCap(k); const ov=overallOf(k); return {ov,comm:commission(ov),k}; }
function minUnitsToReach(o,target){ const f=u=>simLines(o,u).ov>=target+1e-9; if(!f(400)) return null; let lo=1,hi=400; while(lo<hi){ const mid=(lo+hi)>>1; if(f(mid)) hi=mid; else lo=mid+1; } return lo; }
function highToLift(o){ if(!o.k.acq.capped||!o.k.high.t) return null; const S_=S(); const total=whole((S_.acqLift-o.k.high.proj)*o.k.high.t-1e-9); return total>0?{total,perDay:o.T.left?whole(total/o.T.left):total}:null; }
function weekInfo(o){ const ws=weeks(o.T), eff=ws.reduce((a,w)=>a+w.ahead,0), i=ws.findIndex(w=>w.ahead>0); if(i<0||!eff) return null;
  const sp=planSplit(o.k.acq,ws,o.T), part=j=>sp[j]!=null?whole(sp[j]):0; return {cur:ws[i],curT:part(i),next:ws[i+1]||null,nextT:part(i+1),days:ws[i].ahead}; }
function prioritiesOf(o){ const w=S().weights;
  return ['acq','term','conn','adsl'].filter(x=>w[x]>0&&o.k[x].t>0&&o.k[x].proj<1).map(x=>({x,pts:w[x]*(1-o.k[x].proj)*100})).sort((a,b)=>b.pts-a.pts).slice(0,2).map(q=>{ const x=q.x, k=o.k[x];
    const ask = x==='adsl' ? n(whole(k.rem))+' ADSL by month-end' : x==='term' ? egp(Math.ceil(k.daily/1000-1e-9)*1000)+' EGP/day' : n(whole(k.daily))+' '+(UNIT[x]||KMAP[x].unit+'/day');
    return {x,pts:q.pts,ask}; }); }

/* =============== My sales additions =============== */
function rankCard(me,off,AG){
  const above=AG.list.filter(a=>a.s===off.s&&a.key!==off.key&&a.overall>me.overall+1e-9).sort((x,y)=>x.overall-y.overall)[0], mv=moveOf(off);
  let gapTxt;
  if(!above) gapTxt='You lead your store on overall.';
  else if(!me.T.left) gapTxt='The month is over.';
  else { const u=minUnitsToReach(me,above.overall), nm=esc(firstName(above.n));
    gapTxt = u===null ? `Selling more acquisition lines will not be enough to pass <b>${nm}</b>: acquisition counts up to ${pc(S().acqCap)} until High lines reach ${pc(S().acqLift)}.`
      : u>100 ? `<b>${nm}</b> is far ahead: it takes ${n(u)}+ more acquisitions by month-end to pass.`
      : `To pass <b>${nm}</b> you need <b>${n(u)} more acquisition${u===1?'':'s'}</b> by month-end.`; }
  const ser=histSeries(off.key).filter(x=>x.d<off.T.asOf).slice(-7).map(x=>x.ov).concat([off.overall]);
  const move = mv ? (mv.rank===0 ? `Same place in the area as on ${dl(mv.d)}.` : `${mv.rank>0?'Up':'Down'} <b>${Math.abs(mv.rank)}</b> place${Math.abs(mv.rank)===1?'':'s'} in the area since ${dl(mv.d)}.`) : 'Movement shows after the next company file.';
  return sec('My rank','Official company numbers',`<p class="plan-msg"><b>${off.rankStore} of ${off.storeCount}</b> in my store · <b>${off.rank} of ${AG.list.length}</b> in the area · top <b>${Math.ceil(off.rank/AG.list.length*100)}%</b> of the area</p>
    <p class="note" style="margin:6px 0 0">${gapTxt}</p>
    <p class="note" style="margin:6px 0 0">${move} ${spark(ser)}</p>`); }
function weekCard(me){ const w=weekInfo(me);
  if(!w) return sec('What I need to sell this week','',`<p class="plan-msg">${me.T.left?'No working days left this week.':'The month is over.'}</p>`);
  const perD=(t,d)=>d>0?n(whole(t/d)):'–', nd=w.next?w.next.ahead:0;
  const row=(title,sub,total,d)=>`<div class="wk"><div><b>${title}</b><div class="muted sm">${sub}</div></div><div class="wk-n"><b>${n(total)}</b> lines<div class="muted sm">about ${perD(total,d)} a day</div></div></div>`;
  return sec('What I need to sell this week','Acquisition lines (Low + High + VF Cash) I still have to sell to finish the month on target',
    row('This week',`${dow(w.cur.from)} ${dl(w.cur.from)} to ${dow(w.cur.to)} ${dl(w.cur.to)} · ${n(w.days)} working day${w.days===1?'':'s'} left`,w.curT,w.days)
    +(w.next?row('Next week',`${dl(w.next.from)} to ${dl(w.next.to)} · ${n(nd)} working day${nd===1?'':'s'}`,w.nextT,nd):'')
    +`<p class="note" style="margin:8px 0 0">The days are shared by how many working days each week has (Fridays count as half). It is the plan to reach 100% of my acquisition target.</p>`); }
function prioCard(me){ const pr=prioritiesOf(me);
  return sec('My two priorities','The KPIs where I am losing the most overall %',pr.length?tbl(['KPI',['Overall lost','num'],'What it takes'],pr.map(p=>`<tr><td class="name">${KMAP[p.x].short}</td><td class="num"><b>${p.pts.toFixed(0)}%</b></td><td class="txt">${esc(p.ask)}</td></tr>`)):'<p class="note" style="margin:0">Every KPI is on pace for 100% of target.</p>'); }
function vsCard(me,AG,off){
  const sc=v=>Math.min(v,2)/2*100;
  const rows=['acq','term','conn','adsl'].filter(x=>me.k[x].t>0).map(x=>{ const ps=AG.list.filter(a=>a.s===off.s&&a.k[x].t>0).map(a=>a.k[x].proj), avg=ps.reduce((t,v)=>t+v,0)/(ps.length||1), best=Math.max(0,...ps);
    return `<div class="vs"><span>${KMAP[x].short}</span><div class="vs-t"><div class="vs-f" style="width:${sc(me.k[x].proj)}%"></div><i class="vs-m a" style="left:${sc(avg)}%"></i><i class="vs-m b" style="left:${sc(best)}%"></i></div><b>${pc(me.k[x].proj)}</b></div>`; }).join('');
  return sec('Me against my store','Projected % of target',`${rows}<div class="vs-lg"><span><i class="d f"></i>Me</span><span><i class="d a"></i>Store average</span><span><i class="d b"></i>Best in store</span></div>`); }
/* =============== Employee screen: today, pace, month-end range, commission steps, products =============== */
const grp=(id,title,sub,body)=>`<div class="grp" id="me-${id}"><div class="grp-h"><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}</div><div class="grp-b">${body}</div></div>`;
function dailySeries(me){
  const out=[], pts=HIST.filter(h=>h.s&&h.s.a&&h.s.a[me.key]&&h.d<=st.agentBaseDate).map(h=>({d:h.d,c:h.s.a[me.key][2]})).sort((a,b)=>a.d<b.d?-1:1);
  for(let i=1;i<pts.length;i++){ let w=0,x=pts[i-1].d,g=0; while(x<pts[i].d&&g++<45){ x=addDays(x,1); w+=dayW(x); } const dl_=pts[i].c-pts[i-1].c; if(w>0&&dl_>=0) out.push({d:pts[i].d,v:dl_/w,mine:false}); }
  (me.dates||[]).forEach(d=>{ const x=st.mine[me.key][d]; out.push({d,v:(+x.low||0)+(+x.high||0)+(+x.vf||0),mine:true}); });
  return out.slice(-10); }
function scenarioOf(o,f){ const k={}; Object.keys(o.k).forEach(x=>{ const q={...o.k[x]}; if(q.t) q.proj=(q.m+f*q.run*o.T.left)/q.t; k[x]=q; }); applyCap(k); const ov=overallOf(k); return {ov,comm:commission(ov)}; }
/* 1. Today */
function todayCard(me,date,ex){
  if(!me.T.left) return sec('What to sell','The month is over',`<p class="plan-msg">No days left. Your final commission is <b>${pc(me.comm,1)}</b>.</p>`);
  const soldAcq=(+ex.low||0)+(+ex.high||0)+(+ex.vf||0), rows=[];
  const need=whole(me.k.acq.daily);
  const row=(name,goal,done,fmt)=>{ const left=Math.max(0,goal-done), p=goal>0?Math.min(1,done/goal):1;
    return `<div class="td"><div class="td-t"><span>${name}</span><b>${left>0?fmt(left)+' to go':'Done ✓'}</b></div><div class="td-b"><i style="width:${p*100}%"></i></div><div class="td-s">Target ${fmt(goal)}${done?` · added ${fmt(done)}`:''}</div></div>`; };
  if(me.k.acq.t) rows.push(row('Acquisition',need,soldAcq,v=>n(v)+' lines'));
  if(me.k.term.t) rows.push(row('Terminal',Math.ceil(me.k.term.daily/1000-1e-9)*1000,+ex.term||0,v=>egp(v)+' EGP'));
  if(me.k.conn.t) rows.push(row('Connectivity',whole(me.k.conn.daily),+ex.conn||0,v=>n(v)+' pts'));
  if(me.k.adsl.t){ const r=whole(me.k.adsl.rem); rows.push(r>0?`<div class="td"><div class="td-t"><span>ADSL</span><b>${n(r)} left this month</b></div><div class="td-s">${exAd(ex)}Every ADSL counts, even if it is only one today</div></div>`:`<div class="td"><div class="td-t"><span>ADSL</span><b>Target reached ✓</b></div></div>`); }
  return sec('What to sell',`${dow(date)} ${dl(date)} · what I need to sell today to stay on track`,`${rows.join('')}<div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" data-jump="me-add">Add what I sold</button></div>`); }
const exAd=ex=>(+ex.adsl?'Added today: '+n(+ex.adsl)+' · ':'');
/* 2. Pace */
function paceCard(me){
  if(!me.k.acq.t) return '';
  const ser=dailySeries(me), need=me.k.acq.daily, run=me.k.acq.run, rec=ser.length>=2?ser.slice(-7).reduce((t,x)=>t+x.v,0)/Math.min(7,ser.length):null, ref=rec!=null?rec:run;
  const gap=need-ref, ok=gap<=0.0001, chipT=ok?'good':gap<=Math.max(1,need*.2)?'warn':'bad';
  const verdict=!me.T.left?'Month is over':ok?`Ahead of the pace I need (${n(ref)} a day vs ${n(whole(need))} needed)`:`Behind by about ${n(whole(gap))} a day (${n(ref)} a day vs ${n(whole(need))} needed)`;
  const mx=Math.max(need,...ser.map(x=>x.v),run,1);
  const bars=ser.length>=2?`<div class="pc"><div class="pc-in"><i class="pc-n" style="bottom:${need/mx*100}%"><b>need ${n(whole(need))}</b></i>${ser.map(x=>{ const hh=Math.max(2,x.v/mx*100); return `<div class="pc-c" title="${dl(x.d)}: ${x.v.toFixed(0)}"><span class="pc-v" style="bottom:${hh}%">${x.v>=10?Math.round(x.v):x.v.toFixed(0).replace(/\.0$/,'')}</span><div class="pc-b ${x.mine?'m':''} ${x.v>=need?'up':''}" style="height:${hh}%"></div><span class="pc-d">${dl(x.d).split(' ')[0]}</span></div>`; }).join('')}</div></div><p class="note" style="margin:8px 0 0">Acquisitions per day. Bars from the company files are the average per working day between two files; green bars are the days I added myself.</p>`
    :`<p class="note" style="margin:8px 0 0">The daily bars appear after two company files are saved, or when you add your own days.</p>`;
  return sec('My pace','Selling per day against what I need per day',`<div class="ctrl" style="gap:8px;align-items:center;margin-bottom:10px"><span class="chip ${chipT}">${ok?'Ahead':'Behind'}</span><span style="font-size:13px">${esc(verdict)}</span></div>
    <div class="pace3"><div><div class="eyebrow">Month so far</div><b>${n(run)}</b><span class="muted"> / day</span></div><div><div class="eyebrow">${rec!=null?'Recent days':'Recent days'}</div><b>${rec!=null?n(rec):'–'}</b><span class="muted"> / day</span></div><div><div class="eyebrow">I need</div><b>${n(whole(need))}</b><span class="muted"> / day</span></div></div>${bars}${ser.length>=2?(()=>{ const bd=ser.reduce((p,x)=>x.v>p.v?x:p,ser[0]); let st_=0; for(let i=ser.length-1;i>=0&&ser[i].v>=need-1e-9;i--) st_++; return `<div class="pace3" style="margin-top:12px"><div><div class="eyebrow">My best day</div><b>${n(bd.v)}</b><span class="muted"> on ${dl(bd.d)}</span></div><div><div class="eyebrow">Days in a row at my target</div><b>${st_}</b></div><div><div class="eyebrow">Days saved</div><b>${ser.length}</b></div></div>`; })():''}`); }
/* 3. Month-end range */
function rangeCard(me){
  if(!me.T.left) return '';
  const ser=dailySeries(me), rec=ser.length>=2?ser.slice(-7).reduce((t,x)=>t+x.v,0)/Math.min(7,ser.length):null, run=me.k.acq.run, S_=S();
  const sc=[{l:'I slow down',d:'a quarter less than now',f:.75},{l:'I keep selling like now',d:'same speed as this month',f:1},{l:'I speed up',d:'a quarter more than now',f:1.25}];
  if(rec!=null&&run>0&&Math.abs(rec/run-1)>.1) sc.push({l:'I sell like my last days',d:'the speed of my recent days',f:rec/run});
  const rows=sc.map(q=>({...q,rate:run*q.f,r:scenarioOf(me,q.f)})).sort((x,y)=>x.f-y.f);
  const base=rows.find(q=>q.f===1)||rows[0];
  const need=whole(me.k.acq.daily);
  const body=rows.map(q=>{ const t=tierInfo(q.r.ov), d=Math.round((q.r.comm-me.comm)*100), pl=q.f===1;
    return `<div class="fin${pl?' now':''}"><div class="fin-l"><b>${esc(q.l)}</b><div class="muted sm">${esc(q.d)} · about <b>${n(q.rate)}</b> lines a day</div></div><div class="fin-r"><b>${pc(q.r.comm,1)}</b><div class="muted sm">final commission</div><span class="chip ${t.t}">${esc(t.l)}</span>${!pl?`<div class="muted sm">${d>=0?'+':''}${d}% vs now</div>`:''}</div></div>`; }).join('');
  const bonusU=base.r.ov<S_.bonusFrom?minUnitsToReach(me,S_.bonusFrom):null;
  const tip=base.r.ov>=S_.bonusFrom?`At my current speed I finish with the bonus. Keep it up.`:base.r.ov<S_.qual?`At my current speed I finish below ${pc(S_.qual)}, which pays no commission. I need about <b>${n(need)} acquisition lines a day</b> to be on track.`:bonusU!=null?`To reach ${pc(S_.bonusFrom)} and get the bonus I need <b>${n(bonusU)} more lines</b> by month-end (about <b>${n(whole(bonusU/me.T.left))} a day</b> from now on, instead of about ${n(run)} now).`:'';
  return sec('Where I will finish the month',`My final commission at month-end if I sell at different speeds. ${n(me.T.left)} working day${me.T.left===1?'':'s'} left.`,`<p class="note" style="margin:0 0 10px">Speed = how many acquisition lines I sell per day. The same change is applied to every KPI (Terminal, Connectivity, ADSL too).</p>${body}${tip?`<p class="plan-msg" style="margin-top:12px">${tip}</p>`:''}<p class="note" style="margin:8px 0 0">This is an estimate. The official number is always the company file.</p>`); }
function ladderCard(me){
  const T=me.T; if(!T.left) return '';
  const steps=[]; let x=me.overall, g=0;
  while(steps.length<4&&g++<12){ const c=nextCliff(x); if(!c) break; steps.push(c); x=c.v+.002; }
  if(!steps.length) return sec('Commission steps','',`<p class="plan-msg">You are already in the top commission tier.</p>`);
  const rows=steps.map(c=>{ const tg=c.v+.001, cm=commission(tg), u=minUnitsToReach(me,tg), d=Math.round((cm-me.comm)*100);
    const need=u===null?`<span class="muted">Not enough alone${me.k.acq.capped?' (cap)':''}</span>`:`<b>${n(u)}</b> lines<div class="muted sm">${n(whole(u/T.left))} a day</div>`;
    return `<tr><td>${esc(c.l)}</td><td class="num"><b>${pc(cm,1)}</b><div class="muted sm">${d>=0?'+':''}${d}%</div></td><td class="num">${need}</td></tr>`; });
  const lift=highToLift(me);
  return sec('Commission steps','Acquisition lines I still need to sell to reach each step (whole numbers, rounded up)',`<table class="mini"><thead><tr><th>Step</th><th class="num">Final commission</th><th class="num">Lines needed</th></tr></thead><tbody>${rows.join('')}</tbody></table>`+(lift?`<p class="note" style="margin:8px 0 0">Acquisition counts only up to ${pc(S().acqCap)} until High lines reach ${pc(S().acqLift)}. That needs <b>${n(lift.total)} more High lines</b> (${n(lift.perDay)} a day).</p>`:'')); }
function jumpBar(items){ return `<nav class="jump" aria-label="Sections">${items.map(([id,l])=>`<button type="button" class="btn" data-jump="me-${id}">${l}</button>`).join('')}</nav>`; }

/* =============== Store additions: WhatsApp message and team plan =============== */
/* The numbers in the "Store" block and the last line are the STORE's own overall (company report + entered sales), never an average of agents. */
function storeShare(s,AG){
  const T=AG.T, list=AG.list.filter(a=>a.s===s.name).sort((x,y)=>whole(y.k.acq.daily)-whole(x.k.acq.daily)||x.n.localeCompare(y.n));
  const zero=list.filter(a=>a.k.adsl.t>0&&a.k.adsl.m<=0).map(a=>firstName(a.n));
  const ovTxt=pc(s.overall,1), L=[];
  L.push('*RPM · '+s.name+'*');
  L.push('Day '+n(T.elapsed)+' of '+n(T.total)+' · store report '+dl(lastDate())+' · agents file '+dl(AG.upto));
  L.push('');
  L.push('*Store overall: '+ovTxt+'*');
  L.push('Rank '+s.rank+' of '+ST.length+' · final commission '+pc(s.comm,1)+' ('+tierInfo(s.overall).l+')');
  const a=s.k.acq; if(a&&a.t) L.push('Acquisition: '+n(a.m)+' of '+n(a.t)+' · on pace for '+pc(rawAcq(s))+(a.capped?' (counted up to '+pc(S().acqCap)+')':''));
  const kp=['term','conn','adsl'].filter(x=>s.k[x]&&s.k[x].t>0).map(x=>KMAP[x].short+' '+pc(s.k[x].proj)); if(kp.length) L.push('Projected: '+kp.join(' · '));
  if(T.left){
    const need=['acq','term','conn','adsl'].filter(x=>s.k[x]&&s.k[x].t>0&&s.k[x].rem>0).map(x=>x==='adsl'?n(whole(s.k.adsl.rem))+' ADSL left':KMAP[x].short+' '+per(KMAP[x],s.k[x].daily)+'/day');
    if(need.length) L.push('Store needs: '+need.join(' · '));
    const nt=nextTier(s,T); if(nt&&!nt.top) L.push('Next step: '+nt.text.replace(/Payout /,'Final commission ')); else if(nt&&nt.top) L.push(nt.text);
    const wi=weekInfo(s); if(wi) L.push('This week ('+n(wi.days)+' days left): about '+n(wi.curT)+' acquisitions as a store');
  } else L.push('Month is over. This is the final result.');
  L.push('');
  L.push('*Acquisitions needed per day*');
  list.forEach(g=>L.push('• '+firstName(g.n)+': '+n(whole(g.k.acq.daily))+(g.k.adsl.t>0&&g.k.adsl.rem>0?' (+'+n(whole(g.k.adsl.rem))+' ADSL)':'')));
  const top=[...list].sort((x,y)=>y.comm-x.comm||y.overall-x.overall).filter(g=>g.comm>0).slice(0,3).map(g=>firstName(g.n)+' '+pc(g.comm));
  if(top.length){ L.push(''); L.push('Best commission now: '+top.join(' · ')); }
  const close=T.left?list.map(g=>{ const cl=nextCliff(g.overall); if(!cl) return null; const u=minUnitsToReach(g,cl.v+.001); return u&&u<=T.left*3?{g,u,per:whole(u/T.left)}:null; }).filter(Boolean).sort((x,y)=>x.u-y.u).slice(0,3):[];
  if(close.length) L.push('Closest to the next tier: '+close.map(q=>firstName(q.g.n)+' (+'+n(q.per)+'/day)').join(' · '));
  if(zero.length) L.push('No ADSL yet: '+zero.join(', '));
  L.push(''); L.push('Store overall: '+ovTxt);
  const text=L.join('\n'); UI.waText=text;
  return sec('Share with the team','Detailed message with the store\'s own numbers. Whole numbers, rounded up. Opens WhatsApp and you choose the group',`<pre class="wa-pre">${esc(text)}</pre><div class="ctrl" style="gap:8px;margin-top:10px"><a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Send on WhatsApp</a><button type="button" class="btn" id="wa-copy">Copy text</button></div>`); }
function teamPlan(s,AG){
  const T=AG.T, list=AG.list.filter(a=>a.s===s.name); if(!T.left||!list.length||!s.k.acq.t) return '';
  const gains=list.filter(a=>a.k.acq.t).map(a=>({a,after:simLines(a,T.left).comm})).filter(g=>g.after-g.a.comm>=0.01).sort((x,y)=>(y.after-y.a.comm)-(x.after-x.a.comm)).slice(0,5);
  /* store overall after the plan: the extra lines are added to the STORE's own numbers */
  const units=gains.length*T.left, now=s.overall, sim=simLines(s,units), after=sim.ov;
  return sec('Team plan','What +1 acquisition a day from the agents who gain the most does to this store\'s overall',gains.length?`<p class="plan-msg">If these ${gains.length} agent${gains.length===1?'':'s'} each add <b>+1 acquisition a day</b> (${n(units)} lines), the store overall goes from <b>${pc(now,1)}</b> to <b>${pc(after,1)}</b>. Final commission: <b>${pc(s.comm,1)}</b> → <b>${pc(sim.comm,1)}</b>.</p>`+tbl(['Agent',['Overall now','num'],['With +1 a day','num']],gains.map(g=>`<tr><td class="name">${esc(g.a.n)}${dbtn('agent',g.a.key)}</td>${heat(g.a.overall)}<td class="num"><b>${pc(simLines(g.a,T.left).ov,1)}</b></td></tr>`)):'<p class="note" style="margin:0">+1 acquisition a day does not move any agent by a full point. Use the Commission analysis screen for the bigger moves.</p>'); }

function loadXlsx(){ if(window.XLSX) return Promise.resolve(); return new Promise((ok,bad)=>{ const s=document.createElement('script'); s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; s.onload=ok; s.onerror=()=>bad(new Error('Could not load the Excel reader. Check the connection and try again.')); document.head.appendChild(s); }); }
function initUI(){ Object.assign(UI,{store:st.stores[0].name, planK:'acq', paceK:'acq', agStore:'all', agSort:'comm', agQ:'', agSel:null, simS:st.stores[0].name, simVals:{}, entryDate:null, entryAgentStore:st.stores[0].name, upload:null, uploadS:null, flash:'', confirmReset:false, confirmDel:null, meStore:null, meAgent:null, meDate:null, loginErr:''});
  try{ const v=localStorage.getItem('rpm-store'); if(v && st.stores.some(s=>s.name===v)) UI.store=v; }catch(e){} }
const typing=()=>{ const a=document.activeElement; return !!a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName); };
async function poll(){ if(document.hidden||DIRTY||typing()) return; try{ if(await fetchState()){ const sn=motionSnap(); route(); if(motionFlash(sn)) toast('Numbers updated'); } refreshHist(); }catch(e){} }
async function boot(){
  const fail=(t,n)=>{ document.getElementById('app').innerHTML='<div class="sec"><h2>'+t+'</h2><p class="note">'+n+'</p></div>'; };
  if(!API){ fail('Not configured','Open config.js and paste the Apps Script URL in API_URL.'); return; }
  document.getElementById('app').innerHTML='<div role="status" aria-label="Loading the latest numbers"><div class="sk-b t"></div><div class="sk-b"></div><div class="sk-b"></div><div class="sk-b t"></div></div>';
  const retry='<p style="margin:12px 0 0"><button type="button" class="btn primary" onclick="location.reload()">Reload</button></p>';
  const failR=(t,n)=>{ document.getElementById('app').innerHTML='<div class="sec"><h2>'+t+'</h2><p class="note">'+n+'</p>'+retry+'</div>'; };
  try{ await Promise.race([Promise.all([fetchState(),checkAdmin()]),new Promise((_,no)=>setTimeout(()=>no(new Error('slow')),15000))]); }
  catch(e){ const c=readCache(); if(!c){ failR('Cannot reach the server','The server did not answer. Check the connection and reload the page.'); return; } try{ VERSION=c.version; applyServer(c.state); ADMIN=false; }catch(e2){ failR('Saved copy could not be opened',esc(String(e2&&e2.message||e2))); return; } }
  try{ initUI(); route(); }catch(e){ console.error(e); failR('Something went wrong while opening the page',esc(String(e&&e.message||e))+' · App version '+APP_VER); return; }
  refreshHist();
  setInterval(poll,60000); document.addEventListener('visibilitychange',()=>{ if(!document.hidden) poll(); });
  if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
}

/* =============== dates =============== */
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], DOW=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const D = s=>new Date(s+'T00:00:00Z');
const ds = d=>d.toISOString().slice(0,10);
const addDays=(s,n)=>{const d=D(s); d.setUTCDate(d.getUTCDate()+n); return ds(d)};
const dl = s=>{const d=D(s); return d.getUTCDate()+' '+MON[d.getUTCMonth()]};
const dl2 = s=>dl(s)+' '+D(s).getUTCFullYear();
const dow = s=>DOW[D(s).getUTCDay()];
function monthDays(){ const s=D(S().monthStart), y=s.getUTCFullYear(), m=s.getUTCMonth(), a=[]; for(let i=1;;i++){ const d=new Date(Date.UTC(y,m,i)); if(d.getUTCMonth()!==m) break; a.push(ds(d)); } return a; }
function dayW(x){ if(S().fridayHalf && D(x).getUTCDay()===5) return .5; if(S().holidays.includes(x)) return .5; return 1; }
function timing(asOf){ const days=monthDays(); let tot=0, el=0; days.forEach(x=>{ const w=dayW(x); tot+=w; if(x<=asOf) el+=w; });
  return {days, total:tot, elapsed:el, left:tot-el, progress:tot?el/tot:0, asOf, dim:days.length}; }
function entryDates(){ return Object.keys(st.daily).filter(d=>d>st.baseDate).sort(); }
function agentDates(){ return Object.keys(st.agentDaily).filter(d=>d>st.agentBaseDate).sort(); }
function lastDate(){ const e=entryDates(); return e.length? e[e.length-1] : st.baseDate; }
function lastAgentDate(){ const e=agentDates(); return e.length? e[e.length-1] : st.agentBaseDate; }
function weeks(T){ // sales weeks start on Saturday
  const out=[]; let cur=null;
  T.days.forEach(x=>{ const isStart = D(x).getUTCDay()===6 || !cur; if(isStart){ cur={from:x,to:x,cal:0,eff:0,ahead:0}; out.push(cur);} cur.to=x; cur.cal++; cur.eff+=dayW(x); if(x>T.asOf) cur.ahead+=dayW(x); });
  return out; }

/* =============== commission rules =============== */
function commission(x){ const s=S(); if(x<s.qual) return 0; if(x<s.bonusFrom) return x;
  for(const t of s.tiers){ if(x<=t.upTo) return x+t.bonus; } if(x<=s.flatUpTo) return s.flatVal; return x; }
function tierInfo(x){ const s=S(); if(x<s.qual) return {t:'bad',l:'No commission'}; if(x<s.bonusFrom) return {t:tone(x),l:'No bonus'};
  for(const t of s.tiers){ if(x<=t.upTo) return {t:'good',l:'+'+Math.round(t.bonus*100)+'% bonus'}; }
  if(x<=s.flatUpTo) return {t:'good',l:'Flat '+Math.round(s.flatVal*100)+'%'}; return {t:'good',l:'Raw overall'}; }
function cliffs(){ const s=S(); const c=[{v:s.qual,strict:true,l:'Qualify at '+Math.round(s.qual*100)+'%'},{v:s.bonusFrom,strict:true,l:'Reach '+Math.round(s.bonusFrom*100)+'% (+'+Math.round(s.tiers[0].bonus*100)+'% bonus)'}];
  s.tiers.forEach((t,i)=>{ const nb = s.tiers[i+1] ? '+'+Math.round(s.tiers[i+1].bonus*100)+'% bonus' : 'flat '+Math.round(s.flatVal*100)+'%'; c.push({v:t.upTo,strict:false,l:'Over '+Math.round(t.upTo*100)+'% ('+nb+')'}); });
  c.push({v:s.flatUpTo,strict:false,l:'Over '+Math.round(s.flatUpTo*100)+'% (raw overall paid)'}); return c; }
function nextCliff(x){ for(const c of cliffs()){ if(c.strict ? x<c.v : x<=c.v) return c; } return null; }

/* =============== calculation =============== */
function mk(t,m,T){ const rem=Math.max(0,t-m); return {t,m,pct:t?m/t:0, proj:(t&&T.elapsed)?m/T.elapsed*T.total/t:0, rem, daily:T.left?rem/T.left:0, run:T.elapsed?m/T.elapsed:0}; }
function applyCap(k){ // acquisition projection rule: capped unless High lines projection reaches the lift value
  const s=S(); k.acq.capped = !(k.high.proj>=s.acqLift); if(k.acq.capped) k.acq.proj=Math.min(k.acq.proj,s.acqCap); }
/* Company rules (same as the company Excel): a box with no target counts at the acquisition %, and the fixed part (a box like EPU with no target, Setup) counts in full. */
const noTg=(k,x)=>x!=='acq'&&!(k[x].t>0);
const effProj=(k,x)=>noTg(k,x)?k.acq.proj:k[x].proj;
const fixedW=()=>+S().fixedW||0;
const effW=(k,x)=>(S().weights[x]||0)+(x==='acq'?WK.reduce((a,y)=>a+(noTg(k,y)?S().weights[y]||0:0),0):0);
const paceExp=p=>p*(1-fixedW())+fixedW(); /* what MTD overall should be today: the fixed part is already in */
function overallOf(k){ const w=S().weights; return WK.reduce((a,x)=>a+(w[x]||0)*effProj(k,x),fixedW()); }
const flexGA=pr=>pr?(pr[2]!=null?+pr[2]||0:(+pr[0]||0)+(+pr[1]||0)):0; /* Total GA of the cap file (older saved files without it fall back to Flex 52 + Flex 80) */
const flexEx=pr=>pr?Math.max(0,(+pr[0]||0)-Math.floor(flexGA(pr)/2+1e-9)):0; /* Flex 52 may be at most 50% of Total GA */
const capLow=(o,pr)=>{ const e=flexEx(pr); if(e) o.low=Math.max(0,(o.low||0)-e); return o; };
function mtdStore(name, upto, raw){ const o={...(st.storeBase[name]||{})}; KP.forEach(k=>o[k]=o[k]||0); Object.keys(st.daily).forEach(d=>{ if(d>st.baseDate && d<=upto){ const x=st.daily[d][name]; if(x) KP.forEach(k=>o[k]=(o[k]||0)+(+x[k]||0)); } }); if(st.flexCap&&!raw) capLow(o,st.flexCap.stores[name]); return o; }
function computeStores(upto,raw){ /* raw = the company's numbers untouched by the Flex 52 cap */
  const T=timing(upto);
  const arr = st.stores.map(def=>{
    const m=mtdStore(def.name,upto,raw), t=Object.assign({},st.targets[def.name]); KP.forEach(x=>t[x]=t[x]||0); const k={};
    KP.forEach(x=>k[x]=mk(t[x],m[x],T));
    k.acq=mk(t.low+t.high+t.vf, m.low+m.high+m.vf, T); applyCap(k);
    const o={name:def.name, short:def.short, manager:def.manager, band:def.band, district:def.district, k, T};
    o.today=(upto>st.baseDate && st.daily[upto] && st.daily[upto][def.name]) ? {...st.daily[upto][def.name]} : {};
    KP.forEach(x=>o.today[x]=+o.today[x]||0); o.today.acq=o.today.low+o.today.high+o.today.vf;
    const own=upto===st.baseDate&&st.baseRpm&&st.baseRpm.date===upto&&st.baseRpm.s[def.name]&&!(st.flexCap&&!raw&&flexEx(st.flexCap.stores[def.name]));
    o.overall=own?st.baseRpm.s[def.name][0]:overallOf(k); o.comm=own?st.baseRpm.s[def.name][1]:commission(o.overall);
    // weighted MTD vs pace
    o.wm={}; WK.forEach(x=>o.wm[x]=(noTg(k,x)?k.acq.pct:k[x].pct)*(S().weights[x]||0)); o.mtdOverall=WK.reduce((a,x)=>a+o.wm[x],fixedW());
    o.expected=paceExp(T.progress); o.ahead=o.mtdOverall-o.expected; o.closedToday=commission(o.mtdOverall);
    o.paceStatus = o.ahead>=0?'Ahead':o.ahead>=-.02?'Near pace':'Behind';
    return o; });
  const order=[...arr].sort((a,b)=>b.comm-a.comm||b.overall-a.overall); order.forEach((s,i)=>s.rank=i+1);
  const A={name:st.areaName||'Cairo Area', k:{}, today:{}, T};
  KPIS.forEach(({k})=>{ const t=arr.reduce((a,s)=>a+s.k[k].t,0), m=arr.reduce((a,s)=>a+s.k[k].m,0); const x=mk(t,m,T);
    x.proj=arr.reduce((a,s)=>a+s.k[k].proj,0)/arr.length; A.k[k]=x; A.today[k]=arr.reduce((a,s)=>a+s.today[k],0); });
  A.overall=arr.reduce((a,s)=>a+s.overall,0)/arr.length; A.comm=arr.reduce((a,s)=>a+s.comm,0)/arr.length;
  A.wm={}; WK.forEach(x=>A.wm[x]=arr.reduce((a,s)=>a+s.wm[x],0)/arr.length); A.mtdOverall=arr.reduce((a,s)=>a+s.mtdOverall,0)/arr.length;
  A.expected=paceExp(T.progress); A.ahead=A.mtdOverall-A.expected; A.closedToday=arr.reduce((a,s)=>a+s.closedToday,0)/arr.length;
  A.paceStatus = A.ahead>=0?'Ahead':A.ahead>=-.02?'Near pace':'Behind';
  return {stores:arr, A, T};
}

/* next commission jump (works for a store, an agent or the simulator) */
const UNIT = {acq:'lines/day', term:'EGP/day', conn:'points/day', adsl:'ADSLs/day'};
/* Whole-number asks. Always rounded UP so the number is enough: never a fraction like 0.4. EGP rounds up to the next 1,000. ADSL is asked as a total over the days left (a per-day figure would overstate it). */
function whole(x){ return Math.max(0,Math.ceil(x-1e-9)); }
function needOf(x, extra, T){
  if(x==='adsl'){ const total=whole(extra*T.left); return {x, perDay:null, total, txt:n(total)+' more ADSL in the next '+n(T.left)+' days'}; }
  const amt = x==='term' ? Math.ceil(extra/1000-1e-9)*1000 : whole(extra);
  return {x, perDay:amt, total:amt*T.left, txt:'+'+(x==='term'?egp(amt):n(amt))+' '+(UNIT[x]||KMAP[x].unit+'/day')+' for the next '+n(T.left)+' days'}; }
function nextTier(o, T){
  const w=S().weights, c=nextCliff(o.overall);
  if(!c) return {top:true, text:'Top commission tier reached. Protect the overall through month-end.', label:'Top tier reached'};
  const target=c.v+.001, gap=target-o.overall, commNext=commission(target), jump=commNext-o.comm;
  const ratios={}, extras={};
  WK.forEach(x=>{ const k=o.k[x]; if(!w[x]||!k.t){ ratios[x]=999; extras[x]=0; return; }
    const delta=gap/effW(o.k,x); const extra=T.left? delta*k.t/T.left : 0; extras[x]=extra;
    const run=k.run; let r = run>0 ? (run+extra)/run : 999;
    if(x==='acq' && k.capped && k.proj+delta>S().acqCap+1e-9) r=999;
    ratios[x]=r; });
  let best=null; WK.forEach(x=>{ if(ratios[x]<998 && (best===null || ratios[x]<ratios[best])) best=x; });
  let need=null, ratioW=null, feas='Combine KPIs';
  if(best && T.left){ need=needOf(best,extras[best],T); const run=o.k[best].run, eff=need.perDay!=null?need.perDay:need.total/T.left; ratioW = run>0 ? (run+eff)/run : 999; feas = ratioW<=1.2?'Easy':ratioW<=1.5?'Stretch':'Hard'; }
  else if(best) feas='Hard';
  let text; if(!T.left) text='Month is over - this is the final overall.';
  else if(!best) text='No single KPI can close the gap alone. Combine two or more KPIs to cross '+c.l+'.';
  else { const k=o.k[best]; const runTxt=best==='term'?egp(k.run):n(k.run);
    text=(best==='adsl' ? 'Sell '+need.txt : 'Raise '+KMAP[best].short+' by '+need.txt+' (now about '+runTxt+'/day)')+' to cross '+c.l+'. Final commission '+pc(o.comm,1)+' -> '+pc(commNext,1)+'.'; }
  return {label:c.l, target, gap, commNext, jump, best, extra:best?extras[best]:0, ratio:best?ratios[best]:null, need, ratioW, feas, text, ratios, extras};
}

/* focus points */
function focusOf(o, T){
  const w=S().weights;
  const list = WK.filter(x=>w[x]).map(x=>({k:x, gain:w[x]*Math.max(0,1-o.k[x].proj)*100, proj:o.k[x].proj}));
  const sorted=[...list].sort((a,b)=>b.gain-a.gain);
  const strongest=[...list].sort((a,b)=>b.proj-a.proj)[0], weakest=[...list].sort((a,b)=>a.proj-b.proj)[0];
  const text = x=>{ const k=o.k[x.k], kd=KMAP[x.k]; const f=v=>kd.money?egp(v):kd.dec?v.toFixed(0):n(v);
    const ask = x.k==='adsl' ? n(whole(k.rem))+' more ADSL by month-end' : (kd.money?egp(Math.ceil(k.daily/1000-1e-9)*1000):n(whole(k.daily)))+' '+(UNIT[x.k]||KMAP[x.k].unit+'/day')+' for the next '+n(T.left)+' days';
    let s=kd.short+': on pace for '+pc(k.proj)+' of target. Needs '+ask+' (current run-rate '+f(k.run)+'/day'+(k.run>0&&x.k!=='adsl'?', '+(k.daily/k.run).toFixed(0)+'x':'')+'). Worth +'+x.gain.toFixed(0)+'% overall.';
    if(x.k==='acq'){ const lines=['low','high','vf'].map(q=>({q,p:o.k[q].proj})).sort((a,b)=>a.p-b.p)[0]; s+=' Weakest line: '+KMAP[lines.q].short+' ('+pc(lines.p)+' proj.).'; }
    return s; };
  const f1 = sorted[0] && sorted[0].gain>0 ? text(sorted[0]) : 'All weighted KPIs are on or above target. Protect the current pace and stay on the daily numbers.';
  const f2 = sorted[1] && sorted[1].gain>0 ? text(sorted[1]) : 'No second priority - the remaining KPIs are on or above target.';
  return {strongest, weakest, f1, f2, sorted};
}

/* prepaid */
/* prepaid numbers come from the Per Store file (Total GA and Mass); typed numbers are only used before a file with a Mass column is uploaded */
const ppFromFile=(kind,key)=>{ const fc=st.flexCap, r=fc&&fc[kind]&&fc[kind][key]; return r&&r[3]!=null?r:null; };
const ppHasFile=()=>!!(st.flexCap&&Object.values(st.flexCap.stores||{}).some(r=>r[3]!=null));
function prepCalc(gas,sold,T){ const cap=S().prepCap, allowed=gas*cap, avail=Math.max(0,allowed-sold);
  const status = sold>allowed+1e-9?'Over limit':(allowed>0&&sold>=S().prepNear*allowed)?'Near limit':'Within limit';
  const flex = sold>allowed+1e-9 ? Math.ceil(sold/cap-gas-1e-9) : 0;
  return {gas, sold, allowed, avail, pct:gas?sold/gas:0, status, flex, removed:Math.max(0,sold-Math.floor(allowed+1e-9)), flexDay:T.left?flex/T.left:0}; }
const prepaidAgent=(key,T)=>{ const r=ppFromFile('agents',key); return r?prepCalc(flexGA(r),+r[3]||0,T):null; };
function prepaidOf(name, T){ const f=ppFromFile('stores',name); if(f) return prepCalc(flexGA(f),+f[3]||0,T); const p=st.prepaid[name]||[0,0]; const gas=+p[0]||0, sold=+p[1]||0, cap=S().prepCap, allowed=gas*cap, avail=Math.max(0,allowed-sold);
  const status = sold>allowed+1e-9?'Over limit':(allowed>0&&sold>=S().prepNear*allowed)?'Near limit':'Within limit';
  const flex = sold>allowed ? Math.ceil(sold/cap-gas) : 0;
  return {gas, sold, allowed, avail, pct:gas?sold/gas:0, status, flex, flexDay:T.left?flex/T.left:0}; }

/* alerts */
function alertsOf(s, T, dataAsOfHasEntry){
  const pp=prepaidOf(s.name,T);
  const entered = s.today.acq>0, follow = s.today.term>0||s.today.conn>0||s.today.adsl>0;
  const avg = T.elapsed? s.k.acq.m/T.elapsed : 0; const spike = s.today.acq>S().spikeMin && avg>0 && s.today.acq>S().spikeX*avg;
  const below = WK.filter(x=>S().weights[x]&&s.k[x].t&&r1(s.k[x].proj)<BAND).length;
  const data = (entered?0:1)+(follow?0:1)+(spike?1:0), perf=(r1(s.overall)<BAND?1:0)+below, prep=(pp.status!=='Within limit'?1:0);
  const total=data+perf+prep;
  return {entered, follow, spike, below, data, perf, prep, total, level: total===0?'Clear':total===1?'Watch':'Action', pp,
    lowBehind:s.k.low.proj<S().lowGoal, highBehind:s.k.high.proj<S().highGoal}; }

/* agents */
function agentKey(a){ return a.s+'|'+a.n; }
function computeAgents(cap){ /* cap=true applies the Flex 52 cap; the default keeps the company file exactly as uploaded */
  const upto=lastAgentDate(), T=timing(upto), byS=Object.fromEntries(st.stores.map(s=>[s.name,s]));
  const list = st.agentBase.filter(a=>byS[a.s]).map(a=>{
    const m={...a.m}; KP.forEach(x=>m[x]=m[x]||0); Object.keys(st.agentDaily).forEach(d=>{ if(d>st.agentBaseDate&&d<=upto){ const x=st.agentDaily[d][agentKey(a)]; if(x) KP.forEach(k=>m[k]=(m[k]||0)+(+x[k]||0)); } }); if(cap&&st.flexCap) capLow(m,st.flexCap.agents[agentKey(a)]);
    const k={}; KP.forEach(x=>k[x]=mk(a.t[x]||0,m[x],T)); k.acq=mk(acqTg(a.t), m.low+m.high+m.vf, T); applyCap(k);
    const o={s:a.s, n:a.n, area:a.area, key:agentKey(a), k, T, base:a}; const own=a.rpm&&upto===st.agentBaseDate&&!(cap&&st.flexCap&&flexEx(st.flexCap.agents[o.key])); o.overall=own?a.rpm[0]:overallOf(k); o.comm=own?a.rpm[1]:commission(o.overall); return o; });
  const sorted=[...list].sort((a,b)=>b.comm-a.comm||b.overall-a.overall); sorted.forEach((a,i)=>a.rank=i+1);
  st.stores.forEach(s=>{ list.filter(a=>a.s===s.name).sort((a,b)=>b.overall-a.overall).forEach((a,i,arr)=>{a.rankStore=i+1; a.storeCount=arr.length;}); });
  return {list, T, upto};
}
function agentToday(a, upto){ return (upto>st.agentBaseDate && st.agentDaily[upto] && st.agentDaily[upto][a.key]) || null; }

/* =============== formatting =============== */
const n = x=>(Math.round(x)||0).toLocaleString('en-US');
/* XP_EXACT is on only while the Excel file reads the screen: cells keep the true value and Excel shows it rounded, so Excel averages and colours match the app */
let XP_EXACT=false;
const pc = (x,d=0)=>(XP_EXACT?(x*100).toFixed(6):Math.round(x*100+1e-9))+'%';
const egp = x=> Math.abs(x)>=1e3 ? n(x/1e3)+'K' : n(x);
const val = (kd,x)=> kd.money ? egp(x) : kd.dec ? n(x) : n(x);
const per = (kd,x)=> kd.money ? egp(whole(x/1000)*1000) : n(whole(x));
/* One colour rule for the whole app (same as the company's Excel): below 90% red, 90% to 99.9% yellow, 100% and above green. Compared at one decimal, as shown. */
const BAND=0.9, r1=p=>p;
const tone = p => p>=1 ? 'good' : p>=BAND ? 'warn' : 'bad';
const label = p => p>=1 ? 'On track' : p>=BAND ? 'Watch' : 'At risk';
/* Shows a % with the decimals needed so the number never contradicts its colour (89.7% is red, so it must not show as 90%). */
const pcs=(p,d=0)=>pc(p);
const esc = s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const sgn = (x,d=1,suf='')=>{ const r=XP_EXACT&&suf==='%'?+Math.abs(x).toFixed(6):Math.round(Math.abs(x)+1e-9); return (r===0?'':(x>=0?'+':'−'))+r+suf; };
const bar = (p,mark)=>`<span class="bar" role="img" aria-label="${pc(p)} of target"><i style="width:${Math.max(0,Math.min(p,1))*100}%"></i>${mark==null?'':`<b style="left:${mark*100}%"></b>`}</span>`;
const chip = (p,txt)=>`<span class="chip ${tone(p)}">${txt??pcs(p,1)}</span>`;
const dash = '<span class="muted">–</span>';
const commCell = (c,o,noChip)=>{ if(noChip) return `<span class="cc"><span class="comm">${pc(c,1)}</span></span>`; const t=tierInfo(o); return `<span class="cc"><span class="comm">${pc(c,1)}</span><span class="chip ${t.t}">${t.l}</span></span>`; };
const heat = p=>`<td class="heat ${tone(p)}">${pcs(p)}</td>`;
const stripTags=s=>String(s).replace(/<[^>]*>/g,'');
const CTR=/commission|^overall|^score|projection$|^proj\.?$|^my %$|^mtd %$|^%/i;
const tbl = (cols, rows, o={})=>{ const labels=cols.map((c,i)=>{ const l=stripTags(Array.isArray(c)?c[0]:c); return o.lab?o.lab(i,l):l; });
  const ni=labels[0]==='#'?1:0, keys=o.k||[ni+1,ni+2,ni+3], keyAll=[ni,...keys]; const flat=o.flat||rows.length<=4||rows.some(r=>String(r).includes('<input'));
  const rr=rows.map(r=>{ let i=0; return String(r).replace(/<td([^>]*)>/g,(m,at)=>{ const cs=/colspan="(\d+)"/.exec(at); const lab=labels[i]||''; const isName=/class="[^"]*name/.test(at); const isK=!isName&&keyAll.includes(i); const ctr=CTR.test(lab)||(o.center&&i>0&&!isName&&!cs); i+=cs?+cs[1]:1;
      if(ctr&&!cs) at=/class="/.test(at)?at.replace('class="','class="ctr '):at+' class="ctr"';
      if(isK) at=/class="/.test(at)?at.replace('class="','class="k '):at+' class="k"'; return `<td${at} data-l="${esc(lab)}">`; }).replace(/<td([^>]*) data-l="([^"]*commission[^"]*)">([\s\S]*?)<\/td>/gi,(m,at,lab,inner)=>{ const mm=/^\s*(\d+(?:\.\d+)?)%/.exec(stripTags(inner)); if(!mm||/heat/.test(at)||!/^(final )?commission( now| at next)?$|^commission$/i.test(lab.trim())) return m; const c=tone(parseFloat(mm[1])/100); at=/class="/.test(at)?at.replace('class="','class="heat '+c+' '):at+' class="heat '+c+'"'; return `<td${at} data-l="${lab}">${inner}</td>`; }); });
  return `<div class="scroll"><table class="rt${flat?' flat':''}"><thead>${o.groups?`<tr>${o.groups}</tr>`:''}<tr>${cols.map((c,ci)=>{ const [l,cl]=Array.isArray(c)?c:[c,'']; return `<th class="${cl}${(CTR.test(stripTags(l))||(o.center&&ci>0))?' ctr':''}">${l}</th>`}).join('')}</tr></thead><tbody>${rr.join('')||`<tr><td colspan="${cols.length}" class="muted">Nothing to show.</td></tr>`}</tbody></table></div>`; };
const nv=v=>+String(v==null?'':v).replace(/[,\s]/g,''), thou=v=>(v===''||v==null||isNaN(+v))?'':(+v).toLocaleString('en-US',{maximumFractionDigits:0});
const sec = (title,sub,body,extra='')=>`<section class="sec ${extra}"><div class="sec-h"><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}${body.indexOf('<table')>=0&&!XP_SKIP.includes(CUR)?'<button type="button" class="btn sm xbtn" data-exp aria-label="Export">Export</button>':''}</div>${body}</section>`;
const head = (eb,title,right='')=>`<div class="head"><div><div class="eyebrow">${eb}</div><h1>${title}</h1></div>${right}</div>`;
const tile = (eb,v,s,cls='',extra='')=>`<div class="tile ${cls}"><div class="eyebrow">${eb}</div><div class="v">${v}</div><div class="s">${s}</div>${extra}</div>`;
const seg = (items,cur,attr)=>`<div class="seg" role="group">${items.map(([k,l])=>`<button type="button" ${attr}="${k}" aria-pressed="${k===cur}">${l}</button>`).join('')}</div>`;
const sel = (id,opts,cur,aria)=>`<select id="${id}" aria-label="${aria||id}">${opts.map(([k,l])=>`<option value="${esc(k)}" ${k===cur?'selected':''}>${esc(l)}</option>`).join('')}</select>`;
const storeOpts = ()=>st.stores.map(s=>[s.name,s.name]);

/* =============== charts =============== */
function niceTicks(min,max,cnt=5){ if(min===max){ max=min+1; } const span=max-min, step0=span/cnt, mag=Math.pow(10,Math.floor(Math.log10(step0))), r=step0/mag;
  const step=(r<=1?1:r<=2?2:r<=5?5:10)*mag, lo=Math.floor(min/step+1e-9)*step, hi=Math.ceil(max/step-1e-9)*step, t=[]; for(let v=lo; v<=hi+step/2; v+=step) t.push(+v.toFixed(10)); return t; }
function lineChart({labels, series, fmt=v=>pc(v), h=250, min, max, refs=[], every=1, dots=false}){
  const W=680, H=h, pl=48, pr=14, pt=10, pb=26; let vals=series.flatMap(s=>s.vals.filter(v=>v!=null)); refs.forEach(r=>vals.push(r.y));
  if(!vals.length) return '<p class="muted">No data yet.</p>';
  const tk=niceTicks(min??Math.min(...vals), max??Math.max(...vals)); const lo=tk[0], hi=tk[tk.length-1];
  const x=i=>pl+(labels.length<2?(W-pl-pr)/2:i*(W-pl-pr)/(labels.length-1)), y=v=>pt+(hi-v)*(H-pt-pb)/(hi-lo);
  let g=tk.map(v=>`<line class="gl" x1="${pl}" x2="${W-pr}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl-6}" y="${y(v)+4}" text-anchor="end">${fmt(v)}</text>`).join('');
  g+=labels.map((l,i)=> i%every===0 ? `<text x="${x(i)}" y="${H-8}" text-anchor="middle">${l}</text>`:'').join('');
  g+=refs.map(r=>`<line x1="${pl}" x2="${W-pr}" y1="${y(r.y)}" y2="${y(r.y)}" stroke="var(--c3)" stroke-dasharray="4 4"/><text x="${pl+4}" y="${y(r.y)-4}" text-anchor="start">${r.l}</text>`).join('');
  series.forEach(s=>{ let d='', pen=false; s.vals.forEach((v,i)=>{ if(v==null){pen=false;return;} d+=(pen?'L':'M')+x(i).toFixed(1)+' '+y(v).toFixed(1)+' '; pen=true; });
    g+=`<path class="ln" d="${d}" style="stroke:${s.color};${s.dash?'stroke-dasharray:6 4;':''}"/>`;
    const pts=s.vals.map((v,i)=>v==null?null:i).filter(i=>i!=null); const show = s.noDots ? (s.endDot?[pts[pts.length-1]]:[]) : (dots||pts.length<4 ? pts : [pts[pts.length-1]]);
    g+=show.map(i=>`<circle cx="${x(i)}" cy="${y(s.vals[i])}" r="3.4" fill="${s.color}"><title>${labels[i]}: ${fmt(s.vals[i])}</title></circle>`).join(''); });
  return `<svg class="ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart">${g}</svg>`; }
const legend = s=>s.map(x=>`<span class="lg"><i style="background:${x.color}"></i>${esc(x.name)}</span>`).join('');
function hbars(items,max,fmtV){ const m=max||Math.max(1,...items.map(i=>i.v)); return `<div class="hbars">${items.map(i=>`<div class="hrow"><span>${i.lh||esc(i.l)}</span><span class="bar" role="img" aria-label="${esc(i.l)} ${fmtV(i.v)}"><i style="width:${Math.max(0,i.v)/m*100}%"></i>${i.mark!=null?`<b style="left:${i.mark/m*100}%"></b>`:''}</span><span class="num">${i.vh||fmtV(i.v)}</span></div>`).join('')}</div>`; }

/* =============== context for the current render =============== */
const APP_VER='113 · 2 Jan 2027';
let CX, ST, A, T, UI={};
function setStore(v){ UI.store=v; try{localStorage.setItem('rpm-store',v)}catch(e){} }
function refresh(){
  CX=computeStores(lastDate()); ST=CX.stores; A=CX.A; T=CX.T;
  ST.forEach(s=>s.pp=prepaidOf(s.name,T)); if(!ST.some(s=>s.name===UI.store)) UI.store=ST[0].name;
  const e=entryDates(); const prevDate = e.length>1 ? e[e.length-2] : (e.length===1 ? st.baseDate : null);
  CX.prev = prevDate ? computeStores(prevDate) : snapPrev(T.asOf);
}
const byName = n=>ST.find(s=>s.name===n);
const sortedByRank = ()=>[...ST].sort((a,b)=>a.rank-b.rank);
const statusChip = o=>chip(o.overall,label(o.overall));
const todayLbl = ()=> T.asOf>st.baseDate ? dl(T.asOf) : 'company report';


/* =============== navigation =============== */
const NAV = [
 ['Overview',[['area','Dashboard'],['insights','Insights'],['final','Final']]],
 ['Stores',[['store','Store card'],['storedays','Stores by day'],['scorecard','KPI overview'],['focus','Focus points'],['next','Next commission tier'],['mystore','My sales (store view)']]],
 ['Plan & pace',[['plan','Weekly plan'],['pace','Pace & MTD'],['lowhigh','Low & High lines'],['flexplan','Flex plan'],['daily','Daily & trend']]],
 ['Control',[['prepaid','Prepaid control'],['agentsprepaid','Agents prepaid']]],
 ['People',[['agents','Agents'],['agentspace','Agents Pace & MTD'],['agentsdays','Agents by day'],['agentscap','Agents with cap'],['agentsplan','Agents weekly plan'],['agentsflex','Agents flex plan'],['agentsins','Agents insights'],['payout','Commission analysis'],['me','My sales (employee view)']]],
 ['History',[['trends','Trends'],['kpidiag','KPI diagnostics'],['deepdive','Store deep-dive'],['tnps','TNPS History'],['histdata','History data'],['tnpsdata','TNPS data']]],
 ['Admin',[['entry','Enter data'],['setup','Setup & targets']]]
];
const NAV_IC={"storedays": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"17\" rx=\"2\"/><path d=\"M3 9h18M8 2v4M16 2v4M8 14h2M14 14h2M8 18h2\"/>", "agentsdays": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"17\" rx=\"2\"/><path d=\"M3 9h18M8 2v4M16 2v4M12 13v5M9.5 15.5h5\"/>", "tnpsdata": "<ellipse cx=\"12\" cy=\"6\" rx=\"8\" ry=\"3\"/><path d=\"M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M12 11v6M9 14h6\"/>", "tnps": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01\"/>", "trends": "<path d=\"M3 17l6-6 4 4 8-8\"/><path d=\"M15 7h6v6\"/>", "kpidiag": "<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M21 21l-5-5M8 11h6\"/>", "deepdive": "<path d=\"M3 21h18M5 21V8l7-5 7 5v13M10 21v-6h4v6\"/>", "histdata": "<ellipse cx=\"12\" cy=\"6\" rx=\"8\" ry=\"3\"/><path d=\"M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3\"/>", "agentsflex": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 3v18M3 12h18\"/>", "agentsprepaid": "<rect x=\"3\" y=\"6\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M3 10h18M7 15h4\"/>", "agentsins": "<path d=\"M4 19V9M10 19V5M16 19v-7M22 19H2\"/>", "agentsplan": "<rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"2\"/><path d=\"M4 10h16M9 3v4M15 3v4\"/>", "flexplan": "<path d=\"M3 12h18M12 3v18\"/><circle cx=\"12\" cy=\"12\" r=\"9\"/>", "agentscap": "<path d=\"M4 6h16M4 12h10M4 18h6\"/><path d=\"M17 15l3 3-3 3\"/>", "final": "<path d=\"M5 21V4M5 4h11l-2 4 2 4H5\"/>", "area": "<rect x=\"3\" y=\"3\" width=\"7\" height=\"9\" rx=\"1.5\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"5\" rx=\"1.5\"/><rect x=\"14\" y=\"12\" width=\"7\" height=\"9\" rx=\"1.5\"/><rect x=\"3\" y=\"16\" width=\"7\" height=\"5\" rx=\"1.5\"/>", "insights": "<path d=\"M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z\"/>", "store": "<path d=\"M3 9l1.5-5h15L21 9M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8M10 20v-4h4v4\"/>", "scorecard": "<path d=\"M4 17a8 8 0 1 1 16 0M12 17l4-5\"/><circle cx=\"12\" cy=\"17\" r=\"1\"/>", "focus": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"12\" cy=\"12\" r=\"5\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/>", "next": "<path d=\"M3 17l6-6 4 4 8-8M15 7h6v6\"/>", "mystore": "<path d=\"M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6\"/>", "plan": "<rect x=\"4\" y=\"5\" width=\"16\" height=\"16\" rx=\"2\"/><path d=\"M16 3v4M8 3v4M4 11h16M8 15h2M12 15h2\"/>", "pace": "<path d=\"M3 12h4l3-8 4 16 3-8h4\"/>", "lowhigh": "<path d=\"M7 21V3M4 6l3-3 3 3M17 3v18M14 18l3 3 3-3\"/>", "daily": "<path d=\"M3 3v18h18M7 15l4-4 3 3 5-6\"/>", "prepaid": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><path d=\"M3 10h18M7 15h3\"/>", "agents": "<circle cx=\"9\" cy=\"8\" r=\"3\"/><path d=\"M3 20v-1a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v1M16 5a3 3 0 0 1 0 6M21 20v-1a4 4 0 0 0-3-3.9\"/>", "payout": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M14.5 9a3 3 0 0 0-5 1.5c0 3 5 1.5 5 4.5a3 3 0 0 1-5 1.5M12 6.5v1.5M12 16v1.5\"/>", "me": "<path d=\"M17 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h13a1 1 0 0 1 1 1v3M3 6v12a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-3M20 12h-3a2 2 0 0 0 0 4h3v-4z\"/>", "entry": "<path d=\"M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4\"/>", "setup": "<circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1\"/>"};
NAV_IC.agentspace=NAV_IC.pace;
const NAV_TONE={Overview:'blue',Stores:'green','Plan & pace':'amber',Control:'gray',People:'purple',History:'blue',Admin:'rose'};
const navIc=k=>`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_IC[k]||''}</svg>`;
function renderNav(t){
  document.getElementById('side').innerHTML = NAV.map(([g,items])=>`<div><h4>${g}</h4>${items.filter(([k])=>(k!=='final'||ADMIN||finalData())&&(k!=='agentscap'||ADMIN||st.flexCap)&&(k!=='agentsflex'||ADMIN||st.flexCap)&&(k!=='agentsprepaid'||ADMIN||ppHasFile())&&(k!=='flexplan'||ADMIN||st.flexCap)&&(!['trends','kpidiag','deepdive'].includes(k)||ADMIN||st.mh)&&(k!=='tnps'||ADMIN||st.tn)&&(k!=='histdata'&&k!=='tnpsdata'||ADMIN)).map(([k,l0])=>{ const l=k==='final'?'Final '+finalName():l0; return `<a href="#${k}" class="nv-${NAV_TONE[g]||'gray'}" ${k===t?'aria-current="page"':''}><span class="nic">${navIc(k)}</span><span class="nl">${l}</span>${(k==='entry'||k==='setup')&&!ADMIN?' 🔒':''}</a>`; }).join('')}</div>`).join('');
}


const stBadge=s=>s.rank<=3?`<span class="topb t${s.rank}" title="Top 3 store">★ ${s.rank}</span>`:'';
const dbtn=(kind,v,to)=>`<button type="button" class="btn sm" data-${kind}="${esc(v)}"${to?` data-to="${to}"`:''}>Details</button>`;
/* =============== Dashboard =============== */
const fuHead = ()=>FU.map(k=>[KMAP[k].short,'num']);
const fuHeat = s=>FU.map(k=>heat(s.k[k].proj)).join('');
const hasStFile=()=>st.baseDate>=S().monthStart, hasAgFile=()=>st.agentBaseDate>=S().monthStart;
function footTxt(){ const sp=hasStFile()?'company report of '+dl2(st.baseDate)+(T.asOf>st.baseDate?' plus sales added up to '+dl2(T.asOf):''):(T.asOf>st.baseDate?'sales added up to '+dl2(T.asOf)+' (no company report for this month yet)':'no numbers yet'); return 'Store figures: '+sp+'. Agent figures: '+(hasAgFile()?'company file of '+dl2(st.agentBaseDate):'no company agents file for this month yet')+'.'; }
function srcLbl(upto){ const ds_=entryDates().filter(d=>d<=upto), hasRpm=st.baseDate>=S().monthStart; let t=hasRpm?'RPM '+dl(st.baseDate):''; if(!hasRpm&&!ds_.length) return 'no numbers yet'; if(ds_.length){ const a=ds_[0], b=ds_[ds_.length-1]; t+=(hasRpm?' + Sales ':'Sales ')+(a===b?dl(a):(a.slice(0,7)===b.slice(0,7)?(+a.slice(8))+'–'+dl(b):dl(a)+' – '+dl(b))); } return t; }
function rpmSec(){
  const R=computeStores(st.baseDate,true); if(!R.T.elapsed) return '';
  /* Overall and commission are the company's own figures when the uploaded file carries them; otherwise the app's calculation */
  const F=st.baseRpm&&st.baseRpm.date===st.baseDate?st.baseRpm.s:{}, all=R.stores.map(o=>F[o.name]?{...o,overall:F[o.name][0],comm:F[o.name][1]}:o);
  const rows=[...all].sort((x,y)=>y.comm-x.comm||y.overall-x.overall).map((o,i)=>({...o,rank:i+1})), avg=k=>all.reduce((t,o)=>t+o[k],0)/(all.length||1);
  const A={...R.A,overall:avg('overall'),comm:avg('comm')}, a=A.k.acq, full=all.length&&all.every(o=>F[o.name]);
  const acqBar=x=>`<b>${n(x.m)}</b> <span class="muted">${pc(x.pct)}</span>`;
  const mv=(o,k)=>n(o.k[k].m);
  return sec('RPM '+dl(st.baseDate),(full?'Overall and final commission exactly as in the company file':'Calculated by the app (upload the RPM file again to show the company\'s own percentages)')+' · MTD figures, cumulative to '+dl2(st.baseDate)+', without the sales added since · ranked by final commission',tbl(['#','Store',['Overall','num'],['Final commission','num'],['Acquisition MTD','num'],...FU.map(k=>[KMAP[k].short,'num'])],
    rows.map(o=>`<tr><td>${o.rank}</td><td class="name">${stBadge(o)}${esc(o.name)}${dbtn('store',o.name)}</td>${heat(o.overall)}<td class="num">${commCell(o.comm,o.overall,true)}</td><td class="num">${acqBar(o.k.acq)}</td>${FU.map(k=>`<td class="num">${mv(o,k)}</td>`).join('')}</tr>`).concat(
    `<tr class="area"><td></td><td class="name">${esc(st.areaName)}</td>${heat(A.overall)}<td class="num">${commCell(A.comm,A.overall,true)}</td><td class="num">${acqBar(a)}</td>${FU.map(k=>`<td class="num">${n(A.k[k].m)}</td>`).join('')}</tr>`),{k:[2,3,4]}));
}
function leaderSec(R,suffix){ const RT=R.T, RA=R.A, a=RA.k.acq, rows=[...R.stores].sort((x,y)=>x.rank-y.rank), mx=RT.progress;
  const acqBar=x=>`<div class="cellbar"><span class="num cb-n">${n(x.m)}</span>${bar(x.pct,mx)}<span class="num muted cb-p">${pc(x.pct)}</span></div>`;
  return sec('Store leaderboard ('+srcLbl(RT.asOf)+')'+suffix,'Ranked by final commission · ★ = top 3 stores · press Details to open the store card',tbl(['#','Store',['Overall','num'],['Final commission','num'],'Acquisition MTD',['Acq proj.','num'],['Today','num'],'Status'],
    rows.map(s=>`<tr><td>${s.rank}</td><td class="name">${stBadge(s)}${esc(s.name)}${dbtn('store',s.name)}</td>${heat(s.overall)}<td class="num">${commCell(s.comm,s.overall)}</td><td>${acqBar(s.k.acq)}</td>${heat(s.k.acq.proj)}<td class="num plus">${s.today.acq?'+'+n(s.today.acq):dash}</td><td>${statusChip(s)}</td></tr>`).concat(
    `<tr class="area"><td></td><td class="name">${esc(st.areaName)}</td>${heat(RA.overall)}<td class="num">${commCell(RA.comm,RA.overall,true)}</td><td>${acqBar(a)}</td>${heat(a.proj)}<td class="num plus">${RA.today.acq?'+'+n(RA.today.acq):dash}</td><td></td></tr>`),{k:[2,3,5]})); }
function leaderSecs(){ if(!st.flexCap) return leaderSec(CX,''); return leaderSec(computeStores(lastDate(),true),' · original figures')+leaderSec(CX,' · with capping applied'); }
function heatSec(R,suffix){ return sec('Projection heat-map'+suffix,'Projected % of target at month-end pace · green 100%+ · yellow 90% to 99.9% · red below 90%',tbl(['Store',['Acquisition','num'],...fuHead(),['Overall','num'],['Final commission','num']],
    [...R.stores,R.A].map(s=>`<tr class="${s===R.A?'area':''}"><td class="name">${esc(s.name)}</td>${heat(s.k.acq.proj)}${fuHeat(s)}${heat(s.overall)}<td class="num comm">${pc(s.comm,1)}</td></tr>`))); }
function heatSecs(){ if(!st.flexCap) return heatSec(CX,''); return heatSec(computeStores(lastDate(),true),' · original figures')+heatSec(CX,' · with capping applied'); }
function viewArea(){
  const sorted=sortedByRank(), maxToday=Math.max(1,...ST.map(s=>s.today.acq));
  const hc=!!st.flexCap, view=hc&&UI.dashView==='cap'?'cap':'orig', P=hc&&view==='orig'?computeStores(lastDate(),true):CX, PS=P.stores, PA=P.A, pa=PA.k.acq, sfx=hc?(view==='cap'?' · with capping applied':' · original figures'):'';
  const ti=tierInfo(PA.overall), lowN=PS.filter(s=>r1(s.overall)<1).length, qual=S().qual, below=PA.closedToday<=0;
  const tv=x=>'tv-'+tone(x);
  const toggle=hc?`<div class="dv-seg"><span class="muted">Show</span>${seg([['orig','Original figures'],['cap','With capping']],view,'data-dv')}</div>`:'';
  return `
  ${head(`${MON[D(S().monthStart).getUTCMonth()]} ${D(S().monthStart).getUTCFullYear()} · Day ${n(T.elapsed)} of ${n(T.total)}`,esc(st.areaName)+' dashboard',toggle)}
  <div class="dash-hero"><div class="tile hero"><div class="eyebrow">Final commission${sfx}</div>
    <div class="v"><span class="${tv(PA.comm)}">${pc(PA.comm,1)}</span> <span class="chip ${PA.overall>=S().bonusFrom?'good':ti.t}">${esc(ti.l)}</span></div>
    <div class="s">Overall <b class="${tv(PA.overall)}">${pc(PA.overall,1)}</b> · average of the store final commissions</div>
    <div class="dh-bar"><div class="dh-t"><span>Acquisition ${n(pa.m)} of ${n(pa.t)}</span><b>${pc(pa.pct,1)}</b></div>${bar(pa.pct,T.progress)}
      <div class="dh-t muted"><span>${T.asOf>st.baseDate?`<span class="plus">+${n(A.today.acq)} on ${dl(T.asOf)}</span>`:'&nbsp;'}</span><span>Tick = where the month says you should be (${pc(T.progress,1)})</span></div></div></div></div>
  <div class="tiles dash-4">
    ${tile('Acq projection',`<span class="${tv(pa.proj)}">${pc(pa.proj,1)}</span>`,`<span class="${pa.proj>=1?'plus':'minus'}">${sgn((pa.proj-1)*100,1,'%')} vs 100%</span>`)}
    ${tile('Final commission if closed today',below?'Pays 0':`<span class="${tv(PA.closedToday)}">${pc(PA.closedToday,1)}</span>`,below?`Overall so far ${pc(PA.mtdOverall)} is under the ${pc(qual)} qualify line`:`Overall so far ${pc(PA.mtdOverall)} · <span class="${PA.ahead>=0?'plus':'minus'}">${pc(Math.abs(PA.ahead))} ${PA.ahead>=0?'ahead of':'behind'} pace</span>`)}
    ${tile('Stores at 100%+',`${PS.filter(s=>r1(s.overall)>=1).length} <span class="muted" style="font-size:.55em;font-weight:400">of ${PS.length}</span>`,lowN?`<a href="#focus" class="lnk">${lowN} need a push →</a>`:'All stores are in')}
    ${T.left>0?tile('Acquisition needed per day',n(whole(pa.daily)),`${n(T.left)} day${T.left===1?'':'s'} left to reach 100%`):tile('Days left','0','The month is over')}
  </div>
  ${leaderSec(P,sfx)}
  ${rpmSec()}
  ${heatSec(P,sfx)}
  ${T.asOf>st.baseDate? sec(`Sales added on ${dl(T.asOf)}`,`Acquisition (low + high + VF Cash) by store · area total ${n(A.today.acq)}`,hbars([...ST].sort((x,y)=>y.today.acq-x.today.acq).map(s=>({l:s.short,v:s.today.acq})),maxToday,v=>`<b>${n(v)}</b>`)):''}`;
}

/* =============== Store card =============== */
/* =============== Store card: what to sell in the days left to close at a chosen % =============== */
const RT_BOX=['acq','term','conn','adsl'], RT_NM={acq:'Acquisition lines',term:'Terminals (EGP)',conn:'Connectivity',adsl:'ADSL'};
/* month-end overall if `add` is sold on top of today's numbers. Same rules as the app: weights, boxes with no target follow acquisition, fixed part, acquisition cap unless High lines reach the lift. */
function rtClose(s,add,highAdd){ const S_=S(), hi=s.k.high, liftOk=hi.t>0&&(hi.m+highAdd)/hi.t>=S_.acqLift-1e-9, k={};
  RT_BOX.forEach(x=>{ const t=s.k[x].t; let p=t?(s.k[x].m+(add[x]||0))/t:0; if(x==='acq'&&!liftOk) p=Math.min(p,S_.acqCap); k[x]={t,proj:p}; });
  WK.forEach(x=>{ if(!k[x]) k[x]={t:s.k[x].t,proj:s.k[x].pct}; });
  return {overall:overallOf(k), pct:Object.fromEntries(RT_BOX.map(x=>[x,k[x].proj]))}; }
/* lowest overall that pays at least this final commission */
function rtOverallFor(comm){ for(let i=0;i<=40000;i++){ const o=i/10000; if(commission(o)>=comm-1e-9) return o; } return comm; }
function rtPlan(s,goal,days){
  const W=S().weights, boxes=RT_BOX.filter(x=>W[x]&&s.k[x].t>0), step={acq:1,term:1000,conn:1,adsl:1};
  const run=x=>s.k[x].run, base=x=>run(x)>0?run(x):s.k[x].t/Math.max(1,s.T.total)*.25, up=(x,v)=>Math.ceil(v/step[x]-1e-9)*step[x];
  const hiShare=s.k.acq.m?s.k.high.m/s.k.acq.m:0, hiLift=s.k.high.t>0?Math.max(0,Math.ceil(S().acqLift*s.k.high.t-s.k.high.m-1e-9)):null;
  const hiOf=(q,lift)=>lift?Math.max(hiLift,Math.round(q*hiShare)):Math.round(q*hiShare);
  const effort=(x,q,lift,d=days)=>{ if(q<=0) return 0; const r=run(x); let e=r>0?q/d/r:999; if(x==='acq'){ const h=hiOf(q,lift), hr=s.k.high.run; if(h>0) e=Math.max(e,hr>0?h/d/hr:999); } return e; };
  const hardest=p=>Math.max(...boxes.map(x=>effort(x,p.add[x],p.lift)));
  const reach=(add,lift)=>rtClose(s,add,hiOf(add.acq||0,lift)).overall>=goal-1e-9;
  /* the same multiple of each box's usual sales, so the boxes that sell faster carry more */
  const solve=lift=>{ const make=m=>{ const a={}; boxes.forEach(x=>a[x]=up(x,m*base(x)*days)); if(lift&&boxes.includes('acq')) a.acq=Math.max(a.acq,hiLift); return a; };
    if(!reach(make(200),lift)) return null; let lo=0,hi=200; for(let i=0;i<50;i++){ const md=(lo+hi)/2; if(reach(make(md),lift)) hi=md; else lo=md; }
    const add=make(hi), floor=lift?hiLift:0;
    /* take off what rounding up added */
    [...boxes].sort((a,b)=>add[b]/base(b)-add[a]/base(a)).forEach(x=>{ const min=x==='acq'?floor:0; while(add[x]-step[x]>=min){ add[x]-=step[x]; if(!reach(add,lift)){ add[x]+=step[x]; break; } } });
    return {add,lift,m:hi}; };
  const a=solve(false), b=hiLift>0?solve(true):null, plan=!a?b:(b&&hardest(b)<hardest(a)-1e-6?b:a);
  /* each box on its own */
  const alone={}; boxes.forEach(x=>{ const max=up(x,Math.max(s.k[x].t*4,base(x)*days*200)); const at=(q,lift)=>reach({[x]:q},lift);
    const find=lift=>{ const min=lift&&x==='acq'?hiLift:0; if(!at(max,lift)) return null; let lo=Math.ceil(min/step[x]),hi=Math.ceil(max/step[x]); while(lo<hi){ const md=(lo+hi)>>1; if(at(md*step[x],lift)) hi=md; else lo=md+1; } return lo*step[x]; };
    let q=find(false); if(x==='acq'&&hiLift>0){ const q2=find(true); if(q2!=null&&(q==null||effort(x,q2,true)<effort(x,q,false))){ q=q2; alone.lift=true; } } alone[x]=q; });
  return {boxes,plan,alone,hiLift,hiOf,effort}; }
function reachSec(s){
  if(!UI.rt||UI.rt.store!==s.name) UI.rt={store:s.name,pct:null,by:UI.rt?UI.rt.by:'o',days:null};
  const R=UI.rt, T_=s.T, left=Math.max(1,Math.ceil(T_.left-1e-9)), days=R.days||left;
  const now=rtClose(s,{},0).overall, pctIn=R.pct||Math.min(200,(Math.floor(now*20+1e-9)+1)*5), goalShown=pctIn/100, goal=R.by==='c'?rtOverallFor(goalShown):goalShown;
  const P=rtPlan(s,goal,days), usualAdd={}; RT_BOX.forEach(x=>usualAdd[x]=s.k[x].run*days);
  const usual=rtClose(s,usualAdd,s.k.high.run*days).overall, dTxt=n(days)+(days===1?' day':' days');
  const ctl=`<div class="ctrl dhcmp" style="margin:0 0 12px;gap:10px;flex-wrap:wrap;align-items:center"><label style="white-space:nowrap">Close at <input type="number" id="rt-pct" min="1" max="300" step="1" value="${pctIn}" style="width:76px" aria-label="Target percent"> %</label><select id="rt-by" aria-label="Target type"><option value="o" ${R.by==='o'?'selected':''}>Overall</option><option value="c" ${R.by==='c'?'selected':''}>Final commission</option></select><label style="white-space:nowrap">Days left <input type="number" id="rt-days" min="1" max="31" step="1" value="${days}" style="width:64px" aria-label="Days left"></label></div>`;
  const amt=(x,q)=>x==='term'?egp(q):n(q), perDay=(x,q)=>x==='term'?egp(Math.ceil(q/days/1000-1e-9)*1000):x==='adsl'&&q<days?n(q)+' in total':n(whole(q/days));
  const lvOf=(q,e)=>q<=0?['good','Nothing needed']:e>=999?['bad','Hard · none sold yet']:e<=1.2?['good','Easy']:e<=1.5?['warn','Stretch']:['bad','Hard'];
  const times=e=>e>0&&e<999?`<span class="muted">${e.toFixed(1)}× usual</span>`:'<span class="muted">–</span>';
  const head_=`<div class="tiles" style="margin-bottom:12px">${tile('If nothing more is sold',pc(now,1),`final commission ${pc(commission(now),1)}`)}${tile('At the usual daily sales',pc(usual,1),`final commission ${pc(commission(usual),1)}`)}${tile('Target',pc(goalShown,1),R.by==='c'?`final commission · needs overall ${pc(goal,1)}`:`overall · final commission ${pc(commission(goal),1)}`,'hero')}</div>`;
  let body;
  if(now>=goal-1e-9) body=take(`<b class="plus">Already there.</b> The store closes at the target even with no more sales.`);
  else if(!P.plan) body=take(`<b class="minus">Not reachable</b> with the current rules, even with very high sales. Try a lower target.`);
  else {
    const lv=P.boxes.map(x=>{ const q=P.plan.add[x], r=P.effort(x,q,P.plan.lift); return {x,q,r,l:lvOf(q,r)}; }), after=rtClose(s,P.plan.add,P.hiOf(P.plan.add.acq||0,P.plan.lift));
    const one=P.boxes.map(x=>({x,q:P.alone[x],r:P.alone[x]!=null?P.effort(x,P.alone[x],x==='acq'&&P.alone.lift):1e9})).sort((a,b)=>a.r-b.r);
    const best=one.find(o=>o.q!=null&&o.r<999), worst=[...one].reverse()[0];
    const hard=lv.filter(o=>o.l[0]==='bad').map(o=>RT_NM[o.x]);
    body=take(`To close at <b>${pc(goalShown)}</b> the store needs, in <b>${dTxt}</b>: ${lv.filter(o=>o.q>0).map(o=>`<b>${amt(o.x,o.q)}</b> ${o.x==='term'?'terminals':o.x==='acq'?'lines':RT_NM[o.x]}`).join(' + ')}. That takes it to <b>${pc(after.overall)}</b>.${hard.length?` <span class="minus">Well above the usual day in: ${hard.join(', ')}.</span>`:''}`)
      +(best?`<p class="note" style="margin:0 0 10px"><b>Easiest single box:</b> ${RT_NM[best.x]}${best.r<999?` (${best.r.toFixed(1)}× its usual day)`:''}. <b>Hardest:</b> ${RT_NM[worst.x]}${worst.q==null?' (cannot reach the target alone)':worst.r<999?` (${worst.r.toFixed(1)}× its usual day)`:' (none sold yet)'}.</p>`:'')
      +vx(tbl(['Box',['Sell (all boxes together)','num'],['Per day','num'],['Usual per day','num'],['Level','num'],['Box after','num'],['Or only this box','num']],
        lv.sort((a,b)=>(a.q<=0)-(b.q<=0)||a.r-b.r).map(o=>{ const x=o.x, k=s.k[x], a1=P.alone[x], hiQ=x==='acq'?P.hiOf(o.q,P.plan.lift):0;
          const split=x==='acq'&&o.q>0?`<br><span class="muted">High ${n(Math.min(o.q,hiQ))} · other ${n(Math.max(0,o.q-hiQ))}</span>`:'';
          return `<tr><td class="name">${RT_NM[x]}</td><td class="num"><span class="two2"><b>${amt(x,o.q)}</b>${split}</span></td><td class="num">${o.q>0?perDay(x,o.q):dash}</td><td class="num">${x==='term'?egp(k.run):k.run<10?k.run.toFixed(1):n(k.run)}</td><td class="num"><span class="chip ${o.l[0]}">${o.l[1]}</span></td>${heat(after.pct[x])}<td class="num">${a1==null?'<span class="muted">Not enough alone</span>':`<span class="two2"><b>${amt(x,a1)}</b><br>${times(one.find(z=>z.x===x).r)}</span>`}</td></tr>`; })))
      +`<p class="note" style="margin:8px 0 0">Easy = up to 1.2× the usual day · Stretch = up to 1.5× · Hard = more. “All boxes together” raises each box by the same share of its usual sales, so faster boxes carry more.${P.plan.lift?` High lines must reach ${pc(S().acqLift)} of target, otherwise acquisition stops counting at ${pc(S().acqCap)}.`:''}</p>`;
  }
  return sec('Reach a target',`${esc(s.name)} · close the month at ${pc(goalShown)} ${R.by==='c'?'final commission':'overall'} with ${dTxt} left · from the numbers as of ${dl(T_.asOf)}`,ctl+head_+body); }

function viewStore(){
  const s=byName(UI.store); if(!s) return head('Store card','No stores yet');
  const nt=nextTier(s,T), f=focusOf(s,T), pp=s.pp, AGx=computeAgents(), ag=AGx.list.filter(a=>a.s===s.name).sort((x,y)=>y.overall-x.overall);
  const ws=weeks(T), acqNeeded=s.k.acq.rem, eff=ws.reduce((a,w)=>a+w.ahead,0);
  const wkShare=w=> eff? s.k.acq.rem*w.ahead/eff : 0;
  const cb=x=>`<div class="cellbar">${bar(x.pct,T.progress)}<span class="num cb-p">${pc(x.pct)}</span></div>`;
  return `
  ${head('Store card',stBadge(s)+esc(s.name),`<label class="ctrl"><span class="muted">Store</span>${sel('store-sel',storeOpts(),s.name,'Store')}</label>`)}
  <p class="note" style="margin:-8px 0 0">${esc(s.manager||'')}${s.manager?' · ':''}${esc(s.band||'')}${s.band?' band · ':''}${esc(s.district||'')}</p>
  <div class="tiles">
    ${tile('Final commission',pc(s.comm,1),`${tierInfo(s.overall).l} · overall ${pc(s.overall,1)} · area ${pc(A.comm,1)}`,'hero')}
    ${tile('Overall',pc(s.overall,1),`Area average ${pc(A.overall,1)}`)}
    ${tile('Rank',`${s.rank} of ${ST.length}`,'by final commission')}
    ${tile('Status',statusChip(s),`Best KPI: ${KMAP[f.strongest.k].short} (${pc(f.strongest.proj)}) · weakest: ${KMAP[f.weakest.k].short} (${pc(f.weakest.proj)})`)}
    ${tile('Final commission if closed today',pc(s.closedToday,1),`Overall so far ${pc(s.mtdOverall,1)} vs ${pc(s.expected,1)} expected · ${s.paceStatus.toLowerCase()}`)}
    ${tile('Sales added latest day',n(s.today.acq),`acquisition on ${T.asOf>st.baseDate?dl(T.asOf):'company report'}`)}
  </div>
  ${sec('KPI overview',`Sales added on ${todayLbl()} shown under Today`,tbl(['KPI',['Target','num'],['MTD','num'],'MTD %',['Projection','num'],['vs Area','num'],['Remaining','num'],['Daily req.','num'],['Today','num']],
    KPIS.map(kd=>{ const x=s.k[kd.k], ar=A.k[kd.k]; if(!x.t) return ''; const d=(x.proj-ar.proj)*100;
      return `<tr><td class="name">${kd.label}${kd.w?` <span class="muted">· ${pc(S().weights[kd.w]||0)}</span>`:''}</td><td class="num">${val(kd,x.t)}</td><td class="num">${val(kd,x.m)}</td><td>${cb(x)}</td><td class="num">${chip(x.proj,pc(x.proj,1))}</td><td class="num ${d>=0?'plus':'minus'}">${sgn(d)}</td><td class="num">${val(kd,x.rem)}</td><td class="num">${per(kd,x.daily)}</td><td class="num plus">${s.today[kd.k]?'+'+val(kd,s.today[kd.k]):dash}</td></tr>`}))) }
  ${reachSec(s)}
  <div class="two">
  ${sec('Next commission jump',esc(nt.label||''),nt.top?`<p>${esc(nt.text)}</p>`:`<div class="tiles tiles3">${tile('Gap',pc(nt.gap,1),'of overall')}${tile('Final commission at next',pc(nt.commNext,1),'jump '+sgn(nt.jump*100,1,'%'))}${tile('Feasibility',nt.feas,nt.best?KMAP[nt.best].short+' is the best lever':'')}</div><p style="margin:12px 0 0">${esc(nt.text)}</p>`)}
  ${sec('Focus points','The two KPIs where this store can gain the most',`<div class="cards one"><div><b>Focus #1</b><p style="margin:4px 0 0">${esc(f.f1)}</p></div><div><b>Focus #2</b><p style="margin:4px 0 0">${esc(f.f2)}</p></div><div><b>Manager note</b><input type="text" data-note="${esc(s.name)}" value="${esc(st.notes[s.name]||'')}" placeholder="Type a note for this store" aria-label="Manager note" style="margin-top:6px"></div></div>`)}
  </div>
  ${sec('Prepaid control',`Cap ${pc(S().prepCap)} of GAs`,`<div class="tiles tiles3">${tile('Sold prepaid',n(pp.sold),`of ${n(pp.allowed)} allowed`)}${tile('Prepaid % of GAs',pc(pp.pct,1),pp.status)}${tile('Room left',n(pp.avail),'prepaid can still be sold')}</div>`)}
  ${storeShare(s,AGx)}
  ${teamPlan(s,AGx)}
  ${storeHistSec(s)}
  ${storeFinishSec(s,'the store would')}
  ${storeWatchSec(s.name,AGx)}
  ${sec('Agents in this store',`${ag.length} agents · ${hasAgFile()?'company file of '+dl(computeAgents().upto):'no company agents file yet'} · <a href="#agents" data-store="${esc(s.name)}" data-to="agents" style="color:var(--accent)">Open agents view</a>`,agentTable(ag,false))}`;
}

/* =============== Scorecard =============== */
function viewScorecard(){
  const rows=[...ST,A];
  const grp=kk=>kk.map(k=>`<th class="grp" colspan="5">${KMAP[k].label}</th>`).join('');
  const cols=kk=>kk.flatMap(k=>[[`<span class="hl">${KMAP[k].short} </span>Target`,'num'],[`<span class="hl">${KMAP[k].short} </span>MTD`,'num'],[`<span class="hl">${KMAP[k].short} </span>MTD %`,'num'],[`<span class="hl">${KMAP[k].short} </span>Proj.`,'num'],[`<span class="hl">${KMAP[k].short} </span>Daily`,'num']]);
  const cells=(s,kk)=>kk.map(k=>{ const x=s.k[k], kd=KMAP[k]; return `<td class="num">${val(kd,x.t)}</td><td class="num">${val(kd,x.m)}</td>${heat(x.pct)}${heat(x.proj)}<td class="num">${per(kd,x.daily)}</td>`}).join('');
  const block=(title,sub,kk)=>sec(title,sub,tbl([['Store','sticky1'],...cols(kk)],rows.map(s=>`<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td>${cells(s,kk)}</tr>`),{groups:`<th class="sticky1"></th>${grp(kk)}`}));
  const w=S().weights;
  return `${head('Store × KPI','KPI overview','<div class="note">Area projection and overall = simple average of the stores</div>')}
  ${block('Acquisition','Low + High + VF Cash = Total acquisition. Acquisition projection is capped at 100% unless High lines reach '+pc(S().acqLift)+'.',['low','high','vf','acq'])}
  ${block('Follow-up KPIs',FU.map(k=>KMAP[k].short).join(', '),FU)}
  ${sec('Weighted overall and final commission','Each KPI projection × its weight',tbl([['Store','sticky1'],['Acq proj.','num'],['Acq weighted','num'],...FU.map(k=>[KMAP[k].short+' weighted','num']),...(fixedW()?[['Fixed part','num']]:[]),['Overall','num'],['Final commission','num'],['Acq vs weight','num'],['Follow-up vs weight','num']],
    rows.map(s=>{ const acqW=(w.acq||0)*s.k.acq.proj, fw=FU.reduce((a,k)=>a+(w[k]||0)*effProj(s.k,k),0), fwt=FU.reduce((a,k)=>a+(w[k]||0),0); return `<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td>${heat(s.k.acq.proj)}<td class="num">${pc(acqW,1)}</td>${FU.map(k=>`<td class="num">${pc((w[k]||0)*effProj(s.k,k),1)}</td>`).join('')}${fixedW()?`<td class="num">${pc(fixedW())}</td>`:''}${heat(s.overall)}<td class="num">${commCell(s.comm,s.overall)}</td><td class="num ${acqW-(w.acq||0)>=0?'plus':'minus'}">${sgn((acqW-(w.acq||0))*100,1,'%')}</td><td class="num ${fw-fwt>=0?'plus':'minus'}">${sgn((fw-fwt)*100,1,'%')}</td></tr>`})))}`;
}

/* =============== Daily & trend =============== */
function cumSec(days,cumAct,pace){
  let ia=-1; cumAct.forEach((v,i)=>{ if(v!=null) ia=i; }); const a=A.k.acq, win=UI.cumWin==='7'?'7':'month';
  const act=ia>=0?cumAct[ia]:0, pp=ia>=0?pace[ia]:0, gap=act-pp, gp=pp?act/pp-1:0, projEnd=Math.round(a.proj*a.t), last=days.length-1;
  let effA=0,effE=0; days.forEach((d,i)=>{ const w=dayW(d); effE+=w; if(i<=ia) effA+=w; });
  const proj=days.map((d,i)=>{ if(ia<0||i<ia) return null; if(i===ia) return act; let e=0; for(let k=0;k<=i;k++) e+=dayW(days[k]); return act+(projEnd-act)*(e-effA)/Math.max(1e-9,effE-effA); });
  const from=win==='7'?Math.max(0,ia-6):0, to=win==='7'?ia:last, cut=v=>v.slice(from,to+1);
  const series=[{name:'Actual',vals:cut(cumAct),color:'var(--accent)'},{name:'Straight-line pace',vals:cut(pace),color:'var(--c3)',dash:true,noDots:true}];
  if(win==='month'&&ia>=0&&ia<last) series.push({name:'Projected at the current pace',vals:cut(proj),color:'var(--accent)',dash:true,noDots:true,endDot:true});
  const lg=[{name:'Actual (MTD)',color:'var(--accent)'},{name:'Straight-line pace',color:'var(--c3)'}].concat(series.length>2?[{name:'Projected at the current pace',color:'var(--accent)'}]:[]);
  const labels=cut(days.map(d=>String(D(d).getUTCDate())));
  const sum=ia>=0?`<div class="cumsum"><span>Actual <b>${n(act)}</b></span><span>Pace <b>${n(Math.round(pp))}</b></span><span class="${gap>=0?'plus':'minus'}"><b>${gap>=0?'+':'−'}${n(Math.abs(Math.round(gap)))} (${sgn(gp*100,1,'%')})</b></span>${win==='month'&&ia<last?`<span>Projected finish <b>${n(projEnd)}</b> of ${n(a.t)} · ${pc(a.proj,1)}</span>`:''}</div>`:'';
  return sec('Cumulative acquisition vs pace','All stores together · the green line is what was sold since the start of the month, the grey dashed line is the straight line to the target',
    `${seg([['month','Full month'],['7','Last 7 days']],win,'data-cumwin')}${sum}<div style="margin:6px 0">${legend(lg)}</div>${lineChart({labels,series,fmt:v=>n(v),every:win==='7'?1:5,min:win==='7'?undefined:0,dots:true})}<p class="note" style="margin:8px 0 0">One point for every company report saved this month (from the first one) and for every day of sales you added. The company sends cumulative totals, so days with no report or entry have no point.</p>`); }
const take=h=>`<p class="take">${h}</p>`;
const two=(a,b)=>`<span class="two2">${a}<br><span class="muted">${b}</span></span>`;
const vx=h=>`<div class="vx">${h}</div>`;
function trendBoard(){
  const L=ST.map(s=>({s,c:s.today.acq&&s.k.acq.run?s.today.acq/s.k.acq.run-1:null})).sort((x,y)=>(x.c==null)-(y.c==null)||(x.c||0)-(y.c||0));
  const beh=L.filter(x=>x.c!=null&&x.s.today.acq<x.s.k.acq.run*.9), ahd=L.filter(x=>x.c!=null&&x.s.today.acq>x.s.k.acq.run*1.1).length, on=L.filter(x=>x.c!=null).length-beh.length-ahd;
  const usual=r=>r>=10?n(r):r.toFixed(0);
  const chg=(t,r)=>{ const v=t/r-1; return Math.abs(v)<0.005?'<span class="muted">0%</span>':`<span class="${v>=0?'plus':'minus'}">${sgn(v*100,0,'%')}</span>`; };
  const cell=(s,k)=>{ const t=s.today[k], r=s.k[k].run; if(!t) return dash; return `<span class="two2"><span class="dv">${n(t)} of ${r<1?'under 1':usual(r)}</span>${r<1?'':'<br>'+chg(t,r)}</span>`; };
  return sec('Store trend board','What each store sold on the latest day, out of what it usually sells in a day (MTD ÷ working days). Behind = more than 10% under the usual day · Ahead = more than 10% over · – = no sales recorded that day',
    take(`<b class="minus">${beh.length} behind</b> · ${on} on pace · <b class="plus">${ahd} ahead</b>${beh.length?` · start with <b>${beh.slice(0,3).map(x=>esc(x.s.short)).join(', ')}</b>`:''}`)+
    vx(tbl([['Store','sticky1'],['Status','num'],['Acquisition sold / usual','num'],['Lines vs usual day','num'],...FU.map(k=>[KMAP[k].short+' sold / usual','num'])],
      L.map(({s,c})=>{ const g=c==null?null:Math.round(s.today.acq)-Math.round(s.k.acq.run);
        return `<tr><td class="name sticky1">${esc(s.short)}</td><td class="num">${c==null?dash:s.today.acq<s.k.acq.run*.9?'<span class="chip bad">Behind</span>':s.today.acq>s.k.acq.run*1.1?'<span class="chip good">Ahead</span>':'<span class="muted">On pace</span>'}</td><td class="num">${cell(s,'acq')}</td><td class="num">${g==null?dash:g===0?'<span class="muted">0</span>':`<b class="${g>0?'plus':'minus'}">${g>0?'+':'−'}${n(Math.abs(g))}</b>`}</td>${FU.map(k=>`<td class="num">${cell(s,k)}</td>`).join('')}</tr>`; }),{center:true,k:[1,2,3]})));
}
function viewDaily(){
  const days=T.days;
  /* from the latest company report on: computed live. Before it: the saved snapshot of each earlier company report (one is saved every time a store report is uploaded) */
  const names=new Set(st.stores.map(x=>x.name)), savedAcq=d=>{ const h=HIST.find(x=>x.d===d&&SSn(x)); if(!h) return null; let t=0,c=0; Object.keys(h.s.s).forEach(k=>{ if(names.has(k)){ t+=+h.s.s[k].a||0; c++; } }); return c?t:null; };
  const cumAct=days.map(d=>{ if(d>T.asOf) return null; if(d<st.baseDate) return d>=S().monthStart?savedAcq(d):null; return (d===st.baseDate||st.daily[d]) ? computeStores(d).A.k.acq.m : null; });
  let effC=0; const pace=days.map(d=>{ effC+=dayW(d); return A.k.acq.t*effC/T.total; });
  const rowsD=entryDates().map(d=>{ const o={d}; KP.forEach(k=>o[k]=0); st.stores.forEach(s=>{ const x=(st.daily[d]||{})[s.name]||{}; KP.forEach(k=>o[k]+=+x[k]||0); }); return o; });
  const pv=CX.prev, moved=ST.map(s=>{ const p=pv?pv.stores.find(x=>x.name===s.name):null; return {s,p,mv:p?p.rank-s.rank:0}; });
  const acc=ST.filter(s=>s.k.acq.run&&s.today.acq>s.k.acq.run*1.1).length, slow=ST.filter(s=>s.k.acq.run&&s.today.acq&&s.today.acq<s.k.acq.run*.9).length;
  const climb=[...moved].sort((a,b)=>b.mv-a.mv)[0], fall=[...moved].sort((a,b)=>a.mv-b.mv)[0];
  const trend=(a,b)=>{ const v=b?a/b-1:null; return v==null?dash:Math.abs(v)<0.005?'<span class="muted">0%</span>':`<span class="${v>=0?'plus':'minus'}">${sgn(v*100,0,'%')}</span>`; };
  const baseAcq=ST.reduce((a,s)=>a+(st.storeBase[s.name].low||0)+(st.storeBase[s.name].high||0)+(st.storeBase[s.name].vf||0),0);
  return `${head(`As of ${dl2(T.asOf)}`,'Daily & trend','<div class="note">Day-by-day numbers, and who is speeding up or slowing down</div>')}
  ${cumSec(days,cumAct,pace)}
  <div class="tiles">${tile('Accelerating stores',acc,`of ${ST.length} · latest day above run-rate by 10%+`)}${tile('Slowing stores',slow,'latest day below run-rate by 10%+')}${tile('Biggest climber',climb&&climb.mv>0?esc(climb.s.short):'n/a',climb&&climb.mv>0?`up ${climb.mv} place(s) since the previous day`:'no rank move yet')}${tile('Biggest faller',fall&&fall.mv<0?esc(fall.s.short):'n/a',fall&&fall.mv<0?`down ${-fall.mv} place(s)`:'no rank move yet')}</div>
  ${trendBoard()}
  ${dailyAcqSec()}
  ${momentumSec()}
  ${sec('Daily totals (area)','Sales added each day, from the Enter data screen',tbl(['Date','Day',['Total acq.','num'],...KP.map(k=>[KMAP[k].short+(KMAP[k].money?' (EGP)':''),'num'])],
    (st.baseDate>=S().monthStart?[`<tr class="area"><td>${dl(st.baseDate)}</td><td>${dow(st.baseDate)}</td><td colspan="${KP.length+1}" class="muted">Company report (starting point: acquisition ${n(baseAcq)})</td></tr>`]:[]).concat(rowsD.map(r=>`<tr><td>${dl(r.d)}</td><td>${dow(r.d)}</td><td class="num"><b>${n(r.low+r.high+r.vf)}</b></td>${KP.map(k=>`<td class="num">${KMAP[k].money?egp(r[k]):n(r[k])}</td>`).join('')}</tr>`))))}`;
}

/* =============== Agents (company file, exactly as uploaded) =============== */
function agentTable(list, showStore){ const bs0=2+(showStore?1:0);
  return tbl(['#',['Agent','sticky1'],...(showStore?['Store']:[]),['Acquisition','num'],'MTD %',['Acq proj.','num'],...fuHead(),['Overall','num'],['Commission','num'],['Acq / day','num'],['Move','num']],
    list.map((a,i)=>{ const pcell=x=>a.k[x].t?chip(a.k[x].proj,pc(a.k[x].proj)):dash; const bs=byName(a.s);
      return `<tr class="${a.rank<=10?'top10':''}"><td>${a.rank}</td><td class="name sticky1">${a.rank<=10?`<span class="topb t${a.rank<=3?a.rank:''}" title="Top 10 in the area">★ ${a.rank}</span>`:''}${esc(a.n)}${dbtn('agent',a.key)}</td>${showStore?`<td>${esc(bs?bs.short:a.s)}</td>`:''}<td class="num">${n(a.k.acq.m)} / ${n(a.k.acq.t)}</td><td>${bar(a.k.acq.pct,a.T.progress)}</td><td class="num">${pcell('acq')}</td>${FU.map(k=>`<td class="num">${pcell(k)}</td>`).join('')}${heat(a.overall)}<td class="num">${commCell(a.comm,a.overall)}</td><td class="num">${n(whole(a.k.acq.daily))}</td><td class="num">${moveCell(moveOf(a))}</td></tr>`}),{k:[bs0,bs0+3+FU.length,bs0+4+FU.length]});
}
function agentCard(a,AG){
  const T_=AG.T, nt=nextTier(a,T_), bs=byName(a.s), ks=KPIS.filter(kd=>a.k[kd.k].t>0), left=ks.filter(kd=>a.k[kd.k].rem>0), done=ks.length-left.length;
  const names=L=>L.map(kd=>esc(kd.label)).join(', ');
  const sum=!left.length?'<b class="plus">All targets reached.</b>':`Reached <b>${n(done)} of ${n(ks.length)}</b> targets${T_.left?` with ${n(T_.left)} working days left`:''}. Still open: <b>${names(left)}</b>.`;
  const todo=left.length&&T_.left?`<h3 class="agh">What to sell every day</h3><div class="todo">${left.map(kd=>{ const x=a.k[kd.k]; return `<div><span class="muted">${esc(kd.label)}</span><b>${per(kd,x.daily)} a day</b><span class="muted">${val(kd,whole(x.rem))} left</span></div>`; }).join('')}</div>`:'';
  const parts=left.filter(kd=>['low','high','vf'].includes(kd.k)), tot=a.k.acq, mix=tot.t>0&&T_.left&&parts.some(kd=>whole(a.k[kd.k].daily)>whole(tot.daily))?`<p class="note" style="margin:6px 0 0">${tot.rem>0?`Total acquisition only needs ${n(whole(tot.daily))} a day`:'Total acquisition is already reached'}: what he sold above target in the other lines counts in the total.</p>`:'';
  const rows=ks.map(kd=>{ const x=a.k[kd.k], should=x.t*T_.progress, gap=x.m-should; return `<tr><td class="name">${kd.label}</td><td class="num">${val(kd,x.t)}</td><td class="num"><b>${val(kd,x.m)}</b></td><td class="num">${pc(x.pct)}</td><td class="num">${val(kd,should)}</td><td class="num ${gap>=0?'plus':'minus'}">${gap>=0?'+':'−'}${val(kd,Math.abs(gap))}</td><td class="num">${chip(x.proj,pc(x.proj,1))}</td><td class="num">${x.rem>0?per(kd,x.daily):'<span class="chip good">Done</span>'}</td></tr>`; });
  let step;
  if(!T_.left) step='<p>The month is over.</p>';
  else if(nt.top) step='<p><b>Already in the top commission tier.</b> Keep the daily numbers steady.</p>';
  else step=`<p><b>${esc(nt.label)}: final commission ${pc(a.comm,1)} → ${pc(nt.commNext,1)}</b> ${effChip(nt.feas)}</p><p class="muted" style="margin:2px 0 0">${nt.need?`${needTxt(nt)}${nt.need.perDay!=null?`, on top of ${nt.best==='term'?egp(a.k[nt.best].run):n(a.k[nt.best].run)} a day now`:''}.`:esc(nt.text)}</p>`;
  const c=coachNote(a,AG), extra=c&&!/^(Closest commission|In the top|On the way)/.test(c.why)?`<div class="coach"><div class="eyebrow">Coaching note</div><p><b>${esc(c.why)}</b></p><p class="muted" style="margin:2px 0 0">${esc(c.do)}</p></div>`:'';
  const p=prevSnap(AG), o=p&&p.s.a[a.key];
  let move='<p class="note" style="margin:0">Shows after two company files are saved.</p>';
  if(o){ const add=Math.round(a.k.acq.m-o[2]), d=Math.round((a.overall-o[0]/1000)*100), mv=o[3]?o[3]-a.rank:0;
    move=`<p style="margin:0">Since ${dl(p.d)}: <b>${add>0?'+'+n(add):n(add)}</b> acquisition lines · overall <b class="${d>0?'plus':d<0?'minus':''}">${d>0?'+':d<0?'−':''}${Math.abs(d)}%</b> · area rank ${mv>0?`<b class="plus">up ${mv}</b>`:mv<0?`<b class="minus">down ${-mv}</b>`:'<b>same</b>'}</p>`; }
  return sec(`${esc(a.n)} · ${esc(bs?bs.short:a.s)}`,`Company agents file of ${dl(AG.upto)}`,
   take(sum)+`<div class="tiles agm-t">${tile('Final commission',pc(a.comm,1),tierInfo(a.overall).l,'hero')}${tile('Overall',pc(a.overall,1),chip(a.overall,label(a.overall)))}${tile('Rank in store',`${n(a.rankStore)} of ${n(a.storeCount)}`,'')}${tile('Rank in area',`${n(a.rank)} of ${n(AG.list.length)}`,'')}</div>`+
   todo+mix+`<h3 class="agh">Each product</h3>`+vx(tbl(['KPI',['Target','num'],['MTD','num'],['MTD %','num'],['Should be today','num'],['Gap','num'],['Projection','num'],['Needed / day','num']],rows,{k:[2,5,7]}))+
   `<h3 class="agh">Next commission step</h3>${step}${extra}<h3 class="agh">Movement</h3>${move}`);
}
function agentPopup(){
  if(UI.agSel&&UI.agPage&&UI.agPage!==CUR) UI.agSel=null;
  const AG=UI.agSel?computeAgents():null, a=AG&&AG.list.find(x=>x.key===UI.agSel);
  if(!a){ UI.agSel=null; UI.agPage=null; return ''; }
  UI.agPage=CUR;
  return `<div class="agm" role="dialog" aria-modal="true" aria-label="Agent details"><div class="agm-box"><div class="agm-bar"><button type="button" class="btn agm-x" data-close="1">✕ Close</button></div>${agentCard(a,AG)}</div></div>`;
}
function agentMtd(AG,L){ /* same formulas as the store "MTD vs month progress" */
  const exp=paceExp(AG.T.progress), stat=d=>d>=0?'Ahead':d>=-.02?'Near pace':'Behind';
  return L.map(a=>{ const k=a.k, wm={}; WK.forEach(x=>wm[x]=(noTg(k,x)?k.acq.pct:k[x].pct)*(S().weights[x]||0)); const mtd=WK.reduce((t,x)=>t+wm[x],fixedW()), ahead=mtd-exp; return {a,wm,mtd,exp,ahead,status:stat(ahead),closed:commission(mtd)}; }).sort((p,r)=>r.mtd-p.mtd||p.a.n.localeCompare(r.a.n));
}
function agentMtdSec(M,O){ /* O = the official store (or area) row of Pace & MTD, never an average of the agents */
  if(!M.length) return '';
  const lim=UI.agmLimit||20, mtd=O.mtdOverall, exp=O.expected, ahead=O.ahead;
  const chipS=t=>`<span class="chip ${t==='Ahead'?'good':t==='Near pace'?'warn':'bad'}">${t}</span>`;
  const cells=r=>`${WK.map(x=>`<td class="num">${pc(r.wm[x],1)}</td>`).join('')}${fixedW()?`<td class="num">${pc(fixedW())}</td>`:''}${heat(r.mtd)}<td class="num">${pc(r.exp,1)}</td><td class="num ${r.ahead>=0?'plus':'minus'}">${sgn(r.ahead*100,1,'%')}</td><td>${chipS(r.status)}</td><td class="num">${pc(r.closed,1)}</td>`;
  const rows=M.slice(0,lim).map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}</td><td>${esc((byName(r.a.s)||{}).short||r.a.s)}</td>${cells(r)}</tr>`);
  rows.push(`<tr class="area"><td class="name">${esc(O.name)}</td><td></td>${cells({wm:O.wm,mtd,exp,ahead,status:O.paceStatus,closed:O.closedToday})}</tr>`);
  const k0=2+WK.length+(fixedW()?1:0);
  return `<div class="tiles">${tile(esc(O.name)+' MTD overall',pc(mtd,1),`expected ${pc(exp,1)}`,'hero')}${tile('Ahead / behind pace',sgn(ahead*100,1,'%'),O.paceStatus)}${tile('Agents ahead of pace',`${n(M.filter(r=>r.ahead>=0).length)} of ${n(M.length)}`,'MTD overall vs month progress')}</div>`+
   sec('MTD vs month progress',`MTD % of target × weight. Below 70% pays zero if the month closed today. Highest first · boxes and last row = Pace & MTD on ${dl(T.asOf)}`,
    '<div class="fnl vx agmtd">'+tbl(['Agent','Store',...WK.map(x=>[KMAP[x].short+' ('+pc(S().weights[x]||0)+')','num']),...(fixedW()?[['Fixed part','num']]:[]),['MTD overall','num'],['Expected','num'],['Ahead / behind','num'],'Status',['If closed today','num']],rows,{k:[k0,k0+2,k0+3]})+'</div>'+
    (M.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="agm-more">Show 20 more</button> <span class="muted">${n(lim)} of ${n(M.length)}</span></p>`:''));
}
function viewAgentsPace(){
  const AG=computeAgents(), K=UI.agpK||'acq', kd=KMAP[K], T_=AG.T, sf=UI.agpStore||'all', q=(UI.agpQ||'').toLowerCase(), lim=UI.agpLimit||20;
  const O=(sf!=='all'&&ST.find(s=>s.name===sf))||A;
  const F=AG.list.filter(a=>(sf==='all'||a.s===sf)&&a.n.toLowerCase().includes(q)), M=agentMtd(AG,F.filter(a=>a.k.acq.t>0));
  const L=F.filter(a=>a.k[K].t>0).map(a=>{ const x=a.k[K], should=x.t*T_.progress; return {a,x,should,gap:x.m-should,r:should?(x.m-should)/should:0}; }).sort((p,r)=>r.r-p.r||p.a.n.localeCompare(r.a.n));
  const beh=L.filter(r=>r.gap<0).length;
  const cells=(should,actual,gap,pct)=>`<td class="num">${val(kd,should)}</td><td class="num">${val(kd,actual)}</td><td class="num ${gap>=0?'plus':'minus'}">${gap>=0?'+':'−'}${val(kd,Math.abs(gap))}</td><td class="num ${gap>=0?'plus':'minus'}">${sgn(should?gap/should*100:0,1,'%')}</td><td>${bar(pct,T_.progress)}</td>`;
  const rows=L.slice(0,lim).map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}</td><td>${esc((byName(r.a.s)||{}).short||r.a.s)}</td>${cells(r.should,r.x.m,r.gap,r.x.pct)}</tr>`);
  const ox=O.k[K]; if(L.length&&ox.t>0) rows.push(`<tr class="area"><td class="name">${esc(O.name)}</td><td></td>${cells(ox.t*T.progress,ox.m,ox.m-ox.t*T.progress,ox.pct)}</tr>`);
  return head(`Company agents file of ${dl2(AG.upto)} · ${n(T_.left)} working days left`,'Agents Pace & MTD','<div class="note">Where each agent should be today, and where he is</div>')+
   `<div class="ctrl" style="margin:12px 0">${sel2('agp-store',[['all',`All stores (${AG.list.length})`],...storeOpts()],sf,'Store')}<input type="text" id="agp-q" placeholder="Search agent" value="${esc(UI.agpQ||'')}" aria-label="Search agent"></div>`+
   agentMtdSec(M,O)+seg(KPIS.map(x=>[x.k,x.short]),K,'data-agpk')+
   sec(`Pace gap · ${kd.label}`,'Should be = target ÷ working days × days elapsed · gap below 0 means behind · highest first · last row = Pace & MTD',
     (L.length?take(`<b class="minus">${n(beh)} behind</b> · <b class="plus">${n(L.length-beh)} on or ahead of pace</b>`):'')+
     '<div class="fnl vx">'+tbl(['Agent','Store',['Should be','num'],['Actual','num'],['Gap','num'],['Gap % of should-be','num'],'Pace'],rows,{k:[2,3,4]})+'</div>'+
     (L.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="agp-more">Show 20 more</button> <span class="muted">${n(lim)} of ${n(L.length)}</span></p>`:''));
}

/* =============== Focus points =============== */
function lostSec(){
  const W=S().weights, ks=WK.filter(x=>W[x]), lost=(o,x)=>W[x]*Math.max(0,1-effProj(o.k,x))*100;
  const f=q=>q<=0.05?'<span class="muted">0%</span>':q<0.5?'<span class="muted">&lt;1%</span>':`<span class="minus">−${q.toFixed(0)}%</span>`;
  const L=ST.map(s=>{ const v=ks.map(x=>lost(s,x)), mx=Math.max(...v); return {s,v,mx,tot:v.reduce((t,q)=>t+q,0),big:mx>0.05?ks[v.indexOf(mx)]:null}; }).sort((x,y)=>y.tot-x.tot);
  const fix=(k,q)=>k?`<b>${KMAP[k].short}</b> ${f(q)}`:'<span class="chip good">Nothing lost</span>';
  const rows=L.map(r=>`<tr><td class="name">${esc(r.s.short)}</td><td class="num"><b>${f(r.tot)}</b></td><td>${fix(r.big,r.mx)}</td>${r.v.map(q=>`<td class="num">${q>0.05&&q===r.mx?`<b>${f(q)}</b>`:f(q)}</td>`).join('')}</tr>`);
  const av=ks.map(x=>ST.reduce((t,s)=>t+lost(s,x),0)/ST.length), avT=av.reduce((t,q)=>t+q,0), am=Math.max(...av), ak=am>0.05?ks[av.indexOf(am)]:null;
  rows.push(`<tr class="area"><td class="name">${esc(st.areaName)} (average)</td><td class="num"><b>${f(avT)}</b></td><td>${fix(ak,am)}</td>${av.map(q=>`<td class="num">${f(q)}</td>`).join('')}</tr>`);
  rows.push(`<tr><td class="name muted">Stores below 100%</td><td></td><td></td>${ks.map(x=>`<td class="num muted">${ST.filter(s=>s.k[x].proj<1).length}</td>`).join('')}</tr>`);
  return sec('Where points are lost','How many points of the overall each store is missing on each KPI (weight × the gap to 100%). 0% = nothing lost. The store losing the most is on top',
    (ak?take(`The area loses <b>${avT.toFixed(0)}%</b> on average, mostly on <b>${KMAP[ak].short}</b> · <b>${esc(L[0].s.short)}</b> loses the most (${L[0].tot.toFixed(0)}%)`):'')+
    vx(tbl(['Store',['Total lost','num'],'Fix first',...ks.map(x=>[KMAP[x].short+' (weight '+pc(W[x])+')','num'])],rows,{k:[1,2]})));
}
function viewFocus(){
  const best=sortedByRank()[0], worst=sortedByRank()[ST.length-1], a=A.k.acq, on=ST.filter(s=>r1(s.overall)>=1).length, wa=ST.filter(s=>r1(s.overall)<1&&r1(s.overall)>=BAND).length, ri=ST.length-on-wa;
  const ups=WK.filter(x=>S().weights[x]).map(x=>({x,up:ST.reduce((t,s)=>t+S().weights[x]*Math.max(0,1-s.k[x].proj),0)/ST.length*100,below:ST.filter(s=>s.k[x].proj<1).length})).sort((p,q)=>q.up-p.up);
  const pri=[...ST].sort((x,y)=>x.overall-y.overall); pri.forEach((s,i)=>s.pri=i+1);
  return `${head(`As of ${dl2(T.asOf)} · day ${n(T.elapsed)} of ${n(T.total)}`,'Focus points','<div class="note">Auto-written from today\'s numbers</div>')}
  ${sec('Area headlines','',`<div class="cards" style="grid-template-columns:1fr"><div>Acquisition: ${n(a.m)} of ${n(a.t)} (${pc(a.pct,1)}) on day ${n(T.elapsed)} of ${n(T.total)}. Month-end pace should be ${pc(T.progress,1)}; area is projecting ${pc(a.proj)}. Needs ${n(a.daily)} lines/day for the remaining ${n(T.left)} days.</div><div>Best store: ${esc(best.name)} (${pc(best.overall)} overall). Needs most help: ${esc(worst.name)} (${pc(worst.overall)} overall).</div><div>Stores on track (overall 100%+): ${on} · Watch: ${wa} · At risk (below ${pc(S().qual)} = zero commission): ${ri}</div><div>Area priority KPI: ${KMAP[ups[0].x].short} - the biggest upside on the area overall (+${ups[0].up.toFixed(0)}% overall if every store reached 100% on it). ${ups[0].below} of ${ST.length} stores are projecting below 100% on it.</div></div>`)}
  ${lostSec()}
  ${sec('Store focus board','Priority 1 = most help · focus #1 / #2 = the two KPIs where the store gains the most overall',tbl(['Priority','Store',['Overall','num'],['Commission','num'],'Status','Strongest KPI','Weakest KPI',['Gap strongest to weakest','num'],'Focus #1 - what to do','Focus #2 - what to do','Manager note'],
    pri.map(s=>{ const f=focusOf(s,T); return `<tr><td>${s.pri}</td><td class="name">${esc(s.name)}</td>${heat(s.overall)}${heat(s.comm)}<td>${statusChip(s)}</td><td>${KMAP[f.strongest.k].short}<br><span class="muted">${pc(f.strongest.proj)} projected</span></td><td>${KMAP[f.weakest.k].short}<br><span class="muted">${pc(f.weakest.proj)} projected</span></td><td class="num">${((f.strongest.proj-f.weakest.proj)*100).toFixed(0)}%${(f.strongest.proj-f.weakest.proj)>=.4?'<br><span class="chip warn" style="font-size:11px;padding:2px 7px">Lopsided</span>':''}</td><td class="txt">${esc(f.f1)}</td><td class="txt">${esc(f.f2)}</td><td><input type="text" data-note="${esc(s.name)}" value="${esc(st.notes[s.name]||'')}" aria-label="Manager note ${esc(s.short)}"></td></tr>`}))) }`;
}


/* =============== Next tier =============== */
function viewNext(){
  const rows=ST.map(s=>({s,nt:nextTier(s,T)})).sort((x,y)=>(x.nt.top?9:x.nt.gap)-(y.nt.top?9:y.nt.gap));
  const near=rows.filter(r=>!r.nt.top&&r.nt.gap<=.05).length, avgJump=rows.filter(r=>!r.nt.top).reduce((a,r)=>a+r.nt.jump,0)/Math.max(1,rows.filter(r=>!r.nt.top).length), first=rows[0];
  const c=cliffs();
  return `${head(`As of ${dl2(T.asOf)} · ${n(T.left)} days left`,'Next commission tier','<div class="note">The shortest path to the next commission jump</div>')}
  <div class="tiles">
    ${tile('Closest to a jump',first.s.short,first.nt.top?'Top tier':`needs ${pc(first.nt.gap,1)} more overall`)}
    ${tile('Stores within 5% of a jump',near,`of ${ST.length} stores`)}
    ${tile('Average commission jump',sgn(avgJump*100,1,'%'),'if each store crosses its next cliff')}
    ${tile('Days left to make it',n(T.left),`as of ${dl2(T.asOf)}`)}
  </div>
  ${sec('Store board','Priority 1 = closest to a commission jump',tbl(['Priority','Store',['Overall','num'],['Commission now','num'],'Next jump at',['Gap (overall)','num'],['Commission at next','num'],['Commission jump','num'],'Best lever',['Extra / day','num'],'Feasibility','What to do'],
    rows.map((r,i)=>{ const {s,nt}=r; return nt.top?`<tr><td>${i+1}</td><td class="name">${esc(s.name)}</td>${heat(s.overall)}${heat(s.comm)}<td colspan="7" class="txt">${esc(nt.text)}</td></tr>`:
     `<tr><td>${i+1}</td><td class="name">${esc(s.name)}</td>${heat(s.overall)}${heat(s.comm)}<td>${esc(nt.label)}</td><td class="num">${pc(nt.gap,1)}</td><td class="num">${pc(nt.commNext,1)}</td><td class="num plus">${sgn(nt.jump*100,1,'%')}</td><td>${nt.best?KMAP[nt.best].short:'–'}</td><td class="num">${nt.need?(nt.need.perDay!=null?(nt.best==='term'?egp(nt.need.perDay)+' EGP':n(nt.need.perDay)):n(nt.need.total)+' total'):''}</td><td>${nt.feas==='Easy'?'<span class="chip good">Easy</span>':nt.feas==='Stretch'?'<span class="chip warn">Stretch</span>':'<span class="chip bad">'+nt.feas+'</span>'}</td><td class="txt">${esc(nt.text)}</td></tr>`}))) }
  ${sec('Commission rules','Same rules as your RE sheet',tbl(['Overall','Final commission'],[`<tr><td>Below ${pc(S().qual)}</td><td>No commission (0%)</td></tr>`,`<tr><td>${pc(S().qual)} to under ${pc(S().bonusFrom)}</td><td>Paid as-is</td></tr>`].concat(S().tiers.map((t,i)=>`<tr><td>${pc(i?S().tiers[i-1].upTo:S().bonusFrom)} to ${pc(t.upTo)}</td><td>Overall + ${Math.round(t.bonus*100)}% bonus</td></tr>`),[`<tr><td>${pc(S().tiers[S().tiers.length-1].upTo)} to ${pc(S().flatUpTo)}</td><td>Flat ${pc(S().flatVal)}</td></tr>`,`<tr><td>Above ${pc(S().flatUpTo)}</td><td>Raw overall paid</td></tr>`])))}`;
}


/* =============== Weekly plan =============== */
/* Weekly split: each week gets its own share of the target; the missing (expected by now minus MTD) is added to this week. If ahead, the surplus is taken off the nearest weeks. */
function planSplit(x,ws,TT){ const ah=ws.map(w=>w.ahead>0?w.ahead:0), tot=(TT||T).total||1, out=ah.map(a=>Math.max(0,x.t)*a/tot); const base=out.reduce((p,q)=>p+q,0); let d=(x.rem||0)-base;
  if(!out.some(v=>v>0)) return out; if(d>=0){ out[ah.findIndex(a=>a>0)]+=d; } else { for(let i=0;i<out.length&&d<0;i++){ const t=Math.min(out[i],-d); out[i]-=t; d+=t; } }
  return out; }
function planStatus(m,t){ const e=t*T.progress; const r=e?m/e:1; return r>=1?'On Track':r>=.9?'Watch':'Behind'; }
const planChip = s=>`<span class="chip ${s==='On Track'?'good':s==='Watch'?'warn':'bad'}">${s}</span>`;
function viewPlan(){
  const kd=KMAP[UI.planK], a=A.k[UI.planK], ws=weeks(T), eff=ws.reduce((x,w)=>x+w.ahead,0), cur=ws.find(w=>w.ahead>0), nxt=ws.filter(w=>w.ahead>0)[1];
  const share=w=>eff?w.ahead/eff:0;
  const behind=ST.filter(s=>s.k[UI.planK].t && planStatus(s.k[UI.planK].m,s.k[UI.planK].t)==='Behind').length, watch=ST.filter(s=>s.k[UI.planK].t && planStatus(s.k[UI.planK].m,s.k[UI.planK].t)==='Watch').length;
  const spl=x=>planSplit(x,ws), ci=ws.indexOf(cur), ni=ws.indexOf(nxt), later=x=>spl(x).reduce((p,q,i)=>p+(i>ci&&i!==ni&&ws[i].ahead>0?q:0),0);
  const aSpl=planSplit(a,ws);
  const standExp=a.t*T.progress, standGap=a.m-standExp; let reach=a.m;
  const weekRows=ws.map((w,i)=>{ if(!w.ahead) return ''; reach+=aSpl[i]; return `<div class="wk"><span class="muted">${w===cur?'This week':w===nxt?'Next week':'Later'} · ${dl(w.from)} – ${dl(w.to)}</span><span>Sell <b>${val(kd,aSpl[i])}</b></span><span class="muted">to reach ${val(kd,reach)} by ${dl(w.to)}</span></div>`; }).join('');
  return `${head(`${MON[D(S().monthStart).getUTCMonth()]} ${D(S().monthStart).getUTCFullYear()} · ${n(T.left)} working days left`,'Weekly plan','<div class="note">What every store must sell this week and next</div>')}
  ${seg(KPIS.map(x=>[x.k,x.short]),UI.planK,'data-planK')}
  <div class="tiles">
    ${tile('Effective days left',n(T.left),`of ${n(T.total)} (${monthDays().filter(d=>dayW(d)<1).length} half-days)`)}
    ${tile('Area MTD %',pc(a.pct,1),`expected ${pc(T.progress,1)} · ${behind} behind · ${watch} on watch`)}
  </div>
  ${sec('Where the area stands',`${kd.short} · all stores together`,
    take(a.rem>0?`<b class="${standGap>=0?'plus':'minus'}">${standGap>=0?'Ahead':'Behind'} by ${val(kd,Math.abs(standGap))}</b> today. To hit the target, sell <b>${val(kd,a.rem)}</b> more${T.left?`: <b>${per(kd,a.daily)}</b> a day for ${n(T.left)} working days`:''}.`:'<b class="plus">Target reached.</b>')+
    `<div class="stand"><div><span class="muted">Sold so far</span><b>${val(kd,a.m)}</b><span class="muted">${pc(a.pct)} of target</span></div><div><span class="muted">Should be by today</span><b>${val(kd,standExp)}</b><span class="muted">${pc(T.progress)} of target</span></div><div><span class="muted">Month target</span><b>${val(kd,a.t)}</b><span class="muted">100%</span></div></div><div class="standbar">${bar(a.pct,T.progress)}</div><p class="note" style="margin:6px 0 10px">The mark on the bar is where the area should be today.</p>${weekRows}`)}
  ${sec('Store plan','Spread by working days',tbl([['Store','sticky1'],['Target','num'],['MTD','num'],['MTD %','num'],['Expected by now','num'],['vs achieved','num'],['Remaining','num'],['This week','num'],['Next week','num'],['Later weeks','num'],['Run-rate / day','num'],['Needed / day','num'],['Effort (x)','num'],'Status'],
    [...ST,A].map(s=>{ const x=s.k[UI.planK]; if(!x.t) return ''; const exp=x.t*T.progress, gap=x.m-exp, st2=planStatus(x.m,x.t);
      return `<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td><td class="num">${val(kd,x.t)}</td><td class="num">${val(kd,x.m)}</td>${heat(x.pct)}<td class="num">${val(kd,exp)}</td><td class="num ${gap>=0?'plus':'minus'}">${gap>=0?'+':'−'}${val(kd,Math.abs(gap))}</td><td class="num">${val(kd,x.rem)}</td><td class="num">${cur?val(kd,spl(x)[ci]):dash}</td><td class="num">${nxt?val(kd,spl(x)[ni]):dash}</td><td class="num">${val(kd,later(x))}</td><td class="num">${per(kd,x.run)}</td><td class="num"><b>${per(kd,x.daily)}</b></td><td class="num">${x.run?(x.daily/x.run).toFixed(0):'–'}</td><td>${planChip(st2)}</td></tr>`}))) }
  ${sec('Week calendar','Sat–Fri sales weeks · Fridays and holidays can count as half days (Setup)',tbl(['Week','From','To',['Calendar days','num'],['Effective days','num'],['Days still ahead','num'],'Status',['Share of remaining','num'],['Area needed','num'],['Straight-line pace at week end','num'],['Plan: reach by week end','num'],['Plan vs pace','num']],
    (()=>{ let effT=0, c2=a.m; return ws.map((w,i)=>{ effT+=w.eff; const pace=a.t*effT/T.total; c2+= w.ahead? aSpl[i]:0; const stt=w.ahead===0?'Done':(w===cur?'This week':'Upcoming'); return `<tr><td class="name">Week ${i+1}</td><td style="white-space:nowrap">${dl(w.from)}</td><td style="white-space:nowrap">${dl(w.to)}</td><td class="num">${w.cal}</td><td class="num">${w.eff}</td><td class="num">${w.ahead}</td><td>${stt}</td><td class="num">${w.ahead&&a.rem>0?pc(aSpl[i]/a.rem):dash}</td><td class="num">${w.ahead?val(kd,aSpl[i]):dash}</td><td class="num">${val(kd,pace)}</td><td class="num">${w.ahead||w.to>=T.asOf?val(kd,c2):dash}</td><td class="num">${w.ahead?val(kd,c2-pace):dash}</td></tr>`}) })()))}
  ${sec('Full plan','Every store × every week: what must be sold in that week',tbl([['Store','sticky1'],...ws.map((w,i)=>[`W${i+1} ${dl(w.from)}–${dl(w.to)}`,'num']),['Total','num']],
    [...ST,A].map(s=>{ const x=s.k[UI.planK]; if(!x.t) return ''; return `<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td>${(sp=>ws.map((w,wi)=>`<td class="num">${w.ahead?val(kd,sp[wi]):dash}</td>`).join(''))(planSplit(x,ws))}<td class="num"><b>${val(kd,x.rem)}</b></td></tr>`}))+`<p class="note" style="margin:8px 0 0">Check: plan total ${val(kd,a.rem)} = remaining ${val(kd,a.rem)}</p>`)}`;
}


/* =============== Pace & MTD =============== */
function viewPace(){
  const kd=KMAP[UI.paceK], rows=[...ST,A];
  return `${head(`As of ${dl2(T.asOf)} · expected ${pc(T.progress,1)}`,'Pace & MTD','<div class="note">Where each store should be, against where it is</div>')}
  <div class="tiles">
    ${tile('Area MTD overall',pc(A.mtdOverall,1),`expected ${pc(A.expected,1)}`,'hero')}
    ${tile('Ahead / behind pace',sgn(A.ahead*100,1,'%'),A.paceStatus)}
    ${tile('Stores ahead of pace',`${ST.filter(s=>s.ahead>=0).length} of ${ST.length}`,'MTD overall vs month progress')}
  </div>
  ${sec('MTD vs month progress',"MTD % of target × weight. Below 70% pays zero if the month closed today.",tbl([['Store','sticky1'],...WK.map(x=>[KMAP[x].short+' ('+pc(S().weights[x]||0)+')','num']),...(fixedW()?[['Fixed part','num']]:[]),['MTD overall','num'],['Expected','num'],['Ahead / behind','num'],'Status',['If closed today','num']],
    rows.map(s=>`<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td>${WK.map(x=>`<td class="num">${pc(s.wm[x],1)}</td>`).join('')}${fixedW()?`<td class="num">${pc(fixedW())}</td>`:''}${heat(s.mtdOverall)}<td class="num">${pc(s.expected,1)}</td><td class="num ${s.ahead>=0?'plus':'minus'}">${sgn(s.ahead*100,1,'%')}</td><td><span class="chip ${s.paceStatus==='Ahead'?'good':s.paceStatus==='Near pace'?'warn':'bad'}">${s.paceStatus}</span></td><td class="num">${pc(s.closedToday,1)}</td></tr>`)))}
  ${seg(KPIS.map(x=>[x.k,x.short]),UI.paceK,'data-paceK')}
  ${sec(`Pace gap · ${kd.label}`,`Should be = target ÷ working days × days elapsed · gap below 0 means behind`,tbl([['Store','sticky1'],['Should be','num'],['Actual','num'],['Gap','num'],['Gap % of should-be','num'],'Pace'],
    rows.map(s=>{ const x=s.k[UI.paceK]; if(!x.t) return ''; const should=x.t*T.progress, gap=x.m-should; return `<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td><td class="num">${val(kd,should)}</td><td class="num">${val(kd,x.m)}</td><td class="num ${gap>=0?'plus':'minus'}">${gap>=0?'+':'−'}${val(kd,Math.abs(gap))}</td><td class="num ${gap>=0?'plus':'minus'}">${sgn(should?gap/should*100:0,1,'%')}</td><td>${bar(x.pct,T.progress)}</td></tr>`})))}`;
}


/* =============== Low & High lines =============== */
function viewLowHigh(){
  const g={low:S().lowGoal,high:S().highGoal}; const need=(x,k)=>Math.max(0,x.t*g[k]-x.m);
  const stat=(x,k)=> x.m>=x.t*g[k]?'<span class="chip good">Reached</span>':x.proj>=g[k]?'<span class="chip good">On pace</span>':'<span class="chip bad">Behind</span>';
  const blk=k=>{ const rows=[...ST,A]; return sec(`${k==='low'?'Low':'High'} lines`,`Goal ${pc(g[k])} of target`,tbl([['Store','sticky1'],['Target','num'],['MTD','num'],['MTD %','num'],['Projection','num'],['Remaining for goal','num'],['Daily required','num'],'Status'],
    rows.map(s=>{ const x=s.k[k]; const r=s===A?ST.reduce((a,q)=>a+need(q.k[k],k),0):need(x,k); return `<tr class="${s===A?'area':''}"><td class="name sticky1">${esc(s.name)}</td><td class="num">${n(x.t)}</td><td class="num">${n(x.m)}</td>${heat(x.pct)}${heat(x.proj)}<td class="num">${n(r)}</td><td class="num">${n(whole(T.left?r/T.left:0))}</td><td>${s===A?`${ST.filter(q=>q.k[k].m>=q.k[k].t*g[k]).length} / ${ST.length} reached`:stat(x,k)}</td></tr>`}))); };
  const totL=ST.reduce((a,s)=>a+need(s.k.low,'low'),0), totH=ST.reduce((a,s)=>a+need(s.k.high,'high'),0);
  return `${head(`As of ${dl2(T.asOf)} · ${n(T.left)} days left`,'Low & High lines','<div class="note">What each store still needs to reach its Low and High goals</div>')}
  <div class="tiles">${tile('Low lines at goal',`${ST.filter(s=>s.k.low.m>=s.k.low.t*g.low).length} of ${ST.length}`,`Area ${pc(A.k.low.pct,1)} of target`)}${tile('High lines at goal',`${ST.filter(s=>s.k.high.m>=s.k.high.t*g.high).length} of ${ST.length}`,`Area ${pc(A.k.high.pct,1)} of target`)}${tile('Lines still needed',n(totL+totH),`Low ${n(totL)} + High ${n(totH)}`,'hero')}${tile('Daily required (all stores)',n(whole(totL/(T.left||1))+whole(totH/(T.left||1))),`${n(whole(totL/(T.left||1)))} Low + ${n(whole(totH/(T.left||1)))} High per day`)}</div>
  ${blk('low')}${blk('high')}
  ${sec('Combined daily requirement','Lines per day to hit both goals',tbl(['Store',['Low / day','num'],['High / day','num'],['Total / day','num'],['Low gap (% of target)','num'],['High gap (% of target)','num'],'Bigger gap','What to do'],
    ST.map(s=>{ const l=need(s.k.low,'low')/(T.left||1), h=need(s.k.high,'high')/(T.left||1), lg=s.k.low.t?need(s.k.low,'low')/s.k.low.t:0, hg=s.k.high.t?need(s.k.high,'high')/s.k.high.t:0; return `<tr><td class="name">${esc(s.name)}</td><td class="num">${n(whole(l))}</td><td class="num">${n(whole(h))}</td><td class="num"><b>${n(whole(l)+whole(h))}</b></td><td class="num">${pc(lg)}</td><td class="num">${pc(hg)}</td><td>${hg>lg?'High lines':'Low lines'}</td><td class="txt">Needs ${n(l+h)} lines/day (${n(l)} Low + ${n(h)} High) for ${n(T.left)} days. Bigger gap: ${hg>lg?'High':'Low'} lines.</td></tr>`})))}`;
}



/* =============== Agents prepaid =============== */
function viewAgentsPrepaid(){ const fc=st.flexCap;
  if(!ppHasFile()) return head('Prepaid control','Agents prepaid','')+sec('No Per Store file yet','',`<p class="note" style="margin:0">Upload the Per Store file (Store and Agent sheets) in Enter data, box 4. This tab reads each agent's Total GA and Mass (prepaid sold) from it and checks the ${pc(S().prepCap)} limit.</p>`);
  const A=computeAgents(), T=A.T, all=A.list.map(a=>({a,p:prepaidAgent(a.key,T)})).filter(x=>x.p);
  const ord={'Over limit':0,'Near limit':1,'Within limit':2}; all.sort((x,y)=>ord[x.p.status]-ord[y.p.status]||y.p.pct-x.p.pct);
  const q=(UI.ppQ||'').toLowerCase(), sf=UI.ppStore||'all', ss=UI.ppStatus||'all', lim=UI.ppLimit||20, L=all.filter(x=>(sf==='all'||x.a.s===sf)&&(ss==='all'||x.p.status===ss)&&x.a.n.toLowerCase().includes(q)), show=L.slice(0,lim), cnt=k=>all.filter(x=>x.p.status===k).length;
  const tot=all.reduce((t,x)=>({gas:t.gas+x.p.gas,sold:t.sold+x.p.sold,flex:t.flex+x.p.flex,rem:t.rem+x.p.removed,over:t.over+(x.p.status==='Over limit'?1:0),near:t.near+(x.p.status==='Near limit'?1:0)}),{gas:0,sold:0,flex:0,rem:0,over:0,near:0});
  const stc=x=>`<span class="chip ${x==='Within limit'?'good':x==='Near limit'?'warn':'bad'}">${x}</span>`;
  const tiles=`<div class="tiles dash-4">${tile('Agents over the limit',n(tot.over),`of ${n(all.length)} agents`)}${tile('Agents near the limit',n(tot.near),`at ${pc(S().prepNear)} of the limit or more`)}${tile('Prepaid % of GAs',pc(tot.gas?tot.sold/tot.gas:0,1),`${n(tot.sold)} of ${n(tot.gas)} GAs`)}${tile('Prepaid lines removed',n(tot.rem),'sold above the limit, not counted')}</div>`;
  const row=({a,p})=>`<tr><td class="name">${esc(a.n)}</td><td>${esc((byName(a.s)||{}).short||a.s)}</td><td class="num">${n(p.gas)}</td><td class="num">${n(p.sold)}</td><td class="num">${pc(p.pct,1)}</td><td class="num">${n(p.allowed)}</td><td class="num"><b>${n(p.avail)}</b></td><td>${stc(p.status)}</td><td class="num">${p.removed?`<b class="miss">${n(p.removed)}</b>`:dash}</td><td class="num">${n(p.flex)}</td></tr>`;
  return head(`Per Store file of ${dl2(fc.date)}`,'Agents prepaid',`<div class="note">Prepaid sold must stay under ${pc(S().prepCap)} of each agent's total GAs</div>`)+tiles+
   `<div class="ctrl" style="margin:12px 0"><select id="pp-store" aria-label="Store"><option value="all">All stores (${n(all.length)})</option>${st.stores.map(d=>`<option value="${esc(d.name)}"${sf===d.name?' selected':''}>${esc(d.name)}</option>`).join('')}</select><select id="pp-status" aria-label="Status"><option value="all">All statuses (${n(all.length)})</option>${['Over limit','Near limit','Within limit'].map(k=>`<option value="${k}"${ss===k?' selected':''}>${k} (${n(cnt(k))})</option>`).join('')}</select><input type="text" id="pp-q" placeholder="Search agent" value="${esc(UI.ppQ||'')}" aria-label="Search agent"></div>`+
   sec('Agent prepaid','Most over the limit first · "Lines removed" = prepaid sold above the limit · Total GA and Mass come from the Per Store file',`<div class="fnl">`+tbl(['Agent','Store',['Total GAs','num'],['Sold prepaid','num'],['Prepaid % of GAs','num'],['Allowed (cap)','num'],['Available','num'],'Status',['Lines removed','num'],['Flex GAs needed','num']],show.map(row))+`</div>`)+
   (L.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="pp-more">Show 20 more</button> <span class="muted">${n(show.length)} of ${n(L.length)}</span></p>`:''); }
/* =============== Prepaid =============== */
function viewPrepaid(){
  const rows=ST.map(s=>({s,p:s.pp})), tot=rows.reduce((a,r)=>({gas:a.gas+r.p.gas,sold:a.sold+r.p.sold,allowed:a.allowed+r.p.allowed,avail:a.avail+r.p.avail,flex:a.flex+r.p.flex}),{gas:0,sold:0,allowed:0,avail:0,flex:0});
  const stc=s=>`<span class="chip ${s==='Within limit'?'good':s==='Near limit'?'warn':'bad'}">${s}</span>`;
  const rank=[...rows].sort((a,b)=>b.p.avail-a.p.avail);
  return `${head(`As of ${dl2(T.asOf)}`,'Prepaid control',`<div class="note">Prepaid sold must stay under ${pc(S().prepCap)} of total GAs</div>`)}
  <div class="tiles">${tile('Prepaid sold',n(tot.sold),`of ${n(tot.allowed)} allowed (${pc(S().prepCap)} of GAs)`,'hero')}${tile('Prepaid % of GAs',pc(tot.gas?tot.sold/tot.gas:0,1),tot.sold>tot.allowed?'Over the cap':'Within the cap')}${tile('Prepaid available',n(tot.avail),`${rows.filter(r=>r.p.status==='Over limit').length} of ${ST.length} stores over the limit`)}${tile('Extra flex GAs needed',n(tot.flex),`${n(whole(tot.flex/(T.left||1)))} per day`)}</div>
  ${sec('Store prepaid',ppHasFile()?'Read from the Per Store file of '+dl2(st.flexCap.date)+' (Total GA and Mass). Upload a newer file in Enter data, box 4, to refresh':(ADMIN?'No Per Store file with a Mass column yet, so type Total GAs and Sold prepaid for each store':'View only. The admin updates these numbers.'),tbl(['Store',['Total GAs','num'],['Sold prepaid','num'],['Prepaid % of GAs','num'],['Allowed (cap)','num'],['Available','num'],'Status',['Lines removed','num'],['Flex GAs needed','num'],['Flex / day','num']],
    rows.map(({s,p})=>`<tr><td class="name">${esc(s.name)}</td>${ppFromFile('stores',s.name)||!ADMIN?`<td class="num">${n(p.gas)}</td><td class="num">${n(p.sold)}</td>`:`<td class="num"><input type="number" min="0" data-pp="${esc(s.name)}|0" value="${p.gas}" aria-label="Total GAs ${esc(s.short)}"></td><td class="num"><input type="number" min="0" data-pp="${esc(s.name)}|1" value="${p.sold}" aria-label="Sold prepaid ${esc(s.short)}"></td>`}<td class="num">${pc(p.pct,1)}</td><td class="num">${n(p.allowed)}</td><td class="num"><b>${n(p.avail)}</b></td><td>${stc(p.status)}</td><td class="num">${p.removed?`<b class="miss">${n(p.removed)}</b>`:dash}</td><td class="num">${n(p.flex)}</td><td class="num">${n(whole(p.flexDay))}</td></tr>`).concat(`<tr class="area"><td>Cairo Area</td><td class="num">${n(tot.gas)}</td><td class="num">${n(tot.sold)}</td><td class="num">${pc(tot.gas?tot.sold/tot.gas:0,1)}</td><td class="num">${n(tot.allowed)}</td><td class="num">${n(tot.avail)}</td><td></td><td class="num">${n(rows.reduce((t,r)=>t+r.p.removed,0))}</td><td class="num">${n(tot.flex)}</td><td class="num">${n(whole(tot.flex/(T.left||1)))}</td></tr>`)))}
  ${sec('Where there is room','Stores ranked by prepaid still available',hbars(rank.map(r=>({l:r.s.short,v:r.p.avail})),null,v=>`<b>${n(v)}</b>`))}`;
}


/* =============== Commission analysis (manager) and My plan (employee) =============== */
function payBands(){ const s=S(); const L=[{l:'No commission',r:'below '+pc(s.qual),t:'bad'},{l:'No bonus',r:pc(s.qual)+' to '+pc(s.bonusFrom),t:'warn'}]; let lo=s.bonusFrom;
  s.tiers.forEach(t=>{ L.push({l:'+'+Math.round(t.bonus*100)+'% bonus',r:pc(lo)+' to '+pc(t.upTo),t:'good'}); lo=t.upTo; });
  L.push({l:'Flat '+Math.round(s.flatVal*100)+'%',r:pc(lo)+' to '+pc(s.flatUpTo),t:'good'}); L.push({l:'Raw overall',r:'above '+pc(s.flatUpTo),t:'good'}); return L; }
function bandOf(x){ const s=S(); if(x<s.qual) return 0; if(x<s.bonusFrom) return 1; for(let i=0;i<s.tiers.length;i++){ if(x<=s.tiers[i].upTo) return 2+i; } return x<=s.flatUpTo ? 2+s.tiers.length : 3+s.tiers.length; }
const effChip = f=> f==='Easy'?'<span class="chip good">Easy</span>':f==='Stretch'?'<span class="chip warn">Stretch</span>':'<span class="chip bad">'+esc(f)+'</span>';
const needTxt = nt=> nt.need ? esc(nt.need.txt) : esc(nt.text);
function viewPayout(){
  const AG=computeAgents(), T=AG.T, s=S(), q=UI.pyStore||'all';
  const L=AG.list.filter(a=>q==='all'||a.s===q), rows=L.map(a=>({a,nt:nextTier(a,T)})), bands=payBands(), cnt=bands.map(()=>0);
  L.forEach(a=>{ cnt[bandOf(a.overall)]++; });
  const mx=Math.max(1,...cnt), avgC=L.length?L.reduce((t,a)=>t+a.comm,0)/L.length:0;
  const reachable=r=>!r.nt.top && r.nt.jump>0 && r.nt.best && r.nt.feas!=='Hard';
  const zero=rows.filter(r=>r.a.overall<s.qual).sort((x,y)=>x.nt.gap-y.nt.gap);
  const wins=rows.filter(r=>r.a.overall>=s.qual && reachable(r)).sort((x,y)=>x.nt.ratioW-y.nt.ratioW||y.nt.jump-x.nt.jump);
  const reach=rows.filter(reachable).length;
  const ups=WK.filter(x=>s.weights[x]).map(x=>{ const Lx=L.filter(a=>a.k[x].t); return {x, avg:Lx.length?Lx.reduce((t,a)=>t+a.k[x].proj,0)/Lx.length:0, below:Lx.filter(a=>a.k[x].proj<1).length, up:L.length?Lx.reduce((t,a)=>t+s.weights[x]*Math.max(0,1-a.k[x].proj),0)/L.length*100:0}; }).sort((p,r)=>r.up-p.up);
  const sn=a=>{ const b=byName(a.s); return esc(b?b.short:a.s); };
  const lim=UI.pyLimit||15;
  /* Zero ADSL: agents with an ADSL target who have not sold one yet this month */
  const wA=s.weights.adsl||0, hasA=L.filter(a=>a.k.adsl.t>0), zA=hasA.filter(a=>a.k.adsl.m<=0).sort((x,y)=>x.overall-y.overall||x.n.localeCompare(y.n));
  const stepA=a=>{ const nt=nextTier(a,T); if(nt.top||!wA) return {nt,top:nt.top}; const unit=wA/a.k.adsl.t, cnt=whole((nt.target-a.overall)/unit-1e-9); return {nt,cnt,unit,to:commission(a.overall+cnt*unit)}; };
  const aStores=[...new Set(hasA.map(a=>a.s))].map(nm=>({nm,tot:hasA.filter(a=>a.s===nm).length,z:zA.filter(a=>a.s===nm).length})).sort((x,y)=>y.z-x.z||y.z/y.tot-x.z/x.tot);
  const aMax=Math.max(1,...aStores.map(x=>x.z));
  /* RE 50% and below: projected % of target per box (Acq = total acquisition). Boxes with no target are not judged. */
  const rk=['acq','term','conn','adsl'], rn={acq:'Acq',term:'Terminals',conn:'Connectivity',adsl:'ADSL'}, rb=UI.pyBox||'all', rlim=UI.reLimit||20;
  const isLow=(a,x)=>a.k[x].t>0&&a.k[x].proj<=.5;
  const reAll=L.map(a=>({a,w:rk.filter(x=>isLow(a,x))})).filter(r=>r.w.length).sort((p,r)=>r.w.length-p.w.length||p.a.overall-r.a.overall||p.a.n.localeCompare(r.a.n));
  const reSel=rb==='all'?reAll:reAll.filter(r=>r.w.includes(rb)), reCnt=x=>reAll.filter(r=>r.w.includes(x)).length;
  const reSec=sec('RE 50% and below',`RE = projected % of target at the current pace. Acq = total acquisition boxes. Most weak boxes first, then lowest overall`,
    `<div class="tiles">${rk.map(x=>tile(rn[x]+' 50% or less',n(reCnt(x)),`of ${n(L.filter(a=>a.k[x].t>0).length)} agents with a target`)).join('')}</div>`+
    seg([['all',`All (${reAll.length})`],...rk.map(x=>[x,rn[x]])],rb,'data-pybox')+
    (reSel.length?'<div class="fnl vx">'+tbl(['Agent','Store',['Weak boxes','num'],...rk.map(x=>[rn[x]+' RE','num']),['Overall','num'],['Final commission','num']],reSel.slice(0,rlim).map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}</td><td>${sn(r.a)}</td><td class="num"><b>${r.w.length}</b></td>${rk.map(x=>r.a.k[x].t>0?heat(r.a.k[x].proj):'<td class="num muted">–</td>').join('')}${heat(r.a.overall)}<td class="num"><b>${pc(r.a.comm)}</b></td></tr>`))+'</div>'+
      (reSel.length>rlim?`<p style="margin:12px 0"><button type="button" class="btn" id="re-more">Show 20 more</button> <span class="muted">${n(rlim)} of ${n(reSel.length)}</span></p>`:''):'<p class="note" style="margin:0">No agent in view is at 50% or less.</p>'));
  return `${head(`Individual agents · projected at the current pace as of ${dl2(AG.upto)} (day ${n(T.elapsed)} of ${n(T.total)})`,'Commission analysis','<div class="note">Daily numbers are whole and rounded up, so they are always enough</div>')}
  <div class="tiles">${tile('Average final commission',pc(avgC,1),`${n(L.length)} agents in view`,'hero')}${tile('No commission',cnt[0],`projected below ${pc(s.qual)}`)}${tile('Can jump a tier',reach,'with a whole-number boost')}${tile('Zero ADSL',zA.length,`of ${n(hasA.length)} agents with an ADSL target`)}${tile('Days left',n(T.left),'to change the result')}</div>
  <div class="ctrl">${sel2('py-store',[['all',`All stores (${AG.list.length})`],...storeOpts()],q,'Store')}</div>
  ${protectSec({...AG,list:L})}
  ${sec('Where the agents land','Projected month-end overall and the commission band it pays',tbl(['Band','Overall range',['Agents','num'],'Share of all agents'],bands.map((b,i)=>`<tr><td class="name"><span class="chip ${b.t}">${esc(b.l)}</span></td><td>${esc(b.r)}</td><td class="num"><b>${cnt[i]}</b></td><td>${bar(L.length?cnt[i]/L.length:0)}</td></tr>`)))}
  ${sec('No-commission watch',`Projected below ${pc(s.qual)}, closest to qualifying first`,zero.length?tbl(['Agent','Store',['Overall','num'],['Gap','num'],'What it takes','Effort',['Final commission','num']],zero.map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}</td><td>${sn(r.a)}</td>${heat(r.a.overall)}<td class="num">${sgn(r.nt.gap*100,1,'%')}</td><td class="txt">${needTxt(r.nt)}</td><td>${effChip(r.nt.feas)}</td><td class="num"><b>${pc(r.a.comm)} → ${pc(r.nt.commNext)}</b></td></tr>`)):'<p class="note" style="margin:0">Nobody in view is projected below the qualifying overall.</p>')}
  ${reSec}
  ${sec('Zero ADSL by store','Agents with an ADSL target who have not sold one this month. Share = zero-ADSL agents \u00f7 the store\u2019s agents who have an ADSL target',aStores.length?tbl(['Store',['Zero ADSL','num'],['Agents with a target','num'],'Share of the store\u2019s agents'],aStores.map(x=>`<tr><td class="name">${esc((byName(x.nm)||{short:x.nm}).short)}</td><td class="num"><b>${x.z}</b></td><td class="num">${x.tot}</td><td>${bar(x.tot?x.z/x.tot:0)}</td></tr>`)):'<p class="note" style="margin:0">No agent in view has an ADSL target.</p>')}
  ${sec('Zero ADSL agents',`ADSL is worth ${pc(wA)} of the overall, so every agent here is losing up to ${(wA*100).toFixed(0)}%. Lowest overall first`,zA.length?tbl(['Agent','Store',['Overall','num'],['ADSL target','num'],['Each ADSL adds','num'],'ADSL to the next commission step',['Final commission','num']],zA.map(a=>{ const st_=stepA(a), pts=wA?wA/a.k.adsl.t*100:0;
    const stepTxt = st_.top ? 'Already in the top commission tier' : (wA && st_.cnt<=Math.max(a.k.adsl.t*2,3)) ? `<b>${n(st_.cnt)} ADSL</b> to cross ${esc(st_.nt.label)}` : 'Needs more than ADSL alone';
    const payTxt = st_.top || !wA || st_.cnt>Math.max(a.k.adsl.t*2,3) ? pc(a.comm) : `${pc(a.comm)} → ${pc(st_.to)}`;
    return `<tr><td class="name">${esc(a.n)}${dbtn('agent',a.key)}</td><td>${sn(a)}</td>${heat(a.overall)}<td class="num">${n(a.k.adsl.t)}</td><td class="num">+${pts.toFixed(0)}%</td><td class="txt">${stepTxt}</td><td class="num"><b>${payTxt}</b></td></tr>`; })):'<p class="note" style="margin:0">Every agent with an ADSL target has sold at least one.</p>')}
  ${sec('Quick wins','Agents who already qualify, the easiest next commission step first. What to do = the extra needed on top of the current pace',wins.length?take(`<b>${wins.filter(r=>r.nt.feas==='Easy').length} easy</b> and ${wins.filter(r=>r.nt.feas!=='Easy').length} stretch wins. Start from the top.`)+vx(tbl(['Agent','Store','What to do','To reach',['Overall','num'],['Final commission','num'],['Gain','num'],'Effort'],wins.slice(0,lim).map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}</td><td>${sn(r.a)}</td><td class="txt"><b>${needTxt(r.nt).replace(/^\+1 lines/,'+1 line')}</b></td><td>${esc(r.nt.label)}</td>${heat(r.a.overall)}<td class="num"><b>${pc(r.a.comm)} → ${pc(r.nt.commNext)}</b></td><td class="num plus">${sgn(r.nt.jump*100,1,'%')}</td><td>${effChip(r.nt.feas)}</td></tr>`),{k:[2,5,7]}))+(wins.length>lim?`<div class="ctrl" style="margin-top:12px;justify-content:center"><button type="button" class="btn" id="py-more">Show 15 more</button></div>`:''):'<p class="note" style="margin:0">No easy or stretch wins right now. Every next step needs a bigger boost.</p>')}`;
}
function planCard(o,T){
  const s=S(), nt=nextTier(o,T), x=o.overall, MAXV=Math.max(s.flatUpTo||2,1.5), pos=v=>Math.max(0,Math.min(v/MAXV,1))*100;
  const seg=`linear-gradient(90deg,var(--bad-bg) 0 ${pos(BAND)}%,var(--warn-bg) ${pos(BAND)}% ${pos(s.bonusFrom)}%,var(--good-bg) ${pos(s.bonusFrom)}% 100%)`;
  let lastP=-99; const ticks=cliffs().filter(c=>c.v<=MAXV).map(c=>{ const p=pos(c.v), show=p-lastP>=9; if(show) lastP=p; return `<i class="tk" style="left:${p}%"></i>${show?`<b class="tl" style="left:${Math.min(p,96)}%">${pc(c.v)}</b>`:''}`; }).join('');
  const yp=pos(x), t=tierInfo(x);
  let msg;
  if(nt.top) msg='<b>You are in the top commission tier.</b> Keep your daily numbers steady until month-end to hold it.';
  else if(!T.left) msg='The month is over. This is your final overall.';
  else if(nt.best){ const k=KMAP[nt.best];
    const ask = nt.best==='adsl' ? `Sell <b>${n(nt.need.total)} more ADSL</b> in the next ${n(T.left)} days` : `<b>${esc(k.short)}: ${esc(nt.need.txt)}</b>`;
    const tot = nt.need.perDay!=null ? ` That is ${nt.best==='term'?egp(nt.need.total)+' EGP':n(nt.need.total)} more in total.` : '';
    msg=`${ask} to cross <b>${esc(nt.label)}</b>. Your final commission moves from <b>${pc(o.comm)}</b> to <b>${pc(nt.commNext)}</b>.${tot}`; }
  else msg=esc(nt.text);
  return sec('My plan','Whole numbers, rounded up so they are always enough',`<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><span class="muted">Projected overall at my current pace</span><span class="chip ${t.t}">${x<s.qual?'No commission at this pace':esc(t.l)}</span></div>
    <div class="lad" style="background:${seg}">${ticks}<u class="you ${yp<12?'l':yp>88?'r':''}" style="left:${yp}%"><span>Me ${pc(x,1)}</span></u></div>
    <p class="plan-msg">${msg}</p>`);
}

/* agents list */
const sel2=sel;
function viewAgentsCap(){ const fc=st.flexCap;
  if(!fc) return head('Flex 52 cap','Agents with cap','')+sec('No cap file yet','',`<p class="note" style="margin:0">Upload the Flex 52 cap file from Enter data (box 4). The Agents tab shows the company file exactly as uploaded; this tab shows the same agents after the Flex 52 cap.</p>`);
  const A0=computeAgents(), A1=computeAgents(true), T=A1.T, old=Object.fromEntries(A0.list.map(a=>[a.key,a]));
  const q=(UI.capQ||'').toLowerCase(), sf=UI.capStore||'all', lim=UI.capLimit||20, all=A1.list.slice().sort((a,b)=>a.rank-b.rank);
  const L=all.filter(a=>(sf==='all'||a.s===sf)&&a.n.toLowerCase().includes(q)), show=L.slice(0,lim), hit=all.filter(a=>flexEx(fc.agents[a.key])>0).length;
  const tiles=`<div class="tiles dash-4">${tile('Agents with Flex 52 above the cap',n(hit),`of ${n(all.length)} agents`)}${tile('Lines not counted',n(all.reduce((t,a)=>t+flexEx(fc.agents[a.key]),0)),'Flex 52 above 50% of Total GA')}${tile('Cap file date',dl(fc.date),'Flex 52 / Flex 80 per agent')}${tile('Agents with lower commission',n(all.filter(a=>a.comm<old[a.key].comm-1e-9).length),'compared with the company file')}</div>`;
  const row=a=>{ const o=old[a.key], ex=flexEx(fc.agents[a.key]), dc=(a.comm-o.comm)*100, dr=o.rank-a.rank;
    return `<tr><td>${a.rank}</td><td class="name">${a.rank<=10?`<span class="topb t${a.rank<=3?a.rank:0}" title="Top 10 agent">★ ${a.rank}</span>`:''}${esc(a.n)}</td><td>${esc((byName(a.s)||{}).short||a.s)}</td><td class="num">${ex?n(ex):dash}</td>${acqHeat({...a.k.acq,pct:a.k.acq.proj})}${heat(a.overall)}<td class="num">${commCell(a.comm,a.overall)}</td>${heat(o.comm)}${diffCell(dc,1,'%')}${diffCell(dr,0,'',dash)}</tr>`; };
  return head(`As of ${dl2(A1.upto)}`,'Agents with cap','<div class="note">Same agents as the Agents tab, after the Flex 52 cap</div>')+tiles+
   `<div class="ctrl" style="margin:12px 0"><select id="cap-store" aria-label="Store"><option value="all">All stores (${n(all.length)})</option>${st.stores.map(d=>`<option value="${esc(d.name)}"${sf===d.name?' selected':''}>${esc(d.name)}</option>`).join('')}</select><input type="text" id="cap-q" placeholder="Search agent" value="${esc(UI.capQ||'')}" aria-label="Search agent"></div>`+
   sec('Agent ranking · after the Flex 52 cap','Ranked by final commission, then overall · "Not counted" = Flex 52 lines above 50% of Total GA · ★ = top 10 agents',`<div class="fnl">`+tbl(['#','Agent','Store',['Not counted','num'],['Acquisition (proj.)','num'],['Overall','num'],['Final commission','num'],['Commission before cap','num'],['Commission change','num'],['Rank change','num']],show.map(row),{k:[3,6]})+`</div>`)+
   (L.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="cap-more">Show 20 more</button> <span class="muted">${n(show.length)} of ${n(L.length)}</span></p>`:''); }
/* ---- Flex plan: Flex 52 may not be more than 50% of the Low lines sold (any target), numbers come from the cap file ---- */
function flexRow(f52,f80,ga,tLow,left){ f52=+f52||0; f80=+f80||0; ga=+ga||0; const L=f52+f80, allowed=Math.floor(ga/2+1e-9), over=Math.max(0,f52-allowed), share=ga>0?f52/ga:0, R=Math.max(0,tLow-L);
  let head, need80, per80, max52;
  if(R>0){ const endAllowed=Math.floor((ga+R)/2+1e-9); head=Math.max(0,Math.min(R,endAllowed-f52)); need80=R-head; }
  else { head=Math.max(0,allowed-f52); need80=0; }
  per80=left>0?whole(need80/left):need80; max52=left>0?Math.floor(head/left+1e-9):head;
  return {L,ga,f52,f80,allowed,over,share,R,head,need80,per80,max52,tLow}; }
const shareChip=x=>x>0.5+1e-9?`<span class="chip bad">${pc(x,1)}</span>`:x>=0.45?`<span class="chip warn">${pc(x,1)}</span>`:`<span class="chip good">${pc(x,1)}</span>`;
const flexCols=first=>[...first,['Total GA','num'],['Flex 52','num'],['Flex 80','num'],['Flex 52 share','num'],['Not counted','num'],['Low target','num'],['Still to sell','num'],['Flex 52 still allowed','num'],['Flex 52 max / day','num'],['Flex 80 needed / day','num']];
const flexCells=(r,left)=>`<td class="num">${n(r.ga)}</td><td class="num">${n(r.f52)}</td><td class="num">${n(r.f80)}</td><td class="num">${shareChip(r.share)}</td><td class="num">${r.over?`<b class="minus">${n(r.over)}</b>`:dash}</td><td class="num">${n(r.tLow)}</td><td class="num">${r.R?n(r.R):dash}</td><td class="num">${n(r.head)}</td><td class="num">${left>0?n(r.max52):dash}</td><td class="num">${left>0?n(r.per80):dash}</td>`;
const flexTiles=(cur,what,fc,left)=>{ const over=cur.filter(x=>x.r.over>0).length, near=cur.filter(x=>x.r.over===0&&x.r.share>=0.45).length;
  return `<div class="tiles dash-4">${tile(what+' over the cap',n(over),`of ${n(cur.length)}`)}${tile('Lines that will not count',n(cur.reduce((t,x)=>t+x.r.over,0)),'Flex 52 above 50% of Total GA')}${tile('Close to the cap',n(near),'Flex 52 between 45% and 50%')}${tile('Cap file date',dl(fc.date),`${n(left)} day${left===1?'':'s'} left`)}</div>`; };
const flexNone=(t)=>head('Flex 52 and Flex 80',t,'')+sec('No cap file yet','',`<p class="note" style="margin:0">Upload the Flex 52 cap file from Enter data (box 4). This tab then shows, for every store and agent, how many Flex 52 lines can still be sold and how many Flex 80 lines are needed each day.</p>`);
function viewFlexPlan(){ const fc=st.flexCap; if(!fc) return flexNone('Flex plan');
  const left=T.left, stR=ST.filter(o=>fc.stores[o.name]).map(o=>({o,r:flexRow(fc.stores[o.name][0],fc.stores[o.name][1],flexGA(fc.stores[o.name]),o.k.low.t,left)}));
  return head(`Cap file of ${dl(fc.date)}`,'Flex plan','<div class="note">Flex 52 at most 50% of Total GA · numbers come from the cap file · agents have their own tab: Agents flex plan</div>')+flexTiles(stR,'Stores',fc,left)+
   sec('Flex plan by store','Flex 52 must stay at or under 50% of Total GA, whatever the target. "Still allowed" = Flex 52 lines that can still be sold while the rest of the target is sold as Flex 80',
     '<div class="fnl">'+tbl(flexCols(['Store']),stR.sort((x,y)=>y.r.share-x.r.share).map(x=>`<tr><td class="name">${esc(x.o.name)}${dbtn('store',x.o.name)}</td>${flexCells(x.r,left)}</tr>`),{k:[4]})+'</div>'); }
function viewAgentsFlex(){ const fc=st.flexCap; if(!fc) return flexNone('Agents flex plan');
  const left=T.left, AGl=computeAgents().list, agR=AGl.filter(a=>fc.agents[a.key]).map(a=>({o:a,r:flexRow(fc.agents[a.key][0],fc.agents[a.key][1],flexGA(fc.agents[a.key]),a.k.low.t,left)}));
  const q=(UI.flexQ||'').toLowerCase(), sf=UI.flexStore||'all', ss=UI.flexStatus||'all', lim=UI.flexLimit||20;
  const stt=x=>x.r.over>0?'over':x.r.share>=0.45?'near':'ok', cn=k=>agR.filter(x=>stt(x)===k).length;
  const L=agR.filter(x=>(sf==='all'||x.o.s===sf)&&(ss==='all'||stt(x)===ss)&&x.o.n.toLowerCase().includes(q)).sort((x,y)=>y.r.share-x.r.share||y.r.over-x.r.over), show=L.slice(0,lim);
  const scope=agR.filter(x=>sf==='all'||x.o.s===sf);
  const ctrl=`<div class="ctrl" style="margin:12px 0"><select id="flx-store" aria-label="Store"><option value="all">All stores (${n(agR.length)})</option>${st.stores.map(d=>`<option value="${esc(d.name)}"${sf===d.name?' selected':''}>${esc(d.name)}</option>`).join('')}</select><select id="flx-status" aria-label="Status"><option value="all">All statuses (${n(agR.length)})</option><option value="over"${ss==='over'?' selected':''}>Over the cap (${n(cn('over'))})</option><option value="near"${ss==='near'?' selected':''}>Close to the cap (${n(cn('near'))})</option><option value="ok"${ss==='ok'?' selected':''}>Within the cap (${n(cn('ok'))})</option></select><input type="text" id="flx-q" placeholder="Search agent" value="${esc(UI.flexQ||'')}" aria-label="Search agent"></div>`;
  return head(`Cap file of ${dl(fc.date)}`,'Agents flex plan','<div class="note">Same calculation as the stores: Flex 52 at most 50% of Total GA · numbers come from the cap file</div>')+flexTiles(scope,'Agents',fc,left)+ctrl+
   sec('Flex plan by agent','Highest Flex 52 share first · '+n(L.length)+' agents · "Still allowed" = Flex 52 lines that can still be sold while the rest of the target is sold as Flex 80','<div class="fnl">'+tbl(flexCols(['Agent','Store']),show.map(x=>`<tr><td class="name">${esc(x.o.n)}</td><td>${esc((byName(x.o.s)||{}).short||x.o.s)}</td>${flexCells(x.r,left)}</tr>`),{k:[5]})+'</div>')+
   (L.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="flx-more">Show 20 more</button> <span class="muted">${n(show.length)} of ${n(L.length)}</span></p>`:''); }
function viewAgentsPlan(){
  const K=UI.apK||'acq', kd=KMAP[K], ws=weeks(T), eff=ws.reduce((x,w)=>x+w.ahead,0), cur=ws.find(w=>w.ahead>0), nxt=ws.filter(w=>w.ahead>0)[1], share=w=>eff?w.ahead/eff:0;
  const rank={Behind:0,Watch:1,'On Track':2,Done:3}, stat=x=>x.m>=x.t?'Done':planStatus(x.m,x.t);
  const all=computeAgents().list.filter(a=>a.k[K].t>0).map(a=>({a,x:a.k[K],s:stat(a.k[K])}));
  const q=(UI.apQ||'').toLowerCase(), sf=UI.apStore||'all', lim=UI.apLimit||20, sel=all.filter(r=>(sf==='all'||r.a.s===sf)&&r.a.n.toLowerCase().includes(q));
  sel.sort((p,r)=>rank[p.s]-rank[r.s]||p.x.pct-r.x.pct||p.a.n.localeCompare(r.a.n)); const show=sel.slice(0,lim);
  const cnt=k=>all.filter(r=>r.s===k).length, remAll=all.reduce((t,r)=>t+r.x.rem,0), ci=ws.indexOf(cur), ni=ws.indexOf(nxt), later=x=>planSplit(x,ws).reduce((p,q,i)=>p+(i>ci&&i!==ni&&ws[i].ahead>0?q:0),0);
  const row=({a,x,s:t})=>{ const e=x.t*T.progress, gap=x.m-e, d=t==='Done'; return `<tr><td>${a.rank}</td><td class="name">${esc(a.n)}</td><td>${esc((byName(a.s)||{}).short||a.s)}</td><td class="num">${val(kd,x.t)}</td><td class="num">${val(kd,x.m)}</td>${heat(x.pct)}<td class="num ${gap>=0?'plus':'minus'}">${val(kd,gap)}</td><td class="num">${d?dash:val(kd,x.rem)}</td><td class="num">${d||!cur?dash:val(kd,planSplit(x,ws)[ci])}</td><td class="num">${d||!nxt?dash:val(kd,planSplit(x,ws)[ni])}</td><td class="num">${d?dash:val(kd,later(x))}</td><td class="num">${d||!T.left?dash:per(kd,x.daily)}</td><td>${d?'<span class="chip good">Done</span>':planChip(t)}</td></tr>`; };
  return head(`${MON[D(S().monthStart).getUTCMonth()]} ${D(S().monthStart).getUTCFullYear()} · ${n(T.left)} working days left`,'Agents weekly plan','<div class="note">What every agent must sell this week and next, based on the agent target</div>')+
   seg(KPIS.map(x=>[x.k,x.short]),K,'data-apk')+
   `<div class="tiles dash-4">${tile('Remaining (all agents)',val(kd,remAll),`${n(all.length)} agents with a ${kd.short||''} target`)}${tile('Behind',n(cnt('Behind')),'below 90% of the expected pace')}${tile('On watch',n(cnt('Watch')),'between 90% and 100% of the expected pace')}${tile('Done',n(cnt('Done')),'reached the target')}</div>`+
   `<div class="ctrl" style="margin:12px 0"><select id="ap-store" aria-label="Store"><option value="all">All stores (${n(all.length)})</option>${st.stores.map(d=>`<option value="${esc(d.name)}"${sf===d.name?' selected':''}>${esc(d.name)}</option>`).join('')}</select><input type="text" id="ap-q" placeholder="Search agent" value="${esc(UI.apQ||'')}" aria-label="Search agent"></div>`+
   sec('Agent plan',`Weakest first · spread by working days · ${n(sel.length)} agents`,'<div class="fnl">'+tbl(['#','Agent','Store',['Target','num'],['MTD','num'],['MTD %','num'],['vs expected','num'],['Remaining','num'],['This week','num'],['Next week','num'],['Later weeks','num'],['Needed / day','num'],'Status'],show.map(row))+'</div>')+
   (sel.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="ap-more">Show 20 more</button> <span class="muted">${n(show.length)} of ${n(sel.length)}</span></p>`:''); }
function viewAgentsIns(){
  const tab=UI.aiTab||'coach', AG=computeAgents(), W=S().weights, sf=UI.aiStore||'all', q=(UI.aiQ||'').toLowerCase(), lim=UI.aiLimit||20;
  const tabs=seg([['coach','Coaching'],['cons','Consistency'],['contrib','Contribution'],['almost','Almost there']],tab,'data-ait');
  const inList=AG.list.filter(a=>(sf==='all'||a.s===sf)&&a.n.toLowerCase().includes(q));
  const ctrl=`<div class="ctrl" style="margin:12px 0"><select id="ai-store" aria-label="Store"><option value="all">All stores (${n(AG.list.length)})</option>${st.stores.map(d=>`<option value="${esc(d.name)}"${sf===d.name?' selected':''}>${esc(d.name)}</option>`).join('')}</select><input type="text" id="ai-q" placeholder="Search agent" value="${esc(UI.aiQ||'')}" aria-label="Search agent"></div>`;
  const more=(len)=>len>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="ai-more">Show 20 more</button> <span class="muted">${n(lim)} of ${n(len)}</span></p>`:'';
  const hd=head(`As of ${dl2(AG.upto)} · ${n(AG.T.left)} working days left`,'Agents insights','<div class="note">Original figures from the uploaded file, no capping</div>');
  if(tab==='almost') return almostTab(hd,tabs,ctrl,AG,inList);
  if(tab==='contrib'){
    const K=UI.aiK||'acq', SC=K==='overall'||K==='comm';
    if(SC){ /* overall / final commission: the official store figure (calculated on the store's combined totals) is split between the agents by each agent's own figure x his share of the store acquisition target */
      const lab=K==='overall'?'Overall':'Final commission', lc=lab.toLowerCase(), OFF=computeStores(AG.upto,true), of={}; OFF.stores.forEach(x=>{ of[x.name]=x[K==='overall'?'overall':'comm']; });
      const tw={}; AG.list.forEach(a=>{ tw[a.s]=(tw[a.s]||0)+a.k.acq.t; });
      const base=AG.list.filter(a=>sf==='all'||a.s===sf).map(a=>{ const w=tw[a.s]?a.k.acq.t/tw[a.s]:0, v=a[K]; return {a,v,w,raw:v*w,sv:of[a.s]==null?0:of[a.s]}; });
      const rs={}; base.forEach(r=>{ rs[r.a.s]=(rs[r.a.s]||0)+r.raw; }); base.forEach(r=>{ r.sh=rs[r.a.s]?r.raw/rs[r.a.s]:0; r.pts=r.sh*r.sv; });
      const sidx=nm=>st.stores.findIndex(d=>d.name===nm), rows=base.filter(r=>r.a.n.toLowerCase().includes(q)).sort((x,y)=>(sf==='all'?sidx(x.a.s)-sidx(y.a.s):0)||y.pts-x.pts||x.a.n.localeCompare(y.a.n)), show=rows.slice(0,lim);
      const area=sf==='all'?(OFF.A?OFF.A[K==='overall'?'overall':'comm']:0):(of[sf]||0), big=base.reduce((b,r)=>!b||r.pts>b.pts?r:b,null), below=base.filter(r=>r.v<r.sv-1e-9).length;
      const kseg2=seg([...KPIS.map(x=>[x.k,x.short]),['overall','Overall'],['comm','Final commission']],K,'data-aik');
      const tiles=`<div class="tiles dash-4">${tile(sf==='all'?'Area '+lc:'Store '+lc,`<span class="tv-${tone(area)}">${pc(area,1)}</span>`,'official figure of the store report')}${tile('Agents counted',n(base.length),sf==='all'?'across all stores':esc(sf))}${tile('Biggest contributor',big?esc(firstName(big.a.n)):dash,big?`${pc(big.pts,1)} of the store ${lc} · ${pc(big.sh,1)} of the split`:'')}${tile('Below their store',n(below),'agents under their own store figure')}</div>`;
      const row=r=>`<tr><td class="name">${esc(r.a.n)}</td><td>${esc((byName(r.a.s)||{}).short||r.a.s)}</td><td class="num"><span class="chip ${tone(r.v)}">${pc(r.v,1)}</span></td><td class="num">${pc(r.w,1)}</td><td><div class="cellbar">${bar(r.sh)}<span class="num cb-p">${pc(r.sh,1)}</span></div></td><td class="num"><b>${pc(r.pts,1)}</b></td><td class="num ${r.v>=r.sv?'plus':'minus'}">${sgn((r.v-r.sv)*100,1,'%')}</td></tr>`;
      const totRow=sf!=='all'?`<tr class="area"><td class="name">${esc(sf)} total</td><td></td><td class="num"><span class="chip ${tone(area)}">${pc(area,1)}</span></td><td class="num">100.0%</td><td><div class="cellbar">${bar(1)}<span class="num cb-p">100.0%</span></div></td><td class="num"><b>${pc(area,1)}</b></td><td></td></tr>`:'';
      return hd+tabs+kseg2+tiles+ctrl+sec('Who carries the store '+lc,`The store ${lc} is calculated by the company on the store's combined totals, so it is not the average of the agents' own figures (commission works in steps, and an agent under the qualify line gets 0). Here it is split: share = agent ${lc} × his weight (acquisition target ÷ store target), as a share of the store total · Contribution = share × the official store ${lc} · ${n(rows.length)} agents`,
        '<div class="fnl">'+tbl(['Agent','Store',['Agent '+lc,'num'],['Weight','num'],'Share of the split',['Contribution','num'],['vs store','num']],show.map(row).concat(totRow&&show.length===rows.length?[totRow]:[]))+'</div>'+more(rows.length));
    }
    const kd=KMAP[K], tot={}; AG.list.forEach(a=>{ const x=a.k[K], o=tot[a.s]||(tot[a.s]={m:0,t:0,n:0}); o.m+=x.m; o.t+=x.t; o.n++; });
    const base=AG.list.filter(a=>(sf==='all'||a.s===sf)&&(a.k[K].t>0||a.k[K].m>0)).map(a=>{ const x=a.k[K], Tt=tot[a.s]; return {a,x,Tt,sh:Tt.m?x.m/Tt.m:0,pts:Tt.t?x.m/Tt.t:0,sa:Tt.t?Tt.m/Tt.t:0}; });
    const sidx=nm=>st.stores.findIndex(d=>d.name===nm), rows=base.filter(r=>r.a.n.toLowerCase().includes(q)).sort((x,y)=>(sf==='all'?sidx(x.a.s)-sidx(y.a.s):0)||y.pts-x.pts||x.a.n.localeCompare(y.a.n)), show=rows.slice(0,lim);
    const Sm=base.reduce((t,r)=>t+r.x.m,0), St=sf==='all'?base.reduce((t,r)=>t+r.x.t,0):(tot[sf]?tot[sf].t:0), ach=St?Sm/St:0, big=base.reduce((b,r)=>!b||r.pts>b.pts?r:b,null), below=base.filter(r=>r.x.t>0&&r.x.pct<r.sa-1e-9).length;
    const kseg=seg([...KPIS.map(x=>[x.k,x.short]),['overall','Overall'],['comm','Final commission']],K,'data-aik');
    const tiles=`<div class="tiles dash-4">${tile(sf==='all'?'Area achievement':'Store achievement',`<span class="${'tv-'+tone(ach)}">${pc(ach,1)}</span>`,`${val(kd,Sm)} of ${val(kd,St)} · from the agents file`)}${tile('Agents counted',n(base.length),sf==='all'?'across all stores':esc(sf))}${tile('Biggest contributor',big?esc(firstName(big.a.n)):dash,big?`${pc(big.pts,1)} of the store achievement · ${pc(big.sh,1)} of its sales`:'')}${tile('Below their store',n(below),'agents under their own store achievement')}</div>`;
    const row=r=>`<tr><td class="name">${esc(r.a.n)}</td><td>${esc((byName(r.a.s)||{}).short||r.a.s)}</td><td class="num">${val(kd,r.x.m)}</td><td><div class="cellbar">${bar(r.sh)}<span class="num cb-p">${pc(r.sh,1)}</span></div></td><td class="num"><b>${pc(r.pts,1)}</b></td><td class="num">${val(kd,r.x.t)}</td><td class="num">${r.x.t>0?`<span class="chip ${tone(r.x.pct)}">${pc(r.x.pct,1)}</span>`:dash}</td><td class="num ${r.x.pct>=r.sa?'plus':'minus'}">${r.x.t>0?sgn((r.x.pct-r.sa)*100,1,'%'):dash}</td></tr>`;
    const totRow=sf!=='all'&&tot[sf]?`<tr class="area"><td class="name">${esc(sf)} total</td><td></td><td class="num">${val(kd,tot[sf].m)}</td><td><div class="cellbar">${bar(1)}<span class="num cb-p">100.0%</span></div></td><td class="num"><b>${pc(ach,1)}</b></td><td class="num">${val(kd,tot[sf].t)}</td><td class="num"><span class="chip ${tone(ach)}">${pc(ach,1)}</span></td><td></td></tr>`:'';
    return hd+tabs+kseg+tiles+ctrl+sec('Who carries the store',`Share = agent sales ÷ store sales · Contribution = agent sales ÷ store target, so the contributions add up to the store achievement · ${n(rows.length)} agents`,
      '<div class="fnl">'+tbl(['Agent','Store',['Sales','num'],'Share of store sales',['Contribution to store achievement','num'],['Agent target','num'],['Agent achievement','num'],['vs store','num']],show.map(row).concat(totRow&&show.length===rows.length?[totRow]:[]))+'</div>'+more(rows.length));
  }
  if(tab==='coach'){
    const storeP={}; st.stores.forEach(d=>{ storeP[d.name]={}; WK.forEach(k=>{ const L=AG.list.filter(a=>a.s===d.name&&a.k[k].t>0); const t=L.reduce((x,a)=>x+a.k[k].t,0); storeP[d.name][k]=t?L.reduce((x,a)=>x+a.k[k].m,0)/t:null; }); });
    const rows=inList.map(a=>{ const ks=WK.filter(k=>a.k[k].t>0&&W[k]>0).map(k=>({k,p:a.k[k].pct})); if(ks.length<2) return null;
      const lo=ks.reduce((x,y)=>y.p<x.p?y:x), hi=ks.reduce((x,y)=>y.p>x.p?y:x), spread=hi.p-lo.p, impact=W[lo.k]*Math.max(0,1-lo.p), sp=storeP[a.s][lo.k];
      return {a,lo,hi,spread,impact,vs:sp==null?null:lo.p-sp,x:a.k[lo.k]}; }).filter(Boolean);
    rows.sort((x,y)=>y.impact-x.impact||x.lo.p-y.lo.p);
    const need=rows.filter(r=>r.lo.p<BAND), lop=rows.filter(r=>r.spread>=.4&&r.lo.p<BAND);
    const kdn=k=>KMAP[k].short||KMAP[k].label, show=rows.slice(0,lim);
    const row=r=>{ const kd=KMAP[r.lo.k], v=r.vs==null?null:Math.round(Math.abs(r.vs*100)+1e-9);
      return `<tr><td class="name">${esc(r.a.n)}</td><td>${esc((byName(r.a.s)||{}).short||r.a.s)}</td>${heat(r.a.overall)}<td>${esc(kdn(r.lo.k))} <span class="chip ${tone(r.lo.p)}">${pc(r.lo.p,0)}</span></td><td class="num">${r.impact*100>=0.5?`<span class="minus">−${(r.impact*100).toFixed(0)}%</span>`:r.impact>0?'<span class="muted">&lt;1%</span>':'<span class="muted">0%</span>'}</td><td class="txt">${r.x.rem>0?`Sell ${val(kd,whole(r.x.rem))} more${AG.T.left?` · ${per(kd,r.x.daily)} a day`:''}`:'<span class="chip good">Target reached</span>'}</td><td class="num">${v==null?dash:v===0?'<span class="muted">Same</span>':`<span class="${r.vs>=0?'plus':'minus'}">${v}% ${r.vs>=0?'above':'below'}</span>`}</td><td>${esc(kdn(r.hi.k))} <span class="muted">${pc(r.hi.p,0)}</span></td></tr>`; };
    const byK={}; need.forEach(r=>byK[r.lo.k]=(byK[r.lo.k]||0)+1); const topK=Object.keys(byK).sort((x,y)=>byK[y]-byK[x])[0];
    return hd+tabs+`<div class="tiles dash-4">${tile('Agents with a weak product',n(need.length),`weakest product below 90% · of ${n(rows.length)} agents`)}${tile('Lopsided',n(lop.length),'strong in one product, weak in another (40%+ gap)')}${tile('Balanced',n(rows.length-need.length),'every product at 90% or more')}</div>`+ctrl+
     sec('Where each agent should be coached','One product to coach for each agent: the one that takes the most points from his overall. Most points lost on top',
      (topK?take(`The most common weak product is <b>${esc(kdn(topK))}</b>: ${n(byK[topK])} of the ${n(need.length)} agents who need help`):'')+
      '<div class="fnl vx">'+tbl(['Agent','Store',['Overall','num'],'Coach on',['Points lost','num'],'What to do',['Compared with the store','num'],'Strongest'],show.map(row),{k:[2,3,4]})+'</div>'+more(rows.length));
  }
  /* every agents file saved this month (the history made when you upload) plus the latest figures; the sales of each period are the difference between two files */
  const snaps=HIST.filter(h=>h.s&&h.s.a&&h.d>(st.closedOn||'')&&h.d<AG.upto).sort((x,y)=>x.d<y.d?-1:1), nF=snaps.length+1, N=nF-1;
  if(N<2) return hd+tabs+`<div class="tile"><div class="eyebrow">Needs more files</div><div class="v" style="font-size:18px">Consistency needs at least 3 saved agents files this month</div><div class="s">${n(nF)} so far, counting the latest one: ${[...snaps.map(h=>dl(h.d)),dl(AG.upto)].join(', ')}. Each new agents file you upload adds one.</div></div>`;
  const dates=[...snaps.map(h=>h.d),AG.upto], days=(x,y)=>Math.round((D(y)-D(x))/864e5);
  /* two windows of about a week, cut on file dates */
  let i1=0; dates.forEach((d,i)=>{ if(days(d,AG.upto)>=7) i1=i; }); if(!i1) i1=Math.max(1,Math.floor(N/2));
  let i2=0; dates.forEach((d,i)=>{ if(i<i1&&days(d,dates[i1])>=7) i2=i; });
  const d1=days(dates[i1],AG.upto)||1, d2=days(dates[i2],dates[i1])||1;
  const all=inList.map(a=>{ const m=snaps.map(h=>h.s.a[a.key]?+h.s.a[a.key][2]||0:null); m.push(a.k.acq.m); let prev=0; const mm=m.map(x=>{ if(x==null) return prev; prev=x; return x; });
    const v=mm.slice(1).map((x,i)=>Math.max(0,x-mm[i])), act=v.filter(x=>x>0).length, tot=Math.round(a.k.acq.m);
    let li=-1; v.forEach((x,i)=>{ if(x>0) li=i; }); const lastD=li<0?null:dates[li+1], quiet=days(lastD||dates[0],AG.upto);
    const now=Math.round(Math.max(0,mm[N]-mm[i1])), was=Math.round(Math.max(0,mm[i1]-mm[i2])), ch=was>0?(now/d1)/(was/d2)-1:null;
    let pat, why;
    if(li<0){ pat='stop'; why='No new sales in any file since '+dl(dates[0]); }
    else if(quiet>=3){ pat='stop'; why='No new sales since '+dl(lastD)+' ('+n(quiet)+' days)'; }
    else if(ch!=null&&ch<=-.3){ pat='slow'; why=pc(-ch)+' slower than the week before'; }
    else if(act<N*.6){ pat='onoff'; why='Nothing in '+n(N-act)+' of '+n(N)+' periods'; }
    else if(ch!=null&&ch>=.3){ pat='up'; why=pc(ch)+' faster than the week before'; }
    else { pat='ok'; why='Sold in '+n(act)+' of '+n(N)+' periods'; }
    return {a,v,act,tot,quiet,now,was,pat,why}; });
  const PAT={stop:['Stopped','bad','no new sales for 3 days or more'],slow:['Slowing down','warn','30% or more under the week before'],onoff:['On and off','warn','nothing in over 40% of periods'],ok:['Regular','good','keeps selling'],up:['Speeding up','good','30% or more over the week before']};
  const ord=Object.keys(PAT), sel_=PAT[UI.consStat]?UI.consStat:'all';
  const rows=all.filter(r=>sel_==='all'||r.pat===sel_).sort((x,y)=>ord.indexOf(x.pat)-ord.indexOf(y.pat)||(x.pat==='stop'?y.quiet-x.quiet:x.pat==='up'?y.now-x.now:x.now-y.now)||x.a.n.localeCompare(y.a.n)), show=rows.slice(0,lim);
  /* one bar per period: height = sales per day, red mark = nothing */
  const strip=r=>{ const pd=r.v.map((x,i)=>x/(days(dates[i],dates[i+1])||1)), mx=Math.max(1e-9,...pd);
    return `<span class="tl" role="img" aria-label="Sold in ${r.act} of ${N} periods">${r.v.map((x,i)=>`<i class="${x>0?'':'z'}" style="height:${x>0?Math.max(9,Math.round(pd[i]/mx*26)):4}px" title="${dl(dates[i])} to ${dl(dates[i+1])}: ${n(x)} sold"></i>`).join('')}</span>`; };
  const span=(x,y)=>dl(x)+' – '+dl(y);
  const row=r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}</td><td>${esc((byName(r.a.s)||{}).short||r.a.s)}</td><td><span class="chip ${PAT[r.pat][1]}">${PAT[r.pat][0]}</span></td><td class="why-c">${r.why}</td><td>${strip(r)}</td><td class="num"><b>${n(r.now)}</b></td><td class="num">${n(r.was)}</td><td class="num">${n(r.tot)}</td></tr>`;
  const card=k=>`<div class="tile agsc${sel_===k?' sel':''}" data-cstat="${k}" role="button" tabindex="0"><div class="eyebrow">${PAT[k][0]}</div><div class="v" style="color:var(--${PAT[k][1]})">${n(all.filter(r=>r.pat===k).length)}</div><div class="s">${PAT[k][2]}</div></div>`;
  return hd+tabs+`<div class="tiles cons-t" style="margin-top:12px">${ord.map(card).join('')}</div><p class="note" style="margin:8px 0 0">Press a box to see only those agents, press it again to see everyone.</p>`+ctrl+
   sec(sel_==='all'?'Who keeps selling and who stopped':PAT[sel_][0]+' · '+n(rows.length)+' agents',`Acquisition lines only · worst first · in the chart each bar is the time between two uploaded files (${dl(dates[0])} to ${dl(AG.upto)}), taller = more sold per day, red = nothing sold`,
    '<div class="fnl cons">'+tbl(['Agent','Store','Status','What happened','Sales over time',[`Sold ${span(dates[i1],AG.upto)}`,'num'],[`Sold ${span(dates[i2],dates[i1])}`,'num'],['Month so far','num']],show.map(row),{k:[2,5,7]})+'</div>'+more(rows.length));
}
function viewAgents(){
  const AG=computeAgents(), base=AG.list.filter(a=>(UI.agStore==='all'||a.s===UI.agStore)&&a.n.toLowerCase().includes(UI.agQ.toLowerCase()));
  const noData=AG.list.every(a=>!a.overall&&!a.k.acq.m), idleKeys=new Set(idleAgents(AG).list.map(a=>a.key));
  const stOf=a=>r1(a.overall)>=1?'on':r1(a.overall)>=BAND?'watch':'risk', cnt={on:0,watch:0,risk:0,idle:0}; base.forEach(a=>{ cnt[stOf(a)]++; if(idleKeys.has(a.key)) cnt.idle++; });
  const fl=noData?'all':(UI.agStat||'all'); let list=base.filter(a=>fl==='all'||(fl==='idle'?idleKeys.has(a.key):stOf(a)===fl));
  list.sort((x,y)=>UI.agSort==='n'?x.n.localeCompare(y.n):UI.agSort==='acq'?y.k.acq.proj-x.k.acq.proj:UI.agSort==='ov'?y.overall-x.overall:(y.comm-x.comm||y.overall-x.overall));
  const sc=(k,l,v,sub,col)=>`<div class="tile agsc${fl===k?' sel':''}" data-agstat="${k}" role="button" tabindex="0"><div class="eyebrow">${l}</div><div class="v"${col?` style="color:var(--${col})"`:''}>${v}</div><div class="s">${sub}</div></div>`;
  const totAcq=base.reduce((q,a)=>q+a.k.acq.m,0), topA=[...base].sort((x,y)=>(y.comm-x.comm)||(y.overall-x.overall))[0];
  const cards=noData?`<div class="tile agwait"><div class="eyebrow">Waiting for data</div><div class="v" style="font-size:18px">Waiting for the first RPM file of the month</div><div class="s">${n(AG.list.length)} agents · no numbers yet, so no status is shown</div></div>`
   :`<div class="tiles dash-4">${sc('risk','At risk',cnt.risk,'below 90%','bad')}${sc('watch','Watch',cnt.watch,'90% to 99.9%','warn')}${sc('on','On track',cnt.on,'overall 100%+','good')}${sc('idle','No sales',cnt.idle,AG.T.left&&prevSnap(AG)?'since the file of '+dl(prevSnap(AG).d):'needs two saved files')}</div>
   <div class="agsum"><b>${n(base.length)} agents</b> · ${n(totAcq)} acquisitions this month${topA?` · top agent <b>${esc(topA.n)}</b> (${pc(topA.overall,1)})`:''}</div>`;
  return `${head(`Individual agents · ${hasAgFile()?`figures as of ${dl2(AG.upto)} (day ${n(AG.T.elapsed)} of ${n(AG.T.total)})`:'no company agents file for this month yet'}`,'Agents','<div class="note">Press Details on an agent to open the agent card</div>')}
  ${cards}
  <div class="ctrl">${sel2('ag-store',[['all',`All stores (${AG.list.length})`],...storeOpts()],UI.agStore,'Store')}${noData?'':sel2('ag-stat',[['all','Status: all'],['risk','Status: at risk'],['watch','Status: watch'],['on','Status: on track'],['idle','Status: no sales']],fl,'Status')}${sel2('ag-sort',[['comm','Sort: final commission'],['ov','Sort: overall'],['acq','Sort: acquisition projection'],['n','Sort: name']],UI.agSort,'Sort by')}<input type="search" id="ag-q" placeholder="Search agent" value="${esc(UI.agQ)}" aria-label="Search agent"></div>
  ${sec('Agent list',`Showing ${Math.min(list.length,UI.agLimit||15)} of ${list.length} · ★ = top 10 in the area by final commission`,agentTable(list.slice(0,UI.agLimit||15),true)+(list.length>(UI.agLimit||15)?`<div class="ctrl" style="margin-top:12px;justify-content:center"><button type="button" class="btn" id="ag-more">Show 15 more</button></div>`:''))}`;
}


/* =============== Commission simulator =============== */
function simBody(s,key){
  UI.simKey=key; const sv=UI.simVals[key]||{}, w=S().weights;
  const rows=WK.map(x=>{ const cur=s.k[x].proj, v=sv[x]; const used=(v===''||v==null||isNaN(+v))?cur:(+v)/100; return {x,cur,used,custom:used!==cur}; });
  const ov=rows.reduce((a,r)=>a+w[r.x]*r.used,0), cm=commission(ov), d=cm-s.comm;
  const steps=[]; for(let v=.8; v<=1.3001; v+=.05) steps.push(v);
  const base=s.overall-w.acq*s.k.acq.proj;
  const xs=[]; for(let v=.6; v<=2.1001; v+=.0125) xs.push(+v.toFixed(4));
  const idx=v=>Math.min(xs.length-1,Math.max(0,Math.round((v-.6)/.0125)));
  const pCur=xs.map(()=>null), pWi=xs.map(()=>null); pCur[idx(s.overall)]=s.comm; pWi[idx(ov)]=cm;
  return `<div class="ctrl"><button type="button" class="btn" id="sim-reset">Clear what-ifs</button></div>
  <div class="tiles">${tile('What-if overall',pc(ov,1),`current ${pc(s.overall,1)}`)}${tile('What-if final commission',pc(cm,1),tierInfo(ov).l,'hero')}${tile('Current final commission',pc(s.comm,1),tierInfo(s.overall).l)}${tile('Change',sgn(d*100,1,'%'),d>=0?'gain':'loss')}</div>
  ${sec('KPI inputs','Leave blank to keep the current projection',tbl(['KPI',['Weight','num'],['Current proj.','num'],['What-if proj. %','num'],['Used','num'],['Weighted','num']],rows.map(r=>`<tr><td class="name">${KMAP[r.x].short}</td><td class="num">${pc(w[r.x])}</td><td class="num">${pc(r.cur,1)}</td><td class="num"><input type="number" step="1" min="0" data-sim="${r.x}" value="${sv[r.x]??''}" placeholder="${Math.round(r.cur*100)}" aria-label="What-if ${KMAP[r.x].short} %"></td><td class="num">${pc(r.used,1)}${r.custom?' *':''}</td><td class="num">${pc(w[r.x]*r.used,1)}</td></tr>`).concat(`<tr class="area"><td>Overall</td><td class="num">${pc(1)}</td><td></td><td></td><td></td><td class="num">${pc(ov,1)}</td></tr>`)))}
  <div class="two">
  ${sec('Sensitivity · Acquisition projection','Other KPIs as they are today',tbl([['Acq proj.','num'],['Overall','num'],['Final commission','num'],['Change vs today','num']],steps.map(v=>{ const o=base+w.acq*v, c=commission(o); return `<tr><td class="num">${pc(v)}</td><td class="num">${pc(o,1)}</td><td class="num"><b>${pc(c,1)}</b></td><td class="num ${c-s.comm>=0?'plus':'minus'}">${sgn((c-s.comm)*100,1,'%')}</td></tr>`})))}
  ${sec('Commission curve','Final commission by overall',`<div style="margin-bottom:6px">${legend([{name:'Final commission',color:'var(--c3)'},{name:'Today',color:'var(--accent)'},{name:'What-if',color:'var(--c2)'}])}</div>${lineChart({labels:xs.map(v=>pc(v)),series:[{name:'Final commission',vals:xs.map(v=>commission(v)),color:'var(--c3)'},{name:'Today',vals:pCur,color:'var(--accent)'},{name:'What-if',vals:pWi,color:'var(--c2)'}],every:16,fmt:v=>pc(v)})}<p class="note" style="margin:8px 0 0">Steps appear at ${pc(S().qual)} (commission starts) and at each bonus cliff.</p>`)}
  </div>`;
}



/* =============== Enter data =============== */
function nextEntryDate(){ const d=addDays(lastDate(),1); const days=monthDays(); return d>days[days.length-1]?days[days.length-1]:d; }
const NORMH = s=>String(s==null?'':s).toLowerCase().replace(/%/g,'pct').replace(/[^a-z0-9]/g,'');
function coldef(kind){
  const o=[{id:'store',label:'Store name',req:true,al:['storename','store','branch','branchname','stores']}];
  if(kind==='agents') o.push({id:'agent',label:'Agent name',req:true,al:['agents','agent','agentname','employee','employeename']});
  const names={low:['lowacq','lowlines','low'],high:['highacq','highlines','high'],vf:['vfcash','vmt','vfcashvmt'],term:['terminal','smarttech'],conn:['athome','connectivity','connectivitypoints'],adsl:['adsl']};
  KP.forEach(k=>{ const nm=names[k]||[NORMH(KMAP[k].short)]; o.push({id:k+'.m',label:KMAP[k].short+' MTD',req:true,al:nm.map(x=>x+'mtd')}); o.push({id:k+'.t',label:KMAP[k].short+' target',req:false,al:nm.map(x=>x+'target')}); });
  return o; }
function colLetter(i){ let s=''; i++; while(i>0){ const m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=Math.floor((i-1)/26); } return s; }
function matchStore(name){ const f=NORMH(name); if(!f) return null; const hit=st.stores.find(s=>{ const g=NORMH(s.name); return f.startsWith(g)||g.startsWith(f); }); return hit?hit.name:null; }
function dateFromName(fn){ const m=/(\d{1,2})[\s_\-\.]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.exec(fn||''); if(!m) return null;
  const mi=MON.findIndex(x=>x.toLowerCase()===m[2].toLowerCase()), y=D(S().monthStart).getUTCFullYear(); const d=y+'-'+String(mi+1).padStart(2,'0')+'-'+String(+m[1]).padStart(2,'0');
  const days=monthDays(); return d>=days[0]&&d<=days[days.length-1]?d:null; }
const acqTg=t=>t.acq||(t.low||0)+(t.high||0)+(t.vf||0);
/* The company file shows agent targets rounded but works with fractions. MTD ÷ MTD% gives the exact target back (only when it is close to the shown one). */
function exactTg(r,hdr,names,shown){ const col=a=>hdr.findIndex(h=>a.includes(NORMH(h))); const mi=col(names.map(x=>x+'mtd')), pi=col(names.map(x=>x+'mtdpct')); if(mi<0||pi<0) return null;
  const m=+r[mi]||0, raw=String(r[pi]==null?'':r[pi]).trim(), p=raw.endsWith('%')?parseFloat(raw)/100:+raw; if(!(m>0&&p>0)) return null; const v=m/p; return Math.abs(v-shown)<=Math.max(2,Math.abs(shown)*.02)?Math.round(v*1e6)/1e6:null; }
/* the company's own Overall and commission for one row */
function fileNums(r,hdr){ const num=a=>{ const i=hdr.findIndex(h=>a.includes(NORMH(h))); if(i<0) return null; const x=String(r[i]==null?'':r[i]).trim(); if(x==='') return null; const v=x.endsWith('%')?parseFloat(x)/100:+x; return isNaN(v)?null:v; };
  const ach=num(['overallachievement']), fc=num(['commissionpct','finalcommission']); return ach!=null&&fc!=null?[ach,fc]:null; }
function parseUpload(rows,kind){
  const CD=coldef(kind);
  let hi=-1,best=0; rows.slice(0,15).forEach((r,i)=>{ const c=(r||[]).filter(v=>CD.some(d=>d.al.includes(NORMH(v)))).length; if(c>best){best=c;hi=i;} });
  if(hi<0) return {error:'No recognised column headers found in the first rows.'};
  const hdr=rows[hi], map={}; CD.forEach(d=>{ map[d.id]=hdr.findIndex(h=>d.al.includes(NORMH(h))); });
  if(kind==='stores' && hdr.some(h=>['agents','agent','agentname','employee'].includes(NORMH(h)))) return {error:'This file has an Agents column, so it looks like the agents report. Use the agents upload box instead.'};
  const stores={}, rpm={}, un=new Set(); let out=[], total=0;
  rows.slice(hi+1).forEach(r=>{ if(!r) return; const sv=r[map.store];
    if(kind==='agents'){ if(r[map.agent]==null||String(r[map.agent]).trim()===''||/^total/i.test(String(r[map.agent]))) return; }
    else { if(sv==null||String(sv).trim()===''||/^(total|grand|area|cairo)/i.test(String(sv).trim())&&!matchStore(sv)) return; }
    total++; const sn=matchStore(sv); if(!sn){ un.add(String(sv)); return; }
    const t={},m={}; KP.forEach(k=>{ t[k]=map[k+'.t']>=0?(+r[map[k+'.t']]||0):0; m[k]=map[k+'.m']>=0?(+r[map[k+'.m']]||0):0; });
    if(kind==='stores'){ const v=fileNums(r,hdr); if(v) rpm[sn]=v; }
    if(kind==='agents'){ KP.forEach(k=>{ const d=CD.find(x=>x.id===k+'.m'); const v=exactTg(r,hdr,d.al.map(a=>a.slice(0,-3)),t[k]); if(v!=null) t[k]=v; });
      const ti=hdr.findIndex(h=>NORMH(h)==='acquisitiontarget'); if(ti>=0){ const v=exactTg(r,hdr,['acquisition'],+r[ti]||0); if(v!=null) t.acq=v; } }
    if(kind==='agents'){ const v=fileNums(r,hdr); out.push({s:sn,n:String(r[map.agent]).trim(),area:'',t,m,...(v?{rpm:v}:{})}); }
    else { const o=stores[sn]||(stores[sn]={s:sn,n:0,t:Object.fromEntries(KP.map(k=>[k,0])),m:Object.fromEntries(KP.map(k=>[k,0]))}); o.n++; KP.forEach(k=>{ o.t[k]+=t[k]; o.m[k]+=m[k]; }); } });
  if(kind==='stores') out=Object.values(stores);
  const hasT=KP.some(k=>map[k+'.t']>=0);
  return {hi,hdr,map,rpm,rows:out,unmatched:[...un],total,hasT,CD,missing:kind==='stores'?st.stores.filter(s=>!stores[s.name]).map(s=>s.name):[]};
}
function entryGridStores(date){
  const ex=st.daily[date]||{};
  return '<div class="fitgrid">'+tbl(['Store',...KP.map(k=>[KMAP[k].short+(KMAP[k].money?' (EGP)':''),'num'])], st.stores.map((s,i)=>`<tr><td class="name">${esc(s.name)}</td>${KP.map(k=>`<td class="num"><input type="text" inputmode="numeric" data-th autocomplete="off" id="in-${i}-${k}" value="${ex[s.name]&&ex[s.name][k]!=null?thou(ex[s.name][k]):''}" placeholder="0" aria-label="${esc(s.short)} ${KMAP[k].short}"></td>`).join('')}</tr>`))+'</div>';
}
function mapTable(r){ return tbl(['Field in the app','Header in your file','Column','Status'],r.CD.map(d=>{ const i=r.map[d.id]; return `<tr><td>${d.label}${d.req?'':' <span class="muted">(optional)</span>'}</td><td>${i>=0?esc(r.hdr[i]):'<span class="muted">not found</span>'}</td><td>${i>=0?colLetter(i):''}</td><td>${i>=0?'<span class="ok">Matched</span>':d.req?'<span class="miss">Missing</span>':'<span class="muted">Skipped</span>'}</td></tr>`; })); }
function uploadBlock(kind,up,first,lastD){
  const id=kind==='stores'?'s':'a', dfl=kind==='stores'?st.baseDate:st.agentBaseDate;
  let prev='';
  if(up&&up.error) prev=`<p class="miss" style="margin-top:10px">${esc(up.error)}</p>`;
  else if(up&&up.res){ const r=up.res, miss=r.CD.filter(d=>d.req&&r.map[d.id]<0), found=r.CD.filter(d=>r.map[d.id]>=0).length;
    prev=`<h3 style="margin:14px 0 6px">${esc(up.name)} · header on row ${r.hi+1} · ${kind==='stores'?r.rows.length+' stores':r.rows.length+' of '+r.total+' agents'} matched</h3>
    <details><summary class="note" style="cursor:pointer;margin-bottom:6px">Column mapping (${found} of ${r.CD.length} found)</summary>${mapTable(r)}</details>
    ${r.unmatched.length?`<p class="miss" style="margin:8px 0 0">Skipped rows with unknown store: ${r.unmatched.map(esc).join(', ')}</p>`:''}
    ${r.missing&&r.missing.length?`<p class="miss" style="margin:8px 0 0">Not in the file (their numbers stay as they are): ${r.missing.map(esc).join(', ')}</p>`:''}
    ${kind==='stores'?tbl(['Store',['Acq MTD','num'],['Terminal MTD','num'],['Acq target','num']],r.rows.map(x=>`<tr><td class="name">${esc(x.s)}</td><td class="num">${n(x.m.low+x.m.high+x.m.vf)}</td><td class="num">${egp(x.m.term)}</td><td class="num">${r.hasT?n(x.t.low+x.t.high+x.t.vf):dash}</td></tr>`)):
      tbl(['Store',['Agents','num'],['Acq MTD','num'],['Terminal MTD','num']],st.stores.map(s=>{ const a=r.rows.filter(x=>x.s===s.name); return `<tr><td class="name">${esc(s.name)}</td><td class="num">${a.length}</td><td class="num">${n(a.reduce((x,y)=>x+y.m.low+y.m.high+y.m.vf,0))}</td><td class="num">${egp(a.reduce((x,y)=>x+y.m.term,0))}</td></tr>`}))}
    <div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" id="e-${id}apply" ${miss.length||!r.rows.length?'disabled':''}>Use as the ${kind==='stores'?'stores':'agents'} report of ${dl2(up.date||dfl)}</button>${miss.length?`<span class="miss">${miss.length} required column(s) not found</span>`:''}</div>`; }
  else prev=`<p class="note" style="margin:10px 0 0">Nothing uploaded yet.</p>`;
  return `<div class="formrow"><label class="field">Excel file (.xlsx)<input type="file" id="e-${id}file" accept=".xlsx,.xls,.xlsm,.xlsb,.csv"></label><label class="field">Report date<input type="date" id="e-${id}date" value="${up&&up.date||dfl}" min="${first}" max="${lastD}"></label></div>${prev}`;
}
/* ---- Flex 52 cap file: Flex_52 counts at most as much as Flex_80 (50% of the Low lines sold) ---- */
function parseFlex(sheets){
  const out={stores:{},agents:{},unS:[],unA:[],nS:0,nA:0}; let found=false;
  sheets.forEach(rows=>{ let hi=-1, hdr=null; for(let i=0;i<Math.min(rows.length,15);i++){ const h=(rows[i]||[]).map(NORMH); if(h.includes('flex52')&&h.includes('flex80')){ hi=i; hdr=h; break; } } if(hi<0) return; found=true;
    const c52=hdr.indexOf('flex52'), c80=hdr.indexOf('flex80'), cGA=hdr.indexOf('totalga'), cMs=hdr.indexOf('mass'), cS=hdr.findIndex(x=>x==='store'||x==='storename'), cA=hdr.findIndex(x=>x==='individual'||x==='agent'||x==='agentname');
    rows.slice(hi+1).forEach(r=>{ if(!r) return; const sv=r[cS]; if(sv==null||String(sv).trim()==='') return; if(/^total/i.test(String(sv).trim())) return; const f52=+r[c52]||0, f80=+r[c80]||0, sn=matchStore(sv);
      if(cA>=0){ const an=r[cA]; if(an==null||String(an).trim()==='') return; if(!sn) return; const hit=st.agentBase.find(a=>a.s===sn&&NORMH(a.n)===NORMH(an)); if(!hit){ out.unA.push(String(an)); return; } out.agents[agentKey(hit)]=[f52,f80,r[cGA]==null?f52+f80:+r[cGA]||0,cMs<0?null:(+r[cMs]||0)]; out.nA++; }
      else { if(!sn){ out.unS.push(String(sv)); return; } out.stores[sn]=[f52,f80,r[cGA]==null?f52+f80:+r[cGA]||0,cMs<0?null:(+r[cMs]||0)]; out.nS++; } }); });
  if(!found) return {error:'Could not find Flex_52 and Flex_80 columns. Use the Per Store file with the Store and Agent sheets.'};
  if(!out.nS&&!out.nA) return {error:'No store or agent in the file matched the ones in the app.'};
  return out; }
function readFlex(f){ const rd=new FileReader(); rd.onload=async ev=>{ try{ await loadXlsx(); const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'});
      const res=parseFlex(wb.SheetNames.map(nm=>XLSX.utils.sheet_to_json(wb.Sheets[nm],{header:1,defval:null})));
      UI.capUp=res.error?{name:f.name,error:res.error}:{name:f.name,res,date:dateFromName(f.name)||(UI.capUp&&UI.capUp.date)||lastDate()}; }catch(err){ UI.capUp={name:f.name,error:String(err.message||err)}; } route(); }; rd.readAsArrayBuffer(f); }
function flexTable(stores){ const tot=Object.values(stores).reduce((q,x)=>q+flexEx(x),0);
  return tbl(['Store',['Flex 52','num'],['Flex 80','num'],['Total GA','num'],['Not counted','num']],st.stores.filter(d=>stores[d.name]).map(d=>{ const x=stores[d.name], e=flexEx(x); return `<tr><td class="name">${esc(d.name)}</td><td class="num">${n(x[0])}</td><td class="num">${n(x[1])}</td><td class="num">${n(flexGA(x))}</td><td class="num">${e?`<span class="minus">−${n(e)}</span>`:dash}</td></tr>`; }))+`<p class="note" style="margin:6px 0 0">Total not counted in the stores: <b>${n(tot)}</b> Flex 52 lines</p>`; }
function flexCapSec(){ const u=UI.capUp, fc=st.flexCap; let prev='';
  if(u&&u.error) prev=`<p class="miss" style="margin:10px 0 0">${esc(u.name)}: ${esc(u.error)}</p>`;
  else if(u&&u.res){ const r=u.res, ex=Object.values(r.agents).reduce((q,x)=>q+flexEx(x),0);
    prev=`<h3 style="margin:14px 0 6px">${esc(u.name)} · ${n(r.nS)} stores · ${n(r.nA)} agents matched</h3>${r.unA.length?`<p class="miss" style="margin:0 0 6px">${n(r.unA.length)} agent name(s) in the file are not in the app and were skipped</p>`:''}${r.unS.length?`<p class="note" style="margin:0 0 6px">Stores in the file that are not in this area were skipped</p>`:''}<div class="fitgrid">${flexTable(r.stores)}</div><p class="note" style="margin:6px 0 0">Agents: <b>${n(ex)}</b> Flex 52 lines above the cap</p>
    <div class="formrow" style="margin-top:12px"><label class="field">File date<input type="date" id="cap-date" value="${u.date}"></label><button type="button" class="btn" id="cap-apply">Apply the cap</button><button type="button" class="btn ghost" id="cap-cancel">Cancel</button></div>`; }
  const cur=fc?`<p style="margin:0 0 8px"><b>Cap applied</b> from the file of ${dl2(fc.date)} · ${n(Object.keys(fc.stores).length)} stores · ${n(Object.keys(fc.agents).length)} agents <button type="button" class="btn ghost sm" id="cap-remove" style="margin-left:8px">Remove the cap</button></p><div class="fitgrid">${flexTable(fc.stores)}</div>`:`<p class="note" style="margin:0 0 8px">No cap applied. Numbers are exactly as the other files and your daily sales give them.</p>`;
  return sec('4 · Flex 52 cap file','From December: Flex 52 counts for at most 50% of Total GA (the Total GA column of the file). Example: Total GA 100 means up to 50 Flex 52 count, so 56 Flex 52 sold means 6 are removed. Upload the Per Store file with the Store and Agent sheets',`${cur}<div class="formrow"><label class="field">Per Store file (.xlsx)<input type="file" id="cap-file" accept=".xlsx,.xls,.xlsm,.xlsb,.csv"></label></div>${prev}<p class="note" style="margin:10px 0 0">The lines above the cap are removed from Low and from Total acquisition, so every screen changes. This file is separate from the reports above and does not change them. Upload a newer file each time to refresh it. Sales you add by hand after the file date are not capped until the next file.</p>`); }
/* ---- Final (the closed month, uploaded from the company's final sheets) ---- */
function finalKey(){ const d=D(S().monthStart); return ds(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1))).slice(0,7); }
function finalName(){ const m=+finalKey().slice(5,7)-1; return MON[m]; }
function finalData(){ return (st.finals||{})[finalKey()]||null; }
function parseCompanyFinal(rows){ // the company's final file: a group row (Acquisition / Terminals / ...) above the header row
  let hi=-1; for(let i=0;i<Math.min(rows.length,8);i++){ const r=rows[i]||[], f=NORMH(r[0]); if((f==='store'||f==='agent')&&r.some(c=>NORMH(c)==='lowlinestarget')){ hi=i; break; } }
  if(hi<0) return null; const H=rows[hi], G=rows[hi-1]||[]; let g=''; const names=H.map((h,i)=>{ if(G[i]!=null&&String(G[i]).trim()!=='') g=NORMH(G[i]); const x=NORMH(h); return (x==='target'||x==='mtd'||x==='mtdpct'||x==='weight')?g+'|'+x:x; });
  const ix=k=>names.indexOf(k), I={s:ix('store'),n:ix('agent'),ach:Math.max(ix('overall|achievement'),ix('achievement')),fc:ix('finalcommission'),tp:ix('targetpct'),
    low:[ix('lowlinestarget'),ix('lowlinesmtd')],high:[ix('highlinestarget'),ix('highlinesmtd')],vf:[ix('vfcashtarget'),ix('vfcashmtd')],term:[ix('terminals|target'),ix('terminals|mtd')],conn:[ix('connectivity|target'),ix('connectivity|mtd')],adsl:[ix('adsl|target'),ix('adsl|mtd')]};
  const isAg=I.n>=0&&NORMH(H[0])==='agent'; if(I.s<0||I.low[1]<0||I.term[1]<0) return null;
  const num=v=>{ const x=parseFloat(String(v==null?'':v).replace(/,/g,'')); return isNaN(x)?0:x; }, out=[], un=new Set(); let skipped=0;
  rows.slice(hi+1).forEach(r=>{ if(!r||r[I.s]==null||String(r[I.s]).trim()==='') return; const s=matchStore(r[I.s]); if(!s){ skipped++; const u=String(r[I.s]).trim(); if(!/^(total|grand|area|cairo)/i.test(u)) un.add(u); return; }
    const t={},m={}; ['low','high','vf','term','conn','adsl'].forEach(k=>{ t[k]=num(r[I[k][0]]); m[k]=num(r[I[k][1]]); });
    out.push({s,n:isAg?String(r[I.n]||'').trim():s,t,m,ach:I.ach>=0&&r[I.ach]!=null?num(r[I.ach]):null,fc:I.fc>=0&&r[I.fc]!=null?num(r[I.fc]):null,tp:isAg&&I.tp>=0&&r[I.tp]!=null?num(r[I.tp]):null}); });
  return {rows:out,hasT:true,isAg,skipped,unmatched:[...un]}; }
function parseFinalWb(wb){ const out={stores:[],agents:[],notes:[]};
  wb.SheetNames.forEach(nm=>{ const rows=XLSX.utils.sheet_to_json(wb.Sheets[nm],{header:1,defval:null}); if(!rows.length) return;
    const cf=parseCompanyFinal(rows); if(cf){ (cf.isAg?out.agents:out.stores).push({sheet:nm,res:cf}); return; }
    if(NORMH(rows[1]&&rows[1][0])==='partner'||NORMH(rows[0]&&rows[0][0])==='partner') return;
    const ra=parseUpload(rows,'agents'); if(!ra.error&&ra.map.agent>=0&&ra.rows.length){ out.agents.push({sheet:nm,res:ra}); return; }
    const rs=parseUpload(rows,'stores'); if(!rs.error&&rs.rows.length){ out.stores.push({sheet:nm,res:rs}); return; }
    out.notes.push(nm+': '+(rs.error||ra.error||'no store or agent rows found')); });
  return out; }
function readFinal(files){ const list=[...files]; let left=list.length; const acc=UI.finUp||{stores:[],agents:[],notes:[]};
  list.forEach(f=>{ const rd=new FileReader(); rd.onload=async ev=>{ try{ await loadXlsx(); const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'}), r=parseFinalWb(wb);
        r.stores.forEach(x=>acc.stores.push({...x,file:f.name})); r.agents.forEach(x=>acc.agents.push({...x,file:f.name})); r.notes.forEach(x=>acc.notes.push(f.name+' · '+x)); }catch(err){ acc.notes.push(f.name+': '+String(err.message||err)); }
      if(--left===0){ UI.finUp=acc; route(); } }; rd.readAsArrayBuffer(f); }); }
function finalApply(){ const u=UI.finUp; if(!u) return; const key=finalKey(), F=(st.finals[key]=st.finals[key]||{stores:{},agents:[],at:null}); let ns=0, na=0, tNote=0;
  u.stores.forEach(x=>{ x.res.rows.forEach(r=>{ const t=x.res.hasT?Object.assign({},r.t):Object.assign({},st.targets[r.s]||{}); if(!x.res.hasT) tNote++; F.stores[r.s]={t,m:r.m,ach:r.ach,fc:r.fc}; ns++; }); });
  u.agents.forEach(x=>{ const sts=new Set(x.res.rows.map(r=>r.s)); F.agents=F.agents.filter(a=>!sts.has(a.s));
    x.res.rows.forEach(r=>{ let t=r.t; if(!x.res.hasT){ const b=st.agentBase.find(q=>q.s===r.s&&NORMH(q.n)===NORMH(r.n)); t=b?Object.assign({},b.t):{}; tNote++; } F.agents.push({s:r.s,n:r.n,t,m:r.m,ach:r.ach,fc:r.fc,tp:r.tp}); na++; }); });
  F.at=lastDate(); UI.finUp=null; UI.flash='Final '+finalName()+' updated: '+ns+' store rows, '+na+' agent rows.'+(tNote?' Some rows had no targets in the file, so the current targets were used.':''); save(); route(); window.scrollTo(0,0); }
function computeFinal(F){ const TF={elapsed:1,total:1,left:0,progress:1}, defs=st.stores.filter(d=>F.stores[d.name]);
  const mkk=(t,m)=>{ const k={}; KP.forEach(x=>k[x]=mk(+t[x]||0,+m[x]||0,TF)); k.acq=mk((+t.low||0)+(+t.high||0)+(+t.vf||0),(+m.low||0)+(+m.high||0)+(+m.vf||0),TF); applyCap(k); return k; };
  const stores=defs.map(d=>{ const f=F.stores[d.name], k=mkk(f.t,f.m), o={name:d.name,short:d.short,k}; o.overall=f.ach!=null?f.ach:overallOf(k); o.comm=f.fc!=null?f.fc:commission(o.overall); return o; });
  stores.sort((a,b)=>b.comm-a.comm||b.overall-a.overall).forEach((o,i)=>o.rank=i+1);
  const byS=Object.fromEntries(defs.map(d=>[d.name,1])), agents=F.agents.filter(a=>byS[a.s]).map(a=>{ const k=mkk(a.t,a.m), o={s:a.s,n:a.n,k,tp:a.tp}; o.overall=a.ach!=null?a.ach:overallOf(k); o.comm=a.fc!=null?a.fc:commission(o.overall); return o; });
  agents.sort((a,b)=>b.comm-a.comm||b.overall-a.overall||a.n.localeCompare(b.n)).forEach((o,i)=>o.rank=i+1);
  defs.forEach(d=>agents.filter(a=>a.s===d.name).sort((a,b)=>b.overall-a.overall).forEach((a,i,arr)=>{ a.rankStore=i+1; a.storeCount=arr.length; }));
  const A={k:{}}, cnt=stores.length||1; KPIS.forEach(({k})=>{ const t=stores.reduce((q,x)=>q+x.k[k].t,0), m=stores.reduce((q,x)=>q+x.k[k].m,0); A.k[k]=mk(t,m,TF); A.k[k].proj=stores.reduce((q,x)=>q+x.k[k].proj,0)/cnt; });
  A.overall=stores.reduce((q,x)=>q+x.overall,0)/cnt; A.comm=stores.reduce((q,x)=>q+x.comm,0)/cnt; return {stores,agents,A}; }
const acqHeat=q=>`<td class="heat ${tone(q.pct)} acqc"><b>${n(q.m)}</b><span class="of"> / ${n(q.t)}</span><br>${pcs(q.pct)}</td>`;
function viewFinal(){ const F=finalData(), nm=finalName(), yr=finalKey().slice(0,4);
  if(!F||!Object.keys(F.stores).length) return head(`${nm} ${yr}`,`Final ${nm}`,'')+sec('No final numbers yet','',`<p class="note" style="margin:0">${ADMIN?'Upload the final sheets from Enter data, in the Final box.':'The final numbers of '+nm+' will appear here once they are uploaded.'}</p>${ADMIN?'<p style="margin:10px 0 0"><a class="btn" href="#entry">Open Enter data</a></p>':''}`);
  const R=computeFinal(F), tab=UI.finTab||'stores', tabs=seg([['stores','Stores'],['agents','Agents']],tab,'data-fin'), a=R.A.k.acq;
  const tiles=`<div class="tiles dash-4">${tile('Area final commission',pc(R.A.comm,1),`Average of ${n(R.stores.length)} stores · overall ${pc(R.A.overall,1)}`,'hero')}${tile('Acquisition',n(a.m),`of ${n(a.t)} target · ${pc(a.pct,1)}`)}${tile('Stores at 100%+',`${R.stores.filter(x=>r1(x.overall)>=1).length} <span class="muted" style="font-size:.55em;font-weight:400">of ${R.stores.length}</span>`,'overall 100% or more')}${tile('Agents at 100%+',`${R.agents.filter(x=>r1(x.overall)>=1).length} <span class="muted" style="font-size:.55em;font-weight:400">of ${R.agents.length}</span>`,'overall 100% or more')}</div>`;
  let body='';
  if(tab==='stores') body=sec(`Store ranking · Final ${nm}`,'Ranked by final commission, then overall · ★ = top 3 stores','<div class="fnl">'+tbl(['#','Store',['Overall','num'],['Final commission','num'],['Acquisition','num'],...FU.map(k=>[KMAP[k].short,'num'])],
      R.stores.map(o=>`<tr><td>${o.rank}</td><td class="name">${stBadge(o)}${esc(o.name)}</td>${heat(o.overall)}<td class="num">${commCell(o.comm,o.overall)}</td>${acqHeat(o.k.acq)}${FU.map(k=>heat(o.k[k].pct)).join('')}</tr>`).concat(`<tr class="area"><td></td><td class="name">${esc(st.areaName)}</td>${heat(R.A.overall)}<td class="num">${commCell(R.A.comm,R.A.overall,true)}</td>${acqHeat(a)}${FU.map(k=>heat(R.A.k[k].pct)).join('')}</tr>`),{k:[2,3]})+'</div>');
  else { const q=(UI.finQ||'').toLowerCase(), sf=UI.finStore||'all', lim=UI.finLimit||20;
    const L=R.agents.filter(x=>(sf==='all'||x.s===sf)&&x.n.toLowerCase().includes(q)), show=L.slice(0,lim);
    body=`<div class="ctrl" style="margin:12px 0"><select id="fin-store" aria-label="Store"><option value="all">All stores (${n(R.agents.length)})</option>${R.stores.map(o=>`<option value="${esc(o.name)}"${sf===o.name?' selected':''}>${esc(o.name)} (${n(R.agents.filter(x=>x.s===o.name).length)})</option>`).join('')}</select><input type="text" id="fin-q" placeholder="Search agent" value="${esc(UI.finQ||'')}" aria-label="Search agent"></div>`+
      sec(`Agent ranking · Final ${nm}`,`Ranked by final commission, then overall · ★ = top 10 agents · ${n(L.length)} agents`,'<div class="fnl">'+tbl(['#','Agent','Store',['Target %','num'],['Overall','num'],['Final commission','num'],['Acquisition','num'],...FU.map(k=>[KMAP[k].short,'num'])],
      show.map(o=>`<tr><td>${o.rank}</td><td class="name">${o.rank<=10?`<span class="topb t${o.rank<=3?o.rank:0}" title="Top 10 agent">★ ${o.rank}</span>`:''}${esc(o.n)}</td><td>${esc((byName(o.s)||{}).short||o.s)}</td><td class="num">${o.tp==null?'–':pc(o.tp)}</td>${heat(o.overall)}<td class="num">${commCell(o.comm,o.overall)}</td>${acqHeat(o.k.acq)}${FU.map(k=>heat(o.k[k].pct)).join('')}</tr>`),{k:[4,5]})+'</div>')+(L.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="fin-more">Show 20 more</button> <span class="muted">${n(show.length)} of ${n(L.length)}</span></p>`:''); }
  return head(`${nm} ${yr} · final numbers`,`Final ${nm}`,`<div class="note">Exactly as uploaded from the company final sheets</div>`)+tiles+tabs+body; }
function finalSec(){ const F=finalData(), u=UI.finUp, nm=finalName(); let prev='';
  if(u){ const fl=(arr,k)=>arr.map(x=>`<li>${esc(x.file)} · sheet ${esc(x.sheet)} · ${n(x.res.rows.length)} ${k}${x.res.skipped?' <span class="muted">('+n(x.res.skipped)+' rows of other stores ignored)</span>':''}${x.res.hasT?'':' <span class="muted">(no targets in this sheet, current targets will be used)</span>'}</li>`).join('');
    prev=`<div style="margin:12px 0 0">${u.stores.length||u.agents.length?`<p style="margin:0 0 6px"><b>Found in the files:</b></p><ul style="margin:0 0 8px 18px;padding:0">${fl(u.stores,'store rows')}${fl(u.agents,'agent rows')}</ul>`:'<p class="miss" style="margin:0 0 6px">Nothing usable was found in these files.</p>'}${u.notes.length?`<p class="miss" style="margin:0 0 6px">${u.notes.map(esc).join('<br>')}</p>`:''}<div class="formrow">${u.stores.length||u.agents.length?'<button type="button" class="btn" id="fin-apply">Add to Final '+esc(nm)+'</button>':''}<button type="button" class="btn ghost" id="fin-cancel">Cancel</button></div></div>`; }
  const cur=F?`<p style="margin:0 0 8px"><b>Final ${esc(nm)} now holds</b> ${n(Object.keys(F.stores).length)} stores and ${n(F.agents.length)} agents <button type="button" class="btn ghost sm" id="fin-clear" style="margin-left:8px">Clear Final ${esc(nm)}</button></p>`:`<p class="note" style="margin:0 0 8px">Nothing uploaded for ${esc(nm)} yet.</p>`;
  return sec('5 · Final '+nm,'Upload the final sheets of the closed month. Stores and agents are told apart automatically',`${cur}<div class="formrow"><label class="field">Final file(s) (.xlsx), one or several<input type="file" id="fin-file" accept=".xlsx,.xls,.xlsm,.xlsb,.csv" multiple></label></div>${prev}<p class="note" style="margin:10px 0 0">Same layout as the company reports above (store or agent name, then each KPI MTD, and the targets if they are in the sheet). Upload as many times as the company sends: stores replace the same stores, agents replace the agents of the stores in that file, nothing else is touched. This does not change the current month.</p>`); }
/* WhatsApp: opens WhatsApp with the message ready; you pick the group and press Send */
function waText(date){ const rec=st.daily[date]||{}, tot=k=>Object.values(rec).reduce((p,x)=>p+(+x[k]||0),0), PA=(st.flexCap?computeStores(lastDate(),true):CX).A;
  return ['*'+(st.areaName||'RPM')+'*',srcLbl(lastDate()),'','Date: '+dl2(date),'',
    '*Total Area · Sales '+dl(date)+'*',...KP.map(k=>KMAP[k].short+': '+n(tot(k))+(KMAP[k].money?' EGP':'')),'',
    '*Total Area*','Achieved so far (Overall): '+pc(PA.mtdOverall,1),'Projected Overall: '+pc(PA.overall,1),'Projected Final commission: '+pc(PA.comm,1),'',
    'Sales added successfully. You can check it now:',location.origin+location.pathname].join('\n'); }
const waBtn=date=>`<a class="btn" id="e-wa" style="display:inline-block;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(waText(date))}">Send to WhatsApp</a> <button type="button" class="btn" data-wacopy="${date}">Copy message</button>`;
/* copying keeps every line as written */
document.addEventListener('click',async e=>{ const b=e.target.closest&&e.target.closest('[data-wacopy]'); if(!b) return; const t=waText(b.dataset.wacopy); let ok=false;
  try{ await navigator.clipboard.writeText(t); ok=true; }catch(x){ const a=document.createElement('textarea'); a.value=t; document.body.appendChild(a); a.select(); ok=document.execCommand('copy'); a.remove(); }
  b.textContent=ok?'Copied ✓':'Could not copy'; setTimeout(()=>{ b.textContent='Copy message'; },2000); });
function viewEntry(){
  const days=monthDays(), first=days[0], lastD=days[days.length-1];
  if(!UI.entryDate) UI.entryDate=nextEntryDate();
  const date=UI.entryDate;
  return `${head('Admin','Enter data','<div class="note">The only place numbers go in for the manager views.</div>')}
  
  ${sec('How a day works','Same flow as your Acq and 40% sheets, without typing the company totals',`<div class="steps"><div><b>Upload the company reports</b><p class="note" style="margin:4px 0 0">The cumulative stores report and the agents report, as the company sends them. Columns are matched by header name, so a different order is fine.</p></div><div><b>Add the day's sales</b><p class="note" style="margin:4px 0 0">Type each store's sales for the day in the grid. Saving adds it on top of the company report.</p></div><div><b>Everybody sees it</b><p class="note" style="margin:4px 0 0">Dashboard, store cards, plan and pace recalculate at once. Agent screens show the company file as it came.</p></div></div>
    <p class="note" style="margin:10px 0 0">Now: ${hasStFile()?`stores start from the company report of <b>${dl2(st.baseDate)}</b>`:'no company store report for this month yet'}${entryDates().length?`, plus ${entryDates().length} saved day(s) up to <b>${dl2(lastDate())}</b>`:''}. Agents: ${hasAgFile()?`company file of <b>${dl2(st.agentBaseDate)}</b>`:'no company agents file for this month yet'}.</p>`)}
  ${UI.flash?`<div class="info" role="status"><b>${esc(UI.flash)}</b>${UI.waDate&&st.daily[UI.waDate]&&UI.flash.startsWith('Saved ')?'<div style="margin-top:10px">'+waBtn(UI.waDate)+'</div>':''}</div>`:''}
  ${sec('1 · Company RPM file (stores + agents)','Upload the cumulative RPM Excel once. The stores sheet and the agents sheet are found and read together. It replaces the starting point and removes saved days up to its date.',companyBlock(first,lastD)+`<details style="margin-top:12px"><summary class="note" style="cursor:pointer">Upload only the stores or only the agents</summary><h3 style="margin:12px 0 6px">Stores only</h3>${uploadBlock('stores',UI.uploadS,first,lastD)}<h3 style="margin:16px 0 6px">Agents only</h3>${uploadBlock('agents',UI.upload,first,lastD)}</details>`)}
  ${sec("2 · Add the day's sales",'Type the numbers for every store, then save',`<div class="formrow" style="margin-bottom:12px"><label class="field">Date<input type="date" id="e-date" value="${date}" min="${first}" max="${lastD}"></label></div>
    <p class="note" style="margin:0 0 10px">Sales made on ${dl2(date)} (${dow(date)}). Leave a cell empty for 0. Saving the same date again replaces that day. The date must be after the company report (${dl(st.baseDate)}).</p>
    ${entryGridStores(date)}
    <div class="ctrl" style="margin-top:12px"><label style="display:inline-flex;align-items:center;gap:6px;margin-right:10px"><input type="checkbox" id="e-notify" ${UI.notifyOff?'':'checked'}> Notify team</label><button type="button" class="btn primary" id="e-save">Save day</button>${st.daily[date]&&date>st.baseDate?'<button type="button" class="btn danger" id="e-del">Delete this day</button>':''}${st.daily[date]?waBtn(date):''}</div>`)}
  ${sec('3 · Prepaid, targets, names','','<p style="margin:0">Total GAs and sold prepaid now come from the Per Store file (box 4). Until you upload one with a Mass column they are typed on the <a href="#prepaid" style="color:var(--accent)">Prepaid control</a> screen. Targets, weights, store names, the area name and extra boxes (like EPU) are in <a href="#setup" style="color:var(--accent)">Setup & targets</a>.</p>')}
  ${flexCapSec()}
  ${finalSec()}
  ${sec('Start over','Brings back the sample numbers from your two files',`<button type="button" class="btn danger" id="e-reset">${UI.confirmReset?'Click again to confirm reset':'Reset to sample data'}</button>`)}`;
}

/* =============== Setup =============== */
function slug(s){ return String(s).toLowerCase().replace(/[^a-z0-9]+/g,'').slice(0,12)||'box'; }
function renameStore(old,nw){
  nw=String(nw).trim(); if(!nw||nw===old) return 'same'; if(st.stores.some(s=>s.name===nw)) return 'dup';
  const mv=o=>{ if(o&&o[old]!==undefined){ o[nw]=o[old]; delete o[old]; } };
  mv(st.targets); mv(st.mineStore); mv(st.storeBase); mv(st.prepaid); mv(st.notes); Object.values(st.daily).forEach(mv);
  st.agentBase.forEach(a=>{ if(a.s===old) a.s=nw; });
  [st.agentDaily,st.mine].forEach(g=>{ Object.keys(g).forEach(k=>{ if(k.startsWith(old+'|')){ g[nw+k.slice(old.length)]=g[k]; delete g[k]; } }); });
  Object.keys(st.agentDaily).forEach(d=>{ const o=st.agentDaily[d]; Object.keys(o).forEach(k=>{ if(k.startsWith(old+'|')){ o[nw+k.slice(old.length)]=o[k]; delete o[k]; } }); });
  st.stores.find(s=>s.name===old).name=nw;
  ['store','agStore','entryAgentStore','simS','meStore'].forEach(k=>{ if(UI[k]===old) UI[k]=nw; });
  try{ if(localStorage.getItem('rpm-store')===old) localStorage.setItem('rpm-store',nw); }catch(e){}
  return 'ok'; }
function addStore(name,short){
  name=String(name).trim(); if(!name) return 'empty'; if(st.stores.some(s=>s.name===name)) return 'dup';
  st.stores.push({name,short:String(short).trim()||name.split(' ')[0],manager:'',band:'',district:''});
  st.targets[name]=Object.fromEntries(KP.map(k=>[k,0])); st.storeBase[name]=Object.fromEntries(KP.map(k=>[k,0])); st.prepaid[name]=[0,0]; return 'ok'; }
function delStore(name){
  st.stores=st.stores.filter(s=>s.name!==name); delete st.targets[name]; delete st.storeBase[name]; delete st.prepaid[name]; delete st.notes[name]; delete st.mineStore[name];
  Object.values(st.daily).forEach(o=>delete o[name]); st.agentBase=st.agentBase.filter(a=>a.s!==name);
  if(UI.store===name) UI.store=st.stores[0]?st.stores[0].name:''; if(UI.agStore===name) UI.agStore='all'; if(UI.simS===name) UI.simS=UI.store; UI.entryAgentStore=UI.store; }
function addBox(name,unit,money,wt){
  name=String(name).trim(); if(!name) return 'empty'; let id='x'+slug(name); if(KMAP[id]||BASE_KP.includes(id)) id+=st.boxes.length+1;
  st.boxes.push({id,name,unit:unit||'units',money:!!money}); rebuildKpis();
  st.stores.forEach(s=>{ st.targets[s.name][id]=0; st.storeBase[s.name][id]=0; }); st.set.weights[id]=Math.max(0,+wt||0)/100; return 'ok'; }
function delBox(id){ st.boxes=st.boxes.filter(b=>b.id!==id); delete st.set.weights[id]; st.stores.forEach(s=>{ delete st.targets[s.name][id]; delete st.storeBase[s.name][id]; }); Object.values(st.daily).forEach(o=>Object.values(o).forEach(x=>delete x[id])); rebuildKpis(); }
function nextMonthStart(){ const d=D(S().monthStart); return ds(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1))); }
async function closeMonth(){
  const nm=nextMonthStart(), base=addDays(nm,-1);
  const rj=await api('clearhist'); if(!rj.ok) throw new Error(rj.error||'history');
  HIST=[]; HV=-1; try{ localStorage.removeItem('rpm-hist'); }catch(e){}
  st.stores.forEach(s=>{ st.storeBase[s.name]=Object.fromEntries(KP.map(k=>[k,0])); st.prepaid[s.name]=[0,0]; });
  st.flexCap=null; st.daily={}; st.agentDaily={}; st.notes={}; st.baseDate=base; st.agentBaseDate=base; st.closedOn=base;
  st.agentBase.forEach(a=>{ a.m=Object.fromEntries(KP.map(k=>[k,0])); });
  S().monthStart=nm; S().holidays=[];
  st.mine={}; st.mineStore={}; UI.entryDate=null; UI.meDate=null; UI.msDate=null; UI.upload=null; UI.uploadS=null;
  save();
}
/* ---- store targets from a sheet ---- */
const tgNorm=x=>String(x==null?'':x).toLowerCase().replace(/\(.*?\)/g,'').replace(/[^a-z0-9؀-ۿ]/g,'');
function tgNum(v){ if(v==null||v==='') return null; if(typeof v==='number') return isFinite(v)?v:null; const x=parseFloat(String(v).replace(/[,\s]/g,'')); return isFinite(x)?x:null; }
function tgAliases(k){ const m=KMAP[k], a=[tgNorm(m.label),tgNorm(m.short),tgNorm(k)]; ({low:['lowlines','low','lowline','lowlinestarget','lowtarget'],high:['highlines','high','highline','highlinestarget','hightarget'],vf:['vfcash','vf','vmt','vfcashvmt','vfcashtarget'],term:['terminal','terminals','terminaltarget'],conn:['connectivity','connectivitypoints','conn'],adsl:['adsl','adsltarget']}[k]||[]).forEach(x=>a.push(x)); return a.filter(Boolean); }
function parseTargets(rows){
  let hi=-1, cols=null;
  for(let i=0;i<Math.min(rows.length,15)&&hi<0;i++){ const r=rows[i]||[], m={}; let storeC=-1; r.forEach((c,j)=>{ const t=tgNorm(c); if(!t) return; if(storeC<0&&/^(store|storename|branch|name|الفرع|الفروع)$/.test(t)) storeC=j; KP.forEach(k=>{ if(m[k]==null&&tgAliases(k).some(a=>t===a||t===a+'target')) m[k]=j; }); });
    if(storeC>=0&&Object.keys(m).length>=2){ hi=i; cols={storeC,m}; } }
  if(hi<0) return {error:'Could not find the header row. Use the template: a "Store" column and one column per KPI (Low lines, High lines, VF Cash, Terminal, Connectivity, ADSL).'};
  const norm=st.stores.map(d=>({d,keys:[tgNorm(d.name),tgNorm(d.short)].filter(Boolean)})), out=[], unmatched=[], seen=new Set();
  for(let i=hi+1;i<rows.length;i++){ const r=rows[i]||[], nm=r[cols.storeC]; const t=tgNorm(nm); if(!t) continue; if(/^(total|area|grandtotal|الاجمالي)/.test(t)) continue;
    const hit=norm.find(x=>x.keys.includes(t))||norm.find(x=>x.keys.some(k=>k.length>=4&&(k.includes(t)||t.includes(k))));
    if(!hit){ unmatched.push(String(nm)); continue; } if(seen.has(hit.d.name)) continue; seen.add(hit.d.name);
    const vals={}; Object.keys(cols.m).forEach(k=>{ const v=tgNum(r[cols.m[k]]); if(v!=null&&v>=0) vals[k]=Math.round(v*100)/100; });
    out.push({name:hit.d.name,vals}); }
  const missing=st.stores.filter(d=>!seen.has(d.name)).map(d=>d.name), kpis=Object.keys(cols.m);
  if(!out.length) return {error:'No store names in the sheet matched the stores here.'+(unmatched.length?' Sheet names: '+unmatched.slice(0,6).join(', ')+'.':'')};
  return {rows:out,unmatched,missing,kpis,noKpi:KP.filter(k=>!kpis.includes(k))}; }
function tgTemplate(){ const cols=[{h:'Store',num:false,left:true,colored:false,vals:st.stores.map(d=>({txt:d.name}))}].concat(KP.map(k=>({h:KMAP[k].short+(KMAP[k].money?' (EGP)':''),num:true,pct:false,dec:0,colored:false,left:false,vals:st.stores.map(d=>{ const v=(st.targets[d.name]||{})[k]||0; return {txt:String(v),num:v,dec:0}; })})));
  return xpXlsx({title:'Store targets',sub:'',tables:[{cols,rows:st.stores.length,area:st.stores.map(()=>false),domCells:0}]}); }
function readTargets(f){ const rd=new FileReader(); rd.onload=async ev=>{ try{ await loadXlsx(); const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'}); let res=null;
      for(const nm of wb.SheetNames){ const rows=XLSX.utils.sheet_to_json(wb.Sheets[nm],{header:1,defval:null}); const r=parseTargets(rows); if(!r.error){ res=r; break; } res=res||r; }
      UI.tgUp=res.error?{name:f.name,error:res.error}:{name:f.name,res}; }catch(err){ UI.tgUp={name:f.name,error:String(err.message||err)}; } route(); }; rd.readAsArrayBuffer(f); }
function tgPreview(){ const u=UI.tgUp; if(!u) return ''; if(u.error) return `<p class="miss" style="margin:12px 0 0">${esc(u.name)}: ${esc(u.error)}</p>`;
  const r=u.res, cur=d=>st.targets[d]||{}; let changed=0;
  const rowsH=r.rows.map(x=>{ const diffs=r.kpis.filter(k=>x.vals[k]!=null&&(+cur(x.name)[k]||0)!==x.vals[k]); changed+=diffs.length?1:0;
    return `<tr><td class="name">${esc(x.name)}</td>${KP.map(k=>{ if(!r.kpis.includes(k)||x.vals[k]==null) return `<td class="num muted">${n(cur(x.name)[k]||0)}</td>`; const o=+cur(x.name)[k]||0, v=x.vals[k]; return v===o?`<td class="num">${n(v)}</td>`:`<td class="num"><b>${n(v)}</b><div class="muted sm">was ${n(o)}</div></td>`; }).join('')}</tr>`; });
  return `<div class="tg-prev"><p style="margin:14px 0 6px"><b>${esc(u.name)}</b> · ${n(r.rows.length)} of ${n(st.stores.length)} stores found · ${n(changed)} store${changed===1?'':'s'} would change</p>
   ${r.missing.length?`<p class="miss" style="margin:0 0 6px">Not in the sheet, left as they are: ${esc(r.missing.join(', '))}</p>`:''}${r.unmatched.length?`<p class="miss" style="margin:0 0 6px">Names in the sheet that match no store: ${esc(r.unmatched.join(', '))}</p>`:''}${r.noKpi.length?`<p class="note" style="margin:0 0 6px">No column in the sheet for: ${esc(r.noKpi.map(k=>KMAP[k].short).join(', '))} (kept as they are)</p>`:''}
   <div class="fitgrid">${tbl(['Store',...KP.map(k=>[KMAP[k].short+(KMAP[k].money?' (EGP)':''),'num'])],rowsH)}</div>
   <div class="formrow" style="margin-top:12px"><button type="button" class="btn" id="tg-apply">Apply these targets</button><button type="button" class="btn ghost" id="tg-cancel">Cancel</button></div></div>`; }
function viewSetup(){
  const s=S(), wsum=WK.reduce((a,x)=>a+(s.weights[x]||0),+s.fixedW||0);
  return `${head('Admin','Setup & targets','<div class="note">Names, boxes, month settings, weights and the store targets sheet</div>')}
  
  ${UI.flash?`<div class="info" role="status"><b>${esc(UI.flash)}</b></div>`:''}
  ${sec('Area name','Shown in the header, the dashboard and every screen',`<div class="formrow"><label class="field">Area name<input type="text" id="s-area" value="${esc(st.areaName)}" style="min-width:240px"></label></div>`)}
  ${sec('Stores','Rename a store and everything follows (targets, history, agents, prepaid). Add a new store, or remove one.',`
    ${tbl(['Store name','Short name','Manager',''],st.stores.map((d,i)=>`<tr><td class="name"><input type="text" data-sn="${i}|name" value="${esc(d.name)}" aria-label="Store name"></td><td><input type="text" data-sn="${i}|short" value="${esc(d.short)}" aria-label="Short name"></td><td><input type="text" data-sn="${i}|manager" value="${esc(d.manager||'')}" aria-label="Manager"></td><td class="num"><button type="button" class="btn danger" data-delstore="${esc(d.name)}">${UI.confirmDel===d.name?'Click again to remove':'Remove'}</button></td></tr>`))}
    <div class="formrow" style="margin-top:14px"><label class="field">New store name<input type="text" id="ns-name" placeholder="e.g. Maadi"></label><label class="field">Short name<input type="text" id="ns-short" placeholder="e.g. Maadi"></label><button type="button" class="btn primary" id="ns-add">Add store</button></div>
    <p class="note" style="margin:8px 0 0">A new store starts with zero targets and zero numbers. Fill its targets below, then upload the company report.</p>`)}
  ${sec('Extra boxes (KPIs)','Add a box like EPU. It becomes a column everywhere: targets, daily entry, uploads, KPI overview, heat-map, pace, plan and commission weight.',`
    ${st.boxes.length?tbl(['Box name','Unit','Counts as money (EGP)',['Weight %','num'],''],st.boxes.map((b,i)=>`<tr><td class="name"><input type="text" data-bn="${i}|name" value="${esc(b.name)}" aria-label="Box name"></td><td><input type="text" data-bn="${i}|unit" value="${esc(b.unit)}" aria-label="Unit"></td><td>${b.money?'Yes':'No'}</td><td class="num"><input type="number" min="0" max="100" data-w="${b.id}" value="${Math.round((s.weights[b.id]||0)*100)}"></td><td class="num"><button type="button" class="btn danger" data-delbox="${b.id}">Remove</button></td></tr>`)):'<p class="note" style="margin:0 0 10px">No extra boxes yet. Base boxes: Acquisition (Low, High, VF Cash), Terminal, Connectivity, ADSL.</p>'}
    <div class="formrow" style="margin-top:14px"><label class="field">Box name<input type="text" id="nb-name" placeholder="e.g. EPU"></label><label class="field">Unit<input type="text" id="nb-unit" placeholder="e.g. lines" style="width:120px"></label><label class="field">Weight %<input type="number" min="0" max="100" id="nb-w" value="0" style="width:90px"></label><label class="field" style="grid-template-columns:auto 1fr;align-items:center;gap:8px"><input type="checkbox" id="nb-money">Money (EGP)</label><button type="button" class="btn primary" id="nb-add">Add box</button></div>
    <p class="note" style="margin:8px 0 0">After adding: type each store's target in the table below, enter its daily sales in Enter data, and name the column "EPU MTD" / "EPU Target" in the company file so the upload picks it up. Weights across all boxes should add up to 100%.</p>`)}
  ${sec('Month','',`<div class="formrow"><label class="field">Month start date<input type="date" id="s-start" value="${s.monthStart}"></label><label class="field" style="grid-template-columns:auto 1fr;align-items:center;gap:8px"><input type="checkbox" id="s-fri" ${s.fridayHalf?'checked':''}>Count Fridays as half days</label><label class="field" style="min-width:260px">Extra half-day dates (YYYY-MM-DD, comma separated)<input type="text" id="s-hol" value="${esc(s.holidays.join(', '))}" placeholder="2026-11-26"></label></div><p class="note" style="margin:10px 0 0">${monthDays().length} calendar days · ${n(T.total)} effective days · ${n(T.left)} left</p>`)}
  ${sec('Close month','Use this once, on the last day of the month, after you have finished with its numbers',`<p class="note" style="margin:0 0 10px">It deletes everything for the closing month: all daily sales, the company store report, the company agents numbers, the saved history (ranks and trends), prepaid entries and notes. The month start moves to <b>${dl2(nextMonthStart())}</b>. Stores, agents, targets, weights and rules stay as they are, so you can start entering the new month's daily sales from day 1 and later upload the new targets and the company files. This cannot be undone.</p><button type="button" class="btn danger" id="s-close">${UI.confirmClose?'Click again to delete the month':'Close month and start '+dl2(nextMonthStart())}</button>`)}
  ${sec('Weights and rules','Acquisition weight applies to Low + High + VF Cash together',`<div class="formrow">${WK.map(x=>`<label class="field">${esc(KMAP[x].short)} weight %<input type="number" min="0" max="100" step="1" data-w="${x}" value="${Math.round((s.weights[x]||0)*100)}"></label>`).join('')}<label class="field">Fixed part % (EPU, counted in full)<input type="number" min="0" max="100" step="1" data-r="fixedW" value="${Math.round((s.fixedW||0)*100)}"></label><label class="field">Total<input type="text" readonly value="${Math.round(wsum*100)}%" style="width:80px"></label></div>
    ${Math.abs(wsum-1)>.001?'<p class="miss" style="margin:8px 0 0">Weights should add up to 100%.</p>':''}
    <div class="formrow" style="margin-top:12px"><label class="field">Qualify at % (below pays 0)<input type="number" min="0" max="100" data-r="qual" value="${Math.round(s.qual*100)}"></label><label class="field">Low goal %<input type="number" min="0" data-r="lowGoal" value="${Math.round(s.lowGoal*100)}"></label><label class="field">High % that opens Acquisition above ${Math.round(s.acqCap*100)}%<input type="number" min="0" data-r="acqLift" value="${Math.round(s.acqLift*100)}"></label><label class="field">High goal % (alerts only)<input type="number" min="0" data-r="highGoal" value="${Math.round(s.highGoal*100)}"></label><label class="field">Prepaid cap % of GAs<input type="number" min="0" max="100" data-r="prepCap" value="${Math.round(s.prepCap*100)}"></label></div>
    <p class="note" style="margin:10px 0 0">Commission tiers: ${S().tiers.map(t=>`up to ${pc(t.upTo)} +${Math.round(t.bonus*100)}%`).join(' · ')} · up to ${pc(S().flatUpTo)} flat ${pc(S().flatVal)} · above that the raw overall. See <a href="#next" style="color:var(--accent)">Next commission tier</a>.</p>`)}
  ${sec('Store targets','Upload the targets sheet each month',`<div class="formrow"><label class="field">Targets sheet (Excel or CSV)<input type="file" id="tg-file" accept=".xlsx,.xls,.xlsm,.xlsb,.csv"></label><button type="button" class="btn ghost" id="tg-tpl" style="align-self:end">Download template</button></div>
    <p class="note" style="margin:8px 0 0">One row per store and one column per KPI (${KP.map(k=>esc(KMAP[k].short)).join(', ')}). The template already holds today's targets, so you can edit it and upload it back. You will see what changes before anything is saved.</p>${tgPreview()}
    <div class="fitgrid" style="margin-top:14px">${tbl(['Store',...KP.map(k=>[KMAP[k].short+(KMAP[k].money?' (EGP)':''),'num']),['Total acquisition','num']],st.stores.map(d=>{ const t=st.targets[d.name]||{}; return `<tr><td class="name">${esc(d.name)}</td>${KP.map(k=>UI.tgEdit?`<td class="num"><input type="text" inputmode="numeric" data-th autocomplete="off" data-t="${esc(d.name)}|${k}" value="${thou(t[k]||0)}" aria-label="${esc(d.short)} ${esc(KMAP[k].short)} target"></td>`:`<td class="num">${n(t[k]||0)}</td>`).join('')}<td class="num"><b>${n((t.low||0)+(t.high||0)+(t.vf||0))}</b></td></tr>`}))}</div>
    <p style="margin:10px 0 0"><button type="button" class="btn ghost sm" id="tg-edit">${UI.tgEdit?'Done editing':'Edit a value by hand'}</button></p>`)}`;
}

/* =============== Employee view =============== */
function computeMine(key,cap){ /* cap=true: after the Flex 52 cap; default: the company file's numbers + own sales */
  const base=st.agentBase.find(x=>agentKey(x)===key); if(!base) return null;
  const my=st.mine[key]||{}, dates=Object.keys(my).filter(d=>d>st.agentBaseDate).sort();
  const upto=dates.length?dates[dates.length-1]:st.agentBaseDate, T=timing(upto);
  const m={}, add={}; KP.forEach(x=>{ m[x]=(base.m[x]||0); add[x]=0; }); if(cap&&st.flexCap) capLow(m,st.flexCap.agents[key]);
  dates.forEach(d=>KP.forEach(x=>{ const v=+my[d][x]||0; add[x]+=v; m[x]+=v; }));
  const k={}; KP.forEach(x=>k[x]=mk(base.t[x]||0,m[x],T)); k.acq=mk(acqTg(base.t),m.low+m.high+m.vf,T); applyCap(k);
  const o={key,n:base.n,s:base.s,k,T,dates,add,upto}; o.overall=overallOf(k); o.comm=commission(o.overall); o.addAcq=add.low+add.high+add.vf; return o;
}
function viewMe(){
  const AG=computeAgents(); const stOpts=st.stores.filter(s=>AG.list.some(a=>a.s===s.name));
  if(!UI.meStore||!stOpts.some(s=>s.name===UI.meStore)) UI.meStore=stOpts[0]?stOpts[0].name:'';
  const list=AG.list.filter(a=>a.s===UI.meStore).sort((a,b)=>a.n.localeCompare(b.n));
  if(!UI.meAgent||!list.some(a=>a.key===UI.meAgent)) UI.meAgent=list[0]?list[0].key:'';
  const off=AG.list.find(a=>a.key===UI.meAgent), me=off?computeMine(off.key):null;
  const picker=`<div class="sec"><div class="eyebrow">Choose who you are</div><div class="formrow" style="margin-top:8px"><label class="field">Store${sel('me-store',stOpts.map(s=>[s.name,s.name]),UI.meStore,'Store')}</label><label class="field">I am${sel('me-agent',list.map(a=>[a.key,a.n]),UI.meAgent,'Employee')}</label></div><p class="note" style="margin:8px 0 0">Sales you add here are saved only on this phone or browser and nobody else sees them. They never change the company numbers or the manager screens.</p></div>`;
  if(!me) return `<div class="head"><div><div class="eyebrow">Employee</div><h1>My sales</h1></div><a class="btn" href="#area">Manager view</a></div>${picker}`;
  const meC=st.flexCap?computeMine(me.key,true):null, exC=st.flexCap?flexEx(st.flexCap.agents[me.key]):0, capTile=meC?tile('My final commission after the Flex 52 cap',pc(meC.comm,1),exC?`overall ${pc(meC.overall,1)} · ${n(exC)} Flex 52 lines not counted`:`overall ${pc(meC.overall,1)} · no Flex 52 lines above the cap`,exC&&meC.comm<me.comm-1e-9?'warn':''):'';
  const nt=nextTier(me,me.T), bs=byName(me.s);
  const date=UI.meDate&&UI.meDate>st.agentBaseDate?UI.meDate:(()=>{ const d=addDays(me.upto,1); const days=monthDays(); return d>days[days.length-1]?days[days.length-1]:d; })();
  const days=monthDays(), lastD=days[days.length-1];
  const ex=(st.mine[me.key]||{})[date]||{};
  return `<div class="head"><div><div class="eyebrow">${esc(bs?bs.short:me.s)} · my numbers</div><h1>${esc(me.n)}</h1></div><a class="btn" href="#area">Manager view</a></div>
  ${picker}
  ${UI.flash?`<div class="info" role="status"><b>${esc(UI.flash)}</b></div>`:''}
  <div class="tiles"${capTile?' style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))"':''}>
    ${tile('My final commission',pc(me.comm,1),`${tierInfo(me.overall).l} · overall ${pc(me.overall,1)}`,'hero')}
    ${tile('Acquisition',`${n(me.k.acq.m)} / ${n(me.k.acq.t)}`,`${pc(me.k.acq.pct,1)} MTD · ${pc(me.k.acq.proj,1)} projected`,'',bar(me.k.acq.pct,me.T.progress))}
    ${tile('I need per day',n(whole(me.k.acq.daily)),`acquisition lines for ${n(me.T.left)} days`)}
    ${tile('Company file says',pc(off.comm,1),`overall ${pc(off.overall,1)} · as of ${dl(AG.upto)}`)}
    ${capTile}
  </div>
  ${jumpBar([['today','Today'],['commission','Commission'],['pace','Pace'],['products','Priorities'],['compare','Compare'],['tools','Simulator'],['details','Details']])}
  ${grp('today','Today','What to sell now, and where to add it',todayCard(me,date,ex)+'<div id="me-add"></div>'+sec('Add my sales for a day','Only you see these. The manager and area screens keep showing the company file.',`<div class="formrow" style="margin-bottom:12px"><label class="field">Date<input type="date" id="me-date" value="${date}" min="${addDays(st.agentBaseDate,1)}" max="${lastD}"></label></div>
    <div class="addgrid">${KP.map(k=>`<label class="field">${esc(KMAP[k].short)}${KMAP[k].money?' (EGP)':''}<input type="text" inputmode="numeric" data-th autocomplete="off" id="me-${k}" value="${ex[k]!=null?thou(ex[k]):''}" placeholder="0"></label>`).join('')}</div>
    <div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" id="me-save">Save my day</button>${(st.mine[me.key]||{})[date]?'<button type="button" class="btn danger" id="me-del">Delete this day</button>':''}</div>`))}
  ${grp('commission','My commission','Where I stand and what moves it',planCard(me,me.T)+ladderCard(me))}
  ${grp('pace','Pace and forecast','Am I fast enough, and where will I finish',paceCard(me)+rangeCard(me)+weekCard(me))}
  ${grp('products','Priorities','What to focus on',prioCard(me))}
  ${grp('compare','How I compare','My rank and my store',rankCard(me,off,AG)+vsCard(me,AG,off))}
  ${grp('tools','Simulator','Try numbers before I sell',sec('My simulator','Type a what-if projection % for any KPI and see my final commission move. Only for me.',simBody(me,'emp:'+me.key)))}
  ${grp('details','Details','My numbers and the days I saved',sec('My numbers','Company file plus what I added',tbl(['KPI',['Target','num'],['Company MTD','num'],['I added','num'],['My total','num'],'My %',['Share of my lines','num'],['Projection','num'],['Daily req.','num']],
    KPIS.map(kd=>{ const x=me.k[kd.k]; if(!x.t) return ''; const base=off.k[kd.k], add=kd.k==='acq'?me.addAcq:me.add[kd.k]; const mix=['low','high','vf'].filter(z=>me.k[z]&&me.k[z].t>0), mixT=mix.reduce((t,z)=>t+me.k[z].m,0), share=mix.includes(kd.k)&&mixT?pc(x.m/mixT):dash;
      return `<tr><td class="name">${kd.label}</td><td class="num">${val(kd,x.t)}</td><td class="num">${val(kd,base.m)}</td><td class="num ${add?'plus':''}">${add?'+'+val(kd,add):dash}</td><td class="num"><b>${val(kd,x.m)}</b></td><td>${bar(x.pct,me.T.progress)}</td><td class="num">${share}</td><td class="num">${chip(x.proj,pc(x.proj,1))}</td><td class="num">${per(kd,x.daily)}</td></tr>`}))) +(me.dates.length?sec('My saved days','',tbl(['Date',['Acquisition','num'],...KP.filter(k=>!['low','high','vf'].includes(k)).map(k=>[KMAP[k].short,'num']),''],me.dates.map(d=>{ const x=st.mine[me.key][d]; return `<tr><td class="name">${dl(d)} · ${dow(d)}</td><td class="num"><b>${n((+x.low||0)+(+x.high||0)+(+x.vf||0))}</b></td>${KP.filter(k=>!['low','high','vf'].includes(k)).map(k=>`<td class="num">${KMAP[k].money?egp(+x[k]||0):n(+x[k]||0)}</td>`).join('')}<td class="num"><button type="button" class="btn" data-medate="${d}">Edit</button></td></tr>`}))):''))}`;
}

/* =============== Store manager view =============== */
function computeMineStore(name,cap){ /* cap=true: after the Flex 52 cap; default: the company report as uploaded + own sales */
  const off=computeStores(lastDate(),!cap).stores.find(s=>s.name===name); if(!off) return null;
  const my=(st.mineStore||{})[name]||{}, dates=Object.keys(my).filter(d=>d>st.baseDate&&!st.daily[d]).sort();
  const last=lastDate(), upto=dates.length&&dates[dates.length-1]>last?dates[dates.length-1]:last, T=timing(upto);
  const m=mtdStore(name,last,!cap), add={}; KP.forEach(k=>add[k]=0);
  dates.forEach(d=>KP.forEach(k=>{ const v=+my[d][k]||0; add[k]+=v; m[k]=(m[k]||0)+v; }));
  const t=st.targets[name], k={}; KP.forEach(x=>k[x]=mk(t[x]||0,m[x]||0,T)); k.acq=mk((t.low||0)+(t.high||0)+(t.vf||0),(m.low||0)+(m.high||0)+(m.vf||0),T); applyCap(k);
  const o={name,k,T,dates,add,upto,off}; o.overall=overallOf(k); o.comm=commission(o.overall); o.addAcq=add.low+add.high+add.vf; return o; }
function viewMyStore(){
  if(!UI.msStore||!byName(UI.msStore)) UI.msStore=st.stores[0].name;
  const picker=`<div class="sec"><div class="eyebrow">Choose your store</div><div class="formrow" style="margin-top:8px"><label class="field">I am the manager of${sel('ms-store',storeOpts(),UI.msStore,'Store')}</label></div><p class="note" style="margin:8px 0 0">Sales added here are saved only on this phone or browser and nobody else sees them. The dashboard, store cards and area numbers keep showing the company report plus the sales the admin enters.</p></div>`;
  const me=computeMineStore(UI.msStore), off=me.off, nt=nextTier(me,me.T);
  const meC=st.flexCap?computeMineStore(UI.msStore,true):null, exC=st.flexCap?flexEx(st.flexCap.stores[me.name]):0, capTile=meC?tile('My final commission after the Flex 52 cap',pc(meC.comm,1),exC?`overall ${pc(meC.overall,1)} · ${n(exC)} Flex 52 lines not counted`:`overall ${pc(meC.overall,1)} · no Flex 52 lines above the cap`,exC&&meC.comm<me.comm-1e-9?'warn':''):'';
  const days=monthDays(), lastD=days[days.length-1];
  const date=UI.msDate&&UI.msDate>st.baseDate?UI.msDate:(()=>{ const d=addDays(me.upto,1); return d>lastD?lastD:d; })();
  const ex=((st.mineStore[me.name]||{})[date])||{};
  return `<div class="head"><div><div class="eyebrow">Store manager · my numbers</div><h1>${esc(me.name)}</h1></div><a class="btn" href="#area">Manager view</a></div>
  ${picker}
  ${UI.flash?`<div class="info" role="status"><b>${esc(UI.flash)}</b></div>`:''}
  <div class="tiles"${capTile?' style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))"':''}>
    ${tile('My final commission',pc(me.comm,1),`${tierInfo(me.overall).l} · overall ${pc(me.overall,1)}`,'hero')}
    ${tile('Acquisition',`${n(me.k.acq.m)} / ${n(me.k.acq.t)}`,`${pc(me.k.acq.pct,1)} MTD · ${pc(me.k.acq.proj,1)} projected`,'',bar(me.k.acq.pct,me.T.progress))}
    ${tile('I need per day',n(whole(me.k.acq.daily)),`acquisition lines for ${n(me.T.left)} days`)}
    ${tile('Company report says',pc(off.comm,1),`overall ${pc(off.overall,1)} · as of ${dl(lastDate())}`)}
    ${capTile}
  </div>
  ${sec('Add my store sales for a day','Only I see these.',`<div class="formrow" style="margin-bottom:12px"><label class="field">Date<input type="date" id="ms-date" value="${date}" min="${addDays(st.baseDate,1)}" max="${lastD}"></label></div>
    <div class="addgrid">${KP.map(k=>`<label class="field">${esc(KMAP[k].short)}${KMAP[k].money?' (EGP)':''}<input type="text" inputmode="numeric" data-th autocomplete="off" id="ms-${k}" value="${ex[k]!=null?thou(ex[k]):''}" placeholder="0"></label>`).join('')}</div>
    <div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" id="ms-save">Save my day</button>${(st.mineStore[me.name]||{})[date]?'<button type="button" class="btn danger" id="ms-del">Delete this day</button>':''}</div>
    <p class="note" style="margin:8px 0 0">If the admin later saves the same date in Enter data, the official numbers take over for that day.</p>`)}
  ${sec('My numbers','Official numbers plus what I added',tbl(['KPI',['Target','num'],['Official MTD','num'],['I added','num'],['My total','num'],'My %',['Projection','num'],['Daily req.','num']],
    KPIS.map(kd=>{ const x=me.k[kd.k]; if(!x.t) return ''; const base=off.k[kd.k], add=kd.k==='acq'?me.addAcq:me.add[kd.k];
      return `<tr><td class="name">${kd.label}</td><td class="num">${val(kd,x.t)}</td><td class="num">${val(kd,base.m)}</td><td class="num ${add?'plus':''}">${add?'+'+val(kd,add):dash}</td><td class="num"><b>${val(kd,x.m)}</b></td><td>${bar(x.pct,me.T.progress)}</td><td class="num">${chip(x.proj,pc(x.proj,1))}</td><td class="num">${per(kd,x.daily)}</td></tr>`}))) }
  ${sec('Next commission jump',esc(nt.label||'Top tier'),`<p style="margin:0">${esc(nt.text)}</p>`)}
  ${storeFinishSec(me,'I would')}
  ${storeWatchSec(me.name,computeAgents())}
  ${sec('My simulator','Type a what-if projection % for any KPI and see my store final commission move. Only for me.',simBody(me,'ms:'+me.name))}
  ${me.dates.length?sec('My saved days','',tbl(['Date',['Acquisition','num'],...KP.filter(k=>!['low','high','vf'].includes(k)).map(k=>[KMAP[k].short,'num']),''],me.dates.map(d=>{ const x=st.mineStore[me.name][d]; const fk=KP.filter(k=>!['low','high','vf'].includes(k)); return `<tr><td class="name">${dl(d)} · ${dow(d)}</td><td class="num"><b>${n((+x.low||0)+(+x.high||0)+(+x.vf||0))}</b></td>${fk.map(k=>`<td class="num">${KMAP[k].money?egp(+x[k]||0):n(+x[k]||0)}</td>`).join('')}<td class="num"><button type="button" class="btn" data-msdate="${d}">Edit</button></td></tr>`}))):''}`;
}

/* =============== router and bindings =============== */

/* =============== Insights: store and agent analytics =============== */
const phi=z=>{ const t=1/(1+.2316419*Math.abs(z)), d=.3989423*Math.exp(-z*z/2), p=d*t*(.3193815+t*(-.3565638+t*(1.781478+t*(-1.821256+t*1.330274)))); return z>0?1-p:p; };
const WDN=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], WDO=[6,0,1,2,3,4,5];
function storeDays(name){ return entryDates().filter(d=>st.daily[d]&&st.daily[d][name]).map(d=>{ const x=st.daily[d][name]; return {d,v:(+x.low||0)+(+x.high||0)+(+x.vf||0)}; }); }
/* Can the store make 100% of acquisition? Run-rate against what is needed, with a likely range and a chance. */
function chanceOf(s){
  const a=s.k.acq; if(!a.t) return null; const left=T.left, run=a.run||0, need=a.rem, vals=storeDays(s.name).map(x=>x.v), best=vals.length?Math.max(...vals,run):run;
  const sd=vals.length>=4?Math.sqrt(vals.reduce((t,v)=>t+Math.pow(v-vals.reduce((p,q)=>p+q,0)/vals.length,2),0)/(vals.length-1)):run*.35;
  const mu=run*left, sg=sd*Math.sqrt(left), mid=(a.m+mu)/a.t;
  const p=need<=0?1:!left?0:sg>0?1-phi((need-mu)/sg):(mu>=need?1:0);
  return {need:a.daily, run, best, ratio:run>0?a.daily/run:(need>0?9:0), reached:need<=0, lo:(a.m+Math.max(0,mu-1.2816*sg))/a.t, hi:(a.m+mu+1.2816*sg)/a.t, mid, p, real:vals.length>=4}; }
const verdictOf=c=>c.reached?{t:'good',l:'Reached'}:c.ratio<=1?{t:'good',l:'Comfortable'}:c.ratio<=1.3?{t:'warn',l:'Stretch'}:{t:'bad',l:'Out of reach'};
function dependency(AG){ return ST.map(s=>{ const L=AG.list.filter(a=>a.s===s.name).sort((x,y)=>y.k.acq.m-x.k.acq.m), tot=L.reduce((t,a)=>t+a.k.acq.m,0), t3=L.slice(0,3).reduce((t,a)=>t+a.k.acq.m,0);
  return {s,cnt:L.length,tot,top:L[0],topSh:tot&&L[0]?L[0].k.acq.m/tot:0,t3:tot?t3/tot:0}; }); }
/* Acquisitions added on each day, from every source we have: day-to-day change in the saved company numbers (stores, else agents), and the sales days you added (exact, win on the same date) */
function dayTotals(){ const m={}, DAY=86400000;
  const src={}, add=(ser,over)=>{ for(let i=1;i<ser.length;i++){ const a=ser[i-1], b=ser[i], v=b.v-a.v; if(D(b.d)-D(a.d)===DAY&&v>=0&&(over||!(b.d in m))){ m[b.d]=v; src[b.d]='co'; } } };
  add(HIST.filter(h=>h.s&&h.s.a).map(h=>({d:h.d,v:Object.values(h.s.a).reduce((t,x)=>t+(+x[2]||0),0)})),false);
  add(HIST.filter(h=>SSn(h)).map(h=>({d:h.d,v:Object.values(h.s.s).reduce((t,x)=>t+(+x.a||0),0)})),true);
  entryDates().forEach(d=>{ m[d]=ST.reduce((t,s)=>{ const x=(st.daily[d]||{})[s.name]; return t+(x?(+x.low||0)+(+x.high||0)+(+x.vf||0):0); },0); src[d]='me'; });
  return Object.keys(m).sort().map(d=>({d,v:m[d],src:src[d]})); }
function weekdayStats(rows){ const by={}; rows.forEach(r=>{ const w=D(r.d).getUTCDay(); (by[w]=by[w]||[]).push(r.v); }); return WDO.map(w=>({w,n:(by[w]||[]).length,avg:(by[w]||[]).length?by[w].reduce((t,v)=>t+v,0)/by[w].length:null})); }
function prevSnap(AG){ let p=null; HIST.forEach(h=>{ if(h.d<AG.upto&&h.s&&h.s.a) p=h; }); return p; }
function idleAgents(AG){ const p=prevSnap(AG); if(!p||!AG.T.left) return {p:null,list:[]};
  return {p,list:AG.list.filter(a=>a.k.acq.t>0&&p.s.a[a.key]&&a.k.acq.m-p.s.a[a.key][2]<=0).sort((x,y)=>x.overall-y.overall)}; }
/* One reason and one thing to do for an agent */
function coachNote(a,AG){ const T_=AG.T; if(!T_.left) return null; const w=S().weights, idle=idleAgents(AG).list.some(x=>x.key===a.key), nt=nextTier(a,T_), lift=highToLift(a);
  if(idle) return {why:'No sales since the last company file',do:'Call the agent today and agree on a number for tomorrow.'};
  if(a.k.adsl.t>0&&a.k.adsl.m<=0) return {why:'No ADSL sold yet',do:`Sell the first ADSL. ADSL is worth up to ${((w.adsl||0)*100).toFixed(0)}% of overall.`};
  if(lift) return {why:'High lines are holding acquisition back',do:`Sell ${n(lift.total)} more High lines (${n(lift.perDay)} a day) to lift the acquisition cap.`};
  if(!nt.top&&nt.best) return {why:'Closest commission step: '+nt.label,do:nt.need?nt.need.txt+'.':nt.text};
  return {why:nt.top?'In the top commission tier':'On the way',do:nt.top?'Keep the daily numbers steady until month-end.':'Keep the current pace.'}; }


/* ===== Insights helpers ===== */
const median=a=>{ if(!a.length) return 0; const b=[...a].sort((x,y)=>x-y), m=b.length>>1; return b.length%2?b[m]:(b[m-1]+b[m])/2; };
const capLoss=o=>{ const k=o.k.acq; if(!k.capped||!k.t) return 0; return Math.max(0,(S().weights.acq||0)*(rawAcq(o)-k.proj)*100); };
const diffCell=(v,d=1,u='%',zero)=>`<td class="num ${v>=0.5?'plus':v<=-0.5?'minus':''}">${Math.abs(v)<0.5?(zero||dash):(v>0?'+':'−')+Math.round(Math.abs(v))+u}</td>`;
function cmpPick(id,opts,cur,label){ return `<label class="ctrl"><span class="muted">${label}</span><select data-cmp="${id}" aria-label="${label}">${opts.map(([k,l])=>`<option value="${esc(k)}" ${k===cur?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`; }
function cmpTbl(X,Y,rkX,rkY,nx,ny){
  const row=(l,a,b,diffV,fmt)=>`<tr><td class="name">${l}</td>${a}${b}${diffV==null?'<td class="num">'+dash+'</td>':diffCell(diffV)}</tr>`;
  const rows=[row('Rank',`<td class="num">${rkX}</td>`,`<td class="num">${rkY}</td>`,null),
    row('Final commission',`<td class="num heat ${tone(X.comm)}">${pc(X.comm,1)}</td>`,`<td class="num heat ${tone(Y.comm)}">${pc(Y.comm,1)}</td>`,(X.comm-Y.comm)*100),
    row('Overall',`<td class="num heat ${tone(X.overall)}">${pc(X.overall,1)}</td>`,`<td class="num heat ${tone(Y.overall)}">${pc(Y.overall,1)}</td>`,(X.overall-Y.overall)*100)];
  KPIS.forEach(kd=>{ const a=X.k[kd.k], b=Y.k[kd.k]; if(!a.t&&!b.t) return; rows.push(row(esc(kd.label),a.t?heat(a.proj):`<td class="num">${dash}</td>`,b.t?heat(b.proj):`<td class="num">${dash}</td>`,a.t&&b.t?(a.proj-b.proj)*100:null)); });
  rows.push(row('Acquisition per day (month so far)',`<td class="num">${n(X.k.acq.run)}</td>`,`<td class="num">${n(Y.k.acq.run)}</td>`,null));
  return tbl(['Measure',[esc(nx),'num'],[esc(ny),'num'],['Difference (A − B)','num']],rows,{center:true,flat:true}); }
function viewInsights(){
  const tab=UI.insTab||'stores', AG=computeAgents();
  const tabs=seg([['stores','Stores'],['quality','Sales quality'],['agents','Agents']],tab,'data-ins');
  if(tab==='stores'){
    const rows=ST.map(s=>({s,c:chanceOf(s)})).filter(r=>r.c), dep=dependency(AG);
    const tiles=`<div class="tiles">${tile('Likely to reach 100% acquisition',rows.filter(r=>r.c.p>=.5).length+' of '+rows.length,'stores with a 50%+ chance at their current speed','hero')}${tile('Out of reach at this speed',rows.filter(r=>!r.c.reached&&r.c.ratio>1.3).length,'need more than 1.3× their daily speed')}${tile('Most dependent on a few agents',dep.filter(d=>d.cnt>3).sort((x,y)=>y.t3-x.t3)[0]?.s.short||'–',dep.filter(d=>d.cnt>3).length?pc(dep.filter(d=>d.cnt>3).sort((x,y)=>y.t3-x.t3)[0].t3)+' of its acquisitions come from 3 agents':'')}</div>`;
    return `${head(`As of ${dl2(T.asOf)} · ${n(T.left)} days left`,'Insights','<div class="note">What the numbers say beyond the tables</div>')}${tabs}${tiles}
    ${sec('Can each store make it?','Acquisition to 100% of target. Needed per day against the store speed (month so far), the likely month-end range, and the chance of reaching 100%'+(rows.some(r=>!r.c.real)?' · estimates use a typical day-to-day swing until 4 saved days exist':''),
      tbl(['Store',['Needed/day','num'],['Speed/day','num'],['Best day','num'],['Needed ÷ speed','num'],['Verdict','num'],['Likely end','num'],['Chance','num']],
      rows.map(({s,c})=>`<tr><td class="name">${esc(s.short)}${dbtn('store',s.name)}</td><td class="num">${n(whole(c.need))}</td><td class="num">${n(c.run)}</td><td class="num">${n(c.best)}</td><td class="num">${c.reached?dash:c.ratio.toFixed(0)+'×'}</td><td class="num"><span class="chip ${verdictOf(c).t}">${verdictOf(c).l}</span></td><td class="num">${(c.lo*100).toFixed(0)}–${pc(c.hi)}</td><td class="num"><b>${pc(c.p)}</b></td></tr>`),{center:true}))}
    ${raceSec()}
    ${driftSec()}
    ${sec('Team depth and concentration','Typical agent = the middle seller of the store (half of the agents sold more than this). Lagging agents = those who sold less than half of that number',tbl(['Store',['Agents','num'],['Top agent','num'],['Top agent share','num'],['Top 3 share','num'],['Typical agent','num'],['Lagging agents','num']],dep.map(d=>{ const SA=AG.list.filter(a=>a.s===d.s.name), L=SA.map(a=>a.k.acq.m), md=median(L), lag=SA.filter(a=>a.k.acq.m<md*.5).sort((x,y)=>x.k.acq.m-y.k.acq.m), low=lag.length; return `<tr><td class="name">${esc(d.s.short)}</td><td class="num">${d.cnt}</td><td class="num">${d.top?esc(firstName(d.top.n)):dash}</td><td class="num">${d.tot?pc(d.topSh):dash}</td><td class="num">${d.cnt>3&&d.tot?(d.t3>=.65?`<span class="chip warn">${pc(d.t3)}</span>`:pc(d.t3)):dash}</td><td class="num">${n(md)}</td><td class="num">${low?lag.slice(0,3).map(a=>`<span class="chip ${low>=3?'bad':'warn'}">${esc(a.n.split(' ').slice(0,2).join(' '))} · ${n(a.k.acq.m)}</span>`).join(' ')+(low>3?` <span class="muted">+${low-3}</span>`:''):'<span class="muted">None</span>'}</td></tr>`; }),{center:true,k:[1,3,5]}))}

    ${cmpSec('stores')}`; }
  if(tab==='quality') return qualityView(tabs);
  /* agents */
  const idle=idleAgents(AG), p=idle.p, red=AG.list.filter(a=>a.overall<BAND), mv=AG.list.map(a=>({a,m:moveOf(a)})).filter(x=>x.m&&x.m.rank!==0);
  const up=[...mv].sort((x,y)=>y.m.rank-x.m.rank).filter(x=>x.m.rank>0).slice(0,5), down=[...mv].sort((x,y)=>x.m.rank-y.m.rank).filter(x=>x.m.rank<0).slice(0,5);
  const dist=st.stores.map(s=>{ const L=AG.list.filter(a=>a.s===s.name); return {s,tot:L.length,g:L.filter(a=>a.overall>=1).length,y:L.filter(a=>a.overall<1&&a.overall>=BAND).length,r:L.filter(a=>a.overall<BAND).length}; }).filter(d=>d.tot);
  const mvTbl=(arr,sign)=>arr.length?tbl(['Agent','Store',['Places','num'],['Overall','num']],arr.map(x=>`<tr><td class="name">${esc(x.a.n)}${dbtn('agent',x.a.key)}</td><td>${esc(byName(x.a.s)?byName(x.a.s).short:x.a.s)}</td><td class="num ${sign>0?'plus':'minus'}">${sign>0?'+':'−'}${Math.abs(x.m.rank)}</td>${heat(x.a.overall)}</tr>`),{center:true}):'<p class="note" style="margin:0">Nobody here.</p>';
  return `${head(`Individual agents · ${hasAgFile()?'company file of '+dl2(AG.upto):'no company agents file for this month yet'}`,'Insights','<div class="note">What the numbers say beyond the tables</div>')}${tabs}
  <div class="tiles">${tile('No sales since the last file',p?idle.list.length:'–',p?`of ${AG.list.length} agents · compared with ${dl(p.d)}`:'shows after two company files','hero')}${tile('Below 90% overall',red.length,`of ${AG.list.length} agents`)}${tile('Biggest climber',up[0]?esc(firstName(up[0].a.n)):'–',up[0]?`+${up[0].m.rank} places`:'')}${tile('Biggest drop',down[0]?esc(firstName(down[0].a.n)):'–',down[0]?`−${Math.abs(down[0].m.rank)} places`:'')}</div>
  ${sec('Agents with no sales since the last file',p?`Acquisition did not move between ${dl(p.d)} and ${dl(AG.upto)}. Lowest overall first`:'Needs two saved company files',p?(idle.list.length?tbl(['Agent','Store',['Acquisition MTD','num'],['Overall','num'],['Final commission','num']],idle.list.slice(0,UI.idleLimit||15).map(a=>`<tr><td class="name">${esc(a.n)}${dbtn('agent',a.key)}</td><td>${esc(byName(a.s)?byName(a.s).short:a.s)}</td><td class="num">${n(a.k.acq.m)}</td>${heat(a.overall)}<td class="num">${commCell(a.comm,a.overall)}</td></tr>`),{center:true})+(idle.list.length>(UI.idleLimit||15)?`<div class="ctrl" style="margin-top:10px;justify-content:center"><button type="button" class="btn" id="idle-more">Show all ${idle.list.length}</button></div>`:''):'<p class="note" style="margin:0">Every agent sold something.</p>'):'')}
  <div class="two">${sec('Climbers','Moved up the area ranking since the previous file',mvTbl(up,1))}${sec('Drops','Moved down the area ranking since the previous file',mvTbl(down,-1))}</div>
  ${sec('Where the agents are in each store','Green 100%+ · yellow 90% to 99.9% · red below 90% (overall)',tbl(['Store',['Agents','num'],'Split',['Green','num'],['Yellow','num'],['Red','num']],dist.map(d=>`<tr><td class="name">${esc(d.s.short)}</td><td class="num">${d.tot}</td><td><div class="stack" role="img" aria-label="${d.g} green, ${d.y} yellow, ${d.r} red"><i class="g" style="width:${d.g/d.tot*100}%"></i><i class="y" style="width:${d.y/d.tot*100}%"></i><i class="r" style="width:${d.r/d.tot*100}%"></i></div></td><td class="num">${d.g}</td><td class="num">${d.y}</td><td class="num">${d.r}</td></tr>`),{center:true,k:[3,4,5]}))}
  ${cmpSec('agents',AG)}`; }


/* Insights: race for the top 3 */
function raceSec(){
  const rk=sortedByRank(); if(rk.length<2) return '';
  let close=null;
  const rows=rk.map((s,i)=>{ const up=rk[i-1], dn=rk[i+1]; let pass=up?dash:'<span class="chip good">Leading</span>';
    if(up&&T.left){ const u=minUnitsToReach(s,up.overall+0.0005);
      if(u==null) pass='<span class="muted">Acquisition alone is not enough</span>';
      else { pass=two(`<b>+${n(u)} lines</b>`,`${n(whole(u/T.left))} a day`); if(u>0&&(!close||u<close.u)) close={u,s,up}; } }
    const gap=(v,sign,o)=>{ if(!o) return dash; const r=Math.round(Math.abs(v)+1e-9); return r===0?two('<b>Tied</b>','with '+esc(o.short)):two(`<b class="${sign>0?'plus':'minus'}">${sign>0?'+':'−'}${r}%</b>`,(sign>0?'ahead of ':'behind ')+esc(o.short)); };
    return `<tr><td>${s.rank}</td><td class="name">${stBadge(s)}${esc(s.short)}${dbtn('store',s.name)}</td>${heat(s.comm)}<td class="num">${gap(up?(up.comm-s.comm)*100:0,-1,up)}</td><td class="num">${pass}</td><td class="num">${gap(dn?(s.comm-dn.comm)*100:0,1,dn)}</td></tr>`; });
  return sec('Race for the top 3','Ranked by final commission. For each store: how far it is from the one above, the extra acquisition lines that overtake it (if the store above stays as it is), and its lead over the one below',
    (close?take(`Closest overtake: <b>${esc(close.s.short)}</b> passes <b>${esc(close.up.short)}</b> with <b>${n(close.u)} more lines</b>`):'')+
    vx(tbl(['#','Store',['Final commission','num'],['Behind the one above','num'],['To overtake it','num'],['Lead over the one below','num']],rows,{center:true,k:[2,3,4]}))); }
/* Insights: projection drift */
const histLab=k=>({acq:'Acq',low:'Low',high:'High',vf:'VF',term:'Term',conn:'Conn',adsl:'ADSL'})[k]||esc(KMAP[k].short);
function storeHistSec(s){
  const r=storeSeries(s.name), ttl='Store history';
  if(r.length<2) return sec(ttl,'One saved line per company report or day of sales',`<p class="note" style="margin:0">Shows from the second saved day. Every report you upload and every day of sales you add is saved here.</p>`);
  const rows=r.slice(-31).map((x,i,a)=>({x,pv:i?a[i-1]:(r.length>a.length?r[r.length-a.length-1]:null)})).reverse();
  const ov=r.map(x=>x.o/1000), best=Math.min(...r.map(x=>x.r));
  const KP_H=['acq',...KP], val=(x,k)=>k==='acq'?x.a:x.m&&x.m[k]!=null?x.m[k]:null;
  return sec(ttl,'Saved with every company report and every day of sales · newest first · MTD and what was added, for every box',
   `<p class="note" style="margin:0 0 10px;text-align:center">Overall ${pc(ov[0],1)} → <b>${pc(ov[ov.length-1],1)}</b> · rank ${r[0].r} → <b>${r[r.length-1].r}</b> · best rank ${best} ${spark(ov)}</p>`+
   `<div class="hist${KP_H.length>7?' many':''}">`+tbl(['Date',...KP_H.flatMap(k=>[[`${histLab(k)} MTD`,'num grp-l'],[`${histLab(k)} added`,'num']]),['Overall','num'],['Final commission','num'],['Rank','num']],
   rows.map(({x,pv})=>`<tr><td class="name">${dl(x.d)}</td>${KP_H.map(k=>{ const v=val(x,k), was=pv?val(pv,k):null, d=v!=null&&was!=null?v-was:0; return `<td class="num grp-l">${v==null?dash:kFmt(k,v)}</td><td class="num ${d>0?'plus':d<0?'minus':''}">${d?(d>0?'+':'−')+kFmt(k,Math.abs(d)):dash}</td>`; }).join('')}${heat(x.o/1000)}${heat(x.c/1000)}<td class="num">${x.r} ${pv?moveCell({rank:pv.r-x.r}):''}</td></tr>`),{center:true,k:[1,2*KP_H.length+1,2*KP_H.length+2]})+`</div>`);
}
function dailyAcqSec(){ const days=dayTotals(), wd=weekdayStats(days), mxw=Math.max(1,...wd.map(x=>x.avg||0)), have=wd.filter(x=>x.n).length;
  return sec('Daily acquisitions, day by day','All stores together · acquisitions sold on each day (Low + High lines + VF Cash). Newest day on top. Each day is the change between two consecutive days, so days never overlap',
      (()=>{ const L=days.slice(-14).reverse(), mx=Math.max(1,...L.map(x=>x.v)), best=L.reduce((b,x)=>x.v>b.v?x:b,L[0]||{v:-1}); return L.length?hbars(L.map((x,i)=>({l:'',lh:`<b>${WDN[D(x.d).getUTCDay()]}</b> ${dl(x.d)}`,v:x.v,vh:`<b>${n(x.v)}</b>`})),mx,v=>n(v))+`<p class="note" style="margin:10px 0 0">Newest: ${WDN[D(L[0].d).getUTCDay()]} ${dl(L[0].d)} (${L[0].src==='me'?'from your daily sales':'change between two company reports'}). Best day: ${WDN[D(best.d).getUTCDay()]} ${dl(best.d)} with ${n(best.v)}.`+(L.some(x=>x.src!==L[0].src)?' Days from your daily sales and days from company reports are both counted once each.':'')+`</p>`:'<p class="note" style="margin:0">Shows once there are two consecutive days of numbers.</p>'; })()+
      (wd.filter(x=>x.n>=2).length>=5?`<h3 style="margin:18px 0 8px;font-size:14px">Average per weekday (number of days counted next to each)</h3>`+hbars(wd.filter(x=>x.avg!=null).map(x=>({l:WDN[x.w]+' · '+x.n+' days',v:x.avg})),mxw,v=>`<b>${n(v)}</b>`):`<p class="note" style="margin:14px 0 0">Weekday averages show once most weekdays have at least 2 days (about 2 weeks of numbers). Until then, read the day-by-day list above.</p>`)); }
/* ---- store: where the store finishes + agents who stopped or slowed ---- */
function speedFor(o,target){ if(scenarioOf(o,1).ov>=target) return 1; if(scenarioOf(o,4).ov<target) return null; let lo=1,hi=4; for(let i=0;i<28;i++){ const mid=(lo+hi)/2; if(scenarioOf(o,mid).ov>=target) hi=mid; else lo=mid; } return hi; }
const wdBetween=(d0,d1)=>{ let w=0,x=d0,g=0; while(x<d1&&g++<62){ x=addDays(x,1); w+=dayW(x); } return w; };
const kFmt=(x,v)=>x==='term'?egp(v):n(v);
function storeFinishSec(s,who){
  const T_=s.T||T; if(!T_.left) return '';
  const o=Object.assign({},s,{T:T_}), run=s.k.acq.run, S_=S(), nt=nextTier(s,T_), w=S_.weights;
  const sc=[{l:'Slower',d:'every KPI sells a quarter slower than its pace so far',f:.75},{l:'Same as now',d:'every KPI keeps its pace so far this month',f:1},{l:'Faster',d:'every KPI sells a quarter faster than its pace so far',f:1.25}];
  const last=s.today&&s.today.acq; if(run>0&&last>0&&Math.abs(last/run-1)>.1) sc.push({l:'Like the latest day',d:'every KPI at the speed of the latest day',f:last/run});
  const rows=sc.map(q=>({...q,rate:run*q.f,r:scenarioOf(o,q.f)})).sort((x,y)=>x.f-y.f);
  const body=rows.map(q=>{ const t=tierInfo(q.r.ov), d=Math.round((q.r.comm-s.comm)*100), pl=q.f===1;
    return `<div class="fin${pl?' now':''}"><div class="fin-l"><b>${esc(q.l)}</b><div class="muted sm">${esc(q.d)}</div><div class="muted sm">Acquisition about <b>${n(q.rate)}</b> a day · overall at month-end <b>${pc(q.r.ov)}</b></div></div><div class="fin-r"><b>${pc(q.r.comm,1)}</b><div class="muted sm">final commission</div><span class="chip ${t.t}">${esc(t.l)}</span>${!pl?`<div class="muted sm">${d>=0?'+':''}${d}% vs now</div>`:''}</div></div>`; }).join('');
  const base=rows.find(q=>q.f===1)||rows[0], cur=base.r.ov;
  /* speed needed for each goal */
  const goals=cliffs().filter(c=>c.strict?cur<c.v:cur<=c.v).slice(0,3); if(cur<1&&!goals.some(c=>Math.abs(c.v-1)<1e-9)) goals.push({v:1,strict:true,l:'Overall at 100%'}); goals.sort((x,y)=>x.v-y.v);
  const grows=goals.map(c=>{ const tg=c.v+(c.strict?0:.001), f=speedFor(o,tg), cm=commission(tg);
    if(f==null) return `<tr><td class="name">${esc(c.l)}</td><td class="num">${dash}</td><td class="num">${dash}</td><td class="num"><span class="chip bad">Out of reach</span></td><td class="num">${pc(cm,1)}</td></tr>`;
    const ratio=f<=1.2?'good':f<=1.5?'warn':'bad', lbl=f<=1.2?'Easy':f<=1.5?'Stretch':'Hard';
    return `<tr><td class="name">${esc(c.l)}</td><td class="num">${f<=1.0001?'Already there':'+'+n((f-1)*100)+'%'}</td><td class="num">${f<=1.0001?dash:n(Math.ceil(run*f-1e-9))+' a day'}</td><td class="num">${f>1.0001?`<span class="chip ${ratio}">${lbl}</span>`:dash}</td><td class="num">${pc(cm,1)}</td></tr>`; });
  const gtab=grows.length?`<h3 style="margin:16px 0 4px;font-size:14px">What speed do I need?</h3><p class="note" style="margin:0 0 8px">Needed speed against the pace so far, with every KPI speeding up by the same percentage.</p>`+tbl(['Goal',['Faster by','num'],['Acquisition','num'],['Effort','num'],['Final commission','num']],grows):'';
  /* KPI by KPI */
  const kr=WK.filter(x=>s.k[x]&&s.k[x].t>0).map(x=>({x,k:s.k[x],pts:(w[x]||0)*Math.max(0,1-s.k[x].proj)})).sort((p,q)=>q.pts-p.pts);
  const ktab=kr.length?`<h3 style="margin:16px 0 4px;font-size:14px">KPI by KPI at the current speed</h3><p class="note" style="margin:0 0 8px">The final commission comes from all KPIs together, weighted. "Points lost" is how much overall this KPI costs at month-end.${s.k.acq.capped?' Acquisition is held at the cap because High lines are below the lift value.':''}</p>`+
   tbl(['KPI',['Target','num'],['So far','num'],['Pace / day','num'],['Needs / day','num'],['Finish at','num'],['Points lost','num']],kr.map(r=>`<tr><td class="name">${esc((KMAP[r.x]||{}).short||r.x)}</td><td class="num">${kFmt(r.x,r.k.t)}</td><td class="num">${kFmt(r.x,r.k.m)}</td><td class="num">${kFmt(r.x,r.k.run)}</td><td class="num">${r.k.rem>0?kFmt(r.x,Math.ceil(r.k.daily-1e-9)):'Done'}</td>${heat(r.k.proj)}<td class="num">${r.pts>0.0005?n(r.pts*100):dash}</td></tr>`),{k:[4]}):'';
  const need=whole(s.k.acq.daily);
  const tip=base.r.ov>=S_.bonusFrom?`At this speed ${who} finish with the bonus.`:base.r.ov<S_.qual?`At this speed ${who} finish below ${pc(S_.qual)}, which pays no commission. About <b>${n(need)} acquisition a day</b> is needed to reach the acquisition target.`:(nt&&nt.need?esc(nt.need.txt)+'.':'');
  return sec('Where the store will finish the month',`Final commission at month-end at different speeds. ${n(T_.left)} working day${T_.left===1?'':'s'} left`,`<p class="note" style="margin:0 0 10px">Speed = the daily pace of every KPI (acquisition, terminal, connectivity, ADSL and the rest), not acquisition alone. Each scenario changes all of them together.</p>${body}${tip?`<p class="plan-msg" style="margin-top:12px">${tip}</p>`:''}${gtab}${ktab}<p class="note" style="margin:10px 0 0">This is an estimate. The official number is always the company file.</p>`); }
function agentPaces(a,AGx){ /* acquisition per working day between consecutive saved company files this month, then since the last file */
  const mon=AGx.upto.slice(0,7), pts=[]; HIST.forEach(h=>{ if(h.s&&h.s.a&&h.s.a[a.key]&&h.d.slice(0,7)===mon&&h.d<AGx.upto) pts.push({d:h.d,v:h.s.a[a.key][2]}); }); pts.push({d:AGx.upto,v:a.k.acq.m});
  const out=[]; for(let i=1;i<pts.length;i++){ const w=wdBetween(pts[i-1].d,pts[i].d); if(w>0) out.push((pts[i].v-pts[i-1].v)/w); } return out.slice(-4); }
function storeWatchSec(name,AGx){
  const L=AGx.list.filter(a=>a.s===name); if(!L.length) return '';
  const p=prevSnap(AGx); if(!p) return sec('Agents who stopped or slowed down','Needs two saved company files',`<p class="note" style="margin:0">Shows after a second company agents file is saved.</p>`);
  const w=wdBetween(p.d,AGx.upto), rows=[], up=[], steady=[];
  L.forEach(a=>{ const pr=p.s.a[a.key]; if(!pr||!a.k.acq.t) return; const m=moveOf(a), mv=m?m.rank:0, sold=a.k.acq.m-pr[2], rec=w>0?sold/w:null, run=a.k.acq.run, cn=coachNote(a,AGx), ps=agentPaces(a,AGx), dOv=(a.overall-pr[0]/1000)*100;
    const base={a,rec,run,mv,sold,w,dOv,need:a.k.acq.rem>0?Math.ceil(a.k.acq.daily-1e-9):0,step:cn?cn.do:'',ps};
    if(sold<=0) rows.push({...base,why:'none',tag:'No sales',lost:Math.round(run*w),txt:`Nothing sold in the ${n(w)} working day${w===1?'':'s'} since the file of ${dl(p.d)}. The usual pace is ${n(run)} a day, so about ${n(run*w)} sales are missing.`});
    else if(rec!=null&&run>0&&rec<run*.6) rows.push({...base,why:'slow',tag:'Slowing',lost:Math.round((run-rec)*w),txt:`Sold ${n(rec)} a day since the file of ${dl(p.d)} against ${n(run)} a day for the month, ${n((1-rec/run)*100)}% lower. About ${n((run-rec)*w)} sales missed.`});
    else if(mv<=-3) rows.push({...base,why:'drop',tag:'Dropped places',lost:0,txt:`Moved down ${n(-mv)} places in the ranking. Overall went from ${pc(pr[0]/1000)} to ${pc(a.overall)}${sold>0?`, selling ${n(rec)} a day`:''}.`});
    else if(rec!=null&&run>0&&rec>=run*1.3&&sold>=2) up.push({...base,why:'up',tag:'Sped up',gain:Math.round((rec-run)*w),txt:`Sold ${n(rec)} a day since the file of ${dl(p.d)} against ${n(run)} a day for the month, ${n((rec/run-1)*100)}% higher. About ${n((rec-run)*w)} extra sales.`});
    else steady.push(a); });
  rows.sort((x,y)=>({none:0,slow:1,drop:2}[x.why]-{none:0,slow:1,drop:2}[y.why])||(y.lost-x.lost)||x.a.overall-y.a.overall); up.sort((x,y)=>y.gain-x.gain);
  const cnt=k=>rows.filter(r=>r.why===k).length, lostT=rows.reduce((t,r)=>t+r.lost,0), gainT=up.reduce((t,r)=>t+r.gain,0);
  const sum=`<p class="note" style="margin:0 0 10px">Compared with the company agents file of ${dl(p.d)} (${n(w)} working day${w===1?'':'s'} ago). "Pace" is acquisition per working day. `+(rows.length||up.length?`<b>${n(cnt('none'))}</b> with no sales · <b>${n(cnt('slow'))}</b> slowing · <b>${n(cnt('drop'))}</b> dropped places · <b>${n(up.length)}</b> sped up · ${n(steady.length)} steady.${lostT?` The slow ones cost about <b>${n(lostT)}</b> sales against their usual pace.`:''}${gainT?` The fast ones added about <b>${n(gainT)}</b>.`:''}`:`Everyone sold at their usual pace.`)+`</p>`;
  const trend=r=>r.ps.length>1?`<span class="why">Pace by file: ${r.ps.map(v=>n(v)).join(' → ')} a day</span>`:'';
  const t1=rows.length?`<h3 style="margin:12px 0 6px;font-size:14px">Needs a call</h3>`+tbl(['Agent',['Status','num'],['Lately / day','num'],['Month / day','num'],['Needs / day','num'],['Overall','num']],rows.map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}<span class="why">${esc(r.txt)}${r.step?` <b>Next:</b> ${esc(r.step)}`:''}</span>${trend(r)}</td><td class="num"><span class="chip ${r.why==='none'?'bad':'warn'}">${r.tag}${r.why==='drop'?' ('+r.mv+')':''}</span></td><td class="num">${r.rec!=null?n(r.rec):dash}</td><td class="num">${n(r.run)}</td><td class="num">${r.need?n(r.need):'Done'}</td>${heat(r.a.overall)}</tr>`)):'';
  const t2=up.length?`<h3 style="margin:16px 0 6px;font-size:14px">Sped up</h3>`+tbl(['Agent',['Status','num'],['Lately / day','num'],['Month / day','num'],['Overall change','num'],['Overall','num']],up.map(r=>`<tr><td class="name">${esc(r.a.n)}${dbtn('agent',r.a.key)}<span class="why">${esc(r.txt)}</span>${trend(r)}</td><td class="num"><span class="chip good">${r.tag}</span></td><td class="num">${n(r.rec)}</td><td class="num">${n(r.run)}</td>${diffCell(r.dOv,0,'%',dash)}${heat(r.a.overall)}</tr>`)):'';
  return sec('Agents who stopped or slowed down',`Compared with the company file of ${dl(p.d)} · ${n(rows.length)} to follow up, ${n(up.length)} sped up, of ${L.length} agents`,sum+t1+t2); }
function sparkS(vals,mn,mx,cls){ if(vals.length<2) return ''; const w=130,h=34,r=(mx-mn)||1, pt=(v,i)=>[(i/(vals.length-1))*(w-8)+2,h-4-((v-mn)/r)*(h-8)];
  const P=vals.map((v,i)=>pt(v,i)), e=P[P.length-1], col=cls==='good'?'var(--good)':cls==='warn'?'var(--warn)':'var(--bad)';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true" style="vertical-align:middle"><polyline points="${P.map(q=>q[0].toFixed(1)+','+q[1].toFixed(1)).join(' ')}" fill="none" stroke="${col}" stroke-opacity=".55" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${e[0].toFixed(1)}" cy="${e[1].toFixed(1)}" r="3.5" fill="${col}"/></svg>`; }
function momentumSec(){
  const rows=ST.map(s=>({s,r:storeSeries(s.name)})).filter(x=>x.r.length>=2);
  if(!rows.length) return sec('Store trend since the first saved day','Overall and rank over the saved days',`<p class="note" style="margin:0">Shows from the second saved day.</p>`);
  rows.sort((a,b)=>a.s.rank-b.s.rank);
  const all=rows.flatMap(x=>x.r.map(q=>q.o/1000)), mn=Math.min(...all), mx=Math.max(...all);
  const info=rows.map(({s,r})=>{ const f=r[0], l=r[r.length-1]; return {s,r,f,l,d:(l.o-f.o)/10,mv:f.r-l.r,best:Math.min(...r.map(x=>x.r))}; });
  const up=[...info].sort((a,b)=>b.mv-a.mv)[0], dn=[...info].sort((a,b)=>a.mv-b.mv)[0], better=info.filter(x=>x.d>=0.05).length, worse=info.filter(x=>x.d<=-0.05).length;
  const tiles=`<div class="tiles dash-4">${tile('Biggest climber',up.mv>0?esc(up.s.short):dash,up.mv>0?`<span class="plus">▲${up.mv} places</span> · ${up.f.r} → ${up.l.r}`:'No store moved up')}${tile('Biggest drop',dn.mv<0?esc(dn.s.short):dash,dn.mv<0?`<span class="minus">▼${-dn.mv} places</span> · ${dn.f.r} → ${dn.l.r}`:'No store moved down')}${tile('Stores with a higher overall',n(better),`of ${n(info.length)} since ${dl(rows[0].r[0].d)}`)}${tile('Stores with a lower overall',n(worse),`of ${n(info.length)} since ${dl(rows[0].r[0].d)}`)}</div>`;
  return tiles+sec('Store trend since the first saved day',`Saved days: ${dl(rows[0].r[0].d)} to ${dl(rows[0].r[rows[0].r.length-1].d)} (${n(rows[0].r.length)} days) · all lines share one scale, the dot is today · ranked by final commission. Different from the drift table above, which compares only with the day before`,
   tbl(['#','Store',['Overall first → now','num'],['Change','num'],['Trend','num'],['Rank first → now','num'],['Final commission','num']],
   info.map(({s,r,f,l,d,mv,best})=>`<tr><td>${s.rank}</td><td class="name"><button type="button" class="lnk" data-store="${esc(s.name)}">${esc(s.short)}</button></td><td class="num"><span class="muted">${pc(f.o/1000,1)}</span> → <b>${pc(l.o/1000,1)}</b></td>${diffCell(d)}<td class="num">${sparkS(r.map(x=>x.o/1000),mn,mx,tone(s.overall))}</td><td class="num"><span style="white-space:nowrap">${f.r}→<b>${l.r}</b> ${moveCell({rank:mv})}</span>${best<l.r?` <span class="muted">best ${best}</span>`:''}</td><td class="num">${commCell(s.comm,s.overall)}</td></tr>`),{center:true,k:[2,3,4]})); }
function driftSec(){
  const pv=CX.prev; if(!pv) return sec('Projection drift','Overall now against the previous saved day',`<p class="note" style="margin:0">Shows after sales are added for a second day, or a second company report is uploaded.</p>`);
  const rows=ST.map(s=>{ const p=pv.stores.find(x=>x.name===s.name); return p?{s,p,d:(s.overall-p.overall)*100,da:(s.k.acq.proj-p.k.acq.proj)*100}:null; }).filter(Boolean).sort((x,y)=>x.d-y.d);
  return sec('Projection drift',`Month-end projection now against ${dl(pv.T.asOf)}. Falling first, so the stores that need a call are on top`,
    tbl(['Store',['Overall before','num'],['Overall now','num'],['Change','num'],['Acquisition before','num'],['Acquisition now','num'],['Change','num'],['Rank before','num'],['Rank now','num'],['Move','num'],['Direction','num']],
    rows.map(r=>`<tr><td class="name">${esc(r.s.short)}</td>${heat(r.p.overall)}${heat(r.s.overall)}${diffCell(r.d)}${heat(r.p.k.acq.proj)}${heat(r.s.k.acq.proj)}${diffCell(r.da)}<td class="num">${r.p.rank!=null?r.p.rank:dash}</td><td class="num">${r.s.rank}</td><td class="num">${r.p.rank!=null?moveCell({rank:r.p.rank-r.s.rank}):dash}</td><td class="num"><span class="chip ${r.d<=-0.5?'bad':r.d>=0.5?'good':'warn'}">${r.d<=-0.5?'Falling':r.d>=0.5?'Rising':'Steady'}</span></td></tr>`),{center:true})); }
/* Insights: sales quality tab */
function qualityView(tabs){
  const AG=computeAgents(), W=S().weights, lossS=ST.map(s=>({s,l:capLoss(s)})), capped=lossS.filter(x=>x.l>0.05), lossA=AG.list.map(a=>({a,l:capLoss(a)})).filter(x=>x.l>0.05).sort((x,y)=>y.l-x.l);
  const tot=x=>x.k.low.m+x.k.high.m+x.k.vf.m, sh=(x,k)=>tot(x)?x.k[k].m/tot(x):0, mixRows=[...ST,A];
  const tiles=`<div class="tiles">${tile('Stores losing points to the cap',capped.length,`of ${ST.length} · acquisition counts up to ${pc(S().acqCap)} until High lines reach ${pc(S().acqLift)}`,'hero')}${tile('Overall lost, area average',(lossS.reduce((t,x)=>t+x.l,0)/Math.max(1,ST.length)).toFixed(0)+'%','per store, because of the acquisition cap')}${tile('Agents losing points to the cap',lossA.length,`of ${AG.list.length} agents`)}</div>`;
  const capTbl=sec('Points lost to the acquisition cap','Acquisition above the cap is not counted while High lines are short. High lines to lift = what the store still needs to sell to remove the cap',
    tbl(['Store',['Acquisition projection','num'],['Counted','num'],['Overall lost','num'],['High projection','num'],['High lines to lift the cap','num']],
    ST.map(s=>{ const l=capLoss(s), hl=highToLift(s); return `<tr><td class="name">${esc(s.short)}${dbtn('store',s.name)}</td>${heat(rawAcq(s))}${heat(s.k.acq.proj)}<td class="num">${l>0.05?`<b>${l.toFixed(0)}%</b>`:dash}</td>${s.k.high.t?heat(s.k.high.proj):'<td class="num">'+dash+'</td>'}<td class="num">${s.k.acq.capped?(hl?`${n(hl.total)} · <b>${n(hl.perDay)}</b> a day`:dash):'<span class="chip good">Lifted</span>'}</td></tr>`; }),{center:true}));
  const agTbl=sec('Agents losing the most to the cap','Top 10. The cap is the only reason these overalls are lower than their selling',lossA.length?tbl(['Agent','Store',['Acquisition projection','num'],['Counted','num'],['Overall lost','num'],['High lines to lift the cap','num']],
    lossA.slice(0,10).map(({a,l})=>{ const hl=highToLift(a); return `<tr><td class="name">${esc(a.n)}${dbtn('agent',a.key)}</td><td class="num">${esc(byName(a.s)?byName(a.s).short:a.s)}</td>${heat(rawAcq(a))}${heat(a.k.acq.proj)}<td class="num"><b>${l.toFixed(0)}%</b></td><td class="num">${hl?`${n(hl.total)} · <b>${n(hl.perDay)}</b> a day`:dash}</td></tr>`; }),{center:true,k:[2,3,4]}):'<p class="note" style="margin:0">No agent is losing points to the cap.</p>');
  const mixTbl=sec('Product mix by store','Share of each store acquisitions this month. High share against the area shows who sells the better lines',
    tbl(['Store',['Low','num'],['High','num'],['VF Cash','num'],['High vs area','num'],['Acquisition MTD','num']],
    mixRows.map(x=>`<tr class="${x===A?'area':''}"><td class="name">${esc(x.name||st.areaName)}</td><td class="num">${pc(sh(x,'low'),1)}</td><td class="num">${pc(sh(x,'high'),1)}</td><td class="num">${pc(sh(x,'vf'),1)}</td>${x===A?'<td class="num">'+dash+'</td>':diffCell((sh(x,'high')-sh(A,'high'))*100)}<td class="num">${n(tot(x))}</td></tr>`),{center:true}));
  return `${head(`As of ${dl2(T.asOf)}`,'Insights','<div class="note">What the numbers say beyond the tables</div>')}${tabs}${tiles}${capTbl}${agTbl}${mixTbl}`; }
/* Insights: agents who would fall a commission band if they slow down */
function protectSec(AG){
  if(!AG.T.left) return '';
  const B=payBands(), rows=AG.list.filter(a=>a.k.acq.t&&a.comm>0).map(a=>{ const sc=scenarioOf(a,.75); return {a,sc,from:bandOf(a.overall),to:bandOf(sc.ov)}; }).filter(x=>x.to<x.from).map(x=>({...x,drop:(x.a.comm-x.sc.comm)*100})).sort((x,y)=>y.drop-x.drop);
  const zero=rows.filter(x=>x.to===0).length, sh=a=>esc(byName(a.s)?byName(a.s).short:a.s);
  return sec('Protect the tier','What happens if an agent sells 25% less per day than now for the rest of the month. Only agents who would drop to a lower commission band, biggest loss first',
    rows.length?take(`<b class="minus">${n(rows.length)} of ${n(AG.list.length)}</b> agents would drop a band${zero?`, and <b class="minus">${n(zero)}</b> of them would get no commission`:''}${rows.length>10?' · showing the 10 biggest losses':''}`)+
    vx(tbl(['Agent','Store',['Overall now','num'],['Paid now','num'],['Overall if slower','num'],['Paid if slower','num'],['Loses','num']],rows.slice(0,10).map(x=>`<tr><td class="name">${esc(x.a.n)}${dbtn('agent',x.a.key)}</td><td class="num">${sh(x.a)}</td>${heat(x.a.overall)}<td class="num"><b>${pc(x.a.comm)}</b></td><td class="num">${pc(x.sc.ov,1)}</td><td class="num">${two(`<b>${pc(x.sc.comm)}</b>`,`<span class="chip ${B[x.to].t}">${esc(B[x.to].l)}</span>`)}</td><td class="num minus">−${x.drop.toFixed(0)}%</td></tr>`),{center:true,k:[3,5,6]})):'<p class="note" style="margin:0">Nobody would change band at a quarter slower. Everyone has room.</p>'); }
/* Insights: compare two stores or two agents */
function cmpSec(kind,AG){
  if(kind==='stores'){ if(ST.length<2) return ''; if(!byName(UI.cmpS1)) UI.cmpS1=ST[0].name; if(!byName(UI.cmpS2)||UI.cmpS2===UI.cmpS1) UI.cmpS2=(ST.find(s=>s.name!==UI.cmpS1)||ST[1]).name;
    const X=byName(UI.cmpS1), Y=byName(UI.cmpS2), o=ST.map(s=>[s.name,s.short]);
    return sec('Compare two stores','Pick two stores to see them side by side. Colours follow the same rule as everywhere else',`<div class="ctrl cmp">${cmpPick('cmpS1',o,X.name,'Store A')}${cmpPick('cmpS2',o,Y.name,'Store B')}</div>${cmpTbl(X,Y,`${X.rank} of ${ST.length}`,`${Y.rank} of ${ST.length}`,X.short,Y.short)}`); }
  const L=[...AG.list].sort((x,y)=>x.n.localeCompare(y.n)); if(L.length<2) return '';
  if(!AG.list.find(a=>a.key===UI.cmpA1)) UI.cmpA1=[...AG.list].sort((x,y)=>x.rank-y.rank)[0].key; if(!AG.list.find(a=>a.key===UI.cmpA2)||UI.cmpA2===UI.cmpA1) UI.cmpA2=([...AG.list].sort((x,y)=>x.rank-y.rank).find(a=>a.key!==UI.cmpA1)).key;
  const X=AG.list.find(a=>a.key===UI.cmpA1), Y=AG.list.find(a=>a.key===UI.cmpA2), o=L.map(a=>[a.key,a.n+' · '+(byName(a.s)?byName(a.s).short:a.s)]);
  return sec('Compare two agents','Pick two agents to see them side by side',`<div class="ctrl cmp">${cmpPick('cmpA1',o,X.key,'Agent A')}${cmpPick('cmpA2',o,Y.key,'Agent B')}</div>${cmpTbl(X,Y,`${X.rank} of ${AG.list.length}`,`${Y.rank} of ${AG.list.length}`,firstName(X.n),firstName(Y.n))}`); }

/* Dashboard: what needs attention today */
function alertsList(){
  const out=[], AG=computeAgents(), now=ds(new Date()), age=d=>Math.round((D(now)-D(d))/864e5);
  if(st.baseDate<S().monthStart) out.push({t:'warn',up:1,x:'No company store report for this month yet. Upload the first one.'}); else if(age(st.baseDate)>=3) out.push({t:'warn',up:1,x:`The company store report is ${age(st.baseDate)} days old (${dl(st.baseDate)}). Upload the latest one.`});
  if(st.agentBaseDate<S().monthStart) out.push({t:'warn',up:1,x:'No company agents file for this month yet. Upload the first one.'}); else if(age(st.agentBaseDate)>=3) out.push({t:'warn',up:1,x:`The company agents file is ${age(st.agentBaseDate)} days old (${dl(st.agentBaseDate)}).`});
  if(T.asOf>st.baseDate) ST.forEach(s=>{ const x=(st.daily[T.asOf]||{})[s.name]; if(!x) out.push({t:'warn',x:`${s.short}: no sales added for ${dl(T.asOf)}.`,s}); else if(s.k.acq.run&&s.today.acq>s.k.acq.run*3) out.push({t:'warn',x:`${s.short}: ${n(s.today.acq)} acquisitions on ${dl(T.asOf)} is more than 3× its usual day. Check the entry.`,s}); });
  [...ST].filter(s=>s.overall<BAND).sort((x,y)=>x.overall-y.overall).forEach(s=>out.push({t:'bad',x:`${s.short} is at ${pc(s.overall,1)} overall. ${focusOf(s,T).f1}`,s}));
  const id=idleAgents(AG); if(id.list.length) out.push({t:'warn',x:`${id.list.length} agents sold nothing since the file of ${dl(id.p.d)}.`,to:'insights',ag:true});
  return out; }
function alertsSec(){ const L=alertsList().map(x=>({...x,w:x.t==='bad'?0:1})).sort((x,y)=>x.w-y.w);
  const btn=a=>a.s?dbtn('store',a.s.name):a.up?(ADMIN?`<button type="button" class="btn sm" data-gopage="entry">Upload</button>`:''):a.to?`<button type="button" class="btn sm" data-goins="agents">Open</button>`:'';
  const bad=L.filter(x=>x.w===0).length;
  return sec('Needs attention today',L.length?`${n(L.length)} item${L.length===1?'':'s'}${bad?` · ${n(bad)} urgent`:''} · most important first`:'Auto-checked from the latest numbers',L.length?`<div class="alerts">${L.slice(0,8).map(a=>`<div class="al"><i class="dot ${a.t}"></i><span>${esc(a.x)}</span>${btn(a)}</div>`).join('')}</div>${L.length>8?`<p class="note" style="margin:8px 0 0">${n(L.length-8)} more not shown</p>`:''}`:'<p class="note" style="margin:0">Nothing needs attention right now.</p>'); }

/* =============== Export: image and PDF for everyone, Excel for the admin only. Built from the tables on the screen, no libraries =============== */
const XP_SKIP=['entry','setup','me','mystore'];
const xpSlug=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,50)||'table';
const xpNum=s=>{ const m=String(s).trim().match(/^([+−-]?)(\d[\d,]*)(\.\d+)?\s*(%|×)?$/); if(!m) return null; const dec=(m[3]||'').length?m[3].length-1:0; let v=parseFloat(m[2].replace(/,/g,'')+(m[3]||'')); if(m[1]==='-'||m[1]==='−') v=-v; const pct=m[4]==='%', times=m[4]==='×'; return {v:pct?v/100:v,dec,pct,times}; };
const xpRgba=s=>{ const m=String(s||'').match(/rgba?\(([^)]+)\)/); if(!m) return null; const p=m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); const a=p.length>3?p[3]:1; return a>0.03?{r:p[0],g:p[1],b:p[2],a}:null; };
function xpLeafs(td){ const c=td.cloneNode(true); const plain=td.cloneNode(true); plain.querySelectorAll('[role="img"],button,svg,style,script').forEach(x=>x.remove()); const hasText=!!plain.textContent.trim(); c.querySelectorAll('[role="img"][aria-label]').forEach(e=>{ const l=e.getAttribute('aria-label')||''; if(/line chart/i.test(l)||e.textContent.trim()||hasText) return; e.replaceWith(document.createTextNode(l.replace(/ of target$/,''))); }); c.querySelectorAll('button,.topb,.btn,svg,style,script,input,select').forEach(x=>x.remove()); const out=[], w=document.createTreeWalker(c,NodeFilter.SHOW_TEXT); let n; while((n=w.nextNode())){ const t=n.nodeValue.replace(/\s+/g,' ').trim(); if(t&&!/^[–—-]$/.test(t)) out.push(t); } return out; }
const XP_TONE={};
function xpToneCols(k){ if(XP_TONE[k]) return XP_TONE[k]; const e=document.createElement('span'); e.className=k; e.style.cssText='position:absolute;left:-999px;top:0'; e.textContent='x'; document.body.appendChild(e); const cs=getComputedStyle(e); const r={bg:xpRgba(cs.backgroundColor),fg:cs.color}; e.remove(); return XP_TONE[k]=r; }
function xpCellColors(td){ const m=td.classList.contains('heat')&&td.className.match(/\b(good|warn|bad)\b/); if(m){ const t=xpToneCols(m[1]); if(t.bg&&t.bg.a>0) return {bg:t.bg,fg:t.fg}; }
  const tint=c=>c&&(Math.max(c.r,c.g,c.b)-Math.min(c.r,c.g,c.b))>14?c:null;
  const base=td.parentElement&&td.parentElement.children[0]?getComputedStyle(td.parentElement.children[0]).backgroundColor:'';
  let el=td, own=getComputedStyle(td).backgroundColor, bg=own===base&&td!==td.parentElement.children[0]?null:tint(xpRgba(own));
  if(!bg){ for(const d of td.querySelectorAll('*')){ if(d.closest('.topb,.btn,button')||d.offsetWidth<=0||!d.textContent.trim()) continue; const b=tint(xpRgba(getComputedStyle(d).backgroundColor)); if(b){ bg=b; el=d; break; } } }
  if(!bg){ const chroma=c=>c?Math.max(c.r,c.g,c.b)-Math.min(c.r,c.g,c.b):0; const cand=[td,...td.querySelectorAll('.plus,.minus,.good,.warn,.bad,b,span')];
    for(const d of cand){ if(d.closest('.topb,.btn,button,a')) continue; const q=xpRgba(getComputedStyle(d).color); if(q&&chroma(q)>=45&&d.textContent.trim()&&(d===td?(td.classList.contains('num')||td.classList.contains('dl')):true)) return {bg:null,fg:getComputedStyle(d).color}; } }
  return {bg,fg:bg?getComputedStyle(el).color:null}; }
const xpClean=t=>String(t||'').replace(/\s+/g,' ').trim();
function xpHeads(t){ const rows=[...t.querySelectorAll('thead tr')]; if(!rows.length) return [];
  const grid=[]; rows.forEach((tr,ri)=>{ grid[ri]=grid[ri]||[]; let c=0; [...tr.children].forEach(th=>{ while(grid[ri][c]!==undefined) c++; const cs=+th.colSpan||1, rs=+th.rowSpan||1, txt=xpClean(th.textContent); for(let a=0;a<rs;a++){ grid[ri+a]=grid[ri+a]||[]; for(let q=0;q<cs;q++) grid[ri+a][c+q]=txt; } c+=cs; }); });
  const n=Math.max(0,...grid.map(r=>r.length)), out=[]; for(let j=0;j<n;j++){ const parts=[]; grid.forEach(r=>{ const v=r[j]; if(v&&!parts.includes(v)) parts.push(v); }); out.push(parts.join(' ')); } return out; }
function xpRowCells(tr){ const out=[]; [...tr.children].forEach(td=>{ const cs=+td.colSpan||1; out.push(td); for(let i=1;i<cs;i++) out.push(null); }); return out; }
function xpCollect(secEl){ motionFinish();
  const out=[];
  secEl.querySelectorAll('table').forEach(t=>{
    let heads=xpHeads(t); const headRows=new Set([...t.querySelectorAll('thead tr')]);
    const trs=[...t.querySelectorAll('tr')].filter(r=>!headRows.has(r)&&r.children.length>=2&&(r.querySelector('td')||!heads.length));
    if(!trs.length) return; const grid=trs.map(xpRowCells); const nC=Math.max(heads.length,...grid.map(r=>r.length)); while(heads.length<nC) heads.push('');
    const cols=[];
    for(let j=0;j<nC;j++){
      const cells=grid.map(r=>{ const td=r[j]; return td?{parts:xpLeafs(td),col:xpCellColors(td)}:{parts:[],col:{}}; });
      const maxP=Math.min(3,Math.max(1,...cells.map(c=>c.parts.length)));
      for(let k=0;k<maxP;k++){
        const vals=cells.map(c=>{ const s=c.parts[k]; if(s==null) return {}; const x=xpNum(s); return x?{txt:s,num:x.v,dec:x.dec,pct:x.pct,times:x.times,col:k===0?c.col:{}}:{txt:s,col:k===0?c.col:{}}; });
        const nums=vals.filter(v=>v.num!=null), pcts=nums.filter(v=>v.pct).length, isNum=nums.length>=Math.max(1,vals.filter(v=>v.txt!=null).length/2);
        const hdr=k===0?heads[j]:(isNum?(pcts>nums.length/2?heads[j]+' %':heads[j]+' ('+(k+1)+')'):(heads[j]?heads[j]+' note':'Note'));
        const dec=Math.max(0,...nums.map(v=>v.dec)); const pc=pcts>nums.length/2;
        const colored=pc&&vals.filter(v=>v.num!=null&&v.col&&v.col.bg).length>=Math.max(1,nums.length/2);
        cols.push({h:hdr,num:isNum,pct:pc,dec:Math.min(dec,3),colored,left:!isNum,vals:vals.map(v=>isNum&&v.num!=null?v:(v.txt!=null?{txt:v.txt,col:v.col,txtOnly:true}:{}))});
      }
    }
    const area=trs.map(r=>r.classList.contains('area')||r.classList.contains('total'));
    let areaBg=null; trs.forEach((r,i)=>{ if(!areaBg&&area[i]){ const td=[...r.children].find(c=>c.tagName==='TD'); if(td){ const q=xpRgba(getComputedStyle(td).backgroundColor)||xpRgba(getComputedStyle(r).backgroundColor); if(q&&q.a>0) areaBg=q; } } });
    out.push({cols,rows:trs.length,area,areaBg,domCells:grid.reduce((n,r)=>n+r.filter(Boolean).length,0)});
  });
  return out;
}
function xpNotes(secEl){ const out=[]; secEl.querySelectorAll('p,.note,.capl,.cumsum').forEach(e=>{ if(e.closest('table,.sec-h,.xbtn')||e.querySelector('button,input,select,label,table')||e.closest('.ctrl,.formrow')) return; const t=xpClean(e.textContent); if(t.length>=12&&!out.includes(t)&&!/^\d[\d,]* of \d[\d,]*$/.test(t)) out.push(t); }); return out; }
/* the boxes of a section (.tile): label, value, small line, and the value's colour on screen */
function xpTiles(secEl){ return [...secEl.querySelectorAll('.tile')].map(t=>{ const q=c=>t.querySelector(c), tx=e=>e?xpClean(e.textContent):'', v=q('.v'); return {eb:tx(q('.eyebrow')),v:tx(v),s:tx(q('.s')),hero:t.classList.contains('hero'),fg:v?getComputedStyle(v.querySelector('span,b')||v).color:''}; }).filter(x=>x.v); }
function xpTileSheet(info){ const T_=info.tiles||[]; if(!T_.length) return;
  const cell=s=>{ const x=xpNum(s); return x?{txt:s,num:x.v,dec:x.dec,pct:x.pct,times:x.times,col:{}}:{txt:s,col:{}}; };
  info.tables.push({name:'Summary',rows:T_.length,area:[],cols:[{h:'Box',left:true,dec:0,vals:T_.map(t=>({txt:t.eb,col:{}}))},{h:'Value',dec:0,vals:T_.map(t=>cell(t.v))},{h:'Detail',left:true,dec:0,vals:T_.map(t=>({txt:t.s,col:{}}))}]}); }
function xpInfo(secEl){ const h=secEl.querySelector('h2'), p=secEl.querySelector('.sec-h p'); return {tiles:xpTiles(secEl),notes:xpNotes(secEl),title:h?h.textContent.replace(/\s+/g,' ').trim():'Report',sub:p?p.textContent.replace(/\s+/g,' ').trim():'',tables:xpCollect(secEl)}; }
/* Export always carries every row: lists that show "Show 20 more" are rendered in full for the export, then put back as they were */
function xpFullInfo(secEl){
  const keys=['agLimit','aiLimit','apLimit','capLimit','finLimit','flexLimit','idleLimit','pyLimit','ppLimit','hdLimit','adLimit','alLimit','agpLimit','agmLimit','reLimit'];
  const paged=[...document.querySelectorAll('#app button')].some(b=>/^Show (\d+ more|all)/i.test(b.textContent.trim()));
  const openIt=el=>{ const c=el.classList.contains('closed'); el.classList.remove('closed'); return ()=>{ if(c) el.classList.add('closed'); }; };
  if(!paged){ const back=openIt(secEl); try{ return xpInfo(secEl); } finally{ back(); } }
  const idx=[...document.querySelectorAll('#app .sec')].indexOf(secEl), sy=window.scrollY, saved={}; keys.forEach(k=>{ saved[k]=UI[k]; UI[k]=1e6; });
  try{ route(); const s2=document.querySelectorAll('#app .sec')[idx]; if(!s2) return xpInfo(secEl); s2.classList.remove('closed'); return xpInfo(s2); }
  finally{ keys.forEach(k=>{ if(saved[k]===undefined) delete UI[k]; else UI[k]=saved[k]; }); route(); window.scrollTo(0,sy); } }
/* ---- picture of the section exactly as it looks on screen (falls back to the drawn report if the browser cannot do it) ---- */
const XP_PROPS=['display','position','top','right','bottom','left','float','box-sizing','width','height','min-width','max-width','min-height','max-height','margin','padding','border','border-radius','border-collapse','border-spacing','table-layout','background-color','background-image','background-size','background-position','background-repeat','color','opacity','box-shadow','outline','font-family','font-size','font-weight','font-style','font-variant-numeric','line-height','letter-spacing','text-align','text-transform','text-decoration','text-overflow','white-space','word-break','overflow-wrap','overflow','vertical-align','flex','flex-direction','flex-wrap','flex-grow','flex-shrink','flex-basis','align-items','align-self','justify-content','gap','row-gap','column-gap','grid-template-columns','grid-template-rows','grid-column','grid-row','grid-auto-flow','order','transform','transform-origin','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','fill-opacity','stroke-opacity','text-anchor','dominant-baseline','list-style','z-index'];
async function xpShot(el,info){ motionFinish();
  const src=[el,...el.querySelectorAll('*')], clone=el.cloneNode(true), dst=[clone,...clone.querySelectorAll('*')];
  src.forEach((s,i)=>{ const cs=getComputedStyle(s); dst[i].setAttribute('style',XP_PROPS.map(p=>p+':'+cs.getPropertyValue(p)).join(';')); });
  /* labels that the page draws with CSS (phone cards: "Overall", "Final commission"...) become real text so they show in the picture */
  src.forEach((s,i)=>{ if(s.closest('.sec-h')) return; ['::before','::after'].forEach(ps=>{ if(ps==='::after'&&s.matches('td.name')) return; const pc=getComputedStyle(s,ps), c=pc.content; if(!c||c==='none'||c==='normal'||pc.display==='none') return; const t=c.replace(/^["']|["']$/g,'').replace(/\\([0-9a-f]{4})/gi,(m,h)=>String.fromCharCode(parseInt(h,16))); if(!t.trim()) return; const sp=document.createElement('span'); sp.textContent=t; sp.setAttribute('style',XP_PROPS.map(q=>q+':'+pc.getPropertyValue(q)).join(';')); const d=dst[i]; if(ps==='::before') d.insertBefore(sp,d.firstChild); else d.appendChild(sp); }); });
  clone.querySelectorAll('.xbtn,button,input,select,textarea,script,style,.topb,[data-dbtn],.dhcmp').forEach(x=>x.remove()); clone.classList.remove('closed');
  const r=el.getBoundingClientRect(), w=Math.ceil(r.width), h=Math.ceil(r.height), TH=xpTheme(), pad=14, W=w+pad*2;
  const legend=info.tables.some(t=>t.cols.some(c=>c.colored||c.vals.some(v=>v.col&&v.col.bg)));
  const stamp='Created '+new Date().toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const hh=26, fh=legend?30:26, H=h+pad*2+hh+fh;
  const wrap=document.createElement('div'); wrap.setAttribute('xmlns','http://www.w3.org/1999/xhtml');
  wrap.setAttribute('style',`width:${W}px;height:${H}px;box-sizing:border-box;padding:${pad}px;background:${TH.bg};font-family:${TH.font};color:${TH.ink}`);
  const mk=(t,css,txt)=>{ const d=document.createElement(t); d.setAttribute('style',css); if(txt!=null) d.textContent=txt; return d; };
  const top=mk('div',`display:flex;justify-content:space-between;align-items:center;height:${hh}px;font-size:12px;color:${TH.muted}`);
  top.appendChild(mk('b',`letter-spacing:.14em;text-transform:uppercase;color:${TH.accent};font-weight:700`,(st.areaName||'')+' · RPM')); top.appendChild(mk('span','',dl2(T.asOf)));
  const bot=mk('div',`display:flex;justify-content:space-between;align-items:flex-end;height:${fh}px;font-size:11px;color:${TH.muted};padding-top:8px`);
  bot.appendChild(mk('span','',legend?'Red under 90%  ·  yellow 90–99.9%  ·  green 100% and above':'')); bot.appendChild(mk('span','',stamp));
  wrap.appendChild(top); wrap.appendChild(clone); wrap.appendChild(bot);
  const xml=new XMLSerializer().serializeToString(wrap);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}">${xml}</foreignObject></svg>`;
  const url='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  try{ const img=new Image(); await new Promise((ok,no)=>{ img.onload=ok; img.onerror=()=>no(new Error('svg image')); img.src=url; });
    const S=Math.min(Math.max(2,1400/W),Math.sqrt(14e6/(W*H))), cv=document.createElement('canvas'); cv.width=Math.round(W*S); cv.height=Math.round(H*S);
    const g=cv.getContext('2d'); g.fillStyle=TH.bg; g.fillRect(0,0,cv.width,cv.height); g.drawImage(img,0,0,cv.width,cv.height); g.getImageData(0,0,1,1); /* throws if the browser marks it as not exportable */
    return cv; } catch(e){ throw e; } }
/* everything an export needs: the section in full (every row, even behind "Show 20 more"), its table data and the picture */
async function xpExact(idx,info){ XP_EXACT=true; try{ route(); const el=document.querySelectorAll('#app .sec')[idx]; if(!el) return; const ex=(await xpCapture(el,false,true)).info;
  info.tables.forEach((t,a)=>t.cols.forEach((c,j)=>c.vals.forEach((v,i)=>{ const w=ex.tables[a]&&ex.tables[a].cols[j]&&ex.tables[a].cols[j].vals[i]; if(v.pct&&v.num!=null&&w&&w.num!=null&&Math.abs(w.num-v.num)<=.0051) v.num=w.num; })));
  } finally{ XP_EXACT=false; route(); } }
async function xpCapture(secEl,shot,force){ motionFinish();
  const keys=['agLimit','aiLimit','apLimit','capLimit','finLimit','flexLimit','idleLimit','pyLimit','ppLimit','hdLimit','adLimit','alLimit','agpLimit','agmLimit','reLimit'];
  const paged=force||[...document.querySelectorAll('#app button')].some(b=>/^Show (\d+ more|all)/i.test(b.textContent.trim()));
  const run=async el=>{ const info=xpInfo(el); let cv=null; if(shot&&info.tables.length){ try{ cv=await xpShot(el,info); }catch(e){ console.warn('picture export fell back to the drawn report',e); } } return {info,cv}; };
  if(!paged){ const was=secEl.classList.contains('closed'); secEl.classList.remove('closed'); try{ return await run(secEl); } finally{ if(was) secEl.classList.add('closed'); } }
  const idx=[...document.querySelectorAll('#app .sec')].indexOf(secEl), sy=window.scrollY, saved={}; keys.forEach(k=>{ saved[k]=UI[k]; UI[k]=1e6; });
  try{ route(); const s2=document.querySelectorAll('#app .sec')[idx]; if(!s2) return await run(secEl); s2.classList.remove('closed'); return await run(s2); }
  finally{ keys.forEach(k=>{ if(saved[k]===undefined) delete UI[k]; else UI[k]=saved[k]; }); route(); window.scrollTo(0,sy); } }
function xpName(info,ext){ return xpSlug(info.title)+'-'+T.asOf+'.'+ext; }
function xpSave(blob,name){ const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1500); }
/* ---- image ---- */
function xpTheme(){ const cs=getComputedStyle(document.documentElement), v=n=>cs.getPropertyValue(n).trim(); return {accent:v('--accent')||'#0f6b66',ink:v('--ink')||'#14202b',muted:v('--muted')||'#5b6b7a',line:v('--line')||'#dde4ea',bg:v('--bg')||'#eaf0f3',surface:v('--surface')||'#ffffff',font:getComputedStyle(document.body).fontFamily||'system-ui,sans-serif'}; }
const xpHex=c=>{ c=String(c).trim(); if(/^#[0-9a-f]{3}$/i.test(c)) c='#'+c.slice(1).split('').map(x=>x+x).join(''); return /^#[0-9a-f]{6}$/i.test(c)?{r:parseInt(c.slice(1,3),16),g:parseInt(c.slice(3,5),16),b:parseInt(c.slice(5,7),16)}:{r:15,g:107,b:102}; };
function xpCanvas(info){
  let S=2; const TH=xpTheme(), FONT=TH.font, acc=xpHex(TH.accent), meas=document.createElement('canvas').getContext('2d'), txt=v=>v.txt!=null?v.txt:'';
  const pad=26, card=22; let f=24, layout;
  for(;;){
    const hf=`600 ${Math.round(f*.62)}px ${FONT}`, bf=`500 ${f}px ${FONT}`, ab=`700 ${f}px ${FONT}`;
    layout=info.tables.map(t=>{ const w=t.cols.map(c=>{ meas.font=hf; let m=meas.measureText(String(c.h).toUpperCase()).width*1.12+String(c.h).length*1.4; c.vals.forEach((v,i)=>{ meas.font=t.area[i]?ab:bf; m=Math.max(m,meas.measureText(txt(v)).width+(v.col&&v.col.bg?f*.5:0)); }); return Math.max(f*2.6,Math.ceil(m+f*1.2)); }); return {w,tw:w.reduce((a,b)=>a+b,0)}; });
    const tw=Math.max(...layout.map(l=>l.tw),0); if(tw<=1700||f<=14) break; f-=1;
  }
  const hf=`600 ${Math.round(f*.62)}px ${FONT}`, bf=`500 ${f}px ${FONT}`, ab=`700 ${f}px ${FONT}`, rh=Math.round(f*2.2), hh=Math.round(f*2);
  const tw=Math.max(...layout.map(l=>l.tw),0), W=Math.max(Math.round(tw+(pad+card)*2),680);
  const L0x=pad+card/2;
  const wrap=(str,font,maxW)=>{ meas.font=font; const words=str.split(' '), lines=[]; let cur=''; words.forEach(w=>{ const t=cur?cur+' '+w:w; if(meas.measureText(t).width>maxW&&cur){ lines.push(cur); cur=w; } else cur=t; }); if(cur) lines.push(cur); return lines; };
  const tf=`700 ${Math.round(f*1.25)}px ${FONT}`, sf=`400 ${Math.round(f*.72)}px ${FONT}`, brand=`700 ${Math.round(f*.62)}px ${FONT}`;
  const subL=info.sub?wrap(info.sub,sf,W-(pad+card)*2):[]; const legend=info.tables.some(t=>t.cols.some(c=>c.colored||c.vals.some(v=>v.col&&v.col.bg)));
  const tiles=info.tiles||[], per=tiles.length<=4?Math.max(1,tiles.length):3, tg=Math.round(f*.6), tileW=Math.floor((W-L0x*2-tg*(per-1))/per), tp=Math.round(f*.7);
  const ebF=`600 ${Math.round(f*.58)}px ${FONT}`, sbF=`400 ${Math.round(f*.64)}px ${FONT}`;
  const tl=tiles.map(t=>({t,eb:wrap(t.eb.toUpperCase(),ebF,tileW-tp*2),s:t.s?wrap(t.s,sbF,tileW-tp*2):[]}));
  const tRows=[]; for(let i=0;i<tl.length;i+=per){ const r=tl.slice(i,i+per); tRows.push({r,h:tp*2+Math.max(...r.map(o=>o.eb.length))*Math.round(f*.75)+Math.round(f*1.9)+Math.max(...r.map(o=>o.s.length))*Math.round(f*.85)}); }
  const nf=`400 ${Math.round(f*.7)}px ${FONT}`, noteL=[]; (info.notes||[]).forEach(t=>wrap(t,nf,W-(pad+card)*2).forEach(l=>noteL.push(l)));
  let H=pad+card+Math.round(f*.9)+Math.round(f*1.7)+subL.length*Math.round(f*.95)+Math.round(f*.5);
  info.tables.forEach(t=>{ H+=hh+t.rows*rh+Math.round(f*.9); }); tRows.forEach(x=>{ H+=x.h+tg; }); H+=noteL.length*Math.round(f*.95)+(noteL.length?Math.round(f*.3):0); H+=Math.round(f*(legend?1.9:1.2))+Math.round(card*.4)+pad;
  S=Math.min(2,Math.sqrt(14e6/(W*H))); /* keep the picture under the size phones can draw (about 16 million pixels) */
  const cv=document.createElement('canvas'); cv.width=Math.round(W*S); cv.height=Math.round(H*S); const g=cv.getContext('2d'); g.scale(S,S); g.textBaseline='middle';
  const rr=(x,y,w,h,r)=>{ g.beginPath(); g.moveTo(x+r,y); g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r); g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r); g.closePath(); };
  g.fillStyle=TH.bg; g.fillRect(0,0,W,H);
  rr(pad/2,pad/2,W-pad,H-pad,16); g.fillStyle=TH.surface; g.fill(); g.strokeStyle=TH.line; g.lineWidth=1; g.stroke();
  g.fillStyle=TH.accent; rr(pad/2,pad/2,W-pad,6,3); g.fill();
  const L0=pad+card/2; let y=pad+card/2+Math.round(f*.5);
  g.textAlign='left'; g.font=brand; g.fillStyle=TH.accent; try{ g.letterSpacing='1.5px'; }catch(e){} g.fillText((st.areaName||'').toUpperCase()+' · RPM',L0,y+f*.3); try{ g.letterSpacing='0px'; }catch(e){}
  g.textAlign='right'; g.font=sf; g.fillStyle=TH.muted; g.fillText(dl2(T.asOf),W-L0,y+f*.3); y+=Math.round(f*.9);
  g.textAlign='left'; g.font=tf; g.fillStyle=TH.ink; g.fillText(info.title,L0,y+f*.6); y+=Math.round(f*1.7);
  subL.forEach(l=>{ g.font=sf; g.fillStyle=TH.muted; g.fillText(l,L0,y); y+=Math.round(f*.95); }); y+=Math.round(f*.5);
  tRows.forEach(row=>{ row.r.forEach((o,i)=>{ const x=L0+i*(tileW+tg); rr(x,y,tileW,row.h,12); if(o.t.hero){ g.fillStyle='rgba('+acc.r+','+acc.g+','+acc.b+',.14)'; g.fill(); } g.strokeStyle=o.t.hero?TH.accent:TH.line; g.lineWidth=1.5; g.stroke();
      g.textAlign='left'; let ty=y+tp+Math.round(f*.35); g.font=ebF; g.fillStyle=TH.muted; o.eb.forEach(l=>{ g.fillText(l,x+tp,ty); ty+=Math.round(f*.75); }); ty=y+tp+Math.max(...row.r.map(z=>z.eb.length))*Math.round(f*.75)+Math.round(f*.85);
      g.font=`700 ${Math.round(f*1.35)}px ${FONT}`; g.fillStyle=o.t.hero?TH.accent:(o.t.fg||TH.ink); g.fillText(o.t.v,x+tp,ty,tileW-tp*2); ty+=Math.round(f*1.35); g.font=sbF; g.fillStyle=TH.muted; o.s.forEach(l=>{ g.fillText(l,x+tp,ty); ty+=Math.round(f*.85); }); }); y+=row.h+tg; });
  info.tables.forEach((t,ti)=>{ const Lay=layout[ti], x0=Math.round((W-Lay.tw)/2); let x=x0;
    g.strokeStyle=TH.line; g.lineWidth=1.5; g.beginPath(); g.moveTo(x0,y+hh-.5); g.lineTo(x0+Lay.tw,y+hh-.5); g.stroke();
    t.cols.forEach((c,j)=>{ g.fillStyle=TH.muted; g.font=hf; try{ g.letterSpacing='1px'; }catch(e){} g.textAlign=c.left?'left':'center'; g.fillText(String(c.h).toUpperCase(),c.left?x+f*.5:x+Lay.w[j]/2,y+hh/2); try{ g.letterSpacing='0px'; }catch(e){} x+=Lay.w[j]; }); y+=hh;
    for(let i=0;i<t.rows;i++){ if(i%2){ g.fillStyle='rgba('+acc.r+','+acc.g+','+acc.b+',.045)'; g.fillRect(x0,y,Lay.tw,rh); } if(t.area[i]){ const ab2=t.areaBg; g.fillStyle=ab2?'rgba('+ab2.r+','+ab2.g+','+ab2.b+','+Math.max(.5,ab2.a)+')':'rgba('+acc.r+','+acc.g+','+acc.b+',.18)'; g.fillRect(x0,y,Lay.tw,rh); }
      g.strokeStyle=TH.line; g.lineWidth=1; g.beginPath(); g.moveTo(x0,y+rh-.5); g.lineTo(x0+Lay.tw,y+rh-.5); g.stroke(); x=x0;
      t.cols.forEach((c,j)=>{ const v=c.vals[i]||{}, col=v.col||{}, str=txt(v), w=Lay.w[j];
        if(col.bg&&str){ g.font=t.area[i]?ab:bf; const tw2=Math.min(w-8,g.measureText(str).width+f*.9), bx=c.left?x+f*.3:x+(w-tw2)/2; g.fillStyle=`rgba(${col.bg.r},${col.bg.g},${col.bg.b},${Math.min(1,col.bg.a)})`; rr(bx,y+rh*.16,tw2,rh*.68,Math.min(10,rh*.3)); g.fill(); }
        if(str){ g.font=t.area[i]?ab:bf; g.fillStyle=col.fg?col.fg:TH.ink; g.textAlign=c.left?'left':'center'; g.fillText(str,c.left?x+f*.5:x+w/2,y+rh/2+1); } x+=w; });
      y+=rh; } y+=Math.round(f*.9); });
  noteL.forEach(l=>{ g.textAlign='left'; g.font=nf; g.fillStyle=TH.ink; g.fillText(l,L0,y+f*.2); y+=Math.round(f*.95); }); if(noteL.length) y+=Math.round(f*.3);
  g.textAlign='left'; g.font=`400 ${Math.round(f*.58)}px ${FONT}`; g.fillStyle=TH.muted;
  if(legend){ g.fillText('Red under 90%   ·   yellow 90–99.9%   ·   green 100% and above',L0,y+f*.1); y+=Math.round(f*.7); }
  g.textAlign='right'; g.fillText('Created '+new Date().toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}),W-L0,y-(legend?Math.round(f*.7):0)+f*.1);
  return cv;
}
async function xpImage(info,pic){ let cv=pic||xpCanvas(info), name=xpName(info,'png'); let blob=null; try{ blob=await new Promise(r=>cv.toBlob(r,'image/png')); }catch(e){} if(!blob&&pic){ cv=xpCanvas(info); blob=await new Promise(r=>cv.toBlob(r,'image/png')); }
  try{ const file=new File([blob],name,{type:'image/png'}); if(MQ.matches&&navigator.canShare&&navigator.canShare({files:[file]})){ await navigator.share({files:[file],title:info.title}); return; } }catch(e){ if(e&&e.name==='AbortError') return; }
  xpSave(blob,name); }
/* ---- pdf: the same picture placed on A4 pages ---- */
function xpPdf(cv){
  const land=cv.width>cv.height*1.15, PW=land?842:595, PH=land?595:842, M=24, sc=(PW-2*M)/cv.width, sliceH=Math.floor((PH-2*M)/sc), pages=[];
  for(let y=0;y<cv.height;y+=sliceH){ const h=Math.min(sliceH,cv.height-y), c=document.createElement('canvas'); c.width=cv.width; c.height=h; const g=c.getContext('2d'); g.fillStyle='#fff'; g.fillRect(0,0,c.width,h); g.drawImage(cv,0,y,cv.width,h,0,0,cv.width,h);
    const b64=c.toDataURL('image/jpeg',.92).split(',')[1], bin=atob(b64), u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); pages.push({u,w:c.width,h}); }
  const enc=new TextEncoder(), chunks=[], offs=[]; let len=0; const put=d=>{ const u=typeof d==='string'?enc.encode(d):d; chunks.push(u); len+=u.length; };
  const obj=(n,fn)=>{ offs[n]=len; put(n+' 0 obj\n'); fn(); put('\nendobj\n'); };
  put('%PDF-1.4\n'); const N=pages.length;
  obj(1,()=>put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2,()=>put('<< /Type /Pages /Count '+N+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>'));
  pages.forEach((p,i)=>{ const pn=3+i*3, cn=pn+1, im=pn+2, dw=p.w*sc, dh=p.h*sc, content=`q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${M} ${(PH-M-dh).toFixed(2)} cm /Im0 Do Q`;
    obj(pn,()=>put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${cn} 0 R >>`));
    obj(cn,()=>put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(im,()=>{ put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.u.length} >>\nstream\n`); put(p.u); put('\nendstream'); }); });
  const xr=len, tot=3+N*3; put('xref\n0 '+tot+'\n0000000000 65535 f \n'); for(let i=1;i<tot;i++) put(String(offs[i]).padStart(10,'0')+' 00000 n \n'); put('trailer\n<< /Size '+tot+' /Root 1 0 R >>\nstartxref\n'+xr+'\n%%EOF');
  return new Blob(chunks,{type:'application/pdf'});
}
function xpPdfFile(info,pic){ let b; try{ b=xpPdf(pic||xpCanvas(info)); }catch(e){ b=xpPdf(xpCanvas(info)); } xpSave(b,xpName(info,'pdf')); }
/* ---- excel (.xlsx), real percentages and the company colour rule ---- */
const XCRC=(()=>{ const t=[]; for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; t[n]=c>>>0; } return b=>{ let c=0xFFFFFFFF; for(let i=0;i<b.length;i++) c=t[(c^b[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }; })();
function xpZip(files){ const enc=new TextEncoder(), chunks=[], cen=[]; let off=0; const w=(a)=>{ chunks.push(a); off+=a.length; };
  const u16=v=>[v&255,(v>>8)&255], u32=v=>[v&255,(v>>8)&255,(v>>16)&255,(v>>>24)&255];
  files.forEach(f=>{ const nm=enc.encode(f.name), d=enc.encode(f.data), crc=XCRC(d), hdr=new Uint8Array([0x50,0x4b,3,4,20,0,0,0,0,0,0,0,0x21,0,...u32(crc),...u32(d.length),...u32(d.length),...u16(nm.length),0,0]); cen.push({nm,crc,len:d.length,off}); w(hdr); w(nm); w(d); });
  const cs=off; cen.forEach(c=>{ w(new Uint8Array([0x50,0x4b,1,2,20,0,20,0,0,0,0,0,0,0,0x21,0,...u32(c.crc),...u32(c.len),...u32(c.len),...u16(c.nm.length),0,0,0,0,0,0,0,0,0,0,0,0,...u32(c.off)])); w(c.nm); });
  const ce=off-cs; w(new Uint8Array([0x50,0x4b,5,6,0,0,0,0,...u16(cen.length),...u16(cen.length),...u32(ce),...u32(cs),0,0])); return new Blob(chunks,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}); }
const xe=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
const xcol=i=>{ let s=''; i++; while(i>0){ const m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=Math.floor((i-1)/26); } return s; };
function xpXlsx(info){
  const TH=xpTheme(), acc=xpHex(TH.accent), hx=c=>[c.r,c.g,c.b].map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('').toUpperCase();
  const mix=(c,a)=>({r:255-(255-c.r)*a,g:255-(255-c.g)*a,b:255-(255-c.b)*a}), ink=hx(xpHex(TH.ink)), line=hx(xpHex(TH.line));
  const fmts=[], fonts=[], fills=[], xfs=[], reg=(arr,k)=>{ let i=arr.indexOf(k); if(i<0){ arr.push(k); i=arr.length-1; } return i; };
  const xfId=(o)=>{ const fmtI=o.fmt?164+reg(fmts,o.fmt):0, fo=reg(fonts,(o.b?'b':'n')+'|'+(o.fg||ink)), fi=o.fill?2+reg(fills,o.fill):0, key=[fmtI,fo,fi,o.al,o.bd].join('|'); let i=xfs.findIndex(x=>x.key===key); if(i<0){ xfs.push({key,fmtI,fo,fi,al:o.al,bd:o.bd,wrap:o.wrap?1:0}); i=xfs.length-1; } return i; };
  xfId({al:'left',bd:0}); const sheets=[], used={}, accHex=hx(acc), areaFill=hx(mix(acc,.13)), zebra=hx(mix(acc,.05));
  const hdrL=xfId({b:1,fg:'FFFFFF',fill:accHex,al:'left',bd:2,wrap:1}), hdrC=xfId({b:1,fg:'FFFFFF',fill:accHex,al:'center',bd:2,wrap:1});
  info.tables.forEach((t,ti)=>{ let nm=t.name?t.name:(info.tables.filter(x=>!x.name).length>1?(ti+1)+' ':'')+info.title.replace(/[\\\/\?\*\[\]:]/g,' ').trim(); nm=nm.slice(0,28)||'Sheet'; while(used[nm.toLowerCase()]) nm=nm.slice(0,26)+'_'+ti; used[nm.toLowerCase()]=1;
    const rows=[], widths=t.cols.map(c=>Math.max(8,String(c.h).length*.9+3)); const R=t.rows;
    rows.push('<row r="1" ht="32" customHeight="1">'+t.cols.map((c,j)=>`<c r="${xcol(j)}1" s="${c.left?hdrL:hdrC}" t="inlineStr"><is><t>${xe(c.h||' ')}</t></is></c>`).join('')+'</row>');
    for(let i=0;i<R;i++){ rows.push(`<row r="${i+2}" ht="20" customHeight="1">`+t.cols.map((c,j)=>{ const v=c.vals[i]||{}, ref=xcol(j)+(i+2), area=!!t.area[i], col=v.col||{};
        let fill=area?(t.areaBg?hx({r:255-(255-t.areaBg.r)*Math.min(1,t.areaBg.a),g:255-(255-t.areaBg.g)*Math.min(1,t.areaBg.a),b:255-(255-t.areaBg.b)*Math.min(1,t.areaBg.a)}):areaFill):(i%2?zebra:null), fg=null; if(!col.bg&&col.fg){ const q=xpRgba(col.fg); if(q) fg=hx(q); } if(col.bg&&(v.num!=null||v.txt!=null)){ const a=Math.min(1,col.bg.a); fill=hx({r:255-(255-col.bg.r)*a,g:255-(255-col.bg.g)*a,b:255-(255-col.bg.b)*a}); if(col.fg){ const q=xpRgba(col.fg); if(q) fg=hx(q); } }
        const al=c.left?'left':'center';
        if(v.num!=null){ const fmt=v.pct?(c.dec?'0.'+'0'.repeat(c.dec)+'%':'0%'):v.times?'0.00"×"':(c.dec?'#,##0.'+'0'.repeat(c.dec):'#,##0'); widths[j]=Math.max(widths[j],String(v.txt).length+3); return `<c r="${ref}" s="${xfId({fmt,b:area,fg,fill,al,bd:1})}"><v>${+v.num.toFixed(8)}</v></c>`; }
        if(v.txt!=null){ widths[j]=Math.max(widths[j],String(v.txt).length+3); return `<c r="${ref}" s="${xfId({b:area||(j===0&&c.left),fg,fill,al,bd:1})}" t="inlineStr"><is><t>${xe(v.txt)}</t></is></c>`; }
        return `<c r="${ref}" s="${xfId({fill,al,bd:1})}"/>`; }).join('')+'</row>'); }
    let cf='', pr=1; t.cols.forEach((c,j)=>{ if(!c.colored||!R) return; const L=xcol(j), a=L+'2', rng=`${L}2:${L}${R+1}`; cf+=`<conditionalFormatting sqref="${rng}"><cfRule type="expression" dxfId="0" priority="${pr++}"><formula>AND(ISNUMBER(${a}),${a}&lt;0.9)</formula></cfRule><cfRule type="expression" dxfId="1" priority="${pr++}"><formula>AND(ISNUMBER(${a}),${a}&gt;=0.9,${a}&lt;1)</formula></cfRule><cfRule type="expression" dxfId="2" priority="${pr++}"><formula>AND(ISNUMBER(${a}),${a}&gt;=1)</formula></cfRule></conditionalFormatting>`; });
    sheets.push({nm,xml:`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" showGridLines="0"${ti?'':' tabSelected="1"'}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${widths.map((w,j)=>`<col min="${j+1}" max="${j+1}" width="${Math.min(40,Math.ceil(w)+2)}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>${cf}</worksheet>`}); });
  const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${fmts.length?`<numFmts count="${fmts.length}">${fmts.map((f,i)=>`<numFmt numFmtId="${164+i}" formatCode="${xe(f)}"/>`).join('')}</numFmts>`:''}<fonts count="${fonts.length}">${fonts.map(f=>{ const [b,c]=f.split('|'); return `<font>${b==='b'?'<b/>':''}<sz val="11"/><color rgb="FF${c}"/><name val="Calibri"/></font>`; }).join('')}</fonts><fills count="${2+fills.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.map(c=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF${line}"/></bottom><diagonal/></border><border><left/><right/><top/><bottom style="medium"><color rgb="FF${accHex}"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.map(x=>`<xf numFmtId="${x.fmtI}" fontId="${x.fo}" fillId="${x.fi}" borderId="${x.bd}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${x.al}" vertical="center" wrapText="${x.wrap}"/></xf>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="3"><dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf><dxf><font><color rgb="FF9C5700"/></font><fill><patternFill><bgColor rgb="FFFFEB9C"/></patternFill></fill></dxf><dxf><font><color rgb="FF006100"/></font><fill><patternFill><bgColor rgb="FFC6EFCE"/></patternFill></fill></dxf></dxfs></styleSheet>`;
  const files=[{name:'[Content_Types].xml',data:`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`},
    {name:'_rels/.rels',data:`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
    {name:'xl/workbook.xml',data:`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s,i)=>`<sheet name="${xe(s.nm)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`},
    {name:'xl/_rels/workbook.xml.rels',data:`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`},
    {name:'xl/styles.xml',data:styles}].concat(sheets.map((s,i)=>({name:`xl/worksheets/sheet${i+1}.xml`,data:s.xml})));
  return xpZip(files); }
document.addEventListener('input',e=>{ const el=e.target; if(!el||!el.matches||!el.matches('input[data-th]')) return; const raw=el.value, pos=el.selectionStart==null?raw.length:el.selectionStart, digitsBefore=raw.slice(0,pos).replace(/\D/g,'').length, digits=raw.replace(/\D/g,'');
  const out=digits===''?'':Number(digits).toLocaleString('en-US'); if(out===raw) return; el.value=out; let c=0,i=0; if(digitsBefore>0){ for(;i<out.length&&c<digitsBefore;i++) if(/\d/.test(out[i])) c++; } try{ el.setSelectionRange(i,i); }catch(_){} });
let XP_MENU=null;
function xpClose(){ if(XP_MENU){ XP_MENU.remove(); XP_MENU=null; } }
function xpOpen(btn){ xpClose(); const secEl=btn.closest('.sec'); if(!secEl) return; const m=document.createElement('div'); m.className='xm'; m.innerHTML=`<button type="button" data-xk="png">Image (PNG)</button><button type="button" data-xk="pdf">PDF</button>${ADMIN?'<button type="button" data-xk="xlsx">Excel (.xlsx)</button>':''}`;
  document.body.appendChild(m); const r=btn.getBoundingClientRect(); m.style.top=Math.min(r.bottom+4,window.innerHeight-m.offsetHeight-8)+'px'; m.style.left=Math.max(8,Math.min(r.right-m.offsetWidth,window.innerWidth-m.offsetWidth-8))+'px'; XP_MENU=m;
  m.addEventListener('click',async e=>{ const b=e.target.closest('[data-xk]'); if(!b) return; const k=b.dataset.xk; xpClose(); try{ const idx=[...document.querySelectorAll('#app .sec')].indexOf(secEl), sy=window.scrollY; const {info,cv}=await xpCapture(secEl,false); if(!info.tables.length&&!(info.tiles||[]).length) return; if(k==='png') await xpImage(info,cv); else if(k==='pdf') xpPdfFile(info,cv); else if(k==='xlsx'&&ADMIN){ await xpExact(idx,info); xpTileSheet(info); window.scrollTo(0,sy); xpSave(xpXlsx(info),xpName(info,'xlsx')); } toast('Export ready'); }catch(err){ UI.flash='Export failed. Try again.'; console.error(err); } }); }
document.addEventListener('click',e=>{ const b=e.target.closest('[data-exp]'); if(b){ e.preventDefault(); e.stopPropagation(); xpOpen(b); return; } if(XP_MENU&&!e.target.closest('.xm')) xpClose(); },true);
/* =============== History group: Trends / KPI diagnostics / Store deep-dive / History data =============== */
const HK=['v','t','h','a','e'], HKN={v:'Acquisition',t:'Smart Tech',h:'Connectivity',a:'ADSL',e:'Account / EPU'}, HPN={c:'Final commission',o:'Overall',...HKN};
const hym=(y,m)=>y+'-'+String(m).padStart(2,'0'), hlab=ym=>MON[+ym.slice(5,7)-1]+' '+ym.slice(2,4);
function mhW(ym){ const W=(st.mh.weights||[]).slice().sort((a,b)=>a[0]<b[0]?-1:1); let w=W[0]; W.forEach(x=>{ if(x[0]<=ym) w=x; }); return w||['',.6,.1,.04,.16,.1]; }
function mhPay(ov,R){ if(ov<R.min) return 0; if(ov<R.asis) return ov; for(const [u,b] of R.tiers) if(ov<=u+1e-12) return ov+b; if(R.flat&&ov<=R.flat[0]+1e-12) return R.flat[1]; return ov; }
function mhRows(){ const M=st.mh; if(!M||!M.rows) return []; const out=M.rows.map(r=>{ const [ym,s,v,t,h,a,e,ev,oo,co,q,note]=r, w=mhW(ym), x={ym,y:+ym.slice(0,4),mo:+ym.slice(5,7),s,v:+v||0,t:+t||0,h:+h||0,a:+a||0,e:e==null?null:+e,ev:!!ev,q:q||'Manual',note:note||''};
    const useE=x.ev&&x.e!=null; x.calc=x.v*w[1]+x.t*w[2]+x.h*w[3]+x.a*w[4]+(useE?x.e*w[5]:0); x.o=oo!=null?+oo:x.calc; x.c=co!=null?+co:(M.rules?mhPay(x.o,M.rules):x.o);
    x.lost={v:Math.max(0,1-x.v)*w[1],t:Math.max(0,1-x.t)*w[2],h:Math.max(0,1-x.h)*w[3],a:Math.max(0,1-x.a)*w[4],e:useE?Math.max(0,1-x.e)*w[5]:0}; if(!useE) x.e=null; return x; });
  return out; }
function mhData(){ const rows=mhRows(); if(!rows.length) return null; const months=[...new Set(rows.map(r=>r.ym))].sort(), years=[...new Set(rows.map(r=>r.y))].sort(), stores=(st.mh.stores&&st.mh.stores.length?st.mh.stores:[...new Set(rows.map(r=>r.s))]);
  const by={}; rows.forEach(r=>{ (by[r.ym]=by[r.ym]||{})[r.s]=r; }); return {rows,months,years,stores,by,latest:months[months.length-1]}; }
const hAvg=a=>{ const v=a.filter(x=>x!=null&&!isNaN(x)); return v.length?v.reduce((p,q)=>p+q,0)/v.length:null; };
function hVal(H,ym,s,p){ const rs=ym?(s&&s!=='all'?[(H.by[ym]||{})[s]]:H.stores.map(x=>(H.by[ym]||{})[x])):[]; return hAvg(rs.filter(Boolean).map(r=>r[p])); }
function hSel(H,rows,s){ return s&&s!=='all'?rows.filter(r=>r.s===s):rows; }
const hPct=(v,d=1)=>v==null?dash:pcs(v,d), hHeat=v=>v==null?`<td class="muted">–</td>`:heat(v), hDelta=v=>v==null?dash:`<span class="${v>=0?'plus':'minus'}">${sgn(v*100,1,'%')}</span>`;
const hNone=(t)=>head('History',t,'')+sec('No history yet','',`<p class="note" style="margin:0">${ADMIN?'Loading the monthly history… if nothing appears, open History data and press Load history.':'The monthly history will appear here once the admin loads it.'}</p>${ADMIN?'<p style="margin:10px 0 0"><a class="btn" href="#histdata">Open History data</a></p>':''}`);
let HLOAD=false;
/* The built-in history (history-seed.json). When its version changes, the admin's app swaps the old built-in rows for the new ones once; months uploaded from files stay. */
const HSEED_VER='2026-sheet-1', HSEED_OLD=['Actual','Manual','Derived'];
function hAuto(){ if(ADMIN&&!HLOAD&&(!st.mh||st.mh.seedVer!==HSEED_VER)){ HLOAD=true; histLoad(true); } }
async function histLoad(silent){ try{ const r=await fetch('history-seed.json?v='+HSEED_VER,{cache:'no-cache'}); if(!r.ok) throw 0; const j=await r.json(); if(j.ver!==HSEED_VER) throw 0;
    const inSeed=new Set(j.rows.map(x=>x[0])), kept=((st.mh&&st.mh.rows)||[]).filter(x=>!HSEED_OLD.includes(x[10])&&!inSeed.has(x[0])), rows=kept.concat(j.rows);
    st.mh={rows,weights:j.weights,stores:[...new Set(j.stores.concat(rows.map(x=>x[1])))],seedVer:HSEED_VER}; HLOAD=false; save(); route(); }catch(e){ HLOAD=false; if(!silent) alert('Could not load history-seed.json'); } }
const hSegYear=(H,cur)=>sel('tr-y',[['latest','Latest year'],...H.years.slice().reverse().map(y=>[String(y),String(y)])],cur,'Year');
function hTrendCtl(H){ return `<div class="ctrl" style="gap:10px;flex-wrap:wrap">${hSegYear(H,UI.trY||'latest')}${sel('tr-p',Object.entries(HPN),UI.trP||'c','Product')}${sel('tr-s',[['all','All stores'],...H.stores.map(s=>[s,s])],UI.trS||'all','Store')}</div>`; }
function histYtd(H,Y,mo,p,s){ return hAvg(hSel(H,H.rows,s).filter(r=>r.y===Y&&r.mo<=mo).map(r=>r[p])); }
function viewTrends(){ hAuto(); const H=mhData(); if(!H) return hNone('Trends'); const p=UI.trP||'c', s=UI.trS||'all', Y=UI.trY&&UI.trY!=='latest'?+UI.trY:+H.latest.slice(0,4), P=Y-1;
  const ym=H.months.filter(m=>+m.slice(0,4)===Y), mx=ym.length?Math.max(...ym.map(m=>+m.slice(5,7))):12, lm=ym[ym.length-1]||H.latest, lmo=+lm.slice(5,7);
  const now=histYtd(H,Y,mx,p,s), prev=histYtd(H,P,mx,p,s), hasP=prev!=null;
  const mv=(y,mo)=>hVal(H,hym(y,mo),s,p), cur=mv(Y,lmo), pm=lmo>1?mv(Y,lmo-1):mv(Y-1,12), py=mv(P,lmo);
  const series=MON.map((_,i)=>mv(Y,i+1)); let best=null; series.forEach((v,i)=>{ if(v!=null&&(best==null||v>series[best])) best=i; });
  const tiles=`<div class="tiles dash-4">${tile(`${HPN[p]} · ${Y} so far`,hPct(now),`${ym.length} month${ym.length===1?'':'s'} · ${s==='all'?'area average':esc(s)}`,'hero')}${tile(`Same months ${P}`,hPct(prev),hasP?'year before':'no data for that year')}${tile('Change vs last year',now!=null&&hasP?hDelta(now-prev):dash,'this year so far vs the same months','')}${tile(`Latest · ${MON[lmo-1]} ${Y}`,hPct(cur),`vs ${hlab(lmo>1?hym(Y,lmo-1):hym(Y-1,12))} ${pm==null||cur==null?'–':sgn((cur-pm)*100,1,'%')} · vs ${MON[lmo-1]} ${P} ${py==null||cur==null?'–':sgn((cur-py)*100,1,'%')}${best!=null?` · best month ${MON[best]} ${pcs(series[best],1)}`:''}`)}</div>`;
  const mrows=MON.map((m,i)=>{ const a=series[i], b=mv(P,i+1), pv=i>0?series[i-1]:mv(P,12), t3=hAvg(series.slice(Math.max(0,i-2),i+1)); if(a==null&&b==null) return ''; return `<tr><td class="name">${m}</td>${a==null?'<td class="muted">–</td>':heat(a)}<td class="num">${hPct(b)}</td><td class="num">${a!=null&&b!=null?hDelta(a-b):dash}</td><td class="num">${a!=null&&pv!=null?hDelta(a-pv):dash}</td><td class="num">${a!=null&&t3!=null?pcs(t3,1):dash}</td></tr>`; }).filter(Boolean);
  const ch=lineChart({labels:MON,series:[{name:String(Y),vals:series,color:'var(--c1,#2563eb)'},{name:String(P),vals:MON.map((_,i)=>mv(P,i+1)),color:'var(--c3,#94a3b8)',dash:true}],dots:true,h:240,refs:[{y:1,l:'100%'}]});
  const roll=H.months.slice(), ch2=lineChart({labels:roll.map(hlab),series:[{name:'Area',vals:roll.map(m=>hVal(H,m,s,p)),color:'var(--c1,#2563eb)',noDots:true,endDot:true}],every:Math.ceil(roll.length/8),h:220,refs:[{y:1,l:'100%'}]});
  const stN=hSel(H,H.stores.map(x=>({s:x})),s==='all'?'all':'__').length; const sc=H.stores.map(x=>({s:x,n:histYtd(H,Y,mx,p,x),p:histYtd(H,P,mx,p,x)})); const rk=(k)=>{ const o=sc.filter(z=>z[k]!=null).sort((a,b)=>b[k]-a[k]); sc.forEach(z=>{ z['r'+k]=z[k]==null?null:o.indexOf(o.find(q=>q.s===z.s))+1; }); }; rk('n'); rk('p');
  const srows=sc.slice().sort((a,b)=>(b.n??-9)-(a.n??-9)).map(z=>{ const mvv=z.rp!=null&&z.rn!=null?z.rp-z.rn:null; return `<tr><td class="name">${esc(z.s)}</td><td class="num">${hPct(z.p)}</td>${hHeat(z.n)}<td class="num">${z.n!=null&&z.p!=null?hDelta(z.n-z.p):dash}</td><td class="num">${z.rp??'–'}</td><td class="num">${z.rn??'–'}</td><td class="num">${mvv==null?dash:mvv>0?`<span class="plus">▲ ${mvv}</span>`:mvv<0?`<span class="minus">▼ ${-mvv}</span>`:'='}</td></tr>`; });
  const prow=Object.keys(HPN).map(k=>{ const a=histYtd(H,Y,mx,k,s), b=histYtd(H,P,mx,k,s); return `<tr><td class="name">${HPN[k]}</td><td class="num">${hPct(b)}</td>${hHeat(a)}<td class="num">${a!=null&&b!=null?hDelta(a-b):dash}</td></tr>`; });
  const l12=H.months.slice(-12), hm=H.stores.map(x=>`<tr><td class="name">${esc(x)}</td>${l12.map(m=>hHeat((H.by[m]||{})[x]?H.by[m][x][p]:null)).join('')}</tr>`);
  const yrows=H.years.slice().reverse().map(y=>{ const rs=hSel(H,H.rows,s).filter(r=>r.y===y), a=hAvg(rs.map(r=>r[p])), b=hAvg(hSel(H,H.rows,s).filter(r=>r.y===y-1).map(r=>r[p])); return `<tr><td class="name">${y}</td><td class="num">${new Set(rs.map(r=>r.ym)).size}</td>${hHeat(a)}<td class="num">${a!=null&&b!=null?hDelta(a-b):dash}</td></tr>`; });
  return head('History · year over year',`Trends`,hTrendCtl(H))+tiles
   +sec(`${HPN[p]} · ${Y} vs ${P}`,'Month by month, average of the stores. Change = this year minus last year (in % points of target).',`<div class="chart">${ch}</div><div class="legend">${legend([{name:String(Y),color:'var(--c1,#2563eb)'},{name:String(P),color:'var(--c3,#94a3b8)'}])}</div>`+tbl(['Month',['This year','num'],['Last year','num'],['Change vs last year','num'],['Change vs previous month','num'],['3-month average','num']],mrows,{k:[1,2,3]}))
   +sec(`Since ${hlab(H.months[0])}`,'Area average, every month with data',`<div class="chart">${ch2}</div>`)
   +sec(`Stores · ${Y} so far vs ${P}`,'Ranked by this year; the move shows how many places a store gained or lost',tbl(['Store',['Last year','num'],['This year','num'],['Change','num'],['Rank last year','num'],['Rank now','num'],['Move','num']],srows,{k:[1,2,3]}))
   +sec(`Products · ${Y} so far vs ${P}`,s==='all'?'Area average':esc(s),tbl(['Product',['Last year','num'],['This year','num'],['Change','num']],prow,{k:[1,2]}))
   +sec(`Heat map · last ${l12.length} months`,`${HPN[p]} by store · green 100%+ · yellow 90% to 99.9% · red below 90%`,tbl(['Store',...l12.map(m=>[hlab(m),'num'])],hm,{center:true}))
   +sec('Year by year','',tbl(['Year',['Months of data','num'],[HPN[p],'num'],['Change vs previous year','num']],yrows,{k:[1,2]})); }
/* ---- KPI diagnostics ---- */
function hWin(H){ const w=UI.kdW||'3'; if(/^y\d{4}$/.test(w)){ const y=+w.slice(1); return {ms:H.months.filter(m=>+m.slice(0,4)===y),label:String(y)}; } const nn=+w||3; return {ms:H.months.slice(-nn),label:`last ${nn} months`}; }
function hSlope(v){ const a=v.filter(x=>x!=null); if(a.length<3) return null; const n=a.length, xm=(n-1)/2, ym=a.reduce((p,q)=>p+q,0)/n; let nu=0,de=0; a.forEach((y,i)=>{ nu+=(i-xm)*(y-ym); de+=(i-xm)*(i-xm); }); return nu/de; }
function hSd(v){ const a=v.filter(x=>x!=null); if(a.length<2) return null; const m=a.reduce((p,q)=>p+q,0)/a.length; return Math.sqrt(a.reduce((p,q)=>p+(q-m)*(q-m),0)/(a.length-1)); }
function viewKpiDiag(){ hAuto(); const H=mhData(); if(!H) return hNone('KPI diagnostics'); const W=hWin(H), ws=new Set(W.ms), wr=H.rows.filter(r=>ws.has(r.ym)), nm=W.ms.length||1;
  const ctl=`<div class="ctrl">${sel('kd-w',[['3','Last 3 months'],['6','Last 6 months'],['12','Last 12 months'],...H.years.slice().reverse().map(y=>['y'+y,'Year '+y])],UI.kdW||'3','Window')}</div>`;
  const ach=(s,k)=>hAvg(wr.filter(r=>r.s===s).map(r=>r[k])), lostAvg=(s,k)=>{ const rs=wr.filter(r=>r.s===s); return rs.length?rs.reduce((p,r)=>p+r.lost[k],0)/nm:0; };
  const area=k=>hAvg(wr.map(r=>r[k])), areaC=area('c');
  const m1=H.stores.map(s=>`<tr><td class="name">${esc(s)}</td>${HK.map(k=>hHeat(ach(s,k))).join('')}${hHeat(ach(s,'o'))}${hHeat(ach(s,'c'))}</tr>`);
  m1.push(`<tr><td class="name"><b>Area</b></td>${HK.map(k=>hHeat(area(k))).join('')}${hHeat(area('o'))}${hHeat(areaC)}</tr>`);
  const m2=H.stores.map(s=>{ const l=HK.map(k=>lostAvg(s,k)); return `<tr><td class="name">${esc(s)}</td>${l.map(v=>`<td class="num">${v?pc(v,1):dash}</td>`).join('')}<td class="num"><b>${pc(l.reduce((p,q)=>p+q,0),1)}</b></td></tr>`; });
  const leaks=[]; H.stores.forEach(s=>HK.forEach(k=>{ const l=lostAvg(s,k); if(l>0) leaks.push({s,k,l,a:ach(s,k)}); })); leaks.sort((a,b)=>b.l-a.l); const tot=leaks.reduce((p,q)=>p+q.l,0)||1;
  const lr=leaks.slice(0,10).map((x,i)=>`<tr><td class="num">${i+1}</td><td class="name">${esc(x.s)}</td><td>${HKN[x.k]}</td><td class="num">${pc(x.l,1)}</td>${hHeat(x.a)}<td class="num">${pc(x.l/tot,0)}</td></tr>`);
  const last6=H.months.slice(-6), pr=H.stores.map(s=>{ const v6=last6.map(m=>(H.by[m]||{})[s]?H.by[m][s].c:null), fin=ach(s,'c'), vs=fin!=null&&areaC!=null?fin-areaC:null, sl=hSlope(v6), b6=v6.filter(x=>x!=null&&x<1).length, sd=hSd(v6);
    const ks=HK.map(k=>({k,v:ach(s,k)})).filter(z=>z.v!=null).sort((a,b)=>a.v-b.v), wk=ks[0], lp=HK.reduce((p,k)=>p+lostAvg(s,k),0);
    const risk=(fin!=null&&fin<1?2:0)+(sl!=null&&sl<-0.005?1:0)+(b6>=3?1:0)+(wk&&wk.v<0.85?1:0)+(vs!=null&&vs<-0.03?1:0), flag=risk>=4?'HIGH':risk>=2?'WATCH':'OK';
    return {s,fin,vs,sl,b6,sd,wk,lp,risk,flag}; }).sort((a,b)=>b.risk-a.risk||(a.fin??9)-(b.fin??9));
  const prr=pr.map(z=>`<tr><td class="name">${esc(z.s)}</td>${hHeat(z.fin)}<td class="num">${z.vs==null?dash:hDelta(z.vs)}</td><td class="num">${z.sl==null?dash:hDelta(z.sl)}</td><td class="num">${z.b6} of ${last6.length}</td><td class="num">${z.sd==null?dash:pc(z.sd,1)}</td><td>${z.wk?HKN[z.wk.k]:dash}</td>${z.wk?hHeat(z.wk.v):'<td>–</td>'}<td class="num">${pc(z.lp,1)}</td><td class="num">${z.risk}</td><td class="ctr"><span class="chip ${z.flag==='HIGH'?'bad':z.flag==='WATCH'?'warn':'good'}">${z.flag}</span></td></tr>`);
  const l12=H.months.slice(-12), r12=H.rows.filter(r=>l12.includes(r.ym)), a6=H.months.slice(-6), b6=H.months.slice(-12,-6), allLost=HK.reduce((p,k)=>p+wr.reduce((q,r)=>q+r.lost[k],0),0)||1;
  const hl=HK.map(k=>{ const w=area(k), r12k=r12.filter(r=>r[k]!=null), a12=hAvg(r12k.map(r=>r[k])), sh=r12k.length?r12k.filter(r=>r[k]<1).length/r12k.length:null, d6=hAvg(H.rows.filter(r=>a6.includes(r.ym)).map(r=>r[k])), p6=hAvg(H.rows.filter(r=>b6.includes(r.ym)).map(r=>r[k])), dd=d6!=null&&p6!=null?d6-p6:null, ls=wr.reduce((q,r)=>q+r.lost[k],0)/allLost, stt=w==null?'No data':w<0.85?'Critical':w<1?'Below target':'OK';
    return `<tr><td class="name">${HKN[k]}</td>${hHeat(w)}${hHeat(a12)}<td class="num">${sh==null?dash:pc(sh,0)}</td><td class="num">${dd==null?dash:hDelta(dd)}</td><td class="num">${pc(ls,0)}</td><td class="ctr"><span class="chip ${stt==='Critical'?'bad':stt==='Below target'?'warn':'good'}">${stt}</span></td></tr>`; });
  return head('History · diagnostics','KPI diagnostics',ctl)
   +`<p class="note" style="margin:0 0 12px">Window: ${W.label} (${W.ms.length?hlab(W.ms[0])+' to '+hlab(W.ms[W.ms.length-1]):'no data'}). Achievement is the average % of target per month. Points lost = how much overall each KPI costs per month.</p>`
   +sec('KPI achievement','Store × KPI · green 100%+ · yellow 90% to 99.9% · red below 90%',tbl(['Store',...HK.map(k=>[HKN[k],'num']),['Overall','num'],['Final commission','num']],m1,{center:true}))
   +sec('Points lost per month','Overall % lost because a KPI is under 100% (weight × gap)',tbl(['Store',...HK.map(k=>[HKN[k],'num']),['Total lost','num']],m2,{center:true}))
   +sec('Top 10 leaks','Store × KPI combinations that cost the most overall',tbl(['#','Store','KPI',['Lost per month','num'],['Achievement','num'],['Share of all leakage','num']],lr,{k:[3,4]}))
   +sec('Problem detection','Risk score: final under 100% (2) + falling trend + 3 or more months under 100% in the last 6 + weakest KPI under 85% + 3% or more below the area. HIGH = 4+, WATCH = 2 to 3',tbl(['Store',['Final commission','num'],['Vs area','num'],['Trend per month','num'],['Months under 100% (last 6)','num'],['Volatility','num'],'Weakest KPI',['Weakest value','num'],['Lost per month','num'],['Risk score','num'],['Flag','']],prr,{k:[1,2]}))
   +sec('Area KPI health','Status: Critical under 85% · Below target under 100% · OK',tbl(['KPI',['Window average','num'],['Last 12 months','num'],['Store-months under 100%','num'],['Last 6 vs previous 6','num'],['Share of all leakage','num'],['Status','']],hl,{k:[1,2]})); }
/* ---- Store deep-dive ---- */
function viewDeep(){ hAuto(); const H=mhData(); if(!H) return hNone('Store deep-dive'); const s=H.stores.includes(UI.ddS)?UI.ddS:H.stores[0], L=H.latest, Y=+L.slice(0,4), mo=+L.slice(5,7), W=H.months.slice(-3);
  const m36=H.months.slice(), mine=H.rows.filter(r=>r.s===s), g=(m,k)=>((H.by[m]||{})[s]||{})[k]??null, aC=m=>hVal(H,m,'all','c');
  const rankOf=m=>{ const r=(H.by[m]||{})[s]; if(!r) return null; return 1+H.stores.filter(x=>(H.by[m][x]||{c:-9}).c>r.c+1e-12).length; };
  const ytd=histYtd(H,Y,mo,'c',s), ytdp=histYtd(H,Y-1,mo,'c',s), mm=m36.filter(m=>g(m,'c')!=null), best=mm.slice().sort((a,b)=>g(b,'c')-g(a,'c'))[0], worst=mm.slice().sort((a,b)=>g(a,'c')-g(b,'c'))[0];
  const wk=HK.map(k=>({k,v:hAvg(W.map(m=>g(m,k)))})).filter(z=>z.v!=null).sort((a,b)=>a.v-b.v)[0];
  const tiles=`<div class="tiles dash-4">${tile(`Final · ${hlab(L)}`,hPct(g(L,'c')),`rank ${rankOf(L)??'–'} of ${H.stores.length} · area ${hPct(aC(L))}`,'hero')}${tile(`${Y} so far`,hPct(ytd),`${ytdp==null?'no data last year':'last year '+pcs(ytdp,1)+' · '+sgn((ytd-ytdp)*100,1,'%')}`)}${tile('Best / worst month',best?`${hlab(best)} · ${pcs(g(best,'c'),1)}`:dash,worst?`worst ${hlab(worst)} · ${pcs(g(worst,'c'),1)}`:'')}${tile('Weakest KPI',wk?HKN[wk.k]:dash,wk?`${pcs(wk.v,1)} over the last ${W.length} months`:'')}</div>`;
  const mrows=m36.slice().reverse().filter(m=>(H.by[m]||{})[s]).map(m=>{ const r=H.by[m][s], a=aC(m), gp=r.c-a, rk=rankOf(m); return `<tr><td class="name">${hlab(m)}</td>${HK.map(k=>r[k]==null?'<td class="muted">–</td>':heat(r[k])).join('')}${heat(r.o)}${heat(r.c)}<td class="num">${pcs(a,1)}</td><td class="num">${hDelta(gp)}</td><td class="num">${rk}</td></tr>`; });
  const yrows=H.years.slice().reverse().map(y=>{ const rs=mine.filter(r=>r.y===y), all=H.rows.filter(r=>r.y===y), pv=hAvg(mine.filter(r=>r.y===y-1).map(r=>r.c)), c=hAvg(rs.map(r=>r.c)), a=hAvg(all.map(r=>r.c)); return `<tr><td class="name">${y}</td><td class="num">${new Set(rs.map(r=>r.ym)).size}</td>${HK.map(k=>hHeat(hAvg(rs.map(r=>r[k])))).join('')}${hHeat(hAvg(rs.map(r=>r.o)))}${hHeat(c)}<td class="num">${hPct(a)}</td><td class="num">${c!=null&&a!=null?hDelta(c-a):dash}</td><td class="num">${c!=null&&pv!=null?hDelta(c-pv):dash}</td></tr>`; });
  const c1=lineChart({labels:m36.map(hlab),series:[{name:s,vals:m36.map(m=>g(m,'c')),color:'var(--c1,#2563eb)',noDots:true,endDot:true},{name:'Area',vals:m36.map(aC),color:'var(--c3,#94a3b8)',dash:true,noDots:true}],every:Math.ceil(m36.length/8),h:230,refs:[{y:1,l:'100%'}]});
  const cols=['#2563eb','#16a34a','#d97706','#9333ea','#64748b'], c2=lineChart({labels:m36.map(hlab),series:HK.map((k,i)=>({name:HKN[k],vals:m36.map(m=>g(m,k)),color:cols[i],noDots:true})),every:Math.ceil(m36.length/8),h:230,refs:[{y:1,l:'100%'}]});
  return head('History · one store',esc(s),`<div class="ctrl">${sel('dd-s',H.stores.map(x=>[x,x]),s,'Store')}</div>`)+tiles
   +sec('Final commission vs the area','',`<div class="chart">${c1}</div><div class="legend">${legend([{name:s,color:'var(--c1,#2563eb)'},{name:'Area',color:'var(--c3,#94a3b8)'}])}</div>`)
   +sec('KPI achievement over time','',`<div class="chart">${c2}</div><div class="legend">${legend(HK.map((k,i)=>({name:HKN[k],color:cols[i]})))}</div>`)
   +sec(`Month by month · since ${hlab(H.months[0])}`,'Rank is among all stores that month (1 = best final commission)',tbl(['Month',...HK.map(k=>[HKN[k],'num']),['Overall','num'],['Final commission','num'],['Area final','num'],['Gap vs area','num'],['Rank','num']],mrows,{k:[6,7]}))
   +sec('Year by year','',tbl(['Year',['Months','num'],...HK.map(k=>[HKN[k],'num']),['Overall','num'],['Final commission','num'],['Area final','num'],['Gap vs area','num'],['Change vs last year','num']],yrows,{k:[7,8]})); }
/* ---- History data: upload the company Final file, one month at a time (admin only) ---- */
function hNext(H){ if(!H) return finalKey(); const y=+H.latest.slice(0,4), m=+H.latest.slice(5,7); return m===12?hym(y+1,1):hym(y,m+1); }
function hMonthFromName(nm){ return hMonthGuess(nm).ym; }
/* month of a file from its name: 2026-07, 07-2026, Jul 2026, July-26. A month name without a year gets the latest past one (guess = true, to be checked). */
function hMonthGuess(nm){ const t=String(nm||'').replace(/\.[a-z]+$/i,''), ok=(y,m)=>({ym:hym(+y,+m),guess:false}); let m=/(?<!\d)(20\d\d)[-_. ]?(0[1-9]|1[0-2])(?!\d)/.exec(t); if(m) return ok(m[1],m[2]);
  m=/(?<!\d)(?<!\d[-_.])(0?[1-9]|1[0-2])[-_.](20\d\d)(?!\d)/.exec(t); if(m) return ok(m[2],m[1]);
  const re=/(?<![a-z])(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])/i.exec(t); if(!re) return {ym:'',guess:false};
  const mo=MON.findIndex(x=>x.toLowerCase()===re[1].slice(0,3).toLowerCase())+1, rest=t.slice(re.index+re[1].length);
  let y=/^[-_. ']*(20\d\d)(?!\d)/.exec(rest)||/(?<!\d)(20\d\d)(?!\d)/.exec(t); if(y) return ok(y[1],mo);
  const now=new Date(), Y=now.getFullYear(); y=/^[-'](\d\d)(?!\d)/.exec(rest); if(y&&+y[1]>=23&&+y[1]<=Y%100) return ok(2000+(+y[1]),mo);
  return {ym:hym(mo<=now.getMonth()?Y:Y-1,mo),guess:true}; }
const hMonName=ym=>/^\d{4}-\d{2}$/.test(ym)?MON[+ym.slice(5,7)-1]+' '+ym.slice(0,4):'';
/* rows [{s,t,m,ach,fc}] from the company Final file -> history rows. Overall and Final commission are taken from the file. */
function hRowsFrom(list,ym){ const out=[]; let calc=0; const q=(a,b)=>b>0?a/b:0;
  list.forEach(x=>{ if(x.k){ out.push([ym,x.s,...x.k.map(v=>v==null?null:+v.toFixed(6)),x.k[4]==null?0:1,+x.ach.toFixed(6),+x.fc.toFixed(6),'Company report','']); return; } const t=x.t||{}, m=x.m||{}; const v=q((m.low||0)+(m.high||0)+(m.vf||0),(t.low||0)+(t.high||0)+(t.vf||0)), tt=q(m.term||0,t.term||0), hh=q(m.conn||0,t.conn||0), aa=q(m.adsl||0,t.adsl||0);
    let oo=x.ach, cc=x.fc; if(oo==null||cc==null){ calc++; const w=mhW(ym); if(oo==null) oo=v*w[1]+tt*w[2]+hh*w[3]+aa*w[4]; if(cc==null) cc=commission(oo); }
    out.push([ym,x.s,+v.toFixed(6),+tt.toFixed(6),+hh.toFixed(6),+aa.toFixed(6),null,0,+(+oo).toFixed(6),+(+cc).toFixed(6),'Final file','']); });
  return {rows:out,calc}; }
/* History needs the exact store: "Bagour Express Store" is Bagour, but "Banha" or "Shoubra Elkhima - 15 May St" are other stores */
const hKey=n=>NORMH(String(n==null?'':n).replace(/\b(hyper|express|store)\b/gi,' '));
function hStore(n){ const k=hKey(n); const d=k&&st.stores.find(d=>hKey(d.name)===k); return d?d.name:null; }
/* the company monthly report ("Stores View" sheet). Its group row changes between months (or is missing), so columns are found from the header row:
   Consumer Box = the unnamed column before the EPU "Points Target", EBU Box = the one before "Terminal Target", Overall = the one before "Final Commission" */
function parseMonthView(rows){
  let hi=-1, H=null; for(let i=0;i<Math.min(rows.length,8);i++){ const h=Array.from(rows[i]||[],NORMH); if(h.includes('store')&&h.includes('finalcommission')&&h.includes('adslmtdpct')){ hi=i; H=h; break; } }
  if(hi<0) return null;
  const t=H.indexOf('terminalmtdpct'), c=H.indexOf('finalcommission'), term=H.findIndex(x=>x==='terminaltarget'||x==='terminalamounttarget'), epu=H.indexOf('pointstarget',H.indexOf('pointstarget')+1); /* 1st = Consumer Voice, 2nd = EPU */
  const blank=i=>i>=0&&H[i]===''?i:-1;
  const I={s:H.indexOf('store'),p:H.indexOf('partner'),v:blank(epu-1),e:blank(term-1),t,h:t<0?-1:H.indexOf('pointsmtdpct',t),a:H.indexOf('adslmtdpct'),o:blank(c-1),c};
  const lost=[['v','Final Consumer Box'],['e','Final EBU Box'],['t','Terminal MTD %'],['h','At-Home points MTD %'],['o','Overall']].filter(x=>I[x[0]]<0).map(x=>x[1]);
  if(lost.length) return {error:'Columns not found in this report: '+lost.join(', ')};
  const num=v=>typeof v==='number'&&isFinite(v)?v:null, by={};
  rows.slice(hi+1).forEach(r=>{ if(!r) return; const s=hStore(r[I.s]); if(!s) return; const k=['v','t','h','a','e'].map(x=>num(r[I[x]])), o=num(r[I.o]), fc=num(r[I.c]); if(o==null||fc==null) return;
    const mine=I.p>=0&&/tawas/i.test(String(r[I.p])); if(by[s]&&!mine) return; by[s]={s,k,ach:o,fc}; });
  return {list:st.stores.map(d=>by[d.name]).filter(Boolean)}; }
/* one company file -> one month: the monthly report, or the Final file. Nothing else is guessed, so a wrong file never saves zeros */
function hParseBook(wb){ const rowsOf=nm=>XLSX.utils.sheet_to_json(wb.Sheets[nm],{header:1,defval:null}), names=wb.SheetNames.filter(nm=>wb.Sheets[nm]);
  for(const nm of names){ const m=parseMonthView(rowsOf(nm)); if(m){ if(m.error) throw new Error(m.error); return {list:m.list,un:[],noT:false}; } }
  if(names.some(nm=>NORMH(nm)==='storesview')) throw new Error('The layout of this monthly report is not recognised, nothing was read. Send this file to get it supported.');
  const sheets=[], un=new Set(), by={}, keep=matchStore; try{ matchStore=hStore; names.forEach(nm=>{ const cf=parseCompanyFinal(rowsOf(nm)); if(cf&&!cf.isAg) sheets.push(cf); }); } finally{ matchStore=keep; }
  if(!sheets.length) throw new Error('This is not the company monthly report or the Final file.');
  let noT=false; const has=x=>x.rows.some(q=>q.fc!=null)?0:1;
  sheets.sort((a,b)=>has(a)-has(b)).forEach(x=>{ x.unmatched.forEach(u=>un.add(u)); x.rows.forEach(q=>{ if(!by[q.s]) by[q.s]={s:q.s,t:q.t,m:q.m,ach:q.ach,fc:q.fc}; }); });
  return {list:st.stores.map(d=>by[d.name]).filter(Boolean),un:[...un],noT}; }
async function hReadFiles(files){ const got=[]; UI.hdBusy='…'; UI.hdMsg=''; route();
  let done=0; for(const f of files){ UI.hdBusy=(++done)+' of '+files.length; route(); await new Promise(ok=>setTimeout(ok,30)); const g=hMonthGuess(f.name), e={file:f.name,ym:g.ym,guess:g.guess,list:[],un:[],noT:false};
    try{ await loadXlsx(); const data=new Uint8Array(await f.arrayBuffer()), names=XLSX.read(data,{type:'array',bookSheets:true}).SheetNames||[], view=names.find(x=>NORMH(x)==='storesview'); const res=hParseBook(XLSX.read(data,view?{type:'array',sheets:[view]}:{type:'array'})); Object.assign(e,res); if(!e.list.length) e.err='None of the stores of this area was found in this file.'; }
    catch(x){ e.err=String(x.message||x); }
    got.push(e); }
  const old=(UI.hdUp&&UI.hdUp.files||[]).filter(o=>!got.some(n=>n.file===o.file));
  UI.hdUp={files:old.concat(got).sort((a,b)=>(a.ym||'9')<(b.ym||'9')?-1:1)}; UI.hdBusy=0; route(); }
/* files that can be saved: read fine, have a month, and no other file has the same month */
function hReady(){ const F=UI.hdUp&&UI.hdUp.files||[], n={}; F.forEach(e=>{ if(!e.err&&e.ym) n[e.ym]=(n[e.ym]||0)+1; }); return {F,n,ok:F.filter(e=>!e.err&&e.ym&&n[e.ym]===1),dup:Object.keys(n).filter(k=>n[k]>1)}; }
function hPreview(){ const M=st.mh, R=hReady(), F=R.F; if(!F.length) return '';
  const cards=F.map((e,i)=>{ const rm=`<button type="button" class="btn sm ghost" data-hdrm="${i}">Remove file</button>`;
    if(e.err) return `<div style="border:1px solid var(--line,#e2e8f0);border-radius:10px;padding:12px;margin-top:10px"><b style="overflow-wrap:anywhere">${esc(e.file)}</b><p class="miss" style="margin:6px 0">${esc(e.err)}</p>${rm}</div>`;
    const old=e.ym?M.rows.filter(r=>r[0]===e.ym).length:0, built=hRowsFrom(e.list,e.ym||hNext(mhData())), dup=e.ym&&R.n[e.ym]>1, miss=st.stores.filter(d=>!e.list.some(x=>x.s===d.name)).map(d=>d.name);
    const w=[]; if(dup) w.push(['miss',`Another file also has ${hMonName(e.ym)}. Change the month or remove one of them.`]); if(!e.ym) w.push(['miss','No month in the file name. Pick the month.']); if(e.guess&&e.ym) w.push(['miss',`The file name has no year, ${hMonName(e.ym)} was assumed. Check it.`]);
    const gone=e.ym?M.rows.filter(r=>r[0]===e.ym&&!e.list.some(x=>x.s===r[1])).map(r=>r[1]):[]; if(gone.length) w.push(['miss',`Saving replaces ${hMonName(e.ym)}. These stores are in it now and will be removed from that month: ${gone.join(', ')}`]);
    if(miss.length) w.push(['note','Not in this file: '+miss.join(', ')]); if(e.un.length) w.push(['note','Skipped, not stores of this area: '+e.un.slice(0,12).join(', ')+(e.un.length>12?' …':'')]);
    if(e.noT) w.push(['miss','This file has no targets, so the KPI percentages use the current targets.']); if(built.calc) w.push(['note',`${built.calc} store(s) had no Overall / Final commission in the file, so the app's own figures were used for them.`]);
    return `<div style="border:1px solid var(--line,#e2e8f0);border-radius:10px;padding:12px;margin-top:10px"><b style="overflow-wrap:anywhere">${esc(e.file)}</b>
    <div class="formrow" style="margin-top:8px"><label class="field">Month and year<input type="month" data-hdm="${i}" value="${esc(e.ym||'')}"></label><div class="field"><span class="muted">${e.ym?`<b>${hMonName(e.ym)}</b> · ${old?'already exists, will be replaced':'new month'} · ${e.list.length} stores`:e.list.length+' stores'}</span></div>${rm}</div>
    ${w.map(x=>`<p class="${x[0]}" style="margin:8px 0 0">${esc(x[1])}</p>`).join('')}
    <details data-hdd="${i}" ${F.length===1||e.open?'open':''} style="margin-top:8px"><summary class="note" style="cursor:pointer">Show the numbers</summary>${tbl(['Store',...HK.slice(0,built.rows.some(r=>r[6]!=null)?5:4).map(k=>[HKN[k],'num']),['Overall','num'],['Final commission','num']],built.rows.map(r=>`<tr><td class="name">${esc(r[1])}</td>${(built.rows.some(q=>q[6]!=null)?[2,3,4,5,6]:[2,3,4,5]).map(j=>r[j]==null?'<td class="num">'+dash+'</td>':heat(r[j])).join('')}<td class="num">${pc(r[8],1)}</td><td class="num">${pc(r[9],1)}</td></tr>`),{k:built.rows.some(r=>r[6]!=null)?[6,7]:[5,6]})}</details></div>`; }).join('');
  const n=R.ok.length, left=F.length-n, label=n===1?`${M.rows.some(r=>r[0]===R.ok[0].ym)?'Replace':'Add'} ${hMonName(R.ok[0].ym)}`:`Save ${n} months`;
  return `<h3 style="margin:16px 0 0">${F.length} file${F.length>1?'s':''} · ${n} ready to save</h3>${cards}<div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" id="hd-apply" ${n&&!R.dup.length?'':'disabled'}>${n?label:'Save'}</button><button type="button" class="btn" id="hd-cancel">Cancel</button>${left&&n&&!R.dup.length?`<span class="miss">${left} file(s) will not be saved</span>`:''}</div>`; }
function hUseFinal(){ const F=finalData(); if(!F) return; const list=Object.keys(F.stores).map(s=>({s,t:F.stores[s].t,m:F.stores[s].m,ach:F.stores[s].ach,fc:F.stores[s].fc})); const old=(UI.hdUp&&UI.hdUp.files||[]).filter(o=>o.ym!==finalKey()); UI.hdMsg=''; UI.hdUp={files:old.concat({file:'Final '+finalName()+' (already in the app)',ym:finalKey(),list,un:[],noT:false})}; route(); }
function viewHistData(){ hAuto(); const H=mhData(), M=st.mh; const stores=H?H.stores:[];
  const intro=`<p class="note" style="margin:0">Upload the company monthly report or the Final file here. You can select several files together, one file for each month. The month of each file is taken from its name and you can change it. A month that already exists is replaced. Overall and Final commission are read from the file as they are, nothing is calculated. Trends, KPI diagnostics and Store deep-dive update by themselves, and a new year starts its own comparison.</p>`;
  if(!M) return head('History','History data','')+sec('Monthly history','',intro+`<p style="margin:12px 0 0"><button type="button" class="btn primary" id="hd-load">Load the built-in history</button></p>`);
  const prev=UI.hdBusy?`<p class="note" style="margin:12px 0 0">Reading file ${UI.hdBusy}…</p>`:UI.hdUp?hPreview():UI.hdMsg?`<p class="ok" style="margin:12px 0 0">${esc(UI.hdMsg)}</p>`:'';
  const fin=finalData()?`<button type="button" class="btn" id="hd-fill">Use Final ${finalName()} already in the app</button>`:'';
  const up=sec('Add months from the Final files','',intro+`<div class="formrow" style="margin-top:12px"><label class="field">Excel file(s)<input type="file" id="hd-file" accept=".xlsx,.xls,.xlsm,.xlsb,.csv" multiple></label>${fin}</div>`+prev);
  const wrows=M.weights.slice().sort((a,b)=>a[0]<b[0]?-1:1).map((w,i)=>`<tr><td class="name"><input type="month" data-hw="${i}|0" value="${w[0]}"></td>${[1,2,3,4,5].map(j=>`<td class="num"><input type="number" step="1" style="width:70px" data-hw="${i}|${j}" value="${+(w[j]*100).toFixed(2)}"></td>`).join('')}<td class="num">${pc(w.slice(1).reduce((p,q)=>p+q,0),0)}</td><td><button type="button" class="btn sm" data-hwdel="${i}">Remove</button></td></tr>`);
  const fy=UI.hdY||'all', fm=UI.hdMo||'all', fs=UI.hdSt||'all', lim=UI.hdLimit||40;
  const list=(H?H.rows:[]).filter(r=>(fy==='all'||String(r.y)===fy)&&(fm==='all'||String(r.mo)===fm)&&(fs==='all'||r.s===fs)).sort((a,b)=>a.ym<b.ym?1:a.ym>b.ym?-1:stores.indexOf(a.s)-stores.indexOf(b.s));
  const drows=list.slice(0,lim).map(r=>`<tr><td class="name">${hlab(r.ym)}</td><td>${esc(r.s)}</td>${HK.map(k=>r[k]==null?'<td class="num">'+dash+'</td>':heat(r[k])).join('')}${heat(r.o)}${heat(r.c)}<td>${esc(r.q)}</td></tr>`);
  const mopts=[['all','All months'],...MON.map((m,i)=>[String(i+1),m])];
  return head('History','History data','')+up
   +sec('Data table',`${list.length} rows`,`<div class="ctrl" style="gap:10px;flex-wrap:wrap;margin-bottom:12px">${sel('hd-fy',[['all','All years'],...(H?H.years.slice().reverse().map(y=>[String(y),String(y)]):[])],fy,'Year')}${sel('hd-fm',mopts,fm,'Month')}${sel('hd-fs',[['all','All stores'],...stores.map(s=>[s,s])],fs,'Store')}<button type="button" class="btn sm" id="hd-delm">Delete the selected month</button></div>`+tbl(['Month','Store',...HK.map(k=>[HKN[k],'num']),['Overall','num'],['Final commission','num'],'Source'],drows,{k:[6,7]})+(list.length>lim?`<p style="margin:12px 0 0"><button type="button" class="btn" id="hd-more">Show more</button></p>`:''))
   +sec('KPI weights','Used only to work out the "Points lost" analysis in KPI diagnostics. They do not change Overall or Final commission. Each row applies from its month until the next row.',tbl(['Applies from',['Acquisition %','num'],['Smart Tech %','num'],['Connectivity %','num'],['ADSL %','num'],['Account / EPU %','num'],['Total','num'],''],wrows,{flat:true})+`<div class="ctrl" style="margin-top:12px"><button type="button" class="btn" id="hw-add">Add a weights row</button><button type="button" class="btn primary" id="hw-save">Save weights</button></div>`); }
function histBind(){ const $=id=>document.getElementById(id), on=(id,ev,f)=>{ const e=$(id); if(e) e[ev]=f; };
  on('tr-y','onchange',e=>{ UI.trY=e.target.value; route(); }); on('tr-p','onchange',e=>{ UI.trP=e.target.value; route(); }); on('tr-s','onchange',e=>{ UI.trS=e.target.value; route(); });
  on('kd-w','onchange',e=>{ UI.kdW=e.target.value; route(); }); on('dd-s','onchange',e=>{ UI.ddS=e.target.value; route(); });
  on('hd-load','onclick',()=>histLoad(false)); on('hd-more','onclick',()=>{ UI.hdLimit=(UI.hdLimit||40)+40; route(); });
  on('hd-fy','onchange',e=>{ UI.hdY=e.target.value; UI.hdLimit=40; route(); }); on('hd-fm','onchange',e=>{ UI.hdMo=e.target.value; UI.hdLimit=40; route(); }); on('hd-fs','onchange',e=>{ UI.hdSt=e.target.value; UI.hdLimit=40; route(); });
  on('hd-file','onchange',e=>{ const f=[...e.target.files]; if(f.length) hReadFiles(f); }); on('hd-fill','onclick',hUseFinal);
  document.querySelectorAll('[data-hdm]').forEach(i=>i.onchange=()=>{ const e=UI.hdUp.files[+i.dataset.hdm]; e.ym=i.value; e.guess=false; route(); });
  document.querySelectorAll('[data-hdrm]').forEach(b=>b.onclick=()=>{ UI.hdUp.files.splice(+b.dataset.hdrm,1); if(!UI.hdUp.files.length) UI.hdUp=null; route(); });
  document.querySelectorAll('[data-hdd]').forEach(d=>d.ontoggle=()=>{ const e=UI.hdUp&&UI.hdUp.files[+d.dataset.hdd]; if(e) e.open=d.open; });
  on('hd-cancel','onclick',()=>{ UI.hdUp=null; route(); });
  on('hd-apply','onclick',()=>{ const R=hReady(); if(!R.ok.length||R.dup.length) return; R.ok.forEach(e=>{ const b=hRowsFrom(e.list,e.ym); st.mh.rows=st.mh.rows.filter(r=>r[0]!==e.ym).concat(b.rows); b.rows.forEach(r=>{ if(!st.mh.stores.includes(r[1])) st.mh.stores.push(r[1]); }); });
    UI.hdUp=null; UI.hdMsg=R.ok.map(e=>hMonName(e.ym)).join(', ')+' saved'; save(); route(); });
  on('hd-delm','onclick',()=>{ const fy=UI.hdY, fm=UI.hdMo; if(!fy||fy==='all'||!fm||fm==='all'){ alert('Pick a year and a month in the filters first.'); return; } const m=hym(fy,+fm); if(!confirm('Delete all rows of '+hMonName(m)+'?')) return; st.mh.rows=st.mh.rows.filter(r=>r[0]!==m); save(); route(); });
  on('hw-add','onclick',()=>{ const H=mhData(); st.mh.weights.push([hNext(H),...mhW(hNext(H)).slice(1)]); save(); route(); });
  on('hw-save','onclick',()=>{ const ws=[]; const srt=st.mh.weights.slice().sort((a,b)=>a[0]<b[0]?-1:1); srt.forEach((w,i)=>{ const row=[w[0]]; for(let j=0;j<=5;j++){ const e=document.querySelector(`[data-hw="${i}|${j}"]`); if(!e) return; if(j===0) row[0]=e.value||w[0]; else row[j]=(+e.value||0)/100; } ws.push(row); }); st.mh.weights=ws; save(); route(); });
  document.querySelectorAll('[data-hwdel]').forEach(b=>b.onclick=()=>{ const srt=st.mh.weights.slice().sort((a,b)=>a[0]<b[0]?-1:1); if(srt.length<2) return; srt.splice(+b.dataset.hwdel,1); st.mh.weights=srt; save(); route(); });
  tnBind(); dhBind(); }

/* =============== TNPS History =============== */
const TQ=['Q1','Q2','Q3','Q4'];
function tnData(){ const T=st.tn; if(!T||!T.rows||!T.rows.length) return null; const months=[...new Set(T.rows.map(r=>r[0]))].sort(), years=[...new Set(months.map(m=>+m.slice(0,4)))].sort(), order=st.stores.map(s=>s.name), names=[...new Set(T.rows.map(r=>r[1]))], stores=[...order.filter(x=>names.includes(x)),...names.filter(x=>!order.includes(x))], by={};
  T.rows.forEach(r=>{ (by[r[0]]=by[r[0]]||{})[r[1]]=+r[2]; }); return {months,years,stores,by,bm:T.bm||{},qbm:T.qbm||{},latest:months[months.length-1]}; }
const tnArea=(D,ym)=>hAvg(D.stores.map(s=>(D.by[ym]||{})[s]));
const tnBm=(D,ym)=>D.bm[ym]!=null?+D.bm[ym]:null;
const tnSer=(D,Y,s)=>MON.map((_,i)=>{ const ym=hym(Y,i+1); return !D.by[ym]?null:(s==='all'?tnArea(D,ym):(D.by[ym][s]??null)); });
const tnBms=(D,Y)=>MON.map((_,i)=>tnBm(D,hym(Y,i+1)));
const tnBmAvg=(v,b)=>hAvg(b.filter((x,i)=>v[i]!=null&&x!=null));
const tnQ=(v,q)=>hAvg(v.slice(q*3,q*3+3)), tnQB=(v,b,q,D,Y)=>D.qbm[Y+'-Q'+(q+1)]??tnBmAvg(v.slice(q*3,q*3+3),b.slice(q*3,q*3+3));
const tnP=(v,d=0)=>v==null?dash:Math.round(v*100+1e-9)+'%', tnPts=(x)=>x==null?dash:`<span class="${x>=0?'plus':'minus'}">${sgn(x*100,0,'%')}</span>`;
const tnTd=(v,bm)=>v==null?'<td class="muted">–</td>':(bm==null?`<td class="num">${tnP(v)}</td>`:`<td class="heat ${v>=bm?'good':'bad'}">${tnP(v)}</td>`);
const tnStat=(v,bm)=>v==null||bm==null?dash:`<span class="chip ${v>=bm?'good':'bad'}">${v>=bm?'Above BM':'Below BM'}</span>`;
const SEGC={Star:'good',Recovering:'warn',Slipping:'warn',Watch:'warn','At risk':'bad'};
/* Built-in TNPS (tnps-seed.json). A new version replaces Jan-Nov 2026 once; other months you added stay. */
const TSEED_VER='2026-sheet-1';
function tnAuto(){ if(ADMIN&&!TNLOAD&&(!st.tn||st.tn.seedVer!==TSEED_VER)){ TNLOAD=true; tnLoad(true); } }
let TNLOAD=false;
async function tnLoad(silent){ try{ const r=await fetch('tnps-seed.json?v='+TSEED_VER,{cache:'no-cache'}); if(!r.ok) throw 0; const j=await r.json(); if(j.ver!==TSEED_VER) throw 0;
    const mine=k=>k<'2026-01'||k>'2026-11', old=st.tn||{}, bm={}, qbm={};
    Object.keys(old.bm||{}).filter(mine).forEach(k=>bm[k]=old.bm[k]); Object.keys(old.qbm||{}).filter(k=>!k.startsWith('2026-')).forEach(k=>qbm[k]=old.qbm[k]);
    st.tn={bm:Object.assign(bm,j.bm),rows:(old.rows||[]).filter(x=>mine(x[0])).concat(j.rows),qbm:Object.assign(qbm,j.qbm),seedVer:TSEED_VER}; TNLOAD=false; save(); route(); }catch(e){ TNLOAD=false; if(!silent) alert('Could not load tnps-seed.json'); } }
function tnCard(D,Y,s,li){ const v=tnSer(D,Y,s), b=tnBms(D,Y), n=v.filter(x=>x!=null).length, ytd=hAvg(v), bmy=D.qbm[Y+'-YTD']??tnBmAvg(v,b), lat=v[li], bl=b[li]??null;
  const ge=v.reduce((p,x,i)=>p+(x!=null&&b[i]!=null&&x>=b[i]?1:0),0), mom=li>0&&v[li]!=null&&v[li-1]!=null?v[li]-v[li-1]:null;
  const l3=li>=2?hAvg(v.slice(li-2,li+1)):null, p3=li>=5?hAvg(v.slice(li-5,li-2)):null, tr=l3!=null&&p3!=null?l3-p3:null, sd=hSd(v.filter(x=>x!=null).map(x=>x));
  const vol=n>=3?Math.sqrt(v.filter(x=>x!=null).reduce((p,x)=>p+(x-ytd)*(x-ytd),0)/n):null;
  let bi=null,wi=null; v.forEach((x,i)=>{ if(x==null) return; if(bi==null||x>v[bi]) bi=i; if(wi==null||x<v[wi]) wi=i; });
  const lastB=b.filter(x=>x!=null).slice(-1)[0], b12=b.map(x=>x??lastB), need=n&&n<12&&lastB!=null?(hAvg(b12)*12-v.reduce((p,x)=>p+(x||0),0))/(12-n):null;
  const P=lat!=null&&bl!=null?lat-bl:null, C=ytd!=null&&bmy!=null?ytd-bmy:null, T=l3!=null&&li>=2?l3-hAvg(b.slice(li-2,li+1).filter(x=>x!=null)):null;
  const seg=C==null||P==null||T==null?'':(C<0&&T<0)?'At risk':P<0?'Watch':C<0?'Recovering':T<0?'Slipping':'Star';
  return {s,v,b,n,ytd,bmy,C,ge,lat,bl,P,mom,l3,p3,tr,vol,bi,wi,need,seg}; }
function tnCtl(D){ return `<div class="ctrl" style="gap:10px;flex-wrap:wrap">${sel('tn-y',[['latest','Latest year'],...D.years.slice().reverse().map(y=>[String(y),String(y)])],UI.tnY||'latest','Year')}${sel('tn-s',[['all','All stores'],...D.stores.map(s=>[s,s])],UI.tnS||'all','Store')}</div>`; }
function viewTnps(){ tnAuto(); const D=tnData(); const adm='';
  if(!D) return head('History · TNPS','TNPS History','')+sec('No TNPS history yet','',`<p class="note" style="margin:0">${ADMIN?'Loading… if nothing appears, add the first month from TNPS data.':'The TNPS history will appear here once the admin adds it.'}</p>${ADMIN?'<p style="margin:10px 0 0"><a class="btn" href="#tnpsdata">Open TNPS data</a></p>':''}`)+adm;
  const Y=UI.tnY&&UI.tnY!=='latest'?+UI.tnY:+D.latest.slice(0,4), P=Y-1, s=UI.tnS&&D.stores.includes(UI.tnS)?UI.tnS:'all';
  const area=tnSer(D,Y,'all'), bms=tnBms(D,Y), areaP=tnSer(D,P,'all'), bmP=tnBms(D,P); let li=-1; area.forEach((x,i)=>{ if(x!=null) li=i; }); if(li<0) li=0;
  const A=tnCard(D,Y,'all',li), cards=D.stores.map(x=>tnCard(D,Y,x,li)), nA=area.filter(x=>x!=null).length;
  const prevYtd=hAvg(areaP.filter((x,i)=>area[i]!=null)), geN=m=>{ const ym=hym(Y,m+1), bm=tnBm(D,ym); const vs=D.stores.map(x=>(D.by[ym]||{})[x]).filter(x=>x!=null); return {c:bm==null?null:vs.filter(x=>x>=bm).length,n:vs.length}; };
  const g1=geN(li), g0=li>0?geN(li-1):{c:null,n:0};
  const tiles=`<div class="tiles dash-4">${tile(`Area TNPS · ${Y} so far`,tnP(A.ytd),`BM ${tnP(A.bmy)} · ${A.C==null?'–':sgn(A.C*100,1,'%')} vs BM · ${nA} month${nA===1?'':'s'}`,'hero')}${tile(`Same months ${P}`,tnP(prevYtd),prevYtd==null?'no data for that year':`change ${sgn((A.ytd-prevYtd)*100,1,'%')}`)}${tile(`Latest · ${MON[li]} ${Y}`,tnP(A.lat),`${A.P==null?'':sgn(A.P*100,1,'%')+' vs BM'}${A.mom==null?'':' · '+sgn(A.mom*100,1,'%')+' vs previous month'}`)}${tile(`Stores at or above BM · ${MON[li]}`,g1.c==null?dash:`${g1.c} <span class="muted" style="font-size:.55em;font-weight:400">of ${g1.n}</span>`,g0.c==null?'':`${g0.c} of ${g0.n} in ${MON[li-1]}`)}</div>`;
  const ch=lineChart({labels:MON,series:[{name:String(Y),vals:area,color:'var(--c1,#2563eb)'},{name:String(P),vals:areaP,color:'var(--c3,#94a3b8)',dash:true},{name:'BM',vals:bms,color:'#d97706',noDots:true,dash:true}],dots:true,h:240});
  const qrows=[...TQ.map((q,qi)=>{ const v=tnQ(area,qi), b=tnQB(area,bms,qi,D,Y); if(v==null) return ''; const sq=cards.map(c=>({s:c.s,v:tnQ(c.v,qi)})).filter(z=>z.v!=null).sort((x,y)=>y.v-x.v), ge=sq.filter(z=>z.v>=b).length, mge=area.slice(qi*3,qi*3+3).reduce((p,x,i)=>p+(x!=null&&bms[qi*3+i]!=null&&x>=bms[qi*3+i]?1:0),0), mn=area.slice(qi*3,qi*3+3).filter(x=>x!=null).length, pv=tnQ(areaP,qi);
      return `<tr><td class="name">${q}</td>${tnTd(v,b)}<td class="num">${tnP(b)}</td><td class="num">${tnPts(v-b)}</td><td class="ctr">${tnStat(v,b)}</td><td class="num">${ge} / ${sq.length}</td><td>${esc(sq[0].s)} (${tnP(sq[0].v)})</td><td>${esc(sq[sq.length-1].s)} (${tnP(sq[sq.length-1].v)})</td><td class="num">${mge} / ${mn}</td><td class="num">${pv==null?dash:tnPts(v-pv)}</td></tr>`; }),
    (()=>{ const sq=cards.filter(c=>c.ytd!=null).sort((x,y)=>y.ytd-x.ytd), ge=sq.filter(c=>c.ytd>=A.bmy).length; return `<tr><td class="name"><b>YTD</b></td>${tnTd(A.ytd,A.bmy)}<td class="num">${tnP(A.bmy)}</td><td class="num">${tnPts(A.C)}</td><td class="ctr">${tnStat(A.ytd,A.bmy)}</td><td class="num">${ge} / ${sq.length}</td><td>${esc(sq[0].s)} (${tnP(sq[0].ytd)})</td><td>${esc(sq[sq.length-1].s)} (${tnP(sq[sq.length-1].ytd)})</td><td class="num">${A.ge} / ${A.n}</td><td class="num">${prevYtd==null?dash:tnPts(A.ytd-prevYtd)}</td></tr>`; })()].filter(Boolean);
  const mrows=MON.map((m,i)=>{ const v=area[i]; if(v==null) return ''; const ym=hym(Y,i+1), g=geN(i), vs=D.stores.map(x=>({s:x,v:(D.by[ym]||{})[x]})).filter(z=>z.v!=null).sort((x,y)=>y.v-x.v), pv=areaP[i];
    return `<tr><td class="name">${m}</td>${tnTd(v,bms[i])}<td class="num">${tnP(bms[i])}</td><td class="num">${bms[i]==null?dash:tnPts(v-bms[i])}</td><td class="num">${i>0&&area[i-1]!=null?tnPts(v-area[i-1]):dash}</td><td class="num">${tnP(pv)}</td><td class="num">${pv==null?dash:tnPts(v-pv)}</td><td class="ctr">${tnStat(v,bms[i])}</td><td class="num">${g.c==null?dash:g.c+' / '+g.n}</td><td>${esc(vs[0].s)} (${tnP(vs[0].v)})</td><td>${esc(vs[vs.length-1].s)} (${tnP(vs[vs.length-1].v)})</td></tr>`; }).filter(Boolean);
  const rk=[...cards].filter(c=>c.ytd!=null).sort((x,y)=>y.ytd-x.ytd).map((c,i)=>[c.s,i+1]), rkm=Object.fromEntries(rk);
  const crow=cards.slice().sort((x,y)=>(y.ytd??-1)-(x.ytd??-1)).map(c=>`<tr${c.s===s?' style="background:rgba(37,99,235,.10)"':''}><td class="name">${esc(c.s)}</td>${TQ.map((q,qi)=>tnTd(tnQ(c.v,qi),tnQB(c.v,bms,qi,D,Y))).join('')}${tnTd(c.ytd,c.bmy)}${tnTd(c.lat,c.bl)}<td class="num">${c.ytd==null||A.ytd==null?dash:tnPts(c.ytd-A.ytd)}</td><td class="num">${rkm[c.s]||'–'}</td></tr>`);
  const srow=cards.slice().sort((x,y)=>(y.ytd??-1)-(x.ytd??-1)).map(c=>`<tr${c.s===s?' style="background:rgba(37,99,235,.10)"':''}><td class="name">${esc(c.s)}</td>${tnTd(c.ytd,c.bmy)}<td class="num">${c.C==null?dash:tnPts(c.C)}</td><td class="num">${c.ge} / ${c.n}</td>${tnTd(c.lat,c.bl)}<td class="num">${tnPts(c.mom)}</td><td class="num">${tnP(c.l3)}</td><td class="num">${tnP(c.p3)}</td><td class="num">${tnPts(c.tr)}</td><td class="num">${c.vol==null?dash:(c.vol*100).toFixed(0)+'%'}</td><td>${c.bi==null?dash:MON[c.bi]+' ('+tnP(c.v[c.bi])+')'}</td><td>${c.wi==null?dash:MON[c.wi]+' ('+tnP(c.v[c.wi])+')'}</td><td class="num">${c.need==null?(c.n>=12?dash:dash):c.need>1?'Not reachable':c.need<0?'Already secured':tnP(c.need)}</td><td class="ctr">${c.seg?`<span class="chip ${SEGC[c.seg]}">${c.seg}</span>`:dash}</td></tr>`);
  /* a store picked in the filter: the tiles, the top chart, the quarterly and monthly tables all show that store against the Area */
  const one=s!=='all', sc=one?cards.find(c=>c.s===s):null, sP=one?tnSer(D,P,s):null;
  const rankAt=m=>{ const ym=hym(Y,m+1), v=(D.by[ym]||{})[s]; if(v==null) return null; const all=D.stores.map(x=>(D.by[ym]||{})[x]).filter(x=>x!=null); return {r:1+all.filter(x=>x>v+1e-12).length,n:all.length}; };
  const qRank=qi=>{ const all=cards.map(c=>tnQ(c.v,qi)).filter(x=>x!=null), v=tnQ(sc.v,qi); return 1+all.filter(x=>x>v+1e-12).length+' of '+all.length; };
  let top='', sv='';
  if(one){ const py=hAvg(sP.filter((x,i)=>sc.v[i]!=null)), rk1=rankAt(li), vsA=sc.lat==null||A.lat==null?null:sc.lat-A.lat;
    const t2=`<div class="tiles dash-4">${tile(`${esc(s)} · ${Y} so far`,tnP(sc.ytd),`BM ${tnP(sc.bmy)} · ${sc.C==null?'–':sgn(sc.C*100,1,'%')} vs BM · ${sc.n} month${sc.n===1?'':'s'}`,'hero')}${tile(`Same months ${P}`,tnP(py),py==null?'no data for that year':`change ${sgn((sc.ytd-py)*100,1,'%')}`)}${tile(`Latest · ${MON[li]} ${Y}`,tnP(sc.lat),`${sc.P==null?'':sgn(sc.P*100,1,'%')+' vs BM'}${sc.mom==null?'':' · '+sgn(sc.mom*100,1,'%')+' vs previous month'}`)}${tile(`Rank · ${MON[li]}`,rk1?`${rk1.r} <span class="muted" style="font-size:.55em;font-weight:400">of ${rk1.n}</span>`:dash,`Area ${tnP(A.lat)}${vsA==null?'':' · '+sgn(vsA*100,1,'%')+' vs Area'}`)}</div>`;
    const ser=[{name:s,vals:sc.v,color:'var(--c1,#2563eb)'},{name:'Area',vals:area,color:'var(--c3,#94a3b8)',dash:true,noDots:true},{name:'BM',vals:bms,color:'#d97706',noDots:true,dash:true}]; if(sP.some(x=>x!=null)) ser.push({name:s+' '+P,vals:sP,color:'#9333ea',dash:true,noDots:true});
    const q1=TQ.map((q,qi)=>{ const v=tnQ(sc.v,qi); if(v==null) return ''; const b=tnQB(area,bms,qi,D,Y), ar=tnQ(area,qi), pv=tnQ(sP,qi); return `<tr><td class="name">${q}</td>${tnTd(v,b)}<td class="num">${tnP(b)}</td><td class="num">${tnPts(v-b)}</td><td class="ctr">${tnStat(v,b)}</td><td class="num">${tnP(ar)}</td><td class="num">${ar==null?dash:tnPts(v-ar)}</td><td class="num">${qRank(qi)}</td><td class="num">${pv==null?dash:tnPts(v-pv)}</td></tr>`; }).filter(Boolean);
    if(sc.ytd!=null) q1.push(`<tr><td class="name"><b>YTD</b></td>${tnTd(sc.ytd,sc.bmy)}<td class="num">${tnP(sc.bmy)}</td><td class="num">${tnPts(sc.C)}</td><td class="ctr">${tnStat(sc.ytd,sc.bmy)}</td><td class="num">${tnP(A.ytd)}</td><td class="num">${A.ytd==null?dash:tnPts(sc.ytd-A.ytd)}</td><td class="num">${1+cards.filter(c=>c.ytd!=null&&c.ytd>sc.ytd+1e-12).length} of ${cards.filter(c=>c.ytd!=null).length}</td><td class="num">${py==null?dash:tnPts(sc.ytd-py)}</td></tr>`);
    const m1=MON.map((m,i)=>{ const v=sc.v[i]; if(v==null) return ''; const r=rankAt(i); return `<tr><td class="name">${m}</td>${tnTd(v,bms[i])}<td class="num">${tnP(bms[i])}</td><td class="num">${bms[i]==null?dash:tnPts(v-bms[i])}</td><td class="num">${i>0&&sc.v[i-1]!=null?tnPts(v-sc.v[i-1]):dash}</td><td class="num">${tnP(area[i])}</td><td class="num">${tnPts(v-area[i])}</td><td class="num">${r.r} of ${r.n}</td><td class="ctr">${tnStat(v,bms[i])}</td><td class="num">${sP[i]==null?dash:tnPts(v-sP[i])}</td></tr>`; }).filter(Boolean);
    top=t2+sec(`${esc(s)} vs Area · ${Y}`,'Store against the Area and the benchmark. Differences are in % points.',`<div class="chart">${lineChart({labels:MON,series:ser,dots:true,h:240})}</div><div class="legend">${legend(ser.map(x=>({name:x.name,color:x.color})))}</div>`)
      +sec(`Quarterly and YTD · ${esc(s)}`,'Green = at or above the benchmark, red = below it.',tbl(['Period',['Store TNPS','num'],['BM','num'],['Vs BM','num'],['Status',''],['Area','num'],['Vs Area','num'],['Rank','num'],['Vs last year','num']],q1,{k:[1,2,3]}))
      +sec(`Monthly · ${esc(s)}`,'',tbl(['Month',['Store TNPS','num'],['BM','num'],['Vs BM','num'],['Vs previous month','num'],['Area','num'],['Vs Area','num'],['Rank','num'],['Status',''],['Vs last year','num']],m1,{k:[1,2,3]})); }
  else { top=tiles+sec(`Area TNPS · ${Y} vs ${P}`,'Average of the stores each month. Differences are in % points.',`<div class="chart">${ch}</div><div class="legend">${legend([{name:String(Y),color:'var(--c1,#2563eb)'},{name:String(P),color:'var(--c3,#94a3b8)'},{name:'BM',color:'#d97706'}])}</div>`)
      +sec('Quarterly and YTD · Area','Average of the months that have data. Green = at or above the benchmark, red = below it.',tbl(['Period',['Area TNPS','num'],['BM','num'],['Vs BM','num'],['Status',''],['Stores at or above BM','num'],'Best store','Lowest store',['Months at or above BM','num'],['Vs last year','num']],qrows,{k:[1,2,3]}))
      +sec('Monthly · Area','',tbl(['Month',['Area TNPS','num'],['BM','num'],['Vs BM','num'],['Vs previous month','num'],['Last year','num'],['Vs last year','num'],['Status',''],['Stores at or above BM','num'],'Best store','Lowest store'],mrows,{k:[1,2,3]}));
    sv=sec(`Heat map · ${Y}`,'TNPS by store and month · green = at or above the benchmark, red = below it',tbl(['Store',...MON.map((m,i)=>[m,'num']),['YTD','num']],cards.map(c=>`<tr><td class="name">${esc(c.s)}</td>${c.v.map((v,i)=>tnTd(v,bms[i])).join('')}${tnTd(c.ytd,c.bmy)}</tr>`),{center:true})); }
  const yrows=D.years.slice().reverse().map(y=>{ const v=tnSer(D,y,s), b=tnBms(D,y), a=hAvg(v), bb=tnBmAvg(v,b), pv=hAvg(tnSer(D,y-1,s).filter((x,i)=>v[i]!=null)), ge=v.reduce((p,x,i)=>p+(x!=null&&b[i]!=null&&x>=b[i]?1:0),0); return `<tr><td class="name">${y}</td><td class="num">${v.filter(x=>x!=null).length}</td>${tnTd(a,bb)}<td class="num">${tnP(bb)}</td><td class="num">${a!=null&&bb!=null?tnPts(a-bb):dash}</td><td class="num">${ge}</td><td class="num">${a!=null&&pv!=null?tnPts(a-pv):dash}</td></tr>`; });
  return head('History · TNPS','TNPS History',tnCtl(D))+top
   +sec('Store comparison','Quarters, YTD and latest month · ranked by YTD',tbl(['Store',...TQ.map(q=>[q,'num']),['YTD','num'],[`Latest (${MON[li]})`,'num'],['YTD vs Area','num'],['YTD rank','num']],crow,{k:[5,6]}))
   +sec('Store scorecard','Momentum and consistency · trend = last 3 months average minus the 3 months before · segment: Star, Slipping, Recovering, Watch, At risk',tbl(['Store',['YTD','num'],['Vs BM','num'],['Months at or above BM','num'],['Latest','num'],['Vs previous month','num'],['Last 3 months','num'],['Previous 3 months','num'],['Trend','num'],['Volatility','num'],'Best month','Worst month',['Needed rest of year','num'],['Segment','']],srow,{k:[1,2,4]}))
   +sv
   +sec('Year by year',s==='all'?'Area':esc(s),tbl(['Year',['Months','num'],['Average TNPS','num'],['Average BM','num'],['Vs BM','num'],['Months at or above BM','num'],['Vs previous year','num']],yrows,{k:[2,3]}))+adm; }
function viewTnpsData(){ tnAuto(); const D=tnData(); return head('History · TNPS','TNPS data','')+tnEntry(D)+(D?sec('Months saved','Pick one in the box above to edit it',tbl(['Month',['Benchmark','num'],['Stores with data','num'],['Area TNPS','num']],D.months.slice().reverse().map(m=>`<tr><td class="name">${hMonName(m)}</td><td class="num">${tnP(D.bm[m])}</td><td class="num">${Object.keys(D.by[m]).length}</td><td class="num">${tnP(tnArea(D,m))}</td></tr>`),{k:[1,2]})):''); }
function tnEntry(D){ const nx=D?(()=>{ const y=+D.latest.slice(0,4), m=+D.latest.slice(5,7); return m===12?hym(y+1,1):hym(y,m+1); })():hym(new Date().getFullYear(),1), ym=UI.tnM||nx, stores=[...st.stores.map(s=>s.name),...(D?D.stores.filter(x=>!st.stores.some(q=>q.name===x)):[])], ex=D&&D.by[ym]||{}, bm=D&&D.bm[ym]!=null?D.bm[ym]:(D?D.bm[D.latest]:0.62);
  const grid=tbl(['Store',['TNPS %','num']],stores.map(s=>`<tr><td class="name">${esc(s)}</td><td class="num"><input type="number" step="0.01" inputmode="decimal" data-tn="${esc(s)}" value="${ex[s]==null?'':+(ex[s]*100).toFixed(2)}" style="width:96px"></td></tr>`),{flat:true});
  return sec('Add or replace a month','Type each store TNPS as a % (62.5 = 62.5%) and the benchmark for that month. Saving a month that already exists replaces it. A new year starts its own comparison by itself.',`<div class="formrow" style="margin-bottom:12px"><label class="field">Month and year<input type="month" id="tn-m" value="${ym}"></label><label class="field">Benchmark %<input type="number" step="0.1" id="tn-bm" value="${bm==null?'':+(bm*100).toFixed(2)}"></label></div>${grid}<p class="note" style="margin:14px 0 8px">Quarter and YTD benchmark for ${ym.slice(0,4)} (optional). Leave empty to use the average of the monthly benchmarks.</p><div class="formrow">${['Q1','Q2','Q3','Q4','YTD'].map(q=>`<label class="field">${q} %<input type="number" step="0.1" data-tq="${q}" value="${D&&D.qbm[ym.slice(0,4)+'-'+q]!=null?+(D.qbm[ym.slice(0,4)+'-'+q]*100).toFixed(2):''}"></label>`).join('')}</div><div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" id="tn-save">Save ${esc(hMonName(ym))}</button>${D&&D.months.includes(ym)?'<button type="button" class="btn" id="tn-del">Delete this month</button>':''}<span class="muted" id="tn-msg"></span></div>`); }
function tnBind(){ const $=id=>document.getElementById(id), on=(id,ev,f)=>{ const e=$(id); if(e) e[ev]=f; };
  on('tn-y','onchange',e=>{ UI.tnY=e.target.value; route(); }); on('tn-s','onchange',e=>{ UI.tnS=e.target.value; route(); }); on('tn-m','onchange',e=>{ UI.tnM=e.target.value; route(); });
  on('tn-save','onclick',()=>{ const ym=$('tn-m').value, bm=$('tn-bm').value; if(!/^\d{4}-\d{2}$/.test(ym)){ $('tn-msg').textContent='Pick a month first.'; return; } if(bm===''){ $('tn-msg').textContent='Type the benchmark.'; return; }
    const rows=[]; document.querySelectorAll('[data-tn]').forEach(e=>{ if(e.value!=='') rows.push([ym,e.dataset.tn,+(+e.value/100).toFixed(6)]); }); if(!rows.length){ $('tn-msg').textContent='Type at least one store.'; return; }
    st.tn=st.tn||{bm:{},rows:[]}; st.tn.rows=st.tn.rows.filter(r=>r[0]!==ym).concat(rows); st.tn.bm[ym]=+(+bm/100).toFixed(6); st.tn.qbm=st.tn.qbm||{}; document.querySelectorAll('[data-tq]').forEach(e=>{ const k=ym.slice(0,4)+'-'+e.dataset.tq; if(e.value==='') delete st.tn.qbm[k]; else st.tn.qbm[k]=+(+e.value/100).toFixed(6); }); UI.tnM=null; save(); route(); });
  on('tn-del','onclick',()=>{ const ym=$('tn-m').value; if(!confirm('Delete '+hMonName(ym)+'?')) return; st.tn.rows=st.tn.rows.filter(r=>r[0]!==ym); delete st.tn.bm[ym]; UI.tnM=null; save(); route(); }); }

/*DH*//* =============== Day by day, from the saved RPM snapshots (every company report and every day of sales is saved in History) =============== */
const dhMon=d=>d.slice(0,7), dhMonLbl=m=>MON[+m.slice(5,7)-1]+' '+m.slice(0,4);
function dhMonths(){ const s=new Set(HIST.filter(h=>SSn(h)||(h.s&&h.s.a)).map(h=>dhMon(h.d))); s.add(dhMon(lastDate())); return [...s].sort(); }
function dhMonth(){ const ms=dhMonths(); return ms.includes(UI.dhM)?UI.dhM:ms[ms.length-1]; }
const dhStoreDays=m=>HIST.filter(h=>SSn(h)&&dhMon(h.d)===m).sort((a,b)=>a.d<b.d?-1:1);
const dhAgentDays=m=>HIST.filter(h=>h.s&&h.s.a&&dhMon(h.d)===m).sort((a,b)=>a.d<b.d?-1:1);
function dhWin(len,off){ const W=innerWidth<430?4:innerWidth<700?6:innerWidth<1000?9:14, end=Math.max(Math.min(W,len),len-(off||0)), start=Math.max(0,end-W); return {s:start,e:end,W,more:start>0,later:end<len}; }
const dhLast2=v=>{ const a=v.filter(x=>x!=null); return a.length>=2&&v[v.length-1]!=null?[a[a.length-2],a[a.length-1]]:null; };
function dhPager(w,total,id){ return total<=w.W?'':`<div class="ctrl" style="margin:0 0 10px;gap:8px"><button type="button" class="btn sm" id="${id}-prev" ${w.more?'':'disabled'}>◀ Earlier days</button><button type="button" class="btn sm" id="${id}-next" ${w.later?'':'disabled'}>Later days ▶</button><span class="muted">${n(w.e-w.s)} of ${n(total)} days</span></div>`; }
const dhShort=d=>+d.slice(8)+' '+MON[+d.slice(5,7)-1];
/* cmp = {a,b,ia,ib}: two chosen days of the month (indexes into all saved days). Without it the Diff is the latest day against the one before. */
const dhHead=(days,lastD,first,cmp)=>`<thead><tr><th class="nm">${first}</th>${days.map(d=>`<th class="${d===lastD?'cur':''}${cmp&&(d===cmp.a||d===cmp.b)?' pick':''}">${+d.slice(8)} <small>${MON[+d.slice(5,7)-1]}</small></th>`).join('')}<th class="dl">Diff${cmp?` <small style="display:block;white-space:nowrap">${+cmp.a.slice(8)}→${+cmp.b.slice(8)}</small>`:''}</th></tr></thead>`;
const dhPairOf=(v,cmp)=>cmp?(v[cmp.ia]!=null&&v[cmp.ib]!=null&&cmp.ia!==cmp.ib?[v[cmp.ia],v[cmp.ib]]:null):dhLast2(v);
function dhCompare(dates){ const L=dates.length-1; if(L<1) return null; let a=L-1,b=L; const c=UI.dhCmp;
  if(c==='w'){ const t=new Date(dates[L]+'T00:00:00Z'); t.setUTCDate(t.getUTCDate()-7); const lim=t.toISOString().slice(0,10); a=0; dates.forEach((d,i)=>{ if(d<=lim) a=i; }); }
  else if(c){ const i=dates.indexOf(c.a), j=dates.indexOf(c.b); if(i>=0) a=i; if(j>=0) b=j; if(a>b){ const x=a; a=b; b=x; } }
  return {a:dates[a],b:dates[b],ia:a,ib:b,dates}; }
/* the chosen days are always shown, taking the place of the oldest other days when they fall outside the window */
function dhCols(dates,w,cmp){ let ix=[]; for(let i=w.s;i<w.e;i++) ix.push(i); if(!cmp) return ix; const keep=[cmp.ia,cmp.ib], size=ix.length;
  keep.forEach(i=>{ if(!ix.includes(i)) ix.push(i); }); ix.sort((x,y)=>x-y); while(ix.length>Math.max(size,2)){ const k=ix.findIndex(i=>!keep.includes(i)); if(k<0) break; ix.splice(k,1); } return ix; }
function dhCmpBar(cmp){ if(!cmp) return ''; const opts=v=>cmp.dates.slice().reverse().map(d=>`<option value="${d}" ${d===v?'selected':''}>${dhShort(d)}</option>`).join('');
  return `<div class="ctrl dhcmp" style="margin:0 0 10px;gap:8px;flex-wrap:wrap;align-items:center"><b>Compare</b><label>From <select class="dh-from">${opts(cmp.a)}</select></label><label>To <select class="dh-to">${opts(cmp.b)}</select></label><button type="button" class="btn sm dh-2" aria-pressed="${!UI.dhCmp}">Last 2 days</button><button type="button" class="btn sm dh-7" aria-pressed="${UI.dhCmp==='w'}">Last 7 days</button></div>`; }
const dhDelta=(v,cmp)=>{ const p=dhPairOf(v,cmp); if(!p) return `<td class="dl">${dash}</td>`; const x=(p[1]-p[0])*100, r=Math.round(x+1e-9); return `<td class="dl ${r>0?'plus':r<0?'minus':''}">${r===0?'0':sgn(x,0,'')}</td>`; };
function dhMatrix(rows,days,lastD,first,cnt,cmp){ /* rows: [{nm,sub,v:[per day],all:[all days of the month]}] */
  const body=rows.map(r=>`<tr><td class="nm">${esc(r.nm)}${r.sub?`<small>${esc(r.sub)}</small>`:''}</td>${r.v.map(v=>v==null?'<td class="mxe"></td>':heat(v)).join('')}${dhDelta(r.all,cmp)}</tr>`).join('');
  const cr=cnt?[['bad','Below 90%',v=>v<0.9],['warn','90% to 99.9%',v=>v>=0.9&&v<1],['good','100%+',v=>v>=1]].map(([c,l,f])=>`<tr class="cnt ${c}"><td class="nm">${l}</td>${days.map((d,i)=>`<td>${n(rows.filter(r=>r.v[i]!=null&&f(r.v[i])).length)}</td>`).join('')}<td class="dl"></td></tr>`).join(''):'';
  const ds2=rows.map(r=>dhPairOf(r.all,cmp)).filter(Boolean).map(p=>(p[1]-p[0])*100), sm=ds2.reduce((x,y)=>x+y,0), up=ds2.filter(x=>Math.round(x+1e-9)>0).length, dn=ds2.filter(x=>Math.round(x+1e-9)<0).length, rs=Math.round(sm+1e-9);
  const sr=ds2.length?`<tr class="cnt sum"><td class="nm">Net change <small>sum of Diff, in % points</small></td>${days.map(()=>'<td></td>').join('')}<td class="dl ${rs>0?'plus':rs<0?'minus':''}">${rs===0?'0':sgn(sm,0,'')}</td></tr>${[['Up','plus',up,'\u25B2'],['Down','minus',dn,'\u25BC']].map(([l,c,v,a])=>`<tr class="cnt sum2"><td class="nm">${l} <small>${first==='Store'?'stores':'agents'} ${cmp?dhShort(cmp.b)+' vs '+dhShort(cmp.a):'vs the day before'}</small></td>${days.map(()=>'<td></td>').join('')}<td class="dl ${c}">${n(v)}${a}</td></tr>`).join('')}`:'';
  return `<table class="mx">${dhHead(days,lastD,first,cmp)}<tbody>${body}${cr}${sr}</tbody></table>`; }
function dhMonthCtl(extra){ const ms=dhMonths(); return `<div class="ctrl" style="gap:10px;flex-wrap:wrap">${sel('dh-m',ms.slice().reverse().map(x=>[x,dhMonLbl(x)]),dhMonth(),'Month')}${extra||''}</div>`; }
const dhNone=(t,ey)=>head(ey,t,dhMonthCtl())+sec('No saved reports yet','',`<p class="note" style="margin:0">Every company report and every day of sales is saved automatically. They appear here once the first one is saved for this month.</p>`);
function viewStoreDays(){ const m=dhMonth(), snaps=dhStoreDays(m); if(!snaps.length) return dhNone('Stores by day','Stores · day by day');
  const last=snaps[snaps.length-1], prev=snaps.length>1?snaps[snaps.length-2]:null, g=(h,s,k)=>h&&h.s.s[s]?h.s.s[s][k]/1000:null;
  const rank=st.stores.filter(x=>last.s.s[x.name]).map(x=>({x,o:g(last,x.name,'o'),c:g(last,x.name,'c'),po:g(prev,x.name,'o'),pc:g(prev,x.name,'c')})).sort((a,b)=>b.c-a.c||b.o-a.o);
  const dc=(a,b)=>a!=null&&b!=null?diffCell((a-b)*100,0,'%',dash):`<td class="num">${dash}</td>`;
  const rk=tbl(['#','Store',['Overall','num'],['Final commission','num'],['Overall vs previous','num'],['Commission vs previous','num']],rank.map((r,i)=>`<tr><td>${i+1}</td><td class="name">${stBadge({rank:i+1})}${esc(r.x.name)}</td>${heat(r.o)}${heat(r.c)}${dc(r.o,r.po)}${dc(r.c,r.pc)}</tr>`),{k:[2,3]});
  const w=dhWin(snaps.length,UI.dhOffS), cmp=dhCompare(snaps.map(h=>h.d)), cols=dhCols(snaps.map(h=>h.d),w,cmp), days=cols.map(i=>snaps[i].d), mk=k=>st.stores.filter(x=>snaps.some(h=>h.s.s[x.name])).map(x=>({nm:x.short||x.name,v:cols.map(i=>g(snaps[i],x.name,k)),all:snaps.map(h=>g(h,x.name,k))}));
  const pg=dhPager(w,snaps.length,'dh');
  return head('Stores · day by day','Stores by day',dhMonthCtl())
   +sec(`Stores – ranked by final commission`,`As of ${dl2(last.d)}${prev?` · changes against the previous report of ${dl2(prev.d)} (in % points)`:' · no earlier report this month to compare with'} · ★ = top 3 stores`,rk)
   +sec('Overall by day',`Cumulative for the month at the end of each saved day · green 100%+ · yellow 90% to 99.9% · red below 90% · Diff = ${cmp?dhShort(cmp.b)+' against '+dhShort(cmp.a):'latest day against the one before'}, in % points`,dhCmpBar(cmp)+pg+dhMatrix(mk('o'),days,last.d,'Store',true,cmp))
   +sec('Final commission by day',`Same days, the final commission of each store · Diff = ${cmp?dhShort(cmp.b)+' against '+dhShort(cmp.a):'latest day against the one before'}, in % points`,dhCmpBar(cmp)+pg+dhMatrix(mk('c'),days,last.d,'Store',true,cmp)); }
function dhPrevAgent(upto){ let p=null; HIST.forEach(h=>{ if(h.s&&h.s.a&&h.d<upto&&dhMon(h.d)===dhMon(upto)) p=h; }); return p; }
function viewAgentsDays(){ const m=dhMonth(), snaps=dhAgentDays(m); if(!snaps.length) return dhNone('Agents by day','People · day by day');
  const AG=computeAgents(), K=UI.adK==='c'?1:0, sf=UI.adStore||'all', q=(UI.adQ||'').toLowerCase(), lim=UI.adLimit||20, last=snaps[snaps.length-1];
  const w=dhWin(snaps.length,UI.dhOffA), days=snaps.slice(w.s,w.e).map(h=>h.d), val=(h,a)=>h.s.a[a.key]?h.s.a[a.key][K]/1000:null;
  let rows=AG.list.filter(a=>(sf==='all'||a.s===sf)&&a.n.toLowerCase().includes(q)&&snaps.some(h=>h.s.a[a.key])).map(a=>({a,nm:a.n,sub:(byName(a.s)||{}).short||a.s,v:snaps.slice(w.s,w.e).map(h=>val(h,a)),all:snaps.map(h=>val(h,a))}));
  const lv=r=>r.all[r.all.length-1]; rows.sort((x,y)=>(lv(y)??-1)-(lv(x)??-1)||x.nm.localeCompare(y.nm));
  const ctrl=dhMonthCtl(sel('ad-k',[['o','Overall'],['c','Final commission']],K?'c':'o','Show')+sel('ad-store',[['all','All stores'],...st.stores.map(d=>[d.name,d.name])],sf,'Store')+`<input type="text" id="ad-q" placeholder="Search agent" value="${esc(UI.adQ||'')}" aria-label="Search agent">`);
  const g3=rows.filter(r=>lv(r)!=null), cnt=[g3.filter(r=>lv(r)<0.9).length,g3.filter(r=>lv(r)>=0.9&&lv(r)<1).length,g3.filter(r=>lv(r)>=1).length];
  const tiles=`<div class="tiles dash-4">${tile('Agents',n(g3.length),`saved ${dl2(last.d)}`)}${tile('Below 90%',`<span class="tv-bad">${n(cnt[0])}</span>`,'red')}${tile('90% to 99.9%',`<span class="tv-warn">${n(cnt[1])}</span>`,'yellow')}${tile('100%+',`<span class="tv-good">${n(cnt[2])}</span>`,'green')}</div>`;
  const pg=dhPager(w,snaps.length,'dh');
  return head('People · day by day','Agents by day',ctrl)+tiles
   +sec(K?'Final commission by day':'Overall by day',`${n(rows.length)} agents · cumulative for the month at the end of each saved agents file · ranked by the latest day · Diff = latest day against the one before, in % points`,pg+dhMatrix(rows.slice(0,lim),days,last.d,'Agent',false)+(rows.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="ad-more">Show 20 more</button> <span class="muted">${n(lim)} of ${n(rows.length)}</span></p>`:'')); }
function almostTab(hd,tabs,ctrl,AG,inList){ const lim=UI.alLimit||10, pv=dhPrevAgent(AG.upto), pvv=a=>pv&&pv.s.a[a.key]?pv.s.a[a.key]:null;
  const mk=(list,lbl,goal)=>{ const rows=list.slice(0,lim).map((a,i)=>{ const p=pvv(a), dcl=(cur,pr)=>pr==null?`<td class="num">${dash}</td>`:diffCell((cur-pr/1000)*100,0,'%',dash); return `<tr><td>${i+1}</td><td class="name">${esc(a.n)}</td><td>${esc((byName(a.s)||{}).short||a.s)}</td>${heat(a.overall)}${heat(a.comm)}<td class="num">${pc(goal-a.overall)}</td>${dcl(a.overall,p?p[0]:null)}</tr>`; });
    return tbl(['#','Agent','Store',['Overall','num'],['Final commission','num'],['Points to '+lbl,'num'],['Overall vs previous','num']],rows,{k:[3,4]})+(list.length>lim?`<p style="margin:12px 0"><button type="button" class="btn" id="al-more">Show 10 more</button> <span class="muted">${n(lim)} of ${n(list.length)}</span></p>`:''); };
  const y=inList.filter(a=>a.overall>=0.9&&a.overall<1).sort((p,q)=>q.overall-p.overall), r=inList.filter(a=>a.overall<0.9).sort((p,q)=>q.overall-p.overall);
  return hd+tabs+ctrl+`<p class="note" style="margin:0 0 12px">${pv?`Changes are against the previous saved agents file of ${dl2(pv.d)}, in % points.`:'No earlier agents file this month to compare with.'}</p>`
   +sec(`Almost there · yellow to green`,`${n(y.length)} agents between 90% and 99.9% · the smallest gap to 100% first`,mk(y,'100%',1))
   +sec(`Almost there · red to yellow`,`${n(r.length)} agents below 90% · the smallest gap to 90% first`,mk(r,'90%',0.9)); }
function dhBind(){ const $=id=>document.getElementById(id), on=(id,ev,f)=>{ const e=$(id); if(e) e[ev]=f; };
  document.querySelectorAll('.dh-from, .dh-to').forEach(el=>el.addEventListener('change',()=>{ const box=el.closest('.dhcmp'); UI.dhCmp={a:box.querySelector('.dh-from').value,b:box.querySelector('.dh-to').value}; route(); }));
  document.querySelectorAll('.dh-2').forEach(el=>el.addEventListener('click',()=>{ UI.dhCmp=null; route(); })); document.querySelectorAll('.dh-7').forEach(el=>el.addEventListener('click',()=>{ UI.dhCmp='w'; route(); }));
  on('rt-pct','onchange',e=>{ const v=Math.round(+e.target.value); UI.rt.pct=v>0?Math.min(300,v):null; route(); });
  on('rt-by','onchange',e=>{ UI.rt.by=e.target.value; route(); });
  on('rt-days','onchange',e=>{ const v=Math.round(+e.target.value); UI.rt.days=v>0?Math.min(31,v):null; route(); });
  on('dh-m','onchange',e=>{ UI.dhCmp=null; UI.dhM=e.target.value; UI.dhOffS=0; UI.dhOffA=0; UI.adLimit=20; route(); });
  const key=CUR==='agentsdays'?'dhOffA':'dhOffS';
  on('dh-prev','onclick',()=>{ UI[key]=(UI[key]||0)+Math.max(1,Math.floor(dhWin(99,0).W/2)); route(); }); on('dh-next','onclick',()=>{ UI[key]=Math.max(0,(UI[key]||0)-Math.max(1,Math.floor(dhWin(99,0).W/2))); route(); });
  on('ad-k','onchange',e=>{ UI.adK=e.target.value; route(); }); on('ad-store','onchange',e=>{ UI.adStore=e.target.value; UI.adLimit=20; route(); }); on('ad-q','onchange',e=>{ UI.adQ=e.target.value; UI.adLimit=20; route(); });
  on('ad-more','onclick',()=>{ UI.adLimit=(UI.adLimit||20)+20; route(); }); on('al-more','onclick',()=>{ UI.alLimit=(UI.alLimit||10)+10; route(); }); }

const PAGES={agentspace:viewAgentsPace,storedays:viewStoreDays,agentsdays:viewAgentsDays,tnpsdata:viewTnpsData,tnps:viewTnps,trends:viewTrends,kpidiag:viewKpiDiag,deepdive:viewDeep,histdata:viewHistData,agentsflex:viewAgentsFlex,agentsprepaid:viewAgentsPrepaid,insights:viewInsights,area:viewArea,store:viewStore,scorecard:viewScorecard,focus:viewFocus,next:viewNext,plan:viewPlan,pace:viewPace,lowhigh:viewLowHigh,daily:viewDaily,prepaid:viewPrepaid,agents:viewAgents,payout:viewPayout,me:viewMe,mystore:viewMyStore,final:viewFinal,agentscap:viewAgentsCap,agentsplan:viewAgentsPlan,agentsins:viewAgentsIns,flexplan:viewFlexPlan,entry:viewEntry,setup:viewSetup};
let CUR='area';
/* =============== motion (display only: never changes figures, colours or exports) =============== */
const MOT={cu:[],bars:[],cur:null,wait:false,timer:0};
const motOff=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion:reduce)').matches);
function toast(m){ const t=document.getElementById('toast'); if(!t) return; t.textContent=m; t.classList.add('sh'); clearTimeout(MOT.tt); MOT.tt=setTimeout(()=>t.classList.remove('sh'),2200); }
function buzz(){ try{ navigator.vibrate&&navigator.vibrate(8); }catch(e){} }
function motionFinish(){ MOT.cu.forEach(c=>{ if(c.el.isConnected) c.el.textContent=c.fin; }); MOT.cu=[]; MOT.bars.forEach(b=>{ if(b.i.isConnected) b.i.style.width=b.w; }); MOT.bars=[];
  document.body.classList.add('noanim'); clearTimeout(MOT.timer); MOT.timer=setTimeout(()=>document.body.classList.remove('noanim'),1500); }
function motionRun(){ if(motOff()) return; const app=document.getElementById('app'); if(!app) return;
  [...app.children].slice(0,8).forEach((c,i)=>{ c.style.setProperty('--i',i); c.classList.remove('mo-in'); void c.offsetWidth; c.classList.add('mo-in'); });
  app.classList.add('mo-run'); setTimeout(()=>app.classList.remove('mo-run'),1600);
  const cuT=[]; app.querySelectorAll('.tile .v').forEach(v=>{ if(!v.children.length) cuT.push(v); else v.querySelectorAll('[class^="tv-"]').forEach(x=>{ if(!x.children.length) cuT.push(x); }); });
  cuT.forEach(el=>{ const fin=el.textContent, m=/^([+\u2212-]?)(\d[\d,]*)(%|K)?$/.exec(fin.trim()); if(!m) return; const to=parseInt(m[2].replace(/,/g,''),10); if(!(to>0)) return; const c={el,fin}; MOT.cu.push(c); const t0=performance.now(), dur=850;
    const f=t=>{ if(!el.isConnected||!MOT.cu.includes(c)) return; const p=Math.min(1,(t-t0)/dur), e=1-Math.pow(1-p,3); el.textContent=p<1?m[1]+Math.round(to*e).toLocaleString('en-US')+(m[3]||''):fin; if(p<1) requestAnimationFrame(f); else MOT.cu=MOT.cu.filter(x=>x!==c); }; requestAnimationFrame(f); });
  [...app.querySelectorAll('.bar i')].slice(0,60).forEach(i=>{ const w=i.style.width; if(!w) return; const b={i,w}; MOT.bars.push(b); i.style.width='0%'; void i.offsetWidth; requestAnimationFrame(()=>{ i.style.width=w; }); });
  setTimeout(()=>{ MOT.bars=[]; },1200); }
function motionEmpty(){ document.querySelectorAll('#app .note').forEach(n=>{ const t=n.textContent.trim(); if(t.length<150&&/^(No |Nothing )/.test(t)) n.classList.add('mo-empty'); }); }
function motionSnap(){ return [...document.querySelectorAll('#app .tile .v,#app td.num,#app td.heat')].map(e=>e.textContent); }
function motionFlash(sn){ const els=[...document.querySelectorAll('#app .tile .v,#app td.num,#app td.heat')]; if(!sn||sn.length!==els.length) return 0; let k=0; els.forEach((e,i)=>{ if(e.textContent!==sn[i]&&k<60){ k++; e.classList.remove('mo-flash'); void e.offsetWidth; e.classList.add('mo-flash'); } }); return k; }
function motionAfterRoute(){ motionEmpty(); const nav=MOT.cur!==CUR; MOT.cur=CUR; if(!nav) return; MOT.cu=[]; MOT.bars=[]; if(document.getElementById('splash')){ MOT.wait=true; return; } motionRun(); }
window.addEventListener('splash-out',()=>{ if(MOT.wait){ MOT.wait=false; motionRun(); } });
const BN=[['area','Home','<path d="M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-3H4z"/>'],['store','Stores','<path d="M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9h16M10 20v-5h4v5"/>'],['agents','Agents','<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .6 3 2.5 3 5"/>'],['plan','Plan','<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>']];
function renderBnav(){ const b=document.getElementById('bnav'); if(!b) return; const sv=d=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
  b.innerHTML=BN.map(([k,l,d])=>'<a href="#'+k+'"'+(CUR===k?' class="on" aria-current="page"':'')+'>'+sv(d)+l+'</a>').join('')+'<button type="button" id="bn-more"'+(BN.some(x=>x[0]===CUR)?'':' class="on"')+' aria-label="More pages">'+sv('<path d="M4 7h16M4 12h16M4 17h16"/>')+'More</button>'; }
document.getElementById('bnav').addEventListener('click',e=>{ if(e.target.closest('a')){ buzz(); return; } if(e.target.closest('#bn-more')){ buzz(); const sd=document.getElementById('side'); navOpen(!sd.classList.contains('open')); document.getElementById('bn-more').setAttribute('aria-expanded',String(sd.classList.contains('open'))); } });
async function refreshNow(){ const ind=document.getElementById('ptr-ind'); if(DIRTY||typing()){ toast('Finish editing first'); return; } ind.classList.add('spin'); ind.style.opacity=1; ind.style.transform='translateY(14px)';
  try{ const sn=motionSnap(), ch=await fetchState(); if(ch){ route(); const k=motionFlash(sn); toast(k?'Numbers updated':'Updated'); } else toast('Already up to date'); refreshHist(); }catch(e){ toast('Could not reach the server'); }
  ind.classList.remove('spin'); ind.style.transition='opacity .25s,transform .25s'; ind.style.opacity=0; ind.style.transform='none'; setTimeout(()=>{ ind.style.transition=''; },300); }
(function(){ let y0=null,d=0; const ind=document.getElementById('ptr-ind');
  addEventListener('touchstart',e=>{ y0=null; if(!MQ.matches||scrollY>0||document.body.classList.contains('nav-lock')||e.touches.length!==1||e.target.closest('input,textarea,select,#side,.xm,.overflow,[contenteditable]')) return; y0=e.touches[0].clientY; d=0; document.documentElement.style.setProperty('--hh',(document.querySelector('header.top')?Math.round(document.querySelector('header.top').getBoundingClientRect().bottom):60)+'px'); },{passive:true});
  addEventListener('touchmove',e=>{ if(y0==null) return; d=e.touches[0].clientY-y0; if(d<=0||scrollY>0){ ind.style.opacity=0; return; } ind.style.transition='none'; ind.style.opacity=Math.min(1,d/90); ind.style.transform='translateY('+Math.min(d*.45,56)+'px) rotate('+d*3+'deg)'; },{passive:true});
  addEventListener('touchend',()=>{ if(y0==null) return; const go=d>110&&scrollY<=0; y0=null; if(go){ buzz(); refreshNow(); } else { ind.style.transition='opacity .2s,transform .2s'; ind.style.opacity=0; ind.style.transform='none'; } d=0; },{passive:true});
  if(window.matchMedia){ const q=matchMedia('(prefers-color-scheme: dark)'); const f=()=>{ const r=document.documentElement; r.classList.add('theme-fade'); setTimeout(()=>r.classList.remove('theme-fade'),700); }; q.addEventListener?q.addEventListener('change',f):q.addListener&&q.addListener(f); } })();
function route(){
  CUR = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'area';
  refresh();
  document.body.classList.toggle('solo',CUR==='me'||CUR==='mystore');
  let html=((CUR==='entry'||CUR==='setup'||CUR==='histdata'||CUR==='tnpsdata')&&!ADMIN)?loginView():PAGES[CUR]();
  html+=agentPopup(); document.body.classList.toggle('pop',!!UI.agSel);
  if(st.areaName!=='Cairo Area') html=html.split('Cairo Area').join(esc(st.areaName));
  document.getElementById('app').innerHTML = html;
  renderNav(CUR);
  document.getElementById('brand').textContent = st.areaName+' RPM';
  document.title = st.areaName+' RPM';
  document.getElementById('asof').textContent = dl2(T.asOf);
  document.getElementById('foot').textContent = footTxt() + ' · App version '+APP_VER;
  applySecs();
  if(!ADMIN) document.querySelectorAll('[data-pp],[data-note]').forEach(e=>{ e.disabled=true; });
  renderStatus();
  bind();
  histBind();
  renderBnav(); motionAfterRoute();
}
const MQ=window.matchMedia('(max-width:720px)');
function applySecs(){ if(!MQ.matches) return; UI.openSecs=UI.openSecs||{}; document.querySelectorAll('#app .sec').forEach((s,i)=>{ if(s.closest('.agm')) return; const key=CUR+':'+i; s.dataset.sk=key; const g=s.closest('.grp'); const keep=g?['me-today','me-commission','me-pace','me-products'].includes(g.id):i<2; if(!keep && !UI.openSecs[key]) s.classList.add('closed'); }); }
function readSheet(kind,f){
  const key=kind==='stores'?'uploadS':'upload'; const rd=new FileReader();
  rd.onload=async ev=>{ try{ await loadXlsx();
      const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'}); const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:null}); const res=parseUpload(rows,kind);
      const dfl=dateFromName(f.name)||(UI[key]&&UI[key].date)||(kind==='stores'?st.baseDate:st.agentBaseDate);
      UI[key] = res.error ? {name:f.name,error:res.error} : {name:f.name,res,date:dfl};
    }catch(err){ UI[key]={name:f.name,error:String(err.message||err)}; } route(); };
  rd.readAsArrayBuffer(f); }
function readCompany(f){ const rd=new FileReader();
  rd.onload=async ev=>{ try{ await loadXlsx();
      const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'}); let bs=null, ba=null, errS='', errA='';
      wb.SheetNames.forEach(nm=>{ const rows=XLSX.utils.sheet_to_json(wb.Sheets[nm],{header:1,defval:null});
        const ra=parseUpload(rows,'agents'); if(!ra.error&&ra.rows.length&&(!ba||ra.rows.length>ba.res.rows.length)) ba={nm,res:ra};
        const rs=parseUpload(rows,'stores'); if(!rs.error&&rs.rows.length&&(!bs||rs.rows.length>bs.res.rows.length||(rs.rows.length===bs.res.rows.length&&/store/i.test(nm)))) bs={nm,res:rs}; });
      const dfl=dateFromName(f.name)||(UI.uploadS&&UI.uploadS.date)||(UI.upload&&UI.upload.date)||lastDate();
      UI.uploadS=bs?{name:f.name+' · sheet '+bs.nm,res:bs.res,date:dfl}:null; UI.upload=ba?{name:f.name+' · sheet '+ba.nm,res:ba.res,date:dfl}:null;
      if(!bs&&!ba) UI.compErr=f.name+': no sheet with a Store column and numbers was found.'; else UI.compErr=''; UI.compName=f.name;
    }catch(err){ UI.compErr=f.name+': '+String(err.message||err); UI.uploadS=null; UI.upload=null; } route(); };
  rd.readAsArrayBuffer(f); }
function companyBlock(first,lastD){
  const us=UI.uploadS, ua=UI.upload, dfl=(us&&us.date)||(ua&&ua.date)||lastDate(), has=(us&&us.res)||(ua&&ua.res);
  const sm=us&&us.res?`<li><b>Stores:</b> ${n(us.res.rows.length)} matched from ${esc(us.name.split(' · ')[1]||'')}${us.res.hasT?'':' (no targets in this sheet)'}</li>`:'<li><b>Stores:</b> <span class="muted">no store sheet found in the file</span></li>';
  const am=ua&&ua.res?`<li><b>Agents:</b> ${n(ua.res.rows.length)} of ${n(ua.res.total)} matched from ${esc(ua.name.split(' · ')[1]||'')}</li>`:'<li><b>Agents:</b> <span class="muted">no agents sheet found in the file</span></li>';
  const sk=[...(us&&us.res?us.res.unmatched:[])].length?`<p class="note" style="margin:6px 0 0">Stores in the file that are not in this area were skipped</p>`:'';
  const prev=UI.compErr?`<p class="miss" style="margin-top:10px">${esc(UI.compErr)}</p>`:has?`<h3 style="margin:14px 0 6px">${esc((UI.compName||'File'))}</h3><ul style="margin:0 0 8px;padding-left:18px">${sm}${am}</ul>${sk}<div class="ctrl" style="margin-top:12px"><button type="button" class="btn primary" id="e-capply">Use the file as the report of ${dl2(dfl)}</button></div>`:`<p class="note" style="margin:10px 0 0">Nothing uploaded yet.</p>`;
  return `<div class="formrow"><label class="field">RPM Excel file (.xlsx)<input type="file" id="e-cfile" accept=".xlsx,.xls,.xlsm,.xlsb,.csv"></label><label class="field">Report date<input type="date" id="e-cdate" value="${dfl}" min="${first}" max="${lastD}"></label></div>${prev}`; }
function closeAgent(){ UI.agSel=null; UI.agPage=null; route(); }
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&UI.agSel&&!document.querySelector('.xm')) closeAgent(); });
function bind(){
  const $=id=>document.getElementById(id), qa=(s,f)=>document.querySelectorAll(s).forEach(f), on=(id,ev,f)=>{ const e=$(id); if(e) e[ev]=f; };
  qa('[data-store]',el=>{ const go=e=>{ e.preventDefault(); setStore(el.dataset.store); const to=el.dataset.to||'store'; if(location.hash==='#'+to) route(); else location.hash=to; window.scrollTo(0,0); };
    el.addEventListener('click',go); if(el.tagName==='TR') el.addEventListener('keydown',e=>{ if(e.key==='Enter') go(e); }); });
  qa('[data-agent]',el=>{ const go=()=>{ UI.agSel=el.dataset.agent; UI.agPage=CUR; route(); const x=document.querySelector('.agm-x'); if(x) x.focus({preventScroll:true}); };
    el.addEventListener('click',go); el.addEventListener('keydown',e=>{ if(e.key==='Enter') go(); }); });
  qa('[data-close]',el=>el.addEventListener('click',e=>{ e.preventDefault(); closeAgent(); }));
  qa('.agm',el=>el.addEventListener('click',e=>{ if(e.target===el) closeAgent(); }));
  qa('[data-agpk]',el=>el.addEventListener('click',()=>{ UI.agpK=el.dataset.agpk; UI.agpLimit=20; route(); }));
  qa('[data-pybox]',el=>el.addEventListener('click',()=>{ UI.pyBox=el.dataset.pybox; UI.reLimit=20; route(); }));
  on('re-more','onclick',()=>{ UI.reLimit=(UI.reLimit||20)+20; route(); });
  on('agm-more','onclick',()=>{ UI.agmLimit=(UI.agmLimit||20)+20; route(); });
  on('agp-more','onclick',()=>{ UI.agpLimit=(UI.agpLimit||20)+20; route(); });
  on('agp-q','oninput',e=>{ UI.agpQ=e.target.value; UI.agpLimit=20; UI.agmLimit=20; const p=e.target.selectionStart; route(); const q=$('agp-q'); if(q){ q.focus(); q.setSelectionRange(p,p); } });
  qa('[data-planK]',el=>el.addEventListener('click',()=>{ UI.planK=el.dataset.plank; route(); }));
  qa('[data-cmp]',el=>el.addEventListener('change',()=>{ UI[el.dataset.cmp]=el.value; route(); }));
  qa('[data-ins]',el=>el.addEventListener('click',()=>{ UI.insTab=el.dataset.ins; route(); }));
  qa('[data-cstat]',el=>{ const go=()=>{ const k=el.dataset.cstat; UI.consStat=UI.consStat===k?'all':k; UI.aiLimit=20; route(); }; el.addEventListener('click',go); el.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); go(); } }); });
  qa('[data-agstat]',el=>{ const go=()=>{ const k=el.dataset.agstat; UI.agStat=UI.agStat===k?'all':k; UI.agLimit=15; route(); }; el.addEventListener('click',go); el.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); go(); } }); });
  qa('[data-gopage]',el=>el.addEventListener('click',()=>{ location.hash=el.dataset.gopage; window.scrollTo(0,0); }));
  qa('[data-goins]',el=>el.addEventListener('click',()=>{ UI.insTab=el.dataset.goins; if(location.hash==='#insights') route(); else location.hash='insights'; window.scrollTo(0,0); }));
  on('idle-more','onclick',()=>{ UI.idleLimit=999; route(); });
  qa('[data-paceK]',el=>el.addEventListener('click',()=>{ UI.paceK=el.dataset.pacek; route(); }));
  qa('[data-note]',el=>el.addEventListener('change',()=>{ st.notes[el.dataset.note]=el.value; save(); }));
  qa('[data-pp]',el=>el.addEventListener('change',()=>{ const [nm,i]=el.dataset.pp.split('|'); st.prepaid[nm]=st.prepaid[nm]||[0,0]; st.prepaid[nm][+i]=Math.max(0,+el.value||0); save(); route(); }));
  qa('[data-sim]',el=>el.addEventListener('change',()=>{ const nm=UI.simKey||UI.simS; UI.simVals[nm]=UI.simVals[nm]||{}; UI.simVals[nm][el.dataset.sim]=el.value; route(); }));
  on('sim-reset','onclick',()=>{ UI.simVals[UI.simKey||UI.simS]={}; route(); });
  const selMap={'store-sel':v=>setStore(v),'ag-store':v=>{UI.agStore=v;UI.agLimit=15;},'agp-store':v=>{UI.agpStore=v;UI.agpLimit=20;UI.agmLimit=20;},'ag-sort':v=>{UI.agSort=v;UI.agLimit=15;},'ag-stat':v=>{UI.agStat=v;UI.agLimit=15;},'py-store':v=>{UI.pyStore=v;UI.pyLimit=15;UI.reLimit=20;},'sim-s':v=>UI.simS=v,'ms-store':v=>{UI.msStore=v;UI.msDate=null;},'me-store':v=>{UI.meStore=v;UI.meAgent=null;UI.meDate=null;},'me-agent':v=>{UI.meAgent=v;UI.meDate=null;}};
  Object.keys(selMap).forEach(id=>on(id,'onchange',e=>{ selMap[id](e.target.value); route(); }));
  on('ag-more','onclick',()=>{ UI.agLimit=(UI.agLimit||15)+15; route(); });
  on('py-more','onclick',()=>{ UI.pyLimit=(UI.pyLimit||15)+15; route(); });
  qa('[data-jump]',el=>el.addEventListener('click',()=>{ const t=document.getElementById(el.dataset.jump); if(t){ t.querySelectorAll('.sec.closed').forEach(x=>{ x.classList.remove('closed'); UI.openSecs=UI.openSecs||{}; if(x.dataset.sk) UI.openSecs[x.dataset.sk]=true; }); } if(t) t.scrollIntoView({behavior:'smooth',block:'start'}); }));
  on('wa-copy','onclick',()=>{ const t=UI.waText||''; const done=()=>{ UI.flash='Message copied. Paste it in the WhatsApp group.'; route(); window.scrollTo(0,0); };
    if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done,()=>prompt('Copy this message:',t)); else prompt('Copy this message:',t); });
  on('ag-q','oninput',e=>{ UI.agQ=e.target.value; UI.agLimit=15; const p=e.target.selectionStart; route(); const q=$('ag-q'); if(q){ q.focus(); q.setSelectionRange(p,p); } });

  /* enter data: company reports */
  on('e-cfile','onchange',e=>{ const f=e.target.files[0]; if(f) readCompany(f); });
  on('e-cdate','onchange',e=>{ if(UI.uploadS) UI.uploadS.date=e.target.value; if(UI.upload) UI.upload.date=e.target.value; route(); });
  on('e-sfile','onchange',e=>{ const f=e.target.files[0]; if(f) readSheet('stores',f); });
  on('e-afile','onchange',e=>{ const f=e.target.files[0]; if(f) readSheet('agents',f); });
  on('e-sdate','onchange',e=>{ if(UI.uploadS) UI.uploadS.date=e.target.value; route(); });
  on('e-adate','onchange',e=>{ if(UI.upload) UI.upload.date=e.target.value; route(); });
  const applyS=()=>{ const up=UI.uploadS; if(!up||!up.res) return; const date=up.date||st.baseDate;
    up.res.rows.forEach(x=>{ st.storeBase[x.s]=Object.fromEntries(KP.map(k=>[k,x.m[k]||0])); if(up.res.hasT) KP.forEach(k=>{ if(x.t[k]||(up.res.map&&up.res.map[k+'.t']>=0&&x.t.low>0)) st.targets[x.s][k]=x.t[k]; }); });
    st.baseRpm={date,s:up.res.rpm||{}};
    st.baseDate=date; Object.keys(st.daily).forEach(d=>{ if(d<=date) delete st.daily[d]; });
    save(); UI.flash='Company stores report of '+dl2(date)+' applied: '+up.res.rows.length+' stores. Now add the day\'s sales below.'; UI.uploadS=null; UI.entryDate=nextEntryDate(); route(); window.scrollTo(0,0); };
  const applyA=()=>{ const up=UI.upload; if(!up||!up.res) return; const date=up.date||st.agentBaseDate;
    st.agentBase=up.res.rows; st.agentBaseDate=date; Object.keys(st.agentDaily).forEach(d=>{ if(d<=date) delete st.agentDaily[d]; });
    Object.values(st.mine).forEach(m=>Object.keys(m).forEach(d=>{ if(d<=date) delete m[d]; }));
    save(); pushSnap(); UI.flash='Agents report of '+dl2(date)+' applied: '+up.res.rows.length+' agents.'; UI.upload=null; route(); window.scrollTo(0,0); };
  on('e-sapply','onclick',applyS); on('e-aapply','onclick',applyA);
  on('e-capply','onclick',()=>{ const a=UI.uploadS&&UI.uploadS.res, b=UI.upload&&UI.upload.res, date=(UI.uploadS||UI.upload).date; if(a) applyS(); if(b) applyA(); UI.flash='RPM file of '+dl2(date)+' applied'+(a?': '+a.rows.length+' stores':'')+(b?(a?' and ':': ')+b.rows.length+' agents':'')+'.'; UI.compName=''; route(); window.scrollTo(0,0); });
  /* enter data: day */
  on('e-date','onchange',e=>{ UI.entryDate=e.target.value; UI.flash=''; route(); });
  on('e-save','onclick',()=>{
    const date=UI.entryDate, days=monthDays();
    if(!date||date<days[0]||date>days[days.length-1]){ UI.flash='Pick a date inside the month.'; return route(); }
    if(date<=st.baseDate){ UI.flash='A day of sales must come after the company report ('+dl(st.baseDate)+'). Upload a newer report instead.'; return route(); }
    const rec={}; let any=false;
    st.stores.forEach((s,i)=>{ rec[s.name]={}; KP.forEach(k=>{ const v=$(`in-${i}-${k}`).value; const x=v===''?0:Math.max(0,nv(v)); rec[s.name][k]=x; if(x) any=true; }); });
    if(!any){ UI.flash='Type at least one number first.'; return route(); }
    const nb=$('e-notify'); UI.notifyOff=!!nb&&!nb.checked; if(nb&&nb.checked) NOTIFY='Sales updated up to '+dl2(date); st.daily[date]=rec; UI.waDate=date; UI.flash='Saved '+dl2(date)+'. Every screen now shows numbers up to this day.'+(nb&&nb.checked?' The team will be notified.':''); UI.entryDate=nextEntryDate(); save(); route(); window.scrollTo(0,0); });
  on('e-del','onclick',()=>{ delete st.daily[UI.entryDate]; save(); UI.flash='Deleted '+dl2(UI.entryDate)+'.'; route(); });
  on('e-reset','onclick',async()=>{ if(!UI.confirmReset){ UI.confirmReset=true; route(); return; } UI.confirmReset=false;
    try{ const rj=await api('reset'); if(!rj.ok) throw new Error(rj.error||'reset'); VERSION=0; DIRTY=false; await fetchState(); UI.entryDate=null; UI.upload=null; UI.uploadS=null; UI.store=st.stores[0].name; UI.flash='Sample data restored.'; }catch(e){ UI.flash='Reset failed. Check the connection.'; } route(); });
  const lf=$('a-form'); if(lf) lf.onsubmit=async e=>{ e.preventDefault(); const b=$('a-login'); b.disabled=true; b.textContent='Signing in...'; await login($('a-pw').value); route(); };
  /* setup */
  on('s-area','onchange',e=>{ st.areaName=e.target.value.trim()||'Cairo Area'; save(); route(); });
  qa('[data-sn]',el=>el.addEventListener('change',()=>{ const [i,f]=el.dataset.sn.split('|'); const d=st.stores[+i];
    if(f==='name'){ const r=renameStore(d.name,el.value); UI.flash=r==='dup'?'Another store already has that name.':r==='ok'?'Store renamed.':''; }
    else d[f]=el.value.trim(); save(); route(); }));
  qa('[data-delstore]',el=>el.addEventListener('click',()=>{ if(UI.confirmDel!==el.dataset.delstore){ UI.confirmDel=el.dataset.delstore; return route(); } if(st.stores.length<2){ UI.flash='Keep at least one store.'; UI.confirmDel=null; return route(); } delStore(el.dataset.delstore); UI.confirmDel=null; UI.flash='Store removed.'; save(); route(); }));
  on('ns-add','onclick',()=>{ const r=addStore($('ns-name').value,$('ns-short').value); UI.flash=r==='ok'?'Store added. Fill its targets below.':r==='dup'?'That store already exists.':'Type a store name first.'; if(r==='ok') save(); route(); });
  on('nb-add','onclick',()=>{ const r=addBox($('nb-name').value,$('nb-unit').value,$('nb-money').checked,$('nb-w').value); UI.flash=r==='ok'?'Box added. Type its targets below and it appears on every screen.':'Type a box name first.'; if(r==='ok') save(); route(); });
  qa('[data-delbox]',el=>el.addEventListener('click',()=>{ delBox(el.dataset.delbox); UI.flash='Box removed.'; save(); route(); }));
  qa('[data-bn]',el=>el.addEventListener('change',()=>{ const [i,f]=el.dataset.bn.split('|'); const b=st.boxes[+i]; b[f]=el.value.trim()||b[f]; rebuildKpis(); save(); route(); }));
  { const f=$('tg-file'); if(f) f.onchange=e=>{ const x=e.target.files&&e.target.files[0]; if(x) readTargets(x); }; }
  on('tg-tpl','onclick',()=>{ try{ xpSave(tgTemplate(),'store-targets-template.xlsx'); }catch(e){ UI.flash='Could not build the template: '+e.message; route(); } });
  on('tg-cancel','onclick',()=>{ UI.tgUp=null; route(); });
  on('tg-edit','onclick',()=>{ UI.tgEdit=!UI.tgEdit; route(); });
  on('tg-apply','onclick',()=>{ const u=UI.tgUp; if(!u||!u.res) return; u.res.rows.forEach(x=>{ st.targets[x.name]=st.targets[x.name]||{}; Object.keys(x.vals).forEach(k=>{ st.targets[x.name][k]=x.vals[k]; }); }); UI.tgUp=null; UI.flash='Targets updated for '+u.res.rows.length+' stores.'; save(); route(); window.scrollTo(0,0); });
  { const f=$('cap-file'); if(f) f.onchange=e=>{ const x=e.target.files&&e.target.files[0]; if(x) readFlex(x); }; }
  on('cap-cancel','onclick',()=>{ UI.capUp=null; route(); });
  on('cap-remove','onclick',()=>{ st.flexCap=null; UI.flash='Flex cap removed.'; save(); route(); });
  on('cap-apply','onclick',()=>{ const u=UI.capUp; if(!u||!u.res) return; const dt=$('cap-date'); st.flexCap={date:(dt&&dt.value)||u.date,stores:u.res.stores,agents:u.res.agents}; UI.capUp=null; UI.flash='Flex 52 cap applied from the file of '+dl2(st.flexCap.date)+'.'; save(); route(); window.scrollTo(0,0); });
  { const f=$('fin-file'); if(f) f.onchange=e=>{ if(e.target.files&&e.target.files.length) readFinal(e.target.files); }; }
  on('fin-cancel','onclick',()=>{ UI.finUp=null; route(); });
  on('fin-apply','onclick',()=>finalApply());
  on('fin-clear','onclick',()=>{ if(!confirm('Clear all Final '+finalName()+' numbers?')) return; delete st.finals[finalKey()]; UI.flash='Final '+finalName()+' cleared.'; save(); route(); });
  qa('[data-fin]',el=>el.addEventListener('click',()=>{ UI.finTab=el.dataset.fin; UI.finLimit=20; route(); }));
  { const q=$('fin-q'); if(q) q.oninput=e=>{ UI.finQ=e.target.value; UI.finLimit=20; const pos=e.target.selectionStart; route(); const n2=$('fin-q'); if(n2){ n2.focus(); n2.setSelectionRange(pos,pos); } }; }
  on('fin-store','onchange',e=>{ UI.finStore=e.target.value; UI.finLimit=20; route(); });
  { const q=$('cap-q'); if(q) q.oninput=e=>{ UI.capQ=e.target.value; UI.capLimit=20; const pos=e.target.selectionStart; route(); const n2=$('cap-q'); if(n2){ n2.focus(); n2.setSelectionRange(pos,pos); } }; }
  on('cap-store','onchange',e=>{ UI.capStore=e.target.value; UI.capLimit=20; route(); });
  on('cap-more','onclick',()=>{ UI.capLimit=(UI.capLimit||20)+20; route(); });
  { const q=$('pp-q'); if(q) q.oninput=e=>{ UI.ppQ=e.target.value; UI.ppLimit=20; const pos=e.target.selectionStart; route(); const n2=$('pp-q'); if(n2){ n2.focus(); n2.setSelectionRange(pos,pos); } }; }
  on('pp-store','onchange',e=>{ UI.ppStore=e.target.value; UI.ppLimit=20; route(); });
  on('pp-status','onchange',e=>{ UI.ppStatus=e.target.value; UI.ppLimit=20; route(); });
  qa('[data-dv]',el=>el.addEventListener('click',()=>{ UI.dashView=el.dataset.dv; route(); }));
  on('pp-more','onclick',()=>{ UI.ppLimit=(UI.ppLimit||20)+20; route(); });
  { const q=$('flx-q'); if(q) q.oninput=e=>{ UI.flexQ=e.target.value; UI.flexLimit=20; const pos=e.target.selectionStart; route(); const n2=$('flx-q'); if(n2){ n2.focus(); n2.setSelectionRange(pos,pos); } }; }
  on('flx-store','onchange',e=>{ UI.flexStore=e.target.value; UI.flexLimit=20; route(); });
  on('flx-status','onchange',e=>{ UI.flexStatus=e.target.value; UI.flexLimit=20; route(); });
  on('flx-more','onclick',()=>{ UI.flexLimit=(UI.flexLimit||20)+20; route(); });
  qa('[data-cumwin]',el=>el.addEventListener('click',()=>{ UI.cumWin=el.dataset.cumwin; route(); }));
  qa('[data-apk]',el=>el.addEventListener('click',()=>{ UI.apK=el.dataset.apk; UI.apLimit=20; route(); }));
  { const q=$('ap-q'); if(q) q.oninput=e=>{ UI.apQ=e.target.value; UI.apLimit=20; const pos=e.target.selectionStart; route(); const n2=$('ap-q'); if(n2){ n2.focus(); n2.setSelectionRange(pos,pos); } }; }
  on('ap-store','onchange',e=>{ UI.apStore=e.target.value; UI.apLimit=20; route(); });
  on('ap-more','onclick',()=>{ UI.apLimit=(UI.apLimit||20)+20; route(); });
  qa('[data-aik]',el=>el.addEventListener('click',()=>{ UI.aiK=el.dataset.aik; UI.aiLimit=20; route(); }));
  qa('[data-ait]',el=>el.addEventListener('click',()=>{ UI.aiTab=el.dataset.ait; UI.aiLimit=20; route(); }));
  { const q=$('ai-q'); if(q) q.oninput=e=>{ UI.aiQ=e.target.value; UI.aiLimit=20; const pos=e.target.selectionStart; route(); const n2=$('ai-q'); if(n2){ n2.focus(); n2.setSelectionRange(pos,pos); } }; }
  on('ai-store','onchange',e=>{ UI.aiStore=e.target.value; UI.aiLimit=20; route(); });
  on('ai-more','onclick',()=>{ UI.aiLimit=(UI.aiLimit||20)+20; route(); });
  on('fin-more','onclick',()=>{ UI.finLimit=(UI.finLimit||20)+20; route(); });
  on('s-close','onclick',async()=>{ if(!UI.confirmClose){ UI.confirmClose=true; route(); return; } UI.confirmClose=false;
    try{ await closeMonth(); UI.flash='Month closed. Enter day 1 sales whenever you are ready.'; }catch(e){ UI.flash='Close failed. Nothing was changed. Check the connection and try again.'; } route(); });
  on('s-start','onchange',e=>{ if(e.target.value){ S().monthStart=e.target.value; save(); route(); } });
  on('s-fri','onchange',e=>{ S().fridayHalf=e.target.checked; save(); route(); });
  on('s-hol','onchange',e=>{ S().holidays=e.target.value.split(/[ ,;]+/).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)); save(); route(); });
  qa('[data-w]',el=>el.addEventListener('change',()=>{ S().weights[el.dataset.w]=Math.max(0,+el.value||0)/100; save(); route(); }));
  qa('[data-r]',el=>el.addEventListener('change',()=>{ S()[el.dataset.r]=Math.max(0,+el.value||0)/100; save(); route(); }));
  qa('[data-t]',el=>el.addEventListener('change',()=>{ const [nm,k]=el.dataset.t.split('|'); st.targets[nm][k]=Math.max(0,nv(el.value)||0); save(); route(); }));
  /* store manager view */
  on('ms-date','onchange',e=>{ UI.msDate=e.target.value; UI.flash=''; route(); });
  qa('[data-msdate]',el=>el.addEventListener('click',()=>{ UI.msDate=el.dataset.msdate; UI.flash=''; route(); window.scrollTo(0,0); }));
  on('ms-save','onclick',()=>{ const nm=UI.msStore, date=$('ms-date').value, days=monthDays();
    if(!date||date<=st.baseDate||date>days[days.length-1]){ UI.flash='Pick a date after the company report ('+dl(st.baseDate)+') inside the month.'; return route(); }
    const rec={}; let any=false; KP.forEach(k=>{ const v=$('ms-'+k).value; const x=v===''?0:Math.max(0,nv(v)); rec[k]=x; if(x) any=true; });
    if(!any){ UI.flash='Type at least one number first.'; return route(); }
    st.mineStore[nm]=st.mineStore[nm]||{}; st.mineStore[nm][date]=rec; UI.msDate=null; UI.flash='Saved your store sales for '+dl2(date)+'.'; save(); route(); });
  on('ms-del','onclick',()=>{ const nm=UI.msStore, date=$('ms-date').value; if(st.mineStore[nm]) delete st.mineStore[nm][date]; UI.msDate=null; UI.flash='Deleted.'; save(); route(); });
  /* employee view */
  on('me-date','onchange',e=>{ UI.meDate=e.target.value; UI.flash=''; route(); });
  qa('[data-medate]',el=>el.addEventListener('click',()=>{ UI.meDate=el.dataset.medate; UI.flash=''; route(); window.scrollTo(0,0); }));
  on('me-save','onclick',()=>{ const key=UI.meAgent, date=$('me-date').value, days=monthDays();
    if(!date||date<=st.agentBaseDate||date>days[days.length-1]){ UI.flash='Pick a date after the company file ('+dl(st.agentBaseDate)+') inside the month.'; return route(); }
    const rec={}; let any=false; KP.forEach(k=>{ const v=$('me-'+k).value; const x=v===''?0:Math.max(0,nv(v)); rec[k]=x; if(x) any=true; });
    if(!any){ UI.flash='Type at least one number first.'; return route(); }
    st.mine[key]=st.mine[key]||{}; st.mine[key][date]=rec; UI.meDate=null; UI.flash='Saved your sales for '+dl2(date)+'.'; save(); route(); });
  on('me-del','onclick',()=>{ const key=UI.meAgent, date=$('me-date').value; if(st.mine[key]) delete st.mine[key][date]; UI.meDate=null; UI.flash='Deleted.'; save(); route(); });
}
document.getElementById('app').addEventListener('click',e=>{ if(!MQ.matches||e.target.closest('[data-exp]')) return;
  const h=e.target.closest('.sec-h'); if(h){ const s=h.parentElement; const c=s.classList.toggle('closed'); UI.openSecs=UI.openSecs||{}; UI.openSecs[s.dataset.sk]=!c; return; }
  const nmc=e.target.closest('table.rt:not(.flat) td.name'); if(!nmc||e.target.closest('input,button,a,select,textarea')) return;
  nmc.parentElement.classList.toggle('open'); },true);
/* =============== header search: screens, sections, stores and agents. Forgives typos and finds by related words (English and Arabic) =============== */
const GS={idx:null,at:0,on:-1,list:[]};
const gsNorm=s=>String(s||'').toLowerCase().replace(/[ً-ٟـ]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[^a-z0-9؀-ۿ]+/g,' ').replace(/\s+/g,' ').trim();
const GS_KW={
 trends:'trends year over year yoy history monthly final commission تريند سنه بسنه تاريخ',
 kpidiag:'kpi diagnostics problem detection leaks risk points lost تشخيص مشاكل',
 deepdive:'store deep dive history one store trend تفاصيل فرع',
 tnps:'tnps history net promoter score benchmark bm quarter store segment تي ان بي اس رضا العملاء',
 storedays:'stores by day daily history overall commission matrix rank previous rpm الفروع يوم بيوم تاريخ ترتيب',
 agentsdays:'agents by day daily history overall commission matrix employees الموظفين يوم بيوم تاريخ',
 tnpsdata:'tnps data add month benchmark entry اضافه شهر تي ان بي اس',
 histdata:'history data table weights rules add month بيانات الشهور اضافه شهر',
 area:'dashboard home overview leaderboard ranking stores top heat map projection لوحه الرئيسيه الصفحه الرئيسيه ترتيب الفروع ترتيب الداشبورد',
 insights:'insights analysis analytics ideas climbers drops race تحليل تحليلات رؤي',
 final:'final closed month last month previous month final commission company file فاينال الشهر اللي فات الشهر الماضي نهائي',
 store:'store card branch store details فرع كارت الفرع تفاصيل الفرع',
 scorecard:'kpi overview scorecard achievement weighted overall results products نتايج مؤشرات المنتجات الاداء',
 focus:'focus points priorities weak products what to fix ركز نقاط التركيز اولويات الضعف',
 next:'next commission tier tier bonus level threshold how close الشريحه التاليه بونص حافز اقرب شريحه',
 mystore:'my sales store view store manager mine مبيعات الفرع مبيعاتي مدير الفرع',
 plan:'weekly plan plan week this week next week schedule خطه اسبوعيه الاسبوع الخطه',
 pace:'pace mtd speed run rate month progress on track behind السرعه ماشي متاخر المعدل',
 lowhigh:'low high lines flex acquisition daily requirement خطوط لو هاي low high',
 flexplan:'flex plan flex 52 flex 80 capping cap cap file كابينج فليكس خطه فليكس',
 daily:'daily trend day by day latest day usual cumulative يومي ترند اليوم اتجاه',
 prepaid:'prepaid control total ga sold prepaid limit kontrol برى بيد كنترول',
 agents:'agents employees staff people list reps موظفين الموظفين مناديب المندوبين',
 agentsprepaid:'agents prepaid prepaid agents mass sim cards موظفين بري بيد ماس كنترول',
 agentsflex:'agents flex plan flex 52 flex 80 agent plan خطط فلكس الموظفين',
 agentscap:'agents with cap capping after cap flex 52 cap موظفين بعد الكابينج',
 agentspace:'agents pace mtd gap should be actual ahead behind متابعه الموظفين سرعه',
 agentsplan:'agents weekly plan agent plan weekly plan per product agents done خطه الموظفين خطه اسبوعيه للموظفين',
 agentsins:'agents insights coaching consistency streak steady bursty stalled weak product تدريب انتظام تحليل الموظفين',
 payout:'commission analysis payout salary tier protect quick wins no commission عموله تحليل العموله كوميشن راتب',
 me:'my sales employee view me my commission mine مبيعاتي الموظف عمولتي',
 entry:'enter data upload rpm file report date stores agents sales of the day add daily ارفع رفع ملف ادخال بيانات ادخال مبيعات اليوم',
 setup:'setup targets weights settings tiers holidays names area تارجت اعدادات اوزان اجازات ضبط'};
const GS_TABS={insights:['insTab',['stores','quality','agents']],final:['finTab',['stores','agents']],agentsins:['aiTab',['coach','cons','contrib']]};
function gsOk(k){ if(k==='histdata'||k==='tnpsdata') return ADMIN; if(k==='tnps') return ADMIN||!!st.tn; if(['trends','kpidiag','deepdive'].includes(k)) return ADMIN||!!st.mh; if(k==='final') return ADMIN||finalData(); if(k==='agentscap'||k==='flexplan'||k==='agentsflex') return ADMIN||st.flexCap; if(k==='agentsprepaid') return ADMIN||ppHasFile(); if(k==='entry'||k==='setup') return ADMIN; return true; }
function gsGo(k,job){ job=job||{}; if(job.tabVar) UI[job.tabVar]=job.tab; if(job.store) setStore(job.store); if(job.agent) UI.agSel=job.agent;
  const same=location.hash==='#'+k; if(same) route(); else location.hash=k; window.scrollTo(0,0);
  if(job.title) setTimeout(()=>{ const hs=[...document.querySelectorAll('#app .sec h2')], h=hs.find(x=>xpClean(x.textContent)===job.title); if(!h) return; const s=h.closest('.sec'); s.classList.remove('closed'); if(s.dataset.sk){ UI.openSecs=UI.openSecs||{}; UI.openSecs[s.dataset.sk]=true; } s.scrollIntoView({block:'start',behavior:'smooth'}); s.classList.add('gs-flash'); setTimeout(()=>s.classList.remove('gs-flash'),2200); },160); }
function gsBuild(){
  const E=[], lbl={}; NAV.forEach(([g,items])=>items.forEach(([k,l])=>{ lbl[k]=[k==='final'?'Final '+finalName():l,g]; }));
  Object.keys(lbl).forEach(k=>{ if(!gsOk(k)) return; E.push({t:'Screen',label:lbl[k][0],sub:lbl[k][1],kw:GS_KW[k]||'',go:()=>gsGo(k)}); });
  st.stores.forEach(s=>E.push({t:'Store',label:s.name,sub:'Store card',kw:s.short||'',go:()=>gsGo('store',{store:s.name})}));
  try{ computeAgents().list.forEach(a=>E.push({t:'Agent',label:a.n,sub:(byName(a.s)||{}).short||a.s,kw:'',go:()=>gsGo('agents',{agent:a.key})})); }catch(e){}
  const keep={}; Object.values(GS_TABS).forEach(([v])=>{ keep[v]=UI[v]; });
  Object.keys(PAGES).forEach(k=>{ if(!gsOk(k)||['entry','setup','me','mystore'].includes(k)||!lbl[k]) return; const tv=GS_TABS[k], runs=tv?tv[1].map(t=>[tv[0],t]):[[null,null]], seen=new Set();
    runs.forEach(([v,t])=>{ try{ if(v) UI[v]=t; const html=PAGES[k](); let m; const re=/<h2[^>]*>([\s\S]*?)<\/h2>/g; while((m=re.exec(html))){ const d=document.createElement('div'); d.innerHTML=m[1]; const title=xpClean(d.textContent); if(!title||seen.has(title)||title===lbl[k][0]) continue; seen.add(title); E.push({t:'Section',label:title,sub:lbl[k][0]+(v?' · '+t:''),kw:'',go:()=>gsGo(k,{title,tabVar:v,tab:t})}); } }catch(e){} }); });
  Object.entries(keep).forEach(([v,x])=>{ if(x===undefined) delete UI[v]; else UI[v]=x; });
  E.forEach(e=>{ e.n=gsNorm(e.label+' '+e.kw); e.c=e.n.replace(/ /g,''); e.l=gsNorm(e.label); e.tok=e.n.split(' '); }); return E; }
function gsLev(a,b,mx){ if(Math.abs(a.length-b.length)>mx) return mx+1; let p=Array.from({length:b.length+1},(_,i)=>i); for(let i=1;i<=a.length;i++){ const c=[i]; let lo=i; for(let j=1;j<=b.length;j++){ c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1)); lo=Math.min(lo,c[j]); } if(lo>mx) return mx+1; p=c; } return p[b.length]; }
function gsTri(a,b){ const g=s=>{ const x=new Set(); s=' '+s+' '; for(let i=0;i<s.length-2;i++) x.add(s.substr(i,3)); return x; }; const A=g(a), B=g(b); if(!A.size||!B.size) return 0; let n=0; A.forEach(x=>{ if(B.has(x)) n++; }); return 2*n/(A.size+B.size); }
function gsScore(e,q,qt){ let sc=0; if(e.c.includes(q.replace(/ /g,''))) sc=100+(e.l.startsWith(q)?25:0)+(e.l===q?40:0); else { let ok=0; qt.forEach(w=>{ let b=0; if(e.n.includes(w)) b=30; else if(e.tok.some(x=>x.startsWith(w))) b=26; else { const mx=w.length<=3?0:w.length<=5?1:2; if(mx&&e.tok.some(x=>gsLev(w,x.slice(0,Math.max(w.length,Math.min(x.length,w.length+1))),mx)<=mx||gsLev(w,x,mx)<=mx)) b=16; } if(b){ ok++; if(e.l.includes(w)||e.l.split(' ').some(x=>x.startsWith(w)||(w.length>3&&gsLev(w,x,2)<=2))) b+=12; } sc+=b; }); if(ok<qt.length) sc=ok?sc*.35:0; }
  return sc?sc+(e.t==='Screen'?6:e.t==='Store'?3:0):0; }
function gsSearch(raw){ const q=gsNorm(raw); if(q.length<2) return {list:[],did:false}; const qt=q.split(' '); let L=GS.idx.map(e=>({e,s:gsScore(e,q,qt)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s).slice(0,9);
  if(L.length) return {list:L.map(x=>x.e),did:false}; const qc=q.replace(/ /g,''); L=GS.idx.map(e=>({e,s:Math.max(gsTri(qc,e.c),gsTri(qc,e.l.replace(/ /g,'')))})).filter(x=>x.s>=.22).sort((a,b)=>b.s-a.s).slice(0,3);
  return {list:L.map(x=>x.e),did:true}; }
function gsRender(){ const box=document.getElementById('gs-res'), inp=document.getElementById('gs-in'); if(!box) return; const v=inp.value;
  if(gsNorm(v).length<2){ box.hidden=true; inp.setAttribute('aria-expanded','false'); return; }
  if(!GS.idx||Date.now()-GS.at>15000){ GS.idx=gsBuild(); GS.at=Date.now(); }
  const r=gsSearch(v); GS.list=r.list; GS.on=r.list.length?0:-1;
  box.innerHTML=(r.did&&r.list.length?'<div class="gs-note">No exact match. Did you mean:</div>':'')+(r.list.length?r.list.map((e,i)=>`<button type="button" class="gs-it${i===GS.on?' on':''}" role="option" data-gi="${i}"><span class="gl"><b>${esc(e.label)}</b><small>${esc(e.sub)}</small></span><span class="gt">${e.t}</span></button>`).join(''):'<div class="gs-note">Nothing found. Try a screen name, a store or an agent</div>');
  box.hidden=false; inp.setAttribute('aria-expanded','true'); }
function gsPick(i){ const e=GS.list[i]; if(!e) return; const box=document.getElementById('gs-res'); box.hidden=true; document.getElementById('gs-in').value=''; document.getElementById('gs-in').blur(); document.querySelector('.top').classList.remove('sopen'); e.go(); }
(function(){ const inp=document.getElementById('gs-in'), box=document.getElementById('gs-res'), btn=document.getElementById('gs-btn'), top=document.querySelector('.top'); if(!inp) return;
  inp.addEventListener('input',gsRender); inp.addEventListener('focus',gsRender);
  inp.addEventListener('keydown',e=>{ const its=[...box.querySelectorAll('.gs-it')]; if(e.key==='ArrowDown'||e.key==='ArrowUp'){ if(!its.length) return; e.preventDefault(); GS.on=(GS.on+(e.key==='ArrowDown'?1:-1)+its.length)%its.length; its.forEach((x,i)=>x.classList.toggle('on',i===GS.on)); its[GS.on].scrollIntoView({block:'nearest'}); } else if(e.key==='Enter'){ e.preventDefault(); gsPick(Math.max(0,GS.on)); } else if(e.key==='Escape'){ box.hidden=true; inp.blur(); top.classList.remove('sopen'); } });
  box.addEventListener('mousedown',e=>e.preventDefault()); box.addEventListener('click',e=>{ const b=e.target.closest('[data-gi]'); if(b) gsPick(+b.dataset.gi); });
  btn.addEventListener('click',()=>{ const o=!top.classList.contains('sopen'); top.classList.toggle('sopen',o); if(o) setTimeout(()=>inp.focus(),30); else box.hidden=true; });
  document.addEventListener('click',e=>{ if(!e.target.closest('#gsearch,#gs-btn')){ box.hidden=true; } });
  document.addEventListener('keydown',e=>{ if(e.key==='/'&&!/INPUT|TEXTAREA|SELECT/.test((document.activeElement||{}).tagName||'')){ e.preventDefault(); if(getComputedStyle(document.getElementById('gsearch')).display==='none') btn.click(); else inp.focus(); } }); })();
const mb=document.getElementById('menu-btn'), sd=document.getElementById('side'), nb=document.getElementById('nav-back');
function navOpen(o){ if(o){ const hd=document.querySelector('header.top'); document.documentElement.style.setProperty('--hh',(hd?Math.round(hd.getBoundingClientRect().bottom):60)+'px'); }
  sd.classList.toggle('open',o); nb.hidden=!o; document.body.classList.toggle('nav-lock',o); mb.setAttribute('aria-expanded',String(o));
  if(o){ const c=sd.querySelector('a[aria-current="page"]'); if(c) setTimeout(()=>{ sd.scrollTop=Math.max(0,c.offsetTop-sd.offsetTop-80); },0); } }
mb.addEventListener('click',()=>navOpen(!sd.classList.contains('open')));
nb.addEventListener('click',()=>navOpen(false));
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&sd.classList.contains('open')) navOpen(false); });
window.addEventListener('resize',()=>{ if(innerWidth>900&&sd.classList.contains('open')) navOpen(false); });
sd.addEventListener('click',e=>{ if(e.target.closest('a')) navOpen(false); });
window.addEventListener('hashchange',()=>{ UI.flash=''; route(); window.scrollTo(0,0); });
document.getElementById('lock').onclick=logout;
document.getElementById('sync').onclick=()=>{ if(SYNC==='conflict') location.reload(); else if(SYNC==='offline') push(); };
function renderStatus(){ const s=document.getElementById('sync'), l=document.getElementById('lock'); if(!s) return; s.hidden=l.hidden=!ADMIN;
  const m={idle:['ok','Admin'],saved:['ok','Saved'],saving:['warn','Saving...'],offline:['bad','Offline, will retry'],conflict:['bad','Changed elsewhere, tap to reload']}[SYNC]||['ok','Admin']; s.className='sync '+m[0]; s.title=m[1]; s.innerHTML='<i></i><span class="t">'+m[1]+'</span>'; }
function loginView(){ return `${head('Admin only','Admin sign-in','<div class="note">Enter data and Setup & targets are only for the app admin.</div>')}<div class="sec" style="max-width:440px"><form id="a-form"><label class="field">Admin password<input type="password" id="a-pw" autocomplete="current-password" autofocus style="width:100%"></label><div class="ctrl" style="margin-top:14px"><button class="btn primary" type="submit" id="a-login">Sign in</button></div>${UI.loginErr?`<p class="miss" style="margin:10px 0 0">${esc(UI.loginErr)}</p>`:''}</form></div>`; }
boot().finally(()=>{ if(window.splashDone) window.splashDone(); });
