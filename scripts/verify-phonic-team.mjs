import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['lib/phonic-team.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {leesTeamStatus,phonicTeam}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
// Synthetic status values only, no real office, user profile or voice session.
const nu=new Date('2026-12-30T14:00:00Z'),T=nu.getTime()/1000;
const raw={beschikbaar:true,moment_epoch:T,sam_werkt:true,sam_taak:'Opdracht verwerken',historie_beschikbaar:true,historie_volledig:true,pending_beschikbaar:true,sam_wacht_op_daan:{count:1,since:T-120,context_expired:false},sam_laatste_opdracht:{status:"geslaagd",tijd:T-500,kind:"memo"},
 items:[
  {rol:'nieuws',naam:'Newsy',ingericht:true,werkt:true,taak:'Nieuws raadplegen',monitor:{laatste_poging:T-60,bronstand_op:T-3600,bronstand_actueel:false,interval_minuten:10,controle_verschuldigd:false,managercontrole_open:true,beoordeling_afgerond:false},sam_controle:{status:'bron_niet_beschikbaar',feedback:'bron',tijd:T-55},laatste_metadata:{bronstatus:'niet_beschikbaar',bronstatus_op:T-55,laatste_bron_succes:T-3700},instruction:'SECRET_TEST_INSTRUCTION',log:'SECRET_TEST_LOG'},
  {rol:'route',naam:'Filemon',ingericht:true,werkt:false,historische_sam_controle:true,sam_controle:{status:'niet_gecontroleerd',tijd:T-3600},laatste_opdracht:{status:'geslaagd',tijd:T-350,kind:'bronronde'},monitor:{laatste_poging:T-360,bronstand_op:T-370,bronstand_actueel:false,interval_minuten:5,controle_verschuldigd:true},laatste_metadata:{bronstatus:'beschikbaar',bronstatus_op:T-350,laatste_bron_succes:T-350,laatste_werkfase_afgerond:T-349,meldingstatus:'uitgesproken',meldingstatus_op:T-300}},
  {rol:'mail',naam:'Mailman',ingericht:true,werkt:false,sam_controle:{status:'gecorrigeerd',feedback:'instructie',tijd:T-86400},laatste_metadata:{bronstatus:'beschikbaar',bronstatus_op:T-600,laatste_bron_succes:T-600,laatste_werkfase_afgerond:T-590}},
  {rol:'onderzoek',naam:'Scout',ingericht:true,werkt:false,wacht_op_daan:{count:1,since:T-120,context_expired:false},laatste_opdracht:{status:'geslaagd',tijd:T-600,kind:'opdracht'},laatste_metadata:{bronstatus:'beschikbaar',bronstatus_op:T-120,laatste_bron_succes:T-120}},
  {rol:'ontwerp',naam:'Designer',ingericht:true,werkt:true,taak:'Memo-opmaak ontwerpen',laatste_metadata:{ontwerpstatus:'toegepast',ontwerpstatus_op:T-30,laatste_werkfase_afgerond:T-30}},
  {rol:'schrijven',naam:'Schrijver',ingericht:true,werkt:true,taak:'Memo-tekst schrijven'},
  {rol:'betalingen',naam:'Nog leeg',ingericht:false,werkt:false,monitor:{controle_verschuldigd:true},instruction:'SECRET_TEST_OTHER'}]};
const opt={delen:true,hermesAan:true,inbox:'niet_beschikbaar',nu};
const out=leesTeamStatus(raw,opt);assert.equal(out.beschikbaar,true);assert.equal(out.items.length,7);assert.match(out.peilmoment,/15:00/);
const role=r=>out.items.find(x=>x.rol===r);
assert.equal(role('Nieuws').status,'actief');assert.equal(role('Nieuws').taak,'Nieuws raadplegen');assert.match(role('Nieuws').bronstatus,/mislukt/);assert.equal(role('Nieuws').laatste_sam_controle,'bron niet beschikbaar');
assert.match(role('Route en verkeer').controle,/controle verschuldigd/);assert.equal(role('Route en verkeer').bronstatus,'bronstand verouderd');assert.notEqual(role('Route en verkeer').laatste_geslaagde_broncontrole,role('Route en verkeer').bronstand_op);assert.equal(role('Route en verkeer').laatste_melding,'uitgesproken');
assert.match(role('Mail').controle,/gebeurtenisgestuurd/);assert.equal(role('Mail').bronstatus,'bestaande inbox niet beschikbaar');assert.equal(role('Mail').laatste_sam_controle,'gecorrigeerd en hercontroleerd');assert.equal(role('Betalingen').status,'niet ingericht');assert.equal(role('Onderzoek').naam,'Scout');assert.match(role('Onderzoek').controle,/uitsluitend op verzoek/);assert.match(role('Onderzoek').bronstatus,/bij laatste onderzoek bron opgehaald/);assert(!role('Onderzoek').interval_minuten);assert.equal(role('Onderzoek').status,'wacht op Daan');assert.equal(role('Onderzoek').laatste_opdracht.status,'wacht op Daan');assert.equal(out.sam_laatste_opdracht.status,'wacht op Daan');assert.equal(role('Route en verkeer').laatste_opdracht.status,'geslaagd');assert.match(role('Route en verkeer').laatste_sam_controle,/historische Sam-controle/);assert.equal(role('Ontwerp').naam,'Designer');assert.equal(role('Ontwerp').taak,'Memo-opmaak ontwerpen');assert.equal(role('Ontwerp').laatste_ontwerpstatus,'toegepast');assert(!role('Ontwerp').interval_minuten);assert.match(role('Ontwerp').bronstatus,/geen internetbronronde/);
assert.equal(role('Schrijver').taak,'Memo-tekst schrijven');assert.match(role('Schrijver').bronstatus,/geen internetbronronde/);assert(!JSON.stringify(out).includes('SECRET_TEST'));assert(JSON.stringify(out).length<4500);
assert.equal(leesTeamStatus({...raw,moment_epoch:T-3600},opt).beschikbaar,false);
const disabled=leesTeamStatus(raw,{...opt,hermesAan:false});assert.equal(disabled.items.find(x=>x.rol==='Route en verkeer').controle,'automatische bewaking uit');
let calls=0;const fetcher=async(url,o)=>{calls++;assert.equal(url,'/native/office');assert.deepEqual(JSON.parse(o.body),{account:'fixture@example.invalid',action:'team'});return Response.json(raw)};
const params={categorie:'team',periode:'open'};
assert.equal((await phonicTeam('fixture@example.invalid',params,{...opt,fetcher,delen:false})).beschikbaar,false);
assert.equal((await phonicTeam('fixture@example.invalid',{...params,periode:'morgen'},{...opt,fetcher})).beschikbaar,false);assert.equal(calls,0);
assert.equal((await phonicTeam('fixture@example.invalid',params,{...opt,fetcher})).beschikbaar,true);assert.equal(calls,1);
assert.equal((await phonicTeam('fixture@example.invalid',params,{...opt,fetcher:async()=>new Response(null,{status:503})})).beschikbaar,false);
console.log('Teamstatus: actuele rol/taak, due, oude bron versus bronfout, echte controletijd, event-driven mail, niet ingericht, verborgen broninhoud, owner-bound lokale read: OK');
