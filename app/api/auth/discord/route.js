import{discordConfigured,redirectUri,newOauthState,cookieHeader,requestSecure,STATE_COOKIE}from'../../../../lib/session.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request){
 if(!discordConfigured())return new Response(null,{status:302,headers:{Location:'/?login_error='+encodeURIComponent('Discord login is not configured on the server'),'Cache-Control':'no-store'}});
 const state=newOauthState(),secure=requestSecure(request);
 const url=new URL('https://discord.com/api/oauth2/authorize');
 url.searchParams.set('client_id',process.env.DISCORD_CLIENT_ID);
 url.searchParams.set('redirect_uri',redirectUri(request));
 url.searchParams.set('response_type','code');
 url.searchParams.set('scope','identify');
 url.searchParams.set('state',state);
 return new Response(null,{status:302,headers:{Location:url.toString(),'Set-Cookie':cookieHeader(STATE_COOKIE,state,{maxAge:600,secure}),'Cache-Control':'no-store'}});
}
