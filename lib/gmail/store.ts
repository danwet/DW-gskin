import "server-only";

import type { InboundMessage } from "../agent/types";
import { dbClient } from "../supabase/db";
import { senderDisplayName, afzenderNaam } from "./fetch";

export type ImportPhase = "idle" | "importing" | "triaging" | "done" | "error";

export type ImportState = {
  userId: string;
  phase: ImportPhase;
  pageToken: string | null;
  importedCount: number;
  totalEstimate: number | null;
  importedThreads: number;
  triagedCount: number;
  lastError: string | null;
};

/** Platte tekst heeft geen HTML; deze markering voorkomt dat we hem elke ronde opnieuw ophalen. */
export const GEEN_HTML = "<!-- geen html -->";

type MessageRow = {
  message_id: string;
  thread_id: string;
  from_name: string;
  from_email: string;
  subject: string;
  snippet: string;
  body: string;
  body_html?: string | null;
  received_at: string;
  triaged_at?: string | null;
};

const LICHTE_BERICHT_KOLOMMEN =
  "message_id, thread_id, from_name, from_email, subject, snippet, body, received_at";

type ImportRow = {
  user_id: string;
  phase: ImportPhase;
  page_token: string | null;
  imported_count: number;
  total_estimate: number | null;
  imported_threads: number;
  triaged_count: number;
  last_error: string | null;
};

function rowToMessage(row: MessageRow): InboundMessage {
  return {
    id: row.message_id,
    threadId: row.thread_id,
    from: afzenderNaam(senderDisplayName(row.from_name, row.from_email), row.from_email, row.subject, row.body),
    fromEmail: row.from_email,
    subject: row.subject,
    snippet: row.snippet,
    body: row.body,
    bodyHtml: row.body_html && row.body_html !== GEEN_HTML ? row.body_html : undefined,
    receivedAt: row.received_at,
    link: `https://mail.google.com/mail/u/0/#inbox/${row.thread_id}`,
  };
}

export async function getImportState(userId: string): Promise<ImportState | null> {
  const supabase = await dbClient();
  const { data, error } = await supabase
    .from("dw_gmail_imports")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as ImportRow;
  return {
    userId: row.user_id,
    phase: row.phase,
    pageToken: row.page_token,
    importedCount: row.imported_count,
    totalEstimate: row.total_estimate,
    importedThreads: row.imported_threads,
    triagedCount: row.triaged_count,
    lastError: row.last_error,
  };
}

export async function startImport(userId: string): Promise<void> {
  const supabase = await dbClient();
  const { error } = await supabase.from("dw_gmail_imports").upsert(
    {
      user_id: userId,
      phase: "importing",
      page_token: null,
      imported_count: 0,
      total_estimate: null,
      imported_threads: 0,
      triaged_count: 0,
      last_error: null,
      started_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(`Importstatus kon niet worden opgeslagen: ${error.message} (${error.code ?? "?"})`);
}

export async function updateImportState(userId: string, patch: Partial<ImportState>): Promise<void> {
  const supabase = await dbClient();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.phase !== undefined) row.phase = patch.phase;
  if (patch.pageToken !== undefined) row.page_token = patch.pageToken;
  if (patch.importedCount !== undefined) row.imported_count = patch.importedCount;
  if (patch.totalEstimate !== undefined) row.total_estimate = patch.totalEstimate;
  if (patch.importedThreads !== undefined) row.imported_threads = patch.importedThreads;
  if (patch.triagedCount !== undefined) row.triaged_count = patch.triagedCount;
  if (patch.lastError !== undefined) row.last_error = patch.lastError;
  await supabase.from("dw_gmail_imports").update(row).eq("user_id", userId);
}

export async function clearMessages(userId: string): Promise<void> {
  const supabase = await dbClient();
  await supabase.from("dw_gmail_messages").delete().eq("user_id", userId);
}

/**
 * Knab zet meerdere losse incasso-opdrachten in één Gmail-thread (zelfde
 * onderwerp). Elk bericht is een eigen incasso en moet dus een eigen kaart en
 * tijdlijnpost krijgen: gebruik voor Knab de message-id als gesprekssleutel.
 */
function opslagThreadId(message: InboundMessage): string {
  const afzender = (message.fromEmail ?? "").trim().toLowerCase();
  const vanKnab = /@(?:[a-z0-9-]+\.)*knab\.nl$/.test(afzender);
  return vanKnab ? message.id : message.threadId ?? message.id;
}

/** Upserts a batch of messages and reports how many new threads it introduced. */
export async function saveMessages(
  userId: string,
  messages: InboundMessage[],
): Promise<{ saved: number; newMessages: number; newThreads: number }> {
  if (messages.length === 0) return { saved: 0, newMessages: 0, newThreads: 0 };
  const supabase = await dbClient();

  const threadIds = Array.from(new Set(messages.map(opslagThreadId)));
  const { data: existing } = await supabase
    .from("dw_gmail_messages")
    .select("message_id, thread_id")
    .eq("user_id", userId)
    .in("thread_id", threadIds);
  const knownThreads = new Set((existing ?? []).map((row) => (row as { thread_id: string }).thread_id));
  const knownMessages = new Set((existing ?? []).map((row) => (row as { message_id: string }).message_id));
  const newThreads = threadIds.filter((id) => !knownThreads.has(id)).length;
  const newMessages = messages.filter((message) => !knownMessages.has(message.id)).length;

  // Gmail pages can overlap when the mailbox changes mid-walk; a duplicate id
  // inside one upsert makes Postgres reject the whole batch.
  const seen = new Map<string, (typeof messages)[number]>();
  for (const message of messages) seen.set(message.id, message);

  const rows = [...seen.values()].map((message) => {
    // The popup renders the newsletter as it was sent, so keep the whole document.
    const html = sanitizeText(keepHeadAndTail(message.bodyHtml ?? "", 600_000));
    return {
      user_id: userId,
      message_id: message.id,
      thread_id: opslagThreadId(message),
      from_name: sanitizeText(message.from),
      from_email: sanitizeText(message.fromEmail),
      subject: sanitizeText(message.subject),
      snippet: sanitizeText(message.snippet),
      body: sanitizeText(message.body ?? "").slice(0, 20_000),
      body_html: html.trim() ? html : GEEN_HTML,
      received_at: message.receivedAt,
      imported_at: new Date().toISOString(),
    };
  });

  const { error } = await supabase
    .from("dw_gmail_messages")
    .upsert(rows, { onConflict: "user_id,message_id" });
  if (error) {
    // Keep the real reason: a generic message hid this for a long time.
    throw new Error(`Berichten konden niet worden opgeslagen: ${error.message}${error.details ? ` (${error.details})` : ""}`);
  }

  return { saved: messages.length, newMessages, newThreads };
}

/** Untriaged messages, newest first. Drives the resumable triage. */
export async function listUntriagedMessages(
  userId: string,
  limit = 200,
  ownerEmail?: string | null,
): Promise<InboundMessage[]> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select(LICHTE_BERICHT_KOLOMMEN)
    .eq("user_id", userId)
    .is("triaged_at", null)
    .order("received_at", { ascending: false })
    .limit(limit);
  // Eigen berichten worden hier niet weggefilterd: een mail die je jezelf
  // stuurt hoort gewoon een kaart te krijgen. Alleen onze eigen antwoorden in
  // een bestaand gesprek worden verderop overgeslagen.
  void ownerEmail;
  return ((data ?? []) as MessageRow[]).map(rowToMessage);
}

/** Marks a whole conversation as triaged so a resume never redoes it. */
export async function markThreadTriaged(userId: string, threadId: string): Promise<void> {
  const supabase = await dbClient();
  await supabase
    .from("dw_gmail_messages")
    .update({ triaged_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("thread_id", threadId)
    .is("triaged_at", null);
}

/** The newest messages, used to build the pending and assessed views. */
export async function listRecentMessages(userId: string, limit = 400): Promise<InboundMessage[]> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select(LICHTE_BERICHT_KOLOMMEN)
    .eq("user_id", userId)
    .order("received_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as MessageRow[]).map(rowToMessage);
}

export async function listThreadMessages(userId: string, threadId: string): Promise<InboundMessage[]> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select(LICHTE_BERICHT_KOLOMMEN)
    .eq("user_id", userId)
    .eq("thread_id", threadId)
    .order("received_at", { ascending: true });
  return ((data ?? []) as MessageRow[]).map(rowToMessage);
}

export type ThreadEnvelope = {
  message_id: string;
  thread_id: string;
  from_email: string | null;
  received_at: string;
};

/** Alleen afzender en tijd: genoeg om te zien of jij het laatste bericht stuurde. */
export async function listThreadEnvelopes(userId: string, threadId: string): Promise<ThreadEnvelope[]> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select("message_id, thread_id, from_email, received_at")
    .eq("user_id", userId)
    .eq("thread_id", threadId)
    .order("received_at", { ascending: true });
  return (data ?? []) as ThreadEnvelope[];
}

/** How many imported messages still await triage (exact count). */
export async function countUntriaged(userId: string): Promise<number> {
  const supabase = await dbClient();
  const { count } = await supabase
    .from("dw_gmail_messages")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("triaged_at", null);
  return count ?? 0;
}

/**
 * Postgres rejects NUL bytes in text columns, and PDF extraction produces them
 * for unmapped glyphs. Strip control characters, keep normal whitespace.
 */
export function sanitizeText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return (value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

/**
 * Long newsletters are capped to keep the database small — but the unsubscribe
 * link lives in the footer, so keep the tail as well as the head.
 */
export function keepHeadAndTail(html: string, limit = 40_000): string {
  if (!html || html.length <= limit) return html;
  const head = Math.floor(limit * 0.25);
  const tail = limit - head;
  return `${html.slice(0, head)}\n<!-- ingekort -->\n${html.slice(-tail)}`;
}

/** The full HTML of one stored message, for the popup preview. */
export async function storedMessageHtml(userId: string, messageId: string): Promise<string | null> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select("body_html")
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .maybeSingle();
  const row = data as { body_html?: string | null } | null;
  return row?.body_html ?? null;
}

/** Doorgestuurde berichtkop en -tekst uit de eigen opslag, zonder Gmail-API. */
export async function storedMessageForward(userId: string, messageId: string) {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select("from_name, from_email, subject, body, received_at")
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .maybeSingle();
  const row = data as { from_name?: string | null; from_email?: string | null; subject?: string | null; body?: string | null; received_at?: string | null } | null;
  if (!row?.body?.trim()) return null;
  const van = row.from_name && row.from_email ? `${row.from_name} <${row.from_email}>` : (row.from_email || row.from_name || "");
  return {
    onderwerp: row.subject ?? "",
    regels: [
      "---------- Doorgestuurd bericht ----------",
      van && "Van: " + van,
      row.received_at && "Datum: " + row.received_at,
      row.subject && "Onderwerp: " + row.subject,
    ].filter((regel): regel is string => Boolean(regel)),
    tekst: row.body.trim(),
  };
}

/** De tekstversie van een opgeslagen bericht. */
export async function storedMessageText(userId: string, messageId: string): Promise<string | null> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select("body")
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .maybeSingle();
  const row = data as { body?: string | null } | null;
  return row?.body ?? null;
}

export type StoredMessageKey = { message_id: string; thread_id: string };

/** Wie stuurde het laatste bericht van elke thread? Bepaalt of jij al antwoord gaf. */
export async function laatsteAfzenderPerThread(
  userId: string,
): Promise<Map<string, { fromEmail: string; receivedAt: string }>> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select("thread_id, from_email, received_at")
    .eq("user_id", userId)
    .order("received_at", { ascending: true });
  const laatste = new Map<string, { fromEmail: string; receivedAt: string }>();
  for (const row of (data ?? []) as { thread_id: string; from_email: string | null; received_at: string }[]) {
    // Oplopend gesorteerd: de laatste rij per thread wint.
    laatste.set(row.thread_id, { fromEmail: row.from_email ?? "", receivedAt: row.received_at });
  }
  return laatste;
}

export async function listStoredMessages(userId: string): Promise<StoredMessageKey[]> {
  const supabase = await dbClient();
  const { data } = await supabase.from("dw_gmail_messages").select("message_id, thread_id").eq("user_id", userId);
  return (data ?? []) as StoredMessageKey[];
}

/**
 * Deletes messages that no longer exist (or left the inbox) and returns the
 * conversations that ended up empty, so their cards can go too.
 */
export async function purgeMessages(
  userId: string,
  messageIds: string[],
  opts?: { doorGebruiker?: boolean },
): Promise<string[]> {
  if (!opts?.doorGebruiker) {
    console.warn("purgeMessages geweigerd: alleen de verwijderknop mag berichten wissen.", messageIds);
    return [];
  }
  if (messageIds.length === 0) return [];
  const supabase = await dbClient();

  const { data: rows } = await supabase
    .from("dw_gmail_messages")
    .select("thread_id")
    .eq("user_id", userId)
    .in("message_id", messageIds);
  const threads = Array.from(new Set((rows ?? []).map((row) => (row as { thread_id: string }).thread_id)));

  await supabase.from("dw_gmail_messages").delete().eq("user_id", userId).in("message_id", messageIds);
  if (threads.length === 0) return [];

  const { data: left } = await supabase
    .from("dw_gmail_messages")
    .select("thread_id")
    .eq("user_id", userId)
    .in("thread_id", threads);
  const stillThere = new Set((left ?? []).map((row) => (row as { thread_id: string }).thread_id));
  return threads.filter((threadId) => !stillThere.has(threadId));
}

export async function clearTriagedFlag(userId: string, threadId: string): Promise<void> {
  const supabase = await dbClient();
  await supabase
    .from("dw_gmail_messages")
    .update({ triaged_at: null })
    .eq("user_id", userId)
    .eq("thread_id", threadId);
}

/**
 * Berichten waarvan de HTML-inhoud ontbreekt. Bij het opslaan komt er een lege
 * string in te staan als er geen HTML was, dus null alléén is niet genoeg.
 */
export async function listMessagesWithoutHtml(userId: string, limit = 3): Promise<string[]> {
  const supabase = await dbClient();
  const { data } = await supabase
    .from("dw_gmail_messages")
    .select("message_id, body_html")
    .eq("user_id", userId)
    .order("received_at", { ascending: false })
    .limit(60);
  return ((data ?? []) as { message_id: string; body_html: string | null }[])
    .filter((row) => !(row.body_html ?? "").trim())
    .slice(0, limit)
    .map((row) => row.message_id);
}

/** Vult de HTML-inhoud van een bericht aan, of markeert dat er geen HTML is. */
export async function setMessageHtml(userId: string, messageId: string, html: string): Promise<void> {
  const supabase = await dbClient();
  const schoon = sanitizeText(keepHeadAndTail(html, 600_000));
  await supabase
    .from("dw_gmail_messages")
    .update({ body_html: schoon.trim() ? schoon : GEEN_HTML })
    .eq("user_id", userId)
    .eq("message_id", messageId);
}
