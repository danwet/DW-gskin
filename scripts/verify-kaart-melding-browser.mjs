import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
const dir=mkdtempSync(join(tmpdir(),'focus-kaart-melding-'));
let server,chrome,socket;
try {
 const bundle=await build({stdin:{contents:`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {FocusKaartMelding,useKaartMelding} from './components/FocusKaartMelding';const bericht='Ik kon geen voldoende actuele en nauwkeurige Mac-locatie bepalen. Controleer of locatievoorzieningen aanstaan en Focus toestemming heeft. Ik raad je locatie niet.';function Test(){const {melding,zet,sluit}=useKaartMelding();const [actief,actiefZet]=useState(true);window.proef={nieuw:()=>zet(bericht),noop:()=>zet(v=>v),wissen:()=>zet(''),actief:actiefZet,inhoud:melding.tekst};return <div className='focus-kaart' data-actief={actief} data-gereed={true} style={{position:'relative',width:'898px',height:'260px'}}><div className='focus-kaart-canvas' onClick={()=>window.kaartKlik=(window.kaartKlik||0)+1}/>{actief&&melding.tekst&&!melding.gesloten&&<FocusKaartMelding tekst={melding.tekst} onClose={sluit}/>}</div>}createRoot(document.getElementById('root')).render(<Test/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false});
 const css=readFileSync('app/globals.css');const html='<!doctype html><meta charset=utf-8><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 const sel='.focus-kaart-melding';
 const visible=()=>wait('!!document.querySelector("'+sel+'")');const hidden=()=>wait('!document.querySelector("'+sel+'")');
 await wait('!!window.proef');
 for(const theme of ['light','dark']){
  await js(`document.documentElement.classList.toggle('dark',${theme==='dark'});window.proef.nieuw()`);await visible();
  const geom=await js(`(()=>{const t=document.querySelector('${sel}'),s=t.querySelector('[role=status]'),b=t.querySelector('button');const tr=t.getBoundingClientRect(),sr=s.getBoundingClientRect(),br=b.getBoundingClientRect();return {text:s.textContent,right:tr.right-br.right,gap:br.left-sr.right,w:br.width,h:br.height,rows:sr.height,overflow:t.scrollWidth>t.clientWidth,x:br.x+br.width/2,y:br.y+br.height/2,hit:document.elementFromPoint(br.x+br.width/2,br.y+br.height/2)?.closest('button')===b}})()`);
  assert.match(geom.text,/Ik raad je locatie niet/);assert(geom.hit&&geom.w===24&&geom.h===24&&geom.gap>=9&&geom.right<=16&&geom.rows>30&&!geom.overflow,JSON.stringify(geom));
  const {x,y}=geom;await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await hidden();assert.match(await js('window.proef.inhoud'),/Ik raad je locatie niet/,'dismiss only UI');const clicks=await js('window.kaartKlik||0');await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await wait('window.kaartKlik==='+String(clicks+1));
  await js('window.proef.noop();window.proef.actief(false)');await hidden();await js('window.proef.actief(true)');await hidden();
  await js('window.proef.nieuw()');await visible();await js('window.proef.wissen()');await hidden();
  console.log(theme,'wrap, right-hand circle hit, close, unchanged status, same new error reappears.');
 }
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
