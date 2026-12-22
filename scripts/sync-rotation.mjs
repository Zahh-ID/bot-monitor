import{readFile,writeFile}from'node:fs/promises';
for(const[source,target]of[['harvestpnb/LATTICE_ROOT_ROTATION.lua','LATTICE_ROOT_ROTATION.lua'],['malady/ROTATION_AUTO_CURE.lua','auto-cure.lua']]){
 await writeFile(new URL('../lua/'+target,import.meta.url),await readFile(new URL('../../../automation/'+source,import.meta.url),'utf8'),'utf8');
}
console.log('Updated bundled rotation and Auto Cure from canonical workspace scripts');
