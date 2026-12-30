"use client";
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {workBridgeRequest,WorkBridgeRequestError} from '@/lib/work-web-bridge-client';
import {parseWebcamPreview,type WebcamPreview} from '@/lib/gev/kaart-webcam-preview';
import {usePhonicState} from '@/lib/phonic-live';
import {abonneerSamAudio,isSamAudioSpelend} from '@/lib/sam-stem';
import type {KaartSelectie} from '@/lib/gev/focus-viewer';

export default function KaartWebcamAfbeelding({punt,account,native,beschikbaar,onClose}:{punt:KaartSelectie;account:string;native:boolean;beschikbaar:boolean;onClose:()=>void}){
 const id=punt.laag==='webcams'&&punt.clusterSize===1?punt.sleutel:null,[beeld,setBeeld]=useState<{account:string;data:WebcamPreview}|null>(null);
 const [melding,zetMelding]=useState(''),[opnieuw,zetOpnieuw]=useState(0),[plaatjeFout,zetPlaatjeFout]=useState(false),[verlopen,zetVerlopen]=useState(false),[player,zetPlayer]=useState<'live'|'day'|null>(null);
 const phonic=usePhonicState(),samAudio=useSyncExternalStore(abonneerSamAudio,isSamAudioSpelend,()=>false),samBezig=phonic.active||phonic.screenWaiting===true||samAudio;
 const liveState=useRef(samBezig);liveState.current=samBezig;const refreshRequested=useRef<string|null>(null);
 const spelerFrame=useRef<HTMLIFrameElement>(null),[vergroot,zetVergroot]=useState(false);
 const fullscreen=()=>{if(vergroot){zetVergroot(false);return;}const frame=spelerFrame.current;if(!frame||!document.fullscreenEnabled||typeof frame.requestFullscreen!=='function'){zetVergroot(true);return;}void frame.requestFullscreen().catch(()=>{if(spelerFrame.current===frame)zetVergroot(true);});};
 const ververs=()=>{if(id){refreshRequested.current=id;zetOpnieuw(n=>n+1);}};
 const kiesSpeler=(d:WebcamPreview)=>{if(!liveState.current){if(d.liveUrl)zetPlayer('live');else if(d.dayUrl)zetPlayer('day');}};
 useEffect(()=>{if(samBezig||!beschikbaar){zetPlayer(null);zetVergroot(false);}},[samBezig,beschikbaar]);
 // Desktop web's existing voice-line status is independent of native audio.
 // Observe only while a user actively plays a webcam; stop on a new Sam call.
 useEffect(()=>{
  if(!player||native)return;
  const lijn=document.querySelector<HTMLElement>('.gskin-briefing-spraak[data-lijnstatus]');
  if(!lijn){zetPlayer(null);zetVergroot(false);return;}
  const check=()=>{if(['denkt','spreekt','luistert'].includes(lijn.dataset.lijnstatus??'')){zetPlayer(null);zetVergroot(false);}};
  check();const obs=new MutationObserver(check);obs.observe(lijn,{attributes:true,attributeFilter:['data-lijnstatus']});return()=>obs.disconnect();
 },[player,native]);
 useEffect(()=>{
  setBeeld(null);zetPlayer(null);zetVergroot(false);zetPlaatjeFout(false);zetVerlopen(false);zetMelding('');
  if(!account||!beschikbaar||!id||!/^\d{1,18}$/.test(id))return;
  const vernieuw=refreshRequested.current===id;refreshRequested.current=null;
  const c=new AbortController();let expiry:ReturnType<typeof setTimeout>|undefined,timeout:ReturnType<typeof setTimeout>|undefined,retry:ReturnType<typeof setTimeout>|undefined;
  const request=async()=>native?fetch('/native/windy/detail',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:c.signal,body:JSON.stringify({account,id,...(vernieuw?{vernieuw:true}:{})})}).then(async r=>{const data=await r.json().catch(()=>null);return r.ok?data:{error:typeof data?.error==='string'?data.error:'Webcam niet beschikbaar.'};}):workBridgeRequest({capability:'webcam-detail',id,...(vernieuw?{vernieuw:true}:{})},c.signal,{quiet:true});
  const busy=(raw:unknown)=>!!raw&&typeof raw==='object'&&(raw as {error?:unknown}).error==='Windy wordt al opgehaald. Probeer zo opnieuw.';
  const ophalen=async(eerste=true)=>{
   try{
    const raw=await request();if(c.signal.aborted)return;
    if(busy(raw)&&eerste){retry=setTimeout(()=>void ophalen(false),1000);return;}
    const data=parseWebcamPreview(raw,id);
    if(!data){if(timeout)clearTimeout(timeout);zetMelding(busy(raw)?'Windy is nog bezig. Probeer opnieuw.':'Dit webcambeeld is tijdelijk niet beschikbaar.');return;}
    if(timeout)clearTimeout(timeout);setBeeld({account,data});zetMelding('');kiesSpeler(data);
    expiry=setTimeout(()=>{zetVerlopen(true);zetPlayer(null);zetVergroot(false);},Math.max(0,data.expiresAt-Date.now()));
   }catch(e){if(!c.signal.aborted){if(eerste&&e instanceof WorkBridgeRequestError&&e.reden==='busy'){retry=setTimeout(()=>void ophalen(false),1000);return;}if(timeout)clearTimeout(timeout);zetMelding('Dit webcambeeld is tijdelijk niet beschikbaar.');}}
  };
  zetMelding('Webcambeeld ophalen…');
  const timer=setTimeout(()=>{timeout=setTimeout(()=>{c.abort();zetMelding('Windy reageerde niet op tijd.');},12_000);void ophalen();},250);
  return()=>{clearTimeout(timer);if(expiry)clearTimeout(expiry);if(timeout)clearTimeout(timeout);if(retry)clearTimeout(retry);c.abort();};
 },[account,id,native,beschikbaar,opnieuw]);
 const titel=(meta?:string)=><button className="focus-kaart-object-info" aria-label="Sluit kaartobjectinformatie" onClick={onClose}>{punt.label}{meta&&<small>{meta}</small>}</button>;
 if(!beschikbaar||!id)return titel();
 const d=beeld?.account===account&&beeld.data.id===id?beeld.data:null;
 if(!d)return <><div className="focus-kaart-webcam-status" role="status">{melding||'Webcambeeld ophalen…'}{melding&&!melding.endsWith('…')&&<button type="button" onClick={ververs}>Opnieuw</button>}</div>{titel()}</>;
 const bron=d.detailUrl??d.dayUrl??d.liveUrl!;
 const spelerUrl=player==='live'?d.liveUrl:player==='day'?d.dayUrl:null;
 const kanSpelen=!samBezig&&!verlopen;
 const type=spelerUrl&&kanSpelen?(player==='live'?'Live':'Timelapse'):d.previewUrl&&!plaatjeFout&&!verlopen?'Webcambeeld':'Webcam';
 const metadata=type+(d.lastUpdatedOn?` · bijgewerkt ${new Date(d.lastUpdatedOn).toLocaleString('nl-NL',{timeZone:'Europe/Amsterdam',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}`:'');
 return <figure className="focus-kaart-object-media focus-kaart-webcam-media" data-vergroot={vergroot?'true':undefined}>
  {spelerUrl&&kanSpelen?<iframe ref={spelerFrame} className="focus-kaart-webcam-speler" src={spelerUrl} title={player==='live'?'Live webcam via Windy':'Timelapse van vandaag via Windy'} sandbox="allow-scripts allow-same-origin" allowFullScreen allow="fullscreen https://webcams.windy.com; autoplay 'none'; camera 'none'; microphone 'none'; geolocation 'none'" referrerPolicy="no-referrer"/>:
   !verlopen&&!plaatjeFout&&d.previewUrl?<a href={bron} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="Open deze webcam op Windy" className="focus-kaart-webcam-preview">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={d.previewUrl} alt={d.label} style={{width:d.width?`${d.width}px`:'auto',maxWidth:'100%',height:'auto'}} referrerPolicy="no-referrer" draggable={false} onError={()=>{zetPlaatjeFout(true);kiesSpeler(d);}}/>
   </a>:<div className="focus-kaart-webcam-status">{verlopen?'Webcambeeld verlopen.':'Geen previewbeeld beschikbaar.'}<button type="button" onClick={ververs}>Vernieuw</button></div>}
  {titel(metadata)}
  {spelerUrl&&kanSpelen&&<button type="button" className="focus-kaart-webcam-speel" onClick={fullscreen}>{vergroot?'Normaal formaat':'Volledig scherm'}</button>}
  {!verlopen&&(d.liveUrl&&player!=='live'||d.dayUrl&&player!=='day')&&<div className="focus-kaart-webcam-acties">{d.liveUrl&&player!=='live'&&<button type="button" className="focus-kaart-webcam-speel" disabled={!kanSpelen} onClick={()=>zetPlayer('live')}>Bekijk live</button>}{d.dayUrl&&player!=='day'&&<button type="button" className="focus-kaart-webcam-speel" disabled={!kanSpelen} onClick={()=>zetPlayer('day')}>Timelapse vandaag</button>}</div>}
  {/* Windy's free-tier terms explicitly require both courtesy links in the context. */}
  <figcaption>Webcams provided by <a href="https://www.windy.com/" target="_blank" rel="noopener noreferrer">windy.com</a> · <a href="https://www.windy.com/webcams/add" target="_blank" rel="noopener noreferrer">add a webcam</a></figcaption>
 </figure>;
}
