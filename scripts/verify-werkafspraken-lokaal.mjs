import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const root=new URL("../",import.meta.url).href;
registerHooks({resolve(specifier,context,next){const p=context.parentURL??"";if(p.startsWith(root)&&!p.includes("/node_modules/")&&/^(\.\.?\/)/.test(specifier)&&!/\.[a-zA-Z0-9]+$/.test(specifier))return next(specifier+".ts",context);return next(specifier,context);}});
const { gezamenlijkeWerkafspraken, leesWerkafsprakenVoorHermes, synchroniseerWerkafspraken, MAX_WERKAFSPRAKEN }=await import("../lib/werkafspraken-lokaal.ts");
const regel={id:"fictief_1",tekst:"Gebruik Nederlands in fictieve testgesprekken.",status:"pending"};
const tekst="# Werkafspraken\n\n## Fictieve regels\n- Regel één blijft precies staan.\n";
const tijd=()=>Math.floor(Date.now()/1000);
const maak=(regels=[],canonical=undefined)=>({regels,melding:"",canonical:canonical===undefined?{werkafspraken:tekst,bijgewerkt:tijd()}:canonical});
assert.equal(gezamenlijkeWerkafspraken(maak()),tekst);
assert.equal(gezamenlijkeWerkafspraken(maak([],null)),null);
assert(gezamenlijkeWerkafspraken(maak([regel],null)).includes(regel.tekst));assert(gezamenlijkeWerkafspraken(maak([regel],null)).includes("opgeslagen persoonlijke serverafspraken zijn niet bereikbaar"));
assert(gezamenlijkeWerkafspraken(maak([regel])).startsWith(tekst));assert(gezamenlijkeWerkafspraken(maak([regel])).includes(regel.tekst));
let al=tekst+"+ "+regel.tekst.toUpperCase();assert.equal(gezamenlijkeWerkafspraken(maak([regel],{werkafspraken:al,bijgewerkt:tijd()})),al);
assert.equal(gezamenlijkeWerkafspraken(maak([regel],{werkafspraken:"x".repeat(MAX_WERKAFSPRAKEN),bijgewerkt:tijd()})),null);
const calls=[];let staat=maak();let online=true,conflict=false;
const mock=async(u,o)=>{
  const body=o.body?JSON.parse(o.body):null;calls.push({u,method:o.method,body,headers:o.headers});
  if(u==="/native/werkafspraken/list")return Response.json(staat);
  if(u==="/native/werkafspraken/migrate")return Response.json(staat);
  if(u==="/native/werkafspraken/confirmed"){
    staat={...staat,canonical:{werkafspraken:body.werkafspraken,bijgewerkt:tijd()},regels:staat.regels.map(r=>body.ids.includes(r.id)?{...r,status:"synced"}:r)};return Response.json(staat);
  }
  if(u==="/api/persoonlijke-instructies/automatisch"){
    assert(o.headers["x-focus-account"].endsWith("@example.invalid"));
    if(!online)return new Response(null,{status:503});
    if(o.method==="GET")return Response.json({werkafspraken:tekst,bijgewerkt:null});
    if(conflict)return new Response(null,{status:409});
    assert(!JSON.stringify(body).includes("account"));
    return Response.json({werkafspraken:tekst+body.regels.map(r=>"- "+r.tekst).join("\n"),bevestigd:body.regels.map(r=>r.id),bijgewerkt:null});
  }
  throw Error("fixture onverwacht endpoint: "+u);
};
// Native timestamp is explicitly Unix seconds; fresh data should not refresh server.
assert.equal(await leesWerkafsprakenVoorHermes("fresh@example.invalid",{verstuur:mock}),tekst);assert.deepEqual(calls.map(x=>x.u),["/native/werkafspraken/list"]);
calls.length=0;staat=maak([regel],{werkafspraken:tekst,bijgewerkt:tijd()-3600});online=false;
const offline=await leesWerkafsprakenVoorHermes("offline@example.invalid",{verstuur:mock});assert(offline.includes(regel.tekst));assert(offline.startsWith(tekst));
assert.equal(calls.filter(x=>x.u.startsWith("/api/")).length,1);calls.length=0;
assert.equal(await leesWerkafsprakenVoorHermes("offline@example.invalid",{verstuur:mock}),offline);assert.equal(calls.filter(x=>x.u.startsWith("/api/")).length,0,"No repeat cloud I/O during outage");
// New local rules function even without canonical, but no fallback document is uploaded.
stateFirst: {staat=maak([regel],null);calls.length=0;const eerste=await leesWerkafsprakenVoorHermes("first@example.invalid",{verstuur:mock});assert(eerste.includes(regel.tekst));assert(!calls.some(x=>x.u.endsWith("confirmed")));assert(!calls.some(x=>x.u.startsWith("/api/")&&x.method==="POST"));}
// Confirm strict canonical, then post only the small pending rule and acknowledge exact IDs.
stateSync: {staat=maak([regel]);online=true;conflict=false;calls.length=0;const res=await synchroniseerWerkafspraken("sync@example.invalid",{verstuur:mock});assert(res.online);assert.equal(res.lokaal.regels[0].status,"synced");assert.equal(calls.filter(x=>x.u.endsWith("confirmed")).at(-1).body.ids[0],regel.id);assert.equal(calls.find(x=>x.u.startsWith("/api/")&&x.method==="POST").body.regels[0].tekst,regel.tekst);assert.equal(gezamenlijkeWerkafspraken(res.lokaal),tekst+"- "+regel.tekst);}
stateConflict: {staat=maak([regel]);conflict=true;calls.length=0;const res=await synchroniseerWerkafspraken("conflict@example.invalid",{verstuur:mock,alleenPending:true});assert(!res.online);assert.equal(staat.regels[0].status,"pending");assert(!calls.some(x=>x.u.endsWith("confirmed")));}
console.log("Werkafspraken: lokaal + canoniek, tijdseenheden, offline, begrensde sync, CAS-conflict houdt wachtrij, geen dubbele regels: OK");
