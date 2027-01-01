//! Central operation marker for an authorized research memo. The existing
//! memo retry record remains an independent write-ahead guard. Never replay
//! a provider call whose central or local outcome could have been dispatched.
use crate::{assignment_register as registry,notes_voice::Job};
pub(crate) struct Lease{owner:String,root:String,operation:String,phase:Phase}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]enum Phase{Prepared,Dispatched,Verified}
impl Lease{
 pub(crate) fn begin(owner:&str,operation:&str,job:&Job)->Result<Option<Self>,&'static str>{
  if matches!(job,Job::Create{authoring:true,..}){let root=registry::stage_authoring_operation(owner,operation,job).ok_or("De exacte eerder goedgekeurde auteursbewerking kon niet veilig worden vastgelegd. Er is niets opgeslagen.")?;return Ok(Some(Self{owner:owner.into(),root,operation:operation.into(),phase:Phase::Prepared}))}
  if registry::operation_retired(owner,operation){return Err("Deze eerdere memo-bewerking is afgesloten vóór verzending; maak geen tweede document.")}
  let Some(root)=registry::lookup_operation(owner,operation)else{return Ok(None)};
  if registry::kind_of(owner,&root).as_deref()!=Some("research"){return Ok(None)}
  if !registry::stage_operation(owner,&root,operation,job){return Err("Opdracht of eerder product kon niet veilig worden vastgelegd; er is niets opnieuw opgeslagen.")}
  if !matches!(registry::operation_state(owner,operation).as_deref(),Some("prepared"|"prewrite_failed")){return Err("Deze bewerking is al verzonden of bevestigd; ik maak geen tweede memo.")}
  Ok(Some(Self{owner:owner.into(),root,operation:operation.into(),phase:Phase::Prepared}))
 }
 pub(crate) fn authorized_partial(&self)->bool{registry::operation_authorized_partial(&self.owner,&self.operation)}
 // Secondary durable record independently proves this same operation
 // never crossed its previous provider write-ahead boundary.
 pub(crate) fn resume_proven_prewrite(&self)->bool{
  self.phase==Phase::Prepared&&(registry::operation_state(&self.owner,&self.operation).as_deref()==Some("prewrite_failed")||registry::mark_operation_prewrite_failed(&self.owner,&self.root,&self.operation))
 }
 pub(crate) fn stage_outbound(&self,body:&serde_json::Value)->bool{
  self.phase==Phase::Prepared&&registry::stage_outbound(&self.owner,&self.root,&self.operation,body)
 }
 pub(crate) fn dispatch(&mut self)->bool{
  if self.phase!=Phase::Prepared||!registry::mark_operation_dispatched(&self.owner,&self.root,&self.operation){return false}
  self.phase=Phase::Dispatched;true
 }
 pub(crate) fn verified(&mut self,provider_id:&str,revision:&str)->bool{
  if self.phase!=Phase::Dispatched||!registry::mark_operation_verified(&self.owner,&self.root,&self.operation,provider_id,revision){return false}
  self.phase=Phase::Verified;true
 }
}
impl Drop for Lease{fn drop(&mut self){match self.phase{
 Phase::Prepared=>{if registry::mark_operation_prewrite_failed(&self.owner,&self.root,&self.operation){let _=registry::transition(&self.owner,&self.root,"awaiting_daan","partial_result");if !crate::screen_lock::locked()&&crate::verified_work_owner(&self.owner)&&registry::restore_interrupted_memo_prewrite(&self.owner,&self.root){crate::phonic::wake_research_continuation(&self.owner);}}},
 Phase::Dispatched=>{let _=registry::mark_operation_unknown(&self.owner,&self.root,&self.operation);},
 Phase::Verified=>{}
}}}
