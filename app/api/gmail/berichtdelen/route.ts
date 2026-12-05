import { sessionUser, unauthorized } from "@/lib/api-auth";
import { getGmailRefreshToken } from "@/lib/gmail/connection";
import { refreshGoogleAccessToken } from "@/lib/google-token";

type Part = {
  partId?: string; filename?: string; mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; data?: string }; parts?: Part[];
};

function files(part: Part): Part[] {
  return [
    ...((part.filename || part.headers?.some(h => h.name.toLowerCase() === "content-id")) && (part.body?.attachmentId || part.body?.data) ? [part] : []),
    ...(part.parts ?? []).flatMap(files),
  ];
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  if (!id) return new Response(null, { status: 400 });
  const refresh = await getGmailRefreshToken(user.id);
  const token = refresh && await refreshGoogleAccessToken(refresh);
  if (!token) return new Response(null, { status: 409 });
  const url = "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + encodeURIComponent(id);
  const headers = { Authorization: "Bearer " + token.access_token };
  const response = await fetch(url + "?format=full", { headers, cache: "no-store" });
  if (!response.ok) return new Response(null, { status: response.status });
  const message: {payload: Part} = await response.json();
  const parts = files(message.payload);
  const partId = params.get("part");
  if (partId === null) return Response.json(parts.map(p => {
    const header = (name: string) => p.headers?.find(h => h.name.toLowerCase() === name)?.value;
    const cid = header("content-id")?.trim().replace(/^<|>$/g, "");
    return { name: p.filename || "bijlage", part: p.partId ?? "", cid, inline: Boolean(cid || /^inline/i.test(header("content-disposition") ?? "")) };
  }), {headers: {"Cache-Control":"private, no-store"}});
  const part = parts.find(p => (p.partId ?? "") === partId);
  if (!part) return new Response(null, {status:404});
  let bytes = part.body?.data;
  if (!bytes && part.body?.attachmentId) {
    const download = await fetch(url + "/attachments/" + encodeURIComponent(part.body.attachmentId), {headers, cache:"no-store"});
    if (!download.ok) return new Response(null, {status:download.status});
    bytes = (await download.json()).data;
  }
  if (!bytes) return new Response(null, {status:404});
  const image = /^image\/(png|jpeg|gif|webp)$/i.test(part.mimeType ?? "");
  return new Response(new Uint8Array(Buffer.from(bytes,"base64url")), {headers:{
    "Content-Type": image ? part.mimeType! : "application/octet-stream",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(part.filename || "bijlage")}`,
    "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"
  }});
}
