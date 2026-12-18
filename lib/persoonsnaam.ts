const TITELS = new Set([
  "dhr", "dhrs", "mevr", "mevrouw", "meneer", "dr", "drs", "ir", "ing", "prof", "mr", "sir", "lord",
]);

const TUSSENVOEGSELS = new Set([
  "van", "von", "de", "der", "den", "ten", "ter", "te", "het", "la", "le", "les", "del", "della",
  "di", "da", "dos", "das", "du", "des", "bin", "ibn", "bint", "al", "el",
]);

const ORGANISATIE_WOORDEN = new Set([
  "bv", "nv", "vof", "cv", "stichting", "vereniging", "foundation", "association", "instituut",
  "inc", "ltd", "llc", "gmbh", "ag", "plc", "corp", "corporation", "company", "co", "group", "groep",
  "holding", "partners", "solutions", "services", "service", "support", "team", "sales", "verkoop",
  "energie", "energy", "fysio", "fysiotherapie", "zorg", "verzekering", "verzekeringen", "hypotheken",
  "bank", "beheer", "winkel", "shop", "store", "webshop", "media", "studio", "design", "consultancy",
  "advies", "advocaten", "notaris", "accountants", "administratie", "gemeente", "ministerie",
  "belastingdienst", "politie", "rechtbank", "universiteit", "hogeschool", "school", "ziekenhuis",
  "kliniek", "praktijk", "apotheek", "uitzendbureau", "nieuwsbrief", "nieuws", "news", "weekly",
  "daily", "digest", "journal", "magazine", "press", "tijdschrift", "marketing", "agency", "bureau",
  "leverancier", "distributie", "logistiek", "transport", "vervoer", "reizen", "hotel", "restaurant",
  "cafe", "café", "bakkerij", "slagerij", "stomerij", "parkeren", "servicepunt", "servicecentrum",
  "klantenservice", "loket", "stadsloket",
]);

function schoonToken(token: string): string {
  return token.replace(/^["'“”‘’()[\]{}]+|["'“”‘’()[\]{}.,;:]+$/g, "").trim();
}

function sleutel(token: string): string {
  return token.toLowerCase().replace(/[^a-zà-ÿ]/g, "");
}

function isVoorletter(token: string): boolean {
  if (!token) return true;
  if (token.includes(".")) return true;
  const letters = token.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (letters.length <= 1) return true;
  if (/^[A-Z]{2}$/.test(letters)) return true;
  return false;
}

/**
 * Geeft de voornaam terug als de afzendernaam een persoonsnaam is (voor- +
 * achternaam). Voorletters zoals "D.A.N.D." of "J." gelden niet als voornaam;
 * dan blijft de volledige naam staan. Organisatienamen worden niet ingekort.
 */
export function voornaamVanAfzender(naam: string, email?: string | null): string | null {
  const ruw = (naam ?? "").replace(/<[^>]*>/g, " ").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  if (!ruw || ruw.includes("@")) return null;
  // Soms plakt een mailprogramma voor- en achternaam aan elkaar ("JenPklercq").
  // Alleen splitsen als het e-mailadres de eerste naam bevestigt; anders kan
  // een bedrijfsnaam als "ZonnePlan" per ongeluk "Zonne" worden.
  if (!ruw.includes(" ") && email) {
    const camel = /^([A-ZÀ-Ý][a-zà-ÿ]+)([A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+)$/.exec(ruw);
    const lokaal = (email.split("@")[0] ?? "").toLowerCase().split(/[._+-]/).filter(Boolean);
    if (camel && lokaal.includes(camel[1].toLowerCase())) return camel[1];
  }
  const delen = ruw.split(/\s+/).map(schoonToken).filter(Boolean);
  while (delen.length > 0 && TITELS.has(sleutel(delen[0]))) delen.shift();
  if (delen.length < 2) return null;

  const eerste = delen[0];
  const eersteSleutel = sleutel(eerste);
  if (!/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]*$/.test(eerste)) return null;
  if (isVoorletter(eerste) || TUSSENVOEGSELS.has(eersteSleutel) || ORGANISATIE_WOORDEN.has(eersteSleutel)) return null;
  if (delen.some(deel => /\d/.test(deel) || /\.(?:com|nl|be|org|net|io)$/i.test(deel) || /^(?:www|http|https)$/i.test(deel))) return null;

  const rest = delen.slice(1);
  const heeftAchternaam = rest.some(deel => !isVoorletter(deel) && !TUSSENVOEGSELS.has(sleutel(deel)) && !deel.includes("."));
  if (!heeftAchternaam) return null;

  const alleHoofdletters = delen.every(deel => !/[a-zà-ÿ]/.test(deel));
  if (alleHoofdletters) return null;
  if (rest.some(deel => ORGANISATIE_WOORDEN.has(sleutel(deel)) || deel.includes("."))) return null;

  return eerste;
}

/** Weergavenaam voor op een post-it: voornaam bij een persoonsnaam, anders ongewijzigd. */
export function postitAfzenderNaam(naam: string, email?: string | null): string {
  return voornaamVanAfzender(naam, email) ?? naam;
}
