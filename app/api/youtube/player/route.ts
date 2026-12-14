// Een leeg picture-in-picture-document heeft geen eigen HTTP-adres.
// Laat de embed daarom laden vanuit een echte pagina op de Gskin-origin.
import { kijkdrempel } from "@/lib/youtube-leren";

// De pagina leert ook tijdens het afspelen in de pop-out,
// zodat de Focus-lijst ook bijwerken wanneer je in de pop-out kijkt.
export function GET(req:Request) {
  const url = new URL(req.url);
  const params = url.searchParams;
  const id = params.get("id") ?? "";
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return new Response(null, { status: 400 });
  const start = params.get("start") ?? "0";
  const tijd = /^[0-9]{1,8}$/.test(start) ? start : "0";
  const titel = params.get("titel") ?? "";
  const kanaal = params.get("kanaal") ?? "";
  const origin = url.origin;
  // Veilig in de <script> zetten: JSON-escape + `<` → \u003c tegen </script>.
  const json = (waarde: string) => JSON.stringify(waarde).replace(/</g, "\\u003c");
  const embed =
    "https://www.youtube-nocookie.com/embed/" + id +
    "?playsinline=1&autoplay=1&start=" + tijd +
    "&enablejsapi=1&origin=" + encodeURIComponent(origin);

  const html =
`<!doctype html><html lang="nl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YouTube · Gskin</title>
<style>body{margin:0;background:#000}iframe{display:block;width:100vw;height:100vh;border:0}</style></head>
<body><iframe id="yt" title="YouTube-video" referrerpolicy="strict-origin-when-cross-origin"
  allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
  src="${embed}"></iframe>
<script>(function(){
  var ID=${json(id)},TITEL=${json(titel)},KANAAL=${json(kanaal)};
  var OORSPRONG="https://www.youtube-nocookie.com";
  var frame=document.getElementById("yt");
  var gestart=false,volledig=false,gespeeld=0,speeltSinds=null,tijd=0;
  function nu(){return gespeeld+(speeltSinds!=null?Date.now()-speeltSinds:0);}
  function stopSegment(){if(speeltSinds!=null){gespeeld+=Date.now()-speeltSinds;speeltSinds=null;}}
  function stuur(func,args){
    if(!frame||!frame.contentWindow) return;
    try{frame.contentWindow.postMessage(JSON.stringify({event:"command",func:func,args:args}),OORSPRONG);}catch(e){}
  }
  function meld(isVolledig){
    if(nu()<${kijkdrempel}) return;
    if(isVolledig?volledig:gestart) return;
    if(isVolledig) volledig=true;
    gestart=true;
    if(parent!==window) parent.postMessage({type:"gskin-youtube-kijkmoment",id:ID,volledig:isVolledig},location.origin);
    try{
      fetch("/api/youtube/kijkgedrag",{method:"POST",headers:{"Content-Type":"application/json"},
        credentials:"same-origin",keepalive:true,
        body:JSON.stringify({videoId:ID,titel:TITEL,kanaal:KANAAL,volledig:isVolledig})}).catch(function(){});
    }catch(e){}
  }
  window.addEventListener("message",function(e){
    if(e.origin!==OORSPRONG || e.source!==frame.contentWindow) return;
    var bericht; try{bericht=JSON.parse(e.data);}catch(err){return;}
    var info=bericht.info;
    if(info==null) return;
    if(Number.isFinite(info.currentTime) && Math.floor(info.currentTime)!==tijd){
      tijd=Math.floor(info.currentTime);
      if(parent!==window) parent.postMessage({type:"gskin-youtube-voortgang",id:ID,seconden:tijd},location.origin);
    }
    var s=bericht.event==="onStateChange"?info:info.playerState;
    if(typeof s==="number" && parent!==window) parent.postMessage({type:"gskin-youtube-speler",id:ID,staat:s},location.origin);
    if(s===1){ if(speeltSinds==null) speeltSinds=Date.now(); }
    else if(s===2||s===3||s===0){ stopSegment(); meld(s===0); }
  });
  window.addEventListener("message",function(e){
    var sleutel=location.hash.slice(1);
    if(!sleutel || e.origin!==location.origin || e.data?.type!=="gskin-youtube-bediening" ||
      e.data.id!==ID || e.data.sleutel!==sleutel) return;
    if(e.data.opdracht==="pauseVideo" || e.data.opdracht==="playVideo") stuur(e.data.opdracht,[]);
  });
  function activeer(){
    frame.contentWindow?.postMessage(JSON.stringify({event:"listening",id:1}),OORSPRONG);
    stuur("addEventListener",["onStateChange"]);
  }
  frame.addEventListener("load",activeer);
  activeer();
  setTimeout(activeer,800);
  setTimeout(activeer,2500);
  setInterval(function(){ if(speeltSinds!=null) meld(false); },3000);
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
