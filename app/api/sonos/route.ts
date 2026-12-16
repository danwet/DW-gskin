import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { bedienSonos, sonosActie, sonosConfig, SonosFout, sonosStatus, verbindSonos } from "@/lib/sonos";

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
    login.searchParams.set("redirect", "/api/sonos?connect=1");
    return Response.redirect(login, 303);
  }
  const config = sonosConfig();
  if (params.has("connect")) {
    if (!config) return antwoord({ error: "Sonos is nog niet ingesteld op de Gskin-server." }, 503);
    if (url.origin !== new URL(config.redirect).origin) return Response.redirect(config.redirect + "?connect=1", 303);
    const state = randomBytes(24).toString("base64url");
    (await cookies()).set(cookie, user.id + ":" + state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: pad });
    const query = new URLSearchParams({ client_id: config.client, response_type: "code", state,
      scope: "playback-control-all", redirect_uri: config.redirect });
    return Response.redirect("https://api.sonos.com/login/v3/oauth?" + query, 303);
  }
  if (params.has("code") || params.has("error")) {
    const jar = await cookies();
    const verwacht = jar.get(cookie)?.value;
    jar.set(cookie, "", { maxAge: 0, path: pad, secure: true });
    const state = params.get("state"), code = params.get("code");
    let status = "fout";
    if (config && code && state && verwacht === user.id + ":" + state && url.origin === new URL(config.redirect).origin) {
      try { await verbindSonos(user.id, code, config.redirect); status = "ok"; } catch { /* Geef geen OAuth-details door. */ }
    }
    return Response.redirect(new URL("/instellingen?sonos=" + status, url.origin), 303);
  }
  try { return antwoord(await sonosStatus(user.id, params.has("speakers"), params.get("huis"))); }
  catch (reden) { return fout(reden); }
}

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return antwoord({ error: "Verwacht een JSON-opdracht." }, 415);
  const actie = sonosActie.safeParse(await req.json().catch(() => null));
  if (!actie.success) return antwoord({ error: "Ongeldige Sonos-opdracht." }, 400);
  try { await bedienSonos(user.id, actie.data); return antwoord({ ok: true }); }
  catch (reden) { return fout(reden); }
}
