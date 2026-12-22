import{int,world,fail}from'./config.mjs';
export function observation(raw,bot,now){
 const name=world(raw.world),items={};
 if(!raw.items||typeof raw.items!=='object'||Array.isArray(raw.items)||Object.keys(raw.items).length>10000)fail('Invalid storage report');
 for(const[id,n]of Object.entries(raw.items)){
  if(!/^[1-9][0-9]{0,6}$/.test(id))fail('Invalid storage item');items[id]=int(n,0,1e12,'stock');
 }
 const ordered=Number.isSafeInteger(raw.observed_ms)&&raw.observed_ms>0&&raw.observed_ms<=+now+5000;
 if(raw.observed_ms!==undefined&&!ordered)fail('Invalid storage observation time');
 return{_id:name,items,stacks:int(raw.stacks,0,1e6,'stacks'),observed_at:new Date(ordered?Math.min(raw.observed_ms,+now):+now),received_at:now,ordered,bot_index:bot._id,reporter_name:bot.name||'Bot '+bot._id};
}
export function newerObservation(old,next){
 if(!old)return true;
 if(old.ordered&&!next.ordered)return false;
 return +new Date(next.observed_at)>+new Date(old.observed_at);
}
export async function recordObservation(collection,raw,bot,now){
 const next=observation(raw,bot,now);
 for(let i=0;i<12;i++){
  const old=await collection.findOne({_id:next._id});
  if(!newerObservation(old,next))return false;
  const disputed=old&&old.bot_index!==next.bot_index&&Math.abs(+next.observed_at-+new Date(old.observed_at))<5000&&JSON.stringify(Object.entries(old.items).sort())!==JSON.stringify(Object.entries(next.items).sort());
  const doc={...next,version:(old?.version||0)+1,
   contested_until:disputed?new Date(+now+15000):old?.contested_until||null,
   previous_observation:old?{bot_index:old.bot_index,observed_at:old.observed_at,stacks:old.stacks}:null};
  if(!old){try{await collection.insertOne(doc);return true}catch(e){if(e.code===11000)continue;throw e}}
  const version=old.version===undefined?{$exists:false}:old.version;
  const{_id,...fields}=doc;
  const r=await collection.updateOne({_id:old._id,version},{$set:fields});
  if(r.matchedCount)return true;
 }
 fail('Storage observations busy; retry later',503);
}
