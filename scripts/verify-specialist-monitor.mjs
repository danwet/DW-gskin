import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['lib/specialist-monitor.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {startSpecialisten,verschuldigd,nieuweMonitorKlok,SPECIALIST_INTERVAL,SPECIALIST_LOCKED_INTERVAL,geldigeSpecialistMelding}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
assert.equal(SPECIALIST_INTERVAL.nieuws,600000);
assert.equal(SPECIALIST_INTERVAL.route,300000);assert.equal(SPECIALIST_LOCKED_INTERVAL.nieuws,1800000);assert.equal(SPECIALIST_LOCKED_INTERVAL.route,900000);
const clock=nieuweMonitorKlok();
assert.deepEqual(verschuldigd(clock,1000,false),[]);
assert.deepEqual(verschuldigd(clock,1000,true),['nieuws','route']);
clock.nieuws=clock.route=1000;
assert.deepEqual(verschuldigd(clock,300999,true),[]);
assert.deepEqual(verschuldigd(clock,301000,true),['route']);
assert.deepEqual(verschuldigd(clock,601000,true),['nieuws','route']);assert.deepEqual(verschuldigd(clock,601000,true,true),[]);assert.deepEqual(verschuldigd(clock,901000,true,true),['route']);assert.deepEqual(verschuldigd(clock,1801000,true,true),['nieuws','route']);
const win=new EventTarget(),doc=new EventTarget();let handle=0;
win.setTimeout=()=>++handle;
globalThis.window=win;globalThis.document=doc;
const oldClear=globalThis.clearTimeout;globalThis.clearTimeout=()=>{};
let time=1000,visible=true,enabled=true,announce=true,locked=true;
const requests=[],meld=[],pending=[];
const notification=role=>({id:role+'-fixture',tekst:'Fictieve bevestigde melding',bron:role==='nieuws'?'nieuws-monitor':'verkeer-monitor',maxLeeftijdMs:300000});
assert.equal(geldigeSpecialistMelding(notification('nieuws'),'nieuws'),true);
assert.equal(geldigeSpecialistMelding(notification('nieuws'),'route'),false);
assert.equal(geldigeSpecialistMelding({...notification('nieuws'),tekst:'x'.repeat(1201)},'nieuws'),false);
let deferRoute=false;
const fetcher=async(url,opt)=>{
  if(url==='/native/screen-lock')return new Response(JSON.stringify({locked}));
  const p=JSON.parse(opt.body);requests.push(p);
  assert.equal(url,'/native/specialisten/poll');
  if(deferRoute&&p.role==='route'){return await new Promise(resolve=>pending.push(resolve))}
  return new Response(JSON.stringify({alerts:[notification(p.role)]}));
};
const setLock=value=>{locked=value;const e=new Event('gskin:screen-lock');e.detail={locked:value};win.dispatchEvent(e)};
const tick=()=>doc.dispatchEvent(new Event('visibilitychange'));
const flush=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
let stop=startSpecialisten('a@example.invalid',{enabled:()=>enabled,announce:()=>announce,meld:a=>meld.push({account:'a',...a}),fetcher,now:()=>time,visible:()=>visible});
await flush();assert.equal(requests.length,2,'locked local specialists prepare their initial round');assert.equal(meld.length,1);assert.equal(requests.find(r=>r.role==='route').announce,false);requests.length=0;meld.length=0;time+=300000;tick();await flush();assert.equal(requests.length,0,'locked cadence is slower');time+=600000;tick();await flush();assert.equal(requests.length,1);assert.equal(requests[0].role,'route');assert.equal(requests[0].announce,false);assert.equal(meld.length,0);requests.length=0;meld.length=0;
visible=false;setLock(false);await flush();assert.equal(requests.length,0);
visible=true;enabled=false;tick();await flush();assert.equal(requests.length,0);
enabled=true;tick();await flush();assert.deepEqual(requests.map(r=>r.role),['nieuws','route']);
assert(meld.every(m=>m.account==='a'&&m.bron==='nieuws-monitor'));assert.equal(meld.length,1);
tick();await flush();assert.equal(requests.length,2); // same clock, no duplicate call
time+=300000;tick();await flush();assert.equal(requests.at(-1).role,'route');assert.equal(requests.length,3);
time+=300000;announce=false;tick();await flush();assert.equal(requests.length,5);assert.equal(requests.at(-1).announce,false);assert.equal(meld.length,1);
announce=true;deferRoute=true;time+=300000;tick();await flush();assert.equal(pending.length,1);
setLock(true);pending.shift()(new Response(JSON.stringify({alerts:[notification('route')]})));await flush();assert.equal(meld.length,1); // mode transition race suppressed
setLock(false);time+=300000;tick();await flush();assert(pending.length>=1);
stop();
for(const resolve of pending.splice(0))resolve(new Response(JSON.stringify({alerts:[notification('route')]})));
await flush();assert(meld.every(m=>m.account==='a')); // abandoned response cannot cross account
const prior=requests.length;deferRoute=false;
stop=startSpecialisten('b@example.invalid',{enabled:()=>enabled,announce:()=>true,meld:a=>meld.push({account:'b',...a}),fetcher,now:()=>time,visible:()=>visible});
await flush();assert(requests.slice(prior).every(r=>r.account==='b@example.invalid'));assert(meld.some(m=>m.account==='b'));assert(meld.every(m=>m.bron==='nieuws-monitor'));assert(requests.filter(r=>r.role==='route').every(r=>r.announce===false));
stop();
// Native mode mirrors the actual toggle independently of visibility, and
// never sends unlocked news source polls from the frontend.
const configs=[],nativePolls=[];
const nativeFetch=async(url,opt)=>{
 if(url==='/native/screen-lock')return new Response(JSON.stringify({locked}));
 const p=JSON.parse(opt.body);
 if(url==='/native/specialisten/config'){configs.push(p);return new Response(null,{status:204});}
 nativePolls.push(p);return new Response(JSON.stringify({status:'actueel',alerts:[]}));
};
visible=false;locked=false;enabled=true;time+=60_000;
stop=startSpecialisten('c@example.invalid',{nativeNews:true,enabled:()=>enabled,announce:()=>false,meld:()=>{},fetcher:nativeFetch,now:()=>time,visible:()=>visible});
await flush();assert.deepEqual(configs,[{account:'c@example.invalid',enabled:true}]);assert.equal(nativePolls.length,0);
visible=true;tick();await flush();assert.deepEqual(nativePolls.map(p=>p.role),['route']);
time+=600_000;tick();await flush();assert(nativePolls.every(p=>p.role==='route'));
enabled=false;visible=false;time+=15_000;tick();await flush();assert.deepEqual(configs.at(-1),{account:'c@example.invalid',enabled:false});
stop();globalThis.clearTimeout=oldClear;
console.log('Specialisten: 10/5m intervallen, lock, hidden, uitgeschakeld, geen dubbele poll, stille Filemon-verzameling, geen generieke spraak, accountwissel en vertraagde response geslaagd.');
