import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {lokaleStraatprojectie,lokaleStraatzoom,gelijkeKaartBreedte} from '../lib/gev/kaart-tegelprojectie.ts';
import {kaartFrustum,kaartCanvasKader} from '../lib/gev/kaart-frustum.ts';
const local={actief:true,straat:true,vlucht:false,hoogte:45000,pitch:-Math.PI/2,ortho:false};
assert(lokaleStraatprojectie(local));
for(const wijziging of [{actief:false},{straat:false},{vlucht:true},{hoogte:18e6},{pitch:-45*Math.PI/180}])assert(!lokaleStraatprojectie({...local,...wijziging}));
assert(!lokaleStraatprojectie({...local,hoogte:190000}));
assert(lokaleStraatprojectie({...local,hoogte:190000,ortho:true}));
assert(!lokaleStraatprojectie({...local,hoogte:221000,ortho:true}));
const rust={actief:true,straat:true,hoogte:120000,pitch:-Math.PI/2,lat:52.77,lon:4.66};
const nabij={hoogte:36000,lat:52.77,lon:4.66};
assert(lokaleStraatzoom(rust,nabij));
assert(lokaleStraatzoom({...rust,hoogte:36000},{...nabij,hoogte:120000}));
assert(lokaleStraatzoom(rust,{...nabij,lat:52.773}));
assert(lokaleStraatzoom({...rust,lon:179.999},{...nabij,lon:-179.999}));
for(const bad of [{actief:false},{straat:false},{hoogte:180001},{pitch:-Math.PI/3},{lat:NaN}])assert(!lokaleStraatzoom({...rust,...bad},nabij));
for(const bad of [{hoogte:18000000},{hoogte:120001},{lat:52.8},{lon:4.75},{lat:NaN}])assert(!lokaleStraatzoom(rust,{...nabij,...bad}));
for(const k of [{x:49,y:178,width:1153,height:1140,viewportWidth:1516,viewportHeight:1380},{x:49,y:178,width:1600,height:800,viewportWidth:1900,viewportHeight:1050},{x:49,y:175,width:700,height:900,viewportWidth:1024,viewportHeight:1110}]){
 const c=kaartCanvasKader(k),f=kaartFrustum(k,Math.PI/3,1),aspect=c.width/c.height;
 const width=gelijkeKaartBreedte(45000,f.fov,aspect),zoom=gelijkeKaartBreedte(40000,f.fov,aspect);
 const perspective=2*45000*Math.tan(f.fov/2)/Math.max(c.width,c.height);
 assert(Math.abs(width/c.width-perspective)<1e-8);
 assert(Math.abs(zoom/width-40000/45000)<1e-10);
}
assert.equal(gelijkeKaartBreedte(0,1,1),null);
const source=readFileSync('lib/gev/focus-viewer.ts','utf8');
const zoom=source.match(/screenSpaceCameraController\.zoomFactor=(\d+)\*(\d+(?:\.\d+)?);/);
assert(zoom);assert.equal(Number(zoom[1]),7);assert.equal(Number(zoom[2]),1.4);
assert(Math.abs(Number(zoom[1])*Number(zoom[2])-9.8)<1e-10);
assert(source.includes('screenSpaceCameraController.enableInputs=aan')); // existing active/lock guard
assert(source.includes('switchToOrthographicFrustum')&&source.includes('switchToPerspectiveFrustum'));
assert(source.includes('if(lokaleZoom){kaartVlucht=false;straatProjectie();}else startPerspectiefVlucht()'));
assert(source.includes('maximumHeight:Math.max(positie.height,hoogte)'));
assert(source.includes('else viewer.camera.flyTo({...options,...zoomHoogte,duration'));
assert(source.includes('cancelFlight();startPerspectiefVlucht();routeGeometrie=lijn'));
assert(source.includes('screenSpaceErrorFactor=0'));
assert(source.includes('stopStraatProjectie();'));
console.log('OSM LOD: lokaal en actief, gelijke projectieschaal/zoom, hysterese, vloeiende lokale zoom, perspectief voor globe/satelliet/overige vluchten en cleanup geslaagd');
