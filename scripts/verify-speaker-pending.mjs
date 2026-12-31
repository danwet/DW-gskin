import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const top=readFileSync('components/TopBar.tsx','utf8'),queue=readFileSync('lib/sam-melding.ts','utf8');
assert(top.includes('useAssignmentAttention'));assert(top.includes('wachtBesluit'));assert(top.includes('speakerActie(muted,wachtMeldingen,wachtBesluit)'));
assert(queue.includes('wachtendSpraaksignaal(volgende,{muted,lockKnown:schermKnown,locked:schermLocked,budgetPaused:phonicDagPauze(owner)})'));
assert(queue.includes('!taak.busyRetry&&uitleg==="Sam is nog bezig."'));
const dir=mkdtempSync(join(tmpdir(),'focus-speaker-pending-')),file=join(dir,'fixture.html');
const b=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import {SamMuteKnop} from './components/SamMuteKnop';import {wachtendSpraaksignaal,filterErkendeSignalen,erkendNaKlik,speakerActie} from './lib/speaker-aandacht';const root=createRoot(document.getElementById('root'));let owner='fixture@example.invalid',pending=false,muted=false,locked=false,lockKnown=true,budgetPaused=false,active=false,assignmentWaiting=false,keys=[],ack={owner:'',keys:[]},toggles=0;function render(){const wait=wachtendSpraaksignaal(pending,{muted,locked,lockKnown,budgetPaused});ack=filterErkendeSignalen(ack,owner,keys);const cue=wait&&keys.some(k=>!ack.keys.includes(k));flushSync(()=>root.render(React.createElement(SamMuteKnop,{muted,wacht:cue||assignmentWaiting,besluitWacht:assignmentWaiting,onToggle:()=>{if(speakerActie(muted,cue,assignmentWaiting)==='erken'){ack=erkendNaKlik(ack,owner,keys);}else if(!assignmentWaiting){muted=!muted;toggles++;}render();}})));}window.state=(v={})=>{if('pending' in v)pending=v.pending;if('muted' in v)muted=v.muted;if('locked' in v)locked=v.locked;if('lockKnown' in v)lockKnown=v.lockKnown;if('budgetPaused' in v)budgetPaused=v.budgetPaused;if('active' in v)active=v.active;if('assignmentWaiting' in v)assignmentWaiting=v.assignmentWaiting;if('keys' in v)keys=v.keys;if('owner' in v)owner=v.owner;render();return window.speakerStatus();};window.speakerStatus=()=>({blink:!!document.querySelector('.focus-mute-meldingen'),muted:document.querySelector('button').getAttribute('aria-pressed')==='true',toggles,pending,assignmentWaiting,active});window.click=()=>{document.querySelector('button').click();return window.speakerStatus()};window.state();`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',platform:'browser',write:false,logLevel:'silent',jsx:'automatic'});
writeFileSync(join(dir,'fixture.js'),b.outputFiles[0].text);writeFileSync(file,'<!doctype html><meta charset="utf-8"><div id="root"></div><script src="fixture.js"></script>');
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';const proc=spawn(chrome,['--headless','--mute-audio','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(dir,'profile'),'--window-size=1024,260','about:blank'],{stdio:'ignore'});let socket;
try{
 const path=join(dir,'profile','DevToolsActivePort');for(let i=0;!existsSync(path)&&i<100;i++)await new Promise(r=>setTimeout(r,80));const port=readFileSync(path,'utf8').trim().split('\n')[0];const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);m.error?cb.reject(m.error):cb.resolve(m.result)}};const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value};
 await cdp('Page.navigate',{url:pathToFileURL(file).href});for(let i=0;i<100;i++){if(await js('typeof window.state === "function"'))break;await new Promise(r=>setTimeout(r,30))}
 const state=async(v,blink)=>{const r=await js('window.state('+JSON.stringify(v)+')');assert.equal(r.blink,blink,JSON.stringify(r));return r;};
 await state({assignmentWaiting:true,active:true},true);await state({active:false},true);
 let persistent=await js('window.click()');assert(persistent.blink&&!persistent.muted&&persistent.toggles===0);
 await state({pending:true,keys:['question:1']},true);await state({pending:false,keys:[]},true); // spoken delivered/aborted never removes real decision
 await state({assignmentWaiting:false},false);
 await state({pending:true,keys:['result:1'],active:true},false);await state({active:false},false);
 await state({muted:true},true);
 let r=await js('window.click()');assert(!r.blink&&r.muted&&r.toggles===0&&r.pending&&!r.assignmentWaiting);
 await state({keys:['result:1','result:2']},true);r=await js('window.click()');assert(!r.blink&&r.muted&&r.toggles===0&&r.pending);
 r=await js('window.click()');assert(!r.muted&&r.toggles===1&&r.pending);
 await state({keys:['result:3'],locked:true,lockKnown:true},true);await state({locked:false},false);
 await state({keys:['result:4'],locked:true,lockKnown:false},false);await state({locked:false,budgetPaused:true},true);
 r=await js('window.click()');assert(!r.blink&&!r.muted&&r.pending);
 await state({budgetPaused:false},false);await state({keys:['result:5'],budgetPaused:true},true);
 await state({pending:false,keys:[]},false);
 await state({pending:false,muted:true,locked:true,lockKnown:true,budgetPaused:true,assignmentWaiting:true},true);
 r=await js('window.click()');assert(r.blink&&r.muted&&r.toggles===1);
 await state({assignmentWaiting:false},false);
 await state({owner:'other@example.invalid',pending:true,keys:['result:1'],muted:true},true);
 console.log('Speaker DOM: genuine unanswered decision persists across delivery/abort, click, mute/lock/budget; normal blocked speech and acknowledgement/owner lifecycle preserved.');
}finally{socket?.close();proc.kill();await new Promise(r=>setTimeout(r,250));rmSync(dir,{recursive:true,force:true})}
