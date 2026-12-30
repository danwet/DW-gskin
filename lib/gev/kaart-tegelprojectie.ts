// The local street-map is viewed like a flat cartographic map, while the
// actual Cesium globe, satellite imagery, and non-local flights retain perspective.
export function lokaleStraatprojectie(k:{actief:boolean;straat:boolean;vlucht:boolean;hoogte:number;pitch:number;ortho:boolean}):boolean{
 if(!k.actief||!k.straat||k.vlucht||!Number.isFinite(k.hoogte)||!Number.isFinite(k.pitch)||k.hoogte<=0)return false;
 // Hysteresis keeps scrolling/panning near the boundary from switching
 // projection and imagery repeatedly. Tilted maps remain perspective.
 return k.hoogte<=(k.ortho?220_000:180_000)&&k.pitch<=-(k.ortho?78:85)*Math.PI/180;
}
// Only retain the flat projection for a near-vertical zoom around essentially
// the same geographic centre. Real journeys, even between local places, use
// the existing perspective flight. All distances are local calculations.
export function lokaleStraatzoom(k:{actief:boolean;straat:boolean;hoogte:number;pitch:number;lat:number;lon:number},doel:{hoogte:number;lat:number;lon:number}):boolean{
 if(!lokaleStraatprojectie({...k,vlucht:false,ortho:false})||
    !Number.isFinite(doel.hoogte)||doel.hoogte<3500||doel.hoogte>180_000||
    Math.abs(k.hoogte-doel.hoogte)<10||
    ![k.lat,k.lon,doel.lat,doel.lon].every(Number.isFinite)||
    Math.abs(k.lat)>90||Math.abs(doel.lat)>90||Math.abs(k.lon)>180||Math.abs(doel.lon)>180)return false;
 const rad=Math.PI/180,degLon=((doel.lon-k.lon+540)%360)-180;
 const a=Math.sin((doel.lat-k.lat)*rad/2)**2+Math.cos(k.lat*rad)*Math.cos(doel.lat*rad)*Math.sin(degLon*rad/2)**2;
 const meter=2*6371000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,a))));
 return meter<=Math.min(1000,.05*Math.min(k.hoogte,doel.hoogte));
}
export function gelijkeKaartBreedte(hoogte:number,fov:number,aspect:number):number|null{
 if(![hoogte,fov,aspect].every(Number.isFinite)||hoogte<=0||fov<=0||fov>=Math.PI||aspect<=0)return null;
 // Cesium's perspective FOV is measured in the larger canvas dimension.
 // Equal scale at the surface directly under the camera, with no change in
 // position, orientation, canvas geometry, or camera controls.
 return 2*hoogte*Math.tan(fov/2)*Math.min(1,aspect);
}
