import{test}from'node:test';
import assert from'node:assert/strict';
import{defaults,validateConfig}from'../lib/config.mjs';
import{STORE_PACKS,applyStorePack,normalizePurchases,storePack}from'../lib/store-packs.mjs';
import{readFile}from'node:fs/promises';

test('store pack catalog keeps the pasted name, key, price and contents',()=>{
 assert.equal(STORE_PACKS.length,149);
 assert.deepEqual(storePack('grow_spray'),{key:'grow_spray',name:'5-pack of Grow Spray Fertilizer',price:200,items:[228]});
 assert.equal(storePack('clothes').price,50);
 assert.ok(storePack('clothes').items.includes(370));
 assert.equal(storePack('world_lock_10_pack').price,20000);
 assert.equal(storePack('missing_pack'),null);
});
test('purchase settings accept any catalog pack and fill price and contents from the key',()=>{
 const clothes=validateConfig((()=>{const c=defaults();c.settings.purchases=applyStorePack(c.settings.purchases,'clothes');return c})());
 assert.equal(clothes.settings.purchases.key,'clothes');
 assert.equal(clothes.settings.purchases.price,50);
 assert.equal(clothes.settings.purchases.item_id,370);
 assert.ok(clothes.settings.purchases.items.includes(370));
 assert.equal(clothes.settings.purchases.start_gems,2000);
 const stale=defaults();stale.settings.purchases={...stale.settings.purchases,key:'world_lock',price:200,item_id:228,items:[228],start_gems:2000,stop_gems:2000};
 const locked=validateConfig(stale);
 assert.equal(locked.settings.purchases.price,2000);
 assert.deepEqual(locked.settings.purchases.items,[242]);
 const same=defaults();same.settings.shop_storage.world=same.settings.pack_storage.world;
 assert.throws(()=>validateConfig(same),/different world/);
 const missing=defaults();missing.settings.purchases=applyStorePack(missing.settings.purchases,'clothes');delete missing.settings.shop_storage;
 assert.throws(()=>validateConfig(missing),/shop-storage/);
});
test('unknown store packs and gem amounts below the pack price are rejected',()=>{
 const unknown=defaults();unknown.settings.purchases.key='not_a_pack';
 assert.throws(()=>validateConfig(unknown),/Unknown store pack/);
 const cheap=defaults();cheap.settings.purchases=applyStorePack(cheap.settings.purchases,'world_lock');cheap.settings.purchases.start_gems=200;
 assert.throws(()=>validateConfig(cheap),/purchase trigger/);
 assert.equal(normalizePurchases({enabled:true,key:'grow_spray',start_gems:2000,stop_gems:200,interval_ms:1000,receipt_timeout_ms:10000}).items[0],228);
});
test('rotation lua buys the configured pack key and drops purchased pack items',async()=>{
 const lua=await readFile(new URL('../lua/LATTICE_ROOT_ROTATION.lua',import.meta.url),'utf8');
 assert.match(lua,/bot:buy\(purchase\.key\)/);
 assert.match(lua,/dropPurchasedPackItems/);
 assert.match(lua,/CONFIG\.shop_storage/);
 assert.match(lua,/customKeep~=nil and activeStorage==CONFIG\.pack_storage/);
 assert.doesNotMatch(lua,/price=200; item=/);
});
