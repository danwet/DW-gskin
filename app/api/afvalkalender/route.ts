import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  AFVAL_STANDAARD_URL,
  haalVolgendeAfvalOp,
  isAfvalBakId,
  type AfvalBakId,
} from "@/lib/afvalkalender";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const params = new URL(request.url).searchParams;
  const postcode = params.get("postcode") ?? "";
  const huisnummer = params.get("huisnummer") ?? "";
  const url = params.get("url") || AFVAL_STANDAARD_URL;
  const bakken = (params.get("bakken") ?? "")
    .split(",")
    .map((deel) => deel.trim())
    .filter(isAfvalBakId) as AfvalBakId[];

  try {
    return Response.json(await haalVolgendeAfvalOp({ postcode, huisnummer, url, bakken }));
  } catch (error) {
    return Response.json(
      { volgende: null, error: error instanceof Error ? error.message : "Afvalkalender kon niet worden gelezen." },
      { status: 400 },
    );
  }
}
