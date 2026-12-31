/** Local SGP4 and astronomical overlays, drawn in MapLibre's own WebGL2 context.
 * Projection/elevation contract: MapLibre CustomRenderMethodInput, pinned v6.
 * No feed request, extra map, DOM ground marker, or separate animation loop. */
import type {Map as MapLibreMap,CustomLayerInterface,CustomRenderMethodInput} from 'maplibre-gl';
import type {KaartSnapshot} from './focus-layer-data';
import type {KaartSelectie} from './focus-viewer';
import {satellietPosities,type SatellietPositie} from './satellieten';
import {zonrichtingOpAarde} from '../hue/astronomie';

type Vec3=readonly [number,number,number];
type Vec4=readonly [number,number,number,number];
type Projection=CustomRenderMethodInput['defaultProjectionData'];
const R=6371008.8;
const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const subtract=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const mercY=(lat:number)=>(1-Math.asinh(Math.tan(lat))/Math.PI)/2;
const mercator=(x:number,y:number,z:number):[number,number,number]=>{const radius=Math.hypot(x,y,z),lat=Math.atan2(z,Math.hypot(x,y));return [(Math.atan2(y,x)+Math.PI)/(2*Math.PI),mercY(Math.max(-Math.PI/2+1e-8,Math.min(Math.PI/2-1e-8,lat))),radius-R];};
// MapLibre sphere axes are (east, north, Greenwich), unlike ECEF. Keep the
// original radius: ECEF-to-sphere conversion preserves actual orbital XYZ.
export function orbitVector(p:SatellietPositie){return mercator(p.x,p.y,p.z);}
export function zonDot(lon:number,lat:number,zon:Vec3){const p=lon*Math.PI/180,t=lat*Math.PI/180;return dot([Math.cos(t)*Math.cos(p),Math.cos(t)*Math.sin(p),Math.sin(t)],zon);}
export function orbitOccluded(camera:Vec3,point:Vec3){const d=subtract(point,camera),len=dot(d,d);if(!len)return false;const t=-dot(camera,d)/len;if(t<=0||t>=1)return false;const closest:[number,number,number]=[camera[0]+t*d[0],camera[1]+t*d[1],camera[2]+t*d[2]];return dot(closest,closest)<1-1e-8;}
function multiply(m:ArrayLike<number>,v:Vec4):Vec4{return [0,1,2,3].map(i=>m[i]*v[0]+m[i+4]*v[1]+m[i+8]*v[2]+m[i+12]*v[3]) as unknown as Vec4;}
function origin(p:Projection):Vec3{const [s,c,t,on]=p.tileOrigin;if(on<.5)return [0,0,0];const d=t*t+1;return [s*2*t/d,(t*t-1)/d,c*2*t/d];}
function cameraFor(p:Projection):Vec3|null{const m=p.mainMatrix;const a:Vec3=[m[0],m[4],m[8]],b:Vec3=[m[1],m[5],m[9]],c:Vec3=[m[3],m[7],m[11]];const bc=cross(b,c),ca=cross(c,a),ab=cross(a,b),det=dot(a,bc);if(!Number.isFinite(det)||Math.abs(det)<1e-20)return null;const o=origin(p);return [0,1,2].map(i=>o[i]-(m[12]*bc[i]+m[13]*ca[i]+m[15]*ab[i])/det) as unknown as Vec3;}
function project(p:Projection,globe:boolean,camera:Vec3|null,pos:SatellietPositie,w:number,h:number){const xyz=orbitVector(pos);let clip=multiply(p.mainMatrix,[xyz[0],xyz[1],xyz[2],1]);if(globe){const earth:Vec3=[pos.y/R,pos.z/R,pos.x/R];if(camera&&p.projectionTransition>.999&&orbitOccluded(camera,earth))return null;const o=origin(p);clip=multiply(p.mainMatrix,[earth[0]-o[0],earth[1]-o[1],earth[2]-o[2],1]);if(p.projectionTransition<.999){const f=multiply(p.fallbackMatrix,[...xyz,1]);clip=clip.map((v,i)=>f[i]+(v-f[i])*p.projectionTransition) as unknown as Vec4;}}
  const [x,y,z,q]=clip;if(![x,y,z,q].every(Number.isFinite)||q<=0||Math.abs(x)>q||Math.abs(y)>q||Math.abs(z)>q)return null;return {x:(x/q+1)*w/2,y:(1-y/q)*h/2};}
const cssColor=(kleur:string):Vec3=>{const hex=/^#([a-f0-9]{6})$/i.exec(kleur)?.[1];return hex?[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255) as unknown as Vec3:[.65,.8,1];};
function compile(gl:WebGL2RenderingContext,vs:string,fs:string){const shaders=[gl.VERTEX_SHADER,gl.FRAGMENT_SHADER].map((type,i)=>{const s=gl.createShader(type);if(!s)throw Error('Ruimtelaag WebGL shader niet beschikbaar');gl.shaderSource(s,i===0?vs:fs);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error('Ruimtelaag shader: '+error);}return s;});const p=gl.createProgram();if(!p)throw Error('Ruimtelaag WebGL programma niet beschikbaar');for(const s of shaders)gl.attachShader(p,s);gl.linkProgram(p);for(const s of shaders)gl.deleteShader(s);if(!gl.getProgramParameter(p,gl.LINK_STATUS)){gl.deleteProgram(p);throw Error('Ruimtelaag shader link mislukt');}return p;}
function uniforms(gl:WebGL2RenderingContext,p:WebGLProgram,d:Projection){const u=(s:string)=>gl.getUniformLocation(p,s);gl.uniformMatrix4fv(u('u_projection_matrix'),false,new Float32Array(d.mainMatrix));gl.uniformMatrix4fv(u('u_projection_fallback_matrix'),false,new Float32Array(d.fallbackMatrix));gl.uniform4fv(u('u_projection_tile_mercator_coords'),d.tileMercatorCoords);gl.uniform4fv(u('u_projection_clipping_plane'),d.clippingPlane);gl.uniform4fv(u('u_projection_tile_origin'),d.tileOrigin);gl.uniform2fv(u('u_projection_tile_origin_position'),d.tileOriginPosition);gl.uniform1f(u('u_projection_transition'),d.projectionTransition);}
function nightMesh(n=128){const verts:number[]=[];function point(i:number,j:number){const lon=(i/n*2-1)*Math.PI;const lat=j===-1?Math.PI/2:j===n+1?-Math.PI/2:Math.atan(Math.sinh(Math.PI*(1-2*j/n)));return [i/n,j===-1?-32768:j===n+1?32767:j/n,Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)];}for(let j=-1;j<=n;j++)for(let i=0;i<n;i++)verts.push(...point(i,j),...point(i+1,j),...point(i,j+1),...point(i+1,j),...point(i+1,j+1),...point(i,j+1));return new Float32Array(verts);}
const nightVS=`in vec2 a_pos;in vec3 a_normal;out vec3 v_normal;void main(){v_normal=a_normal;gl_Position=projectTile(a_pos,a_pos);}`;
const nightFS=`#version 300 es
precision highp float;in vec3 v_normal;uniform vec3 u_sun;out vec4 fragColor;void main(){float lit=dot(normalize(v_normal),u_sun);float a=.29*(1.-smoothstep(-.105,.015,lit));fragColor=vec4(vec3(.035,.05,.10)*a,a);}`;
const orbitVS=`in vec3 a_pos;uniform float u_size;uniform vec3 u_camera;uniform float u_occlusion;void main(){
 gl_Position=projectTileFor3D(a_pos.xy,a_pos.z);gl_PointSize=u_size;
 #ifdef GLOBE
 if(u_occlusion>.5){float lon=a_pos.x*6.28318530718-3.14159265359;float t=exp(3.14159265359-a_pos.y*6.28318530718);float c=2.*t/(1.+t*t);vec3 p=vec3(sin(lon)*c,(t*t-1.)/(1.+t*t),cos(lon)*c)*(1.+a_pos.z/6371008.8);vec3 d=p-u_camera;float k=-dot(u_camera,d)/dot(d,d);vec3 q=u_camera+k*d;if(k>0.&&k<1.&&dot(q,q)<.99999999)gl_Position=vec4(2.,2.,2.,1.);}
 #endif
}`;
const orbitFS=`#version 300 es
precision highp float;uniform vec3 u_color;uniform float u_iss;out vec4 fragColor;void main(){vec2 p=gl_PointCoord*2.-1.;if(u_iss<.5){if(dot(p,p)>1.)discard;fragColor=vec4(u_color*.75,.75);return;}vec2 q=abs(p);bool wing=q.x>.26&&q.x<.94&&q.y<.46;bool core=q.x<.22&&q.y<.66;bool truss=q.x<.82&&q.y<.10;if(!wing&&!core&&!truss)discard;vec3 color=wing?mix(vec3(.20,.42,.68),vec3(.69,.85,1.),float(mod(floor(q.x*20.)+floor(q.y*13.),4.)<1.)):vec3(.88,.92,.99);fragColor=vec4(color,1.);}`;
type Orbital={snapshot:KaartSnapshot;kleur:string;points:SatellietPositie[];dirty:boolean;timer?:ReturnType<typeof setInterval>;frame?:CustomRenderMethodInput};
export function maakVectorRuimtelagen(map:MapLibreMap,onFout?:(error:Error)=>void,donker=true){
  const entries=new Map<string,Orbital>();let sun:Vec3|null=null,lastSun=0,active=true,dead=false,failed=false;
  const prefix='focus-ruimte-';
  function layer(id:string,night:boolean):CustomLayerInterface{
    const programs=new Map<string,WebGLProgram>();let buffer:WebGLBuffer|null=null,vao:WebGLVertexArrayObject|null=null,count=0;
    return {id:prefix+id,type:'custom',renderingMode:night?'2d':'3d',onAdd(_map,gl){buffer=gl.createBuffer();vao=gl.createVertexArray();if(!buffer||!vao)throw Error('Ruimtelaag vereist WebGL2');if(night){const mesh=nightMesh();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,mesh,gl.STATIC_DRAW);count=mesh.length/5;}},onRemove(_map,gl){for(const p of programs.values())gl.deleteProgram(p);programs.clear();if(buffer)gl.deleteBuffer(buffer);if(vao)gl.deleteVertexArray(vao);},render(gl,args){if(!active||dead||failed||!buffer||!vao||night&&!donker)return;const e=entries.get(id);if(night?!sun:!e)return;
      try{let p=programs.get(args.shaderData.variantName);if(!p){p=compile(gl,`#version 300 es\n${args.shaderData.vertexShaderPrelude}\n${args.shaderData.define}\n${night?nightVS:orbitVS}`,night?nightFS:orbitFS);programs.set(args.shaderData.variantName,p);}
      gl.useProgram(p);uniforms(gl,p,args.defaultProjectionData);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const a=gl.getAttribLocation(p,'a_pos');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,night?2:3,gl.FLOAT,false,night?20:12,0);
      if(night){const n=gl.getAttribLocation(p,'a_normal');gl.enableVertexAttribArray(n);gl.vertexAttribPointer(n,3,gl.FLOAT,false,20,8);gl.uniform3fv(gl.getUniformLocation(p,'u_sun'),sun!);gl.drawArrays(gl.TRIANGLES,0,count);}
      else if(e){e.frame=args;if(e.dirty){const xyz=new Float32Array(e.points.length*3);e.points.forEach((v,i)=>xyz.set(orbitVector(v),i*3));gl.bufferData(gl.ARRAY_BUFFER,xyz,gl.DYNAMIC_DRAW);count=e.points.length;e.dirty=false;}const cam=cameraFor(args.defaultProjectionData),globe=args.shaderData.define.includes('GLOBE');gl.uniform3fv(gl.getUniformLocation(p,'u_camera'),cam??[0,0,0]);gl.uniform1f(gl.getUniformLocation(p,'u_occlusion'),globe&&cam&&args.defaultProjectionData.projectionTransition>.999?1:0);gl.uniform1f(gl.getUniformLocation(p,'u_size'),(id==='iss'?42:4)*gl.drawingBufferWidth/Math.max(1,map.getCanvas().clientWidth));gl.uniform1f(gl.getUniformLocation(p,'u_iss'),id==='iss'?1:0);gl.uniform3fv(gl.getUniformLocation(p,'u_color'),cssColor(e.kleur));gl.drawArrays(gl.POINTS,0,count);}
    }catch(error){failed=true;onFout?.(error instanceof Error?error:Error('Ruimtelaag niet beschikbaar'));}finally{gl.bindVertexArray(null);}}};
  }
  function stop(e:Orbital){if(e.timer!==undefined)clearInterval(e.timer);e.timer=undefined;e.frame=undefined;}
  function motion(id:string,e:Orbital){stop(e);if(!active||!e.snapshot.catalogus)return;const update=()=>{if(dead||!active||entries.get(id)!==e)return;e.points=satellietPosities(e.snapshot.catalogus!);e.dirty=true;map.triggerRepaint();};update();e.timer=setInterval(update,id==='iss'?(matchMedia('(prefers-reduced-motion: reduce)').matches?1000:66):5000);}
  // The chosen day/night layer stays selected, but a light skin never
  // receives a dark veil. Re-add the exact astronomical overlay when the
  // skin becomes dark again, without changing preferences or fetching data.
  function nachtLaag(){const id=prefix+'dag_nacht';if(donker&&sun){if(!map.getLayer(id)){const firstSymbol=map.getStyle().layers?.find(l=>l.type==='symbol')?.id;map.addLayer(layer('dag_nacht',true),firstSymbol);}}else if(map.getLayer(id))map.removeLayer(id);map.triggerRepaint();}
  function thema(aan:boolean){if(dead||donker===aan)return;donker=aan;nachtLaag();}
  function toonLaag(id:string,snapshot:KaartSnapshot,kleur:string){if(dead)return;if(id==='dag_nacht'){if(!Number.isFinite(snapshot.tijd))return;lastSun=snapshot.tijd;sun=zonrichtingOpAarde(new Date(lastSun));nachtLaag();return;}if(id!=='iss'&&id!=='satellieten')return;let e=entries.get(id);if(e){stop(e);e.snapshot=snapshot;e.kleur=kleur;e.points=snapshot.satellietPosities??[];e.dirty=true;}else{e={snapshot,kleur,points:snapshot.satellietPosities??[],dirty:true};entries.set(id,e);map.addLayer(layer(id,false));}motion(id,e);map.triggerRepaint();}
  function verwijderLaag(id:string){if(id==='dag_nacht')sun=null;const e=entries.get(id);if(e)stop(e);entries.delete(id);if(map.getLayer(prefix+id))map.removeLayer(prefix+id);map.triggerRepaint();}
  function zicht(aan:boolean){if(dead||active===aan)return;active=aan;for(const [id,e] of entries)aan?motion(id,e):stop(e);if(aan&&sun){sun=zonrichtingOpAarde(new Date());}map.triggerRepaint();}
  function info(id:string,p:SatellietPositie):KaartSelectie{return {laag:id,sleutel:p.id,label:id==='iss'?'International Space Station (ISS)':p.naam,detail:`~${Math.round(p.hoogteKm).toLocaleString('nl-NL')} km hoogte · ~${Math.round(p.snelheidKmh/10)*10} km/u · CelesTrak/SGP4 (schatting)`};}
  function pixel(e:Orbital,p:SatellietPositie){if(!active||failed||!e.frame)return null;const proj=e.frame.defaultProjectionData;return project(proj,e.frame.shaderData.define.includes('GLOBE'),cameraFor(proj),p,map.getCanvas().clientWidth,map.getCanvas().clientHeight);}
  function kiesPunt(pos:{x:number,y:number}):KaartSelectie|null{let hit:KaartSelectie|null=null,best=Infinity;for(const [id,e] of entries)for(const p of e.points){const pt=pixel(e,p);if(!pt)continue;const d=Math.hypot(pos.x-pt.x,pos.y-pt.y);if(d<(id==='iss'?22:7)&&d<best){best=d;hit=info(id,p);}}return hit;}
  function ankerPunt(punt:KaartSelectie){const e=entries.get(punt.laag),p=e?.points.find(v=>v.id===punt.sleutel);if(!e||!p)return null;const pos=pixel(e,p);if(!pos)return null;const canvas=map.getCanvas(),box=canvas.getBoundingClientRect();return {x:box.left+pos.x*box.width/Math.max(1,canvas.clientWidth),y:box.top+pos.y*box.height/Math.max(1,canvas.clientHeight)};}
  function destroy(){if(dead)return;for(const id of ['dag_nacht','iss','satellieten'])verwijderLaag(id);dead=true;}
  return {toonLaag,verwijderLaag,kiesPunt,ankerPunt,zicht,thema,destroy};
}
