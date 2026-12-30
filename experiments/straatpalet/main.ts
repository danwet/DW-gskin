import * as C from '@cesium/engine';
import {maakStraatPalet} from '../../lib/gev/straatpalet';
(globalThis as any).CESIUM_BASE_URL='/cesium/';
const map=document.querySelector<HTMLElement>('#map')!,credit=document.querySelector<HTMLElement>('#credit')!;
const viewer=new C.CesiumWidget(map,{baseLayer:false,creditContainer:credit,scene3DOnly:true,requestRenderMode:true,maximumRenderTimeChange:Infinity,showRenderLoopErrors:false,msaaSamples:1,contextOptions:{webgl:{preserveDrawingBuffer:true,antialias:false}}});
viewer.scene.globe.enableLighting=false;
viewer.scene.globe.showGroundAtmosphere=false;
const img=document.createElement('canvas');img.width=img.height=1024;
const c=img.getContext('2d')!;
c.fillStyle='#f2efe9';c.fillRect(0,0,1024,1024);
// Fictional OSM-like raster: no data or external map service.
c.fillStyle='#c8e3b4';c.fillRect(85,170,325,305);c.fillRect(680,600,270,240);
c.fillStyle='#aad3df';c.beginPath();c.moveTo(0,625);c.bezierCurveTo(300,380,460,760,1024,480);c.lineTo(1024,565);c.bezierCurveTo(480,845,300,465,0,710);c.closePath();c.fill();
c.strokeStyle='#fff';c.lineWidth=7;for(let i=0;i<14;i++){c.beginPath();c.moveTo(30+i*76,-20);c.lineTo(100+i*76,1100);c.stroke();c.beginPath();c.moveTo(-20,25+i*76);c.lineTo(1100,60+i*76);c.stroke()}
c.strokeStyle='#f5c46e';c.lineWidth=13;c.beginPath();c.moveTo(0,255);c.lineTo(1024,355);c.stroke();c.strokeStyle='#ffffe8';c.lineWidth=5;c.stroke();
c.fillStyle='#353535';c.font='bold 33px sans-serif';c.fillText('Voorbeeldpark',132,300);c.fillText('Centrum',530,430);c.fillText('Rivier',440,680);
const rectangle=C.Rectangle.fromDegrees(4,51,6,53);
const provider=await C.SingleTileImageryProvider.fromUrl(img.toDataURL(),{rectangle});
const imagery=viewer.imageryLayers.addImageryProvider(provider,0);
const route=new C.PolylineCollection();
viewer.scene.primitives.add(route);
const colors=['#49b9ff','#ff9b36','#ff4545'];
for(let i=0;i<3;i++){route.add({positions:C.Cartesian3.fromDegreesArray([4.3+i*.4,52.8,4.7+i*.4,52.2]),width:9,material:C.Material.fromType('Color',{color:C.Color.fromCssColorString(colors[i])})});}
viewer.camera.setView({destination:C.Rectangle.fromDegrees(4.0,51.25,6.0,52.75)});
const palette=maakStraatPalet(()=>viewer.scene.requestRender());
palette.bind(imagery,'kaart');
const probe=globalThis as any;
probe.setProbe=(active:boolean,dark:boolean)=>{palette.modus(active,dark);viewer.scene.requestRender()};
probe.setProbeGrade=(g:any)=>{Object.assign(imagery,g);viewer.scene.requestRender()};
probe.probeState=()=>({brightness:imagery.brightness,contrast:imagery.contrast,hue:imagery.hue,saturation:imagery.saturation,gamma:imagery.gamma,route:route.length,loaded:viewer.scene.globe.tilesLoaded});
probe.probeReady=true;viewer.scene.requestRender();
