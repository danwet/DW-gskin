// Explicit team status only. The native office endpoint returns a bounded
// account-owned projection, not messages, instructions or full audit rows.
type InboxStatus='beschikbaar'|'niet_beschikbaar'|'onbevestigd';
type TeamOptions={delen:boolean;hermesAan:boolean;inbox:InboxStatus;fetcher?:typeof fetch;nu?:Date};
const roles={mail:'Mail',betalingen:'Betalingen',route:'Route en verkeer',nieuws:'Nieuws',onderzoek:'Onderzoek',ontwerp:'Ontwerp',schrijven:'Schrijver',kwaliteit:'Kwaliteitscontrole'} as const;
const reviews:Record<string,string>={goedgekeurd:'goedgekeurd',gecorrigeerd:'gecorrigeerd en hercontroleerd',te_herzien:'afwijking geconstateerd',blijvende_afwijking:'afwijking niet opgelost',niet_gecontroleerd:'controle niet afgerond',bron_niet_beschikbaar:'bron niet beschikbaar',specialist_niet_afgerond:'specialist niet afgerond'};
const feedbacks:Record<string,string>={instructie:'werkinstructie',bron:'bronfeiten',privacy:'privacy',urgentie:'urgentie',onduidelijk:'onduidelijk'};
const taken=new Set(['Actiebericht beoordelen','Betaaltermijn beoordelen','Reistijd controleren','Files raadplegen','Nieuws raadplegen','Openbare bronnen onderzoeken','Memo-opmaak ontwerpen','Memo-tekst schrijven','Opdrachtkwaliteit controleren','Opdracht verwerken']);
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
const pendingInfo=(v:unknown,nu:Date)=>{const p=record(v);return typeof p.count==='number'&&Number.isSafeInteger(p.count)&&p.count>0&&p.count<=16?{aantal:p.count,sinds:stamp(p.since,nu),context_verlopen:p.context_expired===true}:null;};
const lastAssignment=(v:unknown,nu:Date)=>{const p=record(v),status=known(p.status,{geslaagd:'geslaagd',mislukt:'mislukt',geannuleerd:'geannuleerd'}),kind=known(p.kind,{opdracht:'opdracht',bronronde:'bronronde',memo:'memo'}),tijd=stamp(p.tijd,nu);return status&&kind&&tijd?{status,kind,tijd}:null;};
const registeredInfo=(v:unknown,nu:Date,working=false)=>{const p=record(v),research=record(p.research_status),live=p.runtime_active===true||(p.kind!=='research'&&working),status=p.status==='running'?(live?'bezig':research.result_available===true?'wacht op terugkoppeling':'open, geen actieve werkfase bevestigd'):known(p.status,{accepted:'wacht op start',awaiting_confirmation:'wacht op bevestiging',awaiting_daan:'wacht op Daan',dispatched:'provider bevestiging afwachten',confirmed:'geslaagd',cancelled:'geannuleerd',failed:'mislukt',unknown:'uitkomst onzeker'}),tijd=stamp(p.tijd,nu),reference=typeof p.reference==='string'&&/^\d{4}-\d{4,}(?:\.\d{2})?$/.test(p.reference)?p.reference:null;return status&&tijd&&reference?{status,tijd,referentie:reference,actief:p.status==='running'&&live}:null;};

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
  const pendingBeschikbaar=d.pending_beschikbaar===true;
  const samPending=pendingBeschikbaar?pendingInfo(d.sam_wacht_op_daan,nu):null;
  const registerBeschikbaar=d.register_beschikbaar===true,samRegister=registerBeschikbaar?registeredInfo(d.sam_register_opdracht,nu,d.sam_werkt===true):null;
  const items=Object.entries(roles).map(([role,label])=>{
    const candidates=(d.items as unknown[]).map(record).filter(x=>x.rol===role);
    const p=candidates.length===1?candidates[0]:{};
    const wacht=pendingBeschikbaar?pendingInfo(p.wacht_op_daan,nu):null,register=registerBeschikbaar?registeredInfo(p.register_opdracht,nu,p.werkt===true):null;
    if(p.ingericht!==true)return {rol:label,naam:label,status:register?.status==='wacht op Daan'?'wacht op Daan':wacht?'wacht op Daan':p.ingericht===false?'niet ingericht':'onbevestigd',...(wacht?{wacht_op_daan:wacht}:{}),...(register?{laatste_opdracht:register}:{})};
    const actief=p.werkt===true,mon=record(p.monitor),meta=record(p.laatste_metadata),rev=record(p.sam_controle);
    const geplande=role==='nieuws'||role==='route',sourceAt=stamp(mon.bronstand_op,nu);
    const bronstatus=geplande
      ?meta.bronstatus==='niet_beschikbaar'?'laatste broncontrole mislukt':mon.bronstand_actueel===true?'actuele bronstand bevestigd':sourceAt?'bronstand verouderd':'nog geen bevestigde bronstand'
      :role==='onderzoek'?meta.bronstatus==='niet_beschikbaar'?'laatste onderzoekbron niet beschikbaar':meta.bronstatus==='beschikbaar'?'bij laatste onderzoek bron opgehaald':'nog geen onderzoekbron geraadpleegd'
      :role==='ontwerp'?'geen internetbronronde, alleen gevraagde memo-opmaak'
      :role==='schrijven'?'geen internetbronronde, alleen gevraagde schrijfopdracht'
      :role==='kwaliteit'?'geen internetbronronde, alleen inhoudelijke samenwerking beoordelen'
      :opt.inbox==='beschikbaar'?'bestaande inbox beschikbaar':opt.inbox==='niet_beschikbaar'?'bestaande inbox niet beschikbaar':'inboxstatus niet bevestigd';
    const controle=geplande
      ?!opt.hermesAan?'automatische bewaking uit':typeof mon.controle_verschuldigd!=='boolean'?'schema niet bevestigd':mon.controle_verschuldigd?'volgens schema controle verschuldigd':'volgens schema nog niet verschuldigd'
      :role==='onderzoek'||role==='ontwerp'||role==='schrijven'||role==='kwaliteit'?'uitsluitend op verzoek, geen vaste bronronde':'gebeurtenisgestuurd, geen vaste bronronde';
    const interval=typeof mon.interval_minuten==='number'&&[5,10,15,30].includes(mon.interval_minuten)?mon.interval_minuten:undefined;
    const opdracht=pendingBeschikbaar?lastAssignment(p.laatste_opdracht,nu):null,historisch=p.historische_sam_controle===true,review=known(rev.status,reviews);
    return {
      rol:label,naam:safeName(p.naam,label),status:register?.status==='wacht op Daan'?'wacht op Daan':register?.status==='uitkomst onzeker'?'uitkomst onzeker':actief?'actief':wacht?'wacht op Daan':p.werkt===false?(pendingBeschikbaar?'in rust':'in rust; wachtstatus niet bevestigd'):'onbevestigd',
      laatste_opdracht:register??(wacht?{status:'wacht op Daan',...wacht}:actief?{status:'bezig'}:d.register_beschikbaar===false?{status:'opdrachtenregister niet bevestigd'}:opdracht),
      ...(actief&&typeof p.taak==='string'&&taken.has(p.taak)?{taak:p.taak}:{}),
      controle,...(geplande&&interval!==undefined?{interval_minuten:interval}:{}),bronstatus,
      ...(geplande?{laatste_poging:stamp(mon.laatste_poging,nu),bronstand_op:sourceAt,laatste_geslaagde_ronde:stamp(mon.laatste_geslaagde_ronde,nu),managercontrole_open:typeof mon.managercontrole_open==='boolean'?mon.managercontrole_open:null,beoordeling_afgerond:typeof mon.beoordeling_afgerond==='boolean'?mon.beoordeling_afgerond:null}:{}),
      ...(role==='ontwerp'?{laatste_ontwerpstatus:known(meta.ontwerpstatus,{toegepast:'toegepast',voorbereid:'voorbereid',niet_bevestigd:'niet bevestigd'}),laatste_ontwerp_op:stamp(meta.ontwerpstatus_op,nu)}:{}),
      laatste_geslaagde_broncontrole:stamp(meta.laatste_bron_succes,nu),
      laatste_geregistreerde_bronstatus_op:stamp(meta.bronstatus_op,nu),
      laatste_werkfase_afgerond:stamp(meta.laatste_werkfase_afgerond,nu),
      laatste_sam_controle:historisch&&review?'historische Sam-controle: '+review:review,sam_controle_op:stamp(rev.tijd,nu),controle_reden:known(rev.feedback,feedbacks),
      ...(rev.hergebruikt===true?{controle_hergebruikt:true}:{}),
      laatste_melding:known(meta.meldingstatus,melding),laatste_melding_op:stamp(meta.meldingstatus_op,nu),
    };
  });
  return {beschikbaar:true,bron:'Lokaal agentkantoor',peilmoment:peil,automatische_bewaking:opt.hermesAan,
    sam: samRegister?.status==='wacht op Daan'?'wacht op Daan':samRegister?.status==='uitkomst onzeker'?'uitkomst onzeker':samRegister?.actief===true?'lokale opdracht actief':d.sam_werkt===true&&!samRegister?'lokale opdracht actief':samPending?'wacht op Daan':pendingBeschikbaar?'geen andere lokale opdracht gemeld':'wachtstatus van Sam niet bevestigd',sam_laatste_opdracht:samRegister??(samPending?{status:'wacht op Daan',...samPending}:d.sam_werkt===true?{status:'bezig'}:d.register_beschikbaar===false?{status:'opdrachtenregister niet bevestigd'}:pendingBeschikbaar?lastAssignment(d.sam_laatste_opdracht,nu):null),register_beschikbaar:registerBeschikbaar,pending_beschikbaar:pendingBeschikbaar,...(d.sam_werkt===true&&typeof d.sam_taak==='string'&&taken.has(d.sam_taak)?{sam_taak:d.sam_taak}:{}),historie:d.historie_beschikbaar!==true?'logboek niet beschikbaar':d.historie_volledig===true?'bevestigde lokale logmomenten':'begrensde historie, ontbrekende momenten niet bevestigd',items};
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
