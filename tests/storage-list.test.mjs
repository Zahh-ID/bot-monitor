import{test}from'node:test';import assert from'node:assert/strict';
import{defaults,validateConfig,effective}from'../lib/config.mjs';
import{storageRows,availableStorageChoices,updateStorageRow,deleteStorageRow,moveStorageRow,storageRowDependents}from'../lib/storage-list.mjs';
import{configDiff,draftWarnings,reconcileState}from'../lib/dashboard-model.mjs';
const find=(c,purpose)=>storageRows(c).find(r=>r.purpose===purpose);

test('legacy destinations render as configured rows without mutating configuration',()=>{
 const c=defaults(),before=structuredClone(c),rows=storageRows(c);
 assert.equal(rows.length,Object.keys(c.settings.seed_storages).length+2);assert.deepEqual(c,before);
 assert(!rows.some(r=>r.purpose==='seed:8701'));
 assert(availableStorageChoices(c).some(r=>r.purpose==='pack'),'same purpose must allow more worlds');
 assert(availableStorageChoices(c).some(r=>r.purpose==='shop'),'shop storage is a separate purpose');
 assert(rows.every(r=>r.active));
});
test('several worlds share a purpose; enabled priority determines active legacy routing',()=>{
 const c=defaults(),original=c.settings.seed_storages[8695].world,destination={...c.settings.pack_storage,world:'BACKUP'};
 updateStorageRow(c,'white-backup',destination,{add:true,purpose:'seed:8695'});
 assert.equal(c.settings.seed_storages[8695].world,original);assert(!storageRows(c).find(r=>r.key==='white-backup').active);
 moveStorageRow(c,'white-backup',0);assert.equal(c.settings.seed_storages[8695].world,'BACKUP');
 assert(storageRowDependents(c,'white-backup').length>0);assert.equal(storageRowDependents(c,'legacy-seed-8695').length,0);
 updateStorageRow(c,'white-backup',destination,{enabled:false});assert.equal(c.settings.seed_storages[8695].world,original);
 assert.doesNotThrow(()=>validateConfig(c));
});
test('deleting active pack world chooses its next enabled backup',()=>{
 const c=defaults();updateStorageRow(c,'pack-backup',{...c.settings.pack_storage,world:'PACKTWO'},{add:true,purpose:'pack'});
 const primary=find(c,'pack').key;deleteStorageRow(c,primary);assert.equal(c.settings.pack_storage.world,'PACKTWO');
 assert(storageRows(c).find(r=>r.key==='pack-backup').active);assert.doesNotThrow(()=>validateConfig(c));
});
test('add, edit and delete rows preserve unrelated settings and reject duplicated row identities',()=>{
 const c=defaults(),before=structuredClone(c),destination={...c.settings.pack_storage,world:'NEWSTORAGE'};
 updateStorageRow(c,'monk-storage',destination,{add:true,purpose:'seed:8701'});
 assert.throws(()=>updateStorageRow(c,'monk-storage',destination,{add:true,purpose:'seed:8701'}));
 updateStorageRow(c,'monk-storage',{...destination,door:'NEWDOOR'});assert.equal(c.settings.seed_storages[8701].door,'NEWDOOR');
 deleteStorageRow(c,'monk-storage');delete c.settings.storage_destinations;assert.deepEqual(c,before);
 assert.throws(()=>deleteStorageRow(c,'unknown'));
});
test('last required destination deletion stays in draft and blocks publishing until repaired',()=>{
 const c=defaults(),base=structuredClone(c),white=find(c,'seed:8695');
 assert(storageRowDependents(c,white.key).length>0);deleteStorageRow(c,white.key);
 assert.throws(()=>validateConfig(c),/Seed storage missing/);assert(draftWarnings(c).some(s=>s.includes('White Doll')));
 updateStorageRow(c,'white-replacement',base.settings.seed_storages[8695],{add:true,purpose:'seed:8695'});
 deleteStorageRow(c,find(c,'pack').key);assert(draftWarnings(c).some(s=>s.includes('root-cutting')));assert.throws(()=>validateConfig(c));
 assert(configDiff(base,c).some(s=>s.includes('destination list or priority')));
 const state=reconcileState({live:{server_time:1},draft:c,base:{revision:1},editing:true},{server_time:2,revision:2,config:base});
 assert.equal(state.draft,c);assert.equal(state.draft.settings.pack_storage,undefined);
 updateStorageRow(c,'pack-replacement',base.settings.pack_storage,{add:true,purpose:'pack'});assert.doesNotThrow(()=>validateConfig(c));
});
test('shop pack storage cannot share the root-cutting world',()=>{
 const c=defaults();assert.notEqual(c.settings.pack_storage.world,c.settings.shop_storage.world);
 assert.throws(()=>updateStorageRow(c,storageRows(c).find(r=>r.purpose==='shop').key,{...c.settings.pack_storage}),/different world/);
});
test('server derives routing from priority and retains per-bot overrides',()=>{
 const c=defaults();updateStorageRow(c,'pack-backup',{...c.settings.pack_storage,world:'PACKTWO'},{add:true,purpose:'pack'});moveStorageRow(c,'pack-backup',0);
 c.settings.pack_storage.world='STALE';c.bots[0].overrides={pack_storage:{world:'PRIVATE'}};
 const checked=validateConfig(c);assert.equal(checked.settings.pack_storage.world,'PACKTWO');assert.equal(effective(checked,1).settings.pack_storage.world,'PRIVATE');
 const bad=structuredClone(c);bad.settings.storage_destinations[0].destination.start_y=-1;assert.throws(()=>validateConfig(bad));
 const duplicates=structuredClone(c);duplicates.settings.storage_destinations.push(duplicates.settings.storage_destinations[0]);assert.throws(()=>validateConfig(duplicates));
});
