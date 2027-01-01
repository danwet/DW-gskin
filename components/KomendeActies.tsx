"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { komendeActies, tijdlijnHorizonDagen, type KomendeActie } from "@/lib/agent/komende-acties";
import type { MailAssessment } from "@/lib/agent/types";
import { AFVAL_STANDAARD_URL, type AfvalVolgende } from "@/lib/afvalkalender";
import { zonderBedrijfsvorm } from "@/lib/adres";
import { postitAfzenderNaam } from "@/lib/persoonsnaam";
import { dashboardDate } from "@/lib/tasks/day";
import { useApp } from "./AppProvider";
import { useInbox } from "./AgentInbox";
import { GskinMailDocument, useGskinDocumentvel } from "./GskinDocumentvel";
import { AtelierDetail } from "./AtelierDetail";
import { AfvalkalenderDocument } from "./AfvalkalenderDocument";

type TijdlijnActie = KomendeActie & { afval?: { url: string; adres?: string } };

const datum=(dag:string,metDag=true)=>new Date(dag).toLocaleDateString("nl-NL",{
  timeZone:"UTC",month:"short",day:metDag?"numeric":undefined,
});

type DatumLabel = { stip: number; breedte: number; links: number; verschuiving: number };

function plaatsDatumRij(labels: DatumLabel[], breed: number, ruimte: number): number[] | null {
  const n = labels.length;
  if (!n) return [];
  const minX = 0;
  const klem = (x: number, w: number) => Math.max(minX, Math.min(breed - w, x));
  const doelen = labels.map(label => klem(label.stip - label.breedte / 2, label.breedte));
  const posities = [...doelen];
  for (let iteratie = 0; iteratie < 120; iteratie++) {
    let veranderd = false;
    for (let i = 0; i < n - 1; i++) {
      const overlap = posities[i] + labels[i].breedte + ruimte - posities[i + 1];
      if (overlap <= 0.01) continue;
      veranderd = true;
      const linksMax = posities[i] - minX;
      const rechtsMax = breed - labels[i + 1].breedte - posities[i + 1];
      let links = Math.min(overlap / 2, Math.max(0, linksMax));
      let rechts = Math.min(overlap - links, Math.max(0, rechtsMax));
      let rest = overlap - links - rechts;
      if (rest > 0.01) {
        const extra = Math.min(rest, Math.max(0, linksMax - links));
        links += extra;
        rest -= extra;
      }
      if (rest > 0.01) {
        const extra = Math.min(rest, Math.max(0, rechtsMax - rechts));
        rechts += extra;
      }
      posities[i] = Math.max(minX, posities[i] - links);
      posities[i + 1] = Math.min(breed - labels[i + 1].breedte, posities[i + 1] + rechts);
    }
    if (!veranderd) break;
  }
  const geldig = (rij: number[]) => rij.every((x, i) =>
    x >= minX - 0.05 && x + labels[i].breedte <= breed + 0.05 &&
    (i === 0 || x >= rij[i - 1] + labels[i - 1].breedte + ruimte - 0.25));
  if (geldig(posities)) return posities;
  // Als de vrije verdeling niet convergeert: van links of rechts strak tegen elkaar aan plaatsen.
  const vanLinks = (): number[] | null => {
    const rij: number[] = [];
    let grens = minX;
    for (let i = 0; i < n; i++) {
      const doel = klem(labels[i].stip - labels[i].breedte / 2, labels[i].breedte);
      const x = Math.max(doel, grens);
      if (x + labels[i].breedte > breed + 0.05) return null;
      rij.push(x);
      grens = x + labels[i].breedte + ruimte;
    }
    return rij;
  };
  const vanRechts = (): number[] | null => {
    const rij = new Array<number>(n).fill(0);
    let grens = breed;
    for (let i = n - 1; i >= 0; i--) {
      const doel = klem(labels[i].stip - labels[i].breedte / 2, labels[i].breedte);
      const x = Math.min(doel, grens - labels[i].breedte);
      if (x < minX - 0.05) return null;
      rij[i] = Math.max(minX, x);
      grens = rij[i] - ruimte;
    }
    return rij;
  };
  return vanLinks() ?? vanRechts();
}

function posities(acties:TijdlijnActie[],breedte:number,datumBreedtes:Map<string,number>) {
  const groepen=new Map<number,TijdlijnActie[]>();
  for (const actie of acties) {
    const groep=groepen.get(actie.dagen) ?? [];
    groep.push(actie);
    groepen.set(actie.dagen,groep);
  }
  const dagen=[...groepen.keys()];
  const start=Math.min(0,dagen[0]);
  const einde=Math.max(1,dagen[dagen.length-1]);
  const breed=Math.max(1,breedte);
  const rand=Math.min(8,breed/4);
  const ruimte=Math.min(10,(breed-2*rand)/(dagen.length*5));
  const vasteRuimte=2*rand+(dagen.length-1)*ruimte;
  const vak=Math.min(154,(breed-vasteRuimte)/dagen.length);
  // De stippen volgen de schaal van de zichtbare baan. Alleen de titels schuiven
  // opzij wanneer ze anders tegen elkaar of buiten de rechterrand komen.
  const x=(d:number)=>breed*(.09+.78*(d-start)/(einde-start));
  let begin=rand;
  const kolommen=dagen.map((d,i)=>{
    const stip=x(d);
    const laatstePlek=breed-rand-vak-(dagen.length-1-i)*(vak+ruimte);
    const links=Math.min(laatstePlek,Math.max(begin,stip-vak/2));
    begin=links+vak+ruimte;
    const groep=groepen.get(d)!;
    const datumBreedte=datumBreedtes.get(groep[0].dag) ?? 48;
    const label:DatumLabel={stip,breedte:datumBreedte,links:Math.max(0,Math.min(breed-datumBreedte,stip-datumBreedte/2)),verschuiving:-50};
    const inset=Math.min(12,vak/2);
    const aansluiting=Math.max(links+inset,Math.min(links+vak-inset,stip));
    return {d,links,stip,datumRij:0,label,aansluiting,groep,hoog:[32,60,44][i%3]};
  });
  // Datumlabels zoveel mogelijk op dezelfde regel houden. Bij een botsing
  // schuiven alleen de buitenste labels op; de tussenliggende blijven zo veel
  // mogelijk onder hun eigen stip. Pas als een hele regel écht niet past, komt
  // er een tweede datumregel.
  const datumRuimte=4;
  const datumRijen:DatumLabel[][]=[];
  const zetVerschuiving=(label:DatumLabel)=>{
    label.verschuiving=label.breedte ? ((label.links-label.stip)/label.breedte)*100 : -50;
  };
  for (const kolom of kolommen) {
    const label=kolom.label;
    let gekozenRij=-1;
    for (let r=0;r<datumRijen.length;r++) {
      const kandidaat=[...datumRijen[r],label];
      const positiesRij=plaatsDatumRij(kandidaat,breed,datumRuimte);
      if (!positiesRij) continue;
      kandidaat.forEach((item,index)=>{ item.links=positiesRij[index]; zetVerschuiving(item); });
      datumRijen[r]=kandidaat;
      gekozenRij=r;
      break;
    }
    if (gekozenRij<0) {
      const positiesRij=plaatsDatumRij([label],breed,datumRuimte);
      label.links=positiesRij?.[0] ?? Math.max(0,Math.min(breed-label.breedte,label.stip-label.breedte/2));
      zetVerschuiving(label);
      datumRijen.push([label]);
      gekozenRij=datumRijen.length-1;
    }
    kolom.datumRij=gekozenRij;
  }
  return {breed,kolommen,vak,extraDatumRuimte:(datumRijen.length-1)*18};
}

export function KomendeActies({klok,mailOpen}:{klok:number;mailOpen:boolean}) {
  const inbox=useInbox();
  const { settings, account } = useApp();
  const [afvalResultaat, zetAfvalResultaat] = useState<{sleutel:string;volgende:AfvalVolgende|null}|null>(null);
  const afvalPostcode = (settings.afvalPostcode ?? "").trim();
  const afvalHuisnummer = (settings.afvalHuisnummer ?? "").trim();
  const afvalUrl = (settings.afvalUrl ?? "").trim() || AFVAL_STANDAARD_URL;
  const afvalBakken = (settings.afvalBakken ?? []).join(",");
  const vandaag = dashboardDate(new Date(klok));
  const afvalSleutel=JSON.stringify([account?.email??"",afvalPostcode,afvalHuisnummer,afvalUrl,afvalBakken,vandaag]);
  const volgendeAfval=afvalResultaat?.sleutel===afvalSleutel?afvalResultaat.volgende:null;
  useEffect(() => {
    if (!account?.email || !afvalPostcode || !afvalHuisnummer || !afvalBakken) {
      zetAfvalResultaat(null);
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      postcode: afvalPostcode,
      huisnummer: afvalHuisnummer,
      url: afvalUrl,
      bakken: afvalBakken,
    });
    fetch("/api/afvalkalender?" + params, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => response.ok ? await response.json() : null)
      .then((data) => {
        if (!controller.signal.aborted) zetAfvalResultaat({sleutel:afvalSleutel,volgende:data?.volgende ?? null});
      })
      .catch(() => {
        if (!controller.signal.aborted) zetAfvalResultaat(null);
      });
    return () => controller.abort();
  }, [account?.email,afvalPostcode, afvalHuisnummer, afvalUrl, afvalBakken, vandaag,afvalSleutel]);
  const afvalActie: TijdlijnActie | null = volgendeAfval && volgendeAfval.datum >= vandaag
    ? (() => {
        const item: MailAssessment = {
          conversationId: `afval:${volgendeAfval.datum}:${volgendeAfval.bakId}`,
          subject: volgendeAfval.bak,
          shortSubject: volgendeAfval.label,
          from: "Afvalkalender",
          fromEmail: "",
          classification: "info",
          nextAction: "Geen actie",
          priorityReason: "",
          tier: "hoeft_niet",
          sourceMessageId: "",
          receivedAt: `${volgendeAfval.datum}T00:00:00.000Z`,
          updatedAt: new Date(klok).toISOString(),
        };
        return {
          item,
          titel: volgendeAfval.bak,
          bedrag: "",
          dag: volgendeAfval.datum,
          dagen: Math.round((Date.parse(`${volgendeAfval.datum}T00:00:00Z`) - Date.parse(`${vandaag}T00:00:00Z`)) / 86_400_000),
          bronVerwijderd: false,
          afval: { url: volgendeAfval.url || afvalUrl, adres: volgendeAfval.adres },
        };
      })()
    : null;
  const acties: TijdlijnActie[] = [
    ...komendeActies(inbox.items, new Date(klok), inbox.verwijderdeMails, tijdlijnHorizonDagen),
    ...(afvalActie ? [afvalActie] : []),
  ].filter(actie => actie.dagen <= tijdlijnHorizonDagen).sort((a, b) => a.dagen - b.dagen);
  const documentvel = useGskinDocumentvel();
  const sleutel = (actie: KomendeActie) => `tijdlijn:${actie.item.conversationId}`;
  const gekozen = acties.find(actie => sleutel(actie) === documentvel?.sleutel);
  const vak=useRef<HTMLDivElement>(null);
  const [breedte,meet]=useState(0);
  const [datumBreedtes,zetDatumBreedtes]=useState(() => new Map<string,number>());
  const datums=acties.map(actie=>actie.dag).join(",");
  const asRef=useRef<HTMLDivElement>(null);
  const lijnRef=useRef<SVGPathElement>(null);
  const stippenRef=useRef<SVGGElement>(null);
  const herMeetRef=useRef<(()=>void)|null>(null);
  const [laag,zetLaag]=useState<HTMLElement | null>(null);
  const zichtbaar=acties.length>0;
  useLayoutEffect(()=>{
    zetLaag(vak.current?.closest<HTMLElement>(".gskin2-dashboard") ?? null);
  },[zichtbaar]);

  useLayoutEffect(()=>{
    const lijn=lijnRef.current;
    const as=asRef.current;
    const venster=vak.current;
    const kolommen=venster?.closest(".gskin2-columns");
    const midden=venster?.closest<HTMLElement>(".gskin2-midden");
    const context=kolommen?.querySelector<HTMLElement>(".gskin2-context-inhoud");
    const contextVak=context?.closest<HTMLElement>(".gskin2-context-vak") ?? context;
    const rail=kolommen?.querySelector(".atelier-rail");
    if(!lijn || !as || !venster || !kolommen || !context || !rail) return;
    const pasAan=()=>{
      const ar=as.getBoundingClientRect();
      const start=kolommen.getBoundingClientRect().left;
      const einde=venster.getBoundingClientRect().right;
      const y=Math.floor(ar.top)+.5;
      const x=Math.floor(einde)+.5;
      const contextBoven=context.getBoundingClientRect();
      const zoom=context.offsetWidth ? contextBoven.width/context.offsetWidth : 1;
      if (!ar.width || !zoom) return;
      const hoogte=Math.max(0,(y-contextBoven.top)/zoom);
      context.style.setProperty("--gskin2-context-hoogte",`${hoogte}px`);
      if(contextVak){
        const vakBoven=contextVak.getBoundingClientRect();
        contextVak.style.setProperty("--gskin2-context-streep",`${Math.max(0,(y-vakBoven.top)/zoom)}px`);
      }

      // The inbox overlays the map, but its scrolling window ends at this
      // same physical timeline rule. Convert viewport pixels back to the
      // panel's own CSS pixels, also when the dashboard is zoomed.
      if(midden&&midden.offsetHeight){
        const kader=midden.getBoundingClientRect(),schaal=kader.height/midden.offsetHeight;
        if(Number.isFinite(schaal)&&schaal>0)midden.style.setProperty("--gskin2-inbox-onderruimte",`${Math.max(0,Math.min(midden.offsetHeight,(kader.bottom-y)/schaal))}px`);
      }

      const laatsteBestelling=rail.querySelector(".bestellingen-lijst > li:last-child");
      const taken=rail.querySelectorAll(".atelier-todo,.atelier-taak");
      const doel=laatsteBestelling??taken[taken.length-1];
      const top=doel?.getBoundingClientRect().bottom??y;
      lijn.setAttribute("d",`M ${start} ${y} H ${x}${top<y ? ` V ${top}` : ""}`);
      lijn.setAttribute("stroke",getComputedStyle(kolommen).getPropertyValue("--atelier-tijdlijn").trim());
      const stippen=stippenRef.current;
      if(stippen){
        while(stippen.firstChild) stippen.removeChild(stippen.firstChild);
        const kader=venster.getBoundingClientRect();
        kolommen.querySelectorAll<HTMLButtonElement>(".komend-dag").forEach(knop=>{
          const r=knop.getBoundingClientRect();
          if(!r.width) return;
          const schaal=r.width/18;
          const straal=4.5*schaal;
          const cx=r.left+r.width/2;
          // De SVG ligt over de hele pagina; verberg balletjes die buiten het
          // zichtbare tijdlijnvenster vallen.
          if(cx-straal<kader.left || cx+straal>kader.right) return;
          const stip=document.createElementNS("http://www.w3.org/2000/svg","circle");
          stip.setAttribute("cx",`${cx}`);
          stip.setAttribute("cy",`${r.top+r.height*(12.5/24)}`);
          stip.setAttribute("r",`${straal}`);
          stip.setAttribute("class","tijdlijn-stip");
          if(knop.dataset.verstreken==="true") stip.setAttribute("data-verstreken","true");
          stippen.appendChild(stip);
        });
      }
    };
    herMeetRef.current=pasAan;
    pasAan();
    const obs=new ResizeObserver(pasAan);
    const railScroll=rail.querySelector<HTMLElement>(".atelier-rail-scroll");
    for (const element of [kolommen,context,rail,railScroll,as,venster,midden]) if(element) obs.observe(element);
    const tabs=new MutationObserver(pasAan);
    if(context.parentElement) tabs.observe(context.parentElement,{childList:true});
    tabs.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
    // De rechterkolom krijgt zijn rijen (bestellingen, incasso's, to-do's)
    // vaak pas na de eerste meting binnen. Zonder deze observatie bleef de
    // verticale lijn op de oude hoogte staan tot er in de kolom werd gescrold.
    tabs.observe(rail,{childList:true,subtree:true,characterData:true});
    let actief=true;
    document.fonts?.ready.then(()=>{ if(actief) pasAan(); });
    window.addEventListener("resize",pasAan);
    window.addEventListener("scroll",pasAan,{passive:true,capture:true});
    return ()=>{
      actief=false;
      obs.disconnect();
      tabs.disconnect();
      context.style.removeProperty("--gskin2-context-hoogte");
      contextVak?.style.removeProperty("--gskin2-context-streep");
      midden?.style.removeProperty("--gskin2-inbox-onderruimte");
      if(herMeetRef.current===pasAan) herMeetRef.current=null;
      window.removeEventListener("resize",pasAan);
      window.removeEventListener("scroll",pasAan,true);
    };
  },[laag,zichtbaar,breedte]);
  useLayoutEffect(()=>{
    herMeetRef.current?.();
  },[datums,breedte,datumBreedtes]);
  useLayoutEffect(()=>{
    if (!vak.current) return;
    const element=vak.current;
    const observer=new ResizeObserver(()=>meet(element.clientWidth));
    observer.observe(element);
    meet(element.clientWidth);
    return ()=>observer.disconnect();
  },[zichtbaar]);
  useLayoutEffect(()=>{
    const labels=vak.current?.querySelectorAll<HTMLElement>("[data-tijdlijn-datum]");
    if (!labels?.length) return;
    const meetDatums=()=>{
      // offsetWidth is in dezelfde CSS-pixels als de baan, ook bij dashboardzoom.
      const volgende=new Map(Array.from(labels,label=>[label.dataset.tijdlijnDatum!,label.offsetWidth]));
      zetDatumBreedtes(huidig=>huidig.size===volgende.size &&
        [...volgende].every(([dag,maat])=>huidig.get(dag)===maat) ? huidig : volgende);
    };
    meetDatums();
    const observer=new ResizeObserver(meetDatums);
    labels.forEach(label=>observer.observe(label));
    return ()=>observer.disconnect();
  },[datums]);
  if (!zichtbaar) return null;
  const {breed,kolommen,vak:labelBreedte,extraDatumRuimte}=posities(acties,breedte,datumBreedtes);
  function open(event: MouseEvent<HTMLButtonElement>, actie: TijdlijnActie) {
    if (actie.afval) {
      documentvel?.open(event, {
        sleutel: "afvalkalender",
        titel: "Afvalkalender",
        inhoud: <AfvalkalenderDocument url={actie.afval.url} />,
      });
      return;
    }
    documentvel?.open(event, { sleutel: sleutel(actie), titel: actie.titel, inhoud: actie.bronVerwijderd
      ? <AtelierDetail item={actie.item} parts={[]} actions={null} documentvel />
      : <GskinMailDocument item={actie.item} /> });
  }
  return <>{laag && createPortal(<svg className="tijdlijn-lijn" data-mail-open={mailOpen} aria-hidden="true">
    <defs><filter id="tijdlijn-stip-blur" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.5" /></filter></defs>
    <path ref={lijnRef} fill="none" />
    <g ref={stippenRef} className="tijdlijn-stippen" filter={mailOpen ? "url(#tijdlijn-stip-blur)" : undefined} />
  </svg>,laag)}
  <div className="komend-schil">
  <section className="komend" data-mail-open={mailOpen} inert={mailOpen} aria-label="Wat in het vat zit.">
    <header>
      <h2 className="komend-titel-weg">Wat in het <span className="komend-vat">vat</span> zit<span>.</span></h2>
    </header>
    <div className="komend-venster" ref={vak} style={{paddingBottom:extraDatumRuimte}}>
      <div className="komend-baan" style={{width:breed}}>
        <div ref={asRef} className="komend-as" aria-hidden="true"/>
        {kolommen.map(({d,links,stip,datumRij,label,aansluiting,groep,hoog})=>{
          const volgende=groep[(groep.findIndex(actie => actie === gekozen)+1)%groep.length];
          const horizontaal=aansluiting-stip;
          return <div key={d} className="komend-groep" style={{left:links,width:labelBreedte,paddingBottom:hoog}}>
            {groep.map(actie=>{
              const afzender=!actie.afval&&!actie.bedrag
                ? postitAfzenderNaam(zonderBedrijfsvorm(actie.item.from||"")||actie.titel,actie.item.fromEmail)
                : "";
              const boven=actie.afval ? "Afval" : actie.titel;
              const onder=actie.afval ? actie.titel : (afzender||actie.bedrag);
              return <button type="button" key={actie.item.conversationId} className="komend-label focus-ring"
                onClick={event=>open(event,actie)} title={actie.titel+" · "+(actie.item.shortSubject||actie.item.subject)}
                aria-label={[boven,onder,actie.item.invoice?.invoiceNumber,datum(actie.dag)].filter(Boolean).join(", ")}
                aria-haspopup="dialog" aria-expanded={gekozen===actie} data-gskin-document-bron>
                <span>{boven}</span>
                {onder && <strong>{onder}</strong>}
              </button>;
            })}
            <span className="komend-stam" style={{left:stip-links,height:Math.hypot(hoog,horizontaal),
              transform:`rotate(${Math.atan2(horizontaal,hoog)}rad)`}} aria-hidden="true"/>
            <button type="button" className="komend-dag focus-ring" style={{left:stip-links}}
              aria-pressed={gekozen?.dagen===d} data-verstreken={d<0} data-gskin-document-bron
              aria-label={datum(groep[0].dag)+", "+groep.length+" "+(groep.length===1?"actie":"acties")+", "+volgende.titel}
              onClick={event=>open(event,volgende)}><span data-tijdlijn-datum={groep[0].dag} style={{top:25+datumRij*18,transform:`translateX(${label.verschuiving}%)`}}>{datum(groep[0].dag)}</span></button>
          </div>;
        })}
      </div>
    </div>
  </section>
  </div></>;
}
