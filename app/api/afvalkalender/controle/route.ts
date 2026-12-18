import { sessionUser, unauthorized } from "@/lib/api-auth";
import { AFVAL_STANDAARD_URL, controleerAfvalUrl, zoekAfvalAdres } from "@/lib/afvalkalender";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const params = new URL(request.url).searchParams;
  const url = params.get("url")?.trim() || AFVAL_STANDAARD_URL;
  const postcode = params.get("postcode") ?? "";
  const huisnummer = params.get("huisnummer") ?? "";

  const controle = await controleerAfvalUrl(url);
  if (!controle.ok) return Response.json({ urlOk: false, adres: null });
  const gevonden = postcode.trim() && huisnummer.trim()
    ? await zoekAfvalAdres({ apiBase: controle.apiBase, postcode, huisnummer })
    : null;
  return Response.json({ urlOk: true, adres: gevonden?.adres ?? null });
}
