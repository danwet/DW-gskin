export type HueScene = "avond" | "lezen" | "film";

export type HueLamp = {
  id: number;
  naam: string;
  niveau: number;
  aan?: boolean;
  bri?: number;
  ct?: number;
  hue?: number;
  sat?: number;
  kleurmodus?: string;
};

export async function hueLampen(ip: string, sleutel: string, dim?: { ids: number[]; niveau: number; scene?: HueScene }, signal?: AbortSignal) {
  const antwoord = await fetch("/native/hue/lampen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ip, sleutel, dim }),
    signal,
  });
  const data = await antwoord.json() as { lampen?: HueLamp[]; error?: string };
  if (!antwoord.ok) throw new Error(data.error ?? "De Hue Bridge reageert niet.");
  return data.lampen ?? [];
}
