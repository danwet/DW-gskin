import { z } from "zod/v4";
import type { Artikel } from "../nieuwsbronnen";
import type { MediaProfiel } from "./mail-voorkeur";
import { vraagLokaalMetStatus, type Engine } from "./lokaal-vooruitzicht";

const normaliseer = (s:string)=>s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\d]+/gu," ").trim();
const uitkomst=z.strictObject({ids:z.array(z.number().int().positive()).max(15)});
const curiositeit=/\b(?:armhaar|haarlokken|snor|baard|vingernagels?|haar)\b.{0,65}\b(?:wereldrecord|record|centimeter|cm|langste)\b|\b(?:langste|wereldrecord|record)\b.{0,65}\b(?:armhaar|haarlokken|snor|baard|vingernagels?|haar)\b/;
const belangrijk=/\b(?:kabinet|overheid|onderwijs|zorg|verkiezingen|klimaat|energie|woningmarkt|economie|veiligheid|oorlog|pensioen|belasting|gemeente|europa)\w*/;

// Expliciete onderwerpen begrenzen de modelkeuze, ook wanneer de engine uitvalt.
const verwant: Record<string,RegExp> = {
  "platte aarde": /\b(flat earth|platte aarde|aardbol|aardkromming)\b/,
  israel: /\b(israel\w*|gaza\w*|jeruzalem|tel aviv|westelijke jordaanoever|hamas)\b/,
  "joods leven": /\b(jood\w*|joden|jodendom|synagoge\w*|jewish)\b/,
  antisemitisme: /\b(antisemiti\w*|jodenhaat|anti semiti\w*)\b/,
  "linkse politiek": /\b(linkse? (politiek|beleid|partijen|maatregelen)|groenlinks|pvda|partĳ voor de dieren|partij voor de dieren|gl pvda)\b/,
  vaccinatieschade: /\b(vaccin\w*|prikschade|lareb|vaccine injury|inenting\w*)\b/,
  mediakritiek: /\b(mediakritiek|persvrijheid|mediaframing|nieuwsmedia|journalistiek\w*|censuur|media bias)\b/,
};
function past(t:string,tekst:string) {
  return tekst.includes(t) || !!verwant[t]?.test(tekst);
}

export async function mediaSelectie(alle:Artikel[],profiel:MediaProfiel,engine:Engine,vraag=vraagLokaalMetStatus) {
  const volg=profiel.volgen.map(normaliseer).filter(Boolean);
  const vermijd=profiel.vermijden.map(normaliseer).filter(Boolean);
  const gezien=new Set<string>();
  const kandidaten=[...alle].sort((a,b)=>b.datum-a.datum).flatMap(a=>{
    const titel=normaliseer(a.titel);
    const tekst=titel+" "+normaliseer(a.tekst.slice(0,350));
    const sleutel=a.link||a.media||titel;
    if (!titel || gezien.has(sleutel) || gezien.has(titel) || curiositeit.test(titel) ||
        vermijd.some(t=>past(t,tekst))) return [];
    gezien.add(sleutel);gezien.add(titel);
    const score=volg.length ? volg.filter(t=>past(t,tekst)).length : Number(belangrijk.test(titel));
    return [{a,score}];
  }).sort((a,b)=>b.score-a.score);
  const reserve=kandidaten.map(({a})=>a);
  const opties=kandidaten.filter(x=>!volg.length || x.score>0).slice(0,60);
  if (!opties.length) return {artikelen:[],reserve,lokaal:false};
  const invoer=JSON.stringify({media:{
    volgen:profiel.volgen,vermijden:profiel.vermijden,
    artikelen:opties.map(({a},i)=>({id:i+1,kop:a.titel.slice(0,115),bron:a.bron?.slice(0,32)})),
  }});
  const antwoord=await vraag(engine,invoer);
  const keuze=uitkomst.safeParse(antwoord.waarde);
  if (keuze.success && keuze.data.ids.every(id=>id<=opties.length) &&
      new Set(keuze.data.ids).size===keuze.data.ids.length) {
    return {artikelen:keuze.data.ids.map(id=>opties[id-1].a),reserve,lokaal:true};
  }
  return {artikelen:opties.filter(x=>x.score>0).slice(0,15).map(x=>x.a),reserve,lokaal:false};
}

import type { NieuwsBlok } from "../nieuwsartikel";

// Alleen de oorspronkelijke blokken mogen naar OpenUI. Beperk de modelcontext.
export async function leesSelectie(blokken:NieuwsBlok[], engine:Engine, vraag=vraagLokaalMetStatus) {
  if (!blokken.length) return blokken;
  // Bescherm lopende tekst en tussenkoppen. Geef het model de omringende
  // zinnen zodat het ook onbekende oproepen en navigatietekst kan herkennen.
  const kandidaten=blokken.flatMap((b,i)=>{
    const tekst=b.tekst;
    const oproep=/\b(?:klik|aanmelden|abonnement|inschrijven|doneren|volg ons|lees verder|steun ons|subscribe|sign up|more from|download)\b/i.test(tekst);
    if(!oproep && (b.kop || tekst.length>170 || /[.!?”»]$/.test(tekst))) return [];
    return [{i,tekst:tekst.slice(0,200),ervoor:blokken[i-1]?.tekst.slice(-55),erna:blokken[i+1]?.tekst.slice(0,55)}];
  });
  const weg=new Set<number>();
  for(let start=0;start<kandidaten.length;start+=18) {
    const deel=kandidaten.slice(start,start+18);
    const leesmodus=deel.map(({tekst,ervoor,erna},j)=>({id:j+1,tekst,ervoor,erna}));
    const antwoord=await vraag(engine,JSON.stringify({leesmodus}));
    const keuze=z.strictObject({ballast:z.array(z.strictObject({
      id:z.number().int().min(1).max(deel.length),bewijs:z.string().trim().min(5).max(80)
    })).max(12)}).safeParse(antwoord.waarde);
    if(!keuze.success) break;
    for(const {id,bewijs} of keuze.data.ballast) {
      const kandidaat=deel[id-1];
      if(kandidaat.tekst.includes(bewijs)) weg.add(kandidaat.i);
    }
  }
  const rest=blokken.filter((_,i)=>!weg.has(i));
  if (!rest.some(b=>!b.kop) || weg.size>blokken.length/2) return blokken;
  while(rest.at(-1)?.kop) rest.pop();
  return rest;
}
