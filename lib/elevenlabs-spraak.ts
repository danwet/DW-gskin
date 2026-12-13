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
    if (!antwoord.body) throw new Error("Gskin heeft geen audiostream ontvangen.");

    const lezer = antwoord.body.getReader();
    let decoder: InstanceType<typeof import("mpg123-decoder").MPEGDecoder> | undefined;
    let decoderGereed = false;
    let volgend = 0;
    let gestart = false;
    let uitgelezen = false;
    const eventueelKlaar = () => {
      if (uitgelezen && !bronnen.size && !signal.aborted) meld("klaar");
    };
    try {
      const { MPEGDecoder } = await import("mpg123-decoder");
      decoder = new MPEGDecoder({ enableGapless: false });
      await decoder.ready;
      decoderGereed = true;
      while (!signal.aborted) {
        const { done, value } = await lezer.read();
        if (done || signal.aborted) break;
        const { samplesDecoded, channelData, sampleRate } = decoder.decode(value);
        if (!samplesDecoded) continue;
        const buffer = audio.createBuffer(channelData.length, samplesDecoded, sampleRate);
        channelData.forEach((kanaal, i) => buffer.getChannelData(i).set(kanaal));
        const bron = audio.createBufferSource();
        bron.buffer = buffer;
        bron.connect(audio.destination);
        const start = volgend > audio.currentTime ? volgend : audio.currentTime + 0.1;
        bron.onended = () => {
          bron.disconnect();
          bronnen.delete(bron);
          eventueelKlaar();
        };
        bron.start(start);
        bronnen.add(bron);
        volgend = start + buffer.duration;
        if (!gestart) {
          gestart = true;
          meld("spreekt");
        }
      }
      if (!signal.aborted && !gestart) throw new Error("ElevenLabs gaf geen afspeelbare audio terug.");
      uitgelezen = true;
      eventueelKlaar();
    } finally {
      if (!uitgelezen) await lezer.cancel().catch(() => {});
      lezer.releaseLock();
      if (decoderGereed) decoder?.free();
    }
  }

  void speel().catch(error => {
    if (signal.aborted) return;
    stop();
    meld("fout", error instanceof Error ? error.message : "Het afspelen is mislukt.");
  });
  return stop;
}
