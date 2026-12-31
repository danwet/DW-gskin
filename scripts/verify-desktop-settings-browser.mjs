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
 AppProvider:'import {defaultSettings} from "./lib/settings";import {useState} from "react";export function useApp(){const [settings,set]=useState({...defaultSettings,city:"Proefstad"});return {settings,desktop:new URLSearchParams(location.search).has("fixture-native"),account:{name:"Fictief Account",email:new URLSearchParams(location.search).has("fixture-other")?"other-fixture@example.invalid":"fixture@example.invalid"},updateSettings:patch=>set(s=>({...s,...patch}))}}',
 AgentInbox:'export const useInbox=()=>({items:[],meta:null});export const timeZoneOf=()=>"Europe/Amsterdam";',
 'login/actions':'export const signOutOfDashboard=()=>{};',
 'next/link':'export default function Link({children,...props}){return <a {...props}>{children}</a>}',
 'next/navigation':'export const useRouter=()=>({push(){}});export const usePathname=()=>"/instellingen";export const useSearchParams=()=>new URLSearchParams(location.search);',
};
for(const [file,exports] of Object.entries({HueCustomLights:['HueCustomLights'],HermesOffice:['HermesOffice','HermesOfficeLog','HermesAssignments'],YouTube:['YouTubeAccount'],Sonos:['SonosInstellingen'],XAccounts:['XAccounts'],PersoonlijkeInstellingen:['PersoonlijkeInstellingen'],HermesInstellingen:['AgentInstellingen','HermesAgentInstellingen','PhonicMenu','SamInstellingen'],PhonicInstellingen:['PhonicInstellingen'],BreinInstellingen:['BreinInstellingen'],MailGeheugen:['MailVoorkeuren'],HandledView:['VerwerkteLijst'],AgentView:['AgentView'],MobieleLijst:['MobieleLijst'],'kit/modal':['Modal']}))parts[file]=exports.map(name=>'export function '+name+'(){return null}').join(';');
const entry=`import React from "react";import {createRoot} from "react-dom/client";import Page from "./app/(dashboard)/instellingen/page";if(new URLSearchParams(location.search).has("fixture-pwa"))Object.defineProperty(navigator,"standalone",{value:true});window.requests=[];window.fetch=async (url,options)=>{window.requests.push([String(url),options?.method]);return new Response(JSON.stringify({profile:{displayName:"Fictief",emailName:"Fictief Account"},providers:{openai:{enabled:true,model:"test"}},defaultProvider:"openai",email:{signature:""},gmail:{connection:null},auth:{},supabase:{missing:[]}}),{status:200})};createRoot(document.getElementById("root")).render(<Page/>);`;
let server,chrome,socket;
try{
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',write:false,plugins:[{name:'fixture',setup(b){b.onResolve({filter:/KaartPaletPicker\.css$/},()=>({path:'palette-css',namespace:'synthetic'}));b.onResolve({filter:/.*/},a=>{const key=Object.keys(parts).find(k=>a.path===k||a.path.endsWith('/'+k));if(key)return {path:key,namespace:'synthetic'};});b.onLoad({filter:/.*/,namespace:'synthetic'},a=>({contents:parts[a.path]??'export {}',loader:'tsx',resolveDir:process.cwd()}));}}]});
 const css=Buffer.concat([readFileSync('app/globals.css'),Buffer.from('\n'),readFileSync('components/KaartPaletPicker.css')]);const html='<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><link rel=stylesheet href=/fixture.css><div id=root></div><script src=/fixture.js></script>';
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
 const picker='document.querySelector("[data-kaart-palet-picker]")';
 assert.equal(await js('!!'+picker),false,'palette belongs only in Kaart');
 assert.equal(await js('document.querySelector(".focus-settings-content").textContent.includes("Gskin-versie")'),false);
 await js('[...document.querySelectorAll(".focus-settings-content button")].find(b=>b.querySelector("strong")?.textContent==="Kaart").click()');
 await wait(picker+'?.querySelectorAll("input[type=radio]").length===7');
 assert.equal(await js('document.querySelector("#kaart-zoom-rust").value'),"210");
 assert.equal(await js('document.querySelector("#kaart-zoom-straat").value'),"36.5");
 await js('document.querySelector("#kaart-zoom-rust").focus()');
 await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
 await wait('JSON.parse(localStorage.getItem("focus:kaart-zoom:v1:fixture@example.invalid")||"null")?.rust===115');
 await js('document.querySelector("#kaart-zoom-straat").focus()');
 await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
 await wait('JSON.parse(localStorage.getItem("focus:kaart-zoom:v1:fixture@example.invalid")||"null")?.straat===6.5');
 assert.equal(await js(picker+'.querySelectorAll("input:checked").length'),0);
 assert.equal(await js('localStorage.getItem("focus:kaart-palet:v1:fixture@example.invalid")'),null,'no automatic storage or taste');
 assert.equal(await js(picker+'.querySelector("input[value=\'08\']").getAttribute("aria-label")'),'Monochroom');
 assert.equal(await js(picker+'.querySelector("input[value=\'07\']")'),null);
 await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
 await wait(picker+'.querySelector("[data-kaart-preview-mode]").dataset.kaartPreviewMode==="licht"');
 assert.equal(await js(picker+'.querySelector("svg.focus-palet-preview rect").getAttribute("fill")'),'#dfe4e2');
 await js(picker+'.querySelector("label:has(input[value=\'08\'])").click()');
 await wait(picker+'.querySelector("input[value=\'08\']").checked');
 assert.equal(await js('localStorage.getItem("focus:kaart-palet:v1:fixture@example.invalid")'),'08');
 await js(picker+'.querySelector("input[value=\'08\']").focus()');
 await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
 await wait(picker+'.querySelector("input[value=\'06\']").checked');
 assert.equal(await js('localStorage.getItem("focus:kaart-palet:v1:fixture@example.invalid")'),'06');
 await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});
 await wait(picker+'.querySelector("[data-kaart-preview-mode]").dataset.kaartPreviewMode==="donker"');
 assert.equal(await js(picker+'.querySelector("svg.focus-palet-preview rect").getAttribute("fill")'),'#343d41');
 assert.equal(await js(picker+'.querySelector("input[value=\'06\']").checked'),true,'theme must not change taste');

 await js('[...document.querySelectorAll(".focus-settings-navbtn")].find(b=>b.textContent==="AI & accounts").click()');
 await wait('document.querySelector("[data-settings-root=ai-accounts]")?.textContent.includes("Mac-app")');
 await js('[...document.querySelectorAll(".focus-settings-content button")].find(b=>b.textContent.includes("Hermes")).click()');
 await wait('document.querySelector(".focus-settings-content")?.textContent.includes("Deze instelling wordt op je Mac beheerd")');
 assert.equal(await js('window.requests.some(r=>r[0].startsWith("/native/")||r[1]==="PUT")'),false);
 const openWeergave=async()=>{await wait('!!document.querySelector("button.focus-settings-navbtn")');await js('[...document.querySelectorAll(".focus-settings-navbtn")].find(b=>b.textContent==="Weergave").click()');await wait('[...document.querySelectorAll(".focus-settings-content button")].some(b=>b.querySelector("strong")?.textContent==="Kaart")');await js('[...document.querySelectorAll(".focus-settings-content button")].find(b=>b.querySelector("strong")?.textContent==="Kaart").click()');await wait(picker+'?.querySelectorAll("input[type=radio]").length===7');};
 await cdp('Page.enable');await cdp('Page.navigate',{url:url+'?fixture-other=1'});await openWeergave();
 assert.equal(await js(picker+'.querySelectorAll("input:checked").length'),0,'other account must not inherit taste');
 assert.equal(await js('document.querySelector("#kaart-zoom-rust").value'),"210");assert.equal(await js('document.querySelector("#kaart-zoom-straat").value'),"36.5");
 assert.equal(await js('localStorage.getItem("focus:kaart-palet:v1:other-fixture@example.invalid")'),null);
 await cdp('Page.navigate',{url:url+'?fixture-native=1'});await openWeergave();
 await wait(picker+'.querySelector("input[value=\'06\']").checked');
 assert.equal(await js('document.querySelector("#kaart-zoom-rust").value'),"215");assert.equal(await js('document.querySelector("#kaart-zoom-straat").value'),"37");
 await js(picker+'.querySelector(".focus-palet-terug").click()');
 await wait(picker+'.querySelectorAll("input:checked").length===0');
 assert.equal(await js('localStorage.getItem("focus:kaart-palet:v1:fixture@example.invalid")'),null,'reset preserves legacy without extra taste');
 await cdp('Page.navigate',{url:url});await openWeergave();
 assert.equal(await js(picker+'.querySelectorAll("input:checked").length'),0);
 assert.equal(await js('window.requests.some(r=>r[1]==="PUT")'),false,'no backend write');
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait('!document.querySelector("[data-focus-desktop-settings]")&&!!document.querySelector(".instellingen-pagina")');
 assert.equal(await js('!!'+picker),false);
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await wait('!!document.querySelector("[data-focus-desktop-settings]")');
 await cdp("Page.enable");await cdp("Page.navigate",{url:url+"?accounts&fixture-pwa=1"});await wait('navigator.standalone===true&&!document.querySelector("[data-focus-desktop-settings]")&&!!document.querySelector(".instellingen-pagina")');
 console.log('Real desktop Mac and public browser settings: 7 map palettes, color variants, radio keyboard, explicit local account-persisted choices, legacy reset, no backend write, mobile/PWA unchanged; existing 9 groups and native capability boundary green.');
}finally{socket?.close();chrome?.kill();server?.close();await new Promise(r=>setTimeout(r,500));try{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{}}
