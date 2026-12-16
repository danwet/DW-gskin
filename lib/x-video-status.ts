"use client";

import { useEffect, useState } from "react";

export type XVideoStatus = { id: string | null; speelt: boolean; popout: boolean };

let status: XVideoStatus = { id: null, speelt: false, popout: false };
const luisteraars = new Set<(s: XVideoStatus) => void>();
const elementen = new Map<string, Set<HTMLVideoElement>>();

function zetStatus(volgende: XVideoStatus) {
  if (status.id === volgende.id && status.speelt === volgende.speelt && status.popout === volgende.popout) return;
  status = volgende;
  luisteraars.forEach(luisteraar => luisteraar(status));
}

export function registreerXVideo(id: string, element: HTMLVideoElement) {
  const set = elementen.get(id) ?? new Set<HTMLVideoElement>();
  set.add(element);
  elementen.set(id, set);
  return () => {
    const huidig = elementen.get(id);
    if (!huidig) return;
    huidig.delete(element);
    if (huidig.size) return;
    elementen.delete(id);
    if (!status.popout && status.id === id) zetStatus({ id: null, speelt: false, popout: false });
  };
}

export function pauzeerAndereXVideos(id: string, huidig: HTMLVideoElement) {
  for (const [andereId, set] of elementen) {
    if (andereId === id) continue;
    for (const element of set) {
      if (!element.paused) element.pause();
    }
  }
  for (const element of elementen.get(id) ?? []) {
    if (element !== huidig && !element.paused) element.pause();
  }
}

export function meldXVideoStatus(id: string, speelt: boolean) {
  if (status.popout) return;
  zetStatus({ id, speelt, popout: false });
}

export function zetXPopoutStatus(id: string, speelt: boolean) {
  zetStatus({ id, speelt, popout: true });
}

export function meldXPopoutStatus(id: string, speelt: boolean) {
  zetStatus({ id, speelt, popout: true });
}

export function wisXPopout() {
  if (status.popout) zetStatus({ id: null, speelt: false, popout: false });
}

export function wisXVideo(id: string | null = null) {
  if (id === null || status.id === id) zetStatus({ id: null, speelt: false, popout: false });
}

export function krijgXVideoElement(id: string): HTMLVideoElement | null {
  const set = elementen.get(id);
  if (!set?.size) return null;
  for (const element of set) return element;
  return null;
}

export function wisselXVideo(id: string) {
  const set = elementen.get(id);
  if (!set?.size) return false;
  let gespeeld = false;
  for (const element of set) {
    if (element.paused) {
      gespeeld = true;
      void element.play().catch(() => undefined);
    } else {
      element.pause();
    }
  }
  return gespeeld || set.size > 0;
}

export function gebruikXVideoStatus() {
  const [huidig, zetHuidig] = useState(status);
  useEffect(() => {
    luisteraars.add(zetHuidig);
    return () => { luisteraars.delete(zetHuidig); };
  }, []);
  return huidig;
}
