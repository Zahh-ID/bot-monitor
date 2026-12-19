import {worker,body,json,error} from './http.mjs';

export function createWorkerHandler(getServices){
  return async function POST(request){
    const denied=worker(request);if(denied)return denied;
    try{
      const raw=await body(request);
      if(raw.protocol!=='bountiful-root-rotation/v2')return json({error:'Download the current v2 reservation runner and stop older scripts before restarting.'},400);
      if(!['register','sync','reserve_work','renew_work','release_work'].includes(raw.action))return json({error:'Unknown worker action'},400);
      const {control,reservations}=await getServices();
      return json(await(['register','sync'].includes(raw.action)?control[raw.action](raw):reservations[raw.action](raw)));
    }catch(e){return error(e);}
  };
}
