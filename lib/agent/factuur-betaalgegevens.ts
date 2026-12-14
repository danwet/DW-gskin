import { generateEPCQRString, isValidIban } from "../epc";
import type { MailAssessment } from "./types";

export function factuurBetaalgegevens(item: MailAssessment) {
  const inv = item.invoice;
  // Een automatische incasso wordt vanzelf afgeschreven: geen betaal-QR/velden.
  if (!inv || item.incasso || item.paidAt || item.handledByUser || inv.paymentStatus === "paid_confirmed" ||
      (item.declaration && item.declaration !== "none")) return null;
  const supplier = inv.paymentRequest ? inv.paymentRequest.recipientName : inv.supplier || item.from;
  const reference = inv.paymentRequest ? inv.paymentRequest.reference : inv.reference || inv.invoiceNumber;
  const iban = inv.paymentRequest ? inv.paymentRequest.iban : inv.iban;
  const reason = !iban ? "IBAN ontbreekt." : !isValidIban(iban) ? "IBAN is ongeldig." :
    !inv.amount || inv.amount <= 0 ? "Positief betaalbedrag ontbreekt." :
    inv.currency?.trim().toUpperCase() !== "EUR" ? "Eurovaluta niet bevestigd." : !supplier ? "Ontvanger ontbreekt." :
    inv.paymentRequest && !reference ? "Betaalomschrijving ontbreekt." : "";
  const payload = reason ? "" : generateEPCQRString({
    id: item.conversationId, recipient_name: supplier!, iban: iban!, amount: inv.amount!, reference: reference || "",
    text: inv.paymentRequest ? reference : undefined,
  });
  return { supplier, iban, reference, reason, payload };
}
