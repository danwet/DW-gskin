import "server-only";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

/** Gmail levert base64url; Node wil er base64 van maken. */
function naarBuffer(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** Alles wat we van één bericht nodig hebben om te bepalen of het de juiste pdf is. */
type Pdf = { filename: string; attachmentId?: string; data?: string };

type Bericht = {
  id: string;
  /** De afzender uit de kop, bijvoorbeeld "Simpel <factuur@simpel.nl>". */
  van: string;
  onderwerp: string;
  pdfs: Pdf[];
  /** Tekst van het bericht plus de bestandsnamen, om op het notanummer te matchen. */
  tekst: string;
};

type Deel = {
  mimeType?: string;
  filename?: string;
  body?: { attachmentId?: string; data?: string; size?: number };
  parts?: Deel[];
};

function zoekPdf(payload: unknown): Pdf[] {
  const gevonden: Pdf[] = [];
  const loop = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const deel = node as Deel;
    const mime = (deel.mimeType ?? "").toLowerCase().split(";")[0].trim();
    const naam = deel.filename ?? "";
    if ((mime === "application/pdf" || /\.pdf$/i.test(naam)) && (deel.body?.attachmentId || deel.body?.data)) {
      gevonden.push({ filename: naam || "factuur.pdf", attachmentId: deel.body?.attachmentId, data: deel.body?.data });
    }
    for (const kind of deel.parts ?? []) loop(kind);
  };
  loop(payload);
  return gevonden;
}

/** Tekst uit text/plain-delen, zodat we op het notanummer kunnen controleren. */
function tekstUitPayload(payload: unknown): string {
  const stukken: string[] = [];
  const loop = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const deel = node as Deel;
    const mime = (deel.mimeType ?? "").toLowerCase().split(";")[0].trim();
    if (mime === "text/plain" && deel.body?.data) {
      try {
        stukken.push(naarBuffer(deel.body.data).toString("utf8"));
      } catch {
        // Onleesbaar deel overslaan.
      }
    }
    for (const kind of deel.parts ?? []) loop(kind);
  };
  loop(payload);
  return stukken.join("\n");
}

/** Kleine letters en alleen letters/cijfers, zodat "F2614268684" en "f 2614-268684" gelijk zijn. */
function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function leesBericht(accessToken: string, id: string): Promise<Bericht | null> {
  const response = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(id)}?format=full`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (!response?.ok) return null;

  const bericht = (await response.json().catch(() => null)) as
    | { payload?: { headers?: { name?: string; value?: string }[] } & Deel }
    | null;
  if (!bericht?.payload) return null;

  const kop = (naam: string) =>
    bericht.payload?.headers?.find((h) => (h.name ?? "").toLowerCase() === naam)?.value ?? "";
  const pdfs = zoekPdf(bericht.payload);
  return {
    id,
    van: kop("from"),
    onderwerp: kop("subject"),
    pdfs,
    tekst: `${tekstUitPayload(bericht.payload)}\n${pdfs.map((pdf) => pdf.filename).join("\n")}`,
  };
}

/**
 * Welke pdf van dit bericht is de factuur? Bij voorkeur een bestand waarvan de
 * naam het notanummer noemt; anders de eerste pdf van het bericht.
 */
function kiesPdf(bericht: Bericht, nummer: string): Pdf | null {
  if (bericht.pdfs.length === 0) return null;
  if (nummer) {
    const metNummer = bericht.pdfs.find((pdf) => norm(pdf.filename).includes(nummer));
    if (metNummer) return metNummer;
  }
  return bericht.pdfs[0];
}

async function download(
  accessToken: string,
  berichtId: string,
  pdf: Pdf,
): Promise<{ filename: string; buffer: Buffer } | null> {
  if (pdf.data) return { filename: pdf.filename, buffer: naarBuffer(pdf.data) };
  if (!pdf.attachmentId) return null;
  const bijlage = await fetch(
    `${GMAIL_API}/messages/${encodeURIComponent(berichtId)}/attachments/${encodeURIComponent(pdf.attachmentId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  ).catch(() => null);
  if (!bijlage?.ok) return null;
  const data = (await bijlage.json().catch(() => null)) as { data?: string } | null;
  if (!data?.data) return null;
  return { filename: pdf.filename, buffer: naarBuffer(data.data) };
}

/** Zoekt berichten met een bijlage; geeft alleen de id's terug. */
async function zoekBerichten(accessToken: string, query: string): Promise<string[]> {
  const zoek = await fetch(
    `${GMAIL_API}/messages?q=${encodeURIComponent(query)}&maxResults=8`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  ).catch(() => null);
  if (!zoek?.ok) return [];
  const data = (await zoek.json().catch(() => null)) as { messages?: { id?: string }[] } | null;
  return (data?.messages ?? []).map((bericht) => bericht.id).filter((id): id is string => Boolean(id));
}

/**
 * Haalt de factuurbijlage van een gesprek op. Het gesprek wordt rechtstreeks bij
 * Gmail opgevraagd, zodat het niet uitmaakt of de berichtrijen hier nog staan.
 *
 * Een herinnering heeft vaak zelf geen bijlage; daarom zoeken we daarna op het
 * notanummer en pas daarna op de afzender. Bij die laatste twee moet het
 * gevonden bericht wél echt over deze factuur gaan (nummer in de tekst of in de
 * bestandsnaam, of de afzender in de kop), anders kregen we de bijlage van een
 * willekeurige andere mail met dezelfde leverancier erin.
 */
export async function haalFactuurbijlage(
  accessToken: string,
  threadId: string,
  zoektermen: string[] = [],
): Promise<{ filename: string; buffer: Buffer } | null> {
  const nummer = norm(zoektermen[0] ?? "");
  const afzender = norm(zoektermen[1] ?? "");

  // 1. Het gesprek zelf: die pdf hoort per definitie bij deze mail.
  const thread = await fetch(`${GMAIL_API}/threads/${encodeURIComponent(threadId)}?format=full`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (thread?.ok) {
    const data = (await thread.json().catch(() => null)) as { messages?: { id?: string }[] } | null;
    const ids = (data?.messages ?? [])
      .map((bericht) => bericht.id)
      .filter((id): id is string => Boolean(id))
      .reverse();
    for (const id of ids) {
      const bericht = await leesBericht(accessToken, id);
      if (!bericht) continue;
      const pdf = kiesPdf(bericht, nummer);
      if (pdf) return download(accessToken, id, pdf);
    }
  }

  // 2. Zoeken op het notanummer: alleen als het nummer ergens in dat bericht
  //    staat (tekst of bestandsnaam).
  if (zoektermen[0]?.trim()) {
    for (const id of await zoekBerichten(accessToken, `${zoektermen[0].trim()} has:attachment`)) {
      const bericht = await leesBericht(accessToken, id);
      if (!bericht) continue;
      const inNaam = bericht.pdfs.find((pdf) => nummer && norm(pdf.filename).includes(nummer));
      if (inNaam) return download(accessToken, id, inNaam);
      if (nummer && norm(bericht.tekst).includes(nummer)) {
        const pdf = kiesPdf(bericht, nummer);
        if (pdf) return download(accessToken, id, pdf);
      }
    }
  }

  // 3. Zoeken op de afzender: alleen berichten die echt van die afzender komen.
  if (zoektermen[1]?.trim()) {
    for (const id of await zoekBerichten(accessToken, `${zoektermen[1].trim()} has:attachment`)) {
      const bericht = await leesBericht(accessToken, id);
      if (!bericht) continue;
      if (!norm(bericht.van).includes(afzender)) continue;
      const pdf = kiesPdf(bericht, nummer);
      if (pdf) return download(accessToken, id, pdf);
    }
  }

  return null;
}

/** Alle berichten van een gesprek, rechtstreeks uit Gmail. */
export async function haalThreadBerichten(
  accessToken: string,
  threadId: string,
): Promise<{ id: string; fromEmail: string; from: string; subject: string; receivedAt: string }[]> {
  const thread = await fetch(`${GMAIL_API}/threads/${encodeURIComponent(threadId)}?format=metadata`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (!thread?.ok) return [];
  const data = (await thread.json().catch(() => null)) as {
    messages?: { id?: string; payload?: { headers?: { name?: string; value?: string }[] }; internalDate?: string }[];
  } | null;
  const uit: { id: string; email: string; from: string; subject: string; receivedAt: string }[] = [];
  for (const bericht of data?.messages ?? []) {
    if (!bericht.id) continue;
    const kop = (naam: string) =>
      bericht.payload?.headers?.find((h) => (h.name ?? "").toLowerCase() === naam)?.value ?? "";
    const van = kop("from");
    const email = /<([^>]+)>/.exec(van)?.[1] ?? van;
    uit.push({
      id: bericht.id,
      email: email.trim().toLowerCase(),
      from: van.replace(/<[^>]*>/, "").replace(/"/g, "").trim(),
      subject: kop("subject"),
      receivedAt: bericht.internalDate ? new Date(Number(bericht.internalDate)).toISOString() : "",
    });
  }
  return uit.map(({ email, ...rest }) => ({ ...rest, fromEmail: email }));
}
