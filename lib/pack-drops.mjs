export function packDrops(raw){
 const value=raw??{enabled:true,items:[]};
 const invalid=message=>{throw Object.assign(new Error(message),{status:400})};
 if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.enabled!=='boolean'||!Array.isArray(value.items)||value.items.length>100)invalid('Configure up to 100 pack-storage drop items');
 const seen=new Set();
 const items=value.items.map(row=>{
  if(!row||typeof row!=='object'||!Number.isSafeInteger(row.item_id)||row.item_id<1||row.item_id>999999)invalid('Invalid pack-storage item ID');
  if(seen.has(row.item_id))invalid('Duplicate pack-storage drop item');
  seen.add(row.item_id);
  if(!Number.isSafeInteger(row.keep)||row.keep<0||row.keep>200)invalid('Pack-storage keep amount must be 0–200');
  if(typeof row.enabled!=='boolean')invalid('Pack-storage item enabled must be true or false');
  if([18,32,112,228].includes(row.item_id))invalid('Fist, Wrench, Gems and Grow Spray cannot be custom drop items');
  return{item_id:row.item_id,keep:row.keep,enabled:row.enabled};
 });
 return{enabled:value.enabled,items};
}
