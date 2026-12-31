import{CROPS}from'./catalog.mjs';
const invalid=message=>{throw Object.assign(new Error(message),{status:400})};
export function storageChoices(){
 return[...CROPS.map(c=>({purpose:'seed:'+c.seed,item_id:c.seed,label:c.name+' Seeds',kind:'Seed storage'})),{purpose:'pack',item_id:228,label:'Root cuttings, Grow Spray & custom drops',kind:'Cutting storage'},{purpose:'shop',item_id:1420,label:'Bought store packs',kind:'Shop storage'}];
}
export function validateStorageDestinations(raw){
 if(!Array.isArray(raw)||raw.length>200)invalid('Configure up to 200 storage destinations');
 const seen=new Set(),purposes=new Set(storageChoices().map(r=>r.purpose));
 for(const row of raw){
  if(!row||typeof row!=='object'||typeof row.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(row.id)||seen.has(row.id))invalid('Storage row IDs must be unique');
  seen.add(row.id);
  if(!purposes.has(row.purpose)||typeof row.enabled!=='boolean')invalid('Invalid storage purpose or enabled switch');
  if(!row.destination||typeof row.destination!=='object'||Array.isArray(row.destination))invalid('Invalid storage destination');
 }
 return raw;
}
export function destinationEntries(config){
 if(config.settings.storage_destinations!==undefined)return config.settings.storage_destinations;
 return storageChoices().flatMap(option=>{
  const destination=option.purpose==='pack'?config.settings.pack_storage:option.purpose==='shop'?config.settings.shop_storage:config.settings.seed_storages[option.item_id];
  return destination?[{id:option.purpose==='pack'?'legacy-pack':option.purpose==='shop'?'legacy-shop':'legacy-seed-'+option.item_id,purpose:option.purpose,enabled:true,destination:structuredClone(destination)}]:[];
 });
}
export function projectStorageDestinations(settings){
 const seeds={};let pack,shop;
 for(const row of validateStorageDestinations(settings.storage_destinations)){
  if(!row.enabled)continue;
  if(row.purpose==='pack'){if(!pack)pack=structuredClone(row.destination)}
  else if(row.purpose==='shop'){if(!shop)shop=structuredClone(row.destination)}
  else{const seed=Number(row.purpose.slice(5));if(!seeds[seed])seeds[seed]=structuredClone(row.destination)}
 }
 settings.seed_storages=seeds;
 if(pack)settings.pack_storage=pack;else delete settings.pack_storage;
 if(shop)settings.shop_storage=shop;else delete settings.shop_storage;
 if(pack&&shop&&String(pack.world||'').toUpperCase()===String(shop.world||'').toUpperCase())invalid('Shop pack storage must use a different world from root cuttings');
}
export function storageRows(config){
 const first=new Map();
 for(const row of destinationEntries(config))if(row.enabled&&!first.has(row.purpose))first.set(row.purpose,row.id);
 return destinationEntries(config).map(row=>({...storageChoices().find(c=>c.purpose===row.purpose),key:row.id,purpose:row.purpose,enabled:row.enabled,destination:row.destination,active:first.get(row.purpose)===row.id}));
}
// Every purpose remains available: several worlds may share one crop/pack role.
export function availableStorageChoices(){return storageChoices()}
function entries(config){config.settings.storage_destinations??=destinationEntries(config);return config.settings.storage_destinations}
export function updateStorageRow(config,key,destination,{add=false,purpose,enabled}={}){
 const list=entries(config),index=list.findIndex(row=>row.id===key);
 if(add&&index>=0)invalid('Storage row ID already exists');
 if(!add&&index<0)invalid('Storage destination no longer exists');
 const row={id:key,purpose:purpose??list[index]?.purpose,enabled:enabled??list[index]?.enabled??true,destination:structuredClone(destination)};
 validateStorageDestinations([row]);
 if(add)list.push(row);else list[index]=row;
 projectStorageDestinations(config.settings);
}
export function deleteStorageRow(config,key){
 const list=entries(config),index=list.findIndex(row=>row.id===key);
 if(index<0)invalid('Unknown storage destination');
 list.splice(index,1);projectStorageDestinations(config.settings);
}
export function moveStorageRow(config,key,to){
 const list=entries(config),index=list.findIndex(row=>row.id===key);
 if(index<0||!Number.isInteger(to)||to<0||to>=list.length)invalid('Invalid storage position');
 const[row]=list.splice(index,1);list.splice(to,0,row);projectStorageDestinations(config.settings);
}
export function storageRowDependents(config,key){
 const row=storageRows(config).find(r=>r.key===key);
 if(!row||!row.active)return[];
 if(row.purpose==='pack'||row.purpose==='shop')return config.farms.filter(f=>f.enabled);
 const crop=CROPS.find(c=>'seed:'+c.seed===row.purpose);
 return crop?config.farms.filter(f=>f.enabled&&(f.item_id===crop.id||f.item_id===crop.seed)):[];
}
