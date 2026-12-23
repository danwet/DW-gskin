import "server-only";

import type { InboundMessage, ShipmentInfo } from "./types";

const CARRIERS = /\b(?:postnl|dhl|dpd|fedex|gls|bpost|postnord|royal mail|usps|evri|hermes|chronopost|colis)\b/i;
/** "ups" in gewone tekst ("sign ups") is geen vervoerder; UPS schrijft zichzelf in capitals. */
const CARRIER_UPS = /\bUPS\b/;
/** Een nieuwsbrief is geen zending, ook niet als er "onderweg" in staat. */
const NEWSLETTER = /unsubscribe|uitschrijven|afmelden|nieuwsbrief|newsletter|mailpoet|voorkeuren|preferences|list-unsubscribe/i;
/** Een pakketwoord alleen zegt weinig; het moet met een bezorgstatus samengaan. */
const PARCEL_WORD = /\b(?:pakket|parcel|zending|shipment|track & trace|tracktrace)\b/i;
const TRACKING_NUMBER = /\b(?:3S[A-Z0-9]{10,}|JJD[0-9]{10,}|1Z[A-Z0-9]{10,}|[A-Z]{2}\d{9}[A-Z]{2})\b/;
const TRACKING_WORD = /\btrack(?:ing)?(?:nummer|code)?\b|\btrack & trace\b|\bbarcode\b/i;
const TRACKING_SPECIFIC = /\btrack(?:ing)?(?:nummer|code)\b|\btrack & trace\b|\bbarcode\b/i;
const DELIVERY_PHRASE =
  /(?:(?:je|jouw|uw|de)\s+(?:pakket|bestelling|zending|order)\s+(?:is|wordt|was)?[^\n]{0,40}?(?:onderweg|verzonden|verstuurd|bezorgd|geleverd|afgeleverd|aangekomen))|(?:(?:order|bestelling)\s+(?:is\s+|wordt\s+)?(?:verzonden|verstuurd|shipped|dispatched))|(?:out for delivery|in transit|afgeleverd op|bezorgd op|geleverd op|delivered on|shipped on)|(?:(?:verwachte|geplande)\s+bezorgtijd)/i;
const ORDER_CONFIRMED =
  /(?:(?:order|bestelling|aankoop)\s+(?:is\s+|wordt\s+)?bevestigd)|(?:orderbevestiging|order confirmation)|(?:bevestiging\s+van\s+(?:je|uw)\s+(?:bestelling|order|aankoop))|(?:bedankt voor (?:je|uw) (?:bestelling|aankoop))|(?:we hebben (?:je|uw) bestelling (?:ontvangen|in behandeling))/i;

/** URL's weg: mailkoppelingen en afbeeldingsnamen bevatten "track" en datums. */
export function zonderUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s)<>"']+/gi, " ").replace(/\bwww\.[^\s)<>"']+/gi, " ");
}

export function isShipmentRelated(message: InboundMessage): boolean {
  const text = zonderUrls(`${message.subject ?? ""}\n${message.snippet ?? ""}\n${message.body ?? ""}`);
  const carrier = CARRIERS.test(text) || CARRIER_UPS.test(text);
  const trackingNumber = TRACKING_NUMBER.test(text);
  const trackingWord = TRACKING_WORD.test(text);
  const trackingSpecific = TRACKING_SPECIFIC.test(text);
  const parcel = PARCEL_WORD.test(text);
  const delivery = DELIVERY_PHRASE.test(text);
  // Een nieuwsbrief is nooit een zending, tenzij er echt een vervoerder of
  // trackingnummer/bezorging in staat.
  const sterk = trackingNumber || trackingSpecific || delivery || (carrier && parcel);
  if (NEWSLETTER.test(text) && !sterk) return false;
  // Losse woorden ("onderweg", "bestelling", een bedrag) zijn geen bewijs: er
  // moet een vervoerder, een trackingnummer of een echte bezorgstatus staan.
  if (sterk || (trackingWord && (parcel || carrier))) return true;
  return ORDER_CONFIRMED.test(text) && !NEWSLETTER.test(text);
}

/**
 * Order numbers always contain a digit; a word like "outlook" that follows the
 * label is a mail-client footer, not an order.
 */
function plausibleOrder(value: string): boolean {
  return /\d/.test(value) && !/^(outlook|gmail|hotmail|yahoo|apple|mail|verzonden|bekijk|hier|status|details)$/i.test(value);
}

function orderNumber(text: string): string {
  for (const match of text.matchAll(/#\s*([A-Za-z0-9-]{3,24})/g)) {
    const value = match[1].trim();
    if (plausibleOrder(value)) return value;
  }
  const labeled =
    /\b(?:order(?:nummer)?|bestel(?:ling|nummer)?)\b[^\n]{0,20}?\b([A-Za-z0-9][A-Za-z0-9-]{3,24})\b/gi;
  for (const match of text.matchAll(labeled)) {
    const value = match[1].trim();
    if (plausibleOrder(value)) return value;
  }
  return "";
}

function statusOf(text: string): string {
  // "Wordt vandaag bezorgd" is nog onderweg; alleen een voltooide bezorging is
  // "Geleverd".
  if (
    /(?:is|werd|zijn|was)\s+(?:af)?geleverd|afgeleverd\b|(?:is|zijn)\s+bezorgd\b|bezorgd\s+(?:op|bij)\b|delivered\s+(?:on|at)\b|\bdelivered\b/i.test(
      text,
    )
  ) {
    return "Geleverd";
  }
  if (/(?:wordt|worden)\s+(?:vandaag|morgen|vanmiddag|nu)?\s*(?:bezorgd|geleverd)|out for delivery|onderweg|in transit|aangekomen op|arrived at|customs|douane|airport|luchthaven|(?:verwachte|geplande)\s+bezorgtijd/i.test(text)) return "Onderweg";
  if (/order bevestigd|orderbevestiging|order confirmed|bevestiging\s+van\s+(?:je|uw)\s+(?:bestelling|order)|bedankt voor je bestelling|we hebben je bestelling|je bestelling is geplaatst/i.test(text)) {
    return "Order bevestigd";
  }
  if (/verzonden|shipped|verstuurd|dispatched/i.test(text)) return "Verzonden";
  return "Update";
}

function carrier(text: string): string {
  const match = text.match(CARRIERS) ?? text.match(CARRIER_UPS);
  return match ? match[0].replace(/^./, (c) => c.toUpperCase()) : "";
}

function deliveredAt(text: string): string {
  // Alleen een datum bij een echte bezorging; anders komt de datum uit een
  // bestandsnaam of een link.
  if (!/(?:afgeleverd|bezorgd|geleverd|delivered|bezorgdatum|leverdatum)/i.test(text)) return "";
  const candidates = text.match(/\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}|20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/g) ?? [];
  for (const candidate of candidates) {
    const iso = candidate.replace(/[/.]/g, "-");
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const parts = iso.split("-");
    if (parts.length === 3 && parts[2].length === 4) {
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
  }
  return "";
}

/**
 * A carrier mail usually names the shop it delivers for ("in opdracht van
 * Coolblue"), which is what lets us tie it to that shop's order.
 */
function shopOf(text: string): string {
  const patterns = [
    /in\s+opdracht\s+van\s+([A-Z0-9][\w&. '\-]{1,40})/i,
    /namens\s+([A-Z0-9][\w&. '\-]{1,40})/i,
    /(?:opdrachtgever|afzender)\s*[:\-]\s*([A-Z0-9][\w&. '\-]{1,40})/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    // Cut at a line break or a word that starts a new sentence.
    const value = match[1].split(/\n|\r|\||,|;|\.\s/)[0].trim();
    if (value.length >= 2) return value;
  }
  return "";
}

function trackingOf(text: string): string {
  const labeled = /\b(?:track(?:ing)?(?:nummer|code)?|barcode|zending(?:nummer)?)\b[^\n]{0,20}?\b([A-Z0-9]{8,24})\b/i.exec(text);
  if (labeled && /\d/.test(labeled[1])) return labeled[1].trim();
  const known = /\b(3S[A-Z0-9]{10,}|JJD[0-9]{10,}|1Z[A-Z0-9]{10,}|[A-Z]{2}\d{9}[A-Z]{2})\b/.exec(text);
  return known ? known[1] : "";
}

function internationalOf(text: string): boolean {
  return /airport|luchthaven|customs|douane|international|import|export|destination country|land van bestemming|departed from/i.test(text);
}

function locationOf(text: string): string {
  if (/cleared customs|customs clearance completed|douane vrijgegeven|door de douane vrijgeven/i.test(text)) return "Douane vrijgegeven";
  if (/held at customs|in afwachting van de douane|bij de douane/i.test(text)) return "Bij de douane";
  if (/customs|douane/i.test(text)) return "Douane";
  const airport = text.match(/(?:arrived at|aangekomen op|aankomst op)\s+([A-Za-z .-]{2,30}?)\s*(?:airport|luchthaven)/i);
  if (airport) return `${airport[1].trim()} Airport`;
  const departed = text.match(/(?:departed|vertrokken uit|left)\s+([A-Za-z .-]{2,30})/i);
  if (departed) return `Vertrokken uit ${departed[1].trim()}`;
  if (/arrived in destination country|aangekomen in het land van bestemming/i.test(text)) return "Aangekomen in bestemmingsland";
  return "";
}

export function detectShipment(message: InboundMessage): ShipmentInfo | null {
  if (!isShipmentRelated(message)) return null;
  const text = zonderUrls(`${message.subject ?? ""}\n${message.body ?? ""}\n${message.snippet ?? ""}`);
  const international = internationalOf(text);
  const shipment: ShipmentInfo = {
    supplier: message.from || "Onbekend",
    orderNumber: orderNumber(text),
    status: statusOf(text),
    international: international || undefined,
  };
  const c = carrier(text);
  if (c) shipment.carrier = c;
  const shop = shopOf(text);
  if (shop) shipment.shop = shop;
  const tracking = trackingOf(text);
  if (tracking) shipment.tracking = tracking;
  const d = deliveredAt(text);
  if (d) shipment.deliveredAt = d;
  if (international) {
    const location = locationOf(text);
    if (location) shipment.location = location;
  }
  return shipment;
}
