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
     seed_store_at=180,seed_store_batch=100,seed_reserve=80,cutting_store_at=200,collect_range=10,
     roots={enabled=true,max_hits=4,hit_sync_ms=150}}
    remote={allow=true,authorized=false,begin=0,remoteConfig={settings={roots={enabled=true}}}}
    function remote:initialConfig()return cfg end
    function remote:advance(ms)end
    function remote:checkpoint()if onCheckpoint then onCheckpoint()end end
    function remote:applied()end
    function remote:setPhase(p)self.phase=p end
    function remote:releaseRoot()self.authorized=false end
    function remote:beginRoot(world,x,y)assert(world=='FARM');self.begin=self.begin+1;self.authorized=self.allow;return self.allow end
    function remote:authorizeRoot()if onAuthorize then onAuthorize()end;return self.authorized end
    function remote:storage()end
    ROTATION_REMOTE=remote
    """)
    l.execute(extra)
    l.globals().api=l.execute(SOURCE.read_text(encoding='utf-8'))
    l.execute('api.initialize();api.farm()')
    return l
class ManagedRotationTests(unittest.TestCase):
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
if __name__=='__main__':unittest.main()
