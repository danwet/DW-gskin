"use client";
import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Phone,PhoneOff,Mic,LockKeyhole,ChevronDown} from "lucide-react";

// Mobile Focus: present the genuine conversation UI without pretending that
// the private Mac gateway has already been paired. Opening this view never
// opens the microphone, starts a paid Phonic session, or contacts Supabase.
export function MobieleSam({cards=false}:{cards?:boolean}){
  const [mobile,setMobile]=useState(false);
  const fab=useRef<HTMLButtonElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const closeTimer=useRef<number|undefined>(undefined);
  const [closing,setClosing]=useState(false);
  const [open,setOpen]=useState(false);
  const [info,setInfo]=useState(false);
  useEffect(()=>{
    const m=window.matchMedia("(max-width: 767px)");
    const update=()=>setMobile(m.matches);
    update();m.addEventListener("change",update);
    return()=>{m.removeEventListener("change",update);clearTimeout(closeTimer.current);};
  },[]);
  const show=()=>{
    const d=dialog.current;if(!d||d.open)return;
    clearTimeout(closeTimer.current);setInfo(false);setClosing(false);
    d.showModal();setOpen(true);
  };
  const dismiss=()=>{
    const d=dialog.current;if(!d?.open||closing)return;
    setClosing(true);const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
    if(reduced){d.close();return;}
    closeTimer.current=window.setTimeout(()=>{if(d.open)d.close()},285);
  };
  const finished=()=>{clearTimeout(closeTimer.current);setOpen(false);setClosing(false);fab.current?.focus({preventScroll:true});};
  useEffect(()=>{
    if(!mobile){clearTimeout(closeTimer.current);if(dialog.current?.open)dialog.current.close();setOpen(false);setClosing(false)}
  },[mobile]);
  if(!mobile)return null;
  return createPortal(<>
    <button ref={fab} type="button" className={"mobiele-sam-knop glas-als-menubalk focus-ring"+(cards?" mobiele-sam-knop-kaarten":"")}
      aria-label="Open gesprek met Sam" aria-haspopup="dialog" aria-expanded={open} title="Sam" onClick={show}>
      <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" draggable={false}/>
      <span className="mobiele-sam-knop-naam" aria-hidden="true">Sam</span>
    </button>
    <dialog ref={dialog} className={"mobiele-sam-gesprek"+(cards?" mobiele-sam-gesprek-kaarten":"")} data-closing={closing?"true":undefined}
      aria-labelledby="mobiele-sam-titel" aria-describedby="mobiele-sam-status"
      onCancel={e=>{e.preventDefault();dismiss()}} onClose={finished}>
      <div className="mobiele-sam-gesprek-inhoud">
        <header className="mobiele-sam-top">
          <div className="mobiele-sam-universum"><span className="mobiele-sam-merk">FOCUS</span><span className="mobiele-sam-top-streep"/><span>STUDIO</span></div>
          <button type="button" className="mobiele-sam-terug glas-als-menubalk focus-ring" aria-label="Terug naar dashboard" onClick={dismiss}><ChevronDown size={25} strokeWidth={1.6}/></button>
        </header>
        <div className="mobiele-sam-midden">
          <p className="mobiele-sam-eyebrow">JOUW PERSOONLIJKE ASSISTENT</p>
          <h1 id="mobiele-sam-titel">Sam<span>.</span></h1>
          <div className="mobiele-sam-signatuur">
            <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" draggable={false}/>
          </div>
          <p className="mobiele-sam-status" id="mobiele-sam-status" role="status"><span className="mobiele-sam-statuspunt"/>Mac nog niet gekoppeld</p>
          <p className="mobiele-sam-uitleg">Je kunt hier straks gewoon met Sam praten. Ze gebruikt hetzelfde Brein als op je Mac.</p>
          {info&&<div className="mobiele-sam-koppeling" role="status"><LockKeyhole size={17} strokeWidth={1.7}/><span>De beveiligde verbinding met je Mac moet nog worden ingesteld. Tot die tijd start Focus geen gesprek en worden geen microfoon of Phonic-tegoed gebruikt.</span></div>}
        </div>
        <footer className="mobiele-sam-gesprek-bediening">
          <div className="mobiele-sam-actions">
            <button type="button" className="mobiele-sam-action glas-als-menubalk focus-ring" aria-label="Microfoon (pas tijdens een gesprek)" disabled><Mic size={24} strokeWidth={1.65}/></button>
            <button type="button" className="mobiele-sam-action mobiele-sam-bellen focus-ring" aria-label="Bel Sam – verbinding nog niet gekoppeld" onClick={()=>setInfo(true)}><Phone size={29} strokeWidth={1.75}/></button>
            <button type="button" className="mobiele-sam-action glas-als-menubalk focus-ring" aria-label="Sluit gespreksscherm" onClick={dismiss}><PhoneOff size={25} strokeWidth={1.65}/></button>
          </div>
          <div className="mobiele-sam-action-labels"><span>Microfoon</span><span>Bel Sam</span><span>Sluiten</span></div>
          <div className="mobiele-sam-privacy"><LockKeyhole size={12} strokeWidth={1.7}/> Privéverbinding · Het Brein blijft op je Mac</div>
        </footer>
      </div>
    </dialog>
  </>,document.body);
}
