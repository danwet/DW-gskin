// Local vector rendering only. All snapshots and routes originate in the
// existing account-bound/data-source layer, not a new network or geo service.
import type {Map as MapLibreMap,GeoJSONSource,LayerSpecification} from 'maplibre-gl';
import type {Feature,FeatureCollection,Geometry} from 'geojson';
import type {KaartSnapshot,KaartPuntData} from './focus-layer-data';
import type {KaartSelectie} from './focus-viewer';
import {valideerWerkroute,werkrouteKader,type WerkrouteLijn} from './werkroute-kaart';
import {matchWerkrouteFiles} from './werkroute-files';
import {maakVectorLiveLagen} from './kaart-vector-live';
import {maakWebcamGlyph} from './kaart-webcam-glyph';

type Pos=[number,number];
type Props=Record<string,string|number>;
type F=Feature<Geometry,Props>;
const liveIds=new Set(['vliegtuigen','ov','scheepvaart','wind','radar']);
const grondId=(id:string)=>'focus-grond-'+id;
const routeId='focus-werkroute';
const fileId='focus-werkroute-files';
const collect=(features:F[]):FeatureCollection<Geometry,Props>=>({type:'FeatureCollection',features});
const point=(coordinates:Pos,properties:Props):F=>({type:'Feature',geometry:{type:'Point',coordinates},properties});
const line=(coordinates:Pos[],properties:Props):F=>({type:'Feature',geometry:{type:'LineString',coordinates},properties});
const geldig=(lon:number,lat:number)=>Number.isFinite(lon)&&Number.isFinite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<=90;
const coors=(flat?:number[]):Pos[]|null=>{
 if(!flat||flat.length<4||flat.length%2!==0)return null;
 const uit:Pos[]=[];for(let i=0;i<flat.length;i+=2){if(!geldig(flat[i],flat[i+1]))return null;uit.push([flat[i],flat[i+1]]);}
 return uit;
};
const kleuren={rood:'#ff4545',oranje:'#ff9b36'} as const;
const contouren={rood:'#681a22',oranje:'#784015'} as const;
const ernstVan=(p:KaartPuntData)=>p.fileGemeld&&(p.fileErnst==='rood'||p.fileErnst==='oranje')?p.fileErnst:undefined;
const markerId=(ernst?:'rood'|'oranje')=>'focus-grond-waarschuwing-'+(ernst??'geel');
const marker=(kleur:string):ImageData=>{
 const canvas=document.createElement('canvas');canvas.width=48;canvas.height=48;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 const tri=new Path2D('M24 4 Q26 4 28 8 L44 38 Q46 42 41 43 L7 43 Q2 43 4 38 L20 8 Q22 4 24 4 Z');
 ctx.lineJoin='round';ctx.lineWidth=3.5;ctx.strokeStyle='#282519';ctx.fillStyle=kleur;ctx.fill(tri);ctx.stroke(tri);
 ctx.fillStyle='#272519';ctx.fillRect(22,15,4,14);ctx.beginPath();ctx.arc(24,35,2.4,0,Math.PI*2);ctx.fill();
 return ctx.getImageData(0,0,48,48);
};
const webcamImage='focus-grond-webcam-icoon';
function webcamMarker():ImageData{const c=maakWebcamGlyph('vector');return c.getContext('2d')!.getImageData(0,0,c.width,c.height);}
// The separate red/orange NDW marker/path properties encode only the already
// confirmed source severity, never a guess about private route intersection.
export function vectorGrondData(id:string,snapshot:KaartSnapshot,kleur:string):{features:F[];punten:Map<string,KaartPuntData>}{
 const features:F[]=[],punten=new Map<string,KaartPuntData>();
 for(const p of snapshot.punten){
  if(!geldig(p.lon,p.lat)||punten.has(p.id))continue;
  punten.set(p.id,p);
  const props:Props={sleutel:p.id,kleur:p.kleur||kleur,soort:'punt'};
  if(id==='webcams'){
   const n=p.clusterSize;props.clusterSize=typeof n==='number'&&Number.isInteger(n)&&n>1?Math.min(n,99999):1;
  }else if(id==='verkeer'){
   const ernst=ernstVan(p);props.icoon=markerId(ernst);props.icoonSchaal=ernst?15/48:24/48;
   const g=coors(ernst?p.fileKaartLijn:p.lijn);
   if(g)features.push(line(g,{sleutel:p.id,soort:ernst?'file':'lijn',kleur:ernst?kleuren[ernst]:kleur,contour:ernst?contouren[ernst]:kleur}));
  }else{
   const g=coors(p.lijn);if(g)features.push(line(g,{sleutel:p.id,soort:'lijn',kleur:p.kleur||kleur}));
  }
  features.push(point([p.lon,p.lat],props));
 }
 return {features,punten};
}
type Entry={lagen:string[];punten:Map<string,KaartPuntData>;selectie:string};
export function maakVectorGrondlagen(map:MapLibreMap,donker=false){
 const actueel=new Map<string,Entry>();
 const live=maakVectorLiveLagen(map,{},donker);
 let zichtbaar=true,stuk=false,route:WerkrouteLijn|undefined;
 const routeLagen=[routeId+'-contour',routeId+'-lijn',routeId+'-start',routeId+'-einde'];
 const fileLagen=[fileId+'-contour',fileId+'-lijn'];
 const remove=(source:string,layers:string[])=>{
  for(const id of layers.slice().reverse())if(map.getLayer(id))map.removeLayer(id);
  if(map.getSource(source))map.removeSource(source);
 };
 const setData=(source:string,features:F[])=>{
  const data=collect(features),s=map.getSource(source) as GeoJSONSource|undefined;
  if(s)s.setData(data);else map.addSource(source,{type:'geojson',data});
 };
 const add=(laag:LayerSpecification)=>{if(!map.getLayer(laag.id))map.addLayer(laag);};
 const routeBoven=()=>{
  if(!route)return;
  // The route strokes must not obscure the existing Positron street names
  // or motorway shields. Anchor the whole stroke group below the FIRST
  // road-label symbol, retaining the route/congestion order. Endpoints stay
  // above the overlays as before; no base-label or marker layer is moved.
  const label=map.getStyle().layers?.find(l=>l.type==="symbol"&&/^(highway-name-|highway-shield-|road_shield_us$)/.test(l.id))?.id;
  for(const id of [...routeLagen.slice(0,2),...fileLagen])if(map.getLayer(id))map.moveLayer(id,label);
  for(const id of routeLagen.slice(2))if(map.getLayer(id))map.moveLayer(id);
 };
 const verwijderLaag=(id:string)=>{
  if(stuk)return;
  if(liveIds.has(id)){live.verwijderLaag(id);return;}
  const entry=actueel.get(id);if(!entry)return;
  remove(grondId(id),entry.lagen);actueel.delete(id);
 };
 const toonLaag=(id:string,snapshot:KaartSnapshot,kleur:string)=>{
  if(stuk)return;
  if(liveIds.has(id)){live.toonLaag(id,snapshot,kleur);routeBoven();return;}
  // Globe/space layers are rendered by the separate shared viewer.
  if(id==='dag_nacht'||id==='iss'||id==='satellieten')return;
  const source=grondId(id),data=vectorGrondData(id,snapshot,kleur),selectie=source+'-punt';
  setData(source,data.features);
  const lagen=[source+'-lijn'];
  add({id:lagen[0],source,type:'line',filter:['==',['get','soort'],'lijn'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':['get','kleur'],'line-width':3}});
  if(id==='webcams'){
   if(!map.hasImage(webcamImage))map.addImage(webcamImage,webcamMarker());
   const count=source+'-aantal';lagen.push(count);
   add({id:selectie,source,type:'symbol',filter:['==',['get','soort'],'punt'],layout:{'icon-image':webcamImage,'icon-size':['case',['>', ['get','clusterSize'],1],.8,.65],'icon-allow-overlap':true,'icon-ignore-placement':true}});
   add({id:count,source,type:'symbol',filter:['>', ['get','clusterSize'],1],layout:{'text-field':['to-string',['get','clusterSize']],'text-size':11,'text-font':['Noto Sans Regular'],'text-offset':[0,1.3],'text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':'#7652a6','text-halo-color':'#fff','text-halo-width':1}});
  }else if(id==='verkeer'){
   for(const e of [undefined,'oranje','rood'] as const){const key=markerId(e);if(!map.hasImage(key))map.addImage(key,marker(e?kleuren[e]:'#ffdc4c'));}
   const outline=source+'-file-contour',files=source+'-file';lagen.push(outline,files);
   add({id:outline,source,type:'line',filter:['==',['get','soort'],'file'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':['get','contour'],'line-width':8}});
   add({id:files,source,type:'line',filter:['==',['get','soort'],'file'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':['get','kleur'],'line-width':5.5}});
   add({id:selectie,source,type:'symbol',filter:['==',['get','soort'],'punt'],layout:{'icon-image':['get','icoon'],'icon-size':['get','icoonSchaal'],'icon-allow-overlap':true,'icon-ignore-placement':true,'icon-anchor':'center'}});
  }else add({id:selectie,source,type:'circle',filter:['==',['get','soort'],'punt'],paint:{'circle-radius':4,'circle-color':['get','kleur'],'circle-stroke-width':1,'circle-stroke-color':'rgba(0,0,0,0.6)'}});
  lagen.push(selectie);actueel.set(id,{lagen,punten:data.punten,selectie});routeBoven();
 };
 const wisWerkrouteFiles=()=>{if(!stuk)remove(fileId,fileLagen);};
 const verwijderWerkroute=()=>{
  const had=!!route;route=undefined;if(!stuk){wisWerkrouteFiles();remove(routeId,routeLagen);}return had;
 };
 const toonWerkroute=(raw:WerkrouteLijn)=>{
  const lijn=valideerWerkroute(raw);
  if(stuk||!lijn||!werkrouteKader(lijn))return false;
  verwijderWerkroute();
  route=lijn;
  setData(routeId,[line(lijn,{soort:'lijn'}),point(lijn[0],{soort:'start'}),point(lijn[lijn.length-1],{soort:'einde'})]);
  add({id:routeLagen[0],source:routeId,type:'line',filter:['==',['get','soort'],'lijn'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':'#153c65','line-width':9.5}});
  add({id:routeLagen[1],source:routeId,type:'line',filter:['==',['get','soort'],'lijn'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':'#49b9ff','line-width':6}});
  add({id:routeLagen[2],source:routeId,type:'circle',filter:['==',['get','soort'],'start'],paint:{'circle-color':'#fff','circle-stroke-color':'#49b9ff','circle-radius':4.5,'circle-stroke-width':3}});
  add({id:routeLagen[3],source:routeId,type:'circle',filter:['==',['get','soort'],'einde'],paint:{'circle-color':'#49b9ff','circle-stroke-color':'#fff','circle-radius':6.5,'circle-stroke-width':2}});
  routeBoven();return true;
 };
 const toonWerkrouteFiles=(snapshot:KaartSnapshot)=>{
  wisWerkrouteFiles();
  if(stuk||!route)return {gemeld:false,zwaar:false,begrensd:false};
  const m=matchWerkrouteFiles(route,snapshot);
  if(m.segmenten.length){
   setData(fileId,m.segmenten.map(deel=>line(deel.lijn,{kleur:kleuren[deel.ernst],contour:contouren[deel.ernst]})));
   add({id:fileLagen[0],source:fileId,type:'line',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','contour'],'line-width':10.5}});
   add({id:fileLagen[1],source:fileId,type:'line',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','kleur'],'line-width':7}});
   routeBoven();
  }
  return {gemeld:m.segmenten.length>0,zwaar:m.segmenten.some(d=>d.ernst==='rood'),begrensd:m.begrensd};
 };
 const kiesPunt=(pos:{x:number;y:number}):KaartSelectie|null=>{
  if(stuk||!zichtbaar)return null;
  const layers=Array.from(actueel.values()).map(e=>e.selectie).filter(id=>!!map.getLayer(id));
  if(layers.length)for(const feature of map.queryRenderedFeatures([pos.x,pos.y],{layers})){
   const id=Array.from(actueel.entries()).find(([,e])=>e.selectie===feature.layer.id);
   const p=id&&id[1].punten.get(String(feature.properties?.sleutel??''));
   if(id&&p)return {laag:id[0],sleutel:p.id,label:p.label,detail:p.detail,...(id[0]==='webcams'?{clusterSize:p.clusterSize,lat:p.lat,lon:p.lon}:{})};
  }
  return live.kiesPunt(pos);
 };
 const ankerPunt=(punt:KaartSelectie)=>{
  if(stuk||!zichtbaar)return null;
  if(liveIds.has(punt.laag))return live.ankerPunt(punt);
  const p=actueel.get(punt.laag)?.punten.get(punt.sleutel);if(!p)return null;
  const canvas=map.getCanvas(),rect=canvas.getBoundingClientRect();
  const centre=map.getCenter().lng,lon=p.lon+360*Math.round((centre-p.lon)/360);
  const projected=map.project([lon,p.lat]);
  if(!Number.isFinite(projected.x)||!Number.isFinite(projected.y)||canvas.clientWidth<=0||canvas.clientHeight<=0||projected.x<0||projected.y<0||projected.x>canvas.clientWidth||projected.y>canvas.clientHeight)return null;
  return {x:rect.left+projected.x*rect.width/canvas.clientWidth,y:rect.top+projected.y*rect.height/canvas.clientHeight};
 };
 const zicht=(aan:boolean)=>{zichtbaar=aan;live.zicht(aan);};
 const destroy=()=>{if(stuk)return;verwijderWerkroute();for(const id of Array.from(actueel.keys()))verwijderLaag(id);live.destroy();if(map.hasImage(webcamImage))map.removeImage(webcamImage);for(const e of [undefined,'oranje','rood'] as const){const key=markerId(e);if(map.hasImage(key))map.removeImage(key);}stuk=true;};
 return {toonLaag,verwijderLaag,toonWerkroute,toonWerkrouteFiles,wisWerkrouteFiles,verwijderWerkroute,kiesPunt,ankerPunt,zicht,thema:live.thema,destroy};
}
