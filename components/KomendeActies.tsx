"use client";

import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { komendeActies, type KomendeActie } from "@/lib/agent/komende-acties";
import { useInbox } from "./AgentInbox";
import { GskinMailDocument, useGskinDocumentvel } from "./GskinDocumentvel";
import { AtelierDetail } from "./AtelierDetail";

const datum=(dag:string,metDag=true)=>new Date(dag).toLocaleDateString("nl-NL",{
  timeZone:"UTC",month:"short",day:metDag?"numeric":undefined,
});

type DatumLabel = { stip: number; breedte: number; links: number; verschuiving: number };

function posities(acties:KomendeActie[],breedte:number,datumBreedtes:Map<string,number>) {
  const groepen=new Map<number,KomendeActie[]>();
  for (const actie of acties) {
    const groep=groepen.get(actie.dagen) ?? [];
    groep.push(actie);
    groepen.set(actie.dagen,groep);
  }
  const dagen=[...groepen.keys()];
  const start=Math.min(0,dagen[0]);
  const einde=Math.max(1,dagen[dagen.length-1]);
  const ruimte=10, rand=8;
  const vasteRuimte=2*rand+(dagen.length-1)*ruimte;
  const breed=Math.max(breedte,vasteRuimte+dagen.length*88);
  const vak=Math.min(154,Math.floor((breed-vasteRuimte)/dagen.length));
  // De stippen volgen de schaal van de zichtbare baan. Alleen de titels schuiven
  // opzij wanneer ze anders tegen elkaar of buiten de rechterrand komen.
  const x=(d:number)=>breed*(.09+.78*(d-start)/(einde-start));
  const datumRijen:DatumLabel[][]=[];
  const datumRuimte=4;
  let begin=rand;
  const kolommen=dagen.map((d,i)=>{
    const stip=x(d);
    const laatstePlek=breed-rand-vak-(dagen.length-1-i)*(vak+ruimte);
    const links=Math.min(laatstePlek,Math.max(begin,stip-vak/2));
    begin=links+vak+ruimte;
    const groep=groepen.get(d)!;
    const datumBreedte=datumBreedtes.get(groep[0].dag) ?? 48;
    const label:DatumLabel={stip,breedte:datumBreedte,links:stip-datumBreedte/2,verschuiving:-50};
    let datumRij=0;
    for (;datumRij<datumRijen.length;datumRij++) {
      const rij=datumRijen[datumRij];
      const vorige=rij[rij.length-1];
      if (label.links>=vorige.links+vorige.breedte+datumRuimte) break;

      // Bij botsing eindigt het linker label onder zijn stip en begint
      // het rechter label onder die van zichzelf.
      const ervoor=rij[rij.length-2];
      const vorigeLinks=vorige.stip-vorige.breedte;
      const minimumLinks=ervoor ? ervoor.links+ervoor.breedte+datumRuimte : 0;
      if (vorigeLinks<minimumLinks || stip-vorige.stip<datumRuimte || stip+datumBreedte>breed) continue;

      vorige.links=vorigeLinks;
      vorige.verschuiving=-100;
      label.links=stip;
      label.verschuiving=0;
      break;
    }
    (datumRijen[datumRij] ??= []).push(label);
    const aansluiting=Math.max(links+12,Math.min(links+vak-12,stip));
    return {d,links,stip,datumRij,label,aansluiting,groep,hoog:[32,60,44][i%3]};
  });
  return {breed,kolommen,vak,extraDatumRuimte:(datumRijen.length-1)*18};

}

export function KomendeActies({klok,mailOpen}:{klok:number;mailOpen:boolean}) {
  const inbox=useInbox();
  const acties=komendeActies(inbox.items,new Date(klok),inbox.verwijderdeMails);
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

      const laatsteBestelling=rail.querySelector(".bestellingen-lijst > li:last-child");
      const taken=rail.querySelectorAll(".atelier-todo,.atelier-taak");
      const doel=laatsteBestelling??taken[taken.length-1];
      const top=doel?.getBoundingClientRect().bottom??y;
      lijn.setAttribute("d",`M ${start} ${y} H ${x}${top<y ? ` V ${top}` : ""}`);
      lijn.setAttribute("stroke",getComputedStyle(kolommen).getPropertyValue("--atelier-tijdlijn").trim());
      const stippen=stippenRef.current;
      if(stippen){
        while(stippen.firstChild) stippen.removeChild(stippen.firstChild);
        kolommen.querySelectorAll<HTMLButtonElement>(".komend-dag").forEach(knop=>{
          const r=knop.getBoundingClientRect();
          if(!r.width) return;
          const schaal=r.width/18;
          const stip=document.createElementNS("http://www.w3.org/2000/svg","circle");
          stip.setAttribute("cx",`${r.left+r.width/2}`);
          stip.setAttribute("cy",`${r.top+r.height*(12.5/24)}`);
          stip.setAttribute("r",`${4.5*schaal}`);
          stip.setAttribute("class","tijdlijn-stip");
          if(knop.dataset.verstreken==="true") stip.setAttribute("data-verstreken","true");
          stippen.appendChild(stip);
        });
      }
    };
    herMeetRef.current=pasAan;
    pasAan();
    const obs=new ResizeObserver(pasAan);
    for (const element of [kolommen,context,rail,as,venster]) obs.observe(element);
    const tabs=new MutationObserver(pasAan);
    if(context.parentElement) tabs.observe(context.parentElement,{childList:true});
    tabs.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
    window.addEventListener("resize",pasAan);
    window.addEventListener("scroll",pasAan,{passive:true,capture:true});
    return ()=>{
      obs.disconnect();
      tabs.disconnect();
      context.style.removeProperty("--gskin2-context-hoogte");
      contextVak?.style.removeProperty("--gskin2-context-streep");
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
  function open(event: MouseEvent<HTMLButtonElement>, actie: KomendeActie) {
    documentvel?.open(event, { sleutel: sleutel(actie), titel: actie.titel, inhoud: actie.bronVerwijderd
      ? <AtelierDetail item={actie.item} parts={[]} actions={null} documentvel />
      : <GskinMailDocument item={actie.item} /> });
  }
  return <>{laag && createPortal(<svg className="tijdlijn-lijn" data-mail-open={mailOpen} aria-hidden="true"><path ref={lijnRef} fill="none" /><g ref={stippenRef} className="tijdlijn-stippen" /></svg>,laag)}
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
            {groep.map(actie=>
              <button type="button" key={actie.item.conversationId} className="komend-label focus-ring"
                onClick={event=>open(event,actie)} title={actie.titel+" · "+(actie.item.shortSubject||actie.item.subject)}
                aria-label={[actie.titel,actie.bedrag,actie.item.invoice?.invoiceNumber,datum(actie.dag)].filter(Boolean).join(", ")}
                aria-haspopup="dialog" aria-expanded={gekozen===actie} data-gskin-document-bron>
                <span>{actie.titel}</span>
                {actie.bedrag && <strong>{actie.bedrag}</strong>}
              </button>)}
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
  </section></>;
}
