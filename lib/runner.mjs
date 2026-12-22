import{readFile}from'node:fs/promises';import path from'node:path';
export async function runnerSource(url,token){
 if(!token||token.length<24||token.startsWith('replace-'))throw Error('ROTATION_BOT_TOKEN is not configured');
 if(!/^https?:\/\//.test(url))throw Error('Monitor URL must be HTTP or HTTPS');
 const dir=path.join(process.cwd(),'lua');
 const[json,client,work,cure,growth,rotation]=await Promise.all(['json.lua','control-client.lua','work-control.lua','auto-cure.lua','grow-times.lua','LATTICE_ROOT_ROTATION.lua'].map(f=>readFile(path.join(dir,f),'utf8')));
 return '-- Root Control v2: tile reservations; home PNB for every crop/bot.\n-- Execute separately on each bot. Contains a private bot API credential: do not share.\nlocal JSON=(function()\n'+json+'\nend)()\nlocal createControl=(function()\n'+client+'\nend)()\nlocal installReservations=(function()\n'+work+'\nend)()\nlocal ROTATION_CURE_FACTORY=(function()\n'+cure+'\nend)()\nlocal ROTATION_GROW_TIMES=(function()\n'+growth+'\nend)()\nlocal control=installReservations(createControl({url='+JSON.stringify(url)+',token='+JSON.stringify(token)+'}))\nlocal ok,err=xpcall(function()\nlocal ROTATION_REMOTE=control\n'+rotation+'\nend,debug.traceback)\nif not ok then control:error(err)end\n';
}
