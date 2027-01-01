import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {validateStyleMin} from '@maplibre/maplibre-gl-style-spec';
const out=await build({entryPoints:['lib/gev/kaart-vector-lagen.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {maakVectorGrondlagen,vectorGrondData}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
Error.stackTraceLimit=2;
// Stub ONLY drawing APIs; the actual ground adapter and exact NDW overlap
// algorithm are executed. This fixture uses no tiles, private GPS or network.
globalThis.Path2D=class{};
globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};globalThis.window={matchMedia:()=>({matches:false})};
globalThis.document={createElement:()=>({getContext:()=>({save(){},restore(){},translate(){},scale(){},stroke(){},fill(){},fillRect(){},beginPath(){},arc(){},getImageData(){return {width:48,height:48,data:new Uint8ClampedArray(48*48*4)}}})})};
const baseLayerIds=['highway-name-major','highway-shield-non-us','label_city'];
const sources=new Map(),layers=new Map(baseLayerIds.map(id=>[id,{id,type:'symbol',source:'fixture-base',layout:{'text-field':'Test'}}])),images=new Set();
let selected=[],projected={x:22,y:35};
const map={
 getSource:id=>sources.get(id),addSource:(id,spec)=>sources.set(id,{data:spec.data,setData(data){this.data=data;}}),removeSource:id=>sources.delete(id),
 getLayer:id=>layers.get(id),addLayer:l=>layers.set(l.id,l),removeLayer:id=>layers.delete(id),
 moveLayer:(id,before)=>{const l=layers.get(id);layers.delete(id);if(before){const entries=[...layers];const i=entries.findIndex(([key])=>key===before);assert.ok(i>=0);entries.splice(i,0,[id,l]);layers.clear();for(const [k,v] of entries)layers.set(k,v);}else layers.set(id,l);},
 hasImage:id=>images.has(id),addImage:id=>images.add(id),removeImage:id=>images.delete(id),
 queryRenderedFeatures:(_,{layers:allowed})=>selected.filter(f=>allowed.includes(f.layer.id)),
 getCanvas:()=>({clientWidth:100,clientHeight:100,getBoundingClientRect:()=>({left:10,top:15,width:200,height:200})}),
 getCenter:()=>({lng:4.5,lat:52.1}),project:()=>projected,
 on(){},off(){},getStyle:()=>({layers:[...layers.values()]})
};
const now=Date.now(),route=[[4.500,52.1],[4.503,52.1],[4.506,52.1],[4.509,52.1],[4.512,52.1]];
const file=(id,lijn,ernst)=>({id,lat:52.1,lon:4.5,label:'File',detail:'A1',fileGemeld:true,fileErnst:ernst,fileRouteLijn:lijn.flat(),fileKaartLijn:lijn.flat()});
const red=file('red',[[4.505,52.1],[4.508,52.1]],'rood'),orange=file('orange',[[4.502,52.1],[4.510,52.1]],'oranje');
const crossing=file('crossing',[[4.506,52.097],[4.506,52.103]],'rood');
const incident={id:'road',lat:52.11,lon:4.55,label:'Afsluiting',detail:'Rijbaan dicht',lijn:[4.55,52.11,4.56,52.12]};
const traffic={tijd:now,punten:[red,orange,crossing,incident]};
const d=vectorGrondData('verkeer',traffic,'#f4a451');
assert.equal(d.punten.size,4);assert.equal(d.features.filter(f=>f.geometry.type==='Point').length,4);
assert.ok(d.features.some(f=>f.properties.sleutel==='road'&&f.properties.icoon?.endsWith('geel')));
const pointScale=id=>d.features.find(f=>f.geometry.type==='Point'&&f.properties.sleutel===id).properties.icoonSchaal;assert.equal(pointScale('red'),pointScale('road'));assert.equal(pointScale('red'),24/48);assert.equal(pointScale('orange'),15/48);const icon=id=>d.features.find(f=>f.geometry.type==='Point'&&f.properties.sleutel===id).properties.icoon;assert.ok(icon('red').endsWith('file'));assert.ok(icon('orange').endsWith('oranje'));assert.ok(icon('road').endsWith('geel'));
assert.ok(d.features.some(f=>f.properties.sleutel==='red'&&f.properties.soort==='file'&&f.properties.kleur==='#ff4545'));
const v=maakVectorGrondlagen(map);v.toonLaag('verkeer',traffic,'#f4a451');
assert.ok(layers.has('focus-grond-verkeer-punt'));assert.equal(images.size,4);
selected=[{layer:{id:'focus-grond-verkeer-punt'},properties:{sleutel:'road'}}];
const pick=v.kiesPunt({x:22,y:35});assert.deepEqual(pick,{laag:'verkeer',sleutel:'road',label:'Afsluiting',detail:'Rijbaan dicht'});assert.deepEqual(v.ankerPunt(pick),{x:54,y:85});
projected={x:101,y:0};assert.equal(v.ankerPunt(pick),null);projected={x:22,y:35};
assert.equal(v.toonWerkroute(route),true);assert.equal(sources.get('focus-werkroute').data.features.length,3);
const files=v.toonWerkrouteFiles(traffic);assert.deepEqual(files,{gemeld:true,zwaar:true,begrensd:false});
const segments=sources.get('focus-werkroute-files').data.features;assert.deepEqual(segments.map(s=>s.properties.kleur),['#ff9b36','#ff4545','#ff9b36']);assert.equal(segments[1].geometry.coordinates[0][0],4.505);
assert.ok([...layers.keys()].indexOf('focus-werkroute-files-lijn')>[...layers.keys()].indexOf('focus-werkroute-lijn'));
const zorder=()=>{const order=[...layers.keys()],strokes=['focus-werkroute-contour','focus-werkroute-lijn','focus-werkroute-files-contour','focus-werkroute-files-lijn'].filter(id=>layers.has(id));assert.deepEqual(order.filter(id=>strokes.includes(id)),strokes);assert.ok(strokes.every(id=>order.indexOf(id)<order.indexOf('highway-name-major')));assert.deepEqual(order.filter(id=>baseLayerIds.includes(id)),baseLayerIds);assert.deepEqual(order.slice(-2),['focus-werkroute-start','focus-werkroute-einde']);};zorder();v.toonLaag('verkeer',traffic,'#f4a451');zorder();
assert.equal(v.toonWerkrouteFiles({tijd:now-601000,punten:[red]}).gemeld,false);assert.equal(sources.has('focus-werkroute-files'),false);
v.toonLaag('aardbevingen',{tijd:now,punten:[{id:'q',lat:52.1,lon:4.5,label:'M 4.1'}]},'#ff0');
assert.ok(layers.has('focus-grond-aardbevingen-punt'));zorder();
v.toonLaag('webcams',{tijd:now,punten:[{id:'123',lat:52.1,lon:4.5,label:'Camera',clusterSize:1},{id:'456',lat:52.11,lon:4.6,label:'Cluster',clusterSize:8}]},'#b49cd9');
assert.ok(layers.has('focus-grond-webcams-punt'));assert.deepEqual(layers.get('focus-grond-webcams-punt').layout['icon-size'],['case',['>', ['get','clusterSize'],1],.8,.65]);selected=[{layer:{id:'focus-grond-webcams-punt'},properties:{sleutel:'456'}}];assert.equal(v.kiesPunt({x:22,y:35}).clusterSize,8);
const style={version:8,glyphs:'https://fixture.invalid/{fontstack}/{range}.pbf',sources:{'fixture-base':{type:'geojson',data:{type:'FeatureCollection',features:[]}},...Object.fromEntries([...sources.entries()].map(([key,v])=>[key,{type:'geojson',data:v.data}]))},layers:[...layers.values()]};
assert.deepEqual(validateStyleMin(style).map(x=>x.message),[],'MapLibre style spec validation');
v.zicht(false);assert.equal(v.ankerPunt(pick),null);assert.equal(v.kiesPunt({x:22,y:35}),null);v.zicht(true);
v.verwijderLaag('verkeer');assert.equal(v.ankerPunt(pick),null);assert.equal(sources.has('focus-grond-verkeer'),false);
assert.equal(v.verwijderWerkroute(),true);assert.equal(sources.has('focus-werkroute'),false);assert.equal(v.verwijderWerkroute(),false);
v.destroy();assert.equal(sources.size,0);assert.deepEqual([...layers.keys()],baseLayerIds);assert.equal(images.size,0);
console.log('Vector ground: existing route/NDW directional match, traffic icon/line, selection, visibility, clear and disposal fixtures passed');
