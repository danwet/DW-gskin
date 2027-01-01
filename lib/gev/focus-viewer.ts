// Viewer options adapted from God's Eye View (Bilawal Sidhu, MIT, 2da6ae0).
// See LICENSE.upstream. Only the keyless map stacks are enabled here.
import {aqiKleur,maakAqiGlyph,maakWindGlyph,weerIcoonLaag,plaatsWeerIconen,WEER_ICON_SIZE,WEER_ICON_AFSTAND} from './kaart-aqi-glyph';
import {maakWebcamGlyph} from './kaart-webcam-glyph';
import {transportKleuren,ovIcoon,OV_ICON_SIZE} from './kaart-transport-icons';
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
import {zoekKaartPalet,kaartPaletKleurenVoorModus,lichterStraatWater,type KaartPaletId} from './kaart-palet';
import {maakPaletRasterLutAsync,type KaartRasterLut} from './kaart-palet-raster';
import {KaartRuweTegels,maakTegelWerkrij,kleurOsmProvider} from './kaart-palet-imagery';
import {wereldRust,wereldRustRuimte} from './kaart-wereld-rust';
import {webKaartRenderSchaal} from './kaart-render-resolutie';
import type {KaartPlatform} from './kaart-platform';
import type {KaartCameraStand,KaartPixel} from './kaart-viewer-contract';

export type KaartPunt={lat:number;lon:number};
export type KaartSelectie={label:string;detail?:string;callsign?:string;lat?:number;lon?:number;laag:string;sleutel:string;wachtOpKaart?:boolean;registratie?:string;clusterSize?:number;ov?:import('./kaart-ov-popup').OvPopupBron};
export type KaartLaag='satelliet'|'kaart';
export type KaartDoel=KaartPunt&{hoogte:number;label?:string;webcamCluster?:boolean;rustCamera?:{richting:number;helling:number;vectorZoom?:number}};
import {geldigPunt,STARTWERELD} from './kaart-doelen';
export {geldigPunt,rustDoel,kaartWereld} from './kaart-doelen';
export async function maakFocusViewer(container:HTMLElement,credit:HTMLElement,platform:KaartPlatform='native') {
  // No default ion access token, geocoder, telemetry or world terrain request.
  // This viewer requests no ion imagery or terrain. Provider-specific
  // credits, including dynamic tile attribution, remain in CreditDisplay.
  const bronViewport=maakBronnenViewport();
  let viewer:C.CesiumWidget;try{viewer=new C.CesiumWidget(container,{
    baseLayer:false,creditContainer:credit,creditViewport:bronViewport,msaaSamples:1,
    scene3DOnly:true,showRenderLoopErrors:false,requestRenderMode:true,
    // Web: the scale below is relative to physical DPR, not CSS pixels.
    // Leave the established native Mac GPU/render behavior unchanged.
    useBrowserRecommendedResolution:platform!=='web',
    maximumRenderTimeChange:Infinity,contextOptions:{webgl:{preserveDrawingBuffer:false,antialias:false}},
  });}catch(err){bronViewport.remove();throw err;}
  const bronBediening=bedienKaartbronnen(credit,bronViewport);
  viewer.targetFrameRate=30;
  viewer.resolutionScale=platform==='web'?webKaartRenderSchaal(window.devicePixelRatio):Math.min(1,1.5/(window.devicePixelRatio||1));
  const actualiseerWebResolutie=()=>{
    if(platform!=='web')return false;
    const schaal=webKaartRenderSchaal(window.devicePixelRatio);if(viewer.resolutionScale===schaal)return false;
    viewer.resolutionScale=schaal;return true;
  };
  viewer.scene.globe.enableLighting=false;
  viewer.scene.globe.baseColor=C.Color.fromCssColorString('#345060');
  viewer.scene.backgroundColor=C.Color.fromCssColorString('#151c26');
  viewer.scene.screenSpaceCameraController.minimumZoomDistance=1500;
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
  // Ordinary street-map opening alone: soften parent/detail tile boundaries
  // on the live canvas, never cover or delay the flight. Returning to rest
  // removes this temporary CSS state immediately and keeps its existing fade.
  let stopStraatOpenen:(()=>void)|undefined;
  const wisStraatOpenen=()=>{stopStraatOpenen?.();};
  const verzachtStraatOpenen=(duur:number)=>{
    wisStraatOpenen();
    if(stuk||!wereldHost||kaartActief||!kaartZichtbaar||basisKeuze!=='kaart'||duur<=0)return;
    wereldHost.dataset.straatOpenen='true';const begon=performance.now();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const stop=()=>{if(stopStraatOpenen!==stop)return;stopStraatOpenen=undefined;delete wereldHost.dataset.straatOpenen;clearTimeout(timer);rendered();container.removeEventListener('pointerdown',stop);container.removeEventListener('wheel',stop);};
    const rendered=viewer.scene.postRender.addEventListener(()=>{if(performance.now()-begon>=duur*1000&&!kaartVlucht&&viewer.scene.globe.tilesLoaded)stop();});
    stopStraatOpenen=stop;timer=setTimeout(stop,duur*1000+1200);
    container.addEventListener('pointerdown',stop,{passive:true});container.addEventListener('wheel',stop,{passive:true});
  };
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
  // Keep the selected street style attached across both camera modes. The
  // idle appearance is CSS-only; Cesium reuses its own loaded parent/detail tiles.
  const ruweTegels=new KaartRuweTegels(56),tegelWerkrij=maakTegelWerkrij();
  const luts=new Map<string,KaartRasterLut>();let gekozenPalet:KaartPaletId|null=null,paletImagery:C.ImageryLayer|undefined,paletSleutel='',paletGeneratie=0,paletFout='';
  let stopPaletWacht:(()=>void)|undefined;
  const meldPaletFout=(fout:boolean)=>{if(wereldHost){if(fout)wereldHost.dataset.paletFout='true';else delete wereldHost.dataset.paletFout;}};
  const wisPaletLaag=()=>{++paletGeneratie;stopPaletWacht?.();stopPaletWacht=undefined;if(wereldHost)delete wereldHost.dataset.paletGereed;if(basisImagery)basisImagery.show=true;if(paletImagery){viewer.imageryLayers.remove(paletImagery,true);paletImagery=undefined;}paletSleutel='';};
  const zetLut=(sleutel:string,lut:KaartRasterLut)=>{luts.set(sleutel,lut);if(luts.size>4)luts.delete(luts.keys().next().value!);};
  const updateGekozenPalet=()=>{
    const preset=zoekKaartPalet(gekozenPalet),donker=document.documentElement.classList.contains('dark');
    const kleuren=preset?kaartPaletKleurenVoorModus(preset,donker,kaartActief):null;
    const sleutel=preset&&basisImagery&&basisKeuze==='kaart'?`${preset.id}:${donker?'dark':'light'}${lichterStraatWater(preset.id,donker,kaartActief)?':straat':''}`:'';
    if(stuk||!kaartZichtbaar||sleutel===paletSleutel)return;
    wisPaletLaag();meldPaletFout(false);if(!sleutel||!preset||!kleuren){viewer.scene.requestRender();return;}
    if(paletFout===sleutel){meldPaletFout(true);viewer.scene.requestRender();return;}
    paletSleutel=sleutel;const rev=paletGeneratie;
    const actueel=()=>!stuk&&rev===paletGeneratie&&paletSleutel===sleutel;
    const fout=()=>{if(actueel()){paletFout=sleutel;console.warn('Focus kaartpalet: bronpixels niet lokaal leesbaar, neutrale kaart behouden.');wisPaletLaag();meldPaletFout(true);viewer.scene.requestRender();}};
    setTimeout(()=>{void (async()=>{
      if(!actueel())return;
      try{
        let transform=luts.get(sleutel);if(!transform){const gemaakt=await maakPaletRasterLutAsync(kleuren,donker,actueel);if(!gemaakt||!actueel())return;transform=gemaakt;zetLut(sleutel,transform);}
        let gekleurdeTegel=false;
        const bron=kleurOsmProvider(createOsmImagery(),ruweTegels,tegelWerkrij,actueel,transform,fout,()=>{gekleurdeTegel=true;viewer.scene.requestRender();});
        paletImagery=viewer.imageryLayers.addImageryProvider(bron,1);
        const fouten=bron.errorEvent.addEventListener(fout);
        let timer:ReturnType<typeof setTimeout>|undefined,settled=0,geldig=false;
        const rendered=viewer.scene.postRender.addEventListener(()=>{
          if(!actueel()||!gekleurdeTegel||!viewer.scene.globe.tilesLoaded||!basisImagery||!paletImagery){settled=0;return;}
          if(++settled<2){viewer.scene.requestRender();return;}
          geldig=true;basisImagery.show=false;if(wereldHost){wereldHost.dataset.paletGereed=donker?'dark':'light';}clearTimeout(timer);rendered();viewer.scene.requestRender();
        });
        // Slow but valid tiles are not a provider failure; keep the moving neutral map until settled.
        timer=setTimeout(()=>{if(actueel()&&kaartZichtbaar&&!geldig&&!gekleurdeTegel)fout();},20000);
        stopPaletWacht=()=>{clearTimeout(timer);fouten();rendered();};viewer.scene.requestRender();
      }catch{fout();}
    })();},0);
  };
  const palet=(id:KaartPaletId|null)=>{if(stuk||gekozenPalet===id)return;gekozenPalet=id;paletFout='';if(wereldHost){if(id)wereldHost.dataset.paletKeuze=id;else delete wereldHost.dataset.paletKeuze;delete wereldHost.dataset.paletGereed;}meldPaletFout(false);updateGekozenPalet();};

  const updatePalet=()=>{if(!stuk){straatPalet.modus(kaartActief,document.documentElement.classList.contains('dark'));updateGekozenPalet();updateWereldRust();}};
  // Theme change regrades only visible tiles; mode change retains the provider.
  const themaKijker=new MutationObserver(updatePalet);
  themaKijker.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  updatePalet();
  const laag=async(keuze:KaartLaag)=>{
    wisStraatOpenen();wheelFrames.reset();const id=++generatie;
    let werkelijk=keuze;
    let bron;
    try{bron=keuze==='satelliet'?await createEsriImagery():createOsmImagery();}
    catch{if(keuze!=='satelliet')throw new Error('Kaartbron niet bereikbaar');bron=createOsmImagery();werkelijk='kaart';}
    if(stuk||id!==generatie)return null;
    wisPaletLaag();if(basisImagery)viewer.imageryLayers.remove(basisImagery,true);const basisBron=werkelijk==='kaart'?kleurOsmProvider(bron as C.OpenStreetMapImageryProvider,ruweTegels,tegelWerkrij,()=>!stuk):bron;basisImagery=viewer.imageryLayers.addImageryProvider(basisBron,0);straatPalet.bind(basisImagery,werkelijk);basisKeuze=werkelijk;updateGekozenPalet();updateWereldRust();straatProjectie();viewer.scene.requestRender();return werkelijk;
  };
  const vlieg=(doel:KaartDoel,duration=2.1,bevestig?:(ok:boolean)=>void)=>{
    if(stuk||!geldigPunt(doel)||!Number.isFinite(doel.hoogte)){bevestig?.(false);return;}
    wheelFrames.reset();viewer.camera.cancelFlight();
    const c=viewer.camera,positie=c.positionCartographic,hoogte=doel.rustCamera?Math.max(1,Math.min(75000000,doel.hoogte)):Math.max(1500,Math.min(23000000,doel.hoogte));
    // Keeping one projection over a local zoom lets the raster detail rise
    // naturally instead of briefly falling back to coarse tiles on take-off.
    const lokaleZoom=duration>0&&lokaleStraatzoom({actief:kaartActief,straat:basisKeuze==='kaart',hoogte:positie.height,pitch:c.pitch,lat:C.Math.toDegrees(positie.latitude),lon:C.Math.toDegrees(positie.longitude)},{...doel,hoogte});
    if(lokaleZoom){kaartVlucht=false;straatProjectie();}else startPerspectiefVlucht();
    const options={destination:C.Cartesian3.fromDegrees(doel.lon,doel.lat,hoogte),
      orientation:{heading:C.Math.toRadians(doel.rustCamera?.richting??0),pitch:C.Math.toRadians((doel.rustCamera?.helling??0)-90),roll:0}};
    const zoomHoogte=lokaleZoom?{maximumHeight:Math.max(positie.height,hoogte)}:{};
    if(duration<=0){viewer.camera.setView(options);eindePerspectiefVlucht();bevestig?.(true);}
    else viewer.camera.flyTo({...options,...zoomHoogte,duration,easingFunction:C.EasingFunction.SINUSOIDAL_IN_OUT,complete:()=>{eindePerspectiefVlucht();bevestig?.(true);},cancel:()=>{eindePerspectiefVlucht();bevestig?.(false);}});
    viewer.scene.requestRender();
  };
  type Marker=C.Billboard|C.PointPrimitive;
  type Bewegend={marker:Marker;punt:import('./focus-layer-data').KaartPuntData;van:C.Cartesian3;start:number;doel:C.Cartesian3};
  type LaagEntry={punten?:C.PointPrimitiveCollection;iconen?:C.BillboardCollection;lijnen?:C.PolylineCollection;radar?:C.ImageryLayer;markers?:Map<string,Bewegend>;selectie?:Map<string,Marker>;frame?:number;orbitTimer?:ReturnType<typeof setInterval>;tijd?:number};
  const actieveLagen=new Map<string,LaagEntry>();
  const weerBeelden=new Map<string,HTMLCanvasElement>();
  const windBeeld=(donker:boolean)=>{const k="wind-"+donker;let c=weerBeelden.get(k);if(!c){c=maakWindGlyph(donker);weerBeelden.set(k,c);}return c;};
  const aqiBeeld=(kleur:string)=>{const k=aqiKleur(kleur);let c=weerBeelden.get(k);if(!c){c=maakAqiGlyph(k);weerBeelden.set(k,c);}return c;};
  const weerOpzij=()=>{
    const markers=new Map<string,C.Billboard>();const punten=[];
    for(const laag of ['wind','luchtkwaliteit'] as const){
      for(const [sleutel,m] of actieveLagen.get(laag)?.selectie??[]){
        const marker=m as C.Billboard,key=laag+':'+sleutel;markers.set(key,marker);
        const q=C.SceneTransforms.worldToWindowCoordinates(viewer.scene,marker.position);
        if(q&&q.x>=-WEER_ICON_AFSTAND&&q.y>=-WEER_ICON_AFSTAND&&q.x<=viewer.canvas.clientWidth+WEER_ICON_AFSTAND&&q.y<=viewer.canvas.clientHeight+WEER_ICON_AFSTAND)punten.push({key,laag,x:q.x,y:q.y});
      }
    }
    const offsets=plaatsWeerIconen(punten);let changed=false;
    for(const [key,marker] of markers){const x=offsets.get(key)??0;if(Math.abs(marker.pixelOffset.x-x)>.25){marker.pixelOffset=new C.Cartesian2(x,0);changed=true;}}
    if(changed)viewer.scene.requestRender();
  };
  const stopWeerOpzij=viewer.scene.postRender.addEventListener(weerOpzij);
  // Local solar shading never changes the imagery stack.
  const dagNacht=maakDagNachtBesturing(viewer.scene,([x,y,z])=>new C.DirectionalLight({direction:new C.Cartesian3(x,y,z)}),document.documentElement.classList.contains('dark'));
  const verwijderLaag=(id:string)=>{
    if(id==='dag_nacht'){dagNacht.herstel();return;}
    const old=actieveLagen.get(id);if(!old||stuk)return;
    if(old.frame!==undefined)cancelAnimationFrame(old.frame);
    if(old.orbitTimer!==undefined)clearInterval(old.orbitTimer);
    if(old.punten)viewer.scene.primitives.remove(old.punten);
    if(old.iconen)viewer.scene.primitives.remove(old.iconen);
    if(old.lijnen)viewer.scene.primitives.remove(old.lijnen);
    if(old.radar)viewer.imageryLayers.remove(old.radar,true);
    actieveLagen.delete(id);if(weerIcoonLaag(id))weerOpzij();if(id==='satellieten')viewer.scene.screenSpaceCameraController.maximumZoomDistance=23_000_000;viewer.scene.requestRender();
  };
  // One shared north-facing aircraft silhouette; Cesium rotates by verified track.
  const vliegtuigIcon=(militair=false,donker=false)=>{
    const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
    const shape=new Path2D('M32 5 C29 5 27 9 27 14 L27 23 L7 39 L7 45 L27 37 L27 49 L20 55 L20 59 L32 55 L44 59 L44 55 L37 49 L37 37 L57 45 L57 39 L37 23 L37 14 C37 9 35 5 32 5 Z');
    ctx.lineJoin='round';ctx.lineWidth=5;ctx.strokeStyle=militair?(donker?'#253329':'#edf0e9'):transportKleuren(donker).contour;ctx.stroke(shape);ctx.fillStyle=militair?(donker?'#9cae89':'#425d3e'):transportKleuren(donker).vulling;ctx.fill(shape);return canvas;
  };
  let vervoerDonker=document.documentElement.classList.contains('dark');
  let vliegtuigBeeld:HTMLCanvasElement|undefined,ovCanvas:HTMLCanvasElement|undefined;
  const vervoerBeeld=()=>ovCanvas??=ovIcoon(vervoerDonker);
  const civielVliegtuigBeeld=()=>vliegtuigBeeld??=vliegtuigIcon(false,vervoerDonker);
  let militairLicht:HTMLCanvasElement|undefined,militairDonker:HTMLCanvasElement|undefined;
  const militairBeeld=()=>document.documentElement.classList.contains('dark')?(militairDonker??=vliegtuigIcon(true,true)):(militairLicht??=vliegtuigIcon(true,false));
  const webcamIcon=(n=1)=>maakWebcamGlyph('cesium',n);
  let webcamBeeld:HTMLCanvasElement|undefined;
  const vervoerThema=new MutationObserver(()=>{const donker=document.documentElement.classList.contains('dark');dagNacht.thema(donker);if(donker===vervoerDonker)return;vervoerDonker=donker;ovCanvas=undefined;vliegtuigBeeld=undefined;for(const m of actieveLagen.get('ov')?.markers?.values()??[])(m.marker as C.Billboard).setImage('ov-'+donker,vervoerBeeld());for(const m of actieveLagen.get('vliegtuigen')?.markers?.values()??[])(m.marker as C.Billboard).setImage(m.punt.militair?'militair-'+donker:'vliegtuig-'+donker,m.punt.militair?militairBeeld():civielVliegtuigBeeld());for(const marker of actieveLagen.get('wind')?.selectie?.values()??[])(marker as C.Billboard).setImage('wind-'+donker,windBeeld(donker));viewer.scene.requestRender();});
  vervoerThema.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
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
      entry.iconen=new C.BillboardCollection();viewer.scene.primitives.add(entry.iconen);if(isFlight)civielVliegtuigBeeld();else vervoerBeeld();
      actieveLagen.set(id,entry);
    }
    const markers=entry.markers!;const now=Date.now();entry.tijd=snapshot.tijd;
    const ids=new Set(snapshot.punten.map(p=>p.id));
    for(const [key,m] of markers)if(!ids.has(key)){entry.iconen!.remove(m.marker as C.Billboard);markers.delete(key);}
    for(const p of snapshot.punten){
      const target=C.Cartesian3.fromDegrees(p.lon,p.lat,500),current=markers.get(p.id);
      const detail=isFlight?p.detail:undefined;
      if(current){current.van=C.Cartesian3.clone(current.marker.position);current.doel=target;current.punt=p;current.start=now;current.marker.id={laag:id,sleutel:p.id,label:p.label,detail,ov:isFlight?undefined:p.ov,callsign:isFlight&&!p.militair?p.label:undefined,lat:isFlight?p.lat:undefined,lon:isFlight?p.lon:undefined,registratie:isFlight?p.registratie:undefined};if(isFlight){const b=current.marker as C.Billboard;b.rotation=-C.Math.toRadians(p.richting??0);b.setImage(p.militair?'militair-'+vervoerDonker:'vliegtuig-'+vervoerDonker,p.militair?militairBeeld():civielVliegtuigBeeld());if(p.militair)b.position=target;}}
      else{
        const initial=isFlight?geschattePositie(p,now):target;
        const marker:Marker=isFlight?entry.iconen!.add({position:initial,image:p.militair?militairBeeld():civielVliegtuigBeeld(),width:25,height:25,rotation:-C.Math.toRadians(p.richting??0),alignedAxis:C.Cartesian3.UNIT_Z,disableDepthTestDistance:Number.POSITIVE_INFINITY,id:{laag:id,sleutel:p.id,label:p.label,detail,callsign:p.militair?undefined:p.label,lat:p.lat,lon:p.lon,registratie:p.registratie}}):entry.iconen!.add({position:initial,image:vervoerBeeld(),width:OV_ICON_SIZE,height:OV_ICON_SIZE,disableDepthTestDistance:Number.POSITIVE_INFINITY,id:{laag:id,sleutel:p.id,label:p.label,detail,ov:p.ov}});
        markers.set(p.id,{marker,punt:p,van:C.Cartesian3.clone(initial),doel:target,start:now});
      }
    }
    if(entry.frame!==undefined)cancelAnimationFrame(entry.frame);
    const movingEntry=entry;let last=0;
    const render=(frame:number)=>{
      if(stuk||actieveLagen.get(id)!==movingEntry||!viewer.useDefaultRenderLoop){movingEntry.frame=undefined;return;}
      if(frame-last>=100){last=frame;const t=Date.now();const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;let motion=false;
        for(const m of markers.values()){
          if(m.punt.militair){m.marker.position=m.doel;continue;}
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
    if(snapshot.punten.length&&id==='webcams'){
      const iconen=new C.BillboardCollection();webcamBeeld??=webcamIcon();
      for(const p of snapshot.punten){const n=p.clusterSize??1;const marker=iconen.add({position:C.Cartesian3.fromDegrees(p.lon,p.lat,500),image:n>1?webcamIcon(n):webcamBeeld,width:n>1?30:24,height:n>1?30:24,disableDepthTestDistance:Number.POSITIVE_INFINITY,id:{laag:id,sleutel:p.id,label:p.label,detail:p.detail,clusterSize:n,lat:p.lat,lon:p.lon}});entry.selectie!.set(p.id,marker);}
      viewer.scene.primitives.add(iconen);entry.iconen=iconen;
    }else if(snapshot.punten.length&&weerIcoonLaag(id)){
      const iconen=new C.BillboardCollection();
      for(const p of snapshot.punten){const marker=iconen.add({position:C.Cartesian3.fromDegrees(p.lon,p.lat,500),image:id==='wind'?windBeeld(vervoerDonker):aqiBeeld(p.kleur||kleur),width:WEER_ICON_SIZE,height:WEER_ICON_SIZE,id:{laag:id,sleutel:p.id,label:p.label,detail:p.detail}});entry.selectie!.set(p.id,marker);}
      viewer.scene.primitives.add(iconen);entry.iconen=iconen;
    }else if(snapshot.punten.length&&id==='verkeer'){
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
    actieveLagen.set(id,entry);if(weerIcoonLaag(id))weerOpzij();viewer.scene.requestRender();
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
  const kiesPunt=(pos:KaartPixel):KaartSelectie|null=>{const picked=viewer.scene.pick(new C.Cartesian2(pos.x,pos.y));const id=picked?.id;return id&&typeof id.label==='string'&&typeof id.laag==='string'&&typeof id.sleutel==='string'?id as KaartSelectie:null;};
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
    if(scherm&&weerIcoonLaag(punt.laag))scherm.x+=(marker as C.Billboard).pixelOffset.x;
    if(!scherm||!Number.isFinite(scherm.x)||!Number.isFinite(scherm.y))return null;
    const c=viewer.scene.canvas,r=c.getBoundingClientRect();
    if(!(c.clientWidth>0&&c.clientHeight>0))return null;
    if(scherm.x<0||scherm.y<0||scherm.x>c.clientWidth||scherm.y>c.clientHeight)return null;
    return {x:r.left+scherm.x*r.width/c.clientWidth,y:r.top+scherm.y*r.height/c.clientHeight};
  };
  const interactie=(aan:boolean)=>{if(!stuk){if(!aan){wheelFrames.reset();wisStraatOpenen();}viewer.scene.screenSpaceCameraController.enableInputs=aan;kaartActief=aan;bronBediening.zetActief(aan&&kaartZichtbaar);updatePalet();straatProjectie();viewer.scene.requestRender();}};
  const zicht=(aan:boolean)=>{if(!stuk){if(!aan){wheelFrames.reset();wisStraatOpenen();}kaartZichtbaar=aan;updateGekozenPalet();updateWereldRust();bronBediening.zetActief(kaartActief&&aan);viewer.useDefaultRenderLoop=aan;if(aan){actualiseerWebResolutie();viewer.resize();viewer.scene.requestRender();}}};
  let laatsteKader='';
  const kader=(k:KaartKader)=>{if(stuk)return;const f=viewer.camera.frustum;
    const dpiGewijzigd=actualiseerWebResolutie();
    const key=JSON.stringify([k.x,k.y,k.width,k.height,k.viewportWidth,k.viewportHeight]);if(key===laatsteKader){if(dpiGewijzigd)viewer.resize();return;}
    const n=kaartFrustum(k,basisFov,1);if(!n)return;laatsteKader=key;
    viewer.resize();actueleFov=n.fov;
    if(f instanceof C.PerspectiveFrustum){f.fov=n.fov;f.xOffset=n.xOffset;f.yOffset=n.yOffset;}
    straatProjectie();viewer.scene.requestRender();
  };
  const resize=()=>{if(!stuk){actualiseerWebResolutie();viewer.resize();viewer.scene.requestRender();}};
  const destroy=()=>{wisStraatOpenen();wheelFrames.stop();if(wereldHost){delete wereldHost.dataset.paletKeuze;delete wereldHost.dataset.paletGereed;delete wereldHost.dataset.paletFout;}wisPaletLaag();tegelWerkrij.stop();ruweTegels.clear();luts.clear();bronBediening.stop();stopStraatProjectie();stopWereldRust();stopWeerOpzij();if(wereldHost){delete wereldHost.dataset.wereldRust;wereldHost.style.removeProperty('--kaart-wereldruimte');}themaKijker.disconnect();vervoerThema.disconnect();straatPalet.stop();dagNacht.herstel();verwijderWerkroute();for(const entry of actieveLagen.values()){if(entry.frame!==undefined)cancelAnimationFrame(entry.frame);if(entry.orbitTimer!==undefined)clearInterval(entry.orbitTimer);}stuk=true;generatie++;if(!viewer.isDestroyed())viewer.destroy();bronViewport.remove();};
  const annuleerVlucht=()=>{if(!stuk)viewer.camera.cancelFlight();};
  const webcamViewport=()=>{if(stuk)return null;const r=viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid);if(!r)return null;const northLat=C.Math.toDegrees(r.north),eastLon=C.Math.toDegrees(r.east),southLat=C.Math.toDegrees(r.south),westLon=C.Math.toDegrees(r.west);const lat=northLat-southLat,lon=eastLon-westLon;if(lat<=0||lon<=0)return null;return {northLat,eastLon,southLat,westLon,zoom:Math.min(18,Math.floor(Math.min(Math.log2(360/lat),Math.log2(720/lon))))};};
  const volgWebcamViewport=(ontvang:()=>void)=>stuk?()=>{}:viewer.camera.moveEnd.addEventListener(ontvang);
  const zoom=(richting:'in'|'uit',bevestig?:(ok:boolean)=>void)=>{if(stuk){bevestig?.(false);return;}annuleerVlucht();const h=viewer.camera.positionCartographic.height;if(richting==='in')viewer.camera.zoomIn(Math.max(0,Math.min(h*.42,h-(1500))));else viewer.camera.zoomOut(Math.max(0,Math.min(h*.72,23000000-h)));viewer.scene.requestRender();bevestig?.(true);};
  const cameraStand=():KaartCameraStand=>{const c=viewer.camera,p=c.positionCartographic;return {lat:C.Math.toDegrees(p.latitude),lon:C.Math.toDegrees(p.longitude),hoogte:p.height,richting:C.Math.toDegrees(c.heading),helling:90+C.Math.toDegrees(c.pitch)};};
  const stelCamera=(stand:KaartCameraStand)=>{if(!geldigPunt(stand)||!Number.isFinite(stand.hoogte)||stuk)return;annuleerVlucht();viewer.camera.setView({destination:C.Cartesian3.fromDegrees(stand.lon,stand.lat,Math.max(1500,Math.min(75000000,stand.hoogte))),orientation:{heading:C.Math.toRadians(stand.richting??0),pitch:C.Math.toRadians(Math.max(-90,Math.min(-30,(stand.helling??0)-90))),roll:0}});straatProjectie();viewer.scene.requestRender();};
  const renderFout=(ontvang:(err:unknown)=>void)=>viewer.scene.renderError.addEventListener((_scene,err)=>ontvang(err));
  vlieg(STARTWERELD,0);
  return {laag,vlieg,annuleerVlucht,zoom,cameraStand,webcamViewport,volgWebcamViewport,stelCamera,renderFout,verzachtStraatOpenen,interactie,zicht,resize,kader,destroy,viewer,palet,toonLaag,verwijderLaag,kiesPunt,ankerPunt,toonWerkroute,verwijderWerkroute,toonWerkrouteFiles,wisWerkrouteFiles};
}
