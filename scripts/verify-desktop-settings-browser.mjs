import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {build} from 'esbuild';
// Render the real Next settings page, view and frame. Isolate account/network
// and unrelated detail components; no service credentials or real user data.
const dir=mkdtempSync(join(tmpdir(),'focus-settings-browser-'));
const parts={
 AppProvider:'import {defaultSettings} from "./lib/settings";import {useState} from "react";export function useApp(){const [settings,set]=useState({...defaultSettings,city:"Proefstad"});return {settings,desktop:false,account:{name:"Fictief Account",email:"fixture@example.invalid"},updateSettings:patch=>set(s=>({...s,...patch}))}}',
 AgentInbox:'export const useInbox=()=>({items:[],meta:null});export const timeZoneOf=()=>"Europe/Amsterdam";',
 'login/actions':'export const signOutOfDashboard=()=>{};',
 'next/link':'export default function Link({children,...props}){return <a {...props}>{children}</a>}',
 'next/navigation':'export const useRouter=()=>({push(){}});export const usePathname=()=>"/instellingen";export const useSearchParams=()=>new URLSearchParams(location.search);',
};
for(const [file,exports] of Object.entries({HueCustomLights:['HueCustomLights'],HermesOffice:['HermesOffice'],YouTube:['YouTubeAccount'],Sonos:['SonosInstellingen'],XAccounts:['XAccounts'],PersoonlijkeInstellingen:['PersoonlijkeInstellingen'],HermesInstellingen:['AgentInstellingen','HermesAgentInstellingen','PhonicMenu','SamInstellingen'],PhonicInstellingen:['PhonicInstellingen'],BreinInstellingen:['BreinInstellingen'],MailGeheugen:['MailVoorkeuren'],HandledView:['VerwerkteLijst'],AgentView:['AgentView'],MobieleLijst:['MobieleLijst'],'kit/modal':['Modal']}))parts[file]=exports.map(name=>'export function '+name+'(){return null}').join(';');
const entry=`import React from "react";import {createRoot} from "react-dom/client";import Page from "./app/(dashboard)/instellingen/page";if(new URLSearchParams(location.search).has("fixture-pwa"))Object.defineProperty(navigator,"standalone",{value:true});window.requests=[];window.fetch=async (url,options)=>{window.requests.push([String(url),options?.method]);return new Response(JSON.stringify({profile:{displayName:"Fictief",emailName:"Fictief Account"},providers:{openai:{enabled:true,model:"test"}},defaultProvider:"openai",email:{signature:""},gmail:{connection:null},auth:{},supabase:{missing:[]}}),{status:200})};createRoot(document.getElementById("root")).render(<Page/>);`;
let server,chrome,socket;
try{
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>{const key=Object.keys(parts).find(k=>a.path===k||a.path.endsWith('/'+k));if(key)return {path:key,namespace:'synthetic'};});b.onLoad({filter:/.*/,namespace:'synthetic'},a=>({contents:parts[a.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
 const css=readFileSync('app/globals.css');const html='<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
 server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents)}else if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end(css)}else if(req.url.startsWith('/instellingen')){res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'"});res.end(html)}else{res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/instellingen';chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--remote-debugging-port=0','--window-size=1280,800',url],{stdio:'ignore'});
 const f=join(dir,'profile','DevToolsActivePort');for(let i=0;i<150&&!existsSync(f);i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(f,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(m.error):c.resolve(m.result)}};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<150;i++){if(await js(expression))return;await new Promise(r=>setTimeout(r,80));}throw Error('timeout '+expression);};
 await wait('document.querySelector("[data-focus-desktop-settings]")?.textContent.includes("Fictief Account")');
 assert.equal(await js('document.querySelectorAll(".focus-settings-navbtn").length'),9);
 await js('[...document.querySelectorAll(".focus-settings-navbtn")].find(b=>b.textContent==="Weergave").click()');
 await wait('document.querySelector("[data-settings-root=weergave]")?.textContent.includes("Weerlocatie")');
 await js('[...document.querySelectorAll(".focus-settings-navbtn")].find(b=>b.textContent==="AI & accounts").click()');
 await wait('document.querySelector("[data-settings-root=ai-accounts]")?.textContent.includes("Mac-app")');
 await js('[...document.querySelectorAll(".focus-settings-content button")].find(b=>b.textContent.includes("Hermes")).click()');
 await wait('document.querySelector(".focus-settings-content")?.textContent.includes("Deze instelling wordt op je Mac beheerd")');
 assert.equal(await js('window.requests.some(r=>r[0].startsWith("/native/")||r[1]==="PUT")'),false);
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait('!document.querySelector("[data-focus-desktop-settings]")&&!!document.querySelector(".instellingen-pagina")');
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await wait('!!document.querySelector("[data-focus-desktop-settings]")');
 await cdp("Page.enable");await cdp("Page.navigate",{url:url+"?accounts&fixture-pwa=1"});await wait('navigator.standalone===true&&!document.querySelector("[data-focus-desktop-settings]")&&!!document.querySelector(".instellingen-pagina")');
 console.log('Real public settings page: 9 desktop navigation groups, existing display settings, native-only boundary, narrow viewport and wide installed iOS PWA retain legacy settings.');
}finally{socket?.close();chrome?.kill();server?.close();await new Promise(r=>setTimeout(r,500));try{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}}
