"use client";

export type VoiceEngine = "v3" | "v2";
export const VOICE_ENGINE_SLEUTEL = "gskin-voice-engine-v1";
export const VOICE_ENGINE_GEWIJZIGD = "gskin2:voice-engine";

export function leesVoiceEngine(): VoiceEngine {
  if (typeof window === "undefined") return "v3";
  try {
    return localStorage.getItem(VOICE_ENGINE_SLEUTEL) === "v2" ? "v2" : "v3";
  } catch {
    return "v3";
  }
}

export function bewaarVoiceEngine(engine: VoiceEngine): void {
  try {
    localStorage.setItem(VOICE_ENGINE_SLEUTEL, engine);
    window.dispatchEvent(new Event(VOICE_ENGINE_GEWIJZIGD));
  } catch { /* Opslag kan uitgeschakeld zijn. */ }
}
