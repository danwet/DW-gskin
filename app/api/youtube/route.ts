import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { decryptSecret, encryptSecret } from "@/lib/token-crypto";
import { refreshGoogleAccessToken } from "@/lib/google-token";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";
import type { Artikel } from "@/lib/media";
import { videoContextVoorIds, abonnementen, filterShorts, mediaVideos, recenteVideos, vulVideoDuren } from "@/lib/youtube";
import { aanbevelingenVoorProfiel } from "@/lib/youtube-aanbevelingen";
import { ontdekteFocusKanalen, focusBronnen, focusKanaalIds, focusKanaalNamen, kijkZichtbaarheidsduurMs, leegProfiel, recenteFocus, schoonKijkprofiel, verdeel, type FocusStem, type Kijkmodus, type Kijkprofiel } from "@/lib/youtube-leren";

const scope="https://www.googleapis.com/auth/youtube.readonly";
const cookie="gskin_youtube_state";
const sleutel=(id:string)=>"youtube:"+id;
const keuze=z.array(z.string().regex(/^UC[\w-]{22}$/)).max(200);
const verbinding=z.object({token:z.string(),kanaal:z.string(),handmatig:z.boolean().optional(),keuze});
const fout=(error:string)=>Response.json({error},{status:503});

function leesStemmen(waarde: unknown): Record<string, FocusStem> {
  if (!waarde || typeof waarde !== "object" || Array.isArray(waarde)) return {};
  const uit: Record<string, FocusStem> = {};
  for (const [videoId, ruw] of Object.entries(waarde as Record<string, unknown>)) {
    if (!/^[\w-]{11}$/.test(videoId) || !ruw || typeof ruw !== "object") continue;
    const stem = ruw as { stem?: unknown; titel?: unknown; kanaal?: unknown; kanaalId?: unknown };
    if (stem.stem !== "like" && stem.stem !== "dislike") continue;
    uit[videoId] = {
      stem: stem.stem,
      titel: typeof stem.titel === "string" ? stem.titel : "",
      kanaal: typeof stem.kanaal === "string" ? stem.kanaal : "",
      kanaalId: typeof stem.kanaalId === "string" && /^UC[\w-]{22}$/.test(stem.kanaalId) ? stem.kanaalId : undefined,
    };
  }
  return uit;
}

async function lees(id:string) {
  const doc=await supabaseReadJson("dw_user_state","user_id",sleutel(id));
  if(!doc.ok) throw Error();
  return doc.value && Object.keys(doc.value).length ? verbinding.parse(doc.value) : null;
}

type Kanaal = { id: string; naam: string };
const aboCacheSleutel=(id:string)=>"youtube-abonnementen:"+id;
const standaardCacheSleutel=(id:string)=>"youtube-standaard:"+id;
const aboCacheTtl=24*60*60*1000;
const kanaalIdPatroon=/^UC[\w-]{22}$/;

function leesKanaalCache(waarde:unknown):{bijgewerkt:number;kanalen:Kanaal[]}|null {
  if(!waarde || typeof waarde!=="object") return null;
  const c=waarde as {bijgewerkt?:unknown;kanalen?:unknown};
  if(typeof c.bijgewerkt!=="number" || !Array.isArray(c.kanalen)) return null;
  const kanalen=c.kanalen.flatMap(item=>{
    if(!item || typeof item!=="object") return [];
    const k=item as {id?:unknown;naam?:unknown};
    return typeof k.id==="string" && kanaalIdPatroon.test(k.id)
      ? [{id:k.id,naam:typeof k.naam==="string" ? k.naam : ""}] : [];
  });
  return {bijgewerkt:c.bijgewerkt,kanalen};
}

async function haalAbonnementen(userId:string,accessToken:string,fallbackIds:string[]=[]):Promise<Kanaal[]> {
  const doc=await supabaseReadJson("dw_user_state","user_id",aboCacheSleutel(userId)).catch(()=>({ok:false as const}));
  const cache=doc.ok ? leesKanaalCache(doc.value) : null;
  const nu=Date.now();
  if(cache?.kanalen.length && nu-cache.bijgewerkt>=0 && nu-cache.bijgewerkt<aboCacheTtl) return cache.kanalen;
  try {
    const kanalen=await abonnementen(accessToken);
    if(kanalen.length) await supabaseWriteJson("dw_user_state","user_id",aboCacheSleutel(userId),{bijgewerkt:nu,kanalen}).catch(()=>undefined);
    return kanalen;
  } catch (reden) {
    const samen=new Map((cache?.kanalen ?? []).map(kanaal=>[kanaal.id,kanaal]));
    for(const id of fallbackIds) if(!samen.has(id)) samen.set(id,{id,naam:""});
    if(samen.size) {
      const kanalen=[...samen.values()];
      await supabaseWriteJson("dw_user_state","user_id",aboCacheSleutel(userId),{bijgewerkt:cache?.bijgewerkt ?? 0,kanalen}).catch(()=>undefined);
      return kanalen;
    }
    throw reden;
  }
}

function leesStandaardCache(waarde:unknown):{bijgewerkt:number;items:Artikel[]}|null {
  if(!waarde || typeof waarde!=="object") return null;
  const c=waarde as {bijgewerkt?:unknown;items?:unknown};
  if(typeof c.bijgewerkt!=="number" || !Array.isArray(c.items)) return null;
  return {bijgewerkt:c.bijgewerkt,items:c.items as Artikel[]};
}

export async function GET(req:Request) {
  const user=await sessionUser();
  if(!user) return unauthorized();
  const url=new URL(req.url);
  const params=url.searchParams;
  const fallbackKanalen=[...new Set((params.get("kanalen") ?? "").split(",").map(id=>id.trim()).filter(id=>kanaalIdPatroon.test(id)))].slice(0,300);
  const redirect_uri=url.origin+"/api/youtube";
  const client_id=process.env.AUTH_GOOGLE_ID;
  const client_secret=process.env.AUTH_GOOGLE_SECRET;
  const terug=(status:string)=>Response.redirect(url.origin+"/?youtube="+status,303);
  if(params.has("connect")) {
    if(!client_id || !client_secret) return terug("error");
    const state=randomBytes(24).toString("base64url");
    (await cookies()).set(cookie,user.id+":"+state,{httpOnly:true,sameSite:"lax",secure:url.protocol==="https:",maxAge:600,path:"/api/youtube"});
    const query=new URLSearchParams({client_id,redirect_uri,scope,state,response_type:"code",access_type:"offline",prompt:"select_account consent",include_granted_scopes:"false"});
    return Response.redirect("https://accounts.google.com/o/oauth2/v2/auth?"+query,303);
  }
  if(params.has("code") || params.has("error")) {
    const jar=await cookies();
    const code=params.get("code");
    if(!code || !client_id || !client_secret || !params.get("state") ||
        jar.get(cookie)?.value!==user.id+":"+params.get("state")) return terug("error");
    jar.set(cookie,"",{maxAge:0,path:"/api/youtube"});
    try {
      const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",
        body:new URLSearchParams({client_id,client_secret,redirect_uri,code,grant_type:"authorization_code"})});
      const t=await r.json();
      if(!r.ok || !t.refresh_token || t.scope!==scope) return terug("error");
      const res=await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
        {headers:{Authorization:"Bearer "+t.access_token},cache:"no-store"});
      const kanaal=(await res.json()).items?.[0];
      if(!res.ok || !kanaal?.id) return terug("api");
      const oud=await lees(user.id);
      const data={token:encryptSecret(t.refresh_token),kanaal:kanaal.id,handmatig:oud?.kanaal===kanaal.id && !!oud?.handmatig,keuze:oud && oud.kanaal===kanaal.id?oud.keuze:[]};
      return terug(await supabaseWriteJson("dw_user_state","user_id",sleutel(user.id),data)?"ok":"error");
    } catch {return terug("error")}
  }
  try {
    const data=await lees(user.id);
    const videos=params.has("videos");
    if(!data || (videos && data.handmatig && !data.keuze.length)) return Response.json(videos?[]:{gekoppeld:false});
    const modus: Kijkmodus = params.get("modus") === "focus" ? "focus" : "standaard";
    let accessToken="";
    try {
      const token=await refreshGoogleAccessToken(decryptSecret(data.token));
      accessToken=token?.access_token ?? "";
    } catch { /* Zonder token kan de standaardlijst via RSS nog steeds laden. */ }
    if(!accessToken && !(videos && modus !== "focus")) return fout("Koppel YouTube opnieuw via Account.");
    // Video's ordenen op wat Daniel vaker afkijkt (kanalen en onderwerpen).
    const kijkdoc=videos ? await supabaseReadJson("dw_user_state","user_id","youtube-kijkgedrag:"+user.id) : {ok:false as const};
    let kijkprofiel=videos && kijkdoc.ok && kijkdoc.value && typeof kijkdoc.value==="object"
      ? schoonKijkprofiel(kijkdoc.value as Kijkprofiel) : leegProfiel;
    const nu = Date.now();
    // Bekeken video's blijven 12 uur zichtbaar in zowel de YouTube- als de
    // Focus-lijst; daarna verdwijnen ze uit beide lijsten.
    const teOudBekeken = (item: { youtube?: string }) => {
      const tijd = Date.parse(kijkprofiel.gekeken?.[item.youtube ?? ""] ?? "");
      return Number.isFinite(tijd) && nu - tijd >= kijkZichtbaarheidsduurMs;
    };
    // YouTube toont uitsluitend de abonnementen, chronologisch op nieuwste video.
    if (videos && modus !== "focus") {
      const cacheSleutel=standaardCacheSleutel(user.id);
      try {
        const kanaalIds=data.keuze.length || data.handmatig
          ? data.keuze
          : (await haalAbonnementen(user.id,accessToken,fallbackKanalen)).map(kanaal=>kanaal.id);
        const items = await filterShorts(await vulVideoDuren(accessToken, await recenteVideos(accessToken, kanaalIds)));
        const uit = items.filter(item => !teOudBekeken(item)).sort((a, b) => b.datum - a.datum);
        if(uit.length) await supabaseWriteJson("dw_user_state","user_id",cacheSleutel,{bijgewerkt:Date.now(),items:uit}).catch(()=>undefined);
        return Response.json(uit, {headers:{"Cache-Control":"private, no-store"}});
      } catch (reden) {
        const doc=await supabaseReadJson("dw_user_state","user_id",cacheSleutel).catch(()=>({ok:false as const}));
        const cache=doc.ok ? leesStandaardCache(doc.value) : null;
        if(cache?.items.length) {
          return Response.json(cache.items.filter(item => !teOudBekeken(item)).sort((a, b) => b.datum - a.datum), {headers:{"Cache-Control":"private, no-store"}});
        }
        throw reden;
      }
    }
    const stemdoc=videos && modus==="focus"
      ? await supabaseReadJson("dw_user_state","user_id","youtube-stemmen:"+user.id)
      : {ok:false as const};
    let stemmen=stemdoc.ok ? leesStemmen(stemdoc.value) : {};
    if (videos && modus === "focus") {
      // Zoek op de daadwerkelijke inhoud van recente kijkvoorbeelden en likes,
      // ook als de titel zelf alleen een algemene uitspraak bevat.
      const recent = (kijkprofiel.recent ?? []).filter(moment => !moment.voorlopig).slice(0,30);
      const likes = Object.entries(stemmen).filter(([,stem]) => stem.stem === "like").reverse().slice(0,20);
      const context = await videoContextVoorIds(accessToken,[...recent.map(m=>m.videoId),...likes.map(([id])=>id)]).catch(()=>new Map());
      kijkprofiel = { ...kijkprofiel, recent: (kijkprofiel.recent ?? []).map(moment=>({ ...moment,...context.get(moment.videoId) })) };
      stemmen = Object.fromEntries(Object.entries(stemmen).map(([id,stem])=>[id,{...stem,...context.get(id)}]));
    }
    const bekeken = new Set(Object.keys(kijkprofiel.gekeken ?? {}));
    const resultaat=videos ? await (async () => {
      const kanaalIds = data.keuze.length ? data.keuze : (await haalAbonnementen(user.id,accessToken,fallbackKanalen)).map(kanaal => kanaal.id);
      const abonnementIds = new Set(kanaalIds);
      const [eigenRuw, aanbevolenRuw] = await Promise.all([
        recenteVideos(accessToken, kanaalIds),
        modus === "focus"
          ? aanbevelingenVoorProfiel(user.id,accessToken,kijkprofiel,stemmen,params.get("focus_ontdekking")??undefined).catch(() => [])
          : Promise.resolve([]),
      ]);
      let extraKanaalRuw: Artikel[] = [];
      if (modus === "focus") {
        const extraKanaalIds = new Set(focusKanaalIds(kijkprofiel, stemmen, abonnementIds, 2));
        const alBekend = new Set([...abonnementIds,...extraKanaalIds]);
        for (const id of ontdekteFocusKanalen(aanbevolenRuw,kijkprofiel,stemmen,alBekend,2)) extraKanaalIds.add(id);
        // Bestaande profielen hebben nog geen kanaalId bij likes/recents; haal
        // die uit de zoekresultaten van de sterkste gekeken kanalen.
        const kanaalIdUitZoek = new Map<string, string>();
        for (const item of aanbevolenRuw) {
          if (!item.kanaalId || !kanaalIdPatroon.test(item.kanaalId)) continue;
          const naam = item.bron.trim().toLowerCase();
          if (naam && !kanaalIdUitZoek.has(naam)) kanaalIdUitZoek.set(naam, item.kanaalId);
        }
        for (const naam of focusKanaalNamen(kijkprofiel, stemmen, 6)) {
          const id = kanaalIdUitZoek.get(naam);
          if (id && !abonnementIds.has(id)) extraKanaalIds.add(id);
        }
        if (extraKanaalIds.size) {
          extraKanaalRuw = await recenteVideos(accessToken, [...extraKanaalIds].slice(0, 4)).catch(() => []);
        }
      }
      const eigen = modus === "focus" ? eigenRuw.filter(item => !teOudBekeken(item)) : eigenRuw;
      const eigenIds = new Set(eigen.map(item => item.youtube ?? item.link));
      const buitenRuw = [...aanbevolenRuw, ...extraKanaalRuw];
      const aanbevolen = buitenRuw.filter(item =>
        !eigenIds.has(item.youtube ?? item.link) &&
        !(item.kanaalId && abonnementIds.has(item.kanaalId)) &&
        (modus !== "focus" || !teOudBekeken(item)));
      const focus = modus === "focus"
        ? focusBronnen(eigen, aanbevolen, kijkprofiel, undefined, stemmen)
        : [...eigen, ...aanbevolen];
      const items = verdeel(focus,kijkprofiel,modus,stemmen);
      const bekend = new Map((kijkprofiel.recent ?? []).map(moment => [moment.videoId, moment]));
      const recent = items.flatMap(item => {
        const tijd = Date.parse(kijkprofiel.gekeken?.[item.youtube ?? ""] ?? "");
        if (!item.youtube || !Number.isFinite(tijd)) return [];
        const moment = bekend.get(item.youtube);
        return [{ ...(moment ?? {}), videoId:item.youtube, titel:item.titel, kanaal:item.bron, volledig:moment?.volledig ?? true, tijd }];
      });
      return recenteFocus(items, modus === "focus" ? [...recent, ...(kijkprofiel.recent ?? [])] : [], bekeken, Date.now(), modus === "focus" ? stemmen : {});
    })() :
      {gekoppeld:true,automatisch:!data.handmatig && !data.keuze.length,keuze:data.keuze,kanalen:await haalAbonnementen(user.id,accessToken,fallbackKanalen)};
    return Response.json(videos ? await filterShorts(await vulVideoDuren(accessToken, resultaat as Artikel[])) : resultaat,{headers:{"Cache-Control":"private, no-store"}});
  } catch {return fout("YouTube kon niet worden geladen. Controleer de koppeling en YouTube Data API v3.")}
}

export async function PUT(req:Request) {
  const user=await sessionUser();
  if(!user) return unauthorized();
  if(req.headers.get("x-gskin-actie")!=="youtube") return unauthorized();
  const body=await req.json().catch(()=>null);
  try {
    const data=await lees(user.id);
    if(!data) return fout("Koppel YouTube eerst.");
    if(body?.ontkoppel!==true) {
      const ids=keuze.safeParse(body?.keuze);
      if(!ids.success) return Response.json({error:"Kies maximaal 200 kanalen."},{status:400});
      data.handmatig=true;
      data.keuze=[...new Set(ids.data)];
    }
    const ok=await supabaseWriteJson("dw_user_state","user_id",sleutel(user.id),body.ontkoppel===true?{}:data);
    return ok?Response.json({ok}):fout("Opslaan mislukt.");
  } catch {return fout("Opslaan mislukt.")}
}
