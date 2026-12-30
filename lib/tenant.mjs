import{readSession}from'./session.mjs';
import{userById,userByWorkerToken}from'./users.mjs';
import{getControlStore}from'./control-store.mjs';
import{getFarmClaimStore}from'./farm-claims.mjs';
import{getTileReservationStore}from'./tile-reservations.mjs';

function bearer(request){
 const header=request.headers.get('authorization')||'';
 return header.startsWith('Bearer ')?header.slice(7):'';
}

export async function dashboardTenant(request){
 const session=readSession(request);
 if(session){
  const user=await userById(session.discordId);
  if(!user)return{denied:Response.json({error:'Discord session expired'},{status:401})};
  return{user,prefix:user.prefix,empty:user.empty};
 }
 return{denied:Response.json({error:'Login with Discord'},{status:401})};
}

export async function workerTenant(request){
 const token=bearer(request);
 if(!token)return{denied:Response.json({error:'Bot access token required'},{status:401})};
 if(process.env.ROTATION_BOT_TOKEN&&(process.env.ROTATION_BOT_TOKEN.length<24||process.env.ROTATION_BOT_TOKEN.startsWith('replace-'))){
  return{denied:Response.json({error:'Set ROTATION_BOT_TOKEN on the server'},{status:503})};
 }
 const user=await userByWorkerToken(token);
 if(!user)return{denied:Response.json({error:'Bot access token required'},{status:401})};
 return{user,prefix:user.prefix,empty:user.empty,token};
}

export async function tenantStores(tenant){
 const control=await getControlStore(tenant.prefix,{empty:tenant.empty});
 return{control};
}

export async function tenantWorkerServices(tenant,action){
 const control=await getControlStore(tenant.prefix,{empty:tenant.empty});
 if(action==='register'||action==='sync')return{control};
 const farms=await getFarmClaimStore(control);
 if(['claim_farm','renew_farm','release_farm'].includes(action))return{control,farms};
 return{control,farms,reservations:await getTileReservationStore(control,farms)};
}
