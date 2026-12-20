import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";
import { leer, leegProfiel, schoonKijkprofiel, type Kijkprofiel } from "@/lib/youtube-leren";

export const dynamic = "force-dynamic";

const sleutel = (id: string) => "youtube-kijkgedrag:" + id;
const kijk = z.object({
  videoId: z.string().regex(/^[\w-]{11}$/),
  titel: z.string().trim().min(1).max(200),
  kanaal: z.string().trim().max(100),
  kanaalId: z.string().regex(/^UC[\w-]{22}$/).optional(),
  volledig: z.boolean(),
  gespeeld: z.number().min(0).max(86_400).optional(),
  duur: z.number().min(0).max(86_400).optional(),
  percentage: z.number().min(0).max(1).optional(),
});
const profielSchema = z.object({
  kanalen: z.record(z.string(), z.number()),
  kanaalIds: z.record(z.string(), z.string().regex(/^UC[\w-]{22}$/)).optional(),
  termen: z.record(z.string(), z.number()),
  gekeken: z.record(z.string(), z.string()).optional(),
  recent: z.array(kijk.extend({tijd:z.number()})).max(200).optional(),
  volledig: z.number(),
  gestart: z.number(),
  bijgewerkt: z.string().nullable(),
});

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(user.id));
  const parsed = profielSchema.safeParse(doc.ok ? doc.value ?? null : null);
  return Response.json(parsed.success ? schoonKijkprofiel(parsed.data as Kijkprofiel) : leegProfiel);
}

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = kijk.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldig kijkmoment." }, { status: 400 });
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(user.id));
  if (!doc.ok) return Response.json({ ok: false }, { status: 503 });
  const bestaand = profielSchema.safeParse(doc.value);
  if (doc.value && !bestaand.success) return Response.json({ ok: false }, { status: 503 });
  const profiel: Kijkprofiel = bestaand.success
    ? { ...leegProfiel, ...bestaand.data, kanaalIds: bestaand.data.kanaalIds ?? {}, gekeken: bestaand.data.gekeken ?? {} }
    : leegProfiel;
  const volgende = leer(profiel, parsed.data);
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(user.id), volgende);
  return Response.json({ ok, profiel: volgende }, { status: ok ? 200 : 503 });
}
