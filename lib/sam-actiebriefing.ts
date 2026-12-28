import type {MailAssessment} from "./agent/types";
import type {Aandachtspunt} from "./agent/vooruitzicht";
import type {Dagmededeling} from "./agent/dagbriefing";

export type Briefje = {sleutel:string;titel:string;detail:string;test?:boolean};
export const actieBriefjeSleutel=(item:MailAssessment)=>JSON.stringify(["actiebriefje",item.conversationId,item.counterpartyMessageId||item.sourceMessageId]);
// Zelfde bron als de werkelijk getoonde post-it. Geen agenda of ongetriageerde mail.
export function volgendeActieBriefje(acties:Briefje[],punten:Aandachtspunt[],bekend:ReadonlySet<string>) {
  const zichtbaar=new Map(acties.filter(a=>!a.test).map(a=>[a.sleutel,a]));
  return punten.filter(p=>zichtbaar.has("mail:"+p.item.conversationId)&&!bekend.has(actieBriefjeSleutel(p.item))&&
    !p.item.archivedAt&&!p.item.savedAt&&!p.item.handledByUser&&p.item.classification!=="unclassified")
    .sort((a,b)=>Date.parse(b.item.receivedAt)-Date.parse(a.item.receivedAt))
    .map(p=>({punt:p,briefje:zichtbaar.get("mail:"+p.item.conversationId)!,sleutel:actieBriefjeSleutel(p.item)}))[0];
}
const schoon=(s:string|undefined,max:number)=>(s??"").replace(/https?:\/\/\S+|\S+@\S+|<[^>]*>|\b[A-Z]{2}\d{2}[A-Z0-9 ]{12,30}\b/gi," ").replace(/\s+/g," ").trim().slice(0,max);
export function actieBriefjeBasis(keuze:NonNullable<ReturnType<typeof volgendeActieBriefje>>) {
  const {punt,briefje}=keuze, i=punt.item;
  return {afzender:schoon(briefje.detail||i.from,100),onderwerp:schoon(i.subject,200),actie:schoon(i.nextAction,300),reden:schoon(i.priorityReason,450),
    kaartTitel:schoon(briefje.titel,100),briefjeKlaargelegd:true,antwoordConcept:!!i.draftReply?.trim()&&!i.sentAt,soort:punt.soort,
    betaalstatus:i.invoice?(i.invoice.paymentStatus??"unknown"):undefined,deadline:punt.termijn,berichtId:i.counterpartyMessageId||i.sourceMessageId};
}
export async function leesActieBriefje(keuze:NonNullable<ReturnType<typeof volgendeActieBriefje>>,signaal:AbortSignal,verstuur=fetch) {
  const basis=actieBriefjeBasis(keuze),i=keuze.punt.item;
  let bron=i.body??"";
  // Kaarten bevatten meestal geen originele mailtekst meer. Vraag exact de huidige tegenpartij-mail op, niet het hele gesprek.
  if(!i.invoice&&i.source!=="scan"&&i.mailbox!=="fixtures"&&basis.berichtId){
    try{const r=await verstuur("/api/inbox/preview?id="+encodeURIComponent(basis.berichtId)+"&tekst=1",{cache:"no-store",signal:AbortSignal.any([signaal,AbortSignal.timeout(12000)])});if(r.ok)bron=await r.text();}catch{ /* Bevestigde beoordeling blijft beschikbaar. */ }
  }
  signaal.throwIfAborted();
  // Laat geciteerde eerdere berichten, standaardfooter, links en adressen buiten de korte lokale beoordeling.
  const eerste=bron.split(/\n(?:On .+ wrote:|Op .+ schreef .+:|-----Original Message-----|Van:|From:|--\s*$|---\s*bijlage)/im)[0];
  const tekst=schoon(eerste,3500);
  const {berichtId:_,...feiten}=basis;
  return {...feiten,mailtekst:i.invoice?undefined:tekst||undefined,mailtekstBeschikbaar:!i.invoice&&!!tekst};
}
export function actieMededeling(keuze:NonNullable<ReturnType<typeof volgendeActieBriefje>>):Dagmededeling {
  const b=actieBriefjeBasis(keuze);
  return {sleutels:[keuze.sleutel],tekst:`${b.afzender} heeft een actiebericht over ${b.onderwerp}. ${b.actie}. Ik heb een briefje voor je klaargelegd.`,afzender:b.afzender,stemming:"aandacht"};
}
const ikBriefje=/\bik\s+heb\b[^.!?]*\bbriefjes?\b[^.!?]*\bklaarge(?:legd|zet)\b|\bbriefjes?\b[^.!?]*\b(?:heb\s+ik|ik(?:\s+[^.!? ]+){0,4}\s+heb)\b[^.!?]*\bklaarge(?:legd|zet)\b/i;
/** Alleen de bevestigde rolverdeling corrigeren, niet de inhoud van de modelbeoordeling. */
export function herstelSamBriefjeRol(tekst:string|null,feiten:Awaited<ReturnType<typeof leesActieBriefje>>):string|null {
  if(!tekst||!feiten.briefjeKlaargelegd)return tekst;
  let uit=tekst
    .replace(/\b(?:Focus|Daniel) heeft\s+(?=[^.!?]{0,100}\bbriefjes?\b[^.!?]{0,80}\bklaarge(?:legd|zet)\b)/gi,"Ik heb ")
    .replace(/\bFocus (voor je )?heeft klaarge(legd|zet)\b/gi,(_,voor,slot)=>`ik ${voor??""}heb klaarge${slot}`)
    .replace(/\b(?:jij|je) hebt ((?:alvast )?(?:een|het) briefje (?:voor jezelf |voor je )?)klaarge(legd|zet)\b/gi,(_,deel,slot)=>`Ik heb ${deel.replace("voor jezelf ","voor je ")}klaarge${slot}`)
    .replace(/\b(ik heb (?:alvast )?)een vraag van ([^.!?]{1,100}?) voor je klaargelegd\b/gi,(_,begin,naam)=>`${begin}een briefje over de vraag van ${naam} voor je klaargelegd`);
  if(ikBriefje.test(uit))return uit;
  // Het model mag de concrete vraag natuurlijk verwoorden. Alleen de
  // ontbrekende, door Focus bevestigde handeling wordt toegevoegd.
  if(!/\b(?:Focus|Daniel|jij|je)\s+(?:heeft|hebt)\b[^.!?]*\b(?:briefje|klaargelegd|klaargezet)\b/i.test(uit)) {
    uit=uit.trim().replace(/([^.!?])$/,"$1.")+" Ik heb daar een briefje voor je klaargelegd.";
  }
  return uit;
}
export function geldigeActieSpraak(tekst:string|null,feiten:ReturnType<typeof actieBriefjeBasis>|Awaited<ReturnType<typeof leesActieBriefje>>):tekst is string {
  if(!tekst||!ikBriefje.test(tekst)||/https?:|@|\[TIJD_/i.test(tekst)||/\b(?:Focus|Daniel)\s+heeft\b[^.!?]*\bbriefjes?\b[^.!?]*\bklaarge(?:legd|zet)\b|\b(?:jij|je) hebt (?:alvast )?(?:een|het) briefje (?:voor jezelf |voor je )?klaarge(?:legd|zet)\b/i.test(tekst))return false;
  const naam=feiten.afzender.trim().split(/\s+/)[0];
  if(naam&&!tekst.toLocaleLowerCase("nl-NL").includes(naam.toLocaleLowerCase("nl-NL")))return false;
  if(feiten.betaalstatus==="unknown"&&!/controleer|al betaald|check|nakijken/i.test(tekst))return false;
  // Een generieke aankondiging (alleen afzender + "er is een vraag") is niet
  // voldoende wanneer de concrete bron wel inhoud bevat.
  if("mailtekst" in feiten&&feiten.mailtekst){
    const stop=new Set(("heeft hebt hebben graag vraag vraagje vraagt vragen antwoord beantwoorden beantwoord bericht mail email ontvangen gestuurd even briefje klaargelegd klaarstaat bedankt alvast groeten morgen vandaag goedemorgen beste hallo kunt kunnen moet moeten willen alleen deze dat die over waar wanneer jouw mijn onze jullie zijn voor naar omdat doen doen deze tekst graag weten komen laten weten meer iets nodig").split(" "));
    const woorden=(s:string)=>s.toLocaleLowerCase("nl-NL").match(/[\p{L}]{4,}/gu)??[];
    const afzender=new Set(woorden(feiten.afzender));
    const inhoud=woorden([feiten.onderwerp,feiten.reden,feiten.mailtekst].join(" ")).filter(w=>!stop.has(w)&&!afzender.has(w));
    const gezegd=woorden(tekst).filter(w=>!stop.has(w)&&!afzender.has(w));
    if(inhoud.length&&!inhoud.some(w=>gezegd.some(g=>g===w||(Math.min(g.length,w.length)>=5&&g.slice(0,5)===w.slice(0,5)))))return false;
  }
  return true;
}
