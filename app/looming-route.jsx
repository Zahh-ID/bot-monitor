"use client";
import{useState}from'react';
import{LOOMING_ROUTE,ROUTE_MAP,ROUTE_EDGES,COMBINE_PATH,FERTILIZER,SOIL,routeAncestors,combineInputs}from'../lib/looming-route.mjs';

function Sprite({id,size=32}){return <img src={'/sprites/'+id+'.png'} width={size} height={size} alt="" draggable={false} className="loom-sprite"/>}
function Ingredient({item}){return <span className="loom-ingredient"><Sprite id={item.id}/><span>{item.name}</span></span>}
function Recipe({node}){return <div className="loom-recipe">{combineInputs(node.key).map((item,i)=><span className="loom-recipe-part" key={item.id}>{i>0&&<span className="loom-plus">+</span>}<Ingredient item={item}/></span>)}<span className="loom-plus">→</span><Ingredient item={{id:node.seed,name:node.name+' Seed'}}/></div>}
export default function LoomingRoute({farms=[]}){
 const[selected,setSelected]=useState('looming'),[zoom,setZoom]=useState(1);
 const node=ROUTE_MAP[selected],active=routeAncestors(selected),width=1320,height=770;
 const configured=farms.filter(f=>f.enabled&&(f.item_id===node.block||f.item_id===node.seed));
 return <div className="loom-planner">
  <section className="panel">
   <div className="panel-head"><div><h2>From Blast crops to Looming Plant</h2><p>Follow the cuttings. Combine into a seed, then farm its mature roots for the next recipe.</p></div><span className="badge">PATH ONLY</span></div>
   <div className="loom-toolbar"><span className="loom-supply"><Sprite id={FERTILIZER.id}/><span>Every combine uses <b>Grow Spray Fertilizer</b></span></span><div className="button-row"><button onClick={()=>setSelected('looming')}>Show full path</button><button aria-label="Zoom out" disabled={zoom<=.65} onClick={()=>setZoom(z=>Math.max(.65,z-.15))}>−</button><span className="muted">{Math.round(zoom*100)}%</span><button aria-label="Zoom in" disabled={zoom>=1.3} onClick={()=>setZoom(z=>Math.min(1.3,z+.15))}>+</button></div></div>
   <div className="loom-scroll" role="region" aria-label="Looming Plant ingredient path; scroll horizontally" tabIndex={0}>
    <div style={{width:width*zoom,height:height*zoom}}><div className="loom-diagram" style={{width,height,transform:`scale(${zoom})`}}>
     {['BLAST CROP ROOTS','FIRST COMBINES','NEXT COMBINES','LOOMING PLANT'].map((title,i)=><span key={title} className="loom-stage" style={{left:24+i*330}}>{title}</span>)}
     <svg width={width} height={height} aria-hidden="true" className="loom-edges"><defs><marker id="loom-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7" fill="none" stroke="currentColor"/></marker></defs>{ROUTE_EDGES.map(e=>{const a=ROUTE_MAP[e.from],b=ROUTE_MAP[e.to],x=a.x+268,y=a.y+76,end=b.x-6,ey=b.y+76;return <path key={e.from+e.to} className={active.has(e.from)&&active.has(e.to)?'active':''} markerEnd="url(#loom-arrow)" d={`M${x},${y} C${x+65},${y} ${end-65},${ey} ${end},${ey}`}/>;})}</svg>
     {LOOMING_ROUTE.map(n=><button key={n.key} type="button" className={'loom-node'+(selected===n.key?' selected':'')+(!active.has(n.key)?' dimmed':'')} style={{left:n.x,top:n.y}} aria-pressed={selected===n.key} aria-label={'Show '+n.name+' ingredient path'} onClick={()=>setSelected(n.key)}>
      <span className="loom-node-head"><Sprite id={n.block} size={44}/><span><small>{n.stage===0?'BLAST CROP':n.key==='looming'?'TARGET SEED':'COMBINE → FARM'}</small><b>{n.name}</b></span></span>
      <span className="loom-node-flow"><Sprite id={n.seed} size={24}/><span>{n.cutting?'Seed → mature roots → cutting':'Seed from Chemical Combiner'}</span>{n.cutting&&<Sprite id={n.cutting} size={24}/>}</span>
     </button>)}
    </div></div>
   </div><p className="loom-caption">Select a crop to highlight its ingredients. Grow the combined seed on Fertile Soil and harvest its mature roots before the next combine.</p>
  </section>
  <section className="panel loom-detail" aria-live="polite"><div className="panel-head"><div className="loom-detail-title"><Sprite id={node.block} size={48}/><div><h2>{node.name}</h2><p>{node.parents.length?'Chemical Combiner recipe':'Starting crop from Bountiful Blast'}</p></div></div><a href={node.source} target="_blank" rel="noreferrer">Wiki recipe ↗</a></div>
   <div className="loom-detail-body">{node.parents.length?<Recipe node={node}/>:<p className="muted">Farm this Blast crop on Fertile Soil to obtain its root cuttings.</p>}
    {node.cutting?<><div className="loom-farm"><Ingredient item={{id:node.seed,name:node.name+' Seed'}}/><span>→ grow and replant on</span><Ingredient item={SOIL}/><span>→</span><Ingredient item={{id:node.block+4,name:node.name+' Mature Roots'}}/><span>→ harvest</span><Ingredient item={{id:node.cutting,name:node.name+' Root Cutting'}}/></div><p className="loom-configured">Configured farms: {configured.length?configured.map(f=>f.world).filter((w,i,a)=>a.indexOf(w)===i).join(' · '):'None assigned for this crop'}</p></>:<p className="loom-target">The final combine produces the Looming Plant Seed. This is the end of the ingredient path.</p>}
   </div>
  </section>
  <section className="panel"><div className="panel-head"><div><h2>Combine order</h2><p>Farm each intermediate seed for its root cuttings before continuing along its branch.</p></div></div><div className="loom-steps">{COMBINE_PATH.map(n=><article key={n.key}><div className="loom-step-heading"><Sprite id={n.block}/><h3>{n.name}</h3><button className="quiet" onClick={()=>setSelected(n.key)}>Highlight path ↗</button></div><Recipe node={n}/>{n.cutting&&<p className="muted">Farm this seed → {n.name} Root Cutting</p>}</article>)}</div></section>
 </div>;
}
