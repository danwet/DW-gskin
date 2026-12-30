import {sessionUser} from '@/lib/api-auth';
import {isHoofdEigenaar} from '@/lib/eigenaar';
import {handleWorkBridge,workBridgeConfig} from '@/lib/work-web-bridge-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=180;
export async function POST(request:Request){
 return handleWorkBridge(request,workBridgeConfig(),async()=>{const user=await sessionUser();return user&&isHoofdEigenaar(user.email)?user:null;});
}
