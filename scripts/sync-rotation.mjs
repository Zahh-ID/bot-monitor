import{readFile,writeFile}from'node:fs/promises';
import{CROP_GROWTH}from'../lib/crop-growth.mjs';
for(const[source,target]of[['harvestpnb/LATTICE_ROOT_ROTATION.lua','LATTICE_ROOT_ROTATION.lua'],['malady/ROTATION_AUTO_CURE.lua','auto-cure.lua']]){
 await writeFile(new URL('../lua/'+target,import.meta.url),await readFile(new URL('../../../automation/'+source,import.meta.url),'utf8'),'utf8');
}
await writeFile(new URL('../lua/grow-times.lua',import.meta.url),'-- Wiki full durations; extra.growth verified as elapsed seconds by live 10s probe.\nreturn{\n'+Object.entries(CROP_GROWTH).map(([id,v])=>' ['+id+']='+v.seconds+',').join('\n')+'\n}\n','utf8');
console.log('Updated bundled rotation and Auto Cure from canonical workspace scripts');
