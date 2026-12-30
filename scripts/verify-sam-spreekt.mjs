import assert from "node:assert/strict";
import {bereidHermesTijden,spreekKloktijd,verwerkHermesTijden} from "../lib/hermes-tijd.ts";
assert.equal(spreekKloktijd(19,30),"half acht 's avonds");
assert.equal(spreekKloktijd(7,30),"half acht 's ochtends");
assert.equal(spreekKloktijd(20,15),"kwart over acht 's avonds");
assert.equal(spreekKloktijd(8,45),"kwart voor negen 's ochtends");
assert.equal(spreekKloktijd(19,25),"vijf voor half acht 's avonds");
assert.equal(spreekKloktijd(16,0),"vier uur \u0027s middags");
assert.equal(spreekKloktijd(16,12),"twaalf over vier \u0027s middags");
const d="2026-12-24";
const {snapshot,refs}=bereidHermesTijden({dag:d,mail:[],agenda:[
 {titel:"Fictieve avonddienst",start:"2026-12-24T19:30:00+01:00",einde:"2026-12-24T21:30:00+01:00",uur:19,minuut:30,heleDag:false},
 {titel:"Fictief overleg",start:"2026-12-24T14:00:00Z",einde:"2026-12-24T15:00:00Z"},
 {titel:"Hele dag",start:"2026-12-24",heleDag:true}
],taken:[{titel:"Fictieve taak",datum:d,tijd:"12:00",afgehandeld:false}]});
assert.equal(snapshot.agenda[0].lokaleTijd,"19:30");
assert.equal(snapshot.agenda[1].lokaleTijd,"15:00");
assert.equal(snapshot.agenda[2].tijdCode,undefined);
assert.equal(snapshot.taken[0].tijdCode,"[TIJD_T1]");
assert.equal(snapshot.agenda[0].start,undefined);
assert.equal(verwerkHermesTijden("Vanavond om [TIJD_A1] heb je Fictieve avonddienst.",refs,d),"Vanavond om half acht 's avonds heb je Fictieve avonddienst.");
for(const fout of ["Rond half negen is Fictieve avonddienst.","Fictieve avonddienst begint om 20:30 uur.","Om [TIJD_A2] heb je Fictieve avonddienst.","Fictieve avonddienst begint om [TIJD_A99].","Fictieve avonddienst begint om [TIJD_A1_E]."]){
 const uit=verwerkHermesTijden(fout,refs,d,{vraag:"Hoe laat is Fictieve avonddienst?"});
 assert(uit.includes("half acht 's avonds"),uit);
 assert(!uit.includes("half negen")&&!uit.includes("20:30")&&!uit.includes("[TIJD_"),uit);
}
assert.equal(verwerkHermesTijden("Controleer of de factuur van 12,50 euro al betaald is.",refs,d,{gebeurtenis:"tijdige herinnering"}),"Controleer of de factuur van 12,50 euro al betaald is.");
assert.equal(verwerkHermesTijden("Betaaltermijn tot 24 december.",refs,d,{gebeurtenis:"tijdige herinnering"}),"Betaaltermijn tot 24 december.");
assert.equal(verwerkHermesTijden("STIL",refs,d),"STIL");
const zomer=bereidHermesTijden({dag:"2026-07-12",mail:[],agenda:[{titel:"Fictieve zomer",start:"2026-07-12T17:30:00Z"}],taken:[]});
assert.equal(zomer.snapshot.agenda[0].lokaleTijd,"19:30");
assert.equal(zomer.refs[0].spraak,"half acht 's avonds");
// Dezelfde soort natuurlijke vertelling als de reële fout, uitsluitend fictieve gegevens.
const planning=bereidHermesTijden({dag:d,mail:[],agenda:[
 {titel:"412,25 aflossen vader",start:"2026-12-24T12:00:00+01:00"},
 {titel:"Zuster Louise bellen",start:"2026-12-24T15:00:00+01:00"},
 {titel:"Fictieve avonddienst",start:"2026-12-24T19:30:00+01:00"}
],taken:[{titel:"Kerstboodschappen",datum:d,tijd:"17:00",afgehandeld:false}]});
const verhaal="Kijk, het is een volle dag. Om twaalf uur betaal je die 412,25 aan vader, tegen drie uur bel je zuster Louise en rond half negen heb je de fictieve avonddienst gepland. En natuurlijk boodschappen doen om half zeven, want Kerst zonder lekkers is geen Kerst.";
const hersteld=verwerkHermesTijden(verhaal,planning.refs,d,{gevraagd:true,gebeurtenis:"vraag naar actuele aandacht"});
assert(hersteld.startsWith("Kijk, het is een volle dag."),hersteld);
assert(hersteld.includes("rond half acht 's avonds")&&hersteld.includes("om vijf uur 's middags"),hersteld);
assert(hersteld.endsWith("want Kerst zonder lekkers is geen Kerst."),hersteld);
assert(!hersteld.includes("half negen")&&!hersteld.includes("half zeven"),hersteld);
console.log("Natuurlijke briefing behouden; uitsluitend tijden gecorrigeerd:",hersteld);
console.log("Agenda- en taakverwijzingen, zomer/wintertijd, verkeerde modeltijden en bedragen: OK");
