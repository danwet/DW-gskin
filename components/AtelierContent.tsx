"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { sanitizeEmailHtml } from "@/lib/gmail/html";
import { hoofdletter } from "@/lib/tekst";

const STER = "★";

/** Veelgebruikte gezichtjes: van echte emoji naar een ouderwetse emoticon. */
const FACE_MAP: Record<string, string> = {
  "😀": ":)", "😃": ":)", "😄": ":D", "😁": ":D", "😆": ":D", "😅": ":)", "😂": ":')", "🤣": ":'(",
  "😊": ":)", "🙂": ":)", "🙃": ":)", "😉": ";)", "😌": ":)", "😍": "<3", "🥰": "<3", "😘": ":*",
  "😗": ":*", "😙": ":*", "😚": ":*", "😋": ":P", "😛": ":P", "😜": ";P", "🤪": ";P", "😝": ";P",
  "🤔": ":?", "😐": ":|", "😑": ":|", "😶": ":|", "😏": ":)", "😒": ":/", "🙄": ":/", "😬": ":/",
  "😮": ":o", "😯": ":o", "😲": ":o", "😳": ":$", "🥺": ":'(", "😢": ":'(", "😭": ":'(", "😞": ":(",
  "😔": ":(", "😟": ":(", "😕": ":/", "🙁": ":(", "☹": ":(", "😣": ":(", "😖": ":(", "😫": ":(",
  "😩": ":(", "😤": ">:(", "😠": ">:(", "😡": ">:(", "🤬": ">:(", "😱": "O_O", "😨": ":o", "😰": ":o",
  "😥": ":(", "😓": ":(", "😴": "-_-", "😪": "-_-", "😎": "B)", "🤓": ":)", "🧐": ":?", "😇": "O:)",
  "☺": ":)", "❤": "<3",
};
const EMOJI = new RegExp("\\p{Extended_Pictographic}[\\uFE0F\\u200D]*", "gu");
const EMOJI_EIND = new RegExp("([\\p{Extended_Pictographic}\\uFE0F\\u200D]+)([.!?…]*)\\s*$", "u");
/** Tekens die op emoji lijken maar gewoon leestekens zijn (©, ®, ™, ℹ). */
const BEHOUD = new Set(["\u00a9", "\u00ae", "\u2122", "\u2139"]);

/**
 * Opgemaakte "wiskundige" letters (𝐁𝐎𝐑𝐈𝐒, 𝔹𝕆𝕃𝔻, ℝ) zien er in een mail als
 * een ander, zwaar lettertype uit en verstoren de rust. We zetten ze terug naar
 * gewone letters; superscripts (m³) en ©/™ blijven ongemoeid.
 */
const FANCY = /[\u{1D400}-\u{1D7FF}\u2102\u210A-\u2113\u2115\u2118-\u211D\u2124\u2128\u212C-\u2134]/gu;
function normaliseerLetters(tekst: string): string {
  return tekst.replace(FANCY, (ch) => {
    const gewoon = ch.normalize("NFKC");
    return /^[A-Za-z0-9]$/.test(gewoon) ? gewoon : ch;
  });
}

/** Alle emoji weg, behalve © ® ™ ℹ. Spaties blijven staan voor inline tekst. */
function stripEmoji(tekst: string): string {
  return tekst
    .replace(EMOJI, (match) => Array.from(match).filter((ch) => BEHOUD.has(ch)).join(""))
    .replace(/[ \t]{2,}/g, " ");
}
function zonderEmoji(tekst: string): string {
  return stripEmoji(tekst).trim();
}

/**
 * Echte emoji worden ouderwetse smileys, maar alleen als ze een zin afsluiten
 * ("Leuk zeg 😉" → "Leuk zeg ;)"). Losse of opmaak-emoji's verdwijnen.
 */
function emoticoniseer(tekst: string): string {
  let uit = tekst;
  const eind = EMOJI_EIND.exec(uit);
  if (eind && eind.index > 0) {
    const cluster = eind[1];
    const leestekens = eind[2];
    const voor = uit.slice(0, eind.index).replace(/[ \t]+$/, "");
    const gezicht = Array.from(cluster).find((ch) => FACE_MAP[ch]);
    uit = voor + (gezicht && voor.trim() ? ` ${FACE_MAP[gezicht]}` : "") + leestekens;
  }
  return stripEmoji(uit);
}

/** Een los uitroepteken is de "vervallen"-marker van een factuur, geen uitroep. */
function sterTekst(tekst: string): string {
  return tekst.replace(/(^|\s)!(?=\s|$)/g, `$1${STER}`);
}
/** Tekst met smileys en een geel sterretje op de plek van de vervallen-marker. */
function Sterren({ tekst, strip }: { tekst: string; strip?: boolean }) {
  const gewoon = normaliseerLetters(tekst);
  const schoon = strip ? zonderEmoji(gewoon) : emoticoniseer(gewoon);
  const delen = sterTekst(schoon).split(STER);
  if (delen.length === 1) return <>{schoon}</>;
  return <>{delen.map((deel, i) => (
    <span key={i}>{deel}{i < delen.length - 1 ? <span className="atelier-ster">{STER}</span> : null}</span>
  ))}</>;
}

const Text = defineComponent({name:"Alinea",description:"Tekstalinea",props:z.object({text:z.string()}),
  component:({props})=><p><Sterren tekst={props.text}/></p>});
const Heading = defineComponent({name:"Tussenkop",description:"Sectiekop",props:z.object({text:z.string()}),
  component:({props})=><h4><Sterren tekst={props.text} strip/></h4>});
const Link = defineComponent({name:"Verwijzing",description:"Link uit het bericht",props:z.object({text:z.string(),url:z.string()}),
  component:({props})=><a href={props.url} target="_blank" rel="noopener noreferrer">{stripEmoji(normaliseerLetters(props.text))}</a>});
function BerichtAfbeelding({url,alt,width,height}: {url:string;alt:string;width?:string;height?:string}) {
  const klein=(width && Number(width)<=120) || (height && Number(height)<=40);
  const stijl=klein
    ? width ? {width:`${width}px`,height:"auto"} : height ? {height:`${height}px`,width:"auto",maxWidth:"100%"} : undefined
    : {width:"100%",height:"auto"};
  return <img src={url} alt={alt} loading="lazy" referrerPolicy="no-referrer" style={stijl}/>;
}
const Image = defineComponent({name:"Illustratie",description:"Berichtafbeelding",props:z.object({alt:z.string(),url:z.string(),width:z.string().optional(),height:z.string().optional()}),
  component:({props})=><BerichtAfbeelding key={props.url} url={props.url} alt={props.alt} width={props.width} height={props.height}/>});
const Table = defineComponent({name:"Tabel",description:"Gespecificeerde gegevens",props:z.object({headers:z.array(z.string()),rows:z.array(z.array(z.string()))}),
  component:({props})=>{
    // Staat er in de laatste kolom een bedrag, dan hoort die rechts uitgelijnd
    // en op de komma's onder elkaar te staan.
    const cijfer = props.rows.length>0 && props.rows.every((row)=>{const v=row[row.length-1] ?? "";return !v || /^[-+€$£\s\d.,()]+$/.test(v);});
    // De totaalregel van een factuurtabel staat vet.
    const isTotaal=(row:string[])=>/^(totaal|total|eindtotaal|eindbedrag)\b/i.test((row.find(Boolean) ?? "").trim());
    return <div className={cijfer ? "atelier-data-table cijfer-laatst" : "atelier-data-table"}><table>{props.headers.length>0 && <thead><tr>{props.headers.map((v,i)=><th key={i}>{v}</th>)}</tr></thead>}
  <tbody>{props.rows.map((row,i)=><tr key={i} className={isTotaal(row) ? "totaal" : undefined}>{row.map((v,j)=><td key={j}><Sterren tekst={v} strip/></td>)}</tr>)}</tbody></table></div>;
  }});
/** Een rij kerncijfers of stappen uit een mail als kaartjes naast elkaar. */
const Tegel = z.object({ kop: z.string(), titel: z.string(), regels: z.array(z.string()) });
const Tegels = defineComponent({name:"Tegels",description:"Rij met kerncijfers of stappen",props:z.object({tegels:z.array(Tegel)}),
  component:({props})=><div className="atelier-tegels">{props.tegels.map((tegel,i)=><div className="atelier-tegel" key={i}>
    {tegel.kop ? <span className="atelier-tegel-kop">{tegel.kop}</span> : null}
    <span className="atelier-tegel-waarde"><Sterren tekst={tegel.titel} strip/></span>
    {tegel.regels.map((regel,j)=><small key={j}><Sterren tekst={regel} strip/></small>)}
  </div>)}</div>});
const Stuk = defineComponent({name:"Stuk",description:"Los tekststuk in een regel",props:z.object({text:z.string()}),
  component:({props})=><span><Sterren tekst={props.text}/></span>});
const Regel = defineComponent({name:"Regel",description:"Delen die naast elkaar op één regel horen (bijv. footerlinks)",props:z.object({delen:z.array(z.union([Link.ref,Stuk.ref]))}),
  component:({props,renderNode})=><p className="atelier-regel">{renderNode(props.delen)}</p>});
const Html = defineComponent({name:"Html",description:"Oorspronkelijke opmaak uit het bericht (complexe tabel of paneel)",props:z.object({html:z.string()}),
  component:({props})=><div className="atelier-html" dangerouslySetInnerHTML={{__html:sanitizeEmailHtml(props.html)}}/>});
const contentRefs=z.union([Text.ref,Heading.ref,Link.ref,Image.ref,Table.ref,Tegels.ref,Html.ref,Regel.ref]);
export const Content = defineComponent({name:"Inhoud",description:"Opgemaakte berichtinhoud",props:z.object({blocks:z.array(contentRefs)}),
  component:({props,renderNode})=><div className="atelier-content">{renderNode(props.blocks)}</div>});
function datumTijd(iso?: string): string {
  if (!iso) return "";
  const datum = new Date(iso);
  if (Number.isNaN(datum.getTime())) return iso;
  const dag = datum.toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  const tijd = datum.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
  return `${dag}, ${tijd} uur`;
}
export const MailVoet = createContext<ReactNode>(undefined);
export const MailAntwoordOnder = createContext<HTMLElement | null>(null);
function MailInhoud({children}:{children:ReactNode}) {
  const voet = useContext(MailVoet);
  const [onder, zetOnder] = useState<HTMLDivElement | null>(null);
  if (voet === undefined) return <>{children}</>;
  return <MailAntwoordOnder.Provider value={onder}>
    <div className="gskin2-mail-scroll">{children}{voet}</div>
    <div ref={zetOnder} className="gskin2-mail-antwoord-onder"/>
  </MailAntwoordOnder.Provider>;
}

export const Mail = defineComponent({name:"Mail",description:"E-mail of nieuwsbrief",props:z.object({kind:z.string(),from:z.string(),subject:z.string(),date:z.string().optional(),content:Content.ref}),
  component:({props,renderNode})=><section className="atelier-mail gskin2-mailpapier">
    <header>
      <div className="gskin2-mail-kop">
        <div className="gskin2-mail-kopregel">
          <small>{zonderEmoji(normaliseerLetters(props.from))}</small>
          {datumTijd(props.date) && <p className="gskin2-mail-meta">{datumTijd(props.date)}</p>}
        </div>
        <h3>{zonderEmoji(normaliseerLetters(props.subject))}</h3>
      </div>
    </header><MailInhoud>{renderNode(props.content)}</MailInhoud></section>});
export const contentComponents=[Text,Heading,Link,Image,Table,Tegels,Html,Stuk,Regel,Content,Mail];

export function call(name:string,...values:unknown[]) {
  const echte=values.filter((value)=>value!==undefined);
  return name+"("+echte.map(value=>JSON.stringify(value)).join(", ")+")";
}

export type InvoicePreview = Partial<Record<"number"|"date"|"due"|"supplier"|"vat"|"total", string>>;
const invoiceLabels: Record<string,keyof InvoicePreview> = {
  factuurnummer:"number", "invoice number":"number", factuurdatum:"date", "invoice date":"date",
  vervaldatum:"due", "due date":"due", leverancier:"supplier", btw:"vat", vat:"vat",
  totaal:"total", factuurtotaal:"total", "totaal te betalen":"total", "total due":"total"
};

// Read detached markup only. Source attributes and styles never reach the dashboard.
/** Afbeeldingen in overgenomen HTML niet op 100% breedte zetten: hun eigen
 * (oorspronkelijke) maat aanhouden. */
function zonderVolleBreedte(html: string): string {
  return html.replace(/(<img\b[^>]*?style="[^"]*?)\bwidth\s*:\s*100%\s*;?/gi, "$1");
}

/** De inhoud van één tegelcel: optioneel nummer, titel en regels eronder. */
function celInhoud(cel: HTMLTableCellElement): { kop: string; titel: string; regels: string[] } | null {
  const alineas = Array.from(cel.querySelectorAll("p"))
    .map((p) => (p.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const titel = alineas[0] ?? (cel.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!titel) return null;
  // Een los stapnummer staat vaak in een eigen (geneste) tabelcel.
  const kop =
    Array.from(cel.querySelectorAll("td"))
      .map((td) => (td.textContent ?? "").replace(/\s+/g, " ").trim())
      .find((tekst) => /^\d{1,2}$/.test(tekst)) ?? "";
  return { kop, titel, regels: alineas.slice(1) };
}

/**
 * Een rij kerncijfers (drie bedragen naast elkaar) of een rij stappen (1 / 2 / 3
 * met titel en uitleg) is één tabelrij met enkele korte cellen. Zo'n rij tonen
 * we als kaartjes naast elkaar in plaats van losse regels onder elkaar.
 */
function tegelRij(table: HTMLTableElement): { kop: string; titel: string; regels: string[] }[] | null {
  const rijen = Array.from(table.rows).filter((row) =>
    Array.from(row.cells).some((cel) => (cel.textContent ?? "").replace(/\s/g, "").length > 0),
  );
  if (rijen.length !== 1) return null;
  const cellen = Array.from(rijen[0].cells)
    .map(celInhoud)
    .filter((cel): cel is { kop: string; titel: string; regels: string[] } => Boolean(cel));
  if (cellen.length < 2 || cellen.length > 3) return null;
  // Elke tegel begint met een getal/bedrag, of draagt een los stapnummer.
  const geldig = cellen.every(
    (cel) =>
      cel.titel.length <= 60 &&
      (/^[€$£]?\s?\d/.test(cel.titel) || /^\d{1,2}$/.test(cel.kop)) &&
      cel.regels.length <= 2 &&
      cel.regels.every((regel) => regel.length <= 70),
  );
  return geldig ? cellen : null;
}

/** Juridische voetregels onder een e-mail (disclaimer, aansprakelijkheid, WWFT). */
const DISCLAIMER_START = /(?:^|\n)\s*(?:de informatie verzonden met dit e-?mailbericht|de inhoud van dit (?:e-?mail)?bericht|dit (?:e-?mail)?bericht is (?:uitsluitend |alleen )?(?:bestemd|vertrouwelijk)|deze e-?mail is (?:uitsluitend |alleen )?(?:bestemd|vertrouwelijk)|this (?:e-?mail|message)(?: and any attachments)? (?:is|are|contains) (?:confidential|privileged|intended)|the information (?:contained )?in this (?:e-?mail|message)|if you are not the intended recipient|indien u (?:als lezer van deze mededeling )?niet de geadresseerde)/i;

function isDisclaimerTekst(tekst: string): boolean {
  const t = tekst.replace(/\s+/g, " ").trim().toLowerCase();
  if (/^(?:\*+\s*)?(?:hulp nodig|vragen)\*?\??(?:\s*\*+)?$/i.test(t)) return true;
  if (t.length < 30) return false;
  let score = 0;
  if (/(?:uitsluitend|alleen) bestemd|intended (?:solely |only )?for/.test(t) &&
      /(?:geadresseerde|recipient|e-?mail|bericht|message|mededeling)/.test(t)) score += 2;
  if (/niet de geadresseerde|geen recht hebt kennis te nemen|abusievelijk hebt ontvangen|if you are not the intended recipient|unauthorized (?:review|use|disclosure|distribution|copying)|kennis te nemen van dit bericht/.test(t)) score += 2;
  if (/aansprakelijkheid|aansprakelijkheidsverzekering|vrijwaring|\bliability\b|niet aansprakelijk|no liability|not liable/.test(t)) score += 1;
  if (/staat niet in voor|zijn niet verantwoordelijk|accepteert geen aansprakelijkheid|gezamenlijke aansprakelijkheid|beroeps-?aansprakelijkheidsverzekering|disclaims? (?:any )?liability|van toepassing zijn (?:hier )?de algemene voorwaarden/.test(t)) score += 2;
  if (/wwft\b|wet ter voorkoming van witwassen|financial intelligence unit/.test(t)) score += 2;
  if (/algemene voorwaarden|disclaimer|terms and conditions|privacy|vertrouwelijk|confidential/.test(t)) score += 1;
  if (/^disclaimer\b/.test(t)) score += 2;
  if (/servicebericht|vanwege de aard van de inhoud|niet afmelden|unsubscribe|je ontvangt deze e-?mail|u krijgt deze e-?mail|u ontvangt deze e-?mail|deze e-?mail ontvangt u|deze e-?mail is verzonden|you are receiving this|why did i get this/.test(t)) score += 2;
  if (/afmelden|e-?mailvoorkeuren|voorkeuren aanpassen|email preferences|manage preferences/.test(t)) score += 2;
  if (/phishing|fraude.?mails?|valse-?email|adresboek|safe list|inlog- en persoonsgegevens|persoonlijke- of financiële gegevens|wachtwoorden.{0,30}codes/.test(t)) score += 2;
  if (/kamer van koophandel|kvk(?:\s*nr\.?|\s*nummer)?|statutair gevestigd|statutaire zetel|handelsregister|handelsnamen van|is een merk van|onder toezicht van|ingeschreven in het register|ecb\/dnb|\bafm\b|bawag/.test(t)) score += 2;
  if (/hulp nodig|veelgestelde vragen|knab\.nl\/contact|persoonlijke bankomgeving|contact opnemen met onze servicedesk|klantenservice|customer service|klantenportaal|klantportaal|telefonisch bereikbaar|mijn[- ]energie app/.test(t)) score += 2;
  return score >= 2;
}

/** Herkenbare start van een standaardfooter die ook vóór een groet kan staan. */
function isSterkeVoetStart(tekst: string): boolean {
  const t = tekst.replace(/\s+/g, " ").trim().toLowerCase();
  return /mijn[- ]energie app|klantenportaal|klantportaal/.test(t);
}

function normMatch(tekst: string): string {
  return tekst.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Is dit een losse voetlink of socialregel die bij een footer hoort? */
function isVoetNeutraal(tekst: string): boolean {
  const zonderUrls = tekst
    .replace(/https?:\/\/[^\s"')]+/g, " ")
    .replace(/\b(?:Regel|Verwijzing|Stuk)\b|[()[\]{}"',]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/\bwww\.[a-z0-9.-]+\b/i.test(zonderUrls) && zonderUrls.split(" ").filter(Boolean).length <= 5) return true;
  if (/\bcheck\s+[a-z0-9.-]+\.(?:nl|com|be|net|org)\b/i.test(zonderUrls) && zonderUrls.length <= 700) return true;
  return /^(?:linkedin|instagram|facebook|twitter|youtube|tiktok|volg ons|social media)(?:\s|$)/i.test(zonderUrls) && zonderUrls.length <= 140;
}

export function contentBlocks(html:string,plain:string,inlineImage:(cid:string)=>string|undefined, invoice?:InvoicePreview, toonBeelden = false, footerStart?: string) {
  type Blok = { n: string; v: unknown[] };
  const blokken: Blok[] = [];
  const ingeslotenAfbeeldingen: string[] = [];
  const push = (n: string, ...v: unknown[]) => { blokken.push({ n, v }); };
  const afronden = () => {
    const schoneTekst = (tekst: string) => {
      const schoon = tekst
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n[ \t]*\n+/g, "\n")
        .trim();
      const scheiding = DISCLAIMER_START.exec(schoon);
      return scheiding && scheiding.index > 0 ? schoon.slice(0, scheiding.index).trim() : schoon;
    };
    for (const blok of blokken) {
      if (blok.n === "Alinea" && typeof blok.v[0] === "string") {
        blok.v[0] = schoneTekst(blok.v[0])
          .replace(/^([\t ]*(?:[•–—*·-]|\d{1,2}[.)]))[\t ]*\n[\t ]*(?=\S)/gm,"$1 ");
      } else if (blok.n === "Tussenkop" && typeof blok.v[0] === "string") {
        blok.v[0] = schoneTekst(blok.v[0]);
      }
    }
    for (let i = blokken.length - 1; i >= 0; i--) {
      const blok = blokken[i];
      if ((blok.n === "Alinea" || blok.n === "Tussenkop") && !String(blok.v[0] ?? "").trim()) {
        blokken.splice(i, 1);
      }
    }
    const blokTekst = (blok: Blok): string | null =>
      blok.n === "Alinea" || blok.n === "Tussenkop" || blok.n === "__raw"
        ? String(blok.v[0] ?? "")
        : null;
    // De AI mag de grens tussen bericht en standaardfooter bepalen. De eerste
    // woorden van de footer worden letterlijk in de mail gezocht.
    let aiGesneden = false;
    const aiGrens = footerStart?.trim();
    if (aiGrens) {
      const gezocht = normMatch(aiGrens);
      const kort = gezocht.length > 80 ? gezocht.slice(0, 80) : gezocht;
      if (gezocht.length >= 3) {
        for (let i = 0; i < blokken.length; i++) {
          const tekst = blokTekst(blokken[i]);
          if (tekst === null) continue;
          const genorm = normMatch(tekst);
          if (genorm.includes(gezocht) || (kort !== gezocht && genorm.includes(kort))) {
            blokken.splice(i);
            aiGesneden = true;
            break;
          }
        }
      }
    }
    if (!aiGesneden) {
      // Zonder AI-grens: herken juridische voetregels en algemene
      // help-/contact-/socialfooters. Een expliciete footerstart (zoals een
      // klantenportaal- of apppromotieblok) snijdt alles vanaf daar weg.
      let sterkeStart = -1;
      for (let i = 0; i < blokken.length; i++) {
        const tekst = blokTekst(blokken[i]);
        if (tekst !== null && isSterkeVoetStart(tekst)) {
          sterkeStart = i;
          break;
        }
      }
      if (sterkeStart >= 0 && sterkeStart >= Math.floor(blokken.length * 0.35)) {
        blokken.splice(sterkeStart);
      } else {
        let disclaimerStart = -1;
        let voetGevonden = false;
        for (let i = blokken.length - 1; i >= 0; i--) {
          const tekst = blokTekst(blokken[i]);
          if (tekst === null) continue;
          if (isDisclaimerTekst(tekst)) {
            voetGevonden = true;
            disclaimerStart = i;
            continue;
          }
          if (voetGevonden && isVoetNeutraal(tekst)) {
            disclaimerStart = i;
            continue;
          }
          if (!voetGevonden && isVoetNeutraal(tekst)) continue;
          break;
        }
        if (voetGevonden && disclaimerStart >= 0) blokken.splice(disclaimerStart);
      }
    }
    // Losse opsommingstekens en de tekst erachter horen op één regel, ook als ze uit
    // aparte alinea's of tabelrijen komen.
    for (let i = 0; i < blokken.length - 1; i++) {
      const blok = blokken[i];
      const teken = String(blok.v[0] ?? "").trim();
      if (blok.n === "Alinea" && /^(?:[•\-–—*·]|\d{1,2}[.)])$/.test(teken)) {
        const next = blokken[i + 1];
        if (next && (next.n === "Alinea" || next.n === "Tussenkop")) {
          blok.n = next.n;
          blok.v = [`${teken} ${String(next.v[0] ?? "").trim()}`];
          blokken.splice(i + 1, 1);
        } else if (next?.n === "__raw" && String(next.v[0]).startsWith("Regel([")) {
          next.v[0] = String(next.v[0]).replace("Regel([", () => "Regel([" + call("Stuk",teken+" ") + ", ");
          blokken.splice(i, 1);
          i--;
        }
      }
    }
    // Een losse korte regel boven een beschrijving is een titel (bijv. de naam
    // van een dier in een nieuwsbrief), ook als de mail er geen h-tag van maakt.
    const actieTekst = /^(bekijk|lees|open|ontdek|meer|bestel|shop|download|aanmelden|inschrijven|nu\b|word\b|start\b|probeer)\b/i;
    const groet = /^(hi\b|hallo\b|hoi\b|hey\b|beste\b|geachte\b|lieve\b|met vriendelijke|groet|groeten|mvg\b|tot\b|bedankt\b)/i;
    for (let i = 0; i < blokken.length; i++) {
      const blok = blokken[i];
      if (blok.n !== "Alinea") continue;
      const tekst = String(blok.v[0] ?? "").trim();
      // Genummerde sectiekop ("01 / HET NIEUWS") is een kop, geen alinea.
      if (tekst.length <= 60 && /^\d{1,2}\s*\/\s*[A-Za-zÀ-Ý]/.test(tekst)) {
        blok.n = "Tussenkop";
        continue;
      }
      if (!tekst || tekst.includes("\n")) continue;
      if (tekst.length > 40 || tekst.split(/\s+/).length > 4) continue;
      if (/[.!?:;]$/.test(tekst) || tekst.endsWith(",")) continue;
      if (!/^[A-ZÀ-Ý]/.test(tekst)) continue;
      if (actieTekst.test(tekst) || groet.test(tekst)) continue;
      if (/^[€$£\d]/.test(tekst)) continue;
      const next = blokken[i + 1];
      // Alleen boven een echte beschrijving; anders is het geen kop.
      if (!next || next.n !== "Alinea" || String(next.v[0] ?? "").length < 40) continue;
      blok.n = "Tussenkop";
    }
    // Losse leestekens (zoals een punt na een inline link) horen achter het
    // blok ervoor, niet op een eigen regel.
    for (let i = 1; i < blokken.length; i++) {
      const blok = blokken[i];
      if (blok.n !== "Alinea") continue;
      if (!/^[.,;:!?)\]"']+$/.test(String(blok.v[0] ?? "").trim())) continue;
      const prev = blokken[i - 1];
      if (!prev || (prev.n !== "Alinea" && prev.n !== "Verwijzing")) continue;
      prev.v[0] = `${String(prev.v[0] ?? "").trimEnd()}${String(blok.v[0]).trim()}`;
      blokken.splice(i, 1);
      i--;
    }
    return blokken.map((b) => (b.n === "__raw" ? String(b.v[0]) : call(b.n, ...b.v)));
  };

  if (!html) {
    const tekst = plain.split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean)
      .map(s=>hoofdletter(s.replace(/•\s*\n\s*/g,"• ")));
    for (const alinea of tekst) push("Alinea", alinea);
    return afronden();
  }
  const template=document.createElement("template");
  template.innerHTML=html;
  const root=template.content;
  root.querySelectorAll("script,style,head,title,form,iframe,object,embed,svg,video,audio,[hidden],[aria-hidden=true]").forEach(node=>node.remove());
  for(const node of root.querySelectorAll<HTMLElement>("[style]")) {
    if(node.style.display==="none" || node.style.visibility==="hidden" || node.style.getPropertyValue("mso-hide")==="all") node.remove();
  }
  // Eén "run" is de lopende regel: tekst met eventuele inline links. Zo blijven
  // links en scheidingstekens ("|") op dezelfde regel als de tekst eromheen
  // staan in plaats van elk op een eigen regel.
  type Deel = { tekst: string; url?: string };
  let buffer="";
  let delen: Deel[] = [];
  const flushTekst=()=>{
    // Spaties aan de randen bewaren: de stukjes staan straks inline achter
    // elkaar, dus zonder die spatie zou "de" + "link" aan elkaar plakken.
    const text=buffer.replace(/[^\S\n]+/g," ").replace(/ *\n */g,"\n").replace(/•\s*\n\s*/g,"• ");
    if(text.trim()) delen.push({ tekst: text });
    buffer="";
  };
  const flush=()=>{
    flushTekst();
    // Zinnen beginnen met een hoofdletter.
    if(delen.length) delen[0].tekst = hoofdletter(delen[0].tekst);
    if(delen.length===1 && !delen[0].url){
      push("Alinea", delen[0].tekst);
    } else if(delen.length>0){
      const raw="Regel([" + delen.map(d=>d.url?call("Verwijzing",d.tekst,d.url):call("Stuk",d.tekst)).join(", ") + "])";
      blokken.push({ n: "__raw", v: [raw] });
    }
    delen=[];
  };
  function visit(node:Node) {
    if(node.nodeType===3){buffer+=(node.textContent || "").replace(/\s+/g," ");return}
    if(!(node.nodeType===1)) return;
    const el=node as HTMLElement;
    const tag=el.tagName;
    if(tag==="BR"){buffer+="\n";return}
    if(/^H[1-6]$/.test(tag)){
      flush();
      const tekst=el.textContent?.trim() || "";
      // Veel mails zetten hun hele tekst in h1/h2. Alleen korte regels zonder
      // zinseinde zijn echte koppen; de rest is gewone alinea.
      const kort=tekst.length<=60 && tekst.split(/\s+/).filter(Boolean).length<=12;
      const zin=/[.!?](?:\s|$)/.test(tekst) || /,$/.test(tekst);
      push(kort && !zin ? "Tussenkop" : "Alinea", tekst);
      return;
    }
    if(tag==="IMG"){
      // Als de hele mail een flyer of uitnodiging is, kan het ingesloten
      // beeld de enige inhoud zijn. Gebruik alleen Gmail-berichtdelen.
      const src = el.getAttribute("src")?.trim() ?? "";
      if (["width","height"].some(key => /^(?:0|1)(?:px)?$/.test(el.getAttribute(key) ?? ""))) return;
      // Behoud de oorspronkelijke afmetingen uit de mail. Zonder dit worden
      // logo's en kleine illustraties tot de volle kaartbreedte uitgerekt (en
      // lijkt een wit logo op een groot wit vlak).
      const maat=(waarde:string|null|undefined)=>{
        const m=/^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(waarde ?? "");
        const n=m?Number(m[1]):0;
        return n>1 && n<=2000 ? String(Math.round(n)) : "";
      };
      const breedte = maat(el.style.width) || maat(el.getAttribute("width"));
      const hoogte = maat(el.style.height) || maat(el.getAttribute("height"));
      // Kleine decoratieve merklogo's (zonder alt) horen niet als losse
      // afbeelding in de leesweergave; ze zorgen alleen voor lege ruimte.
      const decoratief = (alt:string) => !alt && (
        (breedte && Number(breedte) <= 120) ||
        (hoogte && Number(hoogte) <= 40 && (!breedte || Number(breedte) <= 220))
      );
      if (toonBeelden && src.startsWith("https://")) {
        const alt = el.getAttribute("alt")?.trim() || "";
        if (decoratief(alt)) return;
        flush();
        push("Illustratie", alt, src, breedte, hoogte);
        return;
      }
      if (!/^cid:/i.test(src)) return;
      const url = inlineImage(src.slice(4));
      if (!url) return;
      const alt = el.getAttribute("alt")?.trim() || "Ingesloten afbeelding uit het bericht";
      if (toonBeelden) {
        if (decoratief(alt === "Ingesloten afbeelding uit het bericht" ? "" : alt)) return;
        flush();
        push("Illustratie", alt, url, breedte, hoogte);
        return;
      }
      ingeslotenAfbeeldingen.push(call("Illustratie", alt, url, breedte, hoogte));
      return;
    }
    if(tag==="A"){
      const href=el.getAttribute("href")||"";
      if(/^(https?:\/\/|mailto:|tel:)/i.test(href) && el.textContent?.trim()){
        // De link hoort ín de lopende regel, niet als los blok.
        flushTekst();
        delen.push({ tekst: el.textContent.trim(), url: href });
        return;
      }
    }
    if(tag==="TR" && invoice){
      const cells=Array.from((el as HTMLTableRowElement).cells);
      if(cells.length===2 && !el.querySelector("table")) {
        const label=cells[0].textContent?.trim().toLowerCase().replace(/:$/, "");
        const key=label && invoiceLabels[label];
        const value=cells[1].textContent?.trim();
        if(key && value && !invoice[key]) { invoice[key]=value;return }
      }
    }
    if(tag==="TABLE" && !(toonBeelden && el.querySelector("img,h1,h2,h3"))){
      const presentatie=el.getAttribute("role")==="presentation";
      // Een rij kerncijfers (drie bedragen naast elkaar) wordt een tegeltjesrij.
      if(!invoice){
        const tegels=tegelRij(el as HTMLTableElement);
        if(tegels){ flush(); push("Tegels", tegels); return; }
      }
      // Presentatietabellen zijn meestal lay-out, maar nieuwsbrief- en
      // informatietabellen dragen die rol soms ten onrechte (zoals de
      // cijfertabel van Shave). Zonder factuur herkennen we zo'n tabel alsnog
      // als echte gegevenstabel; met factuur laten we het oude gedrag staan.
      if(!presentatie || !invoice){
      // Een gekleurd opgemaakt paneel (zoals FBTO's premieblok) nemen we over
      // zoals het in de mail staat: eigen kleuren en kolommen blijven dan
      // kloppen. Zelf nabouwen gaf andere kleuren en verspringende bedragen.
      const eigenStijl=(el.getAttribute("style") ?? "") + " " + (el.getAttribute("bgcolor") ?? "");
      const bg=(/background(?:-color)?\s*:\s*([^;"]+)/i.exec(eigenStijl)?.[1] ?? "").trim().toLowerCase();
      // Alleen een écht gekleurd paneel (donker of verzadigd) nemen we als HTML
      // over. Bijna-witte achtergronden (#f9f9f9 enz.) zijn gewoon de pagina.
      const kleurWaarde=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(bg);
      let gekleurd=false;
      if(kleurWaarde){
        let h=kleurWaarde[1];
        if(h.length===3) h=h.split("").map(c=>c+c).join("");
        const r=parseInt(h.slice(0,2),16), g=parseInt(h.slice(2,4),16), b=parseInt(h.slice(4,6),16);
        const lum=(0.299*r+0.587*g+0.114*b)/255;
        gekleurd = lum < 0.8 || Math.max(r,g,b)-Math.min(r,g,b) > 40;
      }
      if(!presentatie && gekleurd){
        flush();
        push("Html", zonderVolleBreedte(el.outerHTML.replace(/<img\b[^>]*>/gi, "")));
        return;
      }
      const rows=Array.from((el as HTMLTableElement).rows).filter(row => {
        if(!invoice || row.cells.length!==2) return true;
        const key=invoiceLabels[row.cells[0].textContent?.trim().toLowerCase().replace(/:$/,"") || ""];
        const value=row.cells[1].textContent?.trim();
        if(!key || !value || invoice[key]) return true;
        invoice[key]=value;
        return false;
      });
      // Lege tussenregels (spacers uit de e-mail) zouden losse lijnen trekken;
      // die laten we weg. Alleen rijen met inhoud blijven over. Bij een factuur
      // valt de totaalregel van de tabel weg: het totaal staat al in de
      // bedragenregel onderaan de factuur.
      const gevuld=rows.filter(row=>Array.from(row.cells).some(cell=>(cell.textContent ?? "").replace(/[\s\u00a0]/g,"").length>0))
        .filter(row=>{
          if(!invoice) return true;
          const eerste=(Array.from(row.cells)[0]?.textContent ?? "").replace(/\s+/g," ").trim();
          return !/^(totaal|total|eindtotaal|eindbedrag)\b/i.test(eerste);
        });
      if(gevuld.length){
        const values=gevuld.map(row=>Array.from(row.cells,cell=>cell.textContent?.replace(/\u00a0/g," ").replace(/\s+/g," ").trim() || ""));
        const kolommen=Math.max(...values.map(row=>row.length));
        // Ook de samenvattingskop van een factuur (Factuurnummer / Saldo) is
        // een kop, zodat hij dezelfde kopstijl krijgt als de specificatie.
        const eersteRijKop=/^(omschrijving|description|artikel|product|aantal|item|datum|bedrag|amount|premie|totaal|factuurnummer|factuurdatum|vervaldatum|valuta|saldo)\b/i.test(values[0][0] ?? "");
        const bullets=values.filter(row=>/^[•\-–—*·]$/.test((row[0] ?? "").trim())).length;
        const cellen=values.flat().filter(Boolean);
        const kort=cellen.length===0 || cellen.filter(v=>v.length<=70).length >= Math.ceil(cellen.length*0.75);
        // Een echte gegevenstabel heeft gevulde rijen: meerdere cellen naast
        // elkaar. Een lay-outtabel zet de inhoud juist in één kolom met lege
        // opvulcellen ernaast (zoals Google Alerts); die mag geen tabel worden.
        const gevuldeRijen=values.filter(row=>row.filter(Boolean).length>=2).length;
        const echteData =
          kolommen>=2 &&
          values.length>=2 &&
          bullets===0 &&
          kort &&
          gevuldeRijen >= Math.ceil(values.length*0.75) &&
          (Boolean(gevuld[0].querySelector("th")) || eersteRijKop || /\d|€/.test(values.flat().join(" ")));
        if(echteData){
          flush();
          // Een kopregel herkennen we ook zonder <th>: korte cellen zonder
          // bedrag of decimaal getal boven de rest van de tabel.
          const kopCellen=values[0].filter(Boolean);
          const kopVorm=kopCellen.length>=2 && kopCellen.every(v=>v.length<=30) && !kopCellen.some(v=>/€|\d{1,3}[.,]\d{2}/.test(v));
          const header=Boolean(gevuld[0].querySelector("th")) || eersteRijKop || kopVorm;
          push("Tabel",header?values[0]:[],header?values.slice(1):values);
          return;
        }
        // Kleine opmaaktabel, bijvoorbeeld een bedrag in losse cellen
        // ("€" | "164,95"): dat hoort één stukje tekst te zijn, niet los.
        if(values.length<=2 && cellen.every(v=>v.length<=30)){
          flush();
          const tekst=values.map(row=>row.filter(Boolean).join(" ").trim()).filter(Boolean).join(" ");
          if(tekst) push("Alinea",tekst);
          return;
        }

      }
      // Geen gegevenstabel: de kinderen worden hieronder gewoon bezocht.
      }
    }
    // Een rij korte cellen (zoals footerlinks met "|") hoort op één regel,
    // niet elk stukje op een eigen regel.
    if(tag==="TR" && !invoice && !(toonBeelden && el.querySelector("img"))){
      const cells=Array.from((el as HTMLTableRowElement).cells);
      const teksten=cells.map(cell=>(cell.textContent ?? "").replace(/\s+/g," ").trim());
      const nietLeeg=teksten.filter(Boolean);
      if(cells.length>=2 && nietLeeg.length>=2 && nietLeeg.every(t=>t.length<=40) && !el.querySelector("table")){
        const delen:string[]=[];
        for(const cell of cells){
          const tekst=(cell.textContent ?? "").replace(/\s+/g," ").trim();
          if(!tekst) continue;
          const link=cell.querySelector("a[href]");
          const href=link?.getAttribute("href") ?? "";
          if(link && /^(https?:\/\/|mailto:|tel:)/i.test(href)) delen.push(call("Verwijzing",tekst,href));
          else delen.push(call("Stuk",tekst));
        }
        if(delen.length>=2){
          flush();
          blokken.push({ n: "__raw", v: ["Regel([" + delen.join(", ") + "])"] });
          return;
        }
      }
    }
    const block=/^(DIV|P|TR|TD|LI|SECTION|ARTICLE|BLOCKQUOTE|HR)$/.test(tag);
    if(block) flush();
    if(tag==="LI") buffer="• ";
    el.childNodes.forEach(visit);
    if(block) flush();
  }
  root.childNodes.forEach(visit);flush();
  const uit=afronden();
  if (uit.length) return uit;
  if (ingeslotenAfbeeldingen.length) return ingeslotenAfbeeldingen;
  return plain.trim() ? [call("Alinea", plain)] : [];
}
