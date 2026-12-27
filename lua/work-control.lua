-- Tile-reservation controller. Install on the native HTTP controller before rotation.
return function(self)
 local bot=getBot()
 local baseCheckpoint,baseReleaseRoot=self.checkpoint,self.releaseRoot
 local function key(x,y)return x..","..y end
 local function settings()
  local s=self.remoteConfig.settings.work or{}
  return {lease_ms=s.lease_ms or 120000,renew_ms=s.renew_ms or 30000,settle_ms=s.settle_ms or 3000,max_tiles=s.max_tiles or 200,pnb_blocks=s.pnb_blocks or 180}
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
  baseCheckpoint(self)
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
