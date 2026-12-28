export const WORK_DEFAULTS=Object.freeze({max_tiles:200,pnb_blocks:180,lease_ms:120000,renew_ms:30000,settle_ms:3000,max_bots_per_farm:0});
function invalid(message){throw Object.assign(new Error(message),{status:400});}
function integer(v,min,max,name){if(!Number.isSafeInteger(v)||v<min||v>max)invalid('Invalid '+name);return v;}
export function workSettings(settings){
  const r=settings.work??{};
  if(!r||typeof r!=='object'||Array.isArray(r))invalid('Invalid work settings');
  const s={max_tiles:r.max_tiles??200,pnb_blocks:r.pnb_blocks??180,lease_ms:r.lease_ms??120000,renew_ms:r.renew_ms??30000,settle_ms:r.settle_ms??3000,max_bots_per_farm:r.max_bots_per_farm??0};
  integer(s.max_tiles,1,200,'reservation size');integer(s.pnb_blocks,1,199,'PNB threshold');
  integer(s.lease_ms,10000,120000,'work lease');integer(s.renew_ms,1000,30000,'work renewal');integer(s.settle_ms,1000,30000,'work settling');
  integer(s.max_bots_per_farm,0,100,'max bots per farm');
  if(s.renew_ms>=s.lease_ms/2)invalid('Work renewal must precede half the lease');
  return s;
}
