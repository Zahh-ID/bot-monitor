-- AUTO_CURE BPJS route adapted for managed root rotation. No Auto Fish control.
return function(ctx)
 local bot=ctx.bot
 local self={routing=false}
 local reading,status
 local restart={}
 local function restartRoute(reason)
  self.restartReason=reason;error(restart,0)
 end
 local cures={[1]=true,[2]=true}
 local CURE_LEVEL=16
 local ids={['torn punching muscle']=1,['gem cuts']=2}
 local function cureLevelAllowed()
  local ok,level=pcall(function()return bot.level end)
  return ok and type(level)=='number'and level>=CURE_LEVEL
 end
 local function receive(text)
  if type(text)~='string'then return end
  local msg=text:match('msg|([^\r\n]*)');if not msg then return end
  msg=msg:gsub('`.','')
  if msg:find("'s Status:",1,true)then reading={malady=0,recovering=false,seen=0};return end
  if not reading then return end
  local n=msg:match('^(%d+) mods? active')
  if n then reading.mods=tonumber(n)
  elseif reading.mods then
   reading.seen=reading.seen+1
   local name=msg:match('^Malady: ([^!]+)!')
   if name then reading.malady=ids[name:lower()]or -1;reading.name=name
   elseif msg:find('^Recovering')then reading.recovering=true end
  end
  if reading.mods and reading.seen>=reading.mods then status=reading;reading=nil end
 end
 addEvent(Event.game_message,receive)
 local function guard()
  local offline=bot.status~=BotStatus.online
  ctx.checkpoint()
  if self.routing then
   bot.auto_collect=false
   ctx.phase('curing')
   -- Entering a portal can legitimately disconnect/reconnect to a subserver.
   -- Only a disconnect outside an expected handoff restarts the route.
   if offline and not self.transit then restartRoute('unexpected native reconnect')end
  end
 end
 local function here()
  if bot.status~=BotStatus.online then return ''end
  local ok,n=pcall(function()return bot:getWorld().name:upper()end)
  return ok and n or ''
 end
 local function readable()
  local ok,t=pcall(function()return bot:getWorld():getTile(bot.x,bot.y)end)
  return ok and t~=nil
 end
 local function wait(ms)
  while ms>0 do
   guard();local step=math.min(1000,ms);ctx.wait(step);ms=ms-step
  end
 end
 local function statusCheck()
  guard()
  local n=here()
  if n==''or n=='EXIT'or not readable()then return end
  reading=nil;status=nil
  bot:say('/status')
  local deadline=ctx.now()+10000
  while not status and ctx.now()<deadline do wait(1000)end
  return status
 end
 function self:check()
  -- Farming uses the native value only: no chat, event wait, HTTP or sleep.
  -- BPJS still uses statusCheck()/the existing hook to confirm the cure.
  if self.routing or bot.status~=BotStatus.online then return false end
  if not cureLevelAllowed()then return false end
  local ok,id=pcall(function()return bot.malady end)
  if not ok or type(id)~='number'or id<0 or id%1~=0 then return false end
  if self.curedNativeId then
   if id==self.curedNativeId then return false end
   self.curedNativeId=nil -- wait for the native value to reflect the hook-confirmed cure
  end
  self.lastStatus={malady=id,name=id==1 and'Torn Punching Muscle'or id==2 and'Gem Cuts'or nil}
  return cures[id]==true
 end
 local function pathSteps(x,y)
  -- Copy coordinates before yielding: never retain native path-node userdata
  -- across a movement wait or reconnect.
  if bot.x==x and bot.y==y then return {} end
  for _=1,8 do
   guard()
   if bot.x==x and bot.y==y then return {} end
   local ok,steps=pcall(function()
    local path=bot:getPath(x,y);local copy={}
    if not path then return copy end
    for _,p in ipairs(path)do
     if type(p.x)~='number'or type(p.y)~='number'or p.x%1~=0 or p.y%1~=0 then return{}end
     copy[#copy+1]={x=p.x,y=p.y}
    end
    return copy
   end)
   if ok and steps and #steps>0 then return steps end
   wait(500)
  end
  restartRoute('no path to '..x..','..y)
 end
 local function followPath(world,x,y)
  guard()
  if here()~=world then return end
  local steps=pathSteps(x,y)
  for _,p in ipairs(steps)do
   guard()
   if here()~=world then restartRoute('world changed during path')end
   local fromX,fromY=bot.x,bot.y
   local distance=math.max(math.abs(p.x-fromX),math.abs(p.y-fromY))
   if distance>1 then restartRoute('nonadjacent path step')end
   if distance>0 then
    local sentAt
    while bot.x~=p.x or bot.y~=p.y do
     guard()
     if here()~=world or bot.x~=fromX or bot.y~=fromY then restartRoute('path position mismatch')end
     if not sentAt or ctx.now()-sentAt>=2000 then
      pathSteps(p.x,p.y) -- a newly blocked step restarts the whole cure route
      bot:findPath(p.x,p.y);sentAt=ctx.now()
     end
     wait(300) -- verify this exact node before sending any following node
    end
   end
  end
  if bot.x~=x or bot.y~=y then restartRoute('path ended before destination')end
 end
 local function waitAt(world,x,y)
  while true do
   guard()
   if here()==world and bot.x==x and bot.y==y and readable()then return end
   -- A misplaced arrival must be corrected, never used as the next step's
   -- starting position. Repath only in the expected, readable world.
   if here()==world and readable()then followPath(world,x,y)end
   wait(1000)
  end
 end
 local function arrive(world,x,y)
  -- A portal can update the world name before its new coordinates. Do not
  -- attempt correction/path validation against the previous world's position.
  local stableAt,lastX,lastY,started=nil,nil,nil,ctx.now()
  while true do
   guard()
   local current=here()
   if current=='EXIT' and ctx.now()-started>=10000 then restartRoute('stuck on EXIT')end
   if current~=world and current~='' and current~='EXIT' and ctx.now()-started>=45000 then restartRoute('arrival timeout')end
   local handoff=self.transit
   local oldPosition=handoff and bot.x==handoff.fromX and bot.y==handoff.fromY and(bot.x~=x or bot.y~=y)
   if current==world and readable()and not oldPosition then
    if bot.x~=lastX or bot.y~=lastY then
     lastX,lastY=bot.x,bot.y;stableAt=ctx.now()
    end
    if ctx.now()-stableAt>=2000 then break end
   else stableAt=nil;lastX=nil;lastY=nil end
   wait(1000)
  end
  waitAt(world,x,y)
  self.transit=nil
 end
 local function walkX(world,y,toX,free,stepMs)
  stepMs=stepMs or 300
  local verifiedX=bot.x
  while true do
   waitAt(world,verifiedX,y)
   if verifiedX==toX then return end
   local dx=verifiedX<toX and 1 or -1
   local nextX=verifiedX+dx
   repeat
    waitAt(world,verifiedX,y)
    if free then bot:moveTo(dx,0)
    elseif dx==1 then bot:moveRight(1)else bot:moveLeft(1)end
    wait(stepMs)
    if here()==world and bot.x==verifiedX and bot.y==y then wait(1000)end
   until here()~=world or bot.x~=verifiedX or bot.y~=y
   waitAt(world,nextX,y);verifiedX=nextX
  end
 end
 local function door(world,x,y,pass,toWorld,toX,toY)
  while true do
   waitAt(world,x,y)
   self.transit={world=toWorld,x=toX,y=toY,fromWorld=world,fromX=x,fromY=y}
   if pass then bot:enter(pass)else bot:enter()end
   wait(300)
   if here()~=world or bot.x~=x or bot.y~=y then return end
   wait(1000)
   if here()~=world or bot.x~=x or bot.y~=y then return end
  end
 end
 local function leaveExit()
  local exitSince
  while true do
   guard()
   local n=here()
   if n~='' and n~='EXIT' then return end
   if bot.status==BotStatus.online and n=='EXIT' then
    exitSince=exitSince or ctx.now()
    -- EXIT is an online hop. After it settles, warp instead of waiting forever.
    if ctx.now()-exitSince>=10000 then return end
   else exitSince=nil end
   wait(1000)
  end
 end
 local function route()
  guard()
  leaveExit()
  while ctx.now()<(self.lastWarp or -10000)+10000 do wait(1000)end
  guard();self.transit={world='BPJS',x=2,y=52,fromWorld=here(),fromX=bot.x,fromY=bot.y}
  ctx.warp('BPJS');self.lastWarp=ctx.now()
  arrive('BPJS',2,52)
  walkX('BPJS',52,3);door('BPJS',3,52,nil,'WATER',37,35)
  arrive('WATER',37,35)
  walkX('WATER',35,28);door('WATER',28,35,nil,'BPJS',5,52)
  arrive('BPJS',5,52)
  ctx.log('BPJS 5,52 -> 9,52: verified single-tile moves, 1 second each')
  walkX('BPJS',52,9,true,1000);door('BPJS',9,52,1,'BPJS',62,29)
  arrive('BPJS',62,29)
  waitAt('BPJS',73,26)
  ctx.log('At BPJS 73,26; waiting for cure')
  while true do
   wait(20000)
   local st=statusCheck()
   if st and not cures[st.malady]then
    self.curedNativeId=self.lastStatus and self.lastStatus.malady
    self.lastStatus=st;ctx.log('Cure confirmed; returning to assigned farm');return
   end
  end
 end
 function self:run()
  if not cureLevelAllowed()then
   ctx.log('Cure skipped: bot level '..tostring(bot.level)..' is below '..CURE_LEVEL)
   return
  end
  self.routing=true
  -- Caller's reservations were released before interrupting its farm/PNB pass.
  bot.auto_collect=false
  ctx.log('Cure route: '..tostring(self.lastStatus and self.lastStatus.name))
  while true do
   self.transit=nil
   local ok,err=pcall(route)
   if ok then break end
   if err~=restart then self.routing=false;self:close();error(err,0)end
   ctx.log('Restarting BPJS cure route: '..tostring(self.restartReason))
  end
  self.routing=false;self.lastCheckedWorld=here()
 end
 function self:close()removeEvent(Event.game_message)end
 return self
end
