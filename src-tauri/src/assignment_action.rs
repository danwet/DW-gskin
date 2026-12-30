//! Typed provider mutations use the existing registry; this never dispatches anything.
use crate::assignment_register as registry;
pub(crate) struct Trace{owner:String,root:String,action:String,combined:bool,awaiting_feedback:bool,dispatched:bool,done:bool,retryable:bool,designer_id:Option<String>,style_verified:bool}
fn start(owner:&str,id:&str,retry:bool)->bool{
 match registry::state(owner,id).as_deref(){Some("running")=>true,Some("unknown") if retry=>registry::transition(owner,id,"running","prewrite_retry"),_=>registry::transition(owner,id,"running","work_started")}
}
impl Trace{
 pub(crate) fn begin(owner:&str,origin:&str,kind:&str,instruction:&str,operation:&str,retry:bool,awaiting_feedback:bool)->Option<Self>{
  let existing=registry::lookup_operation(owner,operation);let root=match existing{Some(root)=>root,None=>registry::accept(owner,origin,kind,instruction,Some(operation))?};
  let combined=registry::kind_of(owner,&root).as_deref()==Some("research");
  if !start(owner,&root,retry){return None}
  let action=if combined{let id=registry::package_once(owner,&root,"sam","save","Gecontroleerde memo opslaan")?;if !start(owner,&id,retry){return None}id}else{root.clone()};
  Some(Self{owner:owner.into(),root,action,combined,awaiting_feedback,dispatched:false,done:false,retryable:kind=="memo",designer_id:None,style_verified:false})
 }
 pub(crate) fn writing_plan(&mut self)->Option<String>{
  let writer=registry::package_once(&self.owner,&self.root,"schrijven","write","Schrijf de gecontroleerde inhoud helder zonder feiten te wijzigen")?;
  let designer=registry::package_once(&self.owner,&self.root,"ontwerp","design","Ontwerp de bevestigde memo-inhoud")?;
  self.designer_id=Some(designer);
  if self.combined&&!registry::review_gate(&self.owner,&self.root,"plan","scope_agreed"){let _=registry::transition(&self.owner,&writer,"failed","work_failed");return None}
  start(&self.owner,&writer,false).then_some(writer)
 }
 pub(crate) fn writing_result(&self,id:&str,ready:bool){
   let _=registry::transition(&self.owner,id,if ready{"confirmed"}else{"failed"},if ready{"result_ready"}else{"work_failed"});
   if ready&&self.combined{let _=registry::review_gate(&self.owner,&self.root,"midpoint","handoff_verified");}
 }
 pub(crate) fn designer(&mut self)->Option<String>{
  let id=registry::package_once(&self.owner,&self.root,"ontwerp","design","Ontwerp de bevestigde memo-inhoud")?;
  if registry::state(&self.owner,&id).as_deref()==Some("confirmed"){self.designer_id=Some(id.clone());return Some(id)}
  if !start(&self.owner,&id,false){return None}self.designer_id=Some(id.clone());Some(id)
 }
 pub(crate) fn design_result(&self,id:&str,ready:bool){
  let _=registry::transition(&self.owner,id,if ready{"confirmed"}else{"failed"},if ready{"result_ready"}else{"work_failed"});
 }
 pub(crate) fn dispatch(&mut self)->bool{
  if !registry::transition(&self.owner,&self.action,"dispatched","provider_dispatched"){return false}
  self.dispatched=true;if self.combined&&!self.awaiting_feedback&&!registry::transition(&self.owner,&self.root,"dispatched","provider_dispatched"){return false}true
 }
 pub(crate) fn confirmed(&mut self,style_verified:bool){
  self.style_verified=style_verified;
  if self.combined{let _=registry::transition(&self.owner,&self.action,"confirmed","provider_verified");if self.designer_id.is_none()||self.style_verified{let _=registry::review_gate(&self.owner,&self.root,"final","packages_verified");}if !self.awaiting_feedback{let _=registry::transition(&self.owner,&self.root,"confirmed","provider_verified");}}else{
   if self.designer_id.is_none()||self.style_verified{let _=registry::review_gate(&self.owner,&self.root,"final","packages_verified");}
   let _=registry::transition(&self.owner,&self.action,"confirmed","provider_verified");
  }self.done=true;
 }
}
impl Drop for Trace{fn drop(&mut self){
 if self.done{return}
 let (status,evidence)=if self.dispatched{("unknown","receipt_unknown")}else if self.retryable{("unknown","interrupted")}else{("failed","work_failed")};
 let _=registry::transition(&self.owner,&self.action,status,evidence);
 if self.combined{let _=registry::transition(&self.owner,&self.root,if self.dispatched&&!self.awaiting_feedback{"unknown"}else{"awaiting_daan"},if self.dispatched&&!self.awaiting_feedback{"receipt_unknown"}else{"partial_result"});}
}}
