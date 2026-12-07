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

/**
 * Haalt een bedrijfsvorm achter de naam weg: "Swappie Oy" → "Swappie",
 * "Apple, Inc." → "Apple". Zo staat er wat mensen zelf ook zeggen.
 */
export function zonderBedrijfsvorm(naam: string): string {
  let uit = (naam ?? "").trim();
  if (!uit) return "";
  const vorm =
    /^(.*?)[,\s]+((?:o\.?y\.?|b\.?v\.?|n\.?v\.?|inc\.?|llc|ltd\.?|gmbh|ag|b\.?v\.?b\.?a\.?|vof|c\.?v\.?|plc|corp\.?|corporation|company|co\.?|s\.?a\.?|s\.?a\.?r\.?l\.?|ug|kg|se)\.?)$/i;
  let m = vorm.exec(uit);
  while (m && m[1].trim().length >= 2) {
    uit = m[1].trim();
    m = vorm.exec(uit);
  }
  return uit.replace(/[,\s]+$/, "");
}