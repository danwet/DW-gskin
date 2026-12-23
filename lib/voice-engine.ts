"use client";

import { useEffect, useState } from "react";

export type VoiceEngine = "v3" | "v2";
export const VOICE_ENGINE_SLEUTEL = "gskin-voice-engine-v1";
export const VOICE_ENGINE_GEWIJZIGD = "gskin2:voice-engine";

// De gekozen engine moet ook zonder localStorage werken. Zo kan een mislukte
// opslag (bijv. door een volle opslag) de schakelaar niet stil terugzetten
// naar de engine die de spraakaanvraag daarna echt gebruikt.
let sessiekeur: VoiceEngine | null = null;

export function leesVoiceEngine(): VoiceEngine {
  if (sessiekeur) return sessiekeur;
  if (typeof window === "undefined") return "v3";
  try {
    const inSessie = sessionStorage.getItem(VOICE_ENGINE_SLEUTEL);
    if (inSessie === "v2" || inSessie === "v3") return inSessie;
  } catch { /* Opslag kan uitgeschakeld zijn. */ }
  try {
    return localStorage.getItem(VOICE_ENGINE_SLEUTEL) === "v2" ? "v2" : "v3";
  } catch {
    return "v3";
  }
}

export function bewaarVoiceEngine(engine: VoiceEngine): void {
  sessiekeur = engine;
  try {
    localStorage.setItem(VOICE_ENGINE_SLEUTEL, engine);
  } catch { /* Opslag kan uitgeschakeld zijn. */ }
  try { sessionStorage.setItem(VOICE_ENGINE_SLEUTEL, engine); } catch { /* Idem. */ }
  window.dispatchEvent(new Event(VOICE_ENGINE_GEWIJZIGD));
}

/** Laat een component reageren op een stemwissel, zodat de prefetch opnieuw
 *  voor de nieuw gekozen engine wordt opgebouwd (zonder de tekst opnieuw te
 *  laten beoordelen). */
export function useVoiceEngine(): VoiceEngine {
  const [engine, zetEngine] = useState<VoiceEngine>(leesVoiceEngine);
  useEffect(() => {
    const bijwerken = () => zetEngine(leesVoiceEngine());
    window.addEventListener(VOICE_ENGINE_GEWIJZIGD, bijwerken);
    return () => window.removeEventListener(VOICE_ENGINE_GEWIJZIGD, bijwerken);
  }, []);
  return engine;
}
