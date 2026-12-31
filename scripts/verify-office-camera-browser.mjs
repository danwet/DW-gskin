import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Real shared office scene with fictional labels; no account or external data.
const dir=mkdtempSync(join(tmpdir(),'focus-office-camera-'));
let server,chrome,socket;
try {
 const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Scene from './components/HermesOfficeScene';createRoot(document.getElementById('root')).render(<Scene people={[{role:'onderzoek',name:'Scout',working:false},{role:'sam',name:'Sam',working:false}]} compact/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false});
 const html='<!doctype html><meta charset=utf-8><style>body{margin:0;height:200vh}#root{width:800px;margin:20px auto}.relative{position:relative}.overflow-hidden{overflow:hidden}</style><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--enable-unsafe-swiftshader','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1024,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const wait=async expression=>{for(let i=0;i<150;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await delay(80);}throw Error('timeout '+expression+' DOM '+await js('document.body?.innerText+" canvas="+document.querySelectorAll("canvas").length')); };
 await cdp('Runtime.enable');const old=socket.onmessage;socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')console.error(m.params.exceptionDetails.exception?.description);old(e)};await wait('[...document.querySelectorAll("span")].some(e=>e.textContent.startsWith("Scout ·"))');
 const point=async name=>js(`(()=>{const e=[...document.querySelectorAll('span')].find(e=>e.textContent.startsWith(${JSON.stringify(name+' ·')}));const b=e.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
 const canvas=await js('(()=>{const b=document.querySelector("canvas").getBoundingClientRect();return [b.x,b.y,b.width,b.height]})()');
 const center=[canvas[0]+canvas[2]/2,canvas[1]+canvas[3]/2];
 const pointer=async (type,x,y,button='left',buttons=0,modifiers=0)=>cdp('Input.dispatchMouseEvent',{type,x,y,button,buttons,modifiers});
 const drag=async(dx,dy,button='left',modifiers=0)=>{await pointer('mousePressed',...center,button,button==='right'?2:1,modifiers);await pointer('mouseMoved',center[0]+dx,center[1]+dy,button,button==='right'?2:1,modifiers);await pointer('mouseReleased',center[0]+dx,center[1]+dy,button,0,modifiers);await delay(1500)};
 const initial=await point('Scout'),samInitial=await point('Sam');
 await drag(90,30);const moved=await point('Scout'),samMoved=await point('Sam');
 assert(moved[0]-initial[0]>35&&moved[1]-initial[1]>10,JSON.stringify({initial,moved}));
 assert(samMoved[0]-samInitial[0]>20,'pan should move the whole scene in the same direction');
 await cdp('Input.dispatchMouseEvent',{type:'mouseWheel',x:center[0],y:center[1],deltaX:55,deltaY:0});await delay(500);const swiped=await point('Scout');assert(swiped[0]<moved[0]-10,'horizontal trackpad scroll pans');
 // Pan toward the Scout label before zooming. Cursor-directed zoom preserves
 // the label's position much better than the old center-only zoom.
 const cBefore=await point('Scout');const dx=center[0]+110-cBefore[0],dy=center[1]-25-cBefore[1];await drag(dx*.8,dy*.8);const before=await point('Scout'),other=await point('Sam');
 assert(Math.abs(before[0]-center[0])>60,'cursor zoom must be tested away from center');
 assert(before[0]>canvas[0]&&before[0]<canvas[0]+canvas[2]&&before[1]>canvas[1]&&before[1]<canvas[1]+canvas[3],'Scout is in viewport after pan');
 const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
 for(let i=0;i<3;i++){await cdp('Input.dispatchMouseEvent',{type:'mouseWheel',x:before[0],y:before[1],deltaX:0,deltaY:-90});await delay(100);}
 await delay(800);const after=await point('Scout'),otherAfter=await point('Sam');assert(distance(before,after)<35,JSON.stringify({before,after}));assert(distance(after,otherAfter)>distance(before,other)*1.1,'zoom increases visual separation');
 const oldDelta=[otherAfter[0]-after[0],otherAfter[1]-after[1]];await drag(45,0,'right');const rotated=await point('Scout'),rotatedSam=await point('Sam');assert(distance(oldDelta,[rotatedSam[0]-rotated[0],rotatedSam[1]-rotated[1]])>5,'right-drag preserves rotation');
 console.log('Office: real shared scene left drag, horizontal swipe, pointer zoom and right rotation verified.',JSON.stringify({initial,moved,swiped,before,after,rotated}));
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
