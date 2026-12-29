import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DENK_PROFIEL, denkPulse, maakLijnbeweging, herhaalBinnenVenster, lijnKlikActie, liveLijnStatus, lijnStatus, spraakAmplitude, spraakSinus} from "../lib/briefing-lijnen.ts";
assert.equal(lijnKlikActie(true,false,false),"live","Stille lijn opent direct dezelfde Phonic-route");
assert.equal(lijnKlikActie(true,true,false),"briefing","Klaargelegde spraak blijft beschikbaar");
assert.equal(lijnKlikActie(true,false,true),"briefing","Herhalen binnen 30 seconden blijft behouden");
assert.equal(lijnKlikActie(false,false,false),"briefing","Zonder Phonic blijft lokale spraakbediening intact");
for(const state of ["connecting","listening","thinking","speaking"]) assert.notEqual(liveLijnStatus({active:true,state},false,false,false),"rust");
assert.equal(liveLijnStatus({active:true,state:"listening"},true,false,false),"luistert");
assert.equal(liveLijnStatus({active:false,state:"armed"},false,false,false),"rust");
assert.equal(liveLijnStatus({active:false,state:"idle"},true,false,false),"gereed");
assert.equal(lijnStatus(false,false),"rust");
assert(herhaalBinnenVenster(1000,31000));
assert(!herhaalBinnenVenster(1000,31001));
assert(!herhaalBinnenVenster(1000,999));
assert.equal(lijnStatus(true,false),"gereed");
assert.equal(lijnStatus(false,true),"spreekt");
assert.equal(lijnStatus(true,true),"spreekt");
assert.equal(lijnStatus(false,false,true),"denkt");
assert.equal(lijnStatus(true,false,true),"denkt");
assert.equal(lijnStatus(true,true,true),"spreekt");
for (const meter of [{gemiddeld:-160,piek:-160},{gemiddeld:-80,piek:-60}]) assert.equal(spraakAmplitude(meter),0);
const zacht=spraakAmplitude({gemiddeld:-42,piek:-30});
const luid=spraakAmplitude({gemiddeld:-12,piek:-4});
assert(zacht>0 && luid>zacht && luid<=1);
assert.equal(spraakAmplitude({gemiddeld:NaN,piek:NaN}),0);
assert.equal(spraakSinus(450,3,8,1,.61,0),spraakSinus(450,3,8,4,2.44,0),"Stilte geeft geen bewegende golf");
assert.notEqual(spraakSinus(450,3,8,1,.61,luid),spraakSinus(450,3,8,1,.61,zacht),"Echte luidheid verandert de vorm");
assert.notEqual(spraakSinus(450,3,8,1,.61,luid),spraakSinus(450,3,8,4,2.44,luid),"Spraak heeft een vloeiende fase");
for(let lijn=0;lijn<8;lijn++) for(let x=0;x<=900;x+=4) for(let fase=0;fase<Math.PI*2;fase+=.5) {
  const y=spraakSinus(x,lijn,8,fase,fase*.61,1);
  assert(y>=0&&y<=180,"Golf blijft binnen het bestaande SVG-venster");
}
const asset=readFileSync(new URL("../public/atelier-lijnen.svg",import.meta.url),"utf8");
const rustAsset=readFileSync(new URL("../public/atelier-lijnen-rust.svg",import.meta.url),"utf8");
const ys=d=>[...d.matchAll(/[ML]-?[\d.]+ (-?[\d.]+)/g)].map(m=>Number(m[1]));
// Referentie uit de expliciet goedgekeurde 10%-preview, op zijn originele 620×88 schaal.
const cycle=1.50,duur=2.15,tussen=.30;
// Clean stylised QRS complex: above and below the baseline, no residual ripples.
function previewShape(u,t){if(u<=.10)return 44;const e=Math.pow(Math.max(0,Math.sin(Math.PI*u)),.78);const slag=(start,kracht)=>{const a=(t-start)/duur;if(a<=0||a>=1)return 0;const center=1.2*a-.10,q=(center-.10)/.90;if(q<=0||q>=1)return 0;const z=u-center;const knopen=[[-.043,0],[-.008,-25],[.009,11],[.036,0]];let golf=0;for(let i=1;i<knopen.length;i++){const [x0,y0]=knopen[i-1],[x1,y1]=knopen[i];if(z>=x0&&z<=x1){const p=(z-x0)/(x1-x0),smooth=p*p*(3-2*p);golf=y0+(y1-y0)*smooth;break;}}const peak=.36,phase=q<peak?q/peak:(1-q)/(1-peak);const gain=Math.sin(Math.PI*.5*phase)**2;const left=Math.min(1,(u-.10)/.025);return kracht*gain*left*left*(3-2*left)*golf;};return 44+e*(slag(0,1)+slag(tussen,.86)+slag(-cycle,1)+slag(-cycle+tussen,.86)+slag(-2*cycle,1)+slag(-2*cycle+tussen,.86));}
let maximum=0;
for(let f=0;f<=100;f++)for(let x=0;x<=900;x+=5){
  const y=denkPulse(x,f/100);
  maximum=Math.max(maximum,Math.abs(y-90));
  assert(y>=0&&y<=180,"ECG blijft binnen SVG");
  assert.equal(denkPulse(x,0,false),90,"De eerste hartslag begint vanuit een rechte lijn");
  if(x<=90)assert.equal(y,90,"Eerste 10% blijft exact vlak");
  assert(Math.abs(y-(90+(180/88)*(previewShape(x/900,(f/100)*cycle)-44)))<1e-8,"Exact dezelfde genormaliseerde vorm als de goedgekeurde preview");
}
assert(maximum>32&&maximum<60,"Zichtbare, subtiele ECG-uitslag");
assert.equal(DENK_PROFIEL.periode,1.50);
let slagen=0,inSlag=denkPulse(450,0)<73;
for(let ms=0;ms<1500;ms+=2){const hoog=denkPulse(450,ms/1500)<73;if(hoog&&!inSlag)slagen++;inSlag=hoog;}
assert.equal(slagen,2,"Twee herkenbare ECG-slagen per cyclus");
for(let x=0;x<=900;x+=5){
  assert(Math.abs(denkPulse(x,0)-denkPulse(x,1))<.04,"Opeenvolgende cycli sluiten naadloos aan");
  assert(Math.abs(denkPulse(x,1,false)-denkPulse(x,0,true))<.04,"Ook de eerste cyclus sluit naadloos aan");
}
console.log(`ECG: 10% vlak, 2 slagen per cyclus, maximaal ${maximum.toFixed(2)} SVG-eenheden, exact goedgekeurde preview.`);
console.log("Rust, wachtende boodschap, zichtbare denkbeweging en spraaksinus: OK");

// Een volledige omloop in één van de twee sinussen mag de andere niet resetten.
const tau=2*Math.PI, eps=.001;
for(let lijn=0;lijn<8;lijn++) for(let x=0;x<=900;x+=5){
  const a=spraakSinus(x,lijn,8,tau-eps,2,1);
  const b=spraakSinus(x,lijn,8,eps,2+2*eps*.61,1);
  assert(Math.abs(a-b)<.12,"Hoofdgolf sluit naadloos aan op eigen omloop");
  const c=spraakSinus(x,lijn,8,1,tau-eps,1);
  const d=spraakSinus(x,lijn,8,1+2*eps/.61,eps,1);
  assert(Math.abs(c-d)<.19,"Nevengolf sluit naadloos aan op eigen omloop");
}
// Gebruik de echte SVG-geometrie en renderer met een gecontroleerde 60fps-klok.
// Constante meters isoleren de fasesprong; er wordt geen audio gegenereerd.
const bronpaden=[...asset.matchAll(/<path d="([^"]+)"([^>]*)><animate[^>]*values="([^"]+)"/g)];
assert.equal(bronpaden.length,8);
const rustpaden=[...rustAsset.matchAll(/<path d="([^"]+)"([^>]*)/g)];assert.equal(rustpaden.length,8);
for(const p of rustpaden){const y=ys(p[1]);assert.equal(y[0],90);assert.equal(y.at(-1),90);}
// De gemiddelde middenlijn heeft geen opgaande helling of plotselinge duik.
const posities=rustpaden.map(p=>ys(p[1]));for(let j=0;j<posities[0].length;j++)assert(Math.abs(posities.reduce((a,b)=>a+b[j],0)/8-90)<10);
const element=(attrs={})=>({attrs,style:{setProperty(){}},getAttribute(k){return this.attrs[k]??null},setAttribute(k,v){this.attrs[k]=v;}});
let nu=1000, volgend=null;
globalThis.fetch=async url=>({ok:true,text:async()=>url.endsWith("-rust.svg")?rustAsset:asset});
globalThis.DOMParser=class{parseFromString(tekst){return {querySelectorAll:()=> (tekst===rustAsset?rustpaden:bronpaden).map(m=>({...element({d:m[1],stroke:m[2].match(/stroke="([^"]+)"/)?.[1]??'#111','stroke-width':'1.15'}),querySelector:()=>element({values:m[3]})}))}}};
globalThis.document={createElementNS:()=>element()};
globalThis.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
globalThis.performance={now:()=>nu};
globalThis.requestAnimationFrame=cb=>{volgend=cb;return 1};
globalThis.cancelAnimationFrame=()=>{volgend=null};
const svg={children:[],replaceChildren(...e){this.children=e}};
let meter={gemiddeld:-9,piek:-9};
const motor=await maakLijnbeweging(svg,()=>meter);
const snap=()=>svg.children.map(e=>e.getAttribute('d'));
const rust=snap();assert.deepEqual(rust,rustpaden.map(p=>p[1]),"De SVG-renderer begint exact met het nieuwe rustbeeld");
const stap=()=>{nu+=1000/60;const cb=volgend;volgend=null;cb?.(nu);};
const opaciteiten=()=>svg.children.map(e=>Number(e.getAttribute('opacity')));
const dikkes=()=>svg.children.map(e=>Number(e.getAttribute('stroke-width')));
motor.beweeg('denkt','aandacht');for(let i=0;i<20;i++)stap();
assert(opaciteiten().some(o=>o>0&&o<1),"Overige lijnen verdwijnen vloeiend");
for(let i=0;i<60;i++)stap();
assert.deepEqual(opaciteiten(),[0,0,0,1,0,0,0,0],"Exact één lijn in denkstand");
assert.equal(dikkes()[3],2.05);
for(let i=0;i<90;i++)stap(); // vanaf de tweede cyclus is de overlap volledig actief.
const pulseA=snap()[3];for(let i=0;i<70;i++)stap();assert.notEqual(snap()[3],pulseA,"Impuls reist over de lijn");
for(let i=0;i<380;i++)stap();assert.equal(snap()[3],pulseA,"Vijf ECG-cycli in 7,5 seconden sluiten naadloos aan");
motor.beweeg('spreekt','aandacht');for(let i=0;i<12;i++)stap();assert(opaciteiten().some(o=>o>0&&o<1),"Overige lijnen komen vloeiend terug");for(let i=0;i<68;i++)stap();
assert(opaciteiten().every(o=>o===1));assert(dikkes().every(d=>d===1.15));
let prev=snap().map(ys), grootsteSprong=0;
for(let i=0;i<600;i++){
  stap();const nieuw=snap().map(ys);
  for(let l=0;l<nieuw.length;l++)for(let j=0;j<nieuw[l].length;j++)grootsteSprong=Math.max(grootsteSprong,Math.abs(nieuw[l][j]-prev[l][j]));
  prev=nieuw;
}
assert(grootsteSprong>1&&grootsteSprong<12,`Geen fasesprong in tien seconden echte spraaksinus: ${grootsteSprong.toFixed(2)}`);
motor.beweeg('rust','rust');for(let i=0;i<50;i++)stap();
assert.deepEqual(snap(),rust,"Vloeit exact terug naar oorspronkelijke stilstaande vorm");
assert(opaciteiten().every(o=>o===1));
motor.beweeg('gereed','aandacht');for(let i=0;i<40;i++)stap();assert(opaciteiten().every(o=>o===1));
motor.beweeg('denkt','aandacht');for(let i=0;i<10;i++)stap();motor.beweeg('rust','rust');for(let i=0;i<50;i++)stap();assert.deepEqual(snap(),rust);assert(opaciteiten().every(o=>o===1));
// Ook nul audio-energie mag in een open gesprek niet stilstaan.
meter={gemiddeld:-160,piek:-160};
motor.beweeg('luistert','rust',true);for(let i=0;i<80;i++)stap();const luisterA=snap();for(let i=0;i<36;i++)stap();assert.notDeepEqual(snap(),luisterA);assert.notDeepEqual(snap(),rust);
motor.beweeg('spreekt','rust',true);for(let i=0;i<80;i++)stap();const stilA=snap();for(let i=0;i<36;i++)stap();assert.notDeepEqual(snap(),stilA);assert.notDeepEqual(snap(),rust);
motor.beweeg('rust','rust',false);for(let i=0;i<55;i++)stap();assert.deepEqual(snap(),rust);assert.equal(volgend,null);
motor.ruimOp();
console.log(`Doorlopende spraaksinus: grootste 60fps-stap ${grootsteSprong.toFixed(2)} SVG-eenheden, exact rustbeeld na afloop.`);
