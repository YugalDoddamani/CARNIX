const today = new Date();
const shiftDate = (delta) => {
  const value = new Date(today);
  value.setDate(value.getDate() + delta);
  return value.toISOString().slice(0, 10);
};
const dayText = (delta, opts = { day:'2-digit', month:'short' }) =>
  new Date(`${shiftDate(delta)}T12:00:00`).toLocaleDateString('en-IN', opts);
const money = (value) => `₹${Number(value).toLocaleString('en-IN')}`;
const records = [
  { id:'CX-2481',doctor:'Dr. Ananya Rao',clinic:'Pearl Dental Studio',identifier:'P-081 · Zirconia 26',type:'Zirconia crown',label:'Posterior · 26',received:-1,due:1,status:'in-queue',stage:2,stageCount:4,paid:false,unit:2400,quantity:1,stages:[['Digital design','Complete',550,1],['Zirconia crown','Milling',1850,1]],note:'Shade A2. Contact clinic before final glaze; patient review is booked for Friday.'},
  { id:'CX-2478',doctor:'Dr. Vikram Shah',clinic:'Northstar Dental',identifier:'N-204 · Implant 11',type:'Implant crown',label:'Custom abutment · 11',received:-3,due:-2,status:'in-queue',stage:3,stageCount:5,paid:false,unit:4700,quantity:1,stages:[['Custom abutment','Complete',1800,1],['Implant crown','Ceramic layering',2900,1]],note:'Verify contact points against the scan before sending the final model.'},
  { id:'CX-2472',doctor:'Dr. Meera Krishnan',clinic:'Harbour Dental Care',identifier:'H-117 · Bridge 35–37',type:'3-unit bridge',label:'PFM · 35–37',received:-4,due:2,status:'in-queue',stage:2,stageCount:4,paid:true,unit:3800,quantity:3,stages:[['PFM coping','Complete',900,3],['Porcelain bridge','Layering',2900,3]],note:'Confirm connector clearance during fit check. Clinic requested early pickup.'},
  { id:'CX-2461',doctor:'Dr. Joseph Thomas',clinic:'Central Smiles',identifier:'C-055 · Denture full',type:'Full denture',label:'Upper · shade B1',received:-7,due:-1,status:'in-queue',stage:1,stageCount:3,paid:false,unit:3200,quantity:1,stages:[['Full denture','Teeth setup',3200,1]],note:'Border moulding notes are in the case sheet. Doctor review required before processing.'},
  { id:'CX-2449',doctor:'Dr. Sara Menon',clinic:'Mylapore Dental Care',identifier:'M-039 · Night guard',type:'Night guard',label:'Clear · upper',received:-9,due:-2,status:'delivered',stage:3,stageCount:3,paid:true,unit:900,quantity:1,stages:[['Clear night guard','Delivered',900,1]],note:'Delivered to clinic. Fit confirmed by the team.'},
  { id:'CX-2438',doctor:'Dr. Karthik Iyer',clinic:'Orchid Dental',identifier:'O-196 · Crown 46',type:'E.max crown',label:'Posterior · 46',received:-11,due:3,status:'in-queue',stage:2,stageCount:4,paid:false,unit:2100,quantity:1,stages:[['E.max crown','Staining',2100,1]],note:'Check bite registration before final glaze.'},
];
let activeRoute = 'dashboard';
let query = '';
let filter = 'all';
let toastTimer;
let chart;
const app = document.getElementById('app');
const stageLabel = { 'in-queue':'In progress', delivered:'Delivered' };
function overdue(record) { return record.status !== 'delivered' && record.due < 0; }
function dueText(record) { return record.due < 0 ? `${Math.abs(record.due)}d overdue` : record.due === 0 ? 'Due today' : record.due === 1 ? 'Tomorrow' : `In ${record.due} days`; }
function escapeHTML(value) { return String(value).replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }
function badge(record) {
  return `<span class="badge badge-${overdue(record)?'danger':record.status==='delivered'?'success':'primary'}">${overdue(record)?'Overdue':stageLabel[record.status]}</span>`;
}
function duePanel(title, subset, kind) {
  return `<section class="preview-card"><div class="preview-card-head"><div><h3>${title}</h3><p>${subset.length} ${subset.length===1?'case':'cases'}</p></div>${kind==='past'?'<a class="dash-link" href="#cases">View all →</a>':''}</div><div class="preview-attention-list">${subset.length?subset.slice(0,3).map(r=>`<a class="preview-attention-item" href="#case/${r.id}"><span class="priority-mark ${kind==='past'?'overdue':''}"></span><span class="preview-attention-copy"><b>${escapeHTML(r.doctor)}</b><span>${escapeHTML(r.type)} · ${escapeHTML(r.id)}</span></span><span class="preview-date">${kind==='past'?dueText(r):`Due ${dayText(r.due)}`}</span></a>`).join(''):'<div class="preview-attention-empty">Nothing on the bench. All caught up.</div>'}</div></section>`;
}
function summaryKpis() {
  const active=records.filter(r=>r.status!=='delivered');
  const outstanding=records.filter(r=>!r.paid).reduce((n,r)=>n+r.unit*r.quantity,0);
  return `<div class="kpi-row preview-kpis"><div class="kpi"><div class="kpi-head"><span class="kpi-label">Active cases</span></div><div class="kpi-value">${active.length}</div><div class="kpi-sub">${active.filter(r=>r.due>=0&&r.due<=7).length} promised this week</div></div><div class="kpi kpi-danger"><div class="kpi-head"><span class="kpi-label">Past due</span></div><div class="kpi-value">${active.filter(overdue).length}</div><div class="kpi-sub">Needs a delivery update</div></div><div class="kpi kpi-warning"><div class="kpi-head"><span class="kpi-label">Outstanding</span></div><div class="kpi-value">${money(outstanding)}</div><div class="kpi-sub">${records.filter(r=>!r.paid).length} cases pending</div></div><div class="kpi kpi-success"><div class="kpi-head"><span class="kpi-label">Delivered</span></div><div class="kpi-value">${records.filter(r=>r.status==='delivered').length}</div><div class="kpi-sub">This month</div></div></div>`;
}
function recentMarkup() {
  return `<section class="preview-card preview-recent"><div class="preview-card-head"><div><h3>Recent cases</h3><p>Latest work entered into the lab</p></div><a class="dash-link" href="#cases">View all →</a></div><div class="table-wrap" style="border:0;border-radius:0"><table class="preview-table"><thead><tr><th>Case</th><th>Doctor</th><th>Delivery</th><th>Status</th><th class="text-right">Balance</th></tr></thead><tbody>${records.slice(0,4).map(r=>`<tr data-open="${r.id}" tabindex="0"><td><b>${escapeHTML(r.id)}</b><span class="case-sub-line">${escapeHTML(r.type)}</span></td><td>${escapeHTML(r.doctor)}</td><td>${dayText(r.due,{day:'2-digit',month:'short',year:'numeric'})}</td><td>${badge(r)}</td><td class="text-right ${r.paid?'case-balance-paid':'case-balance-unpaid'}">${r.paid?'Paid':money(r.unit*r.quantity)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function home() {
  const due=records.filter(r=>r.status!=='delivered'&&r.due>=0&&r.due<=7).sort((a,b)=>a.due-b.due);
  const past=records.filter(overdue).sort((a,b)=>a.due-b.due);
  const outstanding=records.filter(r=>!r.paid).reduce((n,r)=>n+r.unit*r.quantity,0);
  return `<section class="dash-header"><div class="dash-welcome"><span class="workspace-eyebrow"><span class="live-dot"></span> OPERATIONS · ${dayText(0,{weekday:'long',day:'numeric',month:'long'})}</span><h2>Good ${today.getHours()<12?'morning':today.getHours()<17?'afternoon':'evening'}, lab team.</h2><p>Your bench at a glance. Here’s what needs attention today.</p></div><div class="dash-hero-tools"><img src="/assets/dental-crown-chrome.png" alt="Polished chrome dental crown" width="74" height="74"><button class="btn-primary" data-go="cases">＋ View cases</button></div></section>${summaryKpis()}<div class="preview-main-grid">${duePanel('Coming up · next 7 days',due,'upcoming')}${duePanel('Past due',past,'past')}</div>${recentMarkup()}<aside class="preview-insight-bar"><span class="preview-insight-icon">i</span><span><strong>Preview data only.</strong> Names, balances and cases are fictional examples; changes stay in this browser and never reach Supabase.</span></aside>`;
}
function caseRows(list) {
  if (!list.length) return '<tr><td colspan="7"><div class="case-filter-empty">No cases match. Try another search or clear the filters.</div></td></tr>';
  return list.map(r=>`<tr data-open="${r.id}" tabindex="0"><td>${dayText(r.received,{day:'2-digit',month:'short'})}</td><td><b>${escapeHTML(r.doctor)}</b><span class="case-sub-line">${escapeHTML(r.clinic)}</span></td><td><span class="case-type-line">${escapeHTML(r.type)}</span><span class="case-sub-line">${escapeHTML(r.identifier)}</span></td><td><span class="case-type-line ${overdue(r)?'cell-overdue':''}">${dayText(r.due,{day:'2-digit',month:'short'})}</span><span class="case-sub-line">${dueText(r)}</span></td><td>${badge(r)}</td><td><div class="case-progress-mini"><span class="case-progress-rail"><span class="case-progress-fill" style="display:block;width:${Math.round(100*r.stage/r.stageCount)}%"></span></span><span class="case-sub-line">${r.stage}/${r.stageCount}</span></div></td><td><button class="case-action-open" data-open="${r.id}">Open case →</button></td></tr>`).join('');
}
function matchingCases() {
  return records.filter(r=>(filter==='all'||(filter==='overdue'?overdue(r):filter==='delivered'?r.status==='delivered':!r.paid))&&(!query||`${r.id} ${r.doctor} ${r.clinic} ${r.identifier} ${r.type}`.toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>{
    if(a.status==='delivered'&&b.status!=='delivered')return 1;
    if(b.status==='delivered'&&a.status!=='delivered')return -1;
    return a.due-b.due;
  });
}
function casesPage() {
  const active=records.filter(r=>r.status!=='delivered').length;
  const past=records.filter(overdue).length;
  const due=records.filter(r=>r.status!=='delivered'&&r.due>=0&&r.due<=7).length;
  const out=records.filter(r=>!r.paid).reduce((n,r)=>n+r.unit*r.quantity,0);
  return `<section class="ops-page-heading"><div><span class="page-kicker">WORKSPACE / CASE MANAGEMENT</span><h1>Cases</h1><p>Every case, its next stage and promised delivery.</p></div><button class="btn-primary" data-action="add-case">＋ New case</button></section><div class="stats-row"><div class="stat-card"><span class="stat-label">Active cases</span><span class="stat-value">${active}</span></div><div class="stat-card tone-primary"><span class="stat-label">Due this week</span><span class="stat-value">${due}</span></div><div class="stat-card tone-danger"><span class="stat-label">Past due</span><span class="stat-value">${past}</span></div><div class="stat-card tone-warning"><span class="stat-label">Unpaid</span><span class="stat-value">${money(out)}</span></div></div><div class="cases-toolbar"><div class="filter-row"><div class="chips"><button class="chip ${filter==='all'?'active':''}" data-filter="all">All work</button><button class="chip ${filter==='overdue'?'active':''}" data-filter="overdue">Past due</button><button class="chip ${filter==='unpaid'?'active':''}" data-filter="unpaid">Unpaid</button><button class="chip ${filter==='delivered'?'active':''}" data-filter="delivered">Delivered</button></div></div><input class="search-input" id="case-search-preview" type="search" placeholder="⌕  Search case, doctor, clinic…" value="${escapeHTML(query)}" aria-label="Search by case, doctor or clinic"></div><section class="preview-card preview-case-table"><div class="preview-card-head"><div><h3>Work orders</h3><p>${matchingCases().length} cases · delivery dates ordered soonest first</p></div><span class="preview-click-hint">Select a row to inspect the case</span></div><div class="table-wrap"><table class="preview-table"><thead><tr><th>Received</th><th>Doctor / clinic</th><th>Case</th><th>Promised delivery</th><th>Status</th><th>Progress</th><th></th></tr></thead><tbody>${caseRows(matchingCases())}</tbody></table></div></section><aside class="preview-insight-bar"><span class="preview-insight-icon">i</span><span><strong>Prototype detail view.</strong> Click any case to review its progress and example financial snapshot. This demo does not connect to your account.</span></aside>`;
}
function caseDetail(id) {
  const r=records.find(x=>x.id===id); if(!r)return;
  const stages=r.stages.map((s,i)=>`<div class="case-stage-preview"><span class="case-stage-num">${String(i+1).padStart(2,'0')}</span><span><span class="case-stage-title">${escapeHTML(s[0])}</span><span class="case-stage-meta">${escapeHTML(s[1])} · ${s[3]} × ${money(s[2])}</span></span><span class="case-stage-amount">${money(s[2]*s[3])}</span></div>`).join('');
  const root=document.getElementById('modal-root');
  root.innerHTML=`<div class="case-modal-backdrop" id="case-detail-backdrop"><section class="case-modal case-detail-preview" role="dialog" aria-modal="true" aria-labelledby="case-detail-title"><header class="case-modal-header"><div><span class="case-modal-eyebrow">WORK ORDER / ${escapeHTML(r.id)}</span><h3 id="case-detail-title">${escapeHTML(r.doctor)}</h3><span class="case-modal-sub">${escapeHTML(r.clinic)} · ${escapeHTML(r.identifier)}</span></div><button class="modal-close" type="button" data-action="close-detail" aria-label="Close case details"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/onyx.svg#close"/></svg></button></header><div class="case-detail-banner"><div><span class="workspace-eyebrow">${escapeHTML(r.id)} · ${dayText(r.received,{day:'numeric',month:'long',year:'numeric'})}</span><h3>${escapeHTML(r.type)}</h3><p>${escapeHTML(r.label)}</p><div class="case-detail-chips">${badge(r)}<span class="badge badge-${r.paid?'success':'warning'}">${r.paid?'Paid':'Outstanding'}</span></div></div><img src="/assets/dental-crown-chrome.png" alt="Polished chrome dental crown reference illustration"></div><div class="case-summary-grid"><div class="case-summary-cell"><span>Received</span><b>${dayText(r.received,{day:'2-digit',month:'short',year:'numeric'})}</b></div><div class="case-summary-cell"><span>Promised delivery</span><b class="${overdue(r)?'cell-overdue':''}">${dayText(r.due,{day:'2-digit',month:'short',year:'numeric'})}</b></div><div class="case-summary-cell"><span>Current stage</span><b>${r.stage} of ${r.stageCount} · ${escapeHTML(r.stages[Math.min(r.stage-1,r.stages.length-1)][1])}</b></div></div><section class="detail-section"><div class="detail-section-head"><h4>Work specifications</h4><span class="dash-card-sub">${r.stages.length} billable items</span></div>${stages}<div class="case-detail-total"><span>Example case total</span><b>${money(r.unit*r.quantity)}</b></div></section><section class="detail-section case-detail-description"><h4>Lab notes</h4><p>${escapeHTML(r.note)}</p></section><div class="case-detail-footer"><p>Fictional example · preview only</p>${r.status==='delivered'?'<button type="button" class="btn-ghost" data-action="close-detail">Close</button>':`<button type="button" class="btn-primary" data-action="mark-delivered" data-id="${r.id}">Mark as delivered</button>`}</div></section></div>`;
  document.getElementById('detail-title-placeholder')?.focus();
  root.querySelector('[data-action="close-detail"]')?.focus();
}
function showToast(message) {
  const node=document.getElementById('preview-toast'); node.textContent=message; node.hidden=false; clearTimeout(toastTimer); toastTimer=setTimeout(()=>node.hidden=true,3600);
}
function render() {
  const titles={dashboard:'Overview',cases:'Cases',billing:'Invoices',expenses:'Expenses',pl:'Financial reports',inventory:'Inventory', 'price-list':'Price list','control-panel':'Control panel'};
  document.body.dataset.pageRoute=activeRoute;
  document.getElementById('page-title').textContent=titles[activeRoute]||'Overview';
  const activeNavRoute=activeRoute==='cases/new'?'cases':activeRoute;
  document.querySelectorAll('[data-route]').forEach(link=>{const active=link.dataset.route===activeNavRoute;link.classList.toggle('active',active);if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');});
  app.innerHTML=activeRoute==='dashboard'?home():casesPage();
  document.getElementById('active-count').textContent=String(records.filter(r=>r.status!=='delivered').length).padStart(2,'0');
}
function closeDetail() {
  document.getElementById('modal-root').innerHTML='';
  if (location.hash.startsWith('#case/')) {
    const target=activeRoute==='cases'?'#cases':'#dashboard';
    history.replaceState(null,'',`${location.pathname}${location.search}${target}`);
  }
}
function openRoute(value) {
  const [route, id] = value.replace(/^#/,'').split('/');
  if (id) { caseDetail(id); return; }
  closeDetail();
  if (['billing','expenses','pl','inventory','price-list','control-panel'].includes(route)) {
    showToast(`${route==='pl'?'Financial reports':route[0].toUpperCase()+route.slice(1)} stays in the existing application; this preview focuses on the Dashboard and Cases milestone.`);
    return;
  }
  if (route==='cases') { activeRoute='cases'; query=''; filter='all'; }
  else { activeRoute='dashboard'; }
  render();
  app.focus({preventScroll:true});
  document.body.classList.remove('preview-menu-open');
  document.getElementById('mobile-menu-toggle').setAttribute('aria-expanded','false');
}
window.addEventListener('hashchange',()=>openRoute(location.hash));
document.getElementById('theme-toggle').addEventListener('click',()=>{
  const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  document.documentElement.dataset.theme=next;
  try{localStorage.setItem('carnix-preview-theme',next);}catch{}
  const button=document.getElementById('theme-toggle');
  button.textContent=next==='dark'?'☀':'◐';
  button.setAttribute('aria-label',`Switch to ${next==='dark'?'light':'dark'} theme`);
  button.title=`Switch to ${next==='dark'?'light':'dark'} theme`;
});
document.getElementById('mobile-menu-toggle').addEventListener('click',event=>{
  const open=!document.body.classList.contains('preview-menu-open');
  document.body.classList.toggle('preview-menu-open',open);
  event.currentTarget.setAttribute('aria-expanded',String(open));
});
document.getElementById('mobile-backdrop').addEventListener('click',()=>{
  document.body.classList.remove('preview-menu-open');
  document.getElementById('mobile-menu-toggle').setAttribute('aria-expanded','false');
});
document.addEventListener('click',event=>{
  const route=event.target.closest('[data-route]');
  if(route){event.preventDefault();location.hash=route.getAttribute('href');return;}
  const row=event.target.closest('[data-open]');
  if(row){location.hash=`case/${row.dataset.open}`;return;}
  const filterButton=event.target.closest('[data-filter]');
  if(filterButton){filter=filterButton.dataset.filter;render();return;}
  const go=event.target.closest('[data-go="cases"]');if(go){location.hash='cases';return;}
  const close=event.target.closest('[data-action="close-detail"]');if(close){closeDetail();return;}
  const backdrop=event.target.id==='case-detail-backdrop';if(backdrop){closeDetail();return;}
  const add=event.target.closest('[data-action="add-case"]');if(add){showToast('Case entry remains in the existing application. Preview changes never create records.');return;}
  const deliver=event.target.closest('[data-action="mark-delivered"]');
  if(deliver){const record=records.find(r=>r.id===deliver.dataset.id);if(record){record.status='delivered';caseDetail(record.id);render();showToast(`${record.id} marked delivered in this temporary browser preview only.`);} }
});
document.addEventListener('input',event=>{
  if(event.target.id==='case-search-preview'){query=event.target.value;const pos=event.target.selectionStart??query.length;const shown=app.querySelector('#case-search-preview');render();const updated=app.querySelector('#case-search-preview');updated.focus();updated.setSelectionRange(pos,pos);}
});
document.addEventListener('keydown',event=>{
  if((event.key==='Enter'||event.key===' ')&&event.target.matches('tr[data-open]')){event.preventDefault();location.hash=`case/${event.target.dataset.open}`;}
  if(event.key==='Escape'){closeDetail();document.body.classList.remove('preview-menu-open');}
});
let savedTheme='light';try{savedTheme=localStorage.getItem('carnix-preview-theme')||'light';}catch{}
document.documentElement.dataset.theme=savedTheme==='dark'?'dark':'light';
const themeButton=document.getElementById('theme-toggle');
if(savedTheme==='dark'){themeButton.textContent='☀';themeButton.setAttribute('aria-label','Switch to light theme');}
render();
openRoute(location.hash||'#dashboard');
