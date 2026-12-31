"use client";

import { useEffect, useState, useRef } from "react";
import { Archive, Check, Link2, RefreshCw } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useApp } from "./AppProvider";
import { ontdekMetHermes, leesOntdekking } from "@/lib/youtube-hermes";
import { semantischeVolgorde } from "@/lib/youtube-hermes-discovery";
import { Video } from "./YouTube";
import { berichtId, nieuwsDatum, type Artikel } from "@/lib/media";
import { netteTitel } from "@/lib/schrijfregel";
import { kopieerTekst } from "@/lib/klembord";
import { gebruikAfspelendeVideo, gebruikVideoStatus, leesMacInstellingenSpeler } from "@/lib/video-status";
import { ArtikelLijnIcoon } from "./gskin-lijn-iconen";
import { broncacheDuur, broncacheSleutel, leesBroncache, schrijfBroncache } from "@/lib/broncache";
import { kijkZichtbaarheidsduurMs, recenteFocus, type Kijkmodus } from "@/lib/youtube-leren";
import { kijkgedragBijgewerkt, leesBekekenVideos, leesKijkmomenten, meldLokaalKijkmoment, onthoudKijkmomenten, youtubeBerichtId } from "@/lib/youtube-historie";
import { leesYoutubeStemmen, leesYoutubeStemmenWaarde, schrijfYoutubeStemmenLokaal, type VideoStemGegeven } from "@/lib/youtube-stemmen";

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

function FeedInhoud({ artikel: a, bewaard, opBewaren, autoplay, kaartOpen, volledigBekeken }: {
  artikel: Artikel;
  bewaard?: boolean;
  opBewaren?: (status: boolean) => void | Promise<boolean | void>;
  autoplay?: boolean;
  kaartOpen?: boolean;
  volledigBekeken?: boolean;
}) {
  const [opgeslagen, zetOpgeslagen] = useState<boolean | undefined>();
  const isBewaard = opgeslagen ?? bewaard;
  const bewaarknop = opBewaren && <button type="button" className="focus-ring grid size-8 shrink-0 place-items-center rounded-full"
    title={isBewaard ? "Uit bewaarden verwijderen" : "Bewaren"}
    aria-label={isBewaard ? "Uit bewaarden verwijderen" : "Bewaren"}
    onClick={async () => {
      const nieuw = await opBewaren(Boolean(isBewaard));
      if (typeof nieuw === "boolean") zetOpgeslagen(nieuw);
    }} aria-pressed={isBewaard}>
      <Archive size={15} strokeWidth={1.7} aria-hidden="true" />
    </button>;
  const url = a.link || (a.youtube ? `https://www.youtube.com/watch?v=${encodeURIComponent(a.youtube)}` : a.media);
  const acties = (url || bewaarknop) && <div className="inline-flex items-center gap-2">
    {url && <KopieerLink url={url} />}
    {bewaarknop}
  </div>;
  if (a.youtube) return <Video id={a.youtube} titel={a.titel} kanaal={a.bron} kanaalId={a.kanaalId} datum={a.datum} duur={a.duur} bewaaractie={acties} autoplay={autoplay} kaartOpen={kaartOpen} volledigBekeken={volledigBekeken} />;
  return <>
    {a.tekst && <div className="gskin2-artikel"><p style={{ whiteSpace: "pre-wrap" }}>{a.tekst}</p></div>}
    {a.media && (a.soort === "audio" ? <audio className="w-full" controls preload="none" src={a.media} /> : <video className="w-full" controls playsInline preload="none" src={a.media} />)}
    {acties}
  </>;
}

export function FeedKaart({ artikel: a, open, wissel, bewaard, opBewaren, autoplay, laatstBekeken = false, volledigBekeken = false }: {
  artikel: Artikel; open: boolean; wissel: () => void; bewaard?: boolean;
  opBewaren?: (status: boolean) => void | Promise<boolean | void>; autoplay?: boolean;
  laatstBekeken?: boolean; volledigBekeken?: boolean;
}) {
  const [beeld, zetBeeld] = useState(a.foto || a.logo);
  const geopend = useRef(false);
  if (open) geopend.current = true;
  const titel = netteTitel(a.titel, { van: a.bron }, { altijdTitelstijl: true });
  const videoStatus = gebruikVideoStatus();
  const videoActief = !!a.youtube && a.youtube === videoStatus.id;
  const videoGepauzeerd = videoActief && !videoStatus.speelt;
  return <div className="gskin2-uitklapper" data-open={open} data-youtube={Boolean(a.youtube)}>
    <button className="gskin2-actie focus-ring" aria-expanded={open} onClick={wissel}>
      <span className="gskin2-nieuwskop"><span className="gskin2-nieuwstekst">
        <small><ArtikelLijnIcoon youtube={a.youtube} speelt={videoActief && videoStatus.speelt} gepauzeerd={videoGepauzeerd} laatstBekeken={laatstBekeken} /><span className="gskin2-kanaaltekst">{a.bron}{nieuwsDatum(a.datum)}</span></small>
        <span>{titel}</span>
      </span>{beeld && <img alt="" src={beeld} data-logo={beeld === a.logo} loading="lazy" referrerPolicy="no-referrer" onError={() => zetBeeld(beeld === a.logo ? undefined : a.logo)} style={a.youtube && open ? { visibility: "hidden" } : undefined} />}</span>
    </button>
    {a.youtube
      ? geopend.current && <motion.div initial={false} animate={{ height: open ? "auto" : 0 }} transition={{ duration: .24 }} style={{ overflow: "hidden" }}>
          <div className="m-2 mt-0 space-y-3 rounded-lg bg-[var(--atelier-paper)] p-4 text-sm leading-relaxed">
            <FeedInhoud artikel={a} bewaard={bewaard} opBewaren={opBewaren} autoplay={autoplay} kaartOpen={open} volledigBekeken={volledigBekeken} />
          </div>
        </motion.div>
      : <AnimatePresence initial={false}>{open && <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} transition={{ duration: .24 }} style={{ overflow: "hidden" }}>
          <div className="m-2 mt-0 space-y-3 rounded-lg bg-[var(--atelier-paper)] p-4 text-sm leading-relaxed">
            <FeedInhoud artikel={a} bewaard={bewaard} opBewaren={opBewaren} autoplay={autoplay} kaartOpen={open} volledigBekeken={volledigBekeken} />
          </div>
        </motion.div>}</AnimatePresence>}
  </div>;
}

export function MediaLijst({ modus, zichtbaar = true }: { modus: Kijkmodus; zichtbaar?: boolean }) {
  const { account, desktop } = useApp();
  const email = account?.email;
  const sleutel = broncacheSleutel("Media", email, modus);
  const [artikelen, zet] = useState<Artikel[]>(() => leesBroncache(sleutel)?.items ?? []);
  const inhoud = useRef(artikelen);
  const spelendId = gebruikAfspelendeVideo();
  const spelendArtikel = useRef<Artikel | undefined>(undefined);
  useEffect(() => {
    const actueel = artikelen.find(a => a.youtube && a.youtube === spelendId);
    if (actueel) spelendArtikel.current = actueel;
    else if (spelendArtikel.current?.youtube !== spelendId) spelendArtikel.current = undefined;
  }, [spelendId, artikelen]);
  const zichtbareSleutel = useRef(sleutel);
  const [fout, meld] = useState("");
  const [laden, start] = useState(true);
  const [sessieVolledig, zetSessieVolledig] = useState<Set<string>>(new Set());
  const [kijkmomenten, zetKijkmomenten] = useState(() => leesKijkmomenten(email));
  const [bekekenVideos, zetBekekenVideos] = useState(() => leesBekekenVideos(email));
  const [stemmen, zetStemmen] = useState<Record<string, VideoStemGegeven>>(() => leesYoutubeStemmen(email));
  useEffect(() => {
    const lokaal = leesYoutubeStemmen(email);
    zetStemmen(lokaal);
    const bijgewerkt = (event: Event) => {
      const detail = (event as CustomEvent<{ email?: string }>).detail;
      if (detail?.email && detail.email.toLowerCase() !== (email ?? "").toLowerCase()) return;
      zetStemmen(leesYoutubeStemmen(email));
    };
    window.addEventListener("gskin2:youtube-stem", bijgewerkt);
    let actief = true;
    if (email) {
      void fetch("/api/youtube/stemmen", { cache: "no-store" })
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (!actief || !data || typeof data !== "object") return;
          const vanServer = leesYoutubeStemmenWaarde((data as { stemmen?: unknown }).stemmen);
          const samengevoegd = { ...vanServer, ...lokaal };
          if (JSON.stringify(samengevoegd) !== JSON.stringify(lokaal)) {
            schrijfYoutubeStemmenLokaal(email, samengevoegd);
            if (actief) zetStemmen(samengevoegd);
          }
          if (JSON.stringify(samengevoegd) !== JSON.stringify(vanServer)) {
            void fetch("/api/youtube/stemmen", {
              method: "PUT", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ stemmen: samengevoegd }),
            }).catch(() => undefined);
          }
        }).catch(() => undefined);
    }
    return () => {
      actief = false;
      window.removeEventListener("gskin2:youtube-stem", bijgewerkt);
    };
  }, [email]);

  useEffect(() => {
    if (!email) return;
    const c = new AbortController();
    const lees = () => {
      zetKijkmomenten(leesKijkmomenten(email));
      zetBekekenVideos(leesBekekenVideos(email));
    };
    const haal = () => void fetch("/api/youtube/kijkgedrag", { cache: "no-store", signal: c.signal })
      .then(r => r.ok ? r.json() : null)
      .then(profiel => {
        if (!profiel || c.signal.aborted) return;
        onthoudKijkmomenten(email, profiel.recent ?? [], Object.keys(profiel.gekeken ?? {}));
        lees();
      }).catch(() => undefined);
    const lokaal = (event: Event) => {
      if ((event as CustomEvent<string>).detail === email) lees();
    };
    window.addEventListener(kijkgedragBijgewerkt, lokaal);
    window.addEventListener("focus", haal);
    lees();
    haal();
    return () => {
      c.abort();
      window.removeEventListener(kijkgedragBijgewerkt, lokaal);
      window.removeEventListener("focus", haal);
    };
  }, [email]);

  const [bewaard, zetBewaard] = useState<Set<string>>(new Set());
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

  useEffect(() => {
    const c = new AbortController();
    fetch("/api/media/bewaard", { cache: "no-store", signal: c.signal })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!c.signal.aborted && Array.isArray(d?.items)) zetBewaard(new Set(d.items.map((it: { id: string }) => it.id))); })
      .catch(() => undefined);
    return () => c.abort();
  }, [account?.email]);

  const focusOrde = useRef<{ modus: Kijkmodus; posities: Map<string, number> } | null>(null);
  const [semantic,setSemantic]=useState(()=>leesOntdekking(email));
  useEffect(()=>{setSemantic(leesOntdekking(email));},[email]);
  useEffect(()=>{if(!desktop||!email||modus!=="focus"||!zichtbaar||!artikelen.length)return;
    const c=new AbortController();let timer:number|undefined;
    const start=()=>{if(c.signal.aborted||spelendId)return;void ontdekMetHermes(email,artikelen,kijkmomenten,stemmen,c.signal).then(result=>{if(!result||c.signal.aborted)return;setSemantic(result);const vlak=lijst.current?.parentElement;if(!spelendId&&vlak&&vlak.scrollTop<30&&!vlak.querySelector('[aria-expanded="true"]'))focusOrde.current=null;});};
    timer=window.setTimeout(start,3500);const naGesprek=(e:Event)=>{if((e as CustomEvent).detail?.type==='ended'){clearTimeout(timer);timer=window.setTimeout(start,2500);}};window.addEventListener('gskin:phonic',naGesprek);
    return()=>{c.abort();clearTimeout(timer);window.removeEventListener('gskin:phonic',naGesprek);};
  },[desktop,email,modus,zichtbaar,artikelen,spelendId,kijkmomenten,stemmen]);
  const [versie, ververs] = useState(0);
  useEffect(() => {
    if (modus !== "focus") return;
    let timer: number | undefined;
    const bij = () => {
      focusOrde.current = null;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        ververs(v => v + 1);
      }, 700);
    };
    window.addEventListener("gskin2:youtube-stem-server", bij);
    return () => {
      window.removeEventListener("gskin2:youtube-stem-server", bij);
      if (timer) window.clearTimeout(timer);
    };
  }, [modus]);
  useEffect(() => {
    const c = new AbortController();
    const cache = leesBroncache(sleutel);
    const gewisseld = zichtbareSleutel.current !== sleutel;
    if (gewisseld) {
      zichtbareSleutel.current = sleutel;
      if (cache) {
        focusOrde.current = null;
        inhoud.current = cache.items;
        zet(cache.items);
      }
    }
    const resterend = cache ? cacheDuur - (Date.now() - cache.bijgewerkt) : 0;
    if ((versie === 0 || gewisseld) && cache?.versie === (modus === "focus" ? 12 : 11) && resterend > 0) {
      schrijfBroncache(sleutel, cache);
      start(false);
      const timer = window.setTimeout(() => ververs(v => v + 1), resterend);
      return () => { c.abort(); window.clearTimeout(timer); };
    }
    let timer: number | undefined;
    function publiceer(items: Artikel[]) {
      if (c.signal.aborted) return;
      // Een nieuwe lijst (eerste load, wissel of Vernieuwen) mag de volgorde
      // opnieuw bepalen; daarna blijft hij vast tot de volgende Vernieuwen.
      focusOrde.current = null;
      inhoud.current = items;
      zet(items);
      schrijfBroncache(sleutel, { versie: modus === "focus" ? 12 : 11, config: "", items, bijgewerkt: Date.now() });
    }
    async function laad() {
      start(true);
      meld("");
      const fallbackKanalen = [...new Set(
        inhoud.current
          .map(a => a.kanaalId)
          .filter((id): id is string => typeof id === "string" && /^UC[\w-]{22}$/.test(id)),
      )].slice(0, 150);
      const fallbackQuery = fallbackKanalen.length
        ? "&kanalen=" + encodeURIComponent(fallbackKanalen.join(","))
        : "";
      const ontdekQuery=modus==="focus"&&desktop?leesOntdekking(email)?.thema:"";
      const r = await fetch("/api/youtube?videos=1&modus=" + modus + fallbackQuery+(ontdekQuery?"&focus_ontdekking="+encodeURIComponent(ontdekQuery):""), { signal: c.signal, cache: "no-store" });
      const data = await r.json();
      if (!r.ok) { if (!c.signal.aborted) meld(data.error || "YouTube niet bereikbaar."); return; }
      publiceer(data);
    }
    void laad().catch(() => { if (!c.signal.aborted) meld("Video’s niet beschikbaar."); }).finally(() => {
      if (c.signal.aborted) return;
      start(false);
      timer = window.setTimeout(() => ververs(v => v + 1), cacheDuur);
    });
    return () => { c.abort(); window.clearTimeout(timer); };
  }, [versie, sleutel, modus, account?.email]);

  const [actief, kies] = useState("");
  const [autoplayId, zetAutoplayId] = useState<string | null>(null);
  const laatsteVideo = useRef<{ id: string; youtube: string } | null>(null);
  const stap = 15;
  const [aantal, toon] = useState(stap);
  const lijst = useRef<HTMLUListElement>(null);
  const volgKop = useRef<ResizeObserver | null>(null);
  useEffect(() => () => volgKop.current?.disconnect(), []);

  const isFocus = modus === "focus";
  const cacheDuur = isFocus ? 30 * 60_000 : broncacheDuur;
  const laatsteKijkmoment = [...kijkmomenten].sort((a, b) => b.tijd - a.tijd)[0];
  const laatsteBekekenId = laatsteKijkmoment ? youtubeBerichtId(laatsteKijkmoment.videoId) : "";
  const automatischHervat = useRef(new Set<Kijkmodus>());
  const deelsBekeken = isFocus
    ? kijkmomenten.filter(kijk => !kijk.volledig && Date.now() - kijk.tijd < kijkZichtbaarheidsduurMs)
    : [];
  const hervat = new Set(deelsBekeken.map(kijk => youtubeBerichtId(kijk.videoId)));
  const catalogus = new Map(artikelen.map(a => [berichtId(a), a]));
  if (isFocus) {
    const huidig = spelendArtikel.current;
    if (huidig && huidig.youtube === spelendId) catalogus.set(berichtId(huidig), huidig);
    for (const kijk of deelsBekeken) {
      const link = youtubeBerichtId(kijk.videoId);
      if (!catalogus.has(link)) {
        catalogus.set(link, {
          youtube: kijk.videoId, titel: kijk.titel, bron: kijk.kanaal, datum: kijk.datum ?? kijk.tijd, tekst: "",
          duur: kijk.duur,
          link, foto: `https://i.ytimg.com/vi/${kijk.videoId}/mqdefault.jpg`,
        });
      }
    }
  }
  const kandidaten = isFocus
    ? [...catalogus.values()]
    : [...catalogus.values()].sort((a, b) => b.datum - a.datum);
  const feedIds = new Set(catalogus.keys());

  function markeerBekeken(id: string) {
    void fetch("/api/media/gekeken", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }), keepalive: true,
    }).catch(() => undefined);
  }

  function wissel(id: string, automatisch = false) {
    if (!automatisch) {
      automatischHervat.current.add(modus);
      zetAutoplayId(null);
    }
    if (id !== actief) {
      const volgende = catalogus.get(id);
      if (volgende?.youtube) {
        laatsteVideo.current = { id, youtube: volgende.youtube };
      }
    }
    volgKop.current?.disconnect();
    const kop = lijst.current?.querySelector<HTMLElement>('[data-bericht="' + CSS.escape(id) + '"]');
    const eerder = lijst.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.closest("li");
    const vlak = lijst.current?.parentElement;
    kies(id === actief ? "" : id);
    if (!kop || !vlak || id === actief) return;
    const uitlijnen = () => {
      vlak.scrollTop += kop.getBoundingClientRect().top - vlak.getBoundingClientRect().top;
    };
    if (eerder && (eerder.compareDocumentPosition(kop) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      const observer = new ResizeObserver(() => {
        uitlijnen();
        if ((eerder.querySelector(".gskin2-actie + div")?.getBoundingClientRect().height ?? 0) < 1) observer.disconnect();
      });
      volgKop.current = observer;
      observer.observe(eerder);
    }
    requestAnimationFrame(uitlijnen);
  }

  function toonKaart(id: string) {
    if (!catalogus.has(id)) return;
    const index = mediaVolgorde.findIndex(a => berichtId(a) === id);
    if (index >= aantal) toon(huidig => Math.max(huidig, index + 1));
    kies(id);
    volgKop.current?.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const kop = lijst.current?.querySelector<HTMLElement>('[data-bericht="' + CSS.escape(id) + '"]');
      const vlak = lijst.current?.parentElement;
      if (kop && vlak) vlak.scrollTop += kop.getBoundingClientRect().top - vlak.getBoundingClientRect().top;
    }));
  }
  const bijKaartOpen = useRef<(videoId: string) => void>(() => {});
  bijKaartOpen.current = (videoId: string) => {
    if (!videoId) return;
    const kaart = mediaVolgorde.find(a => a.youtube === videoId) ?? kandidaten.find(a => a.youtube === videoId);
    if (!kaart) return;
    const id = berichtId(kaart);
    if (id !== actief) toonKaart(id);
  };
  useEffect(() => {
    const open = (event: Event) => {
      const videoId = (event as CustomEvent<{ videoId?: string }>).detail?.videoId;
      if (videoId) bijKaartOpen.current(videoId);
    };
    window.addEventListener("gskin2:video-kaart-open", open);
    return () => window.removeEventListener("gskin2:video-kaart-open", open);
  }, []);
  const volledigBekeken = new Set(kijkmomenten.filter(kijk => kijk.volledig).map(kijk => youtubeBerichtId(kijk.videoId)));
  const isBekeken = (id: string) => volledigBekeken.has(id) || sessieVolledig.has(id);
  const bijEinde = useRef<(id: string) => void>(() => {});
  bijEinde.current = (id: string) => {
    const huidigeId = laatsteVideo.current?.youtube === id ? laatsteVideo.current.id : actief;
    const huidige = catalogus.get(huidigeId);
    if (huidige?.youtube !== id) return;
    if (laatsteVideo.current?.youtube !== id) laatsteVideo.current = { id: huidigeId, youtube: id };
    markeerBekeken(huidigeId);
    zetSessieVolledig(vorig => new Set(vorig).add(huidigeId));
    if (modus !== "focus") return;
    const huidigeIndex = mediaVolgorde.findIndex(a => berichtId(a) === huidigeId && a.youtube === id);
    if (huidigeIndex < 0) return;
    const volgendeIndex = mediaVolgorde.findIndex((a, index) =>
      index > huidigeIndex && Boolean(a.youtube) && !isBekeken(berichtId(a)));
    if (volgendeIndex < 0) {
      zetAutoplayId(null);
      return;
    }
    const volgende = mediaVolgorde[volgendeIndex];
    if (!volgende.youtube) return;
    const volgendeId = berichtId(volgende);
    if (volgendeId === actief) return;
    if (volgendeIndex >= aantal) toon(huidig => Math.max(huidig, volgendeIndex + 1));
    wissel(volgendeId, true);
    zetAutoplayId(volgendeId);
  };
  useEffect(() => {
    const einde = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id) bijEinde.current(id);
    };
    window.addEventListener("gskin2:video-einde", einde);
    return () => window.removeEventListener("gskin2:video-einde", einde);
  }, []);
  useEffect(() => {
    if (modus !== "focus") zetAutoplayId(null);
  }, [modus]);
  useEffect(() => {
    if (!spelendId) return;
    const id = youtubeBerichtId(spelendId);
    const artikel = mediaVolgorde.find(a => a.youtube === spelendId) ?? catalogus.get(id);
    if (artikel?.youtube === spelendId) laatsteVideo.current = { id: berichtId(artikel), youtube: spelendId };
  }, [spelendId, artikelen]);
  const gezieneVideoIds = new Set([...bekekenVideos, ...kandidaten.flatMap(a => a.youtube && isBekeken(berichtId(a)) ? [a.youtube] : [])]);
  const stemmenVoorFocus = Object.fromEntries(Object.entries(stemmen).map(([videoId, stem]) => {
    const artikel = kandidaten.find(a => a.youtube === videoId);
    return [videoId, {
      ...stem,
      titel: stem.titel || artikel?.titel || "",
      kanaal: stem.kanaal || artikel?.bron || "",
      kanaalId: stem.kanaalId || artikel?.kanaalId,
      youtubeTags: artikel?.youtubeTags, youtubeBeschrijving: artikel?.youtubeBeschrijving,
    }];
  }));
  const basisOrde = isFocus
    ? recenteFocus(kandidaten, kijkmomenten, gezieneVideoIds, Date.now(), stemmenVoorFocus)
    : kandidaten;
  const beschermdeIds=new Set([...(spelendId?[spelendId]:[]),...kijkmomenten.map(k=>k.videoId),...kandidaten.filter(a=>a.youtube&&gezieneVideoIds.has(a.youtube)).map(a=>a.youtube!)]);
  const verbodenIds=new Set(Object.entries(stemmen).filter(([,s])=>s.stem==='dislike').map(([id])=>id));
  const geordend=isFocus&&desktop&&semantic?semantischeVolgorde(basisOrde,semantic.ids,beschermdeIds,verbodenIds):basisOrde;
  if (isFocus) {
    if (!focusOrde.current || focusOrde.current.modus !== modus) {
      focusOrde.current = { modus, posities: new Map() };
    }
    for (const a of geordend) {
      const id = berichtId(a);
      if (!focusOrde.current.posities.has(id)) focusOrde.current.posities.set(id, focusOrde.current.posities.size);
    }
  }
  const orde = focusOrde.current;
  const mediaVolgorde = isFocus && orde
    ? [...geordend].sort((a, b) => (orde.posities.get(berichtId(a)) ?? Infinity) - (orde.posities.get(berichtId(b)) ?? Infinity))
    : geordend;
  useEffect(() => {
    if (!email || !spelendId) return;
    const artikel = mediaVolgorde.find(a => a.youtube === spelendId) ?? catalogus.get(youtubeBerichtId(spelendId));
    if (!artikel?.youtube) return;
    const recentste = [...kijkmomenten].sort((a, b) => b.tijd - a.tijd)[0];
    if (recentste?.videoId === spelendId) return;
    meldLokaalKijkmoment(email, {
      videoId: spelendId,
      titel: artikel.titel.slice(0, 200),
      kanaal: artikel.bron.slice(0, 100),
      volledig: false,
    }, artikel.datum, true);
  }, [email, spelendId, mediaVolgorde, catalogus, kijkmomenten]);
  // Alleen bij de eerste weergave van de lijst de laatst gespeelde kaart
  // openen. Een handmatig gesloten kaart blijft tijdens deze sessie dicht.
  useEffect(() => {
    if(!zichtbaar||!email||!spelendId||!leesMacInstellingenSpeler(email,spelendId))return;
    const kaart=mediaVolgorde.find(a=>a.youtube===spelendId);if(!kaart)return;
    const id=berichtId(kaart);automatischHervat.current.add(modus);zetAutoplayId(null);laatsteVideo.current={id,youtube:spelendId};if(actief!==id)toonKaart(id);
  },[zichtbaar,email,spelendId,mediaVolgorde,modus,actief]);
  useEffect(() => {
    if (!zichtbaar || !laatsteKijkmoment || automatischHervat.current.has(modus)) return;
    if(email&&spelendId&&leesMacInstellingenSpeler(email,spelendId))return;
    if (actief && mediaVolgorde.some(a => berichtId(a) === actief)) {
      automatischHervat.current.add(modus);
      return;
    }
    const index = mediaVolgorde.findIndex(a => berichtId(a) === laatsteBekekenId);
    if (index < 0) return;
    automatischHervat.current.add(modus);
    laatsteVideo.current = { id: laatsteBekekenId, youtube: laatsteKijkmoment.videoId };
    zetAutoplayId(null);
    toonKaart(laatsteBekekenId);
  }, [zichtbaar, actief, laatsteBekekenId, laatsteKijkmoment, mediaVolgorde, modus]);
  useEffect(() => {
    const afgerond = kijkmomenten.filter(kijk => kijk.volledig).map(kijk => kijk.videoId);
    if (!afgerond.length) return;
    try {
      const opgeslagen = JSON.parse(localStorage.getItem("gskin2-yt-voortgang") || "{}");
      let gewijzigd = false;
      for (const id of afgerond) {
        if (opgeslagen && id in opgeslagen) {
          delete opgeslagen[id];
          gewijzigd = true;
        }
      }
      if (gewijzigd) localStorage.setItem("gskin2-yt-voortgang", JSON.stringify(opgeslagen));
    } catch {}
  }, [kijkmomenten]);
  const rijen = mediaVolgorde.map(a => {
    const id = berichtId(a);
    return [id, <FeedKaart key={id} artikel={a} open={actief === id} wissel={() => wissel(id)}
      bewaard={bewaard.has(id)} opBewaren={status => wisselBewaard(a, status)}
      autoplay={modus === "focus" && autoplayId === id}
      laatstBekeken={id === laatsteBekekenId} volledigBekeken={isBekeken(id)} />] as const;
  });
  const getoond = rijen.filter(([id], i) =>
    i < aantal || (isFocus && hervat.has(id)) || catalogus.get(id)?.youtube === spelendId);

  const meerBeschikbaar = getoond.length < rijen.length;
  const lijstEinde = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const einde = lijstEinde.current;
    if (!zichtbaar || !meerBeschikbaar || !einde) return;
    const scroller = einde.closest<HTMLElement>(".gskin2-context-inhoud");
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      toon(huidig => huidig + stap);
    }, { root: scroller, threshold: 0 });
    observer.observe(einde);
    return () => observer.disconnect();
  }, [zichtbaar, meerBeschikbaar, aantal, stap]);

  return <>
    <ul ref={lijst}><AnimatePresence initial={false}>
      {getoond.map(([id, r], i) => <motion.li data-bericht={id} key={id}
        className={feedIds.has(id) && isBekeken(id) ? "is-bekeken" : undefined}
        initial={i < 6 ? { opacity: 0, y: -18, height: 0 } : false}
        animate={{ opacity: 1, y: 0, height: "auto" }} transition={{ duration: .28, delay: Math.min(i, 5) * .035 }}
        style={{ overflow: "clip" }}>{r}</motion.li>)}
    </AnimatePresence></ul>
    {meerBeschikbaar && <div ref={lijstEinde} className="h-px" aria-hidden="true"/>}
    {!laden && !fout && !rijen.length && <p>Geen video’s beschikbaar. Kies YouTube-kanalen via Instellingen → Account → YouTube.</p>}
    {fout && <p role="status">{fout}</p>}
    <button type="button" className="focus-ring flex items-center gap-2 py-2 text-sm" disabled={laden} onClick={() => { focusOrde.current = null; ververs(versie + 1); }}>
      <RefreshCw size={14} />{laden ? "Video’s ophalen…" : "Vernieuwen"}
    </button>
  </>;
}
