import {workSettings} from './work-settings.mjs';
export {workSettings} from './work-settings.mjs';
import {randomUUID} from 'node:crypto';
import {effective,int,text,world,fail} from './config.mjs';

export function positions(raw){
  if(!Array.isArray(raw)||raw.length>6000)fail('At most 6000 candidate positions');
  const seen=new Set(),out=[];
  for(const p of raw){if(!p||typeof p!=='object')fail('Invalid position');const x=int(p.x,0,499,'plot X'),y=int(p.y,0,298,'plot Y'),key=x+','+y;
    if(!seen.has(key)){seen.add(key);out.push({x,y,key});}}
  return out;
}

export function workCandidates(raw,kind){
  const out=positions(raw);
  if(kind!=='mixed')return out;
  const kinds=new Map();
  for(const p of raw){
    if(!['plant','harvest'].includes(p.kind))fail('Mixed candidates need plant or harvest kind');
    const key=p.x+','+p.y;
    if(kinds.has(key)&&kinds.get(key)!==p.kind)fail('Conflicting kinds for one plot');
    kinds.set(key,p.kind);
  }
  return out.map(p=>({...p,kind:kinds.get(p.key)}));
}

export class TileReservationStore{
  constructor(control,{collection,clock=()=>Date.now(),farmClaims}={}){
    this.control=control;this.clock=clock;this.farmClaims=farmClaims;
    this.ledgers=control.db.collection(collection||control.prefix+'tile_ledgers');
  }
  async prepare(){await Promise.all([this.ledgers.createIndex({gc_at:1},{expireAfterSeconds:0}),this.ledgers.createIndex({generation:1})]);return this;}
  async context(raw){
    const {bot,cfg}=await this.control.session(raw),assigned=typeof this.control.assignedFor==='function'?await this.control.assignedFor(bot,cfg):effective(cfg.value,bot._id);
    if(bot.desired_mode!=='running'||!assigned.enabled)fail('Farm work is paused',403);
    const farm=world(raw.world),crop=int(raw.item_id,1,1000000,'crop ID');
    if(!assigned.farms.some(f=>f.world===farm&&f.item_id===crop))fail('Farm/crop is not assigned to this bot',403);
    const settings=workSettings(assigned.settings);
    if(this.farmClaims)await this.farmClaims.assertHeld(bot,farm,workSettings(cfg.value.settings));
    return {bot,cfg,assigned,farm,crop,settings,id:cfg.generation+':'+farm};
  }
  clean(doc,now,s){
    return {...doc,holds:(doc.holds||[]).filter(h=>h.lease_until+(h.settle_ms??s.settle_ms)>now),
      cooling:(doc.cooling||[]).filter(c=>c.until>now),recent:(doc.recent||[]).filter(c=>c.until>now).slice(-100)};
  }
  async change(ctx,apply){
    let observed=await this.ledgers.findOne({_id:ctx.id});
    for(let attempt=0;attempt<16;attempt++){
      // An existing ledger needs no upsert/write just to check availability.
      if(!observed){
        await this.ledgers.updateOne({_id:ctx.id},{$setOnInsert:{revision:0,generation:ctx.cfg.generation,world:ctx.farm,holds:[],cooling:[],recent:[],gc_at:new Date(this.clock()+172800000)}},{upsert:true}).catch(e=>{if(e.code!==11000)throw e;});
        observed=await this.ledgers.findOne({_id:ctx.id});
        if(!observed)continue;
      }
      const now=this.clock();
      const doc=this.clean(observed,now,ctx.settings),result=apply(doc,now);
      if(!result.write)return result.reply;
      const updated=await this.ledgers.findOneAndUpdate({_id:ctx.id,revision:observed.revision},{$set:{holds:doc.holds,cooling:doc.cooling,recent:doc.recent,gc_at:new Date(now+172800000)},$inc:{revision:1}},{returnDocument:'after'});
      if(updated)return result.reply;
      observed=await this.ledgers.findOne({_id:ctx.id});
    }
    throw Object.assign(new Error('Farm reservations busy; retry later'),{status:503,retry_ms:1000});
  }
  reply(ctx,h,now){return {granted:true,resource:ctx.id,token:h.token,owner:h.owner,kind:h.kind,world:ctx.farm,item_id:h.crop,tiles:h.tiles.map(({x,y,kind})=>({x,y,...(kind?{kind}:{})})),remaining_ms:Math.max(0,h.lease_until-now),lease_until_ms:h.lease_until,renew_ms:ctx.settings.renew_ms};}
  async reserve_work(raw){
    const ctx=await this.context(raw),request=text(raw.request_id,120,'reservation request');
    if(!['plant','harvest','mixed'].includes(raw.kind))fail('Reservation kind must be plant, harvest or mixed');
    const candidates=workCandidates(raw.tiles,raw.kind),seeds=int(raw.carried_seeds,0,200,'carried seeds'),blocks=int(raw.carried_blocks,0,200,'carried blocks');
    const limit=raw.kind==='plant'?Math.min(seeds,ctx.settings.max_tiles):ctx.settings.max_tiles;
    return this.change(ctx,(doc,now)=>{
      const prior=doc.holds.find(h=>h.session===ctx.bot.session&&h.request_id===request&&h.lease_until>now);
      if(prior){if(prior.kind!==raw.kind||prior.crop!==ctx.crop)fail('Request ID was reused for different work',409);return {reply:this.reply(ctx,prior,now)};}
      if(doc.holds.some(h=>h.session===ctx.bot.session&&h.lease_until>now))return {reply:{granted:false,reason:'already_reserved',tiles:[],retry_ms:3000}};
      if(blocks>=ctx.settings.pnb_blocks)return {reply:{granted:false,reason:'pnb_required',tiles:[],retry_ms:1000}};
      if(!limit)return {reply:{granted:false,reason:'no_seeds',tiles:[],retry_ms:1000}};
      const busy=new Set(doc.cooling.map(c=>c.key));for(const h of doc.holds)for(const p of h.tiles)busy.add(p.key);
      const tiles=[];let plantBudget=seeds,needsSeeds=false;
      for(const p of candidates){
        if(busy.has(p.key))continue;
        if((p.kind||raw.kind)==='plant'){
          if(plantBudget===0){needsSeeds=true;continue;}
          plantBudget--;
        }
        tiles.push(p);if(tiles.length>=limit)break;
      }
      if(!tiles.length)return {reply:{granted:false,reason:needsSeeds?'no_seeds':'reserved_or_empty',tiles:[],retry_ms:needsSeeds?1000:10000+(ctx.bot._id%7)*173}};
      const h={token:randomUUID(),request_id:request,session:ctx.bot.session,owner:ctx.bot._id,crop:ctx.crop,kind:raw.kind,tiles,lease_until:now+ctx.settings.lease_ms,settle_ms:ctx.settings.settle_ms};
      doc.holds.push(h);return {write:true,reply:this.reply(ctx,h,now)};
    });
  }
  async update(raw,release){
    // Cleanup is allowed after pause/removal: only ownership is required to release.
    let ctx;
    if(release){const {bot,cfg}=await this.control.session(raw),assigned=effective(cfg.value,bot._id),farm=world(raw.world);ctx={bot,cfg,farm,settings:workSettings(assigned.settings),id:cfg.generation+':'+farm};}
    else ctx=await this.context(raw);
    if(raw.resource!==ctx.id)fail('Wrong reservation resource',409);
    const token=text(raw.token,120,'reservation token'),completed=positions(raw.completed||[]),keys=new Set(completed.map(p=>p.key));
    if(completed.length>200)fail('At most 200 completed positions');
    return this.change(ctx,(doc,now)=>{
      const h=doc.holds.find(h=>h.token===token&&h.session===ctx.bot.session);
      if(!h){if(doc.recent.some(r=>r.token===token&&r.session===ctx.bot.session))return {reply:{released:true,tiles:[]}};fail('Reservation no longer owned',409);}
      if(!release&&h.lease_until<=now)fail('Reservation expired; acquire again',409);
      const removed=release?h.tiles:h.tiles.filter(p=>keys.has(p.key));
      for(const p of removed)doc.cooling.push({key:p.key,until:now+Math.max(h.settle_ms??ctx.settings.settle_ms,ctx.settings.settle_ms)});
      h.tiles=release?[]:h.tiles.filter(p=>!keys.has(p.key));
      if(!h.tiles.length){doc.holds=doc.holds.filter(p=>p!==h);doc.recent.push({token,session:ctx.bot.session,until:now+120000});return {write:true,reply:{released:true,tiles:[]}};}
      h.lease_until=now+ctx.settings.lease_ms;h.settle_ms=Math.max(h.settle_ms??0,ctx.settings.settle_ms);
      return {write:true,reply:this.reply(ctx,h,now)};
    });
  }
  renew_work(raw){return this.update(raw,false);}
  release_work(raw){return this.update(raw,true);}
}

const stores=new Map();
export function getTileReservationStore(control,farmClaims){const key=control.prefix||'root_rotation_';if(!stores.has(key))stores.set(key,(new TileReservationStore(control,{farmClaims}).prepare()).catch(e=>{stores.delete(key);throw e}));return stores.get(key);}
export async function reservationState(db,collection,generation,now,settle=3000){
 const store=db.collection(collection);
 const ledgers=typeof store.aggregate==='function'?await store.aggregate([
  {$match:{generation}},
  {$project:{
   world:1,
   holds:{$map:{input:{$filter:{input:{$ifNull:['$holds',[]]},as:'h',cond:{$gt:[{$add:['$$h.lease_until',{$ifNull:['$$h.settle_ms',settle]}]},now]}}},as:'h',in:{request_id:'$$h.request_id',owner:'$$h.owner',kind:'$$h.kind',crop:'$$h.crop',lease_until:'$$h.lease_until',settle_ms:'$$h.settle_ms',count:{$size:{$ifNull:['$$h.tiles',[]]}},tiles:{$slice:[{$ifNull:['$$h.tiles',[]]},20]}}}},
   coolingCount:{$size:{$filter:{input:{$ifNull:['$cooling',[]]},as:'c',cond:{$gt:['$$c.until',now]}}}},
   coolingUntil:{$max:{$map:{input:{$filter:{input:{$ifNull:['$cooling',[]]},as:'c',cond:{$gt:['$$c.until',now]}}},as:'c',in:'$$c.until'}}}
  }}
 ]).toArray():await store.find({generation},{projection:{world:1,holds:1,cooling:1}}).toArray(),rows=[];
 for(const doc of ledgers){
  for(const h of doc.holds||[]){
   const until=h.lease_until+(h.settle_ms??settle);if(until<=now)continue;
   rows.push({_id:doc._id+':'+h.request_id,world:doc.world,owner:h.owner,kind:h.kind,item_id:h.crop,count:h.count??h.tiles.length,positions:(h.tiles||[]).slice(0,20).map(({x,y})=>({x,y})),state:h.lease_until>now?'held':'free',lease_until:new Date(h.lease_until),available_at:new Date(until)});
  }
  if(Number.isFinite(doc.coolingCount)){
   if(doc.coolingCount)rows.push({_id:doc._id+':settling',world:doc.world,owner:null,kind:'released',count:doc.coolingCount,positions:[],state:'free',lease_until:new Date(0),available_at:new Date(doc.coolingUntil)});
   continue;
  }
  const cooling=(doc.cooling||[]).filter(c=>c.until>now);
  if(cooling.length)rows.push({_id:doc._id+':settling',world:doc.world,owner:null,kind:'released',count:cooling.length,positions:[],state:'free',lease_until:new Date(0),available_at:new Date(Math.max(...cooling.map(c=>c.until)))});
 }
 return rows;
}
