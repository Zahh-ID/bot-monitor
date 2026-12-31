import{test}from'node:test';import assert from'node:assert/strict';
import{packDrops}from'../lib/pack-drops.mjs';
import{defaults,validateConfig,effective}from'../lib/config.mjs';
import{configDiff,reconcileState}from'../lib/dashboard-model.mjs';

test('custom pack list defaults safely for existing configurations',()=>{
 const c=defaults();delete c.settings.pack_drops;
 assert.deepEqual(validateConfig(c).settings.pack_drops,{enabled:true,items:[]});
 assert.deepEqual(effective(c,1).settings.pack_drops,{enabled:true,items:[]});
});
test('pack list validates IDs, duplicate rows, retention and enable switches',()=>{
 const valid={enabled:true,items:[{item_id:1234,keep:20,enabled:true}]};assert.deepEqual(packDrops(valid),valid);
 for(const change of [v=>v.items.push(v.items[0]),v=>v.items[0].keep=-1,v=>v.items[0].keep=201,v=>v.items[0].item_id=0,v=>v.items[0].item_id=112,v=>v.items[0].item_id=228,v=>v.items[0].enabled='true',v=>v.items=Array(101).fill(v.items[0])]){
  const v=structuredClone(valid);change(v);assert.throws(()=>packDrops(v));
 }
 const c=defaults();c.settings.pack_drops=valid;c.bots[0].overrides={pack_drops:{enabled:false}};
 assert.equal(effective(validateConfig(c),1).settings.pack_drops.enabled,false);
 assert.equal(c.settings.pack_drops.enabled,true);
});
test('drop-list edits are reviewed and preserved across latest-state refreshes',()=>{
 const before=defaults(),draft=structuredClone(before);draft.settings.pack_drops.items.push({item_id:1234,keep:0,enabled:true});
 assert(configDiff(before,draft).includes('Update custom pack-storage drop list'));
 const merged=reconcileState({live:{server_time:1},draft,base:{revision:1},editing:true},{server_time:2,revision:2,config:before});
 assert.equal(merged.draft,draft);assert.equal(merged.draft.settings.pack_drops.items.length,1);
});
