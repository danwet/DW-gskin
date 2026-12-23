import { leesMailGeheugen } from "@/lib/agent/mail-geheugen";
import { pasMailGeheugenToe, type MailGeheugen } from "@/lib/agent/mail-voorkeur";
import { isVerlopenIncasso, magIncassoArchiveren, normaliseerIncasso } from "@/lib/agent/incasso";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  discardDraft,
  markArchivedByAgent,
  markHandled,
  markInvoicePaid,
  metFeiten,
  readMeta,
  readStateOnce,
  saveConversation,
  setDeclaration,
  snoozeConversation,
} from "@/lib/agent/store";
import { loadAgentConfig } from "@/lib/agent/config";
import { gmailConfigured, resolveMailSource } from "@/lib/agent/mail-source";
import { healInvoiceDueDates, herstelZuivereIncassos } from "@/lib/agent/invoice-heal";
import { herstelValseZendingen } from "@/lib/agent/shipment-heal";
import { herstelDienstwaarschuwingen } from "@/lib/agent/kwaliteit";
import { herstelTermijnDeadlines } from "@/lib/agent/deadline-heal";
import { judgeSavedConversation } from "@/lib/agent/saved-verdict";
import { runMailAgent } from "@/lib/agent/pipeline";
import type { MailAssessment } from "@/lib/agent/types";
import { resolveGmailConnection } from "@/lib/gmail/connection";
import { vulTegenpartij, herstelGeneriekeAfzenders } from "@/lib/agent/tegenpartij";
import { herstelTegenpartijen } from "@/lib/agent/counterparty-heal";
import { gmailRefreshTokenState } from "@/lib/gmail/connection";
import { refreshGoogleAccessToken } from "@/lib/google-token";
import { getSyncProgress, type SyncProgress } from "@/lib/gmail/sync";
import { archiveGmailMessage, markGmailMessageRead } from "@/lib/gmail/actions";
import { laatsteAfzenderPerThread, listStoredMessages } from "@/lib/gmail/store";
import { meldInboxWijziging } from "@/lib/realtime";
import { magItemZien } from "@/lib/eigenaar";

export const dynamic = "force-dynamic";

export type PendingItem = {
  conversationId: string;
  subject: string;
  from: string;
  fromEmail: string;
  receivedAt: string;
  snippet: string;
  messages: number;
};

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();

  try {
    // Everything independent of the source is fetched in parallel: this route
    // is on the critical path of the first paint.
    const [config, connection, stateDoc, progress, geheugen] = await Promise.all([
      loadAgentConfig(),
      resolveGmailConnection(user.id, user.email).catch(() => null),
      readStateOnce(),
      getSyncProgress(user.id).catch(() => ({
        phase: "idle" as const,
        imported: 0,
        total: null,
        threadsImported: 0,
        triaged: 0,
        pending: 0,
        lastError: null,
      })),
      leesMailGeheugen(user.id).catch((): MailGeheugen => ({ voorkeuren: [], correcties: {} })),
    ]);
    const meta = stateDoc.meta;
    const bevestigdeVoorbeelden = stateDoc.assessments.filter(item =>
      (item.handledAt || item.archivedAt || item.savedAt) &&
      Object.hasOwn(geheugen.correcties, item.conversationId) &&
      geheugen.correcties[item.conversationId].bericht === item.sourceMessageId,
    ).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

    const connectionUsable = connection?.status === "connected";
    const legacyGmail = gmailConfigured(config);
    const gmailReady = connectionUsable || legacyGmail;
    // A linked account always wins over test data, even while it needs a reconnect.
    const source = resolveMailSource(config, Boolean(connection) || legacyGmail);
    const provider = config.providers[config.defaultProvider];
    const model = provider?.apiKey ? provider.model || config.defaultProvider : "rule";
    const gmailEmail = connection?.email ?? null;

    if (source === "gmail") {
      if (!gmailReady) {
        return Response.json({
          items: [],
          pending: [],
          progress: null,
          meta,
          model: "rule",
          gmail: connection
            ? { email: connection.email, status: connection.status, scopes: connection.scopes, connectedAt: connection.connectedAt }
            : null,
          error: connection
            ? `De Gmail-koppeling van ${connection.email} is verlopen of ingetrokken. Koppel opnieuw bij Instellingen → Verbindingen.`
            : "Gmail is nog niet gekoppeld. Koppel Gmail bij Instellingen → Verbindingen.",
        });
      }

      // Live Gmail-assessments, plus de papieren facturen die je zelf scant: die
      // hebben geen mailbox en vielen daardoor eerder buiten de lijst.
      const raw = stateDoc.assessments.filter(
        (item) => (item.mailbox === "gmail" || item.source === "scan") && magItemZien(item, user),
      );
      // Een factuur zonder uiterste betaaldatum haalt zijn datum hier uit de
      // opgeslagen mail, zodat de kaart op eigen gegevens wordt ingedeeld.
      // Eerst de bewaarde feiten erover heen: een eerdere beoordeling mag nooit
      // een bedrag of korte titel uit beeld laten verdwijnen.
      const metBewaard = raw.map((item) => metFeiten(item, stateDoc.mailFacts?.[item.conversationId]));
      let items = await herstelZuivereIncassos(user.id, await healInvoiceDueDates(user.id, metBewaard));
      items = await herstelValseZendingen(user.id, items).catch(() => items);
      // Een postbus als afzender ("Solliciteren") wordt het bedrijf uit de
      // onderwerpregel of handtekening, zonder op een sync te wachten.
      await herstelGeneriekeAfzenders(user.id, items).catch(() => undefined);
      // Verzonnen +3-dagen-datums vervangen door de echte termijn uit de mail.
      await herstelTermijnDeadlines(user.id, items).catch(() => undefined);

      // De afzenderkolom toont altijd de andere partij. Voor kaarten waar je
      // eigen naam op staat halen we het gesprek bij Gmail op en zetten we het
      // meteen goed, zodat de lijst niet op een sync hoeft te wachten.
      let gmailRefreshToken: string | null = null;
      const tokenState = await gmailRefreshTokenState(user.id).catch(() => null);
      if (connection && tokenState?.ok) {
        const token = await refreshGoogleAccessToken(tokenState.token).catch(() => null);
        if (token) {
          gmailRefreshToken = tokenState.token;
          await herstelTegenpartijen(user.id, token.access_token, connection.email, items, 3).catch(
            () => 0,
          );
        }
      }

      const metTegenpartij = await vulTegenpartij(user.id, items, connection?.email);
      await herstelDienstwaarschuwingen(metTegenpartij).catch(() => 0);

      // Een geplande automatische incasso is een mededeling: hij staat op de
      // tijdlijn en hoort daarna uit de Gmail-inbox te verdwijnen. Doe dit
      // meteen bij het laden als de Gmail-toegang beschikbaar is, zodat het
      // niet hoeft te wachten op de volgende syncronde.
      const nu = new Date().toISOString();
      const gmailBerichten = gmailRefreshToken ? await listStoredMessages(user.id).catch(() => []) : [];
      const archiveerIncassomail = async (conversationId: string, bronId?: string): Promise<boolean> => {
        if (!gmailRefreshToken) return false;
        const ids = new Set(
          gmailBerichten.filter((row) => row.thread_id === conversationId).map((row) => row.message_id),
        );
        if (bronId) ids.add(bronId);
        if (ids.size === 0) return false;
        for (const id of ids) {
          await markGmailMessageRead(gmailRefreshToken, id).catch(() => null);
          const resultaat = await archiveGmailMessage(gmailRefreshToken, id).catch(() => null);
          if (!resultaat?.ok) return false;
        }
        return true;
      };
      const gearchiveerdeIncassos: MailAssessment[] = [];
      if (gmailRefreshToken) {
        for (const item of metTegenpartij) {
          if (item.mailbox !== "gmail" || item.archivedAt) continue;
          if (!magIncassoArchiveren(normaliseerIncasso(item))) continue;
          if (!(await archiveerIncassomail(item.conversationId, item.sourceMessageId))) continue;
          item.archivedAt = nu;
          gearchiveerdeIncassos.push(item);
        }
      }
      if (gearchiveerdeIncassos.length > 0) {
        await markArchivedByAgent(gearchiveerdeIncassos.map(item => item.conversationId));
      }

      // Een incasso is een mededeling: valt hij van de tijdlijn, dan hoort de
      // mail niet terug in Overig maar wordt hij gearchiveerd.
      const verlopenIncassos: MailAssessment[] = [];
      for (const item of metTegenpartij) {
        if (item.archivedAt) continue;
        const genormaliseerd = normaliseerIncasso(pasMailGeheugenToe(item, geheugen, bevestigdeVoorbeelden));
        if (!isVerlopenIncasso(genormaliseerd)) continue;
        if (item.mailbox === "gmail") {
          if (!(await archiveerIncassomail(item.conversationId, genormaliseerd.sourceMessageId || item.sourceMessageId))) continue;
        }
        item.archivedAt = nu;
        verlopenIncassos.push(item);
      }
      if (verlopenIncassos.length > 0) {
        await markArchivedByAgent(verlopenIncassos.map(item => item.conversationId));
      }

      // Eén betaling dekt alle mails over dezelfde factuur: is de factuur (of
      // een herinnering erover) betaald, dan horen de originele factuur en
      // eerdere herinneringen met hetzelfde factuurnummer ook gearchiveerd te
      // zijn. Repareer dat hier, zodat er geen losse mail blijft staan.
      const betaaldPerFactuur = new Map<string, string>();
      for (const item of metTegenpartij) {
        const nummer = (item.invoice?.invoiceNumber ?? "").trim();
        if (!nummer) continue;
        if (!item.paidAt && item.invoice?.paymentStatus !== "paid_confirmed") continue;
        const moment = item.paidAt ?? item.handledAt ?? item.archivedAt ?? new Date().toISOString();
        const eerder = betaaldPerFactuur.get(nummer);
        if (!eerder || Date.parse(moment) > Date.parse(eerder)) betaaldPerFactuur.set(nummer, moment);
      }
      const meeTeArchiveren: string[] = [];
      if (betaaldPerFactuur.size > 0) {
        for (const item of metTegenpartij) {
          const nummer = (item.invoice?.invoiceNumber ?? "").trim();
          if (!nummer || !betaaldPerFactuur.has(nummer) || item.archivedAt) continue;
          item.archivedAt = betaaldPerFactuur.get(nummer)!;
          item.handledByUser = true;
          item.handledAt = item.handledAt ?? item.archivedAt;
          meeTeArchiveren.push(item.conversationId);
        }
        if (meeTeArchiveren.length > 0) await markArchivedByAgent(meeTeArchiveren);
      }

      // Is jouw bericht het laatste in de thread, dan is de mail afgehandeld:
      // de kaart verdwijnt meteen uit Focus en staat onder Afgehandeld. Het
      // archiveren in Gmail volgt bij de volgende sync; komt er daarna weer een
      // bericht van de ander, dan valt de kaart terug in Focus.
      const laatsteBericht = await laatsteAfzenderPerThread(user.id).catch(() => null);
      if (laatsteBericht) {
        for (const item of metTegenpartij) {
          if (item.archivedAt || item.savedAt || item.handledByUser) continue;
          const laatste = laatsteBericht.get(item.conversationId);
          if (!laatste) continue;
          if (laatste.fromEmail.trim().toLowerCase() !== user.email) continue;
          item.archivedAt = laatste.receivedAt;
          item.userReplied = true;
        }
      }

      return Response.json({
        items: metTegenpartij.map(item => normaliseerIncasso(pasMailGeheugenToe(item, geheugen, bevestigdeVoorbeelden))),
        verwijderd: stateDoc.verwijderd,
        pending: [],
        progress,
        meta,
        model,
        gmail: connection,
        undoable: Boolean(meta.lastAction),
      });
    }

    // Fixtures: seed the demo data on first use when the store has never run.
    if (!meta.lastRunAt) {
      await runMailAgent();
    }

    const latestMeta = meta;
    // Test data only: anything assessed from a linked Gmail account stays out.
    const rawItems = stateDoc.assessments.filter((item) => item.mailbox !== "gmail" && magItemZien(item, user));
    const items = rawItems.map(item => normaliseerIncasso(pasMailGeheugenToe(item, geheugen)));
    await herstelDienstwaarschuwingen(items).catch(() => 0);
    return Response.json({
      items,
      verwijderd: stateDoc.verwijderd,
      pending: [],
      progress: null,
      meta: latestMeta,
      model,
      gmail: connection,
      undoable: Boolean(latestMeta.lastAction),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Inbox kon niet worden geladen.";
    return Response.json({ error: message }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as {
    conversationId?: string;
    sourceMessageId?: string;
    handled?: boolean;
    snoozedUntil?: string | null;
    snoozedTier?: "later" | "info" | null;
    declaration?: string;
    saved?: boolean;
    paid?: boolean;
    action?: string;
    until?: string | null;
    tier?: "later" | "info" | null;
  } | null;

  const conversationId = body?.conversationId?.trim();
  if (!conversationId) return Response.json({ error: "Ongeldig verzoek." }, { status: 400 });

  const snoozeUntil = body?.snoozedUntil !== undefined ? body.snoozedUntil : body?.until;
  const snoozeTier = body?.snoozedTier ?? body?.tier ?? null;

  try {
    let item: MailAssessment | null = null;
    if (body?.action === "discardDraft") {
      item = await discardDraft(conversationId, body.sourceMessageId ?? "");
      if (!item) return Response.json({ error: "Het bericht is gewijzigd. Open de mail opnieuw." }, { status: 409 });
    } else if (body?.action === "snooze" || snoozeUntil !== undefined) {
      item = await snoozeConversation(conversationId, snoozeUntil ?? null, snoozeTier);
    } else if (body?.paid !== undefined) {
      item = await markInvoicePaid(conversationId, Boolean(body.paid));
    } else if (body?.handled !== undefined) {
      item = await markHandled(conversationId, Boolean(body.handled));
    } else if (body?.declaration !== undefined) {
      item = await setDeclaration(conversationId, body.declaration as "none" | "pending" | "declared");
    } else if (body?.saved !== undefined) {
      item = await saveConversation(conversationId, Boolean(body.saved));
      // Bij bewaren bepaalt het model of het gesprek klaar is of dat er nog
      // iets wacht; de pil op de kaart laat dat zien.
      if (body.saved) {
        const judged = await judgeSavedConversation(user.id, conversationId).catch(() => false);
        if (judged) {
          const state = await readStateOnce();
          item = state.assessments.find((entry) => entry.conversationId === conversationId) ?? item;
        }
      }
    } else {
      return Response.json({ error: "Onbekende actie." }, { status: 400 });
    }
    // Hand the counters back with the mutation so the panel updates at once
    // instead of waiting for the next full load.
    const [meta, geheugen] = await Promise.all([
      readMeta().catch(() => null), leesMailGeheugen(user.id).catch(() => null),
    ]);
    // Andere apparaten met dezelfde inbox laten verversen.
    void meldInboxWijziging();
    return Response.json({ ok: true, item: item && geheugen ? pasMailGeheugenToe(item, geheugen) : item, meta: meta ?? undefined });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Actie mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}
