// Viewer options adapted from God's Eye View (Bilawal Sidhu, MIT, 2da6ae0).
// See LICENSE.upstream. Only the keyless map stacks are enabled here.
import {maakBronnenViewport,bedienKaartbronnen} from './kaart-bronnen';
import * as C from '@cesium/engine';
import {maakDagNachtBesturing} from './dag-nacht';
import { createEsriImagery, createOsmImagery } from './mapImagery.js';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import {werkrouteKader,type WerkrouteLijn} from './werkroute-kaart';
import {matchWerkrouteFiles} from './werkroute-files';
import {kaartFrustum,type KaartKader} from './kaart-frustum';
import {lokaleStraatprojectie,lokaleStraatzoom,gelijkeKaartBreedte} from './kaart-tegelprojectie';
import {maakKaartWheelFrames} from './kaart-wheel-frames';
import {maakStraatPalet} from './straatpalet';
import {zoekKaartPalet,type KaartPaletId} from './kaart-palet';
import {maakPaletRasterLutAsync,type KaartRasterLut} from './kaart-palet-raster';
import {KaartRuweTegels,maakTegelWerkrij,kleurOsmProvider} from './kaart-palet-imagery';
import {maakKaartRustbeeld} from './kaart-rustbeeld';
import {STARTWERELD_HOOGTE,wereldRust,wereldRustRuimte} from './kaart-wereld-rust';

export type KaartPunt={lat:number;lon:number};
export type KaartSelectie={label:string;detail?:string;callsign?:string;lat?:number;lon?:number;laag:string;sleutel:string;wachtOpKaart?:boolean};
export type KaartLaag='satelliet'|'kaart';
export type KaartDoel=KaartPunt&{hoogte:number;label?:string};
export function geldigPunt(v:unknown):v is KaartPunt {
  if(!v||typeof v!=='object')return false;
  const p=v as KaartPunt;
  return Number.isFinite(p.lat)&&p.lat>=-90&&p.lat<=90&&Number.isFinite(p.lon)&&p.lon>=-180&&p.lon<=180;
}
const WERELD:KaartDoel={lat:25,lon:8,hoogte:18000000,label:'Wereld'};
const STARTWERELD:KaartDoel={...WERELD,hoogte:STARTWERELD_HOOGTE};
export const rustDoel=(p:KaartPunt|null):KaartDoel=>p?{...p,hoogte:120000,label:'Mijn omgeving'}:{...STARTWERELD};
export const kaartWereld=()=>({...WERELD});
export async function maakFocusViewer(container:HTMLElement,credit:HTMLElement) {
  // No default ion access token, geocoder, telemetry or world terrain request.
  // This viewer requests no ion imagery or terrain. Provider-specific
  // credits, including dynamic tile attribution, remain in CreditDisplay.
  const bronViewport=maakBronnenViewport();
  let viewer:C.CesiumWidget;try{viewer=new C.CesiumWidget(container,{
    baseLayer:false,creditContainer:credit,creditViewport:bronViewport,msaaSamples:1,
    scene3DOnly:true,showRenderLoopErrors:false,requestRenderMode:true,
    maximumRenderTimeChange:Infinity,contextOptions:{webgl:{preserveDrawingBuffer:false,antialias:false}},
  });}catch(err){bronViewport.remove();throw err;}
  const bronBediening=bedienKaartbronnen(credit,bronViewport);
  viewer.targetFrameRate=30;
  viewer.resolutionScale=Math.min(1,1.5/(window.devicePixelRatio||1));
  viewer.scene.globe.enableLighting=false;
  viewer.scene.globe.baseColor=C.Color.fromCssColorString('#345060');
  viewer.scene.backgroundColor=C.Color.fromCssColorString('#151c26');
  viewer.scene.screenSpaceCameraController.minimumZoomDistance=3500;
  viewer.scene.screenSpaceCameraController.maximumZoomDistance=23000000;
  // Manual wheel/trackpad zoom only; Cesium keeps its existing gesture,
  // modifier, inertia, bounds and flight handling.
  viewer.scene.screenSpaceCameraController.zoomFactor=7*1.4;
  viewer.scene.screenSpaceCameraController.enableInputs=false;
  viewer.screenSpaceEventHandler.removeInputAction(C.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  if(viewer.scene.skyAtmosphere){viewer.scene.skyAtmosphere.saturationShift=-.12;viewer.scene.skyAtmosphere.brightnessShift=-.08;}
  let generatie=0,stuk=false;
  let basisImagery:C.ImageryLayer|undefined, kaartActief=false,kaartZichtbaar=true;
  let basisKeuze:KaartLaag='satelliet',kaartVlucht=false;
  const wheelFrames=maakKaartWheelFrames(viewer.scene.canvas,()=>!stuk&&kaartActief&&kaartZichtbaar&&!kaartVlucht&&viewer.scene.screenSpaceCameraController.enableInputs,aan=>{
    // Cesium documents undefined as display-paced despite the generated
    // declaration marking this writable property as a required number.
    (viewer as {targetFrameRate:number|undefined}).targetFrameRate=aan?undefined:30;
  },()=>viewer.scene.requestRender());
  const basisFov=viewer.camera.frustum instanceof C.PerspectiveFrustum?(viewer.camera.frustum.fov??Math.PI/3):Math.PI/3;
  let actueleFov=basisFov;
  const normaleFogSSE=viewer.scene.fog.screenSpaceErrorFactor;
  const perspectief=()=>{
    if(viewer.camera.frustum instanceof C.OrthographicFrustum){
      viewer.camera.switchToPerspectiveFrustum();
      const f=viewer.camera.frustum as unknown as C.PerspectiveFrustum;
      f.fov=actueleFov;f.xOffset=0;f.yOffset=0;
    }
    viewer.scene.fog.screenSpaceErrorFactor=normaleFogSSE;
  };
  const straatProjectie=()=>{
    if(stuk)return;
    const c=viewer.camera,f=c.frustum,ortho=f instanceof C.OrthographicFrustum;
    if(!lokaleStraatprojectie({actief:kaartActief,straat:basisKeuze==='kaart',vlucht:kaartVlucht,hoogte:c.positionCartographic.height,pitch:c.pitch,ortho})){
      if(ortho)perspectief();return;
    }
    const aspect=viewer.scene.drawingBufferWidth/viewer.scene.drawingBufferHeight;
    const width=gelijkeKaartBreedte(c.positionCartographic.height,actueleFov,aspect);
    if(!width)return;
    if(!ortho)c.switchToOrthographicFrustum();
    const o=c.frustum;
    if(o instanceof C.OrthographicFrustum){
      if(o.aspectRatio!==aspect)o.aspectRatio=aspect;
      if(o.width===undefined||Math.abs(o.width-width)>.001)o.width=width;
      // Disable only fog-driven mesh/imagery LOD coarsening; retain visual fog.
      viewer.scene.fog.screenSpaceErrorFactor=0;
    }
  };
  const stopStraatProjectie=viewer.scene.preUpdate.addEventListener(straatProjectie);
  // The actual camera altitude, not a stale label or selected layer, scopes
  // the flat space background. No change to globe imagery, lighting or orbit.
  const wereldHost=container.closest<HTMLElement>('.focus-kaart-achtergrond');
  const rustbeeld=wereldHost?maakKaartRustbeeld(container,wereldHost):null;
  let rustVluchtGereed=false,rustVluchtVersie=0,rustSettleKey='',rustSettleFrames=0;
  const stopRustbeeld=viewer.scene.postRender.addEventListener(()=>{
    if(stuk||!rustbeeld||!wereldHost||kaartActief||!kaartZichtbaar||wereldHost.hidden||wereldHost.dataset.actief==='true'||wereldHost.dataset.afgedekt==='true'||!basisImagery||!rustVluchtGereed||kaartVlucht||!viewer.scene.globe.tilesLoaded){rustSettleFrames=0;return;}
    const p=viewer.camera.positionCartographic,c=viewer.scene.canvas;
    const sleutel=[basisKeuze,c.width,c.height,p.latitude.toFixed(7),p.longitude.toFixed(7),p.height.toFixed(1),wereldHost.dataset.wereldRust,document.documentElement.classList.contains('dark')].join(':');
    if(sleutel!==rustSettleKey){rustSettleKey=sleutel;rustSettleFrames=0;}
    if(++rustSettleFrames===1){viewer.scene.requestRender();return;}
    // If this device cannot read back a WebGL frame, the live map is now
    // coherent anyway: don't strand an old image indefinitely.
    rustbeeld.bewaar(c,sleutel);rustbeeld.klaar();
  });
  const gewoneRuimte=C.Color.clone(viewer.scene.backgroundColor);
  let vlakkeRuimte=false,ruimteKleur='',gewoneSkyBox:boolean|undefined;
  const updateWereldRust=()=>{
    if(stuk||!wereldHost)return;
    const aan=wereldRust({hoogte:viewer.camera.positionCartographic.height,actief:kaartActief||wereldHost.dataset.actief==='true',zichtbaar:kaartZichtbaar&&!wereldHost.hidden,afgedekt:wereldHost.dataset.afgedekt==='true'});
    if(aan){
      const kleur=wereldRustRuimte(basisKeuze,document.documentElement.classList.contains('dark'));
      if(!vlakkeRuimte){gewoneSkyBox=viewer.scene.skyBox?.show;if(viewer.scene.skyBox)viewer.scene.skyBox.show=false;wereldHost.dataset.wereldRust='true';vlakkeRuimte=true;}
      if(kleur!==ruimteKleur){ruimteKleur=kleur;viewer.scene.backgroundColor=C.Color.fromCssColorString(kleur);wereldHost.style.setProperty('--kaart-wereldruimte',kleur);}
    }else if(vlakkeRuimte){
      if(viewer.scene.skyBox&&gewoneSkyBox!==undefined)viewer.scene.skyBox.show=gewoneSkyBox;
      viewer.scene.backgroundColor=C.Color.clone(gewoneRuimte);delete wereldHost.dataset.wereldRust;wereldHost.style.removeProperty('--kaart-wereldruimte');vlakkeRuimte=false;ruimteKleur='';
    }
  };
  const stopWereldRust=viewer.scene.preUpdate.addEventListener(updateWereldRust);
  const startPerspectiefVlucht=()=>{wheelFrames.reset();kaartVlucht=true;perspectief();};
  const eindePerspectiefVlucht=()=>{kaartVlucht=false;straatProjectie();viewer.scene.requestRender();};
  const straatPalet=maakStraatPalet(()=>viewer.scene.requestRender());
  // New choices affect only the visible active OSM street base, never
  // satellite imagery, routes, radar, live marker collections or idle map.
  const ruweTegels=new KaartRuweTegels(56),tegelWerkrij=maakTegelWerkrij();
  const luts=new Map<string,KaartRasterLut>();let gekozenPalet:KaartPaletId|null=null,paletImagery:C.ImageryLayer|undefined,paletSleutel='',paletGeneratie=0,paletFout='';
  let stopPaletWacht:(()=>void)|undefined,warmVersie=0;
  const meldPaletFout=(fout:boolean)=>{if(wereldHost){if(fout)wereldHost.dataset.paletFout='true';else delete wereldHost.dataset.paletFout;}};
  const wisPaletLaag=()=>{++paletGeneratie;stopPaletWacht?.();stopPaletWacht=undefined;if(wereldHost)delete wereldHost.dataset.paletGereed;if(basisImagery)basisImagery.show=true;if(paletImagery){viewer.imageryLayers.remove(paletImagery,true);paletImagery=undefined;}paletSleutel='';};
  const zetLut=(sleutel:string,lut:KaartRasterLut)=>{luts.set(sleutel,lut);if(luts.size>4)luts.delete(luts.keys().next().value!);};
  const warmPalet=()=>{
    const preset=zoekKaartPalet(gekozenPalet),donker=document.documentElement.classList.contains('dark'),rev=++warmVersie;
    if(stuk||kaartActief||!kaartZichtbaar||!preset||basisKeuze!=='kaart')return;
    const sleutel=`${preset.id}:${donker?'dark':'light'}`;if(luts.has(sleutel))return;
    // CPU lookup only, no imagery request or prefetch while resting.
    void maakPaletRasterLutAsync(donker?preset.donker:preset.licht,donker,()=>!stuk&&!kaartActief&&kaartZichtbaar&&rev===warmVersie).then(lut=>{if(lut&&rev===warmVersie)zetLut(sleutel,lut);});
  };
  const updateGekozenPalet=()=>{
    const preset=zoekKaartPalet(gekozenPalet),donker=document.documentElement.classList.contains('dark');
    const sleutel=preset&&basisImagery&&basisKeuze==='kaart'&&kaartActief&&kaartZichtbaar?`${preset.id}:${donker?'dark':'light'}`:'';
    if(stuk||sleutel===paletSleutel){if(!sleutel)warmPalet();return;}
    wisPaletLaag();meldPaletFout(false);if(!sleutel||!preset){if(wereldHost)delete wereldHost.dataset.paletOpenen;warmPalet();viewer.scene.requestRender();return;}
    if(paletFout===sleutel){meldPaletFout(true);viewer.scene.requestRender();return;}
    ++warmVersie;paletSleutel=sleutel;const rev=paletGeneratie;
    const actueel=()=>!stuk&&rev===paletGeneratie&&paletSleutel===sleutel;
    const fout=()=>{if(actueel()){paletFout=sleutel;console.warn('Focus kaartpalet: bronpixels niet lokaal leesbaar, neutrale kaart behouden.');wisPaletLaag();meldPaletFout(true);if(wereldHost)delete wereldHost.dataset.paletOpenen;viewer.scene.requestRender();}};
    setTimeout(()=>{void (async()=>{
      if(!actueel())return;
      try{
        let transform=luts.get(sleutel);if(!transform){const gemaakt=await maakPaletRasterLutAsync(donker?preset.donker:preset.licht,donker,actueel);if(!gemaakt||!actueel())return;transform=gemaakt;zetLut(sleutel,transform);}
        let gekleurdeTegel=false;
        const bron=kleurOsmProvider(createOsmImagery(),ruweTegels,tegelWerkrij,actueel,transform,fout,()=>{gekleurdeTegel=true;viewer.scene.requestRender();});
        paletImagery=viewer.imageryLayers.addImageryProvider(bron,1);
        const fouten=bron.errorEvent.addEventListener(fout);
        let timer:ReturnType<typeof setTimeout>|undefined,settled=0,geldig=false;
        const rendered=viewer.scene.postRender.addEventListener(()=>{
          if(!actueel()||!gekleurdeTegel||!viewer.scene.globe.tilesLoaded||!basisImagery||!paletImagery){settled=0;return;}
          if(++settled<2){viewer.scene.requestRender();return;}
          geldig=true;basisImagery.show=false;if(wereldHost){wereldHost.dataset.paletGereed=donker?'dark':'light';delete wereldHost.dataset.paletOpenen;}clearTimeout(timer);rendered();viewer.scene.requestRender();
        });
        timer=setTimeout(()=>{if(actueel()&&!geldig)fout();},8000);
        stopPaletWacht=()=>{clearTimeout(timer);fouten();rendered();};viewer.scene.requestRender();
      }catch{fout();}
    })();},0);
  };
  const palet=(id:KaartPaletId|null)=>{if(stuk||gekozenPalet===id)return;gekozenPalet=id;paletFout='';if(wereldHost){if(id)wereldHost.dataset.paletKeuze=id;else delete wereldHost.dataset.paletKeuze;delete wereldHost.dataset.paletGereed;}meldPaletFout(false);updateGekozenPalet();};

  const updatePalet=()=>{if(!stuk){straatPalet.modus(kaartActief,document.documentElement.classList.contains('dark'));updateGekozenPalet();updateWereldRust();}};
  // No polling or network requests on theme/mode changes.
  const themaKijker=new MutationObserver(updatePalet);
  themaKijker.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  updatePalet();
  const laag=async(keuze:KaartLaag)=>{
    wheelFrames.reset();const id=++generatie;
    let werkelijk=keuze;
    let bron;
    try{bron=keuze==='satelliet'?await createEsriImagery():createOsmImagery();}
    catch{if(keuze!=='satelliet')throw new Error('Kaartbron niet bereikbaar');bron=createOsmImagery();werkelijk='kaart';}
    if(stuk||id!==generatie)return null;
    wisPaletLaag();if(werkelijk!==basisKeuze)rustbeeld?.wis();if(basisImagery)viewer.imageryLayers.remove(basisImagery,true);const basisBron=werkelijk==='kaart'?kleurOsmProvider(bron as C.OpenStreetMapImageryProvider,ruweTegels,tegelWerkrij,()=>!stuk):bron;basisImagery=viewer.imageryLayers.addImageryProvider(basisBron,0);straatPalet.bind(basisImagery,werkelijk);basisKeuze=werkelijk;updateGekozenPalet();updateWereldRust();straatProjectie();viewer.scene.requestRender();return werkelijk;
  };
  const vlieg=(doel:KaartDoel,duration=2.1,bevestig?:(ok:boolean)=>void)=>{
    if(stuk||!geldigPunt(doel)||!Number.isFinite(doel.hoogte)){bevestig?.(false);return;}
    wheelFrames.reset();viewer.camera.cancelFlight();
    const rustVlucht=!kaartActief&&wereldHost?.dataset.actief!=='true',rustRev=++rustVluchtVersie;
    if(rustVlucht){rustVluchtGereed=false;rustbeeld?.wacht();}
    const rustAankomst=()=>{if(rustVlucht&&rustRev===rustVluchtVersie&&!kaartActief){rustVluchtGereed=true;viewer.scene.requestRender();}};
    const c=viewer.camera,positie=c.positionCartographic,hoogte=Math.max(3500,Math.min(23000000,doel.hoogte));
    // Keeping one projection over a local zoom lets the raster detail rise
    // naturally instead of briefly falling back to coarse tiles on take-off.
    const lokaleZoom=duration>0&&lokaleStraatzoom({actief:kaartActief,straat:basisKeuze==='kaart',hoogte:positie.height,pitch:c.pitch,lat:C.Math.toDegrees(positie.latitude),lon:C.Math.toDegrees(positie.longitude)},{...doel,hoogte});
    if(lokaleZoom){kaartVlucht=false;straatProjectie();}else startPerspectiefVlucht();
    const options={destination:C.Cartesian3.fromDegrees(doel.lon,doel.lat,hoogte),
      orientation:{heading:0,pitch:C.Math.toRadians(-90),roll:0}};
    const zoomHoogte=lokaleZoom?{maximumHeight:Math.max(positie.height,hoogte)}:{};
    if(duration<=0){viewer.camera.setView(options);eindePerspectiefVlucht();rustAankomst();bevestig?.(true);}
    else viewer.camera.flyTo({...options,...zoomHoogte,duration,easingFunction:C.EasingFunction.SINUSOIDAL_IN_OUT,complete:()=>{eindePerspectiefVlucht();rustAankomst();bevestig?.(true);},cancel:()=>{eindePerspectiefVlucht();bevestig?.(false);}});
    viewer.scene.requestRender();
  };
  type Marker=C.Billboard|C.PointPrimitive;
  type Bewegend={marker:Marker;punt:import('./focus-layer-data').KaartPuntData;van:C.Cartesian3;start:number;doel:C.Cartesian3};
  type LaagEntry={punten?:C.PointPrimitiveCollection;iconen?:C.BillboardCollection;lijnen?:C.PolylineCollection;radar?:C.ImageryLayer;markers?:Map<string,Bewegend>;selectie?:Map<string,Marker>;frame?:number;orbitTimer?:ReturnType<typeof setInterval>;tijd?:number};
  const actieveLagen=new Map<string,LaagEntry>();
  // Local solar shading never changes the imagery stack.
  const dagNacht=maakDagNachtBesturing(viewer.scene,([x,y,z])=>new C.DirectionalLight({direction:new C.Cartesian3(x,y,z)}));
  const verwijderLaag=(id:string)=>{
    if(id==='dag_nacht'){dagNacht.herstel();return;}
    const old=actieveLagen.get(id);if(!old||stuk)return;
    if(old.frame!==undefined)cancelAnimationFrame(old.frame);
    if(old.orbitTimer!==undefined)clearInterval(old.orbitTimer);
    if(old.punten)viewer.scene.primitives.remove(old.punten);
    if(old.iconen)viewer.scene.primitives.remove(old.iconen);
    if(old.lijnen)viewer.scene.primitives.remove(old.lijnen);
    if(old.radar)viewer.imageryLayers.remove(old.radar,true);
    actieveLagen.delete(id);if(id==='satellieten')viewer.scene.screenSpaceCameraController.maximumZoomDistance=23_000_000;viewer.scene.requestRender();
  };
  // One shared north-facing aircraft silhouette; Cesium rotates by verified track.
  const vliegtuigIcon=()=>{
    const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
    const shape=new Path2D('M32 5 C29 5 27 9 27 14 L27 23 L7 39 L7 45 L27 37 L27 49 L20 55 L20 59 L32 55 L44 59 L44 55 L37 49 L37 37 L57 45 L57 39 L37 23 L37 14 C37 9 35 5 32 5 Z');
    ctx.lineJoin='round';ctx.lineWidth=5;ctx.strokeStyle='#142332';ctx.stroke(shape);ctx.fillStyle='#b8e4ff';ctx.fill(shape);return canvas;
  };
  let vliegtuigBeeld:HTMLCanvasElement|undefined;
  const waarschuwingIcon=(vulling="#ffdc4c")=>{
    const canvas=document.createElement('canvas');canvas.width=48;canvas.height=48;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
    const tri=new Path2D('M24 4 Q26 4 28 8 L44 38 Q46 42 41 43 L7 43 Q2 43 4 38 L20 8 Q22 4 24 4 Z');
    ctx.lineJoin='round';ctx.lineWidth=3.5;ctx.strokeStyle='#282519';ctx.fillStyle=vulling;ctx.fill(tri);ctx.stroke(tri);
    ctx.fillStyle='#272519';ctx.fillRect(22,15,4,14);ctx.beginPath();ctx.arc(24,35,2.4,0,Math.PI*2);ctx.fill();return canvas;
  };
  let waarschuwingBeeld:HTMLCanvasElement|undefined,fileOranjeBeeld:HTMLCanvasElement|undefined,fileRoodBeeld:HTMLCanvasElement|undefined;
  const fileKleuren=(ernst:"rood"|"oranje")=>({color:C.Color.fromCssColorString(ernst==='rood'?'#ff4545':'#ff9b36'),outlineColor:C.Color.fromCssColorString(ernst==='rood'?'#681a22':'#784015')});
  // Predict only the public map representation, from measured track/speed; never past the next expected sample.
  const geschattePositie=(p:import('./focus-layer-data').KaartPuntData,now:number)=>{
    const seconds=Math.max(0,Math.min(175,(now-(p.gemetenOp??now))/1000));
    if(p.richting===undefined||p.snelheidKmh===undefined||p.snelheidKmh<=0)return C.Cartesian3.fromDegrees(p.lon,p.lat,500);
    const dist=p.snelheidKmh*seconds/3600/6371,lat=C.Math.toRadians(p.lat),lon=C.Math.toRadians(p.lon),bearing=C.Math.toRadians(p.richting);
    const phi=Math.asin(Math.sin(lat)*Math.cos(dist)+Math.cos(lat)*Math.sin(dist)*Math.cos(bearing));
    const lambda=lon+Math.atan2(Math.sin(bearing)*Math.sin(dist)*Math.cos(lat),Math.cos(dist)-Math.sin(lat)*Math.sin(phi));
    return C.Cartesian3.fromRadians(lambda,phi,500);
  };
  const toonBewegend=(id:string,snapshot:import('./focus-layer-data').KaartSnapshot,kleur:string)=>{
    let entry=actieveLagen.get(id);const isFlight=id==='vliegtuigen';
    if(entry?.tijd===snapshot.tijd)return;
    if(!entry?.markers){
      verwijderLaag(id);entry={markers:new Map()};
      if(isFlight){vliegtuigBeeld??=vliegtuigIcon();entry.iconen=new C.BillboardCollection();viewer.scene.primitives.add(entry.iconen);}
      else{entry.punten=new C.PointPrimitiveCollection();viewer.scene.primitives.add(entry.punten);}
      actieveLagen.set(id,entry);
    }
    const markers=entry.markers!;const now=Date.now();entry.tijd=snapshot.tijd;
    const ids=new Set(snapshot.punten.map(p=>p.id));
    for(const [key,m] of markers)if(!ids.has(key)){if(isFlight)entry.iconen!.remove(m.marker as C.Billboard);else entry.punten!.remove(m.marker as C.PointPrimitive);markers.delete(key);}
    for(const p of snapshot.punten){
      const target=C.Cartesian3.fromDegrees(p.lon,p.lat,500),current=markers.get(p.id);
      const detail=isFlight?p.detail:[p.detail,'Laatst gemeten OV-positie'].filter(Boolean).join(' · ');
      if(current){current.van=C.Cartesian3.clone(current.marker.position);current.doel=target;current.punt=p;current.start=now;current.marker.id={laag:id,sleutel:p.id,label:p.label,detail,callsign:isFlight?p.label:undefined,lat:isFlight?p.lat:undefined,lon:isFlight?p.lon:undefined};if(isFlight)(current.marker as C.Billboard).rotation=-C.Math.toRadians(p.richting??0);}
      else{
        const initial=isFlight?geschattePositie(p,now):target;
        const marker:Marker=isFlight?entry.iconen!.add({position:initial,image:vliegtuigBeeld!,width:25,height:25,rotation:-C.Math.toRadians(p.richting??0),alignedAxis:C.Cartesian3.UNIT_Z,disableDepthTestDistance:Number.POSITIVE_INFINITY,id:{laag:id,sleutel:p.id,label:p.label,detail,callsign:p.label,lat:p.lat,lon:p.lon}}):entry.punten!.add({position:initial,pixelSize:8,color:C.Color.fromCssColorString(p.kleur||kleur),outlineColor:C.Color.BLACK.withAlpha(.6),outlineWidth:1,disableDepthTestDistance:Number.POSITIVE_INFINITY,id:{laag:id,sleutel:p.id,label:p.label,detail}});
        markers.set(p.id,{marker,punt:p,van:C.Cartesian3.clone(initial),doel:target,start:now});
      }
    }
    if(entry.frame!==undefined)cancelAnimationFrame(entry.frame);
    const movingEntry=entry;let last=0;
    const render=(frame:number)=>{
      if(stuk||actieveLagen.get(id)!==movingEntry||!viewer.useDefaultRenderLoop){movingEntry.frame=undefined;return;}
      if(frame-last>=100){last=frame;const t=Date.now();const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;let motion=false;
        for(const m of markers.values()){
          const to=isFlight?geschattePositie(m.punt,t):m.doel;
          const progress=reduce?1:Math.min(1,(t-m.start)/(isFlight?2500:650));
          m.marker.position=C.Cartesian3.lerp(m.van,to,progress,new C.Cartesian3());
          if(progress<1||isFlight&&t-(m.punt.gemetenOp??t)<175000)motion=true;
        }
        viewer.scene.requestRender();if(!motion){movingEntry.frame=undefined;return;}
      }
      movingEntry.frame=requestAnimationFrame(render);
    };
    movingEntry.frame=requestAnimationFrame(render);viewer.scene.requestRender();
  };
  // Custom, north-neutral station silhouette modelled after the ISS's
  // truss, four pairs of solar arrays, central pressurised modules and
  // radiators. The image is generated once and shared across refreshes.
  let issBeeld:HTMLCanvasElement|undefined;
  const issIcon=()=>{
    const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120;
    const c=canvas.getContext('2d');if(!c)throw Error('ISS-icoon niet beschikbaar');
    c.lineJoin='round';
    const panel=(x:number,y:number)=>{
      c.fillStyle='#15325a';c.strokeStyle='#e2ecf6';c.lineWidth=2.2;c.fillRect(x,y,20,36);c.strokeRect(x,y,20,36);
      c.strokeStyle='#708db5';c.lineWidth=.85;for(let i=1;i<4;i++){c.beginPath();c.moveTo(x,y+i*9);c.lineTo(x+20,y+i*9);c.stroke();}
      c.beginPath();c.moveTo(x+10,y);c.lineTo(x+10,y+36);c.stroke();
    };
    c.fillStyle='#778da0';c.strokeStyle='#edf5fc';c.lineWidth=2;c.fillRect(12,46,136,9);c.strokeRect(12,46,136,9);
    for(const x of [6,35,105,134]){panel(x,6);panel(x,60);c.fillStyle='#a1b4c5';c.fillRect(x+8,42,4,18);}
    // The white radiators and laboratory stack make the station recognizable.
    c.fillStyle='#e0e9f1';c.strokeStyle='#647d98';c.lineWidth=1.5;
    c.fillRect(60,22,10,26);c.strokeRect(60,22,10,26);c.fillRect(90,22,10,26);c.strokeRect(90,22,10,26);
    for(const [x,y,w,h] of [[73,32,14,31],[59,45,20,12],[82,45,20,12],[74,60,12,22]]){
      const shape=new Path2D();shape.roundRect(x,y,w,h,4);c.fillStyle='#e9eff3';c.fill(shape);c.strokeStyle='#687686';c.stroke(shape);
    }
    c.fillStyle='#101b2c';c.strokeStyle='#101b2c';c.lineWidth=6;c.font='bold 22px system-ui';c.textAlign='center';c.textBaseline='middle';
    c.strokeText('ISS',80,106);c.fillStyle='#e9f7ff';c.fillText('ISS',80,106);return canvas;
  };
  const toonSatellietLaag=(id:string,snapshot:import('./focus-layer-data').KaartSnapshot,kleur:string)=>{
    const catalogus=snapshot.catalogus;if(!catalogus)return;
    const isIss=id==='iss';verwijderLaag(id);
    const entry:LaagEntry={};
    const markers=new Map<string,Marker>();entry.selectie=markers;
    if(isIss){issBeeld??=issIcon();entry.iconen=new C.BillboardCollection();viewer.scene.primitives.add(entry.iconen);}
    else{
      entry.punten=new C.PointPrimitiveCollection();viewer.scene.primitives.add(entry.punten);
      // The public catalogue includes high-orbit spacecraft. Allow zooming
      // farther out while this layer is on, without changing today's view.
      viewer.scene.screenSpaceCameraController.maximumZoomDistance=75_000_000;
    }
    actieveLagen.set(id,entry);
    const teken=(pos:import('./satellieten').SatellietPositie[])=>{
      const ids=new Set(pos.map(p=>p.id));
      for(const [key,marker] of markers)if(!ids.has(key)){
        if(isIss)entry.iconen!.remove(marker as C.Billboard);else entry.punten!.remove(marker as C.PointPrimitive);markers.delete(key);
      }
      for(const p of pos){
        const position=new C.Cartesian3(p.x,p.y,p.z);
        const info={laag:id,sleutel:p.id,label:isIss?'International Space Station (ISS)':p.naam,detail:`~${Math.round(p.hoogteKm).toLocaleString('nl-NL')} km hoogte · ~${Math.round(p.snelheidKmh/10)*10} km/u · CelesTrak/SGP4 (schatting)`};
        const existing=markers.get(p.id);
        if(existing){existing.position=position;existing.id=info;continue;}
        const marker:Marker=isIss?entry.iconen!.add({position,image:issBeeld!,width:52,height:39,id:info}):entry.punten!.add({position,pixelSize:3,color:C.Color.fromCssColorString(kleur).withAlpha(.68),id:info});
        markers.set(p.id,marker);
      }
      viewer.scene.requestRender();
    };
    teken(snapshot.satellietPosities??[]);
    // The satellite model runs locally; source downloads remain two-hourly.
    // ISS updates 15 times/second, the full catalogue once per 5 seconds.
    // No motion loop survives disabling the layer, locking or hiding the map.
    void import('./satellieten').then(({satellietPosities})=>{
      if(stuk||actieveLagen.get(id)!==entry)return;
      if(!isIss){
        entry.orbitTimer=setInterval(()=>{
          if(stuk||actieveLagen.get(id)!==entry||!viewer.useDefaultRenderLoop){clearInterval(entry.orbitTimer);entry.orbitTimer=undefined;return;}
          teken(satellietPosities(catalogus));
        },5000);return;
      }
      let last=0;
      const render=(frame:number)=>{
        if(stuk||actieveLagen.get(id)!==entry||!viewer.useDefaultRenderLoop){entry.frame=undefined;return;}
        const interval=window.matchMedia('(prefers-reduced-motion: reduce)').matches?1000:66;
        if(frame-last>=interval){last=frame;teken(satellietPosities(catalogus));}
        entry.frame=requestAnimationFrame(render);
      };
      entry.frame=requestAnimationFrame(render);
    }).catch(()=>{if(actieveLagen.get(id)===entry)verwijderLaag(id);});
  };
  const toonLaag=(id:string,snapshot:import('./focus-layer-data').KaartSnapshot,kleur:string)=>{
    if(id==='dag_nacht'){if(!stuk)dagNacht.toon(snapshot.tijd);return;}
    if(stuk)return;if(id==='iss'||id==='satellieten'){toonSatellietLaag(id,snapshot,kleur);return;}
    if(stuk)return;if(id==='vliegtuigen'||id==='ov'){toonBewegend(id,snapshot,kleur);return;}verwijderLaag(id);
    const entry:LaagEntry={selectie:new Map()};
    if(snapshot.punten.length&&id==='verkeer'){
      const iconen=new C.BillboardCollection(),lines=new C.PolylineCollection();waarschuwingBeeld??=waarschuwingIcon();
      for(const p of snapshot.punten){
        const ernst=p.fileGemeld?p.fileErnst:undefined;
        const beeld=ernst==='rood'?(fileRoodBeeld??=waarschuwingIcon('#ff4545')):ernst==='oranje'?(fileOranjeBeeld??=waarschuwingIcon('#ff9b36')):waarschuwingBeeld;
        const icoonMaat=ernst?15:24; // Alleen het gele incidenticoon; file-ernstmarkering blijft ongewijzigd.
        const marker=iconen.add({position:C.Cartesian3.fromDegrees(p.lon,p.lat,500),image:beeld,width:icoonMaat,height:icoonMaat,
          disableDepthTestDistance:Number.POSITIVE_INFINITY,id:{laag:id,sleutel:p.id,label:p.label,detail:p.detail}});entry.selectie!.set(p.id,marker);
        if(ernst&&p.fileKaartLijn&&p.fileKaartLijn.length>=4){
          lines.add({positions:C.Cartesian3.fromDegreesArray(p.fileKaartLijn),width:5.5,material:C.Material.fromType('PolylineOutline',{...fileKleuren(ernst),outlineWidth:1.25})});
        }else if(!ernst&&p.lijn&&p.lijn.length>=4){
          lines.add({positions:C.Cartesian3.fromDegreesArray(p.lijn),width:3,material:C.Material.fromType('Color',{color:C.Color.fromCssColorString(kleur)})});
        }
      }
      viewer.scene.primitives.add(lines);viewer.scene.primitives.add(iconen);entry.iconen=iconen;entry.lijnen=lines;
    }else if(snapshot.punten.length){
      const points=new C.PointPrimitiveCollection(),lines=new C.PolylineCollection();
      for(const p of snapshot.punten){
        const c=C.Color.fromCssColorString(p.kleur||kleur);
        const marker=points.add({position:C.Cartesian3.fromDegrees(p.lon,p.lat,500),pixelSize:8,color:c,outlineColor:C.Color.BLACK.withAlpha(.6),outlineWidth:1,id:{laag:id,sleutel:p.id,label:p.label,detail:p.detail}});entry.selectie!.set(p.id,marker);
        if(p.lijn&&p.lijn.length>=4)lines.add({positions:C.Cartesian3.fromDegreesArray(p.lijn),width:3,material:C.Material.fromType('Color',{color:c})});
      }
      viewer.scene.primitives.add(points);viewer.scene.primitives.add(lines);entry.punten=points;entry.lijnen=lines;
    }
    if(snapshot.radar){const r=snapshot.radar;const provider=new C.UrlTemplateImageryProvider({url:r.host+r.pad+'/256/{z}/{x}/{y}/2/1_1.png',maximumLevel:7,credit:new C.Credit('Weather data by <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>')});entry.radar=viewer.imageryLayers.addImageryProvider(provider);entry.radar.alpha=.32;entry.radar.brightness=1.25;}
    actieveLagen.set(id,entry);viewer.scene.requestRender();
  };
  // A separate volatile private overlay. Public layers keep their own lifecycle
  // and cannot cache, replace or serialize these route coordinates.
  let routeLijnen:C.PolylineCollection|undefined,routePunten:C.PointPrimitiveCollection|undefined,routeFlight=false;
  let routeGeometrie:WerkrouteLijn|undefined,fileLijnen:C.PolylineCollection|undefined;
  const wisWerkrouteFiles=()=>{
    if(fileLijnen&&!stuk){viewer.scene.primitives.remove(fileLijnen);fileLijnen=undefined;viewer.scene.requestRender();}
  };
  const toonWerkrouteFiles=(snapshot:import('./focus-layer-data').KaartSnapshot)=>{
    wisWerkrouteFiles();
    if(stuk||!routeGeometrie)return {gemeld:false,zwaar:false,begrensd:false};
    const m=matchWerkrouteFiles(routeGeometrie,snapshot);
    if(m.segmenten.length){
      fileLijnen=new C.PolylineCollection();
      for(const deel of m.segmenten){
        const {color,outlineColor}=fileKleuren(deel.ernst);
        fileLijnen.add({
          positions:deel.lijn.map(([lon,lat])=>C.Cartesian3.fromDegrees(lon,lat,110)),width:7,
          material:C.Material.fromType('PolylineOutline',{color,outlineColor,outlineWidth:1.75}),
        });
      }
      viewer.scene.primitives.add(fileLijnen);viewer.scene.requestRender();
    }
    return {gemeld:m.segmenten.length>0,zwaar:m.segmenten.some(d=>d.ernst==='rood'),begrensd:m.begrensd};
  };
  const verwijderWerkroute=()=>{
    const had=!!(routeLijnen||routePunten||routeFlight||fileLijnen);routeGeometrie=undefined;wisWerkrouteFiles();
    if(stuk)return false;
    if(routeFlight){routeFlight=false;viewer.camera.cancelFlight();}
    if(routeLijnen){viewer.scene.primitives.remove(routeLijnen);routeLijnen=undefined;}
    if(routePunten){viewer.scene.primitives.remove(routePunten);routePunten=undefined;}
    if(had)viewer.scene.requestRender();return had;
  };
  const toonWerkroute=(lijn:WerkrouteLijn,duration:number,signal:AbortSignal):Promise<boolean>=>{
    const kader=werkrouteKader(lijn);
    if(stuk||!kader||signal.aborted)return Promise.resolve(false);
    verwijderWerkroute();viewer.camera.cancelFlight();startPerspectiefVlucht();routeGeometrie=lijn;
    const positions=lijn.map(([lon,lat])=>C.Cartesian3.fromDegrees(lon,lat,75));
    const blue=C.Color.fromCssColorString('#49b9ff'),outline=C.Color.fromCssColorString('#153c65');
    routeLijnen=new C.PolylineCollection();
    routeLijnen.add({positions,width:6,material:C.Material.fromType('PolylineOutline',{color:blue,outlineColor:outline,outlineWidth:1.75})});
    viewer.scene.primitives.add(routeLijnen);
    routePunten=new C.PointPrimitiveCollection();
    routePunten.add({position:positions[0],pixelSize:9,color:C.Color.WHITE,outlineColor:blue,outlineWidth:3,disableDepthTestDistance:Number.POSITIVE_INFINITY});
    routePunten.add({position:positions[positions.length-1],pixelSize:13,color:blue,outlineColor:C.Color.WHITE,outlineWidth:2,disableDepthTestDistance:Number.POSITIVE_INFINITY});
    viewer.scene.primitives.add(routePunten);
    const destination=C.Rectangle.fromDegrees(kader.west,kader.south,kader.east,kader.north);
    if(duration<=0){viewer.camera.setView({destination});eindePerspectiefVlucht();viewer.scene.requestRender();return Promise.resolve(true);}
    routeFlight=true;
    return new Promise(resolve=>{
      let done=false;
      const finish=(ok:boolean)=>{if(done)return;done=true;routeFlight=false;eindePerspectiefVlucht();signal.removeEventListener('abort',cancel);if(!ok)verwijderWerkroute();viewer.scene.requestRender();resolve(ok&&!signal.aborted);};
      const cancel=()=>{viewer.camera.cancelFlight();finish(false);};
      signal.addEventListener('abort',cancel,{once:true});
      viewer.camera.flyTo({destination,duration,easingFunction:C.EasingFunction.SINUSOIDAL_IN_OUT,complete:()=>finish(true),cancel:()=>finish(false)});
      viewer.scene.requestRender();
    });
  };
  const kiesPunt=(pos:C.Cartesian2):KaartSelectie|null=>{const picked=viewer.scene.pick(pos);const id=picked?.id;return id&&typeof id.label==='string'&&typeof id.laag==='string'&&typeof id.sleutel==='string'?id as KaartSelectie:null;};
  const ankerPunt=(punt:KaartSelectie)=>{
    if(stuk||!viewer.useDefaultRenderLoop)return null;
    const entry=actieveLagen.get(punt.laag);
    const marker=entry?.markers?.get(punt.sleutel)?.marker??entry?.selectie?.get(punt.sleutel);
    if(!marker||!marker.show)return null;
    const pos=marker.position;
    const delta=C.Cartesian3.subtract(pos,viewer.camera.positionWC,new C.Cartesian3()),afstand=C.Cartesian3.magnitude(delta);
    if(!(afstand>0))return null;
    const ray=new C.Ray(viewer.camera.positionWC,C.Cartesian3.normalize(delta,new C.Cartesian3()));
    const raak=C.IntersectionTests.rayEllipsoid(ray,C.Ellipsoid.WGS84);
    if(raak&&raak.start<afstand-1)return null;
    const scherm=C.SceneTransforms.worldToWindowCoordinates(viewer.scene,pos);
    if(!scherm||!Number.isFinite(scherm.x)||!Number.isFinite(scherm.y))return null;
    const c=viewer.scene.canvas,r=c.getBoundingClientRect();
    if(!(c.clientWidth>0&&c.clientHeight>0))return null;
    if(scherm.x<0||scherm.y<0||scherm.x>c.clientWidth||scherm.y>c.clientHeight)return null;
    return {x:r.left+scherm.x*r.width/c.clientWidth,y:r.top+scherm.y*r.height/c.clientHeight};
  };
  const interactie=(aan:boolean)=>{if(!stuk){if(!aan)wheelFrames.reset();viewer.scene.screenSpaceCameraController.enableInputs=aan;if(aan!==kaartActief){rustVluchtGereed=false;++rustVluchtVersie;rustSettleFrames=0;if(aan)paletFout='';rustbeeld?.wacht();if(wereldHost){if(aan&&gekozenPalet&&basisKeuze==='kaart')wereldHost.dataset.paletOpenen='true';else delete wereldHost.dataset.paletOpenen;}}kaartActief=aan;bronBediening.zetActief(aan&&kaartZichtbaar);updatePalet();straatProjectie();viewer.scene.requestRender();}};
  const zicht=(aan:boolean)=>{if(!stuk){if(!aan)wheelFrames.reset();kaartZichtbaar=aan;if(!aan){rustbeeld?.wis();}else if(!kaartActief&&!kaartVlucht){rustVluchtGereed=true;}updateGekozenPalet();updateWereldRust();bronBediening.zetActief(kaartActief&&aan);viewer.useDefaultRenderLoop=aan;if(aan){viewer.resize();viewer.scene.requestRender();}}};
  let laatsteKader='';
  const kader=(k:KaartKader)=>{if(stuk)return;const f=viewer.camera.frustum;
    const key=JSON.stringify([k.x,k.y,k.width,k.height,k.viewportWidth,k.viewportHeight]);if(key===laatsteKader)return;
    const n=kaartFrustum(k,basisFov,1);if(!n)return;laatsteKader=key;
    viewer.resize();actueleFov=n.fov;
    if(f instanceof C.PerspectiveFrustum){f.fov=n.fov;f.xOffset=n.xOffset;f.yOffset=n.yOffset;}
    straatProjectie();viewer.scene.requestRender();
  };
  const resize=()=>{if(!stuk){viewer.resize();viewer.scene.requestRender();}};
  const destroy=()=>{wheelFrames.stop();stopRustbeeld();rustbeeld?.stop();if(wereldHost){delete wereldHost.dataset.paletKeuze;delete wereldHost.dataset.paletGereed;delete wereldHost.dataset.paletFout;delete wereldHost.dataset.paletOpenen;}++warmVersie;wisPaletLaag();tegelWerkrij.stop();ruweTegels.clear();luts.clear();bronBediening.stop();stopStraatProjectie();stopWereldRust();if(wereldHost){delete wereldHost.dataset.wereldRust;wereldHost.style.removeProperty('--kaart-wereldruimte');}themaKijker.disconnect();straatPalet.stop();dagNacht.herstel();verwijderWerkroute();for(const entry of actieveLagen.values()){if(entry.frame!==undefined)cancelAnimationFrame(entry.frame);if(entry.orbitTimer!==undefined)clearInterval(entry.orbitTimer);}stuk=true;generatie++;if(!viewer.isDestroyed())viewer.destroy();bronViewport.remove();};
  vlieg(STARTWERELD,0);
  return {laag,vlieg,interactie,zicht,resize,kader,destroy,viewer,palet,toonLaag,verwijderLaag,kiesPunt,ankerPunt,toonWerkroute,verwijderWerkroute,toonWerkrouteFiles,wisWerkrouteFiles};
}
