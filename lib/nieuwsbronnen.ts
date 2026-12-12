import { randElementen, randKlasse, bijzaak, eindeTekst } from "./leesmodus";
export type Bron = { naam:string; url:string; tab:"Nieuws"|"Media" };
export type Artikel = { youtube?:string; x?:boolean; betaald?:boolean; titel:string; datum:number; bron:string; link:string; tekst:string; foto?:string; logo?:string; media?:string; soort?:string };

export async function bronnen() {
  const r = await fetch("/api/nieuwsbronnen",{cache:"no-store"});
  if (!r.ok) throw Error("Nieuwsbronnen konden niet worden geladen.");
  return (await r.json() as Bron[]).map(b=>({...b,tab:"Nieuws" as const}));
}

export async function leesFeed(url:string, signal?:AbortSignal) {
  const r = await fetch("/api/nieuwsbronnen",{method:"POST",signal,headers:{"Content-Type":"application/json"},body:JSON.stringify({url})});
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Feed niet bereikbaar.");
  return ontleed(data.xml,data.url);
}

export function ontleed(xml:string, basis:string) {
  const doc = new DOMParser().parseFromString(xml,"application/xml");
  const root = doc.documentElement;
  if (doc.querySelector("parsererror") || !["rss","feed","RDF"].includes(root.localName)) throw Error("Ongeldige RSS- of Atom-feed.");
  const kind = (e:Element,naam:string) => Array.from(e.children).find(c=>c.localName===naam);
  const kanaal = kind(root,"channel") ?? root;
  const inhoud = (e:Element,naam:string) => kind(e,naam)?.textContent?.trim() || "";
  const adres = (s?:string|null) => {
    if (!s) return "";
    try {
      const u = new URL(s,basis);
      if (u.protocol!=="https:" || u.username || u.password || u.port ||
          !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) || /\.(local|internal|localhost)$/i.test(u.hostname)) return "";
      return u.href;
    } catch { return ""; }
  };
  const plat = (s:string,artikel=false) => {
    const t = document.createElement("template");
    t.innerHTML=s;
    const foto=adres(t.content.querySelector("img")?.getAttribute("src"));
    t.content.querySelectorAll("style,script,noscript").forEach(e=>e.remove());
    if(artikel){
      t.content.querySelectorAll(randElementen).forEach(n=>n.remove());
      t.content.querySelectorAll("[class],[id]").forEach(n=>{
        if(randKlasse.test(n.className+" "+n.id)) n.remove();
      });
      let einde=false;
      t.content.querySelectorAll("p,li,h2,h3,h4,a[href]").forEach(n=>{
        const tekst=n.textContent?.trim()??"";
        if(n.tagName==="A" && n.closest("p,li,h2,h3,h4")) return;
        einde ||= eindeTekst.test(tekst);
        if(einde || bijzaak(tekst) || n.tagName==="A" && !n.parentElement ||
          (n.querySelector("a[href]")?.textContent?.trim()===tekst && tekst.length<160)) n.remove();
      });
    }
    t.content.querySelectorAll("br,p,li,h2,h3,h4").forEach(e=>e.before(artikel?"\n":" "));
    const regels=(t.content.textContent??"").split(/\n+/).map(s=>s.replace(/\s+/g," ").trim()).filter(Boolean);
    const stop=artikel?regels.findIndex(t=>eindeTekst.test(t)):-1;
    return {tekst:regels.slice(0,stop<0?undefined:stop).filter(t=>!artikel || !bijzaak(t)).join(artikel?"\n":" "),foto};
  };
  const naam = plat(inhoud(kanaal,"title")).tekst.slice(0,100) || new URL(basis).hostname;
  const logo = adres(inhoud(kanaal,"logo") || inhoud(kanaal,"icon") || kanaal.querySelector("image > url")?.textContent || kind(kanaal,"image")?.getAttribute("href"));
  const artikelen:Artikel[] = [];
  for (const e of Array.from((root.localName==="RDF"?root:kanaal).children)) {
    if (!["item","entry"].includes(e.localName)) continue;
    const titel = plat(inhoud(e,"title")).tekst;
    const links = Array.from(e.children).filter(c=>c.localName==="link");
    const l = links.find(c=>!c.hasAttribute("rel") || c.getAttribute("rel")==="alternate");
    const link = adres(l?.getAttribute("href") || l?.textContent?.trim() || (/^https:\/\//i.test(inhoud(e,"guid")) ? inhoud(e,"guid") : ""));
    const datum = Date.parse(inhoud(e,"pubDate") || inhoud(e,"published") || inhoud(e,"updated") || inhoud(e,"date")) || 0;
    const preview = plat(inhoud(e,"description") || inhoud(e,"summary") || inhoud(e,"encoded") || inhoud(e,"content"),true);
    let foto="", media="", soort="";
    for (const x of e.querySelectorAll("*")) {
      if (!["thumbnail","enclosure","image","content"].includes(x.localName) && x.getAttribute("rel")!=="enclosure") continue;
      const src=adres(x.getAttribute("url") || x.getAttribute("href"));
      const type=x.getAttribute("type") || x.getAttribute("medium") || "";
      if (!src) continue;
      if (/^(audio|video)/.test(type) || /\.(mp3|m4a|mp4|webm)(\?|$)/i.test(src)) {
        media=src; soort=/^audio/.test(type)||/\.(mp3|m4a)(\?|$)/i.test(src)?"audio":"video";
      } else if (type.startsWith("image") || ["thumbnail","image"].includes(x.localName) || /\.(jpg|jpeg|png|webp)(\?|$)/i.test(src)) foto ||= src;
    }
    if (titel && (link || media || preview.tekst)) artikelen.push({betaald:inhoud(e,"paid")==="true",titel,bron:naam,link,datum,tekst:preview.tekst,foto:foto||preview.foto,logo,media,soort});
    if (artikelen.length===60) break;
  }
  return {naam,artikelen};
}

const dagMaand = new Intl.DateTimeFormat("nl-NL",{day:"numeric",month:"short",timeZone:"Europe/Amsterdam"});
export function nieuwsDatum(datum:number) {
  return Number.isFinite(datum) && datum>0 ? " · "+dagMaand.format(datum) : "";
}

export const berichtId=(a:Artikel)=>a.link || a.media || a.bron+a.titel;

export function voegMediaToe(oud:Artikel[],nieuw:Artikel[]) {
  const bekend=new Set(oud.map(berichtId));
  const updates=new Map(nieuw.map(a=>[berichtId(a),a]));
  const erbij=[...updates.values()].filter(a=>!bekend.has(berichtId(a))).sort((a,b)=>b.datum-a.datum);
  return [...erbij,...oud.map(a=>updates.get(berichtId(a))??a)].slice(0,100);
}
