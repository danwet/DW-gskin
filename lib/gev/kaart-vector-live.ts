// The street-vector view consumes the same vetted snapshots as the globe.
// No additional source reads, identity tracking, or provider selection.
import {AQI_KLEUREN,maakAqiGlyph,maakWindGlyph,weerIcoonLaag,plaatsWeerIconen,WEER_ICON_SIZE,WEER_ICON_AFSTAND} from './kaart-aqi-glyph';
import {transportKleuren,ovBeeld,OV_ICON_SIZE} from './kaart-transport-icons';
import type {GeoJSONSource,Map as MapLibreMap} from 'maplibre-gl';
import type {KaartPuntData,KaartSnapshot} from './focus-layer-data';
import type {KaartSelectie} from './focus-viewer';

export const VECTOR_LIVE_LAGEN=['vliegtuigen','ov','scheepvaart','wind','luchtkwaliteit','radar'] as const;
type LiveId=typeof VECTOR_LIVE_LAGEN[number];
type P=[number,number];
const VLUCHT_CAP_MS=175_000,FRAME_MS=50,VLUCHT_FRAME_MS=16;
const koers=(n:number)=>((n%360)+360)%360;
const prefix='focus-live-';
const vliegtuigImage=prefix+'vliegtuig-beeld';
const windImage=prefix+'wind-beeld';
const aqiImage=(kleur:string)=>prefix+'aqi-'+kleur.slice(1);
const militairImage=prefix+'vliegtuig-militair';
const geldig=(p:KaartPuntData)=>typeof p.id==='string'&&!!p.id&&Number.isFinite(p.lon)&&Number.isFinite(p.lat)&&Math.abs(p.lon)<=180&&Math.abs(p.lat)<=90;
const wrap=(lon:number)=>((lon+180)%360+360)%360-180;
const deg=Math.PI/180;
function vluchtBeweegt(p:KaartPuntData,nu:number){
 return Number.isFinite(p.gemetenOp)&&nu-p.gemetenOp!<VLUCHT_CAP_MS&&Number.isFinite(p.richting)&&Number.isFinite(p.snelheidKmh)&&p.snelheidKmh!>0&&p.snelheidKmh!<=1482;
}
/** Only ADS-B's measured bearing and speed, capped at the existing refresh
 * interval. OV and anonymous ship positions are never extrapolated. */
export function geschatteVliegtuigPositie(p:KaartPuntData,nu:number):P{
 if(!geldig(p)||!Number.isFinite(nu)||!Number.isFinite(p.gemetenOp)||!Number.isFinite(p.richting)||!Number.isFinite(p.snelheidKmh)||p.snelheidKmh!<=0||p.snelheidKmh!>1482)return [p.lon,p.lat];
 const seconden=Math.max(0,Math.min(VLUCHT_CAP_MS,nu-p.gemetenOp!))/1000;
 if(seconden===0)return [p.lon,p.lat];
 const afstand=p.snelheidKmh!*seconden/3600/6371,lat=p.lat*deg,lon=p.lon*deg,richting=p.richting!*deg;
 const phi=Math.asin(Math.sin(lat)*Math.cos(afstand)+Math.cos(lat)*Math.sin(afstand)*Math.cos(richting));
 const lambda=lon+Math.atan2(Math.sin(richting)*Math.sin(afstand)*Math.cos(lat),Math.cos(afstand)-Math.sin(lat)*Math.sin(phi));
 return [wrap(lambda/deg),phi/deg];
}
export function interpoleerVectorPunt(van:P,naar:P,progress:number):P{
 const t=Math.max(0,Math.min(1,progress));if(t===0)return van;if(t===1)return naar;
 return [wrap(van[0]+wrap(naar[0]-van[0])*t),van[1]+(naar[1]-van[1])*t];
}
// A globe projection may still project a point on the far hemisphere
// into the viewport. Keep a moving popup on the front hemisphere without
// a queryRenderedFeatures round trip for every new estimated position.
export function vectorPuntVoorzijde(p:P,centrum:P):boolean{
 const lat=p[1]*deg,lat0=centrum[1]*deg;
 return Math.sin(lat)*Math.sin(lat0)+Math.cos(lat)*Math.cos(lat0)*Math.cos((p[0]-centrum[0])*deg)>0;
}
// Match the existing Focus light/dark support accents, independent of map palette.
export function vliegtuigKleuren(donker:boolean,militair=false){return militair?(donker?{vulling:'#9cae89',contour:'#253329'}:{vulling:'#425d3e',contour:'#edf0e9'}):transportKleuren(donker);}
function vliegtuigBeeld(donker:boolean,militair=false):ImageData{
 const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 const shape=new Path2D('M32 5 C29 5 27 9 27 14 L27 23 L7 39 L7 45 L27 37 L27 49 L20 55 L20 59 L32 55 L44 59 L44 55 L37 49 L37 37 L57 45 L57 39 L37 23 L37 14 C37 9 35 5 32 5 Z');
 const kleuren=vliegtuigKleuren(donker,militair);ctx.lineJoin='round';ctx.lineWidth=5;ctx.strokeStyle=kleuren.contour;ctx.stroke(shape);ctx.fillStyle=kleuren.vulling;ctx.fill(shape);
 return ctx.getImageData(0,0,64,64);
}
type VluchtCorrectie={basis:KaartPuntData;offset:P;start:number;duur:number;koersVan:number;koersNaar:number};
function afstandKm(a:P,b:P){
 // The local correction is intentionally slow relative to measured ground speed.
 const lat=(a[1]+b[1])/2*deg;
 return Math.hypot(wrap(a[0]-b[0])*Math.cos(lat),a[1]-b[1])*111.195;
}
function vluchtOp(c:VluchtCorrectie,tijd:number):{positie:P;richting:number;beweegt:boolean}{
 const gemeten=c.basis.gemetenOp;
 const t=Number.isFinite(gemeten)?Math.min(tijd,gemeten!+VLUCHT_CAP_MS):tijd;
 const d=Math.max(0,Math.min(1,(t-c.start)/c.duur));
 // Apply a fading position correction to the moving course, not a lerp from a
 // stationary point to a moving target. This keeps normal course corrections
 // slower than flight velocity and never extrapolates beyond stale data.
 const p=geschatteVliegtuigPositie(c.basis,t),rest=1-d;
 const heading=Math.max(0,Math.min(1,(t-c.start)/2500));
 return {positie:rest===0||c.offset[0]===0&&c.offset[1]===0?p:[wrap(p[0]+c.offset[0]*rest),Math.max(-90,Math.min(90,p[1]+c.offset[1]*rest))],richting:koers(c.koersVan+wrap(c.koersNaar-c.koersVan)*heading),beweegt:vluchtBeweegt(c.basis,tijd)||t===tijd&&(d<1&&(c.offset[0]!==0||c.offset[1]!==0)||heading<1&&c.koersVan!==c.koersNaar)};
}
function vluchtCorrectie(p:KaartPuntData,tijd:number,vorige?:VluchtCorrectie,minder=false):VluchtCorrectie{
 // A cache hit or out-of-order ADS-B measurement is not a new flight leg.
 if(vorige&&(!Number.isFinite(p.gemetenOp)||p.gemetenOp!<= (vorige.basis.gemetenOp??-Infinity)))return vorige;
 const target=geschatteVliegtuigPositie(p,tijd),heading=Number.isFinite(p.richting)?koers(p.richting!):vorige?.koersNaar??0;
 if(!vorige||minder)return {basis:p,offset:[0,0],start:tijd,duur:1,koersVan:heading,koersNaar:heading};
 const old=vluchtOp(vorige,tijd);
 const afstand=afstandKm(old.positie,target),speed=Number.isFinite(p.snelheidKmh)?Math.max(1,p.snelheidKmh!):1;
 // At normal measurement discrepancies, correction speed is <= 25% of the
 // measured speed. At a major discontinuity hold the correction rather than
 // racing backwards; the next fresh ADS-B sample can correct it further.
 const duur=Math.max(8000,afstand/speed*3600*1000*4);
 const koersNaar=Math.abs(wrap(heading-vorige.koersNaar))<3?vorige.koersNaar:heading;
 return {basis:p,offset:[wrap(old.positie[0]-target[0]),old.positie[1]-target[1]],start:tijd,duur,koersVan:old.richting,koersNaar};
}
type Marker={punt:KaartPuntData;van:P;positie:P;start:number;richting?:number;vlucht?:VluchtCorrectie};
type Pixel={x:number;y:number};
type VliegtuigCanvas={teken(markers:Map<string,Marker>):void;kies(pos:Pixel):string|null;anker(id:string):Pixel|null;heeftZichtbare():boolean;zicht(aan:boolean):void;thema(donker:boolean):void;destroy():void};
// One lightweight overlay draws real geodesic predictions directly each
// animation frame. No GeoJSON worker, retiling, symbol-placement or network
// work is performed for moving aircraft. The map stays the sole map renderer.
function maakVliegtuigCanvas(map:MapLibreMap,beeld:(donker:boolean,militair?:boolean)=>ImageData,donkerInit:boolean):VliegtuigCanvas|null{
 if(typeof document==='undefined'||typeof map.getCanvasContainer!=='function')return null;
 const canvas=document.createElement('canvas'),icon=document.createElement('canvas'),milIcon=document.createElement('canvas');
 const ctx=canvas.getContext('2d'),ico=icon.getContext('2d'),milIco=milIcon.getContext('2d');if(!ctx||!ico||!milIco)return null;
 icon.width=icon.height=milIcon.width=milIcon.height=64;ico.putImageData(beeld(donkerInit),0,0);milIco.putImageData(beeld(donkerInit,true),0,0);
 canvas.setAttribute('aria-hidden','true');canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;';
 let markers=new Map<string,Marker>(),projecties=new Map<string,Pixel>(),zichtbaar=true,stuk=false,donker=donkerInit;
 const herteken=()=>{
  if(stuk||!zichtbaar)return;
  const mapCanvas=map.getCanvas(),w=mapCanvas.clientWidth,h=mapCanvas.clientHeight;
  if(w<=0||h<=0){projecties.clear();return;}
  const dpr=Math.min(1.5,Math.max(1,window.devicePixelRatio||1));
  const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
  if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
  ctx.setTransform(pw/w,0,0,ph/h,0,0);ctx.clearRect(0,0,w,h);projecties=new Map();
  const globe=map.getProjection?.().type==='globe'&&map.getZoom()<6,center=map.getCenter();
  const bearing=map.getBearing()*deg,projecteerKoers=globe||map.getPitch()>1;
  for(const [id,m] of markers){
   const p=m.positie;if(globe&&!vectorPuntVoorzijde(p,[center.lng,center.lat]))continue;
   const q=map.project(p);if(!Number.isFinite(q.x)||!Number.isFinite(q.y)||q.x< -13||q.y< -13||q.x>w+13||q.y>h+13)continue;
   // Project a short bearing vector in the same camera. This keeps heading
   // aligned on pitched, rotated and globe views, not just north-up maps.
   const koersRad=(m.richting??0)*deg;let angle=koersRad-bearing;
   if(projecteerKoers){
    const lat=p[1]*deg,lon=p[0]*deg,afstand=1/6371;
    const phi=Math.asin(Math.sin(lat)*Math.cos(afstand)+Math.cos(lat)*Math.sin(afstand)*Math.cos(koersRad));
    const lambda=lon+Math.atan2(Math.sin(koersRad)*Math.sin(afstand)*Math.cos(lat),Math.cos(afstand)-Math.sin(lat)*Math.sin(phi));
    const ahead=map.project([lambda/deg,phi/deg]),dx=ahead.x-q.x,dy=ahead.y-q.y;
    if(Number.isFinite(dx)&&Number.isFinite(dy)&&Math.hypot(dx,dy)>1e-5)angle=Math.atan2(dx,-dy);
   }
   ctx.save();ctx.translate(q.x,q.y);ctx.rotate(angle);ctx.drawImage(m.punt.militair?milIcon:icon,-12.5,-12.5,25,25);ctx.restore();
   if(q.x>=0&&q.y>=0&&q.x<=w&&q.y<=h)projecties.set(id,{x:q.x,y:q.y});
  }
 };
 map.getCanvasContainer().appendChild(canvas);map.on('move',herteken);map.on('resize',herteken);
 return {
  teken(nieuw){markers=nieuw;herteken();},
  kies(pos){if(stuk||!zichtbaar)return null;let best:string|null=null,afstand=13;for(const [id,q] of projecties){const d=Math.hypot(pos.x-q.x,pos.y-q.y);if(d<=afstand){best=id;afstand=d;}}return best;},
  anker(id){return !stuk&&zichtbaar?projecties.get(id)??null:null;},
  heeftZichtbare(){return !stuk&&zichtbaar&&projecties.size>0;},
  zicht(aan){if(stuk||zichtbaar===aan)return;zichtbaar=aan;canvas.style.display=aan?'':'none';if(aan)herteken();else projecties.clear();},
  thema(nieuw){if(stuk||donker===nieuw)return;donker=nieuw;ico.putImageData(beeld(donker),0,0);milIco.putImageData(beeld(donker,true),0,0);herteken();},
  destroy(){if(stuk)return;stuk=true;map.off('move',herteken);map.off('resize',herteken);canvas.remove();markers.clear();projecties.clear();}
 };
}
type Entry={id:LiveId;source:string;layer:string;tijd:number;kleur:string;markers:Map<string,Marker>;radarUrl?:string;aircraft?:VliegtuigCanvas;writing?:boolean;dirty?:boolean};
const ovImage=prefix+"ov-marker";
type Deps={nu:()=>number;frame:(f:(t:number)=>void)=>number;cancel:(id:number)=>void;reduce:()=>boolean;beeld:(donker:boolean,militair?:boolean)=>ImageData;ovBeeld:(donker:boolean)=>ImageData;aqiBeeld:(kleur:string)=>ImageData;windBeeld:(donker:boolean)=>ImageData};
type LiveFeature={type:'Feature';geometry:{type:'Point';coordinates:P};properties:{sleutel:string;kleur:string;richting:number;militair:boolean;naast:boolean;weerOffset:number[]}};
type Collection={type:'FeatureCollection';features:LiveFeature[]};
const leeg:Collection={type:'FeatureCollection',features:[]};
function selectie(e:Entry,m:Marker):KaartSelectie{
 const p=m.punt,isFlight=e.id==='vliegtuigen';
 const detail=e.id==='ov'?undefined:p.detail;
 return {laag:e.id,sleutel:p.id,label:p.label,detail,...(e.id==='ov'?{ov:p.ov}:{}),...(isFlight&&!p.militair?{callsign:p.label,lat:p.lat,lon:p.lon,registratie:p.registratie}:{})};
}
// Radar stays beneath all overlays, including existing private route lines.
function eersteOverlay(map:MapLibreMap):string|undefined{
 return map.getStyle()?.layers?.find(l=>l.id.startsWith('focus-grond-')||l.id.startsWith('focus-werkroute')||l.id.startsWith(prefix))?.id;
}
function radarUrl(snapshot:KaartSnapshot):string|null{
 const r=snapshot.radar;
 if(!r||r.host!=='https://tilecache.rainviewer.com'||!/^\/v2\/radar\/[a-zA-Z0-9_-]+$/.test(r.pad))return null;
 return r.host+r.pad+'/256/{z}/{x}/{y}/2/1_1.png';
}
export function maakVectorLiveLagen(map:MapLibreMap,dep:Partial<Deps>={},donkerInit=false){
 const nu=dep.nu??Date.now,frame=dep.frame??(f=>window.requestAnimationFrame(f)),cancel=dep.cancel??(id=>window.cancelAnimationFrame(id));
 const reduce=dep.reduce??(()=>typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches===true),beeld=dep.beeld??vliegtuigBeeld,ovAfbeelding=dep.ovBeeld??ovBeeld,aqiAfbeelding=dep.aqiBeeld??(kleur=>{const c=maakAqiGlyph(kleur);return c.getContext('2d')!.getImageData(0,0,64,64);}),windAfbeelding=dep.windBeeld??(donker=>{const c=maakWindGlyph(donker);return c.getContext('2d')!.getImageData(0,0,64,64);});
 const entries=new Map<LiveId,Entry>();
 const anoniemeSelecties=new WeakMap<KaartSelectie,Marker>();
 let zichtbaar=true,stuk=false,donker=donkerInit,animatie:number|undefined,laatsteFrame=-Infinity,laatsteVluchtFrame=-Infinity;
 const ids=(id:LiveId)=>({source:prefix+id+'-bron',layer:prefix+id});
 const liveId=(id:string):id is LiveId=>(VECTOR_LIVE_LAGEN as readonly string[]).includes(id);
 const stopFrame=()=>{if(animatie!==undefined){cancel(animatie);animatie=undefined;}laatsteFrame=-Infinity;laatsteVluchtFrame=-Infinity;};
 const weerSleutel=(e:Entry,m:Marker)=>e.id+':'+m.punt.id;
 let weerOffsets=new Map<string,number>(),weerFrame:number|undefined;
 const weerEntries=()=>[...entries.values()].filter(e=>weerIcoonLaag(e.id));
 function updateWeer(force=false){
  const punten=weerEntries().flatMap(e=>[...e.markers.values()].flatMap(m=>{
   const q=map.project(m.positie),c=map.getCanvas();
   if(q.x< -WEER_ICON_AFSTAND||q.y< -WEER_ICON_AFSTAND||q.x>c.clientWidth+WEER_ICON_AFSTAND||q.y>c.clientHeight+WEER_ICON_AFSTAND)return [];
   if(map.getProjection?.().type==='globe'&&map.getZoom()<6){const centrum=map.getCenter();if(!vectorPuntVoorzijde(m.positie,[centrum.lng,centrum.lat]))return [];}
   return [{key:weerSleutel(e,m),laag:e.id as 'wind'|'luchtkwaliteit',x:q.x,y:q.y}];
  }));
  const next=plaatsWeerIconen(punten);let changed=next.size!==weerOffsets.size;
  for(const [k,v] of next)if(Math.abs((weerOffsets.get(k)??Infinity)-v)>.25){changed=true;break;}
  if(force||changed){weerOffsets=next;for(const e of weerEntries())schrijf(e);}
 }
 const weerVerplaatst=()=>{if(stuk||!zichtbaar||!weerEntries().length||weerFrame!==undefined)return;weerFrame=frame(()=>{weerFrame=undefined;updateWeer();});};
 map.on?.('move',weerVerplaatst);map.on?.('resize',weerVerplaatst);
 const weerOpzij=(e:Entry,m:Marker)=>weerOffsets.get(weerSleutel(e,m))??0;
 function verwijderLaag(id:string){
  if(!liveId(id))return;const e=entries.get(id),n=e??ids(id);
  entries.delete(id);e?.aircraft?.destroy();
  if(map.getLayer(n.layer))map.removeLayer(n.layer);
  if(map.getSource(n.source))map.removeSource(n.source);
  if(!entries.has('vliegtuigen')&&!entries.has('ov'))stopFrame();if(weerIcoonLaag(id))updateWeer(true);
 }
 function collectie(e:Entry):Collection{
  return {type:'FeatureCollection',features:[...e.markers.values()].map(m=>({type:'Feature',geometry:{type:'Point',coordinates:m.positie},properties:{sleutel:m.punt.id,kleur:m.punt.kleur||e.kleur,militair:m.punt.militair===true,naast:weerOpzij(e,m)!==0,weerOffset:[weerOpzij(e,m)*64/WEER_ICON_SIZE,0],richting:m.richting??(Number.isFinite(m.punt.richting)?koers(m.punt.richting!):0)}}))};
 }
 function schrijf(e:Entry){
  if(e.aircraft){e.aircraft.teken(e.markers);return;}
  const source=map.getSource(e.source) as GeoJSONSource|undefined;if(!source)return;
  if(e.writing){e.dirty=true;return;}
  // MapLibre worker parsing is asynchronous. Never enqueue obsolete frames.
  e.dirty=false;const result=source.setData(collectie(e));
  if(!result||typeof result.then!=='function')return;
  e.writing=true;
  const klaar=()=>{e.writing=false;if(e.dirty&&zichtbaar&&entries.get(e.id)===e&&!stuk&&map.getSource(e.source)===source)schrijf(e);};
  void result.then(klaar,klaar);
 }
 function maakPuntLaag(e:Entry){
  if(e.id==='vliegtuigen'){try{e.aircraft=maakVliegtuigCanvas(map,beeld,donker)??undefined;}catch{/* fallback to current MapLibre symbols only if canvas is unavailable */}
   if(e.aircraft){e.aircraft.zicht(zichtbaar);return;}}
  map.addSource(e.source,{type:'geojson',data:leeg,promoteId:'sleutel'});
  if(e.id==='vliegtuigen'){
   if(!map.hasImage(vliegtuigImage))map.addImage(vliegtuigImage,beeld(donker));if(!map.hasImage(militairImage))map.addImage(militairImage,beeld(donker,true));
   map.addLayer({id:e.layer,type:'symbol',source:e.source,layout:{visibility:zichtbaar?'visible':'none','icon-image':['case',['get','militair'],militairImage,vliegtuigImage],'icon-size':25/64,'icon-rotate':['get','richting'],'icon-rotation-alignment':'map','icon-pitch-alignment':'viewport','icon-allow-overlap':true,'icon-ignore-placement':true}});
  }else if(e.id==='wind'){
   map.addLayer({id:e.layer,type:'symbol',source:e.source,layout:{visibility:zichtbaar?'visible':'none','icon-image':windImage,'icon-size':WEER_ICON_SIZE/64,'icon-offset':['array','number',2,['get','weerOffset']],'icon-rotation-alignment':'viewport','icon-pitch-alignment':'viewport','icon-allow-overlap':true,'icon-ignore-placement':true}});
   if(!map.hasImage(windImage))map.addImage(windImage,windAfbeelding(donker));
  }else if(e.id==='luchtkwaliteit'){
   for(const kleur of AQI_KLEUREN){const key=aqiImage(kleur);if(!map.hasImage(key))map.addImage(key,aqiAfbeelding(kleur));}
   map.addLayer({id:e.layer,type:'symbol',source:e.source,layout:{visibility:zichtbaar?'visible':'none','icon-image':['match',['get','kleur'],AQI_KLEUREN[0],aqiImage(AQI_KLEUREN[0]),AQI_KLEUREN[1],aqiImage(AQI_KLEUREN[1]),AQI_KLEUREN[2],aqiImage(AQI_KLEUREN[2]),AQI_KLEUREN[3],aqiImage(AQI_KLEUREN[3]),aqiImage(AQI_KLEUREN[0])],'icon-size':WEER_ICON_SIZE/64,'icon-offset':['array','number',2,['get','weerOffset']],'icon-rotation-alignment':'viewport','icon-pitch-alignment':'viewport','icon-allow-overlap':true,'icon-ignore-placement':true}});
  }else if(e.id==='ov'){
   if(!map.hasImage(ovImage))map.addImage(ovImage,ovAfbeelding(donker));
   map.addLayer({id:e.layer,type:'symbol',source:e.source,layout:{visibility:zichtbaar?'visible':'none','icon-image':ovImage,'icon-size':OV_ICON_SIZE/64,'icon-rotation-alignment':'viewport','icon-pitch-alignment':'viewport','icon-allow-overlap':true,'icon-ignore-placement':true}});
  }else{
   map.addLayer({id:e.layer,type:'circle',source:e.source,layout:{visibility:zichtbaar?'visible':'none'},paint:{'circle-radius':4,'circle-color':['get','kleur'],'circle-stroke-color':'rgba(0,0,0,0.6)','circle-stroke-width':1,'circle-pitch-alignment':'viewport','circle-pitch-scale':'viewport'}});
  }
 }
 // The anonymous AIS IDs are indices, not stable vessel identities. Replace
 // their measured positions without animating or maintaining any trails.
 function beweeg(tijd:number,grondTick=true){
  if(!entries.has('vliegtuigen')&&!entries.has('ov'))return false;
  let nog=false;const minder=reduce();
  for(const id of ['vliegtuigen','ov'] as const){
   const e=entries.get(id);if(!e)continue;
   if(!grondTick&&!e.aircraft){nog=true;continue;}
   let gewijzigd=false;
   for(const m of e.markers.values()){
    if(m.punt.militair)continue;
    if(m.vlucht){
     const v=vluchtOp(m.vlucht,tijd);
     if(v.positie[0]!==m.positie[0]||v.positie[1]!==m.positie[1]||v.richting!==m.richting){m.positie=v.positie;m.richting=v.richting;gewijzigd=true;}
     if(v.beweegt)nog=true;
    }else{
     const voortgang=minder?1:Math.max(0,Math.min(1,(tijd-m.start)/650));
     const p=interpoleerVectorPunt(m.van,[m.punt.lon,m.punt.lat],voortgang);
     if(p[0]!==m.positie[0]||p[1]!==m.positie[1]){m.positie=p;gewijzigd=true;}
     if(voortgang<1)nog=true;
    }
   }
   if(gewijzigd)schrijf(e);
  }
  return nog;
 }
 function planFrame(){
  if(stuk||!zichtbaar||animatie!==undefined||!entries.has('vliegtuigen')&&!entries.has('ov'))return;
  const loop=(t:number)=>{
   animatie=undefined;if(stuk||!zichtbaar)return;
   if(t-laatsteFrame>=FRAME_MS){
    laatsteFrame=t;laatsteVluchtFrame=t;
    if(!beweeg(nu()))return;
   }else if(entries.get('vliegtuigen')?.aircraft?.heeftZichtbare()&&t-laatsteVluchtFrame>=VLUCHT_FRAME_MS){
    laatsteVluchtFrame=t;if(!beweeg(nu(),false))return;
   }
   animatie=frame(loop);
  };
  animatie=frame(loop);
 }
 function toonRadar(snapshot:KaartSnapshot,kleur:string){
  const url=radarUrl(snapshot);if(!url)return;
  const id='radar',old=entries.get(id);
  if(old?.radarUrl===url&&map.getSource(old.source)&&map.getLayer(old.layer))return;
  verwijderLaag(id);const e:Entry={id,...ids(id),tijd:snapshot.tijd,kleur,markers:new Map(),radarUrl:url};
  try{
   map.addSource(e.source,{type:'raster',tiles:[url],tileSize:256,maxzoom:7,attribution:'Weather data by <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>'});
   map.addLayer({id:e.layer,type:'raster',source:e.source,layout:{visibility:zichtbaar?'visible':'none'},paint:{'raster-opacity':.32}},eersteOverlay(map));
   entries.set(id,e);
  }catch{verwijderLaag(id);}
 }
 function toonLaag(id:string,snapshot:KaartSnapshot,kleur:string){
  if(stuk||!liveId(id))return;if(id==='radar'){toonRadar(snapshot,kleur);return;}
  let e=entries.get(id);
  if(e&&!e.aircraft&&(!map.getSource(e.source)||!map.getLayer(e.layer))){verwijderLaag(id);e=undefined;}
  const bewegend=id==='vliegtuigen'||id==='ov';
  if(bewegend&&e&&snapshot.tijd<e.tijd)return;
  if(bewegend&&e?.tijd===snapshot.tijd&&e.kleur===kleur)return;
  if(!e){
   e={id,...ids(id),tijd:snapshot.tijd,kleur,markers:new Map()};
   try{maakPuntLaag(e);}catch{verwijderLaag(id);return;}entries.set(id,e);
  }
  const tijd=nu(),volgend=new Map<string,Marker>();
  for(const punt of snapshot.punten){
   if(!geldig(punt)||volgend.has(punt.id))continue;
   const vorige=bewegend?e.markers.get(punt.id):undefined;
   if(id==='vliegtuigen'&&punt.militair){const positie:[number,number]=[punt.lon,punt.lat];volgend.set(punt.id,{punt,van:positie,positie,start:tijd,richting:0});
   }else if(id==='vliegtuigen'){
    const vlucht=vluchtCorrectie(punt,tijd,vorige?.vlucht,reduce()),v=vluchtOp(vlucht,tijd);
    volgend.set(punt.id,{punt:vlucht.basis,van:v.positie,positie:v.positie,start:tijd,richting:v.richting,vlucht});
   }else{
    const positie=vorige?.positie??[punt.lon,punt.lat] as P;
    volgend.set(punt.id,{punt,van:positie,positie,start:vorige?tijd:tijd-650});
   }
  }
  e.tijd=snapshot.tijd;e.kleur=kleur;e.markers=volgend;if(weerIcoonLaag(id))updateWeer(true);else schrijf(e);
  if(bewegend){laatsteFrame=-Infinity;planFrame();}
 }
 function kiesPunt(pos:{x:number;y:number}):KaartSelectie|null{
  if(stuk||!zichtbaar||!Number.isFinite(pos.x)||!Number.isFinite(pos.y))return null;
  const aircraft=entries.get('vliegtuigen'),sleutel=aircraft?.aircraft?.kies(pos),vliegtuig=sleutel?aircraft?.markers.get(sleutel):undefined;
  if(aircraft&&vliegtuig)return selectie(aircraft,vliegtuig);
  const lagen=[...entries.values()].filter(e=>e.id!=='radar'&&map.getLayer(e.layer)).map(e=>e.layer);
  if(!lagen.length)return null;
  for(const f of map.queryRenderedFeatures([pos.x,pos.y],{layers:lagen})){
   const e=[...entries.values()].find(e=>e.layer===f.layer.id),sleutel=f.properties?.sleutel;
   const m=typeof sleutel==='string'?e?.markers.get(sleutel):undefined;
   if(e&&m){const gekozen=selectie(e,m);if(e.id==="scheepvaart")anoniemeSelecties.set(gekozen,m);return gekozen;}
  }
  return null;
 }
 function ankerPunt(punt:KaartSelectie):{x:number;y:number}|null{
  if(stuk||!zichtbaar||!liveId(punt.laag))return null;
  const e=entries.get(punt.laag),m=e?.markers.get(punt.sleutel);
  if(!e||!m||!e.aircraft&&!map.getLayer(e.layer))return null;
  // The next AIS sample may reassign its anonymous index to a different
  // ship. Do not silently attach an old popup to that new vessel.
  if(punt.laag==="scheepvaart"&&anoniemeSelecties.get(punt)!==m)return null;
  if(map.getProjection?.().type==='globe'&&map.getZoom()<6){
   const centrum=map.getCenter();if(!vectorPuntVoorzijde(m.positie,[centrum.lng,centrum.lat]))return null;
  }
  const pos=e.aircraft?e.aircraft.anker(punt.sleutel):map.project(m.positie),c=map.getCanvas(),r=c.getBoundingClientRect();
  if(pos&&weerIcoonLaag(e.id))pos.x+=weerOpzij(e,m);
  if(!pos||!Number.isFinite(pos.x)||!Number.isFinite(pos.y)||!(c.clientWidth>0&&c.clientHeight>0&&r.width>0&&r.height>0)||pos.x<0||pos.y<0||pos.x>c.clientWidth||pos.y>c.clientHeight)return null;
  return {x:r.left+pos.x*r.width/c.clientWidth,y:r.top+pos.y*r.height/c.clientHeight};
 }
 function zicht(aan:boolean){
  if(stuk||zichtbaar===aan)return;zichtbaar=aan;
  for(const e of entries.values()){if(e.aircraft)e.aircraft.zicht(aan);else if(map.getLayer(e.layer))map.setLayoutProperty(e.layer,'visibility',aan?'visible':'none');}
  if(!aan){stopFrame();if(weerFrame!==undefined){cancel(weerFrame);weerFrame=undefined;}}else{updateWeer(true);beweeg(nu());for(const e of entries.values())if(e.dirty&&!e.writing)schrijf(e);planFrame();}
 }
 function thema(nieuwDonker:boolean){
  if(stuk||donker===nieuwDonker)return;donker=nieuwDonker;
  // Replace only the existing 64px image; keep the symbol/source, motion and selection.
  entries.get('vliegtuigen')?.aircraft?.thema(donker);
  if(map.hasImage(vliegtuigImage))map.updateImage(vliegtuigImage,beeld(donker));if(map.hasImage(militairImage))map.updateImage(militairImage,beeld(donker,true));if(map.hasImage(ovImage))map.updateImage(ovImage,ovAfbeelding(donker));if(map.hasImage(windImage))map.updateImage(windImage,windAfbeelding(donker));
 }
 function destroy(){
  if(stuk)return;stuk=true;stopFrame();if(weerFrame!==undefined)cancel(weerFrame);map.off?.('move',weerVerplaatst);map.off?.('resize',weerVerplaatst);for(const id of [...entries.keys()])verwijderLaag(id);
  if(map.hasImage(vliegtuigImage))map.removeImage(vliegtuigImage);if(map.hasImage(militairImage))map.removeImage(militairImage);if(map.hasImage(ovImage))map.removeImage(ovImage);if(map.hasImage(windImage))map.removeImage(windImage);for(const kleur of AQI_KLEUREN){const key=aqiImage(kleur);if(map.hasImage(key))map.removeImage(key);}
 }
 return {toonLaag,verwijderLaag,kiesPunt,ankerPunt,zicht,thema,destroy};
}
