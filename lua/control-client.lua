-- Native Lucifer HttpClient only. Never modifies HTTP or bot proxy settings.
return function(options)
 local self={elapsed=0,nextPoll=0,phase='idle',mode='paused',revision=0,appliedRevision=0,acks={},denied={},sequence=0,healthy=false}
 local bot=getBot()
 bot.auto_reconnect=true
 for _,key in ipairs({'auto_farm','auto_plant','auto_harvest','auto_transfer','rotation'})do
  pcall(function()if bot[key]then bot[key].enabled=false end end)
 end
 self.index=bot.index
 if type(self.index)~='number'and type(getBots)=='function'then for i,b in ipairs(getBots())do if b==bot or b.name==bot.name then self.index=i;break end end end
 assert(type(self.index)=='number','Bot index unavailable')
 assert(HttpClient and type(HttpClient.new)=='function','Native Lucifer HttpClient unavailable')
 assert(Method and Method.post~=nil,'Native Lucifer Method.post unavailable')
 self.instance=tostring(bot.name or self.index)..':'..tostring({}):gsub('%s','')..':'..math.random(100000,999999999)
 local function log(s)bot:getLog():append('[RootControl] '..s)end
 function self:advance(ms)self.elapsed=self.elapsed+math.max(1,ms)end
 function self:wait(ms)sleep(ms);self:advance(ms)end
 function self:request(action,extra)
  local payload={protocol='bountiful-root-rotation/v1',action=action,bot_index=self.index,instance=self.instance,session=self.session,generation=self.generation}
  for k,v in pairs(extra or {})do payload[k]=v end
  local http=HttpClient.new()
  http.url=options.url:gsub('/$','')..'/api/worker'
  http:setMethod(Method.post);http.headers={['Content-Type']='application/json',['Authorization']='Bearer '..options.token};http.content=JSON.encode(payload)
  local ok,r=pcall(function()return http:request()end)
  if not ok or not r or(r.error and r.error~=0)then self.healthy=false;return nil,'native HTTP transport failed',0 end
  local decoded,data=pcall(JSON.decode,r.body or '')
  if r.status<200 or r.status>=300 or not decoded then self.healthy=false;return nil,decoded and data.error or('HTTP '..tostring(r.status)),r.status end
  if type(data.server_time)=='number'then
   if self.lastServerTime then self.elapsed=math.max(self.elapsed,self.lastServerLocal+math.max(0,data.server_time-self.lastServerTime))end
   self.lastServerTime=data.server_time;self.lastServerLocal=self.elapsed
  end
  self.healthy=true;return data
 end
 function self:accept(r)
  self.generation=r.generation or self.generation;self.revision=r.revision or self.revision;self.mode=r.mode or self.mode;self.remoteConfig=r.config or self.remoteConfig
  for _,cmd in ipairs(r.commands or {})do
   if (cmd.seq or 0)>(self.lastCommandSeq or 0)then
    self.lastCommandSeq=cmd.seq;self.currentCommand=cmd
    self.acks[#self.acks+1]={id=cmd._id,status='acknowledged'}
   end
  end
 end
 function self:snapshot()
  local r=self.provider and self.provider()or{}
  r.phase=self.phase;r.applied_revision=self.appliedRevision
  if self.storageReport then r.storage=self.storageReport end
  local w=bot:getWorld();r.world=w and w.name or'EXIT';r.connection=bot.status;r.x=bot.x;r.y=bot.y;r.gems=bot.gem_count
  return r
 end
 function self:sync(force)
  if not force and self.elapsed<self.nextPoll then return self.healthy end
  local polling=self.remoteConfig and self.remoteConfig.settings.polling
  local report
  if force or self.storageReport or self.phase~=self.lastReportPhase or self.appliedRevision~=self.lastReportRevision
   or self.elapsed>=(self.nextHeartbeat or 0)then report=self:snapshot()end
  local acks=self.acks
  local r,err,status=self:request('sync',{report=report,acks=acks})
  self.nextPoll=self.elapsed+(polling and polling.commands_ms or 10000)
  if not r then
   if status==403 or status==401 then self.mode='paused'end
   if status==409 then self.session=nil;self.mode='paused'end
   if err~=self.lastError then log('API unavailable: '..tostring(err)..'; root punches suspended');self.lastError=err end
   return false
  end
  self.acks={};self.lastError=nil
  if report then
   self.storageReport=nil;self.lastReportPhase=self.phase;self.lastReportRevision=self.appliedRevision
   self.nextHeartbeat=self.elapsed+(polling and polling.heartbeat_ms or 30000)
  end
  self:accept(r);return true
 end
 function self:releaseRoot()
  local c=self.claim;self.claim=nil
  if c and self.session then self:request('release',{resource=c.resource,token=c.token})end
 end
 function self:checkpoint()
  if self.busy then return end
  self.busy=true
  if not self.session then
   self:releaseRoot()
   while not self.session do
    local r,err=self:request('register',{name=bot.name})
    if r then self.session=r.session;self:accept(r);self.nextPoll=0
    else if err~=self.lastError then log(tostring(err));self.lastError=err end;self:wait(1000)end
   end
  end
  self:sync(false)
  while self.mode~='running'or not(self.remoteConfig and self.remoteConfig.enabled)do
   self:releaseRoot();bot.auto_collect=false
   self.phase=self.mode=='stopped'and'stopped'or'paused'
   if self.currentCommand then self.acks[#self.acks+1]={id=self.currentCommand._id,status='completed',detail=self.phase..'; connection left online'};self.currentCommand=nil;self.nextPoll=0 end
   self:sync(false)
   if not self.session then self.busy=false;return self:checkpoint()end
   self:wait(250)
  end
  if self.currentCommand then self.acks[#self.acks+1]={id=self.currentCommand._id,status='completed',detail='running'};self.currentCommand=nil end
  if self.phase=='paused'or self.phase=='stopped'then self.phase='idle'end
  self.busy=false
 end
 function self:setPhase(phase)self.phase=phase end
 function self:legacy(c)
  local cfg={};for k,v in pairs(c.settings)do cfg[k]=v end
  cfg.farms={};self.visitIds={}
  for _,f in ipairs(c.farms)do cfg.farms[#cfg.farms+1]=f.world..'|'..f.door..'|'..f.item_id;self.visitIds[#self.visitIds+1]=f.id end
  local stores={};for id,v in pairs(cfg.seed_storages)do stores[tonumber(id)or id]=v end
  cfg.seed_storages=stores
  cfg.seed_storage=next(stores)and select(2,next(stores))or cfg.pack_storage
  return cfg
 end
 function self:initialConfig()
  self:checkpoint()
  while not self.remoteConfig or #self.remoteConfig.farms==0 do self.phase='waiting_config';self:wait(500);self:checkpoint()end
  self.pendingAppliedRevision=self.revision;return self:legacy(self.remoteConfig)
 end
 function self:visitAllowed(world,block,seed,index)
  local id=self.visitIds and self.visitIds[index]
  for _,f in ipairs(self.remoteConfig and self.remoteConfig.farms or{})do
   if f.id==id and f.world==world and(f.item_id==block or f.item_id==seed)then return true end
  end
  return false
 end
 function self:nextVisit(old,index)
  self:releaseRoot();self:sync(true);self:checkpoint()
  if #self.remoteConfig.farms==0 then self.pendingAppliedRevision=self.revision;return self:legacy(self.remoteConfig),nil end
  local currentId=self.visitIds and self.visitIds[index];local nextIndex=math.min(index,#self.remoteConfig.farms)
  for i,f in ipairs(self.remoteConfig.farms)do if f.id==currentId then nextIndex=i%#self.remoteConfig.farms+1;break end end
  self.pendingAppliedRevision=self.revision;return self:legacy(self.remoteConfig),nextIndex
 end
 function self:waitForVisit()
  self.phase='waiting_config';self:sync(true)
  while #self.remoteConfig.farms==0 do self:wait(500);self:sync(false);self:checkpoint()end
  self.pendingAppliedRevision=self.revision;return self:legacy(self.remoteConfig),1
 end
 function self:applied()
  self.appliedRevision=self.pendingAppliedRevision or self.appliedRevision
  self.pendingAppliedRevision=nil
 end
 function self:beginRoot(world,x,y)
  self:checkpoint()
  local roots=self.remoteConfig.settings.roots
  if not roots.enabled or not self.healthy then return false end
  local key=world..':'..y..':'..math.floor(x/5)
  if self.denied[key]and self.elapsed<self.denied[key]then return false end
  if self.claim and self.claim.key==key then return self:authorizeRoot()end
  self:releaseRoot();self.sequence=self.sequence+1
  local r=self:request('claim',{world=world,x=x,y=y,request_id=self.instance..':'..self.sequence})
  if not r or not r.granted then self.denied[key]=self.elapsed+(r and r.retry_ms or 3000);self.phase='waiting_claim';return false end
  r.key=key;r.deadline=self.elapsed+math.max(0,r.remaining_ms-2000);r.renewAt=self.elapsed+roots.renew_ms;self.claim=r
  self.phase='harvesting_root';return self:authorizeRoot()
 end
 function self:authorizeRoot()
  self:checkpoint()
  local c=self.claim
  if not c or not self.healthy or not self.remoteConfig.settings.roots.enabled then return false end
  if self.elapsed>=c.renewAt or self.elapsed+2000>=c.deadline then
   local r=self:request('renew',{resource=c.resource,token=c.token})
   if not r then self.claim=nil;return false end
   c.deadline=self.elapsed+math.max(0,r.remaining_ms-2000);c.renewAt=self.elapsed+self.remoteConfig.settings.roots.renew_ms
  end
  return self.elapsed<c.deadline and self.mode=='running'
 end
 function self:storage(world)
  local items,stacks={},0
  for _,o in pairs(bot:getWorld():getObjects())do items[tostring(o.id)]=(items[tostring(o.id)]or 0)+(o.count or 1);stacks=stacks+1 end
  self.storageReport={world=world,items=items,stacks=stacks};self:sync(true)
 end
 function self:error(message)
  self:releaseRoot();self.phase='error';self.provider=function()return{message=tostring(message):sub(1,400)}end
  if self.session then self:sync(true)end;log(tostring(message))
 end
 return self
end
