"use client";

import { useEffect, useRef, useState } from "react";
import { Brain, AudioLines, ArrowUpRight, Sparkles, ShieldCheck, Database, LoaderCircle, ChevronRight, ChevronDown } from "lucide-react";
import { useApp } from "./AppProvider";
import { useInbox } from "./AgentInbox";
import { annuleerHermesVragen, leesHermesStatus, leesHermesReactie, vraagHermes, maakHermesSnapshot, type HermesStatus } from "@/lib/sam-hermes";
import { leesSamKarakter, bewaarSamKarakter, SAM_KARAKTER_MAX } from "@/lib/sam-karakter";
import { leesSamStem } from "@/lib/sam-stem";
import { useVoiceEngine } from "@/lib/voice-engine";

const kaart = "rounded-2xl border border-[var(--line)] bg-[var(--card)]";
const label = "text-[11px] font-medium uppercase tracking-[.15em] text-[var(--muted)]";
const knop = "glass-chip focus-ring rounded-full px-4 py-2 text-[13px] font-medium text-[var(--ink)] disabled:opacity-40";
const accent = "var(--atelier-accent,var(--blue))";
function useStatus(desktop:boolean) {
  const [status, zetStatus] = useState<HermesStatus | null>(null);
  const [fout, zetFout] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    const controller = new AbortController();
    const laad=()=>void leesHermesStatus(controller.signal).then(data=>{if(!controller.signal.aborted){zetStatus(data);zetFout(false);}}).catch(()=>{if(!controller.signal.aborted)zetFout(true);});
    laad(); const timer=window.setInterval(laad,10000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[desktop]);
  return {status,fout};
}
function StatusPill({aan, status, fout}:{aan:boolean; status:HermesStatus|null; fout:boolean}) {
  const tekst=!aan?"Oude route actief":fout?"Hermes niet bereikbaar":status?.beschikbaar?"Lokaal beschikbaar":status?status.melding:"Controleren…";
  const kleur=!aan?"var(--muted)":status?.beschikbaar?"var(--dot-green)":"var(--dot-orange)";
  return <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted)]"><span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{background:kleur}}/>{tekst}</span>;
}
function RijLink({titel,sub,waarde,onClick}:{titel:string;sub:string;waarde?:string;onClick:()=>void}) {
  return <button type="button" onClick={onClick} className="focus-ring flex w-full items-center gap-3 px-4 py-3.5 text-left">
    <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium text-[var(--ink)]">{titel}</span><span className="mt-0.5 block text-[12px] leading-snug text-[var(--muted)]">{sub}</span></span>
    {waarde&&<span className="max-w-[35%] truncate text-[12px] text-[var(--muted)]">{waarde}</span>}<ChevronRight size={17} className="shrink-0 text-[var(--muted)]"/>
  </button>;
}
export function AgentInstellingen({provider,onProvider,onVoorkeuren,onAssistent,onHermes,onPhonic}:{provider:string;onProvider:()=>void;onVoorkeuren:()=>void;onAssistent:()=>void;onHermes:()=>void;onPhonic:()=>void}) {
  const {desktop,settings}=useApp();
  const aan=desktop&&settings.hermesAan;
  return <div className="space-y-5 text-[var(--ink)]">
    <div><p className={`${label} mb-2 px-1`}>Agents</p><div className={`${kaart} divide-y divide-[var(--line)]`}>
      <RijLink titel="Hermes" sub="Lokale intelligentie, briefings en geheugen" waarde={aan?"Actief":desktop?"Uit":"Mac"} onClick={onHermes}/>
      <RijLink titel="Phonic" sub="Live gesprekken en maandbudget" onClick={onPhonic}/>
    </div></div>
    <div><p className={`${label} mb-2 px-1`}>Werkafspraken & triage</p><div className={`${kaart} divide-y divide-[var(--line)]`}>
      <RijLink titel="Mailtriage-provider" sub={aan?"Blijft verantwoordelijk voor classificatie en betrouwbare brondata.":"Provider voor analyse van inkomende mail."} waarde={provider} onClick={onProvider}/>
      <RijLink titel="Persoonlijke voorkeuren" sub="Werkafspraken en gedragsregels behouden." onClick={onVoorkeuren}/>
      {desktop&&<RijLink titel="Assistent" sub="Karakter, testgesprek en stem" onClick={onAssistent}/>}
    </div></div>
  </div>;
}
export function PhonicMenu({onDashboard,onInstellingen}:{onDashboard:()=>void;onInstellingen:()=>void}) {
  return <div className="space-y-5 text-[var(--ink)]"><div className={`${kaart} divide-y divide-[var(--line)]`}>
    <RijLink titel="Dashboard" sub="Verbruik, resterend tegoed en resetdatum" onClick={onDashboard}/>
    <RijLink titel="Instellingen" sub="Account, stem, Hey Sam, mobiel bellen en budgetlimiet" onClick={onInstellingen}/>
  </div></div>;
}
export function HermesAgentInstellingen({onBrein}:{onBrein:()=>void}) {
  const {desktop,settings,updateSettings}=useApp();
  const aan=desktop&&settings.hermesAan;
  const {status,fout}=useStatus(desktop);
  return <div className="space-y-5 text-[var(--ink)]">
    <div className={`${kaart} relative overflow-hidden p-5`} style={{background:`linear-gradient(145deg,color-mix(in srgb,${accent} 12%,var(--card)),var(--card) 72%)`}}>
      <div className="flex items-start gap-4"><div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-[var(--line)] bg-[var(--card)]" style={{color:accent}}><Brain size={25} strokeWidth={1.5}/></div>
        <div className="min-w-0 flex-1"><p className={label}>Intelligentie · Focus Studio</p><h3 className="mt-1 text-[24px] font-semibold tracking-tight">{aan?"Hermes Agent":"Focus AI"}</h3><StatusPill aan={aan} status={status} fout={fout}/></div></div>
      <p className="mt-4 text-[14px] leading-relaxed text-[var(--muted)]">{aan?"Sam denkt zelf na, raadpleegt alleen relevante Focus-feiten en houdt lokaal geheugen bij. De bestaande AI-route wordt niet aangeroepen.":"De bestaande lokale AI-route en vaste Focus-regels zijn actief. Probeer Hermes wanneer je Sam meer zelfstandigheid wilt geven."}</p>
      <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-[var(--line)] bg-[var(--card)] p-3">
        <div><div className="text-[15px] font-medium">Hermes gebruiken</div><div className="text-[12px] text-[var(--muted)]">{desktop?"Experimenteel · alleen deze Mac":"Beschikbaar in de Mac-app"}</div></div>
        <button type="button" role="switch" aria-label="Hermes gebruiken" aria-checked={aan} disabled={!desktop} onClick={()=>{annuleerHermesVragen(); updateSettings({hermesAan:!aan});}} className="focus-ring relative h-7 w-12 shrink-0 rounded-full border border-[var(--line)] transition-colors disabled:opacity-40" style={{background:aan?accent:"var(--line)"}}><span aria-hidden className="absolute top-[3px] h-5 w-5 rounded-full bg-white shadow-sm transition-[left]" style={{left:aan?24:3}}/></button>
      </div>
    </div>
    {aan ? <div className={kaart}><div className="p-4"><p className={label}>Hermes · lokale runtime</p><div className="mt-3 grid grid-cols-2 gap-3">
      <div className="rounded-xl bg-[var(--surface,var(--card))] p-3 border border-[var(--line)]"><div className="text-[11px] text-[var(--muted)]">Model</div><div className="mt-1 text-[15px] font-semibold">Qwen3.5 9B</div></div>
      <div className="rounded-xl bg-[var(--surface,var(--card))] p-3 border border-[var(--line)]"><div className="text-[11px] text-[var(--muted)]">Context</div><div className="mt-1 text-[15px] font-semibold">64K tokens</div></div></div>
      <div className="mt-3 space-y-2 text-[13px] text-[var(--muted)]"><div className="flex items-center gap-2"><Database size={16}/> Accountgebonden lokaal geheugen</div><div className="flex items-center gap-2"><ShieldCheck size={16}/> Alleen-lezen Focus-tools · geen externe acties</div><div className="flex items-center gap-2"><Sparkles size={16}/> Kan zelf besluiten stil te blijven</div></div>
      {!status?.beschikbaar&&<p className="mt-3 text-[12px] text-[var(--muted)]">{fout?"Start de nieuwste Mac-build en controleer Hermes.":status?.melding??"Lokale beschikbaarheid wordt gecontroleerd."} Zet Hermes uit om direct naar de oorspronkelijke route terug te keren.</p>}</div></div> : <div className={`${kaart} p-4`}><p className={label}>Bestaande route</p><h4 className="mt-2 text-[16px] font-semibold">{desktop?"Ollama · Qwen2.5 3B":"Lokale of gedeelde briefing"}</h4><p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">De vertrouwde briefing, reacties en Focus-regels blijven beschikbaar. Alle instellingen worden bewaard bij een wissel.</p></div>}
    {desktop&&<div className={kaart}><RijLink titel="Het Brein" sub="Persoonlijke herinneringen, geordend in categorieën en subcategorieën." onClick={onBrein}/></div>}
  </div>;
}
export function SamInstellingen({onAgent,onStem}:{onAgent:()=>void;onStem:()=>void}) {
  const {desktop,settings,account,brief,ready,calendarError}=useApp(); const inbox=useInbox(); const aan=desktop&&settings.hermesAan;
  const {status,fout}=useStatus(desktop); const voice=useVoiceEngine();
  const [karakter, zetKarakter] = useState(leesSamKarakter);
  const [karakterOpen,zetKarakterOpen]=useState(false);
  const [bewaard, zetBewaard] = useState(leesSamKarakter); const [melding, zetMelding] = useState("");
  const [vraag,zetVraag]=useState(""); const [antwoord,zetAntwoord]=useState("");const [bezig,zetBezig]=useState(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{controller.current?.abort();controller.current=null;zetBezig(false);zetAntwoord("");},[aan]);
  async function test() {
    if(!vraag.trim()||bezig||!aan)return;
    const c=new AbortController();controller.current=c;zetBezig(true);zetAntwoord("");
    const result=await vraagHermes("reactie",{gebeurtenis:"directe gebruikersvraag",vraag:vraag.trim(),gevraagd:true,feiten:{}},c.signal,fetch,{account:account?.email,snapshot:{...maakHermesSnapshot(new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"}),inbox.items,brief.events,[],{morgen:brief.tomorrowEvents,mail:!inbox.loading&&!inbox.error,agenda:ready&&!calendarError,taken:false}),takenBeschikbaar:false}});
    if(c.signal.aborted)return;
    zetAntwoord(leesHermesReactie(result.waarde) || result.reden || "Sam gaf geen bruikbaar antwoord.");zetBezig(false);controller.current=null;
  }
  return <div className="space-y-5 text-[var(--ink)]">
    <div className={`${kaart} p-5`} style={{background:`linear-gradient(145deg,color-mix(in srgb,${accent} 13%,var(--card)),var(--card) 75%)`}}>
      <div className="flex items-start justify-between gap-3"><div><p className={label}>Persoonlijke assistent</p><h3 className="mt-1 text-[32px] tracking-tight font-semibold">Sam<span style={{color:accent}}>.</span></h3><StatusPill aan={aan} status={status} fout={fout}/></div><div className="grid size-14 place-items-center rounded-full border border-[var(--line)] bg-[var(--card)]" style={{color:accent}}><Sparkles size={27} strokeWidth={1.4}/></div></div>
      <p className="mt-4 text-[14px] leading-relaxed text-[var(--muted)]">{aan?"Aangedreven door Hermes. Sam bepaalt zelf welke informatie relevant is en gebruikt haar eigen geheugen. Haar stem en persoonlijkheid blijven van jou.":"Aangedreven door de bestaande Focus AI-route. Sam gebruikt je karakterprofiel voor briefings en reacties."}</p>
      <button type="button" className={`${knop} mt-4 inline-flex items-center gap-2`} onClick={onAgent}>Engine-instellingen <ArrowUpRight size={13}/></button>
    </div>
    <div className={`${kaart} overflow-hidden`}>
      <button type="button" className="focus-ring flex w-full items-center justify-between gap-4 p-4 text-left" aria-expanded={karakterOpen} aria-controls="sam-karakter-veld" onClick={()=>zetKarakterOpen(v=>!v)}>
        <div className="min-w-0"><p className={label}>Identiteit</p><div className="mt-1 text-[17px] font-semibold">Karakter</div><p className="mt-1 text-[12px] text-[var(--muted)]">{karakter.trim()!==bewaard?"Niet-opgeslagen wijzigingen":"Bekijk of bewerk Sam haar karakter"}</p></div>
        <ChevronDown size={18} className={`shrink-0 transition-transform ${karakterOpen?"rotate-180":""}`} />
      </button>
      {karakterOpen&&<div id="sam-karakter-veld" className="border-t border-[var(--line)] p-4">
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">{aan?"Hetzelfde opgeslagen karakter wordt bij iedere Hermes-opdracht meegegeven. Het bepaalt hoe Sam reageert, spreekt en redeneert.":"Bepaalt de toon en woordkeuze van de assistent in elke briefing en gesproken reactie."}</p>
        <textarea id="sam-karakter" aria-label="Karakter van Sam" value={karakter} maxLength={SAM_KARAKTER_MAX} rows={10} placeholder="Beschrijf wie Sam is en hoe je haar graag hoort…" onChange={e=>{zetKarakter(e.target.value);zetMelding("");}} className="sam-bewerkbaar mt-3 min-h-[220px] w-full resize-y rounded-xl border border-[var(--line)] bg-transparent p-3 text-[14px]"/>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="text-[12px] text-[var(--muted)]">{karakter.length.toLocaleString("nl-NL")} tekens</span><button type="button" disabled={karakter.trim()===bewaard} className={knop} style={{color:accent}} onClick={()=>{const s=bewaarSamKarakter(karakter);zetKarakter(s);zetBewaard(s);zetMelding("Karakter opgeslagen voor beide engines.");}}>Karakter opslaan</button></div>{melding&&<p role="status" className="mt-2 text-[13px] text-[var(--muted)]">{melding}</p>}
      </div>}
    </div>
    {aan&&<div className={`${kaart} p-4`}><p className={label}>Hermes · proefgesprek</p><h4 className="mt-2 text-[16px] font-semibold">Probeer Sam</h4><p className="mt-1 text-[12px] leading-relaxed text-[var(--muted)]">Stel een vraag over je huidige Focus-overzicht. Sam blijft alleen-lezen.</p>
      <textarea aria-label="Vraag aan Sam" value={vraag} onChange={e=>zetVraag(e.target.value)} maxLength={500} rows={3} placeholder="Bijvoorbeeld: wat verdient vandaag echt aandacht?" className="sam-bewerkbaar mt-3 w-full resize-y rounded-xl border border-[var(--line)] bg-transparent p-3 text-[14px]"/>
      <button type="button" className={`${knop} mt-2 inline-flex items-center gap-2`} disabled={bezig||!vraag.trim()||!status?.beschikbaar} onClick={()=>void test()}>{bezig?<><LoaderCircle size={15} className="animate-spin"/> Sam denkt…</>:<>Vraag Sam <Sparkles size={14}/></>}</button>
      {antwoord&&<div role="status" className="mt-3 whitespace-pre-wrap rounded-xl border border-[var(--line)] p-3 text-[14px] leading-relaxed">{antwoord}</div>}</div>}
    <div className={`${kaart} overflow-hidden`}><button type="button" onClick={onStem} className="focus-ring flex w-full items-center gap-4 p-4 text-left"><div className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--line)]" style={{color:accent}}><AudioLines size={22}/></div><div className="min-w-0 flex-1"><p className={label}>Stem · onafhankelijk van AI</p><div className="mt-1 text-[16px] font-semibold">Chatterbox {voice.toUpperCase()}</div><div className="text-[12px] text-[var(--muted)]">{leesSamStem().varianten[0]?.naam??"Originele stem"} · stemmenbibliotheek en afstelling</div></div><ChevronRight size={18}/></button></div>
  </div>;
}
