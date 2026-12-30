import{createHash,randomBytes}from'node:crypto';
import{database}from'./db.mjs';

const USERS='root_rotation_users';
const META='root_rotation_meta';

export function hashToken(token){return createHash('sha256').update(String(token)).digest('hex');}
export function newWorkerToken(){return randomBytes(32).toString('base64url');}
export function tenantPrefix(discordId,ownerId){
 if(ownerId&&discordId===ownerId)return 'root_rotation_';
 return 'root_rotation_u'+discordId+'_';
}

async function collections(){
 const db=await database();
 return{db,users:db.collection(USERS),meta:db.collection(META)};
}

export async function ownerDiscordId(){
 if(process.env.DISCORD_OWNER_ID&&/^\d{5,32}$/.test(process.env.DISCORD_OWNER_ID))return process.env.DISCORD_OWNER_ID;
 const{meta}=await collections();
 const doc=await meta.findOne({_id:'owner'});
 return doc?.discord_id||null;
}

export async function claimOwnerIfNeeded(discordId){
 if(process.env.DISCORD_OWNER_ID&&/^\d{5,32}$/.test(process.env.DISCORD_OWNER_ID))return process.env.DISCORD_OWNER_ID;
 const{meta}=await collections();
 await meta.updateOne({_id:'owner'},{$setOnInsert:{discord_id:discordId,at:new Date()}},{upsert:true});
 const doc=await meta.findOne({_id:'owner'});
 return doc.discord_id;
}

export async function upsertDiscordUser(profile){
 const discordId=String(profile.id||'');
 if(!/^\d{5,32}$/.test(discordId))throw Object.assign(Error('Invalid Discord user'),{status:400});
 const ownerId=await claimOwnerIfNeeded(discordId);
 const{users}=await collections();
 const existing=await users.findOne({_id:discordId});
 const workerToken=existing?.worker_token||(discordId===ownerId&&process.env.ROTATION_BOT_TOKEN)||newWorkerToken();
 const doc={
  username:String(profile.username||'').slice(0,80),
  global_name:String(profile.global_name||profile.username||'').slice(0,80),
  avatar:typeof profile.avatar==='string'?profile.avatar.slice(0,80):null,
  worker_token:workerToken,
  worker_token_hash:hashToken(workerToken),
  owner:discordId===ownerId,
  updated_at:new Date()
 };
 await users.updateOne({_id:discordId},{$set:doc,$setOnInsert:{created_at:new Date()}},{upsert:true});
 return{discordId,ownerId,prefix:tenantPrefix(discordId,ownerId),empty:discordId!==ownerId,...doc};
}

export async function userById(discordId){
 const{users}=await collections();
 const user=await users.findOne({_id:discordId});
 if(!user)return null;
 const ownerId=await ownerDiscordId();
 return{discordId,ownerId,prefix:tenantPrefix(discordId,ownerId),empty:discordId!==ownerId,username:user.username,global_name:user.global_name,avatar:user.avatar,worker_token:user.worker_token,owner:discordId===ownerId};
}

export async function userByWorkerToken(token){
 if(!token)return null;
 if(process.env.ROTATION_BOT_TOKEN&&token===process.env.ROTATION_BOT_TOKEN){
  const ownerId=await ownerDiscordId();
  return{discordId:ownerId||'owner',ownerId,prefix:'root_rotation_',empty:false,owner:true,worker_token:token};
 }
 const{users}=await collections();
 const user=await users.findOne({worker_token_hash:hashToken(token)});
 if(!user)return null;
 return userById(user._id);
}
