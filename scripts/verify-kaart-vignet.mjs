import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';
const source=readFileSync('app/globals.css','utf8');
const css=source.slice(source.indexOf('/* Focus kaart: same board'));
assert(css.includes('Actieve kleurkaart: één doorlopend buitenrandvignet'));
const before=css.replace(/  \/\* Actieve kleurkaart:[\s\S]*?(?=  \.focus-kaart-credits\.focus-kaart-credits-vast)/,'').replace(/  \/\* De rail, ook[\s\S]*?(?=  \/\* Alleen de functionele)/,'');
assert(before!==css);
let html=readFileSync('experiments/focus-map-vignette/index.html','utf8');
html=html.replace('</style><body>','</style><style id="actual-css">'+css+'</style><style>html{--page:#f2f2f2;--muted:#59616b;--line:#ffffffce}.dark{--page:#1f1f21;--muted:#b8bdc9}.gskin2-dashboard{position:relative;isolation:isolate;width:1440px;height:940px;background:var(--page)}.gskin2-dashboard>main{position:absolute;inset:0}.focus-kaart-achtergrond{--kaart-kader-links:49px!important;--kaart-kader-rechts:360px!important;--kaart-kader-boven:224px!important;--kaart-kader-onder:145px!important;--kaart-canvas-links:0px;--kaart-canvas-boven:0px;--kaart-canvas-breedte:1440px;--kaart-canvas-hoogte:940px}.gskin2-context-vak{position:absolute;top:224px;left:49px;width:426px;height:570px;transition:transform .2s linear;pointer-events:auto}.gskin2-columns[data-links-weg=true]:not([data-links-peek=true]) .gskin2-context-vak{transform:translateX(-100%);visibility:hidden}.gskin2-columns[data-links-weg=true][data-links-peek=true] .gskin2-context-vak{visibility:visible}.gskin2-context-vak::before{content:"";position:absolute;background:var(--page)}.gskin2-columns{position:absolute;inset:0;pointer-events:none}.focus-kaart-canvas #map{position:absolute;inset:0}.focus-kaart-credits-vast{left:49px!important;bottom:15px!important;right:12px!important}.atelier-rail{left:1080px;right:49px;top:253px;bottom:145px}.atelier-rail-scroll>section.mt-6>h2::after{content:"";position:absolute;background:var(--page);height:10px;width:100%}.atelier-todo-kop{position:relative;background:var(--page)}.atelier-rail-scroll>section.mt-6{background:var(--page)}.atelier-rail-scroll>section.mt-6>h2{background:var(--page)}.atelier-rail .day{font-size:11px}.measure #map svg{visibility:hidden}.measure #map{background:#65a399}.measure main,.measure .focus-kaart-credits{visibility:hidden!important}</style><body><div class="gskin2-dashboard" id="board"><div class="focus-kaart focus-kaart-achtergrond" data-gereed="true" data-actief="true" data-afgedekt="false" data-laag="kaart"><div class="focus-kaart-canvas" id="canvas">');
html=html.replace('</svg></div><div id="vignette"></div>','</svg></div></div><div class="focus-kaart-sluier"></div><div class="focus-kaart-rand boven"></div><div class="focus-kaart-rand onder"></div><div class="focus-kaart-rand links"></div><div class="focus-kaart-rand rechts"></div></div><div class="focus-kaart-credits focus-kaart-credits-vast" data-actief="true"><a href="#bron">Proefbron</a></div><main><div class="gskin2-columns" data-links-weg="true"><div class="gskin2-context-vak" inert></div>');
html=html.replace('<header>','<header class="atelier-hero">').replace('<aside class="rail">','<aside class="rail atelier-rail"><div class="atelier-rail-scroll">').replace('<h2>Nog te doen.','<h2 class="atelier-todo-kop">Nog te doen.').replace('<h2>Bestellingen.</h2>','<section class="mt-6"><h2>Bestellingen.</h2>').replace('</aside>','</section></div></aside>').replace('</footer>','</footer></div></main></div>');
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir=mkdtempSync(join(tmpdir(),'focus-vignet-css-')),file=join(dir,'fixture.html');
writeFileSync(file,html);
const proc=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(dir,'profile'),'--window-size=1440,940','about:blank'],{stdio:'ignore'});let socket;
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
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:940,deviceScaleFactor:1,mobile:false});
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await js("var host=document.querySelector('.focus-kaart-achtergrond'),sluier=host.querySelector('.focus-kaart-sluier'),cols=document.querySelector('.gskin2-columns'),pane=cols.querySelector('.gskin2-context-vak'),style=document.querySelector('#actual-css'),credit=document.querySelector('.focus-kaart-credits-vast'),order=document.querySelector('.atelier-rail-scroll>section.mt-6'),canvas=document.querySelector('#canvas');");
  const screenshot=async name=>{const s=await cdp('Page.captureScreenshot',{format:'png'});const b=Buffer.from(s.data,'base64');if(name)writeFileSync(join(dir,name),b);return b};
  const pixel=async()=>{const {data,info}=await sharp(await screenshot()).removeAlpha().raw().toBuffer({resolveWithObject:true});return (x,y)=>Array.from(data.subarray((y*info.width+x)*3,(y*info.width+x)*3+3))};
  const delta=(a,b)=>a.reduce((n,x,i)=>n+Math.abs(x-b[i]),0);
  for(const dark of [false,true]){
    const label=dark?'dark':'light';
    await js(`document.documentElement.classList.toggle('dark',${dark});host.dataset.actief='true';host.dataset.afgedekt='false';`);
    await new Promise(r=>setTimeout(r,160));
    assert.equal(await js("getComputedStyle(sluier).opacity"),'1');
    assert.equal(await js("getComputedStyle(sluier).pointerEvents"),'none');
    for(const side of ['boven','onder','links','rechts']){
      const r=await js(`(()=>{const s=getComputedStyle(host.querySelector('.focus-kaart-rand.${side}'));return [s.backgroundColor,s.backdropFilter,s.maskImage,s.pointerEvents]})()`);
      assert.deepEqual(r,['rgba(0, 0, 0, 0)','none','none','auto'],side);
    }
    assert.equal(await js('getComputedStyle(order).backgroundColor'),'rgba(0, 0, 0, 0)');
    assert.equal(await js('getComputedStyle(order).backdropFilter'),'none');
    assert.equal(await js("getComputedStyle(document.querySelector('.atelier-todo-kop')).backgroundColor"),'rgba(0, 0, 0, 0)','Bestaande titelclip blijft zonder rechthoekige achtergrond');
    assert.equal(await js("getComputedStyle(order.querySelector('h2'),'::after').content"),'none');
    const originalCredit=await js("JSON.stringify(credit.getBoundingClientRect())");
    await screenshot('production-vignet-'+label+'.png');
    const hit=await js("[document.elementFromPoint(720,460)?.id,document.elementFromPoint(5,460)?.className,document.elementFromPoint(720,5)?.className,document.elementFromPoint(1430,460)?.className,document.elementFromPoint(720,930)?.className]");
    assert.equal(hit[0],'canvas'); // direct hit on the single map canvas
    assert.match(hit[1],/focus-kaart-rand links/);assert.match(hit[2],/focus-kaart-rand boven/);assert.match(hit[3],/focus-kaart-rand rechts/);assert.match(hit[4],/focus-kaart-rand onder/);
    await js("document.body.classList.add('measure');sluier.style.visibility='hidden'");const raw=await pixel();
    await js("sluier.style.visibility=''");const active=await pixel();
    assert(delta(raw(720,460),active(720,460))<=2,'Midden van de actieve kleurkaart blijft onaangetast');
    for(const p of [[5,460],[1430,460],[720,5],[720,930]])assert(delta(raw(...p),active(...p))>20,'Geleidelijke tint aan buitenrand');
    assert(delta(raw(1080,460),active(1080,460))>delta(raw(360,460),active(360,460))+15,'Rechtervignet bestrijkt de volledige zijbalk en is breder dan links');
    // Left panel animation changes only original hitbox width, never the active map tint.
    for(const mode of ['pin','hover']){
      await js(mode==='pin'?"cols.dataset.linksWeg='false'":"cols.dataset.linksWeg='true';cols.dataset.linksPeek='true'");
      const panel=await pixel();for(const pos of [[20,460],[200,460],[400,460],[500,460]])assert.deepEqual(panel(...pos),active(...pos));
      await js("cols.dataset.linksWeg='true';delete cols.dataset.linksPeek");
    }
    await js("document.body.classList.remove('measure')");assert.equal(await js("JSON.stringify(credit.getBoundingClientRect())"),originalCredit,'Credit positie hersteld');
    await js("host.dataset.actief='false';credit.dataset.actief='false'");await new Promise(r=>setTimeout(r,760));const idle=await screenshot('production-rust-'+label+'.png');
    const idleStyle=await js(`(()=>{const s=getComputedStyle(sluier),c=getComputedStyle(canvas),edges=['boven','onder','rechts'].map(k=>{const es=getComputedStyle(host.querySelector('.focus-kaart-rand.'+k));return [es.backgroundColor,es.backdropFilter,es.maskImage]});return {opacity:s.opacity,background:s.backgroundImage,canvasOpacity:c.opacity,canvasFilter:c.filter,edge:edges,left:host.querySelector('.focus-kaart-rand.links').getBoundingClientRect().width};})()`);
    assert.equal(idleStyle.opacity,'0');assert.match(idleStyle.background,/linear-gradient/); /* invisible at opacity 0; retained for a smooth fade */ assert.equal(idleStyle.canvasOpacity,dark?'0.26':'0.13');assert.match(idleStyle.canvasFilter,/grayscale\(1\)/);assert.equal(idleStyle.left,0);assert(idleStyle.edge.every(e=>JSON.stringify(e)===JSON.stringify(['rgba(0, 0, 0, 0)','none','none'])));
    await js("document.body.classList.add('measure')");const idleFlat=await pixel();for(const p of [[5,460],[720,5],[1430,460],[720,930]])assert.deepEqual(idleFlat(...p),idleFlat(720,460),'Idle has one uniform background without edge shade');await js("document.body.classList.remove('measure')");
    await js('style.textContent='+JSON.stringify(before));const idleBefore=await screenshot();assert(idle.equals(idleBefore),'Active-only vignet CSS does not change idle pixels');
    await js('style.textContent='+JSON.stringify(css));
    await js("host.dataset.actief='true';host.dataset.afgedekt='true';credit.dataset.actief='true';credit.dataset.afgedekt='true';credit.inert=true");
    assert.equal(await js('getComputedStyle(canvas).pointerEvents'),'none');assert.match(await js('getComputedStyle(canvas).filter'),/blur\(4px\)/);assert.equal(await js('credit.inert'),true);
    assert.equal(await js('getComputedStyle(sluier).opacity'),'0.68','Afgedekte kaart blijft op de oude privacysluier');
    await js("host.dataset.afgedekt='false';credit.dataset.afgedekt='false';credit.inert=false");
    console.log(`OK ${label}: actieve kleurkaart, asymmetrisch vignet, geen dubbele tint, pin/hover, hitgebieden, bronpositie, rust zonder vignet en met bestaande zachte kaartfilter, privacy.`);
  }
  console.log('Visuele CSS-proef: '+dir);
} finally {socket?.close();proc.kill();await new Promise(r=>setTimeout(r,300));rmSync(join(dir,'profile'),{recursive:true,force:true})}
