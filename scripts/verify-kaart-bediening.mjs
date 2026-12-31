import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['lib/gev/kaart-bediening.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {valideerKaartOpdracht:check,kaartKandidatenVoorOnderzoek,bedienKaartMetHermes,kaartPlaatsFout,KAART_EVENT,leesDirectKaartcommando:parse}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const cmd=(actie,waarde='',niveau='stad',aan=true)=>({actie,waarde,niveau,aan});
assert.equal(check(cmd('laag','vliegtuigen'),'direct').aan,true);
assert.equal(check(cmd('laag','onbekend'),'direct'),null);
assert.equal(check(cmd('basis','kaart'),'direct').waarde,'kaart');
assert.equal(check(cmd('plaats','Cuba','land'),'nieuws',{modus:'nieuws',antwoord:'Een bericht over Cuba.',items:[{titel:'Nieuws uit Cuba'}]}).waarde,'Cuba');
assert.equal(check(cmd('plaats','Cuba','land'),'nieuws',{modus:'nieuws',antwoord:'Cuba',items:[{titel:'Madrid'}]}),null);
assert.equal(check(cmd('plaats','Hotel Delta','locatie'),'nieuws',{modus:'nieuws',antwoord:'Een aanval bij Hotel Delta.',items:[{titel:'Hotel Delta'}]}),null);
assert.equal(check(cmd('file','fixture-1'),'verkeer',{modus:'verkeer',antwoord:'File op A9',items:[{kaart_id:'fixture-1',wegen:['A9']}]}).waarde,'fixture-1');
const verkeer={modus:'verkeer',antwoord:'File op A9 bij Badhoevedorp',items:[{kaart_id:'fixture-1',locaties:['Badhoevedorp','Amsterdam']}]};
assert.equal(check(cmd('plaats','Badhoevedorp'),'verkeer',verkeer).verkeersplaats,true);
assert.equal(check(cmd('plaats','Amsterdam'),'verkeer',verkeer),null);
assert.equal(check(cmd('plaats','Badhoevedorp','locatie'),'verkeer',verkeer),null);
assert.deepEqual(kaartKandidatenVoorOnderzoek(cmd('file','fixture-1'),verkeer).map(v=>[v.actie,v.waarde]),[['file','fixture-1'],['plaats','Badhoevedorp']]);
assert.equal(check(cmd('file','unknown'),'verkeer',{modus:'verkeer',antwoord:'File op A9',items:[{kaart_id:'fixture-1'}]}),null);
assert.equal(check(cmd('open'),'nieuws'),null);
globalThis.window=new EventTarget();let local=false;const oldFetch=globalThis.fetch;globalThis.fetch=()=>{throw Error('Geen tweede modelvraag toegestaan voor een geldig direct commando');};
window.addEventListener(KAART_EVENT,e=>{local=e.detail.opdracht.waarde==='Cuba';e.detail.antwoord({beschikbaar:true,resultaat:'Cuba getoond'});},{once:true});
assert.equal(parse('Laat Cuba zien op de kaart','direct').niveau,'land');assert.equal(parse('Cuba tonen op de kaart','direct').waarde,'Cuba');assert.equal(parse('Kun je me even Cuba op de kaart laten zien?','direct').waarde,'Cuba');assert.equal(parse('Vlieg naar Cuba op de kaart','direct').waarde,'Cuba');assert.equal(parse('Toon Hotel Delta, Havana op de kaart','direct').niveau,'locatie');assert.equal(parse('Toon Cuba op de kaart','direct').waarde,'Cuba');assert.equal(parse('Laat mijn adres op de kaart zien','direct'),null);
const fast=await bedienKaartMetHermes('test@example.invalid','Cuba tonen op de kaart','direct',undefined,new AbortController().signal);
assert.equal(local,true);assert.equal(fast.beschikbaar,true);
// No provider or cold model is called: synthetic exact city + missing accent.
const mapCalls=[];const confirm=e=>{mapCalls.push(e.detail.opdracht.waarde);e.detail.antwoord({beschikbaar:true});};
window.addEventListener(KAART_EVENT,confirm);
assert.equal(parse('Toon de stad Gdansk op kaart','direct').waarde,'Gdansk');
const accent=await bedienKaartMetHermes('test@example.invalid','Toon de stad Gdansk op kaart','direct',undefined,new AbortController().signal,cmd('plaats','Gdańsk'));
assert.equal(accent.kaart_code,'getoond');assert.deepEqual(mapCalls,['Gdańsk']);
const qualifier=await bedienKaartMetHermes('test@example.invalid','Toon Gdansk op de kaart','direct',undefined,new AbortController().signal,cmd('plaats','Gdańsk, Polen'));
assert.equal(qualifier.kaart_code,'getoond');assert.deepEqual(mapCalls,['Gdańsk','Gdańsk']);
const uncertain=await bedienKaartMetHermes('test@example.invalid','Toon Kadansk op de kaart','direct',undefined,new AbortController().signal,cmd('plaats','Gdańsk'));
assert.equal(uncertain.kaart_code,'onduidelijk');assert.match(uncertain.reden,/spelling/);assert.deepEqual(mapCalls,['Gdańsk','Gdańsk']);
const mismatch=await bedienKaartMetHermes('test@example.invalid','Toon Amsterdamse Bos op kaart','direct',undefined,new AbortController().signal,cmd('plaats','Amsterdam'));
assert.equal(mismatch.kaart_code,'onduidelijk');
assert.equal(parse('Laat me Hasselt (in België) zien','direct').waarde,'Hasselt, België');
const qualified=await bedienKaartMetHermes('test@example.invalid','Laat me Hasselt in België zien','direct',undefined,new AbortController().signal,cmd('plaats','Hasselt'));
assert.equal(qualified.kaart_code,'getoond');assert.equal(mapCalls.at(-1),'Hasselt, België');
assert.equal(check(cmd('plaats','Hasselt in België','locatie'),'direct').niveau,'stad');
assert.equal(kaartPlaatsFout(422).kaart_code,'onduidelijk');
window.removeEventListener(KAART_EVENT,confirm);globalThis.fetch=oldFetch;
for(const [status,code] of [[404,'geen_match'],[409,'bezet'],[504,'timeout'],[503,'niet_beschikbaar'],[423,'geannuleerd']])assert.equal(kaartPlaatsFout(status).kaart_code,code);

const nieuws={modus:'nieuws',antwoord:'Fictief bericht over een explosie in Teststad bij de Teststraat.',items:[{titel:'Fictieve explosie in Teststad, Teststraat'}]};
assert.equal(check(cmd('plaats','Teststraat','locatie'),'nieuws',nieuws),null);
const kandidaten=kaartKandidatenVoorOnderzoek({...cmd('plaats','Teststraat','locatie'),moment:'voor',fallback_zoekplaats:'Teststad'},nieuws);
assert.equal(kandidaten.length,1);assert.equal(kandidaten[0].waarde,'Teststad');assert.equal(kandidaten[0].niveau,'stad');
assert.equal(kaartKandidatenVoorOnderzoek({...cmd('plaats','Cuba','stad'),bevestigde_zoekplaats:true},{modus:'nieuws',antwoord:'Fictief nieuws over Cuba.',items:[{titel:'Cuba'}]})[0].niveau,'land');
assert.equal(check(cmd('plaats','Teststad, Nederland'),'nieuws',nieuws).waarde,'Teststad');
// Four synthetic cache headlines; each exact name is independent of an
// unrelated violent-event headline, and provider scope errors are corrected.
const vier={modus:'nieuws',items:[{titel:'Fictieve ontwikkeling in Leverkusen'},{titel:'Fictieve maatregel in Cuba'},{titel:'Fictief weerbericht over Cuba'},{titel:'Fictieve explosie bij Hotel Delta'}]};vier.antwoord=vier.items.map(i=>i.titel).join('. ');
const hits=[];const handle=e=>{hits.push([e.detail.opdracht.waarde,e.detail.opdracht.niveau]);e.detail.antwoord({beschikbaar:true});};
window.addEventListener(KAART_EVENT,handle);globalThis.fetch=()=>{throw Error('Geen tweede modelanalyse bij exact bevestigde plaats');};
for(const [waarde,niveau] of [['Leverkusen','locatie'],['Cuba','locatie'],['Cuba (land)','stad'],['Leverkusen, Duitsland','stad']]){
 const result=await bedienKaartMetHermes('test@example.invalid','Toon de bronbevestigde plek','nieuws',vier,new AbortController().signal,cmd('plaats',waarde,niveau));assert.equal(result.kaart_code,'getoond');
}
assert.deepEqual(hits,[['Leverkusen','stad'],['Cuba','land'],['Cuba','land'],['Leverkusen','stad']]);
assert.equal(check(cmd('plaats','Hotel Delta','locatie'),'nieuws',vier),null);
assert.equal(check(cmd('plaats','Amsterdam','stad'),'nieuws',vier),null);
assert.equal(check(cmd('plaats','Cuba','land'),'nieuws',{modus:'nieuws',antwoord:'Cuba',items:[{titel:'Geen naam in de bron',url:'https://fixture.invalid/cuba'}]}),null);
window.removeEventListener(KAART_EVENT,handle);globalThis.fetch=oldFetch;
console.log('Kaartbediening en bronbevestigde nieuwskaart-fallback geslaagd');
