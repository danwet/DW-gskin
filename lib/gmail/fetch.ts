import "server-only";

import { extractTextFromBuffer, isLeesbaarDocument } from "../scan/extract";

import type { InboundMessage } from "../agent/types";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Sender label for a card. A missing name falls back to the part before the @,
 * so "info@example.com" and "<info@example.com>" both read as "info".
 */
/** A segment that names a department rather than the organisation. */
const DEPARTMENT_HINT =
  /\b(debiteurenbeheer|debiteuren|crediteuren|administratie|facturatie|finance|financien|klantenservice|support|service|sales|recruitment|hr|afdeling|department|team|office|info|informatie|noreply|no-reply|mail)\b/i;

/**
 * "Debiteurenbeheer | Shave Energy" is really "Shave Energy", and
 * "Gasservice Noordholland | Installatie afdeling" is really
 * "Gasservice Noordholland": keep the segment that is not a department.
 */
/** A role or practice behind a comma, e.g. "Susan Binnewijzend, mondhygiënist". */
const ROLE_HINT =
  /^(mondhygi[eë]nist|tandarts|huisarts|fysiotherapeut|therapeut|specialist|assistent|praktijk|kliniek|adviseur|consulent|apotheek|dierenarts|notaris|advocaat|accountant|makelaar|coach|debiteurenbeheer|administratie|facturatie|sales|support|hr)\b/i;

export function simplifySenderName(name: string): string {
  const trimmed = (name ?? "").trim();

  // "Susan Binnewijzend, mondhygiënist" -> "Susan Binnewijzend"
  const comma = /^([^,]{2,60}),\s*(.{2,60})$/.exec(trimmed);
  if (comma) {
    const [, head, tail] = comma;
    const explicitRole = ROLE_HINT.test(tail) || DEPARTMENT_HINT.test(tail);
    const shortTail = tail.split(/\s+/).length <= 2 && head.split(/\s+/).length >= 2;
    if (explicitRole || shortTail) return head.trim();
  }

  const parts = trimmed
    .split(/\s*[|·]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return trimmed;
  return parts.find((part) => !DEPARTMENT_HINT.test(part)) ?? parts[0];
}

/** A display name that is only a department, e.g. "administratie". */
const DEPARTMENT_ONLY =
  /^(administratie|debiteurenbeheer|debiteuren|crediteuren|facturatie|finance|financien|klantenservice|support|service|sales|hr|recruitment|info|informatie|mail|office|team|noreply|no-reply)$/i;

const FREE_MAIL = /(^|\.)(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|ziggo|kpnmail|telfort|upcmail|planet|home|hetnet|me)\./i;

/** "administratie@shave-energy.nl" → "Shave Energy". */
export function organisationFromEmail(email: string): string {
  const domain = (email ?? "").split("@")[1]?.toLowerCase() ?? "";
  if (!domain || FREE_MAIL.test(domain)) return "";
  const label = domain.split(".")[0];
  if (!label || label.length < 3) return "";
  return label
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function senderDisplayName(from?: string | null, fromEmail?: string | null): string {
  const name = (from ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
  const email = (fromEmail ?? "").trim();
  if (name && name !== "Onbekend" && !name.includes("@")) {
    const simplified = simplifySenderName(name);
    // A pure department name says nothing; use the organisation behind the domain.
    if (DEPARTMENT_ONLY.test(simplified)) {
      const organisation = organisationFromEmail(email || name);
      if (organisation) return organisation;
    }
    return simplified;
  }
  const address = email.includes("@") ? email : name.includes("@") ? name : "";
  const local = address ? address.split("@")[0].trim() : "";
  return local || name || "Onbekend";
}

/** Een weergavenaam die een rol of actie is, geen bedrijf (bijv. "Solliciteren"). */
const GENERIC_SENDER =
  /^(solliciteren|sollicitatie|sollicitaties|vacature|vacatures|recruitment|werving|careers|jobs|applications?|noreply|no-reply|donotreply|do-not-reply|administratie|debiteurenbeheer|debiteuren|crediteuren|facturatie|finance|financien|klantenservice|support|service|sales|hr|info|informatie|mail|office|team)$/i;

export function isGeneriekeAfzenderNaam(naam?: string | null): boolean {
  return GENERIC_SENDER.test((naam ?? "").trim());
}

function schoonNaam(waarde: string): string {
  return (waarde ?? "")
    .replace(/\s+/g, " ")
    .replace(/^[\s|·•\-–,;:]+|[\s|·•\-–,;:.]+$/g, "")
    .trim();
}

/** "… - vacature bij M&I/Partners" → "M&I/Partners". */
function bedrijfUitOnderwerp(onderwerp?: string | null): string {
  const match =
    /(?:vacature|functie|opdracht|bestelling|factuur|aanvraag|offerte|abonnement|sollicitatie)\s+(?:bij|van|voor)\s+(.+)$/i.exec(
      onderwerp ?? "",
    );
  if (!match) return "";
  return schoonNaam((match[1] ?? "").split(/\s+[-–|]\s+/)[0] ?? "");
}

/** De bedrijfsregel direct onder de groet in de handtekening. */
function bedrijfUitHandtekening(body?: string | null): string {
  const regels = (body ?? "")
    .split(/\r?\n/)
    .map((regel) => regel.trim())
    .filter(Boolean);
  const groet = regels.findIndex((regel) =>
    /^(met\s+)?(vriendelijke\s+groet|groet|hartelijke\s+groet|vriendelijke\s+groeten|groetjes)\b/i.test(regel),
  );
  if (groet < 0) return "";
  const bedrijfswoord =
    /(&|\/|\.b\.?v\.?|\.n\.?v\.?|partners?|group|solutions?|services?|bureau|studio|agency|consultancy|advies|holding|groep|inc\.?|ltd|gmbh)/i;
  for (let i = groet + 1; i < Math.min(regels.length, groet + 8); i += 1) {
    const regel = regels[i].replace(/<[^>]*>/g, " ").trim();
    if (!regel || /@|https?:|www\.|\d{2,}|linkedin|afwezig|privacy|vacature|[<>]/i.test(regel)) continue;
    if (bedrijfswoord.test(regel)) return schoonNaam(regel);
  }
  return "";
}

/**
 * De afzenderkolom hoort een naam te tonen, geen postbus. Heet de afzender
 * "Solliciteren" of "administratie", dan zoeken we het bedrijf in het onderwerp
 * of de handtekening en pas daarna in het e-maildomein.
 */
export function afzenderNaam(
  naam: string,
  fromEmail?: string | null,
  onderwerp?: string | null,
  body?: string | null,
): string {
  const huidig = (naam ?? "").trim();
  if (!isGeneriekeAfzenderNaam(huidig)) return huidig;
  return (
    bedrijfUitOnderwerp(onderwerp) ||
    bedrijfUitHandtekening(body) ||
    organisationFromEmail(fromEmail ?? "") ||
    huidig
  );
}

export type GmailListPage = {
  ok: boolean;
  ids: string[];
  nextPageToken: string | null;
  resultSizeEstimate: number | null;
  status?: number;
  error?: string;
};

function decodeBody(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

/** Only the text/plain part counts as body text. */
function findPlainText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const part = payload as { mimeType?: string; body?: { data?: string }; parts?: unknown[] };
  // Het mime-type komt soms met parameters ("text/plain; charset=UTF-8"), dus
  // alleen op de exacte string vergelijken laat delen ongemerkt liggen.
  if (part.mimeType?.toLowerCase().startsWith("text/plain") && part.body?.data) {
    return decodeBody(part.body.data);
  }
  for (const child of part.parts ?? []) {
    const text = findPlainText(child);
    if (text) return text;
  }
  return "";
}

/** Newsletter HTML turned into readable text, for mails without a plain part. */
export function htmlToText(html: string): string {
  return (html ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findHtml(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const part = payload as { mimeType?: string; body?: { data?: string }; parts?: unknown[] };
  if (part.mimeType?.toLowerCase().startsWith("text/html") && part.body?.data) {
    return decodeBody(part.body.data);
  }
  for (const child of part.parts ?? []) {
    const html = findHtml(child);
    if (html) return html;
  }
  return "";
}

function headerValue(payload: unknown, name: string): string {
  if (!payload || typeof payload !== "object") return "";
  const part = payload as { headers?: { name?: string; value?: string }[] };
  return part.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

/** Maps a Gmail `format=full` resource to the app's inbound-message shape. */
/**
 * Walks the payload and collects PDF parts. Small attachments come back inline
 * as base64 (`body.data`); larger ones only carry an `attachmentId`.
 */
type PdfPart = { filename: string; attachmentId?: string; data?: string };

function findPdfParts(payload: unknown): PdfPart[] {
  const found: PdfPart[] = [];

  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const part = node as {
      mimeType?: string;
      filename?: string;
      body?: { attachmentId?: string; data?: string; size?: number };
      parts?: unknown[];
    };
    const mime = (part.mimeType ?? "").toLowerCase().split(";")[0].trim();
    const filename = part.filename ?? "";
    const isPdf = mime === "application/pdf" || /\.pdf$/i.test(filename);
    if (isPdf && (part.body?.attachmentId || part.body?.data)) {
      found.push({
        filename: filename || "factuur.pdf",
        attachmentId: part.body?.attachmentId,
        data: part.body?.data,
      });
    }
    for (const child of part.parts ?? []) walk(child);
  };

  walk(payload);
  return found;
}

export function mapGmailMessage(data: unknown): InboundMessage | null {
  if (!data || typeof data !== "object") return null;
  const message = data as {
    id?: string;
    threadId?: string;
    snippet?: string;
    payload?: unknown;
    internalDate?: string;
  };
  if (!message.id) return null;
  const rawFrom = headerValue(message.payload, "From");
  const subject = headerValue(message.payload, "Subject");
  const match = /([^<]*)\s*<([^>]+)>/.exec(rawFrom);

  let fromEmail = match?.[2]?.trim() ?? "";
  const rawName = (match?.[1] ?? "").trim().replace(/^["']|["']$/g, "").trim();

  if (!fromEmail && rawFrom.includes("@")) {
    fromEmail = rawFrom.replace(/^["']|["']$/g, "").trim();
  }

  const plainRaw = findPlainText(message.payload);
  const html = findHtml(message.payload);
  const plainZietErUitAlsHtml =
    /^\s*<(?:!doctype|html|head|body)\b/i.test(plainRaw) ||
    /<(?:html|body|table|div|p)\b/i.test(plainRaw.slice(0, 400));
  const plain = plainZietErUitAlsHtml ? "" : plainRaw;
  const body = plain.trim() ? plain : html ? htmlToText(html) : plainRaw;
  const from = afzenderNaam(senderDisplayName(rawName, fromEmail), fromEmail, subject, body);
  return {
    id: message.id,
    threadId: message.threadId ?? message.id,
    from,
    fromEmail,
    subject: subject || "(geen onderwerp)",
    snippet: message.snippet ?? "",
    // Multipart newsletters often only carry HTML: read it as text.
    body,
    bodyHtml: html || undefined,
    receivedAt: message.internalDate
      ? new Date(Number(message.internalDate)).toISOString()
      : new Date().toISOString(),
    link: message.threadId ? `https://mail.google.com/mail/u/0/#inbox/${message.threadId}` : undefined,
    listUnsubscribe: headerValue(message.payload, "List-Unsubscribe") || undefined,
    listUnsubscribePost: headerValue(message.payload, "List-Unsubscribe-Post") || undefined,
    messageIdHeader: headerValue(message.payload, "Message-ID") || undefined,
    pdfAttachments: findPdfParts(message.payload),
  };
}

/** Bijlagen waarvan de agent de inhoud moet kunnen lezen: losse tekst en documenten. */
function findLeesbareBijlagen(payload: unknown): { filename: string; mime: string; attachmentId?: string; data?: string }[] {
  const gevonden: { filename: string; mime: string; attachmentId?: string; data?: string }[] = [];
  const loop = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const deel = node as {
      mimeType?: string;
      filename?: string;
      body?: { attachmentId?: string; data?: string; size?: number };
      parts?: unknown[];
    };
    const mime = (deel.mimeType ?? "").toLowerCase().split(";")[0].trim();
    const naam = deel.filename ?? "";
    const isPdf = mime === "application/pdf" || /\.pdf$/i.test(naam);
    const leesbaar = !isPdf && (
      mime.startsWith("text/") ? mime !== "text/html" : isLeesbaarDocument(mime, naam)
    );
    if (naam && leesbaar && (deel.body?.attachmentId || deel.body?.data)) {
      gevonden.push({ filename: naam, mime, attachmentId: deel.body?.attachmentId, data: deel.body?.data });
    }
    for (const kind of deel.parts ?? []) loop(kind);
  };
  loop(payload);
  return gevonden;
}

function base64UrlToBuffer(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function pdfTextFromPayload(part: PdfPart, accessToken: string, messageId: string): Promise<string> {
  // Inline attachments already carry their bytes.
  let raw = part.data ?? "";

  if (!raw && part.attachmentId) {
    const response = await fetch(
      `${GMAIL_API}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.attachmentId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!response.ok) return "";
    const data = (await response.json().catch(() => null)) as { data?: string } | null;
    raw = data?.data ?? "";
  }

  if (!raw) return "";
  try {
    const text = await extractTextFromBuffer(base64UrlToBuffer(raw), "application/pdf");
    // PDF layouts often put the currency symbol on its own line, which defeats
    // every amount pattern: "€\n \n42,84" becomes "€ 42,84".
    return text.replace(/€\s*\n\s*/g, "€ ");
  } catch {
    return "";
  }
}

/** Zoekt een deel dat alleen als bijlage-id is meegeleverd (grote delen). */
function findHtmlAttachmentId(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const part = payload as { mimeType?: string; body?: { attachmentId?: string }; parts?: unknown[] };
  if (part.mimeType?.toLowerCase().startsWith("text/html") && part.body?.attachmentId) {
    return part.body.attachmentId;
  }
  for (const child of part.parts ?? []) {
    const gevonden = findHtmlAttachmentId(child);
    if (gevonden) return gevonden;
  }
  return "";
}

/** Haalt de bytes van een bijlage op; nodig voor pdf- en docx-inhoud. */
async function fetchAttachmentBuffer(accessToken: string, messageId: string, attachmentId: string): Promise<Buffer | null> {
  const url = `${GMAIL_API}/messages/${messageId}/attachments/${attachmentId}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) return null;
  const data = (await response.json().catch(() => null)) as { data?: string } | null;
  return data?.data ? base64UrlToBuffer(data.data) : null;
}

/** Haalt een deel op dat niet inline in het bericht zat. */
async function fetchAttachmentData(accessToken: string, messageId: string, attachmentId: string): Promise<string> {
  const url = `${GMAIL_API}/messages/${messageId}/attachments/${attachmentId}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) return "";
  const data = (await response.json().catch(() => null)) as { data?: string } | null;
  return data?.data ? decodeBody(data.data) : "";
}

async function leesGmailBron(accessToken: string, id: string) {
  const response = await fetch(`${GMAIL_API}/messages/${id}?format=full`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const raw = (await response.json().catch(() => null)) as unknown;
  const mapped = mapGmailMessage(raw);
  // Grote HTML-delen komen alleen als attachmentId terug; die halen we er dan
  // apart bij, anders lijkt een mail zonder opmaak binnen te komen.
  if (mapped && !mapped.bodyHtml) {
    const attachmentId = findHtmlAttachmentId((raw as { payload?: unknown } | null)?.payload);
    if (attachmentId) {
      const html = await fetchAttachmentData(accessToken, id, attachmentId).catch(() => "");
      if (html) {
        mapped.bodyHtml = html;
        if (!mapped.body) mapped.body = htmlToText(html);
      }
    }
  }
  if (!mapped) return null;

  return { mapped, raw };
}

// Gebruik de originele berichttekst, zonder de voor triage uitgelezen bijlagen.
export async function doorstuurBron(accessToken: string, id: string) {
  const bron = await leesGmailBron(accessToken, id);
  if (!bron?.mapped.body?.trim()) return null;
  const payload = (bron.raw as {payload:unknown}).payload;
  const kop = (naam:string) => headerValue(payload,naam);
  return {
    onderwerp: bron.mapped.subject,
    regels: [
      "---------- Doorgestuurd bericht ----------",
      "Van: " + kop("From"),
      "Datum: " + (kop("Date") || bron.mapped.receivedAt),
      "Onderwerp: " + bron.mapped.subject,
      kop("To") && "Aan: " + kop("To"),
      kop("Cc") && "Cc: " + kop("Cc"),
    ].filter(Boolean),
    tekst: bron.mapped.body,
  };
}

export async function fetchGmailMessage(accessToken: string, id: string): Promise<InboundMessage | null> {
  const bron = await leesGmailBron(accessToken, id);
  if (!bron) return null;
  const { mapped, raw } = bron;
  // Bijlagen horen bij de beoordeling: de agent moet ook de inhoud van een
  // pdf of tekstbestand kunnen lezen, niet alleen de mailtekst. Elke bijlage
  // wordt apart gemarkeerd; een mislukte download kost nooit het bericht.
  try {
    for (const part of mapped.pdfAttachments ?? []) {
      const text = await pdfTextFromPayload(part, accessToken, id);
      if (text) {
        mapped.body = `${mapped.body ?? ""}\n\n--- Factuurbijlage: ${part.filename} ---\n${text.slice(0, 6000)}`.trim();
      }
    }
  } catch {
    // keep the mail text we already have
  }
  try {
    for (const deel of findLeesbareBijlagen((raw as { payload?: unknown } | null)?.payload)) {
      const buffer = deel.data
        ? base64UrlToBuffer(deel.data)
        : deel.attachmentId
          ? await fetchAttachmentBuffer(accessToken, id, deel.attachmentId).catch(() => null)
          : null;
      if (!buffer) continue;
      const tekst =
        deel.mime.startsWith("text/") && !isLeesbaarDocument(deel.mime, deel.filename)
          ? buffer.toString("utf8")
          : await extractTextFromBuffer(buffer, deel.mime, deel.filename);
      if (tekst.trim()) {
        mapped.body = `${mapped.body ?? ""}\n\n--- Bijlage: ${deel.filename} ---\n${tekst.trim().slice(0, 6000)}`.trim();
      }
    }
  } catch {
    // keep the mail text we already have
  }
  return mapped;
}

/** One page of the inbox, newest first (Gmail returns newest first by default). */
/** Onze eigen antwoorden, zodat een thread compleet is in de app. */
/**
 * Alles van de laatste dagen wat nog in de inbox staat. `in:inbox` is
 * essentieel: zonder dat filter komt mail die je in de prullenbak gooide of
 * archiveerde hier opnieuw binnen, en staat de kaart even later weer in de
 * lijst.
 */
export async function listGmailRecent(
  accessToken: string,
  options: { days?: number; maxResults?: number } = {},
): Promise<GmailListPage> {
  const params = new URLSearchParams({
    maxResults: String(options.maxResults ?? 25),
    q: `in:inbox newer_than:${options.days ?? 3}d`,
  });
  const response = await fetch(`${GMAIL_API}/messages?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    return {
      ok: false,
      ids: [],
      nextPageToken: null,
      resultSizeEstimate: null,
      status: response.status,
      error: `Gmail recent-list faalde (${response.status}).`,
    };
  }
  const data = (await response.json().catch(() => null)) as {
    messages?: { id?: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  } | null;
  return {
    ok: true,
    ids: (data?.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id)),
    nextPageToken: data?.nextPageToken ?? null,
    resultSizeEstimate: typeof data?.resultSizeEstimate === "number" ? data.resultSizeEstimate : null,
  };
}

export async function listGmailSent(
  accessToken: string,
  options: { maxResults?: number } = {},
): Promise<GmailListPage> {
  const params = new URLSearchParams({
    maxResults: String(options.maxResults ?? 25),
    q: "in:sent newer_than:30d",
  });
  const response = await fetch(`${GMAIL_API}/messages?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    return {
      ok: false,
      ids: [],
      nextPageToken: null,
      resultSizeEstimate: null,
      status: response.status,
      error: `Gmail sent-list faalde (${response.status}).`,
    };
  }
  const data = (await response.json().catch(() => null)) as {
    messages?: { id?: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  } | null;
  return {
    ok: true,
    ids: (data?.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id)),
    nextPageToken: data?.nextPageToken ?? null,
    resultSizeEstimate: typeof data?.resultSizeEstimate === "number" ? data.resultSizeEstimate : null,
  };
}

export async function listGmailInbox(
  accessToken: string,
  options: { pageToken?: string | null; maxResults?: number } = {},
): Promise<GmailListPage> {
  const params = new URLSearchParams({
    maxResults: String(options.maxResults ?? 50),
    q: "in:inbox",
  });
  if (options.pageToken) params.set("pageToken", options.pageToken);

  const response = await fetch(`${GMAIL_API}/messages?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    return {
      ok: false,
      ids: [],
      nextPageToken: null,
      resultSizeEstimate: null,
      status: response.status,
      error: `Gmail list faalde (${response.status}).`,
    };
  }
  const data = (await response.json().catch(() => null)) as {
    messages?: { id?: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  } | null;
  return {
    ok: true,
    ids: (data?.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id)),
    nextPageToken: data?.nextPageToken ?? null,
    resultSizeEstimate: typeof data?.resultSizeEstimate === "number" ? data.resultSizeEstimate : null,
  };
}
