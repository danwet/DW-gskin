//! Typed provider mutations use the existing registry; this never dispatches anything.
use crate::assignment_register as registry;
pub(crate) struct Trace{owner:String,root:String,operation:String,action:String,combined:bool,awaiting_feedback:bool,dispatched:bool,done:bool,retryable:bool,designer_id:Option<String>,quality_id:Option<String>,redesign_writer_id:Option<String>,style_verified:bool,limited:bool}
fn start(owner:&str,id:&str,retry:bool)->bool{
 match registry::state(owner,id).as_deref(){Some("running")=>true,Some("unknown") if retry=>registry::transition(owner,id,"running","prewrite_retry"),_=>registry::transition(owner,id,"running","work_started")}
}
impl Trace{
 pub(crate) fn begin(owner:&str,origin:&str,kind:&str,instruction:&str,operation:&str,retry:bool,awaiting_feedback:bool)->Option<Self>{
  let existing=registry::lookup_operation(owner,operation);let root=match existing{Some(root)=>root,None=>registry::accept(owner,origin,kind,instruction,Some(operation))?};
  let combined=registry::kind_of(owner,&root).as_deref()==Some("research");
  if !start(owner,&root,retry){return None}
  let action=if combined{let id=registry::package_once(owner,&root,"sam","save","Gecontroleerde memo opslaan")?;if !start(owner,&id,retry){return None}id}else{root.clone()};
  let limited=registry::has_optional_fallback(owner,&root);Some(Self{owner:owner.into(),root,operation:operation.into(),action,combined,awaiting_feedback,dispatched:false,done:false,retryable:kind=="memo",designer_id:None,quality_id:None,redesign_writer_id:None,style_verified:false,limited})
 }
 fn start_optional(&self,id:&str)->bool{
  if registry::state(&self.owner,id).as_deref()==Some("unknown")&&self.combined{return registry::resume_optional_prewrite(&self.owner,&self.root,id,&self.operation)}
  start(&self.owner,id,false)
 }
 pub(crate) fn has_limit(&self)->bool{self.limited}
 pub(crate) fn quality_previously_limited(&self)->bool{self.quality_id.as_deref().is_some_and(|id|registry::child_optional_fallback(&self.owner,id))}
 pub(crate) fn instruction(&self)->Option<String>{registry::instruction_of(&self.owner,&self.root)}
 pub(crate) fn quality_instruction(&self)->Option<String>{registry::quality_instruction_of(&self.owner,&self.root)}
 pub(crate) fn needs_quality(&self,substantive:bool)->bool{self.combined||substantive}
 pub(crate) fn plan_quality(&mut self,writer:bool)->bool{
  let Some(quality)=registry::package_once(&self.owner,&self.root,"kwaliteit","quality","Controleer opdracht, bronnen, tekst, ontwerp en werkelijke providerbevestiging")else{return false};
  self.quality_id=Some(quality);
  let Some(designer)=registry::package_once(&self.owner,&self.root,"ontwerp","design","Ontwerp de bevestigde memo-inhoud")else{return false};self.designer_id=Some(designer);
  if writer&&registry::package_once(&self.owner,&self.root,"schrijven","write","Schrijf de gecontroleerde inhoud helder zonder feiten te wijzigen").is_none(){return false}
  if registry::requires_gate(&self.owner,&self.root,"plan")&&!registry::review_gate(&self.owner,&self.root,"plan","scope_agreed"){return false}
  if !writer&&registry::requires_gate(&self.owner,&self.root,"midpoint"){return registry::review_gate(&self.owner,&self.root,"midpoint","handoff_verified")}
  true
 }
 pub(crate) fn plan_editorial_quality(&mut self)->Option<String>{
  let quality=registry::package_once(&self.owner,&self.root,"kwaliteit","quality","Controleer opdracht, bronnen, tekst, ontwerp en werkelijke providerbevestiging")?;self.quality_id=Some(quality);
  let writer=registry::package_once(&self.owner,&self.root,"schrijven","write","Bewerk de bestaande memo volgens de expliciete opdracht zonder bronfeiten te wijzigen")?;
  if registry::requires_gate(&self.owner,&self.root,"plan")&&!registry::review_gate(&self.owner,&self.root,"plan","scope_agreed"){return None}
  self.start_optional(&writer).then_some(writer)
 }
 pub(crate) fn plan_redesign_quality(&mut self)->Option<String>{
  let quality=registry::package_once(&self.owner,&self.root,"kwaliteit","quality","Controleer opdracht, bronnen, tekst, ontwerp en werkelijke providerbevestiging")?;self.quality_id=Some(quality);
  let designer=registry::package_once(&self.owner,&self.root,"ontwerp","design","Herontwerp de bestaande bevestigde memo volgens de expliciete opdracht")?;
  self.designer_id=Some(designer.clone());
  if registry::requires_gate(&self.owner,&self.root,"plan")&&!registry::review_gate(&self.owner,&self.root,"plan","scope_agreed"){return None}
  self.start_optional(&designer).then_some(designer)
 }
 // A requested introduction is a real separate Writer workpackage.
 // All three specialist packages exist before the planning gate. Desi may
 // only start after the checked Writer result and the exact midpoint gate.
 pub(crate) fn plan_redesign_intro(&mut self)->Option<(String,String)>{
  let quality=registry::package_once(&self.owner,&self.root,"kwaliteit","quality","Controleer opdracht, bronnen, tekst, ontwerp en werkelijke providerbevestiging")?;self.quality_id=Some(quality);
  let designer=registry::package_once(&self.owner,&self.root,"ontwerp","design","Herontwerp de bestaande bevestigde memo volgens de expliciete opdracht")?;self.designer_id=Some(designer.clone());
  let writer=registry::package_once(&self.owner,&self.root,"schrijven","write","Schrijf een korte inleiding uitsluitend uit de bestaande bevestigde memo")?;self.redesign_writer_id=Some(writer.clone());
  if !registry::requires_gate(&self.owner,&self.root,"plan")||!registry::review_gate(&self.owner,&self.root,"plan","scope_agreed"){return None}
  self.start_optional(&writer).then_some((writer,designer))
 }
 pub(crate) fn finish_redesign_intro(&self,writer:&str,designer:&str)->bool{
  if self.redesign_writer_id.as_deref()!=Some(writer)||self.designer_id.as_deref()!=Some(designer){return false}
  if !registry::transition(&self.owner,writer,"confirmed","result_ready"){return false}
  if !registry::requires_gate(&self.owner,&self.root,"midpoint")||!registry::review_gate(&self.owner,&self.root,"midpoint","handoff_verified"){return false}
  self.start_optional(designer)
 }
 pub(crate) fn queue_redesign_intro_retry(&mut self,writer:&str)->bool{
  if self.dispatched||!self.combined||self.redesign_writer_id.as_deref()!=Some(writer){return false}
  if !registry::transition(&self.owner,writer,"failed","work_failed"){return false}
  let Some(designer)=self.designer_id.as_deref()else{return false};
  if !registry::transition(&self.owner,designer,"awaiting_daan","partial_result"){return false}
  self.queue_research_quality_retry()
 }
 pub(crate) fn redesign_current_base_changed(&mut self)->bool{
  if self.dispatched||!self.combined||self.done{return false}
  let recorded=registry::record_redesign_current_base_changed(&self.owner,&self.root);if recorded{self.done=true}recorded
 }
 pub(crate) fn redesign_early_failure(&mut self,code:&str,retryable:bool)->bool{
  if self.dispatched||!self.combined||self.done{return false}
  let Some(queued)=registry::record_redesign_early_failure(&self.owner,&self.root,&self.action,code,retryable)else{return false};self.done=true;if retryable{queued}else{true}
 }
 pub(crate) fn quality_start(&self)->bool{self.quality_id.as_deref().is_some_and(|id|self.start_optional(id))}
 pub(crate) fn quality_verified(&self){if let Some(id)=self.quality_id.as_deref(){let _=registry::transition(&self.owner,id,"confirmed","result_ready");}}
 pub(crate) fn quality_pending(&mut self,after_write:bool)->bool{
  let Some(id)=self.quality_id.as_deref()else{return false};
  if !registry::transition(&self.owner,id,"awaiting_daan","partial_result"){return false}
  if self.combined{let _=registry::transition(&self.owner,&self.action,if after_write{"confirmed"}else{"awaiting_daan"},if after_write{"provider_verified"}else{"partial_result"});}
  let ok=registry::transition(&self.owner,&self.root,"awaiting_daan","partial_result");if ok{self.done=true}ok
 }
 // The research manager has used its bounded corrective pass and has
 // proof that no provider write was attempted. Record a terminal outcome.
 pub(crate) fn queue_research_quality_retry(&mut self)->bool{
  if !self.combined||self.dispatched{return false}
  if !self.quality_pending(false){return false}
  crate::phonic::queue_research_continuation(&self.owner,&self.root)
 }
 pub(crate) fn research_quality_failed_before_write(&mut self,codes:&[&str])->bool{
  if !self.combined||self.dispatched{return false}
  let Some(quality)=self.quality_id.as_deref()else{return false};
  if !registry::transition(&self.owner,quality,"failed","work_failed"){return false}
  let _=registry::transition(&self.owner,&self.action,"failed","work_failed");
  let closed=registry::transition(&self.owner,&self.root,"failed","work_failed");
  if closed{self.done=true;let _=registry::record_terminal_quality_rejection(&self.owner,&self.root,quality,codes);}
  closed
 }
 pub(crate) fn writing_plan(&mut self)->Option<String>{
  let writer=registry::package_once(&self.owner,&self.root,"schrijven","write","Schrijf de gecontroleerde inhoud helder zonder feiten te wijzigen")?;
  let designer=registry::package_once(&self.owner,&self.root,"ontwerp","design","Ontwerp de bevestigde memo-inhoud")?;
  self.designer_id=Some(designer);
  if registry::requires_gate(&self.owner,&self.root,"plan")&&!registry::review_gate(&self.owner,&self.root,"plan","scope_agreed"){let _=registry::transition(&self.owner,&writer,"failed","work_failed");return None}
  self.start_optional(&writer).then_some(writer)
 }
 pub(crate) fn writing_result(&mut self,id:&str,ready:bool,fallback:bool){
   let limited=!ready&&fallback&&registry::mark_optional_fallback(&self.owner,&self.root,id,"writer_unavailable");
   self.limited|=limited;if !limited{let _=registry::transition(&self.owner,id,if ready{"confirmed"}else{"failed"},if ready{"result_ready"}else{"work_failed"});}
   if (ready||limited)&&registry::requires_gate(&self.owner,&self.root,"midpoint"){let _=registry::review_gate(&self.owner,&self.root,"midpoint","handoff_verified");}
 }
 pub(crate) fn designer(&mut self)->Option<String>{
  let id=registry::package_once(&self.owner,&self.root,"ontwerp","design","Ontwerp de bevestigde memo-inhoud")?;
  if registry::state(&self.owner,&id).as_deref()==Some("confirmed"){self.designer_id=Some(id.clone());return Some(id)}
  if !self.start_optional(&id){return None}self.designer_id=Some(id.clone());Some(id)
 }
 pub(crate) fn design_result(&mut self,id:&str,ready:bool,fallback:bool){
  let limited=!ready&&fallback&&registry::mark_optional_fallback(&self.owner,&self.root,id,"designer_unavailable");
  self.limited|=limited;if !limited{let _=registry::transition(&self.owner,id,if ready{"confirmed"}else{"failed"},if ready{"result_ready"}else{"work_failed"});}
 }
 pub(crate) fn redesign_manager_fallback(&mut self,code:&str,objections:&[&str])->bool{
  let ok=self.quality_id.as_deref().is_some_and(|id|registry::mark_redesign_manager_fallback(&self.owner,&self.root,id,code,objections));self.limited|=ok;ok
 }
 pub(crate) fn quality_fallback(&mut self,code:&str){
  if let Some(id)=self.quality_id.as_deref(){self.limited|=registry::mark_optional_fallback(&self.owner,&self.root,id,code);}
 }
 pub(crate) fn dispatch(&mut self)->bool{
  if !registry::transition(&self.owner,&self.action,"dispatched","provider_dispatched"){return false}
  self.dispatched=true;if self.combined&&!self.awaiting_feedback&&!registry::transition(&self.owner,&self.root,"dispatched","provider_dispatched"){return false}true
 }
 // The caller has proved that the HTTP request was never sent.
 pub(crate) fn abort_before_send(&mut self){
  let _=registry::transition(&self.owner,&self.action,"unknown","interrupted");
  if self.combined{let _=registry::transition(&self.owner,&self.root,"awaiting_daan","partial_result");}
  self.dispatched=false;self.done=true;
 }
 pub(crate) fn confirmed(&mut self,style_verified:bool){
  self.style_verified=style_verified;
  let accepted=registry::has_user_acceptance(&self.owner,&self.root);
  if self.combined{let _=registry::transition(&self.owner,&self.action,"confirmed","provider_verified");}
  if self.designer_id.is_none()||self.style_verified||accepted||self.limited{
   let _=registry::review_gate(&self.owner,&self.root,"final",if self.limited{"product_with_limits"}else if accepted{"user_accepted"}else{"packages_verified"});
  }
  if !self.combined||!self.awaiting_feedback{
   if accepted{
    if registry::state(&self.owner,&self.root).as_deref()!=Some("awaiting_daan"){let _=registry::transition(&self.owner,&self.root,"awaiting_daan","partial_result");}
    let _=registry::transition(&self.owner,&self.root,"confirmed","user_accepted");
   }else{let _=registry::transition(&self.owner,&self.root,"confirmed","provider_verified");}
  }
  self.done=true;
 }
}
impl Drop for Trace{fn drop(&mut self){
 if self.done{return}
 let (status,evidence)=if self.dispatched{("unknown","receipt_unknown")}else if self.retryable{("unknown","interrupted")}else{("failed","work_failed")};
 let _=registry::transition(&self.owner,&self.action,status,evidence);
 if self.combined{let _=registry::transition(&self.owner,&self.root,if self.dispatched&&!self.awaiting_feedback{"unknown"}else{"awaiting_daan"},if self.dispatched&&!self.awaiting_feedback{"receipt_unknown"}else{"partial_result"});}
}}
