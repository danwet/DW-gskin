import assert from 'node:assert/strict';
import {decodeerBrugKaartlaag,maakKaartBrugLees,leesMacKaartLocatie} from '../lib/gev/kaart-web-bridge.ts';
const now=Date.now(),signal=new AbortController().signal;
const valid={layer:'weer',tijd:now,bytes:btoa('voorbeeld')};
assert.equal(new TextDecoder().decode(decodeerBrugKaartlaag(valid,'weer',signal,now)),'voorbeeld');
for(const invalid of [{...valid,layer:'verkeer'},{...valid,tijd:now-600000},{...valid,bytes:'bad!'},{...valid,bytes:btoa('x'.repeat(2_000_001))}]){
 assert.throws(()=>decodeerBrugKaartlaag(invalid,'weer',signal,now));
}
let reads=0;
const read=maakKaartBrugLees(async(layer,s)=>{reads++;s.throwIfAborted();return {...valid,layer}});
const [a,b]=await Promise.all([read('weer',signal),read('weer',signal)]);
assert.equal(a,b);assert.equal(reads,1);
await read('weer',new AbortController().signal);assert.equal(reads,1,'Short public source lease, no duplicate tunnel payload after toggling');
await read('natuurgebeurtenissen',signal);assert.equal(reads,2);
const expired=new AbortController();expired.abort();assert.throws(()=>read('weer',expired.signal));
let release;const mixed=maakKaartBrugLees(async(_layer,signal)=>{reads++;assert(!signal.aborted);return new Promise(ok=>{release=ok})});
const one=new AbortController(),two=new AbortController();const first=mixed('verkeer',one.signal),second=mixed('verkeer',two.signal);await Promise.resolve();
one.abort();await assert.rejects(first);release(valid);assert.equal(await second,valid,'Closing one view keeps the other reader alive');
let attempts=0;const fail=maakKaartBrugLees(async()=>{attempts++;throw Error('offline')});
await assert.rejects(fail('weer',signal),/offline/);await assert.rejects(fail('weer',signal),/offline/);assert.equal(attempts,2,'Failed result never cached');
assert.deepEqual(leesMacKaartLocatie({lat:52.10,lon:4.90,tijd:now},now),{lat:52.1,lon:4.9});
for(const p of [{lat:52.123,lon:4.9,tijd:now},{lat:91,lon:4.9,tijd:now},{lat:52.1,lon:NaN,tijd:now},{lat:52.1,lon:4.9,tijd:now-16*60_000},{lat:52.1,lon:4.9,tijd:now+121_000}])assert.equal(leesMacKaartLocatie(p,now),null);
console.log('Werkbrugkaart: strikt antwoordformaat, tijd/grootte/laag, abort, broncoalescing en geen foutcache groen.');
