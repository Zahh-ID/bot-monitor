"""Canonical rotation integration: root claims gate actual punch calls."""
from pathlib import Path
import unittest
from lupa import LuaRuntime
BASE=Path(__file__).resolve().parents[1]
fixture=(BASE/'tests/rotation_fixture.lua').read_text(encoding='utf-8')
SOURCE=BASE/'lua/LATTICE_ROOT_ROTATION.lua'
def load(extra=''):
    l=LuaRuntime(unpack_returned_tuples=True);l.execute(fixture)
    l.execute("""
    cfg={farms={'FARM|COKZAHH|8623'},farm_door='COKZAHH',start_index=1,
     seed_storage={world='STORE',door='COKZAHH',start_x=1,end_x=98,start_y=4,min_y=1},
     seed_storages={},pack_storage={world='PACK',door='COKZAHH',start_x=1,end_x=98,start_y=4,min_y=1},
     shop_storage={world='SHOP',door='COKZAHH',start_x=1,end_x=98,start_y=4,min_y=1},
     seed_store_at=180,seed_store_batch=100,seed_reserve=80,cutting_store_at=200,collect_range=10,
     purchases={enabled=false},roots={enabled=true,max_hits=4,hit_sync_ms=150}}
    remote={tileReservations=true,healthy=true,allow=true,authorized=false,begin=0,remoteConfig={settings={roots={enabled=true}}}}
    function remote:initialConfig()return cfg end
    function remote:advance(ms)end
    function remote:checkpoint()if onCheckpoint then onCheckpoint()end end
    function remote:applied()end
    function remote:setPhase(p)self.phase=p end
    function remote:releaseRoot()self.authorized=false end
    function remote:beginRoot(world,x,y)assert(world=='FARM');self.begin=self.begin+1;self.authorized=self.allow;return self.allow end
    function remote:authorizeRoot()if onAuthorize then onAuthorize()end;return self.authorized end
    function remote:storage()end
    function remote:authorizeTile()return true end
    function remote:releaseWork()self.work=nil;self.authorized=false end
    function remote:completeTile()end
    function remote:visitAllowed()return true end
    function remote:reserveWork(world,item,kind,tiles,seeds)
     local w={tiles={},kind=kind};local n=kind=='plant'and math.min(seeds,200)or 200
     for i=1,math.min(n,#tiles)do w.tiles[#w.tiles+1]=tiles[i]end
     self.work=w;return w
    end
    ROTATION_REMOTE=remote
    """)
    l.execute(extra)
    l.globals().api=l.execute(SOURCE.read_text(encoding='utf-8'))
    l.execute('api.initialize();api.farm()')
    return l
class ManagedRotationTests(unittest.TestCase):
    def test_farm_scan_reports_tree_totals_and_growth_average_from_elapsed_seconds(self):
        l=load("""
        ROTATION_GROW_TIMES={[8622]=1300}
        function remote:farmProgress(p)self.progress=p end
        local a,b=farm:getTile(2,2),farm:getTile(4,4)
        a.ready=false;b.ready=false
        function a:getExtra()return{growth=300}end
        function b:getExtra()return{growth=1000}end
        """)
        l.execute("""
        api.scan();local p=remote.progress
        assert(p.trees==2 and p.ready==0 and p.growing==2)
        assert(p.timing_samples==2 and p.remaining_avg_s==650)
        assert(p.remaining_min_s==300 and p.remaining_max_s==1000)
        """)
    def test_access_health_uses_world_access_and_recovers_after_permission_returns(self):
        l=load();l.execute("""
        remote.healthKnown={}
        function remote:healthState(n,code,detail,extra)self.healthKnown[n]={code=code,detail=detail}end
        function farm:hasAccess()return 0 end
        api.scan();assert(remote.healthKnown.FARM.code=='no_access')
        function farm:hasAccess()return 2 end
        api.scan();assert(remote.healthKnown.FARM.code=='ok')
        """)

    def test_five_failed_farm_doors_skip_then_access_can_recover(self):
        l=load();l.execute("""
        remote.healthKnown={};doorReports={};local tries=0;local warp=bot.warp
        function remote:healthState(n,code,detail,extra)
         self.healthKnown[n]={code=code};doorReports[#doorReports+1]={code=code,attempts=extra and extra.attempts}
        end
        farm:getTile(4,4).fg=6
        function bot:warp(n,door)if n=='FARM'then tries=tries+1 end;return warp(self,n,door)end
        local ok,err=pcall(api.farm)
        assert(not ok and err==api.skipError and err.world=='FARM')
        assert(tries==5 and remote.healthKnown.FARM.code=='door_failed')
        farm:getTile(4,4).fg=0;api.farm()
        assert(remote.healthKnown.FARM.code=='ok')
        """)

    def test_all_denied_plots_skip_before_seed_trip_or_movement(self):
        l=load();l.execute("""
        function farm:hasAccess()return 0 end
        local before=#actions
        local ok,err=pcall(api.pass)
        assert(not ok and err==api.skipError and err.reason=='no accessible farm plots')
        assert(#actions==before,'denied plots triggered movement or a storage trip')
        """)

    def test_partial_access_continues_working_accessible_plots(self):
        l=load();l.execute("""
        function farm:hasAccess(x,y)return x==2 and 2 or 0 end
        local ok,err=pcall(api.pass)
        assert(ok,'partial access must not skip the whole farm')
        """)

    def test_explicit_owner_ban_skips_exit_without_waiting_five_attempts(self):
        l=load();l.execute("""
        local warp=bot.warp;local sent=false
        farm:getTile(4,4).fg=6
        function bot:warp(n,door)
         warp(self,n,door)
         if n=='FARM'then
          current={name='EXIT'}
          hooks[Event.variantlist]({get=function(_,i)return{getString=function()return i==0 and 'OnConsoleMessage' or "Oh no! You've been banned from that world by its owner!"end}end})
         end
        end
        local ok,err=pcall(api.farm)
        assert(not ok and err==api.skipError and err.reason=='banned by world owner')
        """)

    def test_minimum_level_refusal_skips_only_the_named_farm(self):
        l=load();l.execute("""
        local warp=bot.warp
        farm:getTile(4,4).fg=6
        function bot:warp(n,door)
         warp(self,n,door)
         if n=='FARM'then
          hooks[Event.variantlist]({get=function(_,i)return{getString=function()return i==0 and 'OnConsoleMessage' or "Players lower than level 123 can't enter FARM."end}end})
         end
        end
        local ok,err=pcall(api.farm)
        assert(not ok and err==api.skipError and err.reason=='minimum entry level 123')
        """)

    def test_storage_failure_never_skips_the_farm(self):
        l=load();l.execute("""
        local warp=bot.warp;local tries=0;local checkpoints=0
        inventory[8623]=200
        function bot:warp(n,door)
         if n=='STORE'then
          tries=tries+1
          current=storage;bot.x=6;bot.y=3
          if tries>=6 then error('TEST_STORAGE_STILL_RETRYING')end
          return
         end
         return warp(self,n,door)
        end
        local ok,err=pcall(api.store)
        assert(not ok and tostring(err):find('TEST_STORAGE_STILL_RETRYING',1,true),tostring(err))
        assert(err~=api.skipError and inventory[8623]==200)
        """)

    def test_home_cleanup_hits_once_per_tile_per_sweep_including_background(self):
        l=load();l.execute("""
        -- Grounded home selection synchronizes /home before setting up leftovers.
        assert(api.selectPNBStand());local p=api.getStand()
        local targets={}
        for dx=-1,1 do
         local t=homeWorld:getTile(p.x+dx,p.y-1)
         if dx==0 then t.bg=8622 else t.fg=8622 end
         targets[#targets+1]=t
        end
        local punches,hits={},{}
        function bot:hit(x,y)
         local t=current:getTile(x,y)
         assert(current==homeWorld and(t.fg==8622 or(t.fg==0 and t.bg==8622)),
          'cleanup punched an empty or unrelated tile')
         local k=x..','..y;punches[#punches+1]=k;hits[k]=(hits[k]or 0)+1
         if hits[k]==3 then t.fg=0;t.bg=0 end
        end
        local started=clock
        api.clearHomePNBTiles()
        assert(#punches==9)
        for i=1,9,3 do
         local seen={}
         for j=i,i+2 do assert(not seen[punches[j]],'repeated hit within sweep');seen[punches[j]]=true end
        end
        for _,t in ipairs(targets)do assert(t.fg==0 and t.bg==0)end
        assert(clock-started<.1,'extra delay added between successful sweeps')
        """)

    def test_last_home_cleanup_tile_never_punches_empty_neighbors(self):
        l=load();l.execute("""
        assert(api.selectPNBStand());local p=api.getStand()
        local t=homeWorld:getTile(p.x,p.y-1);t.fg=8622
        local hits=0
        function bot:hit(x,y)
         assert(x==t.x and y==t.y and t.fg==8622)
         hits=hits+1;if hits==3 then t.fg=0 end
        end
        api.clearHomePNBTiles();assert(hits==3 and t.fg==0)
        """)

    def test_native_map_exceptions_wait_in_place_then_resume(self):
        for failure in ('field', 'iterator', 'lookup', 'dimensions', 'collection'):
            with self.subTest(failure=failure):
                l=load("""
                local tiles,getTile,oldSleep,warp=farm.getTiles,farm.getTile,sleep,bot.warp
                mapWarps=0;mapFailures=0
                local function fail()
                 mapFailures=mapFailures+1;error('Exception: Access Violation.')
                end
                function bot:warp(n,door)
                 if n=='FARM'then mapWarps=mapWarps+1 end
                 return warp(self,n,door)
                end
                function farm:getTiles()
                 if clock>=5 then return tiles(self)end
                 if 'FAILURE'=='collection'then fail()end
                 if 'FAILURE'=='lookup'then return{}end
                 if 'FAILURE'=='iterator'then
                  return setmetatable({},{__pairs=function()
                   return function()fail()end,nil,nil
                  end})
                 end
                 if 'FAILURE'=='field'then
                  return{setmetatable({},{__index=function()fail()end})}
                 end
                 return tiles(self)
                end
                function farm:getTile(x,y)
                 if clock<5 and 'FAILURE'=='lookup'and x==1 and y==1 then fail()end
                 return getTile(self,x,y)
                end
                if 'FAILURE'=='dimensions'then
                 farm.x=nil
                 setmetatable(farm,{__index=function(_,k)if k=='x'then fail()end end})
                end
                function sleep(ms)
                 assert(clock<20,'native read failure did not recover')
                 oldSleep(ms)
                 if clock>=5 and 'FAILURE'=='dimensions'then farm.x=14 end
                end
                """.replace('FAILURE',failure))
                self.assertEqual(l.eval('current==farm'),True)
                self.assertEqual(l.globals().mapWarps,1)
                self.assertGreater(l.globals().mapFailures,0)

    def test_native_userdata_tile_collection_is_accepted_for_startup_and_home(self):
        l=load("""
        local tiles=farm.getTiles
        local native=nativeIterable(tiles(farm));assert(type(native)=='userdata')
        function farm:getTiles()return native end
        local oldSleep=sleep
        function sleep(ms)assert(clock<40,'native iterable rejected as a pending table');oldSleep(ms)end
        """)
        l.execute("""
        local tiles=homeWorld.getTiles
        local native=nativeIterable(tiles(homeWorld));assert(type(native)=='userdata')
        function homeWorld:getTiles()return native end
        assert(api.selectPNBStand()and current==homeWorld)
        """)
    def test_startup_does_not_reset_partial_farm_map_by_rewarping(self):
        l=load("""
        local warp,tiles,getTile,oldSleep=bot.warp,farm.getTiles,farm.getTile,sleep
        farmReadyAt=math.huge;farmWarps=0
        function bot:warp(n,door)
         if n=='FARM'then farmWarps=farmWarps+1;farmReadyAt=clock+12 end
         return warp(self,n,door)
        end
        function farm:getTiles()if clock<farmReadyAt then return{tiles(self)[1]}end;return tiles(self)end
        function farm:getTile(x,y)if clock<farmReadyAt and x==1 and y==1 then return nil end;return getTile(self,x,y)end
        function sleep(ms)assert(clock<40,'repeated warps prevent farm loading');oldSleep(ms)end
        """)
        self.assertEqual(l.globals().farmWarps,1)
        self.assertEqual(l.eval('current==farm'),True)
    def test_farm_readiness_ignores_metadata_and_supports_sparse_tile_enumeration(self):
        for shape in ('metadata','sparse'):
            with self.subTest(shape=shape):
                l=load("""
                local tiles,oldSleep=farm.getTiles,sleep
                function farm:getTiles()
                 local all=tiles(self)
                 if 'SHAPE'=='sparse'then
                  local result={};for k,t in pairs(all)do if t.fg~=0 then result[k]=t end end;return result
                 end
                 local result={};for k,t in pairs(all)do result[k]=t end;result.metadata={loaded=true};return result
                end
                function sleep(ms)assert(clock<25,'complete farm rejected by enumeration shape');oldSleep(ms)end
                """.replace('SHAPE',shape))
                self.assertEqual(l.eval('current==farm'),True)
    def test_farm_still_retries_configured_door_after_main_door_spawn(self):
        l=load("""
        local warp=bot.warp;farmWarps=0;firstWarpAt=nil
        function bot:warp(n,door)
         if n=='FARM'then
          assert(door=='COKZAHH');farmWarps=farmWarps+1
          if farmWarps==1 then firstWarpAt=clock;farm:getTile(4,4).fg=6
          else assert(clock-firstWarpAt>=9.999);farm:getTile(4,4).fg=0 end
         end
         return warp(self,n,door)
        end
        """)
        self.assertEqual(l.globals().farmWarps,2)
    def test_denied_root_claim_prevents_root_punches(self):
        l=load('remote.allow=false');l.execute("api.service(2,2,2);assert(rootHits==0 and farm:getTile(2,3).fg==8626)")
    def test_claim_is_required_before_each_actual_root_punch(self):
        l=load();l.execute("""
        local hit=bot.hit
        function bot:hit(x,y)if farm:getTile(x,y).fg==8626 then assert(remote.authorized)end;return hit(self,x,y)end
        api.service(2,2,2);assert(rootHits==2 and farm:getTile(2,3).fg==8772 and farm:getTile(2,2).fg==8623)
        """)
    def test_tile_is_reread_after_http_ownership_check(self):
        l=load();l.execute("function onAuthorize()farm:getTile(2,3).fg=8772 end;api.service(2,2,2);assert(rootHits==0 and farm:getTile(2,3).fg==8772)")
    def test_pause_after_claim_does_not_reuse_released_permission(self):
        l=load();l.execute("function onCheckpoint()if remote.begin>0 then remote:releaseRoot()end end;api.service(2,2,2);assert(rootHits==0)")
    def test_managed_root_hits_wait_for_server_sync(self):
        l=load();l.execute("local t=clock;api.service(2,2,2);assert(rootHits==2 and clock-t>=.3)")
    def test_root_disabled_does_not_block_next_farm_forever(self):
        l=load();l.execute("remote.remoteConfig.settings.roots.enabled=false;farm:getTile(2,3).fg=8626;farm:getTile(2,2).fg=0;local p,n=api.scan();for _,v in ipairs(p)do assert(not(v.x==2 and v.y==2))end")
    def test_empty_stock_does_not_pin_an_empty_farm(self):
        l=load();l.execute("""
        inventory={}
        for _,t in pairs(farm.tiles)do
         if t.fg==8623 then t.fg=0 elseif t.fg==8624 or t.fg==8626 then t.fg=8772 end
        end
        assert(api.pass(),'no seeds and no stock should finish this visit')
        assert(current==farm)
        """)
    def test_no_path_to_empty_plot_without_seed_stock(self):
        l=load();l.execute("""
        inventory={};farm:getTile(3,3).fg=8772
        assert(api.fetch()==false)
        local paths=0
        function bot:findPath()paths=paths+1;error('empty plot must not be visited without seeds')end
        assert(api.service(3,2,3,true)==false)
        assert(api.service(3,2,3)==false and paths==0)
        inventory[8623]=1
        local ok=pcall(function()api.service(3,2,3,true)end)
        assert(not ok and paths==1,'seed arrival should make planting movement eligible again')
        """)
    def test_refill_rechecks_stock_on_next_visit(self):
        l=load();l.execute("""
        inventory[8623]=0
        assert(api.fetch()==false and current==farm)
        api.initialize()
        object(storage,8623,80,2,4)
        assert(api.fetch()==true and inventory[8623]==80)
        """)
    def test_empty_stock_preserves_pnb_seed_recovery(self):
        l=load();l.execute("""
        inventory={[8622]=1}
        for _,t in pairs(farm.tiles)do
         if t.fg==8623 then t.fg=0 elseif t.fg==8624 or t.fg==8626 then t.fg=8772 end
        end
        assert(not api.pass())
        assert(inventory[8622]==0 and inventory[8623]>0)
        assert(api.pass()and farm:getTile(2,2).fg==8623)
        """)
    def test_floating_harvest_blocks_are_pnbd_before_empty_farm_skip(self):
        l=load();l.execute("""
        inventory={}
        for _,t in pairs(farm.tiles)do
         if t.fg==8623 then t.fg=0 elseif t.fg==8624 or t.fg==8626 then t.fg=8772 end
        end
        object(farm,8622,1,12,2)
        assert(not api.pass(),'recoverable blocks must produce seeds before skip')
        assert(inventory[8622]==0 and inventory[8623]>0)
        assert(api.pass()and farm:getTile(2,2).fg==8623)
        """)
    def test_carried_blocks_are_pnbd_before_external_seed_refill(self):
        l=load();l.execute("""
        inventory={[8622]=1};object(storage,8623,80,2,4)
        for _,t in pairs(farm.tiles)do
         if t.fg==8623 then t.fg=0 elseif t.fg==8624 or t.fg==8626 then t.fg=8772 end
        end
        actions={}
        assert(not api.pass())
        assert(inventory[8622]==0 and inventory[8623]>0)
        for _,a in ipairs(actions)do assert(a[1]~='warp' or a[2]~='STORE','PNB could supply seeds without storage')end
        """)
    def test_profit_check_without_work_does_not_move_or_call_return_callback(self):
        l=load();l.execute("""
        inventory={[8623]=80};actions={}
        assert(api.store(function()error('unneeded return trip')end)==false)
        assert(#actions==0)
        """)
    def test_same_crop_profit_storage_goes_straight_to_next_farm(self):
        l=load();l.execute("""
        makeWorld('NEXT');cfg.farms={'FARM|COKZAHH|8623','NEXT|COKZAHH|8623'}
        function remote:nextVisit(old,index)return cfg,2 end
        inventory={[8623]=180};actions={}
        api.nextFarm()
        assert(inventory[8623]==80 and current.name=='NEXT')
        local stored=false
        for _,a in ipairs(actions)do if a[1]=='warp'then
         if a[2]=='STORE'then stored=true end
         assert(not(stored and a[2]=='FARM'),'old farm bounce after storing')
        end end
        assert(stored)
        """)
    def test_completed_crop_does_not_store_profit_before_final_unload(self):
        l=load();l.execute("""
        local get=getInfo;local crop='Bountiful Bamboo Background'
        local data={
         [9000]={id=9000,name=crop,collision_type=0},[9001]={id=9001,name=crop..' Seed'},
         [9002]={id=9002,name=crop..' Roots'},[9004]={id=9004,name=crop..' Mature Roots'},
         [9006]={id=9006,name=crop..' Root Cutting'}}
        for _,v in pairs(data)do v.level=0 end
        function getInfo(id)
         if type(id)=='string'then for _,v in pairs(data)do if v.name==id then return v end end end
         return data[id]or get(id)
        end
        makeWorld('NEXT');cfg.farms={'FARM|COKZAHH|8623','NEXT|COKZAHH|9000'}
        cfg.seed_storages[9001]={world='STORE',door='COKZAHH'}
        function remote:nextVisit(old,index)return cfg,2 end
        for _,t in pairs(farm.tiles)do if t.fg==8624 or t.fg==8626 then
         t.fg=8772;local p=farm:getTile(t.x,t.y-1);p.fg=8623;p.ready=false
        end end
        inventory={[8623]=180,[8740]=7};actions={}
        assert(api.pass()and inventory[8623]==180)
        api.nextFarm();assert(current.name=='NEXT' and inventory[8623]==0 and inventory[8740]==0)
        local seedDrops=0;local left=false
        for _,a in ipairs(actions)do
         if a[1]=='drop'and a[2]==8623 then seedDrops=seedDrops+1;assert(a[3]==180)end
         if a[1]=='warp'then
          if a[2]=='STORE'or a[2]=='PACK'then left=true end
          assert(not(left and a[2]=='FARM'),'unneeded old farm return during transition')
         end
        end
        assert(seedDrops==1)
        """)
    def test_home_retries_without_accepting_loaded_farm(self):
        l=load("cfg.pnb={full_collision_home=true,home_above_index=0,require_ground=true}");l.execute("""
        local n,first=0,nil
        simulateMissingMapCoordinate(farm,function()return n~=1 end)
        function bot:say(text)
         assert(text=='/home'and self.status==1);n=n+1
         if n==1 then first=clock else
          assert(clock-first>=4.999 and clock-first<5.2)
          current=homeWorld;self.x=6;self.y=3
         end
        end
        assert(api.selectPNBStand()and current==homeWorld and n==2)
        for _,s in ipairs(logs)do assert(not s:find('Home ready: FARM',1,true))end
        """)
    def test_home_retry_does_not_require_complete_departure_map(self):
        l=load();l.execute("""
        local tiles=farm.getTiles
        function farm:getTiles()return{tiles(self)[1]}end
        local n,first=0,nil
        simulateMissingMapCoordinate(farm,function()return n~=1 end)
        function bot:say(text)
         assert(text=='/home'and self.status==1);n=n+1
         if n==1 then first=clock else
          assert(clock-first>=4.999 and clock-first<5.2,'home retry interval='..tostring(clock-first))
          current=homeWorld;self.x=6;self.y=3
         end
        end
        local sleepBefore=sleep
        function sleep(ms)
         assert(not first or clock-first<12,'partial departure map blocked /home retry')
         sleepBefore(ms)
        end
        assert(api.selectPNBStand()and current==homeWorld and n==2)
        """)
    def test_home_does_not_accept_other_farms_or_storage_as_destination(self):
        for wrong in ('OTHERFARM','STORE','PACK','OTHERSEEDS'):
            with self.subTest(wrong=wrong):
                l=load("cfg.farms[2]='OTHERFARM|COKZAHH|8623';cfg.seed_storages[8695]={world='OTHERSEEDS',door='COKZAHH'}")
                l.globals().wrongDestination=wrong
                l.execute("""
                worlds.OTHERFARM=makeWorld('OTHERFARM');worlds.OTHERSEEDS=makeWorld('OTHERSEEDS')
                local commands,first=0,nil
                function bot:say(text)
                 assert(text=='/home'and self.status==1);commands=commands+1
                 if commands==1 then first=clock;current=worlds[wrongDestination]
                 else assert(clock-first>=4.999);current=homeWorld end
                 self.x=6;self.y=3
                end
                assert(api.selectPNBStand()and current==homeWorld and commands==2,'accepted a farm/storage as home')
                """)
    def test_incomplete_home_map_is_retried_before_pnb(self):
        l=load();l.execute("""
        local tiles=homeWorld.getTiles;local n,first=0,nil
        simulateMissingMapCoordinate(homeWorld,function()return n>=2 end)
        function homeWorld:getTiles()if n<2 then return{tiles(self)[1]}end;return tiles(self)end
        function bot:say(text)
         assert(text=='/home'and self.status==1);n=n+1
         if n==1 then first=clock else assert(clock-first>=4.999)end
         current=homeWorld;self.x=6;self.y=3
        end
        local sleepBefore=sleep
        function sleep(ms)
         assert(not first or clock-first<12,'incomplete home map blocked retry')
         sleepBefore(ms)
        end
        assert(api.selectPNBStand()and current==homeWorld and n==2)
        """)
    def test_missing_map_table_during_transition_keeps_retrying(self):
        for location in ('FARM','HOME'):
            with self.subTest(location=location):
                l=load();l.globals().missingMapAt=location
                l.execute("""
                local n,first=0,nil;local target=worlds[missingMapAt];local tiles=target.getTiles
                function target:getTiles()if n==1 then return nil end;return tiles(self)end
                function bot:say(text)
                 assert(text=='/home'and self.status==1);n=n+1
                 if n==1 then first=clock;current=worlds[missingMapAt]
                 else assert(clock-first>=4.999);current=homeWorld end
                 self.x=6;self.y=3
                end
                local oldSleep=sleep
                function sleep(ms)assert(not first or clock-first<12,'nil map prevented retry');oldSleep(ms)end
                assert(api.selectPNBStand()and current==homeWorld and n==2)
                """)
    def test_slow_home_transition_is_not_misidentified_as_farm(self):
        l=load("cfg.pnb={full_collision_home=true,home_above_index=0,require_ground=true}");l.execute("""
        local n=0
        function bot:say(text)
         assert(text=='/home');n=n+1;recover=clock+4;recoveryWorld='HOME'
        end
        assert(api.selectPNBStand()and current==homeWorld and n==1)
        for _,s in ipairs(logs)do assert(not s:find('Home ready: FARM',1,true))end
        """)
    def test_first_home_command_waits_for_online_exit_initialization(self):
        for initial in ('exit','missing'):
            with self.subTest(initial=initial):
                l=load();l.globals().initialWorld=initial
                l.execute("""
                api.pause(10000) -- no recent-warp cooldown to hide the initial EXIT
                if initialWorld=='exit'then current={name='EXIT'}else current=nil end
                bot.status=1;recover=clock+1;recoveryWorld='FARM';local commands=0
                function bot:say(text)
                 assert(text=='/home'and self.status==1 and current and current.name~='EXIT','command sent during native login initialization')
                 commands=commands+1;current=homeWorld;self.x=6;self.y=3
                end
                assert(api.selectPNBStand()and current==homeWorld and commands==1)
                """)
    def test_high_level_crop_skips_without_path_warp_or_pnb(self):
        l=load();l.execute("""
        bot.level=3;actions={};order={}
        assert(api.pass()and api.service(2,2,2)==false and api.pnb()==false and api.fetch()==false)
        local plots,n=api.scan();assert(#plots==0 and n==0)
        assert(#actions==0 and #order==0 and remote.begin==0)
        """)
    def test_zero_and_equal_item_levels_remain_allowed(self):
        l=load();l.execute("""
        bot.level=4
        assert(api.service(2,2,2)and #order>0)
        bot.level=4
        assert(api.service(3,2,3))
        """)
    def test_level_is_rechecked_after_movement_before_harvest(self):
        l=load();l.execute("""
        bot.level=4;order={}
        local walk=bot.findPath
        function bot:findPath(x,y)walk(self,x,y);self.level=3 end
        assert(api.service(2,2,2)==false and #order==0)
        """)
    def test_root_level_is_rechecked_after_claim_authorization(self):
        l=load();l.execute("""
        bot.level=2;getInfo(8626).level=2
        function onAuthorize()getInfo(8626).level=3 end
        assert(api.harvestRoot(3,3)==false and rootHits==0)
        """)
    def test_unknown_item_level_is_not_treated_as_zero(self):
        l=load();l.execute("""
        bot.level=3
        actions={};assert(api.pass()and not api.pnb()and #actions==0)
        """)
    def test_level_raise_makes_skipped_crop_eligible_on_next_pass(self):
        l=load();l.execute("""
        bot.level=3;order={}
        assert(api.pass()and #order==0)
        bot.level=4
        local done=false;for i=1,10 do if api.pass()then done=true;break end end;assert(done and #order>0,'level guard must not cache a skipped crop forever')
        """)
    def test_reconnect_already_at_known_home_resumes_without_home_spam(self):
        l=load("cfg.pnb={full_collision_home=true,home_above_index=0,require_ground=true}");l.execute("""
        assert(api.selectPNBStand()and current==homeWorld)
        local n=0
        function bot:say()n=n+1;error('already reconnected at known home')end
        current={name='EXIT'};bot.status=26;recover=clock+.3;recoveryWorld='HOME'
        assert(api.selectPNBStand()and current==homeWorld and n==0)
        """)
    def test_cancelled_pnb_path_is_reissued_after_native_reconnect(self):
        for destination in ('HOME','FARM'):
            with self.subTest(destination=destination):
                l=load();l.globals().reconnectDestination=destination
                l.execute("""
                inventory={[8622]=3,[8623]=10};local path=bot.findPath;local hits=bot.hit
                pathCalls=0;local interrupted=false
                local pendingMove;local oldSleep=sleep
                function sleep(ms)
                 oldSleep(ms)
                 if pendingMove and clock>=pendingMove.at and bot.status==1 and current==homeWorld then
                  local p=pendingMove;pendingMove=nil;path(bot,p.x,p.y)
                 end
                end
                function bot:findPath(x,y)
                 assert(self.status==1 and current==homeWorld)
                 pathCalls=pathCalls+1
                 if not interrupted then
                  interrupted=true;self.status=26;current={name='EXIT'}
                  recover=clock+.3;recoveryWorld=reconnectDestination;return -- native path cancelled
                 end
                 pendingMove={x=x,y=y,at=clock+.6} -- native movement is asynchronous
                end
                function bot:hit(x,y)
                 local t=current:getTile(x,y)
                 if t.fg==8622 then t.fg=0;object(current,8623,1,x,y);return end
                 return hits(self,x,y)
                end
                assert(api.pnb()and current==farm and inventory[8622]==0,'PNB job did not resume its cancelled movement')
                assert(pathCalls==2,'reconnect must resubmit one fresh path, without a burst')
                """)
    def test_repeated_pnb_checks_do_not_rebuild_full_home_tile_table(self):
        l=load();l.execute("""
        assert(api.selectPNBStand())
        local tiles=homeWorld.getTiles;local scans=0
        function homeWorld:getTiles()scans=scans+1;return tiles(self)end
        function bot:say()error('known synchronized home should not send /home')end
        for i=1,40 do assert(api.selectPNBStand()and current==homeWorld)end
        assert(scans==0,'every PNB guard rebuilt the entire world tile table')
        """)
    def test_known_home_arrival_during_warp_cooldown_is_rechecked(self):
        l=load("cfg.pnb={full_collision_home=true,home_above_index=0,require_ground=true}");l.execute("""
        assert(api.selectPNBStand())
        api.farm();assert(current==farm)
        recover=clock+3;recoveryWorld='HOME'
        function bot:say()error('home arrived during cooldown; no new command needed')end
        assert(api.selectPNBStand()and current==homeWorld)
        """)
    def test_first_home_arrival_during_reconnect_cooldown_is_not_rejected_as_origin(self):
        l=load();l.execute("""
        current={name='EXIT'};bot.status=26;recover=clock+.3;recoveryWorld='FARM'
        api.farm()
        -- First-ever home destination arrives while the native warp guard waits.
        recover=clock+1;recoveryWorld='HOME';local commands=0
        function bot:say(text)
         assert(text=='/home');commands=commands+1
         assert(commands<3,'arrived home was incorrectly remembered as the origin')
         current=homeWorld;self.x=6;self.y=3
        end
        assert(api.selectPNBStand()and current==homeWorld and commands<=1)
        """)
    def test_first_home_already_arrived_with_stale_farm_destination(self):
        l=load();l.execute("""
        current=homeWorld;bot.x=6;bot.y=3;local commands=0
        function bot:say(text)
         assert(text=='/home');commands=commands+1
         assert(commands==1,'already-arrived home must not loop /home')
        end
        assert(api.selectPNBStand()and current==homeWorld and commands==1)
        assert(api.selectPNBStand()and commands==1)
        """)
    def test_claim_backoff_does_not_path_to_empty_mature_root(self):
        l=load();l.execute("""
        function remote:rootReady()return false end
        actions={};order={}
        assert(not api.service(3,2,3)and not api.harvestRoot(3,3))
        assert(#actions==0 and #order==0 and remote.begin==0)
        """)
    def test_forced_home_bots_can_pnb_while_standing_on_home_white_door(self):
        for index in range(9,15):
            with self.subTest(index=index):
                l=load('bot.index='+str(index));l.execute("""
                homeWorld:getTile(6,3).fg=6;homeWorld:getTile(6,4).fg=8772
                inventory={[8622]=1};actions={}
                assert(api.pnb()and current==farm and inventory[8622]==0)
                assert(homeWorld:getTile(6,3).fg==6,'main door must remain untouched')
                assert(api.getStand().x==6 and api.getStand().y==3)
                local homes=0
                for _,a in ipairs(actions)do if a[1]=='say'and a[2]=='/home'then homes=homes+1 end end
                assert(homes==1)
                """)
    def test_blocked_home_keeps_pending_job_without_farm_or_home_spam(self):
        l=load('bot.index=9');l.execute("""
        for _,t in pairs(homeWorld.tiles)do t.fg=8772 end
        homeWorld:getTile(6,3).fg=6
        inventory={[8622]=1};actions={}
        assert(not api.pnb()and current==homeWorld)
        for i=1,3 do assert(not api.pass()and current==homeWorld)end
        local homes=0
        for _,a in ipairs(actions)do
         if a[1]=='say'and a[2]=='/home'then homes=homes+1 end
         assert(not(a[1]=='warp'and a[2]=='FARM'),'blocked PNB must not bounce to farm')
        end
        assert(homes==1)
        for _,t in pairs(homeWorld.tiles)do t.fg=t.y==8 and 8 or 0 end
        homeWorld:getTile(6,3).fg=6;homeWorld:getTile(6,4).fg=8772
        assert(api.pnb()and current==farm and inventory[8622]==0)
        """)
    def test_bot_nine_recovers_native_farm_respawn_before_home_pnb(self):
        l=load('bot.index=9');l.execute("""
        homeWorld:getTile(6,3).fg=6;homeWorld:getTile(6,4).fg=8772
        assert(api.selectPNBStand())
        inventory={[8622]=1};bot.status=26;current={name='EXIT'};recover=clock+.3;recoveryWorld='FARM'
        assert(api.pnb()and current==farm and inventory[8622]==0)
        assert(homeWorld:getTile(6,3).fg==6)
        """)
    def test_home_collects_crop_outputs_outside_previous_five_target_cells(self):
        l=load('bot.index=9');l.execute("""
        local listen,collect=listenEvents,bot.collectObject;local native=false
        function listenEvents(n)native=true;listen(n);native=false end
        function bot:collectObject(oid,range)if native and current==homeWorld then return end;return collect(self,oid,range)end
        inventory={[8623]=10};object(homeWorld,8623,20,12,3)
        assert(api.pnb()and current==farm and inventory[8623]==30)
        for _,o in pairs(homeWorld.objects)do assert(o.id~=8623)end
        """)
    def test_farm_seed_in_collect_range_does_not_findpath(self):
        l=load();l.execute("""
        inventory[8623]=0;object(farm,8623,80,12,4);actions={}
        function bot:findPath()error('item already within collection range 10')end
        assert(api.fetch()and inventory[8623]==80 and #actions==0)
        """)
    def test_native_collection_during_path_lookup_cancels_stale_movement(self):
        l=load();l.execute("""
        inventory[8623]=0;bot.x=0;bot.y=0
        object(farm,8623,10,12,7);object(farm,8623,10,13,7);actions={}
        local path=bot.getPath
        function bot:getPath(x,y)
         farm.objects={};inventory[8623]=20
         return path(self,x,y)
        end
        function bot:findPath()error('native collection already removed both targets')end
        assert(api.fetch()and inventory[8623]==20 and #actions==0)
        """)
    def test_full_inventory_does_not_walk_after_floating_farm_blocks(self):
        l=load();l.execute("""
        for _,t in pairs(farm.tiles)do if t.fg==8624 or t.fg==8626 then
         t.fg=8772;local p=farm:getTile(t.x,t.y-1);p.fg=8623;p.ready=false
        end end
        object(farm,8622,20,12,7);actions={}
        local inventoryFn=bot.getInventory
        function bot:getInventory()
         local inv=inventoryFn(self);local can=inv.canCollect
         function inv:canCollect(id)if id==8622 then return false end;return can(self,id)end
         return inv
        end
        assert(not api.pass()and #actions==0)
        """)
    def test_protected_tree_and_root_are_rejected_before_movement(self):
        l=load();l.execute("""
        actions={}
        function farm:hasAccess(x,y)if x==2 or(x==3 and y==3)then return 0 end;return 2 end
        function bot:findPath()error('no movement to protected work')end
        assert(not api.service(2,2,2)and not api.service(3,2,3)and #actions==0 and remote.begin==0)
        """)
    def test_storage_scan_waits_when_the_storage_world_is_not_loaded(self):
        l=load();l.execute("""
        inventory={[8623]=180};actions={}
        local tiles,getObjects=storage.getTiles,storage.getObjects
        local entered,unloaded=false,false
        local warp=bot.warp
        function bot:warp(n,door)
         warp(self,n,door)
         if n=='STORE'then entered=true end
        end
        function storage:getTiles()
         if entered and current==storage and not unloaded then unloaded=true;return nil end
         return tiles(self)
        end
        function storage:getObjects()
         if unloaded then return getObjects(self)end
         return getObjects(self)
        end
        assert(api.store(false))
        assert(unloaded and inventory[8623]==80)
        """)
    def test_foreign_tile_objects_do_not_confirm_a_drop_without_finditem(self):
        l=load();l.execute("""
        inventory={[8623]=180};actions={};logs={}
        local drop=bot.drop;local seen=0
        function bot:drop(id,n)
         if current==storage then
          seen=seen+1
          actions[#actions+1]={'drop',id,n,current.name}
          object(storage,id,n,self.x+1,self.y)
          if seen>=4 then return drop(self,id,n) end
          return
         end
         return drop(self,id,n)
        end
        assert(api.store(false))
        assert(inventory[8623]==80)
        for _,line in ipairs(logs)do
         assert(not(tostring(line):find('Drop confirmed',1,true) and tostring(line):find('carried=180',1,true)),
          'foreign tile objects confirmed a drop while findItem stayed 180')
        end
        """)
    def test_unconfirmed_storage_drop_moves_to_the_next_tile(self):
        l=load();l.execute("""
        inventory={[8623]=180};actions={}
        local drop=bot.drop;local first=true;local same=0
        function bot:drop(id,n)
         if current==storage and first then
          first=false;same=same+1
          actions[#actions+1]={'drop',id,n,current.name}
          return
         end
         if current==storage and first==false and inventory[8623]==180 then same=same+1 end
         return drop(self,id,n)
        end
        assert(api.store(false))
        assert(inventory[8623]==80 and same<=3)
        local targets={}
        for _,a in ipairs(actions)do if a[1]=='drop'then targets[#targets+1]=a end end
        assert(#targets>=2,'unconfirmed drop never moved to another tile')
        """)
    def test_storage_drop_scan_does_not_reload_the_full_map_for_every_tile(self):
        l=load();l.execute("""
        inventory={[8623]=180};actions={}
        local tiles=storage.getTiles;local scans=0
        function storage:getTiles()
         scans=scans+1;return tiles(self)
        end
        assert(api.store(false));assert(inventory[8623]==80)
        assert(scans<40,'storage scan reloaded the full map '..scans..' times')
        """)
    def test_tree_no_longer_ready_after_path_lookup_is_not_visited(self):
        l=load();l.execute("""
        actions={};order={};local path=bot.getPath
        function bot:getPath(x,y)farm:getTile(2,2).ready=false;return path(self,x,y)end
        function bot:findPath()error('another worker already changed this tree')end
        assert(not api.service(2,2,2)and #actions==0 and #order==0)
        """)
if __name__=='__main__':unittest.main()
