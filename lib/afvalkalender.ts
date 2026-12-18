import { dashboardDate } from "./tasks/day";

export type AfvalBakId = "papier" | "plastic" | "gft";

export type AfvalBak = {
  id: AfvalBakId;
  label: string;
  bak: string;
  streamId: number;
  kleur: string;
};

export const AFVAL_BAKKEN: readonly AfvalBak[] = [
  { id: "papier", label: "Papier en karton", bak: "Blauwe bak", streamId: 3, kleur: "#2f6fd0" },
  { id: "plastic", label: "Plastic, blik & drinkpakken", bak: "Grijze bak", streamId: 6, kleur: "#6b7280" },
  { id: "gft", label: "GFT & Etenswaren", bak: "Groene bak", streamId: 5, kleur: "#2e7d32" },
];

export const AFVAL_STANDAARD_URL = "https://www.hvcgroep.nl/afval/afvalkalender";

export type AfvalVolgende = {
  datum: string;
  bakId: AfvalBakId;
  bak: string;
  label: string;
  kleur: string;
  url: string;
  adres?: string;
};

export function isAfvalBakId(value: unknown): value is AfvalBakId {
  return value === "papier" || value === "plastic" || value === "gft";
}

type HvcAdres = {
  bagid?: string;
  postal_code?: string;
  house_number?: number | string;
  house_number_letter?: string;
  house_number_extension?: string;
  street?: string;
  locality?: string;
};

type HvcOphaaldatum = { afvalstroom_id?: number | string; ophaaldatum?: string };

const TIMEOUT_MS = 9000;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Accept: "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) throw new Error(`Afvalkalender gaf status ${response.status}.`);
  return response.json() as Promise<T>;
}

async function bepaalApiBasis(urlTekst: string): Promise<{ apiBase: string; paginaUrl: string }> {
  const ruw = (urlTekst || AFVAL_STANDAARD_URL).trim();
  let pagina: URL;
  try {
    pagina = new URL(ruw);
  } catch {
    throw new Error("Vul een geldige URL van de afvalkalender in.");
  }
  if (pagina.protocol !== "https:" && pagina.protocol !== "http:") {
    throw new Error("De URL van de afvalkalender moet met http of https beginnen.");
  }
  if (/\/proxy\/api\/app\/?$/i.test(pagina.pathname) || /\/api\/app\/?$/i.test(pagina.pathname)) {
    return { apiBase: pagina.href.replace(/\/$/, ""), paginaUrl: pagina.href };
  }
  const response = await fetch(pagina.href, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0" },
  }).catch(() => null);
  if (!response?.ok) throw new Error("De afvalkalender-pagina kon niet worden geopend.");
  const html = await response.text();
  const match = /apiUrl\s*:\s*['"]([^'"]+)['"]/i.exec(html) ?? /"apiUrl"\s*:\s*"([^"]+)"/i.exec(html);
  let apiBase = match?.[1]?.replace(/\\\//g, "/").trim() || `${pagina.origin}/proxy/api/app`;
  if (apiBase.startsWith("/")) apiBase = new URL(apiBase, pagina).href;
  return { apiBase: apiBase.replace(/\/$/, ""), paginaUrl: pagina.href };
}

function adresRegel(adres: HvcAdres, postcode: string, huisnummer: string): string {
  const nummer = `${adres.house_number ?? huisnummer}${adres.house_number_letter ?? ""}${adres.house_number_extension ? ` ${adres.house_number_extension}` : ""}`;
  return [adres.street ? `${adres.street} ${nummer}` : nummer, [adres.postal_code || postcode, adres.locality].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
}

export async function controleerAfvalUrl(urlTekst: string): Promise<{ ok: true; apiBase: string } | { ok: false }> {
  try {
    const { apiBase } = await bepaalApiBasis(urlTekst);
    return { ok: true, apiBase };
  } catch {
    return { ok: false };
  }
}

export async function zoekAfvalAdres(opts: {
  apiBase: string;
  postcode: string;
  huisnummer: string;
}): Promise<{ bagid: string; adres: string } | null> {
  const postcode = opts.postcode.replace(/\s+/g, "").toUpperCase();
  const huisnummer = opts.huisnummer.trim();
  if (!/^[1-9]\d{3}[A-Z]{2}$/.test(postcode) || !/^\d+[a-zA-Z]?$/.test(huisnummer)) return null;
  try {
    const adressen = await fetchJson<HvcAdres[]>(`${opts.apiBase}/v1/addresses/find`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postal_code: postcode, house_number: huisnummer }),
    });
    const adres = adressen.find((item) =>
      String(item.house_number) === huisnummer && !item.house_number_letter && !item.house_number_extension,
    ) ?? adressen.find((item) => String(item.house_number) === huisnummer) ?? adressen[0];
    if (!adres?.bagid) return null;
    return { bagid: adres.bagid, adres: adresRegel(adres, postcode, huisnummer) };
  } catch {
    return null;
  }
}

export async function haalVolgendeAfvalOp(opts: {
  postcode: string;
  huisnummer: string;
  url?: string;
  bakken: AfvalBakId[];
  nu?: Date;
}): Promise<{ volgende: AfvalVolgende | null; adres?: string }> {
  const postcode = opts.postcode.replace(/\s+/g, "").toUpperCase();
  const huisnummer = opts.huisnummer.trim();
  if (!/^[1-9]\d{3}[A-Z]{2}$/.test(postcode)) throw new Error("Vul een geldige postcode in (bijv. 1814LP).");
  if (!/^\d+[a-zA-Z]?$/.test(huisnummer)) throw new Error("Vul een geldig huisnummer in.");

  const gekozen = new Set(opts.bakken.filter(isAfvalBakId));
  if (gekozen.size === 0) return { volgende: null };
  const bakken = AFVAL_BAKKEN.filter((bak) => gekozen.has(bak.id));

  const { apiBase, paginaUrl } = await bepaalApiBasis(opts.url ?? AFVAL_STANDAARD_URL);
  const gevonden = await zoekAfvalAdres({ apiBase, postcode, huisnummer });
  if (!gevonden) throw new Error("Geen adres gevonden voor deze postcode en dit huisnummer.");

  const vandaag = dashboardDate(opts.nu ?? new Date());
  const jaar = Number(vandaag.slice(0, 4));
  if (!Number.isFinite(jaar)) throw new Error("Datum kon niet worden bepaald.");
  const kalenders = await Promise.all(
    [jaar, jaar + 1].map((j) =>
      fetchJson<HvcOphaaldatum[]>(`${apiBase}/v2/waste/pickup/calendar?bagid=${encodeURIComponent(gevonden.bagid)}&year=${j}`),
    ),
  ).catch(() => null);
  if (!kalenders) throw new Error("De ophaaldata van de afvalkalender konden niet worden opgehaald.");

  const streamIds = new Set(bakken.map((bak) => bak.streamId));
  const gezien = new Set<string>();
  const kandidaten = kalenders
    .flat()
    .filter((item) => {
      const streamId = Number(item.afvalstroom_id);
      const datum = item.ophaaldatum ?? "";
      const sleutel = `${streamId}:${datum}`;
      if (!streamIds.has(streamId) || !/^\d{4}-\d{2}-\d{2}$/.test(datum) || datum < vandaag || gezien.has(sleutel)) return false;
      gezien.add(sleutel);
      return true;
    })
    .sort((a, b) => (a.ophaaldatum ?? "").localeCompare(b.ophaaldatum ?? ""));
  const volgendeDatum = kandidaten[0];
  if (!volgendeDatum?.ophaaldatum) return { volgende: null, adres: gevonden.adres };
  const bak = bakken.find((item) => item.streamId === Number(volgendeDatum.afvalstroom_id));
  if (!bak) return { volgende: null, adres: gevonden.adres };

  return {
    adres: gevonden.adres,
    volgende: {
      datum: volgendeDatum.ophaaldatum,
      bakId: bak.id,
      bak: bak.bak,
      label: bak.label,
      kleur: bak.kleur,
      url: paginaUrl,
    },
  };
}
