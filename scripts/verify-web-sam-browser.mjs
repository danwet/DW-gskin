import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Actual line/header UI with a fake realtime session. The real browser
// PCM/AEAD transport is covered separately by verify-web-phonic-live.mjs.
const dir=mkdtempSync(join(tmpdir(),'focus-web-sam-voice-'));
const fakeStatus=`export function useWorkBridgeStatusSnapshot(){return{online:true,meldingenWachten:true}}export function useWorkBridgeStatus(){return{online:true,checking:false,capabilities:['phonic-live'],refresh:async()=>{}}}`;
const fakeSession=`export function startSamWebGesprek(owner,signal,onFase,onMeter){window.calls.push(owner);window.micCalls++;let ended=false;const stop=()=>{if(ended)return;ended=true;window.stops++;signal.removeEventListener('abort',stop);};signal.addEventListener('abort',stop);onFase('connecting');setTimeout(()=>{if(ended)return;if(window.micDeny){stop();onFase('error','Geef Focus microfoontoegang om te bellen.');}else {onFase('listening');setTimeout(()=>{if(!ended)onFase('speaking');},120);}},40);return{stop,mute(){},speaker(){return false;}};}`;
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{WebSamLijnen}from'./components/WebSamLijnen';import{WebSamMuteKnop}from'./components/SamMuteKnop';window.calls=[];window.stops=0;window.micCalls=0;window.micDeny=true;createRoot(document.getElementById('root')).render(<><WebSamMuteKnop account="fixture@example.invalid"/><WebSamLijnen account="fixture@example.invalid" stemming="rust"/></>);`;
let server,chrome,socket;
try{
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'synthetic-bridge',setup(b){b.onResolve({filter:/work-web-bridge-client$/},()=>({path:'bridge',namespace:'fixture'}));b.onResolve({filter:/work-web-sam-session$/},()=>({path:'session',namespace:'fixture'}));b.onResolve({filter:/WebSamLijnen\.css$/},()=>({path:'css',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='bridge'?fakeStatus:a.path==='session'?fakeSession:'export {}',loader:'js',resolveDir:process.cwd()}));}}]});
 const assets=new Map([['/atelier-lijnen.svg',readFileSync('public/atelier-lijnen.svg')],['/atelier-lijnen-rust.svg',readFileSync('public/atelier-lijnen-rust.svg')],['/phonic-mobile-pcm.js',readFileSync('public/phonic-mobile-pcm.js')]]);
 const html=`<!doctype html><meta charset=utf-8><div id=root></div><pre id=result>running</pre><script src=/fixture.js></script><script>
 const wait=async(f)=>{for(let i=0;i<320;i++){if(f())return;await new Promise(r=>setTimeout(r,25))}throw Error('timeout '+f)};
 const line=()=>document.querySelector('.gskin-briefing-spraak');const mute=()=>document.querySelector('[data-sam-mute=web]');
 const btn=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(t));
 (async()=>{
  await wait(()=>line()&&mute());if(!mute().querySelector('.focus-mute-meldingen'))throw Error('pending cue did not blink');
  line().click();await wait(()=>btn('Geluid aan'));
  if(document.querySelector('input')||window.micCalls||window.calls.length||mute().getAttribute('aria-pressed')!=='true')throw Error('muted click started mic or forced text');
  line().click();await wait(()=>!document.querySelector('.focus-web-sam-inline'));
  mute().click();await wait(()=>mute().getAttribute('aria-pressed')==='false');if(window.micCalls)throw Error('header unmute started microphone');
  line().click();await wait(()=>document.querySelector('.focus-web-sam-inline')?.textContent.includes('microfoontoegang'));
  if(window.micCalls!==1||document.querySelector('input'))throw Error('denied call forced text');
  window.micDeny=false;btn('Opnieuw bellen').click();await wait(()=>line().dataset.lijnstatus==='spreekt');
  line().click();await wait(()=>!document.querySelector('.focus-web-sam-inline')&&window.stops===2);
  if(window.calls.length!==2)throw Error('hidden call after hangup');
  line().click();await wait(()=>line().dataset.lijnstatus==='luistert'||line().dataset.lijnstatus==='spreekt');
  mute().click();await wait(()=>window.stops===3&&mute().getAttribute('aria-pressed')==='true'&&!document.querySelector('.focus-web-sam-inline'));
  mute().click();await wait(()=>mute().getAttribute('aria-pressed')==='false');if(window.calls.length!==3)throw Error('header unmute restarted call');
  line().click();await wait(()=>window.calls.length===4);window.dispatchEvent(new Event('pagehide'));
  await wait(()=>window.stops===4&&mute().getAttribute('aria-pressed')==='true'&&!document.querySelector('.focus-web-sam-inline'));
  document.getElementById('result').textContent='PASS';
 })().catch(e=>document.getElementById('result').textContent='FAIL '+e);
 </script>`;
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(assets.has(req.url)){res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript':'image/svg+xml'});res.end(assets.get(req.url))}else if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--mute-audio','--no-first-run','--disable-background-networking','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0];const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params)=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});let result='running';for(let i=0;i<250&&result==='running';i++){await new Promise(r=>setTimeout(r,100));const r=await cdp('Runtime.evaluate',{expression:'document.getElementById("result")?.textContent??"running"',returnByValue:true});result=r.result.value;}
 assert.equal(result,'PASS');console.log('Real Web Sam UI: muted click and header unmute never auto-call; explicit voice-only call, denial/retry, speaking state, hangup/remute/pagehide stop.');
}finally{socket?.close();chrome?.kill();server?.close();await new Promise(r=>setTimeout(r,500));try{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}}
