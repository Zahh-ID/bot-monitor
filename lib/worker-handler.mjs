import {workerTenant,tenantWorkerServices} from './tenant.mjs';
import {body,json,error} from './http.mjs';

export function createWorkerHandler(getServices){
  return async function POST(request){
    try{
      const raw=await body(request);
      if(raw.protocol!=='bountiful-root-rotation/v2')return json({error:'Download the current v2 reservation runner and stop older scripts before restarting.'},400);
      if(!['register','sync','reserve_work','renew_work','release_work','claim_farm','renew_farm','release_farm'].includes(raw.action))return json({error:'Unknown worker action'},400);
      const {control,reservations,farms}=await getServices(raw.action,request);
      if(['register','sync'].includes(raw.action))return json(await control[raw.action](raw));
      if(['claim_farm','renew_farm','release_farm'].includes(raw.action))return json(await farms[raw.action](raw));
      return json(await reservations[raw.action](raw));
    }catch(e){return error(e);}
  };
}

export async function defaultWorkerServices(action,request){
  const tenant=await workerTenant(request);
  if(tenant.denied){const err=new Error((await tenant.denied.clone().json()).error||'Bot access token required');err.status=tenant.denied.status;throw err;}
  return tenantWorkerServices(tenant,action);
}
