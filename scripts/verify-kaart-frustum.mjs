import assert from 'node:assert/strict';
import {kaartFrustum,kaartCanvasKader} from '../lib/gev/kaart-frustum.ts';
import PerspectiveFrustum from '../node_modules/@cesium/engine/Source/Core/PerspectiveFrustum.js';
import {readFileSync} from 'node:fs';
for(const k of [{x:49,y:178,width:1153,height:1140,viewportWidth:1516,viewportHeight:1380},{x:49,y:178,width:1600,height:800,viewportWidth:1900,viewportHeight:1050},{x:49,y:175,width:700,height:900,viewportWidth:1024,viewportHeight:1110}]){
  const base=Math.PI/3,near=7; const f=kaartFrustum(k,base,near),c=kaartCanvasKader(k);assert(f&&c);
  const tan=Math.tan(f.fov/2),max=Math.max(c.width,c.height),unitsPerPixel=2*near*tan/max;
  const old=2*near*Math.tan(base/2)/Math.max(k.width,k.height);
  assert(Math.abs(unitsPerPixel-old)<1e-10);
  assert.equal(f.xOffset,0);assert.equal(f.yOffset,0);
  assert(Math.abs(c.x+c.width/2-(k.x+k.width/2))<1e-8);
  assert(Math.abs(c.y+c.height/2-(k.y+k.height/2))<1e-8);
  assert(c.x<=0&&c.y<=0&&c.x+c.width>=k.viewportWidth&&c.y+c.height>=k.viewportHeight);
  const frustum=new PerspectiveFrustum({fov:f.fov,near,far:1e7,aspectRatio:c.width/c.height,xOffset:0,yOffset:0});
  const worked=frustum.clone();assert.equal(worked.xOffset,0);assert.equal(worked.yOffset,0);
  assert.deepEqual(frustum.projectionMatrix,worked.projectionMatrix);
}
assert.equal(kaartFrustum({x:0,y:0,width:0,height:0,viewportWidth:100,viewportHeight:100},1,1),null);
const css=readFileSync('app/globals.css','utf8'),tsx=readFileSync('components/FocusKaartDesktop.tsx','utf8');
assert.match(css,/\.focus-kaart-rand\.rechts\{[^}]+25px[^}]+45px/);
assert.match(css,/\.focus-kaart-credits\.focus-kaart-credits-vast\{position:fixed;z-index:33/);
assert(!css.includes('.gskin2-columns[data-links-peek="true"] .focus-kaart-credits'));
assert.equal((tsx.match(/maakKaartRenderer\(canvas\.current,credit\.current,platform\)/g)||[]).length,1);
const oldFrustum=new PerspectiveFrustum({fov:Math.PI/3,near:1,far:1e7,aspectRatio:1.2,xOffset:.15,yOffset:.1});
assert.notEqual(oldFrustum.clone().xOffset,oldFrustum.xOffset,'De oude verschoven frustum verliest de x-offset bij Cesium-clone');
console.log('Symmetrisch cameravlak, volledige viewport zonder culling-uitsnede. Doorlopende kaart: één viewer, gelijke projectieschaal en kaartcentrum, vaste credits, exacte rechterfade.');
