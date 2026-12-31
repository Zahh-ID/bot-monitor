
os=nil;BOUNTIFUL_TEST=true;BotStatus={online=1};Event={game_message=1,variantlist=2}
clock=0;hooks={};actions={};logs={};objects={};worlds={};inventory={[8738]=2};oid=0;created={};consumed=0
local infos={
 [0]={id=0,name='Blank',collision_type=0},[6]={id=6,name='Main Door',collision_type=0},
 [8]={id=8,name='Bedrock',collision_type=1},[8738]={id=8738,name='Bountiful Blast',collision_type=0},
 [1000]={id=1000,name='Bountiful Flowering Lattice',collision_type=0},
 [1001]={id=1001,name='Bountiful Flowering Lattice Seed',collision_type=0},
 [1002]={id=1002,name='Bountiful Bamboo Background',collision_type=0},
 [1003]={id=1003,name='Bountiful Bamboo Background Seed',collision_type=0},
 [1004]={id=1004,name="Bountiful White Doll's Eyes",collision_type=1},
 [1005]={id=1005,name="Bountiful White Doll's Eyes Seed",collision_type=0},
 [1006]={id=1006,name='Bountiful Jungle Temple',collision_type=1},
 [1007]={id=1007,name='Bountiful Jungle Temple Seed',collision_type=0}}
function getInfo(id)
 if type(id)=='string'then for _,v in pairs(infos)do if v.name==id then return v end end;return nil end
 return infos[id]or{id=id,name='Other '..id,collision_type=1}
end
function makeWorld(name)
 local w={name=name,x=14,y=9,tiles={},objects={}}
 for y=0,8 do for x=0,13 do
  w.tiles[y*14+x+1]={x=x,y=y,fg=(y==8 and 8 or 0),bg=0,ready=true}
  local t=w.tiles[y*14+x+1];function t:canHarvest()return self.ready end
 end end
 function w:getTile(x,y)return self.tiles[y*14+x+1]end
 function w:getTiles()return self.tiles end
 function w:getObjects()return self.objects end
 function w:hasAccess(x,y)return 2 end
 worlds[name]=w;return w
end
storage=makeWorld('STORE');storage:getTile(6,3).fg=6
current=storage
bot={x=4,y=4,status=1,auto_collect=false,collect_range=10}
function getBot()return bot end
function bot:getWorld()return current end
function bot:getLog()return{append=function(_,s)logs[#logs+1]=s end}end
function bot:getInterval()return .001 end
function bot:getInventory()return{
 getItemCount=function(_,id)return inventory[id]or 0 end,
 findItem=function(_,id)return inventory[id]or 0 end,
 canCollect=function(_,id)return(inventory[id]or 0)<200 end}end
function addEvent(k,f)hooks[k]=f end
function removeEvent(k)hooks[k]=nil end
function variant(s)return{get=function(_,i)return{getString=function()return i==0 and'OnDialogRequest'or s end}end}end
function object(w,id,n,x,y)
 oid=oid+1;w.objects[oid]={oid=oid,id=id,count=n,x=x*32,y=y*32};return oid
end
function bot:collectObject(id,range)
 assert(current.name~='STORE'or(current==storage and not self.auto_collect and current.objects[id]and current.objects[id].id==8738),'unrelated collect in storage')
 local o=current.objects[id];if not o then return end
 assert((o.x/32-self.x)^2+(o.y/32-self.y)^2<=range^2)
 local n=math.min(o.count,200-(inventory[o.id]or 0));inventory[o.id]=(inventory[o.id]or 0)+n
 o.count=o.count-n;if o.count==0 then current.objects[id]=nil end
end
function listenEvents(n)
 clock=clock+n
 if recover and clock>=recover then bot.status=1;current=worlds[recoveryWorld];bot.x=6;bot.y=3;recover=nil end
 if growAt and clock>=growAt then
  for _,w in pairs(worlds)do for _,t in pairs(w.tiles)do t.ready=true end end
  growAt=nil
 end
 if bot.auto_collect and current.name~='STORE'and bot.status==1 then
  local copy={};for _,o in pairs(current.objects)do copy[#copy+1]=o end
  for _,o in ipairs(copy)do
   if(o.x/32-bot.x)^2+(o.y/32-bot.y)^2<=bot.collect_range^2 then bot:collectObject(o.oid,bot.collect_range)end
  end
 end
end
function sleep(ms)listenEvents(ms/1000)end
function unlistenEvents()end
function bot:warp(n,door)
 assert(self.status==1)
 actions[#actions+1]={'warp',n,clock}
 current=assert(worlds[n],'warp created an unintended world')
 self.x=door~=''and 4 or 6;self.y=door~=''and 4 or 3
end
function bot:getPath(x,y)
 local t=current:getTile(x,y)
 if not t or t.fg==8 or (blockedStand and x==blockedStand[1]and y==blockedStand[2])then return{}end
 return{{x=x,y=y}}
end
function bot:findPath(x,y)
 assert(self.status==1 and #self:getPath(x,y)>0)
 actions[#actions+1]={'walk',x,y,current.name};self.x=x;self.y=y
end
function bot:hit(x,y)
 assert(self.status==1 and current.name~='STORE')
 assert(math.max(math.abs(self.x-x),math.abs(self.y-y))<=2)
 local t=current:getTile(x,y);assert(t and(t.fg==1001 or t.fg==1003)and t.ready)
 local seed=t.fg;local block=seed-1;t.fg=0
 actions[#actions+1]={'hit',current.name,x,y}
 object(current,block,100,x,y);object(current,seed,110,x,y)
 if injectExit then
  injectExit=false;recoveryWorld=current.name;recover=clock+.2;current={name='EXIT'};self.status=26
 end
end
function bot:setDirection(left)assert(left==false);actions[#actions+1]={'face',self.x,self.y}end
function bot:drop(id,n)
 assert(self.status==1 and current==storage and not self.auto_collect)
 assert(self.x>=0 and current:getTile(self.x,self.y).fg==0)
 assert(current:getTile(self.x+1,self.y).fg==0)
 local stacks,total=0,0
 for _,o in pairs(current.objects)do if math.floor(o.x/32+.49)==self.x+1 and math.floor(o.y/32)==self.y then stacks=stacks+1;total=total+o.count end end
 assert(stacks<20 and total+n<=4000,'drop into full tile')
 actions[#actions+1]={'drop',id,n,self.x+1,self.y}
 if rejectDrop then
  rejectDrop=false
  for i=1,20 do object(storage,999,200,self.x+1,self.y)end
  return
 end
 inventory[id]=inventory[id]-n;object(storage,id,n,self.x+1,self.y)
end
function bot:place(x,y,id)
 assert(self.status==1 and id==8738 and(inventory[id]or 0)>0)
 actions[#actions+1]={'use',id}
 if hooks[2]then hooks[2](variant('embed_data|itemID|8738\nend_dialog|terraformer_reply|Cancel|Create'))end
end
function bot:sendPacket(kind,s)
 assert(self.status==1)
 if s:find('action|validate_world',1,true)then
  assert(kind==3)
  local n=s:match('name|([^\n]+)')
  assert(n:match('^%u%u%u%u%u%u$'))
  hooks[1]('action|world_validated\nworld_name|'..n..'\navailable|'..(worlds[n]and'0'or'1'))
 elseif s:find('dialog_name|terraformer_reply',1,true)then
  assert(kind==2 and s:find('itemID|8738',1,true))
  local n=s:match('worldname|([^\n]+)');assert(not worlds[n])
  local w=makeWorld(n);created[#created+1]=n;consumed=consumed+1
  for i,x in ipairs({2,3,4,8,9,10})do
   local t=w:getTile(x,5);t.fg=i<=3 and 1001 or 1003
   if not growAt then t.ready=true else t.ready=false end
  end
  inventory[8738]=inventory[8738]-1;current=w;self.x=6;self.y=3
 else error('unexpected packet')end
end


BOUNTIFUL_TEST=nil;LATTICE_ROTATION_TEST=true
local oldInfo=getInfo
local infoMap={
 [8622]={id=8622,name='Bountiful Flowering Lattice',collision_type=0},
 [8623]={id=8623,name='Bountiful Flowering Lattice Seed',collision_type=0},
 [8624]={id=8624,name='Bountiful Flowering Lattice Roots',collision_type=1},
 [8626]={id=8626,name='Bountiful Flowering Lattice Mature Roots',collision_type=1},
 [8772]={id=8772,name='Fertile Soil Block',collision_type=1},
 [8740]={id=8740,name='Bountiful Flowering Lattice Root Cutting',collision_type=0}}
function getInfo(id)
 if type(id)=='string'then for _,v in pairs(infoMap)do if v.name==id then return v end end end
 return infoMap[id]or oldInfo(id)
end
farm=makeWorld('FARM');pack=makeWorld('PACK');shop=makeWorld('SHOP');shop:getTile(6,3).fg=6;homeWorld=makeWorld('HOME')
function bot:say(text)
 assert(self.status==1 and text=='/home')
 actions[#actions+1]={'say',text,clock};current=homeWorld;self.x=6;self.y=3
end
farm:getTile(2,3).fg=8624;farm:getTile(2,2).fg=8623
farm:getTile(3,3).fg=8626
farm:getTile(4,5).fg=8624;farm:getTile(4,4).fg=8623;farm:getTile(4,4).ready=false
inventory={ [8623]=100 };bot.index=1;rootHits=0;neededHits=2;order={}
local oldPath=bot.getPath
function bot:getPath(x,y)
 local t=current:getTile(x,y)
 if t and(t.fg==8624 or t.fg==8626 or t.fg==8772 or t.fg==8622)then return{}end
 return oldPath(self,x,y)
end
function bot:collectObject(id,range)
 assert(current==farm or current==homeWorld or(current==storage and not self.auto_collect and current.objects[id]and current.objects[id].id==api.getItems().seed),'storage collection must be specific and explicit')
 local o=current.objects[id];if not o then return end
 if (o.x/32-self.x)^2+(o.y/32-self.y)^2>range^2 then return end
 local n=math.min(o.count,200-(inventory[o.id]or 0))
 inventory[o.id]=(inventory[o.id]or 0)+n;o.count=o.count-n
 if o.count==0 then current.objects[id]=nil end
end
function bot:hit(x,y)
 assert(self.status==1 and(current==farm or current==homeWorld))
 assert(math.max(math.abs(x-self.x),math.abs(y-self.y))<=2)
 local t=current:getTile(x,y);local id=t.fg
 if id==8623 then
  assert(t.ready);order[#order+1]='tree';t.fg=0
  object(farm,8622,3,x,y);object(farm,8623,1,x,y)
  local root=farm:getTile(x,y+1);if root and root.fg==8624 then root.fg=8626 end
 elseif id==8626 then
  assert(self.x~=x or self.y~=y,'stood inside solid root')
  assert(farm:getTile(x,y-1).fg==0,'root hit before tree harvested')
  order[#order+1]='root';rootHits=rootHits+1
  if rootHits%neededHits==0 then t.fg=8772;object(farm,8740,2,x,y)end
 elseif id==8622 then
  t.fg=0;object(current,8623,100,x,y)
 else error('wrong tile hit '..id)end
 if injectExit then
  injectExit=false;recoveryWorld='FARM';recover=clock+.2;current={name='EXIT'};self.status=26
 end
end
function bot:place(x,y,id)
 assert((current==farm or current==homeWorld)and self.status==1)
 local t=current:getTile(x,y);assert(t.fg==0)
 assert((inventory[id]or 0)>0)
 if id==8623 then
  local below=farm:getTile(x,y+1)
  assert(below and(below.fg==8772 or below.fg==8624),'planted before mature root cleared')
  order[#order+1]='plant';t.fg=8623;t.ready=false
 elseif id==8622 then t.fg=id else error('wrong planted item')end
 inventory[id]=inventory[id]-1
end
function bot:drop(id,n)
 assert((current==storage and id==8623)or(current==pack and(id==8740 or id==228)),'wrong storage or item')
 assert(not self.auto_collect and current:getTile(self.x,self.y).fg==0 and current:getTile(self.x+1,self.y).fg==0)
 actions[#actions+1]={'drop',id,n,current.name}
 inventory[id]=inventory[id]-n;object(current,id,n,self.x+1,self.y)
end

bot.level=99
local baseInfo=getInfo
function getInfo(id)local v=baseInfo(id);if v and v.level==nil then v.level=0 end;return v end

-- A partial enumeration alone can represent a sparse, fully loaded map.
-- Genuine loading faults also leave a coordinate unavailable to getTile.
function simulateMissingMapCoordinate(w,isReady)
 local getTile=w.getTile
 function w:getTile(x,y)
  if not isReady()and x==self.x-1 and y==self.y-1 then return nil end
  return getTile(self,x,y)
 end
end

-- Lucifer can expose an iterable native collection as userdata, not a Lua table.
-- Light userdata plus __pairs exercises that runtime contract without any I/O.
local nativeValues,nativeRefs={},{}
function nativeIterable(values)
 local backing=values
 local function ref()return backing end
 local proxy=debug.upvalueid(ref,1)
 nativeRefs[#nativeRefs+1]=ref;nativeValues[proxy]=values
 debug.setmetatable(proxy,{__pairs=function(self)return pairs(nativeValues[self])end})
 return proxy
end
