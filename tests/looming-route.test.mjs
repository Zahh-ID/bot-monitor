import{test}from'node:test';
import assert from'node:assert/strict';
import{readFile}from'node:fs/promises';
import{LOOMING_ROUTE,ROUTE_MAP,COMBINE_PATH,FERTILIZER,routeAncestors,combineInputs}from'../lib/looming-route.mjs';

test('Looming route includes both branches and all six verified combines',()=>{
 const recipes=Object.fromEntries(COMBINE_PATH.map(n=>[n.key,combineInputs(n.key).map(i=>i.id)]));
 assert.deepEqual(recipes,{
  monkshood:[8764,8748,228],hydrangea:[8740,8764,228],platform:[8756,8740,228],
  corpse:[8764,8766,228],garland:[8758,8742,228],looming:[8768,8744,228],
 });
 assert.equal(ROUTE_MAP.looming.seed,8713);
 assert.equal(ROUTE_MAP.looming.cutting,null,'route must end at the final combined seed');
 assert.equal(routeAncestors('looming').size,10);
 assert.deepEqual([...routeAncestors('corpse')].sort(),['corpse','dolls','jungle','monkshood']);
});

test('each intermediate is combined as a seed then farmed into its distinct cutting',()=>{
 const seen=new Set();
 for(const n of LOOMING_ROUTE){
  for(const parent of n.parents){assert.ok(seen.has(parent),'dependency must be produced before '+n.key);assert.ok(ROUTE_MAP[parent].cutting);}
  assert.notEqual(n.cutting,n.seed);assert.ok(n.source.startsWith('https://growtopiawiki.com/w/'));
  seen.add(n.key);
 }
 assert.equal(FERTILIZER.id,228);
 assert.deepEqual(combineInputs('lattice'),[]);
 assert.throws(()=>routeAncestors('missing'));
});

test('every displayed crop, seed, cutting and mature-root sprite is bundled as PNG',async()=>{
 const ids=new Set([228,8772]);
 for(const n of LOOMING_ROUTE){ids.add(n.block);ids.add(n.seed);if(n.cutting){ids.add(n.cutting);ids.add(n.block+4);}}
 for(const id of ids){
  const b=await readFile(new URL('../public/sprites/'+id+'.png',import.meta.url));
  assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a','invalid sprite '+id);
  assert.ok(b.readUInt32BE(16)>0&&b.readUInt32BE(20)>0);
 }
});
