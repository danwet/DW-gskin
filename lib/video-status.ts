"use client";

import { useEffect, useState } from "react";

// Welke YouTube-video er nu actief is in de app en of hij speelt of pauzeert
// (één tegelijk). De kaart en de play/pauze-knop naast het Media-label volgen
// deze stand; het losse venster (pop-out) meldt alleen "speelt of niet".
export type VideoStatus = { id: string | null; speelt: boolean };
let status: VideoStatus = { id: null, speelt: false };
const luisteraars = new Set<(s: VideoStatus) => void>();
let losseSpeler: { id: string; venster: Window } | null = null;

function zetStatus(volgende: VideoStatus) {
  if (status.id === volgende.id && status.speelt === volgende.speelt) return;
  status = volgende;
  luisteraars.forEach(l => l(status));
}

/** Video speelt: id wordt de actieve video (speelt = true). */
export function zetAfspelendeVideo(id: string | null) {
  zetStatus({ id, speelt: id !== null });
}

/** Video blijft actief, maar pauzeert/verder afspelen. */
export function meldVideoStatus(id: string | null, speelt: boolean) {
  zetStatus({ id, speelt });
}

export function wisAfspelendeVideo(alleenAls: string | null) {
  if (status.id === alleenAls) zetStatus({ id: null, speelt: false });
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

export function volgLosVenster(id: string, venster: Window, frame: HTMLIFrameElement, opKijkmoment: (volledig: boolean) => void) {
  sluitLosVenster();
  losseSpeler = { id, venster };
  // De afspeelpagina bevestigt zelf spelen/pauzeren. Deze luisteraar hangt
  // aan de pop-out en blijft bestaan als de dashboardkaart verdwijnt.
  const luister = (event: MessageEvent) => {
    if (losseSpeler?.venster !== venster || event.origin !== window.location.origin || event.source !== frame.contentWindow ||
        event.data?.id !== id) return;
    if (event.data.type === "gskin-youtube-kijkmoment" && typeof event.data.volledig === "boolean") {
      opKijkmoment(event.data.volledig);
    }
    if (event.data.type !== "gskin-youtube-speler") return;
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

/** Id van de actieve video (speelt of pauzeert), of null. */
export function gebruikAfspelendeVideo(): string | null {
  const [s, setS] = useState(status);
  useEffect(() => {
    luisteraars.add(setS);
    return () => { luisteraars.delete(setS); };
  }, []);
  return s.id;
}

/** Volledige stand (id + speelt/pauze) voor de play/pauze-knop. */
export function gebruikVideoStatus(): VideoStatus {
  const [s, setS] = useState(status);
  useEffect(() => {
    luisteraars.add(setS);
    return () => { luisteraars.delete(setS); };
  }, []);
  return s;
}
