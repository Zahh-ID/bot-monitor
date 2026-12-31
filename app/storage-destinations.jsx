"use client";
import{useState}from'react';
import{storage}from'../lib/catalog.mjs';
import{availableStorageChoices,deleteStorageRow,moveStorageRow,storageRowDependents,storageRows,updateStorageRow}from'../lib/storage-list.mjs';
import{Badge,Button,Empty,Field,Item,Modal,Sprite,Toggle,catalogItemName,fmt,time,useItemCatalog}from'./dashboard-ui.jsx';

const PREVIEW_ITEMS=3;
const worldKey=value=>String(value||'').toUpperCase();
function observationMap(data){return Object.fromEntries((data.storage||[]).map(row=>[worldKey(row._id),row]))}
function stockItems(observation){return Object.entries(observation?.items||{})}
function matchesQuery(query,world,label,items,names){
 const q=query.trim().toLowerCase();
 if(!q)return true;
 if((world+' '+label).toLowerCase().includes(q))return true;
 return items.some(([id])=>catalogItemName(id,names).toLowerCase().includes(q)||String(id)===q);
}
function ObservationMeta({observation,now}){
 if(!observation)return <p className="storage-stock-empty">No dropped-item scan yet.</p>;
 const age=now-new Date(observation.observed_at).getTime(),contested=new Date(observation.contested_until).getTime()>now;
 return <div className="storage-stock-meta"><Badge tone={contested?'amber':age>60000?'amber':'green'}>{contested?'Concurrent changes':age>60000?'Stale observation':'Recent observation'}</Badge><small>Observed {time(observation.observed_at)} · #{observation.bot_index} · {observation.reporter_name||'Name unavailable'} · {fmt(observation.stacks)} stacks</small>{!observation.ordered&&<small>Legacy runner: scan time is unknown.</small>}{contested&&<small>Nearby scans disagree while bots are moving items.</small>}</div>;
}
function DroppedItems({items,onMore}){
 if(!items.length)return null;
 return <div className="storage-stock"><div className="stock-items">{items.slice(0,PREVIEW_ITEMS).map(([id,n])=><Item key={id} id={id} count={n}/>)}</div>{items.length>PREVIEW_ITEMS&&<Button className="storage-more" onClick={onMore}>Show more · {items.length-PREVIEW_ITEMS} more</Button>}</div>;
}

export default function StorageDestinations({draft,data,editing,edit,onEdit,scope='normal'}){
 const names=useItemCatalog();
 const[query,setQuery]=useState(''),[detail,setDetail]=useState(null),[confirm,setConfirm]=useState(null),[error,setError]=useState('');
 const packScope=scope==='pack';
 const inScope=purpose=>packScope?purpose==='shop':purpose!=='shop';
 const rows=storageRows(draft).filter(row=>inScope(row.purpose)),choices=availableStorageChoices(draft).filter(choice=>inScope(choice.purpose)),observations=observationMap(data);
 const listed=packScope?rows:[...rows.filter(row=>row.purpose==='pack'),...rows.filter(row=>row.purpose!=='pack')];
 const extras=packScope?[]:(data.storage||[]).filter(row=>!storageRows(draft).some(dest=>worldKey(dest.destination.world)===worldKey(row._id)));
 const visible=listed.filter(row=>matchesQuery(query,row.destination.world,row.label+' '+row.kind,stockItems(observations[worldKey(row.destination.world)]),names));
 const visibleExtras=extras.filter(row=>matchesQuery(query,row._id,'Observed storage',stockItems(row),names));
 const patch=(row,destination,extra={})=>{try{edit(d=>updateStorageRow(d,row.key,destination,{purpose:extra.purpose??row.purpose,enabled:extra.enabled??row.enabled}));setError('')}catch(e){setError(e.message)}};
 const beginAdd=()=>{try{edit(d=>updateStorageRow(d,crypto.randomUUID(),storage('',21,''),{add:true,purpose:choices[0].purpose,enabled:true}));setError('')}catch(e){setError(e.message)}};
 const move=(key,to)=>edit(d=>moveStorageRow(d,key,to));
 return <section className="panel"><div className="panel-head"><div><h2>{packScope?'Pack storage worlds':'Storage worlds'}</h2><p>{packScope?rows.length+' shop-pack and custom-drop worlds. These stay separate from cuttings and seeds.':rows.length+' cutting and seed worlds. Dropped items and world settings stay on the same preview.'}</p></div><div className="button-row">{editing?<Button className="primary" disabled={storageRows(draft).length>=200||!choices.length} onClick={beginAdd}>{packScope?'Add pack storage':'Add storage'}</Button>:<Button onClick={onEdit}>{packScope?'Edit pack storage':'Edit storage'}</Button>}</div></div>
 <div className="view-toolbar"><Field label="Find storage world or item" value={query} onChange={setQuery}/><Badge>{editing?'Edit mode':'Read-only'}</Badge></div>
 {error&&<p className="error storage-list-note">{error}</p>}
 <div className="storage-visit-list">{visible.map(row=>{
  const index=listed.findIndex(r=>r.key===row.key),prev=listed[index-1],next=listed[index+1],group=purpose=>purpose==='pack'||purpose==='shop'?purpose:'seed',sameGroup=other=>other&&group(other.purpose)===group(row.purpose),observation=observations[worldKey(row.destination.world)],items=stockItems(observation);
  return <article className={'storage-world-card'+(observation&&new Date(observation.contested_until).getTime()>data.server_time?' issue-amber':'')} key={row.key}>
   <div className="storage-world-head">
    <div className="storage-order"><b>{String(index+1).padStart(2,'0')}</b>{editing&&<><Button disabled={!sameGroup(prev)} onClick={()=>move(row.key,rows.findIndex(r=>r.key===prev.key))} aria-label={'Move '+(row.destination.world||'new storage')+' up'}>Up</Button><Button disabled={!sameGroup(next)} onClick={()=>move(row.key,rows.findIndex(r=>r.key===next.key))} aria-label={'Move '+(row.destination.world||'new storage')+' down'}>Down</Button></>}</div>
    <Sprite id={row.item_id} size={36}/>
    <div className="storage-visit-main"><b>{row.destination.world||'New storage'}</b><p>{row.label}</p>{!editing&&<small>Drop grid X {row.destination.start_x}–{row.destination.end_x} · Y {row.destination.start_y} down to {row.destination.min_y}</small>}</div>
    <div className="storage-visit-meta"><Badge tone={row.active?'green':row.enabled?'amber':''}>{row.active?'Active':row.enabled?'Backup':'Disabled'}</Badge><small>{row.kind}</small><small>{storageRowDependents(draft,row.key).length} enabled farm visits</small></div>
   </div>
   {editing&&<div className="storage-world-settings">
    <div className="form-pair"><Field label="World" value={row.destination.world} onChange={world=>patch(row,{...row.destination,world:world.toUpperCase()})}/><Field label="Door ID" type="password" value={row.destination.door} autoComplete="off" onChange={door=>patch(row,{...row.destination,door})}/></div>
    <label className="field"><span>Storage purpose</span><select value={row.purpose} onChange={e=>patch(row,row.destination,{purpose:e.target.value})}>{choices.map(choice=><option key={choice.purpose} value={choice.purpose}>{choice.label}</option>)}</select></label>
    <div className="form-pair">{[['Start X','start_x'],['End X','end_x'],['Start Y','start_y'],['Minimum Y','min_y']].map(([label,key])=><Field key={key} label={label} type="number" value={row.destination[key]} onChange={value=>patch(row,{...row.destination,[key]:value})}/>)}</div>
    <div className="button-row"><Toggle label="Enabled" checked={row.enabled} onChange={enabled=>patch(row,row.destination,{enabled})}/>{row.enabled&&!row.active&&<Button onClick={()=>move(row.key,rows.findIndex(r=>r.purpose===row.purpose))}>Use first</Button>}{confirm===row.key?<><Button className="danger" onClick={()=>{edit(d=>deleteStorageRow(d,row.key));setConfirm(null)}}>Delete from draft</Button><Button onClick={()=>setConfirm(null)}>Keep</Button></>:<Button className="danger" onClick={()=>setConfirm(row.key)}>Delete</Button>}</div>
   </div>}
   <ObservationMeta observation={observation} now={data.server_time}/>
   <DroppedItems items={items} onMore={()=>setDetail({world:row.destination.world||'New storage',label:row.label,sprite:row.item_id,items,observation})}/>
  </article>;
 })}
 {visibleExtras.map(observation=>{
  const items=stockItems(observation);
  return <article className="storage-world-card" key={'observed-'+observation._id}><div className="storage-world-head"><div className="storage-order"><b>—</b></div><Sprite id={Number(items[0]?.[0])||8772} size={36}/><div className="storage-visit-main"><b>{observation._id}</b><p>Observed storage</p><small>This world is not on the configured storage list.</small></div><div className="storage-visit-meta"><Badge>Observed</Badge></div></div><ObservationMeta observation={observation} now={data.server_time}/><DroppedItems items={items} onMore={()=>setDetail({world:observation._id,label:'Observed storage',sprite:Number(items[0]?.[0])||8772,items,observation})}/></article>;
 })}
 </div>
 {!visible.length&&!visibleExtras.length&&<Empty>{rows.length||extras.length?'No matching storage worlds.':packScope?'No pack storage worlds configured. Add a shop-pack destination to the draft.':'No cutting or seed storage worlds configured. Add a destination to the draft.'}</Empty>}
 <p className="annotation storage-list-note">{packScope?'Shop packs and custom drops use these worlds. They must stay different from root-cutting storage. Only Grow Spray can share the cutting world.':'Root cuttings, Grow Spray and crop seeds use these worlds. Shop packs and custom drops are on Pack storage.'} Dropped items are the last observed stock for that world, not a live inventory guarantee. Multiple worlds may share a purpose. Reorder or use “Use first” to switch the active world. Running bots apply valid published settings at a safe transition.</p>
 {detail&&<Modal title={detail.world+' · dropped items'} onClose={()=>setDetail(null)} wide><div className="storage-detail-head"><Sprite id={detail.sprite} size={40}/><div><b>{detail.world}</b><p>{detail.label}</p></div><Badge>{detail.items.length} items</Badge></div><ObservationMeta observation={detail.observation} now={data.server_time}/><div className="stock-items storage-detail-items">{detail.items.map(([id,n])=><Item key={id} id={id} count={n}/>)}</div></Modal>}
 </section>;
}
