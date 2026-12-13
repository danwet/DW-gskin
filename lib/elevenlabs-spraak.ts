"use client";

import { openAudioContext } from "./geluid";

export type ElevenLabsStatus = "spreekt" | "klaar" | "fout" | "niet_ingeschakeld";

export function speelElevenLabs(
  text: string,
  voiceId: string | undefined,
  meld: (status: ElevenLabsStatus, uitleg?: string) => void,
): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  const bronnen = new Set<AudioBufferSourceNode>();
  const stop = () => {
    controller.abort();
    for (const bron of bronnen) {
      bron.onended = null;
      bron.stop();
      bron.disconnect();
    }
    bronnen.clear();
  };

  async function speel() {
    const audio = openAudioContext();
    if (!audio) throw new Error("Audio is niet beschikbaar.");
    if (audio.state !== "running") await audio.resume();
    signal.throwIfAborted();

    const antwoord = await fetch("/api/spraak/elevenlabs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-gskin-actie": "elevenlabs-spraak" },
      body: JSON.stringify({ text, voiceId }),
      signal,
    });
    if (!antwoord.ok) {
      const fout = await antwoord.json().catch(() => null);
      signal.throwIfAborted();
      if (fout?.code === "niet_ingeschakeld" || antwoord.status === 404) {
        meld("niet_ingeschakeld", fout?.error ?? "ElevenLabs is niet beschikbaar op deze Gskin-server.");
        return;
      }
      throw new Error(fout?.error ?? "De Gskin-server kon de spraak niet ophalen.");
    }

    // De browser decodeert zelf (WAV, MP3, Opus) zonder extra MP3-compressie of
    // filters: dat is de keten die de blikkerige klank vermijdt.
    const blob = await antwoord.blob();
    signal.throwIfAborted();
    const buffer = await audio.decodeAudioData(await blob.arrayBuffer());
    signal.throwIfAborted();
    if (buffer.duration <= 0) throw new Error("ElevenLabs gaf geen afspeelbare audio terug.");

    const bron = audio.createBufferSource();
    bron.buffer = buffer;
    bron.connect(audio.destination);
    bron.onended = () => {
      bron.disconnect();
      bronnen.delete(bron);
      if (!signal.aborted) meld("klaar");
    };
    bron.start();
    bronnen.add(bron);
    meld("spreekt");
  }

  void speel().catch(error => {
    if (signal.aborted) return;
    stop();
    meld("fout", error instanceof Error ? error.message : "Het afspelen is mislukt.");
  });
  return stop;
}
