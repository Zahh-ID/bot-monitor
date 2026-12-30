import{createWorkerHandler,defaultWorkerServices}from'../../../lib/worker-handler.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export const POST=createWorkerHandler(defaultWorkerServices);
