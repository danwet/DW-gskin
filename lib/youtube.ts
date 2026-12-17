import type { Artikel } from "./media";

type Item={id:string;snippet:{title:string;resourceId?:{channelId:string};channelTitle:string;channelId?:string};
  contentDetails?:{relatedPlaylists?:{uploads:string};videoId?:string;videoPublishedAt?:string;duration?:string};
  status?:{privacyStatus:string;embeddable:boolean}};

const MAX_VIDEOS = 300;

function duurSeconden(iso?:string):number|undefined {
  const m=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso??"");
  if(!m) return undefined;
  const seconden=Number(m[1]??0)*86_400+Number(m[2]??0)*3600+Number(m[3]??0)*60+Math.floor(Number(m[4]??0));
  return seconden>0?seconden:undefined;
}

/** Vult ontbrekende videolengtes (seconden) aan via één videos.list-aanvraag per 50 video's. */
export async function vulVideoDuren(token:string,items:Artikel[]):Promise<Artikel[]> {
  const ontbreekt=[...new Set(items.filter(item=>item.youtube && !(item.duur && item.duur>0)).map(item=>item.youtube!))].slice(0,300);
  if(!ontbreekt.length) return items;
  const duren=new Map<string,number>();
  await Promise.all(Array.from({length:Math.ceil(ontbreekt.length/50)},async(_,i)=>{
    try {
      const pagina=await vraag(token,"videos",{part:"contentDetails",id:ontbreekt.slice(i*50,i*50+50).join(",")});
      for(const {id,contentDetails} of pagina.items) {
        const duur=duurSeconden(contentDetails?.duration);
        if(duur) duren.set(id,duur);
      }
    } catch { /* Zonder lengte blijft de kaart gewoon bruikbaar. */ }
  }));
  if(!duren.size) return items;
  return items.map(item=>{
    if(!item.youtube || (item.duur && item.duur>0)) return item;
    const duur=duren.get(item.youtube);
    return duur?{...item,duur}:item;
  });
}

async function vraag(token:string,pad:string,params:Record<string,string>) {
  const url=new URL("https://www.googleapis.com/youtube/v3/"+pad);
  url.search=new URLSearchParams({maxResults:"50",...params}).toString();
  const r=await fetch(url,{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.timeout(9000)});
  if(!r.ok) throw Error("YouTube "+r.status);
  return await r.json() as {items:Item[];nextPageToken?:string};
}

export async function abonnementen(token:string) {
  const lijst=new Map<string,string>();
  let pageToken="";
  do {
    const pagina=await vraag(token,"subscriptions",{part:"snippet",mine:"true",order:"alphabetical",pageToken});
    for(const {snippet} of pagina.items) {
      const id=snippet.resourceId?.channelId;
      if(id) lijst.set(id,snippet.title);
    }
    pageToken=pagina.nextPageToken ?? "";
  } while(pageToken);
  return [...lijst].map(([id,naam])=>({id,naam}));
}

export async function mediaVideos(token:string,keuze:string[],handmatig=false) {
  if(handmatig || keuze.length) return recenteVideos(token,keuze);
  const kanalen=await abonnementen(token);
  return recenteVideos(token,kanalen.map(kanaal=>kanaal.id));
}

function feedVideos(xml:string, kanaalId?: string) {
  const videos:{id:string;datum:number;kanaalId?:string}[]=[];
  for(const treffer of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
    const entry=treffer[1];
    const id=entry.match(/<yt:videoId>\s*([\w-]{11})\s*<\/yt:videoId>/)?.[1]
      ?? entry.match(/<id>\s*yt:video:([\w-]{11})\s*<\/id>/)?.[1];
    const datum=entry.match(/<published>\s*([^<]+?)\s*<\/published>/)?.[1];
    const kanaal=entry.match(/<yt:channelId>\s*([^<]+?)\s*<\/yt:channelId>/)?.[1] ?? kanaalId;
    const tijd=datum?Date.parse(datum):NaN;
    if(id && Number.isFinite(tijd)) videos.push({id,datum:tijd,kanaalId:kanaal});
  }
  return videos;
}

type VideoKandidaatMeta = { datum: number; kanaalId?: string };

async function recenteVideosViaApi(token:string,ids:string[],kandidaten:Map<string,VideoKandidaatMeta>) {
  const uploads:{playlistId:string;kanaalId:string}[]=[];
  for(let i=0;i<ids.length;i+=50) {
    const kanalen=await vraag(token,"channels",{part:"contentDetails",id:ids.slice(i,i+50).join(",")});
    for(const kanaal of kanalen.items) {
      const playlistId=kanaal.contentDetails?.relatedPlaylists?.uploads;
      if(playlistId) uploads.push({playlistId,kanaalId:kanaal.id});
    }
  }
  let index=0,mislukt=0;
  async function volgende(){
    while(index<uploads.length) {
      const upload=uploads[index++];
      try {
        const pagina=await vraag(token,"playlistItems",{part:"contentDetails",playlistId:upload.playlistId,maxResults:"30"});
        for(const {contentDetails:c} of pagina.items) {
          if(c?.videoId && c.videoPublishedAt) kandidaten.set(c.videoId,{datum:Date.parse(c.videoPublishedAt),kanaalId:upload.kanaalId});
        }
      } catch {mislukt++}
    }
  }
  await Promise.all(Array.from({length:Math.min(5,uploads.length)},volgende));
  if(!kandidaten.size && mislukt) throw Error("Uploads niet beschikbaar");
}

export async function recenteVideos(token:string,ids:string[]):Promise<Artikel[]> {
  const uniek=[...new Set(ids)];
  if(!uniek.length) return [];
  const kandidaten=new Map<string,VideoKandidaatMeta>();
  let index=0,mislukt=0;
  async function volgende(){
    while(index<uniek.length) {
      const kanaal=uniek[index++];
      try {
        const feed=await fetch("https://www.youtube.com/feeds/videos.xml?channel_id="+encodeURIComponent(kanaal),{
          cache:"no-store",headers:{"user-agent":"Mozilla/5.0 (compatible; Gskin/2.0)"},signal:AbortSignal.timeout(8000),
        });
        if(!feed.ok) throw Error();
        for(const video of feedVideos(await feed.text(), kanaal)) {
          kandidaten.set(video.id,{datum:video.datum,kanaalId:video.kanaalId ?? kanaal});
        }
      } catch {mislukt++}
    }
  }
  await Promise.all(Array.from({length:Math.min(10,uniek.length)},volgende));
  if(!kandidaten.size) {
    if(mislukt) await recenteVideosViaApi(token,uniek,kandidaten);
    if(!kandidaten.size) return [];
  }
  const recent=[...kandidaten].sort((a,b)=>b[1].datum-a[1].datum).slice(0,MAX_VIDEOS);
  if(!recent.length) return [];
  const batches=await Promise.all(Array.from({length:Math.ceil(recent.length/50)},(_,i)=>
    vraag(token,"videos",{part:"snippet,status,contentDetails",id:recent.slice(i*50,i*50+50).map(([id])=>id).join(",")})));
  return batches.flatMap(batch=>batch.items).flatMap(({id,snippet,status,contentDetails})=>{
    if(!status?.embeddable || status.privacyStatus!=="public" || !/^[\w-]{11}$/.test(id)) return [];
    const meta=kandidaten.get(id);
    return [{youtube:id,kanaalId:meta?.kanaalId ?? snippet.channelId,titel:snippet.title,bron:snippet.channelTitle,tekst:"",datum:meta?.datum ?? 0,
      duur:duurSeconden(contentDetails?.duration),
      link:"https://www.youtube.com/watch?v="+id,foto:"https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"}];
  }).sort((a,b)=>b.datum-a.datum);
}


type ZoekItem = {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelId?: string;
    channelTitle?: string;
    publishedAt?: string;
    liveBroadcastContent?: string;
  };
};

/**
 * Video's van buiten de abonnementen op basis van een onderwerp of kanaal.
 * Alleen voor de Focus-lijst; de aanroeper cachet de resultaten vanwege de
 * zoekquota van de YouTube Data API.
 */
export async function aanbevolenVideos(token: string, query: string, maxResults = 20): Promise<Artikel[]> {
  const q = query.trim().slice(0, 100);
  if (!q) return [];
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.search = new URLSearchParams({
    part: "snippet",
    q,
    type: "video",
    maxResults: String(Math.min(50, Math.max(1, Math.round(maxResults)))),
    order: "relevance",
    videoEmbeddable: "true",
    safeSearch: "none",
  }).toString();
  const r = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw Error("YouTube " + r.status);
  const data = await r.json() as { items?: ZoekItem[] };
  return (data.items ?? []).flatMap(item => {
    const id = item.id?.videoId;
    const snippet = item.snippet;
    if (!id || !/^[\w-]{11}$/.test(id) || !snippet?.title || !snippet.channelTitle) return [];
    if (snippet.liveBroadcastContent && snippet.liveBroadcastContent !== "none") return [];
    const datum = snippet.publishedAt ? Date.parse(snippet.publishedAt) : NaN;
    return [{
      youtube: id,
      kanaalId: snippet.channelId,
      titel: snippet.title,
      bron: snippet.channelTitle,
      tekst: "",
      datum: Number.isFinite(datum) ? datum : 0,
      link: "https://www.youtube.com/watch?v=" + id,
      foto: "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg",
    }];
  });
}
