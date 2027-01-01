"use client";
import {KaartOvPopupRegels} from './KaartOvPopupRegels';
import {leesOvMetadata,type OvPopupMetadata} from '@/lib/gev/kaart-ov-popup';
import { FocusKaartMelding, useKaartMelding } from './FocusKaartMelding';

import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {kaartCanvasKader} from '@/lib/gev/kaart-frustum';
import {beslisRustGps,nativeRustGps,RUST_GPS_MAX_AGE} from '@/lib/gev/kaart-rust-gps';
import {geldigPunt} from '@/lib/gev/kaart-doelen';
import {RUST_VLUCHT_SEC,RUST_OVERLAP_MS,rustVluchtMagPostitsTonen} from '@/lib/gev/kaart-rust-overgang';
import {begrensWebcamViewport,parseWebcamClusters,WINDY_DEBOUNCE_MS,WINDY_MIN_INTERVAL_MS,WINDY_ZOOM_MELDING} from '@/lib/gev/windy-webcams';
import {LAGEN,MEER_LAGEN,haalKaartlaag,type LaagId,type KaartSnapshot} from '@/lib/gev/focus-layer-data';
import {filterVliegtuigZicht,leesVliegtuigZicht,wisselVliegtuigZicht,type VliegtuigZicht} from '@/lib/gev/kaart-vliegtuig-zicht';
import {KAART_EVENT,kaartPlaatsFout,type KaartBedienEvent,type KaartResultaat} from "@/lib/gev/kaart-bediening";
import {WERKROUTE_EVENT,type WerkrouteEvent} from "@/lib/gev/werkroute-kaart";
import {kaartLaagBeschikbaar,kaartActieBeschikbaar,type KaartPlatform} from '@/lib/gev/kaart-platform';
import {maakKaartBrugLees,leesMacKaartLocatie} from '@/lib/gev/kaart-web-bridge';
import {vraagWebWerkrouteStart,leesWebWerkroute} from '@/lib/gev/kaart-web-werkroute';
import {vraagNativeWerkroute} from '@/lib/gev/kaart-native-werkroute';
import {werkritWachtOpMac} from '@/lib/werkrit-schema';
import {useWorkBridgeStatus,workBridgeRequest} from '@/lib/work-web-bridge-client';
import {Globe2,Layers3,LocateFixed,MapPin,Map as MapIcon,Satellite,Route,Snowflake,X} from 'lucide-react';
import type {KaartLaag,KaartPunt,KaartDoel,KaartSelectie} from '@/lib/gev/focus-viewer';
import {kaartPopupPositie} from '@/lib/gev/kaart-popup';
import KaartObjectAfbeelding from './KaartObjectAfbeelding';
import KaartWebcamAfbeelding from './KaartWebcamAfbeelding';
import {KAART_PALET_EVENT,leesKaartPalet,type KaartPaletEvent} from '@/lib/gev/kaart-palet';
import {KAART_ZOOM_EVENT,leesKaartZoom,normaleKaartHoogte,isNormaleOmgeving,type KaartZoomEvent} from '@/lib/gev/kaart-zoom';

import {opgeslagenRustCamera,bewaarRustCamera,rustCameraDoel} from '@/lib/gev/kaart-rust-freeze';
type Viewer=import('@/lib/gev/kaart-viewer-contract').KaartRenderer;
import type {FocusKaartProps as Props} from "./FocusKaart";

type KaartVoorkeur={basis:KaartLaag;lagen:LaagId[];vliegtuigZicht?:VliegtuigZicht};
const kaartSleutel=(account:string)=>'focus:kaart-voorkeuren:v1:'+account.trim().toLowerCase();
const leesKaartVoorkeur=(account:string):KaartVoorkeur=>{
  const fallback:KaartVoorkeur={basis:'satelliet',lagen:[]};if(!account)return fallback;
  try{const raw=localStorage.getItem(kaartSleutel(account));if(!raw)return fallback;const d=JSON.parse(raw);
    return {basis:d.basis==='kaart'?'kaart':'satelliet',lagen:LAGEN.filter(l=>Array.isArray(d.lagen)&&d.lagen.includes(l.id)).map(l=>l.id),vliegtuigZicht:leesVliegtuigZicht(d.vliegtuigZicht)};
  }catch{return fallback;}
};
const bewaarKaartVoorkeur=(account:string,v:KaartVoorkeur)=>{if(account)try{localStorage.setItem(kaartSleutel(account),JSON.stringify(v))}catch{/* Kaart blijft bruikbaar. */}};

/** A visual layer, not a second assistant. No source requests when not on Mac dashboard. */
export function FocusKaart({account,verborgen,privacyOccluded,rustKlikVrij=true,actief,onActief,onGereed,onRustGereed,inboxStatus,platform='native'}:Props&{platform?:KaartPlatform}){
  const native=platform==='native';
  const [webLocatieFout,setWebLocatieFout]=useState<number|null>(null);
  const brugStatus=useWorkBridgeStatus(!native&&(actief||webLocatieFout)&&!verborgen&&!privacyOccluded?account:undefined);
  const brugMacLocatieOnline=brugStatus.online&&brugStatus.capabilities.includes('mac-locatie');
  const brugOnline=!native&&actief&&!verborgen&&!privacyOccluded&&brugStatus.online&&brugStatus.capabilities.includes('kaart-laag');
  const brugRouteOnline=!native&&actief&&!verborgen&&!privacyOccluded&&brugStatus.online&&brugStatus.capabilities.includes('route');
  const webcamBrug=!native&&actief&&!verborgen&&!privacyOccluded&&brugStatus.online&&(brugStatus.capabilities as readonly string[]).includes('webcams');
  const brugLees=useMemo(()=>brugOnline?maakKaartBrugLees((laag,signal)=>workBridgeRequest({capability:'kaart-laag',layer:laag},signal)):undefined,[account,brugOnline]);

  const canvas=useRef<HTMLDivElement>(null),credit=useRef<HTMLDivElement>(null),viewer=useRef<Viewer|null>(null);
  const module=useRef<typeof import('@/lib/gev/kaart-renderer')|null>(null);
  const locatie=useRef<KaartPunt|null>(null),actiefRef=useRef(actief),zichtbaar=useRef(!verborgen),vergrendeld=useRef(native);
  const rendererGereed=useRef(false),rustGpsWacht=useRef(false),rustStartUitgevoerd=useRef(false),rustBronAfgerond=useRef(false),laatstBekendeKaart=useRef<KaartPunt|null>(null);
  const [kaartLocatieVerouderd,setKaartLocatieVerouderd]=useState(false);
  const [klaar,setKlaar]=useState(false),[fout,setFout]=useState(false),[gps,setGps]=useState(false);
  const straatKopWacht=useRef(false),[straatKopGereed,setStraatKopGereed]=useState(true);
  const webLocatieVersie=useRef(0),webPrivacy=useRef(!!privacyOccluded);
  const webLocatieRustKlik=useRef<{versie:number;vlucht:number}|null>(null);
  const webLocatieGevraagd=useRef(false),webLocatieToegestaan=useRef(false);
  const webLocatieBron=useRef<'browser'|'mac'|null>(null),macLocatiePoging=useRef<number|null>(null);
  webPrivacy.current=!!privacyOccluded;
  const {melding:webLocatieMelding,zet:setWebLocatieMelding,sluit:sluitWebLocatieMelding}=useKaartMelding();
  useEffect(()=>{if(!native&&(verborgen||privacyOccluded)){webLocatieVersie.current++;webLocatieBron.current=null;locatie.current=null;setGps(false);setWebLocatieFout(null);setWebLocatieMelding('');}},[native,verborgen,privacyOccluded]);
  useEffect(()=>{webLocatieGevraagd.current=false;webLocatieToegestaan.current=false;webLocatieBron.current=null;macLocatiePoging.current=null;setWebLocatieFout(null);return()=>{webLocatieVersie.current++;};},[account]);
  // The retired native glass trial must never reactivate from saved preferences.
  useEffect(()=>{try{localStorage.removeItem('focus:native-glass-trial')}catch{}},[]);
  const zoomVoorkeur=useRef(leesKaartZoom(account));
  const rustCamera=useRef(opgeslagenRustCamera(account));
  const [freezeMelding,setFreezeMelding]=useState('');const freezeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>{rustCamera.current=opgeslagenRustCamera(account);setFreezeMelding('');return()=>clearTimeout(freezeTimer.current);},[account]);
  const zoomWacht=useRef<{veld:"rust"|"straat";versie:number}|null>(null);
  useEffect(()=>{zoomVoorkeur.current=leesKaartZoom(account);zoomWacht.current=null;},[account]);
  const voorkeur=useRef<KaartVoorkeur>({basis:'satelliet',lagen:[]});
  const [laag,setLaag]=useState<KaartLaag>('satelliet'),[menu,setMenu]=useState(false),[label,setLabel]=useState('Wereld');
  const [laagBezig,setLaagBezig]=useState(false);
  const [live,setLive]=useState<LaagId[]>([]),[liveStatus,setLiveStatus]=useState<Partial<Record<LaagId,string>>>({});
  const [vliegtuigZicht,setVliegtuigZicht]=useState<VliegtuigZicht>(()=>leesVliegtuigZicht(undefined)),vliegtuigSnapshot=useRef<KaartSnapshot|null>(null);
  const [beschikbaar,setBeschikbaar]=useState(false);
  const [punt,setPunt]=useState<KaartSelectie|null>(null);
  const [ovLookup,setOvLookup]=useState<{sleutel:string;data:OvPopupMetadata}|null>(null);
  const ovPopupSleutel=punt?.laag==='ov'&&punt.ov?JSON.stringify([punt.sleutel,punt.ov.routeId,punt.ov.tripId,punt.ov.realtimeTripId]):null;
  useEffect(()=>{const b=punt?.laag==='ov'?punt.ov:null;const sleutel=ovPopupSleutel;setOvLookup(null);if(!native||!actief||!beschikbaar||privacyOccluded||!b||!sleutel||!b.routeId&&!b.tripId&&!b.realtimeTripId)return;
    const c=new AbortController();void fetch('/native/ov-metadata',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.any([c.signal,AbortSignal.timeout(45000)]),body:JSON.stringify({routeId:b.routeId,tripId:b.tripId,realtimeTripId:b.realtimeTripId})}).then(r=>r.ok?r.json():null).then(d=>{const data=leesOvMetadata(d);if(!c.signal.aborted&&data)setOvLookup({sleutel,data});}).catch(()=>{});return()=>c.abort();
  },[native,actief,beschikbaar,privacyOccluded,punt?.sleutel,punt?.ov?.routeId,punt?.ov?.tripId,punt?.ov?.realtimeTripId]);
  const popup=useRef<HTMLDivElement>(null),klikBegin=useRef<{x:number;y:number}|null>(null);
  const [vluchtroute,setVluchtroute]=useState<{callsign:string;vertrek:string;bestemming:string}|null>(null);
  useEffect(()=>{const callsign=punt?.callsign;if(!native||!actief||!callsign||! /^[A-Z0-9]{4,9}$/i.test(callsign)){setVluchtroute(null);return;}const c=new AbortController();setVluchtroute(null);const timer=setTimeout(()=>{void fetch('/native/kaart-vluchtroute?'+new URLSearchParams({callsign,...(Number.isFinite(punt?.lat)&&Number.isFinite(punt?.lon)?{lat:String(punt?.lat),lon:String(punt?.lon)}:{})}).toString(),{cache:'no-store',signal:c.signal}).then(r=>r.ok?r.json():null).then(d=>{if(!c.signal.aborted&&d&&typeof d.vertrek==='string'&&typeof d.bestemming==='string')setVluchtroute({callsign,vertrek:d.vertrek,bestemming:d.bestemming});}).catch(()=>{});},250);return()=>{clearTimeout(timer);c.abort();};},[native,actief,punt?.callsign]);
  const webcamAan=live.includes('webcams'),[webcamGeconfigureerd,zetWebcamGeconfigureerd]=useState<boolean|null>(null);
  const webcamStatusNodig=webcamAan||menu;
  const laagBeschikbaar=(id:LaagId)=>id==='webcams'?(native||webcamBrug):kaartLaagBeschikbaar(platform,id,brugOnline);
  const wisselLive=(id:LaagId)=>{if(!laagBeschikbaar(id))return;const prev=live;const lagen=prev.includes(id)?prev.filter(x=>x!==id):[...prev,id];voorkeur.current={...voorkeur.current,lagen};setLive(lagen);bewaarKaartVoorkeur(account,voorkeur.current);};
  const kiesVliegtuigCategorie=(categorie:keyof VliegtuigZicht)=>{
    if(!laagBeschikbaar('vliegtuigen'))return;const was=live.includes('vliegtuigen'),next=wisselVliegtuigZicht(was,leesVliegtuigZicht(voorkeur.current.vliegtuigZicht),categorie),aan=next.civiel||next.militair;
    const lagen=aan?[...new Set([...live,'vliegtuigen' as const])]:live.filter(x=>x!=='vliegtuigen');
    voorkeur.current={...voorkeur.current,lagen,vliegtuigZicht:next};setVliegtuigZicht(next);bewaarKaartVoorkeur(account,voorkeur.current);
    if(was!==aan){setLive(lagen);return;}
    // A display-only toggle must reuse the snapshot already fetched by the
    // normal layer. No new query, no isolated provider or military lookup.
    const data=vliegtuigSnapshot.current,v=viewer.current;
    if(aan&&data&&v){v.verwijderLaag('vliegtuigen');v.toonLaag('vliegtuigen',filterVliegtuigZicht(data,next),'#7dc4f3');}
  };
  useEffect(()=>{
    if(!actief||verborgen||!klaar||!beschikbaar)return;
    const c=new AbortController();const v=viewer.current;const timers:ReturnType<typeof setInterval>[]=[];
    for(const id of live){if(id==='webcams')continue;const cfg=LAGEN.find(x=>x.id===id);if(!cfg||!kaartLaagBeschikbaar(platform,id,brugOnline))continue;let busy=false;
      const refresh=async()=>{if(busy||c.signal.aborted||id==='ov'&&(webPrivacy.current||vergrendeld.current||!zichtbaar.current||!actiefRef.current||document.visibilityState!=='visible'))return;busy=true;setLiveStatus(prev=>id==='ov'&&prev[id]?prev:({...prev,[id]:'Ophalen…'}));try{
        const data=await haalKaartlaag(id,c.signal,platform,brugLees);if(c.signal.aborted)return;
        if(id==='vliegtuigen'){vliegtuigSnapshot.current=data;v?.toonLaag(id,filterVliegtuigZicht(data,leesVliegtuigZicht(voorkeur.current.vliegtuigZicht)),cfg.kleur);}else v?.toonLaag(id,data,cfg.kleur);setLiveStatus(prev=>({...prev,[id]:data.status??(data.radar?'Actueel':`${data.punten.length} · ${new Date(data.tijd).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'})}`)}));
      }catch(err){if(!c.signal.aborted){v?.verwijderLaag(id);setLiveStatus(prev=>({...prev,[id]:err instanceof Error&&['Bronlimiet bereikt','CelesTrak gepauzeerd · bron niet beschikbaar'].includes(err.message)?err.message:'Bron niet beschikbaar'}));}}finally{busy=false}};
      void refresh();timers.push(setInterval(()=>void refresh(),(id==='ov'&&platform==='web'?65:cfg.interval)*1000));
    }
    return()=>{c.abort();vliegtuigSnapshot.current=null;for(const t of timers)clearInterval(t);for(const id of live)if(id!=='webcams')v?.verwijderLaag(id);};
  },[actief,verborgen,klaar,beschikbaar,live,platform,brugLees]);
  // Configuration is only queried after the visible map is opened; a missing
  // key never triggers a Windy provider request. The key stays in native storage.
  useEffect(()=>{
    if(!actief||verborgen||privacyOccluded||!beschikbaar||!klaar||!webcamStatusNodig||(!native&&!webcamBrug)){zetWebcamGeconfigureerd(null);return;}
    const c=new AbortController();zetWebcamGeconfigureerd(null);
    const vraag=native?fetch('/native/windy/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account}),cache:'no-store',signal:c.signal}).then(r=>r.ok?r.json():null):workBridgeRequest({capability:'webcam-status'},c.signal);
    void vraag.then(d=>{if(c.signal.aborted)return;const ok=!!d&&typeof d==='object'&&(d as {configured?:boolean}).configured===true;zetWebcamGeconfigureerd(ok);if(!ok)setLiveStatus(prev=>({...prev,webcams:'Koppel Windy in Instellingen op je Mac'}));}).catch(()=>{if(!c.signal.aborted){zetWebcamGeconfigureerd(false);setLiveStatus(prev=>({...prev,webcams:'Windy niet beschikbaar'}));}});return()=>c.abort();
  },[actief,verborgen,privacyOccluded,beschikbaar,klaar,webcamStatusNodig,native,webcamBrug,account]);
  useEffect(()=>{
    if(!actief||verborgen||privacyOccluded||!beschikbaar||!klaar||!webcamAan||webcamGeconfigureerd!==true||(!native&&!webcamBrug))return;
    const v=viewer.current;if(!v)return;let disposed=false,timer:ReturnType<typeof setTimeout>|undefined,request:AbortController|null=null,lastStart=0,lastKey='',wantedKey='';
    const refresh=async()=>{if(disposed||request)return;const bbox=begrensWebcamViewport(v.webcamViewport?.());if(!bbox){lastKey='';v.verwijderLaag('webcams');setLiveStatus(prev=>({...prev,webcams:WINDY_ZOOM_MELDING}));return;}
      const key=JSON.stringify(bbox);wantedKey=key;if(key===lastKey)return;const wacht=WINDY_MIN_INTERVAL_MS-(Date.now()-lastStart);if(wacht>0){timer=setTimeout(()=>void refresh(),wacht);return;}
      const c=new AbortController();request=c;lastStart=Date.now();setLiveStatus(prev=>({...prev,webcams:'Ophalen…'}));
      try{const raw=native?await fetch('/native/windy/clusters',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,...bbox}),cache:'no-store',signal:AbortSignal.any([c.signal,AbortSignal.timeout(15000)])}).then(r=>{if(!r.ok)throw Error('Webcams niet beschikbaar');return r.json();}):await workBridgeRequest({capability:'webcam-clusters',...bbox},AbortSignal.any([c.signal,AbortSignal.timeout(20000)]));
        if(c.signal.aborted||disposed)return;const data=parseWebcamClusters(raw);if(wantedKey!==key){lastKey='';return;}lastKey=key;v.toonLaag('webcams',data,'#b49cd9');setLiveStatus(prev=>({...prev,webcams:data.status??'Windy webcams'}));
      }catch{if(!c.signal.aborted&&!disposed&&wantedKey===key){setLiveStatus(prev=>({...prev,webcams:'Windy tijdelijk niet beschikbaar · laatste bevestigde locaties'}));}}
      finally{if(request===c){request=null;if(!disposed&&wantedKey!==key){clearTimeout(timer);timer=setTimeout(()=>void refresh(),WINDY_DEBOUNCE_MS);}}}
    };
    // Let the Mac finish its single provider request. Aborting it from the
    // browser did not necessarily cancel the provider and could trigger busy
    // or quota errors on the immediately following viewport request.
    const plan=()=>{const bbox=begrensWebcamViewport(v.webcamViewport?.()),key=bbox?JSON.stringify(bbox):'';wantedKey=key;clearTimeout(timer);if(request)return;timer=setTimeout(()=>void refresh(),WINDY_DEBOUNCE_MS);};
    const stop=v.volgWebcamViewport?.(plan);plan();return()=>{disposed=true;clearTimeout(timer);request?.abort();stop?.();v.verwijderLaag('webcams');};
  },[actief,verborgen,privacyOccluded,beschikbaar,klaar,webcamAan,webcamGeconfigureerd,native,webcamBrug,account,laag]);
  const pane=useRef<HTMLDivElement>(null),surface=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!punt)return;
    if(!actief||verborgen||privacyOccluded||!beschikbaar){setPunt(null);return;}
    let frame=0,last=0,eerste=true;const start=performance.now();
    const meet=(tijd:number)=>{
      const box=popup.current,kader=pane.current;
      if(!box||!kader)return;
      if(tijd-last>=40||eerste){
        last=tijd;
        const anchor=viewer.current?.ankerPunt(punt),rect=kader.getBoundingClientRect();
        const sx=rect.width/kader.offsetWidth,sy=rect.height/kader.offsetHeight;
        let positie=null;
        if(anchor&&sx>0&&sy>0){
          let links=Math.max(rect.left,0),rechts=Math.min(rect.right,innerWidth),boven=Math.max(rect.top,0),onder=Math.min(rect.bottom,innerHeight);
          // The pane is the interactive board; do not hide the card under the
          // open or peeking left sidebar that can overlap the board.
          const side=kader.closest('.gskin2-columns')?.querySelector<HTMLElement>('.gskin2-context-vak');
          if(side){const r=side.getBoundingClientRect();const style=getComputedStyle(side);if(style.visibility!=='hidden'&&style.display!=='none'&&r.right>links&&r.left<rechts&&r.top<onder&&r.bottom>boven)links=Math.min(rechts,Math.max(links,r.right));}
          const grens={left:(links-rect.left)/sx,top:(boven-rect.top)/sy,right:(rechts-rect.left)/sx,bottom:(onder-rect.top)/sy};
          const webcam=punt.laag==='webcams'&&(punt.clusterSize??1)===1,vergroot=webcam&&!!box.querySelector('[data-vergroot="true"]');
          const breed=grens.right-grens.left-16,hoog=grens.bottom-grens.top-16;
          box.style.maxWidth=Math.max(0,Math.min(vergroot?breed:webcam?640:320,breed))+'px';
          box.style.maxHeight=webcam?Math.max(0,hoog)+'px':'';
          const anker={x:(anchor.x-rect.left)/sx,y:(anchor.y-rect.top)/sy};
          positie=kaartPopupPositie(anker,grens,{width:box.offsetWidth,height:box.offsetHeight});
          // A large video may not fit in any one quadrant. Keep it within
          // the visible map frame rather than silently dismissing the camera.
          if(webcam&&(vergroot||!positie)&&breed>0&&hoog>0&&anker.x>=grens.left&&anker.x<=grens.right&&anker.y>=grens.top&&anker.y<=grens.bottom&&box.offsetWidth<=breed&&box.offsetHeight<=hoog){positie={x:grens.left+(grens.right-grens.left-box.offsetWidth)/2,y:grens.top+(grens.bottom-grens.top-box.offsetHeight)/2};}
        }
        if(positie){box.style.left=positie.x+'px';box.style.top=positie.y+'px';box.style.visibility='visible';eerste=false;}
        else{
          box.style.visibility='hidden';
          // A programmatic file selection may need its first map flight and
          // layer refresh before the stable marker reaches the visible frame.
          if(!eerste||!punt.wachtOpKaart||tijd-start>3200){setPunt(null);return;}
        }
      }
      frame=requestAnimationFrame(meet);
    };
    frame=requestAnimationFrame(meet);
    return()=>cancelAnimationFrame(frame);
  },[punt,actief,verborgen,privacyOccluded,beschikbaar]);

  const [host,setHost]=useState<HTMLElement|null>(null),[hostChecked,setHostChecked]=useState(false);
  useLayoutEffect(()=>{setHost(pane.current?.closest<HTMLElement>('#app-inhoud.gskin2-dashboard')??null);setHostChecked(true);},[]);
  // One live Cesium surface covers the whole Mac dashboard. Its viewport is
  // measured from the unchanged, interactive board frame, including its lines.
  const kaderRef=useRef<{x:number;y:number;width:number;height:number;viewportWidth:number;viewportHeight:number}|null>(null);
  const meetDoorkijk=()=>{
    const kaart=pane.current,vlak=surface.current,bron=credit.current;
    if(!kaart||!vlak||!bron)return;
    const r=kaart.getBoundingClientRect(),v=vlak.getBoundingClientRect();
    const schaal=vlak.offsetWidth?v.width/vlak.offsetWidth:0;
    if(!(schaal>0&&r.width>0&&r.height>0&&v.height>0))return;
    const x=(r.left-v.left)/schaal,y=(r.top-v.top)/schaal,w=r.width/schaal,h=r.height/schaal,vw=v.width/schaal,vh=v.height/schaal;
    const kader={x,y,width:w,height:h,viewportWidth:vw,viewportHeight:vh};kaderRef.current=kader;
    const canvasKader=kaartCanvasKader(kader);if(!canvasKader)return;
    const vals={'--kaart-kader-links':x,'--kaart-kader-boven':y,'--kaart-kader-rechts':Math.max(0,vw-x-w),'--kaart-kader-onder':Math.max(0,vh-y-h),'--kaart-canvas-links':canvasKader.x,'--kaart-canvas-boven':canvasKader.y,'--kaart-canvas-breedte':canvasKader.width,'--kaart-canvas-hoogte':canvasKader.height};
    for(const [key,value] of Object.entries(vals)){const px=`${value}px`;if(vlak.style.getPropertyValue(key)!==px)vlak.style.setProperty(key,px);}
    // KomendeActies draws the horizontal timeline from the columns' left
    // edge. Align the attribution to that same measured origin, not to an
    // extra inset on the interactive map pane (which can shift independently).
    const lijnLinks=((kaart.closest('.gskin2-columns')?.getBoundingClientRect().left??r.left)-v.left)/schaal;
    bron.style.setProperty('--kaart-credit-links',`${Math.max(0,lijnLinks)}px`);Object.assign(bron.style,{right:`${Math.max(0,vw-x-w)+12}px`,bottom:`${Math.max(0,vh-y-h)+5}px`});
    viewer.current?.kader(kader);
  };
  // Map and attribution share one measured lower edge, not the board's potentially stale height.
  useLayoutEffect(()=>{
    const kaart=pane.current,board=kaart?.closest<HTMLElement>('.gskin2-vooruitzicht');if(!kaart||!board)return;
    let frame=0;let as:HTMLElement|null=null;let baan:HTMLElement|null=null;
    const clear=()=>{kaart.style.removeProperty('--kaart-hoogte');delete kaart.dataset.kaartGrens;};
    const measure=()=>{
      frame=0;const next=board.querySelector<HTMLElement>('.komend-as'),nextBaan=next?.parentElement??null;
      if(next!==as){if(as)ro.unobserve(as);as=next;if(as)ro.observe(as);}
      if(nextBaan!==baan){if(baan)ro.unobserve(baan);baan=nextBaan;if(baan)ro.observe(baan);}
      const rect=kaart.getBoundingClientRect(),line=as?.getBoundingClientRect();
      if(!line||!line.width||!kaart.offsetWidth||!rect.width){clear();meetDoorkijk();return;}
      const scale=rect.width/kaart.offsetWidth, y=Math.floor(line.top)+.5;
      if(!Number.isFinite(scale)||scale<=0||y<=rect.top){clear();meetDoorkijk();return;}
      const px=`${Math.max(0,Math.floor((y-rect.top)/scale-.5))}px`;
      if(kaart.style.getPropertyValue('--kaart-hoogte')!==px)kaart.style.setProperty('--kaart-hoogte',px);
      kaart.dataset.kaartGrens='true';meetDoorkijk();
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure);};
    const ro=new ResizeObserver(schedule);ro.observe(board);ro.observe(kaart);const kolommen=kaart.closest('.gskin2-columns');if(kolommen)ro.observe(kolommen);if(surface.current)ro.observe(surface.current);
    const mo=new MutationObserver(schedule);mo.observe(board,{childList:true,subtree:true});
    window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,{capture:true,passive:true});
    measure();
    return()=>{if(frame)cancelAnimationFrame(frame);mo.disconnect();ro.disconnect();window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);clear();};
  },[verborgen,actief,klaar,host]);
  const flight=useRef<ReturnType<typeof setTimeout>|null>(null);
  const flightVersie=useRef(0),rustVluchtWacht=useRef(false),rustProbe=useRef<ReturnType<typeof setTimeout>|null>(null);
  const beginStraatKop=(beweegt=true)=>{if(!actiefRef.current&&beweegt){straatKopWacht.current=true;setStraatKopGereed(false);}};
  const geefStraatKopVrij=(versie:number,v:Viewer|null)=>{if(straatKopWacht.current&&versie===flightVersie.current&&viewer.current===v){straatKopWacht.current=false;setStraatKopGereed(true);}};
  const onRustGereedRef=useRef(onRustGereed);onRustGereedRef.current=onRustGereed;
  const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wisRustProbe=()=>{if(rustProbe.current){clearTimeout(rustProbe.current);rustProbe.current=null;}};
  const cancelFlight=()=>{flightVersie.current++;wisRustProbe();if(flight.current){clearTimeout(flight.current);flight.current=null;}};
  const geefRustVrij=()=>{if(!rustVluchtWacht.current||actiefRef.current)return;rustVluchtWacht.current=false;wisRustProbe();onRustGereedRef.current?.();};
  const vlieg=(doel:KaartDoel,delay=0)=>{
    cancelFlight();setLabel(doel.label??'Kaart');const versie=flightVersie.current;
    flight.current=setTimeout(()=>{flight.current=null;const v=viewer.current;const duur=reduced()?0:RUST_VLUCHT_SEC;
      if(!v){if(versie===flightVersie.current){geefRustVrij();geefStraatKopVrij(versie,v);}return;}
      if(doel.rustCamera&&!actiefRef.current&&(!zichtbaar.current||vergrendeld.current||webPrivacy.current||document.visibilityState!=='visible')){rustGpsWacht.current=true;return;}
      // A fresh location can arrive during the closing fade. Restore the same
      // frozen camera pose at the latest live centre, without restarting the fade.
      if(delay>0&&doel.rustCamera&&!actiefRef.current&&rustCamera.current){doel=rustCameraDoel(rustCamera.current,locatie.current??laatstBekendeKaart.current);rustGpsDoel.current=doel;}
      // Show the street header only after the actual renderer moveend /
      // completion (or an interrupted camera has stopped). A newer flight or
      // returning to rest invalidates this generation.
      if(straatKopWacht.current){v.vlieg(doel,duur,()=>geefStraatKopVrij(versie,v));return;}
      if(!rustVluchtWacht.current||actiefRef.current){v.vlieg(doel,duur);return;}
      const van=v.cameraStand();const actueel=()=>versie===flightVersie.current&&viewer.current===v&&!actiefRef.current&&rustVluchtWacht.current;
      // Actual moveend/complete is the fallback if the camera has not yet
      // made meaningful progress at the overlap probe, or terminates flight.
      v.vlieg(doel,duur,()=>{if(actueel())geefRustVrij();});
      if(duur>0&&actueel())rustProbe.current=setTimeout(()=>{rustProbe.current=null;if(actueel()&&rustVluchtMagPostitsTonen(van,v.cameraStand(),doel))geefRustVrij();},Math.max(0,duur*1000-RUST_OVERLAP_MS));
    },reduced()?0:delay);
  };
  const vliegWebcamCluster=(p:KaartSelectie)=>{if(!actiefRef.current||typeof p.lat!=='number'||typeof p.lon!=='number'||!Number.isFinite(p.lat)||!Number.isFinite(p.lon))return;const v=viewer.current,stand=v?.cameraStand();if(!v||!stand)return;const z=v.webcamViewport?.()?.zoom??0;if(z>=17.99||(laag!=='kaart'&&stand.hoogte<=3501)){setPunt(p);return;}setPunt(null);vlieg({lat:p.lat,lon:p.lon,hoogte:Math.max(1,stand.hoogte*.25),label:'Webcams',webcamCluster:true});};
  // Automatic news/traffic speech waits for actual camera arrival, not a
  // hard-coded sleep or the instant a flight merely starts.
  const vliegBevestigd=(doel:KaartDoel,signal:AbortSignal):Promise<boolean>=>new Promise(resolve=>{
    cancelFlight();setLabel(doel.label??'Kaart');
    const v=viewer.current,versie=flightVersie.current;if(!v||signal.aborted){geefStraatKopVrij(versie,v);resolve(false);return;}
    let klaar=false;let timer:ReturnType<typeof setTimeout>;
    const finish=(ok:boolean)=>{if(klaar)return;klaar=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);geefStraatKopVrij(versie,v);resolve(ok&&!signal.aborted&&!vergrendeld.current&&zichtbaar.current);};
    const cancel=()=>{v.annuleerVlucht();finish(false);};
    signal.addEventListener('abort',cancel,{once:true});
    timer=setTimeout(()=>{if(signal.aborted||vergrendeld.current||!zichtbaar.current){finish(false);return;}v.vlieg(doel,reduced()?0:2.1,finish);},0);
  });
  const locatieDoel=()=>{const p=locatie.current??laatstBekendeKaart.current;const doel=module.current?.rustDoel(p);if(!doel||!p)return doel;return {...doel,hoogte:normaleKaartHoogte(zoomVoorkeur.current,voorkeur.current.basis,false),label:webLocatieBron.current==='mac'?'Kaart':doel.label};};
  const actieveHoogte=()=>normaleKaartHoogte(zoomVoorkeur.current,voorkeur.current.basis,true);
  // Deliberate slider motion applies once to the relevant normal view. A
  // hidden dashboard defers until visible; unrelated render/GPS, route and
  // news camera operations never re-apply the saved preference.
  useEffect(()=>{
    let frame=0;const pasToe=()=>{frame=0;const pending=zoomWacht.current;const v=viewer.current;if(!pending||!v||!rendererGereed.current||!zichtbaar.current||vergrendeld.current||webPrivacy.current||document.visibilityState!=='visible')return;
      if(pending.versie!==flightVersie.current){zoomWacht.current=null;return;}
      if(pending.veld==='rust'&&rustCamera.current){zoomWacht.current=null;return;}
      if(pending.veld==='rust'&&actiefRef.current||pending.veld==='straat'&&(!actiefRef.current||voorkeur.current.basis!=='kaart')){zoomWacht.current=null;return;}
      const p=locatie.current??laatstBekendeKaart.current;if(!p)return;
      if(pending.veld==='straat'&&(werkrouteInBeeld.current||!(label==='Mijn omgeving'||label==='Kaart'))){zoomWacht.current=null;return;}
      zoomWacht.current=null;cancelFlight();const hoogte=normaleKaartHoogte(zoomVoorkeur.current,voorkeur.current.basis,pending.veld==='straat');
      const doel=pending.veld==='straat'?{...v.cameraStand(),hoogte,label}:{...p,hoogte,label:webLocatieBron.current==='mac'?'Kaart':'Mijn omgeving'};
      setLabel(doel.label);const versie=flightVersie.current;v.vlieg(doel,0,()=>{geefRustVrij();geefStraatKopVrij(versie,v);});
    };const schedule=()=>{if(!frame)frame=requestAnimationFrame(pasToe);};
    const wijzig=(e:Event)=>{const d=(e as CustomEvent<KaartZoomEvent>).detail;if(d?.account?.trim().toLowerCase()!==account.trim().toLowerCase())return;const oud=zoomVoorkeur.current;zoomVoorkeur.current=d.zoom;const veld=actiefRef.current&&voorkeur.current.basis==='kaart'?'straat':!actiefRef.current?'rust':null;if(veld&&oud[veld]!==d.zoom[veld]){zoomWacht.current={veld,versie:flightVersie.current};schedule();}};
    window.addEventListener(KAART_ZOOM_EVENT,wijzig);document.addEventListener('visibilitychange',schedule);schedule();return()=>{window.removeEventListener(KAART_ZOOM_EVENT,wijzig);document.removeEventListener('visibilitychange',schedule);if(frame)cancelAnimationFrame(frame);};
  },[account,klaar,beschikbaar,verborgen,privacyOccluded,actief,label,gps,kaartLocatieVerouderd]);
  // Start the return flight alongside the rest palette transition.
  const terug=(sluiten=false)=>{const camera=rustCamera.current;const doel=!actiefRef.current&&camera?rustCameraDoel(camera,locatie.current??laatstBekendeKaart.current):locatieDoel();if(doel){if(!actiefRef.current&&camera){rustStartUitgevoerd.current=true;rustGpsDoel.current=doel;}if(actiefRef.current&&camera&&geldigPunt(locatie.current??laatstBekendeKaart.current))vlieg({...doel,hoogte:camera.hoogte,rustCamera:{richting:0,helling:0,vectorZoom:camera.vectorZoom}});else if(sluiten&&camera){viewer.current?.annuleerVlucht();vlieg(doel);}else vlieg(doel);}else geefRustVrij();};
  const bevries=()=>{const v=viewer.current;if(!v||!rendererGereed.current||!actiefRef.current||laagBezig||!beschikbaar||webPrivacy.current||vergrendeld.current||document.visibilityState!=='visible')return;const camera=bewaarRustCamera(account,v.cameraStand(),locatie.current);if(camera){rustCamera.current=camera;setFreezeMelding('Rustweergave vastgelegd');}else setFreezeMelding('Rustweergave niet opgeslagen');clearTimeout(freezeTimer.current);freezeTimer.current=setTimeout(()=>setFreezeMelding(''),2400);};
  // The initial OS fix may arrive through the unlock/visibility callback
  // before the vector style has loaded. Keep that idle camera intent rather
  // than marking its location as already centred when the engine drops it.
  const rustGpsDoel=useRef<KaartDoel|null>(null);
  const wereldTerugWacht=useRef(false);
  const werkRustGpsBij=(gewijzigd:boolean)=>{
    if(wereldTerugWacht.current)return;
    const camera=rustCamera.current;
    if(camera&&rustVluchtWacht.current&&flight.current!==null)return;
    // Keep the actual initial globe until the existing location read settles.
    // A verified cached fix is usable; without one, wait for the real result
    // (success or failure) so no provisional frozen-centre jump precedes it.
    if(camera&&!locatie.current&&!rustBronAfgerond.current){if(!actiefRef.current)rustGpsWacht.current=true;return;}
    const doel=camera?rustCameraDoel(camera,locatie.current??laatstBekendeKaart.current):locatieDoel();const start=!!camera&&!rustStartUitgevoerd.current;
    const vorig=rustGpsDoel.current;
    if(camera&&doel&&vorig&&!actiefRef.current&&!rustGpsWacht.current&&Math.abs(doel.lat-vorig.lat)<.001&&Math.abs(doel.lon-vorig.lon)<.001)return;

    const plan=beslisRustGps({gewijzigd:gewijzigd||start,wacht:rustGpsWacht.current,gereed:rendererGereed.current&&!!doel,actief:actiefRef.current,zichtbaar:zichtbaar.current&&!vergrendeld.current&&!webPrivacy.current&&document.visibilityState==='visible',geldig:!!(camera??locatie.current??laatstBekendeKaart.current)});
    rustGpsWacht.current=plan.wacht;if(plan.vlieg&&doel){if(camera){rustStartUitgevoerd.current=true;rustGpsDoel.current=doel;}vlieg(doel);}
  };
  // Browser location is always preferred; a granted Mac capability may
  // provide only the map's fallback centre. Neither source is persisted.
  // Ask the browser at most once automatically while permission is unknown;
  // subsequent automatic refreshes require a grant. The button may retry.
  const vraagWebLocatie=async(handmatig=false)=>{
    if(native||!module.current||!zichtbaar.current||webPrivacy.current||document.visibilityState!=='visible')return;
    const versie=++webLocatieVersie.current;setWebLocatieFout(null);webLocatieRustKlik.current=handmatig?{versie,vlucht:flightVersie.current}:null;
    const geldig=()=>versie===webLocatieVersie.current&&zichtbaar.current&&!webPrivacy.current&&document.visibilityState==='visible'&&!!module.current;
    const geenLocatie=(melding:string)=>{if(!geldig())return;rustBronAfgerond.current=true;webLocatieBron.current=null;locatie.current=null;setGps(false);setWebLocatieMelding(melding);setWebLocatieFout(versie);if(!handmatig||webLocatieRustKlik.current?.vlucht===flightVersie.current){if(rustCamera.current&&!actiefRef.current)werkRustGpsBij(true);else terug();if(handmatig)webLocatieRustKlik.current={versie,vlucht:flightVersie.current};}};
    if(!('geolocation' in navigator)){geenLocatie('Locatie is niet beschikbaar in deze browser.');return;}
    // First visit and explicit location click go straight to the standard API.
    // Do not await Permissions.query before a user gesture: some WebKit hosts
    // report a preliminary denial or lose the gesture. The browser remains the
    // authority: if already blocked, getCurrentPosition returns an error.
    if(!handmatig&&webLocatieGevraagd.current){
      let toestemming:PermissionState|undefined;
      try{toestemming=(await navigator.permissions?.query({name:'geolocation'}))?.state;}catch{/* No reliable Permissions API. */}
      if(!geldig())return;
      if(toestemming==='denied'){webLocatieToegestaan.current=false;geenLocatie('Geen locatietoegang. Sta locatie toe in de site-instellingen van je browser.');return;}
      if(toestemming!=='granted'&&!webLocatieToegestaan.current){geenLocatie('Geen locatietoegang. Gebruik Mijn omgeving om opnieuw te proberen.');return;}
    }
    webLocatieGevraagd.current=true;setWebLocatieMelding('Locatie ophalen…');
    navigator.geolocation.getCurrentPosition(position=>{
      if(!geldig()||!module.current)return;
      const p={lat:Math.round(position.coords.latitude*100)/100,lon:Math.round(position.coords.longitude*100)/100};
      if(!module.current.geldigPunt(p)){geenLocatie('Locatie is niet beschikbaar.');return;}
      rustBronAfgerond.current=true;webLocatieToegestaan.current=true;webLocatieBron.current='browser';locatie.current=p;setGps(true);setWebLocatieMelding('');
      const doel=locatieDoel();if(actiefRef.current&&doel){if(!handmatig||webLocatieRustKlik.current?.vlucht===flightVersie.current)vlieg({...doel,hoogte:handmatig?(rustCamera.current?.hoogte??doel.hoogte):actieveHoogte(),...(handmatig&&rustCamera.current?{rustCamera:{richting:0,helling:0,vectorZoom:rustCamera.current.vectorZoom}}:{})});}else werkRustGpsBij(true);
    },error=>{if(geldig()){if(error.code===1)webLocatieToegestaan.current=false;geenLocatie(error.code===1?'Geen locatietoegang. Sta locatie toe in de site-instellingen van je browser.':'Locatie niet beschikbaar. De wereldkaart blijft beschikbaar.');}},
    {enableHighAccuracy:false,timeout:6000,maximumAge:0});
  };
  useEffect(()=>{
    if(native||!klaar)return;
    if(!beschikbaar||verborgen||privacyOccluded){rustBronAfgerond.current=false;webLocatieVersie.current++;webLocatieBron.current=null;locatie.current=null;setGps(false);setWebLocatieFout(null);setWebLocatieMelding('');if(module.current&&viewer.current){cancelFlight();if(!actiefRef.current&&rustCamera.current){rustGpsWacht.current=true;}else{setLabel('Wereld');const v=viewer.current,versie=flightVersie.current;v.vlieg(module.current.kaartWereld(),0,()=>{geefRustVrij();geefStraatKopVrij(versie,v);});}}return;}
    void vraagWebLocatie();
    return()=>{webLocatieVersie.current++;};
  },[native,klaar,beschikbaar,verborgen,privacyOccluded,account]);
  useEffect(()=>{
    if(native||!webLocatieFout||!brugMacLocatieOnline||!klaar||!beschikbaar||verborgen||privacyOccluded||document.visibilityState!=='visible')return;
    const versie=webLocatieVersie.current;if(webLocatieFout!==versie||macLocatiePoging.current===versie)return;macLocatiePoging.current=versie;
    const c=new AbortController();
    void workBridgeRequest({capability:'mac-locatie'},AbortSignal.any([c.signal,AbortSignal.timeout(20000)])).then(data=>{
      if(c.signal.aborted||versie!==webLocatieVersie.current||webLocatieBron.current==='browser'||!zichtbaar.current||webPrivacy.current||document.visibilityState!=='visible'||!module.current||!data||typeof data!=='object')return;
      const p=leesMacKaartLocatie(data);if(!p)return;
      rustBronAfgerond.current=true;webLocatieBron.current='mac';locatie.current=p;setGps(true);setWebLocatieMelding('');const doel=locatieDoel();const klik=webLocatieRustKlik.current?.versie===versie?webLocatieRustKlik.current:null;if(actiefRef.current&&doel){if(!klik||klik.vlucht===flightVersie.current)vlieg({...doel,hoogte:klik?(rustCamera.current?.hoogte??doel.hoogte):actieveHoogte(),...(klik&&rustCamera.current?{rustCamera:{richting:0,helling:0,vectorZoom:rustCamera.current.vectorZoom}}:{})});}else werkRustGpsBij(true);
    }).catch(()=>{});
    return()=>c.abort();
  },[native,webLocatieFout,brugMacLocatieOnline,klaar,beschikbaar,verborgen,privacyOccluded,account]);
  // The visible location button visits the saved rest-scale centre, without
  // changing the current map mode, live layers or either zoom preference.
  const nativeOmgevingLezen=useRef<(()=>void)|null>(null);
  const mijnOmgeving=()=>{if(native){nativeOmgevingLezen.current?.();return;}void vraagWebLocatie(true);};
  const werkrouteInBeeld=useRef(false);
  const routeTeller=useRef(0);
  const [werkrouteVersie,setWerkrouteVersie]=useState<number|null>(null);
  const webRouteAbort=useRef<AbortController|null>(null);const [webRouteBezig,setWebRouteBezig]=useState(false);
  useEffect(()=>{
    if((!native&&!brugLees)||werkrouteVersie===null||!actief||verborgen||privacyOccluded||!beschikbaar||!klaar)return;
    const c=new AbortController();const v=viewer.current;let bezig=false;
    const refresh=async()=>{
      if(bezig||c.signal.aborted||vergrendeld.current||!zichtbaar.current||!werkrouteInBeeld.current)return;
      bezig=true;
      try{
        // Fixed public Dutch feed, exactly the existing map-layer endpoint.
        // No route coordinates, work address, or personal location are sent.
        const data=await haalKaartlaag('verkeer',AbortSignal.any([c.signal,AbortSignal.timeout(16000)]),platform,brugLees);
        if(c.signal.aborted||vergrendeld.current||!werkrouteInBeeld.current)return;
        v?.toonWerkrouteFiles(data);
      }catch{
        if(!c.signal.aborted)v?.wisWerkrouteFiles();
      }finally{bezig=false;}
    };
    void refresh();const timer=setInterval(()=>void refresh(),(LAGEN.find(l=>l.id==='verkeer')?.interval??120)*1000);
    return()=>{c.abort();clearInterval(timer);v?.wisWerkrouteFiles();};
  },[native,werkrouteVersie,actief,verborgen,privacyOccluded,beschikbaar,klaar,account,brugLees]);

  const wisWerkroute=(herstelCamera=true)=>{
    const had=werkrouteInBeeld.current;werkrouteInBeeld.current=false;setWerkrouteVersie(null);
    const removed=viewer.current?.verwijderWerkroute();
    if(herstelCamera&&(had||removed)&&module.current&&viewer.current){
      cancelFlight();const doel=locatieDoel();if(doel){setLabel(doel.label??'Kaart');const v=viewer.current,versie=flightVersie.current;v.vlieg(doel,0,()=>{geefRustVrij();geefStraatKopVrij(versie,v);});}
    }
  };
  useEffect(()=>{if(privacyOccluded)wisWerkroute();},[privacyOccluded]);
  // Only an explicit toolbar click may request the fixed work route. Native
  // uses Core Location; web keeps its approved, freshly rounded browser GPS.
  // Both share the private local map overlay and actual Apple Maps duration.
  const vraagWerkroute=async()=>{
    if(!actief||verborgen||privacyOccluded||!beschikbaar||!klaar||vergrendeld.current||document.visibilityState!=='visible'||webRouteAbort.current)return;
    if(!native&&!brugRouteOnline){setWebLocatieMelding('Mac tijdelijk niet beschikbaar. Verbinding controleren…');void brugStatus.refresh();return;}
    if(!native&&werkritWachtOpMac(account)){setWebLocatieMelding('Je werkrit is nog niet op je Mac opgeslagen. Open Thuis → Werkrit en sla opnieuw op.');return;}
    const c=new AbortController();webRouteAbort.current=c;setWebRouteBezig(true);
    webLocatieVersie.current++;cancelFlight();wisWerkroute();setPunt(null);setMenu(false);setWebLocatieMelding('Werkroute ophalen…');
    try{
      let route;
      if(native){route=await vraagNativeWerkroute(account,c.signal);c.signal.throwIfAborted();}
      else{
        const start=await vraagWebWerkrouteStart(c.signal);c.signal.throwIfAborted();
        if(webPrivacy.current||!zichtbaar.current||!actiefRef.current||document.visibilityState!=='visible')return;
        const data=await workBridgeRequest({capability:'route',start},AbortSignal.any([c.signal,AbortSignal.timeout(60000)]));c.signal.throwIfAborted();
        route=leesWebWerkroute(data,start);if(!route)throw Error('Geen actuele betrouwbare werkroute ontvangen.');
      }
      const v=viewer.current;if(webRouteAbort.current!==c||!v||webPrivacy.current||!zichtbaar.current||!actiefRef.current||vergrendeld.current||document.visibilityState!=='visible')return;
      werkrouteInBeeld.current=true;
      const ok=await v.toonWerkroute(route.lijn,reduced()?0:2.1,c.signal);
      if(webRouteAbort.current!==c)return;
      if(!ok||c.signal.aborted||webPrivacy.current||!zichtbaar.current||!actiefRef.current||vergrendeld.current){wisWerkroute();return;}
      setLabel(`Route naar je werk · ${route.minuten} min`);setWerkrouteVersie(++routeTeller.current);setWebLocatieMelding('');
    }catch(error){if(webRouteAbort.current===c&&!c.signal.aborted){wisWerkroute();setWebLocatieMelding(error instanceof Error?error.message:'Werkroute niet beschikbaar.');}}
    finally{if(webRouteAbort.current===c){webRouteAbort.current=null;setWebRouteBezig(false);}}
  };
  useEffect(()=>{
    if((!native&&!brugRouteOnline)||!actief||verborgen||privacyOccluded||!beschikbaar||!klaar){
      const c=webRouteAbort.current;webRouteAbort.current=null;c?.abort();if(c||native)setWebLocatieMelding('');setWebRouteBezig(false);
      // Native voice-route events retain their existing independent lifecycle.
      // This cancellation owns just the explicit toolbar request.
      if((c||!native)&&werkrouteInBeeld.current)wisWerkroute();
    }
  },[native,brugRouteOnline,actief,verborgen,privacyOccluded,beschikbaar,klaar]);
  useEffect(()=>{setWebRouteBezig(false);setWebLocatieMelding('');return()=>{webRouteAbort.current?.abort();webRouteAbort.current=null;};},[account]);
  useEffect(()=>{if(brugRouteOnline)setWebLocatieMelding(v=>v==='Mac tijdelijk niet beschikbaar. Verbinding controleren…'?'':v);},[brugRouteOnline]);

  const rustTap=useRef<{id:number;x:number;y:number;gereed:boolean}|null>(null);
  const rustOpen=klaar&&beschikbaar&&!actief&&!verborgen&&!fout&&!privacyOccluded&&rustKlikVrij;
  useEffect(()=>{if(!rustOpen)rustTap.current=null;},[rustOpen]);
  const open=()=>{
    if(!klaar)return;
    const gps=locatie.current??laatstBekendeKaart.current;
    const bevroren=rustCamera.current;
    // The captured centre is only a decorative fallback, never an actual
    // location for navigation. Still restore the independent street camera
    // on an explicit click, even when the current GPS source is unavailable.
    const doel=gps?locatieDoel():bevroren&&geldigPunt(bevroren)?{lat:bevroren.lat,lon:bevroren.lon,hoogte:actieveHoogte(),label:'Kaart'}:null;
    if(doel&&!reduced()&&live.length===0)viewer.current?.verzachtStraatOpenen(2.1);
    beginStraatKop(!!doel);onActief(true);
    // No frozen orientation/vector zoom belongs to a street entrance.
    if(doel)vlieg({...doel,hoogte:actieveHoogte()});
  };
  const openRustKaart=()=>{if(rustOpen&&!actiefRef.current&&!vergrendeld.current&&zichtbaar.current&&!webPrivacy.current&&document.visibilityState==='visible')open();};
  useEffect(()=>{viewer.current?.interactie(actief&&!verborgen&&!privacyOccluded);},[actief,verborgen,privacyOccluded,klaar]);
  useEffect(()=>{if(!klaar)return;viewer.current?.palet(leesKaartPalet(account));const wijzig=(e:Event)=>{const d=(e as CustomEvent<KaartPaletEvent>).detail;if(d?.account===account)viewer.current?.palet(d.id);};window.addEventListener(KAART_PALET_EVENT,wijzig);return()=>window.removeEventListener(KAART_PALET_EVENT,wijzig);},[klaar,account]);
  useEffect(()=>{const wasActief=actiefRef.current;actiefRef.current=actief;if(actief){rustGpsWacht.current=false;rustVluchtWacht.current=false;wisRustProbe();}else{straatKopWacht.current=false;setStraatKopGereed(true);if(wasActief)rustVluchtWacht.current=true;setMenu(false);wisWerkroute(false);if(wasActief||rendererGereed.current)terug(wasActief);}},[actief]);
  useEffect(()=>{werkRustGpsBij(false);},[klaar,beschikbaar,verborgen,privacyOccluded]);
  useEffect(()=>{
    zichtbaar.current=!verborgen;
    const beschikbaarNu=!verborgen&&!vergrendeld.current&&document.visibilityState==='visible';
    setBeschikbaar(beschikbaarNu);
    if(verborgen){
      wereldTerugWacht.current=true;
      cancelFlight();
      wisWerkroute();
      if(actiefRef.current)onActief(false);
    }
    viewer.current?.zicht(beschikbaarNu);
  },[verborgen]);
  useLayoutEffect(()=>{
    const v=viewer.current;
    const mod=module.current;
    if(!wereldTerugWacht.current||verborgen||!beschikbaar||privacyOccluded||actief||!klaar||!v||!mod)return;
    const camera=rustCamera.current;
    const doel=camera?rustCameraDoel(camera,locatie.current??laatstBekendeKaart.current):locatieDoel();
    if(!doel||reduced()){wereldTerugWacht.current=false;return;}
    cancelFlight();
    v.resize();
    v.vlieg(mod.kaartWereld(),0);
    // Let the restored dashboard paint the globe before beginning the flight.
    let frame=requestAnimationFrame(()=>{
      frame=requestAnimationFrame(()=>{
        if(viewer.current!==v||vergrendeld.current||webPrivacy.current||document.visibilityState!=='visible')return;
        wereldTerugWacht.current=false;
        rustGpsWacht.current=false;
        if(camera){rustStartUitgevoerd.current=true;rustGpsDoel.current=doel;}
        vlieg(doel);
      });
    });
    return()=>cancelAnimationFrame(frame);
  },[verborgen,beschikbaar,privacyOccluded,actief,klaar]);
  useEffect(()=>{
    straatKopWacht.current=false;setStraatKopGereed(true);rendererGereed.current=false;rustGpsWacht.current=false;rustGpsDoel.current=null;rustStartUitgevoerd.current=false;rustBronAfgerond.current=false;onGereed(false);setKlaar(false);setFout(false);setBeschikbaar(false);setPunt(null);locatie.current=null;laatstBekendeKaart.current=null;setKaartLocatieVerouderd(false);setGps(false);setLabel('Wereld');werkrouteInBeeld.current=false;setWerkrouteVersie(null);
    const opgeslagen=leesKaartVoorkeur(account);if(native)opgeslagen.lagen=opgeslagen.lagen.filter(id=>kaartLaagBeschikbaar(platform,id));voorkeur.current=opgeslagen;vliegtuigSnapshot.current=null;setVliegtuigZicht(leesVliegtuigZicht(opgeslagen.vliegtuigZicht));setLaag(opgeslagen.basis);setLive(opgeslagen.lagen);setLiveStatus({});
    if(!hostChecked||!account||!canvas.current||!credit.current)return;
    const controller=new AbortController();let disposed=false;let resize:ResizeObserver|null=null;
    let leesBezig=false,herhaalGedaan=false,herhaal:ReturnType<typeof setTimeout>|undefined,verval:ReturnType<typeof setTimeout>|undefined;
    let handmatigeOmgeving:{vlucht:number}|null=null;
    const omgevingMelding='Locatie ophalen…';
    const wisOmgevingMelding=()=>setWebLocatieMelding(v=>v===omgevingMelding?'':v);
    const omgevingNogGeldig=()=>!!handmatigeOmgeving&&magLezen()&&actiefRef.current&&handmatigeOmgeving.vlucht===flightVersie.current;
    const magLezen=()=>native&&!disposed&&zichtbaar.current&&!vergrendeld.current&&!webPrivacy.current&&document.visibilityState==='visible';
    const herstelRustGps=()=>{if(!magLezen())return;const fix=nativeRustGps.lees(account);const wasActueel=!!locatie.current;const oud=locatie.current??laatstBekendeKaart.current;
      locatie.current=fix&&!fix.verouderd?fix.punt:null;laatstBekendeKaart.current=fix?.verouderd?fix.punt:null;setGps(!!locatie.current);setKaartLocatieVerouderd(!!laatstBekendeKaart.current);
      clearTimeout(verval);if(fix){werkRustGpsBij(oud?.lat!==fix.punt.lat||oud?.lon!==fix.punt.lon||!!rustCamera.current&&wasActueel!==!fix.verouderd);verval=setTimeout(herstelRustGps,nativeRustGps.resterend(account)+1);}else if(oud&&!actiefRef.current)terug();};
    const lees=async(direct=false)=>{
      if(!magLezen()||leesBezig)return;
      herstelRustGps();leesBezig=true;let bevestigd=false;
      let reden='Locatie niet beschikbaar. Controleer de locatievoorzieningen in Systeeminstellingen en probeer opnieuw.';
      try{const r=await fetch('/native/route-location'+(direct?'?direct=1':''),{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(19000)])});
        if(!magLezen())return;const d=await r.json();if(!magLezen())return;
        if(!r.ok){if(typeof d?.error==='string'&&d.error.length<=300)reden=d.error;return;}if(!geldigPunt(d))return;
        // Centre at a neighbourhood-scale location. No address, private pin,
        // cloud agent context, or persistent location history.
        const p={lat:Math.round(d.lat*100)/100,lon:Math.round(d.lon*100)/100};nativeRustGps.onthoud(account,p);
        const oud=locatie.current??laatstBekendeKaart.current;const moved=oud?.lat!==p.lat||oud?.lon!==p.lon||!!rustCamera.current&&!locatie.current;locatie.current=p;laatstBekendeKaart.current=null;setKaartLocatieVerouderd(false);setGps(true);bevestigd=true;rustBronAfgerond.current=true;
        werkRustGpsBij(moved);clearTimeout(verval);verval=setTimeout(herstelRustGps,nativeRustGps.resterend(account)+1);
      }catch{/* Existing map remains; no false GPS claim. */}
      finally{
        leesBezig=false;if(magLezen()&&!bevestigd){rustBronAfgerond.current=true;nativeRustGps.markeerVerouderd(account);herstelRustGps();if(rustCamera.current&&(!rustStartUitgevoerd.current||rustGpsWacht.current))werkRustGpsBij(false);}
        if(handmatigeOmgeving){
          const geldig=omgevingNogGeldig();
          // If the user joined an automatic request that failed, one deliberate
          // retry bypasses only the native transient-error cache.
          if(geldig&&!bevestigd&&!direct){void lees(true);return;}
          handmatigeOmgeving=null;
          if(geldig){if(bevestigd){wisOmgevingMelding();terug();}else setWebLocatieMelding(v=>v===omgevingMelding?reden:v);}else wisOmgevingMelding();
        }
        if(magLezen()&&!locatie.current&&!herhaalGedaan){herhaalGedaan=true;herhaal=setTimeout(()=>void lees(),22000);}
      }
    };
    const vraagOmgeving=()=>{
      if(!magLezen()||!actiefRef.current||!rendererGereed.current)return;
      herstelRustGps();
      // A labelled last-known centre remains valid for decorative inspection,
      // never for work-route navigation. Without actual coordinates, retry.
      if(locatie.current||laatstBekendeKaart.current){handmatigeOmgeving=null;wisOmgevingMelding();terug();return;}
      if(omgevingNogGeldig())return;
      handmatigeOmgeving={vlucht:flightVersie.current};setWebLocatieMelding(omgevingMelding);void lees(true);
    };
    if(native)nativeOmgevingLezen.current=vraagOmgeving;
    const init=async()=>{
      try{
        // The Vite Mac build copies Cesium's runtime assets to this fixed local path.
        (globalThis as typeof globalThis&{CESIUM_BASE_URL?:string}).CESIUM_BASE_URL='/cesium/';
        const mod=await import('@/lib/gev/kaart-renderer');if(disposed||!canvas.current||!credit.current)return;
        module.current=mod;const v=await mod.maakKaartRenderer(canvas.current,credit.current,platform);if(disposed){v.destroy();return;}
        viewer.current=v;if(kaderRef.current)v.kader(kaderRef.current);v.renderFout(err=>{console.error("Focus-kaart renderfout",err instanceof Error?err.message:String(err));if(!disposed){rendererGereed.current=false;setFout(true);setKlaar(false);onGereed(false);onActief(false);v.zicht(false);}});
        const actual=await v.laag(opgeslagen.basis);if(disposed)return;
        rendererGereed.current=!!actual;if(actual)setLaag(actual);setKlaar(true);onGereed(true);v.zicht(zichtbaar.current&&!vergrendeld.current&&document.visibilityState==='visible');werkRustGpsBij(false);
        resize=new ResizeObserver(()=>{v.resize();meetDoorkijk();});resize.observe(canvas.current);void lees();
      }catch(err){console.error("Focus-kaart initialisatie",err instanceof Error?err.stack||err.message:String(err));if(!disposed){setFout(true);onGereed(false);onActief(false);}}
    };
    void init();
    const timer=native?setInterval(()=>void lees(),RUST_GPS_MAX_AGE):undefined;
    let wasZichtbaar=false;const visibility=()=>{if(vergrendeld.current||document.visibilityState!=='visible'){handmatigeOmgeving=null;wisOmgevingMelding();wisWerkroute();}setBeschikbaar(zichtbaar.current&&!vergrendeld.current&&document.visibilityState==='visible');const zichtbaarNu=zichtbaar.current&&!vergrendeld.current&&document.visibilityState==='visible';viewer.current?.zicht(zichtbaarNu);if(!zichtbaarNu&&wasZichtbaar&&!actiefRef.current&&rustCamera.current){cancelFlight();rustGpsWacht.current=true;}wasZichtbaar=zichtbaarNu;if(document.visibilityState==='visible'&&!vergrendeld.current)void lees();};
    let lockVersion=0;
    const lock=(e:Event)=>{const v=(e as CustomEvent).detail;if(typeof v?.locked!=='boolean')return;lockVersion++;vergrendeld.current=v.locked;if(v.locked){rustBronAfgerond.current=false;nativeRustGps.wis();locatie.current=null;laatstBekendeKaart.current=null;setGps(false);setKaartLocatieVerouderd(false);}visibility();};
    if(native){
      window.addEventListener('gskin:screen-lock',lock);
      void fetch('/native/screen-lock',{cache:'no-store',signal:controller.signal}).then(r=>r.ok?r.json():null).then(v=>{if(!disposed&&lockVersion===0&&typeof v?.locked==='boolean'){vergrendeld.current=v.locked;if(v.locked){rustBronAfgerond.current=false;nativeRustGps.wis();locatie.current=null;laatstBekendeKaart.current=null;setGps(false);setKaartLocatieVerouderd(false);}visibility();}}).catch(()=>{});
    }else{
      // Browser visibility is the available lifecycle contract; never query
      // or simulate a Mac screen lock. No background GPS polling.
      vergrendeld.current=false;visibility();
    }
    document.addEventListener('visibilitychange',visibility);
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&actiefRef.current){onActief(false);}};window.addEventListener('keydown',key);
    return()=>{disposed=true;if(nativeOmgevingLezen.current===vraagOmgeving)nativeOmgevingLezen.current=null;handmatigeOmgeving=null;rendererGereed.current=false;rustGpsWacht.current=false;rustVluchtWacht.current=false;controller.abort();clearInterval(timer);clearTimeout(herhaal);clearTimeout(verval);cancelFlight();resize?.disconnect();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('gskin:screen-lock',lock);window.removeEventListener('keydown',key);viewer.current?.destroy();viewer.current=null;module.current=null;locatie.current=null;};
  },[account,hostChecked,host,native,platform]);
  const kies=async(next:KaartLaag)=>{if(next===laag)return laag;if(!viewer.current||laagBezig)return null;const v=viewer.current;const stand=v.cameraStand();const p=locatie.current??laatstBekendeKaart.current;const versie=flightVersie.current;const eerdereHoogte=actieveHoogte();const normaleStand=isNormaleOmgeving(stand,p,eerdereHoogte,label,actiefRef.current,werkrouteInBeeld.current);setLaagBezig(true);try{const actual=await v.laag(next);if(actual){setLaag(actual);voorkeur.current={...voorkeur.current,basis:actual};bewaarKaartVoorkeur(account,voorkeur.current);if(normaleStand&&next==='kaart'&&actual==='kaart'&&v===viewer.current&&versie===flightVersie.current&&isNormaleOmgeving(v.cameraStand(),p,eerdereHoogte,label,actiefRef.current,werkrouteInBeeld.current))vlieg({...v.cameraStand(),hoogte:actieveHoogte(),label});}return actual;}catch{return null;}finally{setLaagBezig(false);}};
  useEffect(()=>{
    const listener=(e:Event)=>{const d=(e as CustomEvent<KaartBedienEvent>).detail;if(!d?.opdracht||!d.signal||d.signal.aborted)return;
      const opdracht=d.opdracht;
      const uitvoer=async():Promise<KaartResultaat>=>{
        if(!kaartActieBeschikbaar(platform,opdracht.actie))return {beschikbaar:false,reden:'Deze kaartopdracht is alleen op Focus voor Mac beschikbaar.'};
        const v=viewer.current,mod=module.current;if(!v||!mod||!klaar||verborgen||privacyOccluded||vergrendeld.current||document.visibilityState!=='visible')return {beschikbaar:false,reden:'Open het Focus-dashboard om de kaart te bedienen.'};
        if(opdracht.actie==='sluit'){onActief(false);setMenu(false);return {beschikbaar:true,resultaat:'Kaart gesloten'};}
        if(opdracht.actie==='open'){if(!actief)open();return {beschikbaar:true,resultaat:'Kaart geopend'};}
        if(opdracht.actie==='basis'){const actual=await kies(opdracht.waarde as KaartLaag);return {beschikbaar:actual!==null,resultaat:actual==='kaart'?'Stratenkaart':'Satellietkaart'};}
        if(opdracht.actie==='laag'){const id=opdracht.waarde as LaagId;if(!laagBeschikbaar(id))return {beschikbaar:false,reden:'Deze live laag is niet beschikbaar zonder Focus voor Mac.'};const next=opdracht.aan?[...new Set([...live,id])]:live.filter(x=>x!==id);if(id==='vliegtuigen'&&opdracht.aan&&!live.includes(id)){const z=leesVliegtuigZicht(voorkeur.current.vliegtuigZicht);if(!z.civiel&&!z.militair){voorkeur.current.vliegtuigZicht={civiel:true,militair:true};setVliegtuigZicht(voorkeur.current.vliegtuigZicht);}}voorkeur.current={...voorkeur.current,lagen:next};setLive(next);bewaarKaartVoorkeur(account,voorkeur.current);if(opdracht.aan&&!actief)open();return {beschikbaar:true,resultaat:`Kaartlaag ${opdracht.aan?'ingeschakeld':'uitgeschakeld'}`};}
        if(opdracht.actie==='wereld'){beginStraatKop();onActief(true);vlieg(mod.kaartWereld());return {beschikbaar:true,resultaat:'Wereldkaart'};}
        if(opdracht.actie==='omgeving'){if(!locatie.current)return {beschikbaar:false,reden:'Geen actuele Mac-locatie.'};beginStraatKop();onActief(true);vlieg({...mod.rustDoel(locatie.current),hoogte:actieveHoogte()});return {beschikbaar:true,resultaat:'Omgeving getoond'};}
        if(opdracht.actie==='zoom_in'||opdracht.actie==='zoom_uit'){beginStraatKop();onActief(true);cancelFlight();const versie=flightVersie.current;v.annuleerVlucht();v.zoom(opdracht.actie==='zoom_in'?'in':'uit',()=>geefStraatKopVrij(versie,v));return {beschikbaar:true,resultaat:'Zoom aangepast'};}
        if(opdracht.actie==='file'){
          const data=await haalKaartlaag('verkeer',d.signal,platform);d.signal.throwIfAborted();const p=data.punten.find(x=>x.id===opdracht.waarde&&x.fileGemeld===true);if(!p)return {beschikbaar:false,reden:'Geen bevestigde exacte locatie voor deze file in de actuele kaartbron.'};
          setLive(prev=>prev.includes('verkeer')?prev:[...prev,'verkeer']);beginStraatKop();onActief(true);setPunt({label:p.label,detail:p.detail,laag:'verkeer',sleutel:p.id,wachtOpKaart:true});
          let lat=p.lat,lon=p.lon,hoogte=14000;
          if(p.lijn&&p.lijn.length>=4){const lats=p.lijn.filter((_,i)=>i%2===1),lons=p.lijn.filter((_,i)=>i%2===0);lat=(Math.min(...lats)+Math.max(...lats))/2;lon=(Math.min(...lons)+Math.max(...lons))/2;hoogte=Math.max(8500,Math.min(500000,Math.max(Math.max(...lats)-Math.min(...lats),Math.max(...lons)-Math.min(...lons))*180000));}
          const doel={lat,lon,hoogte,label:p.label};if(opdracht.automatisch){const ok=await vliegBevestigd(doel,d.signal);return ok?{beschikbaar:true,resultaat:'Filelocatie getoond'}:{beschikbaar:false,reden:'Kaartvlucht niet voltooid.'};}vlieg(doel);return {beschikbaar:true,resultaat:'Filelocatie getoond'};
        }
        if(opdracht.actie==='plaats'){
          const response=await fetch('/native/kaart-plaats',{method:'POST',credentials:'same-origin',cache:'no-store',signal:d.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({plaats:opdracht.waarde,niveau:opdracht.niveau})});
          if(!response.ok)return kaartPlaatsFout(response.status);const raw=await response.json();d.signal.throwIfAborted();if(!mod.geldigPunt(raw)||typeof (raw as Partial<KaartDoel>).hoogte!=='number'||typeof (raw as Partial<KaartDoel>).label!=='string')return {beschikbaar:false,kaart_code:'niet_beschikbaar',reden:'Ongeldige kaartlocatie.'};
          const p=raw as KaartDoel;if(opdracht.verkeersplaats&&(p.lat<50.6||p.lat>53.7||p.lon<3.2||p.lon>7.3))return {beschikbaar:false,reden:'De fileplaats kon niet eenduidig in Nederland worden gevonden.'};beginStraatKop();onActief(true);setPunt(null);const ok=await vliegBevestigd(p,d.signal);return ok?{beschikbaar:true,kaart_code:'getoond',resultaat:`${p.label} getoond`}:{beschikbaar:false,kaart_code:'geannuleerd',reden:'Kaartvlucht niet voltooid.'};
        }
        return {beschikbaar:false,reden:'Onbekende kaartopdracht.'};
      };void uitvoer().then(d.antwoord).catch(()=>d.antwoord({beschikbaar:false,reden:'Kaartopdracht niet uitgevoerd.'}));
    };window.addEventListener(KAART_EVENT,listener);return()=>window.removeEventListener(KAART_EVENT,listener);
  });
  useEffect(()=>{
    const listener=(e:Event)=>{
      const d=(e as CustomEvent<WerkrouteEvent>).detail;
      if(!d||d.account!==account||d.signal.aborted)return;
      if(!native){d.antwoord(false);return;}
      const v=viewer.current;
      if(!v||!klaar||verborgen||privacyOccluded||vergrendeld.current||document.visibilityState!=='visible'){d.antwoord(false);return;}
      const handmatig=webRouteAbort.current;if(handmatig){webRouteAbort.current=null;handmatig.abort();setWebRouteBezig(false);setWebLocatieMelding('');}
      beginStraatKop();cancelFlight();const versie=flightVersie.current;setPunt(null);setMenu(false);werkrouteInBeeld.current=true;onActief(true);setLabel(d.bestemming?`Route naar ${d.bestemming}`:'Route naar je werk');setWerkrouteVersie(++routeTeller.current);
      void v.toonWerkroute(d.lijn,reduced()?0:2.1,d.signal).then(ok=>{
        geefStraatKopVrij(versie,v);if(!ok||d.signal.aborted||vergrendeld.current||!zichtbaar.current){wisWerkroute();d.antwoord(false);return;}
        d.antwoord(true);
      }).catch(()=>{geefStraatKopVrij(versie,v);wisWerkroute();d.antwoord(false);});
    };
    window.addEventListener(WERKROUTE_EVENT,listener);
    return()=>window.removeEventListener(WERKROUTE_EVENT,listener);
  });
  const beeld=<><div className="focus-kaart-canvas" ref={canvas} onPointerDownCapture={e=>{klikBegin.current={x:e.clientX,y:e.clientY};}} onClick={e=>{if(!actief||privacyOccluded)return;const begin=klikBegin.current;klikBegin.current=null;if(begin&&Math.hypot(begin.x-e.clientX,begin.y-e.clientY)>6)return;setMenu(false);const rect=e.currentTarget.getBoundingClientRect();const v=viewer.current;const position={x:(e.clientX-rect.left)/(e.currentTarget.currentCSSZoom||1),y:(e.clientY-rect.top)/(e.currentTarget.currentCSSZoom||1)};const gekozen=v?.kiesPunt(position as Parameters<Viewer['kiesPunt']>[0])??null;if(gekozen?.laag==='webcams'&&(gekozen.clusterSize??1)>1){vliegWebcamCluster(gekozen);return;}setPunt(gekozen);}}/><div className="focus-kaart-sluier" aria-hidden="true"/></>;
  const losseRouteKop=actief&&klaar&&werkrouteInBeeld.current&&label.startsWith('Route naar ');
  const credits=<div className={`focus-kaart-credits${host?' focus-kaart-credits-vast':''}`} ref={credit} data-actief={actief&&klaar} data-afgedekt={!!privacyOccluded} hidden={!klaar||verborgen||fout} inert={!actief||!klaar||verborgen||!!privacyOccluded}/>;
  return <div ref={pane} className="focus-kaart" data-laag={laag} data-actief={actief&&klaar} data-gereed={klaar} data-rust-open={rustOpen} hidden={verborgen||fout} aria-hidden={verborgen||fout||undefined}>
    {hostChecked&&(host?createPortal(<><div ref={surface} className="focus-kaart focus-kaart-achtergrond" data-laag={laag} data-actief={actief&&klaar} data-gereed={klaar} data-afgedekt={!!privacyOccluded} hidden={verborgen||fout}>{beeld}<div className="focus-kaart-rand boven"/><div className="focus-kaart-rand onder"/><div className="focus-kaart-rand links"/><div className="focus-kaart-rand rechts"/></div>{credits}</>,host):<>{beeld}{credits}</>)}
    {rustOpen&&<button type="button" className="focus-kaart-rust-open focus-ring" aria-label="Kaart bekijken"
      onPointerDown={e=>{rustTap.current=e.isPrimary&&e.button===0&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey?{id:e.pointerId,x:e.clientX,y:e.clientY,gereed:false}:null;}}
      onPointerMove={e=>{const t=rustTap.current;if(t&&t.id===e.pointerId&&Math.hypot(t.x-e.clientX,t.y-e.clientY)>6)rustTap.current=null;}}
      onPointerUp={e=>{const t=rustTap.current;if(t&&t.id===e.pointerId&&Math.hypot(t.x-e.clientX,t.y-e.clientY)<=6)t.gereed=true;else rustTap.current=null;}}
      onPointerCancel={()=>{rustTap.current=null;}} onPointerLeave={()=>{rustTap.current=null;}} onWheelCapture={()=>{rustTap.current=null;}}
      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!e.repeat&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey)openRustKaart();}}}
      onClick={e=>{const geldig=e.detail===0||rustTap.current?.gereed===true;rustTap.current=null;if(geldig)openRustKaart();}}/>}
    {klaar&&(actief?straatKopGereed:!!inboxStatus)&&<div className="focus-kaart-kop" data-actief={actief}>
      {actief&&<div className="focus-kaart-label focus-kaart-status"><MapPin size={14}/><span>{label}{losseRouteKop?'':kaartLocatieVerouderd?' · laatst bekende locatie':!gps&&label==='Wereld'?' · locatie onbekend':''}</span></div>}
      <div className="focus-kaart-bediening">
      {!actief?<>{inboxStatus}</>:<>
        <button className="glass-float focus-ring focus-kaart-knop" title="Mijn omgeving" aria-label="Mijn omgeving" disabled={native&&(!beschikbaar||verborgen||!!privacyOccluded)} onClick={mijnOmgeving}><LocateFixed size={17}/></button>
        <button className="glass-float focus-ring focus-kaart-knop" title="Route naar je werk" aria-label="Route naar je werk" disabled={webRouteBezig||!beschikbaar} onClick={()=>void vraagWerkroute()}><Route size={17}/></button>
        <button type="button" className="glass-float focus-ring focus-kaart-knop" title="Freeze · rustweergave vastleggen" aria-label="Freeze · rustweergave vastleggen" disabled={!beschikbaar||laagBezig||!!privacyOccluded} onClick={bevries}><Snowflake size={17}/></button>
        <button className="glass-float focus-ring focus-kaart-knop" title="Wereld" aria-label="Wereld" onClick={()=>module.current&&vlieg(module.current.kaartWereld())}><Globe2 size={17}/></button>
        <button className="glass-float focus-ring focus-kaart-knop" title="Kaartlagen" aria-label="Kaartlagen" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Layers3 size={17}/></button>
        <button className="glass-float focus-ring focus-kaart-knop" title={laag==='satelliet'?'Wissel naar stratenkaart':'Wissel naar satellietkaart'} aria-label={laag==='satelliet'?'Wissel naar stratenkaart':'Wissel naar satellietkaart'} disabled={laagBezig} onClick={()=>void kies(laag==='satelliet'?'kaart':'satelliet')}>{laag==='satelliet'?<MapIcon size={17}/>:<Satellite size={17}/>}</button>
        <button className="glass-float focus-ring focus-kaart-knop" title="Terug naar briefjes" aria-label="Terug naar briefjes" onClick={()=>onActief(false)}><X size={17}/></button>
      </>}
      {actief&&menu&&<div className="focus-kaart-menu glass-float" aria-label="Kaartlagen"><p>Live kaartlagen</p>{LAGEN.filter(item=>item.id==='webcams'||laagBeschikbaar(item.id)).map(item=>item.id==='vliegtuigen'?<div key={item.id} style={{display:'contents'}}><label className="focus-live-laag"><input type="checkbox" checked={live.includes('vliegtuigen')&&vliegtuigZicht.civiel} onChange={()=>kiesVliegtuigCategorie('civiel')}/><span>Vliegtuigen<small>{live.includes('vliegtuigen')?liveStatus.vliegtuigen||'Ophalen…':item.scope} · {item.bron}</small></span></label><label className="focus-live-laag"><input type="checkbox" checked={live.includes('vliegtuigen')&&vliegtuigZicht.militair} onChange={()=>kiesVliegtuigCategorie('militair')}/><span>Militaire vliegtuigen<small>Openbaar gemelde categorie · dezelfde bron</small></span></label></div>:<label key={item.id} className="focus-live-laag"><input type="checkbox" checked={live.includes(item.id)} disabled={item.id==='webcams'&&!laagBeschikbaar(item.id)} onChange={()=>wisselLive(item.id)}/><span>{item.label}<small>{item.id==='webcams'&&!laagBeschikbaar(item.id)?(brugStatus.online?'Windy op Mac nog niet gekoppeld of beschikbaar':'Focus Mac-verbinding vereist'):item.id==='webcams'&&webcamGeconfigureerd===false?liveStatus.webcams||'Koppel Windy in Instellingen':live.includes(item.id)?liveStatus[item.id]||'Ophalen…':item.scope} · {item.bron}</small></span></label>)}{native?<details><summary>Meer lagen · bron nog nodig</summary>{MEER_LAGEN.map(([naam,reden])=><p key={naam}>{naam}<small>{reden}</small></p>)}</details>:<div role="status"><small>{brugOnline?brugRouteOnline?'Live kaartlagen en werkroute via Focus voor Mac.':'Live kaartlagen via Focus voor Mac.':brugStatus.checking?'Verbinding met Focus Mac controleren…':'Live kaartlagen wachten op je beveiligde verbinding met Focus Mac.'}</small>{!brugOnline&&!brugStatus.checking&&<button type="button" className="focus-ring" onClick={()=>void brugStatus.refresh()}>Verbinding controleren</button>}</div>}</div>}
      </div>
    </div>}
    {actief&&freezeMelding&&<div className="focus-kaart-freeze-melding glass-float" role="status">{freezeMelding}</div>}
    {actief&&webLocatieMelding.tekst&&!webLocatieMelding.gesloten&&<FocusKaartMelding tekst={webLocatieMelding.tekst} onClose={sluitWebLocatieMelding}/>}
    {actief&&punt&&<div ref={popup} className="focus-kaart-punt glass-float focus-kaart-punt-context" role="group" aria-label="Kaartobjectinformatie">
      <KaartObjectAfbeelding punt={punt} account={account} beschikbaar={beschikbaar&&!verborgen&&!privacyOccluded}/>
      {punt.laag==='webcams'&&(punt.clusterSize??1)>1&&<button className="focus-kaart-object-info" aria-label="Sluit webcamgroep" onClick={()=>setPunt(null)}>{punt.clusterSize} webcams<small>Windy levert deze camera’s hier als één groep.</small></button>}
      {punt.laag==='webcams'&&(punt.clusterSize??1)===1&&<KaartWebcamAfbeelding punt={punt} account={account} native={native} beschikbaar={beschikbaar&&!verborgen&&!privacyOccluded&&webcamAan&&webcamGeconfigureerd===true} onClose={()=>setPunt(null)}/>}
      {punt.laag==='iss'&&punt.sleutel==='25544'&&<small><a className="focus-kaart-live-link" href="https://www.nasa.gov/live/" target="_blank" rel="noopener noreferrer">Bekijk live ISS · NASA</a></small>}
      {punt.laag==='vulkanen'&&/^kilauea(?: volcano)?$/i.test(punt.label.normalize('NFD').replace(/[\u0300-\u036f]/g,''))&&<small><a className="focus-kaart-live-link" href="https://www.usgs.gov/volcanoes/kilauea/webcams" target="_blank" rel="noopener noreferrer">Bekijk live webcams · USGS</a></small>}
      {punt.laag==='vulkanen'&&/^mauna loa(?: volcano)?$/i.test(punt.label)&&<small><a className="focus-kaart-live-link" href="https://www.usgs.gov/volcanoes/mauna-loa/webcams" target="_blank" rel="noopener noreferrer">Bekijk live webcams · USGS</a></small>}
      {punt.laag!=='webcams'&&<button className="focus-kaart-object-info" aria-label="Sluit kaartobjectinformatie" title={punt.callsign?"Positie geschat tussen ADS-B-metingen":undefined} onClick={()=>setPunt(null)}>{punt.laag==='ov'?<KaartOvPopupRegels bron={punt.ov} metadata={ovLookup?.sleutel===ovPopupSleutel?ovLookup.data:null}/>:<>{punt.label}{vluchtroute&&vluchtroute.callsign===punt.callsign&&<small title="Gebruikelijke callsign-route, niet bevestigd voor deze vlucht. Bron: ADSBDB">{vluchtroute.vertrek} → {vluchtroute.bestemming}</small>}{punt.registratie&&<small>Toestelregistratie: {punt.registratie}</small>}{punt.detail&&<small>{punt.detail}</small>}</>}</button>}
    </div>}
  </div>;
}
