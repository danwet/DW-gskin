import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";

export const dynamic = "force-dynamic";

/**
 * Welke nieuwsberichten en video's al bekeken zijn, per account. De lijsten
 * verbergen die bij de volgende verversing; eerder in de sessie worden ze
 * alleen gedimd.
 */
const sleutel = (id: string) => "media-gekeken:" + id;
const bericht = z.object({ id: z.string().min(1).max(500) });
const opgeslagen = z.record(z.string(), z.string());

async function lees(userId: string): Promise<Record<string, string> | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
  if (!doc.ok) return null;
  const parsed = opgeslagen.safeParse(doc.value ?? {});
  return parsed.success ? parsed.data : null;
}

const onbeschikbaar = () => Response.json({ error: "Leesgeschiedenis niet beschikbaar." }, { status: 503 });

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const gezien = await lees(user.id);
  return gezien ? Response.json({ ids: Object.keys(gezien) }) : onbeschikbaar();
}

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = bericht.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldig bericht." }, { status: 400 });
  const gezien = await lees(user.id);
  if (!gezien) return onbeschikbaar();
  gezien[parsed.data.id] = new Date().toISOString();
  // Oude sporen opruimen: maximaal 500 en niet ouder dan 90 dagen.
  const grens = Date.now() - 90 * 86_400_000;
  const recent = Object.entries(gezien)
    .filter(([, at]) => Date.parse(at) >= grens)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, 500);
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(user.id), Object.fromEntries(recent));
  return Response.json({ ok, ids: recent.map(([id]) => id) }, { status: ok ? 200 : 503 });
}
