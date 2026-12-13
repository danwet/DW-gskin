import { createHash, timingSafeEqual } from "node:crypto";
import { decode } from "next-auth/jwt";
import { overdrachtSchema, handoffSalt, sessieCookie } from "@/lib/desktop-login";
import { z } from "zod/v4";

const ticket = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  tokens: z.array(z.object({ name: z.string().regex(sessieCookie), value: z.string() })).min(1).max(16),
});
const headers = { "Cache-Control": "no-store" };

export function GET() {
  return Response.json({ versie: 1 }, { headers });
}

export async function POST(request: Request) {
  const secret = process.env.AUTH_SECRET;
  const weigeren = () => Response.json({ error: "Ongeldige of verlopen desktopaanmelding." }, { status: 401, headers });
  if (!secret || Number(request.headers.get("content-length")) > 52000) return weigeren();
  const invoer = overdrachtSchema.safeParse(await request.json().catch(() => null));
  if (!invoer.success) return weigeren();
  const { code, verifier } = invoer.data;
  const gegevens = ticket.safeParse(await decode({ token: code, salt: handoffSalt, secret }).catch(() => null));
  if (!gegevens.success) return weigeren();
  const berekend = createHash("sha256").update(verifier).digest("base64url");
  if (!timingSafeEqual(Buffer.from(berekend), Buffer.from(gegevens.data.challenge))) return weigeren();
  return Response.json({ cookies: gegevens.data.tokens }, { headers });
}
