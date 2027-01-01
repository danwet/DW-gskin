import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {KAART_ZOOM_STANDAARD,KAART_ZOOM_GRENZEN,KAART_ZOOM_SLIDER_MAX,positieVoorKaartZoom,kaartZoomVoorPositie,leesKaartZoom,bewaarKaartZoom,normaleKaartHoogte,isNormaleOmgeving} from '../lib/gev/kaart-zoom.ts';
const owner='fixture@example.invalid',other='other@example.invalid';let disk=new Map();globalThis.localStorage={getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v)};
assert.deepEqual(leesKaartZoom(owner),KAART_ZOOM_STANDAARD);assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'kaart',false),120000);assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'kaart',true),7000);assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'satelliet',true),36000);
bewaarKaartZoom(owner,{rust:185,straat:7});bewaarKaartZoom(owner,{...leesKaartZoom(owner),straat:12.5});const persisted=JSON.stringify([...disk]);disk=new Map(JSON.parse(persisted));globalThis.localStorage={getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v)};assert.deepEqual(leesKaartZoom(owner.toUpperCase()),{rust:185,straat:12.5});assert.deepEqual(leesKaartZoom(other),KAART_ZOOM_STANDAARD);
assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'kaart',false),185000);assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'kaart',true),12500);assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'satelliet',true),36000);
const p={lat:51,lon:5},s={...p,hoogte:36000};assert(isNormaleOmgeving(s,p,36000,'Mijn omgeving',true,false));assert(!isNormaleOmgeving(s,p,36000,'Nieuws',true,false));assert(!isNormaleOmgeving(s,p,36000,'Mijn omgeving',true,true));assert(!isNormaleOmgeving({...s,hoogte:14000},p,36000,'Mijn omgeving',true,false));assert(!isNormaleOmgeving({...s,lat:52},p,36000,'Mijn omgeving',true,false));
assert.deepEqual(KAART_ZOOM_GRENZEN.rust,{min:1.5,max:300,step:.5});assert.deepEqual(KAART_ZOOM_GRENZEN.straat,{min:1.5,max:60,step:.1});bewaarKaartZoom(owner,{...leesKaartZoom(owner),rust:7});assert.equal(normaleKaartHoogte(leesKaartZoom(owner),'kaart',false),7000);assert.equal(leesKaartZoom(owner).straat,12.5);bewaarKaartZoom(owner,{...leesKaartZoom(owner),rust:8});assert.equal(leesKaartZoom(owner).rust,8);bewaarKaartZoom(other,{rust:NaN,straat:999});assert.deepEqual(leesKaartZoom(other),KAART_ZOOM_STANDAARD);
const source=readFileSync('components/FocusKaartDesktop.tsx','utf8');assert.match(source,/normaleKaartHoogte\(zoomVoorkeur.current,voorkeur.current.basis,false\)/);assert.match(source,/versie===flightVersie.current&&isNormaleOmgeving/);assert.match(source,/hoogte:actieveHoogte\(\)/);assert.match(source,/const ok=await vliegBevestigd\(p,d.signal\)/);assert.match(source,/KAART_ZOOM_EVENT,wijzig/);assert.match(source,/v.vlieg\(doel,0,\(\)=>\{geefRustVrij\(\);/);
console.log('Kaartzoom: onafhankelijke owner-presets opgeslagen/herladen, defaults, geen route/nieuws/handmatige zoom override.');

for(const veld of ['rust','straat']){const b=KAART_ZOOM_GRENZEN[veld];assert.equal(kaartZoomVoorPositie(veld,0),b.max);assert.equal(kaartZoomVoorPositie(veld,KAART_ZOOM_SLIDER_MAX),b.min);assert.equal(positieVoorKaartZoom(veld,b.max),0);assert.equal(positieVoorKaartZoom(veld,b.min),KAART_ZOOM_SLIDER_MAX);const mid=kaartZoomVoorPositie(veld,500);assert(Math.abs(Math.log(b.max/mid)-Math.log(mid/b.min))<.08);}

assert.match(source,/const mijnOmgeving=\(\)=>\{if\(native\)\{nativeOmgevingLezen.current\?\.\(\);return;\}void vraagWebLocatie\(true\);\}/);assert.match(source,/hoogte:handmatig\?\(rustCamera.current\?\.hoogte\?\?doel.hoogte\):actieveHoogte\(\)/);assert.match(source,/hoogte:klik\?\(rustCamera.current\?\.hoogte\?\?doel.hoogte\):actieveHoogte\(\)/);assert.match(source,/const open=\(\)=>\{[\s\S]*?vlieg\(\{\.\.\.doel,hoogte:actieveHoogte\(\)\}\)/);console.log('Mijn omgeving: saved rest height without changing active street mode, separate normal opening height, browser fallback explicit click.');

const {bewaarRustCamera,opgeslagenRustCamera,rustCameraDoel,leesRustCamera}=await import('../lib/gev/kaart-rust-freeze.ts');
assert.equal(opgeslagenRustCamera(owner),null);const camera={lat:48.2,lon:9.1,hoogte:333,richting:27,helling:43,vectorZoom:16.5};assert.deepEqual(bewaarRustCamera(owner,camera),camera);assert.deepEqual(opgeslagenRustCamera(owner.toUpperCase()),camera);assert.equal(opgeslagenRustCamera(other),null);assert.equal(bewaarRustCamera(owner,{...camera,vectorZoom:19}),null);assert.deepEqual(opgeslagenRustCamera(owner),camera);assert.equal(leesRustCamera({...camera,lat:Infinity}),null);assert.equal(leesRustCamera({...camera,helling:-1}),null);assert.equal(leesRustCamera({...camera,richting:361}),null);assert.deepEqual(rustCameraDoel(opgeslagenRustCamera(owner)),{lat:48.2,lon:9.1,hoogte:333,label:'Kaart',rustCamera:{richting:27,helling:43,vectorZoom:16.5}});assert.equal(bewaarRustCamera('',camera),null);disk.set('focus:kaart-rust-freeze:v1:'+other,'invalid');assert.equal(opgeslagenRustCamera(other),null);console.log('Freeze validated exact owner snapshot, malformed storage ignored, bad capture cannot overwrite.');

const thuis={lat:52.63,lon:4.75},werk={lat:52.38,lon:4.9};
const compositie={...camera,lat:52.64,lon:4.73};
const meereizend=bewaarRustCamera(owner,compositie,thuis);
assert.deepEqual(opgeslagenRustCamera(owner),{...compositie,gpsAnker:thuis});
assert.equal(rustCameraDoel(meereizend,thuis).lat,compositie.lat);
assert.equal(rustCameraDoel(meereizend,{lat:52.6301,lon:4.7501}).lon,compositie.lon);
const werkDoel=rustCameraDoel(meereizend,werk);
const y=lat=>Math.asinh(Math.tan(lat*Math.PI/180));
assert(Math.abs(werkDoel.lon-4.88)<1e-10);
assert(Math.abs((y(werkDoel.lat)-y(werk.lat))-(y(compositie.lat)-y(thuis.lat)))<1e-10);
assert.deepEqual(werkDoel.rustCamera,rustCameraDoel(compositie).rustCamera);
assert.equal(werkDoel.hoogte,compositie.hoogte);
assert.equal(rustCameraDoel(meereizend).lat,compositie.lat);
assert.equal(rustCameraDoel(compositie,werk).lat,compositie.lat);
console.log('GPS-relative Freeze: exact home composition, same projected offset at work, legacy and unavailable GPS fallback.');
