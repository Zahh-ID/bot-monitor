import{test}from'node:test';
import assert from'node:assert/strict';
import{ControlStore}from'../lib/control-store.mjs';
import{defaults}from'../lib/config.mjs';
import{ALL_BOT_ACTIONS,DASHBOARD_LOG_LIMIT}from'../lib/dashboard-options.mjs';

test('dashboard exposes all four supported bulk actions',()=>{
 assert.deepEqual(ALL_BOT_ACTIONS.map(a=>a.action),['start','pause','resume','stop']);
 assert.ok(ALL_BOT_ACTIONS.every(a=>a.label.endsWith(' all')));
});

test('dashboard returns five newest logs without truncating worker command delivery',async()=>{
 const cfg={_id:'main',generation:'test-generation',revision:1,value:defaults()};
 const bot={_id:7,desired_mode:'running',last_seen:new Date()};
 const commands=Array.from({length:30},(_,i)=>({_id:'command-'+(i+1),generation:cfg.generation,seq:i+1,bot_index:7,status:'requested',action:'start'}));
 const events=Array.from({length:30},(_,i)=>({_id:'event-'+(i+1),at:new Date(i*1000),type:'command_requested'}));
 const data={config:[cfg],bots:[bot],commands,events,claims:[],storage:[],tile_ledgers:[],farm_claims:[],farm_scans:[]};
 const matches=(doc,query)=>Object.entries(query).every(([k,v])=>v&&typeof v==='object'&&'$in'in v?v.$in.includes(doc[k]):doc[k]===v);
 const db={collection(name){const rows=data[name.replace('test_','')];assert.ok(rows);return{
  async findOne(query){return rows.find(d=>matches(d,query));},
  find(query){let selected=rows.filter(d=>matches(d,query));return{
   sort(order){selected.sort((a,b)=>{for(const[k,direction]of Object.entries(order)){if(a[k]<b[k])return-direction;if(a[k]>b[k])return direction;}return 0;});return this;},
   limit(n){selected=selected.slice(0,n);return this;},
   async toArray(){return structuredClone(selected);},
  };},
 };}};
 const store=new ControlStore(db,'test_');
 const state=await store.state();
 assert.equal(DASHBOARD_LOG_LIMIT,5);
 assert.deepEqual(state.commands.map(c=>c.seq),[30,29,28,27,26]);
 assert.deepEqual(state.events.map(e=>e._id),['event-30','event-29','event-28','event-27','event-26']);
 const worker=await store.workerState(bot,cfg);
 assert.equal(worker.commands.length,20);
 assert.deepEqual(worker.commands.map(c=>c.seq),Array.from({length:20},(_,i)=>i+1));
 assert.equal(commands.length,30);assert.equal(events.length,30);
});
