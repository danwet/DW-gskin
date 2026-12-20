"use client";

export type VideoStem = "like" | "dislike";
export type VideoStemGegeven = { stem: VideoStem; titel: string; kanaal: string; kanaalId?: string };

export function youtubeStemSleutel(email?: string) {
  return "gskin2-youtube-stem:" + (email || "gast").toLowerCase();
}

export function leesYoutubeStemmenWaarde(ruw: unknown): Record<string, VideoStemGegeven> {
  if (!ruw || typeof ruw !== "object" || Array.isArray(ruw)) return {};
  const uit: Record<string, VideoStemGegeven> = {};
  for (const [id, waarde] of Object.entries(ruw as Record<string, unknown>)) {
    if (waarde === "like" || waarde === "dislike") {
      uit[id] = { stem: waarde, titel: "", kanaal: "" };
    } else if (waarde && typeof waarde === "object") {
      const gegeven = waarde as { stem?: unknown; titel?: unknown; kanaal?: unknown; kanaalId?: unknown };
      if (gegeven.stem === "like" || gegeven.stem === "dislike") {
        uit[id] = {
          stem: gegeven.stem,
          titel: typeof gegeven.titel === "string" ? gegeven.titel : "",
          kanaal: typeof gegeven.kanaal === "string" ? gegeven.kanaal : "",
          kanaalId: typeof gegeven.kanaalId === "string" && /^UC[\w-]{22}$/.test(gegeven.kanaalId) ? gegeven.kanaalId : undefined,
        };
      }
    }
  }
  return uit;
}

export function leesYoutubeStemmen(email?: string): Record<string, VideoStemGegeven> {
  try {
    return leesYoutubeStemmenWaarde(JSON.parse(localStorage.getItem(youtubeStemSleutel(email)) || "{}"));
  } catch {
    return {};
  }
}

export function schrijfYoutubeStemmenLokaal(email: string | undefined, stemmen: Record<string, VideoStemGegeven>) {
  try {
    localStorage.setItem(youtubeStemSleutel(email), JSON.stringify(stemmen));
  } catch {}
}

export function leesYoutubeStem(email: string | undefined, videoId: string): VideoStem | null {
  return leesYoutubeStemmen(email)[videoId]?.stem ?? null;
}

export function bewaarYoutubeStem(email: string | undefined, videoId: string, stem: VideoStem | null, titel = "", kanaal = "", kanaalId = "") {
  try {
    const sleutel = youtubeStemSleutel(email);
    const ruw = JSON.parse(localStorage.getItem(sleutel) || "{}");
    const opgeslagen = ruw && typeof ruw === "object" ? ruw as Record<string, unknown> : {};
    if (stem) {
      opgeslagen[videoId] = {
        stem,
        titel: titel.slice(0, 200),
        kanaal: kanaal.slice(0, 100),
        kanaalId: /^UC[\w-]{22}$/.test(kanaalId) ? kanaalId : undefined,
      };
    } else delete opgeslagen[videoId];
    const uit = leesYoutubeStemmenWaarde(opgeslagen);
    localStorage.setItem(sleutel, JSON.stringify(uit));
    window.dispatchEvent(new CustomEvent("gskin2:youtube-stem", { detail: { email: email ?? "" } }));
    void fetch("/api/youtube/stemmen", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stemmen: uit }), keepalive: true,
    }).then(() => {
      window.dispatchEvent(new CustomEvent("gskin2:youtube-stem-server", { detail: { email: email ?? "" } }));
    }).catch(() => undefined);
  } catch {}
}
