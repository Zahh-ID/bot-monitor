import Redis from 'ioredis';

const TTL_SEC=60;
const memory=new Map();
let client=null;
let redisSkipUntil=0;
let connecting=null;

export function dashboardCacheKey(prefix='root_rotation_'){
 return `dashboard:${prefix}`;
}

function redisUrl(){
 return process.env.REDIS_URL||'';
}

function redisReachableHere(url){
 if(!url)return false;
 if(process.env.RENDER)return true;
 try{
  const host=new URL(url).hostname;
  if(/^red-[a-z0-9]+$/i.test(host))return false;
 }catch{
  return false;
 }
 return true;
}

function redis(){
 const url=redisUrl();
 if(!redisReachableHere(url))return null;
 if(redisSkipUntil&&Date.now()<redisSkipUntil)return null;
 if(!client){
  client=new Redis(url,{
   maxRetriesPerRequest:1,
   enableReadyCheck:true,
   connectTimeout:process.env.RENDER?800:5000,
   lazyConnect:true,
   retryStrategy:()=>null
  });
  client.on('error',()=>{});
 }
 return client;
}

async function ensureRedis(r){
 if(r.status==='ready')return;
 if(!connecting){
  connecting=(async()=>{
   if(r.status==='wait'||r.status==='end'||r.status==='close')await r.connect();
   else if(r.status!=='ready')await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{cleanup();reject(Error('Redis connect timeout'));},process.env.RENDER?800:5000);
    const onReady=()=>{cleanup();resolve();};
    const onEnd=()=>{cleanup();reject(Error('Redis connection closed'));};
    const cleanup=()=>{clearTimeout(timer);r.off('ready',onReady);r.off('end',onEnd);};
    r.once('ready',onReady);
    r.once('end',onEnd);
   });
  })().finally(()=>{connecting=null;});
 }
 await connecting;
}

async function withRedis(fn){
 const r=redis();
 if(!r)return null;
 try{
  await ensureRedis(r);
  return await fn(r);
 }catch{
  redisSkipUntil=Date.now()+15000;
  return null;
 }
}

export async function readDashboardCache(prefix){
 const key=dashboardCacheKey(prefix),hit=memory.get(key);
 if(hit&&Date.now()-hit.at<TTL_SEC*1000)return structuredClone(hit.value);
 const raw=await withRedis(r=>r.get(key));
 if(!raw)return hit?structuredClone(hit.value):null;
 try{
  const value=JSON.parse(raw);
  memory.set(key,{at:Date.now(),value});
  return structuredClone(value);
 }catch{
  return null;
 }
}

export async function writeDashboardCache(prefix,value){
 const key=dashboardCacheKey(prefix),copy=structuredClone(value);
 memory.set(key,{at:Date.now(),value:copy});
 await withRedis(r=>r.set(key,JSON.stringify(copy),'EX',TTL_SEC));
}

export async function clearDashboardCache(prefix){
 const key=dashboardCacheKey(prefix);
 memory.delete(key);
 await withRedis(r=>r.del(key));
}
