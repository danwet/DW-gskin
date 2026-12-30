import assert from "node:assert/strict";
import {registerHooks} from "node:module";
const root=new URL('../',import.meta.url).href;
registerHooks({resolve(s,c,n){if(c.parentURL?.startsWith(root)&&!c.parentURL.includes('/node_modules/')&&/^\.\.?\//.test(s)&&!/\.[a-zA-Z0-9]+$/.test(s))return n(s+'.ts',c);return n(s,c);}});
const {valideerAutomatischeRegels,voegAutomatischeRegelsToe,schrijfAutomatischeRegelsCas,openHandmatigeInstructies,MAX_AFSPRAKEN}=await import('../lib/agent/persoonlijke-instructies.ts');
const regels=valideerAutomatischeRegels({regels:[{id:'a',tekst:'Vraag altijd toestemming.'},{id:'b',tekst:'Gebruik de korte vorm.'}]});
for(const fout of [null,{}, {regels:[]},{regels:[{id:'a',tekst:'regel\n## Ander'}]},{regels:[{id:'a',tekst:'x'.repeat(501)}]},{regels:[{id:'a',tekst:'regel'},{id:'a',tekst:'nog'}]},{regels:[{id:'a',tekst:'regel',account:'ander'}]}])assert.throws(()=>valideerAutomatischeRegels(fout),e=>e.status===400);
const origineel='# Werkafspraken\n\n## Oude categorie\n- Vraag altijd toestemming.\n\n## Nieuwe werkafspraken van Sam\n- Bestaande nieuwe regel.\n\n## Overig\nOude tekst.\n';
const aangepast=voegAutomatischeRegelsToe(origineel,regels);assert.equal(aangepast.replace('- Gebruik de korte vorm.\n\n',''),origineel);assert.equal(voegAutomatischeRegelsToe(aangepast,regels),aangepast);
assert.equal(voegAutomatischeRegelsToe('=-\r\n',regels),'=-\r\n\r\n## Nieuwe werkafspraken van Sam\r\n- Vraag altijd toestemming.\r\n- Gebruik de korte vorm.\r\n');
assert.throws(()=>voegAutomatischeRegelsToe('x'.repeat(MAX_AFSPRAKEN),regels),e=>e.status===422);
assert.doesNotThrow(()=>voegAutomatischeRegelsToe('x'.repeat(75_000),regels));
let row={data:{werkafspraken:origineel,persoonlijkeDetails:'privé, exact behouden',extra:{waarde:1},bijgewerkt:null},updated_at:'2026-12-29T10:00:00Z'};
let writes=0,reads=0;const store={lees:async()=>{reads++;return structuredClone(row)},wijzig:async(old,next)=>{writes++;if(writes===1){row={...row,data:{...row.data,persoonlijkeDetails:'nieuwe gelijktijdige wijziging',werkafspraken:row.data.werkafspraken+'\n- Parallel aangepaste regel.'},updated_at:'2026-12-29T10:00:01Z'};return false;}assert.equal(old.updated_at,row.updated_at);row=structuredClone(next);return true;}};
const r=await schrijfAutomatischeRegelsCas(store,regels);assert.deepEqual(r.bevestigd,['a','b']);assert.equal(reads,3);assert.equal(writes,2);assert.equal(row.data.persoonlijkeDetails,'nieuwe gelijktijdige wijziging');assert.deepEqual(row.data.extra,{waarde:1});assert(r.werkafspraken.includes('Parallel aangepaste regel'));assert(!('persoonlijkeDetails' in r));
await schrijfAutomatischeRegelsCas(store,regels);assert.equal(writes,2);
for(const missing of [null,{data:{werkafspraken:'x'},updated_at:'2026-12-29T10:00:00Z'}])await assert.rejects(()=>schrijfAutomatischeRegelsCas({lees:async()=>missing,wijzig:async()=>assert.fail('never write defaults')},regels),e=>e.status===503);
let pogingen=0;await assert.rejects(()=>schrijfAutomatischeRegelsCas({lees:async()=>({data:{werkafspraken:'a',persoonlijkeDetails:''},updated_at:'2026-12-29T10:00:00Z'}),wijzig:async()=>{pogingen++;return false}},regels),e=>e.status===409);assert.equal(pogingen,2);
let verify=0;await assert.rejects(()=>schrijfAutomatischeRegelsCas({lees:async()=>{verify++;return {data:{werkafspraken:'a',persoonlijkeDetails:''},updated_at:'2026-12-29T10:00:00Z'}},wijzig:async()=>true},regels),e=>e.status===409);assert.equal(verify,2);
console.log('Automatische werkafspraken: begrensde validatie, exacte tekst/privévelden, dedup, 100000 UTF-16, CAS-herkansing, bevestigde readback, fail-closed: OK');

// A manual edit starts before the AI call, not after. Automatic append must
// invalidate its original version so a stale model response cannot erase rules.
let actuele={data:{werkafspraken:origineel,persoonlijkeDetails:'privé',extra:{n:1}},updated_at:'2026-12-29T11:00:00Z'};
const veilig={lees:async()=>structuredClone(actuele),wijzig:async(old,next)=>{if(actuele.updated_at!==old.updated_at)return false;actuele=structuredClone(next);return true;},voegToe:async()=>assert.fail('never insert when real row exists')};
const manual=await openHandmatigeInstructies(veilig);
await schrijfAutomatischeRegelsCas(veilig,regels);
await assert.rejects(()=>manual.bewaar({werkafspraken:'verouderd',persoonlijkeDetails:'privé'}),e=>e.status===409);assert(actuele.data.werkafspraken.includes('Gebruik de korte vorm.'));
const nieuwManual=await openHandmatigeInstructies(veilig);await nieuwManual.bewaar({werkafspraken:actuele.data.werkafspraken,persoonlijkeDetails:'correctie'});assert.deepEqual(actuele.data.extra,{n:1});
await assert.rejects(()=>openHandmatigeInstructies({lees:async()=>{throw Error('offline')},wijzig:async()=>assert.fail(),voegToe:async()=>assert.fail()}));
let eerste=null;const lege={lees:async()=>eerste,wijzig:async()=>assert.fail(),voegToe:async r=>{if(eerste)return false;eerste=r;return true;}};const nieuw=await openHandmatigeInstructies(lege);await nieuw.bewaar({werkafspraken:'eerste afspraak',persoonlijkeDetails:''});assert.equal(eerste.data.werkafspraken,'eerste afspraak');
console.log('Handmatige werkafspraken: bestaande CAS-versie bewaakt vóór AI-verwerking, gelijktijdige append bewaard, eerste installatie uitsluitend confirmed insert, offline geen default-write: OK');
