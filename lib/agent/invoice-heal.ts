import "server-only";

import { listThreadMessages } from "../gmail/store";
import {
  betaalverzoekActie, betaalverzoekUitMail, dueDateFromInvoiceText,
  extractAttachmentText, invoiceFromAttachmentText, withInvoiceAmount,
} from "./build";
import { herstelAssessment, herstelBetaalverzoek, herstelIncasso, readAssessments, setInvoiceDueDate } from "./store";
import { bevatLeesdocumentenBijIncasso, incassoFeitenUitMail, isOnvoorwaardelijkeIncasso, meldtIncassoRuim } from "./incasso";
import { invoiceTier } from "./invoice-tier";
import type { MailAssessment } from "./types";


/**
 * Herstelt bestaande kaarten die een expliciete incassomededeling ("Je hoeft
 * niets te doen" + automatische afschrijving) ten onrechte als factuur zagen.
 * De kaart wordt daarna waiting/"Incasso" en kan door de sync op de tijdlijn
 * worden gezet en gearchiveerd.
 */
export async function herstelZuivereIncassos(
  userId: string,
  items?: MailAssessment[],
): Promise<MailAssessment[]> {
  const huidig = items ?? await readAssessments();
  const kandidaten = huidig
    .filter(item =>
      item.mailbox === "gmail" &&
      !item.incasso && !item.archivedAt && !item.handledAt && !item.handledByUser &&
      !item.paidAt && !item.savedAt && !item.focusCorrectie &&
      item.invoice?.paymentStatus !== "paid_confirmed" &&
      Date.now() - Date.parse(item.receivedAt ?? "") < 30 * 86_400_000 &&
      /factuur|rekening|incasso|afschr|betaal|bedrag|niets te doen/i.test(
        [item.subject, item.shortSubject, item.nextAction, item.priorityReason, item.impact].join("\n"),
      ),
    )
    .sort((a, b) => Date.parse(b.receivedAt ?? "") - Date.parse(a.receivedAt ?? ""))
    .slice(0, 8);
  if (kandidaten.length === 0) return huidig;

  const patches = new Map<string, MailAssessment>();
  for (const item of kandidaten) {
    try {
      const berichten = await listThreadMessages(userId, item.conversationId);
      const bron = berichten.find(bericht => bericht.id === item.sourceMessageId) ?? berichten.at(-1);
      const tekst = [item.subject, bron?.subject, bron?.snippet, bron?.body].filter(Boolean).join("\n");
      // Het model koos al waiting/"Incasso", maar de regelmatige incassovlag
      // bleef uit (bijv. omdat de incasso pas in een PDF-bijlage staat).
      // Alleen kaarten zonder factuurgegevens: met een factuur regelt
      // normaliseerIncasso de incassovlag via invoice.dueDate al.
      const modelIncasso = item.classification === "waiting" && /^\s*incasso\b/i.test(item.nextAction ?? "") && !item.invoice;
      if (!bron || !(isOnvoorwaardelijkeIncasso(tekst) || (modelIncasso && meldtIncassoRuim(tekst)))) continue;
      const referentie = bron.receivedAt && Number.isFinite(Date.parse(bron.receivedAt))
        ? new Date(bron.receivedAt)
        : item.receivedAt && Number.isFinite(Date.parse(item.receivedAt)) ? new Date(item.receivedAt) : new Date();
      const feiten = incassoFeitenUitMail(tekst, referentie);
      const datum = feiten.datum ?? item.incassoDate;
      const supplier = feiten.leverancier ?? item.invoice?.supplier ?? item.from ?? bron.from ?? undefined;
      const amount = item.invoice?.amount ?? feiten.bedrag;
      const currency = item.invoice?.currency ?? feiten.valuta ?? (amount != null ? "EUR" : undefined);
      if (!datum && amount == null) continue;
      const invoice = {
        ...(item.invoice ?? {}),
        supplier,
        amount,
        currency,
        dueDate: datum ?? item.invoice?.dueDate,
        paymentStatus: item.invoice?.paymentStatus ?? "unknown" as const,
        paymentAdvice: "Je hoeft niets te doen; automatisch afgeschreven",
      } satisfies NonNullable<MailAssessment["invoice"]>;
      if (!/\d/.test(invoice.invoiceNumber ?? "")) delete invoice.invoiceNumber;
      const patch: Partial<MailAssessment> = {
        classification: "waiting",
        tier: "mag",
        nextAction: "Incasso",
        incasso: true,
        incassoDate: datum,
        deadline: undefined,
        deadlineIsEstimate: undefined,
        draftReply: undefined,
        inboxLaten: bevatLeesdocumentenBijIncasso(tekst) || undefined,
        invoice,
      };
      if (await herstelAssessment(item, patch)) patches.set(item.conversationId, { ...item, ...patch });
    } catch {
      // Volgende keer opnieuw.
    }
  }
  return patches.size ? huidig.map(item => patches.get(item.conversationId) ?? item) : huidig;
}

/**
 * Een factuur zonder uiterste betaaldatum kan niet beoordeeld worden: dan is er
 * niets om 'dichtbij' aan af te meten. Deze stap haalt de datum alsnog uit de
 * opgeslagen mail, zodat de kaart op zijn eigen gegevens in Moet of Mag valt —
 * zonder dat iemand hem hoeft te verplaatsen.
 */
export async function healInvoiceDueDates(userId: string, items: MailAssessment[]): Promise<MailAssessment[]> {
  const betaalverzoeken = items.filter(item =>
    !item.invoice && !item.incasso && !item.payment && !item.paidAt && !item.archivedAt &&
    !item.handledAt && !item.handledByUser && item.classification === "action_needed" &&
    /^betaal\b/i.test(item.nextAction ?? ""),
  ).slice(0, 5);
  const incassos = items.filter(item =>
    item.incasso && Date.now() - Date.parse(item.receivedAt) < 30 * 86_400_000 &&
    (!item.invoice || !item.incassoDate || !item.invoice.dueDate || !item.invoice.supplier ||
      item.invoice.amount == null || !item.invoice.currency),
  ).sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt)).slice(0, 10);
  const facturen = items.filter(item =>
    !item.incasso && !item.invoice?.paymentRequest && Number(item.invoice?.amount ?? 0) > 0 && !item.invoice?.dueDate,
  ).slice(0, 5);
  if (incassos.length === 0 && facturen.length === 0 && betaalverzoeken.length === 0) return items;

  const betaalkaarten = new Map<string, MailAssessment>();
  for (const item of betaalverzoeken) {
    try {
      const messages = await listThreadMessages(userId, item.conversationId);
      const bron = messages.find(message => message.id === item.sourceMessageId) ?? messages.at(-1);
      if (!bron || bron.fromEmail.toLowerCase() !== item.fromEmail?.toLowerCase()) continue;
      const bijlage = extractAttachmentText(bron.body);
      const uitBijlage = bijlage
        ? invoiceFromAttachmentText(bijlage, { supplier: item.from || bron.from, open: true })
        : undefined;
      const invoice = betaalverzoekUitMail(bron) ?? uitBijlage;
      if (invoice?.amount == null) continue;
      const patch = {
        invoice,
        nextAction: invoice.paymentRequest
          ? betaalverzoekActie(invoice.amount)
          : withInvoiceAmount("Betaal factuur", invoice.amount, invoice.currency),
        shortSubject: item.shortSubject || item.subject,
        tier: invoiceTier(invoice) ?? item.tier,
        deadline: invoice.dueDate ?? item.deadline,
        deadlineIsEstimate: invoice.dueDate ? undefined : item.deadlineIsEstimate,
        draftReply: undefined,
      };
      if (await herstelBetaalverzoek(item, patch)) {
        betaalkaarten.set(item.conversationId, { ...item, ...patch });
      }
    } catch {
      // De bestaande kaart blijft beschikbaar als de bron tijdelijk niet leesbaar is.
    }
  }

  const incassoPatches = new Map<string, Pick<MailAssessment, "invoice" | "incassoDate" | "incasso" | "classification" | "nextAction" | "tier">>();
  for (const item of incassos) {
    try {
      const messages = await listThreadMessages(userId, item.conversationId);
      const bron = messages.find(message => message.id === item.sourceMessageId) ?? messages.at(-1);
      const body = (bron?.body ?? "").replace(/[\u200b\u200c\u200d\ufeff]/g, "");
      const feiten = incassoFeitenUitMail(`${item.subject ?? ""}\n${body}`);
      const datum = item.incassoDate ?? feiten.datum ?? item.invoice?.dueDate;
      const supplier = feiten.leverancier ?? item.invoice?.supplier;
      const amount = item.invoice?.amount ?? feiten.bedrag;
      const currency = item.invoice?.currency ?? feiten.valuta ?? (amount != null ? "EUR" : undefined);
      if (!datum && !supplier && amount == null) continue;
      const invoice = {
        ...(item.invoice ?? {}),
        supplier: supplier ?? item.invoice?.supplier,
        amount,
        currency: currency ?? item.invoice?.currency,
        dueDate: datum ?? item.invoice?.dueDate,
        paymentStatus: item.invoice?.paymentStatus ?? ("unknown" as const),
      } satisfies NonNullable<MailAssessment["invoice"]>;
      const changed = !item.invoice || item.incassoDate !== datum || item.invoice.supplier !== invoice.supplier ||
        item.invoice.amount !== invoice.amount || item.invoice.currency !== invoice.currency ||
        item.invoice.dueDate !== invoice.dueDate || item.classification !== "waiting" ||
        item.nextAction !== "Incasso" || item.tier !== "mag";
      if (!changed) continue;
      const patch = {
        invoice, incasso: true, incassoDate: datum, classification: "waiting" as const,
        nextAction: "Incasso", tier: "mag" as const,
      };
      if (await herstelIncasso(item, patch)) incassoPatches.set(item.conversationId, patch);
    } catch {
      // Volgende keer opnieuw.
    }
  }

  const healed = new Map<string, string>();
  for (const item of facturen) {
    try {
      const messages = await listThreadMessages(userId, item.conversationId);
      const body = messages[messages.length - 1]?.body ?? "";
      const due = dueDateFromInvoiceText(body.replace(/[\u200b\u200c\u200d\ufeff]/g, ""));
      if (!due) continue;
      healed.set(item.conversationId, due);
      await setInvoiceDueDate(item.conversationId, due, invoiceTier({ ...item.invoice!, dueDate: due }) ?? item.tier);
    } catch {
      // Volgende keer opnieuw.
    }
  }
  if (healed.size === 0 && incassoPatches.size === 0 && betaalkaarten.size === 0) return items;

  return items.map((item) => {
    const betaalkaart = betaalkaarten.get(item.conversationId);
    if (betaalkaart) return betaalkaart;
    const incasso = incassoPatches.get(item.conversationId);
    if (incasso) return { ...item, ...incasso, invoice: {
      ...(item.invoice ?? {}), ...(incasso.invoice ?? {}),
      paymentStatus: incasso.invoice?.paymentStatus ?? item.invoice?.paymentStatus ?? "unknown" as const,
    } };
    const due = healed.get(item.conversationId);
    if (!due || !item.invoice) return item;
    return { ...item, ...(item.incasso ? { incassoDate: due } : {}), invoice: { ...item.invoice, dueDate: due } };
  });
}
