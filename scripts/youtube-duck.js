/* Native Focus YouTube-player: relative ducking, mute en basisvolume blijven intact. */
(function(){
  function maakYoutubeDemping({stuur,nu=()=>performance.now(),plan=fn=>setTimeout(fn,32),annuleer=clearTimeout}) {
    const DEMPNIVEAU=.30, NEER_MS=650, OP_MS=1000, NA_MS=180;
    let basis=null,factor=1,doel=1,vanaf=1,begonnen=0,duur=0,timer=null,laatste=null,negeerTot=0,klaar=null;
    const klem=v=>Math.max(0,Math.min(100,v));
    const huidig=()=>basis===null?null:Math.round(basis*factor);
    function pasToe(){
      const volume=huidig();
      if(volume===null||volume===laatste)return;
      laatste=volume;
      stuur(volume); // alleen setVolume; nooit mute/unMute
    }
    function stap(t){
      const p=duur?Math.max(0,Math.min(1,(t-begonnen)/duur)):1;
      const ease=p*p*(3-2*p);
      factor=vanaf+(doel-vanaf)*ease;
      return p;
    }
    function teken(){
      timer=null;
      const p=stap(nu());pasToe();
      if(p<1)timer=plan(teken);
      else {
        if(doel===1)negeerTot=nu()+1000; // vertraagde volume-echo's zijn geen gebruikersinstelling
        const callback=klaar;klaar=null;callback?.();
      }
    }
    function spreek(aan,gereed){
      const nieuw=aan?DEMPNIVEAU:1;
      if(nieuw===doel){
        if(gereed){if(timer===null)gereed();else klaar=gereed;}
        return;
      }
      klaar=gereed??null;
      if(timer!==null){annuleer(timer);timer=null;}
      vanaf=factor;doel=nieuw;begonnen=nu()+(aan?0:NA_MS);duur=aan?NEER_MS:OP_MS;
      teken();
    }
    function leesVolume(volume){
      if(!Number.isFinite(volume)||volume<0||volume>100)return;
      if(basis===null){basis=volume;laatste=Math.round(volume);pasToe();return;}
      if(doel===1&&factor===1&&timer===null&&nu()>=negeerTot){
        basis=volume;laatste=Math.round(volume);
      }
    }
    function gebruikersVolume(volume){
      if(!Number.isFinite(volume))return null;
      basis=klem(volume);laatste=huidig();negeerTot=nu()+1000;
      // De bestaande gebruikersknop doet de concrete aanroep. Het basisvolume
      // blijft onafhankelijk van het tijdelijke aangepaste volume.
      return laatste;
    }
    return {spreek,leesVolume,gebruikersVolume,stand:()=>({basis,factor,doel,volume:huidig()})};
  }

  if(typeof module!=="undefined"&&module.exports){module.exports={maakYoutubeDemping};return;}
  if(location.protocol!=="http:"||!["localhost","127.0.0.1"].includes(location.hostname)||location.pathname!=="/api/youtube/player")return;
  if(window.__gskinSamDemping)return;
  const oorsprong="https://www.youtube.com";
  const raam=()=>document.getElementById("yt")?.contentWindow;
  const demping=maakYoutubeDemping({stuur:volume=>{
    try{raam()?.postMessage(JSON.stringify({event:"command",func:"setVolume",args:[volume]}),oorsprong);}catch{}
  }});
  let revisie=0;
  window.__gskinSamDemping=(aan,id)=>{
    revisie++;
    const bevestig=aan===true&&typeof id==="string"?()=>{
      void fetch("/native/sam/demping-gereed",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})}).catch(()=>{});
    }:undefined;
    demping.spreek(aan===true,bevestig);
  };
  window.addEventListener("message",e=>{
    if(e.origin!==oorsprong||e.source!==raam())return;
    try{
      const bericht=typeof e.data==="string"?JSON.parse(e.data):e.data;
      if(Number.isFinite(bericht?.info?.volume))demping.leesVolume(bericht.info.volume);
    }catch{}
  });
  const start=()=>{
    const origineel=window.__gskinPopoutBediening;
    if(typeof origineel==="function"){
      window.__gskinPopoutBediening=function(opdracht,waarde){
        if(opdracht==="setVolume"&&Number.isFinite(waarde)){
          const effectief=demping.gebruikersVolume(waarde);
          return origineel.call(this,opdracht,effectief);
        }
        return origineel.apply(this,arguments);
      };
    }
    let bezig=false;
    const controleer=async()=>{
      if(bezig)return;bezig=true;const versie=revisie;
      try{
        const r=await fetch("/native/sam/spreekt",{credentials:"same-origin",cache:"no-store"});
        if(r.ok){const data=await r.json();if(versie===revisie)demping.spreek(data.spreekt===true);}
      }catch{}finally{bezig=false;}
    };
    void controleer();const interval=setInterval(controleer,1200);
    window.addEventListener("pagehide",()=>clearInterval(interval),{once:true});
  };
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();
