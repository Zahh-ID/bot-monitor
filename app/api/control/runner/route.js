import{json}from'../../../../lib/http.mjs';
import{runnerSource}from'../../../../lib/runner.mjs';
import{dashboardTenant}from'../../../../lib/tenant.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request){
 const tenant=await dashboardTenant(request);if(tenant.denied)return tenant.denied;
 const token=tenant.user.worker_token||(!tenant.empty&&process.env.ROTATION_BOT_TOKEN);
 if(!token)return json({error:'Configure a bot credential for this Discord user first'},503);
 try{const url=process.env.ROTATION_PUBLIC_URL||new URL(request.url).origin;return new Response(await runnerSource(url,token),{headers:{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="ROOT_ROTATION_MANAGED.lua"','Cache-Control':'no-store'}})}catch{return json({error:'Runner assets unavailable'},503)}
}
