"use client";

import { useEffect, useState } from "react";

// Welke YouTube-video er nu speelt (één tegelijk). De kaart gebruikt dit om
// het play-icoontje rood te kleuren zolang de video speelt.
let actiefId: string | null = null;
const luisteraars = new Set<(id: string | null) => void>();
let losseSpeler: { id: string; venster: Window } | null = null;

export function zetAfspelendeVideo(id: string | null) {
  if (actiefId === id) return;
  actiefId = id;
  luisteraars.forEach(l => l(id));
}

export function wisAfspelendeVideo(alleenAls: string | null) {
  if (actiefId === alleenAls) zetAfspelendeVideo(null);
}

export function speeltInLosVenster(id: string) {
  return losseSpeler?.id === id && !losseSpeler.venster.closed;
}

export function sluitLosVenster() {
  if (!losseSpeler) return;
  const { id, venster } = losseSpeler;
  losseSpeler = null;
  wisAfspelendeVideo(id);
  venster.close();
}

export function volgLosVenster(id: string, venster: Window, frame: HTMLIFrameElement) {
  sluitLosVenster();
  losseSpeler = { id, venster };
  // De afspeelpagina bevestigt zelf spelen/pauzeren. Deze luisteraar hangt
  // aan de pop-out en blijft bestaan als de dashboardkaart verdwijnt.
  const luister = (event: MessageEvent) => {
    if (losseSpeler?.venster !== venster || event.origin !== window.location.origin || event.source !== frame.contentWindow ||
        event.data?.type !== "gskin-youtube-speler" || event.data.id !== id) return;
    if (event.data.staat === 1) zetAfspelendeVideo(id);
    if (event.data.staat === 0 || event.data.staat === 2 || event.data.staat === -1) wisAfspelendeVideo(id);
  };
  venster.addEventListener("message", luister);
  venster.addEventListener("pagehide", () => {
    if (losseSpeler?.venster !== venster) return;
    losseSpeler = null;
    wisAfspelendeVideo(id);
  }, { once: true });
}

export function gebruikAfspelendeVideo(): string | null {
  const [id, setId] = useState<string | null>(actiefId);
  useEffect(() => {
    luisteraars.add(setId);
    return () => { luisteraars.delete(setId); };
  }, []);
  return id;
}
