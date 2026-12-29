import {getToken} from 'next-auth/jwt';
import {upgradeWebSocket,type WebSocketData} from '@vercel/functions';
import {isHoofdEigenaar} from '@/lib/eigenaar';
import {createPeerTestRelay} from '@/lib/sam-peer-test-relay';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
export const preferredRegion='fra1';
const origin='https://dw-gskin.vercel.app';
const attach=createPeerTestRelay();
export async function GET(request:Request){
 if(new URL(request.url).origin!==origin||request.headers.get('origin')!==origin||request.headers.get('upgrade')?.toLowerCase()!=='websocket'||!process.env.AUTH_SECRET)return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}});
 // Decode existing signed session only. No Supabase, Google refresh, or credential forwarding.
 const token=await getToken({req:request,secret:process.env.AUTH_SECRET,secureCookie:true,cookieName:'__Secure-authjs.session-token',salt:'__Secure-authjs.session-token'}).catch(()=>null);
 if(!token?.sub||!isHoofdEigenaar(token.email))return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}});
 const owner=token.sub;
 return upgradeWebSocket(ws=>{const p=attach(owner,ws);ws.on('message',(data:WebSocketData,isBinary:boolean)=>{if(isBinary){ws.close(1008,'Ongeldige test');return}p.message(data.toString())});ws.on('close',p.close);ws.on('error',p.close)});
}
