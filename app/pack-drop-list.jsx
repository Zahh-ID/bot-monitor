"use client";
import{useEffect,useState}from'react';
import{Badge,Button,Empty,Field,Toggle}from'./dashboard-ui.jsx';

let catalogPromise;
function catalog(){return catalogPromise??=(fetch('/item-names.json',{cache:'force-cache'}).then(r=>{if(!r.ok)throw Error('Item catalogue unavailable');return r.json()}).catch(e=>{catalogPromise=null;throw e}))}
function ItemSprite({id}){return <img className="gt-sprite" src={'https://cdn.growtopiawiki.com/sprites/'+id+'.png'} width="36" height="36" alt="" loading="lazy" onError={e=>{e.currentTarget.style.visibility='hidden'}}/>}

export default function PackDropList({draft,editing,edit,onEdit}){
 const [names,setNames]=useState({}),[error,setError]=useState(''),[query,setQuery]=useState('');
 useEffect(()=>{let active=true;catalog().then(value=>{if(active)setNames(value)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[]);
 const value=draft.settings.pack_drops??{enabled:true,items:[]};
 const update=change=>edit(d=>{d.settings.pack_drops??={enabled:true,items:[]};change(d.settings.pack_drops)});
 const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
 const results=words.length?Object.entries(names).filter(([id,name])=>Number(id)>0&&![18,32,112].includes(Number(id))&&!value.items.some(r=>r.item_id===Number(id))&&(id===query.trim()||words.every(word=>name.toLowerCase().includes(word)))).sort((a,b)=>Number(b[0]===query.trim())-Number(a[0]===query.trim())||a[1].length-b[1].length).slice(0,16):[];
 return <section className="panel"><div className="panel-head"><div><h2>Custom cutting-storage drops</h2><p>Deposit listed items in {(draft.settings.pack_storage?.world||'cutting storage')} with root cuttings and Grow Spray. Bought store packs stay in {(draft.settings.shop_storage?.world||'pack storage')}. Keep 0 to store the entire stack.</p></div>{!editing&&<Button onClick={onEdit}>Edit drop list</Button>}</div><div className="pack-drop-body"><Badge>{value.items.length} / 100 items</Badge><Toggle label="Enable custom drops" disabled={!editing} checked={value.enabled} onChange={enabled=>update(v=>{v.enabled=enabled})}/><p className="annotation">Custom drops share the cutting world. Only bought store-pack items use pack storage, and that world must stay different from cuttings. Changes apply at a safe farm transition. Current crop seeds/blocks keep their existing handling.</p>
 {value.items.map(row=><div className="pack-drop-row" key={row.item_id}><ItemSprite id={row.item_id}/><div><b>{names[row.item_id]||'Item '+row.item_id}</b><small>ID {row.item_id}</small></div><Field label="Keep in inventory" type="number" min="0" max="200" disabled={!editing} value={row.keep} onChange={keep=>update(v=>{v.items.find(r=>r.item_id===row.item_id).keep=keep})}/><Toggle label="Enabled" disabled={!editing} checked={row.enabled} onChange={enabled=>update(v=>{v.items.find(r=>r.item_id===row.item_id).enabled=enabled})}/><Button disabled={!editing} onClick={()=>update(v=>{v.items=v.items.filter(r=>r.item_id!==row.item_id)})}>Remove</Button></div>)}
 {!value.items.length&&<Empty>No custom items. Root cuttings and Grow Spray stay in cutting storage.</Empty>}
 {editing&&<><Field label="Find an item by name or exact ID" value={query} onChange={setQuery} placeholder="Comet Dust, Antimatter…"/><div className="pack-drop-results">{results.map(([id,name])=><Button key={id} disabled={value.items.length>=100} onClick={()=>{update(v=>v.items.push({item_id:Number(id),keep:0,enabled:true}));setQuery('')}}><ItemSprite id={id}/><span>{name}<small>ID {id}</small></span><Badge>Add</Badge></Button>)}</div>{words.length>0&&!results.length&&!error&&<p className="muted">{Object.keys(names).length?'No matching items.':'Loading item catalogue…'}</p>}</>}
 {error&&<p className="error">{error}</p>}<small>Edits stay in your draft until you review and publish. Latest-state updates do not overwrite your draft.</small></div></section>;
}
