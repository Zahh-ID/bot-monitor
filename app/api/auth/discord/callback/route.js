import{discordConfigured,redirectUri,cookieMap,cookieHeader,clearCookie,requestSecure,signSession,SESSION_COOKIE,STATE_COOKIE}from'../../../../../lib/session.mjs';
import{upsertDiscordUser}from'../../../../../lib/users.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request){
 const secure=requestSecure(request),fail=message=>new Response(null,{status:302,headers:{Location:'/?login_error='+encodeURIComponent(message),'Set-Cookie':clearCookie(STATE_COOKIE,{secure})}});
 if(!discordConfigured())return fail('Discord login is not configured');
 const url=new URL(request.url),code=url.searchParams.get('code'),state=url.searchParams.get('state');
 if(!code||!state||cookieMap(request)[STATE_COOKIE]!==state)return fail('Discord login was cancelled or expired');
 try{
  const body=new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,client_secret:process.env.DISCORD_CLIENT_SECRET,grant_type:'authorization_code',code,redirect_uri:redirectUri(request)});
  const tokenRes=await fetch('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
  const token=await tokenRes.json();
  if(!tokenRes.ok||!token.access_token)return fail('Discord token exchange failed');
  const meRes=await fetch('https://discord.com/api/users/@me',{headers:{Authorization:'Bearer '+token.access_token}});
  const profile=await meRes.json();
  if(!meRes.ok||!profile.id)return fail('Discord profile lookup failed');
  await upsertDiscordUser(profile);
  const session=signSession(String(profile.id));
  if(!session)return fail('Session secret is not configured');
  const headers=new Headers({Location:'/','Cache-Control':'no-store'});
  headers.append('Set-Cookie',cookieHeader(SESSION_COOKIE,session,{secure}));
  headers.append('Set-Cookie',clearCookie(STATE_COOKIE,{secure}));
  return new Response(null,{status:302,headers});
 }catch{
  return fail('Discord login failed');
 }
}
