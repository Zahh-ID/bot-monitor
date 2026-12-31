import {randomUUID} from 'node:crypto';
import {CROPS} from './catalog.mjs';
import {effective,fail,text} from './config.mjs';
import {workSettings} from './work-settings.mjs';

export const MIN_FARM_READY=0.10;

export function farmReadyEstimate(obs,now,minPct=MIN_FARM_READY){
  if(!obs)return {known:false,eligible:true,pct:null,reason:'unscanned'};
  const trees=Number(obs.trees)||0,growing=Number(obs.growing)||0,ready=Number(obs.ready)||0;
  if(trees<=0)return {known:true,eligible:false,pct:0,reason:'empty'};
  const observed=new Date(obs.observed_at).getTime();
  const age=Number.isFinite(observed)?Math.max(0,(now-observed)/1000):0;
  let matured=0;
  const min=obs.remaining_min_s,max=obs.remaining_max_s;
  if(Number.isFinite(min)&&Number.isFinite(max)){
    if(age>=max)matured=1;
    else if(age>min)matured=max===min?1:(age-min)/(max-min);
  }else if(Number.isFinite(obs.grow_duration_s)&&obs.grow_duration_s>0){
    matured=Math.min(1,age/obs.grow_duration_s);
  }
  const pct=Math.min(trees,ready+growing*matured)/trees;
  return {known:true,eligible:pct>=minPct,pct,reason:pct>=minPct?'ready':'growing'};
}

function cropId(item){return CROPS.find(c=>c.id===item||c.seed===item)?.id||item;}
function isGarland(item){return cropId(item)===8634;}
function isCorpse(item){return cropId(item)===8706;}
function isPriorityCrop(item){return isGarland(item)||isCorpse(item);}
function uniqueFarms(farms){
  const seen=new Set(),out=[];
  for(const farm of farms||[]){
    if(!farm?.id||seen.has(farm.id))continue;
    seen.add(farm.id);out.push(farm);
  }
  return out;
}
function prioritizeEndCrops(farms,farmGroups){
  const ordered=uniqueFarms(farms);
  const groups=(farmGroups&&farmGroups.length?farmGroups:[ordered]).map(uniqueFarms);
  const garland=ordered.filter(farm=>isGarland(farm.item_id));
  const corpse=ordered.filter(farm=>isCorpse(farm.item_id));
  if(!garland.length&&!corpse.length)return {farms:ordered,farmGroups:groups.filter(group=>group.length)};
  const restFarms=ordered.filter(farm=>!isPriorityCrop(farm.item_id));
  const restGroups=groups.map(group=>group.filter(farm=>!isPriorityCrop(farm.item_id))).filter(group=>group.length);
  const priorityGroups=[];
  if(garland.length)priorityGroups.push(garland);
  if(corpse.length)priorityGroups.push(corpse);
  return {farms:[...garland,...corpse,...restFarms],farmGroups:[...priorityGroups,...restGroups]};
}

export async function recordFarmScan(db,prefix,entry){
  if(!db||typeof db.collection!=='function'||!entry?.world||!entry?.item_id)return;
  const scans=db.collection((prefix||'')+'farm_scans');
  if(typeof scans?.updateOne!=='function')return;
  const key=entry.world+':'+entry.item_id;
  try{
    await scans.updateOne({_id:key,$or:[{observed_at:{$exists:false}},{observed_at:{$lte:entry.observed_at}}]},{$set:{...entry,_id:key}},{upsert:true});
  }catch(e){if(e?.code!==11000)throw e;}
}

export class FarmClaimStore{
  constructor(control,{collection,clock=()=>Date.now()}={}){
    this.control=control;this.clock=clock;
    this.ledgers=control.db.collection(collection||control.prefix+'farm_claims');
    this.scans=typeof control.db?.collection==='function'?control.db.collection((control.prefix||'')+'farm_scans'):null;
  }
  async prepare(){
    await this.ledgers.createIndex({generation:1});
    if(typeof this.scans?.createIndex==='function')await this.scans.createIndex({observed_at:1});
    await this.latestFarmReports();
    return this;
  }
  live(doc,now){return (doc.claims||[]).filter(c=>c.lease_until>now);}
  occupancy(claims,world){return claims.filter(c=>c.world===world).length;}
  reply(claim,now,extra={}){
    return {granted:true,farm_id:claim.farm_id,world:claim.world,item_id:claim.item_id,door:claim.door,index:claim.index,token:claim.token,remaining_ms:Math.max(0,claim.lease_until-now),lease_until_ms:claim.lease_until,...extra};
  }
  async context(raw){
    const {bot,cfg}=await this.control.session(raw),assigned=typeof this.control.assignedFor==='function'?await this.control.assignedFor(bot,cfg):effective(cfg.value,bot._id);
    if(bot.desired_mode!=='running'||!assigned.enabled)fail('Farm work is paused',403);
    return {bot,cfg,assigned,settings:workSettings(cfg.value.settings),id:cfg.generation};
  }
  async change(ctx,apply){
    let observed=await this.ledgers.findOne({_id:ctx.id});
    for(let attempt=0;attempt<48;attempt++){
      if(!observed){
        await this.ledgers.updateOne({_id:ctx.id},{$setOnInsert:{revision:0,generation:ctx.cfg.generation,claims:[]}},{upsert:true}).catch(e=>{if(e.code!==11000)throw e;});
        observed=await this.ledgers.findOne({_id:ctx.id});
        if(!observed)continue;
      }
      const now=this.clock();
      const doc={...observed,claims:this.live(observed,now)};
      const result=apply(doc,now);
      if(!result.write)return result.reply;
      const updated=await this.ledgers.findOneAndUpdate({_id:ctx.id,revision:observed.revision},{$set:{claims:doc.claims},$inc:{revision:1}},{returnDocument:'after'});
      if(updated)return result.reply;
      observed=await this.ledgers.findOne({_id:ctx.id});
      if(attempt<47)await new Promise(resolve=>setTimeout(resolve,8+attempt*4));
    }
    throw Object.assign(new Error('Farm claims busy; retry later'),{status:503,retry_ms:1000});
  }
  reportsFromRows(rows){
    const reports=new Map();
    for(const row of rows||[]){
      const key=row._id||((row.world&&row.item_id)?row.world+':'+row.item_id:null);
      if(!key)continue;
      const prev=reports.get(key);
      if(!prev||+new Date(row.observed_at)>+new Date(prev.observed_at))reports.set(key,row);
    }
    return reports;
  }
  async backfillFarmScans(reports){
    if(typeof this.scans?.updateOne!=='function')return;
    await Promise.all([...reports.entries()].map(([key,obs])=>recordFarmScan(this.control.db,this.control.prefix,{...obs,_id:key,world:obs.world||key.split(':')[0],item_id:obs.item_id||Number(key.split(':')[1])})));
  }
  async latestFarmReports(){
    if(this.reports)return this.reports;
    if(this.reportCache&&Date.now()-this.reportCacheAt<15000)return this.reportCache;
    if(typeof this.scans?.find==='function'){
      const rows=await this.scans.find({}).toArray();
      if(rows.length){
        this.reportCache=this.reportsFromRows(rows);this.reportCacheAt=Date.now();
        return this.reportCache;
      }
    }
    const reports=new Map();
    if(typeof this.control.bots?.find==='function'){
      const bots=await this.control.bots.find({},{projection:{farm_observations:1}}).toArray();
      for(const bot of bots){
        for(const [key,obs] of Object.entries(bot.farm_observations||{})){
          const prev=reports.get(key);
          if(!prev||+new Date(obs.observed_at)>+new Date(prev.observed_at))reports.set(key,obs);
        }
      }
      if(reports.size)await this.backfillFarmScans(reports);
    }
    this.reportCache=reports;this.reportCacheAt=Date.now();
    return reports;
  }
  farmReport(farm,reports){
    return reports.get(farm.world+':'+cropId(farm.item_id))||null;
  }
  farmEligible(farm,reports,now){
    return farmReadyEstimate(this.farmReport(farm,reports),now).eligible;
  }
  rotatedFarms(assigned,afterFarmId){
    const farms=assigned.farms||[];
    if(!farms.length)return [];
    let start=0;
    if(afterFarmId){
      const idx=farms.findIndex(f=>f.id===afterFarmId);
      if(idx>=0)start=(idx+1)%farms.length;
    }
    return farms.map((_,i)=>farms[(start+i)%farms.length]);
  }
  pick(assigned,claims,max,afterFarmId,reports=new Map(),now=this.clock()){
    const routed=prioritizeEndCrops(assigned.farms||[],assigned.farmGroups);
    const groups=(routed.farmGroups.length?routed.farmGroups:[routed.farms]).map(farms=>({...assigned,farms}));
    for(const group of groups){
      const farms=this.rotatedFarms(group,afterFarmId);
      if(!farms.length)continue;
      const open=farm=>this.occupancy(claims,farm.world)<max;
      const unscanned=farms.find(farm=>open(farm)&&!farmReadyEstimate(this.farmReport(farm,reports),now).known);
      if(unscanned)return {farm:unscanned,index:assignedIndex(assigned,unscanned)};
      const ready=farms.find(farm=>open(farm)&&farmReadyEstimate(this.farmReport(farm,reports),now).known&&this.farmEligible(farm,reports,now));
      if(ready)return {farm:ready,index:assignedIndex(assigned,ready)};
    }
    return null;
  }
  pickDeniedReason(assigned,claims,max,reports,now){
    const farms=prioritizeEndCrops(assigned.farms||[],assigned.farmGroups).farms;
    const ready=farms.filter(farm=>farmReadyEstimate(this.farmReport(farm,reports),now).known&&this.farmEligible(farm,reports,now));
    if(ready.length&&ready.every(farm=>this.occupancy(claims,farm.world)>=max))return 'farms_full';
    if(farms.some(farm=>!farmReadyEstimate(this.farmReport(farm,reports),now).known&&this.occupancy(claims,farm.world)>=max))return 'farms_full';
    return 'farms_not_ready';
  }
  async claim_farm(raw){
    const ctx=await this.context(raw),request=text(raw.request_id,120,'farm claim request');
    const after=typeof raw.after_farm_id==='string'&&raw.after_farm_id?raw.after_farm_id:null;
    const prefer=typeof raw.farm_id==='string'&&raw.farm_id?raw.farm_id:null;
    const max=ctx.settings.max_bots_per_farm;
    if(!max)return {granted:true,unlimited:true};
    const reports=await this.latestFarmReports();
    return this.change(ctx,(doc,now)=>{
      const prior=doc.claims.find(c=>c.session===ctx.bot.session&&c.request_id===request);
      if(prior)return {reply:this.reply(prior,now)};
      const held=doc.claims.find(c=>c.session===ctx.bot.session);
      if(held&&!after&&(!prefer||held.farm_id===prefer)){
        held.lease_until=now+ctx.settings.lease_ms;held.request_id=request;
        return {write:true,reply:this.reply(held,now)};
      }
      const others=doc.claims.filter(c=>c.session!==ctx.bot.session);
      let choice=null;
      if(prefer&&!after){
        const farm=(ctx.assigned.farms||[]).find(f=>f.id===prefer);
        if(!farm)fail('Farm is not assigned to this bot',403);
        if(this.occupancy(others,farm.world)<max)choice={farm,index:assignedIndex(ctx.assigned,farm)};
      }else choice=this.pick(ctx.assigned,others,max,after||held?.farm_id||null,reports,now);
      if(!choice)return {reply:{granted:false,reason:this.pickDeniedReason(ctx.assigned,others,max,reports,now),retry_ms:3000}};
      const farm=choice.farm;
      const claim={token:randomUUID(),request_id:request,session:ctx.bot.session,owner:ctx.bot._id,farm_id:farm.id,world:farm.world,door:farm.door,item_id:farm.item_id,index:choice.index,lease_until:now+ctx.settings.lease_ms};
      doc.claims=[...others,claim];
      return {write:true,reply:this.reply(claim,now)};
    });
  }
  async renew_farm(raw){
    const ctx=await this.context(raw);
    if(!ctx.settings.max_bots_per_farm)return {granted:true,unlimited:true};
    const token=text(raw.token,120,'farm claim token');
    return this.change(ctx,(doc,now)=>{
      const held=doc.claims.find(c=>c.session===ctx.bot.session&&c.token===token);
      if(!held)fail('Farm claim is no longer owned',409);
      held.lease_until=now+ctx.settings.lease_ms;
      return {write:true,reply:this.reply(held,now)};
    });
  }
  async release_farm(raw){
    const {bot,cfg}=await this.control.session(raw);
    const ctx={bot,cfg,id:cfg.generation};
    const token=typeof raw.token==='string'?raw.token:null;
    return this.change(ctx,(doc,now)=>{
      const before=doc.claims.length;
      doc.claims=doc.claims.filter(c=>!(c.session===bot.session&&(!token||c.token===token)));
      return {write:doc.claims.length!==before,reply:{released:true}};
    });
  }
  async assertHeld(bot,farm,settings){
    if(!settings.max_bots_per_farm)return;
    const cfg=await this.control.configuration();
    const doc=await this.ledgers.findOne({_id:cfg.generation});
    const held=this.live(doc||{claims:[]},this.clock()).find(c=>c.session===bot.session&&c.world===farm);
    if(!held)fail('Farm is not claimed by this bot',403);
  }
}

export function farmClaimSnapshot(doc,now){
  return (doc?.claims||[]).filter(c=>Number(c.lease_until)>now).map(c=>({
    owner:c.owner,farm_id:c.farm_id,world:c.world,item_id:c.item_id,lease_until:new Date(c.lease_until)
  }));
}

function assignedIndex(assigned,farm){
  const i=(assigned.farms||[]).findIndex(f=>f.id===farm.id);
  return i>=0?i+1:1;
}

const stores=new Map();
export function getFarmClaimStore(control){const key=control.prefix||'root_rotation_';if(!stores.has(key))stores.set(key,(new FarmClaimStore(control).prepare()).catch(e=>{stores.delete(key);throw e}));return stores.get(key);}
