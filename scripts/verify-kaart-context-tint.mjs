import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const css=readFileSync('app/globals.css','utf8');
// Actual production selectors, used in their original desktop media scope.
const start=css.indexOf('/* One translucent left glass surface');
const end=css.indexOf(':root:not(.dark)',start);
assert(start>=0&&end>start);
const rules=css.slice(start,end);
const dir=mkdtempSync(join(tmpdir(),'focus-context-tint-'));
try{
 const html=`<!doctype html><meta charset="utf-8"><style>html{--page:#f2f2f2}.dark{--page:#1f1f21}.gskin2-context-vak::before{content:"";position:absolute;background:var(--page)}${rules}</style><main class="gskin2-dashboard"><div class="focus-kaart-achtergrond" data-gereed="true"></div><div class="gskin2-columns"><div class="gskin2-context-vak"></div></div></main><pre id="result"></pre><script>
 const host=document.querySelector('.focus-kaart-achtergrond'),cols=document.querySelector('.gskin2-columns'),pane=document.querySelector('.gskin2-context-vak'),out=[];
 const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d',{willReadFrequently:true});
 for(const dark of [false,true])for(const active of [false,true])for(const mode of ['pinned','peek','closing']){
  document.documentElement.classList.toggle('dark',dark);host.dataset.actief=String(active);cols.dataset.linksWeg=String(mode!=='pinned');cols.dataset.linksPeek=String(mode==='peek');
  const s=getComputedStyle(pane,'::before');ctx.clearRect(0,0,1,1);ctx.fillStyle=s.backgroundColor;ctx.fillRect(0,0,1,1);
  out.push({dark,active,mode,rgba:[...ctx.getImageData(0,0,1,1).data],blur:s.backdropFilter});
 }
 document.querySelector('#result').textContent=JSON.stringify(out);
 </script>`;
 const file=join(dir,'fixture.html');writeFileSync(file,html);
 const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
 const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--no-sandbox','--user-data-dir='+join(dir,'profile'),'--window-size=1280,480','--dump-dom',pathToFileURL(file).href],{encoding:'utf8',timeout:20000});
 assert.equal(result.status,0,result.stderr);const text=result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];assert(text);const rows=JSON.parse(text);assert.equal(rows.length,12);
 for(const x of rows){const wanted=x.dark?(x.mode==='pinned'?[31,31,33]:[40,40,44]):[242,242,242];const alpha=Math.round(255*(x.dark?(x.active?.80:.96):(x.active?.55:.86)));for(let i=0;i<3;i++)assert(Math.abs(x.rgba[i]-wanted[i])<=1,JSON.stringify(x));assert.equal(x.rgba[3],alpha,JSON.stringify(x));assert.equal(x.blur,x.dark?'blur(12px)':'none',JSON.stringify(x));}
 console.log('12 actual computed pane variants: dark floating tint, exact unchanged alphas/blur and pinned/light preservation; closing matches peek.');
}finally{rmSync(dir,{recursive:true,force:true})}
