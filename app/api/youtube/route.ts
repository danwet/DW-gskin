import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { decryptSecret, encryptSecret } from "@/lib/token-crypto";
import { refreshGoogleAccessToken } from "@/lib/google-token";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";
import type { Artikel } from "@/lib/media";
import { abonnementen, filterShorts, mediaVideos, recenteVideos, vulVideoDuren } from "@/lib/youtube";
import { aanbevelingenVoorProfiel } from "@/lib/youtube-aanbevelingen";
import { focusBronnen, leegProfiel, recenteFocus, verdeel, type FocusStem, type Kijkmodus, type Kijkprofiel } from "@/lib/youtube-leren";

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
    const stem = ruw as { stem?: unknown; titel?: unknown; kanaal?: unknown };
    if (stem.stem !== "like" && stem.stem !== "dislike") continue;
    uit[videoId] = {
      stem: stem.stem,
      titel: typeof stem.titel === "string" ? stem.titel : "",
      kanaal: typeof stem.kanaal === "string" ? stem.kanaal : "",
    };
  }
  return uit;
}

async function lees(id:string) {
  const doc=await supabaseReadJson("dw_user_state","user_id",sleutel(id));
  if(!doc.ok) throw Error();
  return doc.value && Object.keys(doc.value).length ? verbinding.parse(doc.value) : null;
}

export async function GET(req:Request) {
  const user=await sessionUser();
  if(!user) return unauthorized();
  const url=new URL(req.url);
  const params=url.searchParams;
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
    const token=await refreshGoogleAccessToken(decryptSecret(data.token));
    if(!token) return fout("Koppel YouTube opnieuw via Account.");
    const modus: Kijkmodus = params.get("modus") === "focus" ? "focus" : "standaard";
    // YouTube toont uitsluitend de abonnementen, chronologisch op nieuwste video.
    if (videos && modus !== "focus") {
      const items = await filterShorts(await vulVideoDuren(token.access_token, await mediaVideos(token.access_token, data.keuze, data.handmatig)));
      return Response.json(items.sort((a, b) => b.datum - a.datum), {headers:{"Cache-Control":"private, no-store"}});
    }
    // Video's ordenen op wat Daniel vaker afkijkt (kanalen en onderwerpen).
    const kijkdoc=videos ? await supabaseReadJson("dw_user_state","user_id","youtube-kijkgedrag:"+user.id) : {ok:false as const};
    const kijkprofiel=videos && kijkdoc.ok && kijkdoc.value && typeof kijkdoc.value==="object"
      ? (kijkdoc.value as Kijkprofiel) : leegProfiel;
    const stemdoc=videos && modus==="focus"
      ? await supabaseReadJson("dw_user_state","user_id","youtube-stemmen:"+user.id)
      : {ok:false as const};
    const stemmen=stemdoc.ok ? leesStemmen(stemdoc.value) : {};
    const bekeken = new Set(Object.keys(kijkprofiel.gekeken ?? {}));
    const resultaat=videos ? await (async () => {
      const kanaalIds = data.keuze.length ? data.keuze : (await abonnementen(token.access_token)).map(kanaal => kanaal.id);
      const abonnementIds = new Set(kanaalIds);
      const [eigenRuw, aanbevolenRuw] = await Promise.all([
        recenteVideos(token.access_token, kanaalIds),
        modus === "focus"
          ? aanbevelingenVoorProfiel(user.id,token.access_token,kijkprofiel,stemmen).catch(() => [])
          : Promise.resolve([]),
      ]);
      const dagMs = 86_400_000;
      const nu = Date.now();
      // Focus is een Ontdek-lijst: een video die je langer dan 24 uur geleden
      // bekeek, mag niet steeds terugkomen. Recent bekeken video's blijven nog
      // even staan (bijv. om verder te kijken).
      const teOudBekeken = (item: { youtube?: string }) => {
        const tijd = Date.parse(kijkprofiel.gekeken?.[item.youtube ?? ""] ?? "");
        return Number.isFinite(tijd) && nu - tijd >= dagMs;
      };
      const eigen = modus === "focus" ? eigenRuw.filter(item => !teOudBekeken(item)) : eigenRuw;
      const eigenIds = new Set(eigen.map(item => item.youtube ?? item.link));
      const aanbevolen = aanbevolenRuw.filter(item =>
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
      {gekoppeld:true,automatisch:!data.handmatig && !data.keuze.length,keuze:data.keuze,kanalen:await abonnementen(token.access_token)};
    return Response.json(videos ? await filterShorts(await vulVideoDuren(token.access_token, resultaat as Artikel[])) : resultaat,{headers:{"Cache-Control":"private, no-store"}});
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
