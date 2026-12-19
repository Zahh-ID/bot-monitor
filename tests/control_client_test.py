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
  local p=JSON.decode(self.content);assert(p.protocol=='bountiful-root-rotation/v1');requests[#requests+1]=p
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
        l=load();l.execute("client:initialConfig();assert(client:beginRoot('TEST',1,3));server.fail=true;client:sync(true);assert(not client:authorizeRoot())")
    def test_expired_renewal_discards_claim(self):
        l=load();l.execute("client:initialConfig();assert(client:beginRoot('TEST',1,3));client:advance(9000);server.renewFail=true;assert(not client:authorizeRoot());assert(client.claim==nil)")
    def test_pause_releases_claim_and_old_permit_is_not_reused_on_resume(self):
        l=load();l.execute("""
        client:initialConfig();assert(client:beginRoot('TEST',1,3))
        server.mode='paused';client:sync(true)
        function onSleep()if clock>=1000 then server.mode='running'end end
        client:checkpoint();assert(client.claim==nil and not client:authorizeRoot())
        local released=false;for _,r in ipairs(requests)do if r.action=='release'then released=true end end;assert(released)
        """)
    def test_new_farm_order_applies_after_current_visit(self):
        l=load();l.execute("""
        client:initialConfig();client:applied()
        server.config.farms={{id='b',world='NEXT',door='ID2',item_id=8622},{id='a',world='TEST',door='ID',item_id=8622}}
        server.revision=2
        local c,i=client:nextVisit({},1)
        assert(i==1 and c.farms[1]=='NEXT|ID2|8622'and client.appliedRevision==1)
        client:applied();assert(client.appliedRevision==2)
        """)
    def test_removed_current_farm_continues_at_next_valid_position(self):
        l=load();l.execute("client:initialConfig();server.config.farms={{id='b',world='NEXT',door='ID2',item_id=8622}};local c,i=client:nextVisit({},1);assert(i==1 and c.farms[1]=='NEXT|ID2|8622')")
    def test_removed_or_changed_crop_visit_is_no_longer_worked(self):
        l=load();l.execute("client:initialConfig();assert(client:visitAllowed('TEST',8622,8623,1));server.config.farms={};client:sync(true);assert(not client:visitAllowed('TEST',8622,8623,1))")
    def test_no_enabled_farms_returns_for_cleanup_then_resumes_at_first_added_visit(self):
        l=load();l.execute("client:initialConfig();server.config.farms={};local c,i=client:nextVisit({},1);assert(#c.farms==0 and i==nil);server.config.farms={{id='new',world='NEXT',door='ID',item_id=8622}};local n,j=client:waitForVisit();assert(j==1 and n.farms[1]=='NEXT|ID|8622')")
    def test_command_polling_does_not_resend_unchanged_inventory_until_heartbeat(self):
        l=load();l.execute("client:initialConfig();client:applied();client:sync(true);client:advance(1000);client:sync(false);assert(requests[#requests].report==nil);client:advance(10000);client:sync(false);assert(requests[#requests].report~=nil)")
    def test_command_acknowledgement_and_completion(self):
        l=load();l.execute("server.commands={{_id='cmd',seq=1,action='start'}};client:initialConfig();client:sync(true);local found=false;for _,r in ipairs(requests)do for _,a in ipairs(r.acks or{})do if a.id=='cmd'and a.status=='completed'then found=true end end end;assert(found)")
    def test_completed_storage_observation_does_not_fabricate_counts(self):
        l=load();l.execute("client:initialConfig();function bot:getWorld()return{name='STORE',getObjects=function()return{{id=8677,count=200},{id=8671,count=10}}end}end;client:storage('STORE');local r=requests[#requests].report.storage;assert(r.items['8677']==200 and r.items['8671']==10 and r.stacks==2)")
if __name__=='__main__':unittest.main()
