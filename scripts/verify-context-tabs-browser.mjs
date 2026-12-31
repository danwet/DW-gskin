import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
const dir=mkdtempSync(join(tmpdir(),'focus-context-tabs-'));
let server,chrome,socket;
try {
 const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {GskinContext} from './components/GskinVooruitzicht';
window.calls=[];window.hue=false;window.pending=[];window.fetch=async (url,options)=>{window.calls.push(url);if(url==='/native/thuis')return new Promise(resolve=>window.pending.push(()=>resolve(new Response(JSON.stringify({hue:window.hue,sonos:window.hue,lampen:[1,2].map(id=>({id,naam:'Fixture',niveau:64,aan:true}))})))));return new Response(JSON.stringify(url.includes('accounts')?{accounts:[]}:[]))};
document.documentElement.setAttribute('data-gskin-desktop','');createRoot(document.getElementById('root')).render(<div className='gskin2-dashboard' style={{height:750,width:1280}}><main><div className='pagina-vak'><div className='atelier-columns gskin2-columns' data-memo-archive='true' style={{position:'relative',height:700,width:1200}}><div><div className='gskin2-context-vak' style={{width:'var(--focus-sidebar-width,486px)',height:650}}><GskinContext gedimd={false} memosBeschikbaar={true} items={[]} elders={[]} declareItems={[]} klok={Date.now()}/></div></div></div></div></main></div>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'fixture',setup(b){
 const stubs={
 './AppProvider':'export const useApp=()=>({desktop:true,account:{email:"fixture@example.invalid"},settingsReady:true,settings:{hueBrug:"fixture-ip",hueSleutel:"fixture-key",hueLampIds:[1,2]}})',
 './AgentInbox':'export const useInbox=()=>({unreadIds:[],items:[],loading:false})',
 './XDM':'export const XDMProvider=({children})=>children; export const useXDM=()=>({gesprekken:[],fetchedAt:1,laad:()=>{}});export const XDM=()=>null',
 './ThuisPaneel':'export const ThuisPaneel=()=>null',
 './MediaLijst':'export const MediaLijst=()=>null,FeedKaart=()=>null',
 './XTimeline':'export const XTimeline=()=>null,XReplies=()=>null',
 './useXBookmarks':'export const useXBookmarks=()=>({bookmarks:[]})',
 './GskinDocumentvel':'export const useGskinDocumentvel=()=>null,GskinMailDocument=()=>null',
 './FocusNotities':'export const useFocusNotitieArchief=()=>({pagina:{notes:[]},bezig:false,fout:null,vernieuw:()=>{},meer:()=>{}}),useFocusNotities=()=>({}),FocusNotitieDocument=()=>null,noteActie=()=>null',
 './GskinFocusdashboard':'export const GskinFocusdashboard=()=>null',
 './GskinEmptyCanvas':'export const GskinEmptyCanvas=()=>null',
 './GskinBriefingSpraak':'export const GskinBriefingSpraak=()=>null,leesGehoordeMededelingen=()=>[]',
 './NieuwsKop':'export const NieuwsKop=()=>null',
 './NewsyArchief':'export const NewsyArchief=()=>null',
 './XTweetPreview':'export const XTweetPreview=()=>null',
 '@/components/FocusKaart':'export const FocusKaart=()=>null',
 '@/lib/hue/debug':'export const useHueDebugAan=()=>false',
 './achtergrond-poll':'export const abonneerSchermLock=f=>{f(false);return ()=>{}}',
 '@/lib/video-status':'export const gebruikVideoStatus=()=>({id:null}),schakelLosVenster=()=>false,zetLosseModus=()=>{},leesLosseModus=()=>null,speeltInLosVenster=()=>false',
 '@/lib/x-video-status':'export const gebruikXVideoStatus=()=>({id:null}),meldXPopoutStatus=()=>{},wisXPopout=()=>{},wisXVideo=()=>{},wisselXVideo=()=>{}',
 };
 b.onResolve({filter:/.*/},a=>stubs[a.path]?{path:a.path,namespace:'synthetic'}:null);b.onLoad({filter:/.*/,namespace:'synthetic'},a=>({contents:stubs[a.path],loader:'tsx',resolveDir:process.cwd()}));
 }}]});
 const css=readFileSync('app/globals.css');const html='<!doctype html><meta charset=utf-8><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self'"});res.end(html)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800','http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){try{if(await js(expression))return;}catch(e){if(e?.code!==-32000)throw e;}await new Promise(r=>setTimeout(r,50));}throw Error('timeout '+expression);};
 const geo=()=>js(`(()=>{const n=document.querySelector('nav.gskin2-context-tabs'),b=n.querySelector('button[aria-pressed=true]'),l=n.querySelector('.gskin2-context-streep'),st=getComputedStyle(l);return {target:b?.offsetLeft,width:b?.offsetWidth,actual:l.getBoundingClientRect().left-n.getBoundingClientRect().left+n.scrollLeft,lineWidth:l.getBoundingClientRect().width,animations:l.getAnimations().length,hidden:st.display==='none',sameNode:window.originalLine===l}})()`);
 await wait(`!!document.querySelector('.gskin2-context-streep') && window.pending.length===1`);assert.equal(await js(`document.querySelector('nav button:first-child').textContent`),'Thuis');assert.equal(await js(`(()=>{const b=document.querySelector('nav button:first-child'),s=getComputedStyle(b);return s.opacity==='1'&&s.visibility==='visible'&&b.getBoundingClientRect().width>0})()`),true);await js(`document.querySelector('nav button:first-child').click()`);await wait(`document.querySelector('.gskin2-context-inhoud [role=status]')?.textContent.includes('wordt gecontroleerd')`);await js('window.hue=true;window.pending.shift()()');await wait(`!document.querySelector('.gskin2-context-inhoud [role=status]')`);await js(`Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent==='Backlog').click()`);await new Promise(r=>setTimeout(r,400));await js(`void (window.originalLine=document.querySelector('.gskin2-context-streep'))`);let initial=await geo();assert.equal(initial.animations,0);assert(Math.abs(initial.actual-initial.target)<1);assert(Math.abs(initial.lineWidth-initial.width)<1);
 const switchTab=async naam=>{const before=await geo();await js(`Array.from(document.querySelectorAll('nav.gskin2-context-tabs>button')).find(b=>(b.getAttribute('aria-label')||b.textContent)===${JSON.stringify(naam)}).click()`);await wait(`(document.querySelector('nav button[aria-pressed=true]')?.getAttribute('aria-label')||document.querySelector('nav button[aria-pressed=true]')?.textContent)===${JSON.stringify(naam)}`);const captured=await js(`(()=>{const l=document.querySelector('.gskin2-context-streep'),as=l.getAnimations();if(!as.length)return null;for(const a of as){a.pause();a.currentTime=140;}const s=getComputedStyle(l);return {x:parseFloat(s.left),width:parseFloat(s.width),duration:as[0].effect.getTiming().duration}})()`);const target=await geo();assert(captured&&captured.duration===280,JSON.stringify({naam,before,target,captured}));assert(captured.x>Math.min(before.actual,target.target)&&captured.x<Math.max(before.actual,target.target),JSON.stringify({naam,before,target,captured}));await js(`document.querySelector('.gskin2-context-streep').getAnimations().forEach(a=>a.finish())`);await wait(`document.querySelector('.gskin2-context-streep').getAnimations().length===0`);const end=await geo();assert(Math.abs(end.actual-end.target)<1);assert(Math.abs(end.lineWidth-end.width)<1);assert(end.sameNode);return end;};
 for(const name of ['Media','Thuis','Nieuws','Thuis','Memo’s','Thuis','Bewaard','Thuis','Declareren','Thuis','Backlog','Thuis'])await switchTab(name);
 await js(`document.querySelector('.gskin2-columns').dataset.linksWeg='true';document.querySelector('.gskin2-columns').dataset.linksPeek='true';document.querySelector('.gskin2-dashboard').style.setProperty('--focus-sidebar-width','390px')`);await new Promise(r=>setTimeout(r,350));await switchTab('Nieuws');await switchTab('Thuis');
 await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await js(`Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent==='Media').click()`);await wait(`document.querySelector('nav button[aria-pressed=true]')?.textContent==='Media'`);const reduced=await geo();assert.equal(reduced.animations,0);assert(Math.abs(reduced.actual-reduced.target)<1);
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});assert.equal((await geo()).hidden,true);console.log('Real mounted context nav: each tab to/from Thuis interpolates the same persistent underline incl x=0, pinned/floating narrow, no initial animation, reduced motion and mobile hidden.');
} finally {socket?.close();chrome?.kill();if(server)await new Promise(r=>server.close(r));await new Promise(r=>setTimeout(r,200));rmSync(dir,{recursive:true,force:true});}
