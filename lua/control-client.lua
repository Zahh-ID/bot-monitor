-- Native Lucifer HttpClient only. Never modifies HTTP or bot proxy settings.
return function(options)
 local self={elapsed=0,nextPoll=0,phase='idle',mode='paused',revision=0,appliedRevision=0,acks={},denied={},sequence=0,healthy=false,retryAt=0,failures=0,nextSyncAllowed=0,nextRootRequest=0,storageReports={}}
 local bot=getBot()
 local function loadedWorld()
  if bot.status~=BotStatus.online then return end
  local ok,n=pcall(function()
   local w=bot:getWorld();local name=w and w.name
   if not name or name==''or name:upper()=='EXIT'then return end
   -- HTTP only needs a real world name. A missing/throwing getTile must not
   -- strand farm claims after a successful register.
   return name:upper()
  end)
  if ok then return n end
 end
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
 self.version='2026-12-31.1'
 local function log(s)bot:getLog():append('[RootControl] '..s)end
 log('Runner 2026-12-31.1; garland then corpse claims; cure EXIT warp; storage scan wait; dashboard health and ordered stock; Auto Cure; HTTP suspended offline')
 self.healthReports={};self.healthKnown={};self.transfers={};self.transferSequence=0;self.farmReports={};self.deferredScans={}
 self.completedVisits={};self.visitSequence=0
 function self:serverNow()
  if self.lastServerTime then return math.floor(self.lastServerTime+math.max(0,self.elapsed-self.lastServerLocal))end
 end
 function self:beginFarmVisit(world,item)
  if self.currentVisit then return end -- PNB/storage/cure returns retain the same visit.
  local now=self:serverNow();if not now then return end
  self.visitSequence=self.visitSequence+1
  self.currentVisit={id=self.instance..':v:'..self.visitSequence,world=world:upper(),item_id=item,started_ms=now}
 end
 function self:finishFarmVisit(outcome)
  local current=self.currentVisit;local now=self:serverNow()
  if not current or not now then return end
  local result={};for k,v in pairs(current)do result[k]=v end
  result.ended_ms=math.max(current.started_ms,now);result.outcome=outcome or'completed'
  self.completedVisits[#self.completedVisits+1]=result
  while #self.completedVisits>20 do table.remove(self.completedVisits,1)end
  self.currentVisit=nil
 end
 function self:healthState(world,code,detail,extra)
  world=world:upper();local entry={world=world,code=code,detail=detail,attempts=extra and extra.attempts or 0,kind=extra and extra.kind or'farm'}
  if JSON.encode(entry)==JSON.encode(self.healthKnown[world]or{})then return end
  self.healthKnown[world]=entry;self.healthReports[world]=entry
  if not self.healthReport or self.healthReport.world==world then self.healthReport=entry end
 end
 function self:storageReceipt(world,item,amount,kind)
  if amount<=0 then return end
  self.transferSequence=self.transferSequence+1
  self.transfers[#self.transfers+1]={id=self.instance..':t:'..self.transferSequence,world=world,item_id=item,amount=amount,kind=kind,observed_ms=self:serverNow()}
  while #self.transfers>20 do table.remove(self.transfers,1)end
 end
 function self:farmProgress(summary)
  summary.observed_ms=self:serverNow()
  local key=summary.world..':'..summary.item_id
  self.farmReports[key]=summary
  if not self.farmReport or(self.farmReport.world==summary.world and self.farmReport.item_id==summary.item_id)then self.farmReport=summary end
 end
 function self:advance(ms)self.elapsed=self.elapsed+math.max(1,ms)end
 function self:wait(ms)sleep(ms);self:advance(ms)end
 function self:request(action,extra)
  -- Game reconnect must not create HTTP clients, serialize payloads or retry
  -- requests. Claims abandoned offline expire server-side instead.
  if bot.status~=BotStatus.online then self.healthy=false;return nil,'bot offline; HTTP suspended',0 end
  if self.inFlight then return nil,'HTTP request already pending',0 end
  if self.elapsed<self.retryAt then return nil,self.retryError or'HTTP retry backoff',0 end
  local farmClaimAction=action=='claim_farm'or action=='renew_farm'or action=='release_farm'
  if action~='register'and not farmClaimAction and not loadedWorld()then
   self.healthy=false;self.worldPending=true;self.nextSyncAllowed=self.elapsed+1000
   return nil,'world transfer; reports retained for reconnect',0
  end
  local payload={protocol='bountiful-root-rotation/v2',action=action,bot_index=self.index,instance=self.instance,session=self.session,generation=self.generation}
  for k,v in pairs(extra or {})do payload[k]=v end
  self.inFlight=true
  local requestWorld=loadedWorld()
  local timeout=30
  local ok,r=pcall(function()
   local http=HttpClient.new()
   http.url=options.url:gsub('/$','')..'/api/worker'
   http:setMethod(Method.post);http.timeout=timeout
   http.headers={['Content-Type']='application/json',['Authorization']='Bearer '..options.token};http.content=JSON.encode(payload)
   return http:request()
  end)
  self.inFlight=false
  local function failed(message,status,data)
   self.retryError=tostring(message)
   if status==503 and (action=='claim_farm' or action=='renew_farm' or action=='release_farm') then
    self.retryAt=self.elapsed+math.max(1000,data and type(data.retry_ms)=='number'and data.retry_ms or 1000)
    return nil,self.retryError,status
   end
   self.healthy=false;self.failures=self.failures+1
   local backoff=math.min(60000,5000*2^math.min(4,self.failures-1))
   if data and type(data.retry_ms)=='number'then backoff=math.max(backoff,math.min(90000,data.retry_ms))end
   self.retryAt=self.elapsed+backoff
   return nil,self.retryError,status
  end
  if not ok or not r or(r.error and r.error~=0)then
   if action~='register'and not farmClaimAction and(not loadedWorld()or requestWorld~=loadedWorld())then
    self.healthy=false;self.worldPending=true;self.nextSyncAllowed=self.elapsed+1000
    return nil,'world transfer; reports retained for reconnect',0
   end
   return failed('native HTTP transport failed (error='..tostring(ok and r and r.error or 'request exception')..'; status='..tostring(ok and r and r.status or 0)..'; timeout='..timeout..'s)',0)
  end
  local decoded,data=pcall(JSON.decode,r.body or '')
  if r.status<200 or r.status>=300 or not decoded or type(data)~='table'then
   return failed(decoded and type(data)=='table'and data.error or('HTTP '..tostring(r.status)),r.status,decoded and type(data)=='table'and data or nil)
  end
  if type(data.server_time)=='number'then
   if self.lastServerTime then self.elapsed=math.max(self.elapsed,self.lastServerLocal+math.max(0,data.server_time-self.lastServerTime))end
   self.lastServerTime=data.server_time;self.lastServerLocal=self.elapsed
  end
  self.healthy=true;self.failures=0;self.retryAt=0;self.retryError=nil;return data
 end
 function self:accept(r)
  self.mixedBatches=type(r.capabilities)=='table'and r.capabilities.mixed_work==true
  self.farmClaimsSupported=type(r.capabilities)=='table'and r.capabilities.farm_claims==true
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
  r.phase=self.phase;r.applied_revision=self.appliedRevision;r.runner_version=self.version
  if self.storageReport then r.storage=self.storageReport end
  if self.healthReport then r.health=self.healthReport end
  if #self.transfers>0 then r.transfers={};for _,t in ipairs(self.transfers)do r.transfers[#r.transfers+1]=t end end
  if self.farmReport then r.farm_progress=self.farmReport end
  r.farm_visit=self.currentVisit or false
  if #self.completedVisits>0 then r.farm_visits={};for _,v in ipairs(self.completedVisits)do r.farm_visits[#r.farm_visits+1]=v end end
  local w=bot:getWorld();r.world=w and w.name or'EXIT';r.connection=bot.status;r.x=bot.x;r.y=bot.y;r.gems=bot.gem_count
  local ok,level=pcall(function()return bot.level end);if ok and type(level)=='number'then r.level=level end
  return r
 end
 function self:sync(force)
  if bot.status~=BotStatus.online then self.healthy=false;return false end
  if not self.session then return false end
  if self.elapsed<self.nextSyncAllowed or self.elapsed<self.retryAt then return self.healthy end
  if not force and not self.worldPending and self.elapsed<self.nextPoll then return self.healthy end
  local current=loadedWorld()
  if not current then
   self.healthy=false;self.worldPending=true;self.nextSyncAllowed=self.elapsed+1000
   return false
  end
  if self.deferredScans[current]then self:captureStorage(current)end
  local polling=self.remoteConfig and self.remoteConfig.settings.polling
  local report
  if force or self.storageReport or self.healthReport or self.farmReport or #self.transfers>0 or #self.completedVisits>0 or self.phase~=self.lastReportPhase or self.appliedRevision~=self.lastReportRevision
   or self.elapsed>=(self.nextHeartbeat or 0)then
   local ok,snapshot=pcall(self.snapshot,self)
   if not ok then self.healthy=false;self.worldPending=true;self.nextSyncAllowed=self.elapsed+1000;return false end
   report=snapshot
  end
  local acks=self.acks
  local r,err,status=self:request('sync',{report=report,acks=acks})
  local gap=math.max(3000,polling and polling.commands_ms or 10000)
  self.nextPoll=self.elapsed+gap;self.nextSyncAllowed=self.nextPoll
  if not r then
   if status==0 and err=='world transfer; reports retained for reconnect'then
    self.nextPoll=self.elapsed+1000;self.nextSyncAllowed=self.nextPoll
    if err~=self.lastError then log('World transfer: reports queued; HTTP resumes when world state is ready');self.lastError=err end
    return false
   end
   if status==403 or status==401 then self.mode='paused'end
   if status==409 then self.session=nil;self.claim=nil;self.pendingClaim=nil;self.mode='paused'end
   if err~=self.lastError then log('API unavailable: '..tostring(err)..'; root punches suspended');self.lastError=err end
   return false
  end
  self.acks={};self.lastError=nil;self.worldPending=false
  if report then
   if report.farm_visits then
    local sent={};for _,v in ipairs(report.farm_visits)do sent[v.id]=true end
    local pending={};for _,v in ipairs(self.completedVisits)do if not sent[v.id]then pending[#pending+1]=v end end;self.completedVisits=pending
   end
   if report.health and self.healthReports[report.health.world]==report.health then self.healthReports[report.health.world]=nil end
   self.healthReport=nil;for _,pending in pairs(self.healthReports)do self.healthReport=pending;break end
   if report.transfers then
    local sent={};for _,t in ipairs(report.transfers)do sent[t.id]=true end
    local pending={};for _,t in ipairs(self.transfers)do if not sent[t.id]then pending[#pending+1]=t end end;self.transfers=pending
   end
   if report.farm_progress and self.farmReports[report.farm_progress.world..':'..report.farm_progress.item_id]==report.farm_progress then self.farmReports[report.farm_progress.world..':'..report.farm_progress.item_id]=nil end
   self.farmReport=nil;for _,pending in pairs(self.farmReports)do self.farmReport=pending;break end
   if report.storage and self.storageReports[report.storage.world]==report.storage then self.storageReports[report.storage.world]=nil end
   self.storageReport=nil;for _,pending in pairs(self.storageReports)do self.storageReport=pending;break end
   self.lastReportPhase=self.phase;self.lastReportRevision=self.appliedRevision
   self.nextHeartbeat=self.elapsed+(polling and polling.heartbeat_ms or 30000)
  end
  self:accept(r);return true
 end
 function self:releaseRoot()
  local c=self.claim;self.claim=nil
  if c and self.session then self:request('release',{resource=c.resource,token=c.token})end
 end
 function self:waitOnline()
  if bot.status==BotStatus.online then return end
  self.offlineEpoch=(self.offlineEpoch or 0)+1
  self.healthy=false;self.phase='connecting'
  self:releaseRoot() -- local revocation; request() cannot send while offline
  self.pendingClaim=nil;self.pendingWork=nil
  if bot.status==26 or(BotStatus.changing_subserver~=nil and bot.status==BotStatus.changing_subserver)then
   log('Changing subserver; HTTP suspended until online')
  else
   log('Offline; HTTP suspended; waiting for native reconnect')
  end
  repeat bot.auto_collect=false;self:wait(1000)until bot.status==BotStatus.online
  self.nextPoll=0;self.nextSyncAllowed=0
  log('Online; resuming dashboard sync')
 end
 function self:checkpoint()
  if self.busy then return end
  self.busy=true
  self:waitOnline()
  if not self.session then
   self:releaseRoot()
   while not self.session do
    self:waitOnline()
    local level=nil;pcall(function()level=bot.level end)
    local r,err=self:request('register',{name=bot.name,runner_version=self.version,level=type(level)=='number'and level or nil})
    if r then self.session=r.session;self:accept(r);self.nextPoll=0;self.nextSyncAllowed=0;log('Registered bot '..self.index..'; dashboard mode='..self.mode)
    else if err~=self.lastError then log('Bot '..self.index..' ('..tostring(bot.name)..'): '..tostring(err)..'; retry in '..math.ceil(math.max(1000,self.retryAt-self.elapsed)/1000)..'s');self.lastError=err end;self:wait(math.max(1000,self.retryAt-self.elapsed))end
   end
  end
  self:sync(false)
  while self.mode~='running'or not(self.remoteConfig and self.remoteConfig.enabled)do
   self:waitOnline()
   self:releaseRoot();bot.auto_collect=false
   self.phase=self.mode=='stopped'and'stopped'or'paused'
   if self.currentCommand then
    if self.currentCommand.action=='retry'or self.currentCommand.action=='skip'then self.visitAction=self.currentCommand
    else self.acks[#self.acks+1]={id=self.currentCommand._id,status='completed',detail=self.phase..'; connection left online'}end
    self.currentCommand=nil;self.nextPoll=0
   end
   self:sync(false)
   if not self.session then self.busy=false;return self:checkpoint()end
   self:wait(250)
  end
  if self.currentCommand then
   if self.currentCommand.action=='retry'or self.currentCommand.action=='skip'then self.visitAction=self.currentCommand
   else self.acks[#self.acks+1]={id=self.currentCommand._id,status='completed',detail='running'}end
   self.currentCommand=nil
  end
  if self.phase=='paused'or self.phase=='stopped'then self.phase='idle'end
  self.busy=false
 end
 function self:setPhase(phase)self.phase=phase end
 function self:takeVisitAction()
  local c=self.visitAction;self.visitAction=nil
  if c then self:releaseRoot();return c end
 end
 function self:finishVisitAction(c)
  self.acks[#self.acks+1]={id=c._id,status='completed',detail=c.action..' applied at a safe farm transition'}
 end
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
 function self:rootReady(world,x,y)
  self:checkpoint() -- keep recovery/commands polling even when every root is deferred
  local roots=self.remoteConfig and self.remoteConfig.settings.roots
  if not roots or not roots.enabled or not self.healthy or self.mode~='running'or self.elapsed<self.retryAt then return false end
  local key=world..':'..y..':'..math.floor(x/5)
  if self.denied[key]and self.elapsed<self.denied[key]then return false end
  if self.pendingClaim and self.elapsed>=self.pendingClaim.expires then self.pendingClaim=nil end
  if self.pendingClaim and self.pendingClaim.key~=key then return false end
  return(self.claim and self.claim.key==key)or self.elapsed>=self.nextRootRequest
 end
 function self:beginRoot(world,x,y)
  self:checkpoint()
  local roots=self.remoteConfig.settings.roots
  if not self:rootReady(world,x,y)then return false end
  local key=world..':'..y..':'..math.floor(x/5)
  if self.claim and self.claim.key==key then return self:authorizeRoot()end
  self:releaseRoot()
  if not self.pendingClaim then
   self.sequence=self.sequence+1;self.pendingClaim={key=key,id=self.instance..':'..self.sequence,expires=self.elapsed+(roots.lease_ms or 30000)+(roots.settle_ms or 3000)+2000}
  end
  local r,err=self:request('claim',{world=world,x=x,y=y,request_id=self.pendingClaim.id})
  self.nextRootRequest=self.elapsed+1000
  if not r then
   self.phase='waiting_claim'
   if err~=self.lastClaimError then log('Root claim suspended: '..tostring(err));self.lastClaimError=err end
   return false
  end
  self.pendingClaim=nil;self.lastClaimError=nil
  if not r.granted then self.denied[key]=self.elapsed+math.max(1000,r.retry_ms or 3000);self.phase='waiting_claim';return false end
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
 function self:captureStorage(world)
  if loadedWorld()~=world:upper()then return false end
  local ok,items,stacks=pcall(function()
   local items,stacks={},0
   for _,o in pairs(bot:getWorld():getObjects())do items[tostring(o.id)]=(items[tostring(o.id)]or 0)+(o.count or 1);stacks=stacks+1 end
   return items,stacks
  end)
  if not ok or loadedWorld()~=world:upper()then return false end
  local snapshot={world=world,items=items,stacks=stacks,observed_ms=self:serverNow()};self.storageReports[world]=snapshot
  if not self.storageReport or self.storageReport.world==world then self.storageReport=snapshot end
  self.deferredScans[world]=nil;return true
 end
 function self:storage(world)
  world=world:upper()
  if not self:captureStorage(world)then self.deferredScans[world]=true;return false end
  self:sync(true)
 end
 function self:error(message)
  self:releaseRoot();self.phase='error';self.provider=function()return{message=tostring(message):sub(1,400)}end
  if self.session then self:sync(true)end;log(tostring(message))
 end
 return self
end
