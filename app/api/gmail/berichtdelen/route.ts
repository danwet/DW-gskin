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

function previewSoort(mime: string, naam = "") {
  if (/^image\/(png|jpeg|gif|webp)$/i.test(mime)) return "image";
  // Gmail levert sommige PDF-bijlagen als application/octet-stream; het
  // bestand heeft dan nog steeds een .pdf-naam en moet gewoon te bekijken zijn.
  if (mime === "application/pdf" || /\.pdf$/i.test(naam)) return "pdf";
  if (mime === "text/plain") return "text";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || /\.docx$/i.test(naam)) return "docx";
  return null;
}

type Bericht = { id: string; threadId?: string; payload: Part };

function htmlInBericht(part: Part): string {
  if (part.mimeType?.toLowerCase() === "text/html" && part.body?.data) {
    return Buffer.from(part.body.data,"base64url").toString("utf8").toLowerCase();
  }
  return (part.parts ?? []).map(htmlInBericht).join("\n");
}

function vermeldDelen(bericht: Bericht, messageId: string) {
  const html = htmlInBericht(bericht.payload);
  return files(bericht.payload).map(p => {
    const header = (name: string) => p.headers?.find(h => h.name.toLowerCase() === name)?.value;
    const cid = header("content-id")?.trim().replace(/^<|>$/g, "");
    const mime = p.mimeType?.toLowerCase() ?? "";
    const preview = previewSoort(mime,p.filename);
    const explicieteBijlage = /^attachment\b/i.test(header("content-disposition") ?? "");
    const ingesloten = !!cid && (html.includes(`cid:${cid.toLowerCase()}`) ||
      html.includes(`cid:${encodeURIComponent(cid).toLowerCase()}`));
    const inline = !explicieteBijlage && (!p.filename || (mime.startsWith("image/") && ingesloten));
    return { name: p.filename || "bijlage", part: p.partId ?? "", messageId, cid, preview, inline };
  });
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
  const message: Bericht = await response.json();
  const partId = params.get("part");
  if (partId === null) {
    const delen = vermeldDelen(message,id);
    if (params.get("gesprek") === "1" && message.threadId) {
      const threadUrl = "https://gmail.googleapis.com/gmail/v1/users/me/threads/" + encodeURIComponent(message.threadId);
      const thread = await fetch(threadUrl + "?format=full", {headers,cache:"no-store"}).catch(()=>null);
      if (thread?.ok) {
        const {messages = []}: {messages?: Bericht[]} = await thread.json();
        for (const ander of messages) {
          if (ander.id !== id && ander.payload) delen.push(...vermeldDelen(ander,ander.id).filter(p=>!p.inline));
        }
      } else if (!delen.some(p=>!p.inline)) {
        return new Response(null,{status:502});
      }
    }
    return Response.json(delen,{headers:{"Cache-Control":"private, no-store"}});
  }
  const part = files(message.payload).find(p => (p.partId ?? "") === partId);
  if (!part) return new Response(null, {status:404});
  const mime = part.mimeType?.toLowerCase() ?? "";
  const soort = previewSoort(mime,part.filename);
  const preview = params.get("preview") === "1";
  if (preview && !soort) return new Response(null, {status:415});
  let bytes = part.body?.data;
  if (!bytes && part.body?.attachmentId) {
    const download = await fetch(url + "/attachments/" + encodeURIComponent(part.body.attachmentId), {headers, cache:"no-store"});
    if (!download.ok) return new Response(null, {status:download.status});
    bytes = (await download.json()).data;
  }
  if (!bytes) return new Response(null, {status:404});
  return new Response(new Uint8Array(Buffer.from(bytes,"base64url")), {headers:{
    "Content-Type": preview && soort !== "docx" || soort === "image" ? mime : "application/octet-stream",
    "Content-Disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(part.filename || "bijlage")}`,
    "Cache-Control":"private, max-age=900","X-Content-Type-Options":"nosniff"
  }});
}
