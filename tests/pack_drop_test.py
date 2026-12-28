"""Custom items use the existing storage trip and real drop guards."""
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
 assert(current==pack and not self.auto_collect,'custom drop outside pack storage')
 assert(self.status==BotStatus.online and current:getTile(self.x,self.y).fg==0 and current:getTile(self.x+1,self.y).fg==0,'unsafe drop position')
 local stacks,total=0,0
 for _,o in pairs(current.objects)do if math.floor(o.x/32+.49)==self.x+1 and math.floor(o.y/32)==self.y then stacks=stacks+1;total=total+o.count end end
 assert(stacks<20 and total+n<=4000,'custom drop into full cell')
 actions[#actions+1]={'drop',id,n,current.name};inventory[id]=inventory[id]-n;object(current,id,n,self.x+1,self.y)
end
'''

class PackDropTests(unittest.TestCase):
    def test_normal_pack_visit_drops_only_enabled_items_and_keeps_requested_count(self):
        l=load();l.execute(SETUP);l.execute("""
        assert(api.store(false));assert(current==pack)
        assert(inventory[1234]==10 and inventory[5678]==50 and inventory[999]==12)
        assert(inventory[8623]==50 and inventory[8622]==5 and inventory[8740]==0)
        local visits=0;for _,a in ipairs(actions)do if a[1]=='warp'and a[2]=='PACK'then visits=visits+1 end end
        assert(visits==1,'extra pack visit')
        """)
    def test_seed_storage_trip_does_not_drop_custom_items(self):
        l=load();l.execute(SETUP);l.execute("inventory[8740]=0;inventory[8623]=180;assert(api.store(false));assert(current==storage and inventory[1234]==75)")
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
    def test_custom_items_alone_never_trigger_a_trip(self):
        l=load();l.execute(SETUP);l.execute("inventory[8740]=0;local n=#actions;assert(not api.store(false));assert(#actions==n and inventory[1234]==75)")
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
        l=load();l.execute(SETUP);l.execute("cfg.pack_drops.items[1].keep=100;assert(api.store(false));assert(inventory[1234]==75)")

if __name__=='__main__':unittest.main()
