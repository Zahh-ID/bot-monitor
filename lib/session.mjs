import{createHmac,timingSafeEqual,randomBytes}from'node:crypto';

export const SESSION_COOKIE='rr_session';
export const STATE_COOKIE='rr_oauth_state';
const MAX_AGE_MS=30*24*60*60*1000;

function secret(){
 const value=process.env.SESSION_SECRET||process.env.MONITOR_TOKEN;
 if(!value||value==='replace-with-a-long-random-secret')return null;
 return value;
}

function hmac(value){
 const key=secret();
 if(!key)return null;
 return createHmac('sha256',key).update(value).digest('hex');
}

function safeEqual(a,b){
 const left=Buffer.from(String(a)),right=Buffer.from(String(b));
 if(left.length!==right.length)return false;
 return timingSafeEqual(left,right);
}

export function cookieMap(request){
 const out={};
 for(const part of (request.headers.get('cookie')||'').split(';')){
  const i=part.indexOf('=');
  if(i>0)out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());
 }
 return out;
}

export function signSession(discordId,now=Date.now()){
 const exp=now+MAX_AGE_MS,payload=`${discordId}.${exp}`,sig=hmac(payload);
 if(!sig)return null;
 return `${payload}.${sig}`;
}

export function readSession(request,now=Date.now()){
 const raw=cookieMap(request)[SESSION_COOKIE];
 if(!raw)return null;
 const parts=raw.split('.');
 if(parts.length!==3)return null;
 const[discordId,exp,sig]=parts;
 if(!/^\d{5,32}$/.test(discordId)||!/^\d+$/.test(exp)||Number(exp)<now)return null;
 const expected=hmac(`${discordId}.${exp}`);
 if(!expected||!safeEqual(sig,expected))return null;
 return{discordId,exp:Number(exp)};
}

export function cookieHeader(name,value,{maxAge=Math.floor(MAX_AGE_MS/1000),secure=false}={}){
 return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`;
}

export function clearCookie(name,{secure=false}={}){
 return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure?'; Secure':''}`;
}

export function requestSecure(request){
 const url=new URL(request.url);
 return url.protocol==='https:'||request.headers.get('x-forwarded-proto')==='https';
}

export function newOauthState(){return randomBytes(16).toString('hex');}

export function discordConfigured(){
 return Boolean(process.env.DISCORD_CLIENT_ID&&process.env.DISCORD_CLIENT_SECRET&&secret());
}

function requestOrigin(request){
 const url=new URL(request.url);
 const host=(request.headers.get('x-forwarded-host')||request.headers.get('host')||url.host).split(',')[0].trim();
 const proto=(request.headers.get('x-forwarded-proto')||url.protocol.replace(':','')).split(',')[0].trim()||'http';
 return `${proto}://${host}`.replace('://0.0.0.0','://localhost').replace('://[::]','://localhost').replace('://::','://localhost');
}

export function redirectUri(request){
 if(process.env.DISCORD_REDIRECT_URI)return process.env.DISCORD_REDIRECT_URI;
 const origin=process.env.ROTATION_PUBLIC_URL||requestOrigin(request);
 return origin.replace(/\/$/,'')+'/api/auth/discord/callback';
}
