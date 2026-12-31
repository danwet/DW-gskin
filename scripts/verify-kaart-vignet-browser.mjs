import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import sharp from 'sharp';
const dir=mkdtempSync(join(tmpdir(),'focus-kaart-vignet-'));
let server,chrome,socket;
try {
 const css=readFileSync('app/globals.css');
 const html='<!doctype html><meta charset=utf-8><link rel=stylesheet href=/fixture.css><style>body{margin:0}#fixture{isolation:isolate;width:100vw;height:100vh;background:var(--page)}.fixture-tiles{width:100%;height:100%;background:#697c91}</style><div class="gskin2-dashboard" id="fixture"><div class="focus-kaart focus-kaart-achtergrond" data-laag="kaart" data-gereed="true" data-actief="true" data-vector="true"><div class="focus-kaart-canvas"><div class="fixture-tiles"></div></div><div class="focus-kaart-sluier"></div></div></div>';
 server=createServer((req,res)=>{if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await wait('!!document.querySelector(".focus-kaart-sluier")');
 const screenshot=async()=>{const p=await cdp('Page.captureScreenshot',{format:'png'});return sharp(Buffer.from(p.data,'base64')).removeAlpha().raw().toBuffer({resolveWithObject:true});};
 const pixel=(image,x,y)=>{const i=(y*image.info.width+x)*image.info.channels;return Array.from(image.data.slice(i,i+3));};
 const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));const sel='.focus-kaart-achtergrond';
 const variant=async(straat,actief,baseline)=>{await js(`(()=>{const e=document.querySelector('${sel}');e.dataset.laag='${straat?'kaart':'satelliet'}';e.dataset.actief='${actief}';for(const [k,v] of Object.entries({'--kaart-top-vignet-sterk':'${straat?'12%':'7%'}','--kaart-top-vignet-zacht':'${straat?'21%':'14%'}','--kaart-top-vignet-einde':'${straat?'34%':'25%'}'})){if(${baseline})e.style.setProperty(k,v);else e.style.removeProperty(k);}})()`);await new Promise(r=>setTimeout(r,80));return screenshot();};
 for(const theme of ['light','dark']){
  await js(`document.documentElement.classList.toggle('dark',${theme==='dark'});document.querySelector('#fixture').style.setProperty('--page','${theme==='dark'?'#22232c':'#f1f2f5'}')`);
  const page=theme==='dark'?[34,35,44]:[241,242,245];
  const earlier=await variant(true,true,true),next=await variant(true,true,false);
  assert.equal(await js('getComputedStyle(document.querySelector(".focus-kaart-sluier")).pointerEvents'),'none');assert.equal(await js('getComputedStyle(document.querySelector(".focus-kaart-canvas")).pointerEvents'),'auto');
  const a=pixel(earlier,530,130),b=pixel(next,530,130);assert(dist(b,page)<dist(a,page)*.85,JSON.stringify({theme,a,b,page}));
  assert.deepEqual(pixel(earlier,530,400),pixel(next,530,400),'centre unchanged');assert.deepEqual(pixel(earlier,530,720),pixel(next,530,720),'bottom unchanged');
  const idle=await variant(true,false,false);assert.equal(await js('getComputedStyle(document.querySelector(".focus-kaart-sluier")).opacity'),'0');const idleBefore=await variant(true,false,true);assert(idle.data.equals(idleBefore.data),'rest pixels unchanged');
  const sat=await variant(false,true,false),satBefore=await variant(false,true,true);assert(sat.data.equals(satBefore.data),'satellite pixels unchanged');
  console.log(theme,'header map-to-page contrast',Math.round(dist(a,page)),'→',Math.round(dist(b,page)),'with middle/bottom/rest/satellite exact unchanged.');
 }
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
