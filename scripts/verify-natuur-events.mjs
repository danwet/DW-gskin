import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['lib/gev/natuur-events.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {parseNatuurEvents:parse}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const now=Date.parse('2026-12-29T22:24:00Z');
const iso=n=>new Date(now-n*86400000).toISOString();
const g=(days,coordinates=[4.5,52.1],type='Point')=>({date:iso(days),type,coordinates});
const e=(id,category,geometry,extra={})=>({id,title:'Fictieve bron '+id,closed:null,categories:[{id:category}],sources:[{id:'NASA-test',url:'https://example.invalid/event'}],geometry,...extra});
const fixture={events:[
  e('fire1','wildfires',[g(2,[8,40]),g(1,[5,50]),g(3,[7,41])]),
  e('closed','wildfires',[g(1)],{closed:iso(0)}),
  e('stale','wildfires',[g(31)]),
  e('source-missing','wildfires',[g(1)],{sources:[]}),
  e('fire1','wildfires',[g(2,[9,42])]),
  e('polygon','wildfires',[g(1,[[[4,5],[5,6],[4,5]]],'Polygon'),g(2,[1,1])]),
  e('invalid','wildfires',[g(1,[181,52])]),
  e('future','wildfires',[g(-1)]),
  e('future-with-past','wildfires',[g(-1),g(2,[6,53])]),
  e('rx','wildfires',[g(5)],{title:'Prescribed Fire Rx fixture'}),
  e('volcano','volcanoes',[g(29)]),
  e('storm','severeStorms',[g(6)]),
  e('stale-storm','severeStorms',[g(8)]),
  e('wrong','earthquakes',[g(1)]),
]};
const fires=parse(fixture,'natuurbranden',now);
assert.equal(fires.tijd,now);assert.deepEqual(fires.punten.map(x=>x.id),['fire1','future-with-past','rx']);
assert.deepEqual([fires.punten[0].lon,fires.punten[0].lat],[5,50]);
assert.equal(fires.punten[0].gemetenOp,Date.parse(iso(1)));
assert.match(fires.punten[0].detail,/Open volgens de bron.*Laatste bronlocatie.*Geen live meting/);
assert.match(fires.punten[2].detail,/Geplande brand/);
assert.deepEqual(parse(fixture,'vulkanen',now).punten.map(x=>x.id),['volcano']);
assert.deepEqual(parse(fixture,'zware_stormen',now).punten.map(x=>x.id),['storm']);
assert.equal(parse({events:[]},'natuurbranden',now).punten.length,0);
assert.throws(()=>parse({error:'rate limited'},'natuurbranden',now));
const focus=await build({entryPoints:['lib/gev/focus-layer-data.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {LAGEN,haalKaartlaag}=await import('data:text/javascript;base64,'+Buffer.from(focus.outputFiles[0].text).toString('base64'));
const requested=[];
const prior=globalThis.fetch;
globalThis.fetch=async (url)=>{requested.push(url);return new Response(JSON.stringify(fixture));};
for(const id of ['natuurbranden','vulkanen','zware_stormen']){
  const cfg=LAGEN.find(x=>x.id===id);assert.equal(cfg.interval,1800);
  await haalKaartlaag(id,new AbortController().signal);
}
assert.deepEqual(requested,Array(3).fill('/native/kaart-laag?laag=natuurgebeurtenissen'));
globalThis.fetch=prior;
console.log('NASA EONET: bronstatus, geldige punten, categorieën, ouderdom, gedeelde route en geen schijnprecisie geslaagd.');
if(process.argv.includes('--live')){
  let text='';for await (const chunk of process.stdin)text+=chunk;
  const data=JSON.parse(text);
  console.log('Live bron, uitsluitend open recente EONET-punten:',Object.fromEntries(['natuurbranden','vulkanen','zware_stormen'].map(id=>[id,parse(data,id).punten.length])));
}
