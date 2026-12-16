import { sessionUser, unauthorized } from "@/lib/api-auth";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";
import { z } from "zod/v4";
import { modelVerzoek } from "@/lib/agent/lokaal-vooruitzicht";
import { dagKeuze } from "@/lib/agent/dagbriefing";
import { loadAgentConfig } from "@/lib/agent/config";
import { leesPersoonlijkeInstructies } from "@/lib/agent/persoonlijke-instructies";

export const dynamic = "force-dynamic";

/**
 * De modelselectie voor Klaargezet, zodat andere apparaten die ook zonder
 * lokale engine kunnen gebruiken.
 */
const opgeslagen = z.object({
  dag: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  engine: z.string().min(1).max(20),
  bijgewerkt: z.string().min(1).max(40),
  waarde: dagKeuze,
});
const sleutel = (id: string) => "dagbriefing:" + id;

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(user.id));
  const parsed = opgeslagen.safeParse(doc.ok ? doc.value ?? null : null);
  return Response.json(parsed.success ? parsed.data : null);
}

export async function PUT(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = opgeslagen.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige briefing." }, { status: 400 });
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(user.id), parsed.data);
  return Response.json({ ok }, { status: ok ? 200 : 503 });
}

/**
 * Zonder de Mac: dezelfde opdracht en hetzelfde schema via de cloudprovider uit
 * de instellingen (OpenRouter). De client valideert het antwoord daarna met
 * dezelfde briefingregels als bij de lokale engine.
 */
const verzoek = z.object({
  invoer: z.string().min(2).max(60_000),
  dag: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = verzoek.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige briefing." }, { status: 400 });
  try {
    JSON.parse(parsed.data.invoer);
  } catch {
    return Response.json({ error: "Ongeldige invoer." }, { status: 400 });
  }
  const config = await loadAgentConfig();
  const provider = config.providers.openrouter;
  if (!provider.enabled || !provider.apiKey) {
    return Response.json({ error: "Geen cloudprovider beschikbaar." }, { status: 503 });
  }
  const instructies = await leesPersoonlijkeInstructies(user.id).catch(() => null);
  const gegevens = JSON.parse(parsed.data.invoer) as Record<string, unknown>;
  if (instructies) {
    gegevens.werkafspraken = instructies.werkafspraken;
    gegevens.persoonlijkeDetails = instructies.persoonlijkeDetails;
  }
  const { messages } = modelVerzoek("llama", JSON.stringify(gegevens), provider.model);
  const antwoord = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: provider.model, messages, temperature: 0, max_tokens: 2500, reasoning: { effort: "low" } }),
    signal: AbortSignal.timeout(25_000),
  }).catch(() => null);
  if (!antwoord?.ok) return Response.json({ error: "Cloudbriefing mislukt." }, { status: 502 });
  const data = (await antwoord.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
  const inhoud = data?.choices?.[0]?.message?.content ?? "";
  const schoon = inhoud.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  try {
    const waarde = dagKeuze.parse(JSON.parse(schoon));
    // De ids moeten binnen de aangeboden lijsten passen, anders kan de client
    // de briefing niet opbouwen.
    const gegevens = JSON.parse(parsed.data.invoer) as {
      acties?: unknown[]; dashboard?: Record<string, unknown[] | undefined>;
    };
    const grens: Record<string, number> = {
      acties: gegevens.acties?.length ?? 0,
      vandaag: gegevens.dashboard?.vandaag?.length ?? 0,
      morgen: gegevens.dashboard?.morgen?.length ?? 0,
      nieuws: gegevens.dashboard?.nieuws?.length ?? 0,
      bezorging: gegevens.dashboard?.bezorging?.length ?? 0,
    };
    for (const [naam, ids] of Object.entries(waarde)) {
      if (naam === "tekst") continue;
      if ((ids as number[]).some(id => id > (grens[naam] ?? 0))) {
        return Response.json({ error: "Cloudbriefing verwees buiten de lijst." }, { status: 502 });
      }
    }
    return Response.json({ waarde, dag: parsed.data.dag, engine: "wolk" });
  } catch {
    return Response.json({ error: "Cloudbriefing was geen geldige JSON." }, { status: 502 });
  }
}
