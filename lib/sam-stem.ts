"use client";
import {isPhonicActief,leesPhonicState,leesPhonicConfig,PHONIC_CONFIG_EVENT} from "./phonic-live";
import {leesSamKarakter} from "./sam-karakter";

/** One voice: Phonic generates each real message only when it is needed. */
export type SamAudioMeter={gemiddeld:number;piek:number};
const stil:SamAudioMeter={gemiddeld:-160,piek:-160};
let samAudio:{id:string;meter:SamAudioMeter;moment:number}|null=null;
const audioLuisteraars=new Set<()=>void>();
export function abonneerSamAudio(v:()=>void){audioLuisteraars.add(v);return()=>{audioLuisteraars.delete(v);};}
export function isSamAudioSpelend(){return samAudio!==null;}
export function leesSamAudioMeter(){return samAudio&&performance.now()-samAudio.moment<200?samAudio.meter:stil;}
function zetSamAudio(id:string,meter:SamAudioMeter|null,start=false){
  if(!start&&samAudio?.id!==id)return;
  const speelde=isSamAudioSpelend();samAudio=meter?{id,meter,moment:performance.now()}:null;
  if(speelde!==isSamAudioSpelend())audioLuisteraars.forEach(fn=>fn());
}
export type SamStatus="spreekt"|"klaar"|"fout"|"gestopt";
let actieveSpraak=0, eigenaar="";
let actieveStop:(()=>void)|undefined;
export function zetSamAccount(account:string){if(eigenaar!==account){actieveStop?.();eigenaar=account;}}
export const leesSamAccount=()=>eigenaar;
export function isSamLokaleSpraakBezig(){return actieveSpraak>0;}
export function isSamSpraakBezig(){return isSamLokaleSpraakBezig()||isPhonicActief()||leesPhonicState().screenWaiting===true;}
export type VoorbereideSamAudio={tekst:string;account:string;voice:string;buffer:ArrayBuffer;uitgesproken:string};
export type VoorbereideSamBoodschap={tekst:string};
export function veiligeMeldingsFeiten(tekst:string){
  return tekst.replace(/https?:\/\/\S+|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b|(?:ph_|sk-)[A-Za-z0-9_-]+|\b\d{8,}\b/gi,"[afgeschermd]").replace(/[\r\n\t]+/g," ").trim().slice(0,1200);
}
function decodeAudio(value:unknown){
  if(typeof value!=="string"||value.length>4_000_000)throw Error("Ongeldige Phonic-audio.");
  const raw=atob(value),b=new Uint8Array(raw.length);for(let n=0;n<raw.length;n++)b[n]=raw.charCodeAt(n);
  if(b.length<44||new TextDecoder().decode(b.slice(0,4))!=="RIFF")throw Error("Ongeldige Phonic-audio.");
  return b.buffer;
}
export function speelSam(tekst:string,account:string,meld:(status:SamStatus,uitleg?:string,audio?:VoorbereideSamAudio)=>void,opties:{exact?:boolean;herhaal?:VoorbereideSamAudio;automatisch?:boolean;budgetExpliciet?:boolean;alleenHerhaal?:boolean;aandachtBevestigd?:boolean;onderzoek?:boolean;voorAfspelen?:(signal:AbortSignal)=>Promise<void>}={}):()=>void{
  const cfg=leesPhonicConfig(account),id=crypto.randomUUID(),controller=new AbortController();
  let timer:number|undefined,afgesloten=false;
  actieveSpraak++;
  const sluit=()=>{if(afgesloten)return;afgesloten=true;zetSamAudio(id,null);clearTimeout(timer);window.removeEventListener(PHONIC_CONFIG_EVENT,gewijzigd);actieveSpraak=Math.max(0,actieveSpraak-1);if(actieveStop===annuleer)actieveStop=undefined;};
  const stop=()=>{if(afgesloten)return;sluit();controller.abort();void fetch("/native/phonic/cancel-melding",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,account}),keepalive:true}).catch(()=>{});void fetch("/native/sam/stop",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id}),keepalive:true}).catch(()=>{});};
  const annuleer=()=>{stop();meld("gestopt");};
  actieveStop=annuleer;
  const gewijzigd=()=>{const v=leesPhonicConfig(account);if(!v.enabled||v.voice!==cfg.voice||!v.delen){stop();meld("gestopt");}};
  window.addEventListener(PHONIC_CONFIG_EVENT,gewijzigd);
  const fout=(error:unknown)=>{if(controller.signal.aborted)return;stop();meld("fout",error instanceof Error?error.message:"Sam kon de melding niet uitspreken.");};
  const volg=async()=>{
    try{
      const r=await fetch("/native/sam/afspeelstatus",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id}),signal:controller.signal});
      if(!r.ok)throw Error("De afspeelstatus is niet beschikbaar.");
      const {status,gemiddeld,piek}=await r.json();if(controller.signal.aborted)return;
      if(status==="spreekt"){zetSamAudio(id,{gemiddeld:Number.isFinite(gemiddeld)?gemiddeld:-160,piek:Number.isFinite(piek)?piek:-160});timer=window.setTimeout(()=>void volg(),40);}
      else if(status==="klaar"){sluit();meld("klaar");}else if(status==="gestopt"){sluit();meld("gestopt");}else throw Error("Sam kon de audio niet afspelen.");
    }catch(error){fout(error);}
  };
  async function speel(){
    if(!account||!cfg.enabled)throw Error("Phonic is niet ingeschakeld.");
    if(!cfg.delen)throw Error("Schakel Focus-gegevens delen in bij Phonic.");
    const feiten=veiligeMeldingsFeiten(tekst);if(!feiten)throw Error("Geen actuele boodschap.");
    let audio=opties.herhaal;
    if(!audio||audio.account!==account||audio.voice!==cfg.voice||audio.tekst!==tekst){
      if(opties.alleenHerhaal)throw Error("Lokale begroeting niet beschikbaar.");
      const r=await fetch("/native/phonic/melding",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,account,voice:cfg.voice,karakter:leesSamKarakter().slice(0,6000),delen:cfg.delen,memory:false,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,feiten,exact:!!opties.exact,automatisch:!!opties.automatisch,budget_expliciet:!!opties.budgetExpliciet,aandacht_bevestigd:!!opties.aandachtBevestigd,onderzoek:!!opties.onderzoek}),signal:controller.signal});
      if(!r.ok)throw Error((await r.json().catch(()=>null))?.error??"Phonic kon de melding niet genereren.");
      const d=await r.json();controller.signal.throwIfAborted();if(d.voice!==cfg.voice)throw Error("De melding gebruikt niet de gekozen Phonic-stem.");
      audio={tekst,account,voice:cfg.voice,buffer:decodeAudio(d.audio),uitgesproken:typeof d.tekst==="string"?d.tekst:""};
    }
    controller.signal.throwIfAborted();
    if(opties.voorAfspelen)await opties.voorAfspelen(controller.signal).catch(()=>{});
    controller.signal.throwIfAborted();
    if(eigenaar&&eigenaar!==account)throw Error("Focus-account gewijzigd.");
    const r=await fetch(`/native/sam/afspelen?id=${id}&snelheid=1&automatisch=${!!opties.automatisch}&budget_expliciet=${!!opties.budgetExpliciet}`,{method:"POST",headers:{"Content-Type":"audio/wav"},body:audio.buffer,signal:controller.signal});
    if(!r.ok)throw Error((await r.json().catch(()=>null))?.error??"Sam kon de melding niet afspelen.");
    controller.signal.throwIfAborted();zetSamAudio(id,stil,true);meld("spreekt",undefined,audio);void volg();
  }
  void speel().catch(fout);return stop;
}

/** The native fixed greeting cache has a single durable generation grant.
 * No browser/provider fallback; playback never marks a notification heard. */
export function speelBegroeting(account:string,meld:(status:SamStatus)=>void):()=>void{
  const cfg=leesPhonicConfig(account),controller=new AbortController();let stop:(()=>void)|undefined;
  if(!account||!cfg.enabled||!cfg.delen){queueMicrotask(()=>meld("fout"));return ()=>{};}
  void fetch("/native/phonic/greeting",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,voice:cfg.voice,karakter:"",delen:true,memory:false,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45_000)])}).then(async r=>{
    if(!r.ok)throw Error("Begroeting niet beschikbaar.");const d=await r.json();controller.signal.throwIfAborted();
    const now=leesPhonicConfig(account);if(eigenaar!==account||!now.enabled||!now.delen||now.voice!==cfg.voice||d.voice!==cfg.voice||d.model!=="phonic-1.1"||d.tekst!=="Hé Daan?"||typeof d.audio!=="string"||d.audio.length>520_000)throw Error("Begroeting niet bevestigd.");
    if(isSamSpraakBezig())throw Error("Sam spreekt al.");
    stop=speelSam(d.tekst,account,s=>meld(s),{herhaal:{tekst:d.tekst,account,voice:cfg.voice,buffer:decodeAudio(d.audio),uitgesproken:d.tekst},alleenHerhaal:true,exact:true,automatisch:true});
  }).catch(()=>{if(!controller.signal.aborted)meld("fout");});
  return ()=>{controller.abort();stop?.();};
}
