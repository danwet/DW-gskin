//! One bounded owner-local retry record, not conversational memory. Only an
//! explicitly authorized structured job is stored. Dispatch is write-ahead:
//! uncertain provider mutations can never be replayed as a new document.
use crate::notes_voice::Job;use serde::{Deserialize,Serialize};use sha2::{Digest,Sha256};
use std::{fs,io::{Read,Write},os::unix::fs::{OpenOptionsExt,PermissionsExt},path::PathBuf,sync::Mutex,time::{SystemTime,UNIX_EPOCH}};
const TTL:u64=3600;const MAX:usize=160_000;static LAST:Mutex<Option<Record>>=Mutex::new(None);
#[derive(Clone,Copy,Debug,Serialize,Deserialize,PartialEq,Eq)]enum Phase{AwaitingDecision,Preparing,PrewriteFailed,Dispatched,Confirmed,ConfirmedQualityPending}
#[derive(Clone,Serialize,Deserialize)]#[serde(deny_unknown_fields)]struct Record{owner:String,id:String,title:String,job:Option<Job>,at:u64,pid:u32,phase:Phase,durable:bool,#[serde(default)]quality_pending:bool,#[serde(default)]quality_accepted:bool,#[serde(default)]quality_safe:bool}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()}
fn owner_key(owner:&str)->String{owner.trim().to_ascii_lowercase()}
fn valid(r:&Record,owner:&str,t:u64)->bool{r.owner==owner_key(owner)&&r.id.len()==32&&r.id.bytes().all(|b|b.is_ascii_hexdigit())&&!r.title.trim().is_empty()&&r.title.chars().count()<=120&&r.at<=t&&t-r.at<=TTL}
fn safe_retry(r:&Record)->bool{r.phase==Phase::PrewriteFailed||r.phase==Phase::Preparing&&r.pid!=std::process::id()}
fn exact_resume(r:&Record,job:&Job,retry:bool,central_prepared:bool)->bool{
 (retry||central_prepared)&&safe_retry(r)&&r.job.as_ref().and_then(|j|serde_json::to_value(j).ok())==serde_json::to_value(job).ok()
}
fn path(owner:&str)->Option<PathBuf>{if owner.trim().is_empty(){return None}let base=PathBuf::from(std::env::var_os("HOME")?).join(".gskin-office");fs::create_dir_all(&base).ok()?;if fs::symlink_metadata(&base).ok()?.file_type().is_symlink(){return None}fs::set_permissions(&base,fs::Permissions::from_mode(0o700)).ok()?;Some(base.join(format!("{:x}.memo-retry.json",Sha256::digest(owner_key(owner).as_bytes()))))}
fn read(owner:&str)->Option<Record>{let p=path(owner)?;let meta=fs::symlink_metadata(&p).ok()?;if !meta.is_file()||meta.file_type().is_symlink()||meta.len()>MAX as u64{return None}let mut b=Vec::new();fs::File::open(&p).ok()?.take((MAX+1) as u64).read_to_end(&mut b).ok()?;let record:Record=serde_json::from_slice(&b).ok()?;if !valid(&record,owner,now())||!record.durable{let _=fs::remove_file(p);return None}Some(record)}
fn write(record:&Record)->bool{let Some(p)=path(&record.owner)else{return false};if !record.durable{return match fs::remove_file(p){Ok(())=>true,Err(e)=>e.kind()==std::io::ErrorKind::NotFound}}let Ok(b)=serde_json::to_vec(record)else{return false};if b.len()>MAX{return false}let temp=p.with_extension(format!("{}.{}.tmp",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos()));let Ok(mut f)=fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&temp)else{return false};let result=f.write_all(&b).and_then(|_|f.sync_all()).and_then(|_|fs::rename(&temp,&p));if result.is_err(){let _=fs::remove_file(temp);}result.is_ok()}
fn current(slot:&mut Option<Record>,owner:&str)->Option<Record>{if let Some(r)=slot.as_ref().filter(|r|valid(r,owner,now())){return Some(r.clone())}let r=read(owner);*slot=r.clone();r}
pub(crate) fn clear(owner:&str){if let Ok(mut slot)=LAST.lock(){if slot.as_ref().is_some_and(|r|r.owner==owner_key(owner)){*slot=None}if let Some(p)=path(owner){let _=fs::remove_file(p);}}}
pub(crate) fn retire_stopped(owner:&str,id:&str){
 if let Ok(mut slot)=LAST.lock(){
  if current(&mut slot,owner).is_some_and(|r|r.id==id&&r.phase==Phase::AwaitingDecision&&r.quality_pending){
   if let Some(p)=path(owner){let _=fs::remove_file(p);}
   *slot=None;
  }
 }
}
// A new cached-only synthesis may retire the exact old prewrite retry
// record, but never an uncertain/accepted provider mutation. Missing or
// expired secondary evidence cannot itself prove a write; the central
// registry independently requires the genuine no-outbound work history.
pub(crate) fn can_retire_prewrite(owner:&str,id:&str)->bool{if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return false}let Ok(mut slot)=LAST.lock()else{return false};current(&mut slot,owner).is_none_or(|r|r.id!=id||safe_retry(&r))}
pub(crate) fn retire_proven_prewrite(owner:&str,id:&str){if let Ok(mut slot)=LAST.lock(){if current(&mut slot,owner).is_some_and(|r|r.id==id&&safe_retry(&r)){if let Some(p)=path(owner){let _=fs::remove_file(p);}*slot=None;}}}
fn task_title(job:&Job)->Option<String>{match job{Job::Create{title,..}|Job::Replace{title,..}=>Some(title.clone()),Job::Editorial{..}=>Some("Bestaande memo bewerken".into()),_=>None}}
pub(crate) enum Retry{Ready(Job,String,String),Waiting(String),DecisionPending(String),SavedDecisionPending(String),Dispatched(String),Confirmed(String),Missing}
pub(crate) fn lookup(owner:&str)->Retry{if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return Retry::Missing}let Ok(mut slot)=LAST.lock()else{return Retry::Missing};let Some(r)=current(&mut slot,owner)else{return Retry::Missing};match r.phase{Phase::AwaitingDecision=>Retry::DecisionPending(r.title),Phase::ConfirmedQualityPending=>Retry::SavedDecisionPending(r.title),Phase::Confirmed=>Retry::Confirmed(r.title),Phase::Dispatched=>Retry::Dispatched(r.title),_ if safe_retry(&r)=>r.job.map_or(Retry::Missing,|j|Retry::Ready(j,r.id,r.title)),_=>Retry::Waiting(r.title)}}
// A partial research job is held before the user authorizes the changed
// outcome. It is not safe_retry and cannot dispatch as an ordinary retry.
pub(crate) fn hold(owner:&str,job:&Job,root_id:Option<&str>)->bool{
 if !crate::verified_work_owner(owner){return false}
 let Some(title)=task_title(job)else{return false};let mut bytes=[0u8;16];if getrandom::fill(&mut bytes).is_err(){return false}
 let id=bytes.iter().map(|b|format!("{b:02x}")).collect();let Ok(mut slot)=LAST.lock()else{return false};
 if current(&mut slot,owner).is_some_and(|r|matches!(r.phase,Phase::AwaitingDecision|Phase::ConfirmedQualityPending|Phase::Preparing)){return false}
 let r=Record{owner:owner_key(owner),id,title,job:Some(job.clone()),at:now(),pid:std::process::id(),phase:Phase::AwaitingDecision,durable:true,quality_pending:false,quality_accepted:false,quality_safe:false};
 if !valid(&r,owner,now())||!write(&r){return false}let id=r.id.clone();*slot=Some(r);drop(slot);
 let root=root_id.map(str::to_owned);
 let registered=root.as_ref().is_some_and(|root|crate::assignment_register::bind_operation(owner,root,&id)&&crate::assignment_register::package_once(owner,root,"sam","save","Gecontroleerde memo opslaan").is_some_and(|child|crate::assignment_register::transition(owner,&child,"awaiting_daan","partial_result")));
 if !registered||!crate::office::pending_decision(owner,&id,"onderzoek"){clear(owner);return false}
 if let Some(root)=root{let _=crate::assignment_register::transition(owner,&root,"awaiting_daan","partial_result");}true
}
pub(crate) fn decide_partial(owner:&str,save:bool)->Option<(Option<Job>,String,String,bool)>{
 if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return None}
 let mut slot=LAST.lock().ok()?;let mut r=match current(&mut slot,owner){Some(r) if matches!(r.phase,Phase::AwaitingDecision|Phase::ConfirmedQualityPending)=>r,Some(_)=>return None,None if !save=>{drop(slot);return crate::office::cancel_pending_without_context(owner).then_some((None,String::new(),"Eerdere onderzoekstaak".into(),false))},None=>return None};
 let title=r.title.clone();let id=r.id.clone();let root=crate::assignment_register::lookup_operation(owner,&id)?;
 if r.phase==Phase::ConfirmedQualityPending{
  // Document already provider-confirmed. A later quality decision never
  // creates or edits the document a second time.
  if !crate::assignment_register::settle_quality(owner,&root,save){return None}
  if save{let _=crate::assignment_register::review_gate(owner,&root,"final","user_accepted");let _=crate::assignment_register::transition(owner,&root,"confirmed","user_accepted");}else{let _=crate::assignment_register::cancel_unstarted(owner,&root);}
  r.phase=Phase::Confirmed;r.quality_accepted=save;if !write(&r){return None}*slot=Some(r);drop(slot);
  let _=crate::office::resolve_pending(owner,&id,if save{"accepted"}else{"cancelled"});return Some((None,id,title,true))
 }

 if !save{
  if !crate::assignment_register::cancel_unstarted(owner,&root){return None}
  if let Some(p)=path(owner){let _=fs::remove_file(p);}
  *slot=None;drop(slot);let _=crate::office::resolve_pending(owner,&id,"cancelled");return Some((None,id,title,false))
 }
 let job=r.job.clone()?;if r.quality_pending{if !r.quality_safe{return None}if !crate::assignment_register::settle_quality(owner,&root,true){return None}r.quality_accepted=true;}else if crate::assignment_register::kind_of(owner,&root).as_deref()==Some("research")&&!crate::assignment_register::settle_partial_research(owner,&root,true){return None}
 r.phase=Phase::PrewriteFailed;if !write(&r){return None}*slot=Some(r);Some((Some(job),id,title,false))
}
pub(crate) fn hard_quality_pending(owner:&str)->bool{
 if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return false}
 LAST.lock().ok().and_then(|mut slot|current(&mut slot,owner)).is_some_and(|r|r.phase==Phase::AwaitingDecision&&r.quality_pending&&!r.quality_safe)
}
pub(crate) struct Attempt{owner:String,id:String,resumed:bool}
pub(crate) fn begin(owner:&str,id:&str,job:&Job,background:bool,retry:bool,central_prepared:bool)->Result<Option<Attempt>,&'static str>{
 let Some(title)=task_title(job)else{return Ok(None)};let mut slot=LAST.lock().map_err(|_|"retry record locked")?;let previous=current(&mut slot,owner);let resumed=previous.as_ref().is_some_and(|r|r.id==id);
 let mut r=if let Some(prev)=previous.as_ref().filter(|r|r.id==id){
  if !exact_resume(prev,job,retry,central_prepared){return Err("retry record no longer safe or job changed")}prev.clone()
 }else{
  // A central prepared job is exact and already durably authorized. A
  // crash before secondary local staging may therefore resume its same ID.
  if retry&&!central_prepared{return Err("retry record unavailable")}
  if previous.as_ref().is_some_and(|r|matches!(r.phase,Phase::AwaitingDecision|Phase::ConfirmedQualityPending|Phase::Preparing)){return Err("earlier partial decision pending")}
  Record{owner:owner_key(owner),id:id.into(),title,job:Some(job.clone()),at:now(),pid:std::process::id(),phase:Phase::Preparing,durable:background||central_prepared,quality_pending:false,quality_accepted:false,quality_safe:false}
 };
 r.pid=std::process::id();r.phase=Phase::Preparing;if !valid(&r,owner,now())||!write(&r){return Err("retry record unavailable")}*slot=Some(r);Ok(Some(Attempt{owner:owner_key(owner),id:id.into(),resumed}))
}
impl Attempt{fn transition(&self,from:Phase,to:Phase)->bool{let Ok(mut slot)=LAST.lock()else{return false};let Some(mut r)=current(&mut slot,&self.owner).filter(|r|r.id==self.id&&r.phase==from)else{return false};r.phase=to;if to==Phase::Confirmed{r.job=None;}if !write(&r){return false}*slot=Some(r);true}
 pub(crate) fn resumed(&self)->bool{self.resumed}
 pub(crate) fn quality_accepted(&self)->bool{LAST.lock().ok().and_then(|mut slot|current(&mut slot,&self.owner)).is_some_and(|r|r.id==self.id&&r.quality_accepted&&r.phase==Phase::Preparing)}
 pub(crate) fn hold_quality(&self,after_write:bool,allow_accept:bool)->bool{
  let Ok(mut slot)=LAST.lock()else{return false};let Some(mut r)=current(&mut slot,&self.owner).filter(|r|r.id==self.id&&r.phase==if after_write{Phase::Dispatched}else{Phase::Preparing})else{return false};
  r.phase=if after_write{Phase::ConfirmedQualityPending}else{Phase::AwaitingDecision};r.quality_pending=true;r.quality_accepted=false;r.quality_safe=allow_accept;r.at=now();if after_write{r.job=None;}if !write(&r){return false}
  *slot=Some(r);drop(slot);crate::office::pending_decision(&self.owner,&self.id,"kwaliteit")||crate::office::promote_pending_to_quality(&self.owner,&self.id)
 }
 pub(crate) fn dispatch(&self)->bool{self.transition(Phase::Preparing,Phase::Dispatched)}
 pub(crate) fn abort_before_send(&self){let _=self.transition(Phase::Dispatched,Phase::PrewriteFailed);}
 pub(crate) fn confirmed_provider_only(&self)->bool{self.transition(Phase::Dispatched,Phase::Confirmed)}
 pub(crate) fn confirmed(&self)->bool{self.confirmed_provider_only()&&crate::office::resolve_pending(&self.owner,&self.id,"saved")}}
impl Drop for Attempt{fn drop(&mut self){let _=self.transition(Phase::Preparing,Phase::PrewriteFailed);}}
#[cfg(test)]mod tests{use super::*;#[test]fn last_task_retry_safety(){let mut r=Record{owner:"fixture@example.invalid".into(),id:"a".repeat(32),title:"Fixture memo".into(),job:None,at:now(),pid:std::process::id(),phase:Phase::Preparing,durable:true,quality_pending:false,quality_accepted:false,quality_safe:false};assert!(valid(&r,&r.owner,now()));assert!(!valid(&r,"other@example.invalid",now()));assert!(!valid(&r,&r.owner,now()+3601));assert!(!safe_retry(&r));r.phase=Phase::AwaitingDecision;assert!(!safe_retry(&r));r.phase=Phase::Preparing;r.pid=r.pid.wrapping_add(1);assert!(safe_retry(&r));r.phase=Phase::PrewriteFailed;assert!(safe_retry(&r));r.phase=Phase::Dispatched;assert!(!safe_retry(&r));r.phase=Phase::Confirmed;assert!(!safe_retry(&r));r.phase=Phase::ConfirmedQualityPending;assert!(!safe_retry(&r));}}

#[cfg(test)]#[test]fn central_prepared_secondary_record_never_replays_dispatch(){
 let job=Job::Create{authoring:false,title:"Fictieve memo".into(),label:"Fictief".into(),subtitle:"Voorlopige bevindingen".into(),blocks:vec![serde_json::json!({"kind":"paragraph","text":"Fictief brongegeven"})],research_at:Some(1798675200),media_context:None};
 let mut r=Record{owner:"fixture@example.invalid".into(),id:"a".repeat(32),title:"Fictieve memo".into(),job:Some(job.clone()),at:now(),pid:std::process::id(),phase:Phase::PrewriteFailed,durable:true,quality_pending:false,quality_accepted:false,quality_safe:false};
 assert!(exact_resume(&r,&job,false,true));assert!(!exact_resume(&r,&job,false,false));assert!(!exact_resume(&r,&Job::Resolve{title:"Anders".into()},true,true));
 r.phase=Phase::Preparing;assert!(!exact_resume(&r,&job,true,true));r.pid=r.pid.wrapping_add(1);assert!(exact_resume(&r,&job,true,true));
 for phase in [Phase::AwaitingDecision,Phase::Dispatched,Phase::Confirmed,Phase::ConfirmedQualityPending]{r.phase=phase;assert!(!exact_resume(&r,&job,true,true));}
}
