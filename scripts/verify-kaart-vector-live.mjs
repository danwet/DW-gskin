import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['lib/gev/kaart-vector-live.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {maakVectorLiveLagen,geschatteVliegtuigPositie,interpoleerVectorPunt}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
// Pure synthetic data and fake MapLibre. No browser/GPU/real locations or providers.
const T=1770000000000;
const point=(id,lon=4.5,lat=52.1)=>({id,lon,lat,label:'Fictieve positie '+id,detail:'Testbron'});
const plane={...point('XTEST'),gemetenOp:T,snelheidKmh:600,richting:90};
assert.deepEqual(geschatteVliegtuigPositie(plane,T-1000),[4.5,52.1]);
assert(geschatteVliegtuigPositie(plane,T+175000)[0]>4.5);
assert.deepEqual(geschatteVliegtuigPositie(plane,T+175000),geschatteVliegtuigPositie(plane,T+600000));
assert.deepEqual(geschatteVliegtuigPositie({...plane,richting:undefined},T+60000),[4.5,52.1]);
assert.equal(Math.abs(interpoleerVectorPunt([179,20],[-179,20],.5)[0]),180);
const layers=new Map([['focus-werkroute-lijn',{id:'focus-werkroute-lijn'}]]),sources=new Map(),images=new Set(),pending=new Map();
let projection="mercator",center={lng:4.5,lat:52.1};
let time=T,frameId=0,frameTime=0,queryLayer='focus-live-vliegtuigen',addedRadar=0,radarBefore;
const map={
 addSource(id,config){assert(!sources.has(id));if(config.type==='raster')addedRadar++;sources.set(id,{...config,setData(data){this.data=structuredClone(data)}});},
 getSource:id=>sources.get(id),removeSource:id=>sources.delete(id),
 addLayer(layer,before){assert(!layers.has(layer.id));layers.set(layer.id,structuredClone(layer));if(layer.type==='raster')radarBefore=before;},
 getLayer:id=>layers.get(id),removeLayer:id=>layers.delete(id),
 getStyle:()=>({layers:[...layers.values()]}),getProjection:()=>({type:projection}),getZoom:()=>3,getCenter:()=>center,
 addImage(id){images.add(id)},hasImage:id=>images.has(id),removeImage:id=>images.delete(id),
 setLayoutProperty(id,k,v){layers.get(id).layout[k]=v;},
 queryRenderedFeatures(_pos,{layers:allowed}){if(!allowed.includes(queryLayer))return [];const l=layers.get(queryLayer);return (sources.get(l.source)?.data?.features??[]).slice(0,1).map(f=>({...f,layer:l}));},
 project([lon,lat]){return {x:lon*10,y:lat*2}},
 getCanvas:()=>({clientWidth:1000,clientHeight:1000,getBoundingClientRect:()=>({left:10,top:20,width:2000,height:2000})})
};
const live=maakVectorLiveLagen(map,{nu:()=>time,frame(f){const id=++frameId;pending.set(id,f);return id;},cancel:id=>pending.delete(id),reduce:()=>false,beeld:()=>({width:64,height:64,data:new Uint8Array(64*64*4)})});
const advance=ms=>{time+=ms;frameTime+=ms;for(const [id,f] of [...pending]){pending.delete(id);f(frameTime);}};
const coords=id=>sources.get('focus-live-'+id+'-bron').data.features[0].geometry.coordinates;
live.toonLaag('vliegtuigen',{tijd:T,punten:[plane]},'#7dc4f3');
assert.equal(layers.get('focus-live-vliegtuigen').layout['icon-size'],25/64);
const flight=live.kiesPunt({x:45,y:104});assert.equal(flight.callsign,plane.label);assert.equal(flight.lon,4.5);
const before=live.ankerPunt(flight);assert.deepEqual(before,{x:100,y:228.4});
advance(1000);assert(coords('vliegtuigen')[0]>4.5);assert(live.ankerPunt(flight).x>before.x);assert.equal(flight.lon,4.5,'selection retains measured longitude');
projection='globe';center={lng:-175.5,lat:-52.1};assert.equal(live.ankerPunt(flight),null,'back hemisphere cannot hold a moving popup');center={lng:4.5,lat:52.1};assert(live.ankerPunt(flight));projection='mercator';
live.toonLaag('ov',{tijd:T,punten:[point('bus')]},'#66dac1');
live.toonLaag('ov',{tijd:T+1000,punten:[point('bus',4.6)]},'#66dac1');
assert.deepEqual(coords('ov'),[4.5,52.1]);advance(325);assert(Math.abs(coords('ov')[0]-4.55)<.00001);
advance(325);assert.deepEqual(coords('ov'),[4.6,52.1]);queryLayer='focus-live-ov';
assert.match(live.kiesPunt({x:46,y:104}).detail,/Laatst gemeten OV-positie/);
live.toonLaag('scheepvaart',{tijd:T,punten:[point('civiel-0')]},'#70bec5');queryLayer='focus-live-scheepvaart';const ship=live.kiesPunt({x:45,y:104});assert(live.ankerPunt(ship));
live.toonLaag('scheepvaart',{tijd:T+1000,punten:[point('civiel-0',4.7)]},'#70bec5');
assert.deepEqual(coords('scheepvaart'),[4.7,52.1],'AIS index must not become a tracked vessel');assert.equal(live.ankerPunt(ship),null,'anonymous ship index is not a stable popup identity');
live.toonLaag('wind',{tijd:T,punten:[{...point('weer'),richting:90}]},'#90cbd9');
assert.equal(layers.get('focus-live-wind').paint['circle-radius'],4);
const radar={tijd:T,punten:[],radar:{host:'https://tilecache.rainviewer.com',pad:'/v2/radar/fixture'}};
live.toonLaag('radar',radar,'#71aeea');live.toonLaag('radar',{...radar,tijd:T+1},'#71aeea');
assert.equal(addedRadar,1);assert.equal(radarBefore,'focus-werkroute-lijn');assert.equal(layers.get('focus-live-radar').paint['raster-opacity'],.32);
assert.deepEqual(sources.get('focus-live-radar-bron').tiles,['https://tilecache.rainviewer.com/v2/radar/fixture/256/{z}/{x}/{y}/2/1_1.png']);
live.toonLaag('radar',{...radar,radar:{host:'https://fixture.invalid',pad:'/v2/radar/fixture'}},'#71aeea');assert.equal(addedRadar,1);
live.zicht(false);assert.equal(pending.size,0);assert.equal(live.ankerPunt(flight),null);assert.equal(live.kiesPunt({x:45,y:104}),null);assert.equal(layers.get('focus-live-radar').layout.visibility,'none');
live.zicht(true);assert.equal(layers.get('focus-live-radar').layout.visibility,'visible');live.verwijderLaag('vliegtuigen');
assert.equal(live.ankerPunt(flight),null);
live.destroy();assert.equal(sources.size,0);assert.deepEqual([...layers.keys()],['focus-werkroute-lijn']);assert.equal(images.size,0);assert.equal(pending.size,0);
// A delayed measurement can land behind the currently displayed position.
// That is a correction, not a U-turn. Simulate both marker and worker timing.
time=T;frameTime=0;queryLayer='focus-live-vliegtuigen';
let writes=0,asyncWrite=false,complete;
const syncAdd=map.addSource;
map.addSource=(id,config)=>{
 syncAdd(id,config);const src=sources.get(id),set=src.setData;
 src.setData=data=>{writes++;set.call(src,data);if(asyncWrite)return new Promise(resolve=>{assert(!complete,'only one frame may be in flight');complete=resolve;});};
};
const motion=maakVectorLiveLagen(map,{nu:()=>time,frame(f){const id=++frameId;pending.set(id,f);return id;},cancel:id=>pending.delete(id),reduce:()=>false,beeld:()=>({width:64,height:64,data:new Uint8Array(64*64*4)})});
const heading=()=>sources.get('focus-live-vliegtuigen-bron').data.features[0].properties.richting;
const snap=(p,t)=>motion.toonLaag('vliegtuigen',{tijd:t,punten:[p]},'#7dc4f3');
const east={...plane,lat:0,lon:0};snap(east,T);
advance(60000);const predicted=coords('vliegtuigen');
// 40-second-old sample, position ~1km behind the estimated point at that time.
const measured=geschatteVliegtuigPositie(east,T+20000);
const lagged={...east,gemetenOp:T+20000,lon:measured[0]-.009,lat:measured[1]+.002,richting:91};
snap(lagged,T+60000);assert(Math.abs(coords('vliegtuigen')[0]-predicted[0])<1e-8,'refresh has no jump');
let prev=coords('vliegtuigen');
for(let i=0;i<100;i++){
 advance(100);const next=coords('vliegtuigen'),speed=(next[0]-prev[0])*111.195*36000;
 assert(speed>400&&speed<800,`same-course correction should continue forward at plausible speed: ${speed}`);prev=next;
}
assert.equal(heading(),90,'tiny track differences should not jiggle the icon');
const last=coords('vliegtuigen');snap({...lagged,lon:-1,richting:270},T+70000);
assert(Math.abs(coords('vliegtuigen')[0]-last[0])<1e-8,'same measurement timestamp cannot restart or reverse flight');
advance(100);assert(coords('vliegtuigen')[0]>last[0]);
// Legitimate new measured turn including shortest-arc rotation.
const turn={...east,gemetenOp:time,lon:coords('vliegtuigen')[0],lat:coords('vliegtuigen')[1],richting:359};
snap(turn,time);advance(2500);assert.equal(heading(),359);
const turn2={...turn,gemetenOp:time,lon:coords('vliegtuigen')[0],lat:coords('vliegtuigen')[1],richting:5};
snap(turn2,time);advance(1250);assert(Math.abs(heading()-2)<1e-6,'northbound rotation must pass zero, not swing around');
advance(1250);assert.equal(heading(),5);
// Worker backpressure: ten frames while parsing, one current follow-up only.
asyncWrite=true;advance(100);const beforeWrites=writes;
for(let i=0;i<10;i++)advance(100);
assert.equal(writes,beforeWrites,'no setData backlog');
let finish=complete;complete=undefined;asyncWrite=false;finish();await Promise.resolve();
assert.equal(writes,beforeWrites+1,'only latest frame follows in-flight source write');
advance(200000);const stale=coords('vliegtuigen');advance(10000);assert.deepEqual(coords('vliegtuigen'),stale,'stale measurement holds, including pending residual');assert.equal(pending.size,0);
motion.destroy();
console.log('Vector live: bestaande vliegtuigiconen, bounded voorspelling, gemeten OV, statische AIS/wind, radar URL/ordering, selectie/anker, hide/destroy zonder provider of GPU: OK');
