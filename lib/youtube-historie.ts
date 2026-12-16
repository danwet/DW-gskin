import { bewaarKijkmomenten, kijkPercentage, type Kijkmoment, type RecentKijkmoment } from "./youtube-leren";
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
  if (eerder?.volledig && !kijk.volledig) return;
  const nieuwePct = kijkPercentage(kijk) ?? -1;
  const oudePct = eerder ? (kijkPercentage(eerder) ?? -1) : -1;
  const nieuwGespeeld = kijk.gespeeld ?? 0;
  const oudGespeeld = eerder?.gespeeld ?? 0;
  const veranderd = !eerder ||
    (!voorlopig && !!eerder.voorlopig) ||
    (!eerder.volledig && (kijk.volledig || nieuwePct > oudePct + 0.001 || nieuwGespeeld > oudGespeeld + 0.5));
  if (!veranderd) return;
  onthoudKijkmomenten(account, [{
    ...kijk,
    tijd,
    datum,
    voorlopig: voorlopig && (!eerder || !!eerder.voorlopig) ? true : undefined,
  }], [kijk.videoId]);
  window.dispatchEvent(new CustomEvent(kijkgedragBijgewerkt, { detail: account }));
}
