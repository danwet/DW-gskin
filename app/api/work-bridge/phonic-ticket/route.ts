import {sessionUser} from '@/lib/api-auth';
import {isHoofdEigenaar} from '@/lib/eigenaar';
import {workBridgeConfig} from '@/lib/work-web-bridge-server';
import {handlePhonicTicket} from '@/lib/work-web-phonic-ticket';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=15;
export async function POST(request:Request){return handlePhonicTicket(request,workBridgeConfig(),async()=>{const user=await sessionUser();return user&&isHoofdEigenaar(user.email)?user:null;});}
