"use client";

import { isSamSpraakBezig, leesSamStem } from "./sam-stem";
import { leesVoiceEngine, VOICE_ENGINE_GEWIJZIGD } from "./voice-engine";

type PrefetchTaak = {
  id: string;
  bron: string;
  tekst: string;
  sleutel: string;
  stem: ReturnType<typeof leesSamStem>["actief"];
  engine: string;
  controller: AbortController;
};

const wachtrij: PrefetchTaak[] = [];
const huidigeTekst = new Map<string, string>();
let actief: PrefetchTaak | null = null;
let hervatTimer: number | undefined;

function isMac(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop");
}

function stopTaak(taak: PrefetchTaak): void {
  taak.controller.abort();
  void fetch("/native/sam/stop", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: taak.id }), keepalive: true,
  }).catch(() => undefined);
}

function verwerk(): void {
  if (actief || !wachtrij.length) return;
  if (isSamSpraakBezig()) {
    if (hervatTimer === undefined) hervatTimer = window.setTimeout(() => { hervatTimer = undefined; verwerk(); }, 250);
    return;
  }
  const taak = wachtrij.shift()!;
  if (taak.controller.signal.aborted || taak.engine !== leesVoiceEngine()) { verwerk(); return; }
  actief = taak;
  void (async () => {
    let opnieuw = false;
    try {
      const antwoord = await fetch("/native/sam/spraak", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: taak.id, tekst: taak.tekst, stem: taak.stem, engine: taak.engine, prioriteit: "prefetch" }),
        signal: taak.controller.signal,
      });
      if (antwoord.status === 409) opnieuw = true;
      else if (antwoord.ok) await antwoord.arrayBuffer();
    } catch { /* Een annulering of tijdelijke blokkade stopt alleen deze taak. */ }
    if (actief === taak) actief = null;
    if (opnieuw && !taak.controller.signal.aborted) {
      window.setTimeout(() => {
        wachtrij.unshift(taak);
        verwerk();
      }, 500);
      return;
    }
    verwerk();
  })();
}

function annuleerVoorBron(bron: string, behalve?: string): void {
  for (let i = wachtrij.length - 1; i >= 0; i -= 1) {
    if (wachtrij[i].bron === bron && wachtrij[i].sleutel !== behalve) wachtrij.splice(i, 1);
  }
  if (actief?.bron === bron && actief.sleutel !== behalve) stopTaak(actief);
}

export function annuleerSamPrefetch(bron?: string): void {
  if (!bron) {
    while (wachtrij.length) wachtrij.pop();
    if (actief) stopTaak(actief);
    huidigeTekst.clear();
    return;
  }
  annuleerVoorBron(bron);
  huidigeTekst.delete(bron);
}

export function prefetchSam(tekst: string, bron = "algemeen", vervang = true): void {
  if (!isMac() || !tekst.trim()) return;
  const stem = leesSamStem().actief;
  const engine = leesVoiceEngine();
  const sleutel = JSON.stringify([engine, tekst, stem]);
  if (vervang) {
    if (huidigeTekst.get(bron) !== sleutel) annuleerVoorBron(bron, sleutel);
    huidigeTekst.set(bron, sleutel);
  }
  if (actief?.sleutel === sleutel || wachtrij.some(taak => taak.sleutel === sleutel)) return;
  const taak = { id: crypto.randomUUID(), bron, tekst, sleutel, stem, engine, controller: new AbortController() };
  if (bron === "briefing") wachtrij.unshift(taak);
  else wachtrij.push(taak);
  verwerk();
}


// Laad het gekozen spraakmodel alvast in het geheugen, zonder fictieve audio te maken.
export function warmSamEngine(): () => void {
  if (!isMac()) return () => {};
  let controller: AbortController | undefined;
  const warm = () => {
    controller?.abort();
    controller = new AbortController();
    void fetch("/native/sam/warmup", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: leesVoiceEngine(), stem: leesSamStem().actief }), signal: controller.signal }).catch(() => undefined);
  };
  warm();
  window.addEventListener(VOICE_ENGINE_GEWIJZIGD, warm);
  return () => { controller?.abort(); window.removeEventListener(VOICE_ENGINE_GEWIJZIGD, warm); };
}
