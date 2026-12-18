import { bewaarKijkmomenten, type Kijkmoment, type RecentKijkmoment } from "./youtube-leren";
import { leesNieuwsGeschiedenis, onthoudGelezenNieuws } from "./broncache";

const sleutel = (account: string) => "gskin-youtube-kijkgedrag:" + account.toLowerCase();
export const kijkgedragBijgewerkt = "gskin:youtube-kijkgedrag";
export const youtubeBerichtId = (id: string) => "https://www.youtube.com/watch?v=" + id;

export function leesKijkmomenten(account?: string): RecentKijkmoment[] {
  if (!account) return [];
  try {
    const data = JSON.parse(localStorage.getItem(sleutel(account)) ?? "null");
    return Array.isArray(data) ? bewaarKijkmomenten([], data) : [];
  } catch { return []; }
}

export function leesBekekenVideos(account?: string) {
  return leesNieuwsGeschiedenis(account ? sleutel(account) : "");
}

export function onthoudKijkmomenten(account: string, recent: RecentKijkmoment[], bekeken: string[]) {
  const id = sleutel(account);
  try { localStorage.setItem(id, JSON.stringify(bewaarKijkmomenten(leesKijkmomenten(account), recent))); } catch {}
  onthoudGelezenNieuws(id, bekeken);
}

export function meldLokaalKijkmoment(account: string, kijk: Kijkmoment, datum?: number, voorlopig = false) {
  const tijd = Date.now();
  const eerder = leesKijkmomenten(account).find(item => item.videoId === kijk.videoId);
  // Elke afspeelmelding ververst de laatst-bekeken-tijd, ook bij herkijken van
  // een video die eerder al volledig is afgekeken.
  onthoudKijkmomenten(account, [{
    ...kijk,
    tijd,
    datum,
    voorlopig: voorlopig && (!eerder || !!eerder.voorlopig) ? true : undefined,
  }], [kijk.videoId]);
  window.dispatchEvent(new CustomEvent(kijkgedragBijgewerkt, { detail: account }));
}
