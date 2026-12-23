import "server-only";

import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { missingTableError, requireSupabase, supabaseReadJson, supabaseWriteJson } from "../supabase/kv";
import type { LastMailAction } from "./types";
import type { AgentMeta, MailAssessment, RunRecord } from "./types";
import { incassoKalenderdag, maakIncassogegevens, normaliseerIncasso, type VerwijderdeMail } from "./incasso";

/**
 * Wat we ooit zeker wisten van een mail: bedrag, IBAN, nummer, vervaldatum,
 * korte titel. Staat los van de beoordeling, zodat een nieuwe beoordeling die
 * velden niet kan wissen — ook niet als een oudere versie van de app schrijft.
 */
type MailFacts = {
  invoice?: Partial<NonNullable<MailAssessment["invoice"]>>;
  shortSubject?: string;
  shortSubjectVersion?: number;
  deadline?: string;
  footerStart?: string;
};

type AgentState = {
  assessments: Record<string, MailAssessment>;
  /** Verwijderde mails, als administratie (hooguit de laatste 100). */
  verwijderd?: Record<string, VerwijderdeMail>;
  /** User decisions, kept apart so indexing can never overwrite them. */
  userState: Record<string, UserMailState>;
  /** Bewaarde feiten per gesprek; vullen aan wat een beoordeling leeg laat. */
  mailFacts?: Record<string, MailFacts>;
  meta: AgentMeta;
};

const EMPTY_META: AgentMeta = {
  lastRunAt: null,
  lastSuccessfulRunAt: null,
  lastError: null,
  source: "fixtures",
  model: "rule",
  conversationsProcessed: 0,
  messagesSeen: 0,
  runs: [],
};

const LIGHT_STATUS_KEY = "agent:run-status";
const LIGHT_HIDDEN_KEY = "agent:hidden-messages";
const LIGHT_MAINTENANCE_KEY = "agent:maintenance";
const LIGHT_NOTIFICATIONS_KEY = "agent:notifications";

export type AgentRunStatus = {
  lastRunAt: string | null;
  lastSuccessfulRunAt: string | null;
  lastError: string | null;
};

function statusFromMeta(meta: Pick<AgentMeta, "lastRunAt" | "lastSuccessfulRunAt" | "lastError">): AgentRunStatus {
  return {
    lastRunAt: typeof meta.lastRunAt === "string" ? meta.lastRunAt : null,
    lastSuccessfulRunAt: typeof meta.lastSuccessfulRunAt === "string" ? meta.lastSuccessfulRunAt : null,
    lastError: typeof meta.lastError === "string" ? meta.lastError : null,
  };
}

/** Klein statusdocument, zodat de poll niet de hele 167 KB agent-state leest. */
export async function readAgentRunStatus(): Promise<AgentRunStatus | null> {
  if (directoryOverride !== null) {
    const state = await readStateFromFile();
    return statusFromMeta(state.meta);
  }
  const doc = await supabaseReadJson("dw_user_state", "user_id", LIGHT_STATUS_KEY).catch(() => ({ ok: false as const }));
  if (!doc.ok || !doc.value || typeof doc.value !== "object") return null;
  const raw = doc.value as Partial<AgentRunStatus>;
  return {
    lastRunAt: typeof raw.lastRunAt === "string" ? raw.lastRunAt : null,
    lastSuccessfulRunAt: typeof raw.lastSuccessfulRunAt === "string" ? raw.lastSuccessfulRunAt : null,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
  };
}

export async function writeAgentRunStatus(meta: AgentRunStatus): Promise<void> {
  if (directoryOverride !== null) return;
  await supabaseWriteJson("dw_user_state", "user_id", LIGHT_STATUS_KEY, statusFromMeta(meta));
}

/** Stempelt de starttijd licht, zonder de volledige 167 KB state te lezen/schrijven. */
export async function markAgentRunStarted(at: string): Promise<void> {
  if (directoryOverride !== null) {
    await updateMeta({ lastRunAt: at });
    return;
  }
  const current = await readAgentRunStatus().catch(() => null);
  await writeAgentRunStatus({
    lastRunAt: at,
    lastSuccessfulRunAt: current?.lastSuccessfulRunAt ?? null,
    lastError: current?.lastError ?? null,
  });
}

/** Verborgen bericht-id's horen niet in de 167 KB state thuis; dit is één kleine rij. */
export async function readHiddenMessageIds(): Promise<string[]> {
  if (directoryOverride !== null) {
    const state = await readStateFromFile();
    return state.meta.hiddenMessageIds ?? [];
  }
  const doc = await supabaseReadJson("dw_user_state", "user_id", LIGHT_HIDDEN_KEY).catch(() => ({ ok: false as const }));
  if (doc.ok && Array.isArray(doc.value)) {
    return doc.value.filter((id): id is string => typeof id === "string");
  }
  // Migratiepad: bestaande verborgen ids staan nog in de volledige state.
  const meta = await readMeta();
  const ids = meta.hiddenMessageIds ?? [];
  await writeHiddenMessageIds(ids).catch(() => undefined);
  return ids;
}

export async function writeHiddenMessageIds(ids: string[]): Promise<void> {
  if (directoryOverride !== null) return;
  await supabaseWriteJson("dw_user_state", "user_id", LIGHT_HIDDEN_KEY, ids.slice(-500));
}

/** Zware onderhoudsrondes (reconcile, backfills, heals) hoeven niet elke 15 min. */
export async function isMaintenanceDue(intervalMs = 60 * 60 * 1000): Promise<boolean> {
  if (directoryOverride !== null) return true;
  const doc = await supabaseReadJson("dw_user_state", "user_id", LIGHT_MAINTENANCE_KEY).catch(() => ({ ok: false as const }));
  const at = doc.ok && doc.value && typeof doc.value === "object"
    ? (doc.value as { at?: unknown }).at
    : null;
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) return true;
  return Date.now() - Date.parse(at) >= intervalMs;
}

export async function markMaintenanceDone(at = new Date().toISOString()): Promise<void> {
  if (directoryOverride !== null) return;
  await supabaseWriteJson("dw_user_state", "user_id", LIGHT_MAINTENANCE_KEY, { at });
}

let directoryOverride: string | null = null;

export function setAgentStoreDirectoryForTests(dir: string | null) {
  directoryOverride = dir;
}

function directory() {
  return directoryOverride ?? path.join(process.cwd(), "data", "agent");
}

function stateFile() {
  return path.join(directory(), "state.json");
}

let lock: Promise<unknown> = Promise.resolve();

function withLock<T>(task: () => Promise<T>): Promise<T> {
  const run = lock.then(task, task);
  lock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Everything the user decides about a mail. Indexing never touches this. */
export type UserMailState = {
  handledByUser?: boolean;
  handledAt?: string;
  declaration?: "none" | "pending" | "declared";
  savedAt?: string;
  archivedAt?: string;
  paidAt?: string;
  sentAt?: string;
  discardedDraftMessageId?: string;
  snoozedUntil?: string;
  snoozedTier?: "later" | "info";
};

/** Applies the user layer on top of a freshly indexed assessment. */
function withUserState(item: MailAssessment, user?: UserMailState): MailAssessment {
  if (!user) return item;
  if (item.sourceMessageId && user.discardedDraftMessageId === item.sourceMessageId) {
    item = { ...item, draftReply: undefined };
    if (item.proposal?.action === "reply") delete item.proposal;
    const antwoord = item.classification === "reply_needed" || item.classification === "waiting" ||
      /^(?:beantwoord|antwoord|reageer|wacht(?:en)? op (?:een )?antwoord|stuur (?:een )?(?:reactie|antwoord))\b/i.test(item.nextAction);
    if (antwoord && !item.invoice && !item.incasso) {
      item = { ...item, classification: "info", tier: "hoeft_niet", nextAction: "Ter informatie",
        preparedAction: undefined, priorityReason: "Geen antwoord nodig.", deadline: null,
        needsAttention: false, attentionReason: undefined };
    }
  }

  // Is er ná jouw afhandeling een nieuw bericht binnengekomen, dan geldt die
  // afhandeling niet meer. Zonder deze controle blijft zo'n kaart voor altijd
  // onzichtbaar, want de sync ziet hem als "al beoordeeld" en doet niets.
  const laatsteBericht = Date.parse(item.receivedAt ?? "");
  const markeringen = [user.handledAt, user.archivedAt, user.savedAt]
    .map((waarde) => Date.parse(waarde ?? ""))
    .filter(Number.isFinite);
  const afgehandeldOp = markeringen.length ? Math.max(...markeringen) : NaN;
  const verouderd =
    Number.isFinite(laatsteBericht) &&
    Number.isFinite(afgehandeldOp) &&
    afgehandeldOp < laatsteBericht;

  if (verouderd) {
    return {
      ...item,
      needsAttention: true,
      attentionReason: item.attentionReason ?? "Nieuw bericht in dit gesprek.",
    };
  }

  return {
    ...item,
    ...(user.handledByUser !== undefined ? { handledByUser: user.handledByUser } : {}),
    ...(user.handledAt ? { handledAt: user.handledAt } : {}),
    ...(user.declaration ? { declaration: user.declaration } : {}),
    ...(user.savedAt ? { savedAt: user.savedAt } : {}),
    ...(user.archivedAt ? { archivedAt: user.archivedAt } : {}),
    ...(user.paidAt ? { paidAt: user.paidAt } : {}),
    ...(user.sentAt ? { sentAt: user.sentAt } : {}),
    ...(user.snoozedUntil ? { snoozedUntil: user.snoozedUntil } : {}),
    ...(user.snoozedTier ? { snoozedTier: user.snoozedTier } : {}),
  };
}

function parseState(raw: unknown): AgentState {
  const parsed = (raw ?? {}) as Partial<AgentState>;
  const assessments: Record<string, MailAssessment> = {};
  if (parsed.assessments && typeof parsed.assessments === "object") {
    for (const [key, value] of Object.entries(parsed.assessments)) {
      if (value && typeof value === "object") assessments[key] = value as MailAssessment;
    }
  }
  const userState: Record<string, UserMailState> = {};
  if (parsed.userState && typeof parsed.userState === "object") {
    for (const [key, value] of Object.entries(parsed.userState)) {
      if (value && typeof value === "object") userState[key] = value as UserMailState;
    }
  }
  const mailFacts: Record<string, MailFacts> = {};
  if (parsed.mailFacts && typeof parsed.mailFacts === "object") {
    for (const [key, value] of Object.entries(parsed.mailFacts)) {
      if (value && typeof value === "object") mailFacts[key] = value as MailFacts;
    }
  }
  const verwijderd: Record<string, VerwijderdeMail> = {};
  if (parsed.verwijderd && typeof parsed.verwijderd === "object") {
    for (const [key, value] of Object.entries(parsed.verwijderd)) {
      if (value && typeof value === "object") verwijderd[key] = value as VerwijderdeMail;
    }
  }
  return {
    assessments,
    userState,
    verwijderd,
    mailFacts,
    meta: parsed.meta ? { ...EMPTY_META, ...parsed.meta } : { ...EMPTY_META },
  };
}

async function readStateFromFile(): Promise<AgentState> {
  try {
    const raw = await readFile(stateFile(), "utf8");
    return parseState(JSON.parse(raw));
  } catch {
    return { assessments: {}, userState: {}, meta: { ...EMPTY_META } };
  }
}

async function writeStateToFile(state: AgentState): Promise<void> {
  try {
    const folder = directory();
    await mkdir(folder, { recursive: true });
    const target = stateFile();
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(state), "utf8");
    await rename(temp, target);
  } catch {
    // Read-only filesystems (e.g. Vercel without Supabase) should not crash the request.
  }
}

async function readState(): Promise<AgentState> {
  // The verification harness sets an explicit directory; everything else must use Supabase.
  if (directoryOverride !== null) return readStateFromFile();
  requireSupabase();
  const doc = await supabaseReadJson("dw_agent_state", "id", "singleton");
  if (!doc.ok) throw missingTableError("dw_agent_state");
  return parseState(doc.value);
}

async function writeState(state: AgentState): Promise<void> {
  if (directoryOverride !== null) {
    await writeStateToFile(state);
    return;
  }
  requireSupabase();
  const written = await supabaseWriteJson("dw_agent_state", "id", "singleton", state);
  if (!written) throw missingTableError("dw_agent_state");
}

/**
 * Vult een kaart aan met wat we eerder zeker wisten. Zo herstelt een bedrag of
 * korte titel zichzelf, ook als een beoordeling (of een oudere versie van de
 * app) het veld leeg heeft achtergelaten.
 */
export function metFeiten(item: MailAssessment, feiten: MailFacts | undefined): MailAssessment {
  if (!feiten) return item;
  const samengevoegd: MailAssessment = { ...item };
  if (feiten.invoice) {
    const huidig = samengevoegd.invoice;
    const gevuld = { ...(huidig ?? {}), ...zonderLeeg(feiten.invoice) };
    for (const [veld, waarde] of Object.entries(huidig ?? {})) {
      if (waarde !== undefined && waarde !== null && waarde !== "") (gevuld as Record<string, unknown>)[veld] = waarde;
    }
    samengevoegd.invoice = gevuld as MailAssessment["invoice"];
  }
  if (!samengevoegd.invoice?.paymentRequest && !samengevoegd.shortSubject && feiten.shortSubject) {
    samengevoegd.shortSubject = feiten.shortSubject;
    samengevoegd.shortSubjectVersion = feiten.shortSubjectVersion;
  }
  // Alleen werk dat nog bij jou ligt erft een eerder gevonden datum; een
  // afgeronde of informatieve kaart hoort geen deadline-pil te houden.
  if (!samengevoegd.footerStart && feiten.footerStart) {
    samengevoegd.footerStart = feiten.footerStart;
  }
  if (
    !samengevoegd.deadline &&
    feiten.deadline &&
    samengevoegd.classification !== "info" &&
    samengevoegd.classification !== "waiting"
  ) {
    samengevoegd.deadline = feiten.deadline;
  }
  return samengevoegd;
}

function zonderLeeg<T extends object>(bron: T | undefined): Partial<T> {
  const uit: Record<string, unknown> = {};
  for (const [veld, waarde] of Object.entries(bron ?? {})) {
    if (waarde !== undefined && waarde !== null && waarde !== "") uit[veld] = waarde;
  }
  return uit as Partial<T>;
}

export function readAssessments(): Promise<MailAssessment[]> {
  return withLock(async () => {
    const state = await readState();
    return Object.values(state.assessments).map((item) =>
      normaliseerIncasso(withUserState(metFeiten(item, state.mailFacts?.[item.conversationId]), state.userState?.[item.conversationId])),
    );
  });
}

export function readAssessment(conversationId: string): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    return item ? withUserState(item, state.userState?.[conversationId]) : null;
  });
}

/** Finds an existing invoice (mail or scan) that matches the same invoice number, or supplier + number. */
export function findInvoiceDuplicate(supplier: string, invoiceNumber: string): Promise<MailAssessment | null> {
  return withLock(async () => {
    const number = invoiceNumber.trim().toLowerCase();
    if (!number) return null;
    const supplierNorm = supplier.trim().toLowerCase();
    const state = await readState();
    for (const raw of Object.values(state.assessments)) {
      const item = withUserState(raw, state.userState?.[raw.conversationId]);
      if (!item.invoice) continue;
      const itemNumber = (item.invoice.invoiceNumber ?? "").trim().toLowerCase();
      if (itemNumber && itemNumber === number) return item;
      const itemSupplier = (item.invoice.supplier ?? item.from ?? "").trim().toLowerCase();
      if (supplierNorm && itemSupplier && itemNumber === number && itemSupplier === supplierNorm) return item;
    }
    return null;
  });
}

/** Attaches a scan (and its owner) to an already-existing invoice, without creating a duplicate. */
export function attachScanToAssessment(
  conversationId: string,
  scan: { scanFileName: string; scanFilePath: string; scanMime: string; ownerId?: string },
): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    existing.source = "scan";
    existing.scanFileName = scan.scanFileName;
    existing.scanFilePath = scan.scanFilePath;
    existing.scanMime = scan.scanMime;
    if (scan.ownerId) existing.ownerId = scan.ownerId;
    existing.updatedAt = new Date().toISOString();
    await writeState(state);
    return existing;
  });
}

/** Assessments and meta from a single read, for the inbox first paint. */
export function restoreAssessment(item: MailAssessment): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    state.assessments[item.conversationId] = item;
    if (state.verwijderd) delete state.verwijderd[item.conversationId];
    await writeState(state);
  });
}

/** Puts the declaration and handled state back to what they were. */
export function revertDeclaration(
  conversationId: string,
  previous: { declaration?: "none" | "pending" | "declared"; handledByUser?: boolean; handledAt?: string },
): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const user = (state.userState[conversationId] ??= {});
    if (previous.declaration) user.declaration = previous.declaration;
    else delete user.declaration;
    if (previous.handledByUser) user.handledByUser = true;
    else delete user.handledByUser;
    if (previous.handledAt) user.handledAt = previous.handledAt;
    else delete user.handledAt;
    await writeState(state);
  });
}

/** Heropen een Gmail-archief zonder afzonderlijke betaal- of bewaaracties te wissen. */
export function unarchiveConversation(conversationId: string): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const user = state.userState[conversationId];
    if (!user) return;
    const actie = state.meta.lastAction;
    const laatstGearchiveerd = actie?.action === "archive" && actie.conversationId === conversationId
      ? actie.at : undefined;
    const archiefMoment = user.archivedAt ?? laatstGearchiveerd;
    if (!archiefMoment) return;
    // De archiefactie wordt vlak vóór het opruimen vastgelegd. Bij een
    // ouder, half hersteld record kan die tweede tijdstempel iets later zijn.
    const naArchief = Date.parse(user.handledAt ?? "") - Date.parse(archiefMoment);
    const restVanArchief = !user.archivedAt && !!laatstGearchiveerd && !actie?.assessment?.handledByUser &&
      naArchief >= 0 && naArchief <= 60_000;
    if ((user.handledAt === archiefMoment || restVanArchief) && user.handledByUser && !user.paidAt && user.declaration !== "declared") {
      delete user.handledByUser;
      delete user.handledAt;
    }
    delete user.archivedAt;
    await writeState(state);
  });
}

/** Onthoudt dat er een antwoord van jou in deze threads staat. */
export function setUserReplied(conversationIds: string[], value: boolean): Promise<void> {
  if (conversationIds.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    for (const id of conversationIds) {
      const item = state.assessments[id];
      if (!item || Boolean(item.userReplied) === value) continue;
      if (value) item.userReplied = true;
      else delete item.userReplied;
      changed = true;
    }
    if (changed) await writeState(state);
  });
}

export function markArchivedByAgent(conversationIds: string[], verwachteBronnen?: ReadonlyMap<string, string>): Promise<void> {
  if (conversationIds.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    const now = new Date().toISOString();
    let changed = false;
    for (const id of conversationIds) {
      const item = state.assessments[id];
      if (!item || (verwachteBronnen && item.sourceMessageId !== verwachteBronnen.get(id))) continue;
      const user = (state.userState[id] ??= {});
      if (!user.archivedAt) {
        user.archivedAt = now;
        changed = true;
      }
    }
    if (changed) await writeState(state);
  });
}

/** Writes the undo record before Gmail is touched, so a restore is always possible. */
export function recordMailAction(snapshot: LastMailAction): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    state.meta.lastAction = snapshot;
    await writeState(state);
  });
}

export function clearMailAction(): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    if (!state.meta.lastAction) return;
    state.meta.lastAction = null;
    await writeState(state);
  });
}

export function applyArchiveCleanup(opts: {
  conversationId: string;
  action: "archive" | "trash";
  messageIds: string[];
  /** Skip the undo snapshot when it was already written up front. */
  keepSnapshot?: boolean;
  assessment?: MailAssessment;
}): Promise<void> {
  return withLock(async () => {
    const state = await readState();

    if (!opts.keepSnapshot) {
      state.meta.lastAction = {
        conversationId: opts.conversationId,
        action: opts.action,
        messageIds: opts.messageIds,
        assessment: opts.assessment,
        at: new Date().toISOString(),
      };
    }

    // Drop this card and every other card that points at the same messages.
    const targets = new Set<string>([opts.conversationId]);
    for (const [key, item] of Object.entries(state.assessments)) {
      if (item.sourceMessageId && opts.messageIds.includes(item.sourceMessageId)) targets.add(key);
    }
    const now = new Date().toISOString();
    for (const key of targets) {
      if (opts.action === "trash") {
        // Verwijderd is verwijderd: de kaart gaat weg. Alleen een korte regel
        // blijft staan, zodat je onder Verwerkt terugziet wat je verwijderde.
        const kaart = state.assessments[key];
        if (kaart) {
          const item = normaliseerIncasso(withUserState(metFeiten(kaart, state.mailFacts?.[key]), state.userState[key]));
          const archief = (state.verwijderd ??= {});
          archief[key] = {
            conversationId: key,
            from: kaart.from ?? "",
            subject: kaart.subject ?? "",
            shortSubject: kaart.shortSubject,
            at: now,
            incasso: maakIncassogegevens(item, now),
          };
          // Bewaar oudere incassogegevens zolang de afschrijving nog gepland staat.
          const sleutels = Object.keys(archief).sort((a, b) => Date.parse(archief[b].at) - Date.parse(archief[a].at));
          const vandaag = incassoKalenderdag(new Date(now));
          for (const oud of sleutels.slice(100)) {
            const incasso = archief[oud].incasso;
            if (!incasso || (incasso.datum < vandaag && Date.parse(now) - Date.parse(incasso.verwerktOp) >= 86_400_000)) {
              delete archief[oud];
            }
          }
        }
        delete state.assessments[key];
        delete state.userState[key];
        continue;
      }
      // Archiveren is afhandelen: de kaart blijft bestaan zodat hij onder
      // Afgehandeld zichtbaar is, maar valt uit het Focus-overzicht.
      const user = (state.userState[key] ??= {});
      user.archivedAt = user.archivedAt ?? now;
      user.handledByUser = true;
      user.handledAt = user.handledAt ?? now;
    }

    await writeState(state);
  });
}

/**
 * Verwijdert kaarten. Mag ALLEEN vanaf een expliciete gebruikersactie (de
 * verwijderknop) worden aangeroepen; elke andere aanroep wordt geweigerd, zodat
 * een sync of opruimronde nooit een mail kan wissen.
 */
export function removeAssessments(
  conversationIds: string[],
  opts?: { doorGebruiker?: boolean },
): Promise<void> {
  if (!opts?.doorGebruiker) {
    console.warn("removeAssessments geweigerd: alleen de verwijderknop mag kaarten wissen.", conversationIds);
    return Promise.resolve();
  }
  if (conversationIds.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    for (const id of conversationIds) {
      if (state.assessments[id]) {
        delete state.assessments[id];
        changed = true;
      }
    }
    for (const id of conversationIds) delete state.userState[id];
    if (changed) await writeState(state);
  });
}

function verzamelVerwijderd(state: AgentState): { lijst: VerwijderdeMail[]; aangevuld: boolean } {
  const verwijderd = Object.values(state.verwijderd ?? {});
  const nu = new Date();
  const vandaag = incassoKalenderdag(nu);
  const laatste = state.meta.lastAction;
  let aangevuld = false;
  for (const mail of verwijderd) {
    if (mail.incasso || state.assessments[mail.conversationId]) continue;
    const oud = laatste?.action === "trash" && laatste.conversationId === mail.conversationId ? laatste.assessment : undefined;
    // Oudere versies verwijderden de kaart, maar bewaarden de factuurfeiten en
    // soms het undo-snapshot. Herstel alleen een aantoonbaar geplande incasso.
    const basis: MailAssessment = oud ?? {
      conversationId: mail.conversationId, from: mail.from, fromEmail: "", subject: mail.subject,
      sourceMessageId: "", receivedAt: mail.at, updatedAt: mail.at,
      classification: "info", nextAction: "", priorityReason: "",
    };
    const incasso = maakIncassogegevens(normaliseerIncasso(metFeiten(basis, state.mailFacts?.[mail.conversationId])), mail.at);
    if (incasso && (incasso.datum >= vandaag || nu.getTime() - Date.parse(incasso.verwerktOp) < 86_400_000)) {
      mail.incasso = incasso;
      aangevuld = true;
    }
  }
  return { lijst: verwijderd.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), aangevuld };
}

export function readStateOnce(): Promise<{
  assessments: MailAssessment[];
  meta: AgentMeta;
  mailFacts?: Record<string, MailFacts>;
  verwijderd: VerwijderdeMail[];
}> {
  return withLock(async () => {
    const state = await readState();
    const { lijst: verwijderd, aangevuld } = verzamelVerwijderd(state);
    if (aangevuld) await writeState(state);
    // Same merge as readAssessments: the route that builds the inbox uses this,
    // dus ook de bewaarde feiten erover heen.
    return {
      assessments: Object.values(state.assessments).map((item) =>
        withUserState(metFeiten(item, state.mailFacts?.[item.conversationId]), state.userState?.[item.conversationId]),
      ),
      meta: state.meta,
      mailFacts: state.mailFacts,
      verwijderd,
    };
  });
}

/** De mails die je zelf hebt verwijderd (administratie voor Verwerkt). */
export function readDeletedMails(): Promise<VerwijderdeMail[]> {
  return withLock(async () => {
    const state = await readState();
    const { lijst, aangevuld } = verzamelVerwijderd(state);
    if (aangevuld) await writeState(state);
    return lijst;
  });
}

export function readMeta(): Promise<AgentMeta> {
  return withLock(async () => (await readState()).meta);
}

/**
 * Merge the latest successful assessment per conversation. Repeated runs never
 * create duplicate cards; a failed run simply never reaches this function, so
 * prior assessments stay untouched.
 */
export async function upsertAssessments(updates: MailAssessment[]): Promise<MailAssessment[]> {
  const nieuweBerichten: string[] = [];
  const next = await withLock(async () => {
    const state = await readState();
    const next: MailAssessment[] = [];
    for (const update of updates) {
      const existing = state.assessments[update.conversationId];
      // Eerst de feiten veiligstellen: wat we nu weten mag nooit meer weg.
      if (update.invoice || update.shortSubject || update.deadline || update.footerStart) {
        const feiten = (state.mailFacts ??= {})[update.conversationId] ?? {};
        if (update.invoice) {
          feiten.invoice = { ...(feiten.invoice ?? {}), ...zonderLeeg(update.invoice) };
        }
        if (update.shortSubject) {
          feiten.shortSubject = update.shortSubject;
          feiten.shortSubjectVersion = update.shortSubjectVersion;
        }
        if (update.deadline) feiten.deadline = update.deadline;
        if (update.footerStart) feiten.footerStart = update.footerStart;
        state.mailFacts[update.conversationId] = feiten;
      }
      if (existing) {
        const isNewMessage = update.sourceMessageId !== existing.sourceMessageId;
        if (isNewMessage) nieuweBerichten.push(update.conversationId);

        // Only a genuine change counts: the previous status must differ.
        const today = new Date().toLocaleDateString("sv-SE");
        const changes = state.meta.dailyChanges?.date === today
          ? state.meta.dailyChanges
          : { date: today, orderStatus: 0, paymentStatus: 0 };
        let touched = false;

        const prevOrder = existing.shipment?.status;
        const nextOrder = update.shipment?.status;
        if (prevOrder && nextOrder && prevOrder !== nextOrder) {
          changes.orderStatus += 1;
          touched = true;
        }
        const prevPay = existing.invoice?.paymentStatus;
        const nextPay = update.invoice?.paymentStatus;
        // Alleen een echte betaling telt: "onbekend" dat opnieuw "onbekend"
        // wordt (of heen en weer schommelt tussen onbekend en open) is geen
        // bijgewerkte betaalstatus. Zo telt dezelfde factuur nooit twee keer.
        if (nextPay === "paid_confirmed" && prevPay !== "paid_confirmed") {
          changes.paymentStatus += 1;
          touched = true;
        }
        if (touched) state.meta.dailyChanges = changes;
        // Een herbeoordeling mag nooit gegevens wissen die we al hadden: een
        // herinnering zonder bedrag in de mail liet eerder het bedrag en de
        // IBAN van de kaart verdwijnen. Velden die de nieuwe beoordeling leeg
        // laat, houden dus hun oude waarde.
        if (existing.invoice) {
          const samen = { ...existing.invoice, ...(update.invoice ?? {}) };
          const velden = [
            "supplier",
            "invoiceNumber",
            "amount",
            "currency",
            "iban",
            "dueDate",
            "reference",
            "overtreding",
            "korteOvertreding",
            "kenteken",
            "paymentAdvice",
            "unreadAttachment",
          ] as const;
          for (const veld of velden) {
            const nieuw = update.invoice?.[veld];
            if ((nieuw === undefined || nieuw === null || nieuw === "") && existing.invoice[veld] !== undefined) {
              (samen as Record<string, unknown>)[veld] = existing.invoice[veld];
            }
          }
          // "onbekend" is geen nieuwe informatie: een bevestigde status blijft.
          samen.paymentStatus =
            update.invoice?.paymentStatus && update.invoice.paymentStatus !== "unknown"
              ? update.invoice.paymentStatus
              : existing.invoice.paymentStatus;
          update.invoice = samen;
        } else if (!update.invoice && existing.invoice) {
          update.invoice = existing.invoice;
        }
        // Een betaling die je zelf deed overleeft een herbeoordeling: anders
        // verdwijnt "betaald vandaag" uit de dagteller.
        if (!update.paidAt && existing.paidAt) {
          update.paidAt = existing.paidAt;
          if (update.invoice && existing.invoice?.paymentStatus === "paid_confirmed") {
            update.invoice.paymentStatus = "paid_confirmed";
          }
        }
        // Een declaratie is administratie van jou en overleeft een
        // herbeoordeling: anders verdwijnt de kaart uit Declareren zodra de
        // agent de mail opnieuw beoordeelt.
        if (!update.declaration && existing.declaration) {
          update.declaration = existing.declaration;
        }
        // Een herbeoordeling mag een eerder gemaakte korte titel niet wissen:
        // anders valt een kaart terug op het lange originele onderwerp.
        if (!update.shortSubject && existing.shortSubject) {
          update.shortSubject = existing.shortSubject;
          update.shortSubjectVersion = existing.shortSubjectVersion;
        }
        if (!update.footerStart && existing.footerStart) {
          update.footerStart = existing.footerStart;
        }
        // User decisions live in their own layer, so nothing to copy here.
        if (!isNewMessage) {
          update.needsAttention = existing.needsAttention;
          update.attentionReason = existing.attentionReason;
        } else if (state.userState[update.conversationId]?.handledByUser) {
          // A new message in a conversation the user had handled deserves a nudge.
          update.needsAttention = true;
          update.attentionReason = update.attentionReason ?? "Nieuw bericht in dit gesprek.";
        } else if (existing.handledByUser) {
          update.needsAttention = true;
          update.attentionReason = update.attentionReason ?? "Nieuw bericht in dit gesprek.";
        }

        // Komt er een nieuw bericht in een gesprek dat jij al had afgehandeld,
        // gearchiveerd of bewaard, dan is die oude afhandeling niet meer geldig:
        // de kaart moet terug in de lijst staan, anders verdwijnt een nieuwe
        // reactie stil in Bewaard.
        if (isNewMessage) {
          const user = (state.userState[update.conversationId] ??= {});
          if (user.handledByUser || user.archivedAt || user.savedAt) {
            delete user.handledByUser;
            delete user.handledAt;
            delete user.archivedAt;
            delete user.savedAt;
            update.needsAttention = true;
            update.attentionReason = update.attentionReason ?? "Nieuw bericht in dit gesprek.";
          }
        }
      }
      state.assessments[update.conversationId] = update;
      next.push(update);
    }
    await writeState(state);
    return next;
  });
  // Een nieuw antwoord in een gesprek dat je al gelezen had, moet weer
  // ongelezen kunnen worden. Dat staat in de lichte notificatierij, dus doen
  // we het pas na de lock van de grote state.
  if (nieuweBerichten.length > 0) {
    try {
      const notif = await readNotificationState();
      if (notif.read.some((id) => nieuweBerichten.includes(id))) {
        await writeNotificationState({ read: notif.read.filter((id) => !nieuweBerichten.includes(id)) });
      }
    } catch {
      // Een mislukte lees-stand mag de beoordeling niet tegenhouden.
    }
  }
  return next;
}

export function markHandled(conversationId: string, handled: boolean): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    const user = (state.userState[conversationId] ??= {});
    const wasHandled = Boolean(user.handledByUser);
    user.handledByUser = handled;
    user.handledAt = handled ? new Date().toISOString() : undefined;

    // Betaald telt hier niet mee: afvinken of archiveren is geen betaling. Dat
    // gebeurt in markInvoicePaid, wanneer je echt op Betaald klikt.
    if (handled) {
      existing.needsAttention = false;
      existing.attentionReason = undefined;
    }
    await writeState(state);
    return withUserState(existing, user);
  });
}

/**
 * Markeert een factuur als betaald (of maakt dat ongedaan). Dit is het enige
 * moment waarop de dagteller "facturen betaald" omhoog gaat.
 */
export function markInvoicePaid(conversationId: string, paid: boolean): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    const nu = new Date().toISOString();
    const wasPaid = Boolean(existing.paidAt);
    const user = (state.userState[conversationId] ??= {});

    if (paid === wasPaid) return withUserState(existing, user);

    if (paid) {
      existing.paidAt = nu;
      if (existing.invoice) existing.invoice.paymentStatus = "paid_confirmed";
      user.handledByUser = true;
      user.handledAt = user.handledAt ?? nu;

      // Eén betaling dekt alle mails over dezelfde factuur: de oorspronkelijke
      // factuur en eventuele herinneringen mogen mee gearchiveerd worden. Ze
      // gelden niet als aparte betaling; het telt dus als één betaling.
      const factuurNummer = (existing.invoice?.invoiceNumber ?? "").trim();
      if (factuurNummer) {
        for (const [id, ander] of Object.entries(state.assessments)) {
          if (id === conversationId) continue;
          if ((ander.invoice?.invoiceNumber ?? "").trim() !== factuurNummer) continue;
          const anderGebruiker = (state.userState[id] ??= {});
          anderGebruiker.archivedAt = anderGebruiker.archivedAt ?? nu;
          anderGebruiker.handledByUser = true;
          anderGebruiker.handledAt = anderGebruiker.handledAt ?? nu;
          ander.needsAttention = false;
          ander.attentionReason = undefined;
        }
      }
    } else {
      delete existing.paidAt;
      if (existing.invoice) existing.invoice.paymentStatus = "unknown";
    }

    if (existing.invoice) {
      const today = new Date().toLocaleDateString("sv-SE");
      const daily = state.meta.dailyPaid?.date === today ? state.meta.dailyPaid : { date: today, count: 0 };
      daily.count = Math.max(0, daily.count + (paid ? 1 : -1));
      state.meta.dailyPaid = daily;
    }

    await writeState(state);
    return withUserState(existing, user);
  });
}

export function discardDraft(conversationId: string, messageId: string) {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    if (!item || !messageId || item.sourceMessageId !== messageId || item.sentAt) return null;
    const user = (state.userState[conversationId] ??= {});
    user.discardedDraftMessageId = messageId;
    delete item.draftReply;
    await writeState(state);
    return withUserState(metFeiten(item, state.mailFacts?.[conversationId]), user);
  });
}

export function saveDraft(conversationId: string, draftReply: string): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    delete state.userState[conversationId]?.discardedDraftMessageId;
    existing.draftReply = draftReply;
    await writeState(state);
    return existing;
  });
}

export function snoozeConversation(
  conversationId: string,
  until: string | null,
  tier?: "later" | "info" | null,
): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    const user = (state.userState[conversationId] ??= {});
    user.snoozedUntil = until ?? undefined;
    user.snoozedTier = until ? tier ?? undefined : undefined;
    await writeState(state);
    return withUserState(existing, user);
  });
}

export function setUnsubscribeStatus(
  conversationId: string,
  status: "sending" | "sent" | "error",
  message?: string,
): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    existing.unsubscribe = { ...(existing.unsubscribe ?? { kind: "manual" }), status, message };
    existing.updatedAt = new Date().toISOString();
    await writeState(state);
    return existing;
  });
}

export function saveConversation(conversationId: string, saved: boolean): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    const user = (state.userState[conversationId] ??= {});
    if (saved) user.savedAt = new Date().toISOString();
    else delete user.savedAt;
    await writeState(state);
    return withUserState(existing, user);
  });
}

/** Onthoudt dat deze berichten bewust uit de inbox verdwenen. */
export function rememberHiddenMessages(ids: string[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    const huidig = new Set(state.meta.hiddenMessageIds ?? []);
    for (const id of ids) huidig.add(id);
    // Alleen de recente onthouden: ouder dan dit komt toch niet meer binnen.
    state.meta.hiddenMessageIds = [...huidig].slice(-500);
    await writeState(state);
    await writeHiddenMessageIds(state.meta.hiddenMessageIds).catch(() => undefined);
  });
}

/** Een bericht kwam terug in de inbox: niet langer verborgen. */
export function forgetHiddenMessages(ids: string[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    const weg = new Set(ids);
    state.meta.hiddenMessageIds = (state.meta.hiddenMessageIds ?? []).filter((id) => !weg.has(id));
    await writeState(state);
    await writeHiddenMessageIds(state.meta.hiddenMessageIds).catch(() => undefined);
  });
}

/** Bewaaroordeel van het model: is het gesprek klaar of wacht er nog actie? */
export function setSavedVerdict(
  conversationId: string,
  verdict: { stopped: boolean; reason?: string; at: string } | null,
): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    if (!item) return;
    if (verdict) item.savedVerdict = verdict;
    else delete item.savedVerdict;
    await writeState(state);
  });
}

export function setDeclaration(
  conversationId: string,
  declaration: "none" | "pending" | "declared" | null,
): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    const user = (state.userState[conversationId] ??= {});

    // Declaring leaves the mail where it is, so it needs its own undo record.
    state.meta.lastAction = {
      conversationId,
      action: "declare",
      previous: {
        declaration: user.declaration,
        handledByUser: user.handledByUser,
        handledAt: user.handledAt,
      },
      assessment: withUserState(existing, user),
      at: new Date().toISOString(),
    };

    if (declaration) user.declaration = declaration;
    else delete user.declaration;
    await writeState(state);
    return withUserState(existing, user);
  });
}

/** Stores which order each shipment mail belongs to, in one write. */
export function setOrderKeys(keys: Record<string, string>): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    for (const [conversationId, orderKey] of Object.entries(keys)) {
      const item = state.assessments[conversationId];
      if (!item?.shipment) continue;
      if (item.shipment.orderKey === orderKey) continue;
      item.shipment.orderKey = orderKey;
      changed = true;
    }
    if (changed) await writeState(state);
  });
}

export function markSent(conversationId: string): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const existing = state.assessments[conversationId];
    if (!existing) return null;
    const now = new Date().toISOString();
    const today = new Date().toLocaleDateString("sv-SE");
    const daily = state.meta.dailyAnswered?.date === today ? state.meta.dailyAnswered : { date: today, count: 0 };
    if (!existing.sentAt) daily.count += 1;
    state.meta.dailyAnswered = daily;

    // Sent is a user decision, so it belongs in their layer.
    const user = (state.userState[conversationId] ??= {});
    user.sentAt = now;
    user.handledByUser = true;
    user.handledAt = now;
    existing.needsAttention = false;
    existing.attentionReason = undefined;
    await writeState(state);
    return withUserState(existing, user);
  });
}

export function appendRun(record: RunRecord): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const runs = [record, ...(state.meta.runs ?? [])].slice(0, 100);
    state.meta.runs = runs;
    await writeState(state);
  });
}

export function updateMeta(patch: Partial<AgentMeta>): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    state.meta = { ...state.meta, ...patch };
    await writeState(state);
    if (directoryOverride === null && ("lastRunAt" in patch || "lastSuccessfulRunAt" in patch || "lastError" in patch)) {
      await writeAgentRunStatus(statusFromMeta(state.meta)).catch(() => undefined);
    }
  });
}

/** Werkt meta en het runlog in één keer bij: één state-read en één state-write. */
export function recordRun(metaPatch: Partial<AgentMeta>, record: RunRecord): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    state.meta = { ...state.meta, ...metaPatch };
    state.meta.runs = [record, ...(state.meta.runs ?? [])].slice(0, 100);
    await writeState(state);
    if (directoryOverride === null) {
      await writeAgentRunStatus(statusFromMeta(state.meta)).catch(() => undefined);
    }
  });
}

/** Korte onderwerpregel voor op de kaart, met de versie van de regels erbij. */
export function setShortSubject(conversationId: string, shortSubject: string, version: number): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    if (!item) return;
    if (item.shortSubject === shortSubject && item.shortSubjectVersion === version) return;
    item.shortSubject = shortSubject;
    item.shortSubjectVersion = version;
    await writeState(state);
  });
}

/** Vult de uiterste betaaldatum aan op een bestaande factuurkaart. */
/** Zet een andere uiterste datum op een kaart. */
/**
 * Meerdere kaarten in één keer bijwerken: één keer lezen, één keer schrijven.
 * De herstelrondes deden dit per kaart, en elke kaart betekende een volledige
 * lees- en schrijfactie van het hele statusdocument.
 */
export type DeadlineWijziging = { conversationId: string; deadline: string; version: number };

export function setAssessmentDeadlines(wijzigingen: DeadlineWijziging[]): Promise<void> {
  if (wijzigingen.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    for (const { conversationId, deadline, version } of wijzigingen) {
      const item = state.assessments[conversationId];
      if (!item) continue;
      if (item.deadline === deadline && item.deadlineVersion === version) continue;
      item.deadline = deadline;
      item.deadlineVersion = version;
      changed = true;
    }
    if (changed) await writeState(state);
  });
}

export type TaalWijziging = {
  conversationId: string;
  nextAction: string;
  priorityReason: string;
  impact?: string;
  version: number;
};

export function setAssessmentTalen(wijzigingen: TaalWijziging[]): Promise<void> {
  if (wijzigingen.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    for (const w of wijzigingen) {
      const item = state.assessments[w.conversationId];
      if (!item) continue;
      item.nextAction = w.nextAction;
      item.priorityReason = w.priorityReason;
      item.impact = w.impact;
      item.languageVersion = w.version;
      changed = true;
    }
    if (changed) await writeState(state);
  });
}

export type TegenpartijWijziging = {
  conversationId: string;
  /** Alleen gezet als er echt een andere partij gevonden is. */
  from?: string;
  fromEmail?: string;
  gecontroleerd: boolean;
};

export function setAssessmentTegenpartijen(wijzigingen: TegenpartijWijziging[]): Promise<void> {
  if (wijzigingen.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    const nu = new Date().toISOString();
    for (const w of wijzigingen) {
      const item = state.assessments[w.conversationId];
      if (!item) continue;
      if (w.from && w.fromEmail) {
        item.from = w.from;
        item.fromEmail = w.fromEmail;
        changed = true;
      }
      if (w.gecontroleerd) {
        item.counterpartyCheckedAt = nu;
        changed = true;
      }
    }
    if (changed) await writeState(state);
  });
}


/**
 * Iemand heeft na jouw antwoord weer geschreven: dan wacht er een persoon op
 * jou. Dat is reply_needed en hoort bij "moet", ongeacht wat het model vond.
 */
export function markReplyNeeded(conversationIds: string[]): Promise<void> {
  if (conversationIds.length === 0) return Promise.resolve();
  return withLock(async () => {
    const state = await readState();
    let changed = false;
    for (const id of conversationIds) {
      const item = state.assessments[id];
      if (!item) continue;
      if (item.classification === "info") continue;
      if (item.classification === "reply_needed" && item.tier === "moet") continue;
      item.classification = "reply_needed";
      item.tier = "moet";
      changed = true;
    }
    if (changed) await writeState(state);
  });
}




/**
 * Kaarten waar de beoordeling en de indeling elkaar tegenspreken: werk dat bij
 * jou ligt hoort niet in "hoeft niet" en niet op "Geen actie". Geen modelcall
 * nodig, dit is een consistentie-regel.
 */
export async function corrigeerTegenstrijdigheden(): Promise<number> {
  return withLock(async () => {
    const state = await readState();
    let aangepast = 0;
    const INCASSO =
      /automatische incasso|sepa[\s-]?incasso|incassomachtiging|schrijven (het bedrag|wij) .{0,40}af|wordt automatisch afgeschreven|je hoeft niets te doen/i;

    for (const item of Object.values(state.assessments)) {
      // Geld dat automatisch wordt afgeschreven is geen betaling die jij moet
      // doen: geen betaalactie, geen deadline, en niet in "moet".
      if (INCASSO.test(`${item.subject ?? ""} ${item.body ?? ""}`) && item.invoice) {
        if (item.classification === "action_needed" || item.classification === "reply_needed") {
          item.classification = "waiting";
          item.tier = "mag";
          delete item.deadline;
          if (/betaal/i.test(item.nextAction ?? "")) item.nextAction = "Controleer afschrijving";
          aangepast += 1;
        }
        continue;
      }
      if (item.classification !== "action_needed" && item.classification !== "reply_needed") continue;
      const leeg = /^\s*(geen actie|no action|niets te doen|niets|none)\s*[.!]?\s*$/i.test(item.nextAction ?? "");
      const verkeerdeTier = item.tier === "hoeft_niet";
      if (!leeg && !verkeerdeTier) continue;
      if (leeg) item.nextAction = "Beoordeel deze mail.";
      if (verkeerdeTier) item.tier = "mag";
      aangepast += 1;
    }
    if (aangepast > 0) await writeState(state);
    return aangepast;
  });
}

/** Herstel ontbrekende betaalgegevens alleen zolang dezelfde beoordeling actief is. */
export function herstelBetaalverzoek(
  vorige: MailAssessment,
  patch: Pick<MailAssessment, "invoice" | "nextAction" | "tier" | "deadline" | "deadlineIsEstimate" | "draftReply" | "shortSubject">,
): Promise<boolean> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[vorige.conversationId];
    if (!item || item.invoice || item.updatedAt !== vorige.updatedAt) return false;
    state.assessments[vorige.conversationId] = { ...item, ...patch };
    await writeState(state);
    return true;
  });
}

/** Herstel één assessment zonder wijzigingen van de gebruiker te overschrijven. */
export function herstelAssessment(
  vorige: MailAssessment,
  patch: Partial<MailAssessment>,
): Promise<boolean> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[vorige.conversationId];
    if (!item || item.updatedAt !== vorige.updatedAt) return false;
    state.assessments[vorige.conversationId] = { ...item, ...patch, updatedAt: new Date().toISOString() };
    if (patch.invoice) {
      const feiten = (state.mailFacts ??= {})[vorige.conversationId] ?? {};
      feiten.invoice = { ...(feiten.invoice ?? {}), ...zonderLeeg(patch.invoice) };
      state.mailFacts[vorige.conversationId] = feiten;
    }
    await writeState(state);
    return true;
  });
}

/** Vul een incasso aan met ontbrekende crediteur-, bedrag- of datumgegevens uit de bronmail. */
export function herstelIncasso(
  vorige: MailAssessment,
  patch: Pick<MailAssessment, "invoice" | "incassoDate" | "incasso" | "classification" | "nextAction" | "tier">,
): Promise<boolean> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[vorige.conversationId];
    if (!item || !item.incasso || item.updatedAt !== vorige.updatedAt) return false;
    const invoice = {
      ...(item.invoice ?? {}),
      ...(patch.invoice ?? {}),
      paymentStatus: patch.invoice?.paymentStatus ?? item.invoice?.paymentStatus ?? "unknown" as const,
    };
    state.assessments[vorige.conversationId] = {
      ...item, ...patch,
      invoice: Object.keys(invoice).length ? invoice : item.invoice,
    };
    if (Object.keys(invoice).length) {
      const feiten = (state.mailFacts ??= {})[vorige.conversationId] ?? {};
      feiten.invoice = { ...(feiten.invoice ?? {}), ...zonderLeeg(invoice) };
      state.mailFacts[vorige.conversationId] = feiten;
    }
    await writeState(state);
    return true;
  });
}

export function setInvoiceDueDate(
  conversationId: string,
  dueDate: string,
  tier?: "moet" | "mag" | "hoeft_niet",
): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    if (!item?.invoice || (item.invoice.dueDate === dueDate && (!item.incasso || item.incassoDate === dueDate))) return;
    item.invoice.dueDate = dueDate;
    if (item.incasso) {
      item.incassoDate = dueDate;
      const feiten = state.mailFacts?.[conversationId];
      if (feiten?.invoice) feiten.invoice.dueDate = dueDate;
    }
    if (tier) item.tier = tier;
    await writeState(state);
  });
}

/**
 * Vult de factuurregels en btw aan. Gebruikt wanneer een oude scan geen
 * regels had opgeslagen: de informatie mag bij het beoordelen niet ontbreken.
 */
export function setInvoiceDetails(
  conversationId: string,
  lines: { description: string; amount?: number }[],
  vat?: number,
): Promise<MailAssessment | null> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    if (!item?.invoice) return null;
    if (lines.length > 0) item.invoice.lines = lines;
    if (vat != null) item.invoice.vat = vat;
    item.updatedAt = new Date().toISOString();
    await writeState(state);
    return item;
  });
}

/** Zet alleen het urgentie-oordeel van het model op een bestaande kaart. */
export function setAssessmentTier(conversationId: string, tier: "moet" | "mag" | "hoeft_niet"): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    const item = state.assessments[conversationId];
    if (!item || item.tier === tier) return;
    item.tier = tier;
    await writeState(state);
  });
}

function parseNotificationState(stored: unknown): { since: string | null; read: string[] } {
  const raw = (stored && typeof stored === "object" ? stored : {}) as { since?: unknown; read?: unknown };
  return {
    since: typeof raw.since === "string" ? raw.since : null,
    read: Array.isArray(raw.read) ? raw.read.filter((id): id is string => typeof id === "string").slice(-500) : [],
  };
}

/** Leest de gelezen-status van de notificaties uit de kleine rij, niet uit de 167 KB state. */
export async function readNotificationState(): Promise<{ since: string | null; read: string[] }> {
  if (directoryOverride !== null) return parseNotificationState((await readStateFromFile()).meta.notifications);
  const doc = await supabaseReadJson("dw_user_state", "user_id", LIGHT_NOTIFICATIONS_KEY).catch(() => ({ ok: false as const }));
  if (doc.ok && doc.value && typeof doc.value === "object") return parseNotificationState(doc.value);
  // Migratiepad: bestaande stand staat nog in de volledige state.
  const legacy = parseNotificationState((await readState()).meta.notifications);
  await supabaseWriteJson("dw_user_state", "user_id", LIGHT_NOTIFICATIONS_KEY, legacy).catch(() => undefined);
  return legacy;
}

/** Schrijft de gelezen-status weg, zodat elk apparaat hetzelfde bolletje ziet. */
export async function writeNotificationState(next: {
  since?: string | null;
  read?: string[];
}): Promise<void> {
  if (directoryOverride !== null) {
    return withLock(async () => {
      const state = await readState();
      const current = state.meta.notifications ?? { since: null, read: [] };
      state.meta.notifications = {
        since: next.since !== undefined ? next.since : current.since,
        read: (next.read !== undefined ? next.read : current.read).slice(-500),
      };
      await writeState(state);
    });
  }
  const current = await readNotificationState();
  await supabaseWriteJson("dw_user_state", "user_id", LIGHT_NOTIFICATIONS_KEY, {
    since: next.since !== undefined ? next.since : current.since,
    // Bewaar alleen de laatste 500, anders groeit dit voor altijd door.
    read: (next.read !== undefined ? next.read : current.read).slice(-500),
  });
}

/** Clears everything; used by the verification harness to start from a clean slate. */
export function resetAgentStore(): Promise<void> {
  return withLock(async () => {
    await writeState({ assessments: {}, userState: {}, meta: { ...EMPTY_META } });
  });
}

/**
 * Records that something tried to start a run without the right secret. Without
 * this a wrong Supabase header looks exactly like "the cron does not run".
 */
export async function noteCronRejected(detail?: {
  hadHeader: boolean;
  headerScheme: string | null;
  headerLength: number;
  hadKey: boolean;
  keyLength: number;
  method?: string;
  presentedLength?: number;
  presentedHash?: string;
  expectedHash?: string;
  expectedLength?: number;
}): Promise<void> {
  await withLock(async () => {
    const state = await readState();
    const last = state.meta.cronRejectedAt ? Date.parse(state.meta.cronRejectedAt) : 0;
    // Throttle: no more than one write every two minutes.
    if (Date.now() - last < 2 * 60 * 1000) return;
    const at = new Date().toISOString();
    state.meta.cronRejectedAt = at;
    state.meta.cronRejectedCount = (state.meta.cronRejectedCount ?? 0) + 1;
    state.meta.cronReject = detail ? { at, ...detail } : null;
    await writeState(state);
  });
}
