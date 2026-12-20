// Combining recipes checked against Growtopia Wiki, 2026-12-20.
// A combine produces a SEED. Farming that seed produces the cutting used next.
const wiki=name=>'https://growtopiawiki.com/w/'+encodeURIComponent('Bountiful '+name).replaceAll('%20','_');
export const FERTILIZER={id:228,name:'Grow Spray Fertilizer',source:'https://growtopiawiki.com/w/Grow_Spray_Fertilizer'};
export const SOIL={id:8772,name:'Fertile Soil Block',source:'https://growtopiawiki.com/w/Fertile_Soil_Block'};
export const LOOMING_ROUTE=[
 {key:'lattice',name:'Flowering Lattice',block:8622,seed:8623,cutting:8740,parents:[],stage:0,x:24,y:55},
 {key:'dolls',name:"White Doll’s Eyes",wikiName:"White Doll's Eyes",block:8694,seed:8695,cutting:8764,parents:[],stage:0,x:24,y:225},
 {key:'jungle',name:'Jungle Temple',block:8646,seed:8647,cutting:8748,parents:[],stage:0,x:24,y:395},
 {key:'bamboo',name:'Bamboo Background',block:8670,seed:8671,cutting:8756,parents:[],stage:0,x:24,y:565},
 {key:'monkshood',name:'Monkshood',block:8700,seed:8701,cutting:8766,parents:['dolls','jungle'],stage:1,x:354,y:90},
 {key:'hydrangea',name:'Climbing Hydrangea Lattice',block:8628,seed:8629,cutting:8742,parents:['lattice','dolls'],stage:1,x:354,y:330},
 {key:'platform',name:'Bamboo Platform',block:8676,seed:8677,cutting:8758,parents:['bamboo','lattice'],stage:1,x:354,y:570},
 {key:'corpse',name:'Corpse Flower',block:8706,seed:8707,cutting:8768,parents:['dolls','monkshood'],stage:2,x:684,y:200},
 {key:'garland',name:'Flowering Garland',block:8634,seed:8635,cutting:8744,parents:['platform','hydrangea'],stage:2,x:684,y:510},
 {key:'looming',name:'Growtopian-Eating Looming Plant',block:8712,seed:8713,cutting:null,parents:['corpse','garland'],stage:3,x:1014,y:350},
].map(n=>({...n,source:wiki(n.wikiName||n.name)}));
export const ROUTE_MAP=Object.fromEntries(LOOMING_ROUTE.map(n=>[n.key,n]));
export const ROUTE_EDGES=LOOMING_ROUTE.flatMap(n=>n.parents.map(from=>({from,to:n.key})));
export function routeAncestors(key){
 const seen=new Set();
 function visit(k){if(seen.has(k))return;const n=ROUTE_MAP[k];if(!n)throw Error('Unknown route item');seen.add(k);n.parents.forEach(visit);}
 visit(key);return seen;
}
export function combineInputs(key){
 const n=ROUTE_MAP[key];if(!n)throw Error('Unknown route item');
 return n.parents.length?[...n.parents.map(k=>{const p=ROUTE_MAP[k];return{id:p.cutting,name:p.name+' Root Cutting',source:wiki((p.wikiName||p.name)+' Root Cutting')};}),FERTILIZER]:[];
}
export const COMBINE_PATH=LOOMING_ROUTE.filter(n=>n.parents.length);
