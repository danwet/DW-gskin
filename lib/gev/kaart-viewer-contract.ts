import type {KaartDoel,KaartLaag,KaartSelectie} from './focus-viewer';
import type {KaartKader} from './kaart-frustum';
import type {KaartSnapshot} from './focus-layer-data';
import type {KaartPaletId} from './kaart-palet';
import type {WerkrouteLijn} from './werkroute-kaart';
import type {WebcamViewport} from './windy-webcams';
export type KaartPixel={x:number;y:number};
export type KaartCameraStand=KaartDoel&{richting?:number;helling?:number;vectorZoom?:number};
export type KaartFileResultaat={gemeld:boolean;zwaar:boolean;begrensd:boolean};
/** The dashboard and its voice/route/data logic depend on this contract, never
 * on a specific WebGL engine. All geometry remains in the current renderer. */
export interface KaartRenderer{
 laag(keuze:KaartLaag):Promise<KaartLaag|null>;
 vlieg(doel:KaartDoel,duration?:number,bevestig?:(ok:boolean)=>void):void;
 annuleerVlucht():void;
 zoom(richting:'in'|'uit',bevestig?:(ok:boolean)=>void):void;
 cameraStand():KaartCameraStand;
 webcamViewport?():WebcamViewport|null;
 volgWebcamViewport?(ontvang:()=>void):()=>void;
 stelCamera(stand:KaartCameraStand):void;
 renderFout(ontvang:(err:unknown)=>void):()=>void;
 verzachtStraatOpenen(duur:number):void;
 interactie(aan:boolean):void;zicht(aan:boolean):void;resize():void;kader(k:KaartKader):void;destroy():void;
 palet(id:KaartPaletId|null):void;
 toonLaag(id:string,snapshot:KaartSnapshot,kleur:string):void;verwijderLaag(id:string):void;
 kiesPunt(pos:KaartPixel):KaartSelectie|null;ankerPunt(punt:KaartSelectie):KaartPixel|null;
 toonWerkroute(lijn:WerkrouteLijn,duration:number,signal:AbortSignal):Promise<boolean>;
 verwijderWerkroute():boolean;toonWerkrouteFiles(snapshot:KaartSnapshot):KaartFileResultaat;wisWerkrouteFiles():void;
}
