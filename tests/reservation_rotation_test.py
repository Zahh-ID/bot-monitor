"""Draft rotation action guards and scheduling; offline world and permits."""
from pathlib import Path
import unittest
from lupa import LuaRuntime
ROOT=Path(__file__).resolve().parents[1]
DRAFT=ROOT/'lua'

SETUP=r'''
cfg={farms={'FARM|COKZAHH|8623'},farm_door='COKZAHH',start_index=1,
 seed_storage={world='STORE',door='COKZAHH',start_x=1,end_x=98,start_y=4,min_y=1},seed_storages={},
 pack_storage={world='PACK',door='COKZAHH',start_x=1,end_x=98,start_y=4,min_y=1},
 seed_store_at=180,seed_store_batch=100,seed_reserve=80,cutting_store_at=200,collect_range=10,
 purchases={enabled=false},roots={enabled=true,max_hits=4,hit_sync_ms=150},work={pnb_blocks=180}}
remote={tileReservations=true,healthy=true,owned={},completed={},leases={},releases=0,mode='running',remoteConfig={settings={roots={enabled=true}}}}
function remote:initialConfig()return cfg end
function remote:advance(ms)end
function remote:checkpoint()if onCheckpoint then onCheckpoint()end end
function remote:applied()end
function remote:setPhase(p)self.phase=p end
function remote:visitAllowed()return true end
function remote:releaseWork()self.owned={};self.work=nil;self.releases=self.releases+1 end
function remote:releaseRoot()self:releaseWork()end
function remote:storage()end
function remote:reserveWork(world,item,kind,tiles,seeds,blocks)
 if self.deny then self.phase='waiting_claim';return nil end
 local n=kind=='plant'and math.min(seeds,200)or 200
 local w={tiles={},kind=kind};self.owned={}
 for i=1,math.min(n,#tiles)do local p=tiles[i];w.tiles[#w.tiles+1]=p;self.owned[p.x..','..p.y]=true end
 self.leases[#self.leases+1]={kind=kind,seeds=seeds,tiles=w.tiles};self.work=w;return w
end
function remote:authorizeTile(world,x,y,action)
 if onAuthorize then onAuthorize(action,x,y)end
 return self.healthy and self.mode=='running'and current==farm and self.owned[x..','..y]or false
end
function remote:completeTile(world,x,y)self.owned[x..','..y]=nil;self.completed[#self.completed+1]={x=x,y=y}end
function remote:rootReady(world,x,y)return self:authorizeTile(world,x,y-1,'root')end
function remote:beginRoot(world,x,y)self.root={x=x,y=y-1};return self:authorizeTile(world,x,y-1,'root')end
function remote:authorizeRoot()return self.root and self:authorizeTile('FARM',self.root.x,self.root.y,'root')end
function remote:nextVisit(old,index)self:releaseWork();return cfg,index%#cfg.farms+1 end
ROTATION_REMOTE=remote
local oldHit,oldPlace,oldWarp=bot.hit,bot.place,bot.warp
function bot:hit(x,y)
 local t=current:getTile(x,y)
 if current==farm and(t.fg==8623 or t.fg==8626)then assert(remote:authorizeTile('FARM',x,t.fg==8626 and y-1 or y,'hit'),'unreserved harvest/root punch')end
 if t.fg==8622 then assert(not remote.work,'PNB began with unused tile reservations')end
 return oldHit(self,x,y)
end
function bot:place(x,y,id)
 if current==farm and id==8623 then assert(remote:authorizeTile('FARM',x,y,'plant'),'unreserved planting')end
 if id==8622 then assert(not remote.work,'PNB began with unused tile reservations')end
 return oldPlace(self,x,y,id)
end
function bot:warp(world,door)assert(not remote.work,'travel began while reservations remained');return oldWarp(self,world,door)end
'''

def load():
    l=LuaRuntime(unpack_returned_tuples=True)
    l.execute((ROOT/'tests/rotation_fixture.lua').read_text(encoding='utf-8'))
    l.execute(SETUP)
    l.globals().api=l.execute((DRAFT/'LATTICE_ROOT_ROTATION.lua').read_text(encoding='utf-8'))
    l.execute('api.initialize();api.farm()')
    return l

class DraftRotationTests(unittest.TestCase):
    def test_scan_native_faults_discard_partial_work_and_reports(self):
        for fault in ('field','iterator','collection','above','access','growth','exit'):
            with self.subTest(fault=fault):
                l=load();l.execute(r"""
                local collection,lookup,permission=farm.getTiles,farm.getTile,farm.hasAccess
                local reports,health=0,0
                function remote:farmProgress()reports=reports+1 end
                function remote:healthState()health=health+1 end
                local function fail()error('Exception: Access Violation.')end
                local original=collection(farm)
                if 'FAULT'=='growth'then
                 local t=lookup(farm,2,2);t.ready=false;function t:getExtra()fail()end
                end
                function farm:getTiles()
                 if 'FAULT'=='collection'then fail()end
                 if 'FAULT'=='iterator'then
                  local n=0;return setmetatable({},{__pairs=function()return function()
                   n=n+1;if n==1 then return n,original[1]end;fail()
                  end end})
                 end
                 if 'FAULT'=='field'then
                  return{original[1],setmetatable({x=2,y=2},{__index=function(_,k)if k=='fg'then fail()end end})}
                 end
                 if 'FAULT'=='exit'then current={name='EXIT'};bot.status=26 end
                 return collection(self)
                end
                function farm:getTile(x,y)
                 if 'FAULT'=='above'and x==2 and y==2 then fail()end
                 return lookup(self,x,y)
                end
                function farm:hasAccess(x,y)if 'FAULT'=='access'then fail()end;return permission(self,x,y)end
                local hits=#order;local leases=#remote.leases
                local ok,err=pcall(api.scan)
                assert(not ok and type(err)=='table','native failure escaped as fatal error or partial success')
                assert(reports==0 and health==0 and #order==hits and #remote.leases==leases,'partial scan was published or acted upon')
                farm.getTiles=collection;farm.getTile=lookup;farm.hasAccess=permission
                local t=lookup(farm,2,2);t.ready=true;t.getExtra=nil
                current=farm;bot.status=1
                api.scan();assert(reports==1,'fresh scan did not recover')
                """.replace('FAULT',fault))

    def test_run_releases_reservations_and_continues_after_invalid_native_tile(self):
        l=load();l.execute(r"""
        local collection=farm.getTiles;local failures=0;local reached=false
        remote.work={tiles={{x=2,y=2}}};remote.owned={['2,2']=true}
        function farm:getTiles()
         if failures==0 then
          failures=failures+1
          return{setmetatable({x=2,y=2},{__index=function(_,k)
           if k=='fg'then error('Exception: Access Violation.')end
          end})}
         end
         return collection(self)
        end
        function remote:reserveWork()
         assert(failures==1 and not self.work and not next(self.owned),'stale reservations survived scan failure')
         reached=true;error('TEST_SCAN_RECOVERED')
        end
        ROTATION_CURE_FACTORY=function()return{check=function()return false end,close=function()end}end
        local started=clock;local originalSleep=sleep
        function sleep(ms)assert(clock-started<15,'scan retry became a busy or endless loop');originalSleep(ms)end
        local ok,err=pcall(api.run)
        assert(not ok and tostring(err):find('TEST_SCAN_RECOVERED',1,true),tostring(err))
        assert(reached and remote.releases>=1 and bot.auto_reconnect)
        """)

    def test_sparse_and_metadata_scans_still_find_all_eligible_plots(self):
        for shape in ('sparse','metadata'):
            with self.subTest(shape=shape):
                l=load();l.execute("""
                local before,n=api.scan();local collection=farm.getTiles
                function farm:getTiles()
                 local t={};for k,v in pairs(collection(self))do
                  if 'SHAPE'~='sparse'or v.fg~=0 then t[k]=v end
                 end
                 t.metadata={loaded=true};return t
                end
                local after,m=api.scan();assert(#after==#before and n==m)
                """.replace('SHAPE',shape))

    def test_final_farm_snapshot_is_taken_before_leaving(self):
        l=load();l.execute("""
        function remote:farmProgress(p)
         assert(current==farm,'farm scan occurred after departure')
         self.progress=p
        end
        api.nextFarm();assert(remote.progress and remote.progress.stage=='leaving')
        """)
    def test_cure_interrupt_releases_work_and_resumes_farm_with_fresh_reservation(self):
        l=load();l.execute("""
        local cured,reacquired,closed=false,false,false
        local reserve=remote.reserveWork
        function remote:reserveWork(...)
         if cured then
          assert(current==farm and not self.work,'old work reused after cure')
          reacquired=true;error('TEST_CURE_COMPLETE')
         end
         return reserve(self,...)
        end
        ROTATION_CURE_FACTORY=function(ctx)
         local triggered=false
         return{
          check=function()
           if not triggered and remote.work then triggered=true;return true end
           return false
          end,
          run=function()
           assert(not remote.work and not next(remote.owned),'reservations retained before cure trip')
           current=makeWorld('BPJS');bot.x=73;bot.y=26;cured=true
          end,
          close=function()closed=true end}
        end
        bot.auto_fish=setmetatable({},{__newindex=function()error('must not enable Auto Fish')end})
        local ok,err=pcall(api.run)
        assert(not ok and tostring(err):find('TEST_CURE_COMPLETE',1,true))
        assert(cured and reacquired and closed and current==farm)
        """)

    def test_unavailable_farm_advances_after_home_pnb_without_returning_to_failed_farm(self):
        l=load();l.execute("""
        local nextWorld=makeWorld('NEXT');cfg.farms={'FARM|COKZAHH|8623','NEXT|COKZAHH|8623'}
        function farm:hasAccess()return 0 end
        inventory[8622]=3
        ROTATION_CURE_FACTORY=function()return{check=function()return false end,close=function()end}end
        local warp=bot.warp;local homeEntered=false;local say=bot.say
        function bot:say(text)homeEntered=true;return say(self,text)end
        function bot:warp(n,door)
         if homeEntered and n=='FARM'then error('RETURNED_TO_FAILED_FARM')end
         if n=='NEXT'then
          assert(inventory[8622]==0 and homeEntered,'skipped without preserving/PNBing carried blocks')
          error('TEST_NEXT_FARM_REACHED')
         end
         return warp(self,n,door)
        end
        local ok,err=pcall(api.run)
        assert(not ok and tostring(err):find('TEST_NEXT_FARM_REACHED',1,true),tostring(err))
        local skipped=false;for _,line in ipairs(logs)do if line:find('Skipping farm FARM',1,true)then skipped=true end end
        assert(skipped and not remote.work)
        """)

    def test_complete_tree_root_replant_flow_only_acts_on_owned_tiles(self):
        l=load();l.execute("""
        local done=false
        for i=1,20 do if api.pass()then done=true;break end end
        assert(done and #remote.completed==2 and inventory[8622]==0)
        assert(farm:getTile(2,2).fg==8623 and farm:getTile(3,2).fg==8623)
        assert(rootHits==4)
        """)
    def test_zero_seeds_empty_storage_still_harvests_and_replants_from_pnb(self):
        l=load();l.execute("""
        inventory={};local done=false
        for i=1,25 do if api.pass()then done=true;break end end
        assert(done and remote.leases[1].kind=='harvest'and remote.leases[1].seeds==0)
        assert(farm:getTile(2,2).fg==8623 and farm:getTile(3,2).fg==8623)
        """)
    def test_200_starting_seeds_are_not_sent_back_mid_planting_batch(self):
        l=load();l.execute("""
        inventory={[8623]=200}
        for _,t in pairs(farm.tiles)do if t.fg==8623 then t.fg=0 elseif t.fg==8624 or t.fg==8626 then t.fg=8772 end end
        actions={};assert(api.pass())
        assert(remote.leases[1].kind=='plant'and remote.leases[1].seeds==200)
        for _,a in ipairs(actions)do assert(a[1]~='warp','reserved seed stock was needlessly returned to storage')end
        """)
    def test_empty_seed_stock_harvests_to_threshold_or_ready_work_exhausted(self):
        for trees, initial_blocks, expected in ((24, 0, 180), (24, 5, 185), (4, 0, 40)):
            with self.subTest(trees=trees, initial_blocks=initial_blocks):
                l=load()
                l.globals().treeCount=trees
                l.globals().initialBlocks=initial_blocks
                l.execute("""
                inventory={[8622]=initialBlocks};farm.objects={}
                for _,t in pairs(farm.tiles)do if t.y<8 then t.fg=0 end end
                local added=0
                for _,y in ipairs({0,2})do for x=1,12 do
                 if added<treeCount then
                  farm:getTile(x,y).fg=8623;farm:getTile(x,y).ready=true
                  farm:getTile(x,y+1).fg=8772;added=added+1
                 end
                end end
                local hit=bot.hit;harvested=0
                function bot:hit(x,y)
                 local isTree=current==farm and current:getTile(x,y).fg==8623
                 local result=hit(self,x,y)
                 if isTree then
                  harvested=harvested+1
                  -- A valid harvest need not yield any seed. Storage is empty too.
                  for k,o in pairs(farm.objects)do
                   if o.id==8623 then farm.objects[k]=nil
                   elseif o.id==8622 then o.count=10 end
                  end
                 end
                 return result
                end
                local place=bot.place
                function bot:place(x,y,id)
                 if id==8622 then
                  firstPNB=inventory[8622];assert(not remote.work)
                  error('FIRST_PNB')
                 end
                 return place(self,x,y,id)
                end
                for i=1,30 do
                 local ok,err=pcall(api.pass)
                 if not ok then assert(tostring(err):find('FIRST_PNB',1,true),err);break end
                end
                """)
                self.assertEqual(l.globals().firstPNB, expected)
                self.assertEqual(l.globals().harvested, min(trees,18))
    def test_peer_reserved_ready_work_does_not_force_small_pnb(self):
        l=load();l.execute("""
        inventory={[8622]=3};remote.deny=true;actions={}
        assert(not api.pass()and remote.phase=='waiting_claim')
        for _,a in ipairs(actions)do assert(a[1]~='say'and a[1]~='warp','small holdings triggered a PNB trip')end
        """)
    def test_block_threshold_interrupts_batch_and_releases_before_pnb(self):
        l=load();l.execute("""
        inventory={[8622]=179,[8623]=80};local first
        local place=bot.place
        function bot:place(x,y,id)
         if id==8622 and not first then first=inventory[8622];assert(not remote.work)end
         return place(self,x,y,id)
        end
        -- Simplify PNB rewards to keep this threshold test focused.
        local hit=bot.hit
        function bot:hit(x,y)
         if current:getTile(x,y).fg==8622 then assert(not remote.work);current:getTile(x,y).fg=0;return end
         return hit(self,x,y)
        end
        api.pass();api.pass()
        assert(first and first>=180,'PNB must be driven by actual blocks, not trees or seeds')
        """)
    def test_peer_owned_work_is_not_touched(self):
        l=load();l.execute("""
        remote.deny=true;actions={};order={}
        assert(not api.pass()and #actions==0 and #order==0 and remote.phase=='waiting_claim')
        """)
    def test_permission_loss_after_movement_prevents_harvest(self):
        l=load();l.execute("""
        farm:getTile(3,3).fg=0;order={}
        function onAuthorize(action)if action=='harvest'then remote.owned={};remote.work=nil end end
        assert(not api.pass()and #order==0)
        """)
    def test_replant_rereads_tile_after_permission_check(self):
        l=load();l.execute("""
        farm:getTile(2,2).ready=false;farm:getTile(3,3).fg=8772;order={}
        function onAuthorize(action,x,y)
         if action=='plant'then local t=farm:getTile(x,y);t.fg=8623;t.ready=false end
        end
        api.pass();assert(#order==0,'plant wrote over a tile changed at the permission checkpoint')
        """)
    def test_every_block_and_every_bot_uses_home_pnb(self):
        for collision in (0,1,2):
            for index in (1,8,9,14):
                with self.subTest(collision=collision,index=index):
                    l=load();l.execute("""
                    local info=getInfo
                    function getInfo(id)local v=info(id);if v and v.id==8622 then v.collision_type=COLLISION end;return v end
                    """.replace('COLLISION',str(collision)))
                    l.execute(f'bot.index={index};api.initialize()')
                    l.execute("""
                    inventory={[8622]=1,[8623]=10};actions={}
                    local place=bot.place
                    function bot:place(x,y,id)
                     if id==8622 then assert(current==homeWorld,'PNB must never place blocks in the farm')end
                     return place(self,x,y,id)
                    end
                    assert(api.pnb()and current==farm)
                    local home=false;for _,a in ipairs(actions)do if a[1]=='say'and a[2]=='/home'then home=true end end
                    assert(home)
                    """)
    def test_empty_farm_and_empty_seed_storage_advance_without_reservations(self):
        l=load();l.execute("""
        inventory={}
        for _,t in pairs(farm.tiles)do if t.fg==8623 then t.fg=0 elseif t.fg==8624 or t.fg==8626 then t.fg=8772 end end
        assert(api.pass()and #remote.leases==0 and #order==0)
        """)

if __name__=='__main__':unittest.main()
