// Capture fictional-fixture screenshots of every CARNIX application route.
// Usage: npm install --prefix /tmp/lab-tour-browser puppeteer-core @sparticuz/chromium
//        node snapshots/capture-app.mjs [http://127.0.0.1:4173/]
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';

const browserDir = process.env.LAB_TOUR_BROWSER || '/tmp/lab-tour-browser';
const require = createRequire(path.join(browserDir, 'index.js'));
const puppeteer = require('puppeteer-core');
process.env.AWS_EXECUTION_ENV ??= 'AWS_Lambda_nodejs22.x';
const { default: chromium } = await import(pathToFileURL(path.join(browserDir, 'node_modules/@sparticuz/chromium/build/index.js')).href);
const chartBundle = await readFile(path.join(browserDir, 'node_modules/chart.js/dist/chart.umd.js'), 'utf8');
const base = process.argv[2] || 'http://127.0.0.1:4173/';
const outDir = path.resolve('snapshots');
await mkdir(outDir, { recursive: true });

const mockModule = String.raw`
const uid = '11111111-1111-4111-8111-111111111111';
const today = new Date().toISOString().slice(0, 10);
const date = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0,10); };
const doctors = [
 {id:'d1',doctor_code:'DOC-001',name:'Dr. Meera Rao',clinic_name:'Coral Bay Dental',phone:'+91 98765 10001',address:'12 Marina Road, Chennai',active:true},
 {id:'d2',doctor_code:'DOC-002',name:'Dr. Arjun Nair',clinic_name:'Pearl Smile Studio',phone:'+91 98765 10002',address:'8 Cathedral Road, Chennai',active:true},
 {id:'d3',doctor_code:'DOC-003',name:'Dr. Asha Iyer',clinic_name:'Lotus Dental Care',phone:'+91 98765 10003',address:'24 Anna Nagar, Chennai',active:true},
];
const cases = [
 {id:'00000000-0000-4000-8000-000000000001',received_date:date(-5),doctor_id:'d1',doctor_name:'Dr. Meera Rao',patient_identifier:'CB-2401',case_type:'Crown',label:'Zirconia crown',unit_price:4200,quantity:1,delivery_date:date(2),delivered_at:null,status:'in-queue',payment_status:false,notes:'Shade A2 · upper right',tray_id:'tray-1',created_at:new Date().toISOString()},
 {id:'00000000-0000-4000-8000-000000000002',received_date:date(-4),doctor_id:'d2',doctor_name:'Dr. Arjun Nair',patient_identifier:'PS-1837',case_type:'Bridge',label:'3-unit bridge',unit_price:9000,quantity:1,delivery_date:date(3),delivered_at:null,status:'received',payment_status:false,notes:'',tray_id:'tray-1',created_at:new Date().toISOString()},
 {id:'00000000-0000-4000-8000-000000000003',received_date:date(-3),doctor_id:'d3',doctor_name:'Dr. Asha Iyer',patient_identifier:'LD-9082',case_type:'Implant crown',label:'Implant crown',unit_price:6500,quantity:1,delivery_date:date(4),delivered_at:null,status:'in-production',payment_status:false,notes:'Custom abutment',tray_id:'tray-2',created_at:new Date().toISOString()},
 {id:'00000000-0000-4000-8000-000000000004',received_date:date(-2),doctor_id:'d1',doctor_name:'Dr. Meera Rao',patient_identifier:'CB-2402',case_type:'Veneer',label:'Porcelain veneer',unit_price:5000,quantity:2,delivery_date:date(5),delivered_at:null,status:'quality-check',payment_status:false,notes:'',tray_id:'tray-2',created_at:new Date().toISOString()},
 {id:'00000000-0000-4000-8000-000000000005',received_date:date(-1),doctor_id:'d2',doctor_name:'Dr. Arjun Nair',patient_identifier:'PS-1838',case_type:'Crown',label:'Zirconia crown',unit_price:4200,quantity:1,delivery_date:date(6),delivered_at:null,status:'ready-for-dispatch',payment_status:true,notes:'',tray_id:'tray-3',created_at:new Date().toISOString()},
 {id:'00000000-0000-4000-8000-000000000006',received_date:date(-8),doctor_id:'d3',doctor_name:'Dr. Asha Iyer',patient_identifier:'LD-9072',case_type:'Night guard',label:'Hard night guard',unit_price:2800,quantity:1,delivery_date:date(-1),delivered_at:null,status:'delivered',payment_status:true,notes:'',tray_id:'tray-3',created_at:new Date().toISOString()},
];
const stages = cases.map((c,i)=>({id:'s'+(i+1),case_id:c.id,position:0,case_type:c.case_type,label:c.label,unit_price:c.unit_price,quantity:c.quantity,amount:c.unit_price*c.quantity}));
for (const c of cases) c.case_stages = stages.filter(s=>s.case_id===c.id);
const users = [
 {id:uid,name:'Alex Morgan',email:'alex@carnix.demo',role:'admin',created_at:date(-500)},
 {id:'22222222-2222-4222-8222-222222222222',name:'Riya Patel',email:'riya@carnix.demo',role:'tech',created_at:date(-120)},
 {id:'33333333-3333-4333-8333-333333333333',name:'Dev Kumar',email:'dev@carnix.demo',role:'dispatcher',created_at:date(-90)},
];
const dispatches = [{id:'dispatch-1',dispatch_ref:'DSP-2026-014',batch_id:'batch-1',dispatch_batches:{batch_ref:'BATCH-014'},tray_id:'tray-3',delivery_date:date(1),destination:'Pearl Smile Studio',method:'Lab delivery',courier_name:'Dev Kumar',status:'preparing',dispatched_at:null,created_at:new Date().toISOString()}];
const tickets = [
 {id:'ticket-1',ticket_number:'TKT-1042',title:'Ceramic shade mismatch',description:'Shade guide needs verification before production.',category:'quality',priority:'high',status:'in-progress',created_by:uid,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),case_id:cases[3].id},
 {id:'ticket-2',ticket_number:'TKT-1041',title:'Scanner calibration',description:'Please check the scan station calibration.',category:'equipment',priority:'normal',status:'open',created_by:uid,created_at:new Date(Date.now()-86400000).toISOString(),updated_at:new Date(Date.now()-86400000).toISOString(),case_id:null},
];
const tables = {
 users, doctors, cases, case_stages:stages,
 settings:[{id:1,daily_dispatch_capacity:12,minimum_working_days:7,lab_name:'CARNIX Dental Laboratory',currency:'INR',working_days:[1,2,3,4,5]}],
 price_list:[{id:'p1',case_type:'Crown',label:'Zirconia crown',price:4200,active:true},{id:'p2',case_type:'Bridge',label:'3-unit bridge',price:9000,active:true},{id:'p3',case_type:'Veneer',label:'Porcelain veneer',price:5000,active:true},{id:'p4',case_type:'Night guard',label:'Hard night guard',price:2800,active:true}],
 inventory:[{id:'i1',name:'Zirconia blank',category:'Materials',unit:'piece',quantity:18,min_quantity:8,vendor:'Dental Supplies Co',notes:'A2 shade'},{id:'i2',name:'Ceramic stain kit',category:'Materials',unit:'set',quantity:3,min_quantity:4,vendor:'Ceramix',notes:'Reorder soon'},{id:'i3',name:'Gloves',category:'Consumables',unit:'box',quantity:12,min_quantity:5,vendor:'Medilab',notes:''}],
 production_tasks:[
  {id:'task-1',case_id:cases[2].id,title:'Design restoration',instructions:'Review scan and design crown.',position:0,status:'in-progress',assigned_to:users[1].id,blocked_reason:null,started_at:new Date().toISOString(),completed_at:null,created_at:new Date().toISOString()},
  {id:'task-2',case_id:cases[2].id,title:'Mill and finish',instructions:'Mill zirconia and finish margins.',position:1,status:'pending',assigned_to:null,blocked_reason:null,started_at:null,completed_at:null,created_at:new Date().toISOString()},
  {id:'task-3',case_id:cases[3].id,title:'Final inspection',instructions:'Verify shade and contacts.',position:0,status:'pending',assigned_to:users[1].id,blocked_reason:null,started_at:null,completed_at:null,created_at:new Date().toISOString()},
 ],
 qc_reviews:[{id:'qc-1',case_id:cases[4].id,outcome:'passed',checklist_snapshot:[{label:'Fit verified',result:'pass'},{label:'Shade confirmed',result:'pass'}],reason:null,reviewer_id:users[0].id,reviewed_at:new Date().toISOString()}],
 dispatches, dispatch_items:[{id:'di-1',dispatch_id:'dispatch-1',case_id:cases[4].id,tray_slot:4,outcome:'pending'}],
 dispatch_trays:[{id:'tray-1',tray_code:'TRAY-01',active:true,created_at:date(-100)},{id:'tray-2',tray_code:'TRAY-02',active:true,created_at:date(-80)},{id:'tray-3',tray_code:'TRAY-03',active:true,created_at:date(-50)}],
 expenses:[{id:'e1',date:date(-2),category:'Materials',vendor:'Dental Supplies Co',description:'Zirconia blanks',amount:12600,payment_type:'UPI',status:'Paid',paid_from:'Current account',frequency:'One time',is_asset:false,notes:'Monthly restock',created_by:uid},{id:'e2',date:date(-5),category:'Utilities',vendor:'TNEB',description:'Electricity bill',amount:8400,payment_type:'Bank transfer',status:'Paid',paid_from:'Current account',frequency:'One time',is_asset:false,notes:'',created_by:uid}],
 inventory_movements:[], invoices:[{id:'inv-1',invoice_number:'INV-2026-019',doctor_name:'Dr. Arjun Nair',start_date:date(-30),end_date:date(-1),total:8400,status:'unpaid',generated_at:date(-2),paid_at:null,created_by:uid}],invoice_items:[{id:'ii-1',invoice_id:'inv-1',case_id:cases[4].id,description:'Zirconia crown',unit_price:4200,quantity:2,amount:8400}],
 issue_tickets:tickets,issue_ticket_comments:[{id:'comment-1',ticket_id:'ticket-1',body:'Please recheck the shade card.',created_by:users[1].id,created_at:new Date().toISOString()}],
 activity_audit_log:[{id:'audit-1',table_name:'cases',record_id:cases[2].id,operation:'UPDATE',actor_id:uid,actor_name:'Alex Morgan',occurred_at:new Date().toISOString(),changed_fields:['status'],old_data:{status:'received'},new_data:{status:'in-production'}}],
 branding:[],delivery_runs:[{id:'run-1',delivery_date:date(1),agent_id:users[2].id,status:'assigned',created_at:new Date().toISOString()}],delivery_stop_cases:[],delivery_push_subscriptions:[],
 };
class Query {
 constructor(table){this.table=table;this.filters=[];this.orders=[];this.limitValue=null;this.rangeValue=null;this.action='select';this.payload=null;this.singleMode=null;this.countMode=false;this.head=false;}
 select(_columns,options){if(options?.count)this.countMode=true;this.head=Boolean(options?.head);return this;}
 insert(payload){this.action='insert';this.payload=payload;return this;}
 upsert(payload){this.action='upsert';this.payload=payload;return this;}
 update(payload){this.action='update';this.payload=payload;return this;}
 delete(){this.action='delete';return this;}
 eq(k,v){this.filters.push(r=>String(r?.[k])===String(v));return this;}
 neq(k,v){this.filters.push(r=>String(r?.[k])!==String(v));return this;}
 is(k,v){this.filters.push(r=>v==='null'?r?.[k]==null:r?.[k]===v);return this;}
 not(k,op,v){if(op==='is'&&v==='null')this.filters.push(r=>r?.[k]!=null);return this;}
 in(k,values){this.filters.push(r=>values.includes(r?.[k]));return this;}
 gte(k,v){this.filters.push(r=>String(r?.[k]??'')>=String(v));return this;}
 lte(k,v){this.filters.push(r=>String(r?.[k]??'')<=String(v));return this;}
 gt(k,v){this.filters.push(r=>r?.[k]>v);return this;}
 lt(k,v){this.filters.push(r=>r?.[k]<v);return this;}
 like(){return this;} ilike(){return this;} or(){return this;} match(){return this;} contains(){return this;}
 order(k,options={}){this.orders.push([k,options.ascending!==false]);return this;}
 limit(v){this.limitValue=v;return this;} range(a,b){this.rangeValue=[a,b];return this;}
 single(){this.singleMode='single';return this;} maybeSingle(){this.singleMode='maybe';return this;}
 then(resolve,reject){return this.execute().then(resolve,reject);}
 async execute(){let rows=[...(tables[this.table]||[])];for(const f of this.filters)rows=rows.filter(f);for(const [k,asc] of this.orders.reverse())rows.sort((a,b)=>String(a?.[k]??'').localeCompare(String(b?.[k]??''))*(asc?1:-1));
  if(this.action==='insert'||this.action==='upsert'){const xs=Array.isArray(this.payload)?this.payload:[this.payload];rows=xs.map((r,i)=>({id:r.id||this.table+'-new-'+i,...r}));}
  if(this.action==='update')rows=rows.map(r=>({...r,...this.payload}));if(this.action==='delete')rows=[];
  if(this.table==='users')rows=rows.map(r=>r.id===uid?{...r,role:activeRole}:r);
  const total=rows.length;if(this.rangeValue)rows=rows.slice(this.rangeValue[0],this.rangeValue[1]+1);if(this.limitValue!=null)rows=rows.slice(0,this.limitValue);
  let data=this.head?null:rows;if(this.singleMode)data=rows[0]??null;
  return {data,error:null,count:this.countMode?total:null};
 }
}
function rpc(name,args={}){let data=[];if(name==='list_production_technicians'||name==='list_delivery_agents')data=users.filter(u=>u.role==='tech'||u.role==='dispatcher');if(name==='list_qc_checklist_templates')data=[{id:'tpl-1',case_type:'Crown',version:2,checklist:[{label:'Fit verified',required:true},{label:'Shade confirmed',required:true}]}];if(name==='get_my_production_work')data=tables.production_tasks.filter(t=>t.assigned_to===users[1].id).map(t=>({task_id:t.id,case_id:t.case_id,title:t.title,status:t.status,blocked_reason:t.blocked_reason,doctor_name:cases.find(c=>c.id===t.case_id)?.doctor_name,patient_identifier:cases.find(c=>c.id===t.case_id)?.patient_identifier,delivery_date:cases.find(c=>c.id===t.case_id)?.delivery_date,case_stages:[]}));if(name==='get_my_delivery_stops')data=[{stop_id:'stop-1',run_id:'run-1',run_status:'assigned',delivery_date:date(1),delivery_status:'assigned',delivery_case_count:2,pickup_status:null,doctor_name:'Dr. Arjun Nair',clinic_name:'Pearl Smile Studio',clinic_address:'8 Cathedral Road, Chennai',latitude:13.0604,longitude:80.2496,stop_order:1,case_ids:[cases[4].id]}];if(name==='get_storage_stats')data={totalBytes:1240000,totalFiles:38,buckets:[{bucket:'case-files',files:24,bytes:980000},{bucket:'branding',files:14,bytes:260000}]};if(name==='get_database_stats')data={databaseBytes:73400320,connections:4,tables:[]};if(name==='get_activity_stats')data={cases:cases.length,delivered:1,doctors:doctors.length,users:users.length};if(name==='admin_export_records')data={};if(name==='next_invoice_number')data='INV-2026-020';return Promise.resolve({data,error:null});}
const activeRole=location.hash.includes('/delivery')?'delivery_agent':'admin';
const session={user:{id:uid,email:'alex@carnix.demo',aud:'authenticated',role:'authenticated'}};
export const supabase={
 auth:{getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:session.user},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null})},
 from:(table)=>new Query(table),rpc,
 storage:{from:()=>({getPublicUrl:(p)=>({data:{publicUrl:'/assets/logo.webp?'+p}}),list:async()=>({data:[],error:null}),upload:async()=>({data:{},error:null}),remove:async()=>({data:[],error:null})})},
};
export default supabase;
`;

const routes = [
 ['dashboard','', 'admin'],['cases','cases','admin'],['case-entry','cases/new','admin'],['production','production','admin'],['dispatch-planning','dispatch','admin'],['my-deliveries','delivery','delivery_agent'],['doctor-directory','doctor-directory','admin'],['issue-tickets','tickets','admin'],['invoices','billing','admin'],['expenses','expenses','admin'],['financial-reports','pl','admin'],['inventory','inventory','admin'],['price-list','price-list','admin'],['control-panel','control-panel','admin'],['import-export','data-tools','admin'],['activity-log','activity-log','admin'],['demo-workbench','demo','admin'],
];
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:'shell'});
try {
 for(const [name,width,height,mobile] of [['login',1440,1000,false],['login',390,844,true]]){
  const page=await browser.newPage();await page.setViewport({width,height,deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile});
  const loginModule = `export const supabase={auth:{getSession:async()=>({data:{session:null},error:null})}};`;
  await page.setRequestInterception(true);page.on('request',req=>{if(req.url().includes('/assets/js/supabase.js'))req.respond({status:200,contentType:'text/javascript',body:loginModule});else if(/^https:\/\//.test(req.url()))req.respond({status:200,contentType:'text/javascript',body:''});else req.continue();});
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForSelector('#login-form');await new Promise(r=>setTimeout(r,250));await page.screenshot({path:path.join(outDir,`page-${name}-${mobile?'mobile':'desktop'}.png`)});await page.close();
 }
 for(const [name,route,role] of routes){
  for(const [width,height,mobile] of [[1440,1000,false],[390,844,true]]){
   const page=await browser.newPage();await page.setViewport({width,height,deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile});
   page.on('console',msg=>{if(msg.type()==='error'&&!/favicon|fonts\.googleapis/.test(msg.text()))console.warn(`[${name}] ${msg.text()}`);});
   await page.setRequestInterception(true);page.on('request',req=>{if(req.url().includes('/assets/js/supabase.js'))req.respond({status:200,contentType:'text/javascript',body:mockModule});else if(req.url().includes('/chart.js@4.4.1/dist/chart.umd.min.js'))req.respond({status:200,contentType:'text/javascript',body:chartBundle});else if(/^https:\/\//.test(req.url()))req.respond({status:200,contentType:'text/javascript',body:''});else req.continue();});
   if(route==='demo')await page.evaluateOnNewDocument(()=>localStorage.setItem('carnix-demo-mode-enabled','true'));
   if(mobile)await page.evaluateOnNewDocument(()=>localStorage.setItem('carnix-assistant-state','collapsed'));
   const hash=route?`#/${route}`:'#/';await page.goto(`${base}app.html${hash}`,{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.querySelector('#page-title')?.textContent && document.querySelector('#app')?.children.length>0,{timeout:20000});
   await new Promise(r=>setTimeout(r,350));
   const actual=await page.evaluate(()=>({title:document.querySelector('#page-title')?.textContent,route:document.body.dataset.route,content:document.querySelector('#app')?.innerText?.slice(0,80)}));
   if(actual.route!==route&&!(route===''&&actual.route==='dashboard'))console.warn(`Expected ${route}, got ${JSON.stringify(actual)}`);
   await page.screenshot({path:path.join(outDir,`page-${name}-${mobile?'mobile':'desktop'}.png`)});await page.close();
  }
 }
} finally {await browser.close();}
console.log(`Saved app route snapshots to ${outDir}`);
