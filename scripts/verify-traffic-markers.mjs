import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {DOMParser as XmlParser} from '@xmldom/xmldom';
const out=await build({entryPoints:['lib/gev/focus-layer-data.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {parseTraffic}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
globalThis.DOMParser=class{parseFromString(...args){const d=new XmlParser().parseFromString(...args);d.querySelector=selector=>selector==='parsererror'?d.getElementsByTagName('parsererror')[0]??null:null;return d;}};
const now=Date.now(),field=(k,v)=>'<'+k+'>'+v+'</'+k+'>';
const rows=[
 ['lane','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'laneClosures',causeType:'roadMaintenance'}],
 ['shoulder','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'hardShoulderRunningInOperation'}],
 ['ordinary','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'other',causeType:'roadMaintenance'}],
 ['deviated','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'lanesDeviated'}],
 ['narrow','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'narrowLanes'}],
 ['closure','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'carriagewayClosures',causeType:'roadMaintenance'}],
 ['whole-road','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'roadClosed'}],
 ['rolling','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'rollingRoadBlock'}],
 ['diversion','ReroutingManagement',{reroutingManagementType:'followDiversionSigns'}],
 ['lane-diversion','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'laneClosures',reroutingItineraryDescription:'Omleiding'}],
 ['lane-incident','RoadOrCarriagewayOrLaneManagement',{roadOrCarriagewayOrLaneManagementType:'laneClosures',causeType:'accident'}],
 ['accident','Accident',{}],
 ['obstruction','VehicleObstruction',{vehicleObstructionType:'brokenDownVehicle'}],
 ['bridge','GeneralNetworkManagement',{generalNetworkManagementType:'bridgeSwingInOperation'}],
 ['file','AbnormalTraffic',{probabilityOfOccurrence:'certain',queueLength:400,abnormalTrafficType:'stationaryTraffic',delayTimeValue:700,situationRecordVersionTime:new Date(now).toISOString(),carriageway:'mainCarriageway'}],
];
const xml='<root xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'+field('publicationTime',new Date(now).toISOString())+rows.map(([id,type,fields])=>'<situationRecord id="'+id+'" xsi:type="sit:'+type+'">'+Object.entries(fields).map(([k,v])=>field(k,v)).join('')+'<latitude>52.1</latitude><longitude>4.5</longitude><gmlLineString srsName="WGS 84"><posList>52.1 4.5 52.1 4.51</posList></gmlLineString><alertCDirectionCoded>positive</alertCDirectionCoded><alertCAffectedDirection>aligned</alertCAffectedDirection></situationRecord>').join('')+'</root>';
const {punten}=parseTraffic(xml,now);
assert.deepEqual(punten.map(p=>p.id),['closure','whole-road','rolling','diversion','lane-diversion','lane-incident','accident','obstruction','bridge','file']);
assert.equal(punten.find(p=>p.id==='closure').label,'Rijbaan afgesloten');
assert.equal(punten.find(p=>p.id==='whole-road').label,'Weg afgesloten');
const file=punten.find(p=>p.id==='file');assert.equal(file.fileGemeld,true);assert.equal(file.fileErnst,'rood');assert.deepEqual(file.fileRouteLijn,[4.5,52.1,4.51,52.1]);
console.log('NDW: routine rijstrookmaatregelen verborgen, volledige rijbaan/wegafsluiting, omleiding, ongeval, waarschuwing en echte file behouden');
