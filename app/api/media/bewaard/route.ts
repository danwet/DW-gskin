import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";

export const dynamic = "force-dynamic";

/**
 * Bewaarde media (video's en nieuwsartikelen), per account. Samen met de
 * bewaarde e-mails (savedAt op de beoordeling) vormt dit de centrale opslag
 * achter de tab "Bewaard".
 */
const sleutel = (id: string) => "media-bewaard:" + id;

const artikel = z.object({
  youtube: z.string().max(40).optional(),
  x: z.boolean().optional(),
  betaald: z.boolean().optional(),
  titel: z.string().min(1).max(400),
  datum: z.number(),
  bron: z.string().max(200),
  link: z.string().max(1000),
  tekst: z.string().max(20_000),
  foto: z.string().max(1000).optional(),
  logo: z.string().max(1000).optional(),
  media: z.string().max(1000).optional(),
  soort: z.string().max(40).optional(),
});

const opgeslagen = z.record(z.string(), z.object({
  artikel,
  savedAt: z.string(),
}));

const bericht = z.object({ id: z.string().min(1).max(500), artikel });

async function lees(userId: string): Promise<Record<string, { artikel: z.infer<typeof artikel>; savedAt: string }> | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
  if (!doc.ok) return null;
  const parsed = opgeslagen.safeParse(doc.value ?? {});
  return parsed.success ? parsed.data : {};
}

const onbeschikbaar = () => Response.json({ error: "Opslag niet beschikbaar." }, { status: 503 });

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const bewaard = await lees(user.id);
  if (!bewaard) return onbeschikbaar();
  const items = Object.entries(bewaard)
    .map(([id, v]) => ({ id, artikel: v.artikel, savedAt: v.savedAt }))
    .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  return Response.json({ items });
}

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = bericht.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldig bericht." }, { status: 400 });
  const bewaard = await lees(user.id);
  if (!bewaard) return onbeschikbaar();
  bewaard[parsed.data.id] = { artikel: parsed.data.artikel, savedAt: new Date().toISOString() };
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(user.id), bewaard);
  return Response.json({ ok, id: parsed.data.id }, { status: ok ? 200 : 503 });
}

export async function DELETE(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = z.object({ id: z.string().min(1).max(500) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldig bericht." }, { status: 400 });
  const bewaard = await lees(user.id);
  if (!bewaard) return onbeschikbaar();
  delete bewaard[parsed.data.id];
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(user.id), bewaard);
  return Response.json({ ok }, { status: ok ? 200 : 503 });
}
