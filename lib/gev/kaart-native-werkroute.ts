import {valideerWerkroute,werkrouteKader,type WerkrouteLijn} from './werkroute-kaart';
import {leesWerkrit} from '../werkrit-schema';
/** Only called from the native toolbar click; never from browser/remote UI.
 * The current Mac position is resolved by the existing verified route helper. */
export async function vraagNativeWerkroute(account:string,signal:AbortSignal):Promise<{lijn:WerkrouteLijn;minuten:number}>{
 if(!account||signal.aborted)throw Error('Werkroute geannuleerd.');
 const adres=leesWerkrit(account)?.adres;
 const r=await fetch('/native/werkroute-kaart',{method:'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(48000)]),headers:{'Content-Type':'application/json'},body:JSON.stringify({account,...(adres?{adres}:{})})});
 signal.throwIfAborted();
 const d=await r.json().catch(()=>null);signal.throwIfAborted();
 if(!r.ok||d?.beschikbaar!==true)throw Error(typeof d?.reden==='string'&&d.reden.length<=200?d.reden:'Werkroute niet beschikbaar. Controleer je werkadres en Mac-locatietoegang.');
 const lijn=valideerWerkroute(d.lijn),minuten=d.minuten;
 if(!lijn||!werkrouteKader(lijn)||!Number.isInteger(minuten)||minuten<1||minuten>360)throw Error('Geen actuele betrouwbare werkroute ontvangen.');
 return {lijn,minuten};
}
