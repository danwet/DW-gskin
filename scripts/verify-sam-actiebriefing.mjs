import assert from "node:assert/strict";
import {registerHooks} from "node:module";
const root=new URL("../",import.meta.url).href;
registerHooks({resolve(s,c,next){if((c.parentURL??"").startsWith(root)&&!(c.parentURL??"").includes("/node_modules/")&&/^(\.\.?\/)/.test(s)&&!/\.[a-zA-Z0-9]+$/.test(s))return next(s+".ts",c);return next(s,c);}});
const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v))};
globalThis.window={addEventListener(){},removeEventListener(){},setTimeout,clearTimeout};globalThis.document={documentElement:{hasAttribute:k=>k==="data-gskin-desktop"}};
const {volgendeActieBriefje,actieBriefjeSleutel,leesActieBriefje,geldigeActieSpraak,herstelSamBriefjeRol}=await import("../lib/sam-actiebriefing.ts");
const {prefetchSam,annuleerSamPrefetch}=await import("../lib/sam-prefetch.ts");const {speelSam}=await import("../lib/sam-stem.ts");
const {zetHermesSnapshot,vraagHermes}=await import("../lib/sam-hermes.ts");
const item={conversationId:"mail-1",sourceMessageId:"oud",counterpartyMessageId:"nieuw",receivedAt:"2026-12-24T11:00:00Z",from:"Noor",subject:"Vraagje",classification:"reply_needed",nextAction:"Beantwoord een vraag",priorityReason:"Noor wacht op antwoord",draftReply:"Fictief concept"};
const oud={...item,conversationId:"mail-2",counterpartyMessageId:"oud-2",receivedAt:"2026-12-23T11:00:00Z"};
const ongetrieerd={...item,conversationId:"mail-3",counterpartyMessageId:"3",receivedAt:"2026-12-24T11:10:00Z",classification:"unclassified"};
const punten=[oud,item,ongetrieerd].map(item=>({item,soort:"beantwoorden",dringend:false}));const acties=[oud,item,ongetrieerd].map(i=>({sleutel:"mail:"+i.conversationId,titel:"Beantwoord een vraag",detail:"Noor"}));
assert.equal(volgendeActieBriefje(acties,punten,new Set()).punt.item,item,"Nieuwe werkelijk getoonde kaart heeft voorrang, zelfs niet dringend");
assert.equal(volgendeActieBriefje(acties,punten,new Set([actieBriefjeSleutel(item)])).punt.item,oud);
assert.equal(volgendeActieBriefje([],punten,new Set()),undefined);
assert.notEqual(actieBriefjeSleutel(item),actieBriefjeSleutel({...item,counterpartyMessageId:"later"}));
const keuze=volgendeActieBriefje(acties,punten,new Set());let url;
const feiten=await leesActieBriefje(keuze,new AbortController().signal,async u=>{url=u;return new Response("Kun je de blauwe map meenemen?\nOn Monday Noor wrote:\nOude vraag");});
assert.equal(url,"/api/inbox/preview?id=nieuw&tekst=1");assert.equal(feiten.mailtekst,"Kun je de blauwe map meenemen?");assert(feiten.briefjeKlaargelegd&&feiten.antwoordConcept);
const tekst="Noor vraagt of je de blauwe map kunt meenemen. Ik heb een briefje voor je klaargelegd.";
assert(geldigeActieSpraak(tekst,feiten));assert(!geldigeActieSpraak("Vandaag is er een afspraak.",feiten));assert(!geldigeActieSpraak("Noor heeft je een vraag gesteld. Ik heb een briefje voor je klaargelegd.",feiten));assert(!geldigeActieSpraak("Noor vraagt om de blauwe map. Focus heeft een briefje voor je klaargelegd.",feiten));assert(!geldigeActieSpraak("Noor vraagt om de blauwe map. Jij hebt een briefje klaargelegd.",feiten));
assert.equal(herstelSamBriefjeRol(tekst,feiten),tekst);
for(const proef of ["Hoi Daniel, ik heb een vraag van Noor voor je klaargelegd. Zij vraagt of jij morgen de blauwe map mee kunt nemen. Je moet nog reageren op die vraag.","Noor heeft een mailtje gestuurd om de blauwe map morgen mee te nemen. Je hebt een briefje voor je klaar dat Focus voor je heeft klaargelegd, dus daar kun je direct mee aan de slag.","Noor vraagt of je de blauwe map kunt meenemen. Focus heeft een briefje voor je klaargelegd."]){const hersteld=herstelSamBriefjeRol(proef,feiten);assert(geldigeActieSpraak(hersteld,feiten));assert(!herstelSamBriefjeRol(proef,feiten).includes("Focus"));assert(hersteld.includes("blauwe map"));}

store.set("brief-settings",JSON.stringify({hermesAan:true}));zetHermesSnapshot("test@example.invalid",{dag:"2026-12-24",mail:[],agenda:[{titel:"Agenda niet van toepassing"}],taken:[]});
const routes=[];const antwoord=await vraagHermes("reactie",{gebeurtenis:"nieuw actiebriefje",gevraagd:true,feiten},undefined,async (u,o)=>{routes.push(u);if(u==="/api/persoonlijke-instructies")return Response.json({werkafspraken:"Volledig fictief document"});const b=JSON.parse(o.body);assert.equal(b.werkafspraken,"Volledig fictief document");assert.equal(b.snapshot,null);assert(b.invoer.feiten.mailtekst.includes("blauwe map"));return Response.json({waarde:{tekst}});});assert.deepEqual(routes,["/api/persoonlijke-instructies","/native/hermes/vraag"]);assert.equal(antwoord.waarde.tekst,tekst);
// Fake WAV-container header only, no audio samples or real audio playback.
const buffer=new Uint8Array(44);buffer.set(new TextEncoder().encode("RIFF"));
let resolveSpraak;let spraakCalls=0,afspeelCalls=0;
globalThis.fetch=async (u,o)=>{if(u==="/native/sam/spraak"){spraakCalls++;const b=JSON.parse(o.body);assert.equal(b.prioriteit,"prefetch");return await new Promise(resolve=>{resolveSpraak=()=>resolve(new Response(buffer,{headers:{"x-gskin-engine":"v3"}}));});}if(u.startsWith("/native/sam/afspelen")){afspeelCalls++;assert.equal(o.body.byteLength,44);return Response.json({status:"spreekt"});}if(u==="/native/sam/afspeelstatus")return Response.json({status:"klaar"});if(u==="/native/sam/stop")return new Response(null,{status:204});throw Error(u);};
let klaar=false;const p=prefetchSam(tekst,"briefing").then(a=>{klaar=!!a;return a;});await Promise.resolve();assert.equal(klaar,false);assert.equal(afspeelCalls,0);resolveSpraak();const audio=await p;assert(klaar&&audio);assert.equal(spraakCalls,1);
await new Promise((resolve,reject)=>{speelSam(tekst,audio.stem,(s,err)=>{if(s==="klaar")resolve();if(s==="fout")reject(Error(err));},false,false,audio)});assert.equal(spraakCalls,1,"Afspelen gebruikt de voorbereide bytes en genereert niets opnieuw");assert.equal(afspeelCalls,1);
const p2=prefetchSam("Een nog niet klaarstaande boodschap.","briefing");await Promise.resolve();annuleerSamPrefetch("briefing");assert.equal(await p2,null);resolveSpraak();
console.log("Actiebriefje voorrang, exacte mailbron, geïsoleerde Hermes-vraag, audio-klaar-gate, één generatie en annulering: OK");
