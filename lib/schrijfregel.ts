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
  ["god", "God"], ["here", "Here"], ["heer", "Heer"], ["heere", "Heere"], ["jezus", "Jezus"], ["christus", "Christus"],
  ["immanuël", "Immanuël"], ["immanuel", "Immanuel"], ["emmanuel", "Emmanuel"],
  ["christen", "Christen"], ["christenen", "Christenen"], ["christendom", "Christendom"],
  ["christelijk", "Christelijk"], ["christelijke", "Christelijke"], ["bijbel", "Bijbel"], ["bijbels", "Bijbels"], ["bijbelse", "Bijbelse"],
  ["schrift", "Schrift"], ["evangelie", "Evangelie"], ["psalm", "Psalm"], ["psalmen", "Psalmen"],
  ["apostel", "Apostel"], ["apostelen", "Apostelen"], ["discipel", "Discipel"], ["discipelen", "Discipelen"],
  ["profeet", "Profeet"], ["profeten", "Profeten"], ["heiland", "Heiland"], ["messias", "Messias"],
  ["verlosser", "Verlosser"], ["schepper", "Schepper"], ["aartsengel", "Aartsengel"], ["satan", "Satan"],
  // Feestdagen
  ["pasen", "Pasen"], ["pinksteren", "Pinksteren"], ["hemelvaart", "Hemelvaart"], ["kerstmis", "Kerstmis"],
  ["kerst", "Kerst"], ["kerstfeest", "Kerstfeest"], ["kerstnacht", "Kerstnacht"], ["kerstochtend", "Kerstochtend"],
  ["advent", "Advent"], ["nieuwjaar", "Nieuwjaar"], ["nieuwjaarsdag", "Nieuwjaarsdag"], ["oudjaar", "Oudjaar"],
  ["koningsdag", "Koningsdag"], ["bevrijdingsdag", "Bevrijdingsdag"], ["sinterklaas", "Sinterklaas"],
  ["sinterklaasavond", "Sinterklaasavond"], ["carnaval", "Carnaval"], ["aswoensdag", "Aswoensdag"],
  ["moederdag", "Moederdag"], ["vaderdag", "Vaderdag"], ["ramadan", "Ramadan"], ["suikerfeest", "Suikerfeest"],
  ["offerfeest", "Offerfeest"], ["pesach", "Pesach"], ["jomkippoer", "Jom Kippoer"],
  ["schepping", "Schepping"],
  // Afkortingen
  ["dv", "DV"], ["iban", "IBAN"], ["btw", "BTW"], ["ai", "AI"], ["pdf", "PDF"], ["api", "API"],
  ["url", "URL"], ["ns", "NS"], ["dhl", "DHL"], ["ups", "UPS"], ["kvk", "KVK"], ["uwv", "UWV"],
  ["cao", "CAO"], ["vog", "VOG"], ["cbr", "CBR"], ["bsn", "BSN"], ["eeg", "EEG"], ["navo", "NAVO"],
  ["pc", "PC"], ["tv", "TV"], ["dvd", "DVD"], ["cd", "CD"], ["id", "ID"], ["bv", "BV"], ["nv", "NV"], ["dr", "Dr."], ["prof", "Prof."],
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

// Plaatsnamen, landen en wereldsteden die altijd met een hoofdletter horen.
for (const plaats of (
  "rotterdam amsterdam utrecht eindhoven groningen tilburg almere breda nijmegen apeldoorn haarlem arnhem enschede " +
  "amersfoort zwolle zoetermeer leiden leeuwarden maastricht dordrecht ede alkmaar emmen delft venlo deventer helmond " +
  "oss amstelveen hilversum heerenveen purmerend roosendaal hoorn gouda assen vlissingen middelburg veenendaal katwijk " +
  "zeist nieuwegein doetinchem kampen sittard geleen sneek terneuzen hardenberg meppel hoogeveen winterswijk tiel " +
  "culemborg woerden soest baarn bussum naarden huizen blaricum laren weesp diemen schiedam vlaardingen spijkenisse " +
  "hellevoetsluis brielle barendrecht ridderkerk papendrecht sliedrecht gorinchem zaltbommel waalwijk oosterhout " +
  "goes zierikzee tholen steenbergen boxtel veghel uden grave cuijk venray roermond weert heerlen kerkrade landgraaf " +
  "brunssum valkenburg wageningen barneveld nijkerk harderwijk ermelo putten epe heerde hattem ijsselmuiden genemuiden " +
  "staphorst dalfsen ommen coevorden klazienaveen steenwijk wolvega bolsward franeker harlingen dokkum drachten winsum " +
  "bedum loppersum appingedam delfzijl veendam stadskanaal winschoten scheemda gieten rolde beilen westerbork smilde " +
  "dwingeloo diever vledder havelte ruinen ruinerwold koekange zuidwolde " +
  "friesland drenthe flevoland zeeland limburg overijssel gelderland brabant " +
  "nederland belgië belgie duitsland frankrijk engeland schotland ierland spanje portugal italië italie griekenland " +
  "polen tsjechië slowakije hongarije oostenrijk zwitserland denemarken zweden noorwegen finland ijsland rusland " +
  "oekraïne turkije marokko egypte israël israel palestina syrië libanon jordanië irak iran " +
  "canada mexico brazilië argentiënië chili peru colombia amerika " +
  "australië china japan india indonesië " +
  "londen parijs berlijn rome madrid barcelona lissabon wenen brussel antwerpen gent luxemburg kopenhagen stockholm " +
  "oslo helsinki warschau praag boedapest athene moskou istanbul jeruzalem caïro dubai tokio peking sjanghai " +
  "hongkong singapore sydney melbourne toronto vancouver chicago miami washington boston " +
  "europa azië afrika antarctica"
).split(/\s+/)) {
  if (plaats && !VAST.has(plaats)) VAST.set(plaats, plaats[0].toUpperCase() + plaats.slice(1));
}

/**
 * Woorden die in vrijwel elk onderwerp terugkomen. Staan die in een titel met
 * elk woord een hoofdletter, dan is dat opmaak en geen eigennaam.
 */
const GEWOON = new Set((
  "de het een en van voor met op in te je jouw uw we wij ik is zijn wordt worden kan kunnen nu nog al niet wel wat hoe waar bij om naar dan ook maar deze dit die dat " +
  "factuur facturen bestelling bestellingen pakket pakketje bezorging update belangrijke belangrijk laatste kans actie nieuws nieuwsbrief welkom herinnering bevestiging " +
  "account login link wachtwoord betaling betaal betaald order offerte voorstel uitnodiging afspraak bijlage document controleer controle bevestig ontvangst ontvangen verzonden " +
  "onderweg vandaag morgen week maand jaar nieuw nieuwe gratis korting aanbieding sale re fwd your payment received order account update reminder invoice statement confirm " +
  "confirmation welcome security alert verify verification tips veilige live remix edit radio single version acoustic instrumental official audio video extended mix demo feat ft tour concert session sessions bonus track"
).split(/\s+/));

/** Vaste combinaties van twee of drie woorden; langste eerst. */
const PHRASES: [RegExp, string][] = [
  [/\bheilig avondmaal\b/gi, "Heilig Avondmaal"],
  [/\bheilige geest\b/gi, "Heilige Geest"],
  [/\bhemelse vader\b/gi, "Hemelse Vader"],
  [/\bgoede vrijdag\b/gi, "Goede Vrijdag"],
  [/\bwitte donderdag\b/gi, "Witte Donderdag"],
  [/\bjezus christus\b/gi, "Jezus Christus"],
  [/\bnieuw-zeeland\b/gi, "Nieuw-Zeeland"],
  [/\bnoord-holland\b/gi, "Noord-Holland"],
  [/\bzuid-holland\b/gi, "Zuid-Holland"],
  [/\bnoord-brabant\b/gi, "Noord-Brabant"],
  [/\bverenigde staten\b/gi, "Verenigde Staten"],
  [/\bverenigd koninkrijk\b/gi, "Verenigd Koninkrijk"],
  [/\bden haag\b/gi, "Den Haag"],
  [/\bnew york\b/gi, "New York"],
  [/\blos angeles\b/gi, "Los Angeles"],
  [/\bsan francisco\b/gi, "San Francisco"],
  [/\btel aviv\b/gi, "Tel Aviv"],
  [/\bbergen op zoom\b/gi, "Bergen op Zoom"],
  [/\balphen aan den rijn\b/gi, "Alphen aan den Rijn"],
  [/\bcapelle aan den ijssel\b/gi, "Capelle aan den IJssel"],
  [/\balbert heijn\b/gi, "Albert Heijn"],
  [/\babn amro\b/gi, "ABN AMRO"],
  [/\bdeo volente\b/gi, "Deo Volente"],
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
      const eigen = /[a-z][A-Z]/.test(schoon) || /^\p{Lu}{2,}$/u.test(schoon);
      kaart.set(sleutel, eigen ? schoon : schoon[0].toUpperCase() + schoon.slice(1).toLowerCase());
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

function kapitaliseerEerste(waarde: string) {
  const match = /^([^\p{L}]*)(\p{L})(\p{L})?/u.exec(waarde);
  if (!match) return waarde;
  if ((match[2] + (match[3] ?? "")).toLowerCase() === "ij") {
    return match[1] + "IJ" + waarde.slice(match[1].length + 2);
  }
  return match[1] + match[2].toUpperCase() + waarde.slice(match[1].length + 1);
}

type ZinOpties = { bewaarAfkortingen?: boolean; bewaarBestaandeNamen?: boolean };

function zinVan(tekst: string, namen: Map<string, string>, opties: ZinOpties = {}) {
  let beginZin = true;
  const bewaarAfkortingen = opties.bewaarAfkortingen === true;
  const bewaarBestaandeNamen = opties.bewaarBestaandeNamen === true;
  const delen = tekst.split(/(\s+)/).map(deel => {
    if (!deel || /^\s+$/.test(deel)) return deel;
    const trim = deel.trim();
    const kaal = trim.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
    if (!kaal) {
      if (/[.!?](?:["'”’)\]]*)$/u.test(trim)) beginZin = true;
      else if (/^[&+\-–—/]+$/.test(trim)) beginZin = false;
      return deel;
    }
    const kern = kaal.toLowerCase();
    const bewaard = namen.get(kern) ?? VAST.get(kern);
    let vervangen: string;
    if (/&/.test(kaal)) {
      vervangen = deel;
    } else if (bewaard) {
      vervangen = deel.replace(new RegExp(kaal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu"), bewaard);
    } else if (/[a-z][A-Z]|\d/.test(kaal)) {
      vervangen = deel;
    } else if (bewaarBestaandeNamen && /^\p{Lu}\p{Ll}*$/u.test(kaal) && !GEWOON.has(kern)) {
      vervangen = deel;
    } else {
      vervangen = deel.toLowerCase();
    }
    if (beginZin && /\p{L}/u.test(vervangen)) vervangen = kapitaliseerEerste(vervangen);
    if (/\p{L}/u.test(vervangen)) beginZin = false;
    if (/[.!?](?:["'”’)\]]*)$/u.test(trim)) beginZin = true;
    return vervangen;
  });
  return PHRASES.reduce((zin, [patroon, vervanging]) => zin.replace(patroon, vervanging), delen.join(""));
}
/**
 * Kleine lidwoorden, voorzetsels en voegwoorden die in Engelse en Nederlandse
 * titelstijl klein blijven. Daardoor wordt "Better to Stand Alone Than to Walk
 * with Those Who don't Value You" ook als titelstijl herkend en omgezet naar
 * een gewone zin.
 */
const TITEL_KLEIN = new Set((
  "a an and as at but by for from in into nor of on onto or over per the to up via with within without vs versus yet so if " +
  "de het een en van voor met op te bij om naar dan als maar of tot uit aan door onder tussen zonder"
).split(/\s+/));

function kleinTitelwoord(woord: string): boolean {
  const eerste = woord.match(/\p{L}/u)?.[0];
  if (!eerste || !/\p{Ll}/u.test(eerste)) return false;
  const kern = woord.toLowerCase().replace(/[^\p{L}]/gu, "");
  return TITEL_KLEIN.has(kern);
}

function titelachtig(tekst: string): boolean {
  const woorden = tekst.split(/\s+/).filter(woord => /\p{L}/u.test(woord));
  const letters = [...tekst].filter(teken => /\p{L}/u.test(teken));
  if (!woorden.length || !letters.length) return false;
  const koppen = letters.filter(teken => /\p{Lu}/u.test(teken)).length / letters.length;
  if (koppen > 0.75) return true;
  const relevante = woorden.filter(woord => !kleinTitelwoord(woord));
  if (woorden.length < 3 || relevante.length < 2) return false;
  const metHoofdletter = relevante.filter(woord => {
    const eerste = woord.match(/\p{L}/u)?.[0];
    return eerste ? /\p{Lu}/u.test(eerste) : false;
  }).length;
  return metHoofdletter / relevante.length >= 0.8;
}

const ENTITEITEN: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£",
  eacute: "é", egrave: "è", ecirc: "ê", euml: "ë", agrave: "à", acirc: "â", auml: "ä",
  iuml: "ï", icirc: "î", ouml: "ö", ocirc: "ô", uuml: "ü", ucirc: "û", ugrave: "ù", ograve: "ò",
  ccedil: "ç", ntilde: "ñ", szlig: "ß",
};

function zonderEntiteiten(tekst: string): string {
  const eenKeer = (bron: string) => bron.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (geheel, code: string) => {
    if (code[0] === "#") {
      const waarde = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(waarde) || waarde < 0 || waarde > 0x10ffff) return geheel;
      try { return String.fromCodePoint(waarde); } catch { return geheel; }
    }
    return ENTITEITEN[code.toLowerCase()] ?? geheel;
  });
  let uit = tekst;
  for (let i = 0; i < 2; i++) {
    const volgende = eenKeer(uit);
    if (volgende === uit) break;
    uit = volgende;
  }
  return uit;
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
  const schoon = netteNaam(zonderEntiteiten(tekst ?? ""));
  if (!schoon) return schoon;
  const woorden = schoon.split(/\s+/).filter(woord => /\p{L}/u.test(woord));
  const letters = [...schoon].filter(teken => /\p{L}/u.test(teken));
  if (!letters.length) return schoon;
  const koppen = letters.filter(teken => /\p{Lu}/u.test(teken)).length / letters.length;
  const metHoofdletter = woorden.filter(woord => /^\p{Lu}/u.test(woord)).length;
  const kapitalen = koppen > 0.75;
  const altijdTitelstijl = opties?.altijdTitelstijl === true;
  const namen = eigennamen(context?.van, context?.fromEmail);
  if (altijdTitelstijl) {
    const titelachtigeOpmaak = titelachtig(schoon);
    return zinVan(schoon, namen, { bewaarBestaandeNamen: !kapitalen && !titelachtigeOpmaak });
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
  if (kapitalen || titelstijl) return zinVan(schoon, namen);
  // Ook een gewone zin krijgt de vaste schrijfwijzen en een hoofdletter aan
  // het begin van elke zin; bestaande eigennamen en afkortingen blijven staan.
  return zinVan(schoon, namen, { bewaarBestaandeNamen: true, bewaarAfkortingen: true });
}
