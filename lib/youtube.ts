import type { Artikel } from "./media";

type Item={id:string;snippet:{title:string;resourceId?:{channelId:string};channelTitle:string;channelId?:string;description?:string;tags?:string[]};
  contentDetails?:{relatedPlaylists?:{uploads:string};videoId?:string;videoPublishedAt?:string;duration?:string};
  status?:{privacyStatus:string;embeddable:boolean}};

const MAX_VIDEOS = 300;

function duurSeconden(iso?:string):number|undefined {
  const m=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso??"");
  if(!m) return undefined;
  const seconden=Number(m[1]??0)*86_400+Number(m[2]??0)*3600+Number(m[3]??0)*60+Math.floor(Number(m[4]??0));
  return seconden>0?seconden:undefined;
}

const SHORTS_MAX_SECONDEN = 180;
const shortStatus = new Map<string, boolean>();

function jpegAfmetingen(bytes: Uint8Array): { breedte: number; hoogte: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const lengte = (bytes[i + 2] << 8) | bytes[i + 3];
    if (lengte < 2) break;
    if (sof.has(marker)) {
      if (i + 8 >= bytes.length) break;
      return {
        hoogte: (bytes[i + 5] << 8) | bytes[i + 6],
        breedte: (bytes[i + 7] << 8) | bytes[i + 8],
      };
    }
    i += 2 + lengte;
  }
  return null;
}

async function isShortVideo(item: Pick<Artikel, "youtube" | "duur" | "titel">): Promise<boolean> {
  const id = item.youtube;
  if (!id) return false;
  if (item.duur && item.duur > SHORTS_MAX_SECONDEN) return false;
  const bekend = shortStatus.get(id);
  if (bekend !== undefined) return bekend;
  if (item.duur === undefined) return false;
  if (/(?:^|\s)#shorts?\b/i.test(item.titel)) {
    shortStatus.set(id, true);
    return true;
  }
  try {
    const antwoord = await fetch(`https://i.ytimg.com/vi/${id}/oar2.jpg`, {
      headers: { Range: "bytes=0-16383", "User-Agent": "Mozilla/5.0 (compatible; Gskin/2.0)" },
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    if (antwoord.ok) {
      const afmetingen = jpegAfmetingen(new Uint8Array(await antwoord.arrayBuffer()));
      if (afmetingen) {
        const kort = afmetingen.hoogte >= afmetingen.breedte * 0.9;
        shortStatus.set(id, kort);
        return kort;
      }
    }
  } catch { /* Bij twijfel blijft de video staan. */ }
  shortStatus.set(id, false);
  return false;
}

/** Houdt Shorts (korte, verticale video's) uit de videolijsten. */
export async function filterShorts<T extends Pick<Artikel, "youtube" | "duur" | "titel">>(items: T[]): Promise<T[]> {
  const kandidaten = items.filter(item => item.youtube && item.duur && item.duur <= SHORTS_MAX_SECONDEN);
  const resultaat = new Map<string, boolean>();
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(6, kandidaten.length) }, async () => {
    while (index < kandidaten.length) {
      const item = kandidaten[index++];
      if (!item.youtube || resultaat.has(item.youtube)) continue;
      resultaat.set(item.youtube, await isShortVideo(item));
    }
  }));
  return items.filter(item => !item.youtube || !resultaat.get(item.youtube));
}

function videoContext(snippet?: { description?: string; tags?: string[] }) {
  return {
    youtubeTags: Array.isArray(snippet?.tags) ? snippet.tags.filter(tag => typeof tag === "string").slice(0,25).map(tag=>tag.slice(0,100)) : [],
    youtubeBeschrijving: typeof snippet?.description === "string" ? snippet.description.slice(0,450) : "",
  };
}

/** Context van gelikete/bekeken voorbeelden ophalen met één goedkope batch. */
export async function videoContextVoorIds(token: string, ids: string[]) {
  const uniek = [...new Set(ids.filter(id => /^[\w-]{11}$/.test(id)))].slice(0,50);
  if (!uniek.length) return new Map<string, ReturnType<typeof videoContext>>();
  const pagina = await vraag(token,"videos",{part:"snippet",id:uniek.join(",")});
  return new Map(pagina.items.map(item => [item.id,{
    ...videoContext(item.snippet),
    ...(item.snippet?.title ? { titel: item.snippet.title } : {}),
    ...(item.snippet?.channelTitle ? { kanaal: item.snippet.channelTitle } : {}),
    ...(item.snippet?.channelId ? { kanaalId: item.snippet.channelId } : {}),
  }]));
}

/** Vult ontbrekende videolengtes (seconden) aan via één videos.list-aanvraag per 50 video's. */
export async function vulVideoDuren(token:string,items:Artikel[]):Promise<Artikel[]> {
  const ontbreekt=[...new Set(items.filter(item=>item.youtube && !(item.duur && item.duur>0)).map(item=>item.youtube!))].slice(0,300);
  if(!ontbreekt.length) return items;
  const details=new Map<string,{duur?:number} & ReturnType<typeof videoContext>>();
  await Promise.all(Array.from({length:Math.ceil(ontbreekt.length/50)},async(_,i)=>{
    try {
      const pagina=await vraag(token,"videos",{part:"snippet,contentDetails",id:ontbreekt.slice(i*50,i*50+50).join(",")});
      for(const {id,snippet,contentDetails} of pagina.items) {
        const duur=duurSeconden(contentDetails?.duration);
        details.set(id,{duur,...videoContext(snippet)});
      }
    } catch { /* Zonder lengte blijft de kaart gewoon bruikbaar. */ }
  }));
  if(!details.size) return items;
  return items.map(item=>{
    if(!item.youtube || (item.duur && item.duur>0)) return item;
    const detail=details.get(item.youtube);
    return detail?{...item,...detail}:item;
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

function xmlTekst(waarde?: string): string | undefined {
  if (!waarde) return undefined;
  const tekst = waarde
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (heel, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : heel;
    })
    .replace(/&#(\d+);/g, (heel, num) => {
      const cp = Number(num);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : heel;
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return tekst || undefined;
}

function feedVideos(xml:string, kanaalId?: string) {
  const videos:{id:string;datum:number;kanaalId?:string;titel?:string;bron?:string;foto?:string}[]=[];
  for(const treffer of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
    const entry=treffer[1];
    const id=entry.match(/<yt:videoId>\s*([\w-]{11})\s*<\/yt:videoId>/)?.[1]
      ?? entry.match(/<id>\s*yt:video:([\w-]{11})\s*<\/id>/)?.[1];
    const datum=entry.match(/<published>\s*([^<]+?)\s*<\/published>/)?.[1];
    const kanaal=entry.match(/<yt:channelId>\s*([^<]+?)\s*<\/yt:channelId>/)?.[1] ?? kanaalId;
    const tijd=datum?Date.parse(datum):NaN;
    if(!id || !Number.isFinite(tijd)) continue;
    const titel=xmlTekst(
      entry.match(/<media:group>[\s\S]*?<media:title>([\s\S]*?)<\/media:title>/)?.[1]
      ?? entry.match(/<title>([\s\S]*?)<\/title>/)?.[1],
    );
    const bron=xmlTekst(entry.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/)?.[1]);
    const fotoRuw=entry.match(/<media:thumbnail[^>]*\burl="([^"]+)"/)?.[1];
    const foto=fotoRuw ? xmlTekst(fotoRuw) : undefined;
    videos.push({id,datum:tijd,kanaalId:kanaal,titel,bron,foto});
  }
  return videos;
}

type VideoKandidaatMeta = { datum: number; kanaalId?: string; titel?: string; bron?: string; foto?: string };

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
          kandidaten.set(video.id,{datum:video.datum,kanaalId:video.kanaalId ?? kanaal,titel:video.titel,bron:video.bron,foto:video.foto});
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
  const gevonden=new Map<string,Artikel>();
  await Promise.all(Array.from({length:Math.ceil(recent.length/50)},async(_,i)=>{
    const ids=recent.slice(i*50,i*50+50).map(([id])=>id);
    try {
      const batch=await vraag(token,"videos",{part:"snippet,status,contentDetails",id:ids.join(",")});
      for(const {id,snippet,status,contentDetails} of batch.items) {
        if(!status?.embeddable || status.privacyStatus!=="public" || !/^[\w-]{11}$/.test(id)) continue;
        if(!snippet?.title || !snippet.channelTitle) continue;
        const meta=kandidaten.get(id);
        gevonden.set(id,{youtube:id,kanaalId:meta?.kanaalId ?? snippet.channelId,titel:snippet.title,bron:snippet.channelTitle,tekst:"",...videoContext(snippet),datum:meta?.datum ?? 0,
          duur:duurSeconden(contentDetails?.duration),
          link:"https://www.youtube.com/watch?v="+id,foto:"https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"});
      }
    } catch {
      for(const id of ids) {
        const meta=kandidaten.get(id);
        if(!meta?.titel) continue;
        gevonden.set(id,{youtube:id,kanaalId:meta.kanaalId,titel:meta.titel,bron:meta.bron || "YouTube",tekst:"",datum:meta.datum,
          link:"https://www.youtube.com/watch?v="+id,foto:meta.foto || "https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"});
      }
    }
  }));
  const videos=[...gevonden.values()].sort((a,b)=>b.datum-a.datum);
  return filterShorts(videos);
}


type ZoekItem = {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelId?: string;
    channelTitle?: string;
    publishedAt?: string;
    liveBroadcastContent?: string;
    description?: string;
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
      ...videoContext(snippet),
      datum: Number.isFinite(datum) ? datum : 0,
      link: "https://www.youtube.com/watch?v=" + id,
      foto: "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg",
    }];
  });
}
