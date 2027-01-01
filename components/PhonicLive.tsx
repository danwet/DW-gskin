"use client";
import { memoTransportTimeoutMs } from "@/lib/opdrachten-register";
import {useEffect,useRef,useState} from "react";
import {useApp} from "./AppProvider";
import {useInbox} from "./AgentInbox";
import {maakHermesSnapshot,leesHermesMomentopname,hermesActief} from "@/lib/sam-hermes";
import {startSpecialisten} from "@/lib/specialist-monitor";
import {leesSamKarakter,SAM_KARAKTER_GEWIJZIGD} from "@/lib/sam-karakter";
import {leesPhonicConfig,phonicPost,phonicRemotePost,phonicBron,zetPhonicState,leesPhonicState,zetPhonicMeter,PHONIC_CONFIG_EVENT,PHONIC_START_EVENT,PHONIC_STOP_EVENT,type PhonicState} from "@/lib/phonic-live";
import {haalKaartlaag} from "@/lib/gev/focus-layer-data";
import {matchWerkrouteFiles} from "@/lib/gev/werkroute-files";
import {werkrouteVertraging} from "@/lib/gev/werkroute-vertraging";
import {phonicAfval,leesHvcLokaal} from "@/lib/phonic-afval";
import {phonicTeam} from "@/lib/phonic-team";
import {weerVoorSam,weerMorgenVoorSam} from "@/lib/weather";
import {bedienKaartMetHermes,kaartKandidatenVoorOnderzoek,type KaartBron,type KaartContext} from "@/lib/gev/kaart-bediening";
import {zetMeldingAccount,verwijderLandelijkeFilemeldingen,speelSamOnderzoeksresultaat,annuleerSamSchermresultaten,lokaalGesprekAandacht,sluitOnderbrokenGesprek} from "@/lib/sam-melding";
import {toonLokaleWerkroute,valideerWerkroute,werkrouteMeldtekst} from "@/lib/gev/werkroute-kaart";
import {isSamLokaleSpraakBezig,zetSamAccount} from "@/lib/sam-stem";

export function usePhonicLive(){
  const {desktop,account,ready,brief,calendarError,weather,refreshWeather,refreshCalendar}=useApp();
  const inbox=useInbox();
  const eigenaar=account?.email??"";
  useEffect(()=>{zetSamAccount(desktop?eigenaar:"");zetMeldingAccount(desktop?eigenaar:"");return()=>{zetSamAccount("");zetMeldingAccount("");};},[desktop,eigenaar]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    verwijderLandelijkeFilemeldingen(eigenaar);
    return startSpecialisten(eigenaar,{nativeNews:true,enabled:hermesActief,announce:()=>{const cfg=leesPhonicConfig(eigenaar);return cfg.enabled&&cfg.delen;},meld:melding=>speelSamOnderzoeksresultaat(eigenaar,melding)});
  },[desktop,eigenaar]);
  const actueel=useRef({desktop,eigenaar,ready,brief,calendarError,inbox,weather});
  actueel.current={desktop,eigenaar,ready,brief,calendarError,inbox,weather};
  const [revision,setRevision]=useState(0);
  const [wakeReopen,setWakeReopen]=useState(0);
  const cfgWake=eigenaar?leesPhonicConfig(eigenaar):null;
  const wakeEnabled=!!(cfgWake?.enabled&&cfgWake?.wake),wakeMemory=!!(cfgWake?.enabled&&cfgWake?.memory);
  useEffect(()=>{
    const update=()=>setRevision(v=>v+1);
    const reopen=()=>{update();setWakeReopen(v=>v+1);};
    window.addEventListener(PHONIC_CONFIG_EVENT,update);window.addEventListener(SAM_KARAKTER_GEWIJZIGD,update);window.addEventListener("gskin:phonic-reopen",reopen);
    return()=>{window.removeEventListener(PHONIC_CONFIG_EVENT,update);window.removeEventListener(SAM_KARAKTER_GEWIJZIGD,update);window.removeEventListener("gskin:phonic-reopen",reopen);};
  },[]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    const cfg=leesPhonicConfig(eigenaar);
    const c=new AbortController();
    void phonicRemotePost("config",{account:eigenaar,enabled:cfg.enabled&&cfg.mobile,live_enabled:cfg.enabled,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})},c.signal).catch(()=>{});
    return()=>{c.abort();};
  },[desktop,eigenaar,revision]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    const c=new AbortController();
    void phonicPost("wake",{account:eigenaar,enabled:wakeEnabled,memory:wakeMemory},c.signal).catch(e=>{
      if(!c.signal.aborted&&wakeEnabled)zetPhonicState({state:"error",active:false,armed:false,message:e.message});
    });return()=>c.abort();
    // Changing only voice/personality must never reconfigure the microphone.
  },[desktop,eigenaar,wakeEnabled,wakeMemory,wakeReopen]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    return()=>{void phonicPost("stop",{account:eigenaar,rearm:false}).catch(()=>{});void phonicRemotePost("config",{account:eigenaar,enabled:false,live_enabled:false,voice:"sabrina",karakter:"",limit_minutes:400,reset_day:1}).catch(()=>{});};
  },[desktop,eigenaar]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    let starting=false;let meterTimer:number|undefined;let meterRun=0;
    const seen=new Set<string>();let vergetenSchermId=0;let kaartBron:KaartBron|undefined;let kaartBezig:AbortController|undefined;const hueLifecycle=new AbortController();
    const stopMeter=()=>{meterRun++;clearTimeout(meterTimer);meterTimer=undefined;zetPhonicMeter(-160,-160);};
    const pollMeter=()=>{
      if(meterTimer!==undefined)return;
      const run=++meterRun;
      const tick=async()=>{
        if(run!==meterRun||leesPhonicState().state!=="speaking")return;
        try{const r=await fetch("/native/phonic/meter",{cache:"no-store",signal:AbortSignal.timeout(1500)});if(r.ok&&run===meterRun){const m=await r.json();zetPhonicMeter(Number(m.gemiddeld),Number(m.piek));}}
        catch{/* lokale meter blijft stil */}
        if(run===meterRun&&leesPhonicState().state==="speaking")meterTimer=window.setTimeout(tick,40);
      };meterTimer=window.setTimeout(tick,0);
    };
    const stop=()=>{const cfg=leesPhonicConfig(eigenaar);void phonicPost("stop",{account:eigenaar,rearm:cfg.enabled&&cfg.wake}).catch(()=>{});};
    const start=async(wakeId?:number)=>{
      const cfg=leesPhonicConfig(eigenaar);if(!cfg.enabled||starting||leesPhonicState().active||wakeId!==undefined&&!cfg.wake)return;
      if(isSamLokaleSpraakBezig()){stop();return;}
      starting=true;seen.clear();
      zetPhonicState({state:"connecting",active:true,armed:cfg.wake});
      try{
        await phonicPost("start",{account:eigenaar,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,wake:cfg.wake,wake_id:wakeId,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,
          tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})});
      }catch(e){zetPhonicState({state:"error",active:false,armed:false,message:e instanceof Error?e.message:"Phonic kon niet starten."});}
      finally{starting=false;}
    };
    const native=(event:Event)=>{
      const e=(event as CustomEvent).detail;
      if(!e||!e.type)return;
      if(e.type==="state"){
        if(!["idle","armed","wake","connecting","listening","thinking","speaking","error"].includes(e.state))return;
        zetPhonicState({screenWaiting:leesPhonicState().screenWaiting,state:e.state,active:e.active===true,armed:e.armed===true,message:typeof e.message==="string"?e.message.slice(0,200):"",remote:e.remote===true,callback:e.callback===true} as PhonicState);
        if(e.state==="speaking"&&e.remote!==true)pollMeter();else stopMeter();
      }else if(e.type==="screen_wait"){zetPhonicState({...leesPhonicState(),screenWaiting:e.waiting===true});}
      else if(e.type==="wake"){if(e.account===eigenaar&&Number.isSafeInteger(e.wake_id)&&e.wake_id>0){lokaalGesprekAandacht(eigenaar);void start(e.wake_id);}}
      else if(e.type==="ended"){stopMeter();seen.clear();kaartBron=undefined;kaartBezig?.abort();}
      else if(e.type==="research_result"){
        if(e.account!==eigenaar||typeof e.id!=="string"||typeof e.antwoord!=="string"||!e.antwoord.trim()||e.modus==="scherm"&&Number(e.id)<=vergetenSchermId)return;
        const bron:KaartBron|undefined=e.noteRequested!==true&&["nieuws","verkeer"].includes(e.modus)&&Array.isArray(e.items)&&e.items.length?{modus:e.modus,antwoord:e.antwoord,items:e.items.slice(0,8)}:undefined;
        // Try the source-validated model choice and, if necessary, the
        // confirmed explicitly searched city. Never claim map success without
        // the viewer's actual result; retain the outcome in local context.
        const acties=bron&&(e.kaart?.moment==="voor"||e.kaart?.moment==="na")?kaartKandidatenVoorOnderzoek(e.kaart,bron):[];
        const kaartUitkomst=(uitkomst:"getoond"|"mislukt"|"geen")=>phonicPost("research-map-outcome",{account:eigenaar,id:e.id,uitkomst},AbortSignal.timeout(1500)).catch(()=>{});
        const voer=acties.length&&bron?async(signal:AbortSignal)=>{
          const limiet=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
          for(const actie of acties){
            if(limiet.aborted)break;
            const output=await bedienKaartMetHermes(eigenaar,bron.modus==="nieuws"?"Toon de gekozen openbare plaats.":"Toon de gekozen bevestigde file.",bron.modus,bron,AbortSignal.any([limiet,AbortSignal.timeout(14000)]),actie);
            if(output.beschikbaar&&!signal.aborted){await kaartUitkomst("getoond");return true;}
          }
          if(!signal.aborted)await kaartUitkomst("mislukt");
          return false;
        }:undefined;
        const moment=e.kaart?.moment;
        if(["nieuws","verkeer"].includes(e.modus)&&!voer)void kaartUitkomst("geen");
        const meld=(tekst:string,confirmedMemo=false)=>speelSamOnderzoeksresultaat(eigenaar,{id:e.id,bron:e.modus,tekst:tekst.slice(0,1200),assignmentId:typeof e.assignmentId==="string"&&/^[a-f0-9]{32}$/.test(e.assignmentId)&&(!e.noteRequested||confirmedMemo||typeof e.noteToken!=="string"&&!e.notePending)?e.assignmentId:undefined,assignmentProductChoice:typeof e.assignmentProductChoice==="string"&&/^[a-f0-9]{32}$/.test(e.assignmentProductChoice)?e.assignmentProductChoice:undefined,
          voorbereid:moment==="voor"&&voer?async signal=>{const getoond=await voer(signal);if(!getoond&&!signal.aborted)return ("Ik kon de locatie niet op de kaart tonen. "+e.antwoord).slice(0,1200);}:undefined,
          na:moment==="na"&&voer?async signal=>{await voer(signal);}:undefined});
        if(e.noteRequested===true){
          if(e.notePending===true){meld("Het onderzoek is nog onvolledig. Er is niets opgeslagen. Wil je dat ik het voorlopige resultaat opsla, of de opdracht afsluit?");return;}
          if(typeof e.noteToken!=="string"){meld(e.notePartial===true?"De beschikbare zoekroutes leverden geen bruikbare bevestigde deelbevindingen. Er is niets opgeslagen; de opdracht blijft open.":"Ik kon de bedoelde notitie niet veilig bevestigen; er is niets opgeslagen. De opdracht blijft open.");return;}
          void (async()=>{let out:any;try{out=await phonicPost("notes",{account:eigenaar,id:e.noteToken},AbortSignal.timeout(memoTransportTimeoutMs(e.noteAuthoringRemaining)));}catch{}
            if(!hueLifecycle.signal.aborted&&actueel.current.eigenaar===eigenaar&&out?.status==="opgeslagen"&&out?.reminder?.account===eigenaar&&typeof out.reminder.receiptId==="string")window.dispatchEvent(new CustomEvent("gskin:focus-note-saved",{detail:out.reminder}));
            if(out?.status==="team_continues")return; // Internal team follow-up; no intermediary spoken result.
            if(!hueLifecycle.signal.aborted&&actueel.current.eigenaar===eigenaar)meld((out?.status==="opgeslagen"&&out.qualityLimited===true?("Je voorlopige memo "+out.titel+" is opgeslagen"+(out.reminderDispatched===true?"; het briefje staat klaar voor weergave.":out.reminderPending===true?". Het briefje wordt nog getoond.":". Het briefje kon ik nog niet bevestigen.")+" De onafhankelijke kwaliteitscontrole is beperkt."):out?.status==="opgeslagen"&&out.qualityPending===true?"De memo "+out.titel+" is opgeslagen. Ik kon de onafhankelijke eindcontrole nog niet bevestigen.":out?.status==="opgeslagen"?(e.notePartial===true?"Ik heb de best bevestigde deelbevindingen, met duidelijke beperking, in de memo "+out.titel:"Ik heb de notitie "+out.titel)+(out.replaced===true?" bijgewerkt":" opgeslagen")+(out.reminderDispatched===true?"; het briefje staat klaar voor weergave.":out.reminderPending===true?". Het briefje staat klaar zodra Focus het kan tonen.":". Het briefje kon ik niet bevestigen."):(out?.status==="niet_opgeslagen"||out?.status==="wacht_op_besluit")&&typeof out.reden==="string"&&out.reden.length<=200?out.reden:out?.status==="gedeeltelijk"?(out.applied==="rename"?"Google heeft de memo bijgewerkt en hernoemd, maar de eindcontrole en het briefje zijn nog niet bevestigd. Open de memo; sla hem niet opnieuw op.":out.applied==="body"?"De inhoud van de memo is bijgewerkt, maar de eindcontrole is nog niet rond. Open de memo; sla hem niet opnieuw op.":"Ik kon de Google-bewerking niet bevestigen. Controleer dezelfde memo; sla hem niet opnieuw op."):"Ik kon de Google-memo niet bevestigen. Controleer het bestaande document voordat je iets opnieuw opslaat."),out?.status==="opgeslagen"&&out.qualityPending!==true&&(out.reminderDispatched===true||out.reminderPending===true));
          })();
        }else meld(e.antwoord);
      }
      else if(e.type==="research_screen_forget"){if(e.account===eigenaar){vergetenSchermId=Math.max(vergetenSchermId,Number(e.max_id)||0);annuleerSamSchermresultaten(eigenaar);}}
      else if(e.type==="kaart_bron"){if(leesPhonicState().active&&["nieuws","verkeer"].includes(e.modus)&&typeof e.antwoord==="string"&&Array.isArray(e.items))kaartBron={modus:e.modus,antwoord:e.antwoord,items:e.items.slice(0,8)};}
      else if(e.type==="work_route_result"){
        const cfg=leesPhonicConfig(eigenaar);
        const bestemming=typeof e.bestemming==="string"&&e.bestemming.length<=280?e.bestemming:undefined;
        if(!cfg.enabled||!cfg.delen||e.beschikbaar===true&&!bestemming&&!cfg.memory||e.account!==eigenaar||typeof e.id!=="string")return;
        const id=e.id;
        // Only a generic result enters the speech queue. Geometry is held
        // locally for this one short-lived, abortable map preparation.
        if(e.beschikbaar!==true){
          speelSamOnderzoeksresultaat(eigenaar,{id,bron:"werkroute",tekst:typeof e.reden==="string"&&e.reden.length<=200?e.reden:"Ik kon je werkroute niet berekenen."});return;
        }
        const lijn=valideerWerkroute(e.lijn);
        const minuten=typeof e.minuten==="number"&&Number.isInteger(e.minuten)&&e.minuten>=1&&e.minuten<=360?e.minuten:null;
        const geldigTot=Date.now()+5*60*1000;
        speelSamOnderzoeksresultaat(eigenaar,{id,bron:"werkroute",tekst:werkrouteMeldtekst(false,minuten),maxLeeftijdMs:5*60*1000,verlopenTekst:"De werkroute is niet meer actueel. Vraag me de route opnieuw te tonen.",voorbereid:async signal=>{
          const actueelCfg=leesPhonicConfig(eigenaar);
          if(signal.aborted||actueel.current.eigenaar!==eigenaar||!actueelCfg.enabled||!actueelCfg.delen||!bestemming&&!actueelCfg.memory||Date.now()>geldigTot||!lijn)return "De werkroute is niet meer beschikbaar. Vraag me de route opnieuw te tonen.";
          const getoond=await toonLokaleWerkroute(eigenaar,lijn,AbortSignal.any([signal,AbortSignal.timeout(12000)]),bestemming);
          if(bestemming){
            const route=getoond?"De route staat op de kaart.":"Apple Maps berekende de route, maar ik kon die niet op de kaart tonen.";
            const tijd=minuten?` De reistijd is ongeveer ${minuten} minuten.`:"";
            try{
              const data=await haalKaartlaag("verkeer",AbortSignal.any([signal,AbortSignal.timeout(3500)]));
              const delay=minuten?werkrouteVertraging(lijn,minuten,data):null;
              const files=matchWerkrouteFiles(lijn,data);
              const verkeer=delay?` De Nederlandse bron meldt ${delay.extra} minuten filevertraging op deze route.`:files.segmenten.length?" Er is een file bevestigd op het Nederlandse deel van de route.":" Ik kon via de Nederlandse verkeersbron geen file op de route bevestigen.";
              return route+tijd+verkeer;
            }catch{return route+tijd+" De afzonderlijke filegegevens zijn tijdelijk niet beschikbaar.";}
          }
          return werkrouteMeldtekst(getoond,minuten);
        }});
      }
      else if(e.type==="notes_voice"){
        const cfg=leesPhonicConfig(eigenaar);if(!cfg.enabled||!cfg.delen||!leesPhonicState().active||leesPhonicState().remote||actueel.current.eigenaar!==eigenaar||e.account!==eigenaar||typeof e.id!=="string"||typeof e.token!=="string")return;
        void (async()=>{let output:unknown;try{output=await phonicPost("notes",{account:eigenaar,id:e.token},AbortSignal.any([hueLifecycle.signal,AbortSignal.timeout(49000)]));}catch{output={beschikbaar:false,reden:"Google Docs kon de bewerking niet bevestigen. Controleer de map voordat je opnieuw probeert."};}if(!hueLifecycle.signal.aborted&&leesPhonicState().active&&!leesPhonicState().remote&&actueel.current.eigenaar===eigenaar)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});})();
      }
      else if(e.type==="agenda_voice"){
        const cfg=leesPhonicConfig(eigenaar);
        if(!cfg.enabled||!cfg.delen||!leesPhonicState().active||actueel.current.eigenaar!==eigenaar||e.account!==eigenaar||typeof e.id!=="string"||typeof e.token!=="string")return;
        void (async()=>{
          let output:any;
          try{output=await phonicPost("agenda-voice",{account:eigenaar,id:e.token},AbortSignal.any([hueLifecycle.signal,AbortSignal.timeout(29000)]));}
          catch{output={beschikbaar:false,reden:"Opslaan kon niet worden bevestigd. Controleer Focus voordat je opnieuw probeert."};}
          if(output?.status==="opgeslagen"&&actueel.current.eigenaar===eigenaar){if(output.soort==="afspraak")void refreshCalendar();else window.dispatchEvent(new Event("gskin:voice-task-saved"));}
          if(!hueLifecycle.signal.aborted&&leesPhonicState().active&&actueel.current.eigenaar===eigenaar)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
        })();
      }
      else if(e.type==="hue_tool"){
        const cfg=leesPhonicConfig(eigenaar),state=leesPhonicState();
        if(!cfg.enabled||!cfg.delen||!state.active||state.remote||actueel.current.eigenaar!==eigenaar||e.account!==eigenaar||typeof e.id!=="string")return;
        void (async()=>{
          let output:unknown;
          try{output=await phonicPost("hue",{account:eigenaar,id:e.id},AbortSignal.any([hueLifecycle.signal,AbortSignal.timeout(16000)]));}
          catch{output={beschikbaar:false,reden:"Niet beide lampen konden worden bevestigd; mogelijk is de verlichting gedeeltelijk gewijzigd."};}
          finally{window.dispatchEvent(new Event("gskin2:thuis-verbinding"));}
          if(!hueLifecycle.signal.aborted&&leesPhonicState().active&&!leesPhonicState().remote&&actueel.current.eigenaar===eigenaar)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
        })();
      }
      else if(e.type==="kaart_tool"){
        if(!leesPhonicState().active||actueel.current.eigenaar!==eigenaar||typeof e.id!=="string"||typeof e.vraag!=="string"||!["direct","nieuws","verkeer"].includes(e.context))return;
        kaartBezig?.abort();const c=new AbortController();kaartBezig=c;const signal=AbortSignal.any([c.signal,AbortSignal.timeout(18000)]);
        void bedienKaartMetHermes(eigenaar,e.vraag,e.context as KaartContext,kaartBron,signal,e.voorstel).then(output=>{if(!c.signal.aborted&&leesPhonicState().active&&actueel.current.eigenaar===eigenaar)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});});
      }
      else if(e.type==="tool"){
        const cfg=leesPhonicConfig(eigenaar),a=actueel.current;
        if(!leesPhonicState().active||a.eigenaar!==eigenaar||typeof e.id!=="string")return;
        if(e.parameters?.categorie==="opdrachten"){
          if(!cfg.delen)return;
          void phonicPost("assignment-status",{account:eigenaar},AbortSignal.timeout(2500)).catch(()=>({beschikbaar:false,reden:"Opdrachtenregister niet beschikbaar."})).then(output=>{
            if(leesPhonicState().active&&actueel.current.eigenaar===eigenaar&&leesPhonicConfig(eigenaar).delen)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
          });return;
        }
        if(e.parameters?.categorie==="team"){
          // Single explicit native metadata read. Never load mail, run an
          // agent, or start a new source round for the team-status question.
          void phonicTeam(eigenaar,e.parameters,{delen:cfg.delen,hermesAan:hermesActief(),inbox:a.inbox.loading?"onbevestigd":a.inbox.error?"niet_beschikbaar":"beschikbaar"}).then(output=>{
            if(leesPhonicState().active&&actueel.current.eigenaar===eigenaar&&leesPhonicConfig(eigenaar).delen===cfg.delen)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
          });return;
        }
        const dag=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});
        // Already loaded data only. No calls to /api, no Hermes inference.
        const existing=leesHermesMomentopname(eigenaar);
        const fallback=maakHermesSnapshot(dag,a.inbox.items,a.brief.events,[],{morgen:a.brief.tomorrowEvents,mail:!a.inbox.loading&&!a.inbox.error,agenda:a.ready&&!a.calendarError,taken:false});
        if(e.parameters?.categorie==="weer"){
          const period=e.parameters.periode==="morgen"?"morgen":"vandaag";const current=(w:typeof a.weather)=>period==="morgen"?weerMorgenVoorSam(w):weerVoorSam(w);
          const result=(w:typeof a.weather)=>{const r=current(w);const remote=typeof e.id==="string"&&e.id.startsWith("focus-work:");const rows=r?[{...r,plaats:remote?(r.plaats==="bij je huidige locatie"?"bij de Mac-locatie":`${r.plaats} (Mac-instelling)`):r.plaats}]:[];return phonicBron({...fallback,weer:rows as NonNullable<typeof fallback.weer>,weerBeschikbaar:!!r},e.parameters,cfg.delen)};
          void (async()=>{if(!cfg.delen)return;let output=result(a.weather);if(!output.beschikbaar){const fresh=await refreshWeather();output=result(fresh);}if(leesPhonicState().active&&actueel.current.eigenaar===eigenaar&&leesPhonicConfig(eigenaar).delen)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});})();return;
        }
        const weer=weerVoorSam(a.weather);
        const data={...fallback,...existing,weer:weer?[weer]:[],weerBeschikbaar:!!weer,agendaBeschikbaar:a.ready&&!a.calendarError,mailBeschikbaar:!a.inbox.loading&&!a.inbox.error,facturenBeschikbaar:!a.inbox.loading&&!a.inbox.error};
        const k=JSON.stringify([e.parameters?.categorie,e.parameters?.periode]);
        if(e.parameters?.categorie==="afval"){
          // Alleen de accountgebonden bevestigde configuratie; nooit een momentopname van een andere gebruiker.
          void phonicAfval(leesHvcLokaal(eigenaar),e.parameters.periode,cfg.delen).then(output=>{
            if(leesPhonicState().active&&actueel.current.eigenaar===eigenaar&&leesPhonicConfig(eigenaar).delen===cfg.delen)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
          });return;
        }
        const output=seen.has(k)?{beschikbaar:false,reden:"Deze categorie en periode zijn al eerder in dit gesprek opgehaald; gebruik dat resultaat."}:phonicBron(data,e.parameters,cfg.delen);
        if(output.beschikbaar)seen.add(k);
        void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
      }
    };
    const pagehide=()=>{void phonicPost("stop",{account:eigenaar,rearm:false}).catch(()=>{});};
    const handmatig=()=>{void start();};
    const handmatigStop=()=>{if(leesPhonicState().callback)sluitOnderbrokenGesprek(eigenaar);stop();};
    window.addEventListener("gskin:phonic",native);window.addEventListener(PHONIC_START_EVENT,handmatig);window.addEventListener(PHONIC_STOP_EVENT,handmatigStop);window.addEventListener("pagehide",pagehide);
    return()=>{hueLifecycle.abort();stopMeter();kaartBezig?.abort();kaartBron=undefined;window.removeEventListener("gskin:phonic",native);window.removeEventListener(PHONIC_START_EVENT,handmatig);window.removeEventListener(PHONIC_STOP_EVENT,handmatigStop);window.removeEventListener("pagehide",pagehide);};
  },[desktop,eigenaar]);
}
