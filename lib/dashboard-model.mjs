import{CROPS}from'./catalog.mjs';
import{LOOMING_ROUTE}from'./looming-route.mjs';
import{CROP_GROWTH}from'./crop-growth.mjs';
export const RUNNER_VERSION='2027-01-01.2';
export const NAV_SPRITES=[6016,8622,1420,6286,228,32,242,658,8712];
export const ACTION_SPRITES={};
export const itemDetails=id=>{
 id=Number(id);
 if(id===228)return{id,name:'Grow Spray Fertilizer'};
 if(id===8772)return{id,name:'Fertile Soil Block'};
 for(const c of LOOMING_ROUTE){
  if(id===c.block)return{id,name:c.name};
  if(id===c.seed)return{id,name:c.name+' Seed'};
  if(id===c.cutting)return{id,name:c.name+' Root Cutting'};
  if(id===c.block+4)return{id,name:c.name+' Mature Roots'};
 }
 return{id,name:'Uncatalogued item',unknown:true};
};
export const botTitle=b=>'#'+b.index+' · '+(b.name||'Awaiting runner');
export const phaseLabel=p=>({waiting_claim:'Waiting for free plots',waiting_farm:'Waiting for a farm slot',going_home:'Going home',home_sync:'Synchronizing home',world_sync:'Synchronizing world',entering_world:'Entering world',harvesting_tree:'Harvesting trees',harvesting_root:'Harvesting roots',taking_seed:'Refilling seeds',waiting_config:'Waiting for configuration',curing:'At cure route'}[p]||String(p||'idle').replaceAll('_',' '));
export function acceptState(previous,next){
 return !previous||next.server_time>=previous.server_time;
}
export function reconcileState(current,next){
 if(!acceptState(current.live,next))return null;
 if(current.editing)return{live:next,draft:current.draft,base:current.base};
 const draft=structuredClone(next.config);
 return{live:next,draft,base:{config:structuredClone(draft),revision:next.revision,generation:next.generation}};
}
export function draftConflict(base,live){return !!base&&(base.revision!==live.revision||base.generation!==live.generation)}
export function assignedFarms(config,bot){return config.farms.filter(f=>f.enabled&&(!bot.farm_ids?.length||bot.farm_ids.includes(f.id)));}
export function farmHealth(f,bots){
 const affected=bots.filter(b=>b.enabled&&(!b.farm_ids?.length||b.farm_ids.includes(f.id)));
 const checks=affected.map(b=>({bot:b,...b.health?.[f.world]})).filter(h=>h.code);
 const failures=checks.filter(h=>['door_failed','no_access'].includes(h.code));
 const warnings=checks.filter(h=>!['ok','door_failed','no_access'].includes(h.code));
 return{tone:failures.length?'red':warnings.length?'amber':checks.length?'green':'',
  label:failures.length?(failures.some(h=>h.code==='door_failed')?'Door entry failed':'No tile access'):warnings.length?({partial_access:'Partial plot access',empty_stock:'Seed stock empty',level_restricted:'Level restricted',no_path:'No reachable work',storage_blocked:'Storage blocked'}[warnings[0].code]||'Needs attention'):checks.length?'Accessible':'Not checked',
  affected:failures.length||warnings.length,total:affected.length,checks};
}
export function configDiff(before,after){
 if(!before||!after)return[];
 const changes=[];
 const a=new Map(before.farms.map(f=>[f.id,f])),b=new Map(after.farms.map(f=>[f.id,f]));
 for(const[id,f]of a)if(!b.has(id))changes.push('Remove farm '+f.world);
 for(const[id,f]of b){
  if(!a.has(id))changes.push('Add farm '+(f.world||'(unnamed)'));
  else{
   const old=a.get(id);
   if(old.world!==f.world)changes.push('Rename farm '+old.world+' to '+f.world);
   if(old.door!==f.door)changes.push('Change door ID for '+f.world);
   if(old.item_id!==f.item_id)changes.push('Change crop for '+f.world+' to '+itemDetails(f.item_id).name);
   if(old.enabled!==f.enabled)changes.push((f.enabled?'Enable ':'Disable ')+f.world);
  }
 }
 if(before.farms.map(f=>f.id).join('|')!==after.farms.map(f=>f.id).join('|'))changes.push('Change farm visit order');
 const seedIds=new Set([...Object.keys(before.settings.seed_storages),...Object.keys(after.settings.seed_storages)]);
 for(const id of seedIds)if(JSON.stringify(before.settings.seed_storages[id])!==JSON.stringify(after.settings.seed_storages[id]))changes.push('Update '+itemDetails(id).name+' destination');
 if(JSON.stringify(before.settings.storage_destinations)!==JSON.stringify(after.settings.storage_destinations))changes.push('Update storage destination list or priority');
 if(JSON.stringify(before.settings.pack_storage)!==JSON.stringify(after.settings.pack_storage))changes.push('Update root-cutting / Grow Spray destination');
 if(JSON.stringify(before.settings.shop_storage)!==JSON.stringify(after.settings.shop_storage))changes.push('Update shop-pack / custom-drop destination');
 if((before.settings.purchases?.key||'grow_spray')!==(after.settings.purchases?.key||'grow_spray'))changes.push('Change store pack to '+(after.settings.purchases?.name||after.settings.purchases?.key));
 if(JSON.stringify(before.settings.pack_drops??{enabled:true,items:[]})!==JSON.stringify(after.settings.pack_drops??{enabled:true,items:[]}))changes.push('Update custom pack-storage drop list');
 if(JSON.stringify(before.bots)!==JSON.stringify(after.bots))changes.push('Update worker assignments or overrides');
 const settings=s=>Object.fromEntries(Object.entries(s).filter(([k])=>!['seed_storages','pack_storage','shop_storage','pack_drops','storage_destinations'].includes(k)));
 if(JSON.stringify(settings(before.settings))!==JSON.stringify(settings(after.settings)))changes.push('Update rotation settings');
 return changes;
}
export function draftWarnings(c){
 const issues=[];const seen=new Set();
 if(!c.settings.pack_storage)issues.push('Add a root-cutting storage destination before publishing.');
 if(c.settings.pack_storage&&c.settings.shop_storage&&c.settings.pack_storage.world===c.settings.shop_storage.world)issues.push('Shop pack storage must use a different world from root cuttings.');
 if((c.settings.pack_drops?.items||[]).some(row=>row.enabled)&&!c.settings.shop_storage)issues.push('Add a shop-storage destination for custom drops.');
 if(c.settings.purchases?.key&&c.settings.purchases.key!=='grow_spray'&&!c.settings.shop_storage)issues.push('Add a shop-storage destination for the selected store pack.');
 for(const f of c.farms){
  if(!/^[A-Z0-9]{1,32}$/.test(f.world))issues.push('Enter a valid world for every farm.');
  const key=f.world+'|'+f.item_id;if(seen.has(key))issues.push('Repeated visit: '+f.world+' (verify this is intentional).');seen.add(key);
  const crop=CROPS.find(x=>x.id===f.item_id||x.seed===f.item_id);
  if(f.enabled&&crop&&!c.settings.seed_storages[crop.seed])issues.push('Missing seed storage: '+crop.name);
 }
 return [...new Set(issues)];
}
export function storageDependents(config,seed){
 const crop=CROPS.find(c=>c.seed===Number(seed));
 return crop?config.farms.filter(f=>f.enabled&&(f.item_id===crop.id||f.item_id===crop.seed)):[];
}
export function farmOccupancy(farm,claims,max,bots){
 const rows=(claims||[]).filter(c=>c.world===farm.world);
 const owners=rows.map(c=>{
  const bot=(bots||[]).find(b=>b.index===c.owner);
  return{index:c.owner,name:bot?.name||null};
 });
 const limit=Number(max)||0;
 return{count:rows.length,max:limit,unlimited:!limit,full:limit>0&&rows.length>=limit,owners};
}
export function farmObservation(f,bots,scans){
 const crop=CROPS.find(c=>c.id===f.item_id||c.seed===f.item_id);
 if(!crop)return null;
 const compact=(scans||[]).find(s=>s.world===f.world&&Number(s.item_id)===crop.id);
 if(compact)return compact;
 return bots.map(b=>b.farm_observations?.[f.world+':'+crop.id]).filter(Boolean)
  .sort((a,b)=>new Date(b.observed_at)-new Date(a.observed_at))[0]||null;
}
export function growthDuration(item){const c=CROPS.find(c=>c.id===item||c.seed===item);return c?CROP_GROWTH[c.id]:null}
export function durationText(seconds){
 if(!Number.isFinite(seconds))return'Unavailable';
 seconds=Math.max(0,Math.ceil(seconds));
 const d=Math.floor(seconds/86400),h=Math.floor(seconds%86400/3600),m=Math.floor(seconds%3600/60),s=seconds%60;
 return[d?d+'d':'',h?h+'h':'',m?m+'m':'',!d&&!h?s+'s':''].filter(Boolean).join(' ')||'0s';
}
export function farmTiming(summary,now){
 const age=Math.max(0,(now-new Date(summary.observed_at).getTime())/1000);
 const remaining=k=>Number.isFinite(summary[k])?Math.max(0,Math.ceil(summary[k]-age)):null;
 return{average:remaining('remaining_avg_s'),first:summary.ready>0?0:remaining('remaining_min_s'),last:remaining('remaining_max_s')};
}
