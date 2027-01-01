"use client";
import {useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import {bridgeExact} from '@/lib/work-web-bridge-contract';
import {useGskinDocumentvel} from './GskinDocumentvel';
import {abonneerSchermLock} from '@/lib/achtergrond-poll';
import {workBridgeRequest} from '@/lib/work-web-bridge-client';
import {geldigDossierId,geldigeDossierRevisie,leesNewsyDossierPagina,leesNewsyDossierDetail,type DossierKop,type DossierPagina,type DossierDetail,type DossierAlinea,type DossierMedia,type PendingTopic,type PendingReading} from '@/lib/newsy-dossiers';

const leeg:DossierPagina={items:[],nextCursor:null};
const datum=(s:number,opts:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('nl-NL',{...opts,timeZone:'Europe/Amsterdam'}).format(new Date(s*1000));
const tijd=(s:number)=>datum(s,{hour:'2-digit',minute:'2-digit'});
const volledig=(s:number)=>datum(s,{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
const leesKey=(owner:string)=>'focus:newsy-dossier-gelezen:'+owner;
const GELEZEN_MAX=1200;
type Gelezen=Record<string,number>;
function leesGelezen(owner:string):Gelezen{if(!owner)return {};try{const rows=JSON.parse(localStorage.getItem(leesKey(owner))??'[]');if(!Array.isArray(rows))return {};return Object.fromEntries(rows.filter((r:unknown):r is [string,number]=>Array.isArray(r)&&r.length===2&&geldigDossierId(r[0])&&geldigeDossierRevisie(r[1])).slice(-GELEZEN_MAX));}catch{return {}}}
function onthoud(owner:string,id:string,revision:number):Gelezen{const prior=leesGelezen(owner),rows=Object.entries(prior).filter(([x])=>x!==id);rows.push([id,Math.max(revision,prior[id]??0)]);const result=rows.slice(-GELEZEN_MAX);try{localStorage.setItem(leesKey(owner),JSON.stringify(result))}catch{}return Object.fromEntries(result)}
const soort=(s:DossierKop['kind'])=>s==='opinie'?'Opinie':s==='analyse'?'Analyse':'Nieuws';
const label:Record<DossierAlinea['kind'],string>={feit:'',bronclaim:'Volgens de bron',analyse:'Analyse',opinie:'Opinie',onzeker:'Nog onzeker'};
async function vraag(account:string,native:boolean,op:{cursor:string|null}|{id:string},signal:AbortSignal){
 const detail='id' in op;
 if(!native)return workBridgeRequest(detail?{capability:'newsy-dossier',id:op.id}:{capability:'newsy-dossiers',cursor:op.cursor},signal,{quiet:true});
 const r=await fetch(detail?'/native/specialisten/nieuwsdossier':'/native/specialisten/nieuwsdossiers',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,...op}),signal});if(!r.ok)throw Error('cache');return r.json();
}
function DossierBeeld({media}:{media:DossierMedia}){
 const [mislukt,zetMislukt]=useState(false);if(mislukt)return null;
 return <figure className="newsy-dossier-beeld"><img className="newsy-document-foto" src={media.url} alt={media.caption} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>zetMislukt(true)}/><figcaption className="newsy-bronvermelding">{media.caption}<br/>Bronbeeld: <a href={media.sourceUrl} target="_blank" rel="noopener noreferrer">{media.creator} · Wikimedia Commons</a> · <a href={media.licenseUrl} target="_blank" rel="noopener noreferrer">{media.license}</a></figcaption></figure>;
}
function DossierArtikel({item}:{item:DossierDetail}){
 const indices=new Map(item.sources.map((s,i)=>[s.id,{n:i+1,s}]));
 const gebruikte=new Set(item.paragraphs.flatMap(p=>p.sourceIds));
 const refs=(ids:string[])=>ids.map(id=>{const r=indices.get(id);return r?<sup key={id}><a href={r.s.url} target="_blank" rel="noopener noreferrer" aria-label={`Bron ${r.n}: ${r.s.publisher}`}>[{r.n}]</a></sup>:null;});
 return <article className="atelier-mail gskin2-mailpapier newsy-document newsy-dossier-document">
  <header><small>Newsy · {soort(item.kind)} · Bijgewerkt {volledig(item.updatedAt)}</small><h3>{item.title}</h3></header>
  <div className="atelier-content">
   {item.media&&<DossierBeeld key={item.media.sourceRevision+item.media.url} media={item.media}/>}
   {item.status==='controle_open'&&<p className="newsy-bronvermelding">Een nieuwe ontwikkeling wordt nog gecontroleerd. Je leest de laatst bevestigde versie.</p>}
   {item.paragraphs.map((p,i)=><p key={i} className={i===0?'newsy-dossier-lead':undefined}>{label[p.kind]&&<strong className="newsy-dossier-duiding">{label[p.kind]} · </strong>}{p.text}{' '}{refs(p.sourceIds)}</p>)}
   {item.change&&item.change!==item.lead&&<section className="newsy-dossier-wijziging"><h4>Laatste ontwikkeling</h4><p>{item.change}</p></section>}
   <section className="newsy-dossier-bronnen"><h4>Bronnen</h4><p className="newsy-bronvermelding">{gebruikte.size} gebruikt{item.sourceCount>gebruikte.size?` · ${item.sourceCount-gebruikte.size} aanvullend geraadpleegd`:""} · Eerste publicatie {datum(item.firstPublishedAt,{day:'numeric',month:'long',year:'numeric'})}</p>
    <ol>{item.sources.map((s,i)=><li key={s.id}><small>[{i+1}] {s.publisher} · {volledig(s.publishedAt)}{gebruikte.has(s.id)?"":" · Geraadpleegd"}</small><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a><p className="newsy-bronvermelding">{s.author} · <a href={s.licenseUrl} target="_blank" rel="noopener noreferrer">{s.license}</a> · Gelezen {volledig(s.readAt)}{s.publisher==="KNMI"?" · Bron: KNMI; KNMI is niet betrokken bij deze afgeleide tekst en onderschrijft deze niet noodzakelijk.":s.publisher==="GOV.UK"?" · Contains public sector information licensed under the Open Government Licence v3.0.":""}</p></li>)}</ol>
   </section>
  </div>
 </article>;
}
function DossierLader({account,native,kop,onRead}:{account:string;native:boolean;kop:DossierKop;onRead:(r:number)=>void}){
 const [item,zetItem]=useState<DossierDetail|null>(null),[fout,zetFout]=useState(''),[laden,zetLaden]=useState(true),[poging,zetPoging]=useState(0);const actueel=useRef<DossierDetail|null>(null);const revision=useRef(kop.revision);const versieRef=useRef(kop.status);const read=useRef(onRead);read.current=onRead;
 useEffect(()=>{let alive=true,locked=native,req:AbortController|null=null;const clear=()=>{req?.abort();req=null;actueel.current=null;zetItem(null);zetFout('');zetLaden(false)};
  const load=()=>{if(!alive||locked||document.visibilityState!=='visible')return;req?.abort();const c=new AbortController();req=c;zetLaden(true);zetFout('');const expected=revision.current;
   void vraag(account,native,{id:kop.id},AbortSignal.any([c.signal,AbortSignal.timeout(native?6500:26000)])).then(raw=>{const d=leesNewsyDossierDetail(raw,kop.id);if(!d||d.revision<expected)throw Error('invalid');if(!alive||locked||req!==c||c.signal.aborted)return;actueel.current=d;revision.current=d.revision;versieRef.current=d.status;zetItem(d);read.current(d.revision);}).catch(()=>{if(alive&&req===c&&!c.signal.aborted)zetFout('De actuele dossierinhoud kon niet worden bevestigd. Probeer opnieuw.');}).finally(()=>{if(alive&&req===c){req=null;zetLaden(false)}});
  };
  const lock=native?abonneerSchermLock(v=>{locked=v;if(v)clear();else load()}):()=>{};
  const vis=()=>{if(document.visibilityState==='visible')load();else clear()};
  const update=(e:Event)=>{const d=(e as CustomEvent).detail;if(d?.owner!==account.trim().toLowerCase()||!Array.isArray(d.items))return;const current=d.items.find((x:unknown)=>x&&typeof x==='object'&&'id' in x&&x.id===kop.id);if(!current||!geldigeDossierRevisie(current.revision)||current.revision<revision.current||!(current.status==='actueel'||current.status==='controle_open'))return;if(current.revision!==revision.current||current.status!==versieRef.current){revision.current=current.revision;versieRef.current=current.status;zetItem(prior=>prior?.media?{...prior,media:null}:prior);load()}};
  document.addEventListener('visibilitychange',vis);window.addEventListener('gskin:newsy-dossiers-refresh',update);if(!native)load();
  return()=>{alive=false;req?.abort();lock();document.removeEventListener('visibilitychange',vis);window.removeEventListener('gskin:newsy-dossiers-refresh',update)};
 },[account,native,kop.id,poging]);
 if(item)return <><DossierArtikel item={item}/>{fout&&<p role="alert" className="text-[13px] px-4">{fout} <button type="button" className="glass-chip" onClick={()=>zetPoging(x=>x+1)}>Opnieuw</button></p>}</>;
 return <article className="atelier-mail gskin2-mailpapier newsy-document"><header><small>Newsy · {soort(kop.kind)}</small><h3>{kop.title}</h3></header><div className="atelier-content">{laden?<p role="status">Bevestigd dossier laden…</p>:fout?<><p role="alert">{fout}</p><button type="button" className="glass-chip focus-ring" onClick={()=>zetPoging(x=>x+1)}>Opnieuw proberen</button></>:<p>Het dossier is nu niet beschikbaar.</p>}</div></article>;
}
const pendingReadingLabel:Record<PendingReading,string>={alleen_bronbericht:'Bronkop',wacht_op_lezen:'Nog te lezen',wacht_op_analyse:'Analyse loopt',wacht_op_kwaliteit:'Wacht op controle',volledig:'Gelezen en gecontroleerd',gedeeltelijk:'Gedeeltelijk gelezen',niet_toegestaan:'Volledige leesrechten niet bevestigd',niet_beschikbaar:'Bron niet beschikbaar'};
const pendingLabel:Record<PendingTopic['status'],string>={bronoverzicht:'Alleen bronkoppen · leesrechten niet bevestigd',wacht_op_lezen:'Wacht op lezen',wacht_op_analyse:'Wacht op analyse of controle',wacht_op_dossier:'Wacht op redactioneel dossier'};
function DossierUitsluitKnop({id,title,kind="dossier",disabled,onDismiss}:{id:string;title:string;kind?:"dossier"|"onderzoek";disabled:boolean;onDismiss:(id:string,title:string)=>void}){
 return <button type="button" className="newsy-dossier-uitsluiten focus-ring" aria-label={`${kind==="onderzoek"?"Onderzoek":"Dossier"} verbergen: ${title}`} title={kind==="onderzoek"?"Onderzoek verbergen":"Dossier verbergen"} disabled={disabled} data-newsy-topic-action="" onClick={e=>{e.stopPropagation();onDismiss(id,title)}}><X size={15} strokeWidth={1.8} aria-hidden="true"/></button>;
}
function PendingTopics({items,disabled,onDismiss}:{items:PendingTopic[];disabled:boolean;onDismiss:(id:string,title:string)=>void}){
 const [open,setOpen]=useState(true);if(!items.length)return null;
 return <section className="post-jaar newsy-pending" aria-label="In onderzoek"><h2><button className="focus-ring" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>In onderzoek<small>{items.length} {items.length===1?'onderwerp':'onderwerpen'}</small><span aria-hidden>{open?'−':'+'}</span></button></h2>
 {open&&<><p className="newsy-pending-uitleg">Gegroepeerde bronkoppen, nog geen bevestigd Newsy-dossier.</p>{items.map(item=><div key={item.id} className="newsy-topic-tegel"><details className="newsy-pending-topic"><summary><small>{tijd(item.updatedAt)} · {item.publisherCount} {item.publisherCount===1?'bron':'bronnen'}</small><span>{item.subject??item.title}</span><small>Kop: {item.representativePublisher} · {pendingLabel[item.status]}</small></summary><ul>{item.sources.map(s=><li key={s.id}><small>{s.publisher} · {volledig(s.publishedAt)} · {soort(s.kind)} · {pendingReadingLabel[s.reading]}</small><a className="focus-ring" href={s.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{s.title}</a></li>)}</ul></details>{item.canDismiss&&<DossierUitsluitKnop id={item.id} title={item.subject??item.title} kind="onderzoek" disabled={disabled} onDismiss={onDismiss}/>}</div>)}</>}
 </section>;
}
export function NewsyDossiers({account,zichtbaar,native}:{account:string;zichtbaar:boolean;native:boolean}){
 const owner=account.trim().toLowerCase(),vel=useGskinDocumentvel(),velRef=useRef(vel);velRef.current=vel;
 const [gelezen,zetGelezen]=useState<{owner:string;ids:Gelezen}>({owner:'',ids:{}}),[pagina,zetPagina]=useState<DossierPagina>(leeg),[bezig,zetBezig]=useState(false),[fout,zetFout]=useState(''),[zoek,zetZoek]=useState(''),[stand,zetStand]=useState<Record<string,boolean>>({});
 const [wijziging,zetWijziging]=useState(false),[herstel,zetHerstel]=useState<{id:string;title:string}|null>(null),[wijzigFout,zetWijzigFout]=useState('');const mutatie=useRef<AbortController|null>(null);
 const req=useRef<AbortController|null>(null),toestemming=useRef(false),paginaRef=useRef<DossierPagina>(leeg),updatePending=useRef(false);
 const zichtbaarRef=useRef(zichtbaar),privacyToegestaan=useRef(false),herlees=useRef<(()=>void)|null>(null);zichtbaarRef.current=zichtbaar;
 useEffect(()=>{const lees=()=>zetGelezen({owner,ids:leesGelezen(owner)});lees();window.addEventListener('storage',lees);return()=>window.removeEventListener('storage',lees)},[owner]);
 const zet=(p:DossierPagina)=>{paginaRef.current=p;zetPagina(p)};
 async function laad(cursor:string|null=null){if(!toestemming.current||!owner)return;if(req.current){if(!cursor)updatePending.current=true;return;}const c=new AbortController();req.current=c;zetBezig(true);zetFout('');
  try{const raw=await vraag(account,native,{cursor},AbortSignal.any([c.signal,AbortSignal.timeout(native?6500:26000)]));const page=leesNewsyDossierPagina(raw);if(!page)throw Error('invalid');if(c.signal.aborted||req.current!==c||!toestemming.current)return;
   if(cursor){const known=new Set(paginaRef.current.items.map(x=>x.id));zet({items:[...paginaRef.current.items,...page.items.filter(x=>!known.has(x.id))],nextCursor:page.nextCursor,pendingTopics:paginaRef.current.pendingTopics});}else zet(page);
   window.dispatchEvent(new CustomEvent('gskin:newsy-dossiers-refresh',{detail:{owner,items:page.items.map(({id,revision,status})=>({id,revision,status}))}}));
  }catch{if(!c.signal.aborted&&req.current===c)zetFout(native?'Het redactionele archief is niet beschikbaar. Probeer opnieuw.':'Het redactionele archief is niet beschikbaar. Focus voor Mac moet verbonden en ontgrendeld zijn.');}
  finally{if(req.current===c){req.current=null;zetBezig(false);if(updatePending.current){updatePending.current=false;void laad()}}}
 }
 async function wijzigOnderwerp(id:string,title:string,hidden:boolean){
  if(!owner||!geldigDossierId(id)||!privacyToegestaan.current||!zichtbaarRef.current||mutatie.current)return;
  if(hidden&&!paginaRef.current.items.some(i=>i.id===id&&i.canDismiss)&&!paginaRef.current.pendingTopics?.some(i=>i.id===id&&i.canDismiss))return;
  if(!hidden&&herstel?.id!==id)return;
  const c=new AbortController();mutatie.current=c;zetWijziging(true);zetWijzigFout('');
  try{
   const signal=AbortSignal.any([c.signal,AbortSignal.timeout(native?6500:26000)]);
   const raw=native?await fetch('/native/newsy/topic-preference',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,id,hidden}),signal}).then(async r=>{if(!r.ok)throw Error('preference');return r.json()}):await workBridgeRequest({capability:'newsy-topic-preference',id,hidden},signal,{quiet:true});
   if(!bridgeExact(raw,['id','hidden'])||raw.id!==id||raw.hidden!==hidden)throw Error('receipt');
   if(c.signal.aborted||mutatie.current!==c||!privacyToegestaan.current)return;
   req.current?.abort();req.current=null;updatePending.current=false;zetBezig(false);
   if(hidden){const old=paginaRef.current;zet({...old,items:old.items.filter(i=>i.id!==id),pendingTopics:old.pendingTopics?.filter(i=>i.id!==id)});zetHerstel({id,title});if(velRef.current?.sleutel===`newsy-dossier:${id}`)velRef.current.sluit();}
   else {zetHerstel(null);void laad();}
  }catch{if(!c.signal.aborted&&mutatie.current===c)zetWijzigFout('De wijziging kon niet worden bevestigd. Probeer opnieuw wanneer Focus voor Mac verbonden is.');}
  finally{if(mutatie.current===c){mutatie.current=null;zetWijziging(false);}}
 }
 const uitsluiten=(id:string,title:string)=>void wijzigOnderwerp(id,title,true);
 // The preview belongs to the persistent Documentvel portal, not the
 // floating sidebar. Hiding that sidebar pauses list requests only. Keep
 // owner/lock/real window visibility protection active even while hidden.
 useEffect(()=>{if(!owner)return;let alive=true,locked=native;
  const stopList=()=>{toestemming.current=false;updatePending.current=false;req.current?.abort();req.current=null;zetBezig(false)};
  const clear=()=>{privacyToegestaan.current=false;mutatie.current?.abort();mutatie.current=null;zetWijziging(false);zetWijzigFout('');zetHerstel(null);stopList();zetFout('');zet(leeg);if(velRef.current?.sleutel?.startsWith('newsy-dossier:'))velRef.current.sluit()};
  const read=()=>{if(!alive||locked||document.visibilityState!=='visible'){clear();return;}privacyToegestaan.current=true;if(!zichtbaarRef.current){stopList();return;}toestemming.current=true;void laad()};
  herlees.current=read;
  const lock=native?abonneerSchermLock(v=>{locked=v;if(v)clear();else read()}):()=>{};
  const visibility=()=>{if(document.visibilityState==='visible')read();else clear()};const updated=(e:Event)=>{if((e as CustomEvent).detail?.account?.trim().toLowerCase()===owner&&zichtbaarRef.current)read()};
  document.addEventListener('visibilitychange',visibility);if(native)window.addEventListener('gskin:newsy-archive-updated',updated);if(!native)read();
  return()=>{alive=false;herlees.current=null;clear();lock();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('gskin:newsy-archive-updated',updated)};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[owner,native]);
 const vorigeZichtbaarheid=useRef(zichtbaar);useEffect(()=>{if(vorigeZichtbaarheid.current!==zichtbaar){vorigeZichtbaarheid.current=zichtbaar;herlees.current?.()}},[zichtbaar]);
 const q=zoek.trim().toLocaleLowerCase('nl-NL'),groepen=new Map<string,Map<string,DossierKop[]>>();
 for(const row of pagina.items.filter(x=>!q||[x.title,x.lead,soort(x.kind)].join(' ').toLocaleLowerCase('nl-NL').includes(q)).sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id))){const jaar=datum(row.updatedAt,{year:'numeric'}),dag=datum(row.updatedAt,{day:'numeric',month:'long',year:'numeric'});if(!groepen.has(jaar))groepen.set(jaar,new Map());const dagen=groepen.get(jaar)!;if(!dagen.has(dag))dagen.set(dag,[]);dagen.get(dag)!.push(row)}
 const previous=gelezen.owner===owner?gelezen.ids:{};
 const pending=(pagina.pendingTopics??[]).filter(x=>!q||[x.subject,x.title,x.representativePublisher,...x.sources.map(s=>`${s.publisher} ${s.title}`)].join(' ').toLocaleLowerCase('nl-NL').includes(q));
 return <div className="postvak newsy-archief newsy-dossiers">
  <div className="flex items-center gap-2"><input className="post-zoek" type="search" aria-label="Zoeken in dossiers" placeholder="Zoeken" value={zoek} onChange={e=>zetZoek(e.target.value)}/><button type="button" className="glass-chip focus-ring rounded-full px-3 py-2 text-[12px]" disabled={bezig} onClick={()=>void laad()}>Vernieuwen</button></div>
  {wijzigFout&&<p role="alert" className="mt-3 text-[13px]">{wijzigFout}</p>}{herstel&&<div className="newsy-topic-undo" role="status"><span>{herstel.title} is verborgen.</span><button type="button" data-newsy-topic-action="" disabled={wijziging} onClick={()=>void wijzigOnderwerp(herstel.id,herstel.title,false)}>Ongedaan maken</button></div>}{fout&&<p role="alert" className="mt-3 text-[13px]">{fout}</p>}{bezig&&!pagina.items.length&&<p role="status" className="mt-3">Bevestigde dossiers laden…</p>}
  {!groepen.size&&!bezig&&!fout&&<p className="mt-3">{q?(pending.length?'Nog geen bevestigd dossier voor deze zoekterm.':'Geen dossiers gevonden in de geladen onderwerpen.'):'Er zijn nog geen bevestigde redactionele dossiers. De oorspronkelijke bronberichten blijven beschikbaar.'}</p>}
  {[...groepen].map(([jaar,dagen],i)=>{const open=!!q||(stand[jaar]??i===0);return <section className="post-jaar" key={jaar} aria-label={jaar}><h2><button type="button" aria-expanded={open} disabled={!!q} onClick={()=>zetStand(s=>({...s,[jaar]:!open}))}>{jaar}<small>{[...dagen.values()].reduce((n,g)=>n+g.length,0)} dossiers</small>{!q&&<span aria-hidden>{open?'−':'+'}</span>}</button></h2>
   {open&&[...dagen].map(([dag,rows])=><section className="post-groep" key={dag} aria-label={dag}><h3 className="post-marge"><b>{datum(rows[0].updatedAt,{day:'numeric'})}</b>{datum(rows[0].updatedAt,{month:'short'})}</h3><div>{rows.map(item=><div key={item.id} className="newsy-topic-tegel"><button type="button" className={'post-rij newsy-rij newsy-dossier-rij'+((previous[item.id]??0)>=item.revision?' is-gelezen':'')} aria-haspopup="dialog" aria-expanded={vel?.sleutel===`newsy-dossier:${item.id}`} data-gskin-document-bron="" data-gskin-document-list-bron="" onClick={e=>{if(!vel||!owner||!toestemming.current)return;vel.open(e,{sleutel:`newsy-dossier:${item.id}`,titel:item.title,inhoud:<DossierLader key={owner+':'+item.id} account={account} native={native} kop={item} onRead={r=>{if(privacyToegestaan.current)zetGelezen({owner,ids:onthoud(owner,item.id,r)})}}/>})}}><span className="post-tekst"><small>{tijd(item.updatedAt)} · {soort(item.kind)} · {item.sourceCount} {item.sourceCount===1?'bron':'bronnen'}{item.status==='controle_open'?' · Controle open':''}</small><span>{item.title}</span><span className="post-extra newsy-omschrijving">{item.lead}</span></span></button>{item.canDismiss&&<DossierUitsluitKnop id={item.id} title={item.title} disabled={wijziging} onDismiss={uitsluiten}/>}</div>)}</div></section>)}
  </section>})}
  <PendingTopics key={owner} items={pending} disabled={wijziging} onDismiss={uitsluiten}/>
  {pagina.nextCursor&&<button type="button" className="glass-chip focus-ring rounded-full px-4 py-2 text-[13px] mt-3" disabled={bezig} onClick={()=>void laad(pagina.nextCursor)}>{bezig?'Laden…':'Oudere dossiers'}</button>}
 </div>
}
