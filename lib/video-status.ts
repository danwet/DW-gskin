"use client";

import { useEffect, useState } from "react";

// Welke YouTube-video er nu speelt (één tegelijk). De kaart gebruikt dit om
// het play-icoontje rood te kleuren zolang de video speelt.
let actiefId: string | null = null;
const luisteraars = new Set<(id: string | null) => void>();

export function zetAfspelendeVideo(id: string | null) {
  if (actiefId === id) return;
  actiefId = id;
  luisteraars.forEach(l => l(id));
}

export function wisAfspelendeVideo(alleenAls: string | null) {
  if (actiefId === alleenAls) zetAfspelendeVideo(null);
}

export function gebruikAfspelendeVideo(): string | null {
  const [id, setId] = useState<string | null>(actiefId);
  useEffect(() => {
    luisteraars.add(setId);
    return () => { luisteraars.delete(setId); };
  }, []);
  return id;
}
