import { heeftGeenActie } from "../actie-tekst";
import { dedupeInvoices, factuurSleutel } from "./factuur-samenvoegen";
import { isIncassoMededeling } from "./incasso";
import { cardTier } from "./focus-tab";
import type { MailAssessment } from "./types";

export function overigeMailgroepen(items: MailAssessment[], elders: readonly MailAssessment[], klok: number) {
  const ids = new Set(elders.map(item => item.conversationId));
  const facturen = new Set(elders.map(factuurSleutel).filter(Boolean));
  const betaald = new Set(items.filter(item => item.paidAt || item.invoice?.paymentStatus === "paid_confirmed")
    .map(factuurSleutel).filter(Boolean));
  const groepen = [
    { titel: "Mijn actie nodig", items: [] as MailAssessment[] },
    { titel: "Ter informatie", items: [] as MailAssessment[] },
    { titel: "Nog te beoordelen", items: [] as MailAssessment[] },
  ];
  const open = items.filter(item => item.source !== "scan" && !item.archivedAt && !item.savedAt &&
    !item.handledAt && !item.handledByUser && !item.paidAt && item.invoice?.paymentStatus !== "paid_confirmed" &&
    !betaald.has(factuurSleutel(item)) && item.declaration !== "pending" && item.declaration !== "declared" &&
    !(item.sentAt && Date.parse(item.sentAt) >= Date.parse(item.receivedAt)) &&
    !(item.snoozedUntil && Date.parse(item.snoozedUntil) > klok));

  for (const item of dedupeInvoices(open).sort((a,b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))) {
    if (isIncassoMededeling(item) || item.category === "newsletter" || ids.has(item.conversationId) || facturen.has(factuurSleutel(item))) continue;
    if (!item.classification || item.classification === "unclassified") {
      groepen[2].items.push(item);
    } else if (item.nextAction?.trim() && !heeftGeenActie(item)) {
      if (cardTier(item, klok) !== "urgent") groepen[0].items.push(item);
    } else if (item.classification === "info" || item.classification === "waiting") {
      groepen[1].items.push(item);
    } else {
      groepen[2].items.push(item);
    }
  }
  return groepen.filter(groep => groep.items.length);
}
