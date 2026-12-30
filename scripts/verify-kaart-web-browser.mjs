import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,existsSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import sharp from 'sharp';
// A dedicated synthetic Next test route; never target the user's real web app.
const url=new URL(process.argv[2]||'http://127.0.0.1:38478/kaart-web-proef');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/kaart-web-proef');
const dir=mkdtempSync(join(tmpdir(),'focus-webkaart-browser-'));
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tile=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e1ddd2"/><path d="M0 50 L256 80 256 105 0 75Z" fill="#8bb4c5"/><rect x="45" y="115" width="74" height="88" fill="#aac7a0"/><path d="M0 128H256M32 0V256M160 0V256" stroke="white" stroke-width="3"/><path d="M0 15L256 230" stroke="#f4d0a1" stroke-width="5"/><text x="128" y="160" font-family="sans-serif" font-size="12" fill="#535353">Proef</text></svg>')).png().toBuffer();
const proc=spawn(chrome,['--headless','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(dir,'profile'),'--window-size=1280,800','about:blank'],{stdio:'ignore'});let socket;
try{
 const path=join(dir,'profile','DevToolsActivePort');for(let i=0;!existsSync(path)&&i<100;i++)await new Promise(r=>setTimeout(r,80));
 const port=readFileSync(path,'utf8').trim().split('\n')[0],pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});let id=0;const calls=new Map;
 let tileCount=0,nativeCalls=[],otherNetwork=[],bridgeOnline=false,bridgeCalls=[];
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
 socket.onmessage=event=>{const m=JSON.parse(event.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);m.error?cb.reject(m.error):cb.resolve(m.result)}
  if(m.method==='Fetch.requestPaused'){
   const p=m.params,u=new URL(p.request.url),rid=p.requestId;
   if(u.hostname==='tile.openstreetmap.org'||u.hostname.endsWith('.tile.openstreetmap.org')){
    tileCount++;void cdp('Fetch.fulfillRequest',{requestId:rid,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/png'},{name:'Access-Control-Allow-Origin',value:'*'}],body:tile.toString('base64')});
   }else if(u.hostname==='127.0.0.1'){
    if(u.pathname.startsWith('/native/')){nativeCalls.push(u.pathname);void cdp('Fetch.failRequest',{requestId:rid,errorReason:'BlockedByClient'});}
    else if(u.pathname==='/api/work-bridge'&&p.request.method==='POST'){
      let op={};try{op=JSON.parse(p.request.postData||'{}')}catch{}
      bridgeCalls.push(op);
      let body;
      if(op.capability==='status'){
        if(!bridgeOnline){void cdp('Fetch.fulfillRequest',{requestId:rid,responseCode:503,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({error:'Fictieve werkbrug offline',code:'offline'})).toString('base64')});return;}
        body={resultaat:{online:true,capabilities:['status','kaart-laag','route','mac-locatie']}};
      }
      else if(op.capability==='kaart-laag'&&op.layer==='vliegtuigen'&&bridgeOnline){
        const now=Date.now(),source={now:now/1000,ac:[{hex:'abc123',lat:48.2,lon:12.3,seen_pos:2,flight:'PROEF123',alt_baro:12000,gs:200,track:90}]};
        body={resultaat:{layer:'vliegtuigen',tijd:now,bytes:Buffer.from(JSON.stringify(source)).toString('base64')}};
      }else if(op.capability==='mac-locatie'&&bridgeOnline){
        body={resultaat:{lat:52.10,lon:4.90,tijd:Date.now()}};
      }else if(op.capability==='route'&&bridgeOnline){
        body={resultaat:{tijd:Date.now(),minuten:35,lijn:[[4.901,52.123],[4.92,52.1],[5.1,52.08]]}};
      }else{void cdp('Fetch.fulfillRequest',{requestId:rid,responseCode:503,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({error:'Fictieve werkbrug offline'})).toString('base64')});return;}
      void cdp('Fetch.fulfillRequest',{requestId:rid,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(body)).toString('base64')});
    }
    else if(u.pathname.startsWith('/api/')){otherNetwork.push(u.pathname);void cdp('Fetch.failRequest',{requestId:rid,errorReason:'BlockedByClient'});}
    else void cdp('Fetch.continueRequest',{requestId:rid});
   }else if(u.protocol==='blob:'||u.protocol==='data:')void cdp('Fetch.continueRequest',{requestId:rid});
   else{otherNetwork.push(p.request.url);void cdp('Fetch.failRequest',{requestId:rid,errorReason:'BlockedByClient'});}
  }
 };
 const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value};
 await cdp('Fetch.enable',{patterns:[{urlPattern:'*'}]});
 await cdp('Page.enable');
 await cdp('Page.addScriptToEvaluateOnNewDocument',{source:"window.__geoCalls=0;window.__geoPermission='granted';Object.defineProperty(navigator,'permissions',{configurable:true,value:{query(){return Promise.resolve({state:window.__geoPermission})}}});Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(ok,fail,opts){window.__geoCalls++;window.__geoOpts=opts;window.__geoPermission==='denied'?fail({code:1}):ok({coords:window.__geoCoords||{latitude:48.2,longitude:12.3}})},watchPosition(){window.__geoCalls++}}});"});
 const wait=async(expression,attempts=150)=>{for(let i=0;i<attempts;i++){if(await js(expression))return;await new Promise(r=>setTimeout(r,100))}throw Error('Timeout: '+expression)};
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
 await cdp('Page.navigate',{url:url.href});
 await wait('!!document.querySelector("#proef-state")');
 await new Promise(r=>setTimeout(r,1000));
 assert.equal(await js('document.querySelectorAll(".focus-kaart-achtergrond").length'),0);
 assert.equal(tileCount,0);assert.equal(await js('window.__geoCalls??0'),0);assert.equal(bridgeCalls.length,0,'No map bridge on mobile');
 await js("window.__geoCalls=0;window.__geoPermission='granted';Object.defineProperty(navigator,'permissions',{configurable:true,value:{query(){return Promise.resolve({state:window.__geoPermission})}}});Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(ok,fail,opts){window.__geoCalls++;window.__geoOpts=opts;window.__geoPermission==='denied'?fail({code:1}):ok({coords:window.__geoCoords||{latitude:48.2,longitude:12.3}})},watchPosition(){window.__geoCalls++}}})");
 console.log('Mobile: zero viewer, tile or map GPS requests.');
 await cdp('Emulation.setTouchEmulationEnabled',{enabled:false});
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
 await wait('document.querySelector("#proef-state")?.dataset.ready==="true"');
 await wait('document.querySelectorAll(".focus-kaart-canvas canvas").length===1');
 await wait('window.__geoCalls===1');assert.equal(await js('window.__geoOpts.maximumAge'),0,'Fresh, granted browser GPS on first desktop load');
 assert.equal(await js("document.querySelector('.focus-kaart-achtergrond').dataset.actief"),'false');
 const click=async selector=>{await js(`document.querySelector(${JSON.stringify(selector)}).click()`)};
 await click('button[aria-label="Kaart bekijken"]');
 await wait('document.querySelector("#proef-state")?.dataset.active==="true"');
 await wait("getComputedStyle(document.querySelector('.focus-kaart-sluier')).opacity==='1'");
 await click('button[aria-label="Kaartlagen"]');
 await wait('!!document.querySelector(".focus-kaart-menu input")');
 const available=await js("[...document.querySelectorAll('.focus-kaart-menu input[type=checkbox]')].map(e=>e.closest('label').textContent)");
 assert.equal(available.length,1);assert.match(available[0],/Dag- en nachtgrens/);
 await click('.focus-kaart-menu input');await wait("document.querySelector('.focus-kaart-menu input').checked");
 await click('.focus-kaart-menu input');await wait("!document.querySelector('.focus-kaart-menu input').checked");
 assert(!bridgeCalls.some(op=>op.capability==='kaart-laag'),'Offline/local day-night needs no layer request');
 bridgeOnline=true;
 await wait("[...document.querySelectorAll('.focus-kaart-menu button')].some(b=>b.textContent.includes('Verbinding controleren'))");
 await js("[...document.querySelectorAll('.focus-kaart-menu button')].find(b=>b.textContent.includes('Verbinding controleren')).click()");
 await wait("[...document.querySelectorAll('.focus-kaart-menu label')].some(l=>l.textContent.includes('Vliegtuigen'))");
 assert(!bridgeCalls.some(op=>op.capability==='kaart-laag'),'Online alone must not fetch unselected layers');
 await js("[...document.querySelectorAll('.focus-kaart-menu label')].find(l=>l.textContent.includes('Vliegtuigen')).querySelector('input').click()");
 await wait("[...document.querySelectorAll('.focus-kaart-menu label')].find(l=>l.textContent.includes('Vliegtuigen'))?.textContent.match(/1 · /)");
 assert.equal(bridgeCalls.filter(op=>op.capability==='kaart-laag'&&op.layer==='vliegtuigen').length,1,'One selected layer = one authenticated bridge read');
 await js("[...document.querySelectorAll('.focus-kaart-menu label')].find(l=>l.textContent.includes('Vliegtuigen')).querySelector('input').click()");
 await wait("![...document.querySelectorAll('.focus-kaart-menu label')].find(l=>l.textContent.includes('Vliegtuigen')).querySelector('input').checked");
 await click('button[aria-label="Kaartlagen"]');
 console.log('Work bridge: synthetic offline status, explicit online refresh, selected aircraft source, unselected layers and no provider/native requests.');
 assert.equal(await js('window.__geoCalls'),1);
 await click('button[aria-label="Mijn omgeving"]');await wait('window.__geoCalls===2');
 await js(`Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));`);await new Promise(r=>setTimeout(r,150));
 await js(`Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));`);await wait('window.__geoCalls===3');
 await js(`window.__geoPermission='denied';Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));`);await new Promise(r=>setTimeout(r,150));
 await js(`Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));`);await wait(`document.querySelector('.focus-kaart-label')?.textContent.trim()==='Kaart'`);assert.equal(await js('window.__geoCalls'),3,'Denied permission never triggers automatic GPS request');
 assert.equal(bridgeCalls.filter(op=>op.capability==='mac-locatie').length,1,'Denied browser GPS uses one granted coarse Mac map centre');
 assert(!bridgeCalls.some(op=>op.capability==='route'));
 await click('button[aria-label="Route naar je werk"]');await wait('window.__geoCalls===4');await wait(`document.querySelector('.focus-kaart-punt')?.textContent.includes('Geen locatietoegang')`);
 assert(!bridgeCalls.some(op=>op.capability==='route'),'Denied work route GPS never uses the Mac map centre');
 assert.equal(bridgeCalls.filter(op=>op.capability==='mac-locatie').length,1);
 await js(`window.__geoPermission='granted'`);await click('button[aria-label="Mijn omgeving"]');await wait('window.__geoCalls===5');
 await wait(`document.querySelector('.focus-kaart-label')?.textContent.includes('Mijn omgeving')`);
 assert.equal(bridgeCalls.filter(op=>op.capability==='mac-locatie').length,1,'Granted browser GPS takes priority');
 await js(`window.__geoCoords={latitude:52.1234,longitude:4.9014}`);await click('button[aria-label="Route naar je werk"]');await wait('window.__geoCalls===6');
 await wait(`document.querySelector('.focus-kaart-label')?.textContent.includes('Route naar je werk · 35 min')`,300);
 assert.deepEqual(bridgeCalls.filter(op=>op.capability==='route'),[{capability:'route',start:{lat:52.123,lon:4.901}}]);
 await click('button[aria-label="Mijn omgeving"]');await wait('window.__geoCalls===7');
 console.log('Mac location and work route: only granted fallback after denial; explicit browser route uses fresh rounded start, never Mac coordinates.');
 assert.deepEqual(nativeCalls,[],'No native API request on browser');
 assert.deepEqual(otherNetwork,[],'All external requests are blocked; no account or cloud endpoints used');
 assert(tileCount>0,'Synthetic intercepted OSM tile loaded');
 await new Promise(r=>setTimeout(r,9500)); // allow the real camera flight and synthetic tiles to settle in software WebGL after foreground changes
 const screenshot=await cdp('Page.captureScreenshot',{format:'png'});const pixels=Buffer.from(screenshot.data,'base64');writeFileSync(join(dir,'web-active.png'),pixels);
 const data=await sharp(pixels).extract({left:250,top:270,width:450,height:300}).removeAlpha().raw().toBuffer();
 let distinctive=0;for(let i=0;i<data.length;i+=3){if(data[i+1]>data[i]+6||data[i+2]>data[i]+6||(data[i]>data[i+2]+25&&data[i+1]>data[i+2]+12))distinctive++}
 assert(distinctive>100,'Rendered synthetic water/park or orange diagonal road colours must actually be visible');
 console.log('Desktop: one real Cesium viewer, active vignette, local dag/nacht, permission-based browser location on load/return and opt-in retry, no native or Supabase requests. Synthetic tiles:',tileCount);
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await wait('document.querySelectorAll(".focus-kaart-achtergrond").length===0');
 console.log('Resize: desktop viewer removed on mobile. Evidence:',dir);
}finally{socket?.close();proc.kill();await new Promise(r=>setTimeout(r,300));rmSync(join(dir,'profile'),{recursive:true,force:true,maxRetries:10,retryDelay:200})}
