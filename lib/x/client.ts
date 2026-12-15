import { kopieerTekst } from "@/lib/klembord";
import type { XPost } from "./types";

export const X_BOOKMARKS_GEWIJZIGD = "gskin:x-bookmarks-gewijzigd";

export type XApiFout = {
  error?: string;
  code?: string;
  reconnectUrl?: string;
  missingScopes?: string[];
};

export function xFoutMelding(data: unknown, terugval = "X-actie mislukt."): string {
  const fout = data && typeof data === "object" && !Array.isArray(data) ? data as XApiFout : {};
  switch (fout.code) {
    case "not_configured":
      return "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.";
    case "not_connected":
      return "Koppel eerst je X-account via Instellingen → Accounts.";
    case "needs_reconnect":
      return "De X-verbinding is verlopen. Koppel je account opnieuw via Instellingen → Accounts.";
    case "credits":
      return "Het X API-tegoed is op. Vul prepaid credits aan in Socialit → Billing.";
    case "rate_limit":
      return "De X API-limiet is bereikt. Probeer het later opnieuw.";
    case "missing_scopes":
      return "De X-koppeling mist toestemming voor deze actie. Verbind je account opnieuw met de juiste rechten.";
    case "not_found":
      return "Tweet niet gevonden of niet meer beschikbaar.";
    case "likes_unavailable":
      return "Liken en unliken zijn op X alleen beschikbaar met X API Enterprise-toegang.";
    default:
      return fout.error || terugval;
  }
}

export async function wisselXBookmarkApi(tweet: XPost, bewaren: boolean): Promise<{ ok: boolean; error?: string; savedAt?: string }> {
  try {
    const r = await fetch("/api/x/bookmarks", {
      method: bewaren ? "POST" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bewaren ? { tweet } : { id: tweet.id }),
    });
    const data = await r.json().catch(() => ({})) as { ok?: boolean; savedAt?: string; bookmark?: { savedAt?: string } } & XApiFout;
    if (!r.ok || !data.ok) return { ok: false, error: xFoutMelding(data, "Bewaren mislukt.") };
    return { ok: true, savedAt: data.bookmark?.savedAt ?? data.savedAt };
  } catch {
    return { ok: false, error: "Bewaren mislukt. Controleer je verbinding." };
  }
}

export async function deelXTweet(tweet: XPost): Promise<"gedeeld" | "gekopieerd" | "geannuleerd" | "fout"> {
  const url = tweet.url;
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: `${tweet.author.name} (@${tweet.author.username}) op X`,
        text: tweet.text.slice(0, 280),
        url,
      });
      return "gedeeld";
    } catch (fout) {
      if (fout instanceof DOMException && fout.name === "AbortError") return "geannuleerd";
      // Geen share-sheet beschikbaar: val terug op kopiëren.
    }
  }
  try {
    await kopieerTekst(url);
    return "gekopieerd";
  } catch {
    return "fout";
  }
}
