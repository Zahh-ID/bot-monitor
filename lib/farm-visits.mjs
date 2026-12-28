import{int,text,world,fail}from'./config.mjs';
import{CROPS}from'./catalog.mjs';

export const VISITS_PER_FARM=20;
export function visitReport(raw,now,completed=false){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('Invalid farm visit');
 const crop=CROPS.find(c=>c.id===raw.item_id||c.seed===raw.item_id);
 if(!crop)fail('Invalid visit crop');
 const entry={id:text(raw.id,200,'visit ID'),world:world(raw.world),item_id:crop.id,started_ms:int(raw.started_ms,1,now+5000,'visit start')};
 if(completed){
  entry.ended_ms=int(raw.ended_ms,entry.started_ms,now+5000,'visit end');
  entry.duration_ms=entry.ended_ms-entry.started_ms;
  if(!['completed','skipped'].includes(raw.outcome))fail('Invalid visit outcome');
  entry.outcome=raw.outcome;
 }
 return entry;
}

// Visits are worker measurements. Never sum simultaneous workers into a
// fictional whole-farm duration; keep a bounded, deduplicated sample per farm.
export async function recordFarmVisits(collection,bot,raw,now){
 if(!Array.isArray(raw)||raw.length>20)fail('Invalid completed farm visits');
 const incoming=raw.map(v=>visitReport(v,now,true));
 if(!incoming.length)return;
 let current=bot;
 for(let attempt=0;attempt<5;attempt++){
  const histories={...(current.farm_visit_history||{})};
  for(const v of incoming){
   const key=v.world+':'+v.item_id,rows=histories[key]||[];
   if(rows.some(row=>row.id===v.id))continue;
   histories[key]=[...rows,v].sort((a,b)=>b.ended_ms-a.ended_ms||a.id.localeCompare(b.id)).slice(0,VISITS_PER_FARM);
  }
  const revision=current.farm_visit_revision||0;
  const result=await collection.updateOne({_id:bot._id,session:bot.session,generation:bot.generation,farm_visit_revision:revision?revision:{$exists:false}},{$set:{farm_visit_history:histories},$inc:{farm_visit_revision:1}});
  if(result.matchedCount){bot.farm_visit_history=histories;bot.farm_visit_revision=revision+1;return;}
  current=await collection.findOne({_id:bot._id,session:bot.session,generation:bot.generation});
  if(!current)fail('Bot session replaced while recording visit',409);
 }
 fail('Concurrent farm visit update; retry',409);
}
