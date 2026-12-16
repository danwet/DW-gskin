// Popout-pagina voor directe X-video's (mp4). Geen YouTube-embed nodig.
export function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  let bron: URL;
  let poster: URL | null = null;
  try {
    bron = new URL(params.get("src") ?? "");
    if (bron.protocol !== "https:" || bron.hostname !== "video.twimg.com" || !bron.pathname.toLowerCase().endsWith(".mp4")) {
      return new Response(null, { status: 400 });
    }
    const posterRuw = params.get("poster") ?? "";
    if (posterRuw) {
      const kandidaat = new URL(posterRuw);
      if (kandidaat.protocol === "https:" && (kandidaat.hostname === "pbs.twimg.com" || kandidaat.hostname === "video.twimg.com")) {
        poster = kandidaat;
      }
    }
  } catch {
    return new Response(null, { status: 400 });
  }
  const id = params.get("id") ?? "";
  const veiligId = /^[A-Za-z0-9:_-]{1,160}$/.test(id) ? id : "";
  const startRuw = params.get("start") ?? "0";
  const start = /^[0-9]{1,8}$/.test(startRuw) ? Number(startRuw) : 0;
  const titel = (params.get("titel") ?? "").slice(0, 200);
  const desktop = params.get("desktop") === "1";
  const json = (waarde: unknown) => JSON.stringify(waarde).replace(/</g, "\\u003c");
  const attr = (waarde: string) => waarde.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const html =
`<!doctype html><html lang="nl"${desktop ? ' class="desktop"' : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${attr(titel || "X-video")}</title>
<style>
*{box-sizing:border-box}
html,body{width:100%;height:100%;margin:0;overflow:hidden;background:#000}
html.desktop,html.desktop body{background:transparent}
#kader{position:absolute;inset:0;overflow:hidden;background:#000}
html.desktop #kader{border-radius:13px;box-shadow:0 0 0 1px rgba(255,255,255,.08)}
video{display:block;width:100%;height:100%;object-fit:contain;background:#000}
#greep{position:absolute;top:0;left:0;right:0;height:24px;z-index:2;display:none}
html.desktop #greep{display:block}
#sluit{position:absolute;top:8px;right:8px;z-index:4;width:26px;height:26px;padding:0;border:0;border-radius:50%;
  background:rgba(24,24,28,.62);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:#fff;
  display:grid;place-items:center;cursor:pointer;opacity:.82;transition:opacity .18s,background .15s}
#sluit:hover{opacity:1;background:rgba(40,40,46,.85)}
</style></head>
<body>
<div id="kader">
  <video id="video" src="${attr(bron.href)}"${poster ? ` poster="${attr(poster.href)}"` : ""} controls autoplay playsinline preload="metadata"></video>
  <div id="greep" data-tauri-drag-region="deep" aria-hidden="true"></div>
  <button id="sluit" type="button" aria-label="Sluiten" title="Sluiten">
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
  </button>
</div>
<script>(function(){
  var ID=${json(veiligId)},DESKTOP=${desktop ? "true" : "false"},START=${start};
  var video=document.getElementById("video"),sluit=document.getElementById("sluit");
  function sluitVenster(){
    if(DESKTOP){ fetch("/native/x-video-popout/close",{method:"POST",keepalive:true}).catch(function(){}); }
    else { window.close(); }
  }
  function meld(speelt,eind){
    if(!DESKTOP||!ID) return;
    try{ fetch("/native/x-video-status",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",keepalive:true,
      body:JSON.stringify({id:ID,speelt:!!speelt,eind:!!eind})}).catch(function(){}); }catch(e){}
  }
  sluit.addEventListener("click",function(e){e.stopPropagation();sluitVenster();});
  document.addEventListener("keydown",function(e){ if(e.key==="Escape") sluitVenster(); });
  video.addEventListener("play",function(){ meld(true,false); });
  video.addEventListener("playing",function(){ meld(true,false); });
  video.addEventListener("pause",function(){ meld(false,false); });
  video.addEventListener("ended",function(){ meld(false,true); });
  window.__xVideoBediening=function(op){
    if(op==="pause"){ video.pause(); }
    else if(op==="play"){ video.play().catch(function(){}); }
  };
  if(START>0){ video.addEventListener("loadedmetadata",function(){ try{ video.currentTime=START; }catch(e){} },{once:true}); }
  if(DESKTOP) video.play().catch(function(){});
})();</script>
</body></html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; media-src https://video.twimg.com; img-src https://pbs.twimg.com https://video.twimg.com; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'",
    },
  });
}
