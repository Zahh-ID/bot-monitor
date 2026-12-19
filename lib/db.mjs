import{MongoClient}from'mongodb';
export async function database(){const key=Symbol.for('root-rotation.mongo');if(!globalThis[key])globalThis[key]=(async()=>{if(!process.env.MONGODB_URI)throw Error('Database not configured');const client=new MongoClient(process.env.MONGODB_URI,{maxPoolSize:10,serverSelectionTimeoutMS:5000});await client.connect();return client.db(process.env.MONGODB_DB||'vendindex');})().catch(e=>{delete globalThis[key];throw e});return globalThis[key];}
export const LEGACY_COLLECTIONS=['farm_monitor_bots','farm_monitor_observations','farm_monitor_history'];
export const COLLECTIONS=['root_rotation_config','root_rotation_bots','root_rotation_claims','root_rotation_commands','root_rotation_events','root_rotation_storage','root_rotation_tile_ledgers'];
