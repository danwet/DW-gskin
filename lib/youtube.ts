import type { Artikel } from "./nieuwsbronnen";

type Item={id:string;snippet:{title:string;resourceId?:{channelId:string};channelTitle:string};
  contentDetails?:{relatedPlaylists?:{uploads:string};videoId?:string;videoPublishedAt?:string};
  status?:{privacyStatus:string;embeddable:boolean}};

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
  const pagina=await vraag(token,"subscriptions",{part:"snippet",mine:"true",order:"relevance",maxResults:"10"});
  const ids=pagina.items.flatMap(k=>k.snippet.resourceId?.channelId??[]);
  return recenteVideos(token,ids);
}

export async function recenteVideos(token:string,ids:string[]):Promise<Artikel[]> {
  if(!ids.length) return [];
  const kanalen=await vraag(token,"channels",{part:"contentDetails",id:ids.join(",")});
  const uploads=kanalen.items.flatMap(k=>k.contentDetails?.relatedPlaylists?.uploads??[]);
  const kandidaten=new Map<string,number>();
  let mislukt=0;
  async function volgende(){
    while(uploads.length) {
      const playlistId=uploads.shift()!;
      try {
        const pagina=await vraag(token,"playlistItems",{part:"contentDetails",playlistId,maxResults:"30"});
        for(const {contentDetails:c} of pagina.items) {
          if(c?.videoId && c.videoPublishedAt) kandidaten.set(c.videoId,Date.parse(c.videoPublishedAt));
        }
      } catch {mislukt++}
    }
  }
  await Promise.all(Array.from({length:5},volgende));
  if(!kandidaten.size && mislukt) throw Error("Uploads niet beschikbaar");
  const recent=[...kandidaten].sort((a,b)=>b[1]-a[1]).slice(0,150);
  if(!recent.length) return [];
  const batches=await Promise.all(Array.from({length:Math.ceil(recent.length/50)},(_,i)=>
    vraag(token,"videos",{part:"snippet,status",id:recent.slice(i*50,i*50+50).map(([id])=>id).join(",")})));
  return batches.flatMap(batch=>batch.items).flatMap(({id,snippet,status})=>{
    if(!status?.embeddable || status.privacyStatus!=="public" || !/^[\w-]{11}$/.test(id)) return [];
    return [{youtube:id,titel:snippet.title,bron:snippet.channelTitle,tekst:"",datum:kandidaten.get(id)!,
      link:"https://www.youtube.com/watch?v="+id,foto:"https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"}];
  }).sort((a,b)=>b.datum-a.datum);
}
