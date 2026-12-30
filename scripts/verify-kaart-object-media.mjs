import {build} from 'esbuild';
import assert from 'node:assert/strict';
const bundle=async entry=>{const out=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));};
const m=await bundle('lib/gev/kaart-object-media.ts'),f=await bundle('lib/gev/focus-layer-data.ts'),w=await bundle('lib/gev/kaart-webcam-preview.ts');
assert.equal(m.publiekeVliegtuigRegistratie('abc123','PH-BKA',0),'PH-BKA');
for(const flags of [1,4,8,13,'4',-1])assert.equal(m.publiekeVliegtuigRegistratie('abc123','PH-BKA',flags),undefined);
assert.equal(m.publiekeVliegtuigRegistratie('~abc123','PH-BKA',0),undefined);
const d=f.parseFlights({now:Date.now(),ac:[{hex:'abc123',r:'PH-BKA',dbFlags:0,lat:52,lon:4,seen:1,flight:'KLM123',alt_baro:2000},{hex:'abc124',r:'PH-BKB',dbFlags:4,lat:52,lon:4,seen:1,flight:'KLM321',alt_baro:2000},{hex:'abc125',r:'TEST',dbFlags:1,lat:52,lon:4,seen:1,flight:'TEST123',alt_baro:2000,gs:500,track:90}]});
assert.equal(d.punten[0].registratie,'PH-BKA');assert.equal(d.punten[1].registratie,undefined);assert.equal(d.punten[2].label,'Militair vliegtuig');assert.equal(d.punten[2].registratie,undefined);assert.equal(d.punten[2].snelheidKmh,undefined);assert.equal(d.punten[2].detail,undefined);
assert.equal(m.kaartMediaSleutel({laag:'vliegtuigen',sleutel:'abc123',label:'KLM123',callsign:'KLM123'}),null);
assert.equal(m.kaartMediaSleutel({laag:'vliegtuigen',sleutel:'abc123',label:'KLM123',registratie:'PH-BKA'}),'vliegtuig:PH-BKA');
assert.equal(m.kaartMediaSleutel({laag:'scheepvaart',sleutel:'PH-BKA',label:'Onbekend schip'}),null);
const fixture={query:{pages:[{ns:6,title:'File:KLM Boeing 787 PH-BKA.jpg',imageinfo:[{
 mime:'image/jpeg',thumburl:'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c5/KLM_PH-BKA.jpg/330px-KLM_PH-BKA.jpg?utm_source=commons.wikimedia.org',
 descriptionurl:'https://commons.wikimedia.org/wiki/File:KLM_PH-BKA.jpg',
 extmetadata:{Artist:{value:'<a href="https://commons.wikimedia.org/wiki/User:Photographer">Fixture Photographer</a>'},LicenseShortName:{value:'CC BY-SA 4.0'},LicenseUrl:{value:'https://creativecommons.org/licenses/by-sa/4.0/'}}
}]}]}};
const p=m.parseerVliegtuigMedia(fixture,'PH-BKA');assert.equal(p.maker,'Fixture Photographer');assert.equal(p.licentie,'CC BY-SA 4.0');assert.ok(!p.foto.includes('?'));
assert.equal(m.parseerVliegtuigMedia(fixture,'PH-BKB'),null);
for(const [field,value] of [['thumburl','https://tracker.example/wikipedia/commons/thumb/PH-BKA.jpg'],['descriptionurl','https://commons.wikimedia.org/wiki/File:PH-BKB.jpg'],['mime','image/svg+xml']]){const x=structuredClone(fixture);x.query.pages[0].imageinfo[0][field]=value;assert.equal(m.parseerVliegtuigMedia(x,'PH-BKA'),null);}
const bad=structuredClone(fixture);delete bad.query.pages[0].imageinfo[0].extmetadata.Artist;assert.equal(m.parseerVliegtuigMedia(bad,'PH-BKA'),null);
let calls=0;
const fetcher=async(u,opts)=>{calls++;assert.ok(u.includes('gcmtitle=Category%3APH-BKA+%28aircraft%29'));assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');return Response.json(fixture)};
const c=new AbortController();assert.equal((await m.haalKaartObjectMedia('vliegtuig:PH-BKA',c.signal,fetcher)).maker,'Fixture Photographer');assert.equal(calls,1);
assert.ok((await m.haalKaartObjectMedia('iss:25544',c.signal,fetcher)).foto.startsWith('https://images-assets.nasa.gov/'));assert.equal(calls,1);
c.abort();assert.equal(await m.haalKaartObjectMedia('vliegtuig:PH-BKA',c.signal,fetcher),null);assert.equal(calls,1);
const newSignal=new AbortController().signal;
await m.haalKaartObjectMedia('vliegtuig:PH-BKA',newSignal,async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'120'}})});
assert.equal(await m.haalKaartObjectMedia('vliegtuig:PH-BKA',newSignal,fetcher),null);assert.equal(calls,2);
const preview={id:'123',label:'Haven',previewUrl:'https://images-webcams.windy.com/00/123/current/preview/123.jpg?token=fixture',detailUrl:'https://www.windy.com/webcams/123',width:320,height:180,lastUpdatedOn:'2026-01-01T10:00:00Z',expiresAt:Date.now()+60_000};assert.equal(w.parseWebcamPreview(preview,'123').width,320);assert.equal(w.parseWebcamPreview(preview,'456'),null);assert.equal(w.parseWebcamPreview({...preview,expiresAt:1},'123'),null);assert.equal(w.parseWebcamPreview({...preview,previewUrl:'https://evil.invalid/123/preview/123.jpg'},'123'),null);
const player='https://webcams.windy.com/webcams/public//player?webcamId=123&playerType=day';
const noImage={...preview,previewUrl:null,width:null,height:null,liveUrl:null,dayUrl:player};
assert.equal(w.parseWebcamPreview(noImage,'123').dayUrl,player);assert.equal(w.parseWebcamPreview(noImage,'123').liveUrl,null);
assert.equal(w.parseWebcamPreview({...noImage,dayUrl:player.replace('123','456')},'123'),null);
assert.equal(w.parseWebcamPreview({...noImage,dayUrl:player+'&extra=bad'},'123'),null);
assert.equal(w.parseWebcamPreview({...noImage,dayUrl:player.replace('webcams.windy.com','evil.invalid')},'123'),null);
assert.equal(w.parseWebcamPreview({...noImage,detailUrl:null,dayUrl:null},'123'),null);
assert.equal(w.parseWebcamPreview({...noImage,dayUrl:null,liveUrl:player.replace('playerType=day','playerType=live')},'123').liveUrl,player.replace('playerType=day','playerType=live'));
console.log('Public map media: exact registration, private flags, license/credit/host/format, archive label, lazy backend, abort and rate-limit fixtures passed');
