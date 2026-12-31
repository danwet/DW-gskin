import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
const dir=mkdtempSync(join(tmpdir(),'focus-agent-compact-'));
let server,chrome,socket;
try {
 const profiles=[
 {role:'route',name:'Fixture Verkeer',working:false,monitor:{last_attempt:1798723200,last_success:1798723200,last_source:1798723200,source_fresh:true,interval_minutes:10},last_assignment:{status:'geslaagd',tijd:1798723200,kind:'bronronde'},review:{status:'goedgekeurd',tijd:1798723300}},
 {role:'nieuws',name:'Fixture Nieuws',working:false,monitor:{last_attempt:1798723200,last_success:1798723200,last_source:1798723200,source_fresh:true,interval_minutes:10}},
 {role:'mail',name:'Fixture Stale',working:false,monitor:{last_attempt:1798723800,last_success:1798723200,last_source:1798723200,source_fresh:false,interval_minutes:10},review:{status:'bron_niet_beschikbaar',tijd:1798723900}},
 {role:'betalingen',name:'Fixture Missing',working:false,monitor:{last_attempt:0,last_source:0,interval_minutes:10}},
 {role:'onderzoek',name:'Fixture Scout',working:true,task:'Onderzoek loopt'},
 {role:'ontwerp',name:'Fixture Eigen naam',working:false,pending:{count:1,since:1798723200,context_expired:false}}
 ];
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {AgentTeamPopup} from './components/AgentTeamPopupDesktop';import {officeBron} from './lib/office-presentatie';window.fullSource=officeBron(${JSON.stringify(profiles[0])});createRoot(document.getElementById('root')).render(<div data-topbar-rij style={{margin:24}}><AgentTeamPopup/></div>);`;
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^\.\/(AppProvider|OfficeTeamStatus|HermesOfficeScene)$|^@\/lib\/(phonic-live|achtergrond-poll)$/},a=>({path:a.path,namespace:'synthetic'}));b.onLoad({filter:/.*/,namespace:'synthetic'},a=>({contents:a.path.includes('AppProvider')?'export const useApp=()=>({desktop:true,account:{email:"fixture@example.invalid"}})':a.path.includes('OfficeTeamStatus')?'export const useOfficeTeamStatus=()=>({data:{profiles:'+JSON.stringify(profiles)+',register_available:true,pending_available:true},error:null})':a.path.includes('HermesOfficeScene')?'export default function S(){return <div data-fixture-office style={{height:160}}>Fictief kantoorbeeld</div>}':a.path.includes('phonic-live')?'export const usePhonicState=()=>({state:"idle"})':'export const abonneerSchermLock=()=>()=>{}',loader:'tsx',resolveDir:process.cwd()}));}}]});
 const css=readFileSync('app/globals.css');const html='<!doctype html><meta charset=utf-8><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 await wait('!!document.querySelector("button[aria-label=Agents]")');
 const pos=await js(`(()=>{const b=document.querySelector('button[aria-label=Agents]').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`);await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...pos,button:'left',clickCount:1});await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...pos,button:'left',clickCount:1});
 await wait('!!document.querySelector("[role=dialog][aria-label=Agents] [data-fixture-office]")');
 const first=await js(`(()=>{const d=document.querySelector('[role=dialog][aria-label=Agents]'),o=d.querySelector('[data-fixture-office]');return {first:o.parentElement.firstElementChild===o,header:!!d.querySelector('header'),title:d.getAttribute('aria-label'),visible:d.textContent.includes('actief · lokaal verbonden'),table:!!d.textContent.includes('Laatste opdracht')}})()`);assert.deepEqual(first,{first:true,header:false,title:'Agents',visible:false,table:true});
 const row=async name=>js(`(()=>{const d=document.querySelector('[role=dialog][aria-label=Agents]');const label=[...d.querySelectorAll('strong')].find(x=>x.textContent===${JSON.stringify(name)});return [...label.parentElement.parentElement.children].map(c=>c.textContent)})()`);
 const route=await row('Fixture Verkeer'),news=await row('Fixture Nieuws');assert.deepEqual(route.slice(0,2),['Fixture VerkeerVerkeer','In rustIngericht']);assert.deepEqual(news.slice(0,2),['Fixture NieuwsNieuws','In rustIngericht']);assert.match(route[2],/Geslaagd/);assert.match(route[3],/Sam-controle.*Goedgekeurd/);
 const stale=await row('Fixture Stale');assert.match(stale[1],/Laatste poging.*Bron niet actueel/);assert.doesNotMatch(stale[1],/Bronronde|Bronstand/);assert.match(stale[3],/Bron niet beschikbaar/);
 const missing=await row('Fixture Missing');assert.match(missing[1],/Nog geen bevestigde bronstand.*Wacht op eerste bronronde/);
 const working=await row('Fixture Scout');assert.match(working[1],/Onderzoek looptIngericht/);assert.match(working[2],/Bezig/);
 const pending=await row('Fixture Eigen naam');assert.match(pending[2],/Wacht op mij/);assert.deepEqual(pending.slice(0,2),['Fixture Eigen naamOntwerp','In rustIngericht']);
 const full=await js('window.fullSource');assert.equal(full.length,2);assert.match(full[0],/^Bronronde /);assert.match(full[1],/^Bronstand .*actueel$/);
 await js(`document.documentElement.classList.add('dark')`);assert.equal(await js(`document.querySelector('[role=dialog][aria-label=Agents] [data-fixture-office]').parentElement.firstElementChild.hasAttribute('data-fixture-office')`),true);await js(`document.querySelector('button[aria-label="Agents sluiten"]').click()`);await wait(`!document.querySelector('[role=dialog][aria-label=Agents]')`);
 console.log('Compact popup real DOM: office first without heading/status row; accessible dialog name and table preserved; fresh source metadata hidden, stale/missing + last assignment/check remain, custom labels preserved; detailed Settings source helper unchanged.');
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
