import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,existsSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,extname} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import sharp from 'sharp';
const out=resolve(process.argv[2]||'');assert(existsSync(join(out,'index.html')),'Give built offline fixture directory');
const server=createServer((req,res)=>{try{
 const path=resolve(out,'.'+new URL(req.url,'http://127.0.0.1').pathname);if(path!==out&&!path.startsWith(out+'/'))throw Error();
 const file=statSync(path).isDirectory()?join(path,'index.html'):path;
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.wasm':'application/wasm'}[extname(file)]||'application/octet-stream';
 res.setHeader('Content-Type',mime);res.end(readFileSync(file));
}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=mkdtempSync(join(tmpdir(),'focus-paletchrome-'));
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const proc=spawn(chrome,['--headless','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1024,768','about:blank'],{stdio:'ignore'});let socket;
try{
 const path=join(profile,'DevToolsActivePort');for(let i=0;!existsSync(path)&&i<100;i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(path,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map;
 socket.onmessage=event=>{const m=JSON.parse(event.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);m.error?cb.reject(m.error):cb.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value};
 await cdp('Emulation.setDeviceMetricsOverride',{width:1024,height:768,deviceScaleFactor:1,mobile:false});
 await cdp('Page.navigate',{url:'http://127.0.0.1:'+server.address().port});
 let ready=false;
 for(let i=0;i<120;i++){if(await js('window.probeReady===true&&window.probeState().loaded')){ready=true;break;}await new Promise(r=>setTimeout(r,100))}
 assert(ready,'Cesium offline raster loaded');
 const shot=async(name)=>{await new Promise(r=>setTimeout(r,650));const s=await cdp('Page.captureScreenshot',{format:'png'});const b=Buffer.from(s.data,'base64');writeFileSync(join(out,name+'.png'),b);return sharp(b).removeAlpha().raw().toBuffer()};
 const a=await shot('straat-origineel');
 await js('setProbe(true,false)');const light=await shot('straat-light');
 await js('setProbe(true,true)');const dark=await shot('straat-dark');assert.equal(await js('probeState().contrast'),-.68);
 await js('setProbe(false,true)');const rest=await shot('straat-herstel');
 // Route primitives are composited *after* imagery: exact solid pixels remain.
 const counts=b=>{const target=[[73,185,255],[255,155,54],[255,69,69]],n=[0,0,0];for(let i=0;i<b.length;i+=3)for(let k=0;k<3;k++)if(target[k].every((x,j)=>Math.abs(x-b[i+j])<=3))n[k]++;return n};
 const colors=counts(a);console.log('Route pixel counts original/light/dark',colors,counts(light),counts(dark));
 assert(colors.every(x=>x>20),'Each route color visible');
 for(const b of [light,dark])for(let i=0;i<3;i++)assert(Math.abs(counts(b)[i]-colors[i])<Math.max(20,colors[i]*.05),'Route colors unchanged');
 const mean=b=>b.reduce((n,x)=>n+x,0)/b.length;console.log('Mean raster original/light/dark',mean(a),mean(light),mean(dark));
 assert(mean(dark)<mean(light)*.75,'Dark map materially darker');
 let differences=0;for(let i=0;i<a.length;i++)if(a[i]!==rest[i])differences++;
 assert(differences<a.length*.015,'Exact original imagery restored except negligible raster scheduling');
 console.log('Offline Cesium GPU proof passed:',out);
}finally{socket?.close();proc.kill();server.close();await new Promise(r=>setTimeout(r,300));rmSync(profile,{recursive:true,force:true})}
