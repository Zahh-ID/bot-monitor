"""Draft native-HTTP permits: no live HTTP, game actions or credentials."""
from pathlib import Path
import runpy
import unittest
from lupa import LuaRuntime

ROOT=Path(__file__).resolve().parents[1]
DRAFT=ROOT/'lua'
BASE=runpy.run_path(str(ROOT/'tests/control_client_test.py'))['SETUP']
SETUP=BASE.replace("bountiful-root-rotation/v1", "bountiful-root-rotation/v2")+r'''
local original=response
workRows={};workSequence=0
function response(action,p)
 if action=='reserve_work'then
  if not server.grant then return 200,{granted=false,reason='reserved_or_empty',retry_ms=3000}end
  local row=workRows[p.request_id]
  if not row then
   workSequence=workSequence+1
   row={granted=true,resource='G:TEST',token='W'..workSequence,world='TEST',item_id=p.item_id,remaining_ms=30000,renew_ms=8000,tiles={}}
   local n=p.kind=='plant'and math.min(200,p.carried_seeds)or 200
   for i=1,math.min(n,#p.tiles)do row.tiles[#row.tiles+1]=p.tiles[i]end
   workRows[p.request_id]=row
  end
  if server.lostReply then server.lostReply=false;return 503,{error='reply lost'}end
  return 200,row
 elseif action=='renew_work'then
  if server.renewFail then return 409,{error='expired'}end
  for _,row in pairs(workRows)do if row.token==p.token then
   local done={};for _,t in ipairs(p.completed or{})do done[t.x..','..t.y]=true end
   local left={};for _,t in ipairs(row.tiles)do if not done[t.x..','..t.y]then left[#left+1]=t end end
   row.tiles=left;return 200,row
  end end
  return 409,{error='foreign token'}
 elseif action=='release_work'then return 200,{released=true,tiles={}}
 end
 return original(action,p)
end
tiles={};for i=0,299 do tiles[#tiles+1]={x=i%100,y=math.floor(i/100)+1}end
'''

def load():
    l=LuaRuntime(unpack_returned_tuples=True)
    l.globals().JSON=l.execute((ROOT/'lua/json.lua').read_text(encoding='utf-8'))
    l.execute(SETUP)
    l.globals().factory=l.execute((DRAFT/'control-client.lua').read_text(encoding='utf-8'))
    l.globals().install=l.execute((DRAFT/'work-control.lua').read_text(encoding='utf-8'))
    l.execute("client=install(factory({url='http://localhost:3200',token='test-token'}));client:initialConfig()")
    return l

class DraftClientTests(unittest.TestCase):
    def test_mixed_request_sends_all_candidates_without_client_slicing(self):
        l=load();l.execute("""
        for i,p in ipairs(tiles)do p.kind=i%2==0 and 'plant'or 'harvest'end
        client:reserveWork('TEST',8622,'mixed',tiles,80,0)
        local r=requests[#requests];assert(r.kind=='mixed'and #r.tiles==300 and r.carried_seeds==80)
        assert(r.tiles[1].kind=='harvest'and r.tiles[2].kind=='plant')
        """)
    def test_mixed_harvest_request_is_allowed_without_seeds(self):
        l=load();l.execute("""
        local n=#requests
        local w=client:reserveWork('TEST',8622,'mixed',{{x=1,y=1,kind='harvest'}},0,0)
        assert(w and #requests==n+1 and w.tiles[1].kind=='harvest')
        """)
    def test_200_or_160_carried_seeds_define_planting_batch(self):
        for n in (200,160,1):
            with self.subTest(seeds=n):
                l=load();l.execute(f"local w=client:reserveWork('TEST',8622,'plant',tiles,{n},0);assert(#w.tiles=={n})")
    def test_zero_seeds_do_not_request_planting(self):
        l=load();l.execute("local n=#requests;assert(not client:reserveWork('TEST',8622,'plant',tiles,0,0)and #requests==n)")
    def test_harvest_and_root_permits_do_not_require_carried_seeds(self):
        l=load();l.execute("""
        local w=client:reserveWork('TEST',8622,'harvest',tiles,0,0);assert(#w.tiles==200)
        assert(client:authorizeTile('TEST',1,1,'harvest')and client:beginRoot('TEST',1,2)and client:authorizeRoot())
        assert(not client:authorizeTile('OTHER',1,1,'plant')and not client:authorizeTile('TEST',1,20,'plant'))
        """)
    def test_per_action_checks_reuse_permit_without_http_per_tile(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0);local n=#requests
        for i=0,99 do assert(client:authorizeTile('TEST',i,1,'plant'))end
        assert(#requests==n)
        """)
    def test_completed_tile_is_revoked_locally_before_batched_ack(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0);local n=#requests
        client:completeTile('TEST',0,1)
        assert(not client:authorizeTile('TEST',0,1,'plant')and #requests==n)
        client:advance(1000)
        for i=1,19 do client:completeTile('TEST',i,1)end
        assert(#requests==n and #client.work.completed==20 and not client:authorizeTile('TEST',19,1,'plant'))
        client:advance(8000);client:checkpoint();assert(#client.work.tiles==180)
        """)
    def test_completed_tiles_do_not_generate_per_twenty_tile_http(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0)
        local n=#requests
        for i=0,119 do
         client:completeTile('TEST',i%100,math.floor(i/100)+1)
         client:advance(30)
        end
        assert(#requests==n,'completion count triggered HTTP between tiles')
        assert(#client.work.completed==120)
        client:advance(5000);client:checkpoint()
        assert(#client.work.tiles==80)
        """)

    def test_absolute_server_expiry_does_not_extend_a_delayed_lease_reply(self):
        l=load();l.execute("""
        local original=response
        function response(action,p)
         local code,r=original(action,p)
         if action=='reserve_work'then
          r.lease_until_ms=client:serverNow()+1500
          r.remaining_ms=120000
         end
         return code,r
        end
        assert(not client:reserveWork('TEST',8622,'plant',tiles,200,0))
        assert(not client:authorizeTile('TEST',1,1,'plant'))
        """)

    def test_root_authorization_cannot_move_to_another_owned_tile(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'harvest',tiles,0,0)
        assert(client:beginRoot('TEST',0,2));client:completeTile('TEST',0,1)
        assert(not client:authorizeRoot()and client:authorizeTile('TEST',1,1,'harvest'))
        """)
    def test_lease_renews_and_includes_completed_positions(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0)
        client:completeTile('TEST',0,1);client:advance(9000)
        assert(client:authorizeTile('TEST',1,1,'plant')and #client.work.tiles==199)
        local seen=false;for _,r in ipairs(requests)do if r.action=='renew_work'then seen=true;assert(#r.completed==1)end end;assert(seen)
        """)
    def test_empty_completion_list_is_omitted_in_json(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0);client:advance(9000)
        assert(client:authorizeTile('TEST',1,1,'plant'))
        for _,r in ipairs(requests)do if r.action=='renew_work'then assert(r.completed==nil)end end
        """)
    def test_expired_lease_is_not_used_after_stall(self):
        l=load();l.execute("client:reserveWork('TEST',8622,'plant',tiles,200,0);client:advance(40000);assert(not client:authorizeTile('TEST',1,1,'plant'))")
    def test_disconnect_and_world_change_release_all_unused_positions(self):
        for code in ("function bot:getWorld()return{name='STORE'}end",):
            with self.subTest(change=code):
                l=load();l.execute("client:reserveWork('TEST',8622,'plant',tiles,200,0);"+code+";client:checkpoint();assert(client.work==nil);local seen=false;for _,r in ipairs(requests)do if r.action=='release_work'then seen=true end end;assert(seen)")
    def test_offline_revokes_work_without_http_and_resyncs_before_reuse(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0)
        local n=#requests;bot.status=26;local sleeps=0
        function onSleep()
         sleeps=sleeps+1
         assert(#requests==n and client.work==nil and not client.healthy)
         if sleeps==10 then bot.status=1 end
        end
        client:checkpoint()
        assert(sleeps==10 and client.work==nil and client.healthy)
        assert(#requests==n+1 and requests[#requests].action=='sync')
        assert(not client:authorizeTile('TEST',1,1,'plant'))
        """)
    def test_failed_release_never_keeps_local_permission(self):
        l=load();l.execute("client:reserveWork('TEST',8622,'plant',tiles,200,0);server.fail=true;client:releaseWork();assert(client.work==nil and not client:authorizeTile('TEST',1,1,'plant'))")
    def test_lost_reservation_reply_reuses_id(self):
        l=load();l.execute("""
        server.lostReply=true
        assert(not client:reserveWork('TEST',8622,'plant',tiles,200,0))
        local id=client.pendingWork.id
        client:advance(10000);client:sync(true)
        local w=client:reserveWork('TEST',8622,'plant',tiles,200,0);assert(w and workSequence==1)
        local n=0;for _,r in ipairs(requests)do if r.action=='reserve_work'then n=n+1;assert(r.request_id==id)end end;assert(n==2)
        """)
    def test_retry_read_is_local_and_active_work_is_not_delayed(self):
        l=load();l.execute("""
        server.grant=false
        client:reserveWork('TEST',8622,'plant',tiles,200,0)
        local n=#requests;local at=clock;local elapsed=client.elapsed
        for i=1,1000 do assert(client:workRetryRemaining('TEST',8622)>0)end
        assert(#requests==n and clock==at and client.elapsed==elapsed)
        client:advance(3000);server.grant=true
        local w=client:reserveWork('TEST',8622,'plant',tiles,200,0);assert(w)
        assert(client:workRetryRemaining('TEST',8622)==0,'active work inherited the request cooldown')
        """)

    def test_waiting_api_backoff_still_revokes_expired_tile_ownership(self):
        l=load();l.execute("""
        client:reserveWork('TEST',8622,'plant',tiles,200,0)
        client.healthy=false;client.retryAt=client.elapsed+60000;client.nextSyncAllowed=client.retryAt
        local n=#requests
        client:advance(29000);client:checkpoint()
        assert(client.work==nil and client:workRetryRemaining('TEST',8622)>0)
        assert(not client:authorizeTile('TEST',1,1,'plant')and #requests==n)
        """)

    def test_lost_reply_kind_change_exposes_the_existing_pending_reservation_wait(self):
        l=load();l.execute("""
        server.lostReply=true
        assert(not client:reserveWork('TEST',8622,'plant',tiles,200,0))
        local id=client.pendingWork.id
        client:advance(10000);client:sync(true)
        assert(not client:reserveWork('TEST',8622,'harvest',tiles,0,0))
        assert(client:workRetryRemaining('TEST',8622)>0 and client.pendingWork.id==id)
        """)

    def test_denial_and_waiting_do_not_spam_reservation_api(self):
        l=load();l.execute("""
        server.grant=false
        for i=1,500 do assert(not client:reserveWork('TEST',8622,'plant',tiles,200,0))end
        local n=0;for _,r in ipairs(requests)do if r.action=='reserve_work'then n=n+1 end end;assert(n==1)
        """)
    def test_farm_claim_busy_does_not_mark_bot_unhealthy(self):
        l=load();l.execute("""
        server.config.settings.work={max_bots_per_farm=5,lease_ms=120000,renew_ms=30000}
        client.remoteConfig.settings.work=server.config.settings.work
        client.farmClaimsSupported=true
        client.healthy=true
        local original=response
        function response(action,p)
         local status,r=original(action,p)
         if type(r)=='table'then r.capabilities={mixed_work=true,farm_claims=true}end
         if action=='claim_farm' then return 503,{error='Farm claims busy; retry later',retry_ms=1000} end
         return status,r
        end
        client:advance(3000)
        assert(client:claimFarm()==nil)
        assert(client.healthy)
        assert(client.retryAt>client.elapsed)
        assert(client.farmClaimError:find('busy',1,true))
        """)
    def test_farm_claim_works_while_world_is_exit(self):
        l=load();l.execute("""
        server.config.settings.work={max_bots_per_farm=5,lease_ms=120000,renew_ms=30000}
        client.remoteConfig.settings.work=server.config.settings.work
        client.farmClaimsSupported=true
        local original=response
        function response(action,p)
         local status,r=original(action,p)
         if type(r)=='table'then r.capabilities={mixed_work=true,farm_claims=true}end
         if action=='claim_farm'then return 200,{granted=true,farm_id='a',world='TEST',item_id=8622,door='ID',token='F1',remaining_ms=120000,server_time=1000000000000+clock}end
         return status,r
        end
        function bot:getWorld()return{name='EXIT'}end
        client:advance(3000)
        local claim=client:claimFarm()
        assert(claim and claim.farm_id=='a'and claim.token=='F1')
        """)
    def test_farm_claim_survives_changing_subserver_after_exit_online(self):
        l=load();l.execute("""
        server.config.settings.work={max_bots_per_farm=5,lease_ms=120000,renew_ms=30000}
        client.remoteConfig.settings.work=server.config.settings.work
        client.farmClaimsSupported=true
        local original=response
        function response(action,p)
         local status,r=original(action,p)
         if type(r)=='table'then r.capabilities={mixed_work=true,farm_claims=true}end
         if action=='claim_farm'then return 200,{granted=true,farm_id='a',world='TEST',item_id=8622,door='ID',token='F1',remaining_ms=120000,server_time=1000000000000+clock}end
         return status,r
        end
        function bot:getWorld()return{name='EXIT'}end
        client:advance(3000)
        local claim=client:claimFarm()
        assert(claim and claim.token=='F1')
        local hops=0
        bot.status=26
        function onSleep(ms)
         hops=hops+1
         if hops==1 or hops==3 then bot.status=1 else bot.status=26 end
         if hops>=4 then bot.status=1 end
        end
        client:checkpoint()
        assert(client.farmClaim and client.farmClaim.token=='F1','several warp subserver hops must keep the farm claim')
        bot.status=0
        function onSleep(ms) bot.status=1 end
        client:checkpoint()
        assert(client.farmClaim==nil)
        """)
    def test_draft_full_lua_files_compile_without_running(self):
        l=LuaRuntime(unpack_returned_tuples=True)
        l.execute('function check(s)local f,e=load(s);assert(f,e)end')
        for file in ('control-client.lua','work-control.lua','LATTICE_ROOT_ROTATION.lua'):
            l.globals().check((DRAFT/file).read_text(encoding='utf-8'))

if __name__=='__main__':unittest.main()
