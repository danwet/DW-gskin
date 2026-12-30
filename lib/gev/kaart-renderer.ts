import type {KaartRenderer,KaartCameraStand,KaartPixel} from './kaart-viewer-contract';
import type {KaartLaag,KaartDoel,KaartSelectie} from './focus-viewer';
import type {KaartPlatform} from './kaart-platform';
import type {KaartSnapshot} from './focus-layer-data';
import type {KaartKader} from './kaart-frustum';
import type {KaartPaletId} from './kaart-palet';
import type {WerkrouteLijn} from './werkroute-kaart';
import {STARTWERELD} from './kaart-doelen';
export {geldigPunt,rustDoel,kaartWereld} from './kaart-doelen';
const GEEN_FILE={gemeld:false,zwaar:false,begrensd:false} as const;
export type RendererFabrieken={
 vector:(container:HTMLElement,credit:HTMLElement,platform:KaartPlatform,id:KaartPaletId|null,kader:KaartKader|null,stand:KaartCameraStand,signal:AbortSignal)=>Promise<KaartRenderer>;
 cesium:(container:HTMLElement,credit:HTMLElement,platform:KaartPlatform)=>Promise<KaartRenderer>;
};
const standaardFabrieken:RendererFabrieken={vector:async(...a)=>(await import('./kaart-vector-viewer')).maakVectorViewer(...a),cesium:async(...a)=>(await import('./focus-viewer')).maakFocusViewer(...a)};
/** Exactly one active rendering engine. Keep source polling and the last
 * already-authorized snapshots in the dashboard. Destroy the old GL context
 * before creating a different renderer; satellite/error fallback is Cesium. */
export async function maakKaartRenderer(container:HTMLElement,credit:HTMLElement,platform:KaartPlatform,fabrieken:RendererFabrieken=standaardFabrieken):Promise<KaartRenderer>{
 const host=container.closest<HTMLElement>('.focus-kaart-achtergrond');let huidig:KaartRenderer|null=null,opbouw:KaartRenderer|null=null,vector=false,stuk=false,actief=false,zichtbaar=true,basis:KaartLaag|null=null,laatsteKader:KaartKader|null=null,hadPalet:KaartPaletId|null=null,laatsteStand:KaartCameraStand={...STARTWERELD};
 let bezig:Promise<KaartLaag|null>|null=null,opbouwSignaal:AbortController|null=null,stopFout:(()=>void)|undefined,vectorFoutWacht=false;
 const fouten=new Set<(e:unknown)=>void>(),lagen=new Map<string,{snapshot:KaartSnapshot;kleur:string}>();
 const webcamVolgers=new Set<()=>void>();let stopWebcamVolg:(()=>void)|undefined;
 const meldWebcamViewport=()=>{for(const cb of webcamVolgers)cb();};
 const bindWebcamVolg=()=>{stopWebcamVolg?.();stopWebcamVolg=webcamVolgers.size?huidig?.volgWebcamViewport?.(meldWebcamViewport):undefined;};
 let route:WerkrouteLijn|null=null,routeFiles:KaartSnapshot|null=null,routeVersie=0;
 const meldFout=(e:unknown)=>{for(const cb of fouten)cb(e);};
 const meldFallback=(aan:boolean)=>{if(host){if(aan)host.dataset.vectorFout='true';else delete host.dataset.vectorFout;}};
 const sluitEngine=()=>{stopWebcamVolg?.();stopWebcamVolg=undefined;stopFout?.();stopFout=undefined;const oud=huidig;huidig=null;oud?.destroy();};
 const maakCesium=async(keuze:KaartLaag,stand:KaartCameraStand,signal:AbortSignal)=>{
  const r=await fabrieken.cesium(container,credit,platform);if(stuk||signal.aborted){r.destroy();throw Error('Kaartwissel gestopt');}opbouw=r;
  try{const werkelijk=await r.laag(keuze);if(stuk||signal.aborted||!werkelijk)throw Error('Kaartbron niet beschikbaar');if(laatsteKader)r.kader(laatsteKader);r.palet(hadPalet);r.stelCamera(stand);return {r,werkelijk};}
  catch(e){if(opbouw===r){opbouw=null;r.destroy();}throw e;}
 };
 const herstel=async(r:KaartRenderer,stand:KaartCameraStand,signal:AbortSignal)=>{
  if(laatsteKader)r.kader(laatsteKader);r.palet(hadPalet);r.interactie(actief);r.zicht(zichtbaar);r.stelCamera(stand);
  if(actief&&zichtbaar){for(const [id,l] of lagen)r.toonLaag(id,l.snapshot,l.kleur);}
  const versie=routeVersie,lijn=route;if(lijn&&actief&&zichtbaar){const ok=await r.toonWerkroute(lijn,0,signal);if(stuk||signal.aborted)return;if(versie!==routeVersie||!ok){r.verwijderWerkroute();}else{if(routeFiles)r.toonWerkrouteFiles(routeFiles);r.stelCamera(stand);}}
 };
 const startWissel=(keuze:KaartLaag,forceCesium=false):Promise<KaartLaag|null>=>{
  if(stuk)return Promise.resolve(null);if(bezig)return bezig;
  if(!forceCesium&&basis===keuze&&huidig)return Promise.resolve(keuze);
  if(huidig&&!vector&&keuze==='satelliet'&&basis==='satelliet')return Promise.resolve(keuze);
  const stand=huidig?.cameraStand()??laatsteStand;laatsteStand=stand;sluitEngine();
  const c=new AbortController();opbouwSignaal=c;vectorFoutWacht=false;
  bezig=(async()=>{
   let r:KaartRenderer|null=null,werkelijk:KaartLaag=keuze,nieuwVector=false;
   try{
    if(keuze==='kaart'&&!forceCesium){
     try{r=await fabrieken.vector(container,credit,platform,hadPalet,laatsteKader,stand,c.signal);nieuwVector=true;}
     catch(e){if(stuk||c.signal.aborted)throw e;meldFallback(true);}
    }
    if(!r){const res=await maakCesium(keuze,stand,c.signal);r=res.r;werkelijk=res.werkelijk;}
    if(stuk||c.signal.aborted){if(opbouw===r)opbouw=null;r.destroy();return null;}
    opbouw=null;huidig=r;vector=nieuwVector;basis=werkelijk;meldFallback(keuze==='kaart'&&!nieuwVector);stopFout=r.renderFout(err=>{
     if(stuk||huidig!==r)return;if(vector){if(bezig){vectorFoutWacht=true;return;}queueMicrotask(()=>{if(!stuk&&vector&&huidig===r)void startWissel('kaart',true);});}else meldFout(err);
    });
    await herstel(r,stand,c.signal);if(!stuk&&!c.signal.aborted){bindWebcamVolg();meldWebcamViewport();}return stuk||c.signal.aborted?null:werkelijk;
   }catch(e){if(!stuk&&!c.signal.aborted){sluitEngine();meldFout(e);}return null;}
   finally{if(opbouwSignaal===c)opbouwSignaal=null;}
  })().finally(()=>{bezig=null;if(vectorFoutWacht&&!stuk&&vector){vectorFoutWacht=false;void startWissel('kaart',true);}});
  return bezig;
 };
 const laag=(keuze:KaartLaag)=>startWissel(keuze);
 const vlieg=(d:KaartDoel,duration=2.1,bevestig?:(ok:boolean)=>void)=>{if(!huidig||stuk){bevestig?.(false);return;}huidig.vlieg(d,duration,bevestig);};
 const annuleerVlucht=()=>huidig?.annuleerVlucht();const zoom=(richting:'in'|'uit')=>huidig?.zoom(richting);
 const cameraStand=()=>huidig?.cameraStand()??laatsteStand;const stelCamera=(s:KaartCameraStand)=>{laatsteStand=s;huidig?.stelCamera(s);};
 const renderFout=(cb:(e:unknown)=>void)=>{fouten.add(cb);return()=>{fouten.delete(cb);};};
 const verzachtStraatOpenen=(duur:number)=>huidig?.verzachtStraatOpenen(duur);
 const interactie=(aan:boolean)=>{actief=aan;huidig?.interactie(aan);};const zicht=(aan:boolean)=>{zichtbaar=aan;huidig?.zicht(aan);};
 const webcamViewport=()=>huidig?.webcamViewport?.()??null;const volgWebcamViewport=(cb:()=>void)=>{webcamVolgers.add(cb);if(webcamVolgers.size===1)bindWebcamVolg();return()=>{webcamVolgers.delete(cb);if(!webcamVolgers.size)bindWebcamVolg();};};
 const resize=()=>{huidig?.resize();meldWebcamViewport();};const kader=(k:KaartKader)=>{const gewijzigd=!laatsteKader||JSON.stringify(laatsteKader)!==JSON.stringify(k);laatsteKader=k;huidig?.kader(k);if(gewijzigd)meldWebcamViewport();};const palet=(id:KaartPaletId|null)=>{hadPalet=id;huidig?.palet(id);};
 const toonLaag=(id:string,snapshot:KaartSnapshot,kleur:string)=>{if(stuk)return;lagen.set(id,{snapshot,kleur});huidig?.toonLaag(id,snapshot,kleur);};
 const verwijderLaag=(id:string)=>{lagen.delete(id);huidig?.verwijderLaag(id);};
 const kiesPunt=(pos:KaartPixel)=>huidig?.kiesPunt(pos)??null;const ankerPunt=(p:KaartSelectie)=>huidig?.ankerPunt(p)??null;
 const toonWerkroute=async(lijn:WerkrouteLijn,duration:number,signal:AbortSignal)=>{const r=huidig;if(!r||stuk||signal.aborted)return false;const rev=++routeVersie;route=lijn;routeFiles=null;const ok=await r.toonWerkroute(lijn,duration,signal);if(rev===routeVersie&&(!ok||signal.aborted)){route=null;routeFiles=null;}return ok&&!stuk&&rev===routeVersie&&!signal.aborted;};
 const verwijderWerkroute=()=>{const had=!!route;routeVersie++;route=null;routeFiles=null;return (huidig?.verwijderWerkroute()??false)||had;};
 const toonWerkrouteFiles=(snapshot:KaartSnapshot)=>{if(!route)return GEEN_FILE;routeFiles=snapshot;return huidig?.toonWerkrouteFiles(snapshot)??GEEN_FILE;};const wisWerkrouteFiles=()=>{routeFiles=null;huidig?.wisWerkrouteFiles();};
 const destroy=()=>{if(stuk)return;stuk=true;opbouwSignaal?.abort();opbouw?.destroy();opbouw=null;sluitEngine();webcamVolgers.clear();lagen.clear();route=null;routeFiles=null;fouten.clear();meldFallback(false);};
 return {laag,vlieg,annuleerVlucht,zoom,cameraStand,webcamViewport,volgWebcamViewport,stelCamera,renderFout,verzachtStraatOpenen,interactie,zicht,resize,kader,destroy,palet,toonLaag,verwijderLaag,kiesPunt,ankerPunt,toonWerkroute,verwijderWerkroute,toonWerkrouteFiles,wisWerkrouteFiles};
}
