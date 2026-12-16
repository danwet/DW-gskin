"use client";

export type VideoStem = "like" | "dislike";
export type VideoStemGegeven = { stem: VideoStem; titel: string; kanaal: string };

export function youtubeStemSleutel(email?: string) {
  return "gskin2-youtube-stem:" + (email || "gast").toLowerCase();
}

export function leesYoutubeStemmen(email?: string): Record<string, VideoStemGegeven> {
  try {
    const ruw = JSON.parse(localStorage.getItem(youtubeStemSleutel(email)) || "{}");
    if (!ruw || typeof ruw !== "object") return {};
    const uit: Record<string, VideoStemGegeven> = {};
    for (const [id, waarde] of Object.entries(ruw as Record<string, unknown>)) {
      if (waarde === "like" || waarde === "dislike") {
        uit[id] = { stem: waarde, titel: "", kanaal: "" };
      } else if (waarde && typeof waarde === "object") {
        const gegeven = waarde as { stem?: unknown; titel?: unknown; kanaal?: unknown };
        if (gegeven.stem === "like" || gegeven.stem === "dislike") {
          uit[id] = {
            stem: gegeven.stem,
            titel: typeof gegeven.titel === "string" ? gegeven.titel : "",
            kanaal: typeof gegeven.kanaal === "string" ? gegeven.kanaal : "",
          };
        }
      }
    }
    return uit;
  } catch {
    return {};
  }
}

export function leesYoutubeStem(email: string | undefined, videoId: string): VideoStem | null {
  return leesYoutubeStemmen(email)[videoId]?.stem ?? null;
}

export function bewaarYoutubeStem(email: string | undefined, videoId: string, stem: VideoStem | null, titel = "", kanaal = "") {
  try {
    const sleutel = youtubeStemSleutel(email);
    const ruw = JSON.parse(localStorage.getItem(sleutel) || "{}");
    const opgeslagen = ruw && typeof ruw === "object" ? ruw as Record<string, unknown> : {};
    if (stem) opgeslagen[videoId] = { stem, titel: titel.slice(0, 200), kanaal: kanaal.slice(0, 100) };
    else delete opgeslagen[videoId];
    localStorage.setItem(sleutel, JSON.stringify(opgeslagen));
    window.dispatchEvent(new CustomEvent("gskin2:youtube-stem", { detail: { email: email ?? "" } }));
  } catch {}
}
