import{CROP_GROWTH}from'./crop-growth.mjs';
import{visitReport,recordFarmVisits}from'./farm-visits.mjs';
import{recordObservation}from'./storage-observations.mjs';
import{DASHBOARD_LOG_LIMIT}from'./dashboard-options.mjs';
import{reservationState}from'./tile-reservations.mjs';
import{workSettings}from'./work-settings.mjs';
import{farmClaimSnapshot,recordFarmScan}from'./farm-claims.mjs';
import{RUNNER_VERSION}from'./dashboard-model.mjs';
import{readDashboardCache,writeDashboardCache,clearDashboardCache}from'./dashboard-cache.mjs';
import{randomUUID}from'node:crypto';
import{defaults,emptyWorkspace,validateConfig,effective,int,text,world,fail,PHASES}from'./config.mjs';
import{applyBotLevel,applyCropPriority,latestCropReports}from'./crop-levels.mjs';
export class ControlStore{
 constructor(db,prefix='root_rotation_'){this.db=db;this.prefix=prefix;this.configCache=null;this.configCacheAt=0;this.dashboardCache=null;this.dashboardCacheAt=0;this.dashboardInflight=null;for(const n of ['config','bots','claims','commands','events','storage'])this[n]=db.collection(prefix+n);}
 invalidateDashboard(){this.dashboardCache=null;this.dashboardCacheAt=0;clearDashboardCache(this.prefix).catch(()=>{});}
 async prepare({empty=false}={}){await Promise.all([this.commands.createIndex({bot_index:1,seq:-1}),this.events.createIndex({expires_at:1},{expireAfterSeconds:0}),this.claims.createIndex({gc_at:1},{expireAfterSeconds:0}),this.bots.createIndex({last_seen:1})]);await this.config.updateOne({_id:'main'},{$setOnInsert:{generation:randomUUID(),revision:1,commandSeq:0,value:validateConfig(empty?emptyWorkspace():defaults()),updated_at:new Date()}},{upsert:true});return this;}
 async event(type,detail={}){await this.events.insertOne({type,...detail,at:new Date(),expires_at:new Date(Date.now()+7*86400000)});}
 async configuration(includeHistory=false){
  if(!includeHistory&&this.configCache&&Date.now()-this.configCacheAt<3000)return structuredClone(this.configCache);
  const doc=await this.config.findOne({_id:'main'},includeHistory?{projection:{'history.value':0}}:{projection:{history:0}});
  if(!includeHistory&&doc){this.configCache=doc;this.configCacheAt=Date.now();}
  return doc;
 }
 async saveConfig(raw,revision,generation){
  const value=validateConfig(raw);int(revision,1,1e9,'revision');
  const old=await this.configuration();if(old.revision!==revision||(generation!==undefined&&generation!==old.generation))fail('Configuration changed in another browser. Your draft has been preserved.',409);
  const doc=await this.config.findOneAndUpdate({_id:'main',revision,generation:old.generation},{$set:{value,updated_at:new Date()},$inc:{revision:1},$push:{history:{$each:[{revision:old.revision,value:old.value,at:old.updated_at||new Date()}],$slice:-20}}},{returnDocument:'after'});
  if(!doc)fail('Configuration changed in another browser. Your draft has been preserved.',409);
  this.configCache=null;this.configCacheAt=0;this.invalidateDashboard();
  await this.event('config_saved',{revision:doc.revision});return doc;
 }
 async revision(n){int(n,1,1e9,'revision');const cfg=await this.config.findOne({_id:'main'});const found=cfg.revision===n?{revision:n,value:cfg.value}:(cfg.history||[]).find(h=>h.revision===n);if(!found)fail('Saved revision no longer available',404);return{revision:n,config:found.value};}
 async assignedFor(bot,cfg){const assigned=effective(cfg.value,bot._id);if(typeof bot.level!=='number')return applyCropPriority(assigned);return applyBotLevel(assigned,bot.level,await latestCropReports(this));}
 async register(raw){const index=int(raw.bot_index,1,1000,'bot index'),instance=text(raw.instance,120,'client instance');const cfg=await this.configuration();effective(cfg.value,index);const now=new Date(),known=await this.bots.findOne({_id:index,instance,generation:cfg.generation}),session=known?.session||randomUUID();const level=Number.isSafeInteger(raw.level)&&raw.level>=0&&raw.level<=200?raw.level:null;let doc;try{doc=await this.bots.findOneAndUpdate({_id:index,$or:[{instance},{last_seen:{$lt:new Date(now-90000)}},{session:{$exists:false}}]},{$set:{instance,session,generation:cfg.generation,last_seen:now,name:typeof raw.name==='string'?raw.name.slice(0,80):'Bot '+index,phase:'idle',connection:0,protocol_version:raw.protocol==='bountiful-root-rotation/v2'?2:1,runner_version:typeof raw.runner_version==='string'?raw.runner_version.slice(0,40):null,...(level!=null?{level}:{})},$setOnInsert:{desired_mode:'paused',command_seq:0}},{upsert:true,returnDocument:'after'});}catch(e){if(e.code===11000){const live=await this.bots.findOne({_id:index});const conflict=Object.assign(new Error('This bot already has a live rotation session at index '+index+' ('+(live?.name||'unknown bot')+'; heartbeat '+Math.floor(Math.max(0,+now-+(live?.last_seen||now))/1000)+'s ago). Stop its old script first.'),{status:409,retry_ms:Math.max(5000,Math.min(90000,+(live?.last_seen||now)+90000-now+100))});throw conflict;}throw e;}await this.event('bot_registered',{bot_index:index});return{session:doc.session,...await this.workerState(doc,cfg)};}
 async session(raw){
  if(typeof raw.generation!=='string')fail('Monitor was reset. Register a new session.',409);
  const index=int(raw.bot_index,1,1000,'bot index'),session=text(raw.session,120,'session');
  const[cfg,bot]=await Promise.all([this.configuration(),this.bots.findOne({_id:index,session,generation:raw.generation})]);
  if(raw.generation!==cfg.generation)fail('Monitor was reset. Register a new session.',409);
  if(!bot)fail('Bot session expired or replaced',409);effective(cfg.value,index);return{bot,cfg};
 }
 async workerState(bot,cfg){const assigned=await this.assignedFor(bot,cfg);return{protocol_version:2,capabilities:{mixed_work:true,farm_claims:true},generation:cfg.generation,revision:cfg.revision,server_time:Date.now(),mode:assigned.enabled?bot.desired_mode:'paused',config:assigned,commands:await this.commands.find({bot_index:bot._id,generation:cfg.generation,status:{$in:['requested','acknowledged']}}).sort({seq:1}).limit(20).toArray()};}
 async sync(raw){const{bot,cfg}=await this.session(raw);const now=new Date();const report=raw.report||{};if(raw.report&&(typeof raw.report!=='object'||Array.isArray(raw.report)))fail('Invalid bot report');const phase=PHASES.includes(report.phase)?report.phase:'idle';const number=(v,min=0,max=1e12)=>Number.isFinite(v)&&v>=min&&v<=max?v:null;
 const snapshot=raw.report?{phase,connection:number(report.connection,0,255),world:report.world&&report.world!=='EXIT'?world(report.world):'EXIT',farm:report.farm?world(report.farm):null,x:number(report.x,0,1000),y:number(report.y,0,1000),inventory:{seeds:number(report.seeds),blocks:number(report.blocks),cuttings:number(report.cuttings),spray:number(report.spray),gems:number(report.gems)},applied_revision:number(report.applied_revision,0,1e9),last_message:typeof report.message==='string'?report.message.slice(0,400):'',...(typeof report.runner_version==='string'?{runner_version:report.runner_version.slice(0,40)}:{}),...(Number.isSafeInteger(report.level)&&report.level>=0&&report.level<=200?{level:report.level}:{}),last_seen:now}:{last_seen:now};
 if(Object.hasOwn(report,'farm_visit'))snapshot.farm_visit=report.farm_visit===false?null:visitReport(report.farm_visit,+now);
 await this.bots.updateOne({_id:bot._id,session:bot.session,generation:cfg.generation},{$set:snapshot});Object.assign(bot,snapshot);
 if(report.farm_visits)await recordFarmVisits(this.bots,bot,report.farm_visits,+now);
 if(report.storage)await recordObservation(this.storage,report.storage,bot,now);
 if(report.farm_progress){
  const p=report.farm_progress,n=world(p.world),item=int(p.item_id,1,9999999,'farm crop');
  const counts={};for(const k of ['trees','ready','growing','empty','mature_roots'])counts[k]=int(p[k],0,250000,'farm '+k);
  if(counts.ready+counts.growing!==counts.trees)fail('Inconsistent farm tree counts');
  if(!Number.isSafeInteger(p.observed_ms)||p.observed_ms<=0||p.observed_ms>+now+5000)fail('Invalid farm scan time');
  const key=n+':'+item,previous=bot.farm_observations?.[key];
  if(!previous||+new Date(previous.observed_at)<p.observed_ms){
   const entry={...counts,world:n,item_id:item,stage:p.stage==='leaving'?'leaving':'scan',observed_at:new Date(Math.min(+now,p.observed_ms)),bot_index:bot._id,bot_name:bot.name,grow_duration_s:CROP_GROWTH[item]?.seconds||null,timing_samples:int(p.timing_samples||0,0,counts.growing,'timing samples'),timing_complete:(p.timing_samples||0)===counts.growing};
   for(const k of ['remaining_avg_s','remaining_min_s','remaining_max_s'])entry[k]=Number.isFinite(p[k])?int(p[k],0,31536000,k):null;
   await this.bots.updateOne({_id:bot._id,session:bot.session},{$set:{['farm_observations.'+key]:entry}});
   await recordFarmScan(this.db,this.prefix,{...entry,_id:key});
  }
 }
 if(report.health){
  const h=report.health,n=world(h.world),codes=['ok','door_failed','no_access','partial_access','no_path','empty_stock','storage_blocked','level_restricted'];
  if(!codes.includes(h.code))fail('Invalid health status');
  const entry={code:h.code,detail:typeof h.detail==='string'?h.detail.slice(0,300):'',attempts:Number.isSafeInteger(h.attempts)?Math.max(0,Math.min(1000,h.attempts)):0,kind:h.kind==='storage'?'storage':'farm',at:now};
  await this.bots.updateOne({_id:bot._id,session:bot.session},{$set:{['health.'+n]:entry}});
 }
 if(report.transfers){
  if(!Array.isArray(report.transfers)||report.transfers.length>20)fail('Invalid transfer receipts');
  const all=new Map((bot.recent_transfers||[]).map(t=>[t.id,t]));
  for(const t of report.transfers){
   if(!['pickup','drop'].includes(t.kind))fail('Invalid storage transfer');
   const id=text(t.id,200,'receipt ID'),entry={id,world:world(t.world),item_id:int(t.item_id,1,9999999,'receipt item'),amount:int(t.amount,1,200,'receipt amount'),kind:t.kind,at:now,bot_index:bot._id,bot_name:bot.name};
   if(!all.has(id))all.set(id,entry);
  }
  await this.bots.updateOne({_id:bot._id,session:bot.session},{$set:{recent_transfers:[...all.values()].slice(-10)}});
 }
 if(raw.report&&snapshot.last_message&&snapshot.last_message!==bot.previous_message){
  await this.bots.updateOne({_id:bot._id,session:bot.session},{$set:{previous_message:snapshot.last_message},$push:{recent_logs:{$each:[{at:now,message:snapshot.last_message,phase}],$slice:-5}}});
 }

 if(Array.isArray(raw.acks))for(const a of raw.acks.slice(0,20)){if(!['acknowledged','completed','failed'].includes(a.status))fail('Invalid command acknowledgement');await this.commands.updateOne({_id:a.id,bot_index:bot._id,generation:cfg.generation,status:{$in:a.status==='acknowledged'?['requested']:['requested','acknowledged']}},{$set:{status:a.status,ack_session:bot.session,ack_at:now,detail:typeof a.detail==='string'?a.detail.slice(0,300):''}});}
 return this.workerState(bot,cfg);}
 async command(raw){if(!['start','pause','resume','stop','retry','skip'].includes(raw.action))fail('Unsupported command');const cfg=await this.config.findOneAndUpdate({_id:'main'},{$inc:{commandSeq:1}},{returnDocument:'after'});const ids=raw.targets==='all'?cfg.value.bots.map(b=>b.index):raw.targets;if(!Array.isArray(ids)||ids.length>100||ids.some(i=>!cfg.value.bots.some(b=>b.index===i)))fail('Unknown command target');if(!ids.length)return{seq:cfg.commandSeq,targets:[],mode:null};const seq=cfg.commandSeq,mode=['retry','skip'].includes(raw.action)?null:['start','resume'].includes(raw.action)?'running':raw.action==='stop'?'stopped':'paused',now=new Date();
 if(['retry','skip'].includes(raw.action)){for(const index of new Set(ids)){const b=await this.bots.findOne({_id:index});if(!['2026-12-22.5','2026-12-22.6','2026-12-23.1','2026-12-27.1','2026-12-27.2','2026-12-27.3','2026-12-27.4','2026-12-27.5','2026-12-27.6','2026-12-27.7','2026-12-27.8','2026-12-29.1','2026-12-29.2','2026-12-29.3','2026-12-29.4','2026-12-29.5','2026-12-29.6','2026-12-30.1','2026-12-31.1','2026-12-31.2','2026-12-31.3','2026-12-31.5','2027-01-01.1','2027-01-01.2','2027-01-01.3'].includes(b?.runner_version))fail('Install the dashboard preview runner on bot '+index+' to use Retry / Skip',409);}}
 for(const index of new Set(ids)){await this.commands.updateMany({bot_index:index,seq:{$lt:seq},status:{$in:['requested','acknowledged']}},{$set:{status:'superseded'}});const commandId=randomUUID();await this.commands.insertOne({_id:commandId,generation:cfg.generation,bot_index:index,seq,action:raw.action,status:'requested',at:now});await this.bots.updateOne({_id:index},{$setOnInsert:{desired_mode:'paused',command_seq:0}},{upsert:true});await this.bots.updateOne({_id:index,command_seq:{$lt:seq}},{$set:{...(mode?{desired_mode:mode}:{}),command_seq:seq}});await this.commands.updateMany({bot_index:index,seq:{$lt:seq},status:{$in:['requested','acknowledged']}},{$set:{status:'superseded'}});const latest=await this.bots.findOne({_id:index});if(latest.command_seq>seq)await this.commands.updateOne({_id:commandId},{$set:{status:'superseded'}});}
 await this.event('command_requested',{action:raw.action,targets:ids,seq});this.invalidateDashboard();return{seq,targets:ids,mode};}
 async claim(raw){const{bot,cfg}=await this.session(raw),assigned=await this.assignedFor(bot,cfg);if(bot.desired_mode!=='running'||!assigned.enabled||!assigned.settings.roots.enabled)fail('Bot is not permitted to punch roots',403);const farm=world(raw.world);if(!assigned.farms.some(f=>f.world===farm))fail('World is not assigned to this bot',403);const x=int(raw.x,0,499,'root X'),y=int(raw.y,0,299,'root Y'),request=text(raw.request_id,120,'claim request');const batch=Math.floor(x/5)*5,id=cfg.generation+':'+farm+':'+y+':'+batch,r=assigned.settings.roots,now=new Date();
 try{await this.claims.insertOne({_id:id,generation:cfg.generation,world:farm,x:batch,y,state:'free',available_at:new Date(0),gc_at:new Date(+now+7*86400000)});}catch(e){if(e.code!==11000)throw e;}
 const existing=await this.claims.findOne({_id:id,state:'held',owner_session:bot.session,request_id:request,lease_until:{$gt:now}});if(existing)return this.claimReply(existing,now);
 const doc=await this.claims.findOneAndUpdate({_id:id,$or:[{state:'free',available_at:{$lte:now}},{state:'held',lease_until:{$lte:new Date(+now-r.settle_ms)}}]},{$set:{state:'held',owner:bot._id,owner_session:bot.session,request_id:request,token:randomUUID(),lease_until:new Date(+now+r.lease_ms),gc_at:new Date(+now+7*86400000)}},{returnDocument:'after'});
 if(!doc){const owner=await this.claims.findOne({_id:id});return{granted:false,owner:owner?.owner??null,retry_ms:Math.max(500,Math.min(3000,+(owner?.lease_until||owner?.available_at||now)-now+r.settle_ms))};}return this.claimReply(doc,now);}
 claimReply(d,now=new Date()){return{granted:true,resource:d._id,token:d.token,owner:d.owner,remaining_ms:Math.max(0,d.lease_until-now),world:d.world,x:d.x,y:d.y};}
 async renew(raw){const{bot,cfg}=await this.session(raw),assigned=effective(cfg.value,bot._id),now=new Date();if(bot.desired_mode!=='running'||!assigned.enabled||!assigned.settings.roots.enabled)fail('Root work paused',403);const doc=await this.claims.findOneAndUpdate({_id:text(raw.resource,250,'resource'),generation:cfg.generation,state:'held',owner_session:bot.session,token:text(raw.token,120,'claim token'),lease_until:{$gt:now}},{$set:{lease_until:new Date(+now+assigned.settings.roots.lease_ms)}},{returnDocument:'after'});if(!doc)fail('Claim is no longer owned or has expired',409);return this.claimReply(doc,now);}
 async release(raw){const{bot,cfg}=await this.session(raw),r=effective(cfg.value,bot._id).settings.roots,now=new Date();const id=text(raw.resource,250,'resource'),token=text(raw.token,120,'claim token');const doc=await this.claims.findOneAndUpdate({_id:id,generation:cfg.generation,state:'held',owner_session:bot.session,token},{$set:{state:'free',last_release_token:token,available_at:new Date(+now+r.settle_ms),lease_until:now},$unset:{token:'',owner_session:''}},{returnDocument:'after'});if(!doc&&!await this.claims.findOne({_id:id,state:'free',last_release_token:token}))fail('Claim belongs to another session',409);return{released:true};}
 async dashboardBots(){
  if(typeof this.bots.aggregate!=='function')return this.bots.find({},{projection:{farm_observations:0,farm_visit_history:0,session:0,instance:0}}).toArray();
  return this.bots.aggregate([
   {$project:{farm_observations:0,farm_visit_history:0,session:0,instance:0}},
   {$addFields:{health:{$arrayToObject:{$map:{
    input:{$objectToArray:{$ifNull:['$health',{}]}},
    as:'h',
    in:{k:'$$h.k',v:{code:'$$h.v.code',at:'$$h.v.at',attempts:'$$h.v.attempts',kind:'$$h.v.kind',detail:{$cond:[{$eq:['$$h.v.code','ok']},'',{$substrCP:[{$ifNull:['$$h.v.detail','']},0,160]}]}}}
   }}}}}
  ]).toArray();
 }
 async loadState(){const cfg=await this.configuration(true),now=Date.now();const[bots,claims,commands,events,storage,farmLedger,farmScans]=await Promise.all([this.dashboardBots(),reservationState(this.db,this.prefix+'tile_ledgers',cfg.generation,now,workSettings(cfg.value.settings).settle_ms),this.commands.find({generation:cfg.generation}).sort({seq:-1,_id:-1}).limit(DASHBOARD_LOG_LIMIT).toArray(),this.events.find({}).sort({at:-1,_id:-1}).limit(DASHBOARD_LOG_LIMIT).toArray(),this.storage.find({}).toArray(),this.db.collection(this.prefix+'farm_claims').findOne({_id:cfg.generation}),this.db.collection(this.prefix+'farm_scans').find({}).toArray()]);const rows=cfg.value.bots.map(b=>{const live=bots.find(x=>x._id===b.index)||{};const age=live.last_seen?Math.max(0,now-new Date(live.last_seen)):null;return{...live,index:b.index,label:b.label,enabled:b.enabled,farm_ids:b.farm_ids,overrides:b.overrides,stale:age===null||age>Math.max(45000,cfg.value.settings.polling.heartbeat_ms*2),age_ms:age};});return{generation:cfg.generation,revision:cfg.revision,history:(cfg.history||[]).map(h=>({revision:h.revision,at:h.at})).reverse(),runner_version:RUNNER_VERSION,config:{...cfg.value,settings:{...cfg.value.settings,work:workSettings(cfg.value.settings)}},protocol_version:2,bots:rows,claims,farm_claims:farmClaimSnapshot(farmLedger,now),farm_scans:farmScans,commands,events,storage,server_time:now};}
 async refreshState(){
  if(this.dashboardInflight)return structuredClone(await this.dashboardInflight);
  this.dashboardInflight=this.loadState().then(async state=>{
   const packed={...state,_cached_at:Date.now()};
   this.dashboardCache=packed;this.dashboardCacheAt=Date.now();
   await writeDashboardCache(this.prefix,packed);
   return state;
  }).finally(()=>{this.dashboardInflight=null;});
  return structuredClone(await this.dashboardInflight);
 }
 async state(){
  const cached=this.dashboardCache&&Date.now()-this.dashboardCacheAt<20000?this.dashboardCache:await readDashboardCache(this.prefix);
  if(cached){
   this.dashboardCache=cached;this.dashboardCacheAt=Date.now();
   if(Date.now()-(cached._cached_at||0)>4000)this.refreshState().catch(()=>{});
   const out=structuredClone(cached);delete out._cached_at;out.server_time=Date.now();
   return out;
  }
  return this.refreshState();
 }
}
const stores=new Map();
export async function getControlStore(prefix='root_rotation_',{empty=false}={}){if(!stores.has(prefix))stores.set(prefix,import('./db.mjs').then(async({database})=>new ControlStore(await database(),prefix).prepare({empty})).catch(e=>{stores.delete(prefix);throw e}));return stores.get(prefix);}
