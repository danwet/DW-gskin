import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {DOMParser as XmlParser} from '@xmldom/xmldom';
const bundle=async entry=>{
 const out=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
 return await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
};
const {matchWerkrouteFiles}=await bundle('lib/gev/werkroute-files.ts');
const {parseTraffic}=await bundle('lib/gev/focus-layer-data.ts');
const now=Date.now();
const route=[[4.500,52.1],[4.503,52.1],[4.506,52.1],[4.509,52.1],[4.512,52.1]];
const file=(lijn,ernst='oranje',extra={})=>({id:'fixture',lat:52.1,lon:4.5,label:'File',fileGemeld:true,fileErnst:ernst,fileRouteLijn:lijn.flat(),...extra});
const match=(...punten)=>matchWerkrouteFiles(route,{tijd:now,punten}).segmenten;
const bijna=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} != ${b}`);
let m=match(file([[4.502,52.1],[4.508,52.1]],'rood'));
assert.equal(m.length,1);assert.equal(m[0].ernst,'rood');bijna(m[0].lijn[0][0],4.502);bijna(m[0].lijn.at(-1)[0],4.508);
// Orange only if lighter/unknown; severe takes priority on the overlapping
// confirmed segment only, neither color covers the rest of the blue route.
m=match(file([[4.502,52.1],[4.510,52.1]],'oranje'),file([[4.505,52.1],[4.508,52.1]],'rood'));
assert.deepEqual(m.map(x=>x.ernst),['oranje','rood','oranje']);
for(const [i,[start,end]] of [[4.502,4.505],[4.505,4.508],[4.508,4.510]].entries()){bijna(m[i].lijn[0][0],start);bijna(m[i].lijn.at(-1)[0],end);}
assert.equal(match(file([[4.508,52.1],[4.502,52.1]],'rood')).length,0,'opposite direction');
assert.equal(match(file([[4.506,52.097],[4.506,52.103]],'rood')).length,0,'crossing');
assert.equal(match(file([[4.502,52.09995],[4.510,52.10005]],'rood')).length,0,'shallow crossing straddles route');
assert.equal(match(file([[4.502,52.10015],[4.508,52.10015]],'rood')).length,0,'parallel separate road');
assert.equal(match(file([[4.502,52.10004],[4.508,52.10004]],'rood')).length,0,'close parallel, >3m');
assert.equal(match(file([[4.513,52.1],[4.520,52.1]],'rood')).length,0,'beyond route');
assert.equal(match(file([[4.502,52.1],[4.508,52.1]],'rood',{fileGemeld:false})).length,0,'probable only');
assert.equal(match(file([[4.502,52.1],[4.502,52.1]],'rood')).length,0,'point only');
assert.equal(match(file([[4.505,52.1],[4.5054,52.1]],'rood')).length,0,'short uncertain overlap');
assert.equal(match(file([[4.502,52.1],[4.508,52.1]],'rood',{fileRouteLijn:undefined})).length,0,'no verified directional geometry');
assert.equal(match(file([[4.502,52.1],[4.508,52.1]],'rood',{fileRouteLijn:[4.502,52.1,4.505,90,4.508,52.1]})).length,0,'do not link invalid vertices');
// Use the real parser on a synthetic, current NDW-shaped publication.
globalThis.DOMParser=class{parseFromString(...args){const doc=new XmlParser().parseFromString(...args);doc.querySelector=selector=>selector==='parsererror'?doc.getElementsByTagName('parsererror')[0]??null:null;return doc;}};
const xml=(options={})=>`<root xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><publicationTime>${new Date(now).toISOString()}</publicationTime>
<situationRecord id="fixture" xsi:type="sit:AbnormalTraffic">
<situationRecordVersionTime>${new Date(options.version??now-10000).toISOString()}</situationRecordVersionTime>
<overallStartTime>${new Date(now-300000).toISOString()}</overallStartTime>
<overallEndTime>${new Date(now+300000).toISOString()}</overallEndTime>
<probabilityOfOccurrence>${options.probability??'certain'}</probabilityOfOccurrence>
<abnormalTrafficType>${options.type??'slowTraffic'}</abnormalTrafficType><queueLength>300</queueLength>
<delayTimeValue>${options.delay??120}</delayTimeValue><severity>${options.severity??'medium'}</severity>
<carriageway><carriageway>mainCarriageway</carriageway></carriageway>
<gmlLineString srsName="${options.srs??'WGS 84'}"><posList>52.1 4.502 52.1 4.508</posList></gmlLineString>
<alertCDirectionCoded>positive</alertCDirectionCoded><alertCAffectedDirection>${options.direction??'aligned'}</alertCAffectedDirection>
</situationRecord></root>`;
const parsed=o=>parseTraffic(xml(o),now).punten[0];
assert.equal(parsed().fileErnst,'oranje');
assert.equal(parsed({type:'stationaryTraffic'}).fileErnst,'rood');
assert.equal(parsed({type:'queuingTraffic',delay:600}).fileErnst,'rood');
assert.equal(parsed({severity:'highest'}).fileErnst,'rood');
assert.equal(parsed({type:'queuingTraffic',delay:0,severity:'unknown'}).fileErnst,'oranje');
assert.equal(parsed({probability:'probable'}).fileGemeld,undefined);
assert.equal(parsed({version:now-31*60000}).fileGemeld,undefined);
assert.equal(parsed({direction:'opposite'}).fileRouteLijn,undefined);
assert.equal(parsed({srs:'EPSG:28992'}).fileRouteLijn,undefined);
assert.deepEqual(parsed().fileRouteLijn,[4.502,52.1,4.508,52.1]);
assert.deepEqual(parsed().fileKaartLijn,[4.502,52.1,4.508,52.1]);
assert.deepEqual(parsed({direction:'opposite'}).fileKaartLijn,[4.502,52.1,4.508,52.1]);
assert.equal(parsed({srs:'EPSG:28992'}).fileKaartLijn,undefined);
assert.equal(parsed({probability:'probable'}).fileKaartLijn,undefined);
assert.equal(parsed({version:now-31*60000}).fileKaartLijn,undefined);
assert.equal(match(parsed())[0].ernst,'oranje');
assert.equal(match(parsed({type:'stationaryTraffic'}))[0].ernst,'rood');
assert.equal(matchWerkrouteFiles(route,{tijd:now-601000,punten:[parsed()]}).segmenten.length,0,'stale public snapshot');
console.log('Werkroute NDW: clipping, kleurprioriteit, kruisende/parallelle/tegenrichting, onzekere/ongeldige bron, daadwerkelijke parser-fixtures geslaagd');
