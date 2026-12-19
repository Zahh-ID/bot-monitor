import{admin,body,json,error}from'../../../lib/http.mjs';import{getControlStore}from'../../../lib/control-store.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(req){const denied=admin(req);if(denied)return denied;try{return json(await(await getControlStore()).state())}catch(e){return error(e)}}
export async function POST(req){const denied=admin(req);if(denied)return denied;try{const r=await body(req),s=await getControlStore();if(r.action==='save_config'){const d=await s.saveConfig(r.config,r.revision);return json({revision:d.revision})}if(r.action==='command')return json(await s.command({...r,action:r.command}));return json({error:'Unknown action'},400)}catch(e){return error(e)}}
