"use client";

import { useEffect, useState, useRef, type ReactNode } from "react";
import { Check, ChevronRight, Link2, RefreshCw, Rss } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useApp } from "./AppProvider";
import { Video } from "./YouTube";
import { berichtId, voegMediaToe, bronnen, leesFeed, nieuwsDatum, type Bron, type Artikel } from "@/lib/nieuwsbronnen";
import { netteTitel } from "@/lib/schrijfregel";
import { kopieerTekst } from "@/lib/klembord";
import { gebruikAfspelendeVideo, gebruikVideoStatus } from "@/lib/video-status";
import { ArtikelLijnIcoon } from "./gskin-lijn-iconen";
import { createLibrary, Renderer } from "@openuidev/react-lang";
import { contentComponents, call } from "./AtelierContent";
import { leesSelectie, mediaSelectie } from "@/lib/agent/media";
import { mediaProfielSchema, standaardMedia } from "@/lib/agent/mail-voorkeur";
import { broncacheDuur, broncacheSleutel, leesBroncache, leesNieuwsGeschiedenis,
  onthoudGelezenNieuws, schrijfBroncache, wisBroncache } from "@/lib/broncache";
import type { Engine } from "@/lib/agent/lokaal-vooruitzicht";
import type { NieuwsBlok } from "@/lib/nieuwsartikel";
import type { MailAssessment } from "@/lib/agent/types";
import { recenteFocus, type Kijkmodus, type Kijkprofiel } from "@/lib/youtube-leren";
import { kijkgedragBijgewerkt, leesBekekenVideos, leesKijkmomenten, onthoudKijkmomenten, youtubeBerichtId } from "@/lib/youtube-historie";
import { useGskinDocumentvel } from "./GskinDocumentvel";

const leeg:Bron = {naam:"",tab:"Nieuws",url:""};
const knop="glass-chip focus-ring rounded-full px-4 py-2 text-sm font-medium";
const veld="focus-ring block w-full min-w-0 rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--ink)]";

export function BronnenBeheer() {
  const {account}=useApp();
  const [lijst,zetLijst]=useState<Bron[]|null>(null);
  const [bron,zetBron]=useState(leeg);
  const [bewerkt,bewerk]=useState("");
  const [bezig,start]=useState(false);
  const [fout,meld]=useState("");
  const [poging,herlaad]=useState(0);
  useEffect(()=>{
    let actief=true;
    bronnen().then(b=>{if(actief) zetLijst(b)}).catch(()=>{if(actief) meld("Bronnen ophalen is mislukt.")});
    return ()=>{actief=false};
  },[poging]);
  function reset() {zetBron(leeg); bewerk(""); meld("");}
  async function opslaan(verwijder=false) {
    if (!lijst || bezig) return;
    start(true); meld("");
    try {
      let nieuw=lijst.filter(b=>b.url!==bewerkt);
      if (!verwijder) {
        const url=new URL(bron.url.trim());
        url.hash="";
        if (url.protocol!=="https:") throw Error("Gebruik een HTTPS-adres.");
        if (nieuw.some(b=>b.url===url.href)) throw Error("Deze feed staat al in je lijst.");
        if (nieuw.length>=30) throw Error("Je kunt maximaal 30 bronnen bewaren.");
        const naam=bron.url===bewerkt ? bron.naam.trim() || url.hostname : (await leesFeed(url.href)).naam;
        const invoer:Bron={...bron,tab:"Nieuws",naam:bron.naam.trim() || naam,url:url.href};
        nieuw=bewerkt ? lijst.map(b=>b.url===bewerkt?invoer:b) : [...nieuw,invoer];
      }
      const r=await fetch("/api/nieuwsbronnen",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(nieuw)});
      if (!r.ok) throw Error("Opslaan is mislukt. Probeer het opnieuw.");
      wisBroncache(broncacheSleutel("Nieuws",account?.email));
      zetLijst(nieuw); reset();
    } catch(e) {meld(e instanceof TypeError ? "Controleer het adres en je verbinding." : e instanceof Error ? e.message : "Opslaan mislukt.");}
    finally {start(false);}
  }
  if (!lijst) return fout ? <button className={knop} onClick={()=>{meld("");herlaad(poging+1)}}>{fout} Opnieuw proberen</button> : <p>Bronnen laden…</p>;
  return <div className="space-y-5">
    <p className="text-sm text-[var(--muted)]">Voeg een openbare RSS- of Atom-feed toe aan Nieuws op het Gskin 2.0-dashboard.</p>
    <form onSubmit={e=>{e.preventDefault();void opslaan()}}>
      <fieldset disabled={bezig} className="min-w-0 space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
        <legend className="sr-only">Nieuwsbron</legend>
        <label className="block text-sm">Feedadres
          <input className={veld} type="url" required maxLength={2048} placeholder="https://…" value={bron.url} onChange={e=>zetBron({...bron,url:e.target.value})}/>
        </label>
        <label className="block text-sm">Bronnaam
          <input className={veld} maxLength={100} placeholder="Automatisch uit de feed" value={bron.naam} onChange={e=>zetBron({...bron,naam:e.target.value})}/>
        </label>
        {fout && <p role="alert" className="text-sm text-[var(--danger)]">{fout}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={knop}>{bezig?"Bezig…":bewerkt?"Opslaan":"Bron toevoegen"}</button>
          {bewerkt && <><button type="button" className={knop} onClick={reset}>Annuleren</button>
            <button type="button" className={knop} onClick={()=>void opslaan(true)}>Verwijderen</button></>}
        </div>
      </fieldset>
    </form>
    <div className="divide-y divide-[var(--line)]">
      {lijst.map(b=><button type="button" key={b.url} disabled={bezig} onClick={e=>{zetBron(b);bewerk(b.url);meld("");e.currentTarget.parentElement?.previousElementSibling?.scrollIntoView({block:"nearest"})}}
        className="focus-ring flex w-full items-center gap-3 py-3 text-left text-sm">
        <Rss size={17}/><span className="min-w-0 flex-1"><strong>{b.naam}</strong><small className="block truncate">{b.url}</small></span>Nieuws<ChevronRight size={16}/>
      </button>)}
    </div>
  </div>;
}

function feedTekst(tekst:string):NieuwsBlok[] {
  return tekst.split(/\n+/).filter(Boolean).map(tekst=>({kop:false,tekst}));
}

const leesBibliotheek = createLibrary({root:"Inhoud",components:contentComponents});

function LeesArtikel({artikel:a,engine}:{engine:Engine;artikel:Artikel}) {
  const [uitFeed,zetUitFeed]=useState(false);
  const [tekst,zetTekst]=useState<NieuwsBlok[]|null>(null);
  const ophalen=!!a.link && !a.betaald && !a.media && !a.x;
  useEffect(()=>{
    if (!ophalen) return;
    const c=new AbortController();
    fetch("/api/nieuwsbronnen",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({url:a.link,artikel:true}),signal:c.signal})
      .then(async r=>r.ok ? (await r.json()).blokken : [])
      .then(async b=>{
        if(c.signal.aborted) return;
        zetUitFeed(!b.length);
        const bron=b.length?b:feedTekst(a.tekst);
        const selectie=await leesSelectie(bron,engine).catch(()=>bron);
        if(!c.signal.aborted) zetTekst(selectie);
      })
      .catch(()=>{if(!c.signal.aborted) zetTekst([])});
    return ()=>c.abort();
  },[a.link,a.tekst,ophalen,engine]);
  const blokken=[...(tekst ?? [])];
  if (!blokken.length && (!ophalen || tekst) && a.tekst) {
    blokken.push(...feedTekst(a.tekst));
  }
  const response="root = Inhoud(["+blokken.map(b=>call(b.kop?"Tussenkop":"Alinea",b.tekst)).join(", ")+"])";
  return <div className="gskin2-artikel">
    {blokken.length>0 && <Renderer library={leesBibliotheek} response={response} isStreaming={false}/>}
    {ophalen && !tekst && <small role="status">Artikel laden…</small>}
    {a.betaald && <small>Dit artikel is alleen beschikbaar voor abonnees.</small>}
    {ophalen && tekst && (uitFeed || tekst.length===0) && <small>{a.tekst?"Alleen de tekst uit de feed is beschikbaar.":"De uitgever heeft geen leesbare artikeltekst beschikbaar gesteld."}</small>}
  </div>;
}

function FeedInhoud({artikel:a,engine,bewaard,opBewaren,documentvel}:{
  engine:Engine;artikel:Artikel;bewaard?:boolean;opBewaren?:(status:boolean)=>void | Promise<boolean | void>;documentvel?:boolean;
}) {
  const [opgeslagen, zetOpgeslagen] = useState<boolean | undefined>();
  const isBewaard = opgeslagen ?? bewaard;
  const bewaarknop = opBewaren && <button type="button" className="focus-ring text-sm font-medium"
    onClick={async () => {
      const nieuw = await opBewaren(Boolean(isBewaard));
      if (typeof nieuw === "boolean") zetOpgeslagen(nieuw);
    }} aria-pressed={isBewaard}>{isBewaard ? "Bewaard ✓" : "Bewaren"}</button>;
  const url = a.link || (a.youtube ? `https://www.youtube.com/watch?v=${encodeURIComponent(a.youtube)}` : a.media);
  const acties = (url || bewaarknop) && <div className="inline-flex items-center gap-2">
    {url && <KopieerLink url={url} />}
    {bewaarknop}
  </div>;
  if (a.youtube) return <Video id={a.youtube} titel={a.titel} kanaal={a.bron} datum={a.datum} bewaaractie={acties} />;
  return <>
    <LeesArtikel engine={engine} artikel={a}/>
    {a.media && (a.soort==="audio" ? <audio className="w-full" controls preload="none" src={a.media}/> : <video className="w-full" controls playsInline preload="none" src={a.media}/>)}
    {documentvel && acties ? <footer className="gskin2-document-acties">{acties}</footer> : acties}
  </>;
}

function KopieerLink({ url }: { url: string }) {
  const [stand, zetStand] = useState<"" | "gekopieerd" | "fout">("");
  useEffect(() => {
    if (!stand) return;
    const timer = window.setTimeout(() => zetStand(""), 2200);
    return () => window.clearTimeout(timer);
  }, [stand]);

  const label = stand === "gekopieerd" ? "Link gekopieerd" : "Link kopiëren";
  const Icoon = stand === "gekopieerd" ? Check : Link2;
  return <>
    <button type="button" className="focus-ring grid size-8 shrink-0 place-items-center rounded-full"
      aria-label={label} title={label} onClick={async () => {
        try { await kopieerTekst(url); zetStand("gekopieerd"); }
        catch { zetStand("fout"); }
      }}>
      <Icoon size={16} aria-hidden />
    </button>
    <span role="status" className={stand === "fout" ? "text-xs" : "sr-only"}>
      {stand === "fout" ? "Link kopiëren mislukt." : stand === "gekopieerd" ? "Link gekopieerd." : ""}
    </span>
  </>;
}

export function FeedKaart({artikel:a,open,wissel,engine,bewaard,opBewaren,nieuwsDocument,opGelezen}:{
  engine:Engine;artikel:Artikel;open:boolean;wissel:()=>void;bewaard?:boolean;
  opBewaren?:(status:boolean)=>void | Promise<boolean | void>;nieuwsDocument?:boolean;opGelezen?:()=>void;
}) {
  const [beeld,zetBeeld]=useState(a.foto || a.logo);
  // Video: eenmaal geopend blijft de speler gemonteerd, zodat een spelende video
  // doorspeelt als je de kaart dichtklapt (alleen de hoogte gaat naar 0).
  const geopend=useRef(false);
  if(open) geopend.current=true;
  const documentvel = useGskinDocumentvel();
  const inDocumentvel = nieuwsDocument && documentvel;
  const sleutel = `artikel:${berichtId(a)}`;
  const titel = netteTitel(a.titel, { van: a.bron }, { altijdTitelstijl: true });
  const videoStatus = gebruikVideoStatus();
  const videoActief = !!a.youtube && a.youtube === videoStatus.id;
  const actief = inDocumentvel ? documentvel.sleutel === sleutel : open;
  return <div className="gskin2-uitklapper" data-open={actief} data-youtube={Boolean(a.youtube)}>
    <button className="gskin2-actie focus-ring" aria-expanded={actief} aria-haspopup={inDocumentvel ? "dialog" : undefined}
      data-gskin-document-bron={inDocumentvel ? "" : undefined}
      onClick={event => {
        if (inDocumentvel) documentvel.open(event, { sleutel, titel, onSluiten: opGelezen, inhoud:
          <article className="atelier-mail">
            <header><small>{a.bron}{nieuwsDatum(a.datum)}</small><h3>{titel}</h3></header>
            <FeedInhoud artikel={a} engine={engine} bewaard={bewaard} opBewaren={opBewaren} documentvel />
          </article>,
        });
        else wissel();
      }}>
      <span className="gskin2-nieuwskop"><span className="gskin2-nieuwstekst">
        <small><ArtikelLijnIcoon youtube={a.youtube} speelt={videoActief && videoStatus.speelt}/>{a.bron}{nieuwsDatum(a.datum)}</small>
        <span>{titel}</span>
      </span>{beeld && <img alt="" src={beeld} data-logo={beeld===a.logo} loading="lazy" referrerPolicy="no-referrer" onError={()=>zetBeeld(beeld===a.logo?undefined:a.logo)}/>}</span>
    </button>
    {!inDocumentvel && (a.youtube
      ? geopend.current && <motion.div initial={false} animate={{height: open ? "auto" : 0}} transition={{duration:.24}} style={{overflow:"hidden"}}>
          <div className="m-2 mt-0 space-y-3 rounded-lg bg-[var(--atelier-paper)] p-4 text-sm leading-relaxed">
            <FeedInhoud artikel={a} engine={engine} bewaard={bewaard} opBewaren={opBewaren}/>
          </div>
        </motion.div>
      : <AnimatePresence initial={false}>{open && <motion.div initial={{height:0}} animate={{height:"auto"}} exit={{height:0}} transition={{duration:.24}} style={{overflow:"hidden"}}>
          <div className="m-2 mt-0 space-y-3 rounded-lg bg-[var(--atelier-paper)] p-4 text-sm leading-relaxed">
            <FeedInhoud artikel={a} engine={engine} bewaard={bewaard} opBewaren={opBewaren}/>
          </div>
        </motion.div>}</AnimatePresence>)}
  </div>;
}

export function BronLijst({tab,nieuws,kaart,engine,modus}:{engine:Engine;tab:Bron["tab"];nieuws:MailAssessment[];modus:Kijkmodus;kaart:(item:MailAssessment,open:boolean,wissel:()=>void)=>ReactNode}) {
  const {account}=useApp();
  // Media heeft twee volgordes: Standaard mengt, Focus zet interesses voorop.
  // De keuze zelf leeft in GskinContext, zodat de tabjes boven de kolom zweven.
  const sleutel=broncacheSleutel(tab,account?.email,modus);
  const email=account?.email;
  const leesSleutel=tab === "Nieuws" ? sleutel : broncacheSleutel("Media",email);
  const [artikelen,zet]=useState<Artikel[]>(()=>leesBroncache(sleutel)?.items??[]);
  const inhoud=useRef(artikelen);
  const spelendId = gebruikAfspelendeVideo();
  const spelendArtikel = useRef<Artikel | undefined>(undefined);
  useEffect(() => {
    if (tab !== "Media") return;
    const actueel = artikelen.find(a => a.youtube && a.youtube === spelendId);
    if (actueel) spelendArtikel.current = actueel;
    else if (spelendArtikel.current?.youtube !== spelendId) spelendArtikel.current = undefined;
  }, [tab,spelendId,artikelen]);
  const zichtbareSleutel=useRef(sleutel);
  const configuratie=useRef("");
  const [fout,meld]=useState("");
  const [laden,start]=useState(true);
  const [heeftX,zetHeeftX]=useState(false);
  const [posts,zetPosts]=useState<Artikel[]>([]);
  const [xBezig,zetXBezig]=useState(false);
  // De kaart blijft gedimd in de huidige feed. De volgende selectie gebruikt
  // zowel de lokale historie als de geschiedenis van het account.
  const [eerderGekeken,zetEerderGekeken]=useState<Set<string>>(new Set());
  const [bekeken,zetBekeken]=useState<Set<string>>(() => leesNieuwsGeschiedenis(leesSleutel));
  const sessieBekeken=useRef(new Set(bekeken));
  const [kijkmomenten,zetKijkmomenten]=useState(()=>tab==="Media"?leesKijkmomenten(email):[]);
  const [bekekenVideos,zetBekekenVideos]=useState(()=>tab==="Media"?leesBekekenVideos(email):new Set<string>());
  useEffect(()=>{
    if(tab!=="Media" || !email) return;
    const c=new AbortController();
    const lees=()=>{
      zetKijkmomenten(leesKijkmomenten(email));
      zetBekekenVideos(leesBekekenVideos(email));
    };
    const haal=()=>void fetch("/api/youtube/kijkgedrag",{cache:"no-store",signal:c.signal})
      .then(r=>r.ok ? r.json() as Promise<Kijkprofiel> : null)
      .then(profiel=>{
        if(!profiel || c.signal.aborted) return;
        onthoudKijkmomenten(email,profiel.recent ?? [],Object.keys(profiel.gekeken ?? {}));
        lees();
      }).catch(()=>undefined);
    const lokaal=(event:Event)=>{
      if((event as CustomEvent<string>).detail===email) lees();
    };
    window.addEventListener(kijkgedragBijgewerkt,lokaal);
    window.addEventListener("focus",haal);
    haal();
    return ()=>{
      c.abort();
      window.removeEventListener(kijkgedragBijgewerkt,lokaal);
      window.removeEventListener("focus",haal);
    };
  },[tab,email]);
  // Bewaarde media (video's en artikelen) voor de centrale opslag.
  const [bewaard,zetBewaard]=useState<Set<string>>(new Set());
  async function wisselBewaard(a: Artikel, lokaalBewaard?: boolean) {
    const id = berichtId(a);
    const isBewaard = lokaalBewaard ?? bewaard.has(id);
    const antwoord = await fetch("/api/media/bewaard", {
      method: isBewaard ? "DELETE" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, artikel: a }),
    }).catch(() => null);
    if (!antwoord?.ok) return;
    zetBewaard(huidig => {
      const nieuw = new Set(huidig);
      if (isBewaard) nieuw.delete(id); else nieuw.add(id);
      return nieuw;
    });
    return !isBewaard;
  }
  useEffect(()=>{
    if(tab!=="Media" && tab!=="Nieuws") return;
    const c=new AbortController();
    fetch("/api/media/gekeken",{cache:"no-store",signal:c.signal})
      .then(r=>r.ok?r.json():null)
      .then(d=>{
        if(c.signal.aborted || !Array.isArray(d?.ids)) return;
        onthoudGelezenNieuws(leesSleutel,d.ids);
        zetEerderGekeken(vorig => new Set([...vorig, ...d.ids]));
      })
      .catch(()=>undefined);
    fetch("/api/media/bewaard",{cache:"no-store",signal:c.signal})
      .then(r=>r.ok?r.json():null)
      .then(d=>{if(!c.signal.aborted && Array.isArray(d?.items)) zetBewaard(new Set(d.items.map((it:{id:string})=>it.id)))})
      .catch(()=>undefined);
    return ()=>c.abort();
  },[tab,account?.email,leesSleutel]);
  async function haalX(){
    zetXBezig(true);
    try {
      const r=await fetch("/api/nieuwsbronnen/x",{method:"POST",headers:{"x-gskin-actie":"x-ophalen"}});
      const data=await r.json();
      if(!r.ok) {meld(data.error);return;}
      if(!data.length) {meld("Geen recente berichten van deze X-accounts.");return;}
      zetPosts(data);
    } catch {meld("X is niet bereikbaar.");}
    finally {zetXBezig(false);}
  }
  const [toelichting,schrijf]=useState("");
  const [versie,ververs]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    const cache=leesBroncache(sleutel);
    const gewisseld=zichtbareSleutel.current!==sleutel;
    if(gewisseld){
      zichtbareSleutel.current=sleutel;
      if(cache){inhoud.current=cache.items;zet(cache.items);}
    }
    const resterend=cache ? broncacheDuur-(Date.now()-cache.bijgewerkt) : 0;
    if((versie===0 || gewisseld) && !posts.length && cache?.versie===3 && resterend>0) {
      schrijfBroncache(sleutel,cache);
      configuratie.current=cache.config??"";
      if(tab==="Nieuws" && cache.config) try {
        zetHeeftX(Boolean(JSON.parse(cache.config)[1]?.xAccounts?.length));
      } catch {}
      start(false);
      const timer=window.setTimeout(()=>ververs(v=>v+1),resterend);
      return ()=>{c.abort();window.clearTimeout(timer);};
    }
    let timer:number|undefined;
    function publiceer(items:Artikel[]) {
      if(c.signal.aborted) return;
      inhoud.current=items;
      zet(items);
      schrijfBroncache(sleutel,{versie:3,config:configuratie.current,items,bijgewerkt:Date.now()});
    }
    async function laad(){
      start(true);meld("");
      if(tab==="Media"){
        const r=await fetch("/api/youtube?videos=1&modus="+modus,{signal:c.signal,cache:"no-store"});
        const data=await r.json();
        if(!r.ok){if(!c.signal.aborted) meld(data.error||"YouTube niet bereikbaar.");return}
        publiceer(data);
        return;
      }
      // Lokale markeringen tellen meteen mee, ook wanneer de server ze nog niet heeft opgeslagen.
      const geschiedenis=await fetch("/api/media/gekeken",{cache:"no-store",signal:c.signal})
        .then(r=>r.ok?r.json():null).catch(()=>null);
      const bekend=leesNieuwsGeschiedenis(sleutel);
      if (Array.isArray(geschiedenis?.ids)) {
        for (const id of geschiedenis.ids) bekend.add(id);
        if (!c.signal.aborted) onthoudGelezenNieuws(sleutel,geschiedenis.ids);
      }
      if (!c.signal.aborted) zetEerderGekeken(vorig => new Set([...vorig, ...bekend]));
      const ongelezen=(a:Artikel)=>!bekend.has(berichtId(a)) && !sessieBekeken.current.has(berichtId(a));
      const cacheItems:Artikel[]=Array.isArray(cache?.items)?cache.items:[];
      if(c.signal.aborted) return;
      const [feeds,antwoord]=await Promise.all([bronnen(),fetch("/api/mail-voorkeuren",{cache:"no-store",signal:c.signal})]);
      if (!antwoord.ok) throw Error();
      const profiel=mediaProfielSchema.parse((await antwoord.json()).media ?? standaardMedia);
      const config=JSON.stringify([feeds,profiel]);
      if(c.signal.aborted) return;
      const vorigeConfig=configuratie.current || cache?.config;
      zetHeeftX(!!profiel.xAccounts?.length);
      schrijf("");
      const mislukt:string[]=[];
      const alle:Artikel[]=[...posts];
      async function volgende(){
        while (!c.signal.aborted && feeds.length) {
          const b=feeds.shift()!;
          try {
            const feed=await leesFeed(b.url,c.signal);
            alle.push(...feed.artikelen.map(a=>({...a,bron:b.naam})));
          } catch {mislukt.push(b.naam)}
        }
      }
      await Promise.all([volgende(),volgende(),volgende()]);
      if (c.signal.aborted) return;
      if (!alle.length && mislukt.length) {
        meld("Niet bereikbaar: "+mislukt.join(", "));
        return;
      }
      const vorige=vorigeConfig===config ? (configuratie.current ? inhoud.current : cacheItems).filter(ongelezen) : [];
      const vorigeIds=new Set(vorige.map(berichtId));
      const nieuw=alle.filter(a=>ongelezen(a) && !vorigeIds.has(berichtId(a)));
      const resultaat=await mediaSelectie(nieuw,profiel,engine);
      if(c.signal.aborted) return;
      const selectie=voegMediaToe(vorige,resultaat.artikelen).filter(ongelezen);
      const gekozenIds=new Set(selectie.map(berichtId));
      const items=[...selectie,...resultaat.reserve.filter(a=>ongelezen(a) && !gekozenIds.has(berichtId(a)))];
      configuratie.current=config;
      publiceer(items);
      const uitleg=[];
      if (!profiel.volgen.length) uitleg.push("Stel je media-interesses in via Instellingen → Voorkeuren. Tot dan zie je algemeen nieuws.");
      if (alle.length && !items.length) uitleg.push("Geen passende artikelen gevonden.");
      if (!resultaat.lokaal && resultaat.artikelen.length) uitleg.push("Selectie op trefwoorden · lokale AI niet beschikbaar.");
      schrijf(uitleg.join(" "));
      if (mislukt.length) meld("Niet bereikbaar: "+mislukt.join(", "));
    }
    void laad().catch(()=>{if(!c.signal.aborted) meld("Bronnen niet beschikbaar.")}).finally(()=>{
      if(c.signal.aborted) return;
      start(false);
      timer=window.setTimeout(()=>ververs(v=>v+1),broncacheDuur);
    });
    return ()=>{c.abort();window.clearTimeout(timer);};
  },[tab,versie,engine,posts,sleutel,modus,account?.email]);
  const [actief,kies]=useState("");
  // Vijftien items in één keer, voor Media én Nieuws; daarna per klik vijftien bij.
  const stap=15;
  const [aantal,toon]=useState(stap);
  const lijst=useRef<HTMLUListElement>(null);
  const volgKop=useRef<ResizeObserver|null>(null);
  const volglijst=useRef<{ modus: Kijkmodus; ids: string[] } | null>(null);
  useEffect(()=>()=>volgKop.current?.disconnect(),[]);
  // Alleen nieuwsartikelen en video's kennen "bekeken"; e-mails beheert de
  // gebruiker zelf met archiveren/snoozen en mogen nooit automatisch vervallen.
  // Een recente, deels bekeken video blijft ook na herladen beschikbaar als
  // YouTube hem intussen niet meer in de gewone kandidaten teruggeeft.
  const deelsBekeken = tab === "Media" ? kijkmomenten.filter(kijk =>
    !kijk.volledig && Date.now() - kijk.tijd < 86_400_000
  ) : [];
  const hervat = new Set(deelsBekeken.map(kijk => youtubeBerichtId(kijk.videoId)));
  const catalogus = new Map(artikelen.map(a => [berichtId(a),a]));
  if (tab === "Media") {
    const huidig = spelendArtikel.current;
    if (huidig && huidig.youtube === spelendId) catalogus.set(berichtId(huidig), huidig);
    for (const kijk of deelsBekeken) {
      const link = youtubeBerichtId(kijk.videoId);
      if (!catalogus.has(link)) {
        catalogus.set(link, { youtube:kijk.videoId, titel:kijk.titel, bron:kijk.kanaal, datum:kijk.datum ?? 0, tekst:"",
          link, foto:`https://i.ytimg.com/vi/${kijk.videoId}/mqdefault.jpg` });
      }
    }
  }
  const kandidaten=[...catalogus.values()];
  const feedIds=new Set(catalogus.keys());
  function markeerBekeken(id:string) {
    if (sessieBekeken.current.has(id)) return;
    sessieBekeken.current.add(id);
    onthoudGelezenNieuws(leesSleutel,[id]);
    zetBekeken(huidig=>new Set(huidig).add(id));
    void fetch("/api/media/gekeken",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id}),keepalive:true}).catch(()=>undefined);
  }
  function wissel(id:string) {
    // Nieuws bewaart de leesstatus bij sluiten. De videospeler bevestigt
    // afspelen zelf, onafhankelijk van sluiten of opnieuw opstarten.
    if (tab==="Nieuws" && actief && feedIds.has(actief)) {
      markeerBekeken(actief);
    }
    if (tab==="Media" && (!actief || volglijst.current?.modus!==modus)) {
      volglijst.current={modus,ids:geordend.map(berichtId)};
    }
    volgKop.current?.disconnect();
    const kop=lijst.current?.querySelector<HTMLElement>('[data-bericht="'+CSS.escape(id)+'"]');
    const eerder=lijst.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.closest("li");
    const vlak=lijst.current?.parentElement;
    kies(id===actief?"":id);
    if (!kop || !vlak || id===actief) return;
    // Volg de krimpende vorige kaart in plaats van naar de oude positie te scrollen.
    // Op Media begint de lijst op dezelfde lijn als de eerste kaart van Thuis
    // (de bovenrand van het scrollvlak); op Nieuws houden we 12px lucht.
    const marge=tab==="Media"?0:12;
    const uitlijnen=()=>{
      vlak.scrollTop+=kop.getBoundingClientRect().top-vlak.getBoundingClientRect().top-marge;
    };
    if (eerder && (eerder.compareDocumentPosition(kop)&Node.DOCUMENT_POSITION_FOLLOWING)) {
      const observer=new ResizeObserver(()=>{
        uitlijnen();
        if ((eerder.querySelector(".gskin2-actie + div")?.getBoundingClientRect().height ?? 0)<1) observer.disconnect();
      });
      volgKop.current=observer;
      observer.observe(eerder);
    }
    requestAnimationFrame(uitlijnen);
  }
  const rijen = new Map<string,ReactNode>();
  if(tab==="Nieuws") for(const item of nieuws) {
    const id=item.conversationId;
    rijen.set(id,kaart(item,actief===id,()=>wissel(id)));
  }
  const isBekeken=(id:string)=>bekeken.has(id) || eerderGekeken.has(id);
  const gezieneVideoIds=new Set([...bekekenVideos,...kandidaten.flatMap(a=>a.youtube && isBekeken(berichtId(a)) ? [a.youtube] : [])]);
  const geordend=tab==="Media"
    ? recenteFocus(kandidaten,modus==="focus" ? kijkmomenten : [],gezieneVideoIds)
    : artikelen;
  // Houd de afspeelkaart op haar plek tot de gebruiker het item weer sluit.
  const posities=new Map(volglijst.current?.ids.map((id,i)=>[id,i]));
  const mediaVolgorde=tab==="Media" && actief && volglijst.current?.modus===modus
    ? [...geordend].sort((a,b)=>(posities.get(berichtId(a)) ?? Infinity)-(posities.get(berichtId(b)) ?? Infinity))
    : geordend;
  const gedimVideos=new Set([...bekekenVideos].map(youtubeBerichtId));
  for(const a of mediaVolgorde) {
    const id=berichtId(a);
    if(!rijen.has(id)) rijen.set(id,<FeedKaart engine={engine} artikel={a} open={actief===id} wissel={()=>wissel(id)}
      bewaard={bewaard.has(id)} opBewaren={status=>wisselBewaard(a,status)}
      nieuwsDocument={tab==="Nieuws"} opGelezen={()=>markeerBekeken(id)}/>);
  }
  const volgorde=[...rijen];
  const zichtbareVolgorde=tab==="Nieuws"
    ? [...volgorde.filter(([id])=>!feedIds.has(id)),...volgorde.filter(([id])=>feedIds.has(id))]
    : volgorde;
  const zichtbaar=aantal+(tab==="Nieuws"?nieuws.length:0);
  const getoond = zichtbareVolgorde.filter(([id],i) =>
    i < zichtbaar || (tab === "Media" && (hervat.has(id) || catalogus.get(id)?.youtube === spelendId)));
  return <>
    <ul ref={lijst}><AnimatePresence initial={false}>
      {getoond.map(([id,r],i)=><motion.li data-bericht={id} key={id}
        className={feedIds.has(id) && (isBekeken(id) || gedimVideos.has(id)) ? "is-bekeken" : undefined}
        initial={i<6 ? {opacity:0,y:-18,height:0}:false}
        animate={{opacity:1,y:0,height:"auto"}} transition={{duration:.28,delay:Math.min(i,5)*.035}}
        style={{overflow:"clip"}}>{r}</motion.li>)}
    </AnimatePresence></ul>
    {getoond.length<rijen.size && <button className="focus-ring py-2 text-sm font-medium" onClick={()=>toon(aantal+stap)}>Meer berichten tonen</button>}
    {toelichting && <p className="py-2 text-sm">{toelichting}</p>}
    {!laden && !fout && !rijen.size && !toelichting && <p>{tab==="Nieuws"?"Geen recente nieuwsbrieven of artikelen.":"Geen video’s beschikbaar. Kies YouTube-kanalen via Instellingen → Account → YouTube."}</p>}
    {fout && <p role="status">{fout}</p>}
    {heeftX && <button type="button" disabled={laden||xBezig} onClick={haalX} className="focus-ring py-2 text-sm">{xBezig?"X laden…":"X-berichten ophalen · betaald API-gebruik"}</button>}
    <button type="button" className="focus-ring flex items-center gap-2 py-2 text-sm" disabled={laden} onClick={()=>ververs(versie+1)}>
      <RefreshCw size={14}/>{laden?(tab==="Media"?"Video’s ophalen…":"Nieuws selecteren…"):"Vernieuwen"}
    </button>
  </>;
}
