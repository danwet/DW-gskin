// Een leeg picture-in-picture-document heeft geen eigen HTTP-adres.
// Laat de embed daarom laden vanuit een echte pagina op de Gskin-origin.
import { kijkdrempel } from "@/lib/youtube-leren";

// De pagina leert ook tijdens het afspelen in de pop-out,
// zodat de Focus-lijst ook bijwerken wanneer je in de pop-out kijkt.
export function GET(req: Request) {
  const url = new URL(req.url);
  const params = url.searchParams;
  const id = params.get("id") ?? "";
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return new Response(null, { status: 400 });
  const start = params.get("start") ?? "0";
  const tijd = /^[0-9]{1,8}$/.test(start) ? start : "0";
  const titel = params.get("titel") ?? "";
  const kanaal = params.get("kanaal") ?? "";
  const desktop = params.get("desktop") === "1";
  const ingebed = params.get("modus") === "kaart";
  const gedimd = ingebed && params.get("gedimd") === "1";
  const klassen = [desktop ? "desktop" : "", ingebed ? "ingebed" : "", gedimd ? "gedimd" : ""].filter(Boolean).join(" ");
  function geldigeOorsprong(waarde: string | null): string | null {
    if (!waarde) return null;
    try {
      const u = new URL(waarde);
      if (u.origin !== waarde.replace(/\/$/, "")) return null;
      if (u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"))) return u.origin;
    } catch {}
    return null;
  }
  // In de Mac-popout proxyt de lokale server naar de backend; gebruik daar de
  // echte pagina-origin (localhost) voor de YouTube JS API, niet de backend-URL.
  const origin = geldigeOorsprong(params.get("origin")) ?? url.origin;
  const startSeconden = Number(tijd);
  // Veilig in de <script> zetten: JSON-escape + `<` → \u003c tegen </script>.
  const json = (waarde: string) => JSON.stringify(waarde).replace(/</g, "\\u003c");
  const embed =
    "https://www.youtube-nocookie.com/embed/" + id +
    "?playsinline=1&enablejsapi=1&controls=0&modestbranding=1&rel=0&showinfo=0&iv_load_policy=3&disablekb=1&fs=0" +
    (startSeconden > 0 ? "&start=" + tijd : "&autoplay=1") +
    "&origin=" + encodeURIComponent(origin);

  const html =
`<!doctype html><html lang="nl"${klassen ? ` class="${klassen}"` : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YouTube · Gskin</title>
<style>
*{box-sizing:border-box}
html,body{width:100%;height:100%;margin:0;overflow:hidden;background:#000}
html.desktop,html.desktop body{background:transparent}
html.ingebed,html.ingebed body{background:transparent}
html.ingebed #kader{border-radius:8px;box-shadow:none}
html.ingebed .bediening,html.ingebed .sluit{display:none!important}
html.ingebed.vast .bediening{display:flex!important}
html.ingebed.vast iframe{pointer-events:auto}
body{position:relative;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;-webkit-user-select:none;user-select:none}
#kader{position:absolute;inset:0;overflow:hidden;background:#000;transition:filter .28s ease,opacity .28s ease}
html.gedimd #kader{filter:blur(5px);opacity:.72}
html.desktop #kader{border-radius:13px;box-shadow:0 0 0 1px rgba(255,255,255,.08)}
iframe{position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none}
.sluit{position:absolute;top:8px;right:8px;z-index:6;width:26px;height:26px;padding:0;border:0;border-radius:50%;
  background:rgba(24,24,28,.55);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:#fff;
  display:grid;place-items:center;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .18s,background .15s}
.sluit:hover{background:rgba(40,40,46,.8)}
body:not(.is-speelt) .sluit,body.bediening-zichtbaar .sluit,.sluit:focus-visible{opacity:1;pointer-events:auto}
.bediening{position:absolute;left:0;right:0;bottom:0;z-index:5;display:flex;align-items:center;gap:8px;
  padding:38px 10px 10px;background:linear-gradient(to bottom,transparent,rgba(0,0,0,.76));
  opacity:0;transition:opacity .18s;pointer-events:none}
body:not(.is-speelt) .bediening,body.bediening-zichtbaar .bediening{opacity:1;pointer-events:auto}
.bediening button{flex:none;width:30px;height:30px;padding:0;border:0;border-radius:50%;background:transparent;color:#fff;
  display:grid;place-items:center;cursor:pointer;transition:background .15s}
.bediening button:hover{background:rgba(255,255,255,.16)}
.bediening #cc{font-size:10px;font-weight:800;letter-spacing:.02em;line-height:1}
.bediening #cc[data-aan="true"]{background:rgba(255,255,255,.92);color:#111}
.bediening #cc[data-aan="true"]:hover{background:#fff}
.bediening input[type=range]{accent-color:#fff;cursor:pointer;margin:0}
.bediening .seek{flex:1;min-width:40px}
.tijd{flex:none;font-size:11px;line-height:1;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.9);white-space:nowrap}
</style></head>
<body${klassen ? ` class="${klassen}"` : ""} data-tauri-drag-region="deep">
<div id="kader">
  <iframe id="yt" title="YouTube-video" referrerpolicy="strict-origin-when-cross-origin"
    allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
    src="${embed}"></iframe>
  <button id="sluit" class="sluit" type="button" aria-label="Sluiten" title="Sluiten">
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
  </button>
  <div id="bediening" class="bediening">
    <button id="speel" type="button" aria-label="Pauzeren" title="Pauzeren">
      <svg id="speel-icoon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4h4v16H7zM13 4h4v16h-4z"/></svg>
    </button>
    <input id="seek" class="seek" type="range" min="0" max="1000" step="1" value="0" aria-label="Voortgang">
    <span id="tijd" class="tijd">0:00 / 0:00</span>
    <button id="cc" type="button" aria-label="Ondertiteling aanzetten" title="Ondertiteling aanzetten" aria-pressed="false" data-aan="false">CC</button>
    <button id="geluid" type="button" aria-label="Dempen" title="Dempen">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path id="geluid-golven" d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/></svg>
    </button>
  </div>
</div>
<script>(function(){
  var ID=${json(id)},TITEL=${json(titel)},KANAAL=${json(kanaal)},DESKTOP=${desktop ? "true" : "false"},START=${startSeconden},INGEBED=${ingebed ? "true" : "false"};
  var OORSPRONG="https://www.youtube-nocookie.com";
  var frame=document.getElementById("yt");
  var speelKnop=document.getElementById("speel"), speelIcoon=document.getElementById("speel-icoon");
  var seek=document.getElementById("seek"), tijdEl=document.getElementById("tijd");
  var geluidKnop=document.getElementById("geluid"), sluitKnop=document.getElementById("sluit");
  var ccKnop=document.getElementById("cc");
  var gestart=false,volledig=false,gespeeld=0,speeltSinds=null,tijd=0;
  var gemeld={gespeeld:-1,percentage:-1};
  var duur=0,positie=0,speelt=false,gedempt=false,vol=100,schuift=false,ccAan=false;
  var bedieningTimer=null,startGesprongen=false,wilSpelen=true,gemeldeStaat=null;
  var ingebed=INGEBED;
  var aantalPogingen=0,aantalBerichten=0,laatsteBericht=0,laatsteFout="",soorten={},vastTeller=0;
  function diag(tekst){
    if(!DESKTOP) return;
    try{
      fetch("/native/youtube-diagnose",{method:"POST",headers:{"Content-Type":"application/json"},
        credentials:"same-origin",keepalive:true,
        body:JSON.stringify({id:ID,tekst:String(tekst).slice(0,290)})}).catch(function(){});
    }catch(e){}
  }
  function nu(){return gespeeld+(speeltSinds!=null?Date.now()-speeltSinds:0);}
  // Ingebed vastgelopen: toon de bediening en laat het venster klikken
  // toestaan, zodat één klik (zoals in de popout) de video start.
  function zetVast(aan){
    if(!ingebed) return;
    document.documentElement.classList.toggle("vast",aan);
    try{ fetch("/native/youtube-speler/muis",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({aan:aan})}).catch(function(){}); }catch(e){}
  }
  function stopSegment(){if(speeltSinds!=null){gespeeld+=Date.now()-speeltSinds;speeltSinds=null;}}
  function stuur(func,args){
    if(!frame||!frame.contentWindow) return;
    try{frame.contentWindow.postMessage(JSON.stringify({event:"command",func:func,args:args}),OORSPRONG);}catch(e){}
  }
  function zetStartPoging(){
    if(!wilSpelen || speelt || speeltSinds!=null) return;
    if(START>0 && !startGesprongen) return;
    aantalPogingen++;
    stuur("playVideo",[]);
  }
  function meld(isVolledig,force){
    if(nu()<${kijkdrempel}) return;
    if(volledig && !isVolledig) return;
    if(isVolledig && volledig) return;
    var gespeeldSeconden=Math.round(nu()/1000);
    var duurSeconden=duur>0?Math.round(duur):null;
    var percentage=duurSeconden?Math.min(1,gespeeldSeconden/duurSeconden):null;
    if(!isVolledig && gestart){
      var nieuweTijd=gespeeldSeconden-gemeld.gespeeld>=(force?1:20);
      var nieuwDeel=percentage!=null && (gemeld.percentage<0 || percentage-gemeld.percentage>=0.08);
      if(!nieuweTijd && !nieuwDeel) return;
    }
    if(isVolledig) volledig=true;
    gestart=true;
    gemeld={gespeeld:gespeeldSeconden,percentage:percentage!=null?percentage:-1};
    var bericht={type:"gskin-youtube-kijkmoment",id:ID,volledig:isVolledig,gespeeld:gespeeldSeconden};
    var data={videoId:ID,titel:TITEL,kanaal:KANAAL,volledig:isVolledig,gespeeld:gespeeldSeconden};
    if(duurSeconden){ bericht.duur=duurSeconden; data.duur=duurSeconden; }
    if(percentage!=null){ bericht.percentage=percentage; data.percentage=percentage; }
    if(parent!==window) parent.postMessage(bericht,location.origin);
    try{
      fetch("/api/youtube/kijkgedrag",{method:"POST",headers:{"Content-Type":"application/json"},
        credentials:"same-origin",keepalive:true,
        body:JSON.stringify(data)}).catch(function(){});
    }catch(e){}
  }
  function klok(seconden){
    if(!Number.isFinite(seconden)||seconden<0) seconden=0;
    var s=Math.floor(seconden);
    return Math.floor(s/60)+":"+("0"+(s%60)).slice(-2);
  }
  function teken(){
    document.body.classList.toggle("is-speelt",speelt);
    speelIcoon.innerHTML=speelt
      ? '<path d="M7 4h4v16H7zM13 4h4v16h-4z"/>'
      : '<path d="M8 5.5v13l11-6.5z"/>';
    speelKnop.setAttribute("aria-label",speelt?"Pauzeren":"Afspelen");
    speelKnop.title=speelt?"Pauzeren":"Afspelen";
    if(!schuift && duur>0) seek.value=String(Math.round(Math.min(1,positie/duur)*1000));
    else if(!schuift) seek.value="0";
    tijdEl.textContent=klok(positie)+" / "+klok(duur);
    geluidKnop.setAttribute("aria-label",gedempt?"Geluid aan":"Dempen");
    geluidKnop.title=gedempt?"Geluid aan":"Dempen";
    var golven=document.getElementById("geluid-golven");
    if(golven) golven.style.display=gedempt?"none":"";
    ccKnop.setAttribute("data-aan",ccAan?"true":"false");
    ccKnop.setAttribute("aria-pressed",ccAan?"true":"false");
    ccKnop.setAttribute("aria-label",ccAan?"Ondertiteling uitzetten":"Ondertiteling aanzetten");
    ccKnop.title=ccAan?"Ondertiteling uitzetten":"Ondertiteling aanzetten";
  }
  function toonBediening(){
    if(ingebed) return;
    document.body.classList.add("bediening-zichtbaar");
    if(bedieningTimer){clearTimeout(bedieningTimer);bedieningTimer=null;}
    if(speelt){
      bedieningTimer=setTimeout(function(){
        bedieningTimer=null;
        if(speelt) document.body.classList.remove("bediening-zichtbaar");
      },2800);
    }
  }
  function meldVoortgangServer(){
    if(!DESKTOP || tijd<1) return;
    try{
      fetch("/native/youtube-voortgang",{method:"POST",headers:{"Content-Type":"application/json"},
        credentials:"same-origin",keepalive:true,
        body:JSON.stringify({id:ID,seconden:tijd,titel:TITEL,kanaal:KANAAL,duur:duur>0?Math.round(duur):undefined})}).catch(function(){});
    }catch(e){}
  }
  function meldSpelerstatus(staat){
    if(!DESKTOP) return;
    try{
      fetch("/native/youtube-spelerstatus",{method:"POST",headers:{"Content-Type":"application/json"},
        credentials:"same-origin",keepalive:true,
        body:JSON.stringify({id:ID,staat:staat})}).catch(function(){});
    }catch(e){}
  }
  window.__gskinPopoutBediening=function(opdracht,waarde){
    toonBediening();
    if(opdracht==="pauseVideo"){ wilSpelen=false; stuur("pauseVideo",[]); }
    else if(opdracht==="playVideo"){ wilSpelen=true; stuur("playVideo",[]); if(!speelt) startVerbinden(); }
    else if(opdracht==="stopVideo"){ wilSpelen=false; stuur("stopVideo",[]); }
    else if(opdracht==="mute"){ gedempt=true; stuur("mute",[]); }
    else if(opdracht==="unMute"){ gedempt=false; stuur("unMute",[]); }
    else if(opdracht==="setVolume"){
      if(typeof waarde==="number" && Number.isFinite(waarde)){
        vol=waarde; stuur("setVolume",[waarde]);
        if(waarde>0 && gedempt){ gedempt=false; stuur("unMute",[]); }
      }
    }
    else if(opdracht==="seekTo"){
      if(typeof waarde==="number" && Number.isFinite(waarde)){
        positie=waarde; stuur("seekTo",[waarde,true]);
      }
    }
    else if(opdracht==="fullscreen"){
      try{
        if(document.fullscreenElement){ if(document.exitFullscreen) document.exitFullscreen(); }
        else{
          var kader=document.getElementById("kader")||document.documentElement;
          var fn=kader.requestFullscreen||kader.webkitRequestFullscreen||document.documentElement.requestFullscreen||document.documentElement.webkitRequestFullscreen;
          if(fn) fn.call(kader);
        }
      }catch(e){}
    }
    else if(opdracht==="focus"){ try{ window.focus(); }catch(e){} }
    teken();
  };
  window.addEventListener("message",function(e){
    if(e.origin!==location.origin || !e.data || e.data.type!=="gskin-youtube-bediening" || e.data.id!==ID) return;
    if(e.data.sleutel && e.data.sleutel!==location.hash.slice(1)) return;
    window.__gskinPopoutBediening(e.data.opdracht,e.data.waarde);
  });
  function pasCCToe(){
    stuur(ccAan?"loadModule":"unloadModule",["captions"]);
  }
  function zetCC(aan){
    ccAan=aan;
    stuur(aan?"loadModule":"unloadModule",["captions"]);
    teken();
  }
  function verbergBijVerlaten(){
    if(!speelt) return;
    if(bedieningTimer){clearTimeout(bedieningTimer);bedieningTimer=null;}
    document.body.classList.remove("bediening-zichtbaar");
  }
  function wissel(){
    toonBediening();
    if(speelt || speeltSinds!=null){ wilSpelen=false; stuur("pauseVideo",[]); }
    else { wilSpelen=true; stuur("playVideo",[]); startVerbinden(); }
  }
  function sluit(){
    if(DESKTOP){
      if(ingebed) return;
      fetch("/native/youtube-popout/terug",{method:"POST",keepalive:true}).catch(function(){});
    }else{
      meld(false,true);
      meldVoortgangServer();
      window.close();
    }
  }
  speelKnop.addEventListener("click",function(e){e.stopPropagation();wissel();});
  document.getElementById("kader").addEventListener("click",function(e){
    if(ingebed && !speelt && document.documentElement.classList.contains("vast") &&
       e.target && e.target.closest && !e.target.closest(".bediening,.sluit")) wissel();
  });
  ccKnop.addEventListener("click",function(e){e.stopPropagation();toonBediening();zetCC(!ccAan);});
  sluitKnop.addEventListener("click",function(e){e.stopPropagation();sluit();});
  document.documentElement.addEventListener("mouseleave",verbergBijVerlaten);
  window.addEventListener("mouseout",function(e){ if(!e.relatedTarget) verbergBijVerlaten(); });
  document.addEventListener("pointermove",toonBediening,{passive:true});
  document.addEventListener("pointerover",toonBediening,{passive:true});
  document.addEventListener("mousemove",toonBediening,{passive:true});
  document.addEventListener("pointerdown",toonBediening,{passive:true});
  document.documentElement.addEventListener("mouseenter",toonBediening,{passive:true});
  window.addEventListener("pagehide",function(){ meld(false,true); meldVoortgangServer(); });
  seek.addEventListener("pointerdown",function(){schuift=true;});
  seek.addEventListener("input",function(){
    if(duur>0) positie=(Number(seek.value)/1000)*duur;
    teken();
  });
  seek.addEventListener("change",function(){
    if(duur>0){
      positie=(Number(seek.value)/1000)*duur;
      stuur("seekTo",[positie,true]);
    }
    schuift=false;
    teken();
  });
  seek.addEventListener("pointerup",function(){schuift=false;teken();});
  seek.addEventListener("pointercancel",function(){schuift=false;teken();});
  geluidKnop.addEventListener("click",function(e){
    e.stopPropagation();
    if(gedempt) stuur("unMute",[]); else stuur("mute",[]);
  });
  document.addEventListener("keydown",function(e){
    toonBediening();
    if(e.key==="Escape" && !ingebed) sluit();
    else if(e.key===" " || e.key==="k"){e.preventDefault();wissel();}
    else if(e.key==="m"){if(gedempt) stuur("unMute",[]); else stuur("mute",[]);}
  });
  if(!DESKTOP){
    document.addEventListener("click",function(e){
      if(e.target===document.body || e.target===document.documentElement) wissel();
    });
  }
  window.addEventListener("message",function(e){
    if(e.origin!==OORSPRONG || e.source!==frame.contentWindow) return;
    var bericht; try{bericht=JSON.parse(e.data);}catch(err){return;}
    aantalBerichten++; laatsteBericht=Date.now();
    if(bericht.event) soorten[bericht.event]=(soorten[bericht.event]||0)+1;
    if(bericht.event==="onError"){
      laatsteFout=JSON.stringify(bericht.info).slice(0,60);
      diag("fout pog="+aantalPogingen+" info="+laatsteFout);
    }
    if(!apiGezien){
      apiGezien=true;
      try{
        var actief="onbekend";
        try{ actief=(navigator.userActivation&&navigator.userActivation.hasBeenActive)?"heeft-activatie":"geen-activatie"; }catch(e){}
        diag("eerste-api start="+START+" wilSpelen="+(wilSpelen?"1":"0")+" zichtbaar="+document.visibilityState+" focus="+(document.hasFocus()?"1":"0")+" "+actief);
      }catch(e){}
      // De eerste handdruk kan binnenkomen voordat onReady is afgeleverd; houd
      // een extra startpoging achter de hand voor een koud geladen speler.
      if(START>0 && !speelt && speeltSinds==null) setTimeout(startVanafFragment,80);
    }
    if(bericht.event==="onApiChange"){ pasCCToe(); return; }
    var info=bericht.info;
    if(info==null) return;
    if(Number.isFinite(info.duration) && info.duration>0) duur=info.duration;
    if(Number.isFinite(info.volume)) vol=info.volume;
    if(typeof info.muted==="boolean") gedempt=info.muted;
    if(Number.isFinite(info.currentTime) && Math.floor(info.currentTime)!==tijd){
      positie=info.currentTime;
      tijd=Math.floor(info.currentTime);
      try{
        var voortgang=JSON.parse(localStorage.getItem("gskin2-yt-voortgang")||"{}");
        if(tijd>=1){ voortgang[ID]=tijd; localStorage.setItem("gskin2-yt-voortgang",JSON.stringify(voortgang)); }
      }catch(e){}
      meldVoortgangServer();
      if(parent!==window) parent.postMessage({type:"gskin-youtube-voortgang",id:ID,seconden:tijd},location.origin);
    } else if(Number.isFinite(info.currentTime)) {
      positie=info.currentTime;
    }
    if(bericht.event==="onReady"){ pasCCToe(); if(START>0) startVanafFragment(); else if(wilSpelen && !speelt) zetStartPoging(); }
    var s=bericht.event==="onStateChange"?info:info.playerState;
    if(typeof s==="number"){
      if(s!==gemeldeStaat){ gemeldeStaat=s; meldSpelerstatus(s); }
      if(parent!==window) parent.postMessage({type:"gskin-youtube-speler",id:ID,staat:s},location.origin);
      if(s===1){
        var nieuw = !speelt;
        speelt=true; wilSpelen=false; if(speeltSinds==null) speeltSinds=Date.now();
        stopVerbinden();
        if(ingebed) zetVast(false);
        if(nieuw){ pasCCToe(); toonBediening(); }
      }
      else if(s===2||s===0){
        // Pauze nadat er nooit is gespeeld: de startpoging is verloren gegaan,
        // niet de gebruiker die pauzeerde. Blijf proberen.
        if(!(s===2 && speeltSinds==null)) wilSpelen=false;
        speelt=false; meld(s===0,true); stopSegment(); toonBediening();
      }
    }
    teken();
  });
  var verbindTimer=null,apiGezien=false;
  function stopVerbinden(){
    if(verbindTimer!==null){ clearInterval(verbindTimer); verbindTimer=null; }
  }
  function startVanafFragment(){
    if(START<=0 || speelt || speeltSinds!=null) return;
    startGesprongen=true;
    wilSpelen=true;
    stuur("seekTo",[START,true]);
    stuur("playVideo",[]);
  }
  function activeer(){
    if(!frame||!frame.contentWindow) return;
    frame.contentWindow.postMessage(JSON.stringify({event:"listening",id:1}),OORSPRONG);
    stuur("addEventListener",["onStateChange"]);
    stuur("addEventListener",["onReady"]);
    stuur("addEventListener",["onApiChange"]);
    stuur("addEventListener",["onError"]);
    pasCCToe();
    // Bij hervatten (START>0) laden we zonder autoplay en starten we pas na
    // onReady; anders blijft YouTube op de pauzestand met play-knop hangen.
    if(wilSpelen) zetStartPoging();
  }
  function startVerbinden(){
    stopVerbinden();
    apiGezien=false;
    var begonnen=Date.now();
    function probeer(){
      // Blijf verbinden en afspelen tot de video echt speelt: de eerste
      // playVideo-commando's kunnen verloren gaan terwijl de speler nog laadt.
      if(speelt || speeltSinds!=null || !wilSpelen || Date.now()-begonnen>45000){
        stopVerbinden();
        return;
      }
      activeer();
    }
    probeer();
    verbindTimer=setInterval(probeer,600);
  }
  frame.addEventListener("load",function(){ startVerbinden(); });
  startVerbinden();
  if(START>0) setTimeout(function(){ if(apiGezien && !speelt && speeltSinds==null) startVanafFragment(); },2200);
  setInterval(function(){ if(speeltSinds!=null){ meld(false); meldVoortgangServer(); } },3000);
  // Diagnose: zolang de video na een play-opdracht niet speelt, periodiek de
  // toestand loggen (pogingen, berichten, stilte, focus, zichtbaarheid).
  setInterval(function(){
    if(!apiGezien || !wilSpelen || speelt || speeltSinds!=null || gemeldeStaat===3){
      if(vastTeller>0 && ingebed && document.documentElement.classList.contains("vast")) zetVast(false);
      vastTeller=0; return;
    }
    vastTeller++;
    if(vastTeller===2 && ingebed) zetVast(true);
    if(vastTeller===3){
      try{
        var proef=document.createElement("audio");
        proef.src="data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA==";
        proef.volume=0.001;
        var belofte=proef.play();
        if(belofte&&belofte.then){ belofte.then(function(){diag("audio-ok");}).catch(function(err){diag("audio-fout "+(err&&err.name));}); }
      }catch(e){ diag("audio-exc "+e); }
    }
    if(vastTeller<3 || vastTeller%3!==0 || vastTeller>18) return;
    diag("vast t="+vastTeller+" pog="+aantalPogingen+" br="+aantalBerichten+" stil="+Math.round((Date.now()-laatsteBericht)/1000)+" staat="+gemeldeStaat+" focus="+(document.hasFocus()?"1":"0")+" vis="+document.visibilityState+" fout="+(laatsteFout||"-")+" soort="+Object.keys(soorten).map(function(k){return k+":"+soorten[k]}).join(","));
  },1000);
  function zetKnipp(offsetX,offsetY,volleBreedte,volleHoogte){
    var kader=document.getElementById("kader");
    if(!kader) return;
    if(volleBreedte>0 && volleHoogte>0){
      kader.style.left=(-offsetX)+"px";
      kader.style.top=(-offsetY)+"px";
      kader.style.right="auto";
      kader.style.bottom="auto";
      kader.style.width=volleBreedte+"px";
      kader.style.height=volleHoogte+"px";
    }else{
      kader.style.left="0";
      kader.style.top="0";
      kader.style.right="0";
      kader.style.bottom="0";
      kader.style.width="auto";
      kader.style.height="auto";
    }
  }
  window.__gskinSpelerKnipp=function(offsetX,offsetY,volleBreedte,volleHoogte){
    zetKnipp(Number(offsetX)||0,Number(offsetY)||0,Number(volleBreedte)||0,Number(volleHoogte)||0);
  };
  window.__gskinSpelerGedimd=function(gedimd){
    document.documentElement.classList.toggle("gedimd",!!gedimd);
    document.body.classList.toggle("gedimd",!!gedimd);
  };
  window.__gskinSpelerModus=function(modus){
    ingebed=modus==="kaart";
    document.documentElement.classList.toggle("ingebed",ingebed);
    document.body.classList.toggle("ingebed",ingebed);
    if(!ingebed) window.__gskinSpelerGedimd(false);
    if(ingebed){
      if(bedieningTimer){clearTimeout(bedieningTimer);bedieningTimer=null;}
      document.body.classList.remove("bediening-zichtbaar");
      document.body.removeAttribute("data-tauri-drag-region");
    }else{
      zetKnipp(0,0,0,0);
      document.body.setAttribute("data-tauri-drag-region","deep");
      toonBediening();
    }
  };
  if(ingebed){
    document.body.classList.remove("bediening-zichtbaar");
    document.body.removeAttribute("data-tauri-drag-region");
  }
  toonBediening();
  teken();
})();</script>
</body></html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-src https://www.youtube-nocookie.com; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'",
    },
  });
}
