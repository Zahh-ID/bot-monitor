import {randomUUID} from 'node:crypto';
import {effective,fail,text} from './config.mjs';
import {workSettings} from './work-settings.mjs';

export class FarmClaimStore{
  constructor(control,{collection,clock=()=>Date.now()}={}){
    this.control=control;this.clock=clock;
    this.ledgers=control.db.collection(collection||control.prefix+'farm_claims');
  }
  async prepare(){await this.ledgers.createIndex({generation:1});return this;}
  live(doc,now){return (doc.claims||[]).filter(c=>c.lease_until>now);}
  occupancy(claims,world){return claims.filter(c=>c.world===world).length;}
  reply(claim,now,extra={}){
    return {granted:true,farm_id:claim.farm_id,world:claim.world,item_id:claim.item_id,door:claim.door,index:claim.index,token:claim.token,remaining_ms:Math.max(0,claim.lease_until-now),lease_until_ms:claim.lease_until,...extra};
  }
  async context(raw){
    const {bot,cfg}=await this.control.session(raw),assigned=effective(cfg.value,bot._id);
    if(bot.desired_mode!=='running'||!assigned.enabled)fail('Farm work is paused',403);
    return {bot,cfg,assigned,settings:workSettings(cfg.value.settings),id:cfg.generation};
  }
  async change(ctx,apply){
    let observed=await this.ledgers.findOne({_id:ctx.id});
    for(let attempt=0;attempt<16;attempt++){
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
    }
    throw Object.assign(new Error('Farm claims busy; retry later'),{status:503,retry_ms:1000});
  }
  pick(assigned,claims,max,afterFarmId){
    const farms=assigned.farms||[];
    if(!farms.length)return null;
    let start=0;
    if(afterFarmId){
      const idx=farms.findIndex(f=>f.id===afterFarmId);
      if(idx>=0)start=(idx+1)%farms.length;
    }
    for(let i=0;i<farms.length;i++){
      const farm=farms[(start+i)%farms.length];
      if(this.occupancy(claims,farm.world)<max)return {farm,index:assignedIndex(assigned,farm)};
    }
    return null;
  }
  async claim_farm(raw){
    const ctx=await this.context(raw),request=text(raw.request_id,120,'farm claim request');
    const after=typeof raw.after_farm_id==='string'&&raw.after_farm_id?raw.after_farm_id:null;
    const prefer=typeof raw.farm_id==='string'&&raw.farm_id?raw.farm_id:null;
    const max=ctx.settings.max_bots_per_farm;
    if(!max)return {granted:true,unlimited:true};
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
      }else choice=this.pick(ctx.assigned,others,max,after||held?.farm_id||null);
      if(!choice)return {reply:{granted:false,reason:'farms_full',retry_ms:3000}};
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

let storePromise;
export function getFarmClaimStore(control){return storePromise??=(new FarmClaimStore(control).prepare()).catch(e=>{storePromise=undefined;throw e});}
