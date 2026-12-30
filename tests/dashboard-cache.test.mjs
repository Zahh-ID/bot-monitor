import{test}from'node:test';
import assert from'node:assert/strict';
import{readDashboardCache,writeDashboardCache,clearDashboardCache}from'../lib/dashboard-cache.mjs';

test('dashboard cache stores and clears state in process memory',async()=>{
 const prefix='cache_test_'+Date.now()+'_';
 await writeDashboardCache(prefix,{revision:7,bots:[{index:1}]});
 assert.equal((await readDashboardCache(prefix)).revision,7);
 await clearDashboardCache(prefix);
 assert.equal(await readDashboardCache(prefix),null);
});

test('dashboard cache survives parallel reads and writes',async()=>{
 const prefix='cache_parallel_'+Date.now()+'_';
 await Promise.all([
  writeDashboardCache(prefix,{revision:8,bots:[{index:2}]}),
  writeDashboardCache(prefix,{revision:8,bots:[{index:2}]}),
  readDashboardCache(prefix),
  readDashboardCache(prefix)
 ]);
 assert.equal((await readDashboardCache(prefix)).revision,8);
 await clearDashboardCache(prefix);
 assert.equal(await readDashboardCache(prefix),null);
});
