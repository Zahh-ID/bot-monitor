"""BPJS cure route, status detection and verified movement; no live game actions."""
from pathlib import Path
import unittest
from lupa import LuaRuntime

ROOT=Path(__file__).resolve().parents[1]
SETUP=r'''
BotStatus={online=1};Event={game_message=1};clock=0;hooks={};actions={};logs={}
world='FARM';phase='harvesting_tree';malady='Gem Cuts';recovering=false
bot={status=1,x=10,y=10,auto_collect=true,level=99}
setmetatable(bot,{__index=function(_,k)if k=='malady'then return ({['Gem Cuts']=2,['Torn Punching Muscle']=1,['Brainworms']=8})[malady]or 0 end end})
function addEvent(k,f)hooks[k]=f end
function removeEvent(k)hooks[k]=nil end
function bot:getWorld()return{name=world,getTile=function()return{fg=0,bg=0}end}end
function bot:getPath(x,y)
 local path={};local px,py=self.x,self.y
 while px~=x do px=px+(px<x and 1 or -1);path[#path+1]={x=px,y=py}end
 while py~=y do py=py+(py<y and 1 or -1);path[#path+1]={x=px,y=py}end
 return path
end
function bot:findPath(x,y)
 assert(self.status==1 and not self.auto_collect)
 assert(math.max(math.abs(x-self.x),math.abs(y-self.y))==1,'must send one adjacent path step')
 assert(not pendingStep,'next step sent before previous arrival confirmed')
 actions[#actions+1]={'path',world,x,y}
 if asyncSteps then pendingStep={x=x,y=y,at=clock+600}else self.x=x;self.y=y end
end
function bot:warp(n)
 assert(self.status==1 and not self.auto_collect and n=='BPJS')
 actions[#actions+1]={'warp',n};world=n;self.x=2;self.y=52
 if misplaced then self.x=4;self.y=50;misplaced=false end
end
local function move(dx,kind)
 assert(bot.status==1 and not bot.auto_collect)
 assert((world=='BPJS'and bot.y==52)or(world=='WATER'and bot.y==35))
 if world=='BPJS'and bot.x>=5 then assert(kind=='free','adventure-door route needs moveTo')end
 if rejectMove then rejectMove=false;return end
 actions[#actions+1]={kind,world,bot.x,bot.y,dx};bot.x=bot.x+dx
end
function bot:moveRight(n)move(n,'right')end
function bot:moveLeft(n)move(-n,'left')end
function bot:moveTo(dx,dy)assert(dy==0);move(dx,'free')end
function bot:enter(pass)
 assert(self.status==1 and not self.auto_collect)
 actions[#actions+1]={'enter',world,self.x,self.y,pass}
 if world=='BPJS'and self.x==3 and self.y==52 then
  world='WATER';self.x=37;self.y=35
 elseif world=='WATER'and self.x==28 and self.y==35 then
  world='BPJS';self.x=5;self.y=52
 elseif world=='BPJS'and self.x==9 and self.y==52 then
  assert(pass==1);self.x=62;self.y=29
 else error('wrong route door')end
end
function message(text)hooks[1]('action|log\nmsg|'..text)end
function bot:say(text)
 assert(self.status==1 and text=='/status')
 actions[#actions+1]={'status',world,self.x,self.y}
 if noReply then return end
 message("Tester\x27s Status:")
 local sick=malady
 if world=='BPJS'and self.x==73 and self.y==26 then sick=nil end
 message((sick and 1 or 0)+(recovering and 1 or 0)..' mods active:')
 if sick then message('Malady: '..sick..'! Reduced Gems (10 hours left)')end
 if recovering then message('Recovering (1 hour left)')end
end
ctx={bot=bot,now=function()return clock end,
 arrival=function()if bot.status==1 and world~='EXIT'and not arrivalPending then return world end end,
 warp=function(n)bot:warp(n)end,
 checkpoint=function()
  if onCheckpoint then onCheckpoint()end
  if bot.status~=1 then bot.status=1;world='FARM';bot.x=10;bot.y=10 end
 end,
 wait=function(ms)
  assert(ms<=1000);clock=clock+ms;assert(clock<900000,'cure stalled')
  if pendingStep and clock>=pendingStep.at then bot.x=pendingStep.x;bot.y=pendingStep.y;pendingStep=nil end
  if onWait then onWait(ms)end
 end,
 phase=function(p)phase=p end,log=function(s)logs[#logs+1]=s end}
'''


def load():
    l=LuaRuntime(unpack_returned_tuples=True)
    l.execute(SETUP)
    l.globals().factory=l.execute((ROOT/'lua/auto-cure.lua').read_text(encoding='utf-8'))
    l.execute('cure=factory(ctx)')
    return l


class AutoCureTests(unittest.TestCase):
    def test_native_farming_check_has_no_chat_wait_or_world_change_requirement(self):
        l=load();l.execute("""
        malady=nil
        for i=1,1000 do assert(not cure:check())end
        assert(clock==0 and #actions==0)
        malady='Gem Cuts';assert(cure:check())
        assert(clock==0 and #actions==0,'native detection sent chat or waited')
        bot.status=26;assert(not cure:check());bot.status=1
        bot.malady=0;assert(not cure:check())
        """)
    def test_cure_route_never_starts_below_level_16(self):
        l=load();l.execute("""
        malady='Gem Cuts'
        for _,level in ipairs({1,15})do
         bot.level=level
         assert(not cure:check(),'level '..level..' started a cure check')
         cure:run()
         assert(#actions==0 and world=='FARM','level '..level..' started the cure route')
        end
        bot.level=nil;assert(not cure:check());cure:run();assert(#actions==0)
        bot.level=16;assert(cure:check())
        """)
    def test_only_requested_maladies_start_cure(self):
        for name,wanted in [('Gem Cuts',True),('Torn Punching Muscle',True),('Brainworms',False),(None,False)]:
            l=load();l.globals().malady=name
            self.assertEqual(l.eval('cure:check()'),wanted)

    def test_unknown_native_malady_never_falls_back_to_status_chat(self):
        l=load();l.execute("""
        bot.malady=false
        for i=1,1000 do assert(not cure:check())end
        assert(#actions==0 and clock==0)
        """)

    def test_route_verified_every_cure_and_never_enables_auto_fish(self):
        l=load();l.execute("""
        assert(cure:check());cure:run()
        assert(world=='BPJS'and bot.x==73 and bot.y==26 and not bot.auto_collect)
        local checked=false;for _,a in ipairs(actions)do if a[1]=='status'then assert(a[2]=='BPJS'and a[3]==73 and a[4]==26);checked=true end end
        assert(checked,'BPJS cure hook/status confirmation was removed')
        local enters={};for _,a in ipairs(actions)do if a[1]=='enter'then enters[#enters+1]=a end end
        assert(#enters==3 and enters[1][3]==3 and enters[1][4]==52)
        assert(enters[2][2]=='WATER'and enters[2][3]==28 and enters[2][4]==35)
        assert(enters[3][3]==9 and enters[3][4]==52 and enters[3][5]==1)
        world='FARM';bot.x=10;bot.y=10
        assert(not cure:check(),'stale native malady repeated a hook-confirmed cure')
        malady=nil;assert(not cure:check());malady='Gem Cuts'
        assert(cure:check());cure:run()
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==2 and bot.auto_fish==nil)
        """)

    def test_wrong_arrival_is_corrected_and_ignored_move_is_retried(self):
        l=load();l.execute("""
        assert(cure:check());misplaced=true;rejectMove=true;cure:run()
        assert(bot.x==73 and bot.y==26)
        local corrected=false
        for _,a in ipairs(actions)do if a[1]=='path'and a[3]==2 and a[4]==52 then corrected=true end end
        assert(corrected)
        """)

    def test_auto_collect_is_disabled_again_if_changed_during_cure(self):
        l=load();l.execute("""
        assert(cure:check())
        function onWait()bot.auto_collect=true end
        cure:run()
        -- A caller/external toggle is revoked at the next route guard.
        onWait=nil;assert(world=='BPJS'and bot.x==73 and bot.y==26)
        """)

    def test_disconnect_restarts_route_instead_of_using_old_position(self):
        l=load();l.execute("""
        assert(cure:check());local disconnected=false
        function onWait()
         if world=='WATER'and bot.x==36 and not disconnected then bot.status=26;disconnected=true end
        end
        cure:run();assert(disconnected and bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==2)
        """)

    def test_expected_subserver_reconnects_do_not_restart_cure(self):
        l=load();l.execute("""
        assert(cure:check());local enter=bot.enter;local warp=bot.warp;local pending;local transfers=0
        function bot:warp(n)
         warp(self,n);pending={world=world,x=self.x,y=self.y}
         self.status=26;world='EXIT';self.x=0;self.y=0
        end
        function bot:enter(pass)
         enter(self,pass)
         pending={world=world,x=self.x,y=self.y}
         self.status=26;world='EXIT';self.x=0;self.y=0
        end
        function onCheckpoint()
         if pending then
          world=pending.world;bot.x=pending.x;bot.y=pending.y
          bot.status=1;pending=nil;transfers=transfers+1
         end
        end
        cure:run();assert(transfers==4 and bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==1,'expected subserver handoff restarted the cure route')
        for _,s in ipairs(logs)do assert(not s:find('Restarting',1,true))end
        """)

    def test_missing_path_restarts_whole_route(self):
        l=load();l.execute("""
        assert(cure:check());local path=bot.getPath;local rejected,fails=false,0
        function bot:getPath(x,y)
         if x==73 and y==26 and fails<8 then rejected=true;fails=fails+1;return{}end
         return path(self,x,y)
        end
        cure:run();assert(rejected and bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==2)
        """)

    def test_async_path_confirms_each_detour_step_before_next(self):
        l=load();l.execute("""
        assert(cure:check());asyncSteps=true;local path=bot.getPath
        function bot:getPath(x,y)
         if self.x==62 and self.y==29 and x==73 and y==26 then
          local result={{x=61,y=29},{x=61,y=28}}
          for px=62,73 do result[#result+1]={x=px,y=28}end
          result[#result+1]={x=73,y=27};result[#result+1]={x=73,y=26}
          return result
         end
         return path(self,x,y)
        end
        cure:run();assert(bot.x==73 and bot.y==26 and not pendingStep)
        local paths={};for _,a in ipairs(actions)do if a[1]=='path'then paths[#paths+1]=a end end
        assert(paths[1][3]==61 and paths[1][4]==29)
        assert(paths[2][3]==61 and paths[2][4]==28)
        """)

    def test_path_blocked_between_nodes_restarts_before_sending_blocked_step(self):
        l=load();l.execute("""
        assert(cure:check());local path=bot.getPath;local blocked,fails=false,0
        function bot:getPath(x,y)
         if self.x==63 and self.y==29 and x==64 and y==29 and fails<8 then
          blocked=true;fails=fails+1;return{}
         end
         return path(self,x,y)
        end
        cure:run();assert(blocked and bot.x==73 and bot.y==26)
        local warps,checked=0,false
        for _,a in ipairs(actions)do
         if a[1]=='warp'then warps=warps+1 end
         if a[1]=='path'and a[3]==64 and a[4]==29 then assert(warps==2);checked=true end
        end
        assert(warps==2 and checked)
        """)

    def test_bpjs_5_to_9_uses_confirmed_single_moves_one_second_apart(self):
        l=load();l.execute("""
        assert(cure:check());local move=bot.moveTo;local path=bot.getPath
        local moved,lastAt={},nil
        function bot:getPath(x,y)
         assert(not(world=='BPJS'and self.y==52 and self.x>=5 and self.x<9),
          'corridor must use verified moveTo steps instead of pathfinding')
         return path(self,x,y)
        end
        function bot:moveTo(dx,dy)
         assert(world=='BPJS'and self.y==52 and dx==1 and dy==0)
         assert(not pendingStep,'corridor advanced before confirmation')
         if lastAt then assert(clock-lastAt>=1000)end
         lastAt=clock;moved[#moved+1]=self.x
         -- Native arrival takes 600ms: the old 300ms wait was insufficient.
         pendingStep={x=self.x+1,y=52,at=clock+600}
        end
        cure:run()
        assert(#moved==4 and moved[1]==5 and moved[2]==6 and moved[3]==7 and moved[4]==8)
        assert(bot.x==73 and bot.y==26)
        """)

    def test_water_return_waits_for_coordinate_sync_before_path_correction(self):
        l=load();l.execute("""
        assert(cure:check());local enter=bot.enter;local path=bot.getPath
        local arrival
        function bot:enter(pass)
         local returning=world=='WATER'
         enter(self,pass)
         if returning then self.x=28;self.y=35;arrival=clock+4500 end
        end
        function bot:getPath(x,y)
         assert(not arrival,'path checked before portal position synchronized')
         return path(self,x,y)
        end
        function onWait()
         if arrival and clock>=arrival then bot.x=5;bot.y=52;arrival=nil end
        end
        cure:run();assert(bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==1,'coordinate synchronization triggered an unnecessary restart')
        """)

    def test_cure_route_warps_from_exit_instead_of_waiting_forever(self):
        l=load();l.execute("""
        world='EXIT';bot.x=0;bot.y=0
        assert(cure:check());cure:run()
        assert(world=='BPJS' and bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==1,'EXIT hop never warped to BPJS')
        """)

    def test_empty_path_is_retried_before_restarting_the_cure_route(self):
        l=load();l.execute("""
        assert(cure:check());local path,warp=bot.getPath,bot.warp;local misses=0
        function bot:warp(n)
         warp(self,n);self.x=4;self.y=50
        end
        function bot:getPath(x,y)
         if world=='BPJS'and x==2 and y==52 and misses<3 then misses=misses+1;return{}end
         return path(self,x,y)
        end
        cure:run();assert(misses==3 and bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==1,'temporary empty path restarted the cure route')
        """)


if __name__=='__main__':unittest.main()
