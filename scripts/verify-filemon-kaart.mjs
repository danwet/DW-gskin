import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {DOMParser as XmlParser} from '@xmldom/xmldom';
const root=new URL('../',import.meta.url).href;registerHooks({resolve(s,c,next){if((c.parentURL??'').startsWith(root)&&!(c.parentURL??'').includes('/node_modules/')&&/^(\.\.?\/)/.test(s)&&!/\.[a-zA-Z0-9]+$/.test(s))return next(s+'.ts',c);return next(s,c);}});
globalThis.DOMParser=class{parseFromString(...args){const d=new XmlParser().parseFromString(...args);d.querySelector=selector=>selector==='parsererror'?d.getElementsByTagName('parsererror')[0]??null:null;return d;}};
const data=new Map();globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))};
const w=new EventTarget();globalThis.window=Object.assign(w,{setTimeout,clearTimeout});globalThis.document={documentElement:{hasAttribute:()=>true}};
const {zetSamAccount}=await import('../lib/sam-stem.ts');const {zetPhonicState}=await import('../lib/phonic-live.ts');const {zetMeldingAccount,speelSamOnderzoeksresultaat,zetSamMute,verwijderLandelijkeFilemeldingen}=await import('../lib/sam-melding.ts');
const {geldigeSpecialistMelding,fileBronPlaatsen}=await import('../lib/specialist-monitor.ts');
const {KAART_EVENT}=await import('../lib/gev/kaart-bediening.ts');
const account='synthetic@example.invalid';data.set('gskin-phonic-config-v1:'+account,JSON.stringify({enabled:true,delen:true,voice:'sabrina'}));
const pcm=new Uint8Array(44);pcm.set(new TextEncoder().encode('RIFF'));
const events=[],kaarten=[],spoken=[],deliveryLogs=[];let locked=true;let ack;
const now=Date.now(),stamp=new Date(now).toISOString();
const xml='<root xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><publicationTime>'+stamp+'</publicationTime>'+['ndw-a','ndw-b','ndw-vild'].map(id=>'<situationRecord id="'+id+'" xsi:type="sit:AbnormalTraffic"><probabilityOfOccurrence>certain</probabilityOfOccurrence><queueLength>400</queueLength><abnormalTrafficType>stationaryTraffic</abnormalTrafficType><situationRecordVersionTime>'+stamp+'</situationRecordVersionTime>'+(id==='ndw-vild'?'<specificLocation>4444</specificLocation>':'<latitude>52.1</latitude><longitude>4.5</longitude>')+'</situationRecord>').join('')+'</root>';
globalThis.fetch=async(u,o={})=>{
 if(u==='/native/screen-lock')return Response.json({locked});
 if(u==='/native/sam/mute')return Response.json({muted:JSON.parse(o.body).muted});
 if(u==='/native/kaart-laag?laag=verkeer')return new Response(xml);
 if(u==='/native/hermes/kaart-intentie'){const b=JSON.parse(o.body);assert.match(b.bron,/Fictieve storm in Teststad/);return Response.json({waarde:{actie:'plaats',waarde:'Teststad',niveau:'stad',aan:true}});}
 if(u==='/native/phonic/melding'){const b=JSON.parse(o.body);spoken.push(b.feiten);events.push('generate');return Response.json({voice:'sabrina',audio:Buffer.from(pcm).toString('base64'),tekst:b.feiten});}
 if(String(u).startsWith('/native/sam/afspelen?')){events.push('play');return Response.json({ok:true});}
 if(u==='/native/sam/afspeelstatus')return Response.json({status:'klaar'});
 if(u==='/native/office'){deliveryLogs.push(JSON.parse(o.body));return Response.json({ok:true});}
 if(String(u).includes('cancel-melding')||String(u).includes('/stop'))return Response.json({ok:true});
 if(u==='/native/phonic/start'){events.push('offer');return Response.json({ok:true});}
 throw Error('unexpected '+u);
};
w.addEventListener(KAART_EVENT,e=>{kaarten.push(e.detail.opdracht.waarde);events.push('kaart');ack=e.detail.antwoord;});
const lock=v=>{locked=v;w.dispatchEvent(new CustomEvent('gskin:screen-lock',{detail:{locked:v}}));};
const tick=ms=>new Promise(r=>setTimeout(r,ms??80));
const m=(id,kaart_id)=>({id:'route-'+id,tekst:'NDW meldt nieuwe file '+id+'.',kaart_id,bron:'verkeer-monitor',maxLeeftijdMs:300000});
assert.equal(geldigeSpecialistMelding(m('x','ndw-a'),'route'),true);
assert.equal(geldigeSpecialistMelding(m('x','https://bad'),'route'),false);
assert.deepEqual(fileBronPlaatsen(['Badhoevedorp','Amsterdam','Badhoevedorpstraat'],'File op de A9 bij Badhoevedorp.'),['Badhoevedorp']);
assert.equal(geldigeSpecialistMelding({...m('x','ndw-a'),id:'nieuws-x',bron:'nieuws-monitor'},'nieuws'),false);
zetSamAccount(account);zetMeldingAccount(account);await tick();lock(false);await tick();
speelSamOnderzoeksresultaat(account,m('a','ndw-a'));speelSamOnderzoeksresultaat(account,m('b','ndw-b'));await tick();
assert.deepEqual(kaarten,['ndw-a']);assert(!events.includes('play'),'play waits for camera acknowledgment');
ack({beschikbaar:true});await tick();assert(events.includes('play'));await tick();assert.deepEqual(kaarten,['ndw-a','ndw-b']);ack({beschikbaar:true});await tick(160);
assert.equal(events.filter(x=>x==='play').length,2);
assert.deepEqual(spoken,['NDW meldt nieuwe file a.','NDW meldt nieuwe file b.']);
speelSamOnderzoeksresultaat(account,m('unknown','ndw-absent'));await tick(160);assert.deepEqual(kaarten,['ndw-a','ndw-b'],'never guess a location for missing file');
await zetSamMute(true);speelSamOnderzoeksresultaat(account,m('muted','ndw-a'));await tick();assert.equal(kaarten.length,2);
await zetSamMute(false);await tick();assert.equal(kaarten.length,2,'catchup waits for consent');
w.dispatchEvent(new CustomEvent('gskin:phonic',{detail:{type:'melding_toestemming',account}}));zetPhonicState({state:'idle',active:false,armed:false});w.dispatchEvent(new CustomEvent('gskin:phonic',{detail:{type:'ended'}}));await tick(700);
assert.equal(kaarten.at(-1),'ndw-a');assert.equal(events.filter(x=>x==='play').length,3);ack({beschikbaar:true});await tick(160);assert.equal(events.filter(x=>x==='play').length,4);
const before=events.filter(x=>x==='play').length;
speelSamOnderzoeksresultaat(account,{...m('vild','ndw-vild'),tekst:'NDW meldt nieuwe file op A9 bij Badhoevedorp.',kaart_plaatsen:['Badhoevedorp']});await tick();
assert.equal(kaarten.at(-1),'Badhoevedorp','VILD-only record without coordinates must reach the verified place map fallback');
assert.equal(events.filter(x=>x==='play').length,before,'VILD-fallback must finish the map flight before audio');
ack({beschikbaar:true});await tick(160);assert.equal(events.filter(x=>x==='play').length,before+1);
speelSamOnderzoeksresultaat(account,{...m('unconfirmed','ndw-vild'),tekst:'NDW meldt nieuwe file op A9 bij Badhoevedorp.',kaart_plaatsen:['Amsterdam']});await tick(160);
assert.equal(kaarten.at(-1),'Badhoevedorp','Never show an unmentioned place as file fallback');
const nieuwsPlay=events.filter(x=>x==='play').length;
speelSamOnderzoeksresultaat(account,{id:'nieuws-fixture',bron:'nieuws-monitor',tekst:'Nieuw bij de NOS: Fictieve storm in Teststad.',kaart_nieuws_kop:'Fictieve storm in Teststad',maxLeeftijdMs:900000});await tick();
assert.equal(kaarten.at(-1),'Teststad');assert.equal(events.filter(x=>x==='play').length,nieuwsPlay,'Newsy waits for the map acknowledgement before the individual headline');ack({beschikbaar:true});await tick(160);
assert.equal(events.filter(x=>x==='play').length,nieuwsPlay+1);
// Migration policy: while muted, remove only old generic pending monitor
// entries and never mark them heard; an explicit traffic request remains.
const beforeCleanup=spoken.length;
await zetSamMute(true);
speelSamOnderzoeksresultaat(account,m("old-pending","ndw-a"));
speelSamOnderzoeksresultaat(account,{id:"explicit-traffic-fixture",bron:"verkeer",tekst:"Expliciet gevraagd: er staat een file op de A9.",maxLeeftijdMs:300000});
await tick();assert.equal(spoken.length,beforeCleanup);const beforeLogs=deliveryLogs.length;
assert.equal(verwijderLandelijkeFilemeldingen("other@example.invalid"),0);
assert.equal(verwijderLandelijkeFilemeldingen(account),1);
assert.equal(verwijderLandelijkeFilemeldingen(account),0);assert.equal(deliveryLogs.length,beforeLogs,"cleanup must not report pending generic files delivered");
await zetSamMute(false);await tick(700);
assert(!spoken.some(tekst=>tekst.includes("old-pending")));
assert(spoken.includes("Expliciet gevraagd: er staat een file op de A9."));
console.log('Filemon en Newsy kaart vóór speech, meerdere specifieke file-ID’s, VILD-only fallback, onbekende bron en mute/toestemming getest');
process.exit(0);
