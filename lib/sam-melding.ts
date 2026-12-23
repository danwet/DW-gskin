"use client";

import { speelNotificatieGeluid } from "./geluid";
import { isSamSpraakBezig, leesSamStem, speelSam } from "./sam-stem";
import { formuleerSamReactie, onthoudSamReactie, samMailFeiten, type SamContext } from "./sam-reactie";
import type { MailAssessment } from "./agent/types";

const wachtrij: SamContext[] = [];
const gemeldeMail = new Set<string>();
let actief: { context: SamContext; controller: AbortController; stop?: () => void } | null = null;
let timer: number | undefined;
function isMac() { return typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop"); }
function verwerk() {
  if (actief || !wachtrij.length) return;
  if (isSamSpraakBezig()) {
    if (timer === undefined) timer = window.setTimeout(() => { timer = undefined; verwerk(); }, 250);
    return;
  }
  const taak = { context: wachtrij.shift()!, controller: new AbortController(), stop: undefined as (() => void) | undefined };
  actief = taak;
  const klaar = () => { if (actief === taak) { actief = null; verwerk(); } };
  void formuleerSamReactie(taak.context, taak.controller.signal).then(tekst => {
    if (actief !== taak || taak.controller.signal.aborted) return;
    if (!tekst) { if (tekst === null && taak.context.gebeurtenis === "nieuwe mail") speelNotificatieGeluid(); klaar(); return; }
    const start = () => {
      if (actief !== taak || taak.controller.signal.aborted) return;
      if (isSamSpraakBezig()) { window.setTimeout(start, 250); return; }
      taak.stop = speelSam(tekst, leesSamStem().actief, status => {
        if (status === "spreekt") onthoudSamReactie(tekst, taak.context);
        else klaar();
      });
    };
    start();
  }).catch(klaar);
}
export function speelNieuweMailMelding(items: MailAssessment[]): void {
  if (!isMac()) { speelNotificatieGeluid(); return; }
  const nieuw = items.filter(item => !gemeldeMail.has(item.sourceMessageId || item.conversationId));
  if (!nieuw.length) return;
  for (const item of nieuw) gemeldeMail.add(item.sourceMessageId || item.conversationId);
  wachtrij.push({ gebeurtenis: "nieuwe mail", feiten: samMailFeiten(nieuw) });
  verwerk();
}
export function speelAllesAfgehandeldMelding(ongelezen: MailAssessment[] = []): void {
  if (!isMac()) return;
  wachtrij.push({ gebeurtenis: "laatste briefje afgehandeld", feiten: { briefjes: 0, ongelezen: samMailFeiten(ongelezen) } });
  verwerk();
}
export function annuleerAllesAfgehandeldMelding(): void {
  for (let i = wachtrij.length - 1; i >= 0; i--) if (wachtrij[i].gebeurtenis === "laatste briefje afgehandeld") wachtrij.splice(i, 1);
  if (actief?.context.gebeurtenis === "laatste briefje afgehandeld") {
    actief.controller.abort(); actief.stop?.(); actief = null; verwerk();
  }
}
