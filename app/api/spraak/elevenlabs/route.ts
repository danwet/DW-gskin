import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const voiceId = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const invoer = z.strictObject({ text: z.string().trim().min(1).max(2500), voiceId: voiceId.optional() });
const fout = (status: number, code: string, error: string) => Response.json({ code, error }, { status, headers });

export async function POST(request: Request) {
  const account = await sessionUser();
  if (!account || request.headers.get("x-gskin-actie") !== "elevenlabs-spraak") return unauthorized();
  const eigenaar = process.env.ELEVENLABS_ACCOUNT_EMAIL?.trim().toLowerCase();
  if (!eigenaar) return fout(403, "niet_ingeschakeld", "ELEVENLABS_ACCOUNT_EMAIL ontbreekt op de Gskin-server.");
  if (eigenaar !== account.email) return fout(403, "niet_ingeschakeld", "ELEVENLABS_ACCOUNT_EMAIL komt niet overeen met het account waarmee je in Gskin bent ingelogd.");

  const aanvraag = invoer.safeParse(await request.json().catch(() => null));
  if (!aanvraag.success) return fout(400, "ongeldige_invoer", "Gebruik tekst van 1 tot 2500 tekens en een geldige voice_id.");
  const standaard = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (!aanvraag.data.voiceId && !standaard) return fout(503, "niet_ingeschakeld", "ELEVENLABS_VOICE_ID ontbreekt op de Gskin-server.");
  const sleutel = process.env.ELEVENLABS_API_KEY?.trim();
  if (!sleutel) return fout(503, "ontbrekende_sleutel", "De Gskin-server mist ELEVENLABS_API_KEY.");
  const stem = voiceId.safeParse(aanvraag.data.voiceId ?? standaard);
  if (!stem.success) return fout(400, "ongeldige_stem", "De ElevenLabs voice_id is ongeldig.");

  const ingesteldTempo = Number(process.env.ELEVENLABS_SPEED);
  const speed = ingesteldTempo >= 0.7 && ingesteldTempo <= 1.2 ? ingesteldTempo : 0.85;
  const timeout = AbortSignal.timeout(50_000);
  let audio: Response;
  try {
    audio = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${stem.data}/stream?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": sleutel, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({
        text: aanvraag.data.text,
        model_id: "eleven_flash_v2_5",
        voice_settings: { stability: 0.5, similarity_boost: 0.75, speed },
      }),
      signal: AbortSignal.any([request.signal, timeout]),
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    return timeout.aborted
      ? fout(504, "timeout", "ElevenLabs reageerde niet op tijd.")
      : fout(502, "onbereikbaar", "ElevenLabs is tijdelijk onbereikbaar.");
  }
  if (!audio.ok) {
    const details = await audio.json().catch(() => null);
    const code = details?.detail?.status ?? details?.detail?.code;
    if (code === "quota_exceeded" || audio.status === 402) return fout(429, "quota", "Het ElevenLabs-quotum is op.");
    if (audio.status === 429) return fout(429, "limiet", "ElevenLabs ontvangt te veel aanvragen. Probeer het zo opnieuw.");
    if (audio.status === 404 || code === "voice_not_found") return fout(400, "ongeldige_stem", "ElevenLabs kan deze voice_id niet vinden.");
    if (audio.status === 401 || audio.status === 403) return fout(502, "geen_toegang", "Controleer de ElevenLabs-sleutel en toegang tot de gekozen stem.");
    if (audio.status === 422 || audio.status === 400) return fout(400, "geweigerd", "ElevenLabs weigert de tekst of de gekozen stem.");
    return fout(502, "upstream", "ElevenLabs kon de spraak niet maken.");
  }
  if (!audio.body || !audio.headers.get("content-type")?.toLowerCase().startsWith("audio/mpeg")) {
    await audio.body?.cancel();
    return fout(502, "ongeldige_audio", "ElevenLabs gaf geen MP3-audiostream terug.");
  }
  return new Response(audio.body, { headers: { ...headers, "Content-Type": "audio/mpeg", "X-Content-Type-Options": "nosniff" } });
}
