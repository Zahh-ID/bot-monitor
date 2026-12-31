"""Custom items drop with cuttings, never in bought store-pack storage."""
from pathlib import Path
import runpy
import unittest

load=runpy.run_path(str(Path(__file__).with_name('managed_rotation_test.py')))['load']
SETUP=r'''
cfg.pack_drops={enabled=true,items={{item_id=1234,keep=10,enabled=true},{item_id=5678,keep=0,enabled=false}}}
inventory={[8740]=200,[1234]=75,[5678]=50,[8623]=50,[8622]=5,[999]=12}
local original=bot.drop
function bot:drop(id,n)
 if id~=1234 and id~=5678 then return original(self,id,n)end
 assert(current==pack and not self.auto_collect,'custom drop outside cutting storage')
 assert(self.status==BotStatus.online and current:getTile(self.x,self.y).fg==0 and current:getTile(self.x+1,self.y).fg==0,'unsafe drop position')
 local stacks,total=0,0
 for _,o in pairs(current.objects)do if math.floor(o.x/32+.49)==self.x+1 and math.floor(o.y/32)==self.y then stacks=stacks+1;total=total+o.count end end
 assert(stacks<20 and total+n<=4000,'custom drop into full cell')
 actions[#actions+1]={'drop',id,n,current.name};inventory[id]=inventory[id]-n;object(current,id,n,self.x+1,self.y)
end
'''

class PackDropTests(unittest.TestCase):
    def test_cutting_visit_drops_custom_items_with_cuttings(self):
        l=load();l.execute(SETUP);l.execute("""
        assert(api.store(false));assert(current==pack)
        assert(inventory[1234]==10 and inventory[5678]==50 and inventory[999]==12)
        assert(inventory[8623]==50 and inventory[8622]==5 and inventory[8740]==0)
        local packVisits,shopVisits=0,0
        for _,a in ipairs(actions)do
         if a[1]=='warp'and a[2]=='PACK'then packVisits=packVisits+1 end
         if a[1]=='warp'and a[2]=='SHOP'then shopVisits=shopVisits+1 end
         assert(not(a[1]=='drop'and a[2]==1234 and a[4]=='SHOP'),'custom drop entered pack storage')
        end
        assert(packVisits==1 and shopVisits==0,'custom drops must share the cutting world')
        """)
    def test_seed_storage_trip_does_not_drop_custom_items_in_seed_world(self):
        l=load();l.execute(SETUP);l.execute("""
        inventory[8740]=0;inventory[8623]=180;assert(api.store(false));assert(inventory[1234]==10 and current==pack)
        for _,a in ipairs(actions)do assert(not(a[1]=='drop'and a[2]==1234 and a[4]=='STORE'),'custom drop in seed storage')end
        """)
    def test_rejected_custom_drop_rescans_capacity_before_retry(self):
        l=load();l.execute(SETUP);l.execute("""
        local drop=bot.drop;local rejected=false
        function bot:drop(id,n)
         if id==1234 and not rejected then
          rejected=true;for i=1,20 do object(pack,999,200,self.x+1,self.y)end
          return
         end
         return drop(self,id,n)
        end
        assert(api.store(false));assert(rejected and inventory[1234]==10)
        """)
    def test_disabled_list_does_not_drop_custom_items(self):
        l=load();l.execute(SETUP);l.execute("cfg.pack_drops.enabled=false;assert(api.store(false));assert(inventory[1234]==75)")
    def test_custom_items_alone_visit_cutting_storage_not_pack_storage(self):
        l=load();l.execute(SETUP);l.execute("""
        inventory[8740]=0;assert(api.store(false));assert(current==pack and inventory[1234]==10)
        for _,a in ipairs(actions)do assert(not(a[1]=='warp'and a[2]=='SHOP'),'custom drops entered bought-pack storage')end
        """)
    def test_full_cells_and_white_door_are_skipped_using_existing_guards(self):
        l=load();l.execute(SETUP);l.execute("""
        pack:getTile(1,4).fg=6
        for i=1,20 do object(pack,999,200,2,4)end
        assert(api.store(false));assert(inventory[1234]==10)
        """)
    def test_current_crop_materials_and_builtin_outputs_keep_existing_rules(self):
        l=load();l.execute(SETUP);l.execute("""
        for _,id in ipairs({8622,8623,8740,228,18,32,112})do cfg.pack_drops.items[#cfg.pack_drops.items+1]={item_id=id,keep=0,enabled=true}end
        assert(api.store(false));assert(inventory[8623]==50 and inventory[8622]==5 and inventory[1234]==10)
        """)
    def test_keep_above_carried_count_does_not_send_custom_drop(self):
        l=load();l.execute(SETUP);l.execute("cfg.pack_drops.items[1].keep=100;inventory[8740]=0;assert(not api.store(false));assert(inventory[1234]==75)")
    def test_same_world_shop_storage_still_drops_custom_items_with_cuttings(self):
        l=load();l.execute(SETUP);l.execute("""
        cfg.shop_storage.world='PACK'
        assert(api.store(false));assert(inventory[1234]==10 and inventory[8740]==0)
        """)
    def test_missing_shop_storage_still_drops_custom_items_with_cuttings(self):
        l=load();l.execute(SETUP);l.execute("""
        cfg.shop_storage=nil;inventory[8740]=0
        assert(api.store(false));assert(inventory[1234]==10 and current==pack)
        """)
    def test_crop_change_unloads_custom_items_with_cuttings(self):
        l=load();l.execute(SETUP);l.execute("""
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
        inventory[8740]=7;actions={}
        api.nextFarm();assert(current.name=='NEXT' and inventory[1234]==10 and inventory[8740]==0)
        local packVisits,shopVisits=0,0
        for _,a in ipairs(actions)do
         if a[1]=='warp'and a[2]=='PACK'then packVisits=packVisits+1 end
         if a[1]=='warp'and a[2]=='SHOP'then shopVisits=shopVisits+1 end
         assert(not(a[1]=='drop'and a[2]==1234 and a[4]=='SHOP'),'custom drop in bought-pack storage')
        end
        assert(packVisits==1 and shopVisits==0)
        """)
    def test_shop_pack_is_bought_and_dropped_in_shop_storage(self):
        l=load();l.execute(SETUP);l.execute("""
        inventory[8740]=0;inventory[1234]=10
        cfg.purchases={enabled=true,key='clothes',name='Clothes Pack',item_id=370,price=50,items={370},start_gems=200,stop_gems=151,interval_ms=500,receipt_timeout_ms=2000}
        bot.gem_count=200
        function bot:buy(key)
         assert(key=='clothes' and current==shop,'shop pack bought outside shop storage')
         inventory[370]=(inventory[370]or 0)+1;bot.gem_count=bot.gem_count-50
        end
        local drop=bot.drop
        function bot:drop(id,n)
         if id==370 then
          assert(current==shop and not self.auto_collect,'shop pack dropped outside shop storage')
          actions[#actions+1]={'drop',id,n,current.name};inventory[id]=inventory[id]-n;object(shop,id,n,self.x+1,self.y)
          return
         end
         return drop(self,id,n)
        end
        inventory[8623]=180;assert(api.store(false))
        assert((inventory[370]or 0)==0 and bot.gem_count==150)
        local shopVisit=false
        for _,a in ipairs(actions)do
         if a[1]=='warp'and a[2]=='SHOP'then shopVisit=true end
         assert(not(a[1]=='drop'and a[2]==370 and a[4]~='SHOP'),'shop pack left shop storage')
        end
        assert(shopVisit)
        """)

if __name__=='__main__':unittest.main()
