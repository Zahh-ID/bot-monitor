-- Tile-reservation controller. Install on the native HTTP controller before rotation.
return function(self)
 local bot=getBot()
 local baseCheckpoint,baseReleaseRoot,baseError=self.checkpoint,self.releaseRoot,self.error
 local function key(x,y)return x..","..y end
 local function subserverHop()
  return bot.status==26 or(BotStatus.changing_subserver~=nil and bot.status==BotStatus.changing_subserver)
 end
 local function farmLinkAlive()
  return bot.status==BotStatus.online or subserverHop()
 end
 local function settings()
  local s=self.remoteConfig.settings.work or{}
  return {lease_ms=s.lease_ms or 120000,renew_ms=s.renew_ms or 30000,settle_ms=s.settle_ms or 3000,max_tiles=s.max_tiles or 200,pnb_blocks=s.pnb_blocks or 180,max_bots_per_farm=s.max_bots_per_farm or 0}
 end
 function self:farmClaimsEnabled()
  return settings().max_bots_per_farm>0 and self.farmClaimsSupported==true
 end
 function self:claimFarm(afterFarmId,preferFarmId)
  self:checkpoint()
  if not self:farmClaimsEnabled()then self.farmClaimError='farm claims disabled';return nil end
  if self.mode~='running' then self.farmClaimError='dashboard mode='..tostring(self.mode);return nil end
  if self.elapsed<self.retryAt then self.farmClaimError=self.retryError or 'HTTP retry backoff';return nil end
  -- EXIT is an online world. After that online moment the bot changes subserver.
  if subserverHop()then self.farmClaimError='changing subserver';return nil end
  if bot.status~=BotStatus.online then self.farmClaimError='bot offline';return nil end
  if self.farmClaim and self.farmClaim.deadline>self.elapsed and not afterFarmId and(not preferFarmId or self.farmClaim.farm_id==preferFarmId)then return self.farmClaim end
  if self.elapsed<(self.nextFarmClaim or 0)then self.phase='waiting_farm';return nil end
  self.farmSequence=(self.farmSequence or 0)+1
  local request=self.instance:sub(-90)..':f:'..self.farmSequence
  local r,err=self:request('claim_farm',{request_id=request,after_farm_id=afterFarmId,farm_id=preferFarmId})
  if not r then self.farmClaimError=tostring(err or self.retryError or 'claim request failed');self.phase='waiting_farm';self.nextFarmClaim=self.elapsed+1000;return nil end
  if r.unlimited then self.farmClaimError='farm limit is unlimited';return nil end
  if not r.granted then self.farmClaimError=tostring(r.reason or 'no farm slot');self.phase='waiting_farm';self.nextFarmClaim=self.elapsed+math.max(1000,type(r.retry_ms)=='number'and r.retry_ms or 3000);return nil end
  self.farmClaimError=nil;self.nextFarmClaim=0
  local index
  for i,id in ipairs(self.visitIds or{})do if id==r.farm_id then index=i;break end end
  if not index then
   for i,f in ipairs(self.remoteConfig.farms or{})do if f.id==r.farm_id then index=i;break end end
  end
  if type(index)~='number'or type(r.token)~='string'then self.farmClaimError='claim reply missing farm';self.healthy=false;return nil end
  self.farmClaim={farm_id=r.farm_id,world=r.world,item_id=r.item_id,door=r.door,index=index,token=r.token,deadline=self.elapsed+math.max(0,(r.remaining_ms or 0)-2000),renewAt=self.elapsed+(settings().renew_ms)}
  return self.farmClaim
 end
 function self:renewFarm()
  local c=self.farmClaim;if not c then return true end
  if not self.healthy or self.elapsed<self.retryAt then return false end
  local r=self:request('renew_farm',{token=c.token})
  if not r or not r.granted then self.farmClaim=nil;return false end
  c.deadline=self.elapsed+math.max(0,(r.remaining_ms or 0)-2000);c.renewAt=self.elapsed+(settings().renew_ms)
  return true
 end
 function self:releaseFarm()
  local c=self.farmClaim;self.farmClaim=nil
  if c and self.session then self:request('release_farm',{token=c.token})end
 end
 function self:error(message)
  self:releaseFarm()
  return baseError(self,message)
 end
 local function install(r,world,item)
  if type(r.tiles)~="table"or type(r.token)~="string"or type(r.resource)~="string"or type(r.remaining_ms)~="number"then self.healthy=false;return nil end
  local remaining=r.remaining_ms
  local serverNow=self:serverNow()
  if type(r.lease_until_ms)=="number"and serverNow then remaining=math.min(remaining,math.max(0,r.lease_until_ms-serverNow))end
  if remaining<=2000 then self.work=nil;return nil end
  local w={world=world,item_id=item,resource=r.resource,token=r.token,tiles=r.tiles,owned={},completed={},done={},deadline=self.elapsed+math.max(0,remaining-2000),renewAt=self.elapsed+(r.renew_ms or settings().renew_ms)}
  for _,p in ipairs(r.tiles)do w.owned[key(p.x,p.y)]=true end
  self.work=w;return w
 end
 self.nextWorkRequest=0;self.workSequence=0
 function self:workRetryRemaining(world,item)
  -- Pure local read: no HTTP, map lookup or wait. Healthy active work keeps
  -- its normal per-action authorization/expiry checks and never waits here.
  if self.work and self.healthy and self.mode=='running'then return 0 end
  local deadline=math.max(self.nextWorkRequest or 0,self.retryAt or 0)
  if not self.healthy then deadline=math.max(deadline,self.nextSyncAllowed or 0)end
  local pending=self.pendingWork
  if pending and(pending.world~=world or pending.item_id~=item)then deadline=math.max(deadline,pending.expires or 0)end
  return math.max(0,deadline-self.elapsed)
 end
 function self:reserveWork(world,item,kind,tiles,seeds,blocks)
  self:checkpoint()
  if self.work then
   if self.work.world==world and self.work.item_id==item then return self.work end
   self:releaseWork()
  end
  if not self.healthy or self.mode~='running'or self.elapsed<self.nextWorkRequest or self.elapsed<self.retryAt then return nil end
  if kind=='plant'and seeds<=0 then return nil end
  if self.pendingWork and self.elapsed>=self.pendingWork.expires then self.pendingWork=nil end
  if self.pendingWork and(self.pendingWork.world~=world or self.pendingWork.item_id~=item or self.pendingWork.kind~=kind)then
   self.nextWorkRequest=math.max(self.nextWorkRequest,self.pendingWork.expires);self.phase='waiting_claim';return nil
  end
  if not self.pendingWork then
   self.workSequence=self.workSequence+1;local s=settings()
   self.pendingWork={world=world,item_id=item,kind=kind,id=self.instance:sub(-90)..':w:'..self.workSequence,expires=self.elapsed+s.lease_ms+s.settle_ms+2000}
  end
  local r=self:request('reserve_work',{world=world,item_id=item,kind=kind,tiles=tiles,carried_seeds=seeds,carried_blocks=blocks,request_id=self.pendingWork.id})
  self.nextWorkRequest=self.elapsed+1000
  if not r then self.phase='waiting_claim';return nil end
  self.pendingWork=nil
  if not r.granted then self.lastWorkReason=r.reason;self.nextWorkRequest=self.elapsed+math.max(1000,r.retry_ms or 3000);self.phase='waiting_claim';return nil end
  self.lastWorkReason=nil;return install(r,world,item)
 end
 function self:renewWork()
  local w=self.work;if not w then return true end
  if not self.healthy or self.elapsed<self.retryAt then return false end
  local r,err,status=self:request('renew_work',{world=w.world,item_id=w.item_id,resource=w.resource,token=w.token,completed=#w.completed>0 and w.completed or nil})
  self.nextWorkRequest=self.elapsed+1000
  if not r then if status==409 then self.work=nil end;return false end
  if r.released then self.work=nil;return true end
  return install(r,w.world,w.item_id)~=nil
 end
 function self:releaseWork()
  local w=self.work;self.work=nil -- revoke local permission before the HTTP call
  if w and self.session then
   self:request('release_work',{world=w.world,item_id=w.item_id,resource=w.resource,token=w.token})
  end
 end
 function self:releaseRoot()
  self.activeRoot=nil;baseReleaseRoot(self);self:releaseWork()
 end
 function self:checkpoint()
  if not farmLinkAlive()or self.mode~='running'then self:releaseFarm()end
  baseCheckpoint(self)
  local farm=self.farmClaim
  if farm then
   if not farmLinkAlive()or self.mode~='running'then self:releaseFarm()
   elseif self.elapsed>=farm.deadline then self.farmClaim=nil
   elseif bot.status==BotStatus.online and self.elapsed>=farm.renewAt then self:renewFarm()end
  end
  local w=self.work;if not w then return end
  local world=bot:getWorld()
  if bot.status~=BotStatus.online or not world or tostring(world.name):upper()~=w.world then self:releaseWork();return end
  if self.elapsed>=w.deadline then self.work=nil;return end
  if self.elapsed>=w.renewAt then self:renewWork()end
 end
 function self:authorizeTile(world,x,y,action)
  self:checkpoint()
  local w=self.work
  if not w or not self.healthy or self.mode~='running'or self.elapsed>=w.deadline or w.world~=world or not w.owned[key(x,y)]then return false end
  if action=='root'and not self.remoteConfig.settings.roots.enabled then return false end
  return true
 end
 function self:completeTile(world,x,y)
  local w=self.work;local k=key(x,y)
  if not w or w.world~=world or not w.owned[k]then return end
  w.owned[k]=nil;w.done[k]=true;w.completed[#w.completed+1]={x=x,y=y}
  if not next(w.owned)then self:releaseWork()
  end -- completions travel with the scheduled lease renewal; no HTTP per 20 tiles
 end
 function self:rootReady(world,x,y)return self:authorizeTile(world,x,y-1,'root')end
 function self:beginRoot(world,x,y)
  if not self:authorizeTile(world,x,y-1,'root')then self.activeRoot=nil;return false end
  self.activeRoot={world=world,x=x,y=y-1};return true
 end
 function self:authorizeRoot()
  local p=self.activeRoot
  return p and self:authorizeTile(p.world,p.x,p.y,'root')or false
 end
 self.tileReservations=true
 return self
end
