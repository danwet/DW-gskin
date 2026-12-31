import "server-only";
import {parseMemoDesignSpec,decodeMemoDesignSpec,encodeMemoDesignSpec,memoDesignStyles,memoPaperColor,memoBlockRole,type MemoDesignSpec} from "./memo-design";
import { createHash, randomBytes } from "node:crypto";
import { encryptSecret, decryptSecret } from "./token-crypto";
import { refreshGoogleAccessToken } from "./google-token";

// Google-hosted OnePick grants access to the selected folder and app-created
// files. No calendar token, Drive-wide scope, browser token or database needed.
export const NOTES_SCOPE="https://www.googleapis.com/auth/drive.file";
export const NOTES_PATH="/api/focus-notities";
export const NOTES_STATE_COOKIE="focus_notes_picker_state";
export const NOTES_GRANT_HEADER="x-focus-notes-grant";
export const NOTES_HANDOFF_HEADER="x-focus-notes-handoff";
const DRIVE="https://www.googleapis.com/drive/v3";
const DOCS="https://docs.googleapis.com/v1/documents";
const FOLDER="application/vnd.google-apps.folder", NOTE="application/vnd.google-apps.document";
const FILE_FIELDS="id,name,mimeType,parents,ownedByMe,shared,trashed,isAppAuthorized,capabilities(canAddChildren,canEdit,canDownload,canTrash),appProperties";
export type NotesOwner={id:string;email:string};
export type NotesFolder={id:string;name:string;url:string};
export type NotesMedia={fileUrl:string;sourcePage:string;creator:string;license:string;licenseUrl:string;width:number;height:number;alt:string};
export type NotesBlock={kind:"title"|"subtitle"|"date"|"heading"|"subheading"|"paragraph"|"divider"|"source"|"image";text:string;url?:string;media?:NotesMedia};
export type RecipeColumns={ingredientsStart:number;preparationStart:number;endExclusive:number;leftPt:number;rightPt:number;leftFontPt:number;rightFontPt:number};
export type NotesDocument={id:string;title:string;body:string;blocks:NotesBlock[];revisionId:string;url:string;contentWidthPt?:number;recipeColumns?:RecipeColumns;designApplied?:NotesDesign;designSpecApplied?:MemoDesignSpec};
export class NotesError extends Error{constructor(public status:number,message:string,public code?:string,public applied?:"body"|"rename"|"unknown"){super(message)}}
function fail(status:number,message:string):never{throw new NotesError(status,message)}
export const notesConfigured=()=>Boolean(process.env.AUTH_GOOGLE_ID&&process.env.AUTH_GOOGLE_SECRET&&process.env.AUTH_SECRET);
export const idOK=(id:unknown):id is string=>typeof id==="string"&&/^[A-Za-z0-9_-]{10,200}$/.test(id);
export const nonceOK=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{43}$/.test(v);
const titleOK=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0&&v.length<=120&&!/[\x00-\x1f\x7f]/.test(v);
const bodyOK=(v:unknown):v is string=>typeof v==="string"&&v.length<=50000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uE000-\uF8FF]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const requestOK=(v:unknown):v is string=>typeof v==="string"&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(v);
const ownerKey=(o:NotesOwner)=>createHash("sha256").update(o.id).digest("hex");
const email=(v:string)=>v.trim().toLowerCase();
const folderURL=(id:string)=>`https://drive.google.com/drive/folders/${id}`;
const docURL=(id:string)=>`https://docs.google.com/document/d/${id}/edit`;
const escaped=(v:string)=>v.replace(/\\/g,"\\\\").replace(/'/g,"\\'");
const tagged=(o:NotesOwner)=>`appProperties has { key='focusNoteOwner' and value='${ownerKey(o)}' } and appProperties has { key='focusNoteKind' and value='note-v1' }`;
const scopesOK=(s:unknown)=>typeof s==="string"&&s.trim().split(/\s+/).length===1&&s.trim()===NOTES_SCOPE;
export function notesRedirect(origin:string){const url=new URL(process.env.FOCUS_NOTITIES_REDIRECT_URI||NOTES_PATH,origin);if(url.protocol!=="https:"||url.pathname!==NOTES_PATH||url.search||url.hash)fail(503,"Google Notities callback is niet ingesteld.");return url.href;}
export function pickerState(o:NotesOwner,port:number,macState:string,origin:string){
  if(!notesConfigured()||!Number.isInteger(port)||port<1024||port>65535||!nonceOK(macState))fail(400,"Kies een map vanuit Focus op je Mac.");
  const state=randomBytes(32).toString("base64url"),verifier=randomBytes(32).toString("base64url"),redirect=notesRedirect(origin);
  if(new URL(redirect).origin!==origin)fail(503,"Open Focus via de ingestelde server.");
  const params=new URLSearchParams({client_id:process.env.AUTH_GOOGLE_ID!,redirect_uri:redirect,response_type:"code",scope:NOTES_SCOPE,access_type:"offline",include_granted_scopes:"false",prompt:"consent",trigger_onepick:"true",allow_folder_selection:"true",mimetypes:FOLDER,login_hint:o.email,state,code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256"});
  return {url:`https://accounts.google.com/o/oauth2/v2/auth?${params}`,cookie:encryptSecret(JSON.stringify({kind:"focus-notes-picker-v1",owner:o.id,email:email(o.email),state,verifier,redirect,port,macState,expires:Date.now()+600000}))};
}
function unpack<T>(v:string,message:string):T{try{return JSON.parse(decryptSecret(v)) as T}catch{return fail(403,message)}}
type Picker={kind:string;owner:string;email:string;state:string;verifier:string;redirect:string;port:number;macState:string;expires:number};
type Grant={kind:"focus-notes-v1";owner:string;email:string;folderId:string;refreshToken:string};
type Handoff={kind:"focus-notes-handoff-v1";owner:string;email:string;folderId:string;refreshToken:string;state:string;expires:number};
function grantValid(v:Grant|Handoff,o:NotesOwner){return v&&v.owner===o.id&&v.email===email(o.email)&&idOK(v.folderId)&&typeof v.refreshToken==="string"&&v.refreshToken.length>0&&v.refreshToken.length<8192}
export function openGrant(encrypted:string,o:NotesOwner):Grant{if(!encrypted||encrypted.length>30000)fail(403,"Koppel eerst een eigen Google Drive-map vanuit Focus op je Mac.");const g=unpack<Grant>(encrypted,"Ongeldige Google Notities-koppeling.");if(g.kind!=="focus-notes-v1"||!grantValid(g,o))fail(403,"Deze Google Notities-koppeling hoort niet bij dit Focus-account.");return g;}
// Limit every network request to the fixed Google service and return no raw
// provider error payload, access token or unrelated file metadata to the UI.
async function google(url:string,token:string,init:RequestInit={},fetcher:typeof fetch=fetch):Promise<any>{
  let r:Response;try{r=await fetcher(url,{...init,headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json",...init.headers},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)})}catch{return fail(503,"Google Drive of Docs is tijdelijk niet bereikbaar.")}
  const text=await r.text();if(text.length>1000000)fail(413,"De notitie is te groot om veilig in Focus te openen.");let data:any;try{data=JSON.parse(text)}catch{return fail(502,"Google gaf geen bruikbaar antwoord.")}
  if(!r.ok){const code=JSON.stringify(data?.error??{}).toLowerCase();if(r.status===401||code.includes("insufficient authentication")||code.includes("access_token_scope_insufficient"))fail(401,"Google Notities opnieuw koppelen; de toestemming ontbreekt of is verlopen.");if(code.includes("service_disabled")||code.includes("accessnotconfigured")||code.includes("has not been used")||code.includes("is disabled"))fail(503,"Google Drive API, Google Docs API of Google Picker API is nog niet ingeschakeld.");if(r.status===429||r.status===403&&/(?:ratelimitexceeded|userratelimitexceeded|quotaexceeded|resource_exhausted)/.test(code))throw new NotesError(429,"De tijdelijke Google-verzoeklimiet is bereikt. Probeer later opnieuw.","provider-rate-limited");if(r.status===404)throw new NotesError(404,"Deze Google-bron kon niet worden gevonden.","provider-not-found");if(r.status===403)fail(403,"Geen toegang tot deze geselecteerde map of Focus-notitie.");if(r.status===409||r.status===412)fail(409,"De notitie is intussen gewijzigd. Open deze opnieuw.");if(r.status===400)fail(409,"Google kon de wijziging niet bevestigen. Open de notitie opnieuw.");fail(502,"Google bevestigde de bewerking niet.");}return data;
}
async function file(token:string,id:string,fetcher:typeof fetch){if(!idOK(id))fail(400,"Ongeldige notitie of map.");return google(`${DRIVE}/files/${id}?fields=${encodeURIComponent(FILE_FIELDS)}`,token,{},fetcher)}
export async function folder(token:string,id:string,fetcher:typeof fetch=fetch):Promise<NotesFolder>{let f:any;try{f=await file(token,id,fetcher)}catch(e){if(e instanceof NotesError&&e.code==="provider-not-found")throw new NotesError(403,"De gekoppelde Google Drive-map is niet meer beschikbaar. Koppel Google Docs opnieuw.","not-connected");throw e}if(f.id!==id||f.mimeType!==FOLDER||f.ownedByMe!==true||f.shared===true||f.trashed===true||f.isAppAuthorized!==true||f.capabilities?.canAddChildren!==true||typeof f.name!=="string")fail(403,"Kies een eigen, niet-gedeelde Drive-map waarin Focus bestanden mag maken.");return {id,name:f.name.slice(0,200),url:folderURL(id)}}
export async function pickerCallback(o:NotesOwner,origin:string,cookie:string,state:string,code:string,picked:string,fetcher:typeof fetch=fetch){
  const p=unpack<Picker>(cookie,"Google mapselectie is verlopen.");if(p.kind!=="focus-notes-picker-v1"||p.owner!==o.id||p.email!==email(o.email)||p.state!==state||p.expires<Date.now()||p.redirect!==notesRedirect(origin)||!nonceOK(p.macState)||!nonceOK(p.verifier)||!Number.isInteger(p.port)||p.port<1024||p.port>65535||!idOK(picked)||!code||code.length>8192)fail(403,"Google mapselectie is niet eenduidig of verlopen.");
  let r:Response;try{r=await fetcher("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:process.env.AUTH_GOOGLE_ID!,client_secret:process.env.AUTH_GOOGLE_SECRET!,code,code_verifier:p.verifier,grant_type:"authorization_code",redirect_uri:p.redirect}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)})}catch{return fail(503,"Google toestemming kon niet worden verwerkt.")};
  const t=await r.json().catch(()=>null);if(!r.ok||!t||!scopesOK(t.scope)||typeof t.access_token!=="string"||typeof t.refresh_token!=="string"||!t.refresh_token||t.refresh_token.length>=8192)fail(403,"Google gaf geen aparte, beperkte Drive-bestandstoestemming. Koppel opnieuw vanuit Focus.");
  const about=await google(`${DRIVE}/about?fields=user(emailAddress)`,t.access_token,{},fetcher);if(typeof about.user?.emailAddress!=="string"||email(about.user.emailAddress)!==email(o.email))fail(403,"Kies hetzelfde Google-account als in Focus.");
  await folder(t.access_token,picked,fetcher);
  const handoff:Handoff={kind:"focus-notes-handoff-v1",owner:o.id,email:email(o.email),folderId:picked,refreshToken:t.refresh_token,state:p.macState,expires:Date.now()+90000};
  const back=new URL(`http://127.0.0.1:${p.port}/native/focus-notities-terug`);back.searchParams.set("state",p.macState);back.searchParams.set("code",encryptSecret(JSON.stringify(handoff)));return back.href;
}
async function access(g:Grant){const token=await refreshGoogleAccessToken(g.refreshToken);if(!token)return fail(401,"Google Notities opnieuw koppelen; de toestemming is verlopen.");return token.access_token;}
export async function redeemNotes(o:NotesOwner,encrypted:string,state:string){const h=unpack<Handoff>(encrypted,"Ongeldige Google mapoverdracht.");if(h.kind!=="focus-notes-handoff-v1"||!grantValid(h,o)||h.expires<Date.now()||h.state!==state||!nonceOK(state))fail(403,"Google mapoverdracht is niet geldig voor deze Focus-sessie.");const g:Grant={kind:"focus-notes-v1",owner:h.owner,email:h.email,folderId:h.folderId,refreshToken:h.refreshToken};const f=await folder(await access(g),g.folderId);return {grant:encryptSecret(JSON.stringify(g)),folder:f};}
export async function notesSession(o:NotesOwner,encrypted:string){const grant=openGrant(encrypted,o);const token=await access(grant);const selected=await folder(token,grant.folderId);return {owner:o,grant,token,folder:selected};}
export type NotesSession={owner:NotesOwner;grant:{folderId:string};token:string;folder:NotesFolder};
const noteNotFound=():never=>{throw new NotesError(404,"Ik kan de memo niet vinden. Probeer opnieuw.","memo-not-found")};
const noteAccessDenied=():never=>{throw new NotesError(403,"Je hebt geen toegang tot deze memo in de gekozen Google Drive-map.","memo-access-denied")};
function isOwnScopedNote(f:any,id:string,s:NotesSession){return f?.id===id&&f.mimeType===NOTE&&f.shared!==true&&f.ownedByMe===true&&f.isAppAuthorized===true&&f.parents?.length===1&&f.parents[0]===s.folder.id&&f.appProperties?.focusNoteOwner===ownerKey(s.owner)&&f.appProperties?.focusNoteKind==="note-v1";}
function assertNote(f:any,id:string,s:NotesSession){if(!isOwnScopedNote(f,id,s))return noteAccessDenied();if(f.trashed===true)return noteNotFound();if(f.capabilities?.canEdit!==true)return noteAccessDenied();}
async function noteProvider<T>(operation:()=>Promise<T>):Promise<T>{try{return await operation()}catch(e){if(e instanceof NotesError&&e.code==="provider-not-found")return noteNotFound();if(e instanceof NotesError&&e.status===403&&!e.code)return noteAccessDenied();throw e}}

// Metadata-only archive. Drive's per-file grant remains the authorization boundary.
// A dismissed local dashboard reminder has no bearing on the Drive listing.
export type NotesArchiveItem={id:string;title:string;url:string;createdAt:string;modifiedAt:string};
export async function listNotes(s:NotesSession,pageToken?:string,fetcher:typeof fetch=fetch):Promise<{notes:NotesArchiveItem[];nextPageToken:string|null;folderId:string;complete:boolean;verifiedTrashedIds:string[]}>{
  if(pageToken!==undefined&&(!pageToken||pageToken.length>4096||/[\x00-\x1f\x7f]/.test(pageToken)))fail(400,"Ongeldige vervolgpagina van Google Notities.");
  if(!idOK(s.folder.id)||s.grant.folderId!==s.folder.id)fail(403,"De gekozen map kon niet worden bevestigd.");
  const q=`'${s.folder.id}' in parents and mimeType='${NOTE}' and 'me' in owners and ${tagged(s.owner)}`;
  const params=new URLSearchParams({q,fields:`nextPageToken,incompleteSearch,files(${FILE_FIELDS},createdTime,modifiedTime)`,pageSize:"100",orderBy:"createdTime desc",spaces:"drive",corpora:"user"});
  if(pageToken!==undefined)params.set("pageToken",pageToken);
  const d=await google(`${DRIVE}/files?${params}`,s.token,{},fetcher);
  if(!Array.isArray(d.files)||d.files.length>100||d.incompleteSearch===true||d.nextPageToken!==undefined&&(typeof d.nextPageToken!=="string"||!d.nextPageToken||d.nextPageToken.length>4096||d.nextPageToken===pageToken))fail(502,"Google kon de notitielijst niet volledig bevestigen.");
  const notes:NotesArchiveItem[]=[];const verifiedTrashedIds:string[]=[];const seen=new Set<string>();
  for(const f of d.files){
    if(!f||!idOK(f.id)||seen.has(f.id))continue;
    if(f.trashed===true){if(f.mimeType===NOTE&&f.ownedByMe===true&&f.shared!==true&&f.isAppAuthorized===true&&f.parents?.length===1&&f.parents[0]===s.folder.id&&f.appProperties?.focusNoteOwner===ownerKey(s.owner)&&f.appProperties?.focusNoteKind==="note-v1"){seen.add(f.id);verifiedTrashedIds.push(f.id)}continue}
    try{assertNote(f,f.id,s)}catch{continue}
    if(typeof f.name!=="string"||!f.name.trim()||f.name.length>1000||/[\x00-\x1f\x7f]/.test(f.name)||typeof f.createdTime!=="string"||typeof f.modifiedTime!=="string")continue;
    const created=Date.parse(f.createdTime),modified=Date.parse(f.modifiedTime);if(!Number.isFinite(created)||!Number.isFinite(modified))continue;
    seen.add(f.id);notes.push({id:f.id,title:f.name,url:docURL(f.id),createdAt:new Date(created).toISOString(),modifiedAt:new Date(modified).toISOString()});
  }
  notes.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id));
  return {notes,nextPageToken:d.nextPageToken??null,folderId:s.folder.id,complete:pageToken===undefined&&!d.nextPageToken,verifiedTrashedIds};
}
// A PDF is exported only on explicit demand from the exact selected,
// app-authorized private Google document. No raw file URLs or wider scopes.
export const MAX_MEMO_PDF=10*1024*1024;
export function memoPdfFilename(title:string){const base=title.normalize("NFC").replace(/[\x00-\x1f\x7f\/\\:*?"<>|]/g," ").replace(/^[.\s]+|[.\s]+$/g,"").replace(/\s+/g," ").slice(0,100).replace(/\.pdf$/i,"").trim()||"Memo";const name=base+".pdf",ascii=base.normalize("NFKD").replace(/[^A-Za-z0-9 _()\-]/g,"").trim().slice(0,100)||"Memo";return {name,header:`attachment; filename="${ascii}.pdf"; filename*=UTF-8''${encodeURIComponent(name).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase())}`};}
export function validMemoPdf(bytes:Uint8Array){return bytes.length>=12&&bytes.length<=MAX_MEMO_PDF&&Buffer.from(bytes.subarray(0,5)).toString("ascii")==="%PDF-"&&Buffer.from(bytes.subarray(Math.max(0,bytes.length-2048))).includes(Buffer.from("%%EOF"));}
export async function exportNotePdf(s:NotesSession,id:string,fetcher:typeof fetch=fetch){
 if(!idOK(id)||s.grant.folderId!==s.folder.id)fail(400,"Ongeldige memo voor PDF-export.");const f=await noteProvider(()=>file(s.token,id,fetcher));assertNote(f,id,s);if(f.capabilities?.canDownload!==true)fail(403,"Google staat downloaden van deze memo niet toe.");
 if(typeof f.name!=="string"||!f.name.trim())fail(502,"Google bevestigde de memotitel niet.");
 let r:Response;try{r=await fetcher(`${DRIVE}/files/${id}/export?mimeType=application%2Fpdf`,{headers:{Authorization:`Bearer ${s.token}`,Accept:"application/pdf"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)})}catch{return fail(503,"Google PDF-export is tijdelijk niet bereikbaar.")}
 if(!r.ok){if(r.status===401)fail(401,"Google Notities opnieuw koppelen; de toestemming is verlopen.");if(r.status===403||r.status===404)fail(403,"Geen toegang tot deze PDF-export of Google-exportlimiet bereikt.");if(r.status===413)fail(413,"De PDF is te groot (maximaal 10 MB).");return fail(502,"Google kon de PDF niet exporteren.");}
 if(r.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/pdf"||!r.body)fail(502,"Google gaf geen geldige PDF.");const size=r.headers.get("content-length");if(size!==null&&(!/^\d+$/.test(size)||Number(size)>MAX_MEMO_PDF))fail(413,"De PDF is te groot (maximaal 10 MB).");
 const reader=r.body!.getReader(),chunks:Uint8Array[]=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_MEMO_PDF){await reader.cancel();fail(413,"De PDF is te groot (maximaal 10 MB).")}chunks.push(value);}}catch(e){if(e instanceof NotesError)throw e;return fail(502,"Google PDF-export is onvolledig.")}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}if(!validMemoPdf(bytes))fail(502,"Google gaf geen volledige geldige PDF.");return {bytes,...memoPdfFilename(f.name)};
}
function publicSource(v:unknown):v is string{if(typeof v!=="string"||v.length>700)return false;try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&!u.hash&&!/(localhost|\.local$|^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^\[)/i.test(u.hostname)&&!/[?&](?:token|key|password|secret|auth)=/i.test(u.search)}catch{return false}}
const imageLicenses:Record<string,string>={"CC0 1.0":"https://creativecommons.org/publicdomain/zero/1.0/","Public domain":"https://creativecommons.org/publicdomain/mark/1.0/"};
for(const v of ["2.0","3.0","4.0"]){imageLicenses["CC BY "+v]="https://creativecommons.org/licenses/by/"+v+"/";imageLicenses["CC BY-SA "+v]="https://creativecommons.org/licenses/by-sa/"+v+"/";}
function validMedia(v:any):v is NotesMedia{
 if(!v||Object.keys(v).sort().join(",")!=="alt,creator,fileUrl,height,license,licenseUrl,sourcePage,width"||typeof v.license!=="string"||!Object.hasOwn(imageLicenses,v.license)||imageLicenses[v.license]!==v.licenseUrl||!Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<50||v.width>600||v.height<50||v.height>700||![v.creator,v.alt].every(t=>typeof t==="string"&&t===t.trim()&&t.length>0&&t.length<=120&&!/[|\x00-\x1f\x7f]/.test(t)))return false;
 try{const u=new URL(v.fileUrl),p=new URL(v.sourcePage);return v.fileUrl.length<=700&&v.sourcePage.length<=700&&u.protocol==="https:"&&u.host==="upload.wikimedia.org"&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(jpg|jpeg|png)$/i.test(u.pathname)&&p.protocol==="https:"&&p.host==="commons.wikimedia.org"&&!p.username&&!p.password&&!p.search&&!p.hash&&decodeURIComponent(p.pathname)==="/wiki/File:"+decodeURIComponent(u.pathname.split("/").pop()!)&&!/[\/\\?#]/.test(decodeURIComponent(u.pathname.split("/").pop()!))}catch{return false}
}
const mediaCredit=(m:NotesMedia)=>"Foto: "+m.creator+" | "+m.license+" | "+m.alt;
const sameMedia=(a:NotesMedia|undefined,b:NotesMedia|undefined)=>!a&&!b||!!a&&!!b&&Object.keys(a).every(k=>a[k as keyof NotesMedia]===b[k as keyof NotesMedia]);
function validMediaPair(blocks:NotesBlock[]){let count=0;return blocks.every((b,i)=>{if(b.kind!=="image")return b.media===undefined;const m=b.media,c=blocks[i+1];return ++count===1&&validMedia(m)&&c?.kind==="source"&&c.text===mediaCredit(m)&&c.url===m.sourcePage;});}
function validBlock(v:any,created=false):v is NotesBlock{if(v?.kind==="image")return v.text===""&&v.url===undefined&&validMedia(v.media);if(v?.media!==undefined)return false;if(!v||typeof v.text!=="string"||v.text.length>6000||!bodyOK(v.text)||/[\r\n]/.test(v.text)||!(created?["heading","subheading","paragraph","divider","source"]:["title","subtitle","date","heading","subheading","paragraph","divider","source"]).includes(v.kind))return false;if(v.kind==="divider")return !v.text.trim()&&v.url===undefined;if(!v.text.trim())return false;return v.kind==="source"?publicSource(v.url):v.url===undefined;}
function blockKind(p:any,text:string,url:string|undefined):NotesBlock["kind"]{const style=p.paragraphStyle??{};if(!text.trim()&&style.borderBottom?.width?.magnitude>0)return "divider";if(style.namedStyleType==="TITLE")return "title";if(style.namedStyleType==="SUBTITLE")return "subtitle";if(style.namedStyleType==="HEADING_1")return "heading";if(style.namedStyleType==="HEADING_2")return "subheading";if(/^(Onderzocht|Opgesteld) op /.test(text))return "date";if(url)return "source";return "paragraph";}
// A single narrowly typed, borderless two-cell recipe table. All generic
// unsupported tables continue to fail closed. Flatten only semantic blocks,
// never use the flattened indexes for a structural provider mutation.
type RecipeTable={start:number;end:number;at:number;left:any[];right:any[];leftPt?:number;rightPt?:number;blankStart:number;cellStyles:any[]};
function recipeParagraph(p:any){return !!p?.paragraph&&Array.isArray(p.paragraph.elements)&&!p.suggestedInsertionIds?.length&&!p.suggestedDeletionIds?.length&&!Object.keys(p.paragraph.suggestedParagraphStyleChanges??{}).length&&p.paragraph.elements.every((e:any)=>typeof e.textRun?.content==="string"&&!e.suggestedInsertionIds?.length&&!e.suggestedDeletionIds?.length&&!e.textRun.textStyle?.link&&!Object.keys(e.textRun.suggestedTextStyleChanges??{}).length)&&p.paragraph.elements.map((e:any)=>e.textRun.content).join("").endsWith("\n")}
const rawParagraphText=(p:any)=>p.paragraph.elements.map((e:any)=>e.textRun?.content??"\uFFFC").join("");
function recipeTableRows(content:any[],allowEmpty=false):{rows:any[];positions:number[];table?:RecipeTable}{
 const tableIndex=content.findIndex(r=>r.table);if(tableIndex<0)return {rows:content,positions:content.filter(r=>r.paragraph).map(r=>r.startIndex)};
 if(content.filter(r=>r.table).length!==1||tableIndex<2||content.slice(1).some(r=>!r.paragraph&&!r.table))fail(409,"Onbekende tabelindeling. Open de memo in Google Docs.");
 const node=content[tableIndex],table=node.table,row=table.tableRows?.[0],cells=row?.tableCells;const blank=content[tableIndex-1];
 if(table.rows!==1||table.columns!==2||table.tableRows?.length!==1||cells?.length!==2||!recipeParagraph(blank)||rawParagraphText(blank)!=="\n"||!Number.isInteger(node.startIndex)||!Number.isInteger(node.endIndex)||!Number.isInteger(blank.startIndex)||blank.endIndex!==node.startIndex||node.startIndex>=node.endIndex||node.suggestedInsertionIds?.length||node.suggestedDeletionIds?.length||row.suggestedInsertionIds?.length||row.suggestedDeletionIds?.length||Object.keys(row.suggestedTableRowStyleChanges??{}).length)fail(409,"Onbekende tabelstructuur. Open de memo in Google Docs.");
 const lists=cells.map((c:any)=>c.content);if(cells.some((c:any)=>c.tableCellStyle?.rowSpan>1||c.tableCellStyle?.columnSpan>1||c.suggestedInsertionIds?.length||c.suggestedDeletionIds?.length||Object.keys(c.suggestedTableCellStyleChanges??{}).length)||lists.some((a:any)=>!Array.isArray(a)||!a.length||a.length>80||a.some((p:any)=>!recipeParagraph(p)||!Number.isInteger(p.startIndex)||!Number.isInteger(p.endIndex)||p.endIndex-p.startIndex!==rawParagraphText(p).length)))fail(409,"Onbekende tabelcel. Open de memo in Google Docs.");
 const [left,right]=lists;const physical=[...left,...right];if(physical.some((p:any,i:number)=>p.startIndex<=node.startIndex||p.endIndex>=node.endIndex||i>0&&p.startIndex<physical[i-1].endIndex)||row.startIndex!==node.startIndex+1||cells[0].startIndex!==row.startIndex+1||left[0].startIndex!==cells[0].startIndex+1||cells[0].endIndex!==left.at(-1).endIndex||cells[1].startIndex!==cells[0].endIndex||right[0].startIndex!==cells[1].startIndex+1||cells[1].endIndex!==right.at(-1).endIndex||row.endIndex!==cells[1].endIndex||node.endIndex!==row.endIndex+1||lists.some((a:any[])=>a.some((p,i)=>i>0&&p.startIndex!==a[i-1].endIndex)))fail(409,"De tabelindexen konden niet veilig worden bevestigd.");
 let physicalOffset=1;for(const p of content.slice(1)){if(p.startIndex!==physicalOffset||!Number.isInteger(p.endIndex)||p.endIndex<=physicalOffset||p.paragraph&&p.endIndex-p.startIndex!==rawParagraphText(p).length)fail(409,"De documentindexen rond de tabel zijn niet bevestigd.");physicalOffset=p.endIndex;}
 const empty=left.length===1&&right.length===1&&rawParagraphText(left[0])==="\n"&&rawParagraphText(right[0])==="\n";
 if(empty&&!allowEmpty)fail(409,"De memo bevat een nog niet ingevulde tabel. Open haar in Google Docs.");
 const dims=table.columnProperties;const width=(v:any)=>v?.widthType==="FIXED_WIDTH"&&v.width?.unit==="PT"&&Number.isInteger(v.width.magnitude)?v.width.magnitude:undefined;
 const leftPt=width(dims?.[0]),rightPt=width(dims?.[1]);
 if(!empty&&(!leftPt||!rightPt||leftPt<100||rightPt<=leftPt||rightPt>600||rightPt+leftPt>600||Math.abs(leftPt/(leftPt+rightPt)-.35)>.015))fail(409,"De ongelijke kolombreedten konden niet worden bevestigd.");
 const rows=[...content.slice(0,tableIndex-1),...(empty?[]:physical),...content.slice(tableIndex+1)];
 const positions=rows.filter(r=>r.paragraph).map(r=>r.startIndex);let offset=1;const normalized=rows.map((r:any)=>{if(!r.paragraph)return r;const len=rawParagraphText(r).length;const q={...r,startIndex:offset,endIndex:offset+len};offset+=len;return q});
 return {rows:normalized,positions,table:{start:node.startIndex,end:node.endIndex,at:content.slice(0,tableIndex-1).filter(r=>r.paragraph).length,left,right,leftPt,rightPt,blankStart:blank.startIndex,cellStyles:cells.map((c:any)=>c.tableCellStyle??{})}}
}
function recipeSectionBounds(blocks:NotesBlock[]){const i=blocks.findIndex(b=>b.kind==="heading"&&b.text==="Ingrediënten"),j=blocks.findIndex(b=>b.kind==="heading"&&b.text==="Bereiding");if(i<4||j<=i+1||blocks.filter(b=>b.kind==="heading"&&b.text==="Ingrediënten").length!==1||blocks.filter(b=>b.kind==="heading"&&b.text==="Bereiding").length!==1)return null;const numbered=(b:NotesBlock)=>b.kind==="paragraph"&&/^\s*\d{1,3}[.)]\s+/.test(b.text);let end=j+1;while(end<blocks.length&&numbered(blocks[end]))end++;let tail=end;while(tail<blocks.length&&blocks[tail].kind==="paragraph")tail++;if(blocks.slice(end,tail).some(numbered))return null;const left=blocks.slice(i+1,j),right=blocks.slice(j+1,end);if(!left.some(b=>b.kind==="paragraph")||!right.length||end>=blocks.length||left.some(b=>!['paragraph','subheading'].includes(b.kind)||b.url||b.media||!b.text.trim()||b.kind==="paragraph"&&/^\s*(?:[0-9]{1,3}[.)]|[•–-])\s+/.test(b.text))||right.some(b=>b.url||b.media||!numbered(b))||blocks.slice(i,end).length>80)return null;return {ingredientsStart:i,preparationStart:j,endExclusive:end};}
function parseDoc(d:any,id:string,allowEmptyTable=false){
  if(d.documentId!==id||typeof d.title!=="string"||typeof d.revisionId!=="string"||!d.revisionId||!Array.isArray(d.tabs)||d.tabs.length!==1||d.tabs[0].childTabs?.length)fail(409,"Deze notitie heeft meerdere tabbladen of geen bevestigde revisie. Open haar in Google Docs.");
  const tab=d.tabs[0],tabId=tab.tabProperties?.tabId,content=tab.documentTab?.body?.content;if(typeof tabId!=="string"||!Array.isArray(content)||content.length>1000)fail(409,"Deze documentindeling kan Focus niet veilig bewerken.");
  const flattened=recipeTableRows(content,allowEmptyTable);const blocks:NotesBlock[]=[];const positions:number[]=[];const images=new Map<number,{fileUrl:string;width:number;height:number}>();let body="",offset=1;
  for(const [i,p] of flattened.rows.entries()){if(i===0&&p.sectionBreak)continue;if(!p.paragraph||!Array.isArray(p.paragraph.elements)||p.suggestedInsertionIds?.length||p.suggestedDeletionIds?.length||Object.keys(p.paragraph.suggestedParagraphStyleChanges??{}).length)fail(409,"Deze notitie bevat opmaak of suggesties die Focus niet veilig kan bewerken.");let paragraph="";const links=new Set<string>();let hasUnlinked=false;
    const elements=p.paragraph.elements,inline=elements[0]?.inlineObjectElement;
    if(inline){const object=tab.documentTab?.inlineObjects?.[inline.inlineObjectId]?.inlineObjectProperties?.embeddedObject;
      const size=object?.size,ip=object?.imageProperties;
      if(elements.length!==2||elements[1]?.textRun?.content!=="\n"||elements.some((e:any)=>e.suggestedInsertionIds?.length||e.suggestedDeletionIds?.length)||typeof ip?.sourceUri!=="string"||size?.width?.unit!=="PT"||size?.height?.unit!=="PT"||!Number.isFinite(size.width.magnitude)||!Number.isFinite(size.height.magnitude)||p.startIndex!==undefined&&p.startIndex!==offset)fail(409,"Onbekend beeldobject. Open de notitie in Google Docs.");
      images.set(blocks.length,{fileUrl:ip.sourceUri,width:Math.round(size.width.magnitude),height:Math.round(size.height.magnitude)});positions.push(offset);blocks.push({kind:"image",text:""});body+="\uFFFC\n";offset+=2;continue;
    }
    for(const e of p.paragraph.elements){if(typeof e.textRun?.content!=="string"||e.suggestedInsertionIds?.length||e.suggestedDeletionIds?.length||Object.keys(e.textRun.suggestedTextStyleChanges??{}).length)fail(409,"Deze notitie bevat niet-tekstuele onderdelen of suggesties. Open haar in Google Docs.");paragraph+=e.textRun.content;if(e.textRun.content.trim()){const link=e.textRun.textStyle?.link?.url;if(publicSource(link))links.add(link);else hasUnlinked=true;}}
    if(!paragraph.endsWith("\n")||p.startIndex!==undefined&&p.startIndex!==offset)fail(409,"Deze indeling kan Focus niet veilig bewerken.");const text=paragraph.slice(0,-1),url=links.size===1&&!hasUnlinked?[...links][0]:undefined;const kind=blockKind(p.paragraph,text,url);positions.push(offset);blocks.push({kind,text,...(kind==="source"&&url?{url}:{})});body+=paragraph;offset+=paragraph.length;
  }
  for(const [i,image] of images){const c=blocks[i+1],parts=c?.text.startsWith("Foto: ")?c.text.slice(6).split(" | "):[];const [creator,license,alt]=parts;const media={fileUrl:image.fileUrl,sourcePage:c?.url,creator,license,licenseUrl:imageLicenses[license],width:image.width,height:image.height,alt};if(parts.length!==3||!validMedia(media))fail(409,"Beeld of bronvermelding is niet bevestigd. Open de notitie in Google Docs.");blocks[i].media=media;}
  if(!validMediaPair(blocks))fail(409,"Beeldbron niet bevestigd.");
  if(!body.endsWith("\n")||!bodyOK(body.slice(0,-1)))fail(409,"Deze notitie kan Focus niet veilig bewerken.");return {doc:{id,title:d.title,body:body.slice(0,-1),blocks,revisionId:d.revisionId,url:docURL(id)} as NotesDocument,tabId,positions:flattened.table?flattened.positions:positions,recipeTable:flattened.table,visual:flattened.rows.filter(r=>r.paragraph).map(r=>r.paragraph)};
}
export function measuredMemoContentWidth(style:any,section:any):number|undefined{
 const val=(v:any)=>v?.unit==="PT"&&typeof v.magnitude==="number"&&Number.isFinite(v.magnitude)&&v.magnitude>=0?v.magnitude:undefined;
 if(style?.documentFormat?.documentMode==="PAGELESS"||section?.columnProperties?.length>1)return undefined;
 const width=val(style?.pageSize?.width),left=val(section?.marginLeft??style?.marginLeft),right=val(section?.marginRight??style?.marginRight);
 if(width===undefined||left===undefined||right===undefined)return undefined;
 const content=Math.floor(width-left-right);return content>=240&&content<=600?content:undefined;
}
async function readDoc(s:NotesSession,id:string,fetcher:typeof fetch,allowEmptyTable=false){
 const f=await noteProvider(()=>file(s.token,id,fetcher));assertNote(f,id,s);const d=await noteProvider(()=>google(`${DOCS}/${id}?includeTabsContent=true&suggestionsViewMode=SUGGESTIONS_INLINE`,s.token,{},fetcher));
 const p=parseDoc(d,id,allowEmptyTable),tab=d.tabs?.[0]?.documentTab,contentWidthPt=measuredMemoContentWidth(tab?.documentStyle,tab?.body?.content?.[0]?.sectionBreak?.sectionStyle);
 return {...p,doc:{...p.doc,...(contentWidthPt!==undefined?{contentWidthPt}:{})},fileName:f.name as string,storedDesignSpec:decodeMemoDesignSpec(f.appProperties?.focusMemoDesign),visual:p.visual,styleContext:{namedStyles:tab?.namedStyles?.styles,pageBackground:tab?.documentStyle?.background?.color,contentWidthPt}};
}
/** Exact displayed document, reversible Drive trash only. A lost write acknowledgement
 * is reconciled with one same-ID metadata read; the provider write is never repeated. */
export async function trashNote(s:NotesSession,id:string,revisionId:string,title:string,fetcher:typeof fetch=fetch){
 if(!idOK(id)||s.grant.folderId!==s.folder.id||typeof revisionId!=="string"||!revisionId||revisionId.length>300||typeof title!=="string"||!title.trim()||title.length>1000)fail(400,"Ongeldige memo-verwijderopdracht.");
 const f=await noteProvider(()=>file(s.token,id,fetcher));assertNote(f,id,s);if(f.capabilities?.canTrash!==true)return noteAccessDenied();
 const d=await noteProvider(()=>google(`${DOCS}/${id}?fields=documentId,title,revisionId`,s.token,{},fetcher));
 if(d.documentId!==id||d.revisionId!==revisionId||d.title!==title||f.name!==title)fail(409,"De memo is intussen gewijzigd. Open haar opnieuw.");
 try{await google(`${DRIVE}/files/${id}?fields=id,trashed`,s.token,{method:"PATCH",body:JSON.stringify({trashed:true})},fetcher);}catch{/* Only authoritative readback can resolve a lost acknowledgement. */}
 let verified:any;try{verified=await file(s.token,id,fetcher);}catch{/* Unknown is not success. */}
 if(!isOwnScopedNote(verified,id,s)||verified.trashed!==true)throw new NotesError(409,"Google Drive heeft de prullenbak niet bevestigd. Controleer eerst de memo; de verwijderopdracht is niet herhaald.","trash_confirmation_pending","unknown");
 return {id,trashed:true as const};
}
export async function getNote(s:NotesSession,id:string,fetcher:typeof fetch=fetch){const v=await readDoc(s,id,fetcher);return designReceipt(v,detectNoteDesign(v.doc.blocks,v.visual),v.storedDesignSpec);}
export function noteChanges(before:string,after:string,tabId:string,offset=1){const a=Array.from(before),b=Array.from(after);let prefix=0,suffix=0;while(prefix<a.length&&prefix<b.length&&a[prefix]===b[prefix])prefix++;while(suffix<a.length-prefix&&suffix<b.length-prefix&&a[a.length-1-suffix]===b[b.length-1-suffix])suffix++;const start=offset+a.slice(0,prefix).join("").length,end=offset+before.length-a.slice(a.length-suffix).join("").length,replacement=b.slice(prefix,b.length-suffix).join("");const requests:any[]=[];if(end>start)requests.push({deleteContentRange:{range:{startIndex:start,endIndex:end,tabId}}});if(replacement)requests.push({insertText:{location:{index:start,tabId},text:replacement}});return requests;}
export function structuredChanges(old:NotesBlock[],next:NotesBlock[],positions:number[],tabId:string){if(!Array.isArray(next)||old.length!==next.length||next.length>120||!validMediaPair(next)||next.some((v,i)=>!validBlock(v)||v.kind!==old[i].kind||v.url!==old[i].url||!sameMedia(v.media,old[i].media)||(["title","date","divider","image"].includes(v.kind)||old[i-1]?.kind==="image")&&v.text!==old[i].text))fail(409,"Bewerk de tekstblokken zonder hun structuur, titel, datum of bronlinks te wijzigen.");const requests:any[]=[];for(let i=old.length-1;i>=0;i--)requests.push(...noteChanges(old[i].text,next[i].text,tabId,positions[i]));return requests;}
export async function updateNote(s:NotesSession,id:string,revisionId:string,blocks:NotesBlock[],fetcher:typeof fetch=fetch){if(typeof revisionId!=="string"||!revisionId||revisionId.length>300)fail(400,"Ongeldige revisie.");const current=await readDoc(s,id,fetcher);if(current.recipeTable)fail(409,"Bewerk de tabelmemo rechtstreeks in Google Docs.");if(current.doc.revisionId!==revisionId)fail(409,"De notitie is intussen gewijzigd. Open haar opnieuw.");const requests=structuredChanges(current.doc.blocks,blocks,current.positions,current.tabId);if(!requests.length)return designReceipt(current,detectNoteDesign(current.doc.blocks,current.visual),current.storedDesignSpec);await google(`${DOCS}/${id}:batchUpdate`,s.token,{method:"POST",body:JSON.stringify({requests,writeControl:{requiredRevisionId:revisionId}})},fetcher);const verified=await getNote(s,id,fetcher);if(!sameBlocks(verified.blocks,blocks))fail(409,"Opslaan kon niet volledig worden bevestigd; open de notitie opnieuw.");return verified;}
export function composeBlocks(title:string,subtitle:string,body:NotesBlock[],researchAt?:number,now=Date.now()):NotesBlock[]{if(!titleOK(title)||typeof subtitle!=="string"||subtitle.length>160||/[\r\n]/.test(subtitle)||!bodyOK(subtitle)||!Array.isArray(body)||!body.length||body.length>110||!validMediaPair(body)||body.some(b=>!validBlock(b,true))||body.reduce((n,b)=>n+b.text.length,0)>49000||!body.some(b=>b.kind==="paragraph"||b.kind==="heading"))fail(400,"Een titel en geldige notitieblokken zijn verplicht.");const isResearch=typeof researchAt==="number"&&Number.isFinite(researchAt)&&researchAt>0&&researchAt<=now&&now-researchAt<3600000;const day=new Intl.DateTimeFormat("nl-NL",{timeZone:"Europe/Amsterdam",dateStyle:"long"}).format(new Date(isResearch?researchAt!:now));return [{kind:"title",text:title.trim()},{kind:"subtitle",text:subtitle.trim()||(isResearch?"Onderzoeksnotitie":"Persoonlijke notitie")},{kind:"date",text:`${isResearch?"Onderzocht":"Opgesteld"} op ${day}`},{kind:"divider",text:""},...body];}
const dim=(magnitude:number)=>({magnitude,unit:"PT"});
export type NotesDesign="compact"|"onderzoek"|"recept"|"weer";
export function notesDesign(v:unknown):NotesDesign|undefined{if(v===undefined)return undefined;if(v==="compact"||v==="onderzoek"||v==="recept"||v==="weer")return v;return fail(400,"Ongeldige memo-opmaak.");}
function notesSpec(v:unknown):MemoDesignSpec|undefined{if(v===undefined)return undefined;const spec=parseMemoDesignSpec(v);if(!spec||encodeMemoDesignSpec(spec).length>105)fail(400,"Ongeldige Designer-opmaak.");return spec;}
// Deliberate, readable document typography; named Google Docs styles retain
// the accessible outline. A profile is a closed template, never free-form
// instructions, user content, external images, or fabricated source facts.
const designProfiles={
 compact:{title:23,subtitle:12,heading:16,subheading:13,body:10.5,line:118,space:5,section:12,accent:{red:51/255,green:61/255,blue:82/255},tint:{red:235/255,green:237/255,blue:240/255}},
 onderzoek:{title:25,subtitle:13,heading:18,subheading:14,body:11,line:128,space:8,section:17,accent:{red:64/255,green:59/255,blue:97/255},tint:{red:238/255,green:235/255,blue:247/255}},
 recept:{title:24,subtitle:13,heading:17,subheading:13,body:11,line:122,space:6,section:15,accent:{red:61/255,green:82/255,blue:74/255},tint:{red:237/255,green:243/255,blue:238/255}},
 weer:{title:23,subtitle:12,heading:16,subheading:13,body:11,line:120,space:5,section:13,accent:{red:51/255,green:77/255,blue:105/255},tint:{red:234/255,green:241/255,blue:248/255}},
} as const;
// Mirror the native design placement against the actual editable block
// order, not against a requested or visually simulated screenshot.
function designPhotoPlaced(blocks:NotesBlock[],spec?:MemoDesignSpec){
 if(spec?.version!==2)return true;const body=blocks.slice(4),image=body.findIndex(b=>b.kind==="image");if(image<0)return true;
 const copy=body.filter((_,i)=>i!==image&&i!==image+1);const first=copy.findIndex(b=>b.kind==="heading"),lead=copy.findIndex(b=>b.kind==="paragraph");
 let expected=0;
 if(spec.photoPlacement==="afterLead"&&lead>=0&&(first<0||lead<first))expected=lead+1;
 else if(spec.photoPlacement==="afterFirstSection"&&first>=0){const next=copy.findIndex((b,i)=>i>first&&["heading","divider","source"].includes(b.kind));expected=next<0?copy.length:next;}
 return image===expected;
}
function validateDesignContent(blocks:NotesBlock[],spec?:MemoDesignSpec){if(!designPhotoPlaced(blocks,spec))fail(400,"De bevestigde foto staat niet op de gekozen plek in het memo-ontwerp.");}
function pageBackgroundRequest(spec:MemoDesignSpec,tabId:string){return {updateDocumentStyle:{documentStyle:{background:{color:{color:{rgbColor:memoPaperColor(spec)}}}},fields:"background",tabId}};}
export function formatNote(blocks:NotesBlock[],tabId:string,design?:NotesDesign,designSpecValue?:MemoDesignSpec){
 const spec=notesSpec(designSpecValue);validateDesignContent(blocks,spec);const profile=design&&!spec?designProfiles[notesDesign(design)!]:undefined;const text=blocks.map(b=>b.text).join("\n");const requests:any[]=[{insertText:{location:{index:1,tabId},text}}],images:any[]=[];let start=1;
 if(spec?.version===2)requests.push(pageBackgroundRequest(spec,tabId));
 for(const [index,b] of blocks.entries()){const end=start+b.text.length+1,range={startIndex:start,endIndex:end,tabId};const namedStyleType=({title:"TITLE",subtitle:"SUBTITLE",heading:"HEADING_1",subheading:"HEADING_2"} as Record<string,string>)[b.kind]??"NORMAL_TEXT";
  const style:any={namedStyleType,spaceAbove:dim(b.kind==="heading"?(profile?.section??14):b.kind==="subheading"?(profile?Math.max(6,profile.section-6):9):0),spaceBelow:dim(b.kind==="divider"?(profile?.section??12):b.kind==="title"?5:b.kind==="subtitle"&&profile?3:profile?.space??8),lineSpacing:profile?.line??125,alignment:"START"};
  if(profile){
   const banner=b.kind==="title"||b.kind==="subtitle",section=b.kind==="heading";
   // Actual Docs paragraph shading. No simulated tables or image assets.
   // White text on the dark title band; muted pale section band and dark type.
   style.shading={backgroundColor:{color:{rgbColor:banner?profile.accent:section?profile.tint:{red:1,green:1,blue:1}}}};
   style.indentStart=dim(banner?10:section?7:0);style.indentEnd=dim(banner?10:section?7:0);
   if(banner){style.spaceAbove=dim(b.kind==="title"?8:0);style.spaceBelow=dim(b.kind==="title"?0:12);style.keepWithNext=true;}
   if(section)style.keepWithNext=true;
  }
  if(spec)Object.assign(style,memoDesignStyles(spec,b.kind,b.url,memoBlockRole(blocks,index)).paragraph);
  if(b.kind==="image"){if(!validMedia(b.media))fail(400,"Ongeldige foto.");style.alignment=spec?.imageAlignment??"CENTER";style.keepWithNext=true;images.push({insertInlineImage:{uri:b.media.fileUrl,location:{index:start,tabId},objectSize:{width:dim(b.media.width),height:dim(b.media.height)}}});}
  if(b.kind==="divider"&&!spec)style.borderBottom={color:{color:{rgbColor:{red:.76,green:.78,blue:.82}}},width:dim(.75),padding:dim(4),dashStyle:"SOLID"};
  requests.push({updateParagraphStyle:{range,paragraphStyle:style,fields:Object.keys(style).join(",")}});
  if(b.text.length){const color={color:{rgbColor:{red:.25,green:.30,blue:.40}}};let ts:any=b.kind==="date"?{fontSize:dim(10),italic:true,foregroundColor:color}:b.kind==="source"&&b.url?{link:{url:b.url}}:null;
   if(profile){const size=b.kind==="title"?profile.title:b.kind==="subtitle"?profile.subtitle:b.kind==="heading"?profile.heading:b.kind==="subheading"?profile.subheading:b.kind==="date"?10:b.kind==="source"?10:profile.body;
    ts={...(ts??{}),fontSize:dim(size)};
    if(b.kind==="title"||b.kind==="subtitle")ts.foregroundColor={color:{rgbColor:{red:1,green:1,blue:1}}};
    if(b.kind==="heading"||b.kind==="subheading")ts.foregroundColor={color:{rgbColor:profile.accent}};
   }
   if(spec)ts=memoDesignStyles(spec,b.kind,b.url,memoBlockRole(blocks,index)).text;
   if(ts)requests.push({updateTextStyle:{range:{startIndex:start,endIndex:end-1,tabId},textStyle:ts,fields:Object.keys(ts).join(",")}});
  }start=end;
 }return [...requests,...images.reverse()];
}

// Receipt only for styles actually observed in Google Docs after the batch.
// Missing provider fields do not turn a verified content save into a failure.
export function verifyNoteDesign(blocks:NotesBlock[],paragraphs:any[],design?:NotesDesign):NotesDesign|undefined{
 if(!design||!Array.isArray(paragraphs)||paragraphs.length!==blocks.length)return undefined;
 const req=formatNote(blocks,"verified-tab",design),ps=req.filter(x=>x.updateParagraphStyle).map(x=>x.updateParagraphStyle.paragraphStyle),ts=req.filter(x=>x.updateTextStyle).map(x=>x.updateTextStyle.textStyle);let ti=0;
 const near=(a:unknown,b:unknown)=>typeof a==="number"&&typeof b==="number"&&Math.abs(a-b)<.05;
 const dimMatch=(a:any,b:any)=>!!a&&a.unit===b?.unit&&near(a.magnitude??0,b?.magnitude??0);
 const rgbMatch=(a:any,b:any)=>["red","green","blue"].every(c=>near(a?.color?.rgbColor?.[c]??0,b?.color?.rgbColor?.[c]??0));
 for(let i=0;i<blocks.length;i++){const actual=paragraphs[i]?.paragraphStyle,wanted=ps[i];if(actual?.namedStyleType!==wanted.namedStyleType||!near(actual?.lineSpacing,wanted.lineSpacing)||!dimMatch(actual?.spaceAbove,wanted.spaceAbove)||!dimMatch(actual?.spaceBelow,wanted.spaceBelow))return undefined;
  if(blocks[i].kind==="divider"&&!dimMatch(actual?.borderBottom?.width,wanted.borderBottom?.width))return undefined;
  if(!actual?.shading?.backgroundColor||!rgbMatch(actual.shading.backgroundColor,wanted.shading.backgroundColor)||!dimMatch(actual.indentStart,wanted.indentStart)||!dimMatch(actual.indentEnd,wanted.indentEnd))return undefined;
  if(wanted.keepWithNext===true&&actual.keepWithNext!==true)return undefined;
  if(!blocks[i].text.length)continue;const target=ts[ti++];const runs=paragraphs[i]?.elements?.map((e:any)=>e.textRun).filter((r:any)=>typeof r?.content==="string"&&r.content.trim());
  if(!Array.isArray(runs)||!runs.length||runs.some((r:any)=>!dimMatch(r.textStyle?.fontSize,target.fontSize)||target.italic===true&&r.textStyle?.italic!==true||target.link?.url&&r.textStyle?.link?.url!==target.link.url||target.foregroundColor&&(!r.textStyle?.foregroundColor||!rgbMatch(r.textStyle.foregroundColor,target.foregroundColor))))return undefined;
 }
 return design;
}
export function detectNoteDesign(blocks:NotesBlock[],paragraphs:any[]):NotesDesign|undefined{for(const style of ["compact","onderzoek","recept","weer"] as const){if(verifyNoteDesign(blocks,paragraphs,style))return style;}return undefined;}
type ProviderStyleContext={namedStyles?:any[];pageBackground?:any;contentWidthPt?:number};
// Google documents represent inherited paragraph/text styles as unset fields.
// Resolve ONLY the actual returned named-style chain, never the requested
// appearance as a fallback. A zero magnitude inside an actual PT Dimension
// is valid; a missing dimension without a matching parent is not evidence.
function effectiveStyle(direct:any,named:any,normal:any,key:string){
 for(const source of [direct,named,normal]){if(source&&Object.hasOwn(source,key)){const value=source[key];if(key==="alignment"&&value==="ALIGNMENT_UNSPECIFIED")continue;return value;}}
 return undefined;
}
function flexibleDesignMismatch(blocks:NotesBlock[],paragraphs:any[],spec:MemoDesignSpec,context:ProviderStyleContext={}):string|undefined{
 if(!Array.isArray(paragraphs)||paragraphs.length!==blocks.length)return "paragraph_count";
 if(!designPhotoPlaced(blocks,spec))return "photo_placement";
 if(spec.version===2&&spec.imageWidth==="full"){const media=blocks.find(b=>b.kind==="image")?.media;if(!media||context.contentWidthPt===undefined||media.width!==context.contentWidthPt)return "photo_width";}
 const near=(a:unknown,b:unknown,t=.05)=>typeof a==="number"&&typeof b==="number"&&Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<t;
 const dims=(a:any,b:any)=>!!a&&a.unit===b?.unit&&near(a.magnitude??0,b?.magnitude??0);
 // Google may quantize colors to 8 bit RGB; accept at most one code value.
 const rgb=(a:any,b:any)=>!!a?.color?.rgbColor&&!!b?.color?.rgbColor&&["red","green","blue"].every(c=>near(a.color.rgbColor[c]??0,b.color.rgbColor[c]??0,.004));
 const paper={color:{rgbColor:memoPaperColor(spec)}};
 // V2 is a genuine document-level background; matching paragraph shading
 // or Drive metadata alone is never evidence that the paper was styled.
 if(spec.version===2&&!rgb(context.pageBackground,paper))return "page_background";
 const namedStyles=Array.isArray(context.namedStyles)?context.namedStyles:[];
 const find=(type:string)=>{const rows=namedStyles.filter(s=>s?.namedStyleType===type);return rows.length===1?rows[0]:undefined};
 const normal=find("NORMAL_TEXT");
 for(let i=0;i<blocks.length;i++){const b=blocks[i],p=paragraphs[i],actual=p?.paragraphStyle,wanted=memoDesignStyles(spec,b.kind,b.url,memoBlockRole(blocks,i)),named=({title:"TITLE",subtitle:"SUBTITLE",heading:"HEADING_1",subheading:"HEADING_2"} as Record<string,string>)[b.kind]??"NORMAL_TEXT";
  if(!actual||actual.namedStyleType!==named)return "named_style";
  const parent=find(named),para=(key:string)=>effectiveStyle(actual,parent?.paragraphStyle,normal?.paragraphStyle,key);
  if(para("alignment")!==wanted.paragraph.alignment)return "alignment";
  if(!near(para("lineSpacing"),wanted.paragraph.lineSpacing))return "line_spacing";
  for(const key of ["spaceAbove","spaceBelow","indentStart","indentEnd"]){if(!dims(para(key),wanted.paragraph[key]))return key;}
  const shade=para("shading");const background=shade?.backgroundColor;
  // Transparent is visually equivalent to an explicit white background only
  // if the provider actually reports white document background.
  const transparent=(background===undefined||background&&typeof background==="object"&&!Object.hasOwn(background,"color"));
  if(!rgb(background,wanted.paragraph.shading.backgroundColor)&&!(transparent&&rgb(context.pageBackground,paper)&&rgb(wanted.paragraph.shading.backgroundColor,paper)))return "shading";
  if(wanted.paragraph.keepWithNext===true&&para("keepWithNext")!==true)return "keep_with_next";
  const border=para("borderBottom"),targetBorder=wanted.paragraph.borderBottom;
  if(targetBorder&&(!dims(border?.width,targetBorder.width)||!dims(border?.padding,targetBorder.padding)||border?.dashStyle!==targetBorder.dashStyle||!rgb(border?.color,targetBorder.color)))return "border";
  if(!targetBorder&&border?.width?.magnitude>0)return "unexpected_border";
  if(!b.text.length)continue;
  const runs=p.elements?.map((e:any)=>e.textRun).filter((r:any)=>typeof r?.content==="string"&&r.content.trim()),t=wanted.text;
  if(!Array.isArray(runs)||!runs.length)return "missing_runs";
  for(const run of runs){const tx=(key:string)=>effectiveStyle(run.textStyle,parent?.textStyle,normal?.textStyle,key);
   if(!dims(tx("fontSize"),t.fontSize))return "font_size";
   if(tx("weightedFontFamily")?.fontFamily!==t.weightedFontFamily.fontFamily)return "font_family";
   if(t.italic===true&&tx("italic")!==true)return "italic";
   if(spec.version===2&&t.bold===true&&tx("bold")!==true)return "bold";
   if(spec.version===2&&t.bold===false&&tx("bold")===true)return "bold";
   if(t.link?.url&&run.textStyle?.link?.url!==t.link.url)return "link";
   if(t.foregroundColor&&!rgb(tx("foregroundColor"),t.foregroundColor))return "foreground";
  }
 }return undefined;
}
export function verifyFlexibleNoteDesign(blocks:NotesBlock[],paragraphs:any[],specValue:unknown,context?:ProviderStyleContext):MemoDesignSpec|undefined{
 const spec=parseMemoDesignSpec(specValue);return spec&&!flexibleDesignMismatch(blocks,paragraphs,spec,context)?spec:undefined;
}
function verifiedRecipeColumns(v:{doc:NotesDocument;visual:any[];storedDesignSpec?:MemoDesignSpec;styleContext?:ProviderStyleContext;recipeTable?:RecipeTable},spec:MemoDesignSpec):RecipeColumns|undefined{
 const t=v.recipeTable,b=recipeSectionBounds(v.doc.blocks);if(!t||!b||spec.version!==2||spec.layout!=="stack"||spec.detailTreatment!=="readableSteps"||t.at!==b.ingredientsStart||t.left.length!==b.preparationStart-b.ingredientsStart||t.right.length!==b.endExclusive-b.preparationStart||!t.leftPt||!t.rightPt||v.styleContext?.contentWidthPt!==t.leftPt+t.rightPt||flexibleDesignMismatch(v.doc.blocks,v.visual,spec,v.styleContext))return undefined;
 const paper=memoPaperColor(spec);const transparentOrPaper=(c:any)=>!c?.color||!!c.color.rgbColor&&["red","green","blue"].every(k=>Math.abs((c.color.rgbColor[k]??0)-(paper as any)[k])<.004);if(t.cellStyles.length!==2||t.cellStyles.some((c,i)=>!transparentOrPaper(c.backgroundColor)||c.contentAlignment!=="TOP"||["borderTop","borderBottom","borderLeft","borderRight"].some(k=>c[k]?.width?.unit!=="PT"||(c[k].width.magnitude??0)!==0)||["paddingTop","paddingBottom","paddingLeft","paddingRight"].some(k=>c[k]?.unit!=="PT"||(c[k].magnitude??0)!==(k==="paddingLeft"&&i===1?12:k==="paddingRight"&&i===0?8:0))))return undefined;
 const leftFontPt=spec.bodySize,rightFontPt=spec.bodySize+2;if(leftFontPt<10||leftFontPt>12||rightFontPt<12||rightFontPt>14)return undefined;return {...b,leftPt:t.leftPt,rightPt:t.rightPt,leftFontPt,rightFontPt};
}
function designReceipt(v:{doc:NotesDocument;visual:any[];storedDesignSpec?:MemoDesignSpec;styleContext?:ProviderStyleContext;recipeTable?:RecipeTable},design?:NotesDesign,spec?:MemoDesignSpec):NotesDocument&{designApplied?:NotesDesign;designSpecApplied?:MemoDesignSpec}{
 const matching=spec&&v.storedDesignSpec&&encodeMemoDesignSpec(spec)===encodeMemoDesignSpec(v.storedDesignSpec);const mismatch=matching?flexibleDesignMismatch(v.doc.blocks,v.visual,spec,v.styleContext):spec?"metadata":undefined;
 if(mismatch)console.warn("focus-memo-design readback:",mismatch); // fixed metadata only, never title/body/ID
 const appliedSpec=matching&&!mismatch?spec:undefined;const recipeColumns=v.recipeTable&&appliedSpec?verifiedRecipeColumns(v,appliedSpec):undefined;if(v.recipeTable&&!recipeColumns)fail(409,"De tabelvormgeving kon niet volledig worden bevestigd. Open de memo in Google Docs.");const applied=spec?undefined:verifyNoteDesign(v.doc.blocks,v.visual,design);return {...v.doc,...(recipeColumns?{recipeColumns}:{}),...(appliedSpec?{designSpecApplied:appliedSpec}:{}),...(applied?{designApplied:applied}:{})};
}

async function findNote(s:NotesSession,where:string,fetcher:typeof fetch){const q=`'${s.folder.id}' in parents and trashed=false and mimeType='${NOTE}' and ${tagged(s.owner)} and ${where}`;const params=new URLSearchParams({q,fields:`nextPageToken,files(${FILE_FIELDS})`,pageSize:"2",spaces:"drive"});const d=await google(`${DRIVE}/files?${params}`,s.token,{},fetcher);if(!Array.isArray(d.files)||d.nextPageToken||d.files.length>1)fail(409,"Meer dan één Focus-notitie past bij deze keuze.");return d.files[0]??null;}
function memoTitleKey(title:string){return title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w=>w==="vegetarische"?"vegetarisch":w==="veganistische"?"veganistisch":w).sort().join(" ");}
export async function resolveNote(s:NotesSession,title:string,fetcher:typeof fetch=fetch,allowTopic=false){
 if(!titleOK(title))fail(400,"Noem de exacte memotitel.");const f=await findNote(s,`name='${escaped(title.trim())}'`,fetcher);if(f&&idOK(f.id))return getNote(s,f.id,fetcher);
 // Safe speech spelling/word-order fallback: match the entire normalized
 // title, never just one dish keyword or a different recipe variant.
 const key=memoTitleKey(title);if(!key||!allowTopic&&key.split(" ").length<2)fail(404,"Geen exacte eigen Focus-memo gevonden. Open de memo eerst.");
 const phrase=(text:string)=>" "+text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")+" ";
 const matches=new Map<string,NotesArchiveItem>();const topics=new Map<string,NotesArchiveItem>();let token:string|undefined;const seen=new Set<string>();
 for(let page=0;page<5;page++){const list=await listNotes(s,token,fetcher);for(const n of list.notes){if(memoTitleKey(n.title)===key)matches.set(n.id,n);if(allowTopic&&phrase(n.title).includes(phrase(title)))topics.set(n.id,n);}if(matches.size>1)fail(409,"Meer dan één memo past bij deze titel. Open de bedoelde memo.");if(!list.nextPageToken){if(!matches.size&&topics.size>1)fail(409,"Meerdere memo’s passen bij dit onderwerp. Geef een specifieker onderwerp of open de bedoelde memo.");const hit=matches.values().next().value??(topics.size===1?topics.values().next().value:undefined);if(hit)return getNote(s,hit.id,fetcher);break}if(seen.has(list.nextPageToken))break;seen.add(list.nextPageToken);token=list.nextPageToken;}
 return fail(404,"Geen unieke eigen Focus-memo in de gekozen map gevonden. Open de memo eerst.");
}
// A native caller whose HTTP acknowledgement was lost may verify a prior
// creation by its original request ID, exact content and owner scope. This
// endpoint can never create or modify a Google file.
export async function resolveCreationReceipt(s:NotesSession,title:string,subtitle:string,body:NotesBlock[],requestId:string,researchAt?:number,fetcher:typeof fetch=fetch,designValue?:unknown,designSpecValue?:unknown){
 const design=notesDesign(designValue),spec=notesSpec(designSpecValue);if(!requestOK(requestId))fail(400,"Uniek verzoek ontbreekt.");const blocks=composeBlocks(title,subtitle,body,researchAt),existing=await findNote(s,`appProperties has { key='focusNoteRequest' and value='${requestId}' }`,fetcher);if(!existing||!idOK(existing.id))return fail(404,"Geen bevestigde eerdere memo gevonden.");const verified=await readReplaced(s,existing.id,blocks,title.trim(),title.trim(),fetcher,Date.now()+12_000);if(!verified)throw new NotesError(409,"De eerdere Google-memo kon nog niet volledig worden bevestigd.","create_confirmation_pending","unknown");return designReceipt(verified,design,spec);
}
// A newly authorized create/replace may correct actual missing styles ONCE,
// and only on this same verified file/revision and exact structured content.
// No insert/delete/image/rename, no correction from a regular GET or replay.
async function correctNewDesign(s:NotesSession,v:Awaited<ReturnType<typeof readDoc>>,blocks:NotesBlock[],expectedName:string,previousName:string,fetcher:typeof fetch,deadline:number,spec?:MemoDesignSpec){
 if(!spec||!designPhotoPlaced(v.doc.blocks,spec)||!v.storedDesignSpec||encodeMemoDesignSpec(spec)!==encodeMemoDesignSpec(v.storedDesignSpec)||!sameBlocks(v.doc.blocks,blocks)||v.fileName!==expectedName||!v.doc.revisionId||!flexibleDesignMismatch(v.doc.blocks,v.visual,spec,v.styleContext)||deadline-Date.now()<3000)return v;
 const requests:any[]=[];
 if(spec.version===2)requests.push(pageBackgroundRequest(spec,v.tabId));
 for(const [i,b] of blocks.entries()){const startIndex=v.positions[i],endIndex=startIndex+(b.kind==="image"?2:b.text.length+1),range={startIndex,endIndex,tabId:v.tabId};const wanted=memoDesignStyles(spec,b.kind,b.url,memoBlockRole(blocks,i));
  const fields=[...Object.keys(wanted.paragraph)];if(!wanted.paragraph.borderBottom)fields.push("borderBottom");
  requests.push({updateParagraphStyle:{range,paragraphStyle:wanted.paragraph,fields:fields.join(",")}});
  if(b.text.length)requests.push({updateTextStyle:{range:{...range,endIndex:endIndex-1},textStyle:wanted.text,fields:Object.keys(wanted.text).join(",")}});
 }
 const bounded:typeof fetch=(url,init)=>fetcher(url,{...init,signal:AbortSignal.any([...(init?.signal?[init.signal]:[]),AbortSignal.timeout(Math.max(1,deadline-Date.now()))])});
 try{await google(`${DOCS}/${v.doc.id}:batchUpdate`,s.token,{method:"POST",body:JSON.stringify({requests,writeControl:{requiredRevisionId:v.doc.revisionId}})},bounded);}catch{/* Never repeat a miss or uncertain style mutation. Read same doc once below. */}
 const read=await readReplaced(s,v.doc.id,blocks,expectedName,previousName,fetcher,deadline);return read??v;
}
export async function createNote(s:NotesSession,title:string,subtitle:string,body:NotesBlock[],requestId:string,researchAt?:number,fetcher:typeof fetch=fetch,designValue?:unknown,designSpecValue?:unknown){
 const design=notesDesign(designValue),spec=notesSpec(designSpecValue);if(!requestOK(requestId))fail(400,"Uniek verzoek ontbreekt.");const deadline=Date.now()+45_000,blocks=composeBlocks(title,subtitle,body,researchAt);validateDesignContent(blocks,spec);const where=`appProperties has { key='focusNoteRequest' and value='${requestId}' }`;
 const existing=await findNote(s,where,fetcher);if(existing){const verified=await readReplaced(s,existing.id,blocks,title.trim(),title.trim(),fetcher,deadline);if(verified)return designReceipt(verified,design,spec);throw new NotesError(409,"Een eerder verzoek heeft al een memo gemaakt; controleer diezelfde memo. Sla niet opnieuw op.","create_confirmation_pending","unknown");}
 let created:any;try{created=await google(`${DRIVE}/files?fields=id`,s.token,{method:"POST",body:JSON.stringify({name:title.trim(),mimeType:NOTE,parents:[s.folder.id],appProperties:{focusNoteKind:"note-v1",focusNoteOwner:ownerKey(s.owner),focusNoteRequest:requestId,...(spec?{focusMemoDesign:encodeMemoDesignSpec(spec)}:{})}})},fetcher);}catch{/* provider may have created the file; only reconcile read-only */}
 if(!created||!idOK(created.id)){let recovered:any;try{recovered=await findNote(s,where,fetcher)}catch{}if(recovered&&idOK(recovered.id)){const verified=await readReplaced(s,recovered.id,blocks,title.trim(),title.trim(),fetcher,deadline);if(verified)return designReceipt(verified,design,spec);}throw new NotesError(409,"Google heeft de nieuwe memo niet volledig bevestigd. Controleer de map; sla niet opnieuw op.","create_file_unconfirmed","unknown");}
 const id=created.id,current=await readDoc(s,id,fetcher);if(current.doc.body||current.fileName!==title.trim())throw new NotesError(409,"De nieuwe memo is onverwacht al gevuld of hernoemd. Open dezelfde memo; sla niet opnieuw op.","create_confirmation_pending","unknown");
 let bodyAck=false;try{await google(`${DOCS}/${id}:batchUpdate`,s.token,{method:"POST",body:JSON.stringify({requests:formatNote(blocks,current.tabId,design,spec),writeControl:{requiredRevisionId:current.doc.revisionId}})},fetcher);bodyAck=true}catch{/* never repeat the write after uncertain response */}
 const verified=await readReplaced(s,id,blocks,title.trim(),title.trim(),fetcher,deadline);
 if(!verified)throw new NotesError(409,bodyAck?"Google heeft de nieuwe memo geschreven, maar de eindcontrole is nog niet rond. Open dezelfde memo; sla niet opnieuw op.":"De nieuwe Google-memo kon niet volledig worden bevestigd. Open dezelfde memo; sla niet opnieuw op.",bodyAck?"create_confirmation_pending":"create_batch_unconfirmed",bodyAck?"body":"unknown");
 return designReceipt(await correctNewDesign(s,verified,blocks,title.trim(),title.trim(),fetcher,deadline,spec),design,spec);
}


// Explicit replacement of one existing, app-owned recipe note. The regular
// same-structure PATCH path stays unchanged. No file creation or deletion.
// A provider acknowledgement and readback are separate stages. Never repeat
// a document-changing request after a timeout or inconsistent readback.
const sameBlocks=(a:NotesBlock[],b:NotesBlock[])=>a.length===b.length&&a.every((v,i)=>v.kind===b[i].kind&&v.text===b[i].text&&v.url===b[i].url&&sameMedia(v.media,b[i].media));
const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
async function readReplaced(s:NotesSession,id:string,blocks:NotesBlock[],expectedName:string,previousName:string,fetcher:typeof fetch,deadline:number){
  for(const wait of [0,250,750]){
    if(Date.now()+wait>=deadline)break;if(wait)await pause(wait);
    try{
      const remaining=deadline-Date.now();if(remaining<=0)break;
      const bounded:typeof fetch=(url,init)=>fetcher(url,{...init,signal:AbortSignal.any([...(init?.signal?[init.signal]:[]),AbortSignal.timeout(Math.max(1,deadline-Date.now()))])});
      const v=await readDoc(s,id,bounded);
      if(v.doc.id!==id||!sameBlocks(v.doc.blocks,blocks))continue;
      // Drive file.name is authoritative for the archive/title. Docs may
      // briefly report the former name after a confirmed same-ID rename.
      if(v.fileName===expectedName&&(v.doc.title===expectedName||v.doc.title===previousName))return {...v,doc:{...v.doc,title:v.fileName}};
    }catch{/* retry only read-only verification of the same ID */}
  }
  return null;
}
// A redesign may add only a single grounded lead and one validated licensed
// image/credit pair. Original blocks must remain byte-for-byte, in order.
export function verifiedPhotoGeometry(before:NotesMedia|undefined,after:NotesMedia|undefined,fullWidth?:number){
 if(sameMedia(before,after))return true;
 if(!validMedia(before)||!validMedia(after)||fullWidth===undefined||after.width!==fullWidth||after.height!==Math.round(before.height*fullWidth/before.width))return false;
 return sameMedia(before,{...after,width:before.width,height:before.height});
}
// Compare all non-photo blocks exactly while allowing the existing image
// pair to move only to the explicitly selected closed style placement.
function existingPhotoChange(old:NotesBlock[],next:NotesBlock[],spec:MemoDesignSpec,fullWidth?:number){
 const a=old.findIndex(b=>b.kind==="image"),b=next.findIndex(v=>v.kind==="image");if(a<0||b<0||!validMediaPair(old)||!validMediaPair(next))return null;
 const oldPhoto=old[a],newPhoto=next[b],oldCredit=old[a+1],newCredit=next[b+1];
 const width=spec.version===2&&spec.imageWidth==="full"?fullWidth:undefined;
 if(spec.version===2&&spec.imageWidth==="full"&&(width===undefined||newPhoto.media?.width!==width))return null;
 if(!sameBlocks([oldCredit],[newCredit])||!verifiedPhotoGeometry(oldPhoto.media,newPhoto.media,width))return null;
 if(!sameBlocks(old.filter((_,i)=>i!==a&&i!==a+1),next.filter((_,i)=>i!==b&&i!==b+1))||!designPhotoPlaced(next,spec))return null;
 return {oldIndex:a,newIndex:b,oldPhoto,newPhoto,credit:oldCredit,move:a!==b,resize:!sameMedia(oldPhoto.media,newPhoto.media)};
}
export function redesignAdditions(original:NotesBlock[],proposed:NotesBlock[],title:string):boolean{
 if(sameBlocks(original,proposed))return true;
 const copy=[...proposed];let additions=0;
 if(!original.some(b=>b.kind==="image")){
  const image=copy.findIndex(b=>b.kind==="image");if(image>=0){const pair=copy.slice(image,image+2);if(pair.length!==2||!validMediaPair(pair)||pair[1].kind!=="source")return false;copy.splice(image,2);additions++;}
 }
 const ingredientHeading=original.findIndex(b=>b.kind==="heading"&&b.text==="Ingrediënten"),prepHeading=original.findIndex(b=>b.kind==="heading"&&b.text==="Bereiding");
 const firstHeading=original.findIndex(b=>b.kind==="heading");
 const source=original.some(b=>b.kind==="source"&&b.url?.startsWith("https://"));
 if(source&&ingredientHeading>=0&&prepHeading>ingredientHeading&&firstHeading>=0&&!original.slice(0,firstHeading).some(b=>b.kind==="paragraph")){
   const ni=original.slice(ingredientHeading+1,prepHeading).filter(b=>b.kind==="paragraph").length;
   const tail=original.slice(prepHeading+1);const stop=tail.findIndex(b=>["heading","divider","source"].includes(b.kind));
   const ns=tail.slice(0,stop<0?tail.length:stop).filter(b=>b.kind==="paragraph"&&/^\d+\. /.test(b.text)).length;
   const leads=[`Aan de slag met ${title}: ${ni} ingrediënten en benodigdheden, met de bereiding in ${ns} stappen.`,`Voor ${title} vind je hieronder ${ni} ingrediënten en benodigdheden, gevolgd door ${ns} bereidingsstappen.`,`${title} bereiden? Hieronder staan ${ni} ingrediënten en benodigdheden en ${ns} stappen voor de bereiding.`];
   if(ni>=2&&ns>=2&&copy[0]?.kind==="paragraph"&&leads.includes(copy[0].text)&&!sameBlocks(original,copy)){copy.shift();additions++}
 }
 return additions<=2&&sameBlocks(original,copy);
}
// Two provider revisions by documented Docs API limitation. Stage one inserts
// an empty table only; original content remains completely intact until the
// exact atomic second batch copies the contents and removes the old sections.
export async function redesignRecipeColumns(s:NotesSession,id:string,revisionId:string,title:string,subtitle:string,body:NotesBlock[],expectedDate:unknown,designSpecValue:unknown,fetcher:typeof fetch=fetch){
 const spec=notesSpec(designSpecValue);if(!spec||spec.version!==2||spec.layout!=="stack"||spec.detailTreatment!=="readableSteps"||!titleOK(title)||typeof revisionId!=="string"||!revisionId||typeof expectedDate!=="string")fail(400,"Een bevestigde bestaande memo en geschikte redactionele vormgeving zijn nodig.");
 const old=await readDoc(s,id,fetcher),blocks=old.doc.blocks,bounds=recipeSectionBounds(blocks),width=old.doc.contentWidthPt;
 if(old.recipeTable||old.doc.revisionId!==revisionId||old.doc.title!==title||old.fileName!==title||old.doc.blocks[1]?.text!==subtitle||old.doc.blocks[2]?.text!==expectedDate||!bounds||!width||width<320||!sameBlocks(blocks.slice(4),body)||!old.storedDesignSpec||encodeMemoDesignSpec(old.storedDesignSpec)!==encodeMemoDesignSpec(spec)||flexibleDesignMismatch(blocks,old.visual,spec,old.styleContext))throw new NotesError(409,"De huidige inhoud, revisie, papierbreedte of oorspronkelijke vormgeving is niet exact bevestigd.","replace_preflight");
 const {ingredientsStart:i,preparationStart:j,endExclusive:end}=bounds,leftPt=Math.floor(width*.35),rightPt=width-leftPt;if(leftPt<100||rightPt<=leftPt)throw new NotesError(409,"Er is onvoldoende werkelijke papierbreedte.","replace_preflight");
 const tabId=old.tabId,at=old.positions[i],deadline=Date.now()+45_000;
 const batch=(rev:string,requests:any[])=>google(`${DOCS}/${id}:batchUpdate`,s.token,{method:"POST",body:JSON.stringify({requests,writeControl:{requiredRevisionId:rev}})},fetcher);
 const stagedRead=async()=>{if(Date.now()>=deadline)return null;try{return await readDoc(s,id,fetcher,true)}catch{return null}};
 const identical=(r:Awaited<ReturnType<typeof readDoc>>)=>r.tabId===tabId&&r.doc.id===id&&r.doc.title===title&&r.fileName===title&&r.doc.contentWidthPt===width&&sameBlocks(r.doc.blocks,blocks)&&r.storedDesignSpec&&encodeMemoDesignSpec(r.storedDesignSpec)===encodeMemoDesignSpec(spec)&&!flexibleDesignMismatch(blocks,r.visual,spec,r.styleContext);
 try{await batch(revisionId,[{insertTable:{rows:1,columns:2,location:{index:at,tabId}}}])}catch{/* Unknown mutation. Inspect same document only. */}
 const staged=await stagedRead(),t=staged?.recipeTable;
 const stageExact=!!staged&&!!t&&staged.doc.revisionId!==revisionId&&identical(staged)&&t.at===i&&t.blankStart===at&&t.start===at+1&&t.left.length===1&&t.right.length===1&&rawParagraphText(t.left[0])==="\n"&&rawParagraphText(t.right[0])==="\n"&&staged.positions[i]===t.end&&staged.positions[end]>t.end;
 if(!stageExact||!staged||!t)throw new NotesError(409,"De lege tabel kon niet exact worden bevestigd; er is geen oorspronkelijke inhoud verwijderd. Open dezelfde memo.","replace_confirmation_pending","unknown");
 const left=blocks.slice(i,j),right=blocks.slice(j,end),leftText=left.map(b=>b.text).join("\n"),rightText=right.map(b=>b.text).join("\n"),leftStart=t.left[0].startIndex,rightStart=t.right[0].startIndex;
 const requests:any[]=[{deleteContentRange:{range:{startIndex:staged.positions[i],endIndex:staged.positions[end],tabId}}},{insertText:{location:{index:rightStart,tabId},text:rightText}},{insertText:{location:{index:leftStart,tabId},text:leftText}}];
 const location={index:t.start,tabId};for(const [column,widthPt] of [leftPt,rightPt].entries())requests.push({updateTableColumnProperties:{tableStartLocation:location,columnIndices:[column],tableColumnProperties:{widthType:"FIXED_WIDTH",width:dim(widthPt)},fields:"widthType,width"}});
 const background={color:{rgbColor:memoPaperColor(spec)}},border={color:background,width:dim(0),dashStyle:"SOLID"};for(let column=0;column<2;column++)requests.push({updateTableCellStyle:{tableRange:{tableCellLocation:{tableStartLocation:location,rowIndex:0,columnIndex:column},rowSpan:1,columnSpan:1},tableCellStyle:{backgroundColor:background,contentAlignment:"TOP",paddingTop:dim(0),paddingBottom:dim(0),paddingLeft:dim(column===1?12:0),paddingRight:dim(column===0?8:0),borderTop:border,borderBottom:border,borderLeft:border,borderRight:border},fields:"backgroundColor,contentAlignment,paddingTop,paddingBottom,paddingLeft,paddingRight,borderTop,borderBottom,borderLeft,borderRight"}});
 for(const [section,start,base] of [[left,leftStart,i],[right,rightStart+leftText.length,j]] as const){let pos=start;for(const [n,b] of section.entries()){const range={startIndex:pos,endIndex:pos+b.text.length+1,tabId},wanted=memoDesignStyles(spec,b.kind,b.url,memoBlockRole(blocks,base+n)),paragraph={namedStyleType:b.kind==="heading"?"HEADING_1":b.kind==="subheading"?"HEADING_2":"NORMAL_TEXT",...wanted.paragraph},fields=[...Object.keys(paragraph)];if(!wanted.paragraph.borderBottom)fields.push("borderBottom");requests.push({updateParagraphStyle:{range,paragraphStyle:paragraph,fields:fields.join(",")}},{updateTextStyle:{range:{...range,endIndex:range.endIndex-1},textStyle:wanted.text,fields:Object.keys(wanted.text).join(",")}});pos=range.endIndex;}}
 try{await batch(staged.doc.revisionId,requests)}catch{/* Unknown second batch; never send it again. */}
 const final=await stagedRead();if(final&&final.doc.revisionId!==staged.doc.revisionId&&identical(final)&&verifiedRecipeColumns(final,spec))return designReceipt(final,undefined,spec);
 // No rollback when the provider revision/content is uncertain. Only our exact
 // still-empty table at the *same* stage-one revision may be removed; a late
 // second batch cannot race this rollback because both require that revision.
 if(final&&final.doc.revisionId===staged.doc.revisionId&&identical(final)&&final.recipeTable?.start===t.start&&final.recipeTable.end===t.end&&final.recipeTable.left.length===1&&final.recipeTable.right.length===1&&rawParagraphText(final.recipeTable.left[0])==="\n"&&rawParagraphText(final.recipeTable.right[0])==="\n"){
   try{await batch(final.doc.revisionId,[{deleteContentRange:{range:{startIndex:t.blankStart,endIndex:t.end,tabId}}}])}catch{/* Do not retry rollback. */}
 }
 throw new NotesError(409,"De twee kolommen zijn nog niet volledig bevestigd. Er wordt niet opnieuw geschreven; controleer dezelfde memo.","replace_confirmation_pending","unknown");
}
export async function redesignNote(s:NotesSession,id:string,revisionId:string,title:string,subtitle:string,body:NotesBlock[],expectedDate:unknown,designSpecValue:unknown,fetcher:typeof fetch=fetch){
 const spec=notesSpec(designSpecValue);if(!spec||spec.version!==2||typeof revisionId!=="string"||!revisionId||revisionId.length>300||!titleOK(title)||typeof expectedDate!=="string")fail(400,"Benoem de bestaande memo en het nieuwe ontwerp.");
 const current=await readDoc(s,id,fetcher),old=current.doc.blocks;if(current.recipeTable)fail(409,"De bestaande tabelmemo moet in Google Docs worden bewerkt.");
 if(current.doc.revisionId!==revisionId||current.doc.title!==title||current.fileName!==title||old[0]?.text!==title||old[1]?.text!==subtitle||old[2]?.kind!=="date"||old[2].text!==expectedDate||old[3]?.kind!=="divider")throw new NotesError(409,"De bestaande memo is intussen gewijzigd.","replace_preflight");
 const proposed=composeBlocks(title,subtitle,body,undefined);proposed[2]={...old[2]};validateDesignContent(proposed,spec);
 const same=sameBlocks(old,proposed),photo=existingPhotoChange(old,proposed,spec,current.doc.contentWidthPt);
 if(spec.imageWidth==="full"&&(!current.doc.contentWidthPt||proposed.find(b=>b.kind==="image")?.media?.width!==current.doc.contentWidthPt))throw new NotesError(409,"De werkelijke papierbreedte voor de foto is niet bevestigd.","replace_preflight");
 if(!photo&&!redesignAdditions(old.slice(4),body,title))throw new NotesError(409,"De oorspronkelijke memoinhoud kan niet veilig behouden blijven.","replace_preflight");
 // Newly approved intro/photo content follows the existing atomic exact
 // replacement; an existing photo resize/relocation never rewrites body text.
 if(!same&&!photo)return replaceNote(s,id,revisionId,title,title,subtitle,body,undefined,fetcher,undefined,spec,expectedDate);
 const deadline=Date.now()+45_000,requests:any[]=[pageBackgroundRequest(spec,current.tabId)],tabId=current.tabId;
 let positions=current.positions;
 if(photo&&(photo.move||photo.resize)){
  const start=current.positions[photo.oldIndex];const size=photo.newPhoto.media!;
  if(photo.move){
   if(photo.oldIndex+2>=old.length)throw new NotesError(409,"Deze bestaande fotoplaatsing kan niet veilig worden verplaatst.","replace_preflight");
   const end=current.positions[photo.oldIndex+2];
   positions=[];let offset=1;for(const b of proposed){positions.push(offset);offset+=b.kind==="image"?2:b.text.length+1;}
   const target=positions[photo.newIndex];
   requests.push({deleteContentRange:{range:{startIndex:start,endIndex:end,tabId}}},{insertText:{location:{index:target,tabId},text:"\n"+photo.credit.text+"\n"}},{insertInlineImage:{uri:size.fileUrl,location:{index:target,tabId},objectSize:{width:dim(size.width),height:dim(size.height)}}});
  }else if(photo.resize){
   requests.push({deleteContentRange:{range:{startIndex:start,endIndex:start+1,tabId}}},{insertInlineImage:{uri:size.fileUrl,location:{index:start,tabId},objectSize:{width:dim(size.width),height:dim(size.height)}}});
  }
 }
 for(const [i,b] of proposed.entries()){const startIndex=positions[i],endIndex=startIndex+(b.kind==="image"?2:b.text.length+1),range={startIndex,endIndex,tabId};const wanted=memoDesignStyles(spec,b.kind,b.url,memoBlockRole(proposed,i));const namedStyleType=({title:"TITLE",subtitle:"SUBTITLE",heading:"HEADING_1",subheading:"HEADING_2"} as Record<string,string>)[b.kind]??"NORMAL_TEXT";
  const paragraph=photo?.move?{namedStyleType,...wanted.paragraph}:wanted.paragraph;
  const fields=[...Object.keys(paragraph)];if(!wanted.paragraph.borderBottom)fields.push("borderBottom");requests.push({updateParagraphStyle:{range,paragraphStyle:paragraph,fields:fields.join(",")}});if(b.text.length){const fields=Object.keys(wanted.text);if(photo?.move&&!wanted.text.link)fields.push("link");requests.push({updateTextStyle:{range:{...range,endIndex:endIndex-1},textStyle:wanted.text,fields:fields.join(",")}});}}
 if(same&&current.storedDesignSpec&&encodeMemoDesignSpec(current.storedDesignSpec)===encodeMemoDesignSpec(spec)&&!flexibleDesignMismatch(old,current.visual,spec,current.styleContext))throw new NotesError(409,"Deze vormgeving is al toegepast.","replace_preflight");
 try{await google(`${DOCS}/${id}:batchUpdate`,s.token,{method:"POST",body:JSON.stringify({requests,writeControl:{requiredRevisionId:revisionId}})},fetcher)}catch{/* Unknown mutation; only read same file. */}
 const updated=await readReplaced(s,id,proposed,title,title,fetcher,deadline);
 if(!updated||updated.doc.revisionId===revisionId||flexibleDesignMismatch(proposed,updated.visual,spec,updated.styleContext))throw new NotesError(409,"De gewijzigde vormgeving kon nog niet volledig worden bevestigd; open dezelfde memo.","replace_confirmation_pending","unknown");
 try{await google(`${DRIVE}/files/${id}?fields=id,name`,s.token,{method:"PATCH",body:JSON.stringify({appProperties:{focusMemoDesign:encodeMemoDesignSpec(spec)}})},fetcher)}catch{/* Metadata may be written; read-only reconcile. */}
 const receipt=await readReplaced(s,id,proposed,title,title,fetcher,deadline);if(!receipt)throw new NotesError(409,"De nieuwe vormgeving is nog niet volledig bevestigd.","replace_confirmation_pending","body");
 const result=designReceipt(receipt,undefined,spec);if(!result.designSpecApplied)throw new NotesError(409,"De nieuwe vormgeving is nog niet volledig bevestigd.","replace_confirmation_pending","body");return result;
}
export async function replaceNote(s:NotesSession,id:string,revisionId:string,expectedTitle:string,title:string,subtitle:string,body:NotesBlock[],researchAt?:number,fetcher:typeof fetch=fetch,designValue?:unknown,designSpecValue?:unknown,expectedDate?:unknown){
  const design=notesDesign(designValue),spec=notesSpec(designSpecValue);if(typeof revisionId!=="string"||!revisionId||revisionId.length>300||!titleOK(expectedTitle))fail(400,"Benoem de bestaande notitie en bevestigde revisie.");
  const deadline=Date.now()+45_000,blocks=composeBlocks(title,subtitle,body,researchAt);validateDesignContent(blocks,spec);const current=await readDoc(s,id,fetcher);if(current.recipeTable)fail(409,"De bestaande tabelmemo moet in Google Docs worden bewerkt.");
  if(current.doc.revisionId!==revisionId||current.doc.title!==expectedTitle||current.fileName!==expectedTitle)throw new NotesError(409,"De bestaande memo is intussen gewijzigd. Open haar opnieuw.","replace_preflight");
  // Editorial revision preserves the actual prior date, never a guessed
  // date or timestamp. The exact provider preflight remains authoritative.
  if(expectedDate!==undefined){const date=current.doc.blocks[2];if(typeof expectedDate!=="string"||date?.kind!=="date"||date.text!==expectedDate||!/^((Onderzocht)|(Opgesteld)) op /.test(expectedDate))throw new NotesError(409,"De oorspronkelijke memodatum kon niet worden bevestigd.","replace_preflight");blocks[2]={...date};}

  const tabId=current.tabId,oldLength=current.doc.body.length,formatted=formatNote(blocks,tabId,design,spec);
  const requests:any[]=[];
  if(oldLength)requests.push({deleteContentRange:{range:{startIndex:1,endIndex:oldLength+1,tabId}}});
  requests.push({updateParagraphStyle:{range:{startIndex:1,endIndex:2,tabId},paragraphStyle:{namedStyleType:"NORMAL_TEXT"},fields:"namedStyleType,borderBottom,spaceAbove,spaceBelow,lineSpacing,alignment,shading,indentStart,indentEnd,keepWithNext"}});
  requests.push(formatted[0]);const bodyLength=blocks.map(b=>b.text).join("\n").length;
  if(bodyLength)requests.push({updateTextStyle:{range:{startIndex:1,endIndex:bodyLength+1,tabId},textStyle:{},fields:"link,bold,italic,underline,strikethrough,foregroundColor,fontSize,weightedFontFamily"}});
  requests.push(...formatted.slice(1));
  if(current.storedDesignSpec?.version===2&&spec?.version!==2)requests.push({updateDocumentStyle:{documentStyle:{background:{color:{color:{rgbColor:{red:1,green:1,blue:1}}}}},fields:"background",tabId}});
  // Reconcile an uncertain response by reading, never retrying the mutation.
  let bodyAck=false;try{await google(`${DOCS}/${id}:batchUpdate`,s.token,{method:"POST",body:JSON.stringify({requests,writeControl:{requiredRevisionId:revisionId}})},fetcher);bodyAck=true}catch{/* response may have been lost */}
  const replaced=await readReplaced(s,id,blocks,expectedTitle,expectedTitle,fetcher,deadline);
  if(!replaced)throw new NotesError(409,bodyAck?"Google heeft de inhoud gewijzigd, maar de eindcontrole is nog niet rond. Open dezelfde memo; sla niet opnieuw op.":"De Google-bewerking is niet bevestigd. Controleer dezelfde memo; sla niet opnieuw op.",bodyAck?"replace_body_pending":"replace_batch_unconfirmed",bodyAck?"body":"unknown");
  const wantedMetadata=spec?encodeMemoDesignSpec(spec):undefined,priorMetadata=current.storedDesignSpec?encodeMemoDesignSpec(current.storedDesignSpec):undefined;const changeMetadata=wantedMetadata!==priorMetadata;
  if(title.trim()===expectedTitle&&!changeMetadata)return designReceipt(await correctNewDesign(s,replaced,blocks,title.trim(),expectedTitle,fetcher,deadline,spec),design,spec);
  // Exact body already verified. Rename once, then reconcile through the
  // authoritative Drive metadata and actual Google Docs structured contents.
  let renameAck=false;try{const result=await google(`${DRIVE}/files/${id}?fields=id,name`,s.token,{method:"PATCH",body:JSON.stringify({name:title.trim(),...(changeMetadata?{appProperties:{focusMemoDesign:wantedMetadata??null}}:{})})},fetcher);renameAck=result.id===id&&result.name===title.trim()}catch{/* may have succeeded; only read back */}
  const verified=await readReplaced(s,id,blocks,title.trim(),expectedTitle,fetcher,deadline);
  if(verified)return designReceipt(await correctNewDesign(s,verified,blocks,title.trim(),expectedTitle,fetcher,deadline,spec),design,spec);
  throw new NotesError(409,renameAck?"Google heeft de memo gewijzigd en hernoemd; alleen de eindcontrole is nog niet rond. Open dezelfde memo, sla niet opnieuw op.":"De inhoud van de memo is bevestigd; de nieuwe titel nog niet. Open dezelfde memo, sla niet opnieuw op.",renameAck?"replace_confirmation_pending":"replace_rename_pending",renameAck?"rename":"body");
}
