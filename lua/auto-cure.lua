-- AUTO_CURE BPJS route adapted for managed root rotation. No Auto Fish control.
return function(ctx)
 local bot=ctx.bot
 local self={nextCheck=0,routing=false}
 local reading,status
 local restart={}
 local cures={[1]=true,[2]=true}
 local ids={['torn punching muscle']=1,['gem cuts']=2}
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
   if offline then error(restart,0)end -- resume the verified route from BPJS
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
  if self.routing or ctx.now()<self.nextCheck then return false end
  self.nextCheck=ctx.now()+30000
  local st=statusCheck()
  self.nextCheck=ctx.now()+30000
  if not st then return false end
  self.lastStatus=st
  return cures[st.malady]==true and not st.recovering
 end
 local function waitAt(world,x,y)
  local pathAt=-2000
  while true do
   guard()
   if here()==world and bot.x==x and bot.y==y and readable()then return end
   -- A misplaced arrival must be corrected, never used as the next step's
   -- starting position. Repath only in the expected, readable world.
   if here()==world and readable()and ctx.now()-pathAt>=2000 then
    local ok,path=pcall(function()return bot:getPath(x,y)end)
    if ok and path and #path>0 then
     guard();if here()==world then bot:findPath(x,y);pathAt=ctx.now()end
    end
   end
   wait(1000)
  end
 end
 local function arrive(world,x,y)
  waitAt(world,x,y);wait(2000);waitAt(world,x,y)
 end
 local function walkX(world,y,toX,free)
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
    wait(300)
    if here()==world and bot.x==verifiedX and bot.y==y then wait(1000)end
   until here()~=world or bot.x~=verifiedX or bot.y~=y
   waitAt(world,nextX,y);verifiedX=nextX
  end
 end
 local function door(world,x,y,pass)
  while true do
   waitAt(world,x,y)
   if pass then bot:enter(pass)else bot:enter()end
   wait(300)
   if here()~=world or bot.x~=x or bot.y~=y then return end
   wait(1000)
   if here()~=world or bot.x~=x or bot.y~=y then return end
  end
 end
 local function route()
  guard()
  while here()==''or here()=='EXIT'do wait(1000)end
  while ctx.now()<(self.lastWarp or -10000)+10000 do wait(1000)end
  guard();ctx.warp('BPJS');self.lastWarp=ctx.now()
  arrive('BPJS',2,52)
  walkX('BPJS',52,3);door('BPJS',3,52)
  arrive('WATER',37,35)
  walkX('WATER',35,28);door('WATER',28,35)
  arrive('BPJS',5,52)
  walkX('BPJS',52,9,true);door('BPJS',9,52,1)
  arrive('BPJS',62,29)
  guard();bot:findPath(73,26);waitAt('BPJS',73,26)
  ctx.log('At BPJS 73,26; waiting for cure')
  while true do
   wait(20000)
   local st=statusCheck()
   if st and not cures[st.malady]then
    self.lastStatus=st;ctx.log('Cure confirmed; returning to assigned farm');return
   end
  end
 end
 function self:run()
  self.routing=true
  -- Caller's reservations were released before interrupting its farm/PNB pass.
  bot.auto_collect=false
  ctx.log('Cure route: '..tostring(self.lastStatus and self.lastStatus.name))
  while true do
   local ok,err=pcall(route)
   if ok then break end
   if err~=restart then self.routing=false;self:close();error(err,0)end
   ctx.log('Reconnected; restarting verified BPJS cure route')
  end
  self.routing=false;self.nextCheck=ctx.now()+30000
 end
 function self:close()removeEvent(Event.game_message)end
 return self
end
