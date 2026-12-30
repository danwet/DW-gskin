// Deterministische omschakeltest: gebruikt alleen fictieve brondata en mock-fetch.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const root=new URL("../",import.meta.url).href;
registerHooks({resolve(specifier,context,next){const p=context.parentURL??"";if(p.startsWith(root)&&!p.includes("/node_modules/")&&/^(\.\.?\/)/.test(specifier)&&!/\.[a-zA-Z0-9]+$/.test(specifier))return next(specifier+".ts",context);return next(specifier,context);}});
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
globalThis.window={localStorage:globalThis.localStorage,dispatchEvent(){}};
globalThis.document={documentElement:{hasAttribute:k=>k==="data-gskin-desktop"}};
const {defaultSettings}=await import("../lib/settings.ts");
const {hermesActief,leesHermesReactie,zetHermesSnapshot,zetHermesBasisSnapshot,vraagHermes,dagbriefingSnapshot}=await import("../lib/sam-hermes.ts");
const {vraagLokaalMetStatus}=await import("../lib/agent/lokaal-vooruitzicht.ts");
const {formuleerSamReactie}=await import("../lib/sam-reactie.ts");
const {dashboardDate,shiftDag}=await import("../lib/tasks/day.ts");
const dag=dashboardDate();
assert.equal(defaultSettings.hermesAan,false);
const context={gebeurtenis:"vraag naar actuele aandacht",gevraagd:true,feiten:{briefjes:0,actueelOverzichtBeschikbaar:true}};
const input=JSON.stringify({samReactie:context,karakter:"Fictief karakter",doel:"Test"});
const calls=[];
let afspraken="## Fictief één\nRegel 1\n## Laatste categorie\nRegel 2";
const lang = "Een volledig fictief antwoord. ".repeat(30).trim();
assert(lang.length > 280);
assert.equal(leesHermesReactie({tekst:lang}),lang);
assert.equal(leesHermesReactie({tekst:"STIL"}),"");
assert.equal(leesHermesReactie({tekst:123}),null);
const fetchMock=async (url,options)=>{calls.push({url,body:options.body?JSON.parse(options.body):null});
  if(url==="/native/werkafspraken/list")return Response.json({regels:[],melding:"",canonical:{werkafspraken:afspraken,bijgewerkt:Math.floor(Date.now()/1000)}});
  if(url.startsWith("/api/calendar/status"))return Response.json({events:[{title:"Fictieve agenda",hour:0,minute:0,allDay:true,start:dag,end:shiftDag(dag,1)}],tomorrowEvents:[{title:"Fictieve afspraak morgen",hour:0,minute:0,allDay:true,start:shiftDag(dag,1),end:shiftDag(dag,2)}]});
  if(url==="/api/tasks")return Response.json({tasks:[{id:"fictief",title:"Fictieve taak",dueDate:dag,completed:false},{id:"los",title:"Fictieve losse taak",dueDate:null,completed:false},{id:"klaar",title:"Fictieve voltooide taak",dueDate:dag,completed:true}]});
  if(url==="/native/ollama/show")return Response.json({details:{format:"gguf"},model_info:{"general.architecture":"qwen"}});
  if(url==="/native/ollama/chat")return Response.json({done:true,done_reason:"stop",message:{content:JSON.stringify({tekst:"Oude route."})}});
  if(url==="/native/hermes/vraag")return Response.json({waarde:{tekst:"Hermes-route."}});
  throw Error("Onverwacht endpoint "+url);
};
store.set("brief-settings",JSON.stringify({hermesAan:false}));
assert.equal(hermesActief(),false);
assert.equal((await vraagLokaalMetStatus("ollama",input,fetchMock)).waarde.tekst,"Oude route.");
assert.deepEqual(calls.map(c=>c.url),["/native/ollama/show","/native/ollama/chat"]);
calls.length=0;store.set("brief-settings",JSON.stringify({hermesAan:true}));store.set("gskin-sam-karakter-v1","Een fictief karakter.");
zetHermesSnapshot("test@example.invalid",{dag:"2027-01-02",mail:[],agenda:[],taken:[]});
assert.equal(hermesActief(),true);
assert.equal((await vraagLokaalMetStatus("ollama",input,fetchMock)).waarde.tekst,"Hermes-route.");
assert.deepEqual(calls.map(c=>c.url),["/native/werkafspraken/list","/api/calendar/status?timeZone=Europe%2FAmsterdam","/api/tasks","/native/hermes/vraag"]);assert.equal(calls.at(-1).body.karakter,"Een fictief karakter.");assert.equal(calls.at(-1).body.werkafspraken,afspraken);
assert.equal(calls.at(-1).body.snapshot.agenda[0].titel,"Fictieve agenda");assert.equal(calls.at(-1).body.snapshot.taken[0].titel,"Fictieve taak");assert.equal(calls.at(-1).body.snapshot.agenda.length,1);assert.equal(calls.at(-1).body.snapshot.taken.length,1);
calls.length=0;globalThis.fetch=fetchMock;
assert.equal(await formuleerSamReactie(context),"Hermes-route.");
assert.deepEqual(calls.map(c=>c.url),["/native/werkafspraken/list","/api/calendar/status?timeZone=Europe%2FAmsterdam","/api/tasks","/native/hermes/vraag"]);assert.equal(calls.at(-1).body.soort,"reactie");
globalThis.fetch=async u=>u==="/native/werkafspraken/list"?Response.json({regels:[],melding:"",canonical:{werkafspraken:afspraken,bijgewerkt:Math.floor(Date.now()/1000)}}):Response.json({waarde:{tekst:lang}});
assert.equal(await formuleerSamReactie(context),lang);
assert.equal((await vraagLokaalMetStatus("ollama",input,globalThis.fetch)).waarde.tekst,lang);
zetHermesSnapshot(undefined,undefined);
zetHermesBasisSnapshot("test@example.invalid",{dag:"2027-01-02",mail:[],agenda:[],taken:[],agendaBeschikbaar:false,takenBeschikbaar:false,afval:[{bak:"Blauwe bak"}],afvalBeschikbaar:true,facturen:[{leverancier:"Fictief Orion"}],facturenBeschikbaar:true});
calls.length=0;
assert.equal((await vraagHermes("reactie",{gevraagd:true,vraag:"Wat verdient aandacht?"},undefined,fetchMock)).waarde.tekst,"Hermes-route.");
const snap=calls.at(-1).body.snapshot;
assert.equal(snap.agenda[0].titel,"Fictieve agenda");assert.equal(snap.taken[0].titel,"Fictieve taak");assert.equal(snap.agenda.length,2,"Specifieke vragen houden morgen");assert.equal(snap.taken.length,3,"Specifieke vragen houden losse en voltooide taken");assert.equal(snap.afval[0].bak,"Blauwe bak");assert.equal(snap.facturen[0].leverancier,"Fictief Orion");
const alleBronnen={dag:"2026-12-24",agenda:[
  {titel:"Voorbij",start:"2026-12-24T11:00:00+01:00",einde:"2026-12-24T12:00:00+01:00"},
  {titel:"Voorbij zonder einde",uur:14,minuut:0},
  {titel:"Lopend",start:"2026-12-24T15:00:00+01:00",einde:"2026-12-24T18:00:00+01:00"},
  {titel:"Nog te beginnen",start:"2026-12-24T19:30:00+01:00"},
  {titel:"Morgen",datum:"2026-12-25",uur:20,minuut:0},
  {titel:"Vandaag hele dag",start:"2026-12-24",einde:"2026-12-25",heleDag:true},
],taken:[{titel:"Open vandaag",datum:"2026-12-24",afgehandeld:false},{titel:"Afgerond",datum:"2026-12-24",afgehandeld:true},{titel:"Los",datum:null,afgehandeld:false},{titel:"Morgen",datum:"2026-12-25",afgehandeld:false}],
mail:[{onderwerp:"Factuur vandaag",factuur:true,deadline:"2026-12-24",betaalstatus:"open_per_sender"},{onderwerp:"Factuur later",factuur:true,deadline:"2026-12-30",betaalstatus:"open_per_sender"},{onderwerp:"Betaald",factuur:true,deadline:"2026-12-24",betaalstatus:"paid_confirmed"},{onderwerp:"Nog niet gedateerde factuur",factuur:true},{onderwerp:"Open mail"}],
facturen:[{leverancier:"Vandaag",vervalt:"2026-12-24"},{leverancier:"Later",vervalt:"2026-12-30"},{leverancier:"Verlopen",vervalt:"2026-12-22"}],afval:[{datum:"2026-12-25"},{datum:"2026-12-24"}]};
const vandaag=dagbriefingSnapshot(alleBronnen,new Date("2026-12-24T16:00:00+01:00"));
assert.deepEqual(vandaag.agenda.map(a=>a.titel),["Lopend","Nog te beginnen","Vandaag hele dag"]);
assert.deepEqual(vandaag.taken.map(a=>a.titel),["Open vandaag"]);
assert.deepEqual(vandaag.mail.map(a=>a.onderwerp),["Factuur vandaag","Open mail"]);
assert.deepEqual(vandaag.facturen.map(a=>a.leverancier),["Vandaag","Verlopen"]);assert.equal(vandaag.afval.length,1);
// Alleen korte expliciete proefgesprekbeurten in geheugen, niet elke briefing.
for(let i=1;i<=5;i++){
  calls.length=0;
  await vraagHermes("reactie",{gebeurtenis:"directe gebruikersvraag",gevraagd:true,vraag:"Fictieve vraag "+i},undefined,fetchMock);
  const recent=calls.at(-1).body.invoer.recenteGesprek;
  assert.equal(recent.length,Math.min(3,i-1));
  assert(recent.every(v=>v.vraag.startsWith("Fictieve vraag")&&v.antwoord==="Hermes-route."));
}
assert.deepEqual(calls.at(-1).body.invoer.recenteGesprek.map(v=>v.vraag),["Fictieve vraag 2","Fictieve vraag 3","Fictieve vraag 4"]);

// Gewijzigde afspraken moeten ook bij een structuurvraag volledig worden gebruikt.
afspraken="## Nieuw\nActuele regel\n## Laatste\nOok dit meenemen";calls.length=0;
await vraagHermes("structuur",{messages:[],format:{}},undefined,fetchMock);
assert.deepEqual(calls.map(c=>c.url),["/native/werkafspraken/list","/native/hermes/vraag"]);assert.equal(calls.at(-1).body.werkafspraken,afspraken);
calls.length=0;await vraagLokaalMetStatus("ollama",JSON.stringify({acties:[{id:1}],dashboard:{vandaag:[],morgen:[],nieuws:[],bezorging:[]},werkafspraken:"Verouderde regel die niet mee mag"}),fetchMock);
assert.equal(calls.at(-1).body.werkafspraken,afspraken);assert(!JSON.stringify(calls.at(-1).body.invoer).includes("Verouderde regel"));
let modelGebeld=false;const geblokkeerd=await vraagHermes("structuur",{},undefined,async u=>{if(u==="/native/werkafspraken/list")return new Response(null,{status:503});modelGebeld=true;return Response.json({waarde:{}});});assert.equal(geblokkeerd.waarde,null);assert(!modelGebeld,"Geen opdracht zonder actuele werkafspraken");
zetHermesBasisSnapshot(undefined,undefined);
store.set("brief-settings",JSON.stringify({hermesAan:false}));calls.length=0;
assert.equal((await vraagLokaalMetStatus("ollama",input,fetchMock)).waarde.tekst,"Oude route.");
assert.deepEqual(calls.map(c=>c.url),["/native/ollama/show","/native/ollama/chat"]);
console.log("Hermes-schakelaar uit → aan → uit, aparte reactie en karakter: OK");
