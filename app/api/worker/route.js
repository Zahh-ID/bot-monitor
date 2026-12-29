import{getControlStore}from'../../../lib/control-store.mjs';
import{getTileReservationStore}from'../../../lib/tile-reservations.mjs';
import{getFarmClaimStore}from'../../../lib/farm-claims.mjs';
import{createWorkerHandler}from'../../../lib/worker-handler.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export const POST=createWorkerHandler(async action=>{const control=await getControlStore();if(action==='register'||action==='sync')return{control};const farms=await getFarmClaimStore(control);if(['claim_farm','renew_farm','release_farm'].includes(action))return{control,farms};return{control,farms,reservations:await getTileReservationStore(control,farms)}});
