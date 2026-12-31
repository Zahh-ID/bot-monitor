import{validateStorageDestinations,projectStorageDestinations}from'./storage-list.mjs';
import{packDrops}from'./pack-drops.mjs';
import{normalizePurchases}from'./store-packs.mjs';
import{workSettings,WORK_DEFAULTS}from'./work-settings.mjs';
import{CROPS,storage as destination}from'./catalog.mjs';
export{CROPS};
export const storage=(world,y=21)=>destination(world,y,'COKZAHH');
export function emptyWorkspace(){const base=defaults();return{...base,farms:[],bots:[]};}
export function defaults(){return {
 farms:[['OVWUL',8694],['LMOJN',8676],['TKBLP',8694],['XWSJE',8646],['HQDZO',8670],['TKBLP',8694],['OVWUL',8694],['LMOJN',8676]].map(([world,item_id],i)=>({id:'farm-'+(i+1),world,door:'COKZAHH',item_id,enabled:true})),
 settings:{work:{...WORK_DEFAULTS},start_index:1,seed_store_at:180,seed_store_batch:100,seed_reserve:80,cutting_store_at:200,collect_range:10,ignore_gems:false,
  seed_storages:{8623:storage('444DE'),8695:storage('ZAHHSOIL'),8671:storage('ZAHHBAMBOO'),8677:storage('ZAHHBAMBOO'),8647:storage('ZAHHJUNGLE')},
  pack_storage:storage('444DA',23),shop_storage:storage('444DAA',23),pack_drops:{enabled:true,items:[]},pnb:{full_collision_home:true,home_above_index:8,farm_x:1,farm_y:2,farm_spacing:6,tiles:5,require_ground:true},
  purchases:{enabled:true,key:'grow_spray',name:'5-pack of Grow Spray Fertilizer',item_id:228,price:200,items:[228],start_gems:2000,stop_gems:200,interval_ms:1000,receipt_timeout_ms:10000},
  roots:{enabled:true,require_claim:true,batch_width:5,max_hits:4,lease_ms:120000,renew_ms:30000,settle_ms:3000,hit_sync_ms:150},
  polling:{commands_ms:30000,heartbeat_ms:60000}},
 bots:Array.from({length:14},(_,i)=>({index:i+1,enabled:true,label:'Bot '+(i+1),farm_ids:[],overrides:{}}))
};}
export function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
export function int(v,min,max,name){if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid '+name);return v;}
export function text(v,max,name){if(typeof v!=='string'||!v.trim()||v.length>max)fail('Invalid '+name);return v.trim();}
export function world(v){v=text(v,32,'world').toUpperCase();if(!/^[A-Z0-9]+$/.test(v))fail('World names must contain letters/numbers only');return v;}
function object(v,name){if(!v||typeof v!=='object'||Array.isArray(v))fail('Invalid '+name);return v;}
function bool(v,name){if(typeof v!=='boolean')fail('Invalid '+name);return v;}
export function merge(base,override,path=[]){const out=structuredClone(base);for(const [k,v]of Object.entries(override||{})){if(['__proto__','constructor','prototype'].includes(k))fail('Unknown setting '+k);const exists=Object.hasOwn(base,k),newStorage=path.at(-1)==='seed_storages'&&CROPS.some(c=>c.seed===Number(k));if(!exists&&!newStorage)fail('Unknown setting '+k);out[k]=exists&&v&&typeof v==='object'&&!Array.isArray(v)?merge(object(base[k],k),v,[...path,k]):structuredClone(v);}return out;}
function checkStorage(v){object(v,'storage');v.world=world(v.world);if(typeof v.door!=='string'||v.door.length>100||/[|\r\n]/.test(v.door))fail('Invalid storage door');for(const k of ['start_x','end_x'])int(v[k],1,499,k);for(const k of ['start_y','min_y'])int(v[k],0,299,k);if(v.start_x>v.end_x||v.min_y>v.start_y)fail('Invalid storage grid bounds');return v;}
function checkSettings(s){object(s,'settings');s.work=workSettings(s);s.pack_drops=packDrops(s.pack_drops);int(s.start_index,1,1000,'start index');int(s.seed_reserve,0,199,'seed reserve');int(s.seed_store_batch,1,200,'seed batch');int(s.seed_store_at,1,200,'seed threshold');if(s.seed_store_at<s.seed_reserve+s.seed_store_batch)fail('Seed threshold must cover reserve plus batch');int(s.cutting_store_at,1,200,'cutting threshold');int(s.collect_range,1,10,'collection range');bool(s.ignore_gems,'ignore gems');
 object(s.seed_storages,'seed storages');for(const[id,v]of Object.entries(s.seed_storages)){if(!CROPS.some(c=>c.seed===Number(id)))fail('Unsupported seed storage ID');checkStorage(v);}checkStorage(s.pack_storage);if(s.shop_storage!==undefined){checkStorage(s.shop_storage);if(s.shop_storage.world===s.pack_storage.world)fail('Shop pack storage must use a different world from root cuttings');}
 const p=object(s.pnb,'PNB');bool(p.full_collision_home,'full collision home');int(p.home_above_index,0,1000,'home cutoff');int(p.farm_x,1,499,'PNB X');int(p.farm_y,2,297,'PNB Y');int(p.farm_spacing,5,100,'PNB spacing');if(p.tiles!==5)fail('This rotation uses five PNB tiles');bool(p.require_ground,'ground requirement');
 const b=normalizePurchases(object(s.purchases,'purchases'));bool(b.enabled,'purchase enabled');int(b.start_gems,b.price,10000000,'purchase trigger');int(b.stop_gems,b.price,b.start_gems,'purchase stop');int(b.interval_ms,500,60000,'buy interval');int(b.receipt_timeout_ms,1000,60000,'receipt timeout');s.purchases=b;if(b.key!=='grow_spray'&&!s.shop_storage)fail('Shop pack purchases need a shop-storage world separate from root cuttings');
 const r=object(s.roots,'roots');bool(r.enabled,'root enabled');if(r.require_claim!==true)fail('Managed root punches require API claims');if(r.batch_width!==5)fail('Root batch width must be five');int(r.max_hits,1,4,'root hits');int(r.lease_ms,10000,120000,'lease');int(r.renew_ms,1000,30000,'renew interval');int(r.settle_ms,1000,30000,'root settle');int(r.hit_sync_ms,100,3000,'root acknowledgement interval');if(r.renew_ms>=r.lease_ms/2)fail('Renew before half the lease expires');int(s.polling.commands_ms,3000,60000,'command polling');int(s.polling.heartbeat_ms,10000,120000,'heartbeat');return s;
}
export function validateConfig(raw){object(raw,'configuration');const clean=JSON.parse(JSON.stringify(raw));if(!Array.isArray(clean.farms)||clean.farms.length>200)fail('At most 200 farm visits');const ids=new Set();for(const f of clean.farms){f.id=text(f.id,80,'farm ID');if(!/^[a-zA-Z0-9_-]+$/.test(f.id)||ids.has(f.id))fail('Farm IDs must be unique');ids.add(f.id);f.world=world(f.world);if(typeof f.door!=='string'||f.door.length>100||/[|\r\n]/.test(f.door))fail('Invalid farm door');if(!CROPS.some(c=>c.id===f.item_id||c.seed===f.item_id))fail('Unsupported crop ID');bool(f.enabled,'farm enabled');}
 if(clean.settings?.storage_destinations!==undefined){
  validateStorageDestinations(clean.settings.storage_destinations);
  for(const row of clean.settings.storage_destinations)checkStorage(row.destination);
  projectStorageDestinations(clean.settings);
 }
 checkSettings(clean.settings);if(!Array.isArray(clean.bots)||clean.bots.length>100)fail('Configure at most 100 bots');const indices=new Set();for(const b of clean.bots){int(b.index,1,1000,'bot index');if(indices.has(b.index))fail('Duplicate bot index');indices.add(b.index);b.label=text(b.label,80,'bot label');bool(b.enabled,'bot enabled');if(!Array.isArray(b.farm_ids)||b.farm_ids.some(id=>!ids.has(id)))fail('Unknown assigned farm');object(b.overrides,'overrides');if(Object.hasOwn(b.overrides,'storage_destinations'))fail('Storage lists are global; use seed_storages or pack_storage overrides for a worker');const settings=checkSettings(merge(clean.settings,b.overrides));if(b.enabled&&b.index<settings.start_index)fail('Enabled bot index is below start_index');for(const f of clean.farms.filter(f=>f.enabled&&(!b.farm_ids.length||b.farm_ids.includes(f.id)))){const crop=CROPS.find(c=>c.id===f.item_id||c.seed===f.item_id);if(!settings.seed_storages[crop.seed])fail('Seed storage missing for '+crop.name+' (bot '+b.index+')');}}
 return clean;
}
export function effective(config,index){const bot=config.bots.find(b=>b.index===index);if(!bot)fail('Bot is not configured',403);const settings=merge({...config.settings,work:workSettings(config.settings),pack_drops:packDrops(config.settings.pack_drops)},bot.overrides);settings.purchases=normalizePurchases(settings.purchases);return{...bot,settings,farms:config.farms.filter(f=>f.enabled&&(!bot.farm_ids.length||bot.farm_ids.includes(f.id)))};}
export const PHASES=['idle','waiting_config','connecting','entering_world','world_sync','planting','harvesting_tree','harvesting_root','taking_seed','going_home','home_sync','pnb','storing','buying','waiting_claim','waiting_farm','curing','paused','stopped','error','offline'];
