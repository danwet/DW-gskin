import { randomBytes } from "node:crypto";
import { encryptSecret, decryptSecret } from "@/lib/token-crypto";
import { cookies } from "next/headers";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { bedienSonos, sonosActie, sonosConfig, SonosFout, sonosStatus, sonosLokaleSelectie, verbindSonos, metLokaleSonos } from "@/lib/sonos";

const cookie = "gskin_sonos_state";
const pad = "/api/sonos";
const antwoord = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fout = (reden: unknown) => reden instanceof SonosFout
  ? antwoord({ error: reden.message }, reden.status)
  : antwoord({ error: "Sonos kon niet worden bereikt." }, 503);

export async function GET(req: Request) {
  const url = new URL(req.url);
  const params = url.searchParams;
  const user = await sessionUser();
  if (!user) {
    if (!params.has("connect")) return unauthorized();
    const login = new URL("/login", url.origin);
    login.searchParams.set("redirect", "/api/sonos?" + params.toString());
    return Response.redirect(login, 303);
  }
  const config = sonosConfig();
  if (params.has("connect")) {
    const port = Number(params.get("port"));
    const koppeling = params.get("koppeling") ?? "";
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[A-Za-z0-9_-]{43}$/.test(koppeling))
      return antwoord({error:"Koppel Sonos vanuit de Mac-app."},400);
    if (!config) return antwoord({ error: "Sonos is nog niet ingesteld op de Gskin-server." }, 503);
    if (url.origin !== new URL(config.redirect).origin) return Response.redirect(config.redirect + "?" + params.toString(), 303);
    const state = randomBytes(24).toString("base64url");
    (await cookies()).set(cookie, encryptSecret(JSON.stringify({id:user.id,state,port,koppeling})), { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: pad });
    const query = new URLSearchParams({ client_id: config.client, response_type: "code", state,
      scope: "playback-control-all", redirect_uri: config.redirect });
    return Response.redirect("https://api.sonos.com/login/v3/oauth?" + query, 303);
  }
  if (params.has("code") || params.has("error")) {
    const jar = await cookies();
    const verwacht = jar.get(cookie)?.value;
    jar.set(cookie, "", { maxAge: 0, path: pad, secure: true });
    const state = params.get("state"), code = params.get("code");
    try {
      const lokaal = JSON.parse(decryptSecret(verwacht ?? ""));
      if (!config || !code || !state || lokaal.id !== user.id || lokaal.state !== state || url.origin !== new URL(config.redirect).origin)
        throw new Error();
      const {pakket,fout: koppelFout} = await metLokaleSonos(user.id,"leeg",()=>verbindSonos(user.id,code,config.redirect));
      if (koppelFout || !pakket) throw new Error();
      const terug = new URL("http://127.0.0.1:"+lokaal.port+"/native/sonos-terug");
      terug.searchParams.set("state",lokaal.koppeling);
      terug.searchParams.set("code",pakket);
      return new Response(null,{status:303,headers:{Location:terug.href,"Referrer-Policy":"no-referrer","Cache-Control":"no-store"}});
    } catch { return antwoord({error:"Sonos koppelen mislukt. Probeer opnieuw vanuit Gskin."},400); }
  }
  const lokaal = req.headers.get("x-gskin-sonos");
  if (!lokaal) return antwoord({configured:false,verbonden:false});
  try {
    const {resultaat,pakket,fout: reden} = await metLokaleSonos(user.id,lokaal,async()=>{
      if (params.has("keuze")) return sonosLokaleSelectie(user.id);
      return sonosStatus(user.id,params.has("speakers"),params.get("huis"));
    });
    const reactie = reden ? fout(reden) : antwoord(resultaat);
    if (pakket) reactie.headers.set("x-gskin-sonos",pakket);
    return reactie;
  }
  catch (reden) { return fout(reden); }
}

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return antwoord({ error: "Verwacht een JSON-opdracht." }, 415);
  const actie = sonosActie.safeParse(await req.json().catch(() => null));
  if (!actie.success) return antwoord({ error: "Ongeldige Sonos-opdracht." }, 400);
  const lokaal = req.headers.get("x-gskin-sonos");
  if (!lokaal) return antwoord({error:"Sonos is alleen beschikbaar in de Mac-app."},403);
  try {
    const {pakket,fout: reden} = await metLokaleSonos(user.id,lokaal,()=>bedienSonos(user.id,actie.data));
    const reactie = reden ? fout(reden) : antwoord({ok:true});
    if (pakket) reactie.headers.set("x-gskin-sonos",pakket);
    return reactie;
  }
  catch (reden) { return fout(reden); }
}
