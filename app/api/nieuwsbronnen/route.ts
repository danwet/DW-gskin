import { sessionUser, unauthorized } from "@/lib/api-auth";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";
import { z } from "zod/v4";
import { resolve4 } from "node:dns/promises";
import { artikelTekst } from "@/lib/nieuwsartikel";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";

export const dynamic = "force-dynamic";
const adres = z.string().max(2048).url().refine(value => {
  const u = new URL(value);
  return u.protocol === "https:" && !u.port && !u.username && !u.password &&
    !isIP(u.hostname) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname);
});
const lijst = z.array(z.object({
  naam:z.string().trim().min(1).max(100), url:adres, tab:z.enum(["Nieuws","Media"]),
})).max(30).refine(a => new Set(a.map(b=>b.url)).size === a.length);
const sleutel = (id:string) => "nieuwsbronnen:"+id;

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const doc = await supabaseReadJson("dw_user_state","user_id",sleutel(user.id));
  const parsed = lijst.safeParse(doc.ok ? doc.value ?? [] : null);
  return parsed.success ? Response.json(parsed.data) : Response.json({error:"Bronnen niet beschikbaar."},{status:503});
}

export async function PUT(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = lijst.safeParse(await req.json().catch(()=>null));
  if (!parsed.success) return Response.json({error:"Controleer de bronadressen."},{status:400});
  const ok = await supabaseWriteJson("dw_user_state","user_id",sleutel(user.id),parsed.data);
  return Response.json({ok},{status:ok ? 200 : 503});
}

// Alleen publieke IPv4-adressen. Verbind met het gecontroleerde adres, ook na een redirect.
const uitgesloten = new BlockList();
for (const subnet of ["0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16",
  "172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.88.99.0/24","192.168.0.0/16",
  "198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","224.0.0.0/3"]) {
  const [ip,bits] = subnet.split("/");
  uitgesloten.addSubnet(ip,Number(bits));
}

async function ophalen(url:string, signal:AbortSignal, artikel=false, stap=0):Promise<{url:string;xml:string}> {
  if (stap>3 || !adres.safeParse(url).success) throw Error();
  const u = new URL(url);
  const ip = (await resolve4(u.hostname)).find(a=>!uitgesloten.check(a));
  if (!ip) throw Error();
  return new Promise((resolve,reject)=>{
    get({hostname:ip, servername:u.hostname, path:u.pathname+u.search, agent:false, signal,
      headers:{host:u.hostname, "user-agent":"Gskin RSS/1.0",accept:artikel?"text/html":"application/rss+xml, application/atom+xml, application/xml, text/xml"}},
    res=>{
      res.on("error",reject);
      if ([301,302,303,307,308].includes(res.statusCode ?? 0) && res.headers.location) {
        res.destroy();
        try { resolve(ophalen(new URL(res.headers.location,u).href,signal,artikel,stap+1)); } catch { reject(); }
        return;
      }
      if (res.statusCode!==200) {res.destroy(); reject(); return;}
      const chunks:Buffer[] = [];
      let size=0;
      res.on("data",(chunk:Buffer)=>{
        if ((size+=chunk.length)>(artikel ? 2_000_000 : 8_000_000)) {res.destroy(); reject(); return;}
        chunks.push(chunk);
      });
      res.on("end",()=>{
        const xml=Buffer.concat(chunks).toString("utf8");
        if (artikel ? !/text\/html/i.test(res.headers["content-type"] ?? "") : !/<(?:rss|feed|rdf:RDF)\b/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) reject();
        else resolve({url,xml});
      });
    }).on("error",reject);
  });
}

// De browser leest de XML als gegevens. Geen cookies of tokens doorsturen.
export async function POST(req: Request) {
  if (!await sessionUser()) return unauthorized();
  const body = await req.json().catch(()=>null);
  const parsed = adres.safeParse(body?.url);
  if (!parsed.success) return Response.json({error:"Gebruik een openbaar HTTPS-feedadres."},{status:400});
  try {
    const signal = AbortSignal.timeout(9000);
    const data = await Promise.race([ophalen(parsed.data,signal,body.artikel===true),new Promise<never>((_,reject)=>
      signal.addEventListener("abort",()=>reject(),{once:true}))]);
    if (body.artikel===true) return Response.json({blokken:artikelTekst(data.xml)},{headers:{"Cache-Control":"private, max-age=300"}});
    return Response.json(data,{headers:{"Cache-Control":"private, no-store"}});
  } catch {
    return Response.json({error:"Geen leesbare RSS- of Atom-feed gevonden. Controleer het adres of probeer het later opnieuw."},{status:422});
  }
}
