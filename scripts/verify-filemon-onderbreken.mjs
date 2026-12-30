import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
const root=new URL('../',import.meta.url).href;registerHooks({resolve(s,c,next){if((c.parentURL??'').startsWith(root)&&!(c.parentURL??'').includes('/node_modules/')&&/^(\.\.?\/)/.test(s)&&!/\.[a-zA-Z0-9]+$/.test(s))return next(s+'.ts',c);return next(s,c);}});
const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))};
const w=new EventTarget();globalThis.window=Object.assign(w,{setTimeout,clearTimeout});globalThis.document={documentElement:{hasAttribute:()=>true}};
const {zetSamAccount,isSamAudioSpelend,isSamLokaleSpraakBezig}=await import('../lib/sam-stem.ts');
const {zetPhonicState}=await import('../lib/phonic-live.ts');
const {zetMeldingAccount,speelSamOnderzoeksresultaat,zetSamMute,stopActieveFileMelding,kanStopActieveFileMelding,stopActieveMelding,kanStopActieveMelding}=await import('../lib/sam-melding.ts');
const account='synthetic@example.invalid';storage.set('gskin-phonic-config-v1:'+account,JSON.stringify({enabled:true,delen:true,voice:'sabrina'}));
const bytes=new Uint8Array(44);bytes.set(new TextEncoder().encode('RIFF'));
let hold=true,locked=true;const generated=[],events=[],journal=[];
globalThis.fetch=async(u,o={})=>{
 if(u==='/native/screen-lock')return Response.json({locked});
 if(u==='/native/sam/mute')return Response.json({muted:JSON.parse(o.body).muted});
 if(u==='/native/phonic/melding'){generated.push(JSON.parse(o.body).feiten);return Response.json({voice:'sabrina',audio:Buffer.from(bytes).toString('base64')});}
 if(String(u).startsWith('/native/sam/afspelen?')){events.push('play');return Response.json({ok:true});}
 if(u==='/native/sam/afspeelstatus')return Response.json({status:hold?'spreekt':'klaar',gemiddeld:-20,piek:-10});
 if(u==='/native/phonic/cancel-melding'){events.push('cancel');return Response.json({ok:true});}
 if(u==='/native/sam/stop'){events.push('stop');return Response.json({ok:true});}
 if(u==='/native/office'){journal.push(JSON.parse(o.body));return Response.json({ok:true});}
 if(u==='/native/phonic/start'){events.push('offer');return Response.json({ok:true});}
 throw Error('Onverwacht '+u);
};
const lock=v=>{locked=v;w.dispatchEvent(new CustomEvent('gskin:screen-lock',{detail:{locked:v}}));};
const tick=(ms=80)=>new Promise(r=>setTimeout(r,ms));
const file=(id,bron='verkeer-monitor')=>({id,bron,tekst:'Fictieve file '+id});
const ended=()=>{zetPhonicState({state:'idle',active:false,armed:false});w.dispatchEvent(new CustomEvent('gskin:phonic',{detail:{type:'ended'}}));};
zetSamAccount(account);zetMeldingAccount(account);await tick();lock(false);await tick();
assert.equal(stopActieveFileMelding(account),false,'idle click cannot swallow normal line actions');
speelSamOnderzoeksresultaat(account,file('a'));speelSamOnderzoeksresultaat(account,file('b'));await tick();
assert.equal(kanStopActieveFileMelding(account),true);assert(isSamAudioSpelend());assert.equal(stopActieveFileMelding('other@example.invalid'),false);
assert.equal(stopActieveFileMelding(account),true);assert.equal(isSamAudioSpelend(),false);assert.equal(isSamLokaleSpraakBezig(),false);assert(events.includes('cancel')&&events.includes('stop'));
assert.equal(journal.at(-1).status,'not_delivered');hold=false;ended();await tick(700);assert.deepEqual(generated,['Fictieve file a'],'queued file part must not resume');assert(!journal.some(j=>j.status==='delivered'));
// A future independent file is still permitted and ordinary natural completion counts as delivered.
speelSamOnderzoeksresultaat(account,file('c'));await tick();assert.equal(generated.at(-1),'Fictieve file c');assert.equal(journal.at(-1).status,'delivered');
// Catch-up summary can be interrupted, without re-offering or replay.
await zetSamMute(true);speelSamOnderzoeksresultaat(account,file('d'));speelSamOnderzoeksresultaat(account,file('e'));await tick();await zetSamMute(false);await tick();hold=true;
w.dispatchEvent(new CustomEvent('gskin:phonic',{detail:{type:'melding_toestemming',account}}));ended();await tick(700);assert(kanStopActieveFileMelding(account));
const before=generated.length;assert.equal(stopActieveFileMelding(account),true);assert.equal(isSamAudioSpelend(),false);hold=false;ended();await tick(700);assert.equal(generated.length,before,'no resumed catch-up');
// Explicit traffic research likewise stops, skips the after-speech hook, and remains unheard.
hold=true;let after=false;speelSamOnderzoeksresultaat(account,{...file('f','verkeer'),na:async()=>{after=true;}});await tick();assert(stopActieveFileMelding(account));hold=false;await tick(120);assert.equal(after,false);
// Explicit non-traffic research stops immediately; it remains owed and is
// not marked delivered or played again when the native ending event arrives.
hold=true;let afterNews=false;speelSamOnderzoeksresultaat(account,{id:'news',bron:'nieuws',tekst:'Fictief nieuws',na:async()=>{afterNews=true;}});await tick();assert(isSamAudioSpelend());assert.equal(stopActieveFileMelding(account),false);assert(kanStopActieveMelding(account));assert.equal(stopActieveMelding('other@example.invalid'),false);
const generatedBefore=generated.length;assert.equal(stopActieveMelding(account),true);assert.equal(isSamAudioSpelend(),false);assert.equal(isSamLokaleSpraakBezig(),false);assert.equal(journal.at(-1).status,'not_delivered');hold=false;ended();await tick(700);assert.equal(generated.length,generatedBefore);assert(!afterNews);
// Cancel while a dependent map/preparation step is unresolved; late result
// must not generate audio or continue the task.
let finishPrep;const prep=new Promise(resolve=>{finishPrep=resolve});speelSamOnderzoeksresultaat(account,{id:'prep',bron:'nieuws',tekst:'Fictieve voorbereiding',voorbereid:()=>prep});await tick();assert(kanStopActieveMelding(account));assert(stopActieveMelding(account));finishPrep('Gereed');await tick(700);assert.equal(generated.length,generatedBefore);assert.equal(stopActieveMelding(account),false);
const ui=readFileSync('components/GskinBriefingSpraak.tsx','utf8');assert(ui.indexOf('stopActieveMelding(account)')<ui.indexOf('if (isPhonicActief() || live.screenWaiting)'));assert.match(ui,/Voorlezen gestopt/);
zetMeldingAccount("");zetSamAccount("");
console.log('Automatic speech stop: immediate native cancel+stop, no heard or replay, Filemon parity, explicit research and preparation cancellation');
