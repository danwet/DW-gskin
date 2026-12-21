"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Square, LoaderCircle } from "lucide-react";
import { BASIS_STEM, SAM_TESTZIN, bewaarSamStem, bestaandeSamNaam, leesSamStem, speelSam, zelfdeStem, type SamStem } from "@/lib/sam-stem";
import { SAM_KARAKTER_MAX, bewaarSamKarakter, genereerSamLeegVarianten, leesSamKarakter, leesSamLeegVarianten } from "@/lib/sam-karakter";
import { annuleerSamPrefetch, prefetchSam } from "@/lib/sam-prefetch";

import { bewaarVoiceEngine, leesVoiceEngine, type VoiceEngine } from "@/lib/voice-engine";

const PARAMETERS: { sleutel: keyof SamStem; label: string; min: number; max: number; stap: number; uitleg: string }[] = [
  { sleutel: "expressie", label: "Expressiviteit", min: 0, max: 1, stap: .05, uitleg: "Van ingetogen tot levendig." },
  { sleutel: "cfg", label: "Tekststuring", min: 0, max: 1, stap: .05, uitleg: "Hoe sterk het model de tekst volgt." },
  { sleutel: "snelheid", label: "Snelheid", min: .75, max: 1.25, stap: .05, uitleg: "De afspeelsnelheid van de stem." },
  { sleutel: "temperatuur", label: "Variatie", min: .1, max: 1, stap: .05, uitleg: "Hoeveel vrijheid de stem heeft in de uitspraak." },
  { sleutel: "herhalingsstraf", label: "Herhalingsstraf", min: 1, max: 2, stap: .05, uitleg: "Hogere waarden ontmoedigen herhaalde klanken en woorden." },
  { sleutel: "minP", label: "Minimumkans", min: 0, max: .25, stap: .01, uitleg: "Filtert onwaarschijnlijke klankkeuzes." },
  { sleutel: "topP", label: "Top-p", min: .1, max: 1, stap: .05, uitleg: "Beperkt hoeveel mogelijke klanken de stem kan kiezen." },
  { sleutel: "pauze", label: "Zinspauze", min: 0, max: 2, stap: .05, uitleg: "Extra stilte tussen zinnen in seconden." },
];

const knop = "glass-chip focus-ring rounded-full px-4 py-2 text-[13px] font-medium";
const waarde = (getal: number) => getal.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function SamInstellingen() {
  const [opslag, zetOpslag] = useState(leesSamStem);
  const [concept, zetConcept] = useState(opslag.actief);
  const [seedTekst, zetSeedTekst] = useState(() => String(opslag.actief.seed));
  const [tekst, zetTekst] = useState(SAM_TESTZIN);
  const [naam, zetNaam] = useState("");
  const [herstelNaam, zetHerstelNaam] = useState<string>();
  const [speelBron, zetSpeelBron] = useState<string | null>(null);
  const [status, zetStatus] = useState<"rust" | "wacht" | "spreekt">("rust");
  const [engine, zetEngine] = useState(leesVoiceEngine);
  const [modellen, zetModellen] = useState<Record<VoiceEngine, boolean> | null>(null);
  const beschikbaar = modellen?.[engine] ?? null;
  const [melding, zetMelding] = useState("");
  const [karakter, zetKarakter] = useState(leesSamKarakter);
  const [opgeslagenKarakter, zetOpgeslagenKarakter] = useState(leesSamKarakter);
  const [karakterMelding, zetKarakterMelding] = useState("");
  const [karakterVariaties, zetKarakterVariaties] = useState<string[]>(() => leesSamLeegVarianten());
  const [karakterVariatiesBezig, zetKarakterVariatiesBezig] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const karakterStop = useRef<AbortController | null>(null);
  const proefVersie = useRef(0);
  const proefAfgespeeld = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/native/sam/status", {cache: "no-store", signal: controller.signal}).then(r => r.ok ? r.json() : null)
      .then(data => { if (!controller.signal.aborted) zetModellen({v3:data?.beschikbaar === true,v2:data?.v2Beschikbaar === true}); })
      .catch(() => { if (!controller.signal.aborted) zetModellen({v3:false,v2:false}); });
    return () => { controller.abort(); stopRef.current?.(); karakterStop.current?.abort(); };
  }, []);
  useEffect(() => {
    zetSeedTekst(String(concept.seed));
  }, [concept.seed]);
  const kiesEngine = (volgende: VoiceEngine) => {
    if (engine === volgende || !modellen?.[volgende]) return;
    stopRef.current?.(); stopRef.current = null;
    zetSpeelBron(null); zetStatus("rust");
    annuleerSamPrefetch();
    bewaarVoiceEngine(volgende); zetEngine(volgende);
    zetMelding("Chatterbox " + volgende.toUpperCase() + " actief.");
  };
  const wijzig = (sleutel: keyof SamStem, getal: number) => {
    proefVersie.current += 1;
    zetConcept(v => ({ ...v, [sleutel]: getal })); zetMelding("");
  };
  const wijzigSeed = (ruw: string) => {
    const cijfers = ruw.replace(/\D/g, "").slice(0, 6);
    if (!cijfers) { zetSeedTekst(""); return; }
    const genormaliseerd = cijfers.replace(/^0+(?=\d)/, "");
    zetSeedTekst(genormaliseerd);
    wijzig("seed", Number(genormaliseerd));
  };
  const test = (bron: string, stem: SamStem) => {
    if (stopRef.current) {
      stopRef.current(); stopRef.current = null; zetStatus("rust"); zetMelding("");
      if (speelBron === bron) { zetSpeelBron(null); return; }
    }
    const versie = proefVersie.current;
    const ververs = bron === "concept" && proefAfgespeeld.current !== versie;
    zetSpeelBron(bron); zetStatus("wacht"); zetMelding("Sam bereidt het voorbeeld voor…");
    stopRef.current = speelSam(tekst, stem, (gebeurtenis, uitleg) => {
      if (gebeurtenis === "spreekt") { if (bron === "concept") proefAfgespeeld.current = versie; zetStatus("spreekt"); zetMelding("Sam spreekt."); return; }
      stopRef.current = null; zetSpeelBron(null); zetStatus("rust");
      zetMelding(gebeurtenis === "fout" ? uitleg ?? "Afspelen mislukt." : "");
    }, true, ververs);
  };
  const bestaande = bestaandeSamNaam(naam, opslag.varianten);
  const herstel = !!bestaande && herstelNaam === bestaande.naam && zelfdeStem(concept, bestaande.stem);
  const kanOpslaan = !!naam.trim() && (!bestaande || herstel);
  const opslaan = () => {
    if (!kanOpslaan) return;
    try { zetOpslag(bewaarSamStem(concept, naam, herstelNaam)); zetNaam(""); zetHerstelNaam(undefined); zetMelding("Stem opgeslagen."); }
    catch (error) { zetMelding(error instanceof Error ? error.message : "Opslaan mislukt."); }
  };
  const karakterGewijzigd = karakter.trim() !== opgeslagenKarakter;
  const kanKarakterOpslaan = karakterGewijzigd || !karakterVariaties.length;
  const karakterOpslaan = () => {
    if (!kanKarakterOpslaan) return;
    const bewaard = bewaarSamKarakter(karakter);
    zetKarakter(bewaard);
    zetOpgeslagenKarakter(bewaard);
    zetKarakterMelding("Karakter opgeslagen.");
    karakterStop.current?.abort();
    const controller = new AbortController();
    karakterStop.current = controller;
    const bestaand = leesSamLeegVarianten(bewaard);
    if (bestaand.length) {
      zetKarakterVariaties(bestaand);
      for (const variant of bestaand) prefetchSam(variant, "lege-briefing", false);
      zetKarakterVariatiesBezig(false);
      return;
    }
    zetKarakterVariaties([]);
    zetKarakterVariatiesBezig(true);
    void genereerSamLeegVarianten("ollama", bewaard, fetch, controller.signal)
      .then(varianten => {
        if (controller.signal.aborted) return;
        if (varianten.length) {
          zetKarakterVariaties(varianten);
          for (const variant of varianten) prefetchSam(variant, "lege-briefing", false);
          zetKarakterMelding("Karakter opgeslagen. Lege-briefingzinnen zijn bijgewerkt.");
        } else {
          zetKarakterMelding("Karakter opgeslagen. De lokale AI kon nu geen lege-briefingzinnen bedenken.");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) zetKarakterMelding("Karakter opgeslagen. De lokale AI kon nu geen lege-briefingzinnen bedenken.");
      })
      .finally(() => {
        if (!controller.signal.aborted) zetKarakterVariatiesBezig(false);
      });
  };
  const speelknop = (bron: string, stem: SamStem, label: string) => {
    const speelt = speelBron === bron && status !== "rust";
    return <button type="button" className="glass-chip focus-ring grid size-9 shrink-0 place-items-center rounded-full text-[var(--atelier-accent,var(--blue))] disabled:opacity-40"
      aria-label={speelt ? `Stop ${label}` : `Speel ${label} af`} title={speelt ? "Stop" : "Afspelen"}
      disabled={!speelt && (!beschikbaar || !tekst.trim())} onClick={() => test(bron, stem)}>
      {speelt ? status === "wacht" ? <LoaderCircle size={16} className="animate-spin"/> : <Square size={13} fill="currentColor"/> : <Play size={16} fill="currentColor"/>}
    </button>;
  };
  return <div className="space-y-5 text-[var(--ink)]">
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-4">
      <div className="flex items-center justify-between gap-3"><h3 className="text-[18px] font-semibold">Sam</h3>{speelknop("actief", opslag.actief, "huidige stem van Sam")}</div>
      <p className="mt-1 text-[13px] text-[var(--muted)]">Chatterbox Multilingual {engine.toUpperCase()} · Nederlands · {beschikbaar === null ? "Controleren…" : beschikbaar ? "Lokaal beschikbaar" : "Model niet beschikbaar"}</p>
      <div className="mt-3 flex gap-2" role="group" aria-label="Spraakengine">
        {(["v2", "v3"] as const).map(model => <button key={model} type="button" className={knop}
          aria-pressed={engine === model} disabled={!modellen?.[model]} onClick={() => kiesEngine(model)}
          style={{ background: engine === model ? "var(--atelier-accent,var(--blue))" : undefined, color: engine === model ? "#fff" : undefined }}>
          Chatterbox {model.toUpperCase()}
        </button>)}
      </div>
      <p className="mt-2 text-[13px] font-medium">{`Huidige stem · ${opslag.varianten[0]?.naam ?? "Originele stem"}`}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-[var(--muted)] sm:grid-cols-3">
        {PARAMETERS.map(p => <div key={p.sleutel} className="flex justify-between gap-2"><dt>{p.label}</dt><dd className="tabular-nums">{waarde(opslag.actief[p.sleutel])}{p.sleutel === "snelheid" ? "×" : p.sleutel === "pauze" ? " s" : ""}</dd></div>)}
        <div className="flex justify-between gap-2"><dt>Stemvariatie</dt><dd className="tabular-nums">{opslag.actief.seed}</dd></div>
      </dl>
    </div>
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <label className="block text-[15px] font-medium" htmlFor="sam-karakter">Karakter</label>
      <span className="text-[12px] text-[var(--muted)]">Bepaalt de toon en woordkeuze van de assistent in elke briefing en gesproken reactie.</span>
      <textarea id="sam-karakter" value={karakter} maxLength={SAM_KARAKTER_MAX} rows={10}
        placeholder="Bijvoorbeeld: warm, direct en rustig, met een vleugje droge humor."
        onChange={e => { zetKarakter(e.target.value); zetKarakterMelding(""); }}
        className="sam-bewerkbaar mt-2 min-h-[240px] w-full resize-y rounded-lg border border-[var(--line)] bg-transparent p-3 text-[14px]" />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={!kanKarakterOpslaan} className={`${knop} shrink-0 bg-[var(--atelier-accent,var(--blue))] text-white disabled:opacity-40`} onClick={karakterOpslaan}>Karakter opslaan</button>
        {karakterVariatiesBezig && <span role="status" className="text-[13px] text-[var(--muted)]">Lege-briefingzinnen worden bedacht…</span>}
      </div>
      {karakterMelding && <p role="status" className="mt-2 text-[13px] text-[var(--muted)]">{karakterMelding}</p>}
      {!karakterGewijzigd && karakterVariaties.length > 0 && <div className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-3">
        <p className="text-[12px] font-medium text-[var(--muted)]">Als er niets klaarstaat, zegt Sam bijvoorbeeld:</p>
        <ul className="mt-1.5 space-y-1 text-[13px] text-[var(--ink)]">
          {karakterVariaties.map(variant => <li key={variant}>“{variant}”</li>)}
        </ul>
      </div>}
    </div>
    <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--card)]">
      {PARAMETERS.map(p => <label key={p.sleutel} className="block px-4 py-3.5">
        <span className="flex justify-between gap-3 text-[15px] font-medium"><span>{p.label}</span><span className="tabular-nums text-[var(--muted)]">{waarde(concept[p.sleutel])}{p.sleutel === "pauze" ? " s" : p.sleutel === "snelheid" ? "×" : ""}</span></span>
        <input type="range" min={p.min} max={p.max} step={p.stap} value={concept[p.sleutel]} onChange={e => wijzig(p.sleutel, Number(e.target.value))} className="mt-2 w-full accent-[var(--atelier-accent,var(--blue))]" />
        <span className="block text-[12px] text-[var(--muted)]">{p.uitleg}</span>
      </label>)}
      <label className="flex items-center justify-between gap-3 px-4 py-3.5"><span><span className="block text-[15px] font-medium">Stemvariatie (seed)</span><span className="text-[12px] text-[var(--muted)]">Typ een getal van 0 tot 999999 voor herhaalbare variaties.</span></span>
        <input type="text" inputMode="numeric" pattern="[0-9]*" aria-label="Seed" placeholder="Seed" value={seedTekst} maxLength={6}
          onChange={e => wijzigSeed(e.target.value)}
          onBlur={() => { if (!seedTekst) zetSeedTekst(String(concept.seed)); }}
          className="sam-bewerkbaar w-28 rounded-lg border border-[var(--line)] bg-transparent px-2.5 py-1.5 text-right tabular-nums outline-none focus:border-[var(--atelier-accent,var(--blue))]" />
      </label>
    </div>
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <div className="flex items-center justify-between gap-3">
        <div><label className="block text-[15px] font-medium" htmlFor="sam-testtekst">Testvoorbeeld</label>
          <span className="text-[12px] text-[var(--muted)]">{zelfdeStem(concept, opslag.actief) ? "Huidige instellingen" : "Niet-opgeslagen instellingen"}</span></div>
        {speelknop("concept", concept, "proefinstellingen")}
      </div>
      <textarea id="sam-testtekst" value={tekst} onChange={e => zetTekst(e.target.value)} maxLength={1000} rows={4} className="sam-bewerkbaar mt-2 w-full resize-y rounded-lg border border-[var(--line)] bg-transparent p-3 text-[14px]" />
      <div className="mt-3 flex items-center gap-2">
        <input type="text" aria-label="Naam van de stem" placeholder="Geef de stem een naam" value={naam} maxLength={60}
          onChange={e => { zetNaam(e.target.value); zetMelding(""); }} className="sam-bewerkbaar min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-transparent px-3 py-2 text-[14px]" />
        <button type="button" disabled={!kanOpslaan} className={`${knop} shrink-0 bg-[var(--atelier-accent,var(--blue))] text-white disabled:opacity-40`} onClick={opslaan}>Opslaan</button>
      </div>
      {bestaande && !herstel && <p className="mt-2 text-[12px] text-[var(--muted)]">Deze naam is al in gebruik.</p>}
      {melding && <p role="status" className="mt-2 text-[13px] text-[var(--muted)]">{melding}</p>}
    </div>
    <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--card)]">
      <div className="px-4 py-3 text-[15px] font-semibold">Laatste tien opgeslagen varianten</div>
      {!opslag.varianten.length && <p className="px-4 py-3 text-[13px] text-[var(--muted)]">Je opgeslagen varianten verschijnen hier.</p>}
      {opslag.varianten.map((v, index) => <div key={v.naam} className="flex items-center gap-2 px-4 py-3">
        <button type="button" className="focus-ring min-w-0 flex-1 text-left" onClick={() => { zetConcept({...v.stem}); zetSeedTekst(String(v.stem.seed)); zetNaam(v.naam); zetHerstelNaam(v.naam); zetMelding("Variant geladen. Kies Opslaan om hem actief te maken."); }}>
          {index === 0 && <span className="mb-1 block text-[12px] font-medium text-[var(--atelier-accent,var(--blue))]">Huidige stem</span>}
          <span className="flex flex-wrap justify-between gap-1 text-[14px] font-medium"><span>{v.naam}</span><span className="text-[var(--muted)]">{new Date(v.opgeslagen).toLocaleString("nl-NL", { dateStyle: "short", timeStyle: "short" })}</span></span>
          <span className="mt-1 block text-[12px] text-[var(--muted)]">Expressie {waarde(v.stem.expressie)} · Tekststuring {waarde(v.stem.cfg)} · Snelheid {waarde(v.stem.snelheid)}× · Variatie {waarde(v.stem.temperatuur)} · Pauze {waarde(v.stem.pauze)} s · Seed {v.stem.seed} · Herhaling {waarde(v.stem.herhalingsstraf)} · Min-p {waarde(v.stem.minP)} · Top-p {waarde(v.stem.topP)}</span>
        </button>
        {speelknop(`variant:${v.naam}`, v.stem, v.naam)}
      </div>)}
      <button type="button" className="focus-ring w-full px-4 py-3 text-left text-[14px] font-medium" onClick={() => { zetConcept({...BASIS_STEM}); zetSeedTekst(String(BASIS_STEM.seed)); zetNaam(""); zetHerstelNaam(undefined); zetMelding("Originele stem geladen. Geef hem een naam en kies Opslaan om hem actief te maken."); }}>Herstel originele stem</button>
    </div>
  </div>;
}
