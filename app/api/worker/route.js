import{getControlStore}from'../../../lib/control-store.mjs';
import{getTileReservationStore}from'../../../lib/tile-reservations.mjs';
import{createWorkerHandler}from'../../../lib/worker-handler.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export const POST=createWorkerHandler(async()=>{const control=await getControlStore();return{control,reservations:await getTileReservationStore(control)}});
