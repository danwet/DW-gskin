import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
const dir=mkdtempSync(join(tmpdir(),'focus-speaker-real-'));
let server,chrome,socket;
try {
 const stubs={
 './AppProvider':"export const useApp=()=>({desktop:true,account:{email:'fixture@example.invalid'}})",
 '@/lib/use-brede-instellingen':"export const useBredeInstellingen=()=>true",
 './NotificationsBell':"export const NotificationsBell=()=>null",
 '@/components/AgentTeamPopup':"export const AgentTeamPopup=()=>null",
 './use-notificaties':"export const useNotificaties=()=>({gemist:[],nieuw:[]})",
 './WeatherChip':"export const WeatherChip=()=>null",
 '@/lib/sam-melding':"let M=false,Q=[];const L=new Set;const notify=()=>L.forEach(f=>f());window.setQueue=v=>{Q=v;notify()};window.setMuted=v=>{M=v;notify()};window.toggles=0;export const leesSamMute=()=>M,leesSamMuteAandacht=()=>Q.length>0,leesSamMuteAandachtSleutels=()=>Q,abonneerSamMute=f=>{L.add(f);return()=>L.delete(f)},zetSamMute=v=>{M=v;window.toggles++;notify()}",
 './achtergrond-poll':"export const abonneerSchermLock=f=>{window.lock=f;f(false);return()=>{}}"
 };
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {TopBar} from './components/TopBar';window.fetch=async (url,opt)=>{if(url!=='/native/office'||JSON.parse(opt.body).action!=='assignment_attention')throw Error('unexpected network');return Response.json({available:true,awaiting:false,awaitingRefs:[]})};window.attention=(refs,account='fixture@example.invalid')=>window.dispatchEvent(new CustomEvent('gskin:assignment-attention',{detail:{account,available:true,awaiting:refs.length>0,awaitingRefs:refs}}));createRoot(document.getElementById('root')).render(<TopBar hideWeather/>);`;
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'synthetic'}:undefined);b.onLoad({filter:/.*/,namespace:'synthetic'},a=>({contents:stubs[a.path],loader:'tsx'}));}}]});
 const css=readFileSync('app/globals.css');const html='<!doctype html><meta charset=utf-8><link rel=stylesheet href=/fixture.css><div class=focus-settings><aside></aside><main class=focus-settings-workspace><div id=root></div></main></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 await wait('!!document.querySelector("[data-sam-mute=native]")');
 const blink='!!document.querySelector(".focus-mute-meldingen")';const click=()=>js('document.querySelector("[data-sam-mute=native]").click()');
 await js('window.attention(["2026-9001"],"other@example.invalid")');assert.equal(await js(blink),false);
 await js('window.attention(["2026-9001"])');await wait(blink);
 assert.match(await js('document.querySelector("[data-sam-mute=native]").getAttribute("aria-label")'),/wacht op jouw antwoord/);
 await click();await wait(blink);assert.equal(await js('window.toggles'),0);
 await js('window.setQueue(["result"])');await wait(blink);await click();await js('window.setQueue([])');await wait(blink);
 await js('window.attention([])');await wait('!'+blink);await click();await wait('document.querySelector("[data-sam-mute=native]").getAttribute("aria-pressed")==="true"');assert.equal(await js('window.toggles'),1);
 await js('window.setQueue(["ordinary"])');await wait(blink);await click();await wait('!'+blink);assert.equal(await js('window.toggles'),1);
 console.log('Actual TopBar + native attention hook: wrong owner ignored, genuine answer stays red after click and speech queue delivery, real resolution clears, ordinary acknowledgement preserved.');
}finally{socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
