import type {Map as MapLibreMap,StyleSpecification,LayerSpecification} from 'maplibre-gl';
import {zoekKaartPalet,kaartPaletKleurenVoorModus,type KaartPaletId,type KaartPaletKleuren} from './kaart-palet';
import positron from './openfreemap-positron.json';

// The vector service is keyless/public. All user-specific overlays remain
// local GeoJSON/custom layers and are never submitted to these tile servers.
export const VECTOR_ATTRIBUTION_LABEL='OpenFreeMap © OpenMapTiles · Data from OpenStreetMap';
export const VECTOR_ATTRIBUTION_URL='https://openfreemap.org/';
export const VECTOR_ATTRIBUTION='<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> © <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> · Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · <a href="https://github.com/hyperknot/openfreemap-styles/tree/main/styles/positron" target="_blank" rel="noopener noreferrer">Positron</a>';
const GOEDGEKEURDE_LICHT:KaartPaletKleuren={land:'#ecebef',water:'#c9c7d7',park:'#dedfe3',block:'#e3e1e7',block2:'#d6d3dd',minor:'#fcfbfc',road:'#b5adc9',artery:'#9384b1',place:'#50445f'};
const GOEDGEKEURDE_DONKER:KaartPaletKleuren={land:'#29282e',water:'#22202c',park:'#34343b',block:'#302e36',block2:'#42404b',minor:'#4d4956',road:'#6c6388',artery:'#a290c3',place:'#d3c7ef'};
const LABELGROOTTE=['match',['get','class'],'country',15,'state',12,'city',15,'town',13,'village',11.5,'hamlet',10.5,11] as const;
function kleurPalet(id:KaartPaletId|null,donker:boolean,actief=false){const p=zoekKaartPalet(id);return p?kaartPaletKleurenVoorModus(p,donker,actief):(donker?GOEDGEKEURDE_DONKER:GOEDGEKEURDE_LICHT);}
// Change only named basemap layer colors; overlays are separate sources and
// keep their exact traffic/routes/radar/aircraft colors. Fixed place font
// sizes are screen pixels, independent of vector source tile levels.
const verf=(laag:LayerSpecification,p:KaartPaletKleuren,donker:boolean,standaard:boolean):Record<string,string|number>=>{
 const id=laag.id,bron='source-layer' in laag?laag['source-layer']:undefined;
 const rand=standaard?(donker?'#423b55':'#b8b2c3'):p.block2;
 const sub=standaard?(donker?'#a7a0b7':'#67606f'):p.place;
 const halo=standaard?(donker?'#29262f':'#f7f5f8'):p.land;
 if(laag.type==='background')return {'background-color':p.land};
 if(laag.type==='fill'){
  const kleur=bron==='water'?p.water:bron==='park'||bron==='landcover'?p.park:bron==='building'?p.block2:p.block;
  return {'fill-color':kleur,...(bron==='building'?{'fill-outline-color':p.block2}:{})};
 }
 if(laag.type==='line'){
  const kleur=bron==='waterway'?p.water:bron==='boundary'||/railway/.test(id)?(standaard?(donker?'#554d69':'#c6c1d1'):p.block2):/casing/.test(id)?rand:/motorway|trunk/.test(id)?p.artery:/major/.test(id)?p.road:p.minor;
  return {'line-color':kleur};
 }
 if(laag.type==='symbol'&&laag.layout?.['text-field'])return {'text-color':bron==='place'?p.place:sub,'text-halo-color':halo,'text-halo-width':bron==='place'?1:.7,'text-halo-blur':.3};
 return {};
};
export function maakVectorKaartStijl(id:KaartPaletId|null,donker:boolean,actief=false):StyleSpecification{
 const stijl=structuredClone(positron) as unknown as StyleSpecification,p= kleurPalet(id,donker,actief);
 for(const laag of stijl.layers){
  if(laag.type==='symbol'&&laag['source-layer']==='place'){
   const layout=laag.layout??(laag.layout={});layout['text-size']=structuredClone(LABELGROOTTE) as unknown as typeof layout['text-size'];
   delete layout['icon-image'];delete layout['icon-allow-overlap'];delete layout['icon-optional'];delete layout['icon-size'];layout['text-anchor']='center';layout['text-offset']=[0,0];
  }
  Object.assign(laag.paint??={},verf(laag,p,donker,id===null));
 }
 if(stijl.sources.openmaptiles.type==='vector')stijl.sources.openmaptiles.attribution=VECTOR_ATTRIBUTION;
 return stijl;
}
export function pasVectorPaletToe(map:MapLibreMap,id:KaartPaletId|null,donker:boolean,actief=false):void{
 const p=kleurPalet(id,donker,actief);
 // The immutable style template is also the allowlist. Never recolor live layers.
 for(const laag of (positron.layers as unknown as LayerSpecification[]))if(map.getLayer(laag.id))for(const [eigenschap,waarde] of Object.entries(verf(laag,p,donker,id===null)))map.setPaintProperty(laag.id,eigenschap as Parameters<MapLibreMap['setPaintProperty']>[1],waarde);
}

/** Fade the two water paints with the camera when returning to rest. */
export function pasVectorWaterModusToe(map:MapLibreMap,id:KaartPaletId|null,donker:boolean,actief:boolean,duur=0):void{
 const p=kleurPalet(id,donker,actief);
 for(const [laag,eigenschap] of [['water','fill-color'],['waterway','line-color']] as const){
  if(!map.getLayer(laag))continue;
  map.setPaintProperty(laag,`${eigenschap}-transition`,{duration:duur,delay:0});
  map.setPaintProperty(laag,eigenschap,p.water);
 }
}
