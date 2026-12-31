import {zonrichtingOpAarde} from '../hue/astronomie';

type DagNachtScene<L>={light:L;globe:{enableLighting:boolean;dynamicAtmosphereLightingFromSun:boolean};requestRender():void};

/** A local sunlight layer that owns only the globe light while it is active.
 * The caller controls refresh cadence and visibility; no timers or I/O here. */
export function maakDagNachtBesturing<L>(scene:DagNachtScene<L>,maakLicht:(richting:readonly [number,number,number])=>L,donker=true){
  let oud:{light:L;enableLighting:boolean;dynamicFromSun:boolean}|undefined,laatsteTijd:number|undefined;
  const toepassen=(tijd:number)=>{
    const datum=new Date(tijd);if(!Number.isFinite(datum.getTime()))return;
    const [x,y,z]=zonrichtingOpAarde(datum);
    if(!oud)oud={light:scene.light,enableLighting:scene.globe.enableLighting,dynamicFromSun:scene.globe.dynamicAtmosphereLightingFromSun};
    // Cesium's DirectionalLight points in the direction rays travel, i.e.
    // opposite the Earth-to-Sun vector. Ellipsoid normals then determine day.
    scene.light=maakLicht([-x,-y,-z]);
    scene.globe.enableLighting=true;
    scene.globe.dynamicAtmosphereLightingFromSun=false;
    scene.requestRender();
  };
  const herstelLicht=()=>{
    if(!oud)return;
    scene.light=oud.light;
    scene.globe.enableLighting=oud.enableLighting;
    scene.globe.dynamicAtmosphereLightingFromSun=oud.dynamicFromSun;
    oud=undefined;scene.requestRender();
  };
  const toon=(tijd:number)=>{if(!Number.isFinite(tijd))return;laatsteTijd=tijd;if(donker)toepassen(tijd);};
  const thema=(aan:boolean)=>{if(donker===aan)return;donker=aan;if(!donker)herstelLicht();else if(laatsteTijd!==undefined)toepassen(laatsteTijd);};
  const herstel=()=>{laatsteTijd=undefined;herstelLicht();};
  return {toon,herstel,thema};
}
