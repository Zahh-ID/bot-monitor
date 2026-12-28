import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
import {existsSync} from 'node:fs';
import {ControlStore} from '../lib/control-store.mjs';
import {TileReservationStore,positions,workCandidates,workSettings} from '../lib/tile-reservations.mjs';
import {createWorkerHandler} from '../lib/worker-handler.mjs';

test('reservation sizes, PNB threshold and leases are bounded',()=>{
  assert.equal(workSettings({}).max_tiles,200);assert.equal(workSettings({}).pnb_blocks,180);assert.equal(workSettings({}).max_bots_per_farm,0);
  assert.throws(()=>workSettings({work:{max_tiles:201}}));assert.throws(()=>workSettings({work:true}));
  assert.throws(()=>workSettings({work:{lease_ms:10000,renew_ms:8000}}));
  assert.deepEqual(positions([{x:1,y:2},{x:1,y:2}]),[{x:1,y:2,key:'1,2'}]);
  assert.throws(()=>positions([{x:0,y:299}]));assert.throws(()=>positions({}));
});
test('existing reservation ledger avoids an upsert on availability checks and keeps CAS on writes',async()=>{
 let doc={_id:'G:FARM',revision:1,holds:[],cooling:[],recent:[]},reads=0,upserts=0,writes=0;
 const collection={
  async findOne(){reads++;return structuredClone(doc)},
  async updateOne(){upserts++;throw Error('existing ledger must not upsert')},
  async findOneAndUpdate(q,u){assert.equal(q.revision,doc.revision);writes++;doc={...doc,...u.$set,revision:doc.revision+1};return structuredClone(doc)}
 };
 const store=new TileReservationStore({db:{collection:()=>collection},prefix:'test_'},{clock:()=>1000});
 const ctx={id:'G:FARM',cfg:{generation:'G'},farm:'FARM',settings:workSettings({})};
 assert.deepEqual(await store.change(ctx,()=>({reply:{granted:false}})),{granted:false});
 assert.equal(reads,1);assert.equal(upserts,0);assert.equal(writes,0);
 await store.change(ctx,doc=>{doc.holds.push({token:'T',lease_until:2000,tiles:[]});return{write:true,reply:{granted:true}}});
 assert.equal(writes,1);assert.equal(doc.revision,2);assert.equal(upserts,0);
});

test('lease replies expose absolute expiry so slow replies cannot extend local ownership',()=>{
 const store=new TileReservationStore({db:{collection:()=>({})},prefix:'test_'},{clock:()=>1000});
 const reply=store.reply({id:'G:FARM',farm:'FARM',crop:8706,settings:{renew_ms:30000}},{token:'T',owner:1,kind:'harvest',tiles:[{x:1,y:1}],lease_until:121000},1000);
 assert.equal(reply.lease_until_ms,121000);assert.equal(reply.remaining_ms,120000);
});


test('mixed candidate kinds are validated and deduplicated',()=>{
 assert.deepEqual(workCandidates([{x:1,y:2,kind:'plant'},{x:1,y:2,kind:'plant'},{x:2,y:2,kind:'harvest'}],'mixed'),[{x:1,y:2,key:'1,2',kind:'plant'},{x:2,y:2,key:'2,2',kind:'harvest'}]);
 for(const tiles of [[{x:1,y:2}],[{x:1,y:2,kind:'root'}],[{x:1,y:2,kind:'plant'},{x:1,y:2,kind:'harvest'}]])assert.throws(()=>workCandidates(tiles,'mixed'));
});

function simulatedStore(){
 let doc={_id:'G:FARM',revision:0,holds:[],cooling:[],recent:[]};
 const collection={async findOne(){return structuredClone(doc)},async findOneAndUpdate(q,u){
  await new Promise(resolve=>setImmediate(resolve));
  if(q.revision!==doc.revision)return null;
  doc={...doc,...structuredClone(u.$set),revision:doc.revision+1};return structuredClone(doc);
 }};
 const store=new TileReservationStore({db:{collection:()=>collection},prefix:'test_'},{clock:()=>1000});
 store.context=async raw=>({id:'G:FARM',cfg:{generation:'G'},farm:'FARM',crop:8622,settings:workSettings({}),bot:{_id:raw.bot_index,session:'S'+raw.bot_index}});
 const raw=(i,tiles,seeds=200,extra={})=>({bot_index:i,kind:'mixed',tiles,carried_seeds:seeds,carried_blocks:0,request_id:'R'+i,...extra});
 return{store,raw};
}
test('mixed selection skips held planting plots, caps seeds, preserves metadata and lost replies',async()=>{
 const {store,raw}=simulatedStore();
 const first=await store.reserve_work(raw(1,[{x:1,y:1,kind:'plant'}]));
 const selected=await store.reserve_work(raw(2,[{x:1,y:1,kind:'plant'},{x:2,y:1,kind:'plant'},{x:3,y:1,kind:'plant'},{x:4,y:1,kind:'harvest'},{x:5,y:1,kind:'harvest'}],1));
 assert.deepEqual(selected.tiles,[{x:2,y:1,kind:'plant'},{x:4,y:1,kind:'harvest'},{x:5,y:1,kind:'harvest'}]);
 const recovered=await store.reserve_work(raw(2,[{x:99,y:1,kind:'harvest'}],0,{carried_blocks:200}));
 assert.equal(recovered.token,selected.token);assert.deepEqual(recovered.tiles,selected.tiles);
 const renewed=await store.renew_work({...raw(2,[]),resource:selected.resource,token:selected.token});assert.deepEqual(renewed.tiles,selected.tiles);
 assert.equal((await store.reserve_work(raw(3,[{x:1,y:1,kind:'plant'},{x:6,y:1,kind:'harvest'}],0))).tiles[0].kind,'harvest');
 assert.equal((await store.reserve_work(raw(4,[{x:7,y:1,kind:'plant'}],0))).reason,'no_seeds');
 assert.equal((await store.reserve_work(raw(5,[{x:1,y:1}],200,{kind:'harvest'}))).granted,false);
 await assert.rejects(store.renew_work({...raw(3,[]),resource:first.resource,token:first.token}),e=>e.status===409);
});
test('25 concurrent mixed requests use atomic ownership with no overlapping grants',async()=>{
 const {store,raw}=simulatedStore();
 const tiles=Array.from({length:6000},(_,i)=>({x:i%100,y:Math.floor(i/100),kind:i%2?'harvest':'plant'}));
 const grants=await Promise.all(Array.from({length:25},async(_,i)=>{
  for(let n=0;n<4;n++)try{return await store.reserve_work(raw(i+1,tiles,80))}catch(e){if(e.status!==503||n===3)throw e}
 }));
 const seen=new Set();for(const grant of grants){assert.equal(grant.tiles.length,200);assert(grant.tiles.filter(p=>p.kind==='plant').length<=80);for(const p of grant.tiles){const k=p.x+','+p.y;assert(!seen.has(k));seen.add(k)}}
 assert.equal(seen.size,5000);
});

test('worker handler rejects the old root-only protocol',async()=>{
  process.env.ROTATION_BOT_TOKEN='draft-test-token-1234567890123456';
  const handler=createWorkerHandler(async()=>({control:{},reservations:{}}))
  const r=await handler(new Request('http://draft/api/worker',{method:'POST',headers:{Authorization:'Bearer '+process.env.ROTATION_BOT_TOKEN},body:JSON.stringify({protocol:'bountiful-root-rotation/v1',action:'claim'})}));
  assert.equal(r.status,400);
});

test('real Mongo tile reservations: disjoint batches, recovery and cleanup',{skip:process.env.RUN_RESERVATION_MONGO_TESTS!=='1'},async t=>{
  if(existsSync('.env.local'))process.loadEnvFile('.env.local');
  const client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000});await client.connect();
  const db=client.db(process.env.MONGODB_DB||'vendindex'),prefix='root_rotation_reservation_test_'+Date.now()+'_';
  const control=await new ControlStore(db,prefix).prepare();let now=Date.now();
  const store=await new TileReservationStore(control,{clock:()=>now}).prepare();
  const cfg=await control.configuration();for(let i=15;i<=25;i++)cfg.value.bots.push({index:i,enabled:true,label:'Test '+i,farm_ids:[],overrides:{}});
  await control.config.updateOne({_id:'main'},{$set:{value:cfg.value}});
  const sessions=await Promise.all(Array.from({length:25},(_,i)=>control.register({bot_index:i+1,instance:'draft-'+i,name:'Draft '+(i+1)})));
  await control.bots.updateMany({},{$set:{desired_mode:'running'}});
  const tiles=Array.from({length:4000},(_,i)=>({x:i%100,y:Math.floor(i/100)}));
  const raw=(i,extra={})=>({bot_index:i,session:sessions[i-1].session,generation:sessions[i-1].generation,world:'OVWUL',item_id:8694,kind:'plant',tiles,carried_seeds:200,carried_blocks:0,request_id:'draft-request-'+i,...extra});
  const reset=async()=>{await store.ledgers.deleteMany({});now=Date.now();};
  try{
    await t.test('planting uses actual carried seeds and harvest does not require seeds',async()=>{
      const a=await store.reserve_work(raw(1,{carried_seeds:160}));assert.equal(a.tiles.length,160);
      const duplicate=await store.reserve_work(raw(1,{request_id:'second-active-batch'}));assert.equal(duplicate.reason,'already_reserved');
      const b=await store.reserve_work(raw(2,{carried_seeds:0}));assert.equal(b.granted,false);assert.equal(b.reason,'no_seeds');
      const h=await store.reserve_work(raw(3,{kind:'harvest',carried_seeds:0}));assert.equal(h.tiles.length,200);
      assert.equal((await store.reserve_work(raw(4,{carried_blocks:180}))).reason,'pnb_required');
    });
    await t.test('14 concurrent 200-tile reservations never overlap',async()=>{
      await reset();const grants=await Promise.all(Array.from({length:14},(_,i)=>store.reserve_work(raw(i+1))));
      const all=grants.flatMap(r=>{assert.equal(r.tiles.length,200);return r.tiles.map(p=>p.x+','+p.y)});
      assert.equal(all.length,2800);assert.equal(new Set(all).size,2800);
      const state=await control.state();assert.equal(state.claims.filter(c=>c.state==='held').length,14);assert.equal(state.claims.reduce((n,c)=>n+c.count,0),2800);assert.equal(state.config.settings.work.max_tiles,200);for(const row of state.claims){assert.equal(row.token,undefined);assert.equal(row.owner_session,undefined)}
    });
    await t.test('25 concurrent mixed requests remain disjoint in Mongo CAS',async()=>{
      await reset();const mixed=Array.from({length:6000},(_,i)=>({x:i%100,y:Math.floor(i/100),kind:i%2?'harvest':'plant'}));
      const grants=await Promise.all(Array.from({length:25},async(_,i)=>{
        for(let n=0;n<5;n++)try{return await store.reserve_work(raw(i+1,{kind:'mixed',tiles:mixed,carried_seeds:80}))}catch(e){if(e.status!==503||n===4)throw e}
      }));
      const all=grants.flatMap(r=>{assert.equal(r.tiles.length,200);assert(r.tiles.filter(p=>p.kind==='plant').length<=80);return r.tiles.map(p=>p.x+','+p.y)});
      assert.equal(all.length,5000);assert.equal(new Set(all).size,5000);
    });
    await t.test('harvest, roots and planting use the same tile ownership namespace',async()=>{
      await reset();const only=[{x:2,y:3}];const h=await store.reserve_work(raw(1,{tiles:only,kind:'harvest',carried_seeds:0}));
      assert.equal(h.granted,true);assert.equal((await store.reserve_work(raw(2,{tiles:only}))).granted,false);
      const prior=await store.reserve_work(raw(1,{tiles:only,kind:'harvest',carried_seeds:0,carried_blocks:200}));assert.equal(prior.token,h.token,'lost-reply recovery precedes inventory checks');
      const again=await store.reserve_work(raw(1,{tiles:only,kind:'harvest',carried_seeds:0}));assert.equal(again.token,h.token);
    });
    await t.test('completed positions settle, release individually and cannot release another owner',async()=>{
      await reset();const h=await store.reserve_work(raw(1,{tiles:[{x:1,y:3},{x:2,y:3}]}));
      const ack=await store.renew_work(raw(1,{resource:h.resource,token:h.token,completed:[{x:1,y:3}]}));assert.equal(ack.tiles.length,1);
      assert.equal((await store.reserve_work(raw(2,{tiles:[{x:1,y:3}]}))).granted,false);
      now+=3001;const second=await store.reserve_work(raw(2,{tiles:[{x:1,y:3}]}));assert.equal(second.granted,true);
      await store.renew_work(raw(1,{resource:h.resource,token:h.token,completed:[{x:1,y:3}]}));
      const owner=await store.renew_work(raw(2,{resource:second.resource,token:second.token}));assert.equal(owner.tiles.length,1);
      await assert.rejects(store.release_work(raw(1,{resource:second.resource,token:second.token})),e=>e.status===409);
    });
    await t.test('expired leases cannot renew and handover respects settling',async()=>{
      await reset();const only=[{x:5,y:3}],h=await store.reserve_work(raw(1,{tiles:only}));
      now=h.lease_until_ms+1000;await assert.rejects(store.renew_work(raw(1,{resource:h.resource,token:h.token})),e=>e.status===409);
      assert.equal((await store.reserve_work(raw(2,{tiles:only}))).granted,false);
      now+=3000;assert.equal((await store.reserve_work(raw(2,{tiles:only}))).granted,true);
      await assert.rejects(store.release_work(raw(1,{resource:h.resource,token:h.token})),e=>e.status===409);
    });
    await t.test('pause forbids renewal but still permits cleanup; release retries are idempotent',async()=>{
      await reset();const h=await store.reserve_work(raw(1,{tiles:[{x:5,y:3}]}));
      await control.bots.updateOne({_id:1},{$set:{desired_mode:'paused'}});
      await assert.rejects(store.renew_work(raw(1,{resource:h.resource,token:h.token})),e=>e.status===403);
      assert.equal((await store.release_work(raw(1,{resource:h.resource,token:h.token}))).released,true);
      assert.equal((await store.release_work(raw(1,{resource:h.resource,token:h.token}))).released,true);
      await control.bots.updateOne({_id:1},{$set:{desired_mode:'running'}});
    });
    await t.test('foreign farms/crops and old generations are rejected',async()=>{
      await assert.rejects(store.reserve_work(raw(1,{world:'UNASSIGNED'})),e=>e.status===403);
      await assert.rejects(store.reserve_work(raw(1,{item_id:8622})),e=>e.status===403);
      await control.config.updateOne({_id:'main'},{$set:{generation:'new-draft-generation'}});
      await assert.rejects(store.reserve_work(raw(1)),e=>e.status===409);
    });
  }finally{
    assert(/^root_rotation_reservation_test_[0-9]+_$/.test(prefix));
    await Promise.all(['config','bots','claims','commands','events','storage','tile_ledgers'].map(n=>db.collection(prefix+n).drop().catch(e=>{if(e.code!==26)throw e})));
    await client.close();
  }
});
