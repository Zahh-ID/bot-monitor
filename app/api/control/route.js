import{body,json,error}from'../../../lib/http.mjs';
import{dashboardTenant,tenantStores}from'../../../lib/tenant.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
async function storeFor(req){const tenant=await dashboardTenant(req);if(tenant.denied)return tenant;return tenantStores(tenant);}
export async function GET(req){const ready=await storeFor(req);if(ready.denied)return ready.denied;try{return json(await ready.control.state())}catch(e){return error(e)}}
export async function POST(req){const ready=await storeFor(req);if(ready.denied)return ready.denied;try{const r=await body(req),s=ready.control;if(r.action==='load_revision')return json(await s.revision(r.revision));if(r.action==='save_config'){const d=await s.saveConfig(r.config,r.revision,r.generation);return json({revision:d.revision})}if(r.action==='command')return json(await s.command({...r,action:r.command}));return json({error:'Unknown action'},400)}catch(e){return error(e)}}
