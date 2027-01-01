/** Native informational conservative connection time; no cap and no invented zero for absent data. */
export function phonicDagBudget(value:unknown,now=Date.now()){
  if(!value||typeof value!=="object")return null;
  const s=value as Record<string,unknown>;
  const seconds=s.daily_conservative_seconds,target=s.daily_target_seconds, reset=typeof s.daily_reset_at==="string"?Date.parse(s.daily_reset_at):NaN;
  if(s.usage_is_estimate!==true||typeof seconds!=="number"||!Number.isFinite(seconds)||seconds<0||typeof target!=="number"||!Number.isFinite(target)||target<0||target>1e9||!Number.isFinite(reset)||reset<=now||reset-now>26*60*60*1000)return null;
  const since=typeof s.daily_usage_available_since==="string"?Date.parse(s.daily_usage_available_since):NaN;
  return {seconds,target,ratio:target===0?1:Math.min(1,seconds/target),reset,availableSince:Number.isFinite(since)&&since<=now?since:null};
}

/** Local conservative estimates, never official provider billing figures. */
export function phonicDagQuotaTekst(budget:ReturnType<typeof phonicDagBudget>){
  if(!budget)return "Verbruik nog niet beschikbaar";
  const minuten=(seconden:number)=>{const waarde=Math.round(seconden/60);return `${waarde} ${waarde===1?"minuut":"minuten"}`;};
  return `${minuten(budget.seconds)} verbruikt van het dynamische dagquotum (${minuten(budget.target)})`;
}

/** Refresh both calendars at the first due boundary; active calls update locally. */
export function phonicBudgetRefreshDelay(value:unknown,monthlyReset:number,now:number,active:boolean){
  const daily=phonicDagBudget(value,now);
  const dayDelay=daily?daily.reset-now+250:60_000;
  const monthDelay=Number.isFinite(monthlyReset)?monthlyReset-now+250:60_000;
  return Math.max(1000,Math.min(dayDelay,monthDelay,active?15_000:Infinity));
}

/** Only a clearly entered, already purchased USD amount; no money movement. */
export function phonicTopupCents(value:string){if(!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(value.trim()))return null;const cents=Math.round(Number(value.trim().replace(",","."))*100);return cents>=1&&cents<=50000?cents:null;}
export function phonicTopupIntent(value:unknown):{id:string;amount_cents:number;reset_day:number;period_end:number}|null{if(!value||typeof value!=="object")return null;const v=value as Record<string,unknown>;return typeof v.id==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v.id)&&typeof v.amount_cents==="number"&&Number.isInteger(v.amount_cents)&&v.amount_cents>=1&&v.amount_cents<=50000&&typeof v.reset_day==="number"&&Number.isInteger(v.reset_day)&&v.reset_day>=1&&v.reset_day<=31&&typeof v.period_end==="number"&&Number.isSafeInteger(v.period_end)&&v.period_end>0?{id:v.id,amount_cents:v.amount_cents,reset_day:v.reset_day,period_end:v.period_end}:null;}
