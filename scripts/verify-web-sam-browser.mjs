import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Actual voice-first WebSamLijnen, local synthetic PCM stream and mocked
// authenticated responses. No actual microphone, provider or private data.
const dir=mkdtempSync(join(tmpdir(),'focus-web-sam-voice-'));
const wav=Buffer.alloc(44+16000*2);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
const audio={mime:'audio/wav',base64:wav.toString('base64')};
const fake=`export class WorkBridgeRequestError extends Error{constructor(reden){super(reden);this.reden=reden;}}
export function useWorkBridgeStatusSnapshot(){return{online:true,meldingenWachten:true}}
export function useWorkBridgeStatus(){return{online:true,checking:false,capabilities:['hermes','hermes-audio','audio','kaart-laag'],refresh:async()=>{}}}
export function workBridgeRequest(op,signal){window.calls.push(op);return new Promise((resolve,reject)=>{let timer;const cancel=()=>{clearTimeout(timer);window.aborts++;reject(new Error('aborted'));};signal.addEventListener('abort',cancel,{once:true});timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);if(!signal.aborted)resolve({antwoord:'Lokale proef',...(op.capability==='hermes-audio'?{vraag:'Fictieve gesproken test'}:{}),...(op.spraak?{audio:${JSON.stringify(audio)}}:{}),kaart:{laag:'verkeer'}})},window.fixtureDelay||180);});}`;
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{WebSamLijnen}from'./components/WebSamLijnen';import{WebSamMuteKnop}from'./components/SamMuteKnop';window.calls=[];window.aborts=0;window.mapCalls=[];window.addEventListener('gskin:kaart-bedien',e=>{window.mapCalls.push({actie:e.detail.opdracht.actie,waarde:e.detail.opdracht.waarde});e.detail.antwoord({beschikbaar:true});});createRoot(document.getElementById('root')).render(<><WebSamMuteKnop account="fixture@example.invalid"/><WebSamLijnen account="fixture@example.invalid" stemming="rust"/></>);`;
let server,chrome,socket;
try{
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'synthetic-bridge',setup(b){b.onResolve({filter:/work-web-bridge-client$/},()=>({path:'bridge',namespace:'fixture'}));b.onResolve({filter:/WebSamLijnen\.css$/},()=>({path:'css',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='bridge'?fake:'export {}',loader:'js',resolveDir:process.cwd()}));}}]});
 const assets=new Map([['/atelier-lijnen.svg',readFileSync('public/atelier-lijnen.svg')],['/atelier-lijnen-rust.svg',readFileSync('public/atelier-lijnen-rust.svg')],['/phonic-mobile-pcm.js',readFileSync('public/phonic-mobile-pcm.js')]]);
 const html=`<!doctype html><meta charset=utf-8><div id=root></div><pre id=result>running</pre><script>
 window.micCalls=0;window.micDeny=true;window.streams=[];window.syntheticContexts=[];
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
 const wait=async(f)=>{for(let i=0;i<320;i++){if(f())return;await new Promise(r=>setTimeout(r,25))}throw Error('timeout '+f)};
 const line=()=>document.querySelector('.gskin-briefing-spraak');const mute=()=>document.querySelector('[data-sam-mute=web]');
 const btn=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(t));
 const allStopped=()=>window.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'));
 const ask=async(t)=>{await wait(()=>document.querySelector('input'));const i=document.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,t);i.dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>!document.querySelector('button[type=submit]').disabled);document.querySelector('button[type=submit]').click();await wait(()=>document.querySelector('.focus-web-sam-antwoord')?.textContent==='Lokale proef');};
 (async()=>{
  await wait(()=>line()&&mute());if(!mute().querySelector('.focus-mute-meldingen'))throw Error('actual pending did not blink');line().click();await wait(()=>btn('Geluid aan'));
  if(document.querySelector('input')||window.micCalls||window.calls.length||mute().getAttribute('aria-pressed')!=='true')throw Error('muted click started mic or forced text');
  btn('Typ een vraag').click();await ask('Vraag een');
  if(window.calls[0].spraak!==false||window.calls[0].capability!=='hermes'||window.micCalls)throw Error('muted text requested speech');
  if(window.mapCalls.length!==1||window.mapCalls[0].actie!=='laag'||window.mapCalls[0].waarde!=='verkeer')throw Error('confirmed map hint not local');
  line().click();await wait(()=>!document.querySelector('.focus-web-sam-inline'));
  mute().click();await wait(()=>mute().getAttribute('aria-pressed')==='false');if(mute().querySelector('.focus-mute-meldingen'))throw Error('unmuted blink');if(window.micCalls)throw Error('mute control started microphone while closed');
  line().click();await wait(()=>document.querySelector('.focus-web-sam-inline')?.textContent.includes('Microfoon niet beschikbaar'));
  if(window.micCalls!==1||window.calls.length!==1||document.querySelector('input'))throw Error('permission denial uploaded or forced text');
  window.micDeny=false;btn('Luister opnieuw').click();await wait(()=>window.calls.length===2);
  const op=window.calls[1],raw=atob(op.audio.base64);if(op.capability!=='hermes-audio'||op.spraak!==true||raw.slice(0,4)!=='RIFF'||raw.length>480044||raw.length<3244||!allStopped())throw Error('auto turn not canonical or mic not stopped');
  await wait(()=>line().dataset.lijnstatus==='spreekt');
  await wait(()=>window.micCalls>=3); // after playback, automatic follow-up listening
  line().click();await wait(()=>!document.querySelector('.focus-web-sam-inline')&&allStopped());
  if(window.calls.length!==2)throw Error('unexpected next turn after hangup');
  window.fixtureDelay=1600;line().click();await wait(()=>window.calls.length===3&&line().dataset.lijnstatus==='denkt');line().click();await wait(()=>window.aborts>=1&&allStopped());await new Promise(r=>setTimeout(r,300));
  if(document.querySelector('.focus-web-sam-inline')||window.mapCalls.length!==2)throw Error('stale map/answer after hangup');
  line().click();await wait(()=>window.micCalls>=5);window.dispatchEvent(new Event('pagehide'));
  await wait(()=>allStopped()&&mute().getAttribute('aria-pressed')==='true'&&!document.querySelector('.focus-web-sam-inline'));
  document.getElementById('result').textContent='PASS';
 })().catch(e=>document.getElementById('result').textContent='FAIL '+e);
 </script>`;
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(assets.has(req.url)){res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript':'image/svg+xml'});res.end(assets.get(req.url))}else if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--mute-audio','--no-first-run','--disable-background-networking','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0];const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params)=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});let result='running';for(let i=0;i<250&&result==='running';i++){await new Promise(r=>setTimeout(r,100));const r=await cdp('Runtime.evaluate',{expression:'document.getElementById("result")?.textContent??"running"',returnByValue:true});result=r.result.value;}
 assert.equal(result,'PASS');console.log('Real Web Sam: muted click no capture/playback or forced text, explicit unmute, denial, automatic synthetic PCM turn, returned WAV, local map hint, follow-up, abort on hangup/pagehide; all tracks stopped.');
}finally{socket?.close();chrome?.kill();server?.close();await new Promise(r=>setTimeout(r,500));try{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}}
