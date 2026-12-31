//! Owner-local reversible editorial story dismissals, not a subject blacklist.
//! No raw title, article, URL, account or model input is persisted here.
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{collections::HashSet,fs,io::Write,os::unix::fs::{OpenOptionsExt,PermissionsExt},path::{Path,PathBuf},sync::{Mutex,atomic::Ordering}};

const MAX_RECORDS:usize=2048;
const MAX_MEMBERS:usize=1200;
const MAX_TOTAL_MEMBERS:usize=32768;
const MAX_BYTES:usize=3*1024*1024;
static STORE:Mutex<()>=Mutex::new(());
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct TopicIdentity{pub id:String,pub stable_key:String,pub members:Vec<String>}
#[derive(Clone,Debug,Serialize,Deserialize,Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct HiddenTopics{stories:Vec<TopicIdentity>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Change{pub account:String,pub id:String,pub hidden:bool}
pub(crate) fn valid_id(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn valid_identity(v:&TopicIdentity)->bool{valid_id(&v.id)&&valid_id(&v.stable_key)&&!v.members.is_empty()&&v.members.len()<=MAX_MEMBERS&&v.members.iter().all(|id|valid_id(id))&&v.members.iter().collect::<HashSet<_>>().len()==v.members.len()}
impl HiddenTopics{
 fn valid(&self)->bool{self.stories.len()<=MAX_RECORDS&&self.stories.iter().map(|s|s.members.len()).sum::<usize>()<=MAX_TOTAL_MEMBERS&&self.stories.iter().all(valid_identity)&&self.stories.iter().map(|s|&s.id).collect::<HashSet<_>>().len()==self.stories.len()}
 /// Only exact story identity and actual source linkage. Never match a title
 /// word, a country, a person, a general subject or inferred keyword.
 pub(crate) fn blocks(&self,id:&str,stable_key:&str,members:&[String])->bool{self.stories.iter().any(|s|s.id==id||s.stable_key==stable_key||members.iter().any(|m|s.members.contains(m)))}
 pub(crate) fn source_hidden(&self,id:&str)->bool{valid_id(id)&&self.stories.iter().any(|s|s.members.iter().any(|m|m==id))}
 fn contains_visible_id(&self,id:&str)->bool{self.stories.iter().any(|s|s.id==id)}
 fn apply(&mut self,visible_id:&str,identity:Option<TopicIdentity>,hidden:bool)->Option<()>{
  if !valid_id(visible_id){return None}
  if hidden{
   if self.contains_visible_id(visible_id){return Some(())}
   let mut identity=identity?;if identity.id!=visible_id{return None}
   identity.members.sort();identity.members.dedup();if !valid_identity(&identity){return None}
   self.stories.push(identity);
   if !self.valid(){self.stories.pop();return None}
  }else{
   // Undo only the exact previously dismissed visible ID, not arbitrary
   // source IDs, another story or an umbrella subject.
   if !self.contains_visible_id(visible_id){return identity.filter(|i|i.id==visible_id&&valid_identity(i)).map(|_|())}
   self.stories.retain(|s|s.id!=visible_id);
  }
  Some(())
 }
}
fn owner_ok(owner:&str,epoch:u64,generation:u64)->bool{crate::verified_work_owner(owner)&&crate::screen_lock::permitted(true,epoch)&&crate::WORK_OWNER_GENERATION.load(Ordering::Acquire)==generation}
fn path(owner:&str,create:bool)->Option<PathBuf>{
 let owner=owner.trim().to_ascii_lowercase();if owner.is_empty()||owner.len()>254||!owner.contains('@')||owner.chars().any(|c|c.is_control()||c.is_whitespace()){return None}
 let dir=PathBuf::from(std::env::var_os("HOME")?).join(".gskin-newsy-topic-preferences");
 if create{fs::create_dir_all(&dir).ok()?}
 match fs::symlink_metadata(&dir){Ok(m)if m.file_type().is_dir()=>{if create{fs::set_permissions(&dir,fs::Permissions::from_mode(0o700)).ok()?}},Err(e)if !create&&e.kind()==std::io::ErrorKind::NotFound=>{},_=>return None}
 Some(dir.join(format!("{:x}.json",Sha256::digest(owner.as_bytes()))))
}
fn load(p:&Path)->Option<HiddenTopics>{match fs::symlink_metadata(p){
 Ok(m)if m.file_type().is_file()&&m.len()<=MAX_BYTES as u64=>{let v:HiddenTopics=serde_json::from_slice(&fs::read(p).ok()?).ok()?;v.valid().then_some(v)},
 Err(e)if e.kind()==std::io::ErrorKind::NotFound=>Some(HiddenTopics::default()),_=>None,
}}
fn save(p:&Path,s:&HiddenTopics,permit:&impl Fn()->bool)->Option<()> {
 if !s.valid()||!permit(){return None}
 let bytes=serde_json::to_vec(s).ok()?;if bytes.len()>MAX_BYTES{return None}
 let mut nonce=[0u8;16];getrandom::fill(&mut nonce).ok()?;
 let tmp=p.with_extension(format!("{:x}.tmp",Sha256::digest(nonce)));
 let mut f=fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&tmp).ok()?;
 let result=(||{f.write_all(&bytes).ok()?;f.sync_all().ok()?;if !permit(){return None}fs::rename(&tmp,p).ok()?;Some(())})();
 if result.is_none(){let _=fs::remove_file(&tmp);}else if let Some(dir)=p.parent(){let _=fs::File::open(dir).and_then(|f|f.sync_all());}
 result
}
pub(crate) fn snapshot(owner:&str,epoch:u64)->Option<HiddenTopics>{
 let generation=crate::WORK_OWNER_GENERATION.load(Ordering::Acquire);if !owner_ok(owner,epoch,generation){return None}
 let _slot=STORE.lock().ok()?;let result=load(&path(owner,false)?)?;owner_ok(owner,epoch,generation).then_some(result)
}
pub(crate) fn change(owner:&str,epoch:u64,id:&str,hidden:bool,authorized:&impl Fn()->bool)->Option<Value>{
 let generation=crate::WORK_OWNER_GENERATION.load(Ordering::Acquire);let permit=||owner_ok(owner,epoch,generation)&&authorized();
 if !valid_id(id)||!permit(){return None}
 // Resolve actual known visible story outside the preference lock. The
 // resolver may read the owner snapshot; never accept arbitrary IDs from UI.
 let identity=crate::newsy_dossier::topic_identity(owner,epoch,id);
 let _slot=STORE.lock().ok()?;if !permit(){return None}
 let p=path(owner,true)?;let mut s=load(&p)?;s.apply(id,identity,hidden)?;
 save(&p,&s,&permit)?;drop(_slot);if !permit(){return None}
 // UI refreshes its current owner page from this actual receipt. No new
 // network, source read, model, background notification or cloud storage.
 Some(json!({"id":id,"hidden":hidden}))
}
#[cfg(test)]mod tests{
 use super::*;
 fn key(n:u8)->String{format!("{n:064x}")}
 fn identity(n:u8,stable:u8,members:&[u8])->TopicIdentity{TopicIdentity{id:key(n),stable_key:key(stable),members:members.iter().map(|n|key(*n)).collect()}}
 #[test]fn exact_story_dismissal_preserves_new_developments_and_undo(){
  let mut h=HiddenTopics::default();assert!(h.apply(&key(1),None,true).is_none());
  assert!(h.apply(&key(1),Some(identity(1,2,&[3,4])),true).is_some());
  assert!(h.blocks(&key(1),&key(8),&[]));assert!(h.blocks(&key(9),&key(2),&[]));assert!(h.blocks(&key(9),&key(8),&[key(4)]));
  assert!(h.source_hidden(&key(3)));assert!(!h.blocks(&key(9),&key(8),&[key(5)]));
  // A genuinely different same-subject development has different exact IDs.
  assert!(h.apply(&key(9),Some(identity(9,8,&[5])),true).is_some());
  assert!(h.apply(&key(3),None,false).is_none());assert!(h.apply(&key(1),None,false).is_some());
  assert!(!h.blocks(&key(1),&key(2),&[key(3)]));assert!(h.blocks(&key(9),&key(8),&[key(5)]));
  assert!(h.apply("bad",None,true).is_none());
 }
 #[test]fn topic_preferences_atomic_scope_and_fail_closed(){
  let mut random=[0u8;16];getrandom::fill(&mut random).unwrap();let dir=std::env::temp_dir().join(format!("focus-topic-prefs-{:x}",Sha256::digest(random)));
  fs::create_dir(&dir).unwrap();let p=dir.join("fixture.json");let mut state=HiddenTopics::default();
  assert!(state.apply(&key(1),Some(identity(1,2,&[3])),true).is_some());assert!(save(&p,&state,&||true).is_some());
  assert!(load(&p).unwrap().source_hidden(&key(3)));assert!(save(&p,&HiddenTopics::default(),&||false).is_none());assert!(load(&p).unwrap().source_hidden(&key(3)));
  assert!(load(&dir.join("other-owner.json")).unwrap().stories.is_empty());let _=fs::remove_file(&p);let _=fs::remove_dir(&dir);
 }
}
