"use client";
import { LICHTPUNTEN, lichtClip } from "@/lib/hue/street";

export function HueCustomLights({ aan, lichten, kies, wissel }: {
  aan: boolean; lichten: string[]; kies: (aan: boolean) => void; wissel: (id: string) => void;
}) {
  return <section className="space-y-2">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[13px] font-medium">Custom lights</span>
      <select aria-label="Lichtverdeling" value={aan ? "custom" : "default"} onChange={e => kies(e.target.value === "custom")} className="veld-underline text-[13px]">
        <option value="default">Standaard</option><option value="custom">Custom lights</option>
      </select>
    </div>
    {aan && <>
      <p className="text-[12px] text-[var(--muted)]">Klik op een raam, deur of lichtpunt om het aan of uit te zetten. Iedere klik wordt opgeslagen.</p>
      <div className="relative isolate aspect-[2/1] overflow-hidden rounded-lg bg-[#0d0f18]">
        <img src="/hue/street-night.png" alt="Hue-straat met vier woningen" className="absolute inset-0 size-full" draggable={false}/>
        {LICHTPUNTEN.filter(punt => punt.soort === "windows" && lichten.includes(punt.id)).map(punt => <span key={punt.id + punt.masker} className="thuis-gloed" style={{ backgroundColor:"#ffc98a", opacity:.85, maskImage:`url(/hue/${punt.soort}-house-${punt.masker}.png)`, WebkitMaskImage:`url(/hue/${punt.soort}-house-${punt.masker}.png)`, clipPath:lichtClip(punt) }}/>)}
        <div className="thuis-gevel"><img src="/hue/street-night.png" alt="" className="absolute inset-0 size-full" draggable={false}/></div>
        {LICHTPUNTEN.filter(punt => punt.soort === "exterior" && lichten.includes(punt.id)).map(punt => <span key={punt.id + punt.masker} className="thuis-gloed thuis-buitenlicht" style={{ backgroundColor:"#ffc98a", opacity:.85, maskImage:`url(/hue/${punt.soort}-house-${punt.masker}.png), linear-gradient(to bottom, #000 74%, rgba(0,0,0,.32) 84%)`, WebkitMaskImage:`url(/hue/${punt.soort}-house-${punt.masker}.png), linear-gradient(to bottom, #000 74%, rgba(0,0,0,.32) 84%)`, clipPath:lichtClip(punt) }}/>)}
        <span className="thuis-lantaarn-grond"/>
        <span className="thuis-straatlantaarn"/>
        {LICHTPUNTEN.filter((punt, index) => LICHTPUNTEN.findIndex(p => p.id === punt.id) === index).map(punt => {
          const [links,boven,rechts,onder] = punt.vlak;
          const gekozen = lichten.includes(punt.id);
          const knopBoven = boven;
          return <button key={punt.id} type="button" aria-label={`Huis ${punt.huis}: ${punt.naam}`} title={`Huis ${punt.huis}: ${punt.naam}`} aria-pressed={gekozen}
            onClick={() => wissel(punt.id)} className="absolute rounded-sm border border-transparent hover:border-white focus-visible:border-white focus-visible:outline-none"
            style={{ left:`${punt.soort === "exterior" ? (links+rechts)/2-1.6 : links}%`, top:`${punt.soort === "exterior" ? (boven+onder)/2-2.5 : knopBoven}%`, width:`${punt.soort === "exterior" ? 3.2 : rechts-links}%`, height:`${punt.soort === "exterior" ? 5 : onder-knopBoven}%` }} />;
        })}
      </div>
    </>}
  </section>;
}
