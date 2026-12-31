"use client";
import{useMemo,useState}from'react';
import{STORE_PACKS,applyStorePack,packSprite,storePack}from'../lib/store-packs.mjs';
import{Badge,Button,Empty,Field,Sprite,Toggle,catalogItemName,fmt,useItemCatalog}from'./dashboard-ui.jsx';

const PREVIEW_ITEMS=8;
function PackContents({pack,names,expanded,onMore}){
 const ids=pack.items||[];
 const shown=expanded?ids:ids.slice(0,PREVIEW_ITEMS);
 return <div className="store-pack-contents">{shown.map(id=><span className="item-chip" key={id} title={catalogItemName(id,names)+' · Item ID '+id}><Sprite id={id} size={24}/><span>{catalogItemName(id,names)}</span></span>)}{ids.length>PREVIEW_ITEMS&&<Button className="quiet" onClick={onMore}>{expanded?'Show fewer contents':'Show all '+ids.length+' items'}</Button>}</div>;
}

export default function StorePackPurchases({draft,editing,edit,onEdit}){
 const names=useItemCatalog();
 const[query,setQuery]=useState(''),[expanded,setExpanded]=useState(false);
 const purchases=draft.settings.purchases||{};
 const selected=storePack(purchases.key)||STORE_PACKS[0];
 const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
 const packs=useMemo(()=>STORE_PACKS.filter(pack=>{
  if(!words.length)return true;
  const hay=(pack.name+' '+pack.key+' '+pack.price+' '+pack.items.join(' ')).toLowerCase();
  return words.every(word=>hay.includes(word)||pack.items.some(id=>catalogItemName(id,names).toLowerCase().includes(word)));
 }),[query,names]);
 const choose=key=>edit(d=>{d.settings.purchases=applyStorePack(d.settings.purchases,key);setExpanded(false)});
 return <section className="panel store-pack-panel"><div className="panel-head"><div><h2>Store pack purchases</h2><p>Pick one store pack. Each card shows the pack sprite, gem price, store key, and the items that pack can give.</p></div><div className="button-row">{!editing&&<Button onClick={onEdit}>Edit purchases</Button>}<Sprite id={packSprite(selected)} size={36}/></div></div>
 <div className="store-pack-body">
  <div className="store-pack-selected"><Sprite id={packSprite(selected)} size={48}/><div><b>{selected.name}</b><p>{fmt(selected.price)} gems · {selected.key}</p><small>{selected.items.length} possible item{selected.items.length===1?'':'s'}</small></div><Badge tone={purchases.enabled?'green':''}>{purchases.enabled?'Buying enabled':'Buying off'}</Badge></div>
  <PackContents pack={selected} names={names} expanded={expanded} onMore={()=>setExpanded(v=>!v)}/>
  <div className="form-grid store-pack-fields">{[['Start at gems','start_gems'],['Buy until below gems','stop_gems'],['Minimum request gap (ms)','interval_ms'],['Receipt timeout (ms)','receipt_timeout_ms']].map(([label,k])=><Field key={k} label={label} type="number" disabled={!editing} value={purchases[k]} onChange={v=>edit(d=>{d.settings.purchases[k]=v})}/>)}<Toggle disabled={!editing} label="Enable purchases" checked={!!purchases.enabled} onChange={v=>edit(d=>{d.settings.purchases.enabled=v})}/></div>
  <div className="view-toolbar store-pack-toolbar"><Field label="Find pack, key, price, or item" value={query} onChange={setQuery} placeholder="Clothes Pack, world_lock, 370…"/><Badge>{packs.length} / {STORE_PACKS.length} packs</Badge></div>
  <div className="store-pack-grid">{packs.map(pack=><button type="button" key={pack.key} className={'store-pack-card'+(pack.key===selected.key?' selected':'')} disabled={!editing} onClick={()=>choose(pack.key)} aria-pressed={pack.key===selected.key}><Sprite id={packSprite(pack)} size={36}/><span><b>{pack.name}</b><small>{fmt(pack.price)} gems</small><small>{pack.key}</small><small>{pack.items.length===1?catalogItemName(pack.items[0],names):pack.items.length+' items'}</small></span></button>)}</div>
  {!packs.length&&<Empty>No matching store packs.</Empty>}
  <p className="annotation">Grow Spray is bought and stored with root cuttings. Every other store pack is bought and dropped in the separate shop-storage world, together with custom drops. Start and stop gem amounts rise to the pack price when a more expensive pack is selected.</p>
 </div></section>;
}
