type TitelMetadata={id:string;title:string};
type Herinnering=TitelMetadata&{reminderLabel?:string};

/** Fresh owner-verified metadata may repair existing reminder titles, never create
 * reminders. The request-start titles also prevent a late response undoing a
 * more recent confirmed title event. Keep order, URL and all other fields. */
export function herstelHerinneringTitels<T extends Herinnering>(huidig:T[],voorVerzoek:ReadonlyMap<string,string>,bevestigd:readonly TitelMetadata[]):T[]{
 const titels=new Map(bevestigd.map(n=>[n.id,n.title]));
 let gewijzigd=false;
 const volgend=huidig.map(n=>{
  const titel=titels.get(n.id);
  if(!titel||!titel.trim()||titel.length>1000||titel===n.title||voorVerzoek.get(n.id)!==n.title)return n;
  gewijzigd=true;
  return {...n,title:titel,reminderLabel:titel.trim().slice(0,70)};
 });
 return gewijzigd?volgend:huidig;
}
