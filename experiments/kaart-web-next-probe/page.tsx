"use client";
import {useEffect,useState} from "react";
import {FocusKaart} from "@/components/FocusKaart";
export default function Probe(){
 const [active,setActive]=useState(false),[ready,setReady]=useState(false),[mount,setMount]=useState(false);
 const account="offline-proef@example.invalid";
 useEffect(()=>{localStorage.setItem("focus:kaart-voorkeuren:v1:"+account,JSON.stringify({basis:"kaart",lagen:[]}));setMount(true);},[]);
 return <div id="app-inhoud" className="gskin2-dashboard atelier" style={{position:"fixed",inset:0,overflow:"hidden"}}>
  <header style={{position:"absolute",left:49,top:50,zIndex:2,fontSize:42}}>Focus studio.</header>
  <main style={{position:"absolute",inset:0}}>
  <div className="gskin2-vooruitzicht" style={{position:"absolute",left:49,top:176,right:340,bottom:132}}>
   {mount&&<FocusKaart account={account} actief={active} verborgen={false} onActief={setActive} onGereed={setReady}/>}
   <div className="komend-as" style={{position:"absolute",left:0,right:0,bottom:0,borderBottom:"1px solid var(--ink)"}}/>
  </div>
  </main>
  <aside style={{position:"absolute",top:175,right:49,width:270,zIndex:4}}>Op de agenda.<p>Voorbeeldtaak</p></aside>
  <p id="proef-state" style={{position:"absolute",bottom:40,left:49,zIndex:2}} data-ready={ready} data-active={active}>Offline browserproef · fictieve gegevens</p>
 </div>;
}
