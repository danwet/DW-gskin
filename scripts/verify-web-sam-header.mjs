import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Render the real AppShell dashboard/header and WebSamLijnen, not a bespoke
// line-game-only entrypoint. The rest of the dashboard is intentionally absent,
// matching wide web where GskinVooruitzicht is native-only.
const dir=mkdtempSync(join(tmpdir(),'focus-web-sam-header-'));
let server,chrome,socket;
const stubs={
 'next/link':"import React from 'react';export default function Link({href,children,...rest}){return <a href={href} {...rest}>{children}</a>}",
 'next/navigation':"export const usePathname=()=>window.fixturePath;export const useRouter=()=>({push(){}});",
 '@/lib/geluid':"export const ontgrendelGeluid=()=>{};",
 '@/lib/scan-nieuw':"export const startNieuweScan=()=>{};",
 '@/lib/scan-start':"export const startScanMet=()=>{};",
 '@/lib/use-sluier':"export const useSluier=()=>false;",
 './AppProvider':"export const useApp=()=>({account:window.fixtureAccount,settings:{skin:window.fixtureSkin,sidebarMode:'pinned',theme:'light'},updateSettings(){},syncProgress:null,settingsReady:true,desktop:window.fixtureNative});",
 './GskinDocumentvel':"export const openGskinDocumentvel=()=>false;export const sluitGskinDocumentvel=()=>{};",
 './GskinBriefingSpraak':"import {createContext} from 'react';export const BriefingLijnenPlek=createContext(null);",
 './PhonicLive':"export const usePhonicLive=()=>{};",
 './PhonicBillingBewaking':"export const usePhonicBillingBewaking=()=>{};",
 './HermesBewaking':"export const useHermesBewaking=()=>{};",
 './ReisBewaking':"export const useReisBewaking=()=>{};",
 './NotificationsBell':"export const NotificationsBell=()=> <button data-fixture-bell aria-label='Bel'/>;",
 './use-notificaties':"export const useNotificaties=()=>({gemist:[],nieuw:[],markeerGelezen(){},markeerAllesGelezen(){}});",
 '@/lib/sam-melding':"export const leesSamMute=()=>false,leesSamMuteAandacht=()=>false,abonneerSamMute=()=>()=>{},zetSamMute=()=>{};",
 './nav-iconen':"export const GearIcon=()=>null;export const NavIcon=()=>null;export const PanelIcon=()=>null;",
};
for(const name of ['DraftDialog','LoopPreview','NewMailSheet','InstellingenView','ScanView','PaymentModal','WeatherChip','BrandMark','MobieleMenuBar','MobieleSam','VerifiedBadge'])stubs['./'+name]='export const '+name+'=()=>null;';
try{
 const bundle=await build({stdin:{resolveDir:process.cwd(),loader:"jsx",contents:`
 import React,{useContext} from 'react';import{createRoot}from'react-dom/client';import{createPortal}from'react-dom';
 import{AppShell}from'./components/AppShell';import{BriefingLijnenPlek}from'./components/GskinBriefingSpraak';
 const q=new URLSearchParams(location.search);
 window.fixtureNative=q.has('native');window.fixtureAccount=q.has('noaccount')?null:{email:'fixture@example.invalid',name:'Fictief'};
 window.fixturePath=q.has('otherpage')?'/bewaren':'/';window.fixtureSkin=q.has('minimal')?'minimal':'gskin2';
 if(q.has('pwa'))Object.defineProperty(navigator,'standalone',{value:true});
 if(q.has('private'))document.documentElement.setAttribute('data-focus-private','1');
 window.fixtureCalls=[];window.fixtureMic=0;window.fixtureAudio=0;
 const real=window.fetch.bind(window);
 window.fetch=async (url,opts)=>{
  if(url==='/api/work-bridge'){
   const body=JSON.parse(opts.body);window.fixtureCalls.push({body,method:opts.method,credentials:opts.credentials});
   if(q.has('offline'))return new Response(JSON.stringify({code:'offline'}),{status:503,headers:{'Content-Type':'application/json'}});
   const resultaat=body.capability==='status'?{online:true,capabilities:['status','hermes','hermes-audio','audio','kaart-laag'],meldingenWachten:q.has('pending')}:{antwoord:'Fictief antwoord'};
   return new Response(JSON.stringify({resultaat}),{headers:{'Content-Type':'application/json'}});
  }
  if(typeof url==='string'&&url.startsWith('/'))return real(url,opts);
  throw Error('External fetch forbidden');
 };
 Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:()=>{window.fixtureMic++;return Promise.reject(Error('unexpected mic'));}}});
 function NativeProbe(){const target=useContext(BriefingLijnenPlek);return target&&window.fixtureNative?createPortal(<span id="native-probe">Native lines</span>,target):null}
 const root=createRoot(document.getElementById('root'));
 window.fixtureRender=()=>root.render(<AppShell><NativeProbe/><div id="fixture-dashboard">Fictief dashboard zonder native vooruitzicht</div></AppShell>);
 window.fixtureRender();
 `},bundle:true,format:'iife',platform:'browser',jsx:'automatic',write:false,logLevel:'silent',plugins:[{name:'isolate-unrelated',setup(b){
 b.onResolve({filter:/WebSamLijnen\.css$/},()=>({path:'web-sam-css',namespace:'stub'}));
 b.onResolve({filter:/.*/},a=>{
  const id=a.path;
  if((id==='./components/GskinBriefingSpraak'||id==='./GskinBriefingSpraak')&&Object.hasOwn(stubs,'./GskinBriefingSpraak'))return{path:'./GskinBriefingSpraak',namespace:'stub'};
  if(Object.hasOwn(stubs,id))return{path:id,namespace:'stub'};
 });
 b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path]??'export {}',loader:'jsx',resolveDir:process.cwd()}));
 }}]});
 const css=readFileSync('app/globals.css','utf8')+'\n'+readFileSync('components/WebSamLijnen.css','utf8');
 const assets=new Map(['/atelier-lijnen.svg','/atelier-lijnen-rust.svg'].map(p=>[p,readFileSync('public'+p)]));
 const html='<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else if(assets.has(req.url)){res.writeHead(200,{'Content-Type':'image/svg+xml'});res.end(assets.get(req.url))}else if(req.url.startsWith('/')){res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'"});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/';
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800',url],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<150;i++){if(await js(expression))return;await new Promise(r=>setTimeout(r,80));}throw Error('timeout '+expression);};
 const line='document.querySelector("#gskin-briefing-lijnen > button.gskin-briefing-spraak")';
 await wait(line+'?.getAttribute("aria-label")==="Open Sam · geluid is gedempt"');
 assert.equal(await js('document.querySelectorAll("#gskin-briefing-lijnen").length'),1);
 assert.equal(await js('document.querySelectorAll("#gskin-briefing-lijnen > button.gskin-briefing-spraak").length'),1);
 assert.equal(await js(`(()=>{const b=${line},r=b.getBoundingClientRect();return r.width>30&&r.height>12&&b.contains(document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5))})()`),true,'line must occupy visible clickable position');
 assert.equal(await js('window.fixtureCalls.every(r=>r.body.capability==="status"&&r.credentials==="same-origin"&&r.method==="POST")'),true);
 assert.equal(await js('window.fixtureMic'),0);
 assert.equal(await js('document.querySelector("[data-sam-mute=web]").nextElementSibling.hasAttribute("data-fixture-bell")'),true,'identical header placement directly before bell');
 assert.equal(await js('!!document.querySelector("[data-sam-mute=web] .focus-mute-meldingen")'),false);
 await js(line+'.click()');
 await wait('!!document.querySelector(".focus-web-sam-inline")');
 assert.equal(await js('document.querySelector("[data-sam-mute=web]").getAttribute("aria-pressed")'),'true');
 assert.equal(await js('!!document.querySelector(".focus-web-sam-inline input")'),false,'no mandatory text input');
 assert.equal(await js('window.fixtureMic'),0);
 await js('[...document.querySelectorAll(".focus-web-sam-inline button")].find(b=>b.textContent.includes("Typ een vraag")).click()');
 await wait('!!document.querySelector(".focus-web-sam-inline input")');
 await js(`(()=>{const input=document.querySelector(".focus-web-sam-inline input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Fictieve vraag");input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
 await wait('!document.querySelector(".focus-web-sam-inline button[type=submit]").disabled');
 await js('document.querySelector(".focus-web-sam-inline button[type=submit]").click()');
 await wait('document.querySelector(".focus-web-sam-antwoord")?.textContent==="Fictief antwoord"');
 assert.equal(await js('window.fixtureCalls.some(r=>r.body.capability==="hermes"&&r.body.vraag==="Fictieve vraag"&&r.body.spraak===false&&r.credentials==="same-origin")'),true);
 await js(line+'.click()');
 await wait('!document.querySelector(".focus-web-sam-inline")');
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait('!'+line+'&&!!document.querySelector(".atelier-hero > img.atelier-hero-lijnen")');
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await wait('!!'+line);
 await cdp('Page.enable');
 await cdp('Page.navigate',{url:url+'?pending=1'});await wait('!!document.querySelector("[data-sam-mute=web] .focus-mute-meldingen")');
 await js('document.querySelector("[data-sam-mute=web]").click()');await wait('!document.querySelector("[data-sam-mute=web] .focus-mute-meldingen")');assert.equal(await js('window.fixtureMic'),0);

 for(const query of ['pwa','private','otherpage']){
  await cdp('Page.navigate',{url:url+'?'+query+'=1'});await wait('!!document.querySelector("#fixture-dashboard")');assert.equal(await js('!!'+line),false,query);
 }
 await cdp('Page.navigate',{url:url+'?native=1'});await wait('!!document.querySelector("#gskin-briefing-lijnen #native-probe")');assert.equal(await js('!!'+line),false);
 await cdp('Page.navigate',{url:url+'?noaccount=1'});await wait('!!document.querySelector("#fixture-dashboard")');assert.equal(await js('!!'+line),false);
 await js('window.fixtureAccount={email:"new-fixture@example.invalid",name:"Fictief"};window.fixtureRender()');await wait('!!'+line);
 await cdp('Page.navigate',{url:url+'?minimal=1'});await wait('!!'+line);
 await cdp('Page.navigate',{url:url+'?offline=1'});await wait('!!'+line);await js(line+'.click()');await wait('document.querySelector(".focus-web-sam-inline")?.textContent.includes("niet bereikbaar")');
 console.log('Real public AppShell dashboard: one visible clickable line without native Vooruitzicht, auth-owner gating, same-origin authenticated request, muted default, offline/retry, responsive and private/PWA unchanged, native portal remains separate.');
}finally{socket?.close();chrome?.kill();server?.close();await new Promise(r=>setTimeout(r,300));try{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}}
