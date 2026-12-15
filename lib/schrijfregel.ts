/**
 * Schrijfregel voor de titels van e-mailkaarten onder Nieuws, Overig (en
 * Media): geen emoji's, en een onderwerp in kapitalen of met elk woord een
 * hoofdletter wordt een gewone zin. Eigennamen, plaatsen, christelijke
 * bewoordingen, merken en afkortingen houden hun hoofdletters.
 */

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/gu;

/** Vaste schrijfwijze voor woorden die een hoofdletter houden. */
const VAST = new Map<string, string>([
  // Christelijk
  ["god", "God"], ["here", "Here"], ["heer", "Heer"], ["jezus", "Jezus"], ["christus", "Christus"],
  ["christelijke", "Christelijke"], ["bijbel", "Bijbel"], ["bijbelse", "Bijbelse"], ["schrift", "Schrift"],
  ["heiland", "Heiland"], ["messias", "Messias"], ["pasen", "Pasen"], ["pinksteren", "Pinksteren"],
  ["hemelvaart", "Hemelvaart"], ["kerstmis", "Kerstmis"], ["advent", "Advent"], ["schepping", "Schepping"],
  // Afkortingen
  ["dv", "DV"], ["iban", "IBAN"], ["btw", "BTW"], ["ai", "AI"], ["pdf", "PDF"], ["api", "API"],
  ["url", "URL"], ["ns", "NS"], ["dhl", "DHL"], ["ups", "UPS"], ["kvk", "KVK"], ["uwv", "UWV"],
  ["cao", "CAO"], ["vog", "VOG"], ["cbr", "CBR"], ["bsn", "BSN"], ["eeg", "EEG"], ["navo", "NAVO"],
  ["eu", "EU"], ["vn", "VN"], ["vs", "VS"], ["mbo", "MBO"], ["hbo", "HBO"], ["vmbo", "VMBO"],
  ["ict", "ICT"], ["hr", "HR"], ["nl", "NL"], ["ce", "CE"], ["sepa", "SEPA"], ["pin", "PIN"],
  // Merken en diensten
  ["paypal", "PayPal"], ["google", "Google"], ["apple", "Apple"], ["youtube", "YouTube"],
  ["spotify", "Spotify"], ["netflix", "Netflix"], ["mollie", "Mollie"], ["vercel", "Vercel"],
  ["supabase", "Supabase"], ["gmail", "Gmail"], ["postnl", "PostNL"], ["coolblue", "Coolblue"],
  ["steam", "Steam"], ["microsoft", "Microsoft"], ["amazon", "Amazon"], ["facebook", "Facebook"],
  ["instagram", "Instagram"], ["whatsapp", "WhatsApp"], ["tiktok", "TikTok"], ["openai", "OpenAI"],
  ["chatgpt", "ChatGPT"], ["claude", "Claude"], ["deepseek", "DeepSeek"], ["sonos", "Sonos"],
  ["hue", "Hue"], ["philips", "Philips"], ["samsung", "Samsung"], ["ikea", "IKEA"], ["hema", "HEMA"],
  ["jumbo", "Jumbo"], ["lidl", "Lidl"], ["kruidvat", "Kruidvat"], ["etos", "Etos"],
  ["marktplaats", "Marktplaats"], ["catawiki", "Catawiki"], ["rabobank", "Rabobank"], ["abn", "ABN"],
  ["amro", "AMRO"], ["knab", "Knab"], ["bunq", "bunq"], ["triodos", "Triodos"],
  ["vattenfall", "Vattenfall"], ["eneco", "Eneco"], ["essent", "Essent"], ["ziggo", "Ziggo"],
  ["kpn", "KPN"], ["odido", "Odido"], ["vodafone", "Vodafone"], ["fbto", "FBTO"],
]);

/**
 * Woorden die in vrijwel elk onderwerp terugkomen. Staan die in een titel met
 * elk woord een hoofdletter, dan is dat opmaak en geen eigennaam.
 */
const GEWOON = new Set((
  "de het een en van voor met op in te je jouw uw we wij ik is zijn wordt worden kan kunnen nu nog al niet wel wat hoe waar bij om naar dan ook maar deze dit die dat " +
  "factuur facturen bestelling bestellingen pakket pakketje bezorging update belangrijke belangrijk laatste kans actie nieuws nieuwsbrief welkom herinnering bevestiging " +
  "account login link wachtwoord betaling betaal betaald order offerte voorstel uitnodiging afspraak bijlage document controleer controle bevestig ontvangst ontvangen verzonden " +
  "onderweg vandaag morgen week maand jaar nieuw nieuwe gratis korting aanbieding sale re fwd your payment received order account update reminder invoice statement confirm " +
  "confirmation welcome security alert verify verification tips veilige"
).split(/\s+/));

/** Vaste combinaties van twee of drie woorden; langste eerst. */
const PHRASES: [RegExp, string][] = [
  [/\bhet heilig avondmaal\b/g, "het Heilig Avondmaal"],
  [/\bheilige geest\b/g, "Heilige Geest"],
  [/\bgoede vrijdag\b/g, "Goede Vrijdag"],
  [/\bheilig avondmaal\b/g, "Heilig Avondmaal"],
  [/\bjezus christus\b/g, "Jezus Christus"],
  [/\balbert heijn\b/g, "Albert Heijn"],
  [/\babn amro\b/g, "ABN AMRO"],
  [/\bdeo volente\b/g, "Deo Volente"],
];

function netteNaam(tekst: string) {
  return tekst.replace(EMOJI, "")
    .replace(/[\u200B-\u200D\u2060]/g, "")
    .replace(/\s+/g, " ").trim()
    .replace(/\s+([,.!?:;])/g, "$1")
    .replace(/^[\s\-:;,.]+|[\s\-:;,.]+$/g, "")
    .trim();
}

/** Eigennamen uit de afzender en het maildomein, zodat die hoofdletters houden. */
function eigennamen(van?: string, fromEmail?: string): Map<string, string> {
  const kaart = new Map<string, string>();
  const voeg = (woord: string) => {
    const schoon = woord.replace(/[^\p{L}\-.']/gu, "");
    // Eén letter mag alleen als het een initiaal is ("Jan P Klercq").
    if (schoon.length < 2 && !/^\p{Lu}$/u.test(schoon)) return;
    const sleutel = schoon.toLowerCase();
    if (!kaart.has(sleutel) && !VAST.has(sleutel)) {
      kaart.set(sleutel, schoon[0].toUpperCase() + schoon.slice(1).toLowerCase());
    }
  };
  const tussen = new Set(["van", "de", "der", "den", "ten", "ter", "het", "bij", "op"]);
  for (const woord of (van ?? "").split(/[\s,]+/)) {
    if (!tussen.has(woord.trim().toLowerCase())) voeg(woord);
  }
  const domein = (fromEmail ?? "").split("@").pop()?.toLowerCase() ?? "";
  for (const deel of domein.split(".")) {
    if (deel.length >= 3 && !["com", "net", "org", "mail", "email", "gmail"].includes(deel)) voeg(deel);
  }
  return kaart;
}

function zinVan(tekst: string, namen: Map<string, string>, bewaarAfkortingen = false) {
  let eerste = true;
  const delen = tekst.split(/(\s+)/).map(deel => {
    if (!deel || /^\s+$/.test(deel)) return deel;
    const kaal = deel.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
    if (!kaal) return deel;
    // Organisaties met een teken (V&VN) en afkortingen in kapitalen blijven staan.
    if (/&/.test(kaal)) {
      if (eerste && /\p{L}/u.test(kaal)) eerste = false;
      return deel;
    }
    // Losse afkortingen in kapitalen (PC, USA) blijven staan bij titelstijl.
    if (bewaarAfkortingen && /^\p{Lu}{2,5}$/u.test(kaal)) {
      if (eerste) eerste = false;
      return deel;
    }
    const kern = kaal.toLowerCase();
    // Namen met eigen schrijfwijze (PostNL, iPhone) of cijfers blijven staan.
    if (!namen.has(kern) && /[a-z][A-Z]|\d/.test(kaal)) {
      if (eerste && /\p{L}/u.test(kaal)) eerste = false;
      return deel;
    }
    const bewaard = namen.get(kern) ?? VAST.get(kern);
    const vervangen = bewaard ? deel.replace(new RegExp(kaal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu"), bewaard) : deel.toLowerCase();
    if (eerste && /\p{L}/u.test(vervangen)) {
      eerste = false;
      return vervangen.replace(/^([^\p{L}]*)(\p{L})(j?)/u, (_, voor: string, letter: string, staart: string) =>
        letter === "i" && staart.toLowerCase() === "j"
          ? voor + "IJ"
          : voor + letter.toUpperCase() + (staart ? staart.toLowerCase() : ""));
    }
    return vervangen;
  });
  return PHRASES.reduce((zin, [patroon, vervanging]) => zin.replace(patroon, vervanging), delen.join(""));
}

function titelachtig(tekst: string): boolean {
  const woorden = tekst.split(/\s+/).filter(woord => /\p{L}/u.test(woord));
  const letters = [...tekst].filter(teken => /\p{L}/u.test(teken));
  if (!woorden.length || !letters.length) return false;
  const koppen = letters.filter(teken => /\p{Lu}/u.test(teken)).length / letters.length;
  if (koppen > 0.75) return true;
  const metHoofdletter = woorden.filter(woord => {
    const eerste = woord.match(/\p{L}/u)?.[0];
    return eerste ? /\p{Lu}/u.test(eerste) : false;
  }).length;
  return woorden.length >= 3 && metHoofdletter / woorden.length >= 0.8;
}

function zonderEntiteiten(tekst: string): string {
  return tekst
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'");
}

/**
 * Schrijfregel voor tweets: dezelfde regels als video-/artikeltitels (geen
 * emoji's; kapitalen en titelstijl worden gewone zinnen; vaste schrijfwijzen,
 * merken, afkortingen en namen uit de auteur blijven staan), maar dan per
 * regel en met behoud van regeleinden. Links, mentions en hashtags worden
 * letterlijk overgenomen.
 */
export function netteTweet(tekst: string, context?: { van?: string; fromEmail?: string }): string {
  const bron = zonderEntiteiten(tekst ?? "").replace(/\r\n?/g, "\n");
  if (!bron.trim()) return "";
  const regels = bron.split("\n").map(regel => {
    if (!regel.trim()) return "";
    const bewaard: string[] = [];
    const staart = regel.match(/[-:;,.]+$/u)?.[0] ?? "";
    const kern = staart ? regel.slice(0, -staart.length) : regel;
    const gemaskeerd = kern.replace(/(https?:\/\/[^\s]+|[@#$][A-Za-z0-9_]+)/g, stuk => {
      const index = bewaard.push(stuk) - 1;
      return `\uE000${index}\uE001`;
    });
    const netto = netteTitel(gemaskeerd, context, titelachtig(gemaskeerd) ? { altijdTitelstijl: true } : undefined)
      .replace(/\uE000(\d+)\uE001/g, (_, nummer: string) => bewaard[Number(nummer)] ?? "");
    return `${netto}${staart}`.trimEnd();
  });
  while (regels.length && !regels[0]) regels.shift();
  while (regels.length && !regels[regels.length - 1]) regels.pop();
  return regels.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
  * Past de schrijfregel toe. Alleen onderwerpen die volledig in kapitalen staan
  * of waarin elk woord een hoofdletter heeft worden omgezet; een gewone zin
  * blijft ongemoeid.
  */
export function netteTitel(
  tekst: string,
  context?: { van?: string; fromEmail?: string },
  opties?: { altijdTitelstijl?: boolean },
) {
  const schoon = netteNaam(tekst ?? "");
  if (!schoon) return schoon;
  const woorden = schoon.split(/\s+/).filter(woord => /\p{L}/u.test(woord));
  const letters = [...schoon].filter(teken => /\p{L}/u.test(teken));
  if (!letters.length) return schoon;
  const koppen = letters.filter(teken => /\p{Lu}/u.test(teken)).length / letters.length;
  const metHoofdletter = woorden.filter(woord => /^\p{Lu}/u.test(woord)).length;
  const kapitalen = koppen > 0.75;
  const altijdTitelstijl = opties?.altijdTitelstijl === true;
  const namen = eigennamen(context?.van, context?.fromEmail);
  // Een losse afkorting of heel kort woord laten we met rust.
  if (woorden.length === 1 && schoon.length <= 4) return schoon;
  // Video-/artikeltitels: altijd naar zinsstijl (geen kapitalen, titelstijl of
  // emoji's), ook als de titel er niet "titelstijl" uitziet. Alleen namen,
  // merken, christelijke woorden, afkortingen uit VAST en woorden met cijfers
  // of eigen schrijfwijze (iPhone, PostNL) houden hun hoofdletters.
  if (altijdTitelstijl) {
    return zinVan(schoon, namen, false);
  }
  // "Ieder woord een hoofdletter" alleen omzetten als elk woord bekend is
  // (gewoon woord, merk of afkorting). Een onbekend eigen woord is meestal een
  // naam of plaats ("Offerte Heilooerdijk 34, Alkmaar") en blijft staan.
  const onbekend = woorden.filter(woord => (woord.match(/\p{L}+/gu) ?? []).some(stuk => {
    if (stuk.length === 1 || /^\p{Ll}/u.test(stuk) || /[a-z][A-Z]/.test(stuk)) return false;
    const kern = stuk.toLowerCase();
    return !(GEWOON.has(kern) || VAST.has(kern) || namen.has(kern));
  }));
  const titelstijl = woorden.length >= 3 && metHoofdletter / woorden.length >= 0.8 && onbekend.length === 0;
  if (!kapitalen && !titelstijl) return schoon;
  return zinVan(schoon, namen, false);
}
