import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Real shared document provider/portal, fictional long content; no account or API.
const dir=mkdtempSync(join(tmpdir(),'focus-newsy-archive-'));
let server,chrome,socket;
try {
 const stamp=Math.floor(Date.now()/1000),photo='https://images.cdn.nos.nl/fixture.webp';
 const row=(id,offset,title,foto=null)=>({id:id.repeat(64),titel:title,bron:'NOS',url:'https://nos.nl/artikel/123-'+id,samenvatting:'Fictieve RSS-beschrijving '+title,stamp:stamp-offset,foto});
 const first=row('a',100,'Nieuwste bericht',photo),second=row('b',200,'Eerder bericht'),older=row('c',86400*2,'Ouder bericht');
 const archivePages={first:{items:[first,second],nextCursor:second.stamp+':'+second.id},older:{items:[older],nextCursor:null}};
 const requests=[];
 const source=readFileSync('components/GskinVooruitzicht.tsx','utf8');assert(source.includes('["persoonlijk", "newsy", "x", "replies", "dm"]'));assert(source.includes('["persoonlijk", "newsy"]'));assert(source.includes('<NewsyArchief'));
 const bundle=await build({stdin:{contents:`import React,{useRef,useState} from 'react';import {createRoot} from 'react-dom/client';import {GskinDocumentvel} from './components/GskinDocumentvel';import {NewsyArchief} from './components/NewsyArchief';function Test(){const ref=useRef(null);const [native,setNative]=useState(true),[visible,setVisible]=useState(true);window.newsy={setNative,setVisible};return <GskinDocumentvel bestemming={ref} actief><div className='gskin2-columns' data-links-weg='true'><div style={{position:'relative',height:650,width:800,marginLeft:90,marginTop:30}}><div ref={ref} id='bestemming' style={{position:'absolute',inset:0,pointerEvents:'none'}}/><div style={{position:'relative',width:420}}><NewsyArchief account="fixture@example.invalid" key={String(native)} native={native} zichtbaar={visible}/></div><div className='komend-as' style={{position:'absolute',bottom:0,height:1}}/></div></div></GskinDocumentvel>}createRoot(document.getElementById('root')).render(<Test/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^\.\/(AgentInbox|NewMailSheet|AtelierList)$|^@\/lib\/achtergrond-poll$/},a=>({path:a.path,namespace:'synthetic'}));b.onLoad({filter:/.*/,namespace:'synthetic'},a=>({contents:a.path.includes('AgentInbox')?'export const useInbox=()=>({items:[]})':a.path.includes('NewMailSheet')?'export const DoorstuurMail=()=>null':a.path.includes('achtergrond-poll')?'export const abonneerSchermLock=f=>{window.lockNewsy=f;f(false);return ()=>{}}':'export const Panel=()=>null',loader:'tsx'}));}}]});
 const css=readFileSync('app/globals.css');const html='<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/native/specialisten/nieuwsarchief'||req.url==='/api/work-bridge'){let raw='';req.on('data',x=>raw+=x);req.on('end',()=>{const p=JSON.parse(raw);requests.push({path:req.url,p});const data=p.cursor?archivePages.older:archivePages.first;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/api/work-bridge'?{resultaat:data}:data));});}else if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data: https://images.cdn.nos.nl;connect-src 'self'"});res.end(html)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1523,900','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 await wait('document.querySelectorAll(".newsy-rij").length===2');
 let imageRequests=0;socket.addEventListener("message",e=>{const m=JSON.parse(e.data);if(m.method==="Fetch.requestPaused"){imageRequests++;void cdp("Fetch.fulfillRequest",{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:"Content-Type",value:"image/png"}],body:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+s7v0AAAAASUVORK5CYII="});}});
 await cdp("Fetch.enable",{patterns:[{urlPattern:"https://images.cdn.nos.nl/*",requestStage:"Request"}]});requests.length=0;await cdp("Page.reload");
 await wait('document.querySelectorAll(".newsy-rij").length===2&&document.querySelector(".newsy-rij img")?.naturalWidth===1');assert(imageRequests>=1);if(process.env.FOCUS_NEWSY_PROOF_DIR){const result=await cdp('Page.captureScreenshot',{format:'png'});writeFileSync(join(process.env.FOCUS_NEWSY_PROOF_DIR,'newsy-list.png'),Buffer.from(result.data,'base64'));}

 assert.equal(requests.length,1);assert.deepEqual(requests[0],{path:'/native/specialisten/nieuwsarchief',p:{account:'fixture@example.invalid',cursor:null}});
 assert.match(await js('document.querySelector(".newsy-rij").textContent'),/Nieuwste bericht.*Fictieve RSS-beschrijving/);
 assert.equal(await js('[...document.querySelectorAll(".newsy-rij")].map(b=>b.textContent.includes("bericht")) .every(Boolean)'),true);
 await js('document.querySelector(".newsy-rij").click()');await wait('!!document.querySelector(".newsy-document")');
 assert.match(await js('document.querySelector(".newsy-document").textContent'),/Nieuwste bericht.*Fictieve RSS-beschrijving.*Bewaarde RSS-beschrijving.*Lees het volledige artikel op NOS/);
 assert.equal(await js('document.querySelector(".newsy-document a").getAttribute("href")'),first.url);
 await wait('document.querySelector(".newsy-document img")?.naturalWidth===1');if(process.env.FOCUS_NEWSY_PROOF_DIR){const result=await cdp('Page.captureScreenshot',{format:'png'});writeFileSync(join(process.env.FOCUS_NEWSY_PROOF_DIR,'newsy-detail.png'),Buffer.from(result.data,'base64'));}
 await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');await wait('!document.querySelector(".newsy-document")');
 await js('[...document.querySelectorAll("button")].find(b=>b.textContent==="Oudere berichten").click()');await wait('document.querySelectorAll(".newsy-rij").length===3');assert.equal(requests[1].p.cursor,archivePages.first.nextCursor);
 await js('window.dispatchEvent(new CustomEvent("gskin:newsy-archive-updated",{detail:{account:"other@example.invalid"}}))');assert.equal(requests.length,2);
 await js('window.dispatchEvent(new CustomEvent("gskin:newsy-archive-updated",{detail:{account:"fixture@example.invalid"}}))');await wait('document.querySelectorAll(".newsy-rij").length===2');assert.equal(requests.length,3);
 await js('window.lockNewsy(true)');await wait('document.querySelectorAll(".newsy-rij").length===0');assert.equal(requests.length,3);
 await js('window.newsy.setNative(false)');await wait('document.querySelectorAll(".newsy-rij").length===2');assert.equal(requests.length,4);assert.deepEqual(requests[3],{path:'/api/work-bridge',p:{capability:'newsy-archive',cursor:null}});
 await js('window.newsy.setVisible(false)');await wait('document.querySelectorAll(".newsy-rij").length===0');assert.equal(requests.length,4);
 console.log('Actual Newsy UI: X-independent tab wiring, chronological cached cards, source excerpt in actual OpenUI document, original NOS link, paginated local read, owner update/lock, web encrypted archive request shape. No paid calls, live app or actual external media: valid thumbnail/detail image was synthetically intercepted.');
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
