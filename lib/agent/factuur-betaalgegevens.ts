import { generateEPCQRString, isValidIban } from "../epc";
import type { MailAssessment } from "./types";

export function factuurBetaalgegevens(item: MailAssessment) {
  const inv = item.invoice;
  // Een automatische incasso wordt vanzelf afgeschreven: geen betaal-QR/velden.
  if (!inv || item.incasso || item.paidAt || item.handledByUser || inv.paymentStatus === "paid_confirmed" ||
      (item.declaration && item.declaration !== "none")) return null;
  const supplier = inv.supplier || item.from;
  const reference = inv.reference || inv.invoiceNumber;
  const reason = !inv.iban ? "IBAN ontbreekt." : !isValidIban(inv.iban) ? "IBAN is ongeldig." :
    !inv.amount || inv.amount <= 0 ? "Positief betaalbedrag ontbreekt." :
    inv.currency?.trim().toUpperCase() !== "EUR" ? "Eurovaluta niet bevestigd." : !supplier ? "Ontvanger ontbreekt." : "";
  const payload = reason ? "" : generateEPCQRString({
    id: item.conversationId, recipient_name: supplier, iban: inv.iban!, amount: inv.amount!, reference: reference || "",
  });
  return { supplier, reference, reason, payload };
}
