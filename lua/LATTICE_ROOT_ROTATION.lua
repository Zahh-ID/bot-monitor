-- Managed v2 component: run the combined ROOT_ROTATION_MANAGED.lua on each bot.
-- Lucifer Bountiful Blast crop/root rotation; item selected by each farm entry.
-- Farm order, seed destinations, storage and thresholds come from the monitor.
local REMOTE=ROTATION_REMOTE or rawget(_G,"ROTATION_REMOTE")
assert(REMOTE and REMOTE.tileReservations,"Run the combined v2 ROOT_ROTATION_MANAGED.lua to use tile reservations")
local CONFIG=REMOTE:initialConfig()
local bot=getBot()
local function pnbLimit()return CONFIG.work and CONFIG.work.pnb_blocks or 180 end
local BLOCK,SEED,ROOT,MATURE,CUTTING
local SOIL=8772
local GROW_TIMES=ROTATION_GROW_TIMES or{}
local GROW_SPRAY=228
local purchaseSettings,purchaseItems
local sprayPurchase
local lastSprayBuy
local sprayBuying=false
local supported={
 ["Bountiful Flowering Lattice"]=true,
 ["Bountiful Bamboo Background"]=true,
 ["Bountiful White Doll's Eyes"]=true,
 ["Bountiful Jungle Temple"]=true,
 ["Bountiful Monkshood"]="intermediate",
 ["Bountiful Climbing Hydrangea Lattice"]="intermediate",
 ["Bountiful Bamboo Platform"]="intermediate",
 ["Bountiful Corpse Flower"]="intermediate",
 ["Bountiful Flowering Garland"]="intermediate",
}
local FARM,FARM_DOOR,position,stand,currentFarmIndex,botIndex,farmItemID
local visitQueue,visitFilling,seedStockEmpty
local elapsed=0
local cureMonitor,curing
local cureInterrupt={}
local visitInterrupt={}
local farmSkipInterrupt={}
local scanInterrupt={}
local scanRetryAt
local pendingFarmSkip,farmEntryAttempt,entryDenied,scanDenied
local function skipFarm(reason)
 farmSkipInterrupt.world=FARM;farmSkipInterrupt.index=currentFarmIndex;farmSkipInterrupt.reason=reason
 error(farmSkipInterrupt,0)
end
local pendingVisit
local entryFailures={}
local expected,synced,warpAt=nil,nil,-10000
local arrivalEpoch=0
local treePairs={}
local seedStorage=CONFIG.seed_storage
local activeStorage=seedStorage
local cursor={x=1,y=21}
local storageCursors={}
local pendingDrop
local intervals={move=0,collect=1,hit=2,place=3,harvest=4,plant=5,warp=6,drop=7}
local function log(s)bot:getLog():append("[LatticeRotation] "..s);if REMOTE then REMOTE.message=s end end
local lastNote
local function note(s)if s~=lastNote then lastNote=s;log(s)end end
local function health(n,code,detail,extra)
 if n and type(REMOTE.healthState)=="function"then REMOTE:healthState(n,code,detail,extra)end
end
local function clearHealth(n,code)
 if REMOTE.healthKnown and REMOTE.healthKnown[n]and REMOTE.healthKnown[n].code==code then health(n,"ok","Successful live check")end
end
-- Native action/movement delays are milliseconds. Event waits use the same
-- whole-second API calls as BUILD_SOIL_FARM; fractional listenEvents calls
-- must not be mistaken for elapsed time or a dispatched server response.
local function checkCureArrival()
 local level=bot.level
 if type(level)~="number"or level<16 then return end
 if cureMonitor and not curing and cureMonitor:check()then
  bot.auto_collect=false
  REMOTE:releaseRoot() -- release all reserved plots before any cure-route movement
  error(cureInterrupt,0) -- unwind the old action; never resume it in BPJS
 end
end
local function pause(ms)
 sleep(math.max(ms,1));elapsed=elapsed+math.max(ms,1);if REMOTE then REMOTE:advance(math.max(ms,1))end
 if not curing and REMOTE.visitAction then error(visitInterrupt,0)end
 checkCureArrival()
end
local function native(kind)
 local value=bot:getInterval(intervals[kind])
 assert(type(value)=="number"and value>=0,"Native interval unavailable: "..kind)
 return math.max(1,value*1000)
end
local function delay(kind)pause(native(kind))end
local function online()return bot.status==BotStatus.online end
local function name()
 local ok,n=pcall(function()
  local w=bot:getWorld();return w and tostring(w.name):upper()or ""
 end)
 return ok and n or ""
end
local function count(id)
 local inv=bot:getInventory()
 if inv.findItem then return inv:findItem(id)end
 return inv:getItemCount(id)
end
if REMOTE then REMOTE.provider=function()
 local function n(id)if not id then return nil end;local ok,v=pcall(count,id);if ok then return v end end
 return{farm=FARM,seeds=n(SEED),blocks=n(BLOCK),cuttings=n(CUTTING),spray=n(GROW_SPRAY),message=REMOTE.message}
end end
local function present(n)return online()and name()==n end
local function tile(x,y)
 local ok,t=pcall(function()
 local w=bot:getWorld()
 if not w or not w.x or not w.y or x<0 or y<0 or x>=w.x or y>=w.y then return end
 return w:getTile(x,y)
 end)
 if ok then return t end
end
local function access(x,y)
 local value=bot:getWorld():hasAccess(x,y)
 return value==true or value==1 or value==2
end
local function waitOnline()
 if not online()then REMOTE:releaseWork()end
 local reconnected=false
 while not online()do
  if REMOTE then REMOTE:setPhase("connecting");REMOTE:checkpoint()end
  reconnected=true;bot.auto_collect=false;synced=nil
  note("Waiting for native reconnect");pause(1000)
 end
 if reconnected then warpAt=elapsed end -- let native login/world initialization settle before another warp
end
local function loaded(n)
 -- Native world/tile userdata can be invalidated during login or a world swap.
 -- Protect the complete read (including __index and iterator advancement),
 -- not just pairs(): the binding surfaces these failures as Lua exceptions.
 local ok,complete,reason=pcall(function()
 if not present(n)then return false,"different world" end
 local w=bot:getWorld()
 local width,height=w.x,w.y
 if not width or not height or width<=0 or height<=0 or not tile(bot.x,bot.y)then return false,"world dimensions/position pending" end
 local tiles=w:getTiles()
 if tiles==nil then return false,"tile data pending (nil)" end
 -- Match FERTILE_ROTATION: native collections may be userdata with __pairs.
 -- Check iteration support, never require type(getTiles()) == "table".
 local iterable,iterator,state,first=pcall(pairs,tiles)
 if not iterable then return false,"tile data not iterable ("..type(tiles)..")" end
 local function mapped(t,x,y)
  local kind=type(t)
  return(kind=="userdata"or kind=="table")and t.x==x and t.y==y and type(t.fg)=="number"and type(t.bg)=="number"
 end
 local seen,total={},0
 for _,t in iterator,state,first do
  local kind=type(t)
  if kind=="userdata"or kind=="table"then
   local x,y=t.x,t.y
   if type(x)=="number"and type(y)=="number"and x%1==0 and y%1==0 and x>=0 and y>=0 and x<width and y<height and mapped(t,x,y)then
    local key=y*width+x
    if not seen[key]then seen[key]=true;total=total+1 end
   end
  end
 end
 if total==width*height then return present(n),"world changed during map scan" end
 -- Some native tables omit empty tiles or carry metadata. Check the actual
 -- coordinate lookup before treating enumeration length as a loading failure.
 for y=0,height-1 do for x=0,width-1 do
  if not mapped(w:getTile(x,y),x,y)then return false,"map pending at "..x..","..y.."; enumerated="..total.."/"..(width*height)end
 end end
 return present(n),"world changed during map scan"
 end)
 if not ok then return false,"native world data pending" end
 return complete,reason
end
-- Record only refusals belonging to an actual farm join; storage/cure
-- dialogs and unrelated console/HTTP failures cannot skip a farm.
if Event.variantlist then addEvent(Event.variantlist,function(v)
 local ok,kind,text=pcall(function()return v:get(0):getString(),v:get(1):getString()end)
 local attempt=farmEntryAttempt
 if not ok or kind~="OnConsoleMessage"or type(text)~="string"or not attempt or attempt.world~=FARM then return end
 text=text:gsub("`.",""):gsub("\226\128\153","'")
 local lower=text:lower()
 local level,world=text:upper():match("PLAYERS%s+LOWER%s+THAN%s+LEVEL%s+(%d+)%s+CAN'T%s+ENTER%s+([A-Z0-9]+)")
 if world==attempt.world then entryDenied={world=world,reason="minimum entry level "..level}
 elseif lower:find("you've been banned from that world",1,true)then entryDenied={world=attempt.world,reason="banned by world owner"}end
end)end
local function enter(n,door)
 if REMOTE and name()~=n:upper()then REMOTE:releaseRoot()end
 n=n:upper();door=door or "";expected={world=n,door=door}
 if n~=FARM then farmEntryAttempt=nil;entryDenied=nil end
 local function ready()
  local complete,reason=loaded(n)
  if not complete then return false,reason end
  local t=tile(bot.x,bot.y)
  if door~=""and t and t.fg==6 then return false,"white door; awaiting door ID" end
  return t~=nil
 end
 if synced==n and present(n)then
  local t=tile(bot.x,bot.y)
  if t and(door==""or t.fg~=6)then checkCureArrival();if present(n)then return end end
 end
 local previousPhase=REMOTE.phase or"idle"
 local exitSince
 local attemptSentAt
 local attemptOfflineEpoch=REMOTE.offlineEpoch or 0
 synced=nil;bot.auto_collect=false
 while true do
  local wasOffline=not online()
  REMOTE:checkpoint();waitOnline()
  if wasOffline or attemptOfflineEpoch~=(REMOTE.offlineEpoch or 0)then
   attemptSentAt=nil;farmEntryAttempt=nil;entryDenied=nil;attemptOfflineEpoch=REMOTE.offlineEpoch or 0
  end
  if n==FARM and entryDenied and entryDenied.world==n then
   health(n,"door_failed",entryDenied.reason,{kind="farm"});skipFarm(entryDenied.reason)
  end
  local complete,reason=ready()
  if complete then
   REMOTE:setPhase("world_sync")
   pause(2000)
   if ready()then farmEntryAttempt=nil;entryDenied=nil;synced=n;arrivalEpoch=arrivalEpoch+1;entryFailures[n]=0;clearHealth(n,"door_failed");log("World ready: "..n);REMOTE:setPhase(previousPhase);checkCureArrival();if present(n)then return end end
  end
  local current=name()
  local atTarget=present(n)
  local position=atTarget and tile(bot.x,bot.y)
  local needsDoor=door~=""and position and position.fg==6
  if attemptSentAt and elapsed-attemptSentAt>=10000 and online()and current~=""and current~="EXIT"and tile(bot.x,bot.y)and(not atTarget or needsDoor)then
   entryFailures[n]=(entryFailures[n]or 0)+1;attemptSentAt=nil
   if entryFailures[n]>=5 then
    health(n,"door_failed","Five completed online entry attempts failed; still outside the configured door",{attempts=entryFailures[n],kind=n==FARM and"farm"or"storage"})
    if n==FARM then skipFarm("five failed door-entry attempts")end
   end
  end
  if atTarget and not needsDoor then
   REMOTE:setPhase("world_sync")
   note("Waiting for map: "..n.."; "..tostring(reason).."; position="..bot.x..","..bot.y)
  else
   REMOTE:setPhase("entering_world")
   note("Entry pending: target="..n.."; current="..current.."; "..tostring(reason))
   if current==""or current=="EXIT"then exitSince=exitSince or elapsed else exitSince=nil end
   local nativeReady=not exitSince or elapsed-exitSince>=10000
   if online()and nativeReady and elapsed-warpAt>=math.max(10000,native("warp"))then
    farmEntryAttempt=n==FARM and{world=n}or nil;entryDenied=nil
    bot:warp(n,door);warpAt=elapsed;attemptSentAt=elapsed;attemptOfflineEpoch=REMOTE.offlineEpoch or 0
    log("Warp request: "..n..(door~=""and"|"..door or""))
   end
  end
  if farmEntryAttempt and(not atTarget or needsDoor)then
   listenEvents(1);elapsed=elapsed+1000;REMOTE:advance(1000)
   if not curing and REMOTE.visitAction then error(visitInterrupt,0)end
  else pause(100)end
 end
end
local function guard()
 if REMOTE then REMOTE:checkpoint()end
 waitOnline()
 if expected then enter(expected.world,expected.door)end
end
local function info(id)
 local ok,value=pcall(getInfo,id)
 if ok then return value end
end
local levelSkipNotes={}
local CROP_MIN_LEVEL={[8622]=4,[8623]=4,[8694]=6,[8695]=6,[8700]=8,[8701]=8,[8634]=9,[8635]=9,[8706]=11,[8707]=11}
local function itemLevelAllowed(id)
 local level=bot.level
 local min=CROP_MIN_LEVEL[id]
 if min then
  if type(level)=="number"and level>=min then return true end
  local key="crop:"..tostring(id)..":"..tostring(min)..":"..tostring(level)
  if not levelSkipNotes[key]then
   levelSkipNotes[key]=true
   health(FARM,"level_restricted","Crop item "..tostring(id).." requires bot level "..tostring(min).."; bot level "..tostring(level))
   log("Level skip: item="..tostring(id).." requires bot level "..tostring(min).." bot="..tostring(level))
  end
  return false
 end
 local item=info(id)
 local ok,required=pcall(function()return item and item.level end)
 if ok and type(required)=="number"and type(level)=="number"and(required==0 or required<=level)then return true end
 local key=tostring(id)..":"..tostring(required)..":"..tostring(level)
 if not levelSkipNotes[key]then
  levelSkipNotes[key]=true
  health(FARM,"level_restricted","Item "..tostring(id).." requires level "..tostring(required).."; bot level "..tostring(level))
  log("Level skip: item="..tostring(id).." requires="..tostring(required).." bot="..tostring(level))
 end
 return false
end
local function cropLevelAllowed()return itemLevelAllowed(BLOCK)and itemLevelAllowed(SEED)end
local function open(t)
 if not t then return false end
 if t.fg==0 or t.fg==6 or treePairs[t.fg]then return true end
 local item=info(t.fg)
 return item and item.collision_type==0
end
local function walk(x,y,stillNeeded)
 guard()
 local destination=name()
 local sentEpoch,previous,stalledSince
 local function needed()
  return present(destination)and open(tile(x,y))and(not stillNeeded or stillNeeded())
 end
 while true do
  guard()
  if not needed()then return false end
  if bot.x==x and bot.y==y then clearHealth(destination,"no_path");return true end
  if sentEpoch~=arrivalEpoch then
   -- GAUT clears its saved path on reconnect; Wheat resubmits native movement.
   -- A world restore cancels the old path, even when its world name is equal.
   local snapshot=arrivalEpoch
   local path=bot:getPath(x,y)
   guard()
   if not needed()then return false end
   if snapshot==arrivalEpoch then
    if not path or #path==0 then
     if destination==FARM then health(FARM,"no_path","No path to work position "..x..","..y)end
     note("No path in "..destination.." to "..x..","..y);return false
    end
    local resuming=sentEpoch~=nil
    bot:findPath(x,y);sentEpoch=snapshot
    previous=bot.x..":"..bot.y;stalledSince=elapsed
    if resuming then note("Movement resumed after reconnect: "..destination.." -> "..x..","..y)end
   else
    pause(100) -- recompute a path from the newly synchronized position
   end
  else
   local position=bot.x..":"..bot.y
   if position~=previous then previous=position;stalledSince=elapsed end
   if elapsed-stalledSince>=math.max(2000,native("move")*6)then
    note("Path stalled in "..destination..": "..bot.x..","..bot.y.." -> "..x..","..y)
    return false
   end
   pause(100)
  end
 end
end
local function approach(x,y,stillNeeded)
 guard()
 if stillNeeded and not stillNeeded()then return false end
 if math.max(math.abs(bot.x-x),math.abs(bot.y-y))<=2 then return true end
 local spots={{x=x,y=y}}
 for dy=-2,2 do for dx=-2,2 do
  if dx~=0 or dy~=0 then spots[#spots+1]={x=x+dx,y=y+dy}end
 end end
 for _,p in ipairs(spots)do
  if stillNeeded and not stillNeeded()then return false end
  if open(tile(p.x,p.y))and walk(p.x,p.y,stillNeeded)then return true end
 end
 return false
end
local function objectTile(o)
 local x=o.x/32
 return x%1>0.5 and math.ceil(x)or math.floor(x),math.floor(o.y/32)
end
local function nativeEntries(raw)
 local out={}
 local kind=type(raw)
 if kind~="table"and kind~="userdata"then return nil end
 local iterable,iterator,state,first=pcall(pairs,raw)
 if iterable then
  for _,value in iterator,state,first do out[#out+1]=value end
  if #out>0 then return out end
 end
 local ok,n=pcall(function()return #raw end)
 if not ok or type(n)~="number"then return iterable and out or nil end
 local ok0,v=pcall(function()return raw[0]end)
 local base=ok0 and v~=nil and 0 or 1
 for i=base,base+n-1 do
  local good,value=pcall(function()return raw[i]end)
  if good and value~=nil then out[#out+1]=value end
 end
 return out
end
local function storageObjects()
 local ok,objects=pcall(function()return bot:getWorld():getObjects()end)
 if not ok or objects==nil then return nil end
 return nativeEntries(objects)
end
local function tileItemCount(x,y,id)
 local objects=storageObjects();if not objects then return nil end
 local total=0
 for _,o in ipairs(objects)do
  if o and o.id==id and type(o.x)=="number"and type(o.y)=="number"then
   local ox,oy=objectTile(o)
   if ox==x and oy==y then total=total+(o.count or 1)end
  end
 end
 return total
end
local function occupancy()
 local world=activeStorage and activeStorage.world and activeStorage.world:upper()
 if not world or not present(world)or not loaded(world)then return nil end
 local objects=storageObjects();if not objects then return nil end
 local cells={}
 for _,o in ipairs(objects)do
  if o and type(o.x)=="number"and type(o.y)=="number"then
   local x,y=objectTile(o);local k=x..":"..y
   local cell=cells[k]or{total=0,stacks=0};cells[k]=cell
   cell.total=cell.total+(o.count or 1);cell.stacks=cell.stacks+1
  end
 end
 return cells
end
local function capacity(x,y,cells)
 if not present(activeStorage.world:upper())or synced~=activeStorage.world:upper()then return nil,"world not synchronized" end
 local t,s=tile(x,y),tile(x-1,y)
 if not t or not s then return nil,"missing tile" end
 -- Dropping/moving is not building: native getPath determines movement.
 -- Keep live world, foreground, capacity and exact-position checks.
 if t.fg~=0 then return 0,"occupied target" end
 if s.fg~=0 then return 0,"occupied stand" end
 local scanned=cells or occupancy()
 if not scanned then return nil,"storage scan pending" end
 local occ=scanned[x..":"..y]or{total=0,stacks=0}
 if occ.stacks>=20 or occ.total>=4000 then return 0,"full tile" end
 return 4000-occ.total,"available"
end
local function advance()
 cursor.x=cursor.x+1
 local w=bot:getWorld()
 if cursor.x>math.min(activeStorage.end_x,w.x-1)then cursor.x=activeStorage.start_x;cursor.y=cursor.y-1 end
end
local function resetCursor()cursor.x=activeStorage.start_x;cursor.y=activeStorage.start_y end
local function sendDrop(id,x,y,keep)
 keep=keep or 0
 guard();bot.auto_collect=false
 if not present(activeStorage.world:upper())or bot.x~=x-1 or bot.y~=y then return false end
 local cells=occupancy()
 local room=capacity(x,y,cells)
 if not room or room<=0 or count(id)<=keep then return false end
 bot:setDirection(false)
 -- Recheck after facing. No facing sleep, no drop at the entry or an old position.
 if not present(activeStorage.world:upper())or bot.x~=x-1 or bot.y~=y then return false end
 cells=occupancy()
 room=capacity(x,y,cells)
 if not room or room<=0 then return false end
 local before=count(id);local amount=math.min(before-keep,room)
 if amount<=0 then return false end
 local tries=(pendingDrop and pendingDrop.id==id and pendingDrop.x==x and pendingDrop.y==y)and((pendingDrop.tries or 1)+1)or 1
 pendingDrop={id=id,x=x,y=y,before=before,keep=keep,sent=elapsed,tries=tries,tileBefore=tileItemCount(x,y,id) or 0}
 log("Drop request: item="..id.." amount="..amount.." world="..name().." target="..x..","..y.." bot="..bot.x..","..bot.y)
 bot:drop(id,amount)
 return true
end
local function purchasedShopItem(id)
 local purchase=purchaseSettings()
 if not purchase or purchase.key=="grow_spray"then return false end
 for _,item in ipairs(purchaseItems(purchase))do if item==id then return true end end
 return false
end
local function customPackKeep(id)
 local list=CONFIG.pack_drops
 if not list or list.enabled~=true or id==SEED or id==BLOCK or id==CUTTING or id==GROW_SPRAY or id==18 or id==32 or id==112 then return end
 if purchasedShopItem(id)then return end
 for _,row in ipairs(list.items or{})do
  if row.item_id==id and row.enabled==true and type(row.keep)=="number"and row.keep%1==0 and row.keep>=0 and row.keep<=200 then return row.keep end
 end
end
local function shopStorage()
 local shop=CONFIG.shop_storage
 if type(shop)~="table"or type(shop.world)~="string"or shop.world==""then return end
 if CONFIG.pack_storage and shop.world:upper()==tostring(CONFIG.pack_storage.world or ""):upper()then return end
 return shop
end
local function dropItem(id,keep,custom)
 local customKeep;if custom==true then customKeep=customPackKeep(id)end
 local shop=shopStorage()
 assert((id==SEED and activeStorage==seedStorage)
  or((id==CUTTING or id==GROW_SPRAY)and activeStorage==CONFIG.pack_storage)
  or(customKeep~=nil and activeStorage==CONFIG.pack_storage)
  or(custom=="shop" and shop and activeStorage==shop and purchasedShopItem(id)),"Unauthorized stored item")
 keep=math.max(keep or 0,customKeep or 0)
 while count(id)>keep or pendingDrop do
  enter(activeStorage.world,activeStorage.door);bot.auto_collect=false
  if pendingDrop then
   local p=pendingDrop
   -- Confirm only from inventory findItem. Floating stacks still gate tile room,
   -- but another bot's drop on the same tile must not count as this receipt.
   if count(p.id)<p.before then
    if type(REMOTE.storageReceipt)=="function"then REMOTE:storageReceipt(name(),p.id,math.max(0,p.before-count(p.id)),"drop")end
    clearHealth(name(),"storage_blocked")
    log("Drop confirmed: item="..p.id.." carried="..count(p.id))
    pendingDrop=nil
   elseif elapsed-p.sent<math.max(500,native("drop"))then
    pause(100)
   else
    local tileNow=tileItemCount(p.x,p.y,p.id)
    local room=capacity(p.x,p.y)
    if room==nil then pause(500)
    elseif room<=0 then pendingDrop=nil;advance()
    elseif type(tileNow)=="number"and type(p.tileBefore)=="number"and tileNow>p.tileBefore
     and elapsed-p.sent<math.max(1500,native("drop")*3)then
     pause(100) -- objects arrived first; keep waiting for findItem
    elseif(p.tries or 1)>=3 then
     log("Drop unconfirmed: item="..p.id.." carried="..count(p.id).." target="..p.x..","..p.y.."; next tile")
     pendingDrop=nil;advance()
    elseif walk(p.x-1,p.y)then
     if count(p.id)<p.before then pendingDrop=nil
     else sendDrop(p.id,p.x,p.y,p.keep)end
    elseif count(p.id)>=p.before then
     pendingDrop=nil;advance()
    end
    if pendingDrop then pause(100)end
   end
  elseif count(id)>keep then
   local cells=occupancy()
   if not cells then
    note("Storage scan waiting for loaded "..activeStorage.world:upper().." world; current="..name())
    pause(500)
   else
    local found=false
    local rejected={};local firstReason
    local function reject(reason,x,y)
     rejected[reason]=(rejected[reason]or 0)+1
     if not firstReason then firstReason=reason.." at "..x..","..y end
    end
    while cursor.y>=activeStorage.min_y do
     local x,y=cursor.x,cursor.y
     local room,reason=capacity(x,y,cells)
     if room and room>0 then
      if walk(x-1,y)then
       if sendDrop(id,x,y,keep)then found=true;break end
       reject("position/tile changed",x,y)
      else reject("no path",x,y)end
     else reject(reason or "unavailable",x,y)end
     advance()
    end
    if not found then
     local reasons={};for reason,n in pairs(rejected)do reasons[#reasons+1]=reason.."="..n end;table.sort(reasons)
     note("Storage drop blocked: item="..id.." carried="..count(id).." world="..name().." | "..table.concat(reasons,", ").." | "..tostring(firstReason))
     health(name(),"storage_blocked","Drop grid full or unreachable: "..table.concat(reasons,", "),{kind="storage"})
     resetCursor();pause(1000)
    end
   end
  end
 end
end
local function dropCustomPackItems()
 -- Custom drops share the cutting / Grow Spray world. Bought store packs use shop storage.
 if activeStorage~=CONFIG.pack_storage or not present(CONFIG.pack_storage.world:upper())then return end
 local list=CONFIG.pack_drops;if not list or list.enabled~=true then return end
 for _,row in ipairs(list.items or{})do
  local keep=customPackKeep(row.item_id)
  if keep~=nil then
   if info(row.item_id)then
    if count(row.item_id)>keep then
     log("Custom pack drop: item="..row.item_id.." keep="..keep)
     dropItem(row.item_id,keep,true)
    end
   else note("Custom pack item unavailable in this client: "..tostring(row.item_id))end
  end
 end
end
local function support(t)return t and(t.fg==SOIL or t.fg==ROOT or t.fg==MATURE)end
local function ready(t)
 if not t or t.fg~=SEED then return false end
 local ok,v=pcall(function()return t.ready end)
 if ok and type(v)=="boolean"then return v end
 return t:canHarvest()==true
end
purchaseSettings=function()
 if REMOTE and REMOTE.remoteConfig and REMOTE.remoteConfig.settings and type(REMOTE.remoteConfig.settings.purchases)=="table"then
  return REMOTE.remoteConfig.settings.purchases
 end
 return CONFIG.purchases or{enabled=true,key="grow_spray",name="5-pack of Grow Spray Fertilizer",item_id=228,price=200,items={228},start_gems=2000,stop_gems=200,interval_ms=1000,receipt_timeout_ms=10000}
end
purchaseItems=function(purchase)
 local items={}
 if type(purchase.items)=="table"then for _,id in ipairs(purchase.items)do if type(id)=="number"then items[#items+1]=id end end end
 if #items==0 then items[1]=purchase.item_id or GROW_SPRAY end
 return items
end
local function purchaseCount(purchase)
 local n=0
 for _,id in ipairs(purchaseItems(purchase))do n=n+count(id)end
 return n
end
local function purchaseCanCollect(purchase)
 for _,id in ipairs(purchaseItems(purchase))do
  if bot:getInventory():canCollect(id)then return true end
 end
 return false
end
local function purchaseLabel(purchase)
 return purchase.name or purchase.key or "store pack"
end
local function dropPurchasedPackItems(purchase)
 purchase=purchase or purchaseSettings()
 if purchase.key=="grow_spray"then
  if count(GROW_SPRAY)>0 and activeStorage==CONFIG.pack_storage then
   log("Grow Spray to pack storage: "..count(GROW_SPRAY))
   dropItem(GROW_SPRAY,0)
  end
  return
 end
 local shop=shopStorage()
 if not shop or activeStorage~=shop then return end
 for _,id in ipairs(purchaseItems(purchase))do
  if id~=SEED and id~=BLOCK and id~=CUTTING and id~=GROW_SPRAY and count(id)>0 then
   log(purchaseLabel(purchase).." to shop storage: item="..id.." carried="..count(id))
   dropItem(id,0,"shop")
  end
 end
end
local function updateSprayPurchase()
 if not sprayPurchase then return end
 local purchase=purchaseSettings()
 local gems=bot.gem_count
 if type(gems)=="number"and gems<=sprayPurchase.gems-(purchase.price or 200)then sprayPurchase.gemsConfirmed=true end
 if purchaseCount(purchase)>sprayPurchase.items then sprayPurchase.itemsConfirmed=true end
 if sprayPurchase.gemsConfirmed and sprayPurchase.itemsConfirmed then sprayPurchase=nil end
end
local function buyGrowSpray()
 updateSprayPurchase()
 local purchase=purchaseSettings()
 if not purchase.enabled then return end
 local function inStorage()
  if purchase.key=="grow_spray"then
   return synced==name()and(present(seedStorage.world:upper())or present(CONFIG.pack_storage.world:upper()))
  end
  local shop=shopStorage()
  return shop and synced==name()and present(shop.world:upper())
 end
 if not inStorage()then return end
 local bought=0
 while inStorage()do
  guard();bot.auto_collect=false
  if not inStorage()then return end
  purchase=purchaseSettings()
  if not purchase.enabled then return end
  local wasPending=sprayPurchase~=nil
  updateSprayPurchase()
  if wasPending and not sprayPurchase then bought=bought+1 end
  if sprayPurchase then
   if elapsed-sprayPurchase.sent>=(purchase.receipt_timeout_ms or 10000)then
    local state="no gem/item update"
    if sprayPurchase.gemsConfirmed then state="gems deducted; pack items not received"
    elseif sprayPurchase.itemsConfirmed then state="item received; gem deduction not confirmed"end
    log(purchaseLabel(purchase).." purchase pending: "..state.."; stop buying this visit")
    -- A rejected/unanswered request must not silently block all future visits.
    -- Partial receipts remain pending to avoid buying twice after spending gems.
    if not sprayPurchase.gemsConfirmed and not sprayPurchase.itemsConfirmed then sprayPurchase=nil end
    return
   end
   pause(100) -- observe this single request; do not resend while waiting
  else
   local gems=bot.gem_count
   if type(gems)~="number"then log(purchaseLabel(purchase).." skipped: gem_count unavailable");return end
   if not sprayBuying then
    if gems<(purchase.start_gems or 2000)then return end
    sprayBuying=true
   end
   if gems<(purchase.stop_gems or purchase.price or 200)then
    sprayBuying=false
    if bought>0 then log(purchaseLabel(purchase).." buying finished: "..bought.." confirmed; gems="..gems)end
    return
   end
   local dropWorld=purchase.key=="grow_spray" and CONFIG.pack_storage or shopStorage()
   if dropWorld and activeStorage==dropWorld and present(dropWorld.world:upper())then
    for _,id in ipairs(purchaseItems(purchase))do
     if count(id)>=200 then
      updateSprayPurchase()
      log(purchaseLabel(purchase).." stack full: store "..count(id).." of item "..id)
      dropItem(id,0,purchase.key=="grow_spray" and nil or "shop")
     end
    end
   end
   if not purchaseCanCollect(purchase)then
    log(purchaseLabel(purchase).." skipped: pack items full/no backpack room; gems="..gems);return
   end
   -- One request per second at most; receipt checks never add delays to farm/PNB.
   if lastSprayBuy and elapsed-lastSprayBuy<(purchase.interval_ms or 1000)then pause((purchase.interval_ms or 1000)-(elapsed-lastSprayBuy))end
   guard()
   if not inStorage()then return end
   gems=bot.gem_count
   if type(gems)~="number"or gems<(purchase.stop_gems or purchase.price or 200)or gems<(purchase.price or 200)or not purchaseCanCollect(purchase)then return end
   sprayPurchase={gems=gems,items=purchaseCount(purchase),sent=elapsed}
   lastSprayBuy=elapsed
   if REMOTE then REMOTE:setPhase("buying")end
   bot:buy(purchase.key)
   log(purchaseLabel(purchase).." requested in "..name()..": gems="..gems.."; price="..(purchase.price or 200).."; key="..tostring(purchase.key))
   -- The update function clears only after both receipt fields are observed.
   updateSprayPurchase()
   if not sprayPurchase then bought=bought+1 end
  end
 end
end

local function farm()
 enter(FARM,FARM_DOOR)
 bot.collect_range=CONFIG.collect_range;bot.collect_all=true;bot.ignore_gems=CONFIG.ignore_gems==true;bot.auto_collect=true
end
local function toStore(destination,id,keep)
 if count(id)<=keep then return false end
 if REMOTE then REMOTE:releaseRoot();REMOTE:setPhase("storing")end
 activeStorage=destination
 cursor=storageCursors[destination]
 if not cursor then cursor={x=destination.start_x,y=destination.start_y};storageCursors[destination]=cursor end
 bot.auto_collect=false
 enter(destination.world,destination.door)
 if destination~=CONFIG.pack_storage then buyGrowSpray()end
 log("Store item="..id.." carried="..count(id).." keep="..keep.." destination="..destination.world)
 dropItem(id,keep)
 if destination==CONFIG.pack_storage then
  -- Cuttings world keeps Grow Spray and custom drops. Bought store packs use shop storage.
  if count(GROW_SPRAY)>0 then
   updateSprayPurchase()
   log("Grow Spray to pack storage: "..count(GROW_SPRAY))
   dropItem(GROW_SPRAY,0)
  end
  if purchaseSettings().key=="grow_spray"then buyGrowSpray()end
  if count(GROW_SPRAY)>0 then
   updateSprayPurchase()
   log("Purchased Grow Spray to pack storage: "..count(GROW_SPRAY))
   dropItem(GROW_SPRAY,0)
  end
  dropCustomPackItems()
 end
 if REMOTE then REMOTE:setPhase("storing");REMOTE:storage(destination.world)end
 return true
end
local function carryingCustomItems()
 local list=CONFIG.pack_drops
 if list and list.enabled==true then
  for _,row in ipairs(list.items or{})do
   local keep=customPackKeep(row.item_id)
   if keep~=nil and count(row.item_id)>keep then return true end
  end
 end
 return false
end
local function carryingShopItems()
 local purchase=purchaseSettings()
 if purchase.key~="grow_spray"then
  for _,id in ipairs(purchaseItems(purchase))do
   if id~=SEED and id~=BLOCK and id~=CUTTING and id~=GROW_SPRAY and count(id)>0 then return true end
  end
 end
 return false
end
local function storeCuttingStorage()
 if count(CUTTING)<=0 and not carryingCustomItems()then return false end
 if count(CUTTING)>0 then
  log("Root cuttings to pack storage: "..count(CUTTING))
  return toStore(CONFIG.pack_storage,CUTTING,0)
 end
 if REMOTE then REMOTE:releaseRoot();REMOTE:setPhase("storing")end
 activeStorage=CONFIG.pack_storage
 cursor=storageCursors[CONFIG.pack_storage]
 if not cursor then cursor={x=CONFIG.pack_storage.start_x,y=CONFIG.pack_storage.start_y};storageCursors[CONFIG.pack_storage]=cursor end
 bot.auto_collect=false
 enter(CONFIG.pack_storage.world,CONFIG.pack_storage.door)
 if count(GROW_SPRAY)>0 then
  updateSprayPurchase()
  log("Grow Spray to pack storage: "..count(GROW_SPRAY))
  dropItem(GROW_SPRAY,0)
 end
 if purchaseSettings().key=="grow_spray"then buyGrowSpray()end
 if count(GROW_SPRAY)>0 then
  updateSprayPurchase()
  log("Purchased Grow Spray to pack storage: "..count(GROW_SPRAY))
  dropItem(GROW_SPRAY,0)
 end
 dropCustomPackItems()
 if REMOTE then REMOTE:setPhase("storing");REMOTE:storage(CONFIG.pack_storage.world)end
 return true
end
local function storeShopPack()
 local shop=shopStorage()
 if not shop then
  if carryingShopItems() or purchaseSettings().key~="grow_spray"then
   note("Shop storage missing or same as cuttings; bought store packs wait")
  end
  return false
 end
 if REMOTE then REMOTE:releaseRoot();REMOTE:setPhase("storing")end
 activeStorage=shop
 cursor=storageCursors[shop]
 if not cursor then cursor={x=shop.start_x,y=shop.start_y};storageCursors[shop]=cursor end
 bot.auto_collect=false
 enter(shop.world,shop.door)
 dropPurchasedPackItems()
 if purchaseSettings().key~="grow_spray"then buyGrowSpray()end
 dropPurchasedPackItems()
 if REMOTE then REMOTE:setPhase("storing");REMOTE:storage(shop.world)end
 return true
end
local function storeProfits(returnToWork)
 local seedTrip=count(SEED)>=CONFIG.seed_store_at
 local cuttingTrip=count(CUTTING)>=CONFIG.cutting_store_at or(seedTrip and count(CUTTING)>0) or carryingCustomItems()
 local shopTrip=carryingShopItems()
 if not seedTrip and not cuttingTrip and not shopTrip then return false end
 if seedTrip then
  local keep=math.max(CONFIG.seed_reserve,count(SEED)-CONFIG.seed_store_batch)
  log("Seed profit: store "..(count(SEED)-keep).."; retain "..keep)
  toStore(seedStorage,SEED,keep)
 end
 if cuttingTrip then storeCuttingStorage() end
 if carryingShopItems() or (purchaseSettings().enabled and purchaseSettings().key~="grow_spray" and (seedTrip or cuttingTrip or shopTrip)) then
  storeShopPack()
 end
 if returnToWork~=false then if returnToWork then returnToWork()else farm()end end
 return true
end
local function liveObject(oid,id)
 local w=bot:getWorld()
 local ok,o=pcall(function()return w:getObject(oid)end)
 if ok then if o and o.oid==oid and o.id==id then return o end;return end
 -- Compatibility for older exposed world APIs and the offline fixtures.
 local objects=w:getObjects()
 o=objects[oid];if o and o.oid==oid and o.id==id then return o end
 for _,candidate in pairs(objects)do if candidate.oid==oid and candidate.id==id then return candidate end end
end
local function collectFarmItem(id)
 farm()
 local candidates={}
 for _,o in pairs(bot:getWorld():getObjects())do
  if o.id==id then candidates[#candidates+1]={oid=o.oid,distance=(o.x/32-bot.x)^2+(o.y/32-bot.y)^2}end
 end
 table.sort(candidates,function(a,b)return a.distance<b.distance end)
 for _,candidate in ipairs(candidates)do
  if count(id)>=200 or not bot:getInventory():canCollect(id)then return end
  local function needed()
   return present(FARM)and count(id)<200 and bot:getInventory():canCollect(id)and liveObject(candidate.oid,id)~=nil
  end
  local o=liveObject(candidate.oid,id)
  if o then
   local dx,dy=o.x/32-bot.x,o.y/32-bot.y
   local reached=dx*dx+dy*dy<=100 -- collect directly within the native range
   if not reached then local x,y=objectTile(o);reached=approach(x,y,needed)end
   if reached then
    farm();guard();o=liveObject(candidate.oid,id)
    if o and needed()then
     dx,dy=o.x/32-bot.x,o.y/32-bot.y
     if dx*dx+dy*dy<=100 then bot:collectObject(o.oid,10);delay("collect")end
    end
   end
  end
 end
end
local function fetchSeeds()
 if not cropLevelAllowed()then return false end
 if count(SEED)>0 then seedStockEmpty=false;return true end
 if count(BLOCK)>0 then return false end -- PNB carried blocks before an external refill
 if seedStockEmpty then return false end
 -- Recover this crop's floating seeds before checking external stock.
 collectFarmItem(SEED)
 if count(SEED)>0 then return true end
 collectFarmItem(BLOCK)
 if count(BLOCK)>0 then return false end
 if REMOTE then REMOTE:releaseRoot();REMOTE:setPhase("taking_seed")end
 bot.auto_collect=false
 enter(seedStorage.world,seedStorage.door)
 buyGrowSpray()
 while count(SEED)==0 do
  guard();bot.auto_collect=false
  enter(seedStorage.world,seedStorage.door)
  local stacks={}
  for _,o in pairs(bot:getWorld():getObjects())do if o.id==SEED then stacks[#stacks+1]=o end end
  if #stacks==0 then
   seedStockEmpty=true
   health(FARM,"empty_stock","Seed storage "..seedStorage.world.." has no matching seeds")
   log("Seed storage empty for "..SEED.."; finish available farm work, then next farm")
   farm();return false
  elseif not bot:getInventory():canCollect(SEED)then
   note("Seed refill waits for inventory space: "..SEED);pause(1000)
  else
   for _,o in ipairs(stacks)do
    guard()
    if count(SEED)>0 then break end
    local x,y=objectTile(o)
    if approach(x,y)then
     guard();local dx,dy=o.x/32-bot.x,o.y/32-bot.y
     if dx*dx+dy*dy<=100 then
      bot:collectObject(o.oid,10);delay("collect")
      local at=elapsed;while count(SEED)==0 and elapsed-at<1000 do guard();pause(100)end
     end
    end
   end
   if count(SEED)==0 then note("Seed pickup pending/unreachable; rescanning "..SEED);pause(500)end
  end
 end
 log("Seed refill complete: "..SEED.." carried="..count(SEED))
 if type(REMOTE.storageReceipt)=="function"then REMOTE:storageReceipt(seedStorage.world,SEED,count(SEED),"pickup")end
 clearHealth(FARM,"empty_stock")
 seedStockEmpty=false;farm();return true
end

local function close(x,y)return math.max(math.abs(bot.x-x),math.abs(bot.y-y))<=2 end
local function harvestRoot(x,y,anchor)
 if not itemLevelAllowed(MATURE)then return false end
 if REMOTE and REMOTE.rootReady and not REMOTE:rootReady(FARM,x,y)then return false end
 -- Reuse the tree batch's anchor above the roots. Never path into a solid root.
 anchor=anchor or x
 if math.abs(anchor-x)>2 then return false end
 for attempt=1,(CONFIG.roots and CONFIG.roots.max_hits or 4)do
  if not itemLevelAllowed(MATURE)then return false end
  farm()
  local t,above=tile(x,y),tile(x,y-1)
  if not t or t.fg~=MATURE then return true end
  if not above or above.fg~=0 then return false end
  if count(CUTTING)>=CONFIG.cutting_store_at then storeProfits()end
  if bot.x~=anchor or bot.y~=y-1 then
   if not walk(anchor,y-1)then return false end
  end
  guard();t,above=tile(x,y),tile(x,y-1)
  if not t or t.fg~=MATURE then return true end
  if not above or above.fg~=0 or not access(x,y)or not close(x,y)or not itemLevelAllowed(t.fg)then return false end
  if REMOTE then
   if not REMOTE:beginRoot(FARM,x,y)then return false end
   -- The HTTP exchange can deliver a tile update: reread AFTER ownership checks.
   guard();if not REMOTE:authorizeRoot()then return false end
   t,above=tile(x,y),tile(x,y-1)
   if not t or t.fg~=MATURE then return true end
   if not above or above.fg~=0 or not access(x,y)or not close(x,y)or not itemLevelAllowed(t.fg)then return false end
   REMOTE:setPhase("harvesting_root")
  end
  local sent=elapsed
  bot:hit(x,y);delay("hit")
  if REMOTE then
   local ping=0;pcall(function()ping=bot:getPing()end)
   if type(ping)~="number"then ping=0 end
   local sync=math.max(CONFIG.roots.hit_sync_ms,math.min(3000,ping*2))
   if elapsed-sent<sync then pause(sync-(elapsed-sent))end
  end
 end
 farm();local live=tile(x,y)
 if live and live.fg==MATURE then note("Mature root unchanged after 4 hits: "..x..","..y.."; revisit next pass");return false end
 return true
end
local function plotLevelAllowed(t,s)
 return cropLevelAllowed()and(not s or s.fg~=MATURE or itemLevelAllowed(MATURE))
end
local function plotMoveNeeded(x,y,plantOnly)
 if not present(FARM)or not REMOTE:authorizeTile(FARM,x,y,"move")then return false end
 local t,s=tile(x,y),tile(x,y+1)
 if not t or not support(s)or not access(x,y)or not plotLevelAllowed(t,s)then return false end
 if t.fg==SEED then return not plantOnly and ready(t)and count(BLOCK)<200 end
 if t.fg~=0 then return false end
 if s.fg==MATURE then
  return access(x,y+1)and(not REMOTE or not REMOTE.rootReady or REMOTE:rootReady(FARM,x,y+1))
 end
 return not(seedStockEmpty and count(SEED)==0)
end
local function plotService(x,y,anchor,plantOnly)
 if not REMOTE:authorizeTile(FARM,x,y,"move")then return false end
 if not cropLevelAllowed()then return false end
 if REMOTE then REMOTE:setPhase(plantOnly and "planting"or "harvesting_tree")end
 farm()
 local t,s=tile(x,y),tile(x,y+1)
 if not t or not support(s)or not access(x,y)or(t.fg~=0 and t.fg~=SEED)or not plotLevelAllowed(t,s)then return false end
 if t.fg==0 and s.fg==MATURE and not access(x,y+1)then return false end
 if t.fg==0 and s.fg==MATURE and REMOTE and REMOTE.rootReady and not REMOTE:rootReady(FARM,x,y+1)then return false end
 if plantOnly and t.fg==SEED then return true end
 if t.fg==SEED and not ready(t)then return false end
 -- Empty planting-only work needs seeds before movement. A mature root is
 -- still real harvest work and may be approached without planting stock.
 if t.fg==0 and s.fg~=MATURE and count(SEED)==0 then
  if not fetchSeeds()then return false end
  farm();t,s=tile(x,y),tile(x,y+1)
  if not t or not support(s)or not access(x,y)or(t.fg~=0 and t.fg~=SEED)or not plotLevelAllowed(t,s)then return false end
  if plantOnly and t.fg==SEED then return true end
  if t.fg==SEED and not ready(t)then return false end
 end
 if not walk(anchor,y,function()return plotMoveNeeded(x,y,plantOnly)end)then return false end
 while true do
  farm();t,s=tile(x,y),tile(x,y+1)
  if not t or not support(s)or not access(x,y)or not close(x,y)or not plotLevelAllowed(t,s)then return false end
  if t.fg==SEED then
   if plantOnly or not ready(t)then return true end
   if count(BLOCK)>=pnbLimit()then return false end
   if not itemLevelAllowed(t.fg)or not cropLevelAllowed()then return false end
   if not REMOTE:authorizeTile(FARM,x,y,"harvest")then return false end
   farm();t,s=tile(x,y),tile(x,y+1)
   if not t or t.fg~=SEED or not ready(t)or not support(s)or not access(x,y)or not close(x,y)or not cropLevelAllowed()then return false end
   bot:hit(x,y);delay("harvest")
   -- Re-read both tiles after every hit. No planting before root maturity is checked.
  elseif t.fg==0 then
   if s.fg==MATURE then
    if not harvestRoot(x,y+1,anchor)then return false end
    farm();t,s=tile(x,y),tile(x,y+1)
    if not t or t.fg~=0 or not support(s)or s.fg==MATURE then return false end
    if not walk(anchor,y,function()return plotMoveNeeded(x,y,plantOnly)end)then return false end
   end
   if count(SEED)==0 then
    if not fetchSeeds()then return false end
    if not walk(anchor,y,function()return plotMoveNeeded(x,y,plantOnly)end)then return false end
   end
   farm();t,s=tile(x,y),tile(x,y+1)
   if not t or t.fg~=0 or not support(s)or s.fg==MATURE or not access(x,y)or not close(x,y)then return false end
   if REMOTE then REMOTE:setPhase("planting")end
   if not cropLevelAllowed()then return false end
   if not REMOTE:authorizeTile(FARM,x,y,"plant")then return false end
   farm();t,s=tile(x,y),tile(x,y+1)
   if not t or t.fg~=0 or not support(s)or s.fg==MATURE or not access(x,y)or not close(x,y)or count(SEED)==0 or not cropLevelAllowed()then return false end
   bot:place(x,y,SEED);delay("plant")
  else return false end
 end
end
local function scanPlots(stage)
 if not cropLevelAllowed()then return{},0 end
 farm();local result,empty={},0
 local checked,allowed=0,0;scanDenied=false
 local scanWorld,scanEpoch,offlineEpoch=FARM,arrivalEpoch,REMOTE.offlineEpoch or 0
 local summary={world=FARM,item_id=BLOCK,trees=0,ready=0,growing=0,empty=0,mature_roots=0,timing_samples=0,stage=stage or"scan"}
 local duration=GROW_TIMES[BLOCK]
 local remainingTotal,firstReady,lastReady=0,nil,nil
 -- getTiles() owns native userdata, not durable Lua records. Protect iterator
 -- advancement AND every field/method lookup; publish only a complete scan.
 -- There are no sleeps, checkpoints or HTTP calls inside this native-read section.
 local ok,err=pcall(function()
  if not present(scanWorld)then error(scanInterrupt,0)end
  local w=bot:getWorld();local width,height=w.x,w.y
  if type(width)~="number"or type(height)~="number"or width<=0 or height<=0 then error(scanInterrupt,0)end
  local collection=w:getTiles();if collection==nil then error(scanInterrupt,0)end
  local seen,total={},0
  local function inspect(raw)
   local kind=type(raw);if kind~="table"and kind~="userdata"then return end
   local x,sy=raw.x,raw.y
   if type(x)~="number"or type(sy)~="number"then return end -- collection metadata
   if x%1~=0 or sy%1~=0 or x<0 or sy<0 or x>=width or sy>=height then error(scanInterrupt,0)end
   local key=sy*width+x;if seen[key]then return end
   local fg=raw.fg;if type(fg)~="number"then error(scanInterrupt,0)end
   seen[key]=true;total=total+1
   if total%128==0 and not present(scanWorld)then error(scanInterrupt,0)end
   -- Copy primitive values immediately; no native tile/extra escapes this scan.
   local s={x=x,y=sy,fg=fg}
   if fg==SEED then
    summary.trees=summary.trees+1
    if ready(raw)then summary.ready=summary.ready+1
    else
     summary.growing=summary.growing+1
     local readable,age=pcall(function()local extra=raw:getExtra();return extra and extra.growth end)
     if not readable and tostring(age):find("Access Violation",1,true)then error(scanInterrupt,0)end
     if duration and readable and type(age)=="number"and age>=0 and age<duration then
      local left=math.ceil(duration-age)
      summary.timing_samples=summary.timing_samples+1;remainingTotal=remainingTotal+left
      firstReady=firstReady and math.min(firstReady,left)or left
      lastReady=lastReady and math.max(lastReady,left)or left
     end
    end
   elseif fg==MATURE then summary.mature_roots=summary.mature_roots+1 end
   local y=sy-1
   if y>=0 and support(s)then
    local rawAbove=w:getTile(x,y);if not rawAbove then error(scanInterrupt,0)end
    local t={fg=rawAbove.fg};if type(t.fg)~="number"then error(scanInterrupt,0)end
    if t.fg==0 then summary.empty=summary.empty+1 end
    if t.fg==0 or t.fg==SEED then
     checked=checked+1
     local value=w:hasAccess(x,y)
     local accessible=value==true or value==1 or value==2
     if accessible and fg==MATURE then
      value=w:hasAccess(x,sy);accessible=value==true or value==1 or value==2
     end
     if accessible then allowed=allowed+1 end
     if accessible and plotLevelAllowed(t,s)and not(REMOTE.remoteConfig.settings.roots.enabled==false and t.fg==0 and fg==MATURE)then
      if t.fg==0 then empty=empty+1 end
      if t.fg==0 or ready(rawAbove)then result[#result+1]={x=x,y=y}end
     end
    end
   end
  end
  for _,raw in pairs(collection)do inspect(raw)end
  -- Native sparse collections may omit empty tiles. Verify missing coordinates
  -- instead of publishing incomplete counts or mistaking unloaded data for no work.
  if total<width*height then
   for y=0,height-1 do for x=0,width-1 do
    if not seen[y*width+x]then
     local raw=w:getTile(x,y);if not raw or raw.x~=x or raw.y~=y then error(scanInterrupt,0)end
     inspect(raw)
    end
   end end
  end
  if total~=width*height or not present(scanWorld)or arrivalEpoch~=scanEpoch or(REMOTE.offlineEpoch or 0)~=offlineEpoch then error(scanInterrupt,0)end
 end)
 if not ok then
  if err==scanInterrupt or tostring(err):find("Access Violation",1,true)then
   scanDenied=false;visitQueue=nil;error(scanInterrupt,0)
  end
  error(err,0) -- unrelated programming errors remain visible
 end
 scanDenied=checked>0 and allowed==0
 if checked>0 then
  health(FARM,allowed==0 and"no_access"or allowed<checked and"partial_access"or"ok",allowed.." of "..checked.." plots accessible using world:hasAccess(x,y)")
 end
 summary.grow_duration_s=duration
 if summary.timing_samples>0 then
  summary.remaining_avg_s=math.ceil(remainingTotal/summary.timing_samples)
  summary.remaining_min_s=firstReady;summary.remaining_max_s=lastReady
 elseif summary.growing==0 then
  summary.remaining_avg_s=0;summary.remaining_min_s=0;summary.remaining_max_s=0
 end
 if type(REMOTE.farmProgress)=="function"then REMOTE:farmProgress(summary)end
 table.sort(result,function(a,b)if a.y~=b.y then return a.y<b.y end;return a.x<b.x end)
 return result,empty
end
local pnbSlots={}
local homeWorld,homeStand
local pnbPending=false
local function collectOn()
 bot.collect_range=CONFIG.collect_range;bot.collect_all=true;bot.ignore_gems=CONFIG.ignore_gems==true;bot.auto_collect=true
end
local function homeForbidden(n)
 if n==""or n=="EXIT"then return true end
 for _,entry in ipairs(CONFIG.farms)do
  local world=tostring(entry):match("^%s*([^|]+)")
  if world and world:match("^%s*(.-)%s*$"):upper()==n then return true end
 end
 local function matches(destination)return destination and tostring(destination.world or ""):upper()==n end
 if matches(CONFIG.seed_storage)or matches(CONFIG.pack_storage)or matches(CONFIG.shop_storage)then return true end
 for _,destination in pairs(CONFIG.seed_storages or{})do if matches(destination)then return true end end
 return false
end
local function home()
 -- Capture the departure before HTTP/reconnect/cooldown waits can finish a
 -- pending home transition. Otherwise an arrived home becomes its own origin
 -- and is rejected forever. The expected destination also covers late arrivals
 -- immediately before this call while a farm/storage destination remains set.
 local origin=expected and expected.world or name()
 if REMOTE then REMOTE:releaseRoot()end
 if homeWorld and homeForbidden(homeWorld)then homeWorld=nil;homeStand=nil end
 local function resumeKnownHome()
  if homeWorld and present(homeWorld)then
   -- Reuse a fully synchronized arrival while still checking the live world
   -- and position. Every PNB tile/access check remains live; do not construct
   -- a 6000-tile Lua table again before every individual place/punch.
   local w=bot:getWorld()
   local synchronized=synced==homeWorld and w.x and w.y and w.x>0 and w.y>0 and tile(bot.x,bot.y)
   if not synchronized and not loaded(homeWorld)then return false end
   -- Reconnect may finish at home, including its white door. Restore this
   -- destination before movement guards can restore a stale farm destination.
   enter(homeWorld,"");collectOn();REMOTE:setPhase("pnb");return true
  end
  return false
 end
 bot.auto_collect=false
 waitOnline()
 if resumeKnownHome()then return end
 REMOTE:setPhase("going_home")
 while elapsed-warpAt<math.max(10000,native("warp"))do waitOnline();pause(100)end
 if resumeKnownHome()then return end
 -- Online status can precede native login's world initialization. The first
 -- request needs the same non-EXIT and command-state guard as every retry.
 while true do
  waitOnline();REMOTE:checkpoint()
  if resumeKnownHome()then return end
  local current=name()
  if online()and current~=""and current~="EXIT"then break end
  note("Home entry waiting for native world initialization; current="..current)
  pause(100)
 end
 -- A farm is not a /home response. Retry the command after five seconds
 -- even if the current map is incomplete; map completeness gates PNB, not
 -- permission to resend a chat command. Never send during offline/EXIT.
 expected=nil;synced=nil
 bot:say("/home");warpAt=elapsed
 log("/home request sent; departure="..origin)
 local candidate,stableAt
 while true do
  waitOnline()
  local n=name()
  if not homeForbidden(n)and(n~=origin or n==homeWorld)and loaded(n)then
   REMOTE:setPhase("home_sync")
   if candidate~=n then candidate=n;stableAt=elapsed end
   if elapsed-stableAt>=2000 then
    if homeWorld~=n then homeStand=nil end
    homeWorld=n;expected={world=n,door=""};synced=n;arrivalEpoch=arrivalEpoch+1
    log("Home ready: "..n);checkCureArrival();if present(n)then collectOn();REMOTE:setPhase("pnb");return end
   end
  else
   REMOTE:setPhase("going_home")
   candidate=nil;stableAt=nil
   note("Waiting for /home destination; current="..n.."; departure="..origin.."; status="..tostring(bot.status))
   if online()and n~=""and n~="EXIT"and elapsed-warpAt>=5000 then
    guard() -- online/command guards, with no farm-return destination set
    local current=name()
    if online()and current~=""and current~="EXIT"then
     local w=bot:getWorld();local total=0
     local tiles=w:getTiles()
     if tiles~=nil then pcall(function()for _ in pairs(tiles)do total=total+1 end end)end
     local mapSize=(w.x or 0)*(w.y or 0)
     if online()and name()==current then
      bot:say("/home");warpAt=elapsed
      log("/home retry sent; from="..current.."; tiles="..total.."/"..mapSize)
     end
    end
   end
  end
  pause(100)
 end
end

local function useHomePNB()
 -- Every bot/crop uses horizontal five-tile home PNB.
 return true
end

local function pnbWorld()
 if useHomePNB()then home()else farm()end
end
local function pnbCellSafe(x,y)
 local target=tile(x,y)
 return target and(target.fg==0 or target.fg==BLOCK)
  and(target.bg==0 or target.bg==BLOCK)and not support(tile(x,y+1))and access(x,y)
end
local function footprintSafe(p,allowBlocks)
 if not useHomePNB()then
  if not open(tile(p.x,p.y))or not access(p.x,p.y)then return false end
  for dy=-2,2 do if not pnbCellSafe(p.x-1,p.y+dy)then return false end end
  return true
 end
 local standing=tile(p.x,p.y)
 if not standing or(standing.fg~=0 and standing.fg~=6)or not access(p.x,p.y)then return false end
 local floor=tile(p.x,p.y+1)
 local floorInfo=floor and floor.fg~=0 and info(floor.fg)
 -- A clear tile in midair is not a stable stand. Require real solid ground
 -- directly below the bot; background walls and non-solid decorations do not count.
 if(not CONFIG.pnb or CONFIG.pnb.require_ground)and(not floorInfo or floorInfo.collision_type~=1)then return false end
 for dx=-2,2 do
  local x=p.x+dx
  -- Home main doors are walkable; only the five targets above must be empty.
  local lane=tile(x,p.y)
  if not lane or(lane.fg~=0 and lane.fg~=6)or not access(x,p.y)or not pnbCellSafe(x,p.y-1)then return false end
  local target=tile(x,p.y-1)
  if not allowBlocks and(target.fg~=0 or target.bg~=0)then return false end
 end
 return true
end
local function selectPNBStand()
 pnbWorld();pnbSlots={}
 if not useHomePNB()then
  local p=CONFIG.pnb or{farm_x=1,farm_y=2,farm_spacing=6}
  stand={x=p.farm_x,y=p.farm_y+(position-1)*p.farm_spacing}
  if not footprintSafe(stand,true)then note("Farm PNB footprint blocked/protected: 1,"..stand.y);return false end
  for dy=-2,2 do pnbSlots[#pnbSlots+1]={x=stand.x-1,y=stand.y+dy}end
  return true
 end
 local function choose(p,allowBlocks)
  if not footprintSafe(p,allowBlocks)then return false end
  if bot.x~=p.x or bot.y~=p.y then
   local path=bot:getPath(p.x,p.y)
   if not path or #path==0 then return false end
  end
  stand={x=p.x,y=p.y};homeStand=stand
  for dx=-2,2 do pnbSlots[#pnbSlots+1]={x=p.x+dx,y=p.y-1}end
  note("Home PNB stand "..homeWorld.." at "..p.x..","..p.y.."; blocks="..count(BLOCK))
  return true
 end
 if homeStand then
  if choose(homeStand,true)then return true end
  local placed=false
  for dx=-2,2 do local t=tile(homeStand.x+dx,homeStand.y-1);if t and(t.fg==BLOCK or t.bg==BLOCK)then placed=true;break end end
  if placed then note("Pending home PNB tiles must be cleared before choosing another position");pause(1000);return false end
  homeStand=nil
 end
 if bot.x>=2 and bot.x<=bot:getWorld().x-3 and choose({x=bot.x,y=bot.y},false)then return true end
 -- Try the current row first, then scan the loaded home without visiting candidates.
 local currentY=bot.y
 for pass=1,2 do
  for y=1,bot:getWorld().y-1 do
   if (pass==1 and y==currentY)or(pass==2 and y~=currentY)then
    for x=2,bot:getWorld().x-3 do if choose({x=x,y=y},false)then return true end end
   end
  end
 end
 note("Home has no reachable grounded five-tile PNB footprint: "..homeWorld.."; staying home and retrying")
 pause(1000)
 return false
end
local function approachPNBBlock(x,y)
 home()
 if (bot.x~=x or bot.y~=y)and open(tile(bot.x,bot.y))and close(x,y)then return true end
 local candidates={}
 for dy=-2,2 do for dx=-2,2 do
  if dx~=0 or dy~=0 then
   local px,py=x+dx,y+dy
   if open(tile(px,py))then candidates[#candidates+1]={x=px,y=py}end
  end
 end end
 table.sort(candidates,function(a,b)
  return math.abs(a.x-bot.x)+math.abs(a.y-bot.y)<math.abs(b.x-bot.x)+math.abs(b.y-bot.y)
 end)
 for _,p in ipairs(candidates)do
  if walk(p.x,p.y)then
   home()
   if (bot.x~=x or bot.y~=y)and open(tile(bot.x,bot.y))and close(x,y)then return true end
  end
 end
 return false
end
local function clearHomePNBTiles()
 if not itemLevelAllowed(BLOCK)then return false end
 if not useHomePNB()then return end
 while true do
  home()
  local targets={}
  for _,t in pairs(bot:getWorld():getTiles())do
   if t.fg==BLOCK or t.bg==BLOCK then targets[#targets+1]={x=t.x,y=t.y}end
  end
  if #targets==0 then return end
  pnbPending=true
  table.sort(targets,function(a,b)
   return math.abs(a.x-bot.x)+math.abs(a.y-bot.y)<math.abs(b.x-bot.x)+math.abs(b.y-bot.y)
  end)
  local worked=false
  for _,p in ipairs(targets)do
   -- One hit per target per sweep, like FERTILE_ROTATION/DIRT_CAVE_SPLICE.
   -- Re-scan before the next sweep; never finish one block in an inner loop.
   repeat
    home()
    local t=tile(p.x,p.y)
    if not t or(t.fg~=BLOCK and t.bg~=BLOCK)then break end
    -- Background can only be punched if no unrelated foreground covers it.
    if not access(p.x,p.y)or(t.fg~=0 and t.fg~=BLOCK)or not approachPNBBlock(p.x,p.y)then break end
    home();t=tile(p.x,p.y)
    if not t or(t.fg~=BLOCK and not(t.fg==0 and t.bg==BLOCK))or not access(p.x,p.y)
     or(bot.x==p.x and bot.y==p.y)or not open(tile(bot.x,bot.y))or not close(p.x,p.y)then break end
    if not itemLevelAllowed(BLOCK)then return false end
    bot:hit(p.x,p.y);delay("hit");worked=true
   until true
  end
  if not worked then
   note("Home cleanup pending: PNB item "..BLOCK.." blocked/unreachable; staying home")
   pause(500)
  end
 end
end
local function collectPNBOutputs()
 pnbWorld();clearHomePNBTiles();storeProfits(pnbWorld)
 for _,o in pairs(bot:getWorld():getObjects())do
  local x,y=objectTile(o)
  local inFootprint=false
  for _,p in ipairs(pnbSlots)do if p.x==x and p.y==y then inFootprint=true;break end end
  if (o.id==SEED or o.id==BLOCK)and(inFootprint or useHomePNB())then
   pnbPending=true
   if not bot:getInventory():canCollect(o.id)then note("PNB pickup waits for inventory space: "..o.id);return nil end
   if useHomePNB()then
    if not approach(x,y)then note("Home PNB output unreachable at "..x..","..y);return nil end
   elseif not walk(stand.x,stand.y)then return nil end
   pnbWorld()
   if not footprintSafe(stand,true)then return nil end
   local dx,dy=o.x/32-bot.x,o.y/32-bot.y
   if dx*dx+dy*dy<=100 then bot:collectObject(o.oid,10);delay("collect")end
   return false -- re-read inventory/objects before filling another batch or leaving
  end
 end
 return true
end
local function pnb()
 if not itemLevelAllowed(BLOCK)then return false end
 if REMOTE then REMOTE:releaseRoot();REMOTE:setPhase("pnb")end
 -- Clear old placed blocks of this crop even if there are none left carried.
 if useHomePNB()then
  if count(BLOCK)>0 then pnbPending=true end
  home();clearHomePNBTiles()
 end
 if not selectPNBStand()then if not useHomePNB()then farm()end;return false end
 local unchanged=0
 local function finish(ok)
  if not ok and useHomePNB()then
   pnbPending=true
   note("Home PNB pending; retaining job at "..tostring(homeWorld).." instead of returning to farm")
   pause(1000);return false
  end
  clearHomePNBTiles();if not pendingFarmSkip then farm()end;return ok
 end
 while true do
  local worked,changed=false,false
  for phase=1,2 do
   for _,p in ipairs(pnbSlots)do
    pnbWorld()
    if not useHomePNB()then storeProfits(pnbWorld)end
    if not footprintSafe(stand,true)then note("PNB footprint changed/protected");return finish(false)end
    local t=tile(p.x,p.y)
    local shouldAct=(phase==1 and t.fg==0 and t.bg==0 and count(BLOCK)>0)
     or(phase==2 and(t.fg==BLOCK or t.bg==BLOCK))
    if shouldAct then
     if not itemLevelAllowed(BLOCK)then return false end
     if not walk(stand.x,stand.y)then note("PNB stand unreachable");return finish(false)end
     pnbWorld()
     if bot.x~=stand.x or bot.y~=stand.y or not footprintSafe(stand,true)then return finish(false)end
     if not itemLevelAllowed(BLOCK)then return false end
     t=tile(p.x,p.y);local before,beforeBG=t.fg,t.bg
     if phase==1 and before==0 and beforeBG==0 and count(BLOCK)>0 then
      pnbPending=true;bot:place(p.x,p.y,BLOCK);delay("place");worked=true
     elseif phase==2 and(before==BLOCK or beforeBG==BLOCK)then
      bot:hit(p.x,p.y);delay("hit");worked=true
     end
     local live=tile(p.x,p.y)
     if live and(live.fg~=before or live.bg~=beforeBG)then changed=true end
    end
   end
  end
  pnbWorld()
  local remaining=false
  for _,p in ipairs(pnbSlots)do
   local t=tile(p.x,p.y)
   if t and(t.fg==BLOCK or t.bg==BLOCK)then remaining=true end
  end
  if not remaining then
   local collected=collectPNBOutputs()
   if collected and count(BLOCK)==0 then pnbPending=false;return finish(true)end
   if collected==nil then return finish(false)end
   unchanged=0
  end
  unchanged=changed and 0 or unchanged+1
  if (not worked and remaining)or unchanged>=100 then note("PNB waiting for tile updates; revisit next pass");return finish(false)end
 end
end

local function parseFarm(entry)
 local parts={}
 for part in(entry.."|"):gmatch("(.-)|")do parts[#parts+1]=part:match("^%s*(.-)%s*$")end
 assert(#parts>=1 and #parts<=3 and parts[1]~="","Farm format: WORLD|DOOR|ITEM_ID")
 local selectedID
 if #parts<3 then selectedID=8623 -- preserve older Flowering Lattice entries
 else selectedID=tonumber(parts[3]);assert(selectedID and selectedID%1==0,"Farm item ID must be an integer")end
 local selected=info(selectedID)
 assert(selected and selected.name,"Farm item lookup failed: "..selectedID)
 local crop=tostring(selected.name):gsub(" Seed$","")
 assert(supported[crop],"Unsupported farm crop: "..tostring(selected.name).."; choose a supported Bountiful crop block/seed ID")
 return parts,selectedID,crop
end

local function farmClaimsOn()
 return REMOTE and type(REMOTE.farmClaimsEnabled)=="function" and REMOTE:farmClaimsEnabled()
end
local function claimAssignedFarm(afterId,preferId)
 if not farmClaimsOn()then return nil end
 while true do
  REMOTE:checkpoint();waitOnline()
  if not farmClaimsOn()then return nil end
  local claim=REMOTE:claimFarm(afterId,preferId)
  if claim and claim.index then
   log("Farm claim: "..tostring(claim.world).." ("..claim.index.."/"..#CONFIG.farms..")")
   return claim.index
  end
  REMOTE:setPhase("waiting_farm")
  note("Waiting for a farm slot")
  local waitMs=math.max(500,(REMOTE.nextFarmClaim or 0)-(REMOTE.elapsed or 0))
  pause(math.min(3000,waitMs))
 end
end
local function ensureFarmClaim()
 if not REMOTE then return true end
 if not farmClaimsOn()then
  if REMOTE.farmClaim and type(REMOTE.releaseFarm)=="function"then REMOTE:releaseFarm()end
  return true
 end
 local prefer=REMOTE.visitIds and REMOTE.visitIds[currentFarmIndex]
 if REMOTE.farmClaim and REMOTE.farmClaim.farm_id==prefer then return true end
 REMOTE:checkpoint();waitOnline()
 local claim=REMOTE:claimFarm(nil,prefer)
 if claim and claim.farm_id==prefer then return true end
 REMOTE:setPhase("waiting_farm")
 note("Waiting for a farm slot")
 return false
end
local function initialize(farmIndex)
 visitQueue=nil;visitFilling=nil;seedStockEmpty=false
 local index=bot.index
 if type(index)~="number"then for i,b in ipairs(getBots())do if b==bot or b.name==bot.name then index=i;break end end end
 assert(type(index)=="number"and index>=CONFIG.start_index,"Bot index unavailable/unassigned")
 botIndex=index
 local effective=index-CONFIG.start_index
 position=effective+1 -- each executed bot keeps a distinct vertical PNB slot
 currentFarmIndex=farmIndex or 1 -- every bot starts at the FIRST farm
 local entry=assert(CONFIG.farms[currentFarmIndex],"No farm configured for this bot")
 local parts,selectedID,crop=parseFarm(entry)
 farmItemID=selectedID
 local function resolve(suffix)
  local expected=crop..suffix
  local item=info(expected)
  assert(item and item.id and item.name==expected,"Crop item lookup failed: "..expected)
  return item.id
 end
 BLOCK,SEED,ROOT,MATURE,CUTTING=resolve(""),resolve(" Seed"),resolve(" Roots"),resolve(" Mature Roots"),resolve(" Root Cutting")
 if crop=="Bountiful Flowering Lattice"then
  local confirmed=info(8740)
  assert(confirmed and confirmed.name==crop.." Root Cutting","Item 8740 is not Flowering Lattice Root Cutting")
  CUTTING=8740
 end
 assert(selectedID==BLOCK or selectedID==SEED,"Farm ID must be the crop block or seed")
 local stores=CONFIG.seed_storages or {}
 seedStorage=stores[SEED]or stores[crop]
 if not seedStorage and supported[crop]~="intermediate"then seedStorage=CONFIG.seed_storage end
 assert(seedStorage and type(seedStorage.world)=="string"and seedStorage.world~="",
  "Configure seed storage for "..crop.." (seed "..SEED..")")
 seedStorage.world=seedStorage.world:upper()
 treePairs={[SEED]=BLOCK}
 FARM=parts[1]:upper();FARM_DOOR=parts[2]and parts[2]~=""and parts[2]or CONFIG.farm_door
 if REMOTE and type(REMOTE.beginFarmVisit)=="function"then REMOTE:beginFarmVisit(FARM,BLOCK)end
 stand=nil -- home PNB stand is selected from its loaded, reachable empty space
 log("Assigned "..FARM.." | "..crop.." | block="..BLOCK.." seed="..SEED.." roots="..ROOT.." mature="..MATURE.." cutting="..CUTTING)
 if REMOTE then REMOTE:applied()end
end

local function plotPending(p)
 local t,s=tile(p.x,p.y),tile(p.x,p.y+1)
 return t and support(s)and access(p.x,p.y)and(s.fg~=MATURE or access(p.x,p.y+1))and plotLevelAllowed(t,s)and(t.fg==0 or ready(t))and not(REMOTE and REMOTE.remoteConfig.settings.roots.enabled==false and t.fg==0 and s.fg==MATURE)
end
local function fillEmptyPlots()
 local plots=scanPlots()
 for _,p in ipairs(plots)do
  farm()
  local t=tile(p.x,p.y)
  if t and t.fg==0 then
   local left=math.floor(p.x/5)*5
   local anchor=math.floor((left+math.min(bot:getWorld().x-1,left+4))/2)
   plotService(p.x,p.y,anchor,true)
   if count(CUTTING)>=CONFIG.cutting_store_at then storeProfits()end
  end
 end
 local _,remaining=scanPlots()
 if remaining>0 then
  if count(SEED)==0 and(seedStockEmpty or count(BLOCK)>0)then return true end
  note("Plant-first phase: "..remaining.." empty plots still pending");return false
 end
 log("Plant-first phase complete: "..FARM)
 return true
end
local function waitingForWorkRetry()
 if type(REMOTE.workRetryRemaining)~="function"then return false end
 local remaining=REMOTE:workRetryRemaining(FARM,farmItemID)
 if remaining<=0 then return false end
 -- Reuse the existing idle yield. Never scan candidate plots or move while
 -- the coordinator/API backoff makes another reservation attempt impossible.
 REMOTE:setPhase("waiting_claim");pause(math.min(500,remaining));return true
end
local function farmPass()
 waitOnline();REMOTE:checkpoint()
 if not cropLevelAllowed()then REMOTE:releaseWork();return true end
 if pnbPending and useHomePNB()then if not pnb()then return false end end
 farm()
 if not REMOTE:visitAllowed(FARM,BLOCK,SEED,currentFarmIndex)then
  REMOTE:releaseWork()
  if(count(BLOCK)>0 or pnbPending)and not pnb()then return false end
  return true
 end
 if not ensureFarmClaim()then return false end
 if count(BLOCK)>=pnbLimit()then
  REMOTE:releaseWork();pnb();return false
 end
 -- Classify a newly entered farm once before applying reservation/API waits.
 -- Growing-only farms need no claim, so a failed HTTP sync must not hold them.
 local firstVisit=not visitQueue
 if firstVisit then
  visitQueue=scanPlots()
  if scanDenied then skipFarm("no accessible farm plots")end
  log("Farm visit: "..FARM.."; candidate plots="..#visitQueue)
 end
 if #visitQueue>0 and waitingForWorkRetry()then return false end
 if not firstVisit and not REMOTE.work and #visitQueue>0 then
  visitQueue=scanPlots() -- refresh work only when another reservation attempt is permitted
  if scanDenied then skipFarm("no accessible farm plots")end
 end
 local function pendingLists()
  local planting,harvesting={},{}
  for _,p in ipairs(visitQueue)do if not p.done then
   if not plotPending(p)then p.done=true else
    local t,s=tile(p.x,p.y),tile(p.x,p.y+1)
    if t.fg==0 then
     if s.fg==MATURE then harvesting[#harvesting+1]={x=p.x,y=p.y,kind="harvest"}
     else planting[#planting+1]={x=p.x,y=p.y,kind="plant"}end
    elseif ready(t)then harvesting[#harvesting+1]={x=p.x,y=p.y,kind="harvest"}end
   end
  end end
  return planting,harvesting
 end
 local planting,harvesting=pendingLists()
 if not REMOTE.work and #planting>0 and(#harvesting==0 or REMOTE.lastWorkReason=="no_seeds")and count(SEED)==0 and count(BLOCK)==0 and not seedStockEmpty then
  fetchSeeds();farm()
  planting,harvesting=pendingLists()
 end
 local kind,candidates
 if REMOTE.mixedBatches and(#harvesting>0 or(count(SEED)>0 and #planting>0))then
  kind,candidates="mixed",{}
  for _,p in ipairs(planting)do candidates[#candidates+1]=p end
  for _,p in ipairs(harvesting)do candidates[#candidates+1]=p end
 elseif count(SEED)>0 and #planting>0 then kind,candidates="plant",planting
 else kind,candidates="harvest",harvesting end
 if not REMOTE.work and #candidates>0 then
  local _,selected=parseFarm(CONFIG.farms[currentFarmIndex])
  REMOTE:reserveWork(FARM,selected,kind,candidates,count(SEED),count(BLOCK))
  if waitingForWorkRetry()then return false end
 end
 if REMOTE.work then
  local owned=REMOTE.work.tiles
  for _,p in ipairs(owned)do
   if not REMOTE.work then break end
   if count(BLOCK)>=pnbLimit()then break end
   if REMOTE:authorizeTile(FARM,p.x,p.y,"move")then
    local left=math.floor(p.x/5)*5
    local anchor=math.floor((left+math.min(bot:getWorld().x-1,left+4))/2)
    plotService(p.x,p.y,anchor,false)
    farm()
    local t,s=tile(p.x,p.y),tile(p.x,p.y+1)
    if t and support(s)and t.fg==SEED and not ready(t)then
     REMOTE:completeTile(FARM,p.x,p.y)
     for _,queued in ipairs(visitQueue)do if queued.x==p.x and queued.y==p.y then queued.done=true;break end end
    end
   end
   if not REMOTE.healthy then pause(500);return false end
   if count(CUTTING)>=CONFIG.cutting_store_at then
    REMOTE:releaseWork();storeProfits();return false
   end
  end
  REMOTE:releaseWork()
 end
 planting,harvesting=pendingLists()
 if count(BLOCK)>=pnbLimit()or pnbPending then REMOTE:releaseWork();pnb();return false end
 if #harvesting>0 or(#planting>0 and count(SEED)>0)then
  -- Empty seed stock does not end a harvest batch. Keep harvesting ready
  -- work up to the block threshold, including across reservation batches.
  REMOTE:setPhase("waiting_claim");pause(500);return false
 end
 collectFarmItem(BLOCK)
 if count(BLOCK)>0 then REMOTE:releaseWork();pnb();return false end
 for _,o in pairs(bot:getWorld():getObjects())do if o.id==BLOCK then note("Farm outputs still pending collection");pause(500);return false end end
 if #planting>0 and not seedStockEmpty then return false end
 -- Only growing trees or unplantable empty positions remain for this visit.
 REMOTE:releaseWork();REMOTE:setPhase("idle")
 note("No ready harvest/plant work in "..FARM.."; next assigned farm")
 return true
end

local function nextFarm(outcome,skipUnavailable)
 -- Capture a complete live tree snapshot before any storage/home departure.
 -- Every worker scans the whole farm; the dashboard selects the newest scan,
 -- never adds multiple workers' counts together.
 if not skipUnavailable and present(FARM)then scanPlots("leaving")end
 visitQueue=nil;visitFilling=nil;seedStockEmpty=false
 local previous=FARM
 local afterId=REMOTE and REMOTE.visitIds and REMOTE.visitIds[currentFarmIndex]
 local nextConfig,nextIndex=CONFIG,currentFarmIndex%#CONFIG.farms+1
 if REMOTE then
  nextConfig,nextIndex=REMOTE:nextVisit(CONFIG,currentFarmIndex)
  if #nextConfig.farms==0 then
   if count(SEED)>0 then toStore(seedStorage,SEED,0)end
   if count(CUTTING)>0 or carryingCustomItems()then storeCuttingStorage()end
   if carryingShopItems()then storeShopPack()end
   nextConfig,nextIndex=REMOTE:waitForVisit()
  end
  if farmClaimsOn()then
   if type(REMOTE.releaseFarm)=="function"then REMOTE:releaseFarm()end
   local claimed=claimAssignedFarm(afterId)
   if claimed then nextIndex=claimed end
  end
 end
 local _,_,nextCrop=parseFarm(assert(nextConfig.farms[nextIndex],"Next farm missing"))
 local currentCrop=assert(info(BLOCK)).name
 if nextCrop~=currentCrop then
  -- Flush the outgoing crop before initialize changes item/storage IDs.
  log("Changing crop: unload remaining seeds, root cuttings, custom drops and bought store packs")
  if count(SEED)>0 then toStore(seedStorage,SEED,0)end
  if count(CUTTING)>0 or carryingCustomItems()then storeCuttingStorage()end
  if carryingShopItems()then storeShopPack()end
 else
  storeProfits(false) -- same crop: store threshold profit, then go straight to next visit
 end
 local configChanged=nextConfig~=CONFIG
 CONFIG=nextConfig
 if nextIndex~=currentFarmIndex or configChanged then
  if REMOTE and type(REMOTE.finishFarmVisit)=="function"then REMOTE:finishFarmVisit(outcome)end
  log("Farm pass finished: "..previous.."; next="..nextIndex.."/"..#CONFIG.farms)
  pendingFarmSkip=nil;farmEntryAttempt=nil;entryDenied=nil;expected=nil;synced=nil
  initialize(nextIndex)
  if cropLevelAllowed()then farm()end
 else
  pendingFarmSkip=nil;farmEntryAttempt=nil;entryDenied=nil;expected=nil;synced=nil
  if cropLevelAllowed()then farm();note("Farm pass finished; waiting for ready trees")end
  pause(500)
 end
end
local function run()
 if #CONFIG.farms==0 or CONFIG.seed_storage.world==""or CONFIG.pack_storage.world==""then
  log("Configure farms, seed storage and pack/root-cutting storage first");return
 end
 CONFIG.seed_storage.world=CONFIG.seed_storage.world:upper()
 CONFIG.pack_storage.world=CONFIG.pack_storage.world:upper()
 if CONFIG.shop_storage and CONFIG.shop_storage.world then CONFIG.shop_storage.world=CONFIG.shop_storage.world:upper() end
 assert(CONFIG.seed_store_at>=CONFIG.seed_reserve+CONFIG.seed_store_batch and CONFIG.seed_store_at<=200,"Invalid seed thresholds")
 bot.auto_reconnect=true
 local started=false
 assert(ROTATION_CURE_FACTORY,'Run the updated combined root-rotation runner (Auto Cure module missing)')
 cureMonitor=ROTATION_CURE_FACTORY({bot=bot,now=function()return elapsed end,
  arrival=function()local n=name();if online()and n~=""and n~="EXIT"and synced==n and tile(bot.x,bot.y)then return n end end,
  checkpoint=function()REMOTE:checkpoint();waitOnline()end,
  phase=function(p)REMOTE:setPhase(p)end,log=log,
  warp=function(n)
   while elapsed-warpAt<math.max(10000,native("warp"))do
    REMOTE:checkpoint();waitOnline();pause(1000)
   end
   REMOTE:checkpoint();waitOnline();bot:warp(n);warpAt=elapsed
  end,
  wait=function(ms)
   if ms>=1000 then listenEvents(ms/1000)else sleep(ms)end
   elapsed=elapsed+ms;REMOTE:advance(ms)
  end})
 for _,key in ipairs({"auto_farm","auto_plant","auto_harvest","auto_transfer","rotation"})do
  pcall(function()if bot[key]then bot[key].enabled=false end end)
 end
 while true do
  local ok,err=xpcall(function()
   if pendingVisit and not started then
    REMOTE:releaseRoot()
    local request=pendingVisit;pendingVisit=nil
    REMOTE:finishVisitAction(request)
    return
   end
   if not started then
    if farmClaimsOn()then initialize(claimAssignedFarm())else initialize()end
    started=true
    log("Starting rotation at farm "..currentFarmIndex.."/"..#CONFIG.farms.."; shared plots; home PNB for every block and every bot; worker "..position)
   end
   if scanRetryAt and elapsed<scanRetryAt then pause(math.min(500,scanRetryAt-elapsed));return end
   scanRetryAt=nil
   if pendingFarmSkip then
    REMOTE:releaseRoot()
    if(count(BLOCK)>0 or pnbPending)and not pnb()then pause(500);return end
    nextFarm("skipped",true)
   elseif pendingVisit then
    REMOTE:releaseRoot()
    if pendingVisit.action=="skip"and(count(BLOCK)>0 or pnbPending)and not pnb()then pause(500);return end
    local request=pendingVisit;pendingVisit=nil
    if request.action=="skip"then nextFarm()
    else visitQueue=nil;visitFilling=nil;seedStockEmpty=false;synced=nil;farm()end
    REMOTE:finishVisitAction(request)
   elseif farmPass()then nextFarm()end
   pause(100)
  end,function(e)if e==cureInterrupt or e==visitInterrupt or e==farmSkipInterrupt or e==scanInterrupt then return e end;return debug.traceback(e,2)end)
  if not ok then
   if err==scanInterrupt then
    REMOTE:releaseWork() -- local permissions revoked even if transport is unavailable
    synced=nil;visitQueue=nil;visitFilling=nil;scanDenied=false;bot.auto_collect=false
    scanRetryAt=elapsed+500
    note("Native map changed during farm scan; discarding partial scan and waiting for fresh map")
   elseif err==farmSkipInterrupt then
    pendingFarmSkip={world=err.world,index=err.index,reason=err.reason}
    farmEntryAttempt=nil;entryDenied=nil;expected=nil;synced=nil;visitQueue=nil
    log("Skipping farm "..err.world..": "..err.reason.."; next assigned farm")
   elseif err==visitInterrupt then pendingVisit=REMOTE:takeVisitAction()
   elseif err==cureInterrupt then
    curing=true;expected=nil;synced=nil
    cureMonitor:run()
    visitQueue=nil;visitFilling=nil -- fresh tile data and reservations after returning
    curing=false -- next protected farm pass performs re-entry and can skip a failed farm
   else cureMonitor:close();error(err,0)end
  end
 end
end
if rawget(_G,"LATTICE_ROTATION_TEST")then
 return{config=CONFIG,initialize=initialize,run=run,farm=farm,service=plotService,harvestRoot=harvestRoot,
  skipError=farmSkipInterrupt,scan=scanPlots,pnb=pnb,clearHomePNBTiles=clearHomePNBTiles,selectPNBStand=selectPNBStand,getPNBSlots=function()return pnbSlots end,pass=farmPass,fillEmpty=fillEmptyPlots,nextFarm=nextFarm,store=storeProfits,fetch=fetchSeeds,pause=pause,
  buyGrowSpray=buyGrowSpray,getCutting=function()return CUTTING end,getStand=function()return stand end,
  getItems=function()return{block=BLOCK,seed=SEED,root=ROOT,mature=MATURE,cutting=CUTTING,farm=FARM,door=FARM_DOOR,farmIndex=currentFarmIndex,position=position,seedStorage=seedStorage.world}end}
end
run()
