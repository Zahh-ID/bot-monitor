import{dashboardTenant}from'../../../../lib/tenant.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request){
 const tenant=await dashboardTenant(request);
 if(tenant.denied)return tenant.denied;
 const user=tenant.user;
 return Response.json({user:{id:user.discordId,username:user.global_name||user.username,owner:!!user.owner},server_time:Date.now()},{headers:{'Cache-Control':'no-store'}});
}
