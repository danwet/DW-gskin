import "server-only";

import { listThreadMessages } from "@/lib/gmail/store";
import { betaalverzoekActie, betaalverzoekUitMail, dueDateFromInvoiceText } from "./build";
import { herstelBetaalverzoek, setInvoiceDueDate } from "./store";
import { incassoDatumUitMail } from "./incasso";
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
  const missing = [
    ...items.filter(item => item.incasso && item.invoice && Date.now() - Date.parse(item.receivedAt) < 30 * 86_400_000)
      .sort((a,b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt)).slice(0, 5),
    ...items.filter(item => !item.incasso && !item.invoice?.paymentRequest && Number(item.invoice?.amount ?? 0) > 0 && !item.invoice?.dueDate).slice(0, 5),
  ];
  if (missing.length === 0 && betaalverzoeken.length === 0) return items;

  const betaalkaarten = new Map<string, MailAssessment>();
  for (const item of betaalverzoeken) {
    try {
      const messages = await listThreadMessages(userId, item.conversationId);
      const bron = messages.find(message => message.id === item.sourceMessageId) ?? messages.at(-1);
      if (!bron || bron.fromEmail.toLowerCase() !== item.fromEmail?.toLowerCase()) continue;
      const invoice = betaalverzoekUitMail(bron);
      if (invoice?.amount == null) continue;
      const patch = {
        invoice,
        nextAction: betaalverzoekActie(invoice.amount),
        shortSubject: item.subject,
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

  const healed = new Map<string, string>();
  for (const item of missing) {
    try {
      const messages = await listThreadMessages(userId, item.conversationId);
      const body = messages[messages.length - 1]?.body ?? "";
      const due = (item.incasso ? incassoDatumUitMail : dueDateFromInvoiceText)(body.replace(/[\u200b\u200c\u200d\ufeff]/g, ""));
      if (!due || (item.incasso && due === item.incassoDate && due === item.invoice?.dueDate)) continue;
      healed.set(item.conversationId, due);
      await setInvoiceDueDate(item.conversationId, due, item.incasso ? undefined : invoiceTier({ ...item.invoice!, dueDate: due }) ?? item.tier);
    } catch {
      // Volgende keer opnieuw.
    }
  }
  if (healed.size === 0 && betaalkaarten.size === 0) return items;

  return items.map((item) => {
    const betaalkaart = betaalkaarten.get(item.conversationId);
    if (betaalkaart) return betaalkaart;
    const due = healed.get(item.conversationId);
    if (!due || !item.invoice) return item;
    return { ...item, ...(item.incasso ? { incassoDate: due } : {}), invoice: { ...item.invoice, dueDate: due } };
  });
}
