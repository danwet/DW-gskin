import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';

const css = readFileSync('app/globals.css','utf8');
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
assert(existsSync(chrome), 'Stel CHROME_BIN in op een lokale Chrome-installatie');
const dir=mkdtempSync(join(tmpdir(),'focus-zijpaneel-'));
const rules = [...css.matchAll(/(?:^|\n)  ([^{}\n]+)\s*\{([^{}]*)\}/g)].filter(([_,selector]) =>
  selector.includes('.gskin2-context-vak') && (selector.includes('::before')||selector.endsWith('.gskin2-context-vak')||selector.endsWith('.gskin2-context-vak ')) ||
  selector.includes('.focus-kaart-rand') || selector.includes('.focus-kaart.focus-kaart-achtergrond') ||
  selector.includes('.focus-kaart-achtergrond[data-actief=true]') || selector === '.gskin2-dashboard'
).map(([,s,b])=>s+'{'+b+'}').join('\n');
const html=`<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;--page:#ecf0f3}.dark,.dark body{--page:#141c25}body{background:var(--page)}
.gskin2-dashboard{position:relative;isolation:isolate;width:1200px;height:400px}
.focus-kaart-achtergrond{background:#8397b3;--kaart-kader-links:49px;--kaart-kader-boven:24px;--kaart-kader-onder:24px;--kaart-kader-rechts:220px}
${rules}
.focus-kaart-achtergrond{--kaart-kader-links:49px!important;--kaart-kader-boven:24px!important;--kaart-kader-onder:24px!important;--kaart-kader-rechts:220px!important}
.gskin2-columns{position:absolute;inset:0 auto auto 49px;--gskin2-tabhoogte:44px}
.gskin2-columns .gskin2-context-vak{width:426px;height:400px;position:relative;box-sizing:border-box}
</style><main class="gskin2-dashboard">
<div class="focus-kaart focus-kaart-achtergrond" data-gereed="true" data-actief="false"><div class="focus-kaart-rand links"></div></div>
<div class="gskin2-columns" data-links-weg="true"><div class="gskin2-context-vak"></div></div></main>`;
const file=join(dir,'fixture.html');writeFileSync(file,html);
const proc=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(dir,'profile'),'--window-size=1280,480','about:blank'],{stdio:'ignore'});
let socket;
try{
  const path=join(dir,'profile','DevToolsActivePort');
  for(let i=0;!existsSync(path)&&i<100;i++)await new Promise(r=>setTimeout(r,80));
  const port=readFileSync(path,'utf8').trim().split('\n')[0];
  const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});
  let id=0;const calls=new Map;
  socket.onmessage=event=>{const m=JSON.parse(event.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);m.error?cb.reject(m.error):cb.resolve(m.result)}};
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;calls.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
  const js=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value};
  await cdp('Page.navigate',{url:pathToFileURL(file).href});
  for(let i=0;i<100;i++){if(await js('!!document.querySelector(".focus-kaart-rand.links")'))break;await new Promise(r=>setTimeout(r,30))}
  await cdp('Emulation.setDeviceMetricsOverride',{width:1200,height:400,deviceScaleFactor:1,mobile:false});
  const scope=`var col=document.querySelector('.gskin2-columns'),pane=document.querySelector('.gskin2-context-vak'),rand=document.querySelector('.focus-kaart-rand.links'),host=document.querySelector('.focus-kaart-achtergrond');`;
  await js(scope);
  const rgba=async()=>{const shot=await cdp('Page.captureScreenshot',{format:'png'});const {data,info}=await sharp(Buffer.from(shot.data,'base64')).raw().toBuffer({resolveWithObject:true});return (x,y)=>[...data.subarray((y*info.width+x)*info.channels,(y*info.width+x)*info.channels+3)]};
  for(const dark of [false,true])for(const active of [false,true]){
    await js(`document.documentElement.classList.toggle('dark',${dark});host.dataset.actief='${active}';col.dataset.linksWeg='true';delete col.dataset.linksPeek;rand.getAnimations().forEach(a=>a.finish());pane.getAnimations().forEach(a=>a.finish());`);
    await new Promise(r=>setTimeout(r,260));
    const baseline=(await rgba())(20,100);
    // Idle has no margin tint when closed. The independent panel tint is
    // measured at its fully open position, then checked throughout the slide.
    await js("col.dataset.linksWeg='false';[...rand.getAnimations(),...pane.getAnimations()].forEach(a=>a.finish())");await new Promise(r=>setTimeout(r,260));const paneTint=(await rgba())(20,100);
    await js("col.dataset.linksWeg='true';[...rand.getAnimations(),...pane.getAnimations()].forEach(a=>a.finish())");await new Promise(r=>setTimeout(r,260));
    assert.equal(await js("getComputedStyle(host).getPropertyValue('--page').trim()"),dark?'#141c25':'#ecf0f3');
    if(!active)assert.notDeepEqual(paneTint,baseline,'Open sidebar retains a tint while the closed idle map has no edge tint');
    const measure=async(open,kind)=>{
      await js(`getComputedStyle(rand).width; ${kind==='pin'?"col.dataset.linksWeg='"+(!open)+"'":"col.dataset.linksWeg='true';"+(open?"col.dataset.linksPeek='true'":"delete col.dataset.linksPeek")};getComputedStyle(rand).width;getComputedStyle(pane).transform;[...rand.getAnimations(),...pane.getAnimations()].forEach(a=>{a.pause();a.currentTime=0});`);
      for(const t of [0,50,100,150,199]){
        const geometry=await js(`[...rand.getAnimations(),...pane.getAnimations()].forEach(a=>a.currentTime=${t});({width:rand.getBoundingClientRect().width,content:getComputedStyle(pane,'::before').content,visible:getComputedStyle(pane).visibility})`);
        const gesloten=active?49:0,afstand=500-gesloten;const w=open?gesloten+afstand*t/200:500-afstand*t/200;
        assert(Math.abs(geometry.width-w)<2,JSON.stringify({dark,active,open,kind,t,geometry,w}));
        assert.equal(geometry.content,'none');
        const pixel=await rgba();
        for(const x of [1,20,47]){if(active||x<geometry.width-3)assert.deepEqual(pixel(x,100),active?baseline:paneTint,JSON.stringify({dark,active,kind,open,t,x}));else if(x>geometry.width+3)assert.deepEqual(pixel(x,100),baseline);}
        const edge=Math.floor(geometry.width)-3;if(edge>50)assert.deepEqual(pixel(edge,100),active?baseline:paneTint,active?'Actieve kaart heeft geen tweede tint over paneel':'Een enkele tint binnen de gehele panelbreedte');
        if(geometry.width<480){const outside=pixel(Math.ceil(geometry.width)+4,100);assert.deepEqual(outside,baseline,'Buiten de schuivende zijbalk blijft de kaart egaal, zonder extra randtint');}
      }
      await js('[...rand.getAnimations(),...pane.getAnimations()].forEach(a=>a.finish())');
    };
    for(const kind of ['pin','hover']){await measure(true,kind);await measure(false,kind)}
    console.log(`OK ${dark?'donker':'licht'} / ${active?'actief':'rust'}: 20 tussenframes, vaste basiskleur ${baseline}`);
  }
  await js("host.hidden=true;col.dataset.linksWeg='false';");
  assert.notEqual(await js("getComputedStyle(pane,'::before').content"),'none','Fallbackpaneel blijft bestaan zonder kaart');
  console.log('Geen dubbele tint tijdens schuiven; pin/hover, rust/actief, donker/licht en fallback bevestigd.');
} finally {socket?.close();proc.kill();await new Promise(r=>setTimeout(r,300));rmSync(dir,{recursive:true,force:true})}
