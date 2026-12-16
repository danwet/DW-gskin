"use client";

import { useEffect, useState } from "react";

/** Actuele YouTube-video en positie, gedeeld tussen speler en Sonos-tijdlijn. */
export type YoutubeLive = {
  id: string;
  titel: string;
  kanaal: string;
  positie: number;
  duur?: number;
};

let live: YoutubeLive | null = null;
const luisteraars = new Set<(waarde: YoutubeLive | null) => void>();

function meld() {
  for (const luisteraar of luisteraars) luisteraar(live);
}

export function zetYoutubeLive(update: { id: string; positie: number; titel?: string; kanaal?: string; duur?: number }) {
  if (!update.id || !Number.isFinite(update.positie)) return;
  const vorig = live?.id === update.id ? live : null;
  const volgende: YoutubeLive = {
    id: update.id,
    titel: update.titel || vorig?.titel || "",
    kanaal: update.kanaal || vorig?.kanaal || "",
    positie: Math.max(0, update.positie),
    duur: update.duur != null && Number.isFinite(update.duur) && update.duur > 0 ? update.duur : vorig?.duur,
  };
  if (vorig && vorig.titel === volgende.titel && vorig.kanaal === volgende.kanaal &&
      vorig.positie === volgende.positie && vorig.duur === volgende.duur) return;
  live = volgende;
  meld();
}

export function wisYoutubeLive(id?: string) {
  if (!live || (id && live.id !== id)) return;
  live = null;
  meld();
}

export function leesYoutubeLive(): YoutubeLive | null {
  return live;
}

export function useYoutubeLive(): YoutubeLive | null {
  const [waarde, zetWaarde] = useState<YoutubeLive | null>(live);
  useEffect(() => {
    zetWaarde(live);
    luisteraars.add(zetWaarde);
    return () => { luisteraars.delete(zetWaarde); };
  }, []);
  return waarde;
}
