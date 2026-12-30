import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Actual voice-first WebSamLijnen, local synthetic PCM stream and mocked
// authenticated responses. No actual microphone, provider or private data.
const dir=mkdtempSync(join(tmpdir(),'focus-mobile-work-call-'));
const wav=Buffer.alloc(44+16000*2);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
const audio={mime:'audio/wav',base64:wav.toString('base64')};
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{MobieleSam}from'./components/MobieleSam';window.calls=[];window.aborts=0;window.fetchOriginal=window.fetch.bind(window);window.fetch=(url,opts)=>{if(url!=='/api/work-bridge')return window.fetchOriginal(url,opts);const op=JSON.parse(opts.body);window.calls.push({op,credentials:opts.credentials,method:opts.method});return new Promise((resolve,reject)=>{let timer;const cancel=()=>{clearTimeout(timer);window.aborts++;reject(new Error('aborted'));};opts.signal.addEventListener('abort',cancel,{once:true});timer=setTimeout(()=>{opts.signal.removeEventListener('abort',cancel);if(!opts.signal.aborted)resolve(Response.json(op.capability==='status'?{resultaat:{online:true,capabilities:['status','hermes-audio','audio','voice-session']}}:op.capability==='voice-session'?{resultaat:{actief:op.action==='start'}}:{resultaat:{vraag:'Fictieve gesproken test',antwoord:'Lokale proef',audio:${JSON.stringify(audio)}}},{status:op.capability==='status'&&window.fixtureDenied?401:200}));},op.capability==='status'||op.capability==='voice-session'?10:(window.fixtureDelay||180));});};createRoot(document.getElementById('root')).render(<MobieleSam owner="fixture@example.invalid"/>);`;
let server,chrome,socket;
try{
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,logLevel:'silent'});
 const assets=new Map([['/atelier-lijnen.svg',readFileSync('public/atelier-lijnen.svg')],['/atelier-lijnen-rust.svg',readFileSync('public/atelier-lijnen-rust.svg')],['/phonic-mobile-pcm.js',readFileSync('public/phonic-mobile-pcm.js')]]);
 const html=`<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width, initial-scale=1'><div id=root></div><pre id=result>running</pre><script>
 window.micCalls=0;window.micDeny=true;Object.defineProperty(navigator,'audioSession',{value:{type:'auto'}});window.streams=[];window.syntheticContexts=[];
 Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
  window.micCalls++;
  if(window.micDeny)throw Error('fixture denied');
  const c=new AudioContext(),d=c.createMediaStreamDestination(),osc=c.createOscillator(),gain=c.createGain();window.syntheticContexts.push(c);window.streams.push(d.stream);
  osc.connect(gain);gain.connect(d);gain.gain.setValueAtTime(0,c.currentTime);osc.frequency.value=230;osc.start();
  await c.resume();const t=c.currentTime;gain.gain.setValueAtTime(0,t);gain.gain.setValueAtTime(.14,t+.35);gain.gain.setValueAtTime(0,t+1.05);
  setTimeout(()=>{try{osc.stop()}catch{}void c.close().catch(()=>{});},2600);
  return d.stream;
 }}});
 </script><script src=/fixture.js></script><script>
 const wait=async(f)=>{for(let i=0;i<600;i++){if(f())return;await new Promise(r=>setTimeout(r,25))}throw Error('timeout '+f)};
 const fab=()=>document.querySelector('.mobiele-sam-knop'),dialog=()=>document.querySelector('.mobiele-sam-gesprek'),hang=()=>dialog().querySelector('[aria-label="Ophangen"]'),retry=()=>[...dialog().querySelectorAll('button')].find(b=>b.textContent.includes('Opnieuw verbinden'));
 const allStopped=()=>window.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'));
 (async()=>{
  await wait(()=>fab());if(window.calls.length||window.micCalls)throw Error('unexpected background call');
  window.fixtureDenied=true;fab().click();await wait(()=>retry());if(window.micCalls||window.calls.length!==1||window.calls[0].credentials!=='same-origin')throw Error('auth gate bypassed');
  window.fixtureDenied=false;retry().click();await wait(()=>dialog().textContent.includes('Microfoon niet beschikbaar'));if(window.micCalls!==1||window.calls.filter(c=>c.op.capability==='status').length!==2)throw Error('mic denial failed');
  window.micDeny=false;window.fixtureDelay=2000;retry().click();await wait(()=>window.calls.some(c=>c.op.capability==='hermes-audio'));
  const speaker=dialog().querySelector('[aria-label="Luidsprekerstand aan (voorkeur)"]'),mute=dialog().querySelector('[aria-label="Microfoon dempen"]');if(!speaker||!mute||speaker.parentElement.firstElementChild!==speaker||speaker.parentElement.lastElementChild!==mute)throw Error('wrong control placement');speaker.click();await wait(()=>speaker.getAttribute('aria-pressed')==='true');const request=window.calls.find(c=>c.op.capability==='hermes-audio');if(!/^[a-f0-9]{32}$/.test(request.op.sessie)||!window.calls.some(c=>c.op.capability==='voice-session'&&c.op.action==='start'&&c.op.sessie===request.op.sessie))throw Error('voice session not bound');if(!request.op.spraak||request.method!=='POST'||request.credentials!=='same-origin'||atob(request.op.audio.base64).slice(0,4)!=='RIFF'||!allStopped())throw Error('invalid authenticated voice turn');
  hang().click();await wait(()=>!dialog().open&&window.aborts>0&&allStopped()&&navigator.audioSession.type==='auto'&&window.calls.some(c=>c.op.capability==='voice-session'&&c.op.action==='end'&&c.op.sessie===request.op.sessie));await new Promise(r=>setTimeout(r,350));if(dialog().open||window.calls.filter(c=>c.op.capability==='hermes-audio').length!==1)throw Error('late response reopened call');
  window.fixtureDelay=180;fab().click();await wait(()=>window.calls.filter(c=>c.op.capability==='hermes-audio').length===2);await wait(()=>dialog().textContent.includes('Sam spreekt'));if(navigator.audioSession.type!=='play-and-record')throw Error('default receiver mode');await wait(()=>window.micCalls>=4);window.dispatchEvent(new Event('pagehide'));await wait(()=>!dialog().open&&allStopped());
  document.getElementById('result').textContent='PASS';
 })().catch(e=>document.getElementById('result').textContent='FAIL '+e);
 </script>`;
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(assets.has(req.url)){res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript':'image/svg+xml'});res.end(assets.get(req.url))}else if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--window-size=390,844','--mute-audio','--no-first-run','--disable-background-networking','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0];const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params)=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});let result='running';for(let i=0;i<450&&result==='running';i++){await new Promise(r=>setTimeout(r,100));const r=await cdp('Runtime.evaluate',{expression:'document.getElementById("result")?.textContent??"running"',returnByValue:true});result=r.result.value;}
 assert.equal(result,'PASS');console.log('Existing mobile call modal: no background call; owner auth gate and mic denial; explicit canonical PCM via same-origin; hangup cancels late reply, playback+follow-up and pagehide stop tracks.');
}finally{socket?.close();chrome?.kill();server?.close();await new Promise(r=>setTimeout(r,500));try{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}}
