import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { budgetPhonic,phonicResetDatum,phonicBron,PHONIC_DEFAULT,leesPhonicConfig,zetPhonicState,isPhonicActief,phonicPost } from "../lib/phonic-live.ts";
assert.equal(PHONIC_DEFAULT.enabled,false);assert.equal(PHONIC_DEFAULT.wake,false);assert.equal(PHONIC_DEFAULT.delen,false);
globalThis.localStorage={getItem:()=>JSON.stringify({enabled:true,limitMinutes:999999,resetDay:0,voice:"bad !",key:"ph_secret"})};
const config=leesPhonicConfig("test@example.invalid");
assert.equal(config.limitMinutes,428);assert.equal(config.resetDay,1);assert.equal(config.voice,"sabrina");assert(!("key" in config));
const b=budgetPhonic(600,400);assert(Math.abs(b.spent-.7)<1e-8);assert(Math.abs(b.remaining-29.3)<1e-8);assert.equal(b.limit,28.000000000000004);
assert.equal(phonicResetDatum(1,new Date("2026-12-28T21:00:00Z")).toISOString(),"2027-01-01T00:00:00.000Z");
assert.equal(phonicResetDatum(31,new Date("2027-02-12T12:00Z")).toISOString(),"2027-02-28T00:00:00.000Z");
const nu=new Date("2026-12-28T12:00:00Z");
const snapshot={dag:"2026-12-28",agendaBeschikbaar:true,takenBeschikbaar:true,mailBeschikbaar:true,facturenBeschikbaar:true,afvalBeschikbaar:false,
  agenda:[{titel:"Verlopen",datum:"2026-12-28",start:"2026-12-28T08:00:00Z",einde:"2026-12-28T09:00:00Z"},{titel:"Gesprek",datum:"2026-12-28",start:"2026-12-28T18:30:00Z",einde:"2026-12-28T21:00:00Z",location:"nooit doorgeven"},{titel:"Morgen",datum:"2026-12-29",uur:9,minuut:0}],
  taken:[{titel:"Open",datum:"2026-12-28",afgehandeld:false,id:"private"},{"titel":"Klaar",datum:"2026-12-28",afgehandeld:true}],
  mail:[{afzender:"Noor test@example.invalid",onderwerp:"Vraag",actie:"Reageer",beoordeling:"reply_needed",id:"private",body:"geen mailbody",factuur:false},{afzender:"Nieuws",onderwerp:"Reclame",beoordeling:"informational"}],
  facturen:[{leverancier:"Leverancier",vervalt:"2026-12-28",status:"unknown",iban:"NL00BANK0123456789"},{leverancier:"Later",vervalt:"2027-01-01",status:"unknown"}],
  afval:[]};
assert.equal(phonicBron(snapshot,{categorie:"agenda",periode:"vandaag"},false,nu).beschikbaar,false);
const agenda=phonicBron(snapshot,{categorie:"agenda",periode:"vandaag"},true,nu);assert.deepEqual(agenda.items,[{titel:"Gesprek",datum:"2026-12-28",tijd:"19:30"}]);
const taken=phonicBron(snapshot,{categorie:"taken",periode:"vandaag"},true,nu);assert.equal(taken.items.length,1);assert(!JSON.stringify(taken).includes("private"));
const mail=phonicBron(snapshot,{categorie:"mail",periode:"vandaag"},true,nu);assert.equal(mail.items.length,1);assert(!JSON.stringify(mail).includes("@"));assert(!JSON.stringify(mail).includes("mailbody"));
assert.equal(phonicBron(snapshot,{categorie:"facturen",periode:"vandaag"},true,nu).items.length,1);
assert.equal(phonicBron(snapshot,{categorie:"afval",periode:"open"},true,nu).beschikbaar,false);
assert.equal(phonicBron(snapshot,{categorie:"agenda",periode:"vandaag"},true,new Date("2026-12-29T10:00Z")).beschikbaar,false);
const more={...snapshot,taken:Array.from({length:50},(_,i)=>({titel:"Taak "+i+"x".repeat(300),datum:"2026-12-28",afgehandeld:false}))};
const bound=phonicBron(more,{categorie:"taken",periode:"vandaag"},true,nu);assert.equal(bound.items.length,8);assert.equal(bound.overige,42);assert(JSON.stringify(bound).length<4500);
zetPhonicState({state:"connecting",active:true,armed:false});assert(isPhonicActief());
zetPhonicState({state:"idle",active:false,armed:false});assert(!isPhonicActief());
const routes=[];globalThis.fetch=async (url,options)=>{routes.push(url);assert(url.startsWith("/native/phonic/"));assert.equal(options.cache,"no-store");return Response.json({ok:true});};
await phonicPost("start",{account:"test@example.invalid"});await phonicPost("tool",{account:"test@example.invalid",id:"1",output:agenda});await phonicPost("stop",{account:"test@example.invalid"});assert.deepEqual(routes,["/native/phonic/start","/native/phonic/tool","/native/phonic/stop"]);
const native=readFileSync(new URL("../src-tauri/src/phonic_audio.m",import.meta.url),"utf8");
assert(native.includes("requiresOnDeviceRecognition=YES"));assert(native.includes("supportsOnDeviceRecognition"));
assert(native.includes("wss://api.phonic.ai/v1/sts/ws"));assert(native.includes("micFrames.length>=640"));
assert(native.includes("self.ready&&!p.ending")||native.includes("p.ready&&!p.ending"));
const live=readFileSync(new URL("../components/PhonicLive.tsx",import.meta.url),"utf8");
assert(!/fetch\(["']\/api\//.test(live));assert(!live.includes("vraagHermes("));
console.log("Phonic: uit bij start, lokale accountkeuze, budget en reset, read-only bronfilters, 20ms PCM, geen extra cloud-API, lokale wake-word: OK");

const {parsePhonicBilling,phonicBillingDisplay}=await import("../lib/phonic-billing.ts");
const billing={fromEmail:"billing@phonic.ai",sourceMessageId:"fictief-phonic-1",subject:"Monthly credit balance",receivedAt:"2026-12-28T08:00:00Z",body:"Your credits will reset on January 1, 2027.\nRemaining balance: $12.45"};
const notice=parsePhonicBilling(billing);assert.equal(notice.reset,"2027-01-01");assert.equal(notice.balance,12.45);
assert.equal(parsePhonicBilling({...billing,fromEmail:"billing@phony-phonic.ai"}),undefined);
assert.equal(parsePhonicBilling({...billing,body:"Buy credits for $30. Click here."}),undefined);
assert.equal(phonicBillingDisplay([notice],new Date("2026-12-31T12:00:00Z")).balance,12.45);
assert.equal(phonicBillingDisplay([notice],new Date("2027-01-01T00:00:00Z")).balance,undefined);
assert(phonicBillingDisplay([notice],new Date("2027-01-01T00:00:00Z")).passed);
const fresh=parsePhonicBilling({...billing,sourceMessageId:"fictief-phonic-2",receivedAt:"2027-01-01T01:00Z",body:"Your monthly credits have been reset.\nAvailable credits: $30.00"});
assert.equal(fresh.balance,30);assert(fresh.resetConfirmed);
assert.equal(phonicBillingDisplay([notice,fresh],new Date("2027-01-01T01:00Z")).balance,30);
console.log("Phonic billingmail: alleen exacte provider-domeinen, expliciete USD/absolute datum, resetweergave en geen verruiming van veiligheidslimiet: OK");
