"use client";
import {useEffect,useState} from 'react';
import {workBridgeRequest} from '@/lib/work-web-bridge-client';
import {parseWebcamPreview,type WebcamPreview} from '@/lib/gev/kaart-webcam-preview';
import type {KaartSelectie} from '@/lib/gev/focus-viewer';

export default function KaartWebcamAfbeelding({punt,account,native,beschikbaar}:{punt:KaartSelectie;account:string;native:boolean;beschikbaar:boolean}){
 const id=punt.laag==='webcams'&&punt.clusterSize===1?punt.sleutel:null,[beeld,setBeeld]=useState<{account:string;data:WebcamPreview}|null>(null);
 useEffect(()=>{
  setBeeld(null);if(!account||!beschikbaar||!id||!/^\d{1,20}$/.test(id))return;
  const c=new AbortController();let expiry:ReturnType<typeof setTimeout>|undefined,timeout:ReturnType<typeof setTimeout>|undefined;
  const timer=setTimeout(()=>{
   timeout=setTimeout(()=>c.abort(),12_000);
   const request=native?fetch('/native/windy/detail',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:c.signal,body:JSON.stringify({account,id})}).then(r=>r.ok?r.json():null):workBridgeRequest({capability:'webcam-detail',id},c.signal,{quiet:true});
   void request.then(raw=>{if(c.signal.aborted)return;const data=parseWebcamPreview(raw,id);if(!data)return;setBeeld({account,data});expiry=setTimeout(()=>setBeeld(null),Math.max(0,data.expiresAt-Date.now()));}).catch(()=>{}).finally(()=>{if(timeout)clearTimeout(timeout);});
  },250);
  return()=>{clearTimeout(timer);if(expiry)clearTimeout(expiry);if(timeout)clearTimeout(timeout);c.abort();};
 },[account,id,native,beschikbaar]);
 if(!beschikbaar||!beeld||beeld.account!==account||beeld.data.id!==id||beeld.data.expiresAt<=Date.now())return null;
 const d=beeld.data;
 return <figure className="focus-kaart-object-media">
  <a href={d.detailUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="Open deze webcam op Windy">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={d.previewUrl} alt={d.label} style={{width:Math.min(d.width,252),maxWidth:'100%',height:'auto'}} referrerPolicy="no-referrer" draggable={false} onError={()=>setBeeld(null)}/>
  </a>
  <figcaption>Webcambeeld{d.lastUpdatedOn&&<> · bijgewerkt {new Date(d.lastUpdatedOn).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</>}<br/>
    <a href={d.detailUrl} target="_blank" rel="noopener noreferrer">Bekijk webcam</a> · via <a href="https://www.windy.com/" target="_blank" rel="noopener noreferrer">Windy.com</a> · <a href="https://www.windy.com/webcams/add" target="_blank" rel="noopener noreferrer">Webcam toevoegen</a>
  </figcaption>
 </figure>;
}
