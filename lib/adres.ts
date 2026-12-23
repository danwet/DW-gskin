/**
 * Landen die uit een adres mogen verdwijnen: in de app is de plaats genoeg, en
 * een locatieveld dat eindigt op ", Nederland" leest rommelig.
 */
const LANDEN = new Set([
  "nederland",
  "netherlands",
  "holland",
  "belgië",
  "belgie",
  "belgium",
  "duitsland",
  "germany",
  "deutschland",
  "frankrijk",
  "france",
  "luxemburg",
  "luxembourg",
  "verenigd koninkrijk",
  "united kingdom",
  "engeland",
  "great britain",
]);

/** "Kerkstraat 5, 9890 Dikkelvenne, België" → "Kerkstraat 5, 9890 Dikkelvenne". */
export function zonderLand(adres: string): string {
  const delen = adres.split(",").map((deel) => deel.trim());
  while (delen.length > 1) {
    const laatste = delen[delen.length - 1] ?? "";
    if (!LANDEN.has(laatste.toLowerCase())) break;
    delen.pop();
  }
  return delen.filter(Boolean).join(", ");
}

/**
 * Haalt de postcode uit een adres: "5481 AL Schijndel" → "Schijndel".
 * Alleen in de delen ná de straat, want "Dorpsstraat 1234" is een huisnummer.
 */
export function zonderPostcode(adres: string): string {
  const delen = adres.split(",").map((deel) => deel.trim());
  return delen
    .map((deel, index) => {
      if (index === 0) return deel;
      return deel
        .replace(/\b\d{4}\s?[A-Za-z]{2}\b/g, " ")
        .replace(/\b\d{4}\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    })
    .filter(Boolean)
    .join(", ");
}

/** Haalt een land aan het eind weg, ook zonder komma ertussen. */
function landErAf(tekst: string): string {
  let uit = tekst.trim();
  for (const land of LANDEN) {
    const esc = land.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:,\\s*|\\s+)${esc}$`, "i");
    if (re.test(uit)) return uit.replace(re, "").trim();
  }
  return uit;
}

/** Een locatie zoals je hem op de agenda zet: alleen straat + huisnummer en de
 * plaats ("Dorpsstraat 12, Alkmaar"), of gewoon "Kantoor" als het geen adres
 * is. Extra delen (zaalnaam, gebouw, land) laten we weg. Werkt ook als het
 * adres geen komma's bevat, zoals "Strooijonkerstraat 13 1812 PJ Alkmaar". */
export function locatieLabel(locatie: string | null | undefined): string {
  const ruw = (locatie ?? "").trim();
  if (!ruw) return "";
  const zonderLandTekst = landErAf(ruw);
  const delen = zonderLandTekst.split(",").map((deel) => deel.trim()).filter(Boolean);

  if (delen.length > 1) {
    // Komma-adres: haal de postcode uit de delen ná de straat.
    const schoon = delen
      .map((deel, index) =>
        index === 0
          ? deel
          : deel
              .replace(/\b\d{4}\s?[A-Za-z]{2}\b/g, " ")
              .replace(/\b\d{4}\b/g, " ")
              .replace(/\s+/g, " ")
              .trim(),
      )
      .filter(Boolean);
    if (schoon.length <= 1) return schoon.join(", ");
    const straatIndex = schoon.findIndex((deel) => /\d/.test(deel));
    if (straatIndex === -1) return schoon.join(", ");
    const straat = schoon[straatIndex];
    const plaats = schoon[schoon.length - 1];
    return [straat, plaats !== straat ? plaats : undefined].filter(Boolean).join(", ");
  }

  // Eén deel: straat, postcode en plaats staan achter elkaar.
  const alleen = delen[0] ?? "";
  const match = /\b(\d{4}\s?[A-Za-z]{2})\b/.exec(alleen) ?? /\b(\d{4})\b(?![\s\S]*\d)/.exec(alleen);
  if (match) {
    const straat = alleen.slice(0, match.index).trim();
    const plaats = alleen.slice(match.index + match[0].length).replace(/\s+/g, " ").trim();
    if (straat && plaats) return [straat, plaats].join(", ");
  }
  return alleen.replace(/\s+/g, " ").trim();
}

/** Herkenbare namen waarvan de officiële schrijfwijze afwijkt van de mailtekst. */
const BEKENDE_MERKEN: readonly [RegExp, string][] = [
  [/\binternational\s+card\s+services\b/i, "ICS"], [/\bhowden(?:nl)?\b/i, "Howden"],
  [/\bpaypal\b/i, "PayPal"], [/\bdeepseek\b/i, "DeepSeek"], [/\bgoogle\b/i, "Google"],
  [/\bapple\b/i, "Apple"], [/\bamazon\b/i, "Amazon"], [/\bmicrosoft\b/i, "Microsoft"],
  [/\bopenai\b/i, "OpenAI"], [/\banthropic\b/i, "Anthropic"], [/\bnetflix\b/i, "Netflix"],
  [/\bspotify\b/i, "Spotify"], [/\bmollie\b/i, "Mollie"], [/\bstripe\b/i, "Stripe"],
  [/\bsupabase\b/i, "Supabase"], [/\bvercel\b/i, "Vercel"], [/\bpostnl\b/i, "PostNL"],
  [/\bcoolblue\b/i, "Coolblue"], [/\bflitsmeister\b/i, "Flitsmeister"], [/\bfbto\b/i, "FBTO"],
  [/\bziggo\b/i, "Ziggo"], [/\bkpn\b/i, "KPN"], [/\bvodafone\b/i, "Vodafone"],
  [/\bvattenfall\b/i, "Vattenfall"], [/\beneco\b/i, "Eneco"], [/\bessent\b/i, "Essent"],
  [/\bmarktplaats\b/i, "Marktplaats"], [/\brabobank\b/i, "Rabobank"], [/\bknab\b/i, "Knab"],
  [/\bing\b/i, "ING"], [/\babn\s*amro\b/i, "ABN AMRO"], [/\balbert\s+heijn\b/i, "Albert Heijn"],
  [/\bjumbo\b/i, "Jumbo"], [/\bhema\b/i, "HEMA"], [/\bikea\b/i, "IKEA"],
  [/\bphilips\b/i, "Philips"], [/\bsamsung\b/i, "Samsung"], [/\bsonos\b/i, "Sonos"],
  [/\bchatgpt\b/i, "ChatGPT"], [/\bclaude\b/i, "Claude"], [/\byoutube\b/i, "YouTube"],
  [/\bbol(?:\.com)?\b/i, "bol"], [/\bshell\b/i, "Shell"],
];

const RECHTSVORMEN = new Set([
  "oy", "oyj", "bv", "nv", "inc", "llc", "llp", "lp", "ltd", "limited", "gmbh", "ag",
  "bvba", "vof", "cv", "plc", "corp", "corporation", "company", "co", "sa", "sarl",
  "sas", "sasu", "sci", "eurl", "sca", "scs", "snc", "ug", "kg", "se", "ab", "aps",
  "as", "pty", "pte", "ev", "eg", "cie", "compagnie", "fils", "zoon", "zonen",
]);
const RECHTSVORM_PAREN = new Set(["et cie", "& cie", "and company", "en zoon", "en zonen", "& zoon", "& zonen", "et fils", "et compagnie"]);
const REGIO_ACHTER = new Set([
  "europe", "emea", "international", "global", "worldwide", "nederland", "netherlands",
  "benelux", "holland", "deutschland", "germany", "france", "belgië", "belgie", "belgium",
]);
const GENERIEKE_ACHTER = new Set([
  "ai", "artificial", "intelligence", "technology", "technologies", "tech", "software",
  "solutions", "services", "systems", "digital", "online", "labs", "group", "holdings",
  "holding", "enterprises", "operations", "industries", "platform", "networks",
  "communications", "media", "studio", "studios", "particulieren",
]);
const GENERIEKE_VOOR = new Set([
  "servicepunt", "servicecentrum", "klantenservice", "klantcontact", "gemeente", "stichting",
  "vereniging", "coöperatie", "cooperatie", "instelling", "organisatie", "afdeling", "team",
  "bureau", "platform", "dienst", "directie", "administratie", "debiteurenbeheer", "facturatie",
  "helpdesk", "support", "info", "contact", "loket", "stadsloket",
]);

/**
 * Maakt van een leveranciers- of afzendernaam een korte, herkenbare naam:
 * "PayPal Europe S.a.r.l. et Cie S.C.A" → "PayPal",
 * "Hangzhou DeepSeek Ar..." → "DeepSeek",
 * "Servicepunt Parkeren Alkmaar" → "Parkeren Alkmaar".
 */
export function zonderBedrijfsvorm(naam: string): string {
  const ruw = (naam ?? "").replace(/\s+/g, " ").trim();
  if (!ruw) return "";
  for (const [patroon, merk] of BEKENDE_MERKEN) {
    if (patroon.test(ruw)) return merk;
  }
  let tokens = ruw.split(" ").filter(Boolean);
  const sleutel = (token: string) => token.toLowerCase().replace(/^[.,;:()]+|[.,;:()]+$/g, "");
  const verwijder = (aantal: number) => {
    tokens = tokens.slice(0, Math.max(1, tokens.length - aantal));
  };
  for (;;) {
    if (tokens.length <= 1) break;
    const laatste = sleutel(tokens[tokens.length - 1]);
    const paar = tokens.length > 2 ? `${sleutel(tokens[tokens.length - 2])} ${laatste}` : "";
    if (paar && RECHTSVORM_PAREN.has(paar)) {
      verwijder(2);
      continue;
    }
    if (RECHTSVORMEN.has(laatste)) {
      verwijder(1);
      continue;
    }
    break;
  }
  for (;;) {
    if (tokens.length <= 1) break;
    const laatste = sleutel(tokens[tokens.length - 1]);
    const voorlaatste = tokens.length > 2 ? sleutel(tokens[tokens.length - 2]) : "";
    if (voorlaatste === "artificial" && laatste === "intelligence") {
      verwijder(2);
      continue;
    }
    if (REGIO_ACHTER.has(laatste) || GENERIEKE_ACHTER.has(laatste)) {
      verwijder(1);
      continue;
    }
    break;
  }
  while (tokens.length > 1 && GENERIEKE_VOOR.has(sleutel(tokens[0]))) tokens.shift();
  const uit = tokens.join(" ").replace(/[,\s]+$/, "").replace(/\.{2,}$/, "").trim();
  return uit || ruw;
}
