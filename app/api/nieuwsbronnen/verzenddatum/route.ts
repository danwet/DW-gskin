import { sessionUser, unauthorized } from "@/lib/api-auth";
import { gmailRefreshTokenState, resolveGmailConnection } from "@/lib/gmail/connection";
import { refreshGoogleAccessToken } from "@/lib/google-token";

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^[a-z0-9_-]{1,128}$/i.test(id)) return new Response(null,{status:400});
  try {
    const verbinding = await resolveGmailConnection(user.id,user.email);
    const sleutel = verbinding && await gmailRefreshTokenState(verbinding.userId);
    const token = sleutel?.ok && await refreshGoogleAccessToken(sleutel.token);
    if (!token) return new Response(null,{status:409});
    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/"+id+
      "?format=metadata&metadataHeaders=Date&fields=payload(headers)",{
      headers:{Authorization:"Bearer "+token.access_token},signal:AbortSignal.timeout(6000),cache:"no-store",
    });
    if (!r.ok) return new Response(null,{status:502});
    const bericht = await r.json();
    const datum = Date.parse(bericht.payload?.headers?.find((h:{name:string})=>h.name.toLowerCase()==="date")?.value);
    return Response.json({datum:Number.isFinite(datum)?datum:null},{headers:{"Cache-Control":"private, max-age=86400"}});
  } catch {
    return new Response(null,{status:503});
  }
}
