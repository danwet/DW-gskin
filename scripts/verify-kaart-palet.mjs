import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
registerHooks({resolve(s,c,next){if((c.parentURL??'').includes('/lib/gev/kaart-palet')&&s.startsWith('./')&&!s.endsWith('.ts'))return next(s+'.ts',c);return next(s,c);}});
const {KAART_PALETTEN,KAART_PALET_EVENT,leesKaartPalet,bewaarKaartPalet,zoekKaartPalet}=await import('../lib/gev/kaart-palet.ts');
const {maakPaletRasterLut,maakPaletRasterLutAsync,kleurTegel}=await import('../lib/gev/kaart-palet-raster.ts');
const {KaartRuweTegels,maakTegelWerkrij}=await import('../lib/gev/kaart-palet-imagery.ts');
const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};globalThis.window=new EventTarget();let laatst;window.addEventListener(KAART_PALET_EVENT,e=>laatst=e.detail);
assert.deepEqual(KAART_PALETTEN.map(p=>p.id),['01','02','03','04','05','06','08']);assert.equal(zoekKaartPalet('08').naam,'Monochroom');assert.equal(leesKaartPalet('fixture'),null);bewaarKaartPalet('fixture','06');assert.equal(leesKaartPalet('fixture'),'06');assert.equal(leesKaartPalet('other'),null);assert.deepEqual(laatst,{account:'fixture',id:'06'});bewaarKaartPalet('fixture','07');assert.equal(leesKaartPalet('fixture'),'06');bewaarKaartPalet('fixture',null);assert.equal(leesKaartPalet('fixture'),null);
// Exact OSM Carto swatch fixtures: base/water/park/major/minor/label/building.
const names=['land','water','park','artery','road','place','block'];const hex=['#f2efe9','#aad3df','#c8facc','#fcd6a4','#ffffff','#000000','#d9d0c9'];const rgba=s=>[...s.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)),255];
const y=([r,g,b])=>.2126*r+.7152*g+.0722*b;
const seen=[];let maxLut=0,maxTile=0;
for(const p of KAART_PALETTEN)for(const mode of ['licht','donker']){const now=performance.now(),lut=maakPaletRasterLut(p[mode],mode==='donker');maxLut=Math.max(maxLut,performance.now()-now);const data=new Uint8ClampedArray([...hex.flatMap(rgba),30,50,70,0]);kleurTegel(data,lut);
 assert.deepEqual([...data.slice(0,names.length*4)],names.flatMap(n=>rgba(p[mode][n])),`${p.id} ${mode} canonical anchor colours`);assert.deepEqual([...data.slice(-4)],[30,50,70,0]);
 assert(Math.abs(y(rgba(p[mode].place))-y(rgba(p[mode].land)))>62,`${p.id} ${mode} labels retain meaningful contrast`);
 seen.push(`${p.id}:${mode}:${[...data].join(',')}`);
 const t=new Uint8ClampedArray(256*256*4);for(let i=0;i<t.length;i+=4){const j=((i>>2)%hex.length)*4;t.set(data.subarray(j,j+4),i);}
 const start=performance.now();for(let i=0;i<48;i++){const copy=new Uint8ClampedArray(t);kleurTegel(copy,lut);}maxTile=Math.max(maxTile,(performance.now()-start)/48);
}
const testPalet=KAART_PALETTEN[0];assert.equal(await maakPaletRasterLutAsync(testPalet.licht,false,()=>false),null);const asyncLut=await maakPaletRasterLutAsync(testPalet.licht,false,()=>true);assert.deepEqual(asyncLut.lut,maakPaletRasterLut(testPalet.licht,false).lut);let nog=true;const afgebroken=maakPaletRasterLutAsync(testPalet.donker,true,()=>nog);setTimeout(()=>{nog=false},0);assert.equal(await afgebroken,null,'Rapid preset switch cancels unfinished LUT slices');
assert.equal(new Set(seen.map(s=>s.split(':')[2])).size,14,'Each theme + preset is distinct');
const c=new KaartRuweTegels(56),raw={w:256,h:256,data:new Uint8ClampedArray(256*256*4)};for(let i=0;i<70;i++)c.set('z/'+i,raw);assert.equal(c.size,56);assert.equal(c.get('z/0'),undefined);assert.equal(c.get('z/69'),raw);c.set('invalid',{w:1024,h:1024,data:raw.data});assert.equal(c.get('invalid'),undefined);c.clear();assert.equal(c.size,0);
const queue=maakTegelWerkrij();let count=0;assert.equal(await queue.voer(()=>++count,()=>true,()=>-1),-1);assert.equal(await queue.voer(()=>++count,()=>false,()=>-1),1);queue.stop();assert.equal(await queue.voer(()=>++count,()=>false,()=>-1),-1);
const view=readFileSync('lib/gev/focus-viewer.ts','utf8');const section=view.slice(view.indexOf('const updateGekozenPalet='),view.indexOf('const palet=(id:'));
assert(section.includes("basisKeuze==='kaart'&&kaartActief&&kaartZichtbaar"));assert(section.includes('addImageryProvider(bron,1)'));assert(!/toonWerkroute|toonSatelliet|toonBewegend|radar|Polyline/.test(section));
console.log(`7×light/dark exact Carto anchors, contrast, alpha, account-isolation/RAM LRU, stale work, overlay separation green. Worst LUT ${maxLut.toFixed(1)} ms, pixel mapping ${maxTile.toFixed(2)} ms/tile (48 tiles, no canvas decode).`);
