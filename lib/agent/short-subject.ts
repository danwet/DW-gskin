import "server-only";

import { askModel } from "./classify";
import { listThreadMessages } from "../gmail/store";
import { loadAgentConfig } from "./config";
import { readAssessments, readMeta, setShortSubject, updateMeta } from "./store";

/** Onderwerpen vanaf deze lengte passen niet meer op twee regels. */
const TE_LANG = 60;

/**
 * Versie van de regels voor de korte titel. Bij een nieuwe versie worden
 * bestaande kaarten opnieuw gedaan: de regels veranderen, dus oude titels
 * kunnen niet blijven staan.
 */
export const SHORT_SUBJECT_VERSION = 9;

/** Onderwerpen korter dan dit hoeven niet opnieuw, ook niet bij een reindex. */
const MIN_VOOR_REINDEX = 30;

const SYSTEM = `Je maakt een korte versie van een e-mailonderwerp voor op een kaartje.
Antwoord met precies deze JSON: {"kort":"<max 50 tekens>"}
Regels: behoud de betekenis, laat beleefdheidsvormen weg, geen aanhalingstekens, geen punt aan het eind.
Gaat het om een factuur, zet dan het factuurnummer in de korte titel: "Factuur <nummer>", zonder leverancier (dat is de afzender, die staat al boven de kaart).
Gaat het om een bekeuring of boete (CJIB, beschikking), zet dan het kenteken en waarvoor de boete is in de titel: "Bekeuring 92KFS7, telefoon in hand". Het zaaknummer zegt de gebruiker niets.
Dit geldt voor elke soort mail, ook nieuwsbrieven en informatieve mail: een te lang onderwerp wordt daar ook ingekort.
Laat bij een nieuwsbrief de nieuwsbriefnaam staan en kort de rest in.
Houd de taal van het oorspronkelijke onderwerp aan: een Engelse mail houdt een Engelse korte titel, een Nederlandse blijft Nederlands.
Kort nooit een persoonsnaam in: "van", "van de", "de", "der", "ten" en "ter" horen bij de achternaam, dus "Van de Wetering" blijft heel.
Noem geen persoonsnaam in de korte titel: een mail gaat over de gebruiker zelf, dus zijn naam voegt daar niets toe.
Alleen als dezelfde afzender op dezelfde dag meerdere vrijwel gelijke mails stuurde (bijvoorbeeld één zorgpremie-overzicht per gezinslid), zet je de naam van de persoon achteraan zodat de kaarten uit elkaar te houden zijn: "Zorgpremie 2027 D.A.N.D. van de Wetering". Staat de voornaam in de tekst, gebruik dan alleen de voornaam ("Zorgpremie 2027 Seth"); staan er alleen voorletters, houd die vorm dan precies zo.
Noem de afzender of het bedrijf niet als de mail daar zelf vandaan komt: dat staat al boven de kaart.
Noem wél het concrete ding waar de mail over gaat: het product, het abonnement, de dienst, de bestelling of de persoon. "Je abonnement verloopt" zegt niets; "Clic-abonnement verloopt" zegt alles. Haal die naam uit de tekst als het onderwerp hem weglaat.
Geld dat afgeschreven wordt, een deadline, iemand die op antwoord wacht, een abonnement of trial dat verlengt, verloopt of opgezegd wordt: dat is wat deze gebruiker moet zien.`;

/**
 * Kaarten van vóór dit veld krijgen alsnog een korte onderwerpregel, een paar
 * per ronde, zodat een lange lijst zichzelf inloopt.
 */
export async function backfillShortSubjects(limit = 2): Promise<number> {
  const config = await loadAgentConfig().catch(() => null);
  const provider = config?.defaultProvider ?? "openai";
  const entry = config?.providers?.[provider];
  if (!entry?.apiKey) return 0;

  const meta = await readMeta();
  const reindex = (meta.shortSubjectVersion ?? 1) < SHORT_SUBJECT_VERSION;

  const items = await readAssessments();
  const zonder = items
    // Tijdens een reindex telt elke kaart mee die een korte titel heeft of een
    // onderwerp dat lang genoeg is om er een te hebben. Nieuwsbrieven en
    // informatieve mail doen gewoon mee.
    .filter((item) => {
      if (item.invoice?.paymentRequest) return false;
      const lengte = (item.subject ?? "").length;
      const versie = item.shortSubjectVersion ?? 0;
      // Bij een reindex telt elke kaart mee die nog met een oudere versie is
      // gemaakt; anders blijft hij dezelfde twee kaarten opnieuw doen.
      if (reindex) return versie < SHORT_SUBJECT_VERSION && (Boolean(item.shortSubject) || lengte > MIN_VOOR_REINDEX);
      return !item.shortSubject && lengte > TE_LANG;
    })
    .sort((a, b) => Date.parse(b.receivedAt ?? "") - Date.parse(a.receivedAt ?? ""))
    .slice(0, limit);

  // Queue leeg en nog geen versie genoteerd? Dan is de reindex klaar.
  if (reindex && zonder.length === 0) {
    await updateMeta({ shortSubjectVersion: SHORT_SUBJECT_VERSION }).catch(() => undefined);
    return 0;
  }

  // Zelfde afzender, zelfde dag, vrijwel hetzelfde onderwerp: dan zijn er
  // meerdere mails over verschillende personen en is de naam juist wél nodig.
  const normaliseer = (tekst: string) =>
    tekst
      .toLowerCase()
      .replace(/\b[a-z]\.(?:\s*[a-z]\.)+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const perDag = new Map<string, typeof items>();
  for (const item of items) {
    const dag = (item.receivedAt ?? "").slice(0, 10);
    const sleutel = `${(item.from ?? "").toLowerCase()}|${dag}|${normaliseer(item.subject ?? "")}`;
    const lijst = perDag.get(sleutel) ?? [];
    lijst.push(item);
    perDag.set(sleutel, lijst);
  }

  let gedaan = 0;
  for (const item of zonder) {
    try {
      // De mailtekst erbij: het product of de dienst staat vaak alleen in de
      // body, en zonder die naam wordt de titel nietszeggend.
      const tekst = await listThreadMessages(item.ownerId ?? "", item.conversationId)
        .then((berichten) => {
          const laatste = berichten.at(-1);
          const ruw = (laatste?.body || laatste?.snippet || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          return ruw.slice(0, 700);
        })
        .catch(() => "");

      const antwoord = await askModel({
        provider,
        apiKey: entry.apiKey,
        model: entry.model,
        system: SYSTEM,
        user: [
          `onderwerp: ${item.subject}`,
          `afzender: ${item.from ?? ""}`,
          item.invoice?.invoiceNumber ? `factuurnummer: ${item.invoice.invoiceNumber}` : "",
          // Alleen bij meerdere vrijwel gelijke mails op één dag is de naam van
          // de persoon het verschil; dan geven we de broers/zussen mee.
          ...((): string[] => {
            const dag = (item.receivedAt ?? "").slice(0, 10);
            const broers = (perDag.get(`${(item.from ?? "").toLowerCase()}|${dag}|${normaliseer(item.subject ?? "")}`) ?? [])
              .filter((ander) => ander.conversationId !== item.conversationId)
              .map((ander) => ander.subject ?? "")
              .filter(Boolean);
            return broers.length > 0
              ? [`dezelfde afzender stuurde vandaag ook: ${broers.slice(0, 3).join(" | ")}`, `zet de naam van de persoon achteraan`]
              : ["geen tweede mail van deze afzender vandaag: laat een persoonsnaam weg"];
          })(),
          tekst ? `tekst: ${tekst}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      });
      const parsed = JSON.parse(antwoord.slice(antwoord.indexOf("{"), antwoord.lastIndexOf("}") + 1)) as {
        kort?: string;
      };
      const kort = typeof parsed.kort === "string" ? parsed.kort.trim().slice(0, 60) : "";
      if (kort) {
        await setShortSubject(item.conversationId, kort, SHORT_SUBJECT_VERSION);
        gedaan += 1;
      }
    } catch {
      // Volgende ronde opnieuw.
    }
  }
  return gedaan;
}
