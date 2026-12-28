import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FarmClaimStore,farmClaimSnapshot} from '../lib/farm-claims.mjs';
import {farmOccupancy,phaseLabel} from '../lib/dashboard-model.mjs';
import {workSettings} from '../lib/work-settings.mjs';
import {defaults,validateConfig} from '../lib/config.mjs';

function simulated(max=1){
  let doc={_id:'G',revision:0,claims:[]};
  const collection={
    async findOne(){return structuredClone(doc)},
    async updateOne(){throw Error('existing ledger must not upsert')},
    async findOneAndUpdate(q,u){
      await new Promise(resolve=>setImmediate(resolve));
      if(q.revision!==doc.revision)return null;
      doc={...doc,...structuredClone(u.$set),revision:doc.revision+1};
      return structuredClone(doc);
    }
  };
  const farms=[
    {id:'farm-1',world:'FARM1',door:'ID',item_id:8622,enabled:true},
    {id:'farm-2',world:'FARM2',door:'ID',item_id:8622,enabled:true}
  ];
  const store=new FarmClaimStore({
    db:{collection:()=>collection},
    prefix:'test_',
    configuration:async()=>({generation:'G'})
  },{clock:()=>1000});
  store.context=async raw=>({
    bot:{_id:raw.bot_index,session:'S'+raw.bot_index},
    cfg:{generation:'G',value:{settings:{work:{max_bots_per_farm:max,lease_ms:120000}}}},
    assigned:{farms,enabled:true,settings:{work:{max_bots_per_farm:max,lease_ms:120000}}},
    settings:workSettings({work:{max_bots_per_farm:max}}),
    id:'G'
  });
  store.control.session=async raw=>({bot:{_id:raw.bot_index,session:'S'+raw.bot_index},cfg:{generation:'G',value:{settings:{work:{max_bots_per_farm:max,lease_ms:120000}}}}});
  return {store,raw:(i,extra={})=>({bot_index:i,request_id:'R'+i,...extra}),doc:()=>doc};
}

test('max bots per farm defaults to unlimited and rejects out of range values',()=>{
  assert.equal(workSettings({}).max_bots_per_farm,0);
  assert.equal(validateConfig(defaults()).settings.work.max_bots_per_farm,0);
  assert.throws(()=>workSettings({work:{max_bots_per_farm:101}}));
});

test('unlimited farm claims do not occupy a farm',async()=>{
  const {store}=simulated(0);
  assert.deepEqual(await store.claim_farm({bot_index:1,request_id:'R1'}),{granted:true,unlimited:true});
});

test('server assigns different farms when the first farm is full',async()=>{
  const {store,raw}=simulated(1);
  const a=await store.claim_farm(raw(1));
  const b=await store.claim_farm(raw(2));
  assert.equal(a.world,'FARM1');
  assert.equal(b.world,'FARM2');
  const again=await store.claim_farm(raw(1,{request_id:'R1'}));
  assert.equal(again.token,a.token);
});

test('concurrent farm claims never exceed the per-farm bot limit',async()=>{
  const {store,raw,doc}=simulated(1);
  const grants=await Promise.all([1,2].map(async i=>{
    for(let n=0;n<8;n++)try{return await store.claim_farm(raw(i))}catch(e){if(e.status!==503||n===7)throw e}
  }));
  assert.deepEqual(grants.map(g=>g.world).sort(),['FARM1','FARM2']);
  assert.equal(doc().claims.length,2);
  const third=await store.claim_farm(raw(3));
  assert.equal(third.granted,false);
  assert.equal(third.reason,'farms_full');
});

test('releasing a farm claim frees the slot for the next bot',async()=>{
  const {store,raw}=simulated(1);
  const a=await store.claim_farm(raw(1));
  await store.claim_farm(raw(2));
  await store.release_farm({bot_index:1,token:a.token});
  const c=await store.claim_farm(raw(3,{after_farm_id:'farm-2'}));
  assert.equal(c.granted,true);
  assert.equal(c.world,'FARM1');
});

test('five bots can share a farm until the published settings limit is full',async()=>{
  const {store,raw}=simulated(5);
  const grants=[];
  for(const i of [1,2,3,4,5])grants.push(await store.claim_farm(raw(i,{farm_id:'farm-1'})));
  assert.deepEqual(grants.map(g=>g.world),['FARM1','FARM1','FARM1','FARM1','FARM1']);
  const sixth=await store.claim_farm(raw(6,{farm_id:'farm-1'}));
  assert.equal(sixth.granted,false);
  const next=await store.claim_farm(raw(6));
  assert.equal(next.granted,true);
  assert.equal(next.world,'FARM2');
});

test('dashboard occupancy omits tokens and labels a waiting farm slot',()=>{
  const snapshot=farmClaimSnapshot({claims:[
    {owner:1,farm_id:'farm-1',world:'FARM1',item_id:8622,token:'secret',session:'S1',lease_until:2000},
    {owner:2,farm_id:'farm-2',world:'FARM2',item_id:8622,token:'other',session:'S2',lease_until:500}
  ]},1000);
  assert.deepEqual(snapshot,[{owner:1,farm_id:'farm-1',world:'FARM1',item_id:8622,lease_until:new Date(2000)}]);
  const occupancy=farmOccupancy({world:'FARM1'},snapshot,1,[{index:1,name:'SIKSZAL'}]);
  assert.equal(occupancy.count,1);
  assert.equal(occupancy.full,true);
  assert.equal(occupancy.owners[0].name,'SIKSZAL');
  assert.equal(phaseLabel('waiting_farm'),'Waiting for a farm slot');
  assert.equal(phaseLabel('waiting_claim'),'Waiting for free plots');
});
