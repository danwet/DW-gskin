// Explicit team status only. The native office endpoint returns a bounded
// account-owned projection, not messages, instructions or full audit rows.
type InboxStatus='beschikbaar'|'niet_beschikbaar'|'onbevestigd';
type TeamOptions={delen:boolean;hermesAan:boolean;inbox:InboxStatus;fetcher?:typeof fetch;nu?:Date};
const roles={mail:'Mail',betalingen:'Betalingen',route:'Route en verkeer',nieuws:'Nieuws',onderzoek:'Onderzoek',ontwerp:'Ontwerp'} as const;
const reviews:Record<string,string>={goedgekeurd:'goedgekeurd',gecorrigeerd:'gecorrigeerd en hercontroleerd',te_herzien:'afwijking geconstateerd',blijvende_afwijking:'afwijking niet opgelost',niet_gecontroleerd:'controle niet afgerond',bron_niet_beschikbaar:'bron niet beschikbaar',specialist_niet_afgerond:'specialist niet afgerond'};
const feedbacks:Record<string,string>={instructie:'werkinstructie',bron:'bronfeiten',privacy:'privacy',urgentie:'urgentie',onduidelijk:'onduidelijk'};
const taken=new Set(['Actiebericht beoordelen','Betaaltermijn beoordelen','Reistijd controleren','Files raadplegen','Nieuws raadplegen','Openbare bronnen onderzoeken','Memo-opmaak ontwerpen','Opdracht verwerken']);
const melding:Record<string,string>={uitgesproken:'uitgesproken',niet_uitgesproken:'niet uitgesproken',klaargelegd:'klaargelegd'};
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const known=(v:unknown,dict:Record<string,string>)=>typeof v==='string'&&Object.hasOwn(dict,v)?dict[v]:null;
const unavailable=(reden:string)=>({beschikbaar:false,reden});
const stamp=(v:unknown,nu:Date):string|null=>{
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<=0||v*1000>nu.getTime()+120000||nu.getTime()-v*1000>60*86400000)return null;
  const when=new Date(v*1000),zone='Europe/Amsterdam';
  const date=new Intl.DateTimeFormat('nl-NL',{timeZone:zone,day:'numeric',month:'long',year:'numeric'}).format(when);
  const hhmm=new Intl.DateTimeFormat('nl-NL',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(when);
  const today=nu.toLocaleDateString('sv-SE',{timeZone:zone})===when.toLocaleDateString('sv-SE',{timeZone:zone});
  return (today?'vandaag':date)+' om '+hhmm;
};
function safeName(v:unknown,role:string){
  return typeof v==='string'&&v.length>0&&v.length<=40&&/^[\p{L}\p{M}\p{N} '\u2019-]+$/u.test(v)&&!/\b(?:password|wachtwoord|api.?key|bearer|sk-|ph_)/i.test(v)?v:role;
}
/** Strict projection. Source availability and a finished work phase are
 * intentionally distinct; a stale/failed check never means "no news". */
export function leesTeamStatus(raw:unknown,opt:TeamOptions){
  const d=record(raw),nu=opt.nu??new Date();
  if(d.beschikbaar!==true||!Array.isArray(d.items))return unavailable('De lokale teamstatus kan niet worden bevestigd.');
  const peil=stamp(d.moment_epoch,nu);
  if(!peil||typeof d.moment_epoch!=='number'||Math.abs(nu.getTime()-d.moment_epoch*1000)>120_000)return unavailable('De lokale teamstatus is niet actueel.');
  const items=Object.entries(roles).map(([role,label])=>{
    const candidates=(d.items as unknown[]).map(record).filter(x=>x.rol===role);
    const p=candidates.length===1?candidates[0]:{};
    if(p.ingericht!==true)return {rol:label,naam:label,status:p.ingericht===false?'niet ingericht':'onbevestigd'};
    const actief=p.werkt===true,mon=record(p.monitor),meta=record(p.laatste_metadata),rev=record(p.sam_controle);
    const geplande=role==='nieuws'||role==='route',sourceAt=stamp(mon.bronstand_op,nu);
    const bronstatus=geplande
      ?meta.bronstatus==='niet_beschikbaar'?'laatste broncontrole mislukt':mon.bronstand_actueel===true?'actuele bronstand bevestigd':sourceAt?'bronstand verouderd':'nog geen bevestigde bronstand'
      :role==='onderzoek'?meta.bronstatus==='niet_beschikbaar'?'laatste onderzoekbron niet beschikbaar':meta.bronstatus==='beschikbaar'?'bij laatste onderzoek bron opgehaald':'nog geen onderzoekbron geraadpleegd'
      :role==='ontwerp'?'geen internetbronronde, alleen gevraagde memo-opmaak'
      :opt.inbox==='beschikbaar'?'bestaande inbox beschikbaar':opt.inbox==='niet_beschikbaar'?'bestaande inbox niet beschikbaar':'inboxstatus niet bevestigd';
    const controle=geplande
      ?!opt.hermesAan?'automatische bewaking uit':typeof mon.controle_verschuldigd!=='boolean'?'schema niet bevestigd':mon.controle_verschuldigd?'volgens schema controle verschuldigd':'volgens schema nog niet verschuldigd'
      :role==='onderzoek'||role==='ontwerp'?'uitsluitend op verzoek, geen vaste bronronde':'gebeurtenisgestuurd, geen vaste bronronde';
    const interval=typeof mon.interval_minuten==='number'&&[5,10,15,30].includes(mon.interval_minuten)?mon.interval_minuten:undefined;
    return {
      rol:label,naam:safeName(p.naam,label),status:actief?'actief':p.werkt===false?'in rust':'onbevestigd',
      ...(actief&&typeof p.taak==='string'&&taken.has(p.taak)?{taak:p.taak}:{}),
      controle,...(geplande&&interval!==undefined?{interval_minuten:interval}:{}),bronstatus,
      ...(geplande?{laatste_poging:stamp(mon.laatste_poging,nu),bronstand_op:sourceAt,managercontrole_open:typeof mon.managercontrole_open==='boolean'?mon.managercontrole_open:null,beoordeling_afgerond:typeof mon.beoordeling_afgerond==='boolean'?mon.beoordeling_afgerond:null}:{}),
      ...(role==='ontwerp'?{laatste_ontwerpstatus:known(meta.ontwerpstatus,{toegepast:'toegepast',voorbereid:'voorbereid',niet_bevestigd:'niet bevestigd'}),laatste_ontwerp_op:stamp(meta.ontwerpstatus_op,nu)}:{}),
      laatste_geslaagde_broncontrole:stamp(meta.laatste_bron_succes,nu),
      laatste_geregistreerde_bronstatus_op:stamp(meta.bronstatus_op,nu),
      laatste_werkfase_afgerond:stamp(meta.laatste_werkfase_afgerond,nu),
      laatste_sam_controle:known(rev.status,reviews),sam_controle_op:stamp(rev.tijd,nu),controle_reden:known(rev.feedback,feedbacks),
      ...(rev.hergebruikt===true?{controle_hergebruikt:true}:{}),
      laatste_melding:known(meta.meldingstatus,melding),laatste_melding_op:stamp(meta.meldingstatus_op,nu),
    };
  });
  return {beschikbaar:true,bron:'Lokaal agentkantoor',peilmoment:peil,automatische_bewaking:opt.hermesAan,
    sam: d.sam_werkt===true?'lokale opdracht actief':'geen andere lokale opdracht gemeld',...(d.sam_werkt===true&&typeof d.sam_taak==='string'&&taken.has(d.sam_taak)?{sam_taak:d.sam_taak}:{}),historie:d.historie_beschikbaar!==true?'logboek niet beschikbaar':d.historie_volledig===true?'bevestigde lokale logmomenten':'begrensde historie, ontbrekende momenten niet bevestigd',items};
}
export async function phonicTeam(account:string,parameters:unknown,opt:TeamOptions){
  const p=record(parameters);
  if(!opt.delen||!account)return unavailable('Focus-gegevens delen is uitgeschakeld of er is geen lokaal account.');
  if(Object.keys(p).length!==2||p.categorie!=='team'||!['open','vandaag'].includes(String(p.periode)))return unavailable('Voor het agentteam is alleen de actuele status beschikbaar.');
  try{
    const r=await (opt.fetcher??fetch)('/native/office',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,action:'team'}),signal:AbortSignal.timeout(2500)});
    if(!r.ok)return unavailable('De lokale teamstatus is niet beschikbaar.');
    return leesTeamStatus(await r.json(),opt);
  }catch{return unavailable('De lokale teamstatus kon niet op tijd worden gelezen.');}
}
