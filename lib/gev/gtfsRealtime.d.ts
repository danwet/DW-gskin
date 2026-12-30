export type VehiclePosition={id:string;lat:number;lon:number;bearing:number|null;speedMps:number|null;timestamp:number|null;routeId:string|null;label:string|null};
export function decodeVehiclePositions(bytes:Uint8Array|ArrayBuffer):{version:string|null;timestamp:number|null;incrementality:number;entityCount:number;truncated:boolean;vehicles:VehiclePosition[]};
