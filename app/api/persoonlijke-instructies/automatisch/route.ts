import { sessionUser, unauthorized } from "@/lib/api-auth";
import { AutomatischeWerkafsprakenFout, valideerAutomatischeRegels, bewaarAutomatischeWerkafspraken, leesCanoniekeWerkafspraken } from "@/lib/agent/persoonlijke-instructies";
export const dynamic = "force-dynamic";
const antwoord=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
function mislukt(error:unknown){
  if(error instanceof AutomatischeWerkafsprakenFout)return antwoord({error:error.message},error.status);
  return antwoord({error:"Persoonlijke instellingen zijn niet bevestigd beschikbaar."},503);
}
async function leesBegrensdeJson(request:Request):Promise<unknown>{
  const max=32_768;
  if(Number(request.headers.get("content-length"))>max||!request.body)throw new AutomatischeWerkafsprakenFout(400,"Ongeldige automatische werkafspraken.");
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let lengte=0,text="";
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;lengte+=value.byteLength;if(lengte>max){await reader.cancel();throw new Error("size");}text+=decoder.decode(value,{stream:true});}
    return JSON.parse(text+decoder.decode());
  }catch{throw new AutomatischeWerkafsprakenFout(400,"Ongeldige automatische werkafspraken.");}
  finally{reader.releaseLock();}
}
const isAccount=(request:Request,email:string)=>request.headers.get("x-focus-account")?.trim().toLowerCase()===email;
export async function GET(request:Request){
  const user=await sessionUser();if(!user)return unauthorized();
  if(!isAccount(request,user.email))return antwoord({error:"De actieve accountcontext is gewijzigd."},403);
  try{return antwoord(await leesCanoniekeWerkafspraken(user.id));}catch(e){return mislukt(e);}
}
export async function POST(request:Request){
  const user=await sessionUser();if(!user)return unauthorized();
  if(!isAccount(request,user.email))return antwoord({error:"De actieve accountcontext is gewijzigd."},403);
  try{
    const regels=valideerAutomatischeRegels(await leesBegrensdeJson(request));
    return antwoord(await bewaarAutomatischeWerkafspraken(user.id,regels));
  }catch(e){return mislukt(e);}
}
