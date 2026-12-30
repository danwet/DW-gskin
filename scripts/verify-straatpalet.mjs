import assert from 'node:assert/strict';
import {maakStraatPalet,STRAATPALET_LICHT,STRAATPALET_DONKER} from '../lib/gev/straatpalet.ts';
import {readFileSync} from 'node:fs';
const defaultGrade={brightness:1,contrast:1,hue:0,saturation:1,gamma:1};
const base={...defaultGrade},radar={...defaultGrade,brightness:1.25,alpha:.32},sat={...defaultGrade,brightness:.98};
let renders=0;
const c=maakStraatPalet(()=>renders++);
c.bind(base,'kaart');assert.deepEqual(base,defaultGrade);assert.equal(renders,0);
c.modus(true,false);assert.deepEqual(base,STRAATPALET_LICHT);assert.equal(renders,1);
c.modus(true,false);assert.equal(renders,1,'Geen extra render bij gelijkblijvende toestand');
c.modus(true,true);assert.deepEqual(base,STRAATPALET_DONKER);assert.equal(renders,2);
assert.deepEqual(radar,{...defaultGrade,brightness:1.25,alpha:.32},'Losse live radarlaag niet gewijzigd');
c.modus(false,true);assert.deepEqual(base,defaultGrade);assert.equal(renders,3);
c.modus(true,true);const next={...defaultGrade};c.bind(next,'satelliet');assert.deepEqual(next,defaultGrade);c.modus(true,false);assert.deepEqual(next,defaultGrade);
c.bind(sat,'satelliet');c.modus(true,true);c.modus(false,true);assert.deepEqual(sat,{...defaultGrade,brightness:.98},'Satellietbron, inclusief eigen broninstellingen, blijft ongewijzigd');
const altered={...defaultGrade,gamma:1.08};c.bind(altered,'kaart');c.modus(true,false);assert.deepEqual(altered,STRAATPALET_LICHT);c.stop();assert.deepEqual(altered,{...defaultGrade,gamma:1.08},'Exacte originele bronwaarden hersteld');
const v=readFileSync('lib/gev/focus-viewer.ts','utf8');
assert.match(v,/basisImagery=viewer\.imageryLayers\.addImageryProvider\(bron,0\);straatPalet\.bind\(basisImagery,werkelijk\)/);
assert.match(v,/kaartActief=aan;updatePalet\(\)/);
assert.match(v,/themaKijker\.observe\(document\.documentElement,\{attributes:true,attributeFilter:\['class'\]\}\)/);
assert.match(v,/themaKijker\.disconnect\(\);straatPalet\.stop\(\)/);
// Mirror the verified Cesium GLSL brightness/contrast path for neutral
// colours: the negative contrast dark grade must actually make labels light.
const luminance=(value,g)=>.5+(Math.pow(value,1/g.gamma)*g.brightness-.5)*g.contrast;
assert(luminance(.94,STRAATPALET_DONKER)<.25);
assert(luminance(.08,STRAATPALET_DONKER)>.75);
assert(luminance(.94,STRAATPALET_LICHT)>.80&&luminance(.08,STRAATPALET_LICHT)<.20);
console.log('Straatpalet: alleen basiskaart, actief light/dark, donkere labels worden licht, exacte rust/sat-herstelwaarden, themawisseling en overlayisolatie geslaagd.');
