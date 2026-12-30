/** Focus maakt klokverwijzingen uit de bron; Hermes kiest alleen formulering en relevantie. */
import type { HermesSnapshot } from "./sam-hermes";

const uren=["twaalf","een","twee","drie","vier","vijf","zes","zeven","acht","negen","tien","elf"];
const tot19=["nul","een","twee","drie","vier","vijf","zes","zeven","acht","negen","tien","elf","twaalf","dertien","veertien","vijftien","zestien","zeventien","achttien","negentien"];
const tientallen=["","","twintig","dertig","veertig","vijftig"];
function getal(n:number):string {
  if(n<20)return tot19[n];
  const een=n%10, tien=tientallen[Math.floor(n/10)];
  return een ? (een===2?"tweeën":een===3?"drieën":tot19[een]+"en")+tien : tien;
}
export function spreekKloktijd(uur:number,minuut:number):string {
  const dagdeel=uur<6?"'s nachts":uur<12?"'s ochtends":uur<18?"'s middags":"'s avonds";
  const deze=uren[uur%12], volgende=uren[(uur+1)%12];
  if(minuut===0)return uur===0?"middernacht":uur===12?"twaalf uur 's middags":deze+" uur "+dagdeel;
  if(minuut===30)return "half "+volgende+" "+dagdeel;
  if(minuut===15)return "kwart over "+deze+" "+dagdeel;
  if(minuut===45)return "kwart voor "+volgende+" "+dagdeel;
  if(minuut===5||minuut===10)return getal(minuut)+" over "+deze+" "+dagdeel;
  if(minuut===50||minuut===55)return getal(60-minuut)+" voor "+volgende+" "+dagdeel;
  if(minuut===20||minuut===25)return getal(30-minuut)+" voor half "+volgende+" "+dagdeel;
  if(minuut===35||minuut===40)return getal(minuut-30)+" over half "+volgende+" "+dagdeel;
  return (minuut<30?getal(minuut)+(minuut===1?" minuut":"")+" over "+deze:getal(60-minuut)+(minuut===59?" minuut":"")+" voor "+volgende)+" "+dagdeel;
}
type Klok={datum:string;uur:number;minuut:number};
type TijdRef=Klok&{code:string;titel:string;soort:"agenda"|"taak";eind:boolean;spraak:string;hhmm:string};
const isKlok=(u:unknown,m:unknown):u is number=>typeof u==="number"&&typeof m==="number"&&Number.isInteger(u)&&Number.isInteger(m)&&u>=0&&u<24&&m>=0&&m<60;
const lokaal=(waarde:unknown):Klok|null=>{
  if(typeof waarde!=="string"||!waarde.includes("T"))return null;
  const d=new Date(waarde);if(!Number.isFinite(d.getTime()))return null;
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Amsterdam",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(d);
  const p=(t:string)=>parts.find(x=>x.type===t)?.value;
  return {datum:p("year")+"-"+p("month")+"-"+p("day"),uur:Number(p("hour")),minuut:Number(p("minute"))};
};
const tekst=(v:unknown)=>typeof v==="string"?v:"";
export function bereidHermesTijden(snapshot:HermesSnapshot) {
  const refs:TijdRef[]=[];
  const voeg=(klok:Klok,titel:string,soort:TijdRef["soort"],nummer:number,eind=false) => {
    const code="[TIJD_"+(soort==="agenda"?"A":"T")+nummer+(eind?"_E":"")+"]";
    const hhmm=String(klok.uur).padStart(2,"0")+":"+String(klok.minuut).padStart(2,"0");
    const ref={...klok,code,titel,soort,eind,hhmm,spraak:spreekKloktijd(klok.uur,klok.minuut)};
    refs.push(ref);
    return {datum:ref.datum,lokaleTijd:hhmm,tijdCode:code};
  };
  const agenda=snapshot.agenda.map((item,i)=>{
    const {titel,start,einde,uur,minuut,heleDag,...overig}=item as Record<string,unknown>;
    const naam=tekst(titel);
    if(heleDag)return {...overig,titel,heleDag:true,datum:tekst(overig.datum)||tekst(start).slice(0,10)||snapshot.dag};
    const begin=lokaal(start)??(isKlok(uur,minuut)?{datum:tekst(overig.datum)||snapshot.dag,uur,minuut:minuut as number}:null);
    const eind=lokaal(einde);
    const eerste=begin&&snapshot.agendaBeschikbaar!==false?voeg(begin,naam,"agenda",i+1):null;
    const laatste=eind&&snapshot.agendaBeschikbaar!==false?voeg(eind,naam,"agenda",i+1,true):null;
    return {...overig,titel,heleDag:false,...(eerste??{}),...(laatste?{eindDatum:laatste.datum,eindTijd:laatste.lokaleTijd,eindTijdCode:laatste.tijdCode}:{})};
  });
  const taken=snapshot.taken.map((item,i)=>{
    const {titel,tijd,datum,afgehandeld,...overig}=item as Record<string,unknown>;
    const match=/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(tekst(tijd));
    const ref=match&&datum&&!afgehandeld&&snapshot.takenBeschikbaar!==false?voeg({datum:tekst(datum),uur:Number(match[1]),minuut:Number(match[2])},tekst(titel),"taak",i+1):null;
    return {...overig,titel,datum,afgehandeld,...(ref??{})};
  });
  return {snapshot:{...snapshot,agenda,taken},refs};
}
const normaliseer=(s:string)=>s.toLocaleLowerCase("nl-NL").replace(/[^\p{L}\p{N}]+/gu," ").trim();
const klokwoord="(?:een|één|éen|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|vijftien|zestien|zeventien|achttien|negentien|twintig|eenentwintig|tweeëntwintig|drieëntwintig|\\d{1,2})";
const vrijeKlok=new RegExp("\\b(?:(?:half|kwart\\s+(?:voor|over))\\s+"+klokwoord+"|(?:om|tegen|rond|omstreeks)\\s+"+klokwoord+"(?:\\s+uur)?(?![:.,]\\d|\\s+(?:dagen|dag|weken|week|maanden|maand|taken|facturen|euro|cent|januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\\b)|(?:vanaf|tot)\\s+"+klokwoord+"\\s+uur)\\b","iu");
const cijferKlok=/\b(?:[01]?\d|2[0-3])(?::[0-5]\d(?:\s*(?:uur|u))?|[.][0-5]\d\s*(?:uur|u))\b(?!(?:[.,]\d))/;
const tokenPatroon=/\[TIJD_[AT]\d+(?:_E)?\]/g;
const negeerWoorden=new Set(["vandaag","morgen","agenda","taak","taken","afspraak","afspraken","fictief","fictieve","gepland","overleg","staat","staan","klaar","doen","bellen","alleen","gehele","dienst"]);
const inhoudsWoorden=(s:string)=>normaliseer(s).split(" ").filter(w=>w.length>=4&&!/^\d+$/.test(w)&&!negeerWoorden.has(w));
function titelScore(titel:string,clausule:string) {
  const naam=normaliseer(titel), tekst=normaliseer(clausule);
  if(!naam)return 0;
  if(naam.length>=4&&tekst.includes(naam))return 10;
  const woorden=inhoudsWoorden(titel), aanwezig=inhoudsWoorden(clausule);
  return woorden.reduce((score,w)=>score+(aanwezig.includes(w)?3:aanwezig.some(a=>Math.min(a.length,w.length)>=5&&(a.includes(w)||w.includes(a)))?2:0),0);
}
function grensVoor(tekst:string,pos:number) {
  const voor=tekst.slice(0,pos);
  const mark=[...voor.matchAll(/[,;.!?]\s+|\n+/g)].at(-1);
  return mark?(mark.index??0)+mark[0].length:0;
}
function grensNa(tekst:string,pos:number) {
  const mark=/[,;.!?]\s+|\n+/.exec(tekst.slice(pos));
  return mark?pos+mark.index:tekst.length;
}
export function herstelVrijeKloktijden(tekst:string,refs:TijdRef[],vraagRefs:TijdRef[]):string|null {
  // Bewaar het verhaal van Hermes. Vervang alleen de vrije klokexpressies
  // wanneer ze ondubbelzinnig bij een bekend agenda-/taakitem horen.
  const patroon=new RegExp(vrijeKlok.source+"|"+cijferKlok.source,"giu");
  const matches=[...tekst.matchAll(patroon)];
  if(!matches.length)return tekst;
  let resultaat="",cursor=0;
  for(let i=0;i<matches.length;i++) {
    const m=matches[i],pos=m.index??0,eind=pos+m[0].length;
    let links=Math.max(grensVoor(tekst,pos),i?matches[i-1].index!+matches[i-1][0].length:0);
    const rechts=Math.min(grensNa(tekst,eind),matches[i+1]?.index??tekst.length);
    // '... bel je X en rond half negen heb je Y': het voegwoord
    // behoort aan de nieuwe klok, niet aan de voorgaande afspraak.
    const verbind=/\b(?:en|daarna|vervolgens|verder|later|dan)\s+(?:(?:om|rond|tegen|omstreeks)\s*)?$/i.exec(tekst.slice(links,pos));
    if(verbind)links+=verbind.index;
    const clausule=tekst.slice(links,rechts);
    const isEind=/\b(?:tot|eindigt|afgelopen|klaar om|eindtijd)\b/i.test(clausule);
    const passend=refs.filter(r=>r.eind===isEind);
    const ranking=passend.map(r=>({ref:r,score:titelScore(r.titel,clausule)})).sort((a,b)=>b.score-a.score);
    let gekozen=ranking[0]&&ranking[0].score>=2&&ranking[0].score-(ranking[1]?.score??0)>=2?ranking[0].ref:undefined;
    if(!gekozen&&matches.length===1){
      const specifiek=vraagRefs.filter(r=>r.eind===isEind);
      if(specifiek.length===1)gekozen=specifiek[0];
    }
    if(!gekozen)return null;
    const voorvoegsel=/^(om|tegen|rond|omstreeks|vanaf|tot)\s+/i.exec(m[0])?.[0]??"";
    resultaat+=tekst.slice(cursor,pos)+voorvoegsel+gekozen.code;
    cursor=eind;
  }
  return resultaat+tekst.slice(cursor);
}

export function verwerkHermesTijden(tekst:string,refs:TijdRef[],dag:string,gevraagd?:unknown):string {
  if(!tekst)return tekst;
  const vraag=gevraagd&&typeof gevraagd==="object"&&"vraag" in gevraagd?tekstWaarde(gevraagd.vraag):"";
  const normVraag=normaliseer(vraag), normAntwoord=normaliseer(tekst);
  const gevraagdItem=refs.filter(r=>r.titel&&normVraag.includes(normaliseer(r.titel)));
  const benoemd=refs.filter(r=>r.titel&&normAntwoord.includes(normaliseer(r.titel)));
  const overPlanning=gevraagdItem.length>0||benoemd.length>0||/\b(?:hoe laat|agenda|afspraak|afspraken|planning|taak|taken|dienst|kerstavonddienst)\b/i.test(vraag+" "+tekst);
  const bron=new Map(refs.map(r=>[r.code,r]));
  let betrouwbaarHersteld=false;
  if(overPlanning&&(vrijeKlok.test(tekst)||cijferKlok.test(tekst))){
    const hersteld=herstelVrijeKloktijden(tekst,refs,gevraagdItem);
    if(hersteld!==null){
      betrouwbaarHersteld=hersteld!==tekst&&[...tekst.matchAll(tokenPatroon)].length===0;
      tekst=hersteld;
    }
  }
  const tokens=[...tekst.matchAll(tokenPatroon)].map(m=>m[0]);
  const zonder=tekst.replace(tokenPatroon," ");
  let ongeldig=tokens.some(t=>!bron.has(t))||/\[TIJD_/i.test(zonder)||(overPlanning&&(vrijeKlok.test(zonder)||cijferKlok.test(zonder)));
  if(gevraagdItem.length && tokens.some(t=>bron.has(t)&&!gevraagdItem.some(r=>r.code===t)) && !benoemd.some(r=>!gevraagdItem.some(g=>g.titel===r.titel)))ongeldig=true;
  if(ongeldig&&!refs.length)return "De tijd kon ik niet betrouwbaar bepalen. Kijk even in je actuele Focus-overzicht.";
  // Een verwijzing mag niet bij een andere met naam genoemde afspraak staan.
  for(const zin of betrouwbaarHersteld?[]:tekst.split(/[,;.!?\n]+/)){
    const norm=normaliseer(zin);
    const kandidaten=refs.filter(r=>r.titel&&norm.includes(normaliseer(r.titel)));
    const genoemd=[...zin.matchAll(tokenPatroon)].map(m=>bron.get(m[0])).filter(Boolean) as TijdRef[];
    if(kandidaten.length && genoemd.some(r=>!kandidaten.some(k=>k.titel===r.titel)))ongeldig=true;
    if(genoemd.some(r=>r.eind)&&!/\b(?:tot|eindigt|einde|afgelopen|klaar|duurt|eind)\b/i.test(zin))ongeldig=true;
  }
  if(!ongeldig)return tekst.replace(tokenPatroon,code=>bron.get(code)!.spraak);
  // Als Hermes alsnog zelf een kloktijd verzint, spreek alleen gecontroleerde
  // brontijden uit; kies bij een specifieke vraag het genoemde agenda-/taakitem.
  const volgendeDag=new Date(Date.parse(dag+"T00:00:00Z")+86400000);
  const morgen=Number.isFinite(volgendeDag.getTime())?volgendeDag.toISOString().slice(0,10):dag;
  const doeldag=/\bmorgen\b/i.test(vraag)?morgen:dag;
  const selectie=gevraagdItem.length?gevraagdItem:(!vraag||/\b(?:planning|agenda|aandacht|vandaag|morgen)\b/i.test(vraag))?refs.filter(r=>r.datum===doeldag):benoemd;
  const begintijden=selectie.filter(r=>!r.eind).sort((a,b)=>a.datum.localeCompare(b.datum)||a.uur-b.uur||a.minuut-b.minuut).slice(0,10);
  if(!begintijden.length)return "Die tijd kan ik uit Focus niet betrouwbaar bepalen. Kijk even in je actuele overzicht.";
  const groepen=new Map<string,TijdRef[]>();
  for(const r of begintijden)groepen.set(r.datum,[...(groepen.get(r.datum)??[]),r]);
  const zinnen:string[]=[];
  for(const [datum,regels] of groepen){
    const dagdeel=datum===dag?"Vandaag":datum===morgen?"Morgen":"Op "+new Date(datum+"T12:00:00Z").toLocaleDateString("nl-NL",{day:"numeric",month:"long",timeZone:"UTC"});
    const beschrijf=(r:TijdRef)=>{
      const eind=selectie.find(e=>e.eind&&e.titel===r.titel&&e.datum===r.datum);
      const eindtekst=eind&&/\b(?:eind|afgelopen|tot hoe laat|klaar)\b/i.test(vraag)?" tot "+eind.spraak:"";
      return r.titel+" om "+r.spraak+eindtekst;
    };
    if(regels.length===1){zinnen.push(dagdeel+" heb je "+beschrijf(regels[0])+" gepland.");continue;}
    const eerst=regels.slice(0,2).map(beschrijf);
    zinnen.push(dagdeel+" staan eerst "+new Intl.ListFormat("nl-NL",{type:"conjunction"}).format(eerst)+" op je planning.");
    if(regels.length>2)zinnen.push("Later heb je nog "+new Intl.ListFormat("nl-NL",{type:"conjunction"}).format(regels.slice(2).map(beschrijf))+".");
  }
  return zinnen.join(" ");
}
function tekstWaarde(v:unknown){return typeof v==="string"?v:"";}
