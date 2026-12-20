"use client";

import { openAudioContext } from "./geluid";
import { leesVoiceEngine } from "./voice-engine";

export type SamStem = { expressie: number; cfg: number; temperatuur: number; pauze: number; seed: number; snelheid: number; herhalingsstraf: number; minP: number; topP: number };
export const BASIS_STEM: SamStem = { expressie: .4, cfg: .3, temperatuur: .45, pauze: .45, seed: 54, snelheid: 1, herhalingsstraf: 1.2, minP: .05, topP: 1 };
export const SAM_TESTZIN = "Goedemorgen Daniel. Ik heb goed nieuws voor je. Gisteren heb je alles geregeld, dus vandaag kun je rustig aan doen. Geniet van je vrije dag.";
const SLEUTEL = "gskin-sam-stem-v1";
export type StemVariant = { naam: string; stem: SamStem; opgeslagen: string };
export type StemOpslag = { actief: SamStem; varianten: StemVariant[] };

function geldigeStem(stem: unknown): stem is SamStem {
  if (!stem || typeof stem !== "object") return false;
  const s = stem as SamStem;
  return Number.isFinite(s.expressie) && s.expressie >= 0 && s.expressie <= 1 &&
    Number.isFinite(s.cfg) && s.cfg >= 0 && s.cfg <= 1 &&
    Number.isFinite(s.temperatuur) && s.temperatuur >= .1 && s.temperatuur <= 1 &&
    Number.isFinite(s.pauze) && s.pauze >= 0 && s.pauze <= 2 &&
    Number.isInteger(s.seed) && s.seed >= 0 && s.seed <= 999999 &&
    Number.isFinite(s.snelheid) && s.snelheid >= .75 && s.snelheid <= 1.25 &&
    Number.isFinite(s.herhalingsstraf) && s.herhalingsstraf >= 1 && s.herhalingsstraf <= 2 &&
    Number.isFinite(s.minP) && s.minP >= 0 && s.minP <= .25 &&
    Number.isFinite(s.topP) && s.topP >= .1 && s.topP <= 1;
}

function migreerStem(stem: unknown): SamStem | null {
  if (!stem || typeof stem !== "object") return null;
  const kandidaat = { ...BASIS_STEM, ...stem };
  return geldigeStem(kandidaat) ? kandidaat : null;
}

const naamSleutel = (naam: string) => naam.trim().toLocaleLowerCase("nl-NL");

export function leesSamStem(): StemOpslag {
  try {
    const data = JSON.parse(localStorage.getItem(SLEUTEL) ?? "null") as StemOpslag | null;
    const actief = migreerStem(data?.actief);
    if (actief && Array.isArray(data?.varianten)) {
      const namen = new Set<string>();
      const varianten = data.varianten.flatMap((v, index) => {
        const stem = migreerStem(v?.stem);
        if (!stem || typeof v.opgeslagen !== "string") return [];
        let naam = typeof v.naam === "string" && v.naam.trim() ? v.naam.trim() : `Variant ${index + 1}`;
        if (namen.has(naamSleutel(naam))) naam = `${naam} (${index + 1})`;
        namen.add(naamSleutel(naam));
        return [{ naam, stem, opgeslagen: v.opgeslagen }];
      }).slice(0, 10);
      return { actief, varianten };
    }
  } catch { /* Basis 20 blijft beschikbaar. */ }
  return { actief: { ...BASIS_STEM }, varianten: [] };
}

export function zelfdeStem(a: SamStem, b: SamStem) {
  return (Object.keys(BASIS_STEM) as (keyof SamStem)[]).every(k => a[k] === b[k]);
}

export function bestaandeSamNaam(naam: string, varianten: StemVariant[]) {
  return varianten.find(v => naamSleutel(v.naam) === naamSleutel(naam));
}

export function bewaarSamStem(stem: SamStem, naam: string, herstelNaam?: string): StemOpslag {
  if (!geldigeStem(stem)) throw new Error("Ongeldige steminstellingen.");
  naam = naam.trim();
  if (!naam) throw new Error("Geef de stem een naam.");
  const vorige = leesSamStem();
  const bestaand = bestaandeSamNaam(naam, vorige.varianten);
  const herstel = bestaand && herstelNaam === bestaand.naam && zelfdeStem(stem, bestaand.stem);
  if (bestaand && !herstel) throw new Error("Deze naam bestaat al.");
  const data = { actief: { ...stem }, varianten: [{ naam, stem: { ...stem }, opgeslagen: new Date().toISOString() },
    ...vorige.varianten.filter(v => !herstel || v.naam !== bestaand.naam)].slice(0, 10) };
  localStorage.setItem(SLEUTEL, JSON.stringify(data));
  return data;
}

// Bewaar gedecodeerde spraak in het geheugen, ook wanneer de instellingenpagina
// sluit. De Mac bewaart daarnaast de WAV-bestanden permanent in de Sam-map.
const gesproken = new Map<string, AudioBuffer>();
function spraakSleutel(tekst: string, stem: SamStem) {
  return JSON.stringify([leesVoiceEngine(), tekst, ...Object.keys(BASIS_STEM).map(k => stem[k as keyof SamStem])]);
}

export type SamStatus = "spreekt" | "klaar" | "fout";
let actieveSpraak = 0;

export function isSamSpraakBezig(): boolean {
  return actieveSpraak > 0;
}

export function speelSam(tekst: string, stem: SamStem, meld: (status: SamStatus, uitleg?: string) => void, _isVoorbeeld = false, verversVoorbeeld = false): () => void {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  let bron: AudioBufferSourceNode | null = null;
  let afgesloten = false;
  actieveSpraak += 1;
  const sluit = () => {
    if (afgesloten) return;
    afgesloten = true;
    actieveSpraak = Math.max(0, actieveSpraak - 1);
  };
  const stop = () => {
    sluit();
    controller.abort();
    void fetch("/native/sam/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }), keepalive: true }).catch(() => {});
    if (bron) { bron.onended = null; try { bron.stop(); } catch {} bron.disconnect(); bron = null; }
  };
  async function speel() {
    const audio = openAudioContext();
    if (!audio) throw new Error("Audio is niet beschikbaar.");
    if (audio.state !== "running") await audio.resume();
    controller.signal.throwIfAborted();
    const sleutel = spraakSleutel(tekst, stem);
    let buffer = !verversVoorbeeld ? gesproken.get(sleutel) : undefined;
    if (!buffer) {
      const antwoord = await fetch("/native/sam/spraak", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, tekst, stem, engine: leesVoiceEngine(), prioriteit: "live" }), signal: controller.signal });
      if (!antwoord.ok) throw new Error((await antwoord.json().catch(() => null))?.error ?? "Sam kon geen spraak genereren.");
      buffer = await audio.decodeAudioData(await antwoord.arrayBuffer());
      controller.signal.throwIfAborted();
      gesproken.set(sleutel, buffer);
      if (gesproken.size > 24) gesproken.delete(gesproken.keys().next().value!);
    } else {
      gesproken.delete(sleutel);
      gesproken.set(sleutel, buffer);
    }
    controller.signal.throwIfAborted();
    bron = audio.createBufferSource();
    bron.buffer = buffer;
    bron.playbackRate.value = stem.snelheid;
    bron.connect(audio.destination);
    bron.onended = () => { bron?.disconnect(); bron = null; if (!controller.signal.aborted) { sluit(); meld("klaar"); } };
    bron.start();
    meld("spreekt");
  }
  void speel().catch(error => { if (!controller.signal.aborted) { stop(); meld("fout", error instanceof Error ? error.message : "Sam kon geen spraak genereren."); } });
  return stop;
}
