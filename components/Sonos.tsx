"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipForward, Volume2, VolumeX } from "lucide-react";

type Favoriet = { id: string; naam: string; dienst?: string; afbeelding?: string };
type Keuze = { huis: string; speakers: string[]; favorieten?: Favoriet[] };
type Huis = { id: string; name?: string; spelers: { id: string; name: string }[] };
type Speler = {
  naam: string; speelt: boolean; volume: number; muted: boolean; fixed?: boolean; positie?: number;
  zender?: string; dienst?: string; afbeelding?: string; favorieten?: Favoriet[];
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

// Laatste bekende status over de hele sessie, zodat de speler bij terugkeren
// naar Thuis meteen verschijnt en de check op de achtergrond doordraait.
let spelerCache: Status | undefined;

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
    : gekozenFavorieten;
  function wisselFavoriet(favoriet: Favoriet, aan: boolean) {
    if (!keuze) return;
    const huidig = geldigeFavorieten;
    const volgende = aan
      ? (huidig.some(item => item.id === favoriet.id) || huidig.length >= 3 ? huidig : [...huidig, { id: favoriet.id, naam: favoriet.naam, dienst: favoriet.dienst, afbeelding: favoriet.afbeelding }])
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
          <legend className="text-[13px]">Kies maximaal drie favorieten voor Thuis</legend>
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
                    disabled={!gekozen && geldigeFavorieten.length >= 3}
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

function SonosHoes({ src }: { src?: string }) {
  const [kapot, zetKapot] = useState(false);
  useEffect(() => zetKapot(false), [src]);
  return <span className="thuis-hoes" aria-hidden>
    {src && !kapot ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => zetKapot(true)} />
    ) : null}
  </span>;
}

export function SonosSpeler() {
  const [status, zetStatus] = useState<Status | undefined>(spelerCache);
  const [melding, zetMelding] = useState("");
  const [busy, zetBusy] = useState(false);
  const [volume, zetVolume] = useState<number>();
  const schuif = useRef<number | undefined>(undefined);
  const actieveActies = useRef(0);
  const revisie = useRef(0);
  const wachtrij = useRef(Promise.resolve());
  const gemonteerd = useRef(false);

  useEffect(() => {
    gemonteerd.current = true;
    const controller = new AbortController();
    const laad = () => {
      if (actieveActies.current || schuif.current !== undefined) return;
      const start = revisie.current;
      void sonos(fetch("/api/sonos", { cache: "no-store", signal: controller.signal })).then(data => {
        if (!controller.signal.aborted && start === revisie.current) {
          spelerCache = data;
          zetStatus(data);
          zetMelding("");
        }
      }).catch(fout => {
        if (!controller.signal.aborted && start === revisie.current) zetMelding(uitleg(fout));
      });
    };
    laad();
    const timer = window.setInterval(laad, 12_000);
    return () => {
      gemonteerd.current = false;
      controller.abort();
      window.clearInterval(timer);
      window.clearTimeout(schuif.current);
      schuif.current = undefined;
    };
  }, []);

  function stuur(actie: Actie) {
    const versie = ++revisie.current;
    actieveActies.current++;
    zetBusy(true);
    zetMelding("");
    wachtrij.current = wachtrij.current.then(async () => {
      if (!gemonteerd.current) return;
      await voerUit(actie);
      const data = await sonos(fetch("/api/sonos", { cache: "no-store" }));
      spelerCache = data;
      if (gemonteerd.current && versie === revisie.current) zetStatus(data);
    }).catch(fout => { if (gemonteerd.current) zetMelding(uitleg(fout)); }).finally(() => {
      actieveActies.current--;
      if (!gemonteerd.current) return;
      if (versie === revisie.current && schuif.current === undefined) zetVolume(undefined);
      if (!actieveActies.current) zetBusy(false);
    });
  }

  const speler = status?.speler;
  if (!speler) return <div className="thuis-sonos">
    <small className="thuis-label">SONOS</small>
    <p className="text-[12px] text-[var(--muted)]">{melding || (status?.groepGewijzigd
      ? "De groep is gewijzigd. Kies je speakers opnieuw onder Instellingen → Thuis."
      : status?.verbonden ? "Kies je speakers onder Instellingen → Thuis."
      : status ? "Koppel Sonos onder Instellingen → Thuis." : "Sonos wordt geladen…")}</p>
  </div>;

  const trackTitel = speler.nummer?.name?.trim();
  const titel = trackTitel || speler.zender || "Geen nummerinformatie";
  const ondertitel = trackTitel
    ? ([speler.nummer?.artist?.name, speler.nummer?.album?.name].filter(Boolean).join(" · ") || speler.zender || speler.dienst || "")
    : speler.zender
      ? speler.dienst || ""
      : [speler.nummer?.artist?.name, speler.nummer?.album?.name].filter(Boolean).join(" · ");
  return <div className="thuis-sonos">
    <small className="thuis-label">SONOS / {speler.naam.toUpperCase()}</small>
    <div className="thuis-speler">
      <SonosHoes src={speler.afbeelding} />
      <span className="thuis-nummer">
        <strong>{titel}</strong>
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
    {!!speler.nummer?.durationMillis && <div className="thuis-tijden">
      <small>{tijd(speler.positie ?? 0)}</small><small>{tijd(speler.nummer.durationMillis)}</small>
    </div>}
    <div className="thuis-dim">
      <button type="button" className="thuis-volgende focus-ring" aria-label={speler.muted ? "Geluid aan" : "Dempen"}
        aria-pressed={speler.muted} disabled={busy}
        onClick={() => stuur({ actie: "mute", muted: !speler.muted })}>
        {speler.muted ? <VolumeX size={17} aria-hidden /> : <Volume2 size={17} aria-hidden />}
      </button>
      <input type="range" min={0} max={100} value={volume ?? speler.volume} aria-label="Sonos-volume" disabled={speler.fixed}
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
      <small>{volume ?? speler.volume}%</small>
    </div>
    {!!speler.favorieten?.length && (
      <div className="thuis-scenes" role="group" aria-label="Sonos-favorieten">
        {speler.favorieten.map(favoriet => (
          <button key={favoriet.id} type="button" className="thuis-scene-knop focus-ring" disabled={busy}
            onClick={() => stuur({ actie: "favoriet", favoriteId: favoriet.id })}>
            <span className="thuis-dot" style={{ background: "var(--atelier-accent)" }} aria-hidden />
            {favoriet.naam}
          </button>
        ))}
      </div>
    )}
    {melding && <p role="status" className="text-[12px] text-[var(--muted)]">{melding}</p>}
  </div>;
}
