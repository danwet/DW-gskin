"use client";

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Pause, Play, SkipForward, Volume2, VolumeX } from "lucide-react";
import { netteTitel } from "@/lib/schrijfregel";
import { thuisWebVerzoek } from "@/lib/thuis-verbinding";
import { useYoutubeLive, type YoutubeLive } from "@/lib/youtube-live";

type Favoriet = { id: string; naam: string; dienst?: string; afbeelding?: string };
type Keuze = { huis: string; speakers: string[]; favorieten?: Favoriet[] };
type Huis = { id: string; name?: string; spelers: { id: string; name: string }[] };
type Speler = {
  naam: string; speelt: boolean; volume: number; muted: boolean; fixed?: boolean; positie?: number; airplay?: boolean;
  zender?: string; dienst?: string; afbeelding?: string; actieveFavoriet?: string; favorieten?: Favoriet[];
  nummer?: { name?: string; artist?: { name: string }; album?: { name: string }; durationMillis?: number };
};
type Status = {
  configured: boolean; verbonden: boolean; huizen?: Huis[]; keuze?: Keuze; speler?: Speler; groepGewijzigd?: boolean;
  favorietenLijst?: Favoriet[]; favorietenFout?: string;
};
type Actie = { actie: "groepeer"; keuze: Keuze } | { actie: "play" | "pause" | "skipToNextTrack" } |
  { actie: "mute"; muted: boolean } | { actie: "volume"; volume: number } | { actie: "favoriet"; favoriteId: string };

async function sonos(request: Response | Promise<Response>): Promise<Status> {
  const response = await request;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Sonos is tijdelijk niet beschikbaar.");
  return data;
}

const voerUit = (actie: Actie) => sonos(fetch("/api/sonos", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(actie),
}));
const uitleg = (fout: unknown) => fout instanceof Error ? fout.message : "Sonos is tijdelijk niet beschikbaar.";


export function SonosInstellingen() {
  const [status, zetStatus] = useState<Status>();
  const [keuze, zetKeuze] = useState<Keuze>();
  const [melding, zetMelding] = useState("");
  const [bezig, zetBezig] = useState(false);
  const huisRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const resultaat = new URLSearchParams(window.location.search).get("sonos");
    if (resultaat === "fout") zetMelding("De Sonos-aanmelding is niet afgerond.");
    if (resultaat === "ok") zetMelding("Sonos is gekoppeld. Kies de speakers voor je dashboardspeler.");
    let actief = true;
    const laad = (huis?: string) => {
      const gekozen = huis ?? huisRef.current;
      const query = new URLSearchParams({ speakers: "1" });
      if (gekozen) query.set("huis", gekozen);
      void sonos(fetch("/api/sonos?" + query.toString(), { cache: "no-store" })).then(data => {
        if (!actief) return;
        zetStatus(data);
        zetKeuze(vorige => vorige ?? data.keuze ?? (data.huizen?.[0] ? { huis: data.huizen[0].id, speakers: [], favorieten: [] } : undefined));
      }).catch(fout => { if (actief) zetMelding(uitleg(fout)); });
    };
    laad();
    const bijFocus = () => { laad(); };
    window.addEventListener("focus", bijFocus);
    return () => { actief = false; window.removeEventListener("focus", bijFocus); };
  }, []);

  const huis = status?.huizen?.find(huis => huis.id === keuze?.huis);
  const gekozenFavorieten = keuze?.favorieten ?? [];
  const geldigeFavorieten = status?.favorietenLijst && !status.favorietenFout
    ? gekozenFavorieten.filter(item => status.favorietenLijst!.some(favoriet => favoriet.id === item.id))
      .map(item => {
        const bron = status.favorietenLijst!.find(favoriet => favoriet.id === item.id);
        return { ...item, naam: bron?.naam ?? item.naam, dienst: item.dienst ?? bron?.dienst, afbeelding: item.afbeelding ?? bron?.afbeelding };
      })
    : gekozenFavorieten;
  function wisselFavoriet(favoriet: Favoriet, aan: boolean) {
    if (!keuze) return;
    const huidig = geldigeFavorieten;
    const volgende = aan
      ? (huidig.some(item => item.id === favoriet.id) ? huidig : [...huidig, { id: favoriet.id, naam: favoriet.naam, dienst: favoriet.dienst, afbeelding: favoriet.afbeelding }])
      : huidig.filter(item => item.id !== favoriet.id);
    zetKeuze({ ...keuze, favorieten: volgende });
  }
  function kiesHuis(nieuw: string) {
    if (!keuze || nieuw === keuze.huis) return;
    huisRef.current = nieuw;
    zetKeuze({ huis: nieuw, speakers: [], favorieten: [] });
    setStatusFavorieten(nieuw);
  }
  function setStatusFavorieten(huisId: string) {
    const query = new URLSearchParams({ speakers: "1", huis: huisId });
    void sonos(fetch("/api/sonos?" + query.toString(), { cache: "no-store" })).then(data => {
      zetStatus(data);
    }).catch(fout => zetMelding(uitleg(fout)));
  }
  async function groepeer() {
    if (!keuze?.speakers.length || bezig) return;
    zetBezig(true);
    zetMelding("");
    try {
      await voerUit({ actie: "groepeer", keuze: { ...keuze, favorieten: geldigeFavorieten } });
      zetMelding("De dashboardspeler bedient nu deze Sonos-groep en favorieten.");
    } catch (fout) {
      zetMelding(uitleg(fout));
    } finally { zetBezig(false); }
  }

  return <section className="space-y-3">
    <h3 className="text-[14px] font-semibold">Sonos</h3>
    {status?.configured === false && <p className="text-[12px] text-[var(--muted)]">Sonos is nog niet geconfigureerd op de Gskin-server.</p>}
    {status?.configured && <a className="btn-secondary inline-flex rounded-full px-4 py-2 text-[13px]"
      href="/api/sonos?connect=1">{status.verbonden ? "Sonos opnieuw koppelen" : "Sonos koppelen"}</a>}
    {status?.verbonden && !huis && <p className="text-[12px] text-[var(--muted)]">Er zijn geen Sonos-systemen gevonden.</p>}
    {huis && keuze && <>
      {(status?.huizen?.length ?? 0) > 1 && <label className="block text-[13px]">
        Sonos-systeem
        <select className="ml-2" value={keuze.huis} disabled={bezig}
          onChange={event => kiesHuis(event.target.value)}>
          {status?.huizen?.map((item, index) => <option key={item.id} value={item.id}>{item.name ?? "Sonos " + (index + 1)}</option>)}
        </select>
      </label>}
      <fieldset disabled={bezig} className="space-y-2">
        <legend className="text-[13px]">Speakers voor de dashboardspeler</legend>
        {huis.spelers.map(speler => <label key={speler.id} className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={keuze.speakers.includes(speler.id)} onChange={event => {
            const aan = event.target.checked;
            zetKeuze({ ...keuze, speakers: aan ? [...keuze.speakers, speler.id] : keuze.speakers.filter(id => id !== speler.id) });
          }} />
          {speler.name}
        </label>)}
      </fieldset>
      {status?.favorietenLijst !== undefined && (
        <fieldset disabled={bezig} className="space-y-2">
          <legend className="text-[13px]">Kies favorieten voor Thuis</legend>
          {status.favorietenFout ? (
            <p role="status" className="text-[12px] text-[var(--muted)]">{status.favorietenFout}</p>
          ) : status.favorietenLijst.length === 0 ? (
            <p className="text-[12px] text-[var(--muted)]">Geen favorieten gevonden.</p>
          ) : (
            <div className="max-h-[30vh] space-y-2 overflow-auto pr-1">
              {status.favorietenLijst.map(favoriet => {
                const gekozen = geldigeFavorieten.some(item => item.id === favoriet.id);
                return <label key={favoriet.id} className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={gekozen}
                    onChange={event => wisselFavoriet(favoriet, event.target.checked)} />
                  {favoriet.naam}{favoriet.dienst ? ` · ${favoriet.dienst}` : ""}
                </label>;
              })}
            </div>
          )}
        </fieldset>
      )}
      <button type="button" disabled={bezig || !keuze.speakers.length} onClick={() => void groepeer()}
        className="btn-primary focus-ring rounded-full px-4 py-2 text-[13px] disabled:opacity-50">
        {bezig ? "Groeperen…" : "Groep en favorieten toepassen"}
      </button>
    </>}
    {melding && <p role="status" className="text-[12px] text-[var(--muted)]">{melding}</p>}
  </section>;
}

const tijd = (ms: number) => {
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};

const youtubeNorm = (waarde?: string) =>
  (waarde ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Herkent of de AirPlay-track in Sonos dezelfde video is als de lopende YouTube-video. */
function youtubeZelfdeVideo(speler: Speler, live: YoutubeLive): boolean {
  const titel = youtubeNorm(speler.nummer?.name);
  const liveTitel = youtubeNorm(live.titel);
  if (titel && liveTitel && (titel === liveTitel || titel.includes(liveTitel) || liveTitel.includes(titel))) return true;
  const artiest = youtubeNorm(speler.nummer?.artist?.name);
  const kanaal = youtubeNorm(live.kanaal);
  if (!artiest || !kanaal || !(artiest === kanaal || artiest.includes(kanaal) || kanaal.includes(artiest))) return false;
  const woorden = new Set(liveTitel.split(" ").filter(woord => woord.length >= 3));
  return titel.split(" ").some(woord => woord.length >= 3 && woorden.has(woord));
}

function SonosTitel({ titel }: { titel: string }) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const vak = el?.parentElement;
    if (!el || !vak) return;
    let laatsteBreedte = -1;
    const aantalRegels = () => {
      const bereik = document.createRange();
      bereik.selectNodeContents(el);
      const toppen = new Set<number>();
      for (const r of Array.from(bereik.getClientRects())) {
        if (r.width > 0 && r.height > 0) toppen.add(Math.round(r.top));
      }
      return toppen.size;
    };
    const pasAan = () => {
      const breedte = vak.clientWidth;
      if (Math.abs(breedte - laatsteBreedte) < 0.5) return;
      laatsteBreedte = breedte;
      el.classList.remove("is-meerregelig", "is-afgekapt");
      el.style.fontSize = "";
      // Korte titels blijven op één regel. Langere titels mogen over twee
      // regels, maar met een kleiner font zodat het blok binnen de 54 px hoge
      // hoes blijft en de widget niet verspringt.
      if (el.scrollWidth <= el.clientWidth + 0.5) return;
      el.classList.add("is-meerregelig");
      let grootte = 15;
      const zetGrootte = (waarde: number) => { el.style.fontSize = `${waarde}px`; };
      zetGrootte(grootte);
      while (grootte > 12 && aantalRegels() > 2) {
        grootte -= 0.5;
        zetGrootte(grootte);
      }
      if (aantalRegels() > 2) el.classList.add("is-afgekapt");
    };
    pasAan();
    const kijker = new ResizeObserver(pasAan);
    kijker.observe(vak);
    void document.fonts?.ready.then(pasAan).catch(() => undefined);
    return () => kijker.disconnect();
  }, [titel]);
  return <strong ref={ref}>{titel}</strong>;
}

function SonosFavorieten({ favorieten, actiefId, busy, onKies }: {
  favorieten: Favoriet[]; actiefId?: string; busy: boolean; onKies: (favoriet: Favoriet) => void;
}) {
  const blokkeerClick = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  function beginSleep(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch" || (event.pointerType === "mouse" && event.button !== 0)) return;
    const el = event.currentTarget;
    const startX = event.clientX;
    const startScroll = el.scrollLeft;
    let moved = false;
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      el.classList.remove("is-slepend");
      stop.current = null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      el.classList.add("is-slepend");
      el.scrollLeft = startScroll - dx;
      if (e.cancelable) e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      cleanup();
      if (!moved) return;
      blokkeerClick.current = true;
      window.setTimeout(() => { blokkeerClick.current = false; }, 0);
    };
    stop.current?.();
    stop.current = cleanup;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }
  return <div className="thuis-scenes thuis-sonos-favorieten" role="group" aria-label="Sonos-favorieten"
    onPointerDown={beginSleep} onClickCapture={event => {
      if (!blokkeerClick.current) return;
      event.preventDefault();
      event.stopPropagation();
      blokkeerClick.current = false;
    }}>
    {favorieten.map(favoriet => (
      <button key={favoriet.id} type="button" className="thuis-scene-knop focus-ring" disabled={busy}
        onClick={() => onKies(favoriet)}>
        <span className="thuis-dot" style={{ background: favoriet.id === actiefId ? "var(--dot-green, var(--green))" : "var(--atelier-accent)" }} aria-hidden />
        <span className="thuis-favoriet-naam">{favoriet.naam}</span>
      </button>
    ))}
  </div>;
}

function SonosHoes({ src, reserve }: { src?: string; reserve?: string }) {
  const [kapot, zetKapot] = useState<string | null>(null);
  useEffect(() => zetKapot(null), [src, reserve]);
  const bron = src && kapot !== src ? src : reserve && kapot !== reserve ? reserve : undefined;
  return <span className="thuis-hoes" aria-hidden>
    {bron ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={bron} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => zetKapot(bron)} />
    ) : null}
  </span>;
}

export function SonosSpeler({lokaalWeb=false,zichtbaar=true}:{lokaalWeb?:boolean;zichtbaar?:boolean}) {
  const [status, zetStatus] = useState<Status | undefined>();
  const live = useYoutubeLive();
  const [melding, zetMelding] = useState("");
  const [busy, zetBusy] = useState(false);
  const [volume, zetVolume] = useState<number>();
  const [muteDoel, zetMuteDoel] = useState<boolean | undefined>(undefined);
  const volumeVoorMute = useRef<number | undefined>(undefined);
  const schuif = useRef<number | undefined>(undefined);
  const actieveActies = useRef(0);
  const revisie = useRef(0);
  const wachtrij = useRef(Promise.resolve());
  const gemonteerd = useRef(false);

  const laatsteLezing=useRef(0),heeftLezing=useRef(false);
  useEffect(()=>{gemonteerd.current=true;return()=>{gemonteerd.current=false;window.clearTimeout(schuif.current);schuif.current=undefined;}},[]);
  useEffect(() => {
    if(!zichtbaar)return;
    const controller = new AbortController();let lezen=false;
    const laad = () => {
      if (lezen||actieveActies.current || schuif.current !== undefined||document.hidden||Date.now()-laatsteLezing.current<12_000) return;
      lezen=true;laatsteLezing.current=Date.now();const start = revisie.current;
      void sonos(lokaalWeb ? thuisWebVerzoek("/sonos",{signal:controller.signal}) : fetch("/api/sonos", { cache: "no-store", signal: controller.signal })).then(data => {
        if (!controller.signal.aborted && start === revisie.current) {
          heeftLezing.current=true;zetStatus(data);
          zetMelding("");
        }
      }).catch(fout => {
        if (!controller.signal.aborted && start === revisie.current) zetMelding(uitleg(fout));
      }).finally(()=>{lezen=false;});
    };
    laad();
    const timer = window.setInterval(laad, 12_000);
    return () => {
      controller.abort();if(!heeftLezing.current)laatsteLezing.current=0;
      window.clearInterval(timer);
    };
  }, [lokaalWeb,zichtbaar]);

  function stuur(actie: Actie): Promise<boolean> {
    const versie = ++revisie.current;
    actieveActies.current++;
    zetBusy(true);
    zetMelding("");
    const resultaat = wachtrij.current.then(async () => {
      if (!gemonteerd.current) return false;
      if (lokaalWeb) await sonos(thuisWebVerzoek("/sonos",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(actie)}));
      else await voerUit(actie);
      const data = await sonos(lokaalWeb ? thuisWebVerzoek("/sonos") : fetch("/api/sonos", { cache: "no-store" }));
      if (gemonteerd.current && versie === revisie.current) zetStatus(data);
      return true;
    }).catch(fout => { if (gemonteerd.current) zetMelding(uitleg(fout)); return false; }).finally(() => {
      actieveActies.current--;
      if (!gemonteerd.current) return;
      if (versie === revisie.current && schuif.current === undefined) zetVolume(undefined);
      if (!actieveActies.current) zetBusy(false);
    });
    wachtrij.current = resultaat.then(() => undefined);
    return resultaat;
  }

  const speler = status?.speler;
  if (!speler) return <div className="thuis-sonos">
    <small className="thuis-label">SONOS</small>
    <p className="text-[12px] text-[var(--muted)]">{melding || (status?.groepGewijzigd
      ? "De groep is gewijzigd. Kies je speakers opnieuw onder Instellingen → Thuis."
      : status?.verbonden ? "Kies je speakers onder Instellingen → Thuis."
      : status ? "Koppel Sonos onder Instellingen → Thuis." : "Sonos wordt geladen…")}</p>
  </div>;

  const ruweTitel = speler.nummer?.name?.trim();
  const ruweArtiest = speler.nummer?.artist?.name?.trim();
  const ruweAlbum = speler.nummer?.album?.name?.trim();
  const trackTitel = ruweTitel
    ? netteTitel(ruweTitel, ruweArtiest ? { van: ruweArtiest } : undefined, { altijdTitelstijl: true })
    : "";
  const artiest = ruweArtiest ? netteTitel(ruweArtiest) : "";
  const album = ruweAlbum
    ? netteTitel(ruweAlbum, ruweArtiest ? { van: ruweArtiest } : undefined, { altijdTitelstijl: true })
    : "";
  const zender = speler.zender ? netteTitel(speler.zender) : "";
  const dienst = speler.dienst ? netteTitel(speler.dienst) : "";
  const titel = trackTitel || zender || "Geen nummerinformatie";
  const ondertitel = trackTitel
    ? ([artiest, album].filter(Boolean).join(" · ") || zender || dienst)
    : speler.zender
      ? dienst
      : [artiest, album].filter(Boolean).join(" · ");
  const actieveNamen = [speler.zender, speler.nummer?.name]
    .map(naam => naam?.trim().toLowerCase() ?? "").filter(Boolean);
  const actiefFavoriet = speler.actieveFavoriet ?? speler.favorieten?.find(favoriet =>
    actieveNamen.includes(favoriet.naam.trim().toLowerCase()))?.id;
  const duurMillis = speler.nummer?.durationMillis ?? 0;
  // AirPlay geeft Sonos alleen de verstreken streamtijd; de echte YouTube-positie
  // (inclusief eerder bekeken deel of een seek in de popout) staat in live.
  const airplayPositie = speler.airplay && live && youtubeZelfdeVideo(speler, live)
    ? live.positie * 1000 : undefined;
  const positieMillis = Math.max(0, Math.min(airplayPositie ?? speler.positie ?? 0, duurMillis));
  const voortgang = duurMillis > 0 ? positieMillis / duurMillis : 0;
  const voortgangProcent = `${Math.round(voortgang * 10000) / 100}%`;
  const effectiefGedempt = muteDoel ?? speler.muted;
  const weergaveVolume = effectiefGedempt ? 0 : (volume ?? speler.volume);

  async function wisselMute() {
    if (!speler) return;
    if (!effectiefGedempt) {
      if (weergaveVolume > 0) volumeVoorMute.current = weergaveVolume;
      else if (volumeVoorMute.current === undefined) volumeVoorMute.current = speler.volume;
      zetMuteDoel(true);
      await stuur({ actie: "mute", muted: true });
      if (gemonteerd.current) zetMuteDoel(undefined);
      return;
    }
    const herstel = volumeVoorMute.current ?? speler.volume;
    zetVolume(herstel);
    zetMuteDoel(false);
    const mute = stuur({ actie: "mute", muted: false });
    const vol = stuur({ actie: "volume", volume: herstel });
    const [muteOk, volOk] = await Promise.all([mute, vol]);
    if (!gemonteerd.current) return;
    zetMuteDoel(undefined);
    if (!muteOk || !volOk) zetVolume(herstel);
  }
  return <div className="thuis-sonos">
    <small className="thuis-label">SONOS / {speler.naam.toUpperCase()}</small>
    <div className="thuis-speler">
      <SonosHoes src={speler.afbeelding} reserve={speler.favorieten?.find(favoriet => favoriet.id === actiefFavoriet)?.afbeelding} />
      <span className="thuis-nummer">
        <SonosTitel titel={titel} />
        <small>{ondertitel}</small>
      </span>
      <span className="thuis-knoppen">
        <button type="button" className="thuis-speel focus-ring" disabled={busy}
          aria-label={speler.speelt ? "Pauzeren" : "Afspelen"} onClick={() => stuur({ actie: speler.speelt ? "pause" : "play" })}>
          {speler.speelt ? <Pause size={16} fill="currentColor" aria-hidden /> : <Play size={16} fill="currentColor" aria-hidden />}
        </button>
        <button type="button" className="thuis-volgende focus-ring" aria-label="Volgende" disabled={busy}
          onClick={() => stuur({ actie: "skipToNextTrack" })}><SkipForward size={20} aria-hidden /></button>
      </span>
    </div>
    {duurMillis > 0 && <div className="thuis-tijden">
      <small>{tijd(positieMillis)}</small>
      <span className="thuis-tijdlijn" role="progressbar" aria-label="Voortgang video"
        aria-valuemin={0} aria-valuemax={Math.round(duurMillis / 1000)}
        aria-valuenow={Math.round(positieMillis / 1000)}
        aria-valuetext={`${tijd(positieMillis)} / ${tijd(duurMillis)}`}>
        <span className="thuis-tijdlijn-vulling" style={{ width: voortgangProcent }} />
        <span className="thuis-tijdlijn-stip" style={{ left: voortgangProcent }} />
      </span>
      <small>{tijd(duurMillis)}</small>
    </div>}
    <div className="thuis-dim">
      <button type="button" className="thuis-volgende focus-ring" aria-label={effectiefGedempt ? "Geluid aan" : "Dempen"}
        aria-pressed={effectiefGedempt} disabled={busy}
        onClick={() => void wisselMute()}>
        {effectiefGedempt ? <VolumeX size={17} aria-hidden /> : <Volume2 size={17} aria-hidden />}
      </button>
      <input type="range" min={0} max={100} value={weergaveVolume} aria-label="Sonos-volume" disabled={speler.fixed || effectiefGedempt}
        onChange={event => {
          const volgende = Number(event.target.value);
          zetVolume(volgende);
          revisie.current++;
          window.clearTimeout(schuif.current);
          schuif.current = window.setTimeout(() => {
            schuif.current = undefined;
            stuur({ actie: "volume", volume: volgende });
          }, 220);
        }} />
      <small>{weergaveVolume}%</small>
    </div>
    {!!speler.favorieten?.length && (
      <SonosFavorieten favorieten={speler.favorieten} actiefId={actiefFavoriet} busy={busy}
        onKies={favoriet => stuur({ actie: "favoriet", favoriteId: favoriet.id })} />
    )}
    {melding && <p role="status" className="text-[12px] text-[var(--muted)]">{melding}</p>}
  </div>;
}
