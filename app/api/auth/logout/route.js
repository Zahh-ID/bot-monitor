import{clearCookie,requestSecure,SESSION_COOKIE}from'../../../../lib/session.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function POST(request){
 return Response.json({ok:true},{headers:{'Set-Cookie':clearCookie(SESSION_COOKIE,{secure:requestSecure(request)}),'Cache-Control':'no-store'}});
}
