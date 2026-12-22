"""BPJS cure route, status detection and verified movement; no live game actions."""
from pathlib import Path
import unittest
from lupa import LuaRuntime

ROOT=Path(__file__).resolve().parents[1]
SETUP=r'''
BotStatus={online=1};Event={game_message=1};clock=0;hooks={};actions={};logs={}
world='FARM';phase='harvesting_tree';malady='Gem Cuts';recovering=false
bot={status=1,x=10,y=10,auto_collect=true}
function addEvent(k,f)hooks[k]=f end
function removeEvent(k)hooks[k]=nil end
function bot:getWorld()return{name=world,getTile=function()return{fg=0,bg=0}end}end
function bot:getPath(x,y)return{{x=x,y=y}}end
function bot:findPath(x,y)
 assert(self.status==1 and not self.auto_collect)
 actions[#actions+1]={'path',world,x,y};self.x=x;self.y=y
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
 warp=function(n)bot:warp(n)end,
 checkpoint=function()
  if onCheckpoint then onCheckpoint()end
  if bot.status~=1 then bot.status=1;world='FARM';bot.x=10;bot.y=10 end
 end,
 wait=function(ms)
  assert(ms<=1000);clock=clock+ms;assert(clock<180000,'cure stalled')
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
    def test_only_requested_maladies_start_cure(self):
        for name,wanted in [('Gem Cuts',True),('Torn Punching Muscle',True),('Brainworms',False),(None,False)]:
            l=load();l.globals().malady=name
            self.assertEqual(l.eval('cure:check()'),wanted)

    def test_recovering_does_not_start_route(self):
        l=load();l.execute('recovering=true;assert(not cure:check())')

    def test_status_polling_no_reply_is_bounded_and_not_spammed(self):
        l=load();l.execute("""
        noReply=true;assert(not cure:check()and clock==10000)
        for i=1,1000 do assert(not cure:check())end
        assert(#actions==1)
        """)

    def test_route_verified_every_cure_and_never_enables_auto_fish(self):
        l=load();l.execute("""
        assert(cure:check());cure:run()
        assert(world=='BPJS'and bot.x==73 and bot.y==26 and not bot.auto_collect)
        local enters={};for _,a in ipairs(actions)do if a[1]=='enter'then enters[#enters+1]=a end end
        assert(#enters==3 and enters[1][3]==3 and enters[1][4]==52)
        assert(enters[2][2]=='WATER'and enters[2][3]==28 and enters[2][4]==35)
        assert(enters[3][3]==9 and enters[3][4]==52 and enters[3][5]==1)
        world='FARM';bot.x=10;bot.y=10;clock=clock+30000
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
         if world=='WATER'and not disconnected then bot.status=26;disconnected=true end
        end
        cure:run();assert(disconnected and bot.x==73 and bot.y==26)
        local warps=0;for _,a in ipairs(actions)do if a[1]=='warp'then warps=warps+1 end end
        assert(warps==2)
        """)


if __name__=='__main__':unittest.main()
