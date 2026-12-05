/**
 * Factuurregels uit de tekst van een factuurbijlage halen.
 *
 * Scan-facturen krijgen hun regels van het model; bij een e-mailfactuur staat
 * de specificatie vaak alleen in de pdf-bijlage. Die tekst komt als platte
 * tekst binnen (elke cel op een eigen regel, met lege regels ertussen).
 * Hiermee krijgen zulke facturen dezelfde OpenUI-specificatie als een scan.
 */

export type Factuurregel = { description: string; amount?: number };

const AMOUNT = /^€\s*([+-])?\s*([\d.]+,\d{2}|\d+,\d{2}|\d+)$/;
const KOLOMKOP = /^(bedrag|btw|totaal|aantal|prijs|omschrijving|%|\d{1,2})$/i;
const VOET = /^(iban|kvk|btw-?nummer|pagina|disclaimer|tel|email|e-mail|www)\b/i;

function bedragVan(token: string, volgende?: string): { waarde: number; gebruikt: number } | null {
  const match = AMOUNT.exec(token);
  if (match) {
    const waarde = Number(match[2].replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(waarde)) return null;
    return { waarde: match[1] === "-" ? -waarde : waarde, gebruikt: 1 };
  }
  // "€ -" of "€" met het getal op de volgende regel.
  if (/^€\s*[+-]?$/.test(token)) {
    const teken = /\-/.test(token) ? -1 : 1;
    const nummer = volgende?.match(/^([\d.]+,\d{2}|\d+,\d{2}|\d+)$/);
    if (nummer) {
      const waarde = Number(nummer[1].replace(/\./g, "").replace(",", "."));
      if (Number.isFinite(waarde)) return { waarde: teken * waarde, gebruikt: 2 };
    }
  }
  return null;
}

export function parseInvoiceLines(tekst: string | null | undefined): Factuurregel[] {
  if (!tekst) return [];
  // Elke cel staat op een eigen regel; lege regels zijn alleen scheiding.
  const regels = tekst
    .replace(/\r/g, "")
    .split("\n")
    .map((regel) => regel.trim())
    .filter(Boolean);

  const kop = regels.findIndex((regel) => /^omschrijving$/i.test(regel));
  if (kop < 0) return [];

  let i = kop + 1;
  while (i < regels.length && KOLOMKOP.test(regels[i] ?? "")) i += 1;

  const uit: Factuurregel[] = [];
  let beschrijving: string[] = [];
  let bedragen: number[] = [];
  let stop = false;

  const bewaar = () => {
    if (!beschrijving.length || !bedragen.length) {
      beschrijving = [];
      bedragen = [];
      return;
    }
    const tekst = beschrijving.join(" ").replace(/\s+/g, " ").trim();
    const laatste = bedragen[bedragen.length - 1];
    beschrijving = [];
    bedragen = [];
    if (tekst.length < 3) return;
    // De laatste kolom is het totaal van de regel (incl. btw); die telt op
    // tot het factuurbedrag.
    uit.push({ description: tekst, amount: laatste });
  };

  while (i < regels.length && !stop) {
    const token = regels[i] ?? "";
    if (VOET.test(token)) break;
    const bedrag = bedragVan(token, regels[i + 1]);
    if (bedrag) {
      bedragen.push(bedrag.waarde);
      i += bedrag.gebruikt;
      continue;
    }
    // Een nieuwe omschrijving begint zodra er al bedragen waren.
    if (bedragen.length) bewaar();
    beschrijving.push(token);
    i += 1;
  }
  bewaar();

  return uit.filter((regel) => regel.description.length >= 3).slice(0, 30);
}
