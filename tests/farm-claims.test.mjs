import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FarmClaimStore,farmClaimSnapshot,farmReadyEstimate,recordFarmScan} from '../lib/farm-claims.mjs';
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

test('ready estimate uses the latest scan and ages remaining grow time',()=>{
  assert.equal(farmReadyEstimate(null,1000).eligible,true);
  assert.equal(farmReadyEstimate({trees:100,ready:9,growing:91,observed_at:new Date(0),remaining_min_s:10,remaining_max_s:20},1000).eligible,false);
  assert.equal(farmReadyEstimate({trees:100,ready:10,growing:90,observed_at:new Date(0)},1000).eligible,true);
  const aged=farmReadyEstimate({trees:100,ready:0,growing:100,observed_at:new Date(0),remaining_min_s:10,remaining_max_s:20},15000);
  assert.equal(aged.eligible,true);
  assert.equal(aged.pct,0.5);
});

test('server prioritizes farms still waiting for a full scan',async()=>{
  const {store,raw}=simulated(1);
  store.reports=new Map([
    ['FARM2:8622',{trees:100,ready:40,growing:60,observed_at:new Date(1000)}]
  ]);
  const a=await store.claim_farm(raw(1));
  assert.equal(a.world,'FARM1');
});

test('every claim prefers ready garland, then corpse, before other crops',async()=>{
  const {store,raw}=simulated(1);
  store.context=async req=>({
    bot:{_id:req.bot_index,session:'S'+req.bot_index,level:13},
    cfg:{generation:'G',value:{settings:{work:{max_bots_per_farm:1,lease_ms:120000}}}},
    assigned:{
      farms:[
        {id:'monk',world:'MONK1',door:'ID',item_id:8700,enabled:true},
        {id:'corpse',world:'COR1',door:'ID',item_id:8706,enabled:true},
        {id:'garland',world:'GAR1',door:'ID',item_id:8634,enabled:true}
      ],
      enabled:true,
      settings:{work:{max_bots_per_farm:1,lease_ms:120000}}
    },
    settings:workSettings({work:{max_bots_per_farm:1}}),
    id:'G'
  });
  store.reports=new Map([
    ['MONK1:8700',{trees:100,ready:40,growing:60,observed_at:new Date(1000)}],
    ['COR1:8706',{trees:100,ready:20,growing:80,observed_at:new Date(1000)}],
    ['GAR1:8634',{trees:100,ready:30,growing:70,observed_at:new Date(1000)}]
  ]);
  const first=await store.claim_farm(raw(1,{after_farm_id:'monk'}));
  assert.equal(first.world,'GAR1');
  const second=await store.claim_farm(raw(2,{after_farm_id:'garland'}));
  assert.equal(second.world,'COR1');
});

test('other crops are used only when corpse and garland are not ready',async()=>{
  const {store,raw}=simulated(1);
  store.context=async req=>({
    bot:{_id:req.bot_index,session:'S'+req.bot_index,level:13},
    cfg:{generation:'G',value:{settings:{work:{max_bots_per_farm:1,lease_ms:120000}}}},
    assigned:{
      farms:[
        {id:'corpse',world:'COR1',door:'ID',item_id:8706,enabled:true},
        {id:'garland',world:'GAR1',door:'ID',item_id:8634,enabled:true},
        {id:'monk',world:'MONK1',door:'ID',item_id:8700,enabled:true}
      ],
      enabled:true,
      settings:{work:{max_bots_per_farm:1,lease_ms:120000}}
    },
    settings:workSettings({work:{max_bots_per_farm:1}}),
    id:'G'
  });
  store.reports=new Map([
    ['COR1:8706',{trees:100,ready:2,growing:98,observed_at:new Date(1000),remaining_min_s:40,remaining_max_s:80}],
    ['GAR1:8634',{trees:100,ready:1,growing:99,observed_at:new Date(1000),remaining_min_s:40,remaining_max_s:80}],
    ['MONK1:8700',{trees:100,ready:40,growing:60,observed_at:new Date(1000)}]
  ]);
  const granted=await store.claim_farm(raw(1,{after_farm_id:'monk'}));
  assert.equal(granted.world,'MONK1');
});

test('level routing prefers the first farm group before lattice fallback',async()=>{
  const {store,raw}=simulated(1);
  store.context=async req=>({
    bot:{_id:req.bot_index,session:'S'+req.bot_index,level:6},
    cfg:{generation:'G',value:{settings:{work:{max_bots_per_farm:1,lease_ms:120000}}}},
    assigned:{
      farms:[
        {id:'doll',world:'DOLL1',door:'ID',item_id:8694,enabled:true},
        {id:'lattice',world:'LAT1',door:'ID',item_id:8622,enabled:true}
      ],
      farmGroups:[
        [{id:'doll',world:'DOLL1',door:'ID',item_id:8694,enabled:true}],
        [{id:'lattice',world:'LAT1',door:'ID',item_id:8622,enabled:true}]
      ],
      enabled:true,
      settings:{work:{max_bots_per_farm:1,lease_ms:120000}}
    },
    settings:workSettings({work:{max_bots_per_farm:1}}),
    id:'G'
  });
  store.reports=new Map([
    ['DOLL1:8694',{trees:100,ready:20,growing:80,observed_at:new Date(1000)}],
    ['LAT1:8622',{trees:100,ready:40,growing:60,observed_at:new Date(1000)}]
  ]);
  const granted=await store.claim_farm(raw(1));
  assert.equal(granted.world,'DOLL1');
});

test('server assigns a farm that is at least 10 percent ready',async()=>{
  const {store,raw}=simulated(1);
  store.reports=new Map([
    ['FARM1:8622',{trees:100,ready:4,growing:96,observed_at:new Date(1000)}],
    ['FARM2:8622',{trees:100,ready:12,growing:88,observed_at:new Date(1000)}]
  ]);
  const a=await store.claim_farm(raw(1));
  assert.equal(a.world,'FARM2');
});

test('server waits when every scanned farm is under 10 percent ready',async()=>{
  const {store,raw}=simulated(1);
  store.reports=new Map([
    ['FARM1:8622',{trees:100,ready:2,growing:98,observed_at:new Date(1000),remaining_min_s:30,remaining_max_s:60}],
    ['FARM2:8622',{trees:100,ready:0,growing:100,observed_at:new Date(1000),remaining_min_s:40,remaining_max_s:80}]
  ]);
  const denied=await store.claim_farm(raw(1));
  assert.equal(denied.granted,false);
  assert.equal(denied.reason,'farms_not_ready');
});

test('many simultaneous farm claims keep retrying the ledger instead of giving up',async()=>{
  const {store,raw,doc}=simulated(5);
  store.context=async req=>({
    bot:{_id:req.bot_index,session:'S'+req.bot_index},
    cfg:{generation:'G',value:{settings:{work:{max_bots_per_farm:5,lease_ms:120000}}}},
    assigned:{farms:[
      {id:'farm-1',world:'FARM1',door:'ID',item_id:8622,enabled:true},
      {id:'farm-2',world:'FARM2',door:'ID',item_id:8622,enabled:true},
      {id:'farm-3',world:'FARM3',door:'ID',item_id:8622,enabled:true},
      {id:'farm-4',world:'FARM4',door:'ID',item_id:8622,enabled:true}
    ],enabled:true,settings:{work:{max_bots_per_farm:5,lease_ms:120000}}},
    settings:workSettings({work:{max_bots_per_farm:5}}),
    id:'G'
  });
  const grants=await Promise.all(Array.from({length:12},(_,i)=>store.claim_farm(raw(i+1))));
  assert.equal(grants.filter(g=>g.granted).length,12);
  assert.equal(doc().claims.length,12);
});

test('farm claims read compact scan docs instead of every bot observation',async()=>{
  let botReads=0;
  const scans=[
    {_id:'FARM1:8622',world:'FARM1',item_id:8622,trees:100,ready:4,growing:96,observed_at:new Date(1000)},
    {_id:'FARM2:8622',world:'FARM2',item_id:8622,trees:100,ready:20,growing:80,observed_at:new Date(1000)}
  ];
  const {store,raw}=simulated(1);
  store.scans={find:()=>({toArray:async()=>scans})};
  store.control.bots={find:()=>{botReads++;return{toArray:async()=>[]}}};
  const granted=await store.claim_farm(raw(1));
  assert.equal(granted.granted,true);
  assert.equal(granted.world,'FARM2');
  assert.equal(botReads,0);
});

test('newer farm scans replace older compact scan docs',async()=>{
  const docs=new Map();
  const db={collection:()=>({
    async updateOne(q,u){
      const prev=docs.get(q._id);
      if(prev&&+new Date(prev.observed_at)>+new Date(u.$set.observed_at)){const err=new Error('dup');err.code=11000;throw err;}
      docs.set(q._id,u.$set);
    }
  })};
  await recordFarmScan(db,'test_',{world:'FARM1',item_id:8622,trees:10,ready:1,growing:9,observed_at:new Date(1000)});
  await recordFarmScan(db,'test_',{world:'FARM1',item_id:8622,trees:10,ready:4,growing:6,observed_at:new Date(2000)});
  await recordFarmScan(db,'test_',{world:'FARM1',item_id:8622,trees:10,ready:0,growing:10,observed_at:new Date(1500)});
  assert.equal(docs.get('FARM1:8622').ready,4);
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
