import assert from 'node:assert/strict';
import {build} from 'esbuild';
const out=await build({entryPoints:['lib/gev/kaart-vector-ruimte.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {maakVectorRuimtelagen,orbitVector,orbitOccluded,zonDot}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const r=6371008.8;
const fake=(id,x,y,z)=>({id,naam:'Test',x,y,z,hoogteKm:400,snelheidKmh:27200,epoch:Date.now()});
assert.deepEqual(orbitVector(fake('front',r+400000,0,0)),[.5,.5,400000]);
assert.equal(orbitOccluded([3,0,0],[1.07,0,0]),false);assert.equal(orbitOccluded([3,0,0],[-1.07,0,0]),true);assert.equal(orbitOccluded([3,0,0],[0,2,0]),false);
assert.ok(zonDot(0,0,[1,0,0])>.999);assert.ok(zonDot(180,0,[1,0,0])<-.999);assert.ok(Math.abs(zonDot(90,0,[1,0,0]))<1e-10);
const layers=new Map(),calls=[];let fail,drawn=0;
const gl=new Proxy({VERTEX_SHADER:1,FRAGMENT_SHADER:2,ARRAY_BUFFER:3,FLOAT:4,TRIANGLES:5,POINTS:6,drawingBufferWidth:300,createShader:()=>({}),createProgram:()=>({}),createBuffer:()=>({}),createVertexArray:()=>({}),getShaderParameter:()=>true,getProgramParameter:()=>true,getUniformLocation:()=>({}),getAttribLocation:()=>1,shaderSource:(_s,source)=>calls.push(source),drawArrays:(_mode,_start,count)=>{drawn=count;}},{get:(target,key)=>target[key]??(()=>{})});
const map={getLayer:id=>layers.get(id),getStyle:()=>({layers:[]}),addLayer(l){layers.set(l.id,l);l.onAdd(this,gl);},removeLayer(id){layers.get(id).onRemove(this,gl);layers.delete(id);},getCanvas:()=>({clientWidth:300,clientHeight:200,getBoundingClientRect:()=>({left:10,top:15,width:300,height:200})}),triggerRepaint(){}};
const v=maakVectorRuimtelagen(map,e=>{fail=e});
const snap={tijd:Date.UTC(2026,2,20,12),punten:[],satellietPosities:[fake('front',r+400000,0,0),fake('back',-(r+400000),0,0)]};
v.toonLaag('dag_nacht',snap,'#fff');v.toonLaag('iss',snap,'#abcdef');assert.equal(layers.size,2);
// Synthetic perspective matrix for camera looking at Earth from +Z. This tests
// actual CPU pick math, camera reconstruction and occultation, not GPU pixels.
const matrix=[1,0,0,0,0,1,0,0,0,0,-1,-1,0,0,1,3];
const args={shaderData:{variantName:'globe',define:'#define GLOBE',vertexShaderPrelude:'uniform mat4 u_projection_matrix;'},defaultProjectionData:{mainMatrix:matrix,fallbackMatrix:matrix,tileMercatorCoords:[0,0,1,1],clippingPlane:[0,0,1,0],tileOrigin:[0,0,0,0],tileOriginPosition:[0,0],projectionTransition:1}};
layers.get('focus-ruimte-dag_nacht').render(gl,args);assert.ok(drawn>90000);assert.ok(calls.some(s=>s.includes('normalize(v_normal)')));
layers.get('focus-ruimte-iss').render(gl,args);assert.equal(drawn,2);assert.ok(calls.some(s=>s.includes('projectTileFor3D(a_pos.xy,a_pos.z)')));assert.ok(!fail);
const pick=v.kiesPunt({x:150,y:100});assert.equal(pick.sleutel,'front');assert.equal(v.ankerPunt({...pick,sleutel:'back'}),null);assert.deepEqual(v.ankerPunt(pick),{x:160,y:115});assert.match(pick.detail,/400 km hoogte/);
v.zicht(false);assert.equal(v.kiesPunt({x:150,y:100}),null);assert.equal(v.ankerPunt(pick),null);v.zicht(true);v.verwijderLaag('iss');assert.equal(layers.size,1);v.destroy();assert.equal(layers.size,0);
// The actual NL sunset case: light theme has no night custom layer/draw;
// dark theme retains the selected layer and the exact existing shader.
const sunset={...snap,tijd:Date.parse('2026-12-31T16:46:58+01:00')};const light=maakVectorRuimtelagen(map,e=>{fail=e},false);light.toonLaag('dag_nacht',sunset,'#fff');assert.equal(layers.size,0);light.toonLaag('iss',snap,'#abcdef');assert.equal(layers.size,1);light.thema(true);assert.equal(layers.size,2);drawn=0;layers.get('focus-ruimte-dag_nacht').render(gl,args);assert.ok(drawn>90000);light.thema(false);assert(!layers.has('focus-ruimte-dag_nacht'));assert(layers.has('focus-ruimte-iss'));light.thema(true);assert(layers.has('focus-ruimte-dag_nacht'));light.verwijderLaag('dag_nacht');light.thema(false);light.thema(true);assert(!layers.has('focus-ruimte-dag_nacht'));light.destroy();assert.equal(layers.size,0);
console.log('Vector ruimte: ECEF radius/elevation, globe occultation, local sun dots, projected pick and viewport anchor, layer lifetime and drawing contract pass (synthetic GL, not rendered pixels).');
