import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['lib/achtergrond-poll.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {startAchtergrondPoll,BESPAAR_INTERVAL}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
let now=1000,seq=0,localReads=0;const timers=new Map();const win=new EventTarget(),doc=new EventTarget();
const realNow=Date.now;Date.now=()=>now;win.setTimeout=(f,delay)=>{const id=++seq;timers.set(id,{f,at:now+delay});return id;};win.clearTimeout=id=>timers.delete(id);
globalThis.window=win;globalThis.document=Object.assign(doc,{visibilityState:'visible',documentElement:{hasAttribute:()=>true}});
globalThis.fetch=async url=>{assert.equal(url,'/native/screen-lock');localReads++;return Response.json({locked:false});};
const flush=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
const advance=async ms=>{const target=now+ms;while(true){const next=[...timers].filter(([,t])=>t.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].f();await flush();}now=target;await flush();};
const lock=v=>win.dispatchEvent(new CustomEvent('gskin:screen-lock',{detail:{locked:v}}));
const calls={agenda:0,inbox:0,taken:0};const stops=[startAchtergrondPoll({normaal:60000,vergrendeld:BESPAAR_INTERVAL.agenda,run:()=>{calls.agenda++}}),startAchtergrondPoll({normaal:180000,vergrendeld:BESPAAR_INTERVAL.inbox,run:()=>{calls.inbox++}}),startAchtergrondPoll({normaal:1800000,vergrendeld:BESPAAR_INTERVAL.taken,run:()=>{calls.taken++}})];await flush();assert.equal(localReads,1);assert.deepEqual(calls,{agenda:1,inbox:1,taken:1});await advance(60000);assert.equal(calls.agenda,2);lock(true);await flush();doc.visibilityState='hidden';await advance(240000);assert.equal(calls.agenda,2);await advance(60000);assert.equal(calls.agenda,3);await advance(540000);assert.equal(calls.inbox,2);assert.equal(calls.taken,1);doc.visibilityState='visible';lock(false);await flush();assert.deepEqual(calls,{agenda:5,inbox:3,taken:2});await advance(60000);assert.equal(calls.agenda,6);assert.equal(localReads,1);for(const stop of stops)stop();Date.now=realNow;console.log('Bespaarstand: één lokale lock-read, 1/5m agenda, 3/15m inbox, 30/60m taken, directe unlock, geen extra cloud-poll.');
// A fresh module simulates startup failure. Three bounded attempts, no
// inferred unlocked state, no extra poll after exhaustion or confirmed state.
const fresh=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64')+'#startup-failure');
Date.now=()=>now;timers.clear();let probeReads=0,unavailable=0,allow=false;const observed=[];
globalThis.fetch=async url=>{assert.equal(url,'/native/screen-lock');probeReads++;return allow?Response.json({locked:false}):new Response('{}',{status:503});};
const unsub=fresh.abonneerSchermLock(x=>observed.push(x),()=>unavailable++);await flush();assert.deepEqual(observed,[]);await advance(500);await advance(1500);assert.equal(probeReads,3);assert.equal(unavailable,1);assert.deepEqual(observed,[]);await advance(60000);assert.equal(probeReads,3);allow=true;fresh.herprobeerSchermLock();await flush();assert.deepEqual(observed,[false]);assert.equal(probeReads,4);fresh.herprobeerSchermLock();await advance(60000);assert.equal(probeReads,4);lock(true);assert.deepEqual(observed,[false,true]);unsub();Date.now=realNow;
console.log('Startup lock: bounded retries, unknown remains fail-closed, explicit recovery, no repeated reads after confirmed state.');
