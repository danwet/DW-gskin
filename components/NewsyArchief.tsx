"use client";
import {useEffect,useRef,useState} from "react";
import {useGskinDocumentvel} from "./GskinDocumentvel";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
import {leesNewsyPagina,NEWSY_AUDIT_REDENEN,type NewsyArtikel,type NewsyPagina,type NewsyAudit} from "@/lib/newsy-archive";
import {workBridgeRequest} from "@/lib/work-web-bridge-client";
import {NewsyDossiers} from "./NewsyDossiers";

const leeg:NewsyPagina={items:[],nextCursor:null};
const tijdzone="Europe/Amsterdam";
const GELEZEN_MAX=1200;
const geldigArtikelId=(id:unknown):id is string=>typeof id==="string"&&/^[a-f0-9]{64}$/.test(id);
function leesNewsyGelezen(owner:string):string[]{
 if(!owner)return [];
 try{const waarde:unknown=JSON.parse(localStorage.getItem("focus:newsy-gelezen:"+owner)??"[]");return Array.isArray(waarde)?[...new Set(waarde.filter(geldigArtikelId))].slice(-GELEZEN_MAX):[];}catch{return []}
}
function onthoudNewsyGelezen(owner:string,id:string):string[]{
 const ids=[...leesNewsyGelezen(owner).filter(x=>x!==id),id].slice(-GELEZEN_MAX);
 try{localStorage.setItem("focus:newsy-gelezen:"+owner,JSON.stringify(ids))}catch{}
 return ids;
}
const dt=(s:number,opts:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat("nl-NL",{...opts,timeZone:tijdzone}).format(new Date(s*1000));
function NewsyFoto({url,detail=false}:{url:string|null;detail?:boolean}){
 const [mislukt,zetMislukt]=useState(false);
 if(!url||mislukt)return null;
 return <img src={url} alt="" className={detail?"newsy-document-foto":undefined} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>zetMislukt(true)}/>;
}
const leesLabels={alleen_bronbericht:"RSS-introductie · niet volledig gelezen",wacht_op_lezen:"Wacht op Newsy",wacht_op_analyse:"Analyse in wachtrij",wacht_op_kwaliteit:"Kwaliteitscontrole loopt",gedeeltelijk:"Niet volledig gelezen",niet_toegestaan:"Alleen bronbericht",niet_beschikbaar:"Lezing nog niet beschikbaar",volledig:"Gelezen door Newsy"} as const;
const relatieLabels={zelfde_onderwerp:"Zelfde onderwerp",aanvulling:"Aanvulling",afwijkende_bevinding:"Afwijkende bronbevinding"} as const;
function Leescontrole({audit}:{audit:NewsyAudit}){
 const laatste=audit.attempts.at(-1),reden=(v:keyof typeof NEWSY_AUDIT_REDENEN|null|undefined)=>v?NEWSY_AUDIT_REDENEN[v]:null;
 return <details className="newsy-bronvermelding"><summary>Leescontrole · {laatste?.manager_verified_at?'Gecontroleerd':audit.policy==='rechten_niet_bevestigd'?'Alleen broninformatie – niet automatisch gelezen':'Nog niet afgerond'}</summary>
  {laatste&&<ul><li>Laatste bronpoging {laatste.tijd?dt(laatste.tijd,{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"}):"onbekend"} · {reden(laatste.fetch_reason)??"Geen bevestigd leesresultaat"}</li>{laatste.analysis_reason&&<li>Analyse · {reden(laatste.analysis_reason)}</li>}{laatste.coverage&&<li>Artikelgedeelten · {laatste.coverage.analyzed}/{laatste.coverage.planned} geanalyseerd, {laatste.coverage.approved}/{laatste.coverage.planned} onafhankelijk gecontroleerd{laatste.coverage.synthesis_verified?" · Eindsynthese bevestigd":""}</li>}{laatste.quality_reason&&<li>Quincy · {reden(laatste.quality_reason)}</li>}{laatste.manager_verified_at&&<li>Sam · Bevestigd {dt(laatste.manager_verified_at,{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}</li>}</ul>}
  {!!audit.alternatives.length&&<p>Andere beschikbare bronnen: {audit.alternatives.map((a,i)=><span key={a.id}>{i?" · ":""}<a href={a.url} target="_blank" rel="noopener noreferrer">{a.bron}: {a.titel}</a></span>)}</p>}
 </details>;
}
type OpgeslagenBron={id:string;status:"volledig";paragraphs:string[];author:string;license:string;license_url:string;policy_url:string;read_at:number;word_count:number};
function isOpgeslagenBron(raw:unknown,item:NewsyArtikel):raw is OpgeslagenBron{
 if(!raw||typeof raw!=="object")return false;const v=raw as Record<string,unknown>,policy=item.lezing?.status==="volledig"?item.lezing:null;
 if(v.id!==item.id||v.status!=="volledig"||!Array.isArray(v.paragraphs)||v.paragraphs.length<1||v.paragraphs.length>180||!v.paragraphs.every(x=>typeof x==="string"&&x.trim()===x&&!/[\p{Cc}]/u.test(x))||v.paragraphs.reduce((n,x)=>n+Array.from(x).length,0)>24000)return false;
 if(typeof v.author!=="string"||v.author.length>160||typeof v.read_at!=="number"||v.read_at<=0||v.read_at>Date.now()/1000+120||typeof v.word_count!=="number"||v.word_count<18||v.word_count!==v.paragraphs.reduce((n,x)=>n+x.split(/\s+/).length,0))return false;
 // Only the already verified article policy is accepted by the UI. Pending
 // receipts are not falsely called reviewed; the owner can still read text
 // when the article policy is known and the native server validated it.
 if(!policy||v.license!==policy.license||v.license_url!==policy.license_url||v.policy_url!==policy.policy_url||v.author!==policy.author||v.read_at!==policy.read_at||v.word_count!==policy.word_count)return false;
 return true;
}
function OpgeslagenBrontTekst({item,owner,native}:{item:NewsyArtikel;owner?:string;native?:boolean}){
 const [bron,zetBron]=useState<OpgeslagenBron|null>(null),[bezig,zetBezig]=useState(false);
 useEffect(()=>{
  if(!native||!owner||item.lezing?.status!=="volledig"||item.lezing.audit.policy!=="gelicentieerd")return;
  let alive=true;let c:AbortController|null=null;const stop=()=>{c?.abort();c=null;zetBron(null);zetBezig(false)};
  const unsubscribe=abonneerSchermLock(locked=>{stop();if(locked||!alive)return;c=new AbortController();const request=c;zetBezig(true);
   void fetch("/native/specialisten/nieuwsbron",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,id:item.id}),signal:AbortSignal.any([request.signal,AbortSignal.timeout(6500)])}).then(async r=>r.ok?r.json():null).then(raw=>{if(alive&&c===request&&!request.signal.aborted&&isOpgeslagenBron(raw,item))zetBron(raw);}).catch(()=>{}).finally(()=>{if(alive&&c===request)zetBezig(false)});
  });return()=>{alive=false;c?.abort();unsubscribe()};
 },[item.id,item.lezing,owner,native]);
 if(bron)return <section aria-label="Volledige brontekst"><h4 className="font-semibold">Volledige brontekst</h4>{bron.paragraphs.map((p,i)=><p key={i}>{p}</p>)}<p className="newsy-bronvermelding">Bron: {item.bron} · {bron.author} · <a href={item.url} target="_blank" rel="noopener noreferrer">Originele publicatie</a> · {bron.license} · Lokaal opgeslagen op {dt(bron.read_at,{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}. Beeldmateriaal niet opgeslagen.</p></section>;
 if(item.lezing?.status==="volledig"&&item.lezing.audit.policy==="gelicentieerd")return <p className="newsy-bronvermelding">{bezig?"Opgeslagen brontekst ophalen…":native?"Volledige brontekst eerder gelezen; tekst nog niet beschikbaar in lokale opslag.":"Brontekst lokaal op je Mac; open de oorspronkelijke publicatie om verder te lezen."}</p>;
 return null;
}
export function NewsyDocument({item,owner,native}:{item:NewsyArtikel;owner?:string;native?:boolean}){
 return <article className="atelier-mail gskin2-mailpapier newsy-document">
  <header><small>{item.bron}{item.soort==="opinie"?" · Opinie":item.soort==="analyse"?" · Analyse":""} · {dt(item.stamp,{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"})}</small><h3>{item.titel}</h3></header>
  <div className="atelier-content">
   <NewsyFoto key={item.foto??"none"} url={item.foto} detail/>
   {item.lezing?.status==="volledig"?<><h4 className="font-semibold">Newsy’s samenvatting</h4><p>{item.lezing.summary}</p><p className="newsy-bronvermelding">Volledige toegestane artikeltekst gelezen en lokaal samengevat · {item.lezing.word_count} woorden · {dt(item.lezing.read_at,{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}. Geen onafhankelijke feitcontrole. {item.bron==="Wynia’s Week"?"Originele tekst niet opgeslagen; alleen eigen samenvatting.":""}</p><p className="newsy-bronvermelding">Auteur: {item.lezing.author} · <a href={item.lezing.license_url} target="_blank" rel="noopener noreferrer">{item.lezing.license}</a> · <a href={item.lezing.policy_url} target="_blank" rel="noopener noreferrer">Bronvoorwaarden</a>{item.lezing.media_omitted?" · Beeldmateriaal niet meegenomen":""}{item.bron==="KNMI"?" · Bron: KNMI; KNMI is niet betrokken bij deze samenvatting en onderschrijft deze niet noodzakelijk.":item.bron==="GOV.UK"?" · Contains public sector information licensed under the Open Government Licence v3.0.":""}</p>{!!item.lezing.related.length&&<section><h4 className="font-semibold">Verwante gelezen bronnen</h4>{item.lezing.related.map(r=><p key={r.id}><small>{relatieLabels[r.relation]} · {r.bron}</small><br/><a href={r.url} target="_blank" rel="noopener noreferrer">{r.titel}</a><br/>{r.note}</p>)}</section>}</>:<>{item.samenvatting&&<p>{item.samenvatting}</p>}{item.lezing&&<p className="newsy-bronvermelding">{leesLabels[item.lezing.status]} · Nog geen bevestigde eigen analyse.</p>}</>}

   <OpgeslagenBrontTekst item={item} owner={owner} native={native}/>
   {item.lezing?.audit&&<Leescontrole audit={item.lezing.audit}/>}
   <p className="newsy-bronvermelding">Bron: {item.bron} · {item.samenvatting?"Bewaarde RSS-beschrijving":"Alleen de kop was opgeslagen"}</p>
   <div className="atelier-actions"><a className="primary focus-ring" href={item.url} target="_blank" rel="noopener noreferrer">Lees het volledige artikel op {item.bron}</a></div>
  </div>
 </article>;
}
export function NewsyArchief(props:{account:string;zichtbaar:boolean;native:boolean}){
 const owner=props.account.trim().toLowerCase(),vel=useGskinDocumentvel();
 const [keuze,zetKeuze]=useState<{owner:string;modus:"dossiers"|"bronnen"}>({owner:"",modus:"dossiers"});
 const modus=keuze.owner===owner?keuze.modus:"dossiers";
 function wissel(volgende:"dossiers"|"bronnen"){if(volgende===modus)return;if(vel?.sleutel?.startsWith("newsy:")||vel?.sleutel?.startsWith("newsy-dossier:"))vel.sluit();zetKeuze({owner,modus:volgende});}
 return <div><div className="newsy-redactioneel-tabs" role="group" aria-label="Nieuwsweergave"><button type="button" className="glass-chip focus-ring" aria-pressed={modus==="dossiers"} onClick={()=>wissel("dossiers")}>Dossiers</button><button type="button" className="glass-chip focus-ring" aria-pressed={modus==="bronnen"} onClick={()=>wissel("bronnen")}>Bronberichten</button></div>{modus==="dossiers"?<NewsyDossiers {...props}/>:<NewsyBronArchief {...props}/>}</div>;
}
export function NewsyBronArchief({account,zichtbaar,native}:{account:string;zichtbaar:boolean;native:boolean}){
 const vel=useGskinDocumentvel(),owner=account.trim().toLowerCase();
 const [gelezen,zetGelezen]=useState<{owner:string;ids:string[]}>({owner:"",ids:[]});
 useEffect(()=>{const lees=()=>zetGelezen({owner,ids:leesNewsyGelezen(owner)});lees();window.addEventListener("storage",lees);return()=>window.removeEventListener("storage",lees)},[owner]);
 const gelezenIds=new Set(gelezen.owner===owner?gelezen.ids:[]);
 const [pagina,zetPagina]=useState<NewsyPagina>(leeg),[bezig,zetBezig]=useState(false),[fout,zetFout]=useState(""),[zoek,zetZoek]=useState("");
 const [stand,zetStand]=useState<Record<string,boolean>>({});
 const verzoek=useRef<AbortController|null>(null),toestemming=useRef(false),paginaRef=useRef<NewsyPagina>(leeg);
 const zet=(p:NewsyPagina)=>{paginaRef.current=p;zetPagina(p)};
 async function laad(cursor:string|null=null){
  if(!toestemming.current||verzoek.current||!account)return;
  const c=new AbortController();verzoek.current=c;zetBezig(true);zetFout("");
  try{
   const signal=AbortSignal.any([c.signal,AbortSignal.timeout(native?6500:26000)]);
   const raw=native?await fetch("/native/specialisten/nieuwsarchief",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,cursor}),signal}).then(async r=>{if(!r.ok)throw Error("cache");return r.json()}):await workBridgeRequest({capability:"newsy-archive",cursor},signal,{quiet:true});
   const p=leesNewsyPagina(raw);if(!p)throw Error("invalid");
   if(c.signal.aborted||verzoek.current!==c||!toestemming.current)return;
   if(cursor){const ids=new Set(paginaRef.current.items.map(x=>x.id));zet({items:[...paginaRef.current.items,...p.items.filter(x=>!ids.has(x.id))],nextCursor:p.nextCursor,bronrondes:p.bronrondes??paginaRef.current.bronrondes});}
   else zet(p);
  }catch{if(!c.signal.aborted&&verzoek.current===c)zetFout(native?"Het lokale Newsy-archief is niet beschikbaar. Probeer opnieuw.":"Het Newsy-archief is niet beschikbaar. Je Mac moet verbonden en ontgrendeld zijn.");}
  finally{if(verzoek.current===c){verzoek.current=null;zetBezig(false)}}
 }
 useEffect(()=>{
  if(!account||!zichtbaar)return;
  let alive=true,locked=native;
  const clear=()=>{toestemming.current=false;verzoek.current?.abort();verzoek.current=null;zetBezig(false);zetFout("");zet(leeg)};
  const read=()=>{if(!alive||locked||document.visibilityState!=="visible")return;toestemming.current=true;void laad()};
  const lock=native?abonneerSchermLock(v=>{locked=v;if(v)clear();else read()}):()=>{};
  const visibility=()=>{if(document.visibilityState==="visible")read();else clear()};
  const update=(e:Event)=>{if((e as CustomEvent).detail?.account?.trim().toLowerCase()===account.trim().toLowerCase())read()};
  document.addEventListener("visibilitychange",visibility);if(native)window.addEventListener("gskin:newsy-archive-updated",update);
  if(!native)read();
  return()=>{alive=false;clear();lock();document.removeEventListener("visibilitychange",visibility);window.removeEventListener("gskin:newsy-archive-updated",update)};
 // Loading is tied only to actual owner, visibility and existing source event.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[account,zichtbaar,native]);
 const q=zoek.trim().toLocaleLowerCase("nl-NL"),groepen=new Map<string,Map<string,NewsyArtikel[]>>();
 for(const artikel of [...pagina.items].filter(x=>!q||[x.titel,x.samenvatting,x.bron,x.soort].join(" ").toLocaleLowerCase("nl-NL").includes(q)).sort((a,b)=>b.stamp-a.stamp||a.id.localeCompare(b.id))){
  const jaar=dt(artikel.stamp,{year:"numeric"}),dag=dt(artikel.stamp,{day:"numeric",month:"long",year:"numeric"});
  if(!groepen.has(jaar))groepen.set(jaar,new Map());const dagen=groepen.get(jaar)!;if(!dagen.has(dag))dagen.set(dag,[]);dagen.get(dag)!.push(artikel);
 }
 return <div className="postvak newsy-archief">
  <div className="flex items-center gap-2"><input className="post-zoek" type="search" aria-label="Zoeken in Newsy" placeholder="Zoeken" value={zoek} onChange={e=>zetZoek(e.target.value)}/><button type="button" className="glass-chip focus-ring rounded-full px-3 py-2 text-[12px]" disabled={bezig} onClick={()=>void laad()}>Vernieuwen</button></div>
  {!!pagina.bronrondes?.length&&<details className="mt-2 text-[12px] text-[var(--atelier-muted)]"><summary>Bronnen · {new Set(pagina.bronrondes.filter(r=>r.status!=="fout").map(r=>r.bron)).size} beschikbaar</summary><ul className="mt-2">{pagina.bronrondes.map((r,i)=><li key={r.bron+i}>{r.bron} · {r.status==="fout"?"Niet beschikbaar":r.status==="gedeeltelijk"?"Beperkte bronstand":r.status==="ongewijzigd"?"Ongewijzigd":"Opgehaald"} · {dt(r.tijd,{hour:"2-digit",minute:"2-digit"})}</li>)}</ul></details>}
  {fout&&<p role="alert" className="mt-3 text-[13px]">{fout}</p>}
  {bezig&&!pagina.items.length&&<p role="status" className="mt-3">Newsy-archief laden…</p>}
  {!groepen.size&&!bezig&&!fout&&<p className="mt-3">{q?"Geen zoekresultaten in de geladen berichten.":"Newsy heeft nog geen nieuwsberichten bewaard."}</p>}
  {[...groepen].map(([jaar,dagen],i)=>{const open=!!q||(stand[jaar]??i===0);return <section className="post-jaar" key={jaar} aria-label={jaar}><h2><button type="button" aria-expanded={open} disabled={!!q} onClick={()=>zetStand(s=>({...s,[jaar]:!open}))}>{jaar}<small>{[...dagen.values()].reduce((n,g)=>n+g.length,0)} berichten</small>{!q&&<span aria-hidden>{open?"−":"+"}</span>}</button></h2>
   {open&&[...dagen].map(([dag,artikelen])=><section className="post-groep" key={dag} aria-label={dag}><h3 className="post-marge"><b>{dt(artikelen[0].stamp,{day:"numeric"})}</b>{dt(artikelen[0].stamp,{month:"short"})}</h3><div>{artikelen.map(item=><div key={item.id}><button type="button" className={"post-rij newsy-rij"+(gelezenIds.has(item.id)?" is-gelezen":"")} aria-haspopup="dialog" aria-expanded={vel?.sleutel===`newsy:${item.id}`} data-gskin-document-bron="" data-gskin-document-list-bron="" onClick={e=>{if(!vel||!owner||!toestemming.current)return;zetGelezen({owner,ids:onthoudNewsyGelezen(owner,item.id)});vel.open(e,{sleutel:`newsy:${item.id}`,titel:item.titel,inhoud:<NewsyDocument item={item} owner={owner} native={native}/>})}}><span className="post-tekst"><small>{item.bron}{item.soort==="opinie"?" · Opinie":item.soort==="analyse"?" · Analyse":""} · {dt(item.stamp,{hour:"2-digit",minute:"2-digit"})}</small><span>{item.titel}</span>{(item.lezing?.status==="volledig"?item.lezing.summary:item.samenvatting)&&<span className="post-extra newsy-omschrijving">{item.lezing?.status==="volledig"?item.lezing.summary:item.samenvatting}</span>}{item.lezing&&<span className="post-extra">{leesLabels[item.lezing.status]}</span>}</span><NewsyFoto key={item.foto??"none"} url={item.foto}/></button></div>)}</div></section>)}
  </section>})}
  {pagina.nextCursor&&<button type="button" className="glass-chip focus-ring rounded-full px-4 py-2 text-[13px] mt-3" disabled={bezig} onClick={()=>void laad(pagina.nextCursor)}>{bezig?"Laden…":"Oudere berichten"}</button>}
 </div>
}
