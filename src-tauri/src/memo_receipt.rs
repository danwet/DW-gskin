//! Minimal owner-local metadata for an explicit, provider-confirmed memo.
//! No document bodies or tokens; one-shot acknowledgement after the UI stores
//! the reminder. An authenticated archive read may deliver a missed receipt.
use serde::{Deserialize,Serialize};use serde_json::{json,Value};use sha2::{Digest,Sha256};
use std::{fs,io::{Read,Write},os::unix::fs::{OpenOptionsExt,PermissionsExt},path::PathBuf,sync::Mutex,time::{SystemTime,UNIX_EPOCH}};
static SLOT:Mutex<()>=Mutex::new(());const MAX:usize=32;const TTL:u64=7*86400;
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(rename_all="camelCase",deny_unknown_fields)]struct Receipt{receipt_id:String,id:String,title:String,url:String,reminder_label:String,at:u64,#[serde(default,skip_serializing_if="Option::is_none")]revision:Option<String>}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()}
fn valid(v:&Receipt)->bool{v.receipt_id.len()==32&&v.receipt_id.bytes().all(|b|b.is_ascii_hexdigit())&&v.id.len()>=8&&v.id.len()<=200&&v.id.bytes().all(|b|b.is_ascii_alphanumeric()||b=='_' as u8||b=='-' as u8)&&v.url==format!("https://docs.google.com/document/d/{}/edit",v.id)&&!v.title.trim().is_empty()&&v.title.chars().count()<=120&&v.reminder_label.chars().count()<=70&&[&v.title,&v.reminder_label].iter().all(|s|!s.chars().any(|c|c.is_control()))&&v.revision.as_ref().is_none_or(|r|!r.is_empty()&&r.len()<=300&&!r.chars().any(|c|c.is_control()))}
fn path(owner:&str)->Option<PathBuf>{if owner.trim().is_empty(){return None}let base=PathBuf::from(std::env::var_os("HOME")?).join(".gskin-office");fs::create_dir_all(&base).ok()?;if fs::symlink_metadata(&base).ok()?.file_type().is_symlink(){return None}fs::set_permissions(&base,fs::Permissions::from_mode(0o700)).ok()?;let hash=format!("{:x}",Sha256::digest(owner.trim().to_ascii_lowercase().as_bytes()));Some(base.join(format!("{hash}.memo-receipts.json")))}
fn read(p:&PathBuf)->Vec<Receipt>{let Ok(meta)=fs::symlink_metadata(p)else{return vec![]};if !meta.is_file()||meta.file_type().is_symlink()||meta.len()>128_000{return vec![]}let mut bytes=Vec::new();let Ok(f)=fs::File::open(p)else{return vec![]};if f.take(128_001).read_to_end(&mut bytes).is_err(){return vec![]}let mut v=serde_json::from_slice::<Vec<Receipt>>(&bytes).unwrap_or_default();let t=now();v.retain(|r|valid(r)&&r.at<=t&&t-r.at<=TTL);v.truncate(MAX);v}
fn write(p:&PathBuf,v:&[Receipt])->bool{let Ok(bytes)=serde_json::to_vec(v)else{return false};let temp=p.with_extension(format!("{}.{}.tmp",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos()));let Ok(mut f)=fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&temp)else{return false};let r=f.write_all(&bytes).and_then(|_|f.sync_all()).and_then(|_|fs::rename(&temp,p));if r.is_err(){let _=fs::remove_file(temp);}r.is_ok()}
fn merge(v:&mut Vec<Receipt>,r:Receipt){v.retain(|x|x.id!=r.id&&x.receipt_id!=r.receipt_id);v.insert(0,r);v.truncate(MAX)}
fn packet(owner:&str,r:&Receipt)->Value{json!({"account":owner,"receiptId":r.receipt_id,"id":r.id,"title":r.title,"url":r.url,"reminderLabel":r.reminder_label})}
pub(crate) fn queue(owner:&str,request:&str,id:&str,title:&str,url:&str,label:&str,revision:Option<&str>)->Option<Value>{let r=Receipt{receipt_id:request.into(),id:id.into(),title:title.into(),url:url.into(),reminder_label:label.into(),at:now(),revision:revision.map(str::to_owned)};if !valid(&r){return None}let _guard=SLOT.lock().ok()?;let p=path(owner)?;let mut v=read(&p);merge(&mut v,r.clone());if !write(&p,&v){return None}Some(packet(owner,&r))}
pub(crate) fn ack(owner:&str,receipt:&str)->bool{
 if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return false}
 let Ok(_guard)=SLOT.lock()else{return false};let Some(p)=path(owner)else{return false};let mut v=read(&p);
 // Only a real queued provider receipt may mark the central post-it step.
 // Unknown receipt IDs are idempotent no-ops, not evidence.
 if let Some(r)=v.iter().find(|r|r.receipt_id==receipt){
  if let Some(root)=crate::assignment_register::lookup_operation(owner,receipt).filter(|root|crate::assignment_register::kind_of(owner,root).as_deref()==Some("research")){
   let state=crate::assignment_register::operation_state(owner,receipt);
   if state.as_deref()!=Some("verified"){
    if !r.revision.as_ref().is_some_and(|rev|crate::assignment_register::mark_operation_verified(owner,&root,receipt,&r.id,rev)){return false}
   }
   if !crate::assignment_register::mark_operation_postit(owner,receipt,&r.id){return false}
  }
 }
 let old=v.len();v.retain(|r|r.receipt_id!=receipt);old==v.len()||write(&p,&v)
}
fn matches_metadata(r:&Receipt,metadata:&Value)->bool{metadata["id"]==r.id&&metadata["title"]==r.title&&metadata["url"]==r.url}
pub(crate) fn confirmed_pending(owner:&str,provider:&Value)->Value{if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return json!([])}let Ok(_guard)=SLOT.lock()else{return json!([])};let Some(p)=path(owner)else{return json!([])};let rows=provider["notes"].as_array();let doc=provider.get("document");json!(read(&p).iter().filter(|r|rows.is_some_and(|a|a.iter().any(|x|matches_metadata(r,x)))||doc.is_some_and(|d|matches_metadata(r,d))).map(|r|packet(owner,r)).collect::<Vec<_>>())}
#[cfg(test)]mod tests{use super::*;#[test]fn receipt_exact_and_bounded(){let r=Receipt{receipt_id:"a".repeat(32),id:"fixture-123".into(),title:"Memo fixture".into(),url:"https://docs.google.com/document/d/fixture-123/edit".into(),reminder_label:"Memo fixture".into(),at:now(),revision:Some("fixture-rev".into())};assert!(valid(&r));assert!(matches_metadata(&r,&packet("fixture@example.invalid",&r)));assert!(!matches_metadata(&r,&json!({"id":"other-123","title":r.title,"url":r.url})));let mut v=vec![];merge(&mut v,r.clone());let mut newer=r;newer.receipt_id="b".repeat(32);merge(&mut v,newer);assert_eq!(v.len(),1);assert_eq!(v[0].receipt_id,"b".repeat(32));}
#[test]fn research_receipt_uses_separate_topic_label(){let r=Receipt{receipt_id:"a".repeat(32),id:"fixture-123".into(),title:"Fictief Merk tegenover een ander systeem".into(),url:"https://docs.google.com/document/d/fixture-123/edit".into(),reminder_label:crate::notes_voice::research_postit_label("Fictief Merk",true),at:now(),revision:Some("fixture-rev".into())};assert!(valid(&r));let value=packet("fixture@example.invalid",&r);assert_eq!(value["title"],"Fictief Merk tegenover een ander systeem");assert_eq!(value["reminderLabel"],"Uitgezocht: Fictief Merk");}}
