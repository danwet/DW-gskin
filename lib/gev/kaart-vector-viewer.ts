import {RUST_VLUCHT_SEC} from './kaart-rust-overgang';
import type {Map as MapLibreMap,CameraOptions,VectorTileSource,ErrorEvent as MapLibreErrorEvent} from 'maplibre-gl';
import type {KaartRenderer,KaartCameraStand,KaartPixel} from './kaart-viewer-contract';
import type {KaartDoel,KaartLaag,KaartSelectie} from './focus-viewer';
import type {KaartPlatform} from './kaart-platform';
import type {KaartKader} from './kaart-frustum';
import {lichterStraatWater,type KaartPaletId} from './kaart-palet';
import type {KaartSnapshot} from './focus-layer-data';
import {werkrouteKader,type WerkrouteLijn} from './werkroute-kaart';
import {STARTWERELD_HOOGTE} from './kaart-wereld-rust';
import {maakVectorKaartStijl,pasVectorPaletToe,pasVectorWaterModusToe,VECTOR_ATTRIBUTION} from './kaart-vector-stijl';
import {laadVectorEngine} from './kaart-vector-engine';
import {vectorZoomVoorHoogte,vectorHoogteVoorZoom,vectorCameraDoel} from './kaart-vector-camera';
import {maakVectorGrondlagen} from './kaart-vector-lagen';
import {maakVectorRuimtelagen} from './kaart-vector-ruimte';
import {maakKaartCommandWheel,commandKaartCamera} from './kaart-command-wheel';
const ruimteId=(id:string)=>id==='dag_nacht'||id==='iss'||id==='satellieten';
const basisDoel:KaartDoel={lat:25,lon:8,hoogte:STARTWERELD_HOOGTE,label:'Wereld'};
const geldig=(d:KaartDoel)=>Number.isFinite(d.lat)&&Number.isFinite(d.lon)&&Number.isFinite(d.hoogte)&&Math.abs(d.lat)<=90&&Math.abs(d.lon)<=180;
const donker=()=>document.documentElement.classList.contains('dark');
const sinus=(t:number)=>.5-.5*Math.cos(Math.PI*t);

// Warm the same HTTP cache used by the basemap. Start with the destination,
// then a few coarser levels so that the live renderer can keep parent tiles.
function wereldVluchtTegels(template:string,center:[number,number],zoom:number,minzoom:number,maxzoom:number,scheme:string):string[]{
 if(!['{z}','{x}','{y}'].every(part=>template.includes(part)))return [];
 const urls=new Set<string>();
 const lat=Math.max(-85,Math.min(85,center[1]))*Math.PI/180;
 const eind=Math.min(maxzoom,Math.floor(zoom));
 for(const z of new Set([eind,eind-1,eind-2,eind-4,eind-6])){
  if(z<minzoom||z<0)continue;
  const n=2**z,x=Math.floor((center[0]+180)/360*n),y=Math.floor((1-Math.asinh(Math.tan(lat))/Math.PI)/2*n);
  for(const [dx,dy] of [[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]){
   const rij=y+dy;if(rij<0||rij>=n)continue;
   urls.add(template.replaceAll('{z}',String(z)).replaceAll('{x}',String(((x+dx)%n+n)%n)).replaceAll('{y}',String(scheme==='tms'?n-1-rij:rij)));
  }
 }
 return [...urls];
}
async function laadWereldVluchtTegels(urls:string[],signal:AbortSignal,platform:KaartPlatform){
 let volgende=0;
 await Promise.all(Array.from({length:Math.min(6,urls.length)},async()=>{
  while(!signal.aborted&&volgende<urls.length){
   const url=urls[volgende++];
   try{
    const response=await fetch(url,{signal,cache:'force-cache',credentials:'same-origin',referrerPolicy:platform==='native'?'no-referrer':'origin'});
    if(response.ok)await response.arrayBuffer();
   }catch{/* The live source can still request missing tiles. */}
  }
 }));
}

export async function maakVectorViewer(container:HTMLElement,credit:HTMLElement,platform:KaartPlatform,id:KaartPaletId|null,kaderInit:KaartKader|null,standInit?:KaartCameraStand,signal?:AbortSignal):Promise<KaartRenderer>{
 const {Map,LngLat}=await laadVectorEngine();signal?.throwIfAborted();const host=container.closest<HTMLElement>('.focus-kaart-achtergrond');let stuk=false,zichtbaar=true,actief=false,rustZoomVast=false,kaderLaatste=kaderInit,paletId=id;
 const maat=()=>kaderLaatste?Math.max(kaderLaatste.width,kaderLaatste.height):Math.max(container.clientWidth,container.clientHeight,1);
 const doel=standInit&&geldig(standInit)?standInit:basisDoel;const dpr=()=>Math.min(1.5,Math.max(1,window.devicePixelRatio||1));
 let laatsteDpr=dpr(),laatsteBreedte=container.clientWidth,laatsteHoogte=container.clientHeight;
 const stijl=maakVectorKaartStijl(paletId,donker());
 const basis=stijl.sources.openmaptiles;
 const tegelOrigin=basis.type==='vector'&&basis.url?new URL(basis.url).origin+'/':null;
 const voorlaadTegels=new Set<string>();
 let map:MapLibreMap;
 map=new Map({container,style:stijl,center:[doel.lon,Math.max(-85,Math.min(85,doel.lat))],zoom:vectorZoomVoorHoogte(doel.hoogte,doel.lat,maat()),bearing:standInit?.richting??0,pitch:Math.max(0,Math.min(60,standInit?.helling??0)),minZoom:-2,maxZoom:18,maxPitch:60,interactive:true,trackResize:false,attributionControl:false,renderWorldCopies:false,fadeDuration:300,pixelRatio:dpr(),maxTileCacheSize:100,cancelPendingTileRequestsWhileZooming:true,canvasContextAttributes:{antialias:true},transformRequest:(url,soort)=>({url,cache:soort==='Tile'&&(voorlaadTegels.has(url)||tegelOrigin&&url.startsWith(tegelOrigin))?'force-cache':undefined,credentials:'same-origin',referrerPolicy:platform==='native'?'no-referrer':'origin'})});
 // The original startup is a single live renderer. Never capture pixels or
 // hold a second canvas: MapLibre's own redraw supplies each frame.
 let startVlucht=true;
 const handlers=[map.boxZoom,map.dragPan,map.dragRotate,map.keyboard,map.scrollZoom,map.touchZoomRotate];
 let commandWheel:ReturnType<typeof maakKaartCommandWheel>|undefined;
 const interactie=(aan:boolean)=>{if(stuk)return;const waterWijzigt=lichterStraatWater(paletId,donker(),actief)!==lichterStraatWater(paletId,donker(),aan);actief=aan;if(aan){rustZoomVast=false;startVlucht=false;}if(!aan||!zichtbaar)commandWheel?.reset();if(waterWijzigt)pasVectorWaterModusToe(map,paletId,donker(),aan,zichtbaar&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches?RUST_VLUCHT_SEC*1000:0);for(const h of handlers)aan&&zichtbaar?h.enable():h.disable();map.doubleClickZoom.disable();};
 interactie(false);
 // The first complete style load is bounded. A failed vector provider never
 // leaves the existing dashboard without the Cesium fallback.
 try{await new Promise<void>((ok,fail)=>{let done=false;const finish=(fout?:unknown)=>{if(done)return;done=true;clearTimeout(timer);map.off('load',gereed);map.off('error',foutEvent);signal?.removeEventListener('abort',cancel);fout?fail(fout):ok();};const gereed=()=>finish();const foutEvent=(e:MapLibreErrorEvent)=>{if(!map.isStyleLoaded())finish(e.error);};const cancel=()=>finish(new Error('Kaartwissel geannuleerd'));const timer=setTimeout(()=>finish(new Error('Vectorstratenkaart niet tijdig beschikbaar')),15000);signal?.addEventListener('abort',cancel,{once:true});map.on('load',gereed);map.on('error',foutEvent);if(signal?.aborted)cancel();else if(map.loaded())gereed();});}catch(err){map.remove();throw err;}
 host?.setAttribute('data-vector','true');credit.innerHTML=`<span class="cesium-credit-textContainer">${VECTOR_ATTRIBUTION}</span>`;
 const fouten=new Set<(e:unknown)=>void>();let latereFout:unknown;
 const fout=(err:unknown)=>{latereFout=err;for(const cb of fouten)cb(err);};
 const renderFout=(cb:(e:unknown)=>void)=>{fouten.add(cb);if(latereFout)queueMicrotask(()=>cb(latereFout));return()=>{fouten.delete(cb);};};
 const contextFout=()=>fout(new Error('Vector WebGL-context verloren'));map.getCanvas().addEventListener('webglcontextlost',contextFout);
 let grond:ReturnType<typeof maakVectorGrondlagen>|undefined,ruimtelagen:ReturnType<typeof maakVectorRuimtelagen>;
 try{grond=maakVectorGrondlagen(map,donker());ruimtelagen=maakVectorRuimtelagen(map,fout,donker());}catch(err){grond?.destroy();map.getCanvas().removeEventListener('webglcontextlost',contextFout);map.remove();credit.replaceChildren();if(host)delete host.dataset.vector;throw err;}
 const ruimte=ruimtelagen,grondlagen=grond;
 const thema=()=>{if(!stuk){const dark=donker();pasVectorPaletToe(map,paletId,dark,actief);grondlagen.thema(dark);ruimte.thema(dark);}};const themaKijker=new MutationObserver(thema);themaKijker.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
 const palet=(nieuw:KaartPaletId|null)=>{if(stuk||paletId===nieuw)return;paletId=nieuw;thema();};
 let klaarVlucht:((ok:boolean)=>void)|undefined;
 let wachtStart:{frame:number;tegels:AbortController;bevestig?:((ok:boolean)=>void)}|null=null;
 const annuleerVlucht=()=>{if(wachtStart){const wacht=wachtStart;wachtStart=null;cancelAnimationFrame(wacht.frame);wacht.tegels.abort();wacht.bevestig?.(false);}klaarVlucht?.(false);if(!stuk)map.stop();};
 commandWheel=maakKaartCommandWheel(map.getCanvasContainer(),()=>!stuk&&actief&&zichtbaar,(dx,dy)=>{annuleerVlucht();map.jumpTo(commandKaartCamera(map.getPitch(),map.getBearing(),dx,dy));});
 const cameraStand=():KaartCameraStand=>{const p=map.getCenter();return {lat:p.lat,lon:p.lng,hoogte:vectorHoogteVoorZoom(map.getZoom(),p.lat,maat()),richting:map.getBearing(),helling:map.getPitch(),vectorZoom:map.getZoom()};};
 const stelCamera=(stand:KaartCameraStand)=>{if(stuk||!geldig(stand))return;annuleerVlucht();const lat=Math.max(-85,Math.min(85,stand.lat));map.jumpTo({center:[stand.lon,lat],zoom:vectorZoomVoorHoogte(stand.hoogte,lat,maat()),bearing:stand.richting??0,pitch:Math.max(0,Math.min(60,stand.helling??0))});};
 const beweeg=(target:CameraOptions,duration:number,bevestig?:(ok:boolean)=>void,signal?:AbortSignal)=>{
  if(stuk||signal?.aborted){bevestig?.(false);return;}annuleerVlucht();
  if(duration<=0){map.jumpTo(target);bevestig?.(true);return;}
  let done=false;const finish=(ok:boolean)=>{if(done)return;done=true;map.off('moveend',einde);signal?.removeEventListener('abort',cancel);if(klaarVlucht===finish)klaarVlucht=undefined;bevestig?.(ok&&!signal?.aborted);};
  const einde=()=>{const p=map.getCenter(),c=target.center as [number,number]|undefined;const goed=(!c||Math.abs(p.lat-c[1])<.001&&Math.abs(((p.lng-c[0]+540)%360)-180)<.001)&&(target.zoom===undefined||Math.abs(map.getZoom()-target.zoom)<.01);finish(goed);};
  const cancel=()=>{finish(false);map.stop();};klaarVlucht=finish;signal?.addEventListener('abort',cancel,{once:true});map.on('moveend',einde);map.easeTo({...target,duration:duration*1000,easing:sinus});
 };
 const vlieg=(d:KaartDoel,duration=2.1,bevestig?:(ok:boolean)=>void)=>{
  if(!geldig(d)){bevestig?.(false);return;}
  rustZoomVast=!actief&&d.rustCamera?.vectorZoom!==undefined;
  if(startVlucht&&!actief&&zichtbaar&&duration>0){
   annuleerVlucht();let vorigeMaat='',stabiel=0;
   const wacht={frame:0,tegels:new AbortController(),bevestig};wachtStart=wacht;
   const begin=()=>{if(wachtStart!==wacht||stuk||!zichtbaar||actief){if(wachtStart===wacht){wachtStart=null;bevestig?.(false);}return;}
    // Let the actual initial dashboard dimensions commit before the single
    // old easeTo. A changing frame defers only this not-yet-started flight.
    resize();const afmeting=`${container.clientWidth}:${container.clientHeight}:${maat()}:${dpr()}`;
    stabiel=afmeting===vorigeMaat?stabiel+1:0;vorigeMaat=afmeting;
    if(stabiel<1||!container.clientWidth||!container.clientHeight){wacht.frame=requestAnimationFrame(begin);return;}
    const doel=vectorCameraDoel(d,maat());
    const bron=map.getSource<VectorTileSource>('openmaptiles');
    const template=bron?.tiles?.[0];
    const urls=template&&bron&&doel.zoom-map.getZoom()>1
     ?wereldVluchtTegels(template,doel.center,doel.zoom,bron.minzoom,bron.maxzoom,bron.scheme):[];
    const vertrek=()=>{
     if(wachtStart!==wacht||stuk||!zichtbaar||actief)return;
     wachtStart=null;startVlucht=false;
     const vorigeAnnulering=map.cancelPendingTileRequestsWhileZooming;
     map.cancelPendingTileRequestsWhileZooming=false;
     beweeg(vectorCameraDoel(d,maat()),duration,ok=>{
      map.cancelPendingTileRequestsWhileZooming=vorigeAnnulering;
      bevestig?.(ok);
     });
    };
    if(urls.length===0){vertrek();return;}
    voorlaadTegels.clear();for(const url of urls)voorlaadTegels.add(url);
    const limiet=setTimeout(()=>wacht.tegels.abort(),1700);
    void laadWereldVluchtTegels(urls,wacht.tegels.signal,platform).finally(()=>{
     clearTimeout(limiet);
     vertrek();
    });
   };wacht.frame=requestAnimationFrame(begin);return;
  }
  startVlucht=false;beweeg(vectorCameraDoel(d,maat()),duration,bevestig);
 };
 const zoom=(richting:'in'|'uit',bevestig?:(ok:boolean)=>void)=>{const s=cameraStand();vlieg({...s,hoogte:richting==='in'?Math.max(1500,s.hoogte*.58):Math.min(75000000,s.hoogte*1.72)},window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:.25,bevestig);};
 const laag=async(keuze:KaartLaag)=>keuze==='kaart'&&!stuk?'kaart' as const:null;
 const webcamViewport=()=>{if(stuk)return null;const b=map.getBounds();return {northLat:b.getNorth(),eastLon:b.getEast(),southLat:b.getSouth(),westLon:b.getWest(),zoom:map.getZoom()};};
 const volgWebcamViewport=(ontvang:()=>void)=>{if(stuk)return()=>{};map.on('moveend',ontvang);map.on('resize',ontvang);return()=>{map.off('moveend',ontvang);map.off('resize',ontvang);};};
 let radar=false;const credits=()=>{credit.innerHTML=`<span class="cesium-credit-textContainer">${VECTOR_ATTRIBUTION}${radar?' · Weather data by <a href="https://www.rainviewer.com/" target="_blank" rel="noopener noreferrer">RainViewer</a>':''}</span>`;};
 const toonLaag=(i:string,s:KaartSnapshot,k:string)=>{if(stuk)return;if(i==='radar'){radar=!!s.radar;credits();}(ruimteId(i)?ruimte:grondlagen).toonLaag(i,s,k);};
 const verwijderLaag=(i:string)=>{if(stuk)return;if(i==='radar'){radar=false;credits();}(ruimteId(i)?ruimte:grondlagen).verwijderLaag(i);};
 let routeVlucht=false;
 const verwijderWerkroute=()=>{const had=grondlagen.verwijderWerkroute()||routeVlucht;if(routeVlucht){routeVlucht=false;annuleerVlucht();}return had;};
 const toonWerkroute=(lijn:WerkrouteLijn,duration:number,signal:AbortSignal):Promise<boolean>=>{
  const k=werkrouteKader(lijn);if(stuk||!k||signal.aborted)return Promise.resolve(false);verwijderWerkroute();if(!grondlagen.toonWerkroute(lijn))return Promise.resolve(false);
  const padding={left:Math.max(0,((container.clientWidth-(kaderLaatste?.width??container.clientWidth))/2)),right:Math.max(0,((container.clientWidth-(kaderLaatste?.width??container.clientWidth))/2)),top:Math.max(0,((container.clientHeight-(kaderLaatste?.height??container.clientHeight))/2)),bottom:Math.max(0,((container.clientHeight-(kaderLaatste?.height??container.clientHeight))/2))};
  const target=map.cameraForBounds([[k.west,k.south],[k.east,k.north]],{padding,bearing:0,maxZoom:16});if(!target||target.center===undefined||target.zoom===undefined){grondlagen.verwijderWerkroute();return Promise.resolve(false);}
  const c=LngLat.convert(target.center);routeVlucht=true;return new Promise(resolve=>beweeg({center:[c.lng,c.lat],zoom:target.zoom,bearing:0,pitch:0},duration,ok=>{routeVlucht=false;if(!ok)grondlagen.verwijderWerkroute();resolve(ok&&!signal.aborted);},signal));
 };
 const kiesPunt=(p:KaartPixel)=>zichtbaar?(ruimte.kiesPunt(p)??grondlagen.kiesPunt(p)):null;
 const ankerPunt=(p:KaartSelectie)=>zichtbaar?(ruimteId(p.laag)?ruimte:grondlagen).ankerPunt(p):null;
 const resize=()=>{if(stuk||!container.clientWidth||!container.clientHeight)return;const nieuw=dpr(),w=container.clientWidth,h=container.clientHeight;
  // MapLibre 6 explicitly rewrites canvas.width/height on every resize(),
  // even when identical: that clears the GL buffer. Ignore redundant board
  // measurements and redraw synchronously on a genuine size/DPR change.
  if(w===laatsteBreedte&&h===laatsteHoogte&&nieuw===laatsteDpr)return;
  laatsteBreedte=w;laatsteHoogte=h;const dprWijzigt=nieuw!==laatsteDpr;laatsteDpr=nieuw;
  if(dprWijzigt)map.setPixelRatio(nieuw);else map.resize();map.redraw();
 };
 let kaderKey=kaderLaatste?JSON.stringify(kaderLaatste):'';
 const kader=(k:KaartKader)=>{if(stuk)return;const key=JSON.stringify(k);if(key===kaderKey){if(laatsteDpr!==dpr())resize();return;}const s=cameraStand();const oud=maat();kaderLaatste=k;kaderKey=key;resize();if(Math.abs(oud-maat())>1&&!map.isMoving()&&!rustZoomVast&&!wachtStart)stelCamera(s);};
 const zicht=(aan:boolean)=>{if(stuk)return;zichtbaar=aan;if(!aan)annuleerVlucht();interactie(actief);grondlagen.zicht(aan);ruimte.zicht(aan);if(aan)resize();};
 const destroy=()=>{if(stuk)return;commandWheel?.stop();annuleerVlucht();stuk=true;grondlagen.destroy();ruimte.destroy();themaKijker.disconnect();map.getCanvas().removeEventListener('webglcontextlost',contextFout);fouten.clear();map.remove();credit.replaceChildren();if(host)delete host.dataset.vector;};
 return {laag,vlieg,annuleerVlucht,zoom,cameraStand,webcamViewport,volgWebcamViewport,stelCamera,renderFout,verzachtStraatOpenen:()=>{},interactie,zicht,resize,kader,destroy,palet,toonLaag,verwijderLaag,kiesPunt,ankerPunt,toonWerkroute,verwijderWerkroute,toonWerkrouteFiles:grondlagen.toonWerkrouteFiles,wisWerkrouteFiles:grondlagen.wisWerkrouteFiles};
}
