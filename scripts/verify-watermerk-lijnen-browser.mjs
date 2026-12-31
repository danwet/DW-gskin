import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import sharp from 'sharp';
const dir=mkdtempSync(join(tmpdir(),'focus-watermerk-lijn-'));
let server,chrome,socket;
try {
 const css=readFileSync('app/globals.css'),logo=readFileSync('public/dw-mark.png'),svg=readFileSync('public/atelier-lijnen-rust.svg','utf8'),minimal=readFileSync('app/minimal.css');
 const html='<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><link rel=stylesheet href=/fixture.css><style>body{margin:0}#fixture{isolation:isolate;width:100vw;height:100vh;background:var(--page);--gskin2-watermerk-ondergrens:180px}.fixture-tiles{width:100%;height:100%;background:#697c91}</style><style id="proef-override"></style><div class="atelier gskin2-dashboard" id="fixture"><div class="focus-kaart focus-kaart-achtergrond" data-laag="kaart" data-gereed="true" data-actief="true" data-vector="true"><div class="focus-kaart-canvas"><div class="fixture-tiles"></div></div><div class="focus-kaart-sluier"></div></div><div class="gskin2-watermerk"></div><main><div class="atelier-hero" style="height:180px;box-sizing:border-box"><div class="gskin2-hero-heading"><h1>Focus <em>Studio</em></h1></div><div id="gskin-briefing-lijnen" class="atelier-hero-lijnen"><button class="gskin-briefing-spraak" data-lijnstatus="rust">'+svg+'</button></div></div></main></div>';
 server=createServer((req,res)=>{if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else if(req.url==='/dw-mark.png'){res.writeHead(200,{'Content-Type':'image/png'});res.end(logo)}else if(req.url==='/minimal.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(minimal)}else if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await wait('!!document.querySelector(".gskin-briefing-spraak svg")');
 const screenshot=async()=>{const p=await cdp('Page.captureScreenshot',{format:'png'});return sharp(Buffer.from(p.data,'base64')).removeAlpha().raw().toBuffer({resolveWithObject:true});};
 const contrast=(a,b,x1,x2,y1,y2)=>{let sum=0;for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++){let i=(y*a.info.width+x)*a.info.channels;for(let c=0;c<3;c++)sum+=Math.abs(a.data[i+c]-b.data[i+c]);}return sum;};
 const cssOverride=async value=>{await js('document.querySelector("#proef-override").textContent='+JSON.stringify(value));await new Promise(r=>setTimeout(r,80));return screenshot();};
 const baseline='.gskin2-watermerk::before{opacity:.24!important;padding-bottom:0!important;mask-size:contain!important}';
 const blank='.gskin2-watermerk::before{opacity:0!important}.gskin-briefing-spraak svg{opacity:0!important}';
 const status=()=>js(`(()=>{const l=document.querySelector('.gskin2-watermerk'),s=document.querySelector('.gskin-briefing-spraak svg');return {logo:getComputedStyle(l,'::before').opacity,wave:getComputedStyle(s).opacity,logoBox:getComputedStyle(l,'::before').width,logoTop:getComputedStyle(l,'::before').top,logoHeight:parseFloat(getComputedStyle(l,'::before').height)+parseFloat(getComputedStyle(l,'::before').paddingBottom),logoMask:getComputedStyle(l,'::before').maskSize,waveBox:[s.getBoundingClientRect().width,s.getBoundingClientRect().height],mask:getComputedStyle(s).maskImage}})()`);
 for(const theme of ['light','dark'])for(const actief of [false,true]){
  await js(`document.documentElement.classList.toggle('dark',${theme==='dark'});document.querySelector('#fixture').style.setProperty('--page','${theme==='dark'?'#22232c':'#f1f2f5'}');document.querySelector('.focus-kaart-achtergrond').dataset.actief='${actief}'`);
  const base=await cssOverride(blank),earlier=await cssOverride(baseline),beforeStatus=await status(),next=await cssOverride(''),afterStatus=await status();
  assert.equal(afterStatus.logo,'0.4');assert.equal(afterStatus.wave,'0.38');assert.equal(beforeStatus.logoBox,afterStatus.logoBox);assert.equal(beforeStatus.logoTop,afterStatus.logoTop);assert(Math.abs(afterStatus.logoHeight-beforeStatus.logoHeight-1)<.01);assert.equal(afterStatus.logoMask,'100% 100%');assert.deepEqual(beforeStatus.waveBox,afterStatus.waveBox);assert.equal(beforeStatus.mask,afterStatus.mask);
  const dw0=contrast(earlier,base,15,320,18,190),dw1=contrast(next,base,15,320,18,190),wave0=contrast(earlier,base,480,810,50,175),wave1=contrast(next,base,480,810,50,175);
  assert(dw0>0&&dw1/dw0>1.52&&dw1/dw0<1.79,JSON.stringify({theme,actief,dw0,dw1}));assert(wave0>0&&wave0===wave1,'wave pixels must remain unchanged');
  // Compare strong ink pixels, not total area: the broad DW mark and thin
  // waveform strokes naturally occupy very different pixel counts.
  const p95=(image,x1,x2,y1,y2)=>{const vals=[];for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++){let i=(y*image.info.width+x)*image.info.channels,v=0;for(let c=0;c<3;c++)v+=Math.abs(image.data[i+c]-base.data[i+c]);if(v>3)vals.push(v);}vals.sort((a,b)=>a-b);return vals[Math.floor((vals.length-1)*.95)];};
  const logoInk=p95(next,15,320,18,190),waveInk=p95(next,480,810,50,175);assert(logoInk/waveInk>.62&&logoInk/waveInk<1.18,JSON.stringify({theme,actief,logoInk,waveInk}));
  for(const [fase,opacity] of [['gereed','0.94'],['denkt','0.86'],['luistert','0.78'],['spreekt','1']]){await js(`document.querySelector('.gskin-briefing-spraak').dataset.lijnstatus='${fase}'`);assert.equal((await status()).wave,opacity);}
  await js("document.querySelector('.gskin-briefing-spraak').dataset.lijnstatus='rust'");
  console.log(theme,actief?'active map':'rest','pixel contrast DW',Math.round(dw1/dw0*100)+'%, wave',Math.round(wave1/wave0*100)+'%, strong logo/wave ink',logoInk+'/'+waveInk,'geometry and speech states unchanged.');
 }
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait('innerWidth===390');assert.equal((await status()).wave,'0.3');assert.equal(await js('getComputedStyle(document.querySelector(".gskin2-watermerk")).display'),'none');
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
