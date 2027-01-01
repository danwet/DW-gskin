import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {validateStyleMin} from '@maplibre/maplibre-gl-style-spec';
const b=await build({stdin:{resolveDir:process.cwd(),contents:"export * from './lib/gev/kaart-vector-live';export {parseWeather} from './lib/gev/focus-layer-data';export {plaatsWeerIconen,WEER_ICON_AFSTAND} from './lib/gev/kaart-aqi-glyph';"},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {maakVectorLiveLagen,geschatteVliegtuigPositie,interpoleerVectorPunt,vliegtuigKleuren,parseWeather,plaatsWeerIconen,WEER_ICON_AFSTAND}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
// Pure synthetic data and fake MapLibre. No browser/GPU/real locations or providers.
const T=1770000000000;
// A nearby third station must not become a new collision after moving the pair.
const stations=[{key:'w1',laag:'wind',x:100,y:100},{key:'a1',laag:'luchtkwaliteit',x:100,y:112},{key:'w2',laag:'wind',x:130,y:109},{key:'a2',laag:'luchtkwaliteit',x:300,y:100}];
const shifts=plaatsWeerIconen(stations);assert.equal(shifts.has('a2'),false);assert.deepEqual(plaatsWeerIconen([...stations].reverse()),shifts);
for(let i=0;i<stations.length;i++)for(let j=i+1;j<stations.length;j++){const a=stations[i],b=stations[j];if(Math.abs(a.y-b.y)<WEER_ICON_AFSTAND)assert(Math.abs(a.x+(shifts.get(a.key)??0)-b.x-(shifts.get(b.key)??0))>=WEER_ICON_AFSTAND-.001);}
assert.equal(plaatsWeerIconen(stations.filter(p=>p.laag==='wind')).size,0);

const point=(id,lon=4.5,lat=52.1)=>({id,lon,lat,label:'Fictieve positie '+id,detail:'Testbron'});
const plane={...point('XTEST'),gemetenOp:T,snelheidKmh:600,richting:90};
assert.deepEqual(geschatteVliegtuigPositie(plane,T-1000),[4.5,52.1]);
assert(geschatteVliegtuigPositie(plane,T+175000)[0]>4.5);
assert.deepEqual(geschatteVliegtuigPositie(plane,T+175000),geschatteVliegtuigPositie(plane,T+600000));
assert.deepEqual(geschatteVliegtuigPositie({...plane,richting:undefined},T+60000),[4.5,52.1]);
assert.equal(Math.abs(interpoleerVectorPunt([179,20],[-179,20],.5)[0]),180);
const layers=new Map([['focus-werkroute-lijn',{id:'focus-werkroute-lijn'}]]),sources=new Map(),images=new Set(),pending=new Map();
let projection="mercator",center={lng:4.5,lat:52.1};
let imageUpdates=0,beeldDonker=[],ovDonker=[];
let time=T,frameId=0,frameTime=0,queryLayer='focus-live-vliegtuigen',addedRadar=0,radarBefore;
const map={
 addSource(id,config){assert(!sources.has(id));if(config.type==='raster')addedRadar++;sources.set(id,{...config,setData(data){this.data=structuredClone(data)}});},
 getSource:id=>sources.get(id),removeSource:id=>sources.delete(id),
 addLayer(layer,before){assert(!layers.has(layer.id));layers.set(layer.id,structuredClone(layer));if(layer.type==='raster')radarBefore=before;},
 getLayer:id=>layers.get(id),removeLayer:id=>layers.delete(id),
 getStyle:()=>({layers:[...layers.values()]}),getProjection:()=>({type:projection}),getZoom:()=>3,getCenter:()=>center,
 addImage(id){images.add(id)},updateImage(id,img){assert(images.has(id));assert.equal(img.width,64);assert.equal(img.height,64);imageUpdates++;},hasImage:id=>images.has(id),removeImage:id=>images.delete(id),
 setLayoutProperty(id,k,v){layers.get(id).layout[k]=v;},
 queryRenderedFeatures(_pos,{layers:allowed}){if(!allowed.includes(queryLayer))return [];const l=layers.get(queryLayer);return (sources.get(l.source)?.data?.features??[]).slice(0,1).map(f=>({...f,layer:l}));},
 project([lon,lat]){return {x:lon*10,y:lat*2}},
 getCanvas:()=>({clientWidth:1000,clientHeight:1000,getBoundingClientRect:()=>({left:10,top:20,width:2000,height:2000})})
};
const live=maakVectorLiveLagen(map,{nu:()=>time,frame(f){const id=++frameId;pending.set(id,f);return id;},cancel:id=>pending.delete(id),reduce:()=>false,beeld:donker=>{beeldDonker.push(donker);return {width:64,height:64,data:new Uint8Array(64*64*4)};},ovBeeld:donker=>{ovDonker.push(donker);return {width:64,height:64,data:new Uint8Array(64*64*4)};},windBeeld:()=>({width:64,height:64,data:new Uint8Array(64*64*4)}),aqiBeeld:()=>({width:64,height:64,data:new Uint8Array(64*64*4)})});
const advance=ms=>{time+=ms;frameTime+=ms;for(const [id,f] of [...pending]){pending.delete(id);f(frameTime);}};
const coords=id=>sources.get('focus-live-'+id+'-bron').data.features[0].geometry.coordinates;
live.toonLaag('vliegtuigen',{tijd:T,punten:[plane,{...plane,id:'mil-fixture',label:'Militair vliegtuig',militair:true,lon:4.7}]},'#7dc4f3');
assert.equal(layers.get('focus-live-vliegtuigen').layout['icon-size'],25/64);
const flight=live.kiesPunt({x:45,y:104});assert.equal(flight.callsign,plane.label);assert.equal(flight.lon,4.5);
const before=live.ankerPunt(flight);assert.deepEqual(before,{x:100,y:228.4});
// AQI categories are still presented as text beside the true numeric value.
const sourceAqi=parseWeather([40,41,61,81].map((aqi,i)=>({latitude:52+i/10,longitude:4.5,current:{european_aqi:aqi,time:new Date(T).toISOString().slice(0,19)}})),'luchtkwaliteit',T);
assert.deepEqual(sourceAqi.punten.map(p=>[p.label,p.kleur,p.detail]),[['AQI 40','#82bb89','Europees model · CAMS · kleurklasse groen (≤ 40)'],['AQI 41','#e4cb74','Europees model · CAMS · kleurklasse geel (40–60)'],['AQI 61','#e1a45c','Europees model · CAMS · kleurklasse oranje (60–80)'],['AQI 81','#d87667','Europees model · CAMS · kleurklasse rood (> 80)']]);
assert.equal(vliegtuigKleuren(false).vulling,'#505887');assert.equal(vliegtuigKleuren(true).vulling,'#c2c7ee');
assert.notEqual(vliegtuigKleuren(false).contour,vliegtuigKleuren(false).vulling);assert.notEqual(vliegtuigKleuren(true).contour,vliegtuigKleuren(true).vulling);
const aircraftSource=sources.get('focus-live-vliegtuigen-bron');
live.thema(true);live.thema(true);live.thema(false);
assert.deepEqual(beeldDonker,[false,false,true,true,false,false]);assert.equal(imageUpdates,4);assert.equal(vliegtuigKleuren(false,true).vulling,'#425d3e');assert.equal(vliegtuigKleuren(true,true).vulling,'#9cae89');assert.equal(sources.get('focus-live-vliegtuigen-bron'),aircraftSource);assert.deepEqual(live.ankerPunt(flight),before);

advance(1000);assert(coords('vliegtuigen')[0]>4.5);assert.deepEqual(sources.get('focus-live-vliegtuigen-bron').data.features[1].geometry.coordinates,[4.7,52.1]);assert(live.ankerPunt(flight).x>before.x);assert.equal(flight.lon,4.5,'selection retains measured longitude');
projection='globe';center={lng:-175.5,lat:-52.1};assert.equal(live.ankerPunt(flight),null,'back hemisphere cannot hold a moving popup');center={lng:4.5,lat:52.1};assert(live.ankerPunt(flight));projection='mercator';
const ovMeta={routeId:'internal-route',tripId:'internal-trip',realtimeTripId:null,destination:'Fictieve eindhalte'};live.toonLaag('ov',{tijd:T,punten:[{...point('bus'),label:'Lijn onbekend',ov:ovMeta}]},'#66dac1');
const ovLayer=layers.get('focus-live-ov');assert.equal(ovLayer.type,'symbol');assert.equal(ovLayer.layout['icon-size'],18/64);assert.equal(ovLayer.layout['icon-rotation-alignment'],'viewport');const ovSource=sources.get('focus-live-ov-bron');live.thema(true);live.thema(false);assert.deepEqual(ovDonker,[false,true,false]);assert.equal(sources.get('focus-live-ov-bron'),ovSource);
live.toonLaag('ov',{tijd:T+1000,punten:[{...point('bus',4.6),label:'Lijn onbekend',ov:ovMeta}]},'#66dac1');
assert.deepEqual(coords('ov'),[4.5,52.1]);advance(325);assert(Math.abs(coords('ov')[0]-4.55)<.00001);
advance(325);assert.deepEqual(coords('ov'),[4.6,52.1]);queryLayer='focus-live-ov';
const ovSelection=live.kiesPunt({x:46,y:104});assert.equal(ovSelection.detail,undefined);assert.equal(ovSelection.label,'Lijn onbekend');assert.deepEqual(ovSelection.ov,ovMeta);
live.toonLaag('scheepvaart',{tijd:T,punten:[point('civiel-0')]},'#70bec5');queryLayer='focus-live-scheepvaart';const ship=live.kiesPunt({x:45,y:104});assert(live.ankerPunt(ship));
live.toonLaag('scheepvaart',{tijd:T+1000,punten:[point('civiel-0',4.7)]},'#70bec5');
assert.deepEqual(coords('scheepvaart'),[4.7,52.1],'AIS index must not become a tracked vessel');assert.equal(live.ankerPunt(ship),null,'anonymous ship index is not a stable popup identity');
live.toonLaag('wind',{tijd:T,punten:[{...point('weer'),richting:90}]},'#90cbd9');
assert.equal(layers.get('focus-live-wind').type,'symbol');
assert.equal(layers.get('focus-live-wind').layout['icon-image'],'focus-live-wind-beeld');
assert.equal(layers.get('focus-live-wind').layout['icon-size'],18*1.15/64);
const windFeature=()=>sources.get('focus-live-wind-bron').data.features[0];
assert.equal(windFeature().properties.naast,false);
live.toonLaag('luchtkwaliteit',{tijd:T,punten:[{...point('station-andere-id'),label:'AQI 52',kleur:'#e4cb74'},{...point('buiten',10.5),kleur:'#82bb89'}]},'#82bb89');
const aqiFeatures=()=>sources.get('focus-live-luchtkwaliteit-bron').data.features;
assert.equal(layers.get('focus-live-luchtkwaliteit').type,'symbol');
assert.equal(images.has('focus-live-aqi-e4cb74'),true);
const weatherStyle={version:8,sources:Object.fromEntries(['wind','luchtkwaliteit'].map(id=>['focus-live-'+id+'-bron',{type:'geojson',data:sources.get('focus-live-'+id+'-bron').data}])),layers:['wind','luchtkwaliteit'].map(id=>layers.get('focus-live-'+id))};
assert.deepEqual(validateStyleMin(weatherStyle).map(x=>x.message),[],'weather icon offsets and AQI colour expression are valid MapLibre style');
assert.equal(windFeature().properties.naast,true);
assert.deepEqual(aqiFeatures().map(f=>[f.geometry.coordinates,f.properties.naast,f.properties.kleur]),[[[4.5,52.1],true,'#e4cb74'],[[10.5,52.1],false,'#82bb89']]);
queryLayer='focus-live-luchtkwaliteit';
const aqi=live.kiesPunt({x:57,y:104});assert.equal(aqi.label,'AQI 52');assert(live.ankerPunt(aqi).x>100);
queryLayer='focus-live-wind';const wind=live.kiesPunt({x:33,y:104});assert(live.ankerPunt(wind).x<100);
const windCenter=live.ankerPunt(wind).x,aqiCenter=live.ankerPunt(aqi).x;
const gap=(aqiCenter-windCenter)/2-18*1.15; // fixture renders at 2x CSS scale
assert(Math.abs(100-(windCenter+aqiCenter)/2)<1e-8,'same station remains midpoint');
assert(gap>=12.5,'same-station marker boxes have at least twelve pixels of breathing room');
assert.deepEqual(layers.get('focus-live-wind').layout['icon-offset'],['array','number',2,['get','weerOffset']]);
assert.deepEqual(layers.get('focus-live-luchtkwaliteit').layout['icon-offset'],['array','number',2,['get','weerOffset']]);
live.verwijderLaag('wind');assert.equal(aqiFeatures()[0].properties.naast,false);assert.equal(live.ankerPunt(aqi).x,100);
live.toonLaag('wind',{tijd:T+1,punten:[{...point('weer'),richting:90}]},'#90cbd9');assert.equal(aqiFeatures()[0].properties.naast,true);
live.verwijderLaag('luchtkwaliteit');assert.equal(windFeature().properties.naast,false);
// The two model APIs can return different grid centers even at one requested site.
live.toonLaag('luchtkwaliteit',{tijd:T+2,punten:[{...point('nearby'),lat:52.25,label:'AQI 42',kleur:'#e4cb74'}]},'#82bb89');
assert.deepEqual(aqiFeatures()[0].geometry.coordinates,[4.5,52.25]);assert.deepEqual(windFeature().geometry.coordinates,[4.5,52.1]);
assert.equal(aqiFeatures()[0].properties.naast,true);assert.equal(windFeature().properties.naast,true);
assert(Math.abs(aqiFeatures()[0].properties.weerOffset[0]-windFeature().properties.weerOffset[0])>=103.99);
live.verwijderLaag('luchtkwaliteit');assert.deepEqual(windFeature().properties.weerOffset,[0,0]);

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
// Production flight path: lightweight fake 2D canvas, never add a moving GeoJSON source.
let drawn=[],rotated=[],clears=0,appended=0,removed=0,iconTheme=[],cameraOffset=0;
const listeners=new Map(),origProject=map.project;
const canvasCtx={putImageData(){},setTransform(){},clearRect(){drawn=[];rotated=[];clears++;},save(){},translate(x,y){drawn.push({x,y});},rotate(a){rotated.push(a);},drawImage(_icon,x,y,w,h){assert.deepEqual([x,y,w,h],[-12.5,-12.5,25,25]);},restore(){}};
globalThis.document={createElement(type){assert.equal(type,'canvas');return {width:0,height:0,style:{},setAttribute(){},getContext:()=>canvasCtx,remove(){removed++;}};}};
globalThis.window={devicePixelRatio:2};
map.getCanvasContainer=()=>({appendChild(c){assert.match(c.style.cssText,/pointer-events:none/);appended++;}});
map.getBearing=()=>0;map.getPitch=()=>0;map.on=(event,callback)=>{if(!listeners.has(event))listeners.set(event,new Set());listeners.get(event).add(callback);};map.off=(event,callback)=>{assert(listeners.get(event).delete(callback));if(!listeners.get(event).size)listeners.delete(event);};const emit=event=>{for(const callback of [...(listeners.get(event)??[])])callback();};
map.project=([lon,lat])=>({x:lon*10+cameraOffset,y:lat*2});
time=T;frameTime=0;projection='mercator';center={lng:4.5,lat:52.1};
const direct=maakVectorLiveLagen(map,{nu:()=>time,frame(f){const id=++frameId;pending.set(id,f);return id;},cancel:id=>pending.delete(id),reduce:()=>false,beeld:dark=>{iconTheme.push(dark);return {width:64,height:64,data:new Uint8Array(64*64*4)};}},true);
direct.toonLaag('vliegtuigen',{tijd:T,punten:[plane]},'#unused');assert.equal(appended,1);assert.equal(sources.size,0);assert(!layers.has('focus-live-vliegtuigen'));
assert.equal(drawn.length,1);assert(Math.abs(rotated[0]-Math.PI/2)<1e-9);assert.deepEqual(iconTheme,[true,true]);
const directFlight=direct.kiesPunt({x:45,y:104});assert.equal(directFlight.callsign,plane.label);const a0=direct.ankerPunt(directFlight);assert.deepEqual(a0,{x:100,y:228.4});
let x=drawn[0].x;
for(let i=0;i<30;i++){advance(17);assert(drawn[0].x>x,'direct frame advances, without source changes');x=drawn[0].x;}
assert.equal(sources.size,0);assert(direct.ankerPunt(directFlight).x>a0.x);
cameraOffset=100;emit('move');assert(Math.abs(drawn[0].x-x-100)<1e-8);assert(direct.ankerPunt(directFlight).x>a0.x+200);
projection='globe';center={lng:-175.5,lat:-52.1};emit('move');assert.equal(drawn.length,0);assert.equal(direct.ankerPunt(directFlight),null);
center={lng:4.5,lat:52.1};projection='mercator';emit('move');assert(drawn.length);
direct.thema(false);assert.deepEqual(iconTheme,[true,true,false,false]);assert.equal(sources.size,0);
direct.zicht(false);const stopped=clears;advance(5000);emit('move');assert.equal(clears,stopped);assert.equal(direct.kiesPunt({x:145,y:104}),null);assert.equal(pending.size,0);
direct.zicht(true);assert(drawn.length);advance(200000);const staleDraws=clears;advance(1000);assert.equal(clears,staleDraws);assert.equal(pending.size,0);
direct.destroy();assert.equal(removed,1);assert.equal(listeners.size,0);assert.equal(sources.size,0);delete globalThis.document;delete globalThis.window;map.project=origProject;
console.log('Vector live: bestaande vliegtuigiconen, bounded voorspelling, gemeten OV, statische AIS/wind, radar URL/ordering, selectie/anker, hide/destroy zonder provider of GPU: OK');
