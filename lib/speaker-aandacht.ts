/** UI-only acknowledgement of genuinely blocked, pending speech. An open
 * assignment/decision is separate from an undelivered notification and persists
 * until the authoritative native decision is answered or closed. */
export type ErkendeSignalen={owner:string;keys:readonly string[]};
export type Spraakblokkade={muted:boolean;lockKnown:boolean;locked:boolean;budgetPaused:boolean;attentionWaiting?:boolean};
export function wachtendSpraaksignaal(pending:boolean,toestand:Spraakblokkade):boolean{
 return pending&&(toestand.muted||toestand.lockKnown&&toestand.locked||toestand.budgetPaused||toestand.attentionWaiting===true);
}
export function filterErkendeSignalen(state:ErkendeSignalen,owner:string,meldingen:readonly string[]):ErkendeSignalen{
 if(state.owner!==owner)return {owner,keys:[]};
 const m=new Set(meldingen),keys=state.keys.filter(k=>m.has(k));
 return keys.length===state.keys.length?state:{owner,keys};
}
export function erkendNaKlik(state:ErkendeSignalen,owner:string,keys:readonly string[]):ErkendeSignalen{return {owner,keys:[...new Set([...(state.owner===owner?state.keys:[]),...keys])]};}
export function speakerActie(_muted:boolean,knippert:boolean,besluitWacht=false):"erken"|"wacht"|"toggle"{return knippert?"erken":besluitWacht?"wacht":"toggle";}
