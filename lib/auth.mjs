import{readSession}from'./session.mjs';
export function authorized(request){return Boolean(readSession(request));}
export function reject(request){if(readSession(request))return;return Response.json({error:'Login with Discord'},{status:401});}
