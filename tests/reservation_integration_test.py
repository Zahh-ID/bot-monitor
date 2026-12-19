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
local function state()return{session='S',generation='G',revision=1,mode=server.mode,config={enabled=true,settings=settings,farms={{id='farm',world='FARM',door='COKZAHH',item_id=8623}}},commands={}}end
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
     for i=1,math.min(n,#p.tiles)do r.tiles[#r.tiles+1]=p.tiles[i]end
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

def load():
    l=LuaRuntime(unpack_returned_tuples=True)
    l.execute((ROOT/'tests/rotation_fixture.lua').read_text(encoding='utf-8'))
    l.execute(ROTATION_SETUP)
    l.globals().JSON=l.execute((ROOT/'lua/json.lua').read_text(encoding='utf-8'))
    l.execute(HTTP)
    l.globals().factory=l.execute((DRAFT/'control-client.lua').read_text(encoding='utf-8'))
    l.globals().install=l.execute((DRAFT/'work-control.lua').read_text(encoding='utf-8'))
    l.execute("ROTATION_REMOTE=install(factory({url='http://draft',token='draft-local-test-token-123456789'}))")
    l.globals().api=l.execute((DRAFT/'LATTICE_ROOT_ROTATION.lua').read_text(encoding='utf-8'))
    l.execute('api.initialize();api.farm()')
    return l

class IntegrationTests(unittest.TestCase):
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
