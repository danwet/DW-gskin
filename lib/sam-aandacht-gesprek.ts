// A genuine native greeting does not deliver a queued message. A completed
// owner response authorizes precisely the batch present when it was offered.
export type AandachtBatch={owner:string;epoch:number;keys:readonly string[];fase:'aanbod'|'bevestigd'|'wacht'};
export function beginAandacht(owner:string,epoch:number,keys:readonly string[]):AandachtBatch{return {owner,epoch,keys:[...new Set(keys)],fase:'aanbod'};}
export function bevestigAandacht(batch:AandachtBatch|null,owner:string,epoch:number):AandachtBatch|null{
 return batch?.owner===owner&&batch.epoch===epoch&&batch.fase==='aanbod'?{...batch,fase:'bevestigd'}:batch;
}
export function eindeAandacht(batch:AandachtBatch|null,owner:string,epoch:number):AandachtBatch|null{
 return batch?.owner===owner&&batch.epoch===epoch&&batch.fase==='aanbod'?{...batch,fase:'wacht'}:batch;
}
export function aandachtToegestaan(batch:AandachtBatch|null,owner:string,epoch:number,key:string):boolean{
 return !!batch&&batch.owner===owner&&batch.epoch===epoch&&batch.fase==='bevestigd'&&batch.keys.includes(key);
}
export function behoudActueleAandacht(batch:AandachtBatch|null,owner:string,epoch:number,keys:readonly string[]):AandachtBatch|null{
 return batch?.owner===owner&&batch.epoch===epoch&&batch.keys.some(k=>keys.includes(k))?batch:null;
}
