"""Real draft controller + rotation with a native-HTTP simulator (no network)."""
from pathlib import Path
import runpy
import unittest
from lupa import LuaRuntime
ROOT=Path(__file__).resolve().parents[1]
DRAFT=ROOT/'lua'
ROTATION_SETUP=runpy.run_path(str(ROOT/'tests/reservation_rotation_test.py'))['SETUP'].split('remote={',1)[0]

HTTP=r'''
Method={post=1};calls={};leases={};server={mode='running',deny=false}
cfg.seed_storages={[8623]=cfg.seed_storage};cfg.roots.lease_ms=30000;cfg.roots.renew_ms=8000;cfg.roots.settle_ms=3000
cfg.polling={commands_ms=10000,heartbeat_ms=30000}
local settings={};for k,v in pairs(cfg)do if k~='farms'and k~='farm_door'then settings[k]=v end end
local function state()
 local r={session='S',generation='G',revision=1,mode=server.mode,config={enabled=true,settings=settings,farms={{id='farm',world='FARM',door='COKZAHH',item_id=8623}}},commands={}}
 if server.mixed~=false then r.capabilities={mixed_work=true}end
 return r
end
HttpClient={new=function()
 local h={};function h:setMethod(method)assert(method==Method.post);self.method=method end
 function h:request()
  assert(self.url=='http://draft/api/worker'and self.method==Method.post)
  local p=JSON.decode(self.content);assert(p.protocol=='bountiful-root-rotation/v2');calls[#calls+1]=p
  local r
  if p.action=='register'or p.action=='sync'then r=state()
  elseif p.action=='reserve_work'then
   if server.deny then r={granted=false,reason='reserved_or_empty',retry_ms=3000}
   else
    r=leases[p.request_id]
    if not r then
     r={granted=true,resource='G:FARM',token=p.request_id,world='FARM',item_id=8623,remaining_ms=30000,renew_ms=8000,tiles={}}
     local n=p.kind=='plant'and math.min(p.carried_seeds,200)or 200
     local seeds=p.carried_seeds
     for _,candidate in ipairs(p.tiles)do
      local plant=(candidate.kind or p.kind)=='plant'
      if not(server.busy and server.busy[candidate.x..','..candidate.y])and(not plant or seeds>0)then
       r.tiles[#r.tiles+1]=candidate;if plant then seeds=seeds-1 end
       if #r.tiles>=n then break end
      end
     end
     if #r.tiles==0 then return{error=0,status=200,body=JSON.encode({granted=false,reason='reserved_or_empty',retry_ms=3000,server_time=1000000000000+clock*1000})}end
     leases[p.request_id]=r
    end
   end
  elseif p.action=='renew_work'then
   for _,row in pairs(leases)do if row.token==p.token then
    local done={};for _,t in ipairs(p.completed or{})do done[t.x..','..t.y]=true end
    local left={};for _,t in ipairs(row.tiles)do if not done[t.x..','..t.y]then left[#left+1]=t end end
    row.tiles=left;r=row
   end end
  elseif p.action=='release_work'then r={released=true,tiles={}}
  else error('legacy root-only API action or unsupported draft request: '..p.action)end
  assert(r);r.server_time=1000000000000+clock*1000
  return{error=0,status=200,body=JSON.encode(r)}
 end
 return h
end}
'''

def load(index=1,before_entry=''):
    l=LuaRuntime(unpack_returned_tuples=True)
    l.execute((ROOT/'tests/rotation_fixture.lua').read_text(encoding='utf-8'))
    l.globals().bot.index=index
    l.execute(ROTATION_SETUP)
    l.globals().JSON=l.execute((ROOT/'lua/json.lua').read_text(encoding='utf-8'))
    l.execute(HTTP)
    l.globals().factory=l.execute((DRAFT/'control-client.lua').read_text(encoding='utf-8'))
    l.globals().install=l.execute((DRAFT/'work-control.lua').read_text(encoding='utf-8'))
    l.execute("ROTATION_REMOTE=install(factory({url='http://draft',token='draft-local-test-token-123456789'}))")
    l.globals().api=l.execute((DRAFT/'LATTICE_ROOT_ROTATION.lua').read_text(encoding='utf-8'))
    l.execute('api.initialize()')
    if before_entry:l.execute(before_entry)
    l.execute('api.farm()')
    return l

class IntegrationTests(unittest.TestCase):
    def test_large_waiting_farm_skips_tile_scans_until_reservation_retry_is_due(self):
        l=load();l.execute("""
        farm.x=100;farm.y=54;farm.tiles={}
        for y=0,53 do for x=0,99 do
         local t={x=x,y=y,fg=y%2==1 and 8772 or 0,bg=0,ready=false}
         function t:canHarvest()return self.ready end
         farm.tiles[y*100+x+1]=t
        end end
        function farm:getTile(x,y)return self.tiles[y*100+x+1]end
        inventory[8623]=200;server.deny=true
        assert(not api.pass())
        local reads,accesses,scans=0,0,0
        local tile,access,all=farm.getTile,farm.hasAccess,farm.getTiles
        function farm:getTile(x,y)reads=reads+1;return tile(self,x,y)end
        function farm:hasAccess(x,y)accesses=accesses+1;return access(self,x,y)end
        function farm:getTiles()scans=scans+1;return all(self)end
        local before=#calls
        for i=1,3 do assert(not api.pass())end
        assert(reads<80 and accesses==0 and scans==0,
         'waiting bots rescanned candidate plots: '..reads..' tile reads, '..accesses..' access checks')
        assert(#calls==before,'waiting scan gate triggered HTTP')
        server.deny=false
        ROTATION_REMOTE:advance(ROTATION_REMOTE:workRetryRemaining('FARM',8622))
        api.pass()
        assert(reads>1000 and accesses>0,'retry did not recheck current plot data')
        assert(#order>0,'available work did not resume immediately')
        """)

    def test_refusal_skips_the_second_candidate_scan_in_the_same_pass(self):
        l=load();l.execute("""
        server.deny=true
        local base=HttpClient.new;local refused=false;local afterReads=0
        HttpClient.new=function()
         local h=base();local request=h.request
         function h:request()
          local payload=JSON.decode(self.content)
          local response=request(self)
          if payload.action=='reserve_work'then refused=true end
          return response
         end
         return h
        end
        local access=farm.hasAccess
        function farm:hasAccess(x,y)
         if refused then afterReads=afterReads+1 end
         return access(self,x,y)
        end
        assert(not api.pass())
        assert(refused and afterReads==0,'denial rebuilt the pending tile lists again')
        """)

    def test_changed_plots_are_rechecked_after_wait_instead_of_using_old_candidates(self):
        l=load();l.execute("""
        server.deny=true;assert(not api.pass())
        for _,t in ipairs(farm.tiles)do
         if t.fg==8623 then t.ready=false end
         if t.fg==8626 then t.fg=8772;farm:getTile(t.x,t.y-1).fg=8623;farm:getTile(t.x,t.y-1).ready=false end
        end
        local before=#order
        server.deny=false
        ROTATION_REMOTE:advance(ROTATION_REMOTE:workRetryRemaining('FARM',8622))
        assert(api.pass())
        assert(#order==before,"stale candidate work hit or replanted another worker tree")
        """)

    def test_seed_id_farm_recovers_lost_reply_without_waiting_for_pending_expiry(self):
        l=load();l.execute("""
        local original=HttpClient.new;local lost=false
        HttpClient.new=function()
         local h=original();local request=h.request
         function h:request()
          local p=JSON.decode(self.content);local r=request(self)
          if p.action=='reserve_work'and not lost then lost=true;return{error=1,status=0,body=''}end
          return r
         end
         return h
        end
        assert(not api.pass()and ROTATION_REMOTE.pendingWork.item_id==8623)
        local id=ROTATION_REMOTE.pendingWork.id
        ROTATION_REMOTE:advance(10000);ROTATION_REMOTE:sync(true)
        assert(ROTATION_REMOTE.elapsed<ROTATION_REMOTE.pendingWork.expires)
        api.pass()
        assert(#order>0,'seed-ID farm was incorrectly treated as another pending crop')
        local n=0;for _,r in ipairs(calls)do if r.action=='reserve_work'then n=n+1;assert(r.request_id==id)end end
        assert(n==2,'lost reply did not retry the same request')
        """)

    def test_growing_only_farm_advances_during_http_backoff_without_claims(self):
        l=load();l.execute("""
        for _,t in pairs(farm.tiles)do
         if t.fg==8623 then t.ready=false end
         if t.fg==8626 then
          t.fg=8624;local above=farm:getTile(t.x,t.y-1);above.fg=8623;above.ready=false
         end
        end
        inventory={};local controller=ROTATION_REMOTE
        controller.healthy=false;controller.retryAt=controller.elapsed+60000
        controller.nextSyncAllowed=controller.retryAt;controller.nextWorkRequest=controller.retryAt
        local requests=#calls;local before=#order;local started=clock
        assert(api.pass(),'growing-only farm waited for HTTP/claim retry')
        assert(#calls==requests and #order==before and clock-started<1,'completion performed unnecessary HTTP, work or waiting')
        makeWorld('NEXT')
        controller.remoteConfig.farms={{id='farm',world='FARM',door='COKZAHH',item_id=8623},{id='next',world='NEXT',door='COKZAHH',item_id=8623}}
        api.nextFarm()
        assert(current.name=='NEXT'and api.getItems().farm=='NEXT','did not advance to cached next assignment')
        assert(#calls==requests and #order==before,'farm advance bypassed HTTP backoff or touched trees')
        """)

    def test_ready_farm_classifies_once_then_waits_safely_during_http_backoff(self):
        l=load();l.execute("""
        local controller=ROTATION_REMOTE
        controller.healthy=false;controller.retryAt=controller.elapsed+60000
        controller.nextSyncAllowed=controller.retryAt;controller.nextWorkRequest=controller.retryAt
        local all=farm.getTiles;local scans=0
        function farm:getTiles()scans=scans+1;return all(self)end
        local requests=#calls;local before=#order
        assert(not api.pass());assert(scans==1,'first farm classification missing or duplicated')
        for i=1,4 do assert(not api.pass())end
        assert(scans==1 and #calls==requests and #order==before,'waiting ready farm rescanned, retried HTTP or acted without a claim')
        controller:advance(controller:workRetryRemaining('FARM',8623))
        api.pass();assert(#order>before,'ready work did not resume after recovery')
        """)

    def test_assignment_removal_bypasses_wait_gate_without_tile_work(self):
        l=load();l.execute("""
        ROTATION_REMOTE.nextWorkRequest=ROTATION_REMOTE.elapsed+30000
        ROTATION_REMOTE.remoteConfig.farms={}
        local before=#order
        assert(api.pass(),'removed farm waited for reservation retry')
        assert(#order==before)
        """)

    def test_mixed_request_falls_back_to_ready_harvest_when_planting_is_reserved(self):
        l=load();l.execute("""
        farm:getTile(3,3).fg=8772 -- pure empty planting plot at 3,2
        server.busy={['3,2']=true}
        assert(ROTATION_REMOTE.mixedBatches)
        api.pass()
        local requests={}
        for _,r in ipairs(calls)do if r.action=='reserve_work'then requests[#requests+1]=r end end
        assert(#requests==1 and requests[1].kind=='mixed','work was split into separate requests')
        local plant,harvest=false,false
        for _,p in ipairs(requests[1].tiles)do
         if p.x==3 and p.y==2 then assert(p.kind=='plant');plant=true end
         if p.x==2 and p.y==2 then assert(p.kind=='harvest');harvest=true end
        end
        assert(plant and harvest,'mixed request omitted one candidate class')
        assert(farm:getTile(2,2).fg==8623 and not farm:getTile(2,2).ready)
        assert(farm:getTile(3,2).fg==0,'acted on another worker reservation')
        assert(#order>0,'reserved planting tiles blocked available harvest work')
        """)

    def test_retry_refresh_includes_a_tree_that_was_not_ready_on_the_initial_scan(self):
        l=load();l.execute("""
        server.deny=true;assert(not api.pass())
        farm:getTile(2,2).ready=false
        farm:getTile(3,3).fg=8772;farm:getTile(3,2).fg=8623;farm:getTile(3,2).ready=false
        farm:getTile(4,4).ready=true
        server.deny=false
        ROTATION_REMOTE:advance(ROTATION_REMOTE:workRetryRemaining('FARM',8623))
        api.pass()
        local included=false
        for _,r in ipairs(calls)do if r.action=='reserve_work'and r.kind=='mixed'then
         for _,p in ipairs(r.tiles)do if p.x==4 and p.y==4 then included=true end end
        end end
        assert(included and farm:getTile(4,4).fg==8623 and not farm:getTile(4,4).ready)
        assert(not farm:getTile(2,2).ready,'wrong earlier candidate was harvested')
        """)

    def test_older_server_without_mixed_capability_keeps_legacy_requests(self):
        l=load();l.execute("""
        server.mixed=false;ROTATION_REMOTE:advance(60000);ROTATION_REMOTE:sync(true)
        assert(not ROTATION_REMOTE.mixedBatches)
        api.pass()
        local seen=false
        for _,r in ipairs(calls)do if r.action=='reserve_work'then assert(r.kind=='plant'or r.kind=='harvest');seen=true end end
        assert(seen and #order>0)
        """)

    def test_farm_reconnect_discards_cancelled_path_and_reacquires_work(self):
        l=load();l.execute("""
        local path,hit=bot.getPath,bot.hit;local interrupted=false
        function bot:getPath(x,y)
         local p=path(self,x,y)
         if current==farm and not interrupted then
          interrupted=true;self.status=26;current={name='EXIT'}
          recover=clock+.3;recoveryWorld='FARM'
         end
         return p
        end
        function bot:hit(x,y)
         if current==farm then
          local t=current:getTile(x,y)
          if t.fg==8623 or t.fg==8626 then
           assert(ROTATION_REMOTE:authorizeTile('FARM',x,t.fg==8626 and y-1 or y,'harvest'),'stale reservation reused after reconnect')
          end
         end
         return hit(self,x,y)
        end
        local done=false
        for i=1,40 do if api.pass()then done=true;break end;api.pause(500)end
        assert(interrupted and done and current==farm and rootHits==4)
        local requests={}
        for _,r in ipairs(calls)do if r.action=='reserve_work'then requests[r.request_id]=true end end
        local n=0;for _ in pairs(requests)do n=n+1 end
        assert(n>=2,'farm work must be reacquired after reconnect')
        """)
    def test_native_tile_collections_complete_startup_harvest_and_home_pnb(self):
        for index in (7,8):
            with self.subTest(index=index):
                l=load(index,"""
                local farmTiles=nativeIterable(farm:getTiles())
                local homeTiles=nativeIterable(homeWorld:getTiles())
                assert(type(farmTiles)=='userdata'and type(homeTiles)=='userdata')
                function farm:getTiles()return farmTiles end
                function homeWorld:getTiles()return homeTiles end
                local oldSleep=sleep;local started=clock
                function sleep(ms)assert(clock-started<180,'native collection caused a wait loop');oldSleep(ms)end
                """)
                l.execute("""
                local done=false
                for i=1,40 do if api.pass()then done=true;break end;api.pause(500)end
                assert(done and current==farm and inventory[8622]==0 and rootHits==4)
                assert(farm:getTile(2,2).fg==8623 and farm:getTile(3,2).fg==8623)
                """)
    def test_partial_farm_startup_reports_progress_and_honors_pause_without_warp_storm(self):
        l=load(8,"""
        local warp,oldSleep,tiles=bot.warp,sleep,farm.getTiles;farmWarps=0;farmReadyAt=math.huge
        simulateMissingMapCoordinate(farm,function()return clock>=farmReadyAt end)
        function farm:getTiles()if clock<farmReadyAt then return{tiles(self)[1]}end;return tiles(self)end
        function bot:warp(n,door)
         if n=='FARM'then farmWarps=farmWarps+1;farmReadyAt=clock+12 end
         return warp(self,n,door)
        end
        function sleep(ms)
         assert(clock<45,'farm entry stalled')
         if clock>=5 and clock<16 then server.mode='paused'elseif clock>=16 then server.mode='running'end
         oldSleep(ms)
        end
        """)
        l.execute("""
        assert(current==farm and farmWarps==1 and clock>=16)
        local reported=false
        for _,r in ipairs(calls)do
         if r.action=='sync'and r.report and r.report.phase=='world_sync'then
          reported=true;assert(r.report.farm=='FARM'and r.report.seeds==100 and r.report.applied_revision==1)
         end
        end
        assert(reported and #calls<15,'entry loop lost heartbeat or flooded HTTP')
        """)
    def test_home_transition_fault_matrix(self):
        for index in (1,8,9,14):
            for scenario in ('direct','ignored','slow_exit','online_exit','partial_home','reconnect','paused','api_failure','no_path'):
                with self.subTest(index=index, scenario=scenario):
                    l=load(index);l.globals().scenario=scenario
                    l.execute("""
                    inventory={[8622]=1,[8623]=10};local started=clock
                    local commands,unpauseAt=0,nil
                    local homeTiles,oldSleep,path=homeWorld.getTiles,sleep,bot.getPath
                    simulateMissingMapCoordinate(homeWorld,function()return not((scenario=='partial_home'or scenario=='reconnect')and commands<2)end)
                    function homeWorld:getTiles()
                     if (scenario=='partial_home'or scenario=='reconnect')and commands<2 then return{homeTiles(self)[1]}end
                     return homeTiles(self)
                    end
                    function sleep(ms)
                     assert(clock-started<120,'home transition stalled: '..scenario)
                     if unpauseAt and clock>=unpauseAt then server.mode='running';unpauseAt=nil end
                     oldSleep(ms)
                    end
                    function bot:say(text)
                     assert(text=='/home'and self.status==1 and ROTATION_REMOTE.mode=='running')
                     commands=commands+1
                     if commands==1 and(scenario=='ignored'or scenario=='paused'or scenario=='api_failure')then
                      if scenario=='paused'then
                       server.mode='paused';ROTATION_REMOTE.mode='paused';unpauseAt=clock+12
                      elseif scenario=='api_failure'then
                       local factory=HttpClient.new;local failed=false
                       function HttpClient.new()
                        local h=factory();local request=h.request
                        function h:request()if not failed then failed=true;return{error=1}end;return request(self)end
                        return h
                       end
                      end
                      return
                     end
                     if commands==1 and(scenario=='slow_exit'or scenario=='online_exit'or scenario=='reconnect')then
                      current={name='EXIT'};self.status=scenario=='online_exit'and 1 or 26;recoveryWorld='HOME'
                      recover=clock+(scenario=='reconnect'and .3 or 8);return
                     end
                     current=homeWorld;self.x=6;self.y=3
                    end
                    if scenario=='no_path'then
                     function bot:getPath(x,y)if current==homeWorld then return{}end;return path(self,x,y)end
                     assert(not api.pnb()and current==homeWorld and inventory[8622]==1)
                     bot.getPath=path
                    end
                    assert(api.pnb()and current==farm and inventory[8622]==0)
                    local needsRetry=scenario=='ignored'or scenario=='partial_home'or scenario=='reconnect'or scenario=='paused'or scenario=='api_failure'
                    assert(commands==(needsRetry and 2 or 1),'unexpected home command count: '..commands)
                    assert(#calls<35,'transition generated excessive HTTP requests')
                    """)
    def test_shared_home_storage_recovery_cycle_for_twelve_workers(self):
        for index in range(1,13):
            with self.subTest(index=index):
                l=load(index);l.execute("""
                inventory={[8622]=6,[8623]=80};local started=clock
                local commands,first,homeMapReady=0,nil,math.huge
                local farmTiles,homeTiles=farm.getTiles,homeWorld.getTiles
                simulateMissingMapCoordinate(farm,function()return commands~=1 end)
                simulateMissingMapCoordinate(homeWorld,function()return clock>=homeMapReady end)
                function farm:getTiles()
                 if commands==1 then return{farmTiles(self)[1]}end
                 return farmTiles(self)
                end
                function homeWorld:getTiles()
                 if clock<homeMapReady then return{homeTiles(self)[1]}end
                 return homeTiles(self)
                end
                function bot:say(text)
                 assert(text=='/home'and self.status==1)
                 commands=commands+1
                 if commands==1 then first=clock;return end -- lost request, partial farm map
                 if commands==2 then assert(clock-first>=4.999 and clock-first<5.2)end
                 current={name='EXIT'};self.status=26
                 recoveryWorld='HOME';recover=clock+.3;homeMapReady=clock+2
                end
                local originalSleep=sleep
                function sleep(ms)
                 assert(clock-started<300,'shared transition never made progress')
                 if commands==1 then assert(clock-first<6,'home retry blocked by partial farm map')end
                 originalSleep(ms)
                end
                local place=bot.place
                function bot:place(x,y,id)
                 if id==8622 then
                  assert(current==homeWorld and clock>=homeMapReady,'PNB began before home was ready')
                  assert(not ROTATION_REMOTE.work,'reservation was retained during home PNB')
                 end
                 return place(self,x,y,id)
                end
                assert(api.pnb()and current==farm and inventory[8622]==0)
                local stored=false
                for _,a in ipairs(actions)do if a[1]=='drop'and a[2]==8623 then stored=true end end
                assert(stored and commands>=3,'home -> storage -> home cycle was not exercised')
                local retries=0
                for _,s in ipairs(logs)do if s:find('/home retry sent;',1,true)then retries=retries+1 end end
                assert(retries>=1 and #calls<100,'missing retry feedback or HTTP storm')
                """)
    def test_native_http_controller_finishes_owned_tree_root_plant_and_home_pnb(self):
        l=load();l.execute("""
        local hit,place=bot.hit,bot.place
        function bot:hit(x,y)
         local t=current:getTile(x,y)
         if current==farm and(t.fg==8623 or t.fg==8626)then
          assert(ROTATION_REMOTE:authorizeTile('FARM',x,t.fg==8626 and y-1 or y,'harvest'))
         end
         return hit(self,x,y)
        end
        function bot:place(x,y,id)
         if id==8623 then assert(ROTATION_REMOTE:authorizeTile('FARM',x,y,'plant'))end
         if id==8622 then assert(current==homeWorld and not ROTATION_REMOTE.work)end
         return place(self,x,y,id)
        end
        local finished=false
        for i=1,40 do if api.pass()then finished=true;break end;api.pause(500)end
        assert(finished and inventory[8622]==0 and rootHits==4)
        assert(farm:getTile(2,2).fg==8623 and farm:getTile(3,2).fg==8623)
        local grant,release=false,false
        for _,r in ipairs(calls)do grant=grant or r.action=='reserve_work';release=release or r.action=='release_work'end
        assert(grant and release and #calls<30)
        """)
    def test_waiting_on_peers_keeps_http_bounded(self):
        l=load();l.execute("""
        server.deny=true;local before=#calls
        for i=1,30 do assert(not api.pass());api.pause(100)end
        assert(#calls-before<=8,'reservation denial created an HTTP storm')
        """)

if __name__=='__main__':unittest.main()
