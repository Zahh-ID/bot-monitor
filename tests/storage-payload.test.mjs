import test from 'node:test';
import assert from 'node:assert/strict';
import {Store,validateReport} from '../lib/store.mjs';

test('existing ingest accepts storage alone and writes no bot or history',async()=>{
 const writes=[];
 const store=new Store({collection:name=>({updateOne:async(...args)=>{writes.push({name,args});return{modifiedCount:1};}})});
 const payload={storage:{world:'444YU',items:{'3':100,'15':200},stacks:2}};
 const now=1800000000000;
 assert.equal(validateReport(payload,now).storage.observed_at,now/1000);
 assert.deepEqual(await store.ingest([payload],now),{accepted:1,ignored:0});
 assert.equal(writes.length,1);
 assert.equal(writes[0].name,'farm_monitor_observations');
 assert.equal(validateReport({storage:{world:'444YU',items:{},stacks:0}},now).storage.stacks,0);
 assert.throws(()=>validateReport({...payload,name:'bot'},now));
 assert.throws(()=>validateReport({storage:{...payload.storage,items:{'3':-1}}},now));
});
