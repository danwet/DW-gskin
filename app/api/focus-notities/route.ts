import { isHoofdEigenaar } from "@/lib/eigenaar";
import { serverMemoGrant,workBridgeConfig } from "@/lib/work-web-bridge-server";
import { cookies } from "next/headers";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { NOTES_PATH, NOTES_STATE_COOKIE, NOTES_GRANT_HEADER, NOTES_HANDOFF_HEADER, NotesError, notesConfigured, pickerState, pickerCallback, redeemNotes, notesSession, getNote, createNote, updateNote, resolveNote, replaceNote,redesignNote,redesignRecipeColumns, listNotes, resolveCreationReceipt, exportNotePdf } from "@/lib/focus-notities";
export const dynamic="force-dynamic";
export const maxDuration=60;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
const error=(e:unknown)=>e instanceof NotesError?json({error:e.message,...(e.code?{code:e.code}:e.status===401?{code:"not-connected"}:{}),...(e.applied?{applied:e.applied}:{})},e.status):json({error:"Google Notities kon de bewerking niet bevestigen."},503);
const redirect=(url:string)=>new Response(null,{status:303,headers:{Location:url,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
// Only the signed-in primary owner can use the private Mac bridge. No grant
// is returned in a web response, retained in a cookie, or stored in database.
async function grantForReadEdit(req:Request,user:{id:string;email:string}):Promise<string|Response>{
 const native=req.headers.get(NOTES_GRANT_HEADER);if(native)return native;
 if(!isHoofdEigenaar(user.email))return json({error:"Geen toegang tot Memo’s."},403);
 const result=await serverMemoGrant(req,workBridgeConfig(),user.email);
 if(result.ok)return result.grant;
 return result.code==="not-connected"?json({error:"Koppel Google Docs in Focus voor Mac.",code:result.code},403):result.code==="forbidden"?json({error:"Verzoek geweigerd."},403):json({error:"Focus voor Mac moet online, aangemeld en ontgrendeld zijn om je memo’s te openen.",code:result.code},503);
}
export async function GET(req:Request){
  const url=new URL(req.url),p=url.searchParams,user=await sessionUser();
  if(!user){if(p.has("connect")){const login=new URL("/login",url.origin);login.searchParams.set("redirect",NOTES_PATH+url.search);return redirect(login.href)}return unauthorized()}
  try{
    if(p.has("connect")){const v=pickerState(user,Number(p.get("port")),p.get("koppeling")??"",url.origin);(await cookies()).set(NOTES_STATE_COOKIE,v.cookie,{httpOnly:true,secure:true,sameSite:"lax",maxAge:600,path:NOTES_PATH});return redirect(v.url)}
    if(p.has("code")||p.has("error")){const jar=await cookies(),stored=jar.get(NOTES_STATE_COOKIE)?.value??"";jar.set(NOTES_STATE_COOKIE,"",{path:NOTES_PATH,maxAge:0,secure:true});if(p.has("error"))return json({error:"Google mapselectie geannuleerd. Ga terug naar Focus."},400);const back=await pickerCallback(user,url.origin,stored,p.get("state")??"",p.get("code")??"",p.get("picked_file_ids")??"");return redirect(back)}
    if(p.has("list")&&(p.get("list")!=="1"||p.has("id")||p.getAll("list").length>1||p.getAll("pageToken").length>1))return json({error:"Ongeldige notitielijst-opdracht."},400);
    if(p.has("pdf")&&(p.get("pdf")!=="1"||p.getAll("pdf").length!==1||p.getAll("id").length!==1||[...p.keys()].some(k=>k!=="id"&&k!=="pdf")))return json({error:"Ongeldige PDF-opdracht."},400);
    const grantResult=await grantForReadEdit(req,user);if(grantResult instanceof Response)return grantResult;const grant=grantResult;
    if(p.has("pdf")){const s=await notesSession(user,grant),pdf=await exportNotePdf(s,p.get("id")??"");let offset=0;const stream=new ReadableStream<Uint8Array>({pull(controller){if(offset>=pdf.bytes.length){controller.close();return}const chunk=pdf.bytes.subarray(offset,Math.min(offset+64*1024,pdf.bytes.length));offset+=chunk.length;controller.enqueue(chunk);}});return new Response(stream,{headers:{"Content-Type":"application/pdf","Content-Disposition":pdf.header,"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"}})}
    if(p.has("list")){const s=await notesSession(user,grant);return json(await listNotes(s,p.get("pageToken")??undefined))}
    if(!p.has("id")){if(!grant)return json({configured:notesConfigured(),connected:false});try{const s=await notesSession(user,grant);return json({configured:true,connected:true,folder:s.folder})}catch(e){return json({configured:notesConfigured(),connected:false,error:e instanceof NotesError?e.message:"Google Notities is niet bereikbaar."})}}
    const s=await notesSession(user,grant);return json({document:await getNote(s,p.get("id")??"")});
  }catch(e){return error(e)}
}
export async function POST(req:Request){const user=await sessionUser();if(!user)return unauthorized();if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return json({error:"Verwacht een JSON-opdracht."},415);try{const body=await req.json();if(body?.action==="connect-finish"){const r=await redeemNotes(user,req.headers.get(NOTES_HANDOFF_HEADER)??"",body.state);const response=json({configured:true,connected:true,folder:r.folder});response.headers.set(NOTES_GRANT_HEADER,r.grant);return response}const s=await notesSession(user,req.headers.get(NOTES_GRANT_HEADER)??"");if(body?.action==="resolve")return json({document:await resolveNote(s,body.title,fetch,body.allowTopic===true)});const outcome=body?.action==="receipt"?await resolveCreationReceipt(s,body.title,body.subtitle??"",body.blocks,body.requestId,body.researchAt,undefined,body.design,body.designSpec):body?.action==="redesign"?await (body.recipeColumns===true?redesignRecipeColumns(s,body.id,body.revisionId,body.title,body.subtitle??"",body.blocks,body.expectedDate,body.designSpec):redesignNote(s,body.id,body.revisionId,body.title,body.subtitle??"",body.blocks,body.expectedDate,body.designSpec)):body?.action==="replace"?await replaceNote(s,body.id,body.revisionId,body.expectedTitle,body.title,body.subtitle??"",body.blocks,body.researchAt,undefined,body.design,body.designSpec,body.expectedDate):await createNote(s,body.title,body.subtitle??"",body.blocks,body.requestId,body.researchAt,undefined,body.design,body.designSpec);const {designApplied,designSpecApplied,...document}=outcome;return json({document,...(designApplied?{designApplied}:{}),...(designSpecApplied?{designSpecApplied}:{})});}catch(e){return error(e)}}
export async function PATCH(req:Request){const user=await sessionUser();if(!user)return unauthorized();if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return json({error:"Verwacht een JSON-opdracht."},415);try{const body=await req.json();const grant=await grantForReadEdit(req,user);if(grant instanceof Response)return grant;const s=await notesSession(user,grant);return json({document:await updateNote(s,body.id,body.revisionId,body.blocks)});}catch(e){return error(e)}}
