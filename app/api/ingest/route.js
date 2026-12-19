export const dynamic='force-dynamic';
export function GET(){return Response.json({error:'Legacy monitor retired. Use /api/control and the managed root-rotation runner.'},{status:410})}
export const POST=GET;
