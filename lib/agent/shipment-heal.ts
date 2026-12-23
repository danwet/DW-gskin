import "server-only";

import { listThreadMessages } from "../gmail/store";
import { detectShipment } from "./shipment";
import { herstelAssessment, readAssessments } from "./store";
import type { MailAssessment } from "./types";

/**
 * Een "Update"-zending zonder ordernummer, tracking, winkel of locatie kan uit
 * een te ruime woordmatch komen (bijv. "Track customer behavior" of "sign ups").
 * Hercontroleer zo'n kaart aan de bronmail en haal de zending weg als
 * `detectShipment` hem onder de aangescherpte regels niet meer ziet.
 */
export async function herstelValseZendingen(
  userId: string,
  items?: MailAssessment[],
): Promise<MailAssessment[]> {
  const huidig = items ?? (await readAssessments());
  const kandidaten = huidig
    .filter((item) => {
      const zending = item.shipment;
      return Boolean(
        zending &&
          item.mailbox === "gmail" &&
          zending.status === "Update" &&
          !zending.orderNumber &&
          !zending.tracking &&
          !zending.shop &&
          !zending.deliveredAt &&
          !zending.location,
      );
    })
    .sort((a, b) => Date.parse(b.receivedAt ?? "") - Date.parse(a.receivedAt ?? ""))
    .slice(0, 12);

  if (kandidaten.length === 0) return huidig;

  const patches = new Map<string, MailAssessment>();
  for (const item of kandidaten) {
    try {
      const berichten = await listThreadMessages(userId, item.conversationId);
      const bron = berichten.find((bericht) => bericht.id === item.sourceMessageId) ?? berichten.at(-1);
      if (!bron || detectShipment(bron)) continue;
      const patch = { shipment: undefined };
      if (await herstelAssessment(item, patch)) patches.set(item.conversationId, { ...item, ...patch });
    } catch {
      // Volgende keer opnieuw.
    }
  }
  return patches.size ? huidig.map((item) => patches.get(item.conversationId) ?? item) : huidig;
}
