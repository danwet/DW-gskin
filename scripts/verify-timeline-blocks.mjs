import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const css=readFileSync('app/globals.css','utf8');
const base=css.match(/^\.atelier \{[\s\S]*?\n\}/m)?.[0],dark=css.match(/^\.dark \.atelier \{[^}]+\}/m)?.[0];
assert(base&&dark);
const section=css.slice(css.indexOf('  .komend-stam {'),css.indexOf('  .komend-dag {',css.indexOf('  .komend-stam {')));
const lavender=css.match(/--atelier-lavendel:\s*([^;]+);/)?.[1],pages=[...css.matchAll(/--page:\s*([^;]+);/g)].slice(0,2).map(m=>m[1]);assert(lavender&&pages.length===2);
const dir=mkdtempSync(join(tmpdir(),'timeline-blocks-')),file=join(dir,'fixture.html');
const panel=(theme,page)=>`<section class="${theme}" style="--page:${page}"><div class="atelier fixture"><div class="komend-groep"><button class="komend-label focus-ring" aria-expanded="false"><span>Afval</span><strong>Groene bak</strong></button><span class="komend-stam" style="left:77px;height:46px;bottom:-46px"></span></div><div class="komend-groep" style="left:210px"><button class="komend-label focus-ring" aria-expanded="true"><span>Betaling</span><strong>€ 42,00</strong></button></div></div></section>`;
writeFileSync(file,`<!doctype html><meta charset="utf-8"><style>:root{--atelier-lavendel:${lavender};--font-geist:Arial}body{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:12px}button{border:0;appearance:none} .fixture{position:relative;height:112px;padding:14px} .komend-groep{position:absolute;width:154px} ${base}${dark} @media(min-width:1024px){${section}}</style><body>${panel('light',pages[0])}${panel('dark',pages[1])}</body>`);
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const proc=spawn(chrome,['--headless','--mute-audio','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(dir,'profile'),'--window-size=1280,380','about:blank'],{stdio:'ignore'});let socket;
try{
 const path=join(dir,'profile','DevToolsActivePort');for(let i=0;!existsSync(path)&&i<100;i++)await new Promise(r=>setTimeout(r,80));const port=readFileSync(path,'utf8').trim().split('\n')[0];
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);m.error?cb.reject(m.error):cb.resolve(m.result)}};const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value};
 await cdp('Page.navigate',{url:pathToFileURL(file).href});for(let i=0;i<100;i++){if(await js('!!document.querySelector(".dark .komend-label")'))break;await new Promise(r=>setTimeout(r,30))}
 const values=await js(`(()=>{const cv=document.createElement('canvas'),ctx=cv.getContext('2d',{willReadFrequently:true});cv.width=cv.height=1;function rgb(c){ctx.clearRect(0,0,1,1);ctx.fillStyle=c;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3)}return [...document.querySelectorAll('.komend-label')].map(e=>{const s=getComputedStyle(e),child=getComputedStyle(e.querySelector('strong')),category=getComputedStyle(e.querySelector('span')),r=e.getBoundingClientRect();return {background:rgb(s.backgroundColor),foreground:rgb(s.color),strong:rgb(child.color),category:rgb(category.color),x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,radius:s.borderRadius}})})()`);
 function l(rgb){return rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)}
 const contrast=(a,b)=>(Math.max(l(a),l(b))+.05)/(Math.min(l(a),l(b))+.05);
 for(const v of values){assert.equal(v.w,154);assert(v.h>=44&&v.h<=55);assert.equal(v.radius,'6px');assert.deepEqual(v.foreground,v.strong);assert.notDeepEqual(v.category,v.strong);assert(contrast(v.background,v.foreground)>4.5&&contrast(v.background,v.category)>4.5,JSON.stringify(v));assert(contrast(v.background,v.category)<contrast(v.background,v.strong));}
 assert.deepEqual(values[0].background,[80,88,135]);assert.deepEqual(values[0].foreground,[255,255,255]);
 assert.deepEqual(values[2].background,[194,199,238]);assert.deepEqual(values[2].foreground,[41,42,51]);
 assert.notDeepEqual(values[0].background,values[1].background);assert.notDeepEqual(values[2].background,values[3].background);
 const hover=[];
 for(const n of [0,2]){
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:values[n].x,y:values[n].y});
  const v=await js(`(()=>{const e=document.querySelectorAll('.komend-label')[${n}],s=getComputedStyle(e),cv=document.createElement('canvas'),ctx=cv.getContext('2d',{willReadFrequently:true});cv.width=cv.height=1;function rgb(c){ctx.clearRect(0,0,1,1);ctx.fillStyle=c;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3)}return {bg:rgb(s.backgroundColor),small:rgb(getComputedStyle(e.querySelector('span')).color)}})()`);
  assert.notDeepEqual(v.bg,values[n].background);assert(contrast(v.bg,v.small)>4.5);hover.push(contrast(v.bg,v.small).toFixed(2));
 }
 await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
 const out=process.env.TIMELINE_PREVIEW;
 if(out){const shot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1280,height:150,scale:1}});writeFileSync(out,Buffer.from(shot.data,'base64'));}
 console.log('Timeline rendered: light/dark, 154px width, preserved radius; text contrast',values.map(v=>contrast(v.background,v.foreground).toFixed(2)).join(', '),'category contrast',values.map(v=>contrast(v.background,v.category).toFixed(2)).join(', '),'hover',hover.join(', '));
}finally{socket?.close();proc.kill();await new Promise(r=>setTimeout(r,250));rmSync(dir,{recursive:true,force:true})}
