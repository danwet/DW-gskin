"use client";
import {useEffect,useRef,useState} from 'react';
import {haalKaartObjectMedia,kaartMediaSleutel,type KaartObjectMedia} from '@/lib/gev/kaart-object-media';
import type {KaartSelectie} from '@/lib/gev/focus-viewer';

export default function KaartObjectAfbeelding({punt,account,beschikbaar}:{punt:KaartSelectie;account:string;beschikbaar:boolean}){
 const sleutel=kaartMediaSleutel(punt),[beeld,setBeeld]=useState<{account:string;sleutel:string;media:KaartObjectMedia}|null>(null);
 const cache=useRef(new Map<string,{media:KaartObjectMedia|null;tot:number}>());
 const eigenaar=useRef(account);
 useEffect(()=>{
  if(eigenaar.current!==account){eigenaar.current=account;cache.current.clear();}
  setBeeld(null);if(!account||!beschikbaar||!sleutel)return;
  const cached=cache.current.get(sleutel);if(cached&&cached.tot>Date.now()){if(cached.media)setBeeld({account,sleutel,media:cached.media});return;}
  const controller=new AbortController();let timeout:ReturnType<typeof setTimeout>|undefined;
  const timer=setTimeout(()=>{
   timeout=setTimeout(()=>controller.abort(),8000);
   void haalKaartObjectMedia(sleutel,controller.signal).then(media=>{
    if(controller.signal.aborted)return;
    const c=cache.current;if(c.size>=48)c.delete(c.keys().next().value!);
    c.set(sleutel,{media,tot:Date.now()+(media?6*60*60_000:15*60_000)});
    if(media)setBeeld({account,sleutel,media});
   }).catch(()=>{}).finally(()=>{if(timeout)clearTimeout(timeout);});
  },250);
  return()=>{clearTimeout(timer);if(timeout)clearTimeout(timeout);controller.abort();};
 },[account,beschikbaar,sleutel]);
 if(!beschikbaar||!beeld||beeld.account!==account||beeld.sleutel!==sleutel)return null;
 const media=beeld.media;
 return <figure className="focus-kaart-object-media">
  <a href={media.bron} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="Open originele foto en bron">
   {/* Actual provider thumbnail only; never Next image proxy or a generic replacement. */}
   {/* eslint-disable-next-line @next/next/no-img-element */}
   <img src={media.foto} alt={media.label} referrerPolicy="no-referrer" draggable={false} onError={()=>setBeeld(null)}/>
  </a>
  <figcaption>{media.label}<br/><a href={media.bron} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{media.maker}</a> · <a href={media.licentieUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{media.licentie}</a></figcaption>
 </figure>;
}
