import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const voiceId = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const invoer = z.strictObject({
  text: z.string().trim().min(1).max(2500),
  voiceId: voiceId.optional(),
  // De frontend kan bij een decode-probleem expliciet MP3 aanvragen.
  format: z.enum(["pcm_44100", "pcm_24000", "opus_48000_128", "mp3_44100_128"]).optional(),
});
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
  const speed = ingesteldTempo >= 0.7 && ingesteldTempo <= 1.2 ? ingesteldTempo : 1;
  // Stemafstelling via de serveromgeving, zodat de stem gelijk kan lopen met
  // de web-app zonder code te wijzigen. Model mag elke id uit de ElevenLabs-
  // lijst zijn; bij een lege/ongeldige waarde valt alles terug op de
  // standaardinstellingen hieronder — de standaardwaarden van Eleven v4 in de
  // web-app, met een vaste seed voor een gelijkblijvende intonatie.
  const model_id = /^[a-z0-9_]{3,60}$/i.test(process.env.ELEVENLABS_MODEL?.trim() ?? "") ? process.env.ELEVENLABS_MODEL!.trim() : "eleven_v4";
  const tussen = (naam: string, min: number, max: number, val: number) => {
    const n = Number(process.env[naam]);
    return Number.isFinite(n) && n >= min && n <= max ? n : val;
  };
  // 0.4: net wat meer natuurlijke ademhaling en expressieve klemtonen.
  const stability = tussen("ELEVENLABS_STABILITY", 0, 1, 0.4);
  // Minder krampachtig kopiëren van de bronopname: een te hoge waarde geeft
  // een metalige, blikkerige klank. 0.5 klinkt warmer en natuurlijker.
  const similarity_boost = tussen("ELEVENLABS_SIMILARITY", 0, 1, 0.5);
  const ingesteldeSeed = /^(none|uit|geen)$/i.test(process.env.ELEVENLABS_SEED?.trim() ?? "") ? NaN : Number(process.env.ELEVENLABS_SEED);
  const seed = Number.isInteger(ingesteldeSeed) ? ingesteldeSeed : 42;
  // Speaker boost tilt de verstaanbaarheid op maar kan scherpe, blikkerige
  // hoge tonen toevoegen; uit tot Daniel hem weer aan wil. Eleven v4 accepteert
  // het veld niet, dus het gaat alleen mee bij v2-familiemodellen.
  const speakerBoost = !model_id.startsWith("eleven_v4") && (process.env.ELEVENLABS_SPEAKER_BOOST ?? "").trim().toLowerCase() === "true";
  // Lossless PCM klinkt warmer dan MP3 128 kbps; de tier kan het weigeren,
  // dan valt de route zelf terug op MP3. ELEVENLABS_FORMAT kan per omgeving
  // een ander formaat kiezen.
  const gekozenFormat = aanvraag.data.format ?? process.env.ELEVENLABS_FORMAT?.trim() ?? "opus_48000_128";
  const bekend = ["pcm_44100", "mp3_44100_128", "pcm_24000", "opus_48000_128"].includes(gekozenFormat)
    ? gekozenFormat
    : "opus_48000_128";
  // MP3 staat er altijd achter: het formaat van de eerste keuze kan door de
  // tier geweigerd worden, dan blijft er altijd een werkende terugval over.
  const formaten = [...new Set([bekend, "mp3_44100_128"])];
  const timeout = AbortSignal.timeout(50_000);
  const lijf = () => {
    const settings: Record<string, number | boolean> = { stability, similarity_boost, speed };
    if (!model_id.startsWith("eleven_v4")) settings.use_speaker_boost = speakerBoost;
    return JSON.stringify({ text: aanvraag.data.text, model_id, seed, voice_settings: settings });
  };
  let audio: Response | null = null;
  let gebruiktFormat = "mp3_44100_128";
  try {
    for (const formaat of formaten) {
      const antwoord = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${stem.data}/stream?output_format=${formaat}`, {
        method: "POST",
        headers: { "xi-api-key": sleutel, "Content-Type": "application/json", Accept: formaat.startsWith("pcm") ? "audio/wav" : "audio/mpeg" },
        body: lijf(),
        signal: AbortSignal.any([request.signal, timeout]),
        cache: "no-store",
        redirect: "error",
      });
      gebruiktFormat = formaat;
      if (antwoord.ok) {
        audio = antwoord;
        break;
      }
      const nogEenFormaat = formaten.indexOf(formaat) < formaten.length - 1;
      // Het formaat (bijv. PCM) wordt door de tier geweigerd: probeer het
      // volgende formaat. Alleen de laatste poging meldt de fout zelf.
      if (nogEenFormaat && [400, 401, 403, 422].includes(antwoord.status)) {
        await antwoord.body?.cancel();
        continue;
      }
      audio = antwoord;
      break;
    }
  } catch {
    return timeout.aborted
      ? fout(504, "timeout", "ElevenLabs reageerde niet op tijd.")
      : fout(502, "onbereikbaar", "ElevenLabs is tijdelijk onbereikbaar.");
  }
  if (!audio) return fout(502, "upstream", "ElevenLabs kon de spraak niet maken.");
  if (!audio.ok) {
    const details = await audio.json().catch(() => null);
    const code = details?.detail?.status ?? details?.detail?.code;
    if (code === "quota_exceeded" || audio.status === 402) return fout(429, "quota", "Het ElevenLabs-quotum is op.");
    if (audio.status === 429) return fout(429, "limiet", "ElevenLabs ontvangt te veel aanvragen. Probeer het zo opnieuw.");
    if (audio.status === 404 || code === "voice_not_found") return fout(400, "ongeldige_stem", "ElevenLabs kan deze voice_id niet vinden.");
    if (audio.status === 401 || audio.status === 403) return fout(502, "geen_toegang", `Controleer de ElevenLabs-sleutel en toegang tot de gekozen stem (${audio.status}, ${gebruiktFormat}).`);
    if (audio.status === 422 || audio.status === 400) return fout(400, "geweigerd", `ElevenLabs weigert de tekst of de gekozen stem (${audio.status}, ${gebruiktFormat}).`);
    return fout(502, "upstream", "ElevenLabs kon de spraak niet maken.");
  }
  const type = audio.headers.get("content-type")?.toLowerCase() ?? "";
  if (!audio.body || !type.startsWith("audio/")) {
    await audio.body?.cancel();
    return fout(502, "ongeldige_audio", "ElevenLabs gaf geen afspeelbare audiostream terug.");
  }
  return new Response(audio.body, { headers: { ...headers, "Content-Type": type, "X-Content-Type-Options": "nosniff" } });
}
