import{test}from'node:test';
import assert from'node:assert/strict';
import{signSession,readSession,SESSION_COOKIE,redirectUri}from'../lib/session.mjs';
import{tenantPrefix,hashToken}from'../lib/users.mjs';
import{reject}from'../lib/auth.mjs';

test('Discord session cookie round-trips and rejects tampering',()=>{
 const previous=process.env.MONITOR_TOKEN;
 process.env.MONITOR_TOKEN='test-only-secret';
 try{
  const cookie=signSession('123456789012345678');
  const ok=readSession(new Request('http://localhost',{headers:{cookie:SESSION_COOKIE+'='+cookie}}));
  assert.equal(ok.discordId,'123456789012345678');
  assert.equal(readSession(new Request('http://localhost',{headers:{cookie:SESSION_COOKIE+'='+cookie.slice(0,-2)+'aa'}})),null);
 }finally{if(previous)process.env.MONITOR_TOKEN=previous;else delete process.env.MONITOR_TOKEN;}
});

test('owner keeps the original workspace prefix and other Discord users get their own',()=>{
 assert.equal(tenantPrefix('111','111'),'root_rotation_');
 assert.equal(tenantPrefix('222','111'),'root_rotation_u222_');
 assert.notEqual(hashToken('a'),hashToken('b'));
});

test('Discord callback uses the browser host and rewrites the 0.0.0.0 bind address',()=>{
 const previousRedirect=process.env.DISCORD_REDIRECT_URI,previousPublic=process.env.ROTATION_PUBLIC_URL;
 delete process.env.DISCORD_REDIRECT_URI;delete process.env.ROTATION_PUBLIC_URL;
 try{
  assert.equal(redirectUri(new Request('http://0.0.0.0:3200/api/auth/discord',{headers:{host:'localhost:3200'}})),'http://localhost:3200/api/auth/discord/callback');
  assert.equal(redirectUri(new Request('http://0.0.0.0:3200/api/auth/discord')),'http://localhost:3200/api/auth/discord/callback');
 }finally{
  if(previousRedirect)process.env.DISCORD_REDIRECT_URI=previousRedirect;else delete process.env.DISCORD_REDIRECT_URI;
  if(previousPublic)process.env.ROTATION_PUBLIC_URL=previousPublic;else delete process.env.ROTATION_PUBLIC_URL;
 }
});

test('dashboard reject accepts a Discord session cookie',()=>{
 const previous=process.env.MONITOR_TOKEN;
 process.env.MONITOR_TOKEN='test-only-secret';
 try{
  const cookie=signSession('123456789012345678');
  assert.equal(reject(new Request('http://localhost',{headers:{cookie:SESSION_COOKIE+'='+cookie}})),undefined);
  assert.equal(reject(new Request('http://localhost')).status,401);
 }finally{if(previous)process.env.MONITOR_TOKEN=previous;else delete process.env.MONITOR_TOKEN;}
});
