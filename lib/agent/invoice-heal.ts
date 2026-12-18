import "server-only";

import { listThreadMessages } from "@/lib/gmail/store";
import {
  betaalverzoekActie, betaalverzoekUitMail, dueDateFromInvoiceText,
  extractAttachmentText, invoiceFromAttachmentText, withInvoiceAmount,
} from "./build";
import { herstelBetaalverzoek, herstelIncasso, setInvoiceDueDate } from "./store";
import { incassoFeitenUitMail } from "./incasso";
import { invoiceTier } from "./invoice-tier";
import type { MailAssessment } from "./types";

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
