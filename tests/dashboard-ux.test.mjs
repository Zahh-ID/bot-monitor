import{test}from'node:test';import assert from'node:assert/strict';
import{defaults}from'../lib/config.mjs';
import{acceptState,reconcileState,draftConflict,assignedFarms,botTitle,configDiff,farmHealth,farmObservation,farmTiming,growthDuration,itemDetails,storageDependents,NAV_SPRITES,ACTION_SPRITES}from'../lib/dashboard-model.mjs';
import{ControlStore}from'../lib/control-store.mjs';
import{readFile}from'node:fs/promises';
test('late dashboard responses cannot replace a newer rendered state',()=>{assert.equal(acceptState({server_time:200},{server_time:100}),false);assert.equal(acceptState({server_time:100},{server_time:200}),true)});
test('new live state preserves the exact unsaved draft and its base revision',()=>{
 const base={revision:1,generation:'a',config:defaults()},draft=defaults();draft.farms[0].world='UNSAVED';
 const current={live:{server_time:100},draft,base,editing:true};const next={server_time:200,revision:2,generation:'a',config:defaults(),bots:[{name:'Updated runtime name'}]};
 const state=reconcileState(current,next);assert.equal(state.draft,draft);assert.equal(state.base,base);assert.equal(state.live.bots[0].name,'Updated runtime name');assert.equal(state.draft.farms[0].world,'UNSAVED');assert.equal(draftConflict(state.base,state.live),true);
 assert.equal(reconcileState({...state,editing:true},{...next,server_time:50}),null);
});
test('read-only refresh copies configuration and reset generations invalidate drafts',()=>{const config=defaults(),live={server_time:100,revision:1,generation:'new',config};const state=reconcileState({live:null,editing:false},live);state.draft.farms[0].world='LOCAL';assert.notEqual(config.farms[0].world,'LOCAL');assert.equal(draftConflict({revision:1,generation:'old'},live),true)});
test('worker identity uses index and runtime name, never editable label',()=>{assert.equal(botTitle({index:8,name:'SIKSZAL',label:'Custom label'}),'#8 · SIKSZAL');assert.match(botTitle({index:9}),/Awaiting runner/)});
test('farm tree counts use newest full scan, never sum concurrent workers',()=>{const f={world:'FARM',item_id:8700},a={trees:2000,observed_at:1000},b={trees:1900,observed_at:2000};assert.equal(farmObservation(f,[{farm_observations:{'FARM:8700':a}},{farm_observations:{'FARM:8700':b}}]).trees,1900)});
test('Monkshood countdown matches live elapsed-seconds probe and ages from scan',()=>{assert.equal(growthDuration(8701).seconds,27900);const remaining=27900-17772;const eta=farmTiming({observed_at:10000,ready:0,remaining_avg_s:remaining,remaining_min_s:remaining,remaining_max_s:remaining},20000);assert.equal(eta.average,10118);assert.equal(eta.first,10118);assert.equal(farmTiming({observed_at:10000,ready:1,remaining_avg_s:1,remaining_min_s:1,remaining_max_s:1},50000).first,0)});
test('farm health separates affected workers and recovers on actual success',()=>{const f={id:'a',world:'FARM'};const bots=[{index:1,enabled:true,farm_ids:['a'],health:{FARM:{code:'no_access'}}},{index:2,enabled:true,farm_ids:['a'],health:{FARM:{code:'ok'}}},{index:3,enabled:true,farm_ids:['other'],health:{FARM:{code:'door_failed'}}}];assert.equal(farmHealth(f,bots).affected,1);assert.equal(farmHealth(f,bots).total,2);assert.equal(farmHealth(f,bots).tone,'red');bots[0].health.FARM.code='ok';assert.equal(farmHealth(f,bots).tone,'green')});
test('item names include seeds and root cuttings without raw-ID primary labels',()=>{assert.equal(itemDetails(8623).name,'Flowering Lattice Seed');assert.equal(itemDetails(8740).name,'Flowering Lattice Root Cutting');assert.equal(itemDetails(228).name,'Grow Spray Fertilizer');assert.equal(itemDetails(999999).name,'Uncatalogued item')});
test('assignment preview preserves rotation order and storage removal has dependencies',()=>{const c=defaults(),b={farm_ids:['farm-3','farm-1']};assert.deepEqual(assignedFarms(c,b).map(f=>f.id),['farm-1','farm-3']);assert.ok(storageDependents(c,8695).length);assert.equal(storageDependents(c,8701).length,0)});
test('save review describes removal, reordering and destination changes',()=>{const c=defaults(),n=structuredClone(c);n.farms.shift();n.farms.reverse();n.settings.pack_storage.world='NEW';const diff=configDiff(c,n);assert.ok(diff.some(v=>v.startsWith('Remove farm')));assert.ok(diff.includes('Change farm visit order'));assert.ok(diff.some(v=>v.includes('Grow Spray')));assert.equal(c.farms.length,8)});
test('every dashboard navigation and action sprite is bundled PNG',async()=>{for(const id of new Set([...NAV_SPRITES,...Object.values(ACTION_SPRITES)])){const bytes=await readFile(new URL('../public/sprites/'+id+'.png',import.meta.url));assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')}});
test('configuration revisions are retained atomically and stale saves are rejected',async()=>{
 let cfg={_id:'main',revision:1,value:defaults(),updated_at:new Date(0),history:[]};
 const collection={async findOne(){return structuredClone(cfg)},async findOneAndUpdate(q,u){if(q.revision!==cfg.revision)return null;cfg={...cfg,...u.$set,revision:cfg.revision+1,history:[...cfg.history,...u.$push.history.$each].slice(-20)};return structuredClone(cfg)},async insertOne(){}};
 const store=new ControlStore({collection(){return collection}});store.event=async()=>{};
 const next=defaults();next.farms.reverse();await store.saveConfig(next,1);
 assert.equal(cfg.revision,2);assert.equal(cfg.history[0].revision,1);assert.equal((await store.revision(1)).config.farms[0].world,'OVWUL');
 await assert.rejects(store.saveConfig(defaults(),1),e=>e.status===409);assert.equal(cfg.revision,2);
});
