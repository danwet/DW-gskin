/** Native informational conservative connection time; no cap and no invented zero for absent data. */
export function phonicDagBudget(value:unknown,now=Date.now()){
  if(!value||typeof value!=="object")return null;
  const s=value as Record<string,unknown>;
  const seconds=s.daily_conservative_seconds, reset=typeof s.daily_reset_at==="string"?Date.parse(s.daily_reset_at):NaN;
  if(s.usage_is_estimate!==true||typeof seconds!=="number"||!Number.isFinite(seconds)||seconds<0||s.daily_target_seconds!==840||!Number.isFinite(reset)||reset<=now||reset-now>26*60*60*1000)return null;
  const since=typeof s.daily_usage_available_since==="string"?Date.parse(s.daily_usage_available_since):NaN;
  return {seconds,ratio:Math.min(1,seconds/840),reset,availableSince:Number.isFinite(since)&&since<=now?since:null};
}
