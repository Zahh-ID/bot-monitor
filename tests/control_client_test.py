"""Native Lucifer HTTP protocol/claim guards with a fake transport; no game actions."""
from pathlib import Path
import json
import unittest
from lupa import LuaRuntime
ROOT=Path(__file__).resolve().parents[1]
SETUP=r"""
os=nil;BotStatus={online=1};Method={get=0,post=1};clock=0;requests={};logs={}
bot={index=1,name='tester',status=1,x=4,y=3,gem_count=0,proxy='unchanged-socks'}
function getBot()return bot end
function bot:getWorld()return{name='TEST'}end
function bot:getLog()return{append=function(_,s)logs[#logs+1]=s end}end
function sleep(ms)clock=clock+ms;if onSleep then onSleep(ms)end;assert(clock<120000,'unexpected test stall')end
server={mode='running',revision=1,enabled=true,grant=true}
server.config={enabled=true,settings={start_index=1,seed_storages={['8623']={world='STORE',door='ID',start_x=1,end_x=98,start_y=21,min_y=1}},pack_storage={world='PACK'},roots={enabled=true,lease_ms=30000,renew_ms=8000},polling={commands_ms=1000,heartbeat_ms=10000}},farms={{id='a',world='TEST',door='ID',item_id=8622}}}
function response(action,payload)
 local r={server_time=1000000000000+clock,generation='G',revision=server.revision,mode=server.mode,config=server.config,commands=server.commands or{}}
 if action=='register'then r.session='S'
 elseif action=='claim'then r={server_time=1000000000000+clock,granted=server.grant,resource='R',token='T',remaining_ms=30000,retry_ms=1000}
 elseif action=='renew'then if server.renewFail then return 409,{error='expired'}end;r={remaining_ms=30000,server_time=1000000000000+clock}
 elseif action=='release'then r={released=true,server_time=1000000000000+clock}end
 return 200,r
end
HttpClient={new=function()
 local h={}
 function h:setMethod(method)assert(method==Method.post,'native method enum required');self.method=method;self.methodSet=true end
 function h:setProxy()error('must never alter HTTP proxy')end
 function h:removeProxy()error('must never remove proxy')end
 function h:request()
  assert(self.methodSet and self.method==Method.post and self.url=='http://localhost:3200/api/worker')
  assert(self.headers.Authorization=='Bearer test-token')
  local p=JSON.decode(self.content);assert(p.protocol=='bountiful-root-rotation/v2');requests[#requests+1]=p
  if server.fail then return{error=1,status=0,body=''}end
  local status,data=response(p.action,p)
  return{error=0,status=status,body=JSON.encode(data)}
 end
 return h
end}
"""
def load():
    lua=LuaRuntime(unpack_returned_tuples=True)
    lua.globals().JSON=lua.execute((ROOT/'lua/json.lua').read_text(encoding='utf-8'))
    lua.execute(SETUP)
    lua.globals().factory=lua.execute((ROOT/'lua/control-client.lua').read_text(encoding='utf-8'))
    lua.execute("client=factory({url='http://localhost:3200',token='test-token'})")
    return lua
class ClientTests(unittest.TestCase):
    def test_startup_and_farming_use_thirty_second_timeout(self):
        l=load();l.execute("""
        local create=HttpClient.new
        HttpClient.new=function()
         local h=create();local request=h.request
         function h:request()
          assert(self.timeout==30)
          return request(self)
         end
         return h
        end
        client:initialConfig()
        server.fail=true;client:advance(3000);client:sync(true)
        assert(client.retryError:find('error=1',1,true)and client.retryError:find('timeout=30s',1,true))
        """)

    def test_retry_and_skip_are_acknowledged_only_after_safe_application(self):
        l=load();l.execute("""
        client:initialConfig();server.commands={{_id='skip1',seq=1,action='skip'}}
        client:advance(3000);client:checkpoint();assert(client.visitAction.action=='skip')
        for _,a in ipairs(client.acks)do assert(a.status~='completed')end
        local c=client:takeVisitAction();assert(c.action=='skip'and client.visitAction==nil)
        client:finishVisitAction(c);assert(client.acks[#client.acks].status=='completed')
        """)

    def test_storage_scan_time_is_captured_before_a_delayed_sync(self):
        l=load();l.execute("""
        client:initialConfig()
        function bot:getWorld()return{name='TEST',getObjects=function()return{{id=8623,count=80}}end}end
        client:storage('TEST');local observed=client.storageReport and client.storageReport.observed_ms
        -- An immediate report may already have been acknowledged; inspect the request.
        if not observed then for _,r in ipairs(requests)do if r.report and r.report.storage then observed=r.report.storage.observed_ms end end end
        assert(type(observed)=='number')
        client:advance(5000);assert(client:serverNow()>observed)
        """)

    def test_offline_requests_and_forced_sync_never_touch_http_or_world(self):
        l=load();l.execute("""
        client:initialConfig();local n=#requests
        bot.status=26
        function bot:getWorld()error('offline HTTP must not inspect native world')end
        for i=1,1000 do
         client:advance(100)
         assert(not client:sync(true))
         assert(not client:request('register'))
        end
        assert(#requests==n and not client.healthy)
        """)

    def test_offline_startup_yields_without_registering_until_reconnect(self):
        l=load();l.execute("""
        bot.status=26;local sleeps=0
        function onSleep(ms)
         assert(ms==1000)
         sleeps=sleeps+1;assert(#requests==0)
         if clock>=10000 then bot.status=1 end
        end
        client:initialConfig()
        assert(sleeps==10 and requests[1].action=='register')
        """)

    def test_disconnect_during_registration_backoff_suspends_retry(self):
        l=load();l.execute("""
        local original=response;local registrations=0
        function response(action,p)
         if action=='register'then
          registrations=registrations+1
          if registrations==1 then bot.status=26;return 503,{error='retry'}end
         end
         return original(action,p)
        end
        function onSleep()
         assert(#requests==1)
         if clock>=10000 then bot.status=1 end
        end
        client:initialConfig();assert(registrations==2 and clock>=10000)
        """)

    def test_disconnect_while_paused_suspends_polling_until_reconnect(self):
        l=load();l.execute("""
        client:initialConfig();server.mode='paused';client:advance(3000);client:sync(true)
        local before
        function onSleep(ms)
         if not before then bot.status=26;before=#requests;return end
         assert(#requests==before and ms==1000)
         if clock>=5000 then bot.status=1;server.mode='running';onSleep=nil end
        end
        client:checkpoint()
        assert(client.mode=='running' and client.healthy and clock>=5000)
        """)

    def test_json_roundtrip(self):
        l=load();j=l.globals().JSON
        for value in [{'x':'a\n\t"\\😀','b':False,'n':42},[1,2,{'s':'hello'}]]:
            self.assertEqual(json.loads(j.encode(j.decode(json.dumps(value)))),value)
    def test_json_rejects_executable_or_malformed_text(self):
        l=load();l.execute("assert(not pcall(JSON.decode,'os.execute(1)'));assert(not pcall(JSON.decode,'{bad}'))")
    def test_native_http_leaves_game_proxy_untouched(self):
        l=load();l.execute("client:initialConfig();assert(bot.proxy=='unchanged-socks'and bot.auto_reconnect==true);assert(requests[1].action=='register')")
    def test_seed_storage_keys_convert_to_numeric_ids(self):
        l=load();l.execute("local c=client:initialConfig();assert(c.seed_storages[8623].world=='STORE');assert(c.farms[1]=='TEST|ID|8622')")
    def test_configuration_ack_is_after_application(self):
        l=load();l.execute("client:initialConfig();assert(client.appliedRevision==0);client:applied();assert(client.appliedRevision==1)")
    def test_claim_granted_and_cached_for_five_root_batch(self):
        l=load();l.execute("client:initialConfig();assert(client:beginRoot('TEST',1,3));assert(client:beginRoot('TEST',4,3));local n=0;for _,r in ipairs(requests)do if r.action=='claim'then n=n+1 end end;assert(n==1)")
    def test_denied_claim_never_authorizes_hit_and_is_backed_off(self):
        l=load();l.execute("client:initialConfig();server.grant=false;assert(not client:beginRoot('TEST',1,3));assert(not client:authorizeRoot());assert(not client:beginRoot('TEST',2,3));local n=0;for _,r in ipairs(requests)do if r.action=='claim'then n=n+1 end end;assert(n==1)")
    def test_network_failure_stops_root_authorization(self):
        l=load();l.execute("client:initialConfig();assert(client:beginRoot('TEST',1,3));server.fail=true;client:advance(3000);client:sync(true);assert(not client:authorizeRoot())")
    def test_expired_renewal_discards_claim(self):
        l=load();l.execute("client:initialConfig();assert(client:beginRoot('TEST',1,3));client:advance(9000);server.renewFail=true;assert(not client:authorizeRoot());assert(client.claim==nil)")
    def test_pause_releases_claim_and_old_permit_is_not_reused_on_resume(self):
        l=load();l.execute("""
        client:initialConfig();assert(client:beginRoot('TEST',1,3))
        server.mode='paused';client:advance(3000);client:sync(true)
        function onSleep()if clock>=1000 then server.mode='running'end end
        client:checkpoint();assert(client.claim==nil and not client:authorizeRoot())
        local released=false;for _,r in ipairs(requests)do if r.action=='release'then released=true end end;assert(released)
        """)
    def test_new_farm_order_applies_after_current_visit(self):
        l=load();l.execute("""
        client:initialConfig();client:applied()
        server.config.farms={{id='b',world='NEXT',door='ID2',item_id=8622},{id='a',world='TEST',door='ID',item_id=8622}}
        server.revision=2;client:advance(3000)
        local c,i=client:nextVisit({},1)
        assert(i==1 and c.farms[1]=='NEXT|ID2|8622'and client.appliedRevision==1)
        client:applied();assert(client.appliedRevision==2)
        """)
    def test_removed_current_farm_continues_at_next_valid_position(self):
        l=load();l.execute("client:initialConfig();server.config.farms={{id='b',world='NEXT',door='ID2',item_id=8622}};client:advance(3000);local c,i=client:nextVisit({},1);assert(i==1 and c.farms[1]=='NEXT|ID2|8622')")
    def test_removed_or_changed_crop_visit_is_no_longer_worked(self):
        l=load();l.execute("client:initialConfig();assert(client:visitAllowed('TEST',8622,8623,1));server.config.farms={};client:advance(3000);client:sync(true);assert(not client:visitAllowed('TEST',8622,8623,1))")
    def test_no_enabled_farms_returns_for_cleanup_then_resumes_at_first_added_visit(self):
        l=load();l.execute("client:initialConfig();server.config.farms={};client:advance(3000);local c,i=client:nextVisit({},1);assert(#c.farms==0 and i==nil);server.config.farms={{id='new',world='NEXT',door='ID',item_id=8622}};local n,j=client:waitForVisit();assert(j==1 and n.farms[1]=='NEXT|ID|8622')")
    def test_command_polling_does_not_resend_unchanged_inventory_until_heartbeat(self):
        l=load();l.execute("client:initialConfig();client:applied();client:advance(3000);client:sync(true);client:advance(3000);client:sync(false);assert(requests[#requests].report==nil);client:advance(10000);client:sync(false);assert(requests[#requests].report~=nil)")
    def test_command_acknowledgement_and_completion(self):
        l=load();l.execute("server.commands={{_id='cmd',seq=1,action='start'}};client:initialConfig();client:advance(3000);client:sync(true);local found=false;for _,r in ipairs(requests)do for _,a in ipairs(r.acks or{})do if a.id=='cmd'and a.status=='completed'then found=true end end end;assert(found)")
    def test_completed_storage_observation_does_not_fabricate_counts(self):
        l=load();l.execute("client:initialConfig();function bot:getWorld()return{name='STORE',getObjects=function()return{{id=8677,count=200},{id=8671,count=10}}end}end;client:advance(3000);client:storage('STORE');local r=requests[#requests].report.storage;assert(r.items['8677']==200 and r.items['8671']==10 and r.stacks==2)")
    def test_forced_sync_bursts_cannot_bypass_polling_limit(self):
        l=load();l.execute("""
        client:initialConfig();local before=#requests
        for i=1,500 do client:sync(true)end
        assert(#requests==before,'forced calls must not bypass the sync interval')
        for i=1,600 do client:advance(100);client:sync(true)end
        assert(#requests-before<=20,'stalled loop sent too many sync requests')
        """)
    def test_claim_rate_limit_applies_across_different_root_batches(self):
        l=load();l.execute("""
        client:initialConfig();server.grant=false
        for i=1,100 do assert(not client:beginRoot('TEST',i*5,3))end
        local n=0;for _,r in ipairs(requests)do if r.action=='claim'then n=n+1 end end
        assert(n==1,'per-resource denial cooldown alone is insufficient')
        client:advance(1000);assert(not client:beginRoot('TEST',505,3))
        n=0;for _,r in ipairs(requests)do if r.action=='claim'then n=n+1 end end;assert(n==2)
        """)
    def test_transport_failure_backoff_blocks_all_action_types(self):
        l=load();l.execute("""
        client:initialConfig();server.fail=true
        client:request('claim',{});local n=#requests
        for i=1,100 do for _,a in ipairs({'register','sync','claim','renew','release'})do client:request(a,{})end end
        assert(#requests==n and not client.healthy)
        client:advance(4999);client:request('sync',{});assert(#requests==n)
        client:advance(1);client:request('sync',{});assert(#requests==n+1)
        client:advance(9999);client:request('sync',{});assert(#requests==n+1)
        client:advance(1);client:request('sync',{});assert(#requests==n+2)
        """)
    def test_registration_conflict_honors_session_retry_delay(self):
        l=load();l.execute("""
        local original=response;local n=0
        function response(action,p)
         if action=='register'then n=n+1;if n==1 then return 409,{error='live session',retry_ms=90000}end end
         return original(action,p)
        end
        client:initialConfig();assert(n==2 and clock>=90000)
        """)
    def test_registration_failure_retries_exponentially(self):
        l=load();l.execute("""
        local original=response;local n=0
        function response(action,p)
         if action=='register'then n=n+1;if n<=3 then return 503,{error='unavailable'}end end
         return original(action,p)
        end
        client:initialConfig();assert(n==4 and clock>=35000)
        """)
    def test_lost_claim_reply_reuses_request_id_after_backoff(self):
        l=load();l.execute("""
        client:initialConfig()
        local original=response;local n=0;local id
        function response(action,p)
         if action=='claim'then
          n=n+1
          if n==1 then id=p.request_id;return 503,{error='reply lost'}end
          assert(p.request_id==id,'claim retry must retain its idempotency key')
         end
         return original(action,p)
        end
        assert(not client:beginRoot('TEST',1,3))
        client:advance(5000);client:sync(true)
        assert(not client:beginRoot('TEST',6,3),'uncertain claim must be resolved before another batch')
        assert(client:beginRoot('TEST',1,3)and n==2)
        """)
    def test_queued_storage_reports_survive_sync_throttle(self):
        l=load();l.execute("""
        client:initialConfig()
        local current='A'
        function bot:getWorld()return{name=current,getObjects=function()return{{id=8677,count=200}}end}end
        client:storage('A');current='B';client:storage('B')
        assert(client.storageReports.A and client.storageReports.B)
        client:advance(3000);client:sync(true)
        client:advance(3000);client:sync(true)
        local worlds={}
        for _,r in ipairs(requests)do if r.report and r.report.storage then worlds[r.report.storage.world]=r.report.storage.items['8677']end end
        assert(worlds.A==200 and worlds.B==200)
        """)
    def test_subserver_disconnect_during_http_retains_storage_then_sends_from_next_world(self):
        l=load();l.execute("""
        client:initialConfig();local current='STORE'
        function bot:getWorld()return{name=current,getObjects=function()return{{id=8677,count=200}}end}end
        local create=HttpClient.new;local interrupt=true
        HttpClient.new=function()
         local h=create();local request=h.request
         function h:request()
          local p=JSON.decode(self.content)
          if interrupt and p.action=='sync'then
           interrupt=false;bot.status=26;server.fail=true
           local r=request(self);server.fail=false;return r
          end
          return request(self)
         end
         return h
        end
        client:advance(3000);client:storage('STORE')
        local saved=client.storageReports.STORE
        assert(saved and saved.items['8677']==200 and client.failures==0)
        local n=#requests
        for i=1,100 do client:advance(100);client:sync(true)end
        assert(#requests==n and client.storageReports.STORE==saved)
        function onSleep()bot.status=1;current='FARM'end
        client:checkpoint()
        assert(client.healthy and not client.storageReports.STORE)
        local sent=requests[#requests].report
        assert(sent.world=='FARM'and sent.storage.world=='STORE')
        assert(sent.storage.observed_ms==saved.observed_ms and sent.storage.items['8677']==200)
        """)

    def test_successful_old_report_does_not_erase_a_newer_queued_scan(self):
        l=load();l.execute("""
        client:initialConfig();local stock=200
        function bot:getWorld()return{name='STORE',getObjects=function()return{{id=8677,count=stock}}end}end
        local create=HttpClient.new;local once=true
        HttpClient.new=function()
         local h=create();local request=h.request
         function h:request()
          local r=request(self)
          if once then once=false;stock=80;client:advance(1);assert(client:captureStorage('STORE'))end
          return r
         end
         return h
        end
        client:advance(3000);client:storage('STORE')
        assert(client.storageReports.STORE and client.storageReports.STORE.items['8677']==80)
        client:advance(3000);client:sync(true)
        assert(not client.storageReports.STORE and requests[#requests].report.storage.items['8677']==80)
        """)

    def test_loading_storage_scan_is_deferred_without_fabricating_a_zero_count(self):
        l=load();l.execute("""
        client:initialConfig();local current='EXIT'
        function bot:getWorld()return{name=current,getObjects=function()return{{id=8677,count=200}}end}end
        local n=#requests;assert(client:storage('STORE')==false)
        assert(not client.storageReports.STORE and client.deferredScans.STORE)
        client:advance(3000);client:sync(true);assert(#requests==n)
        current='STORE';client:advance(1000);client:sync(true)
        assert(not client.deferredScans.STORE and requests[#requests].report.storage.items['8677']==200)
        """)
    def test_native_exception_does_not_leave_request_in_flight(self):
        l=load();l.execute("""
        client:initialConfig();HttpClient.new=function()error('native failure')end
        assert(client:request('sync')==nil)
        assert(not client.inFlight and not client.healthy and client.retryAt>client.elapsed)
        """)
    def test_deferred_roots_resume_polling_after_api_recovers(self):
        l=load();l.execute("""
        client:initialConfig();server.fail=true;client:advance(3000);client:sync(true)
        assert(not client:rootReady('TEST',1,3))
        server.fail=false;client:advance(10000)
        assert(client:rootReady('TEST',1,3)and client.healthy,'root deferral must not prevent recovery polling')
        """)
    def test_uncertain_old_batch_does_not_block_new_farms_forever(self):
        l=load();l.execute("""
        client:initialConfig();local original=response
        function response(action,p)if action=='claim'then return 503,{error='reply lost'}end;return original(action,p)end
        assert(not client:beginRoot('TEST',1,3))
        response=original;client:advance(40000);client:sync(true)
        assert(client:beginRoot('TEST',6,3),'uncertain claim must expire after its lease and settling window')
        """)
    def test_farm_claim_http_is_allowed_while_world_is_exit(self):
        l=load();l.execute("""
        client:initialConfig()
        function bot:getWorld()return{name='EXIT'}end
        client:advance(3000)
        local r,err=client:request('claim_farm',{request_id='exit-claim'})
        assert(err~='world transfer; reports retained for reconnect')
        """)
    def test_http_continues_when_getTile_throws_after_register(self):
        l=load();l.execute("""
        function bot:getWorld()return{name='TEST',getTile=function()error('tile not ready')end}end
        client:initialConfig()
        client:advance(3000)
        assert(client:sync(true)and client.healthy,'claim/sync HTTP must not require a ready tile')
        """)
if __name__=='__main__':unittest.main()
