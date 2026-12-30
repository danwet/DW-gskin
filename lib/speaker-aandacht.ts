/** UI-only acknowledgement of still-pending signals. No queue/task mutation. */
export type ErkendeSignalen={owner:string;keys:readonly string[]};
export function filterErkendeSignalen(state:ErkendeSignalen,owner:string,meldingen:readonly string[],besluiten:readonly string[],besluitenBekend:boolean):ErkendeSignalen{
 if(state.owner!==owner)return {owner,keys:[]};
 const m=new Set(meldingen),b=new Set(besluiten);
 const keys=state.keys.filter(k=>k.startsWith("besluit:")?!besluitenBekend||b.has(k):m.has(k));
 return keys.length===state.keys.length?state:{owner,keys};
}
export function erkendNaKlik(state:ErkendeSignalen,owner:string,keys:readonly string[]):ErkendeSignalen{return {owner,keys:[...new Set([...(state.owner===owner?state.keys:[]),...keys])]};}
export function speakerActie(muted:boolean,knippert:boolean):"erken"|"toggle"{return !muted&&knippert?"erken":"toggle";}
