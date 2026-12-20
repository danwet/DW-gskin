import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";

export const dynamic = "force-dynamic";

const sleutel = (id: string) => "youtube-stemmen:" + id;
const stem = z.object({
  stem: z.enum(["like", "dislike"]),
  titel: z.string().max(200).optional().default(""),
  kanaal: z.string().max(100).optional().default(""),
  kanaalId: z.string().regex(/^UC[\w-]{22}$/).optional(),
});
const stemmenSchema = z.record(z.string().regex(/^[\w-]{11}$/), stem)
  .refine((waarde) => Object.keys(waarde).length <= 500);

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(user.id));
  const parsed = stemmenSchema.safeParse(doc.ok ? doc.value ?? {} : {});
  return Response.json({ stemmen: parsed.success ? parsed.data : {} }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const body = await request.json().catch(() => null) as { stemmen?: unknown } | null;
  const parsed = stemmenSchema.safeParse(body?.stemmen);
  if (!parsed.success) return Response.json({ error: "Ongeldige stemmen." }, { status: 400 });
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(user.id), parsed.data);
  return Response.json({ ok, stemmen: parsed.data }, { status: ok ? 200 : 503 });
}
