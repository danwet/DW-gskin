//! Durable owner-local assignment ledger, never a dispatch queue. The state
//! records real accepted typed work and verified receipts, not conversations.
use ring::aead;
use tauri::Manager;
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{fs,io::Write,os::unix::fs::{OpenOptionsExt,PermissionsExt},path::PathBuf,sync::{Mutex,OnceLock},time::{SystemTime,UNIX_EPOCH}};
const MAX:usize=2*1024*1024;
const RETENTION:u64=60*86400;
const RESEARCH_HORIZON:u64=48*3600;
const AUTO_BACKOFF:[u64;8]=[60,180,600,1800,7200,21600,43200,86400];
const SUSTAINED_BACKOFF:[u64;6]=[60,60,120,240,420,600];
const SUSTAINED_HORIZON:u64=4*3600;
fn sustained_root(r:&Row)->bool{r.revision_of.is_none()&&r.research.as_ref().is_some_and(|i|crate::public_info::sustained_research_scope(&i.mode,&i.query,&i.question))}
fn auto_horizon(r:&Row)->u64{if sustained_root(r){SUSTAINED_HORIZON}else{RESEARCH_HORIZON}}
fn auto_budget(r:&Row)->bool{if sustained_root(r){usize::from(r.auto_no_progress)<SUSTAINED_BACKOFF.len()}else{usize::from(r.auto_attempts)<AUTO_BACKOFF.len()}}
fn auto_delay(r:&Row)->u64{if sustained_root(r){SUSTAINED_BACKOFF.get(usize::from(r.auto_no_progress)).copied().unwrap_or(600)}else{AUTO_BACKOFF.get(usize::from(r.auto_attempts)).copied().unwrap_or(86400)}}
fn auto_expired(r:&Row,t:u64)->bool{!auto_budget(r)||r.auto_started.is_some_and(|start|t.saturating_sub(start)>=auto_horizon(r))}
// A separately approved native memo choice starts a bounded product-only
// window. It never resets or enlarges the earlier public search budget.
fn native_memo_prewrite_window(r:&Row,t:u64)->bool{r.decision.as_ref().is_some_and(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approval_evidence.as_deref()==Some("native_ui")&&d.approved_at.is_some_and(|at|at<=t&&t-at<PREPARED_TTL))}
fn prewrite_product_budget(r:&Row,t:u64)->bool{if r.operation_record.as_ref().is_some_and(|o|o.job.as_ref().is_some_and(authoring_job_value))&&r.decision.as_ref().is_some_and(|d|d.approval_evidence.as_deref()==Some("native_ui")){return native_memo_prewrite_window(r,t)&&r.operation_record.as_ref().is_some_and(|o|o.prewrite_resumes<=3)}if r.operation_record.as_ref().is_some_and(|o|o.prewrite_resumes>0){r.operation_record.as_ref().is_some_and(|o|o.prewrite_resumes<=3)&&if r.decision.as_ref().is_some_and(|d|d.approval_evidence.as_deref()==Some("native_ui")){native_memo_prewrite_window(r,t)}else{!auto_expired(r,t)}}else{!auto_expired(r,t)}}


fn authoring_approval_deadline(r:&Row,t:u64)->Option<u64>{let o=r.operation_record.as_ref().filter(|o|o.job.as_ref().is_some_and(authoring_job_value))?;let d=r.decision.as_ref().filter(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some_and(|at|at<=t))?;if !prewrite_product_budget(r,t){return None}let expires=if d.approval_evidence.as_deref()==Some("native_ui"){d.approved_at?.saturating_add(PREPARED_TTL)}else{r.auto_started.unwrap_or(d.approved_at?).saturating_add(auto_horizon(r)).min(o.job_at?.saturating_add(PREPARED_TTL))};(expires>t).then_some(expires)}

static LOCK:Mutex<()>=Mutex::new(());
static BOOT:OnceLock<String>=OnceLock::new();
// Volatile exact work proof. Never restored from durable "running" state.
static LIVE_SCOUT:Mutex<Vec<(String,String)>>=Mutex::new(Vec::new());
fn clear_live(owner:&str,id:&str){if let Ok(mut live)=LIVE_SCOUT.lock(){let owner=owner.trim().to_ascii_lowercase();live.retain(|(o,c)|o!=&owner||c!=id);}}
fn mark_live(owner:&str,id:&str){if account(owner).is_none(){return}if let Ok(mut live)=LIVE_SCOUT.lock(){let owner=owner.trim().to_ascii_lowercase();if !live.iter().any(|(o,c)|o==&owner&&c==id){live.push((owner,id.into()));}}}
fn runtime_active(owner:&str,v:&Ledger,r:&Row)->bool{if r.state!="running"||account(owner).is_none(){return false}let Ok(live)=LIVE_SCOUT.try_lock()else{return false};let owner=owner.trim().to_ascii_lowercase();let active=|c:&Row|c.role=="onderzoek"&&c.kind=="research"&&c.state=="running"&&live.iter().any(|(o,id)|o==&owner&&id==&c.id);if r.parent.is_none(){v.effective_children(&r.id).into_iter().any(active)}else{active(r)}}
fn boot()->Option<&'static str>{if BOOT.get().is_none(){let _=BOOT.set(random_id()?);}BOOT.get().map(String::as_str)}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct Gate{stage:String,tijd:u64,evidence:String,packages:Vec<String>,members:Vec<String>}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]#[serde(deny_unknown_fields)]
struct ResearchIntent{mode:String,query:String,question:String,memo:bool,#[serde(default)]memo_create:bool}
#[derive(Clone,Debug)]pub(crate) struct ResearchRetry{pub root_id:String,pub mode:String,pub query:String,pub question:String,pub memo:Option<bool>,pub memo_create:bool}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct ResearchProgress{phase:String,batches:u32,candidates:u32,inspected:u32,updated:u64}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct StoredResearchResult{answer:String,partial:bool,updated:u64}
#[derive(Clone,Debug)]pub(crate) struct ResearchResult{pub root_id:String,pub child_id:String,pub reference:String,pub status:String,pub answer:String,pub partial:bool,pub updated:u64}
const PREPARED_TTL:u64=3600;
const PREPARED_MAX:usize=64*1024;
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct PreparedMemo{child:String,job:Value,stored:u64,partial:bool}
fn authoring_job_value(job:&Value)->bool{matches!(serde_json::from_value::<crate::notes_voice::Job>(job.clone()),Ok(crate::notes_voice::Job::Create{authoring:true,..}))}
fn scout_product_evidence(child:&Row,job:&Value)->bool{child.state=="confirmed"&&child.evidence==if authoring_job_value(job){"evidence_ready"}else{"result_ready"}}
fn concept_content_digest(job:&Value)->Option<String>{let crate::notes_voice::Job::Create{title,subtitle,blocks,..}=serde_json::from_value::<crate::notes_voice::Job>(job.clone()).ok()? else{return None};Some(format!("{:x}",Sha256::digest(serde_json::to_vec(&(title,subtitle,blocks)).ok()?)))}
// One durable owner-authorized product decision per research root. The
// runtime voice offer/confirmation is presentation context, not authority.
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct DecisionRecord{id:String,kind:String,allowed:Vec<String>,phase:String,created:u64,updated:u64,delivered_at:Option<u64>,approved_action:Option<String>,approval_evidence:Option<String>,approved_at:Option<u64>}
#[derive(Clone,Debug)]pub(crate) struct ApprovedOutput{pub decision_id:String,pub memo:bool,pub phase:String,pub operation:Option<String>}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct CurrentBase{revision:String,digest:String,approved_at:u64}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct OperationRecord{id:String,phase:String,updated:u64,job:Option<Value>,job_at:Option<u64>,provider_id:Option<String>,revision:Option<String>,#[serde(default)]postit_at:Option<u64>,#[serde(default)]feedback_at:Option<u64>,#[serde(default)]outbound:Option<Value>,#[serde(default)]outbound_at:Option<u64>,#[serde(default)]verified_at:Option<u64>,#[serde(default,skip_serializing_if="Option::is_none")]current_base:Option<CurrentBase>,#[serde(default,skip_serializing_if="zero_u8")]prewrite_resumes:u8,#[serde(default,skip_serializing_if="zero_u8")]authoring_format_resumes:u8,#[serde(default,skip_serializing_if="Option::is_none")]authoring_checkpoint:Option<crate::memo_writer::AuthoringCheckpoint>,#[serde(default,skip_serializing_if="Vec::is_empty")]authoring_approvals:Vec<AuthoringApprovalHistory>,#[serde(default,skip_serializing_if="Vec::is_empty")]authoring_revisions:Vec<crate::memo_writer::AuthoringRevision>,#[serde(default,skip_serializing_if="Vec::is_empty")]authoring_reviews:Vec<AuthoringReviewReceipt>,#[serde(default,skip_serializing_if="Vec::is_empty")]authoring_unit_reviews:Vec<crate::memo_quality::AuthoredUnitReceipt>}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]struct AuthoringApprovalHistory{decision:DecisionRecord,ended_at:u64,job_at:u64,prepared_at:Option<u64>,prewrite_resumes:u8,format_resumes:u8}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]struct AuthoringReviewReceipt{record:crate::memo_writer::AuthoringReviewRecord,at:u64}
fn valid_unit_receipt(v:&crate::memo_quality::AuthoredUnitReceipt)->bool{valid_authoring_digest(&v.scope_digest)&&valid_authoring_digest(&v.key)&&matches!(v.kind.as_str(),"fact"|"scope")&&v.outcome=="pass"&&v.anchor=="none"&&v.reason.trim()==v.reason&&(3..=180).contains(&v.reason.chars().count())&&!v.reason.chars().any(|c|c.is_control())&&!v.reason.contains("://")&&!v.reason.contains('@')}
fn valid_authoring_digest(v:&str)->bool{v.len()==64&&v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
pub(crate) fn authoring_draft_digest(scope_digest:&str,base_revision:u32,revision:u32,title:&str,blocks:&[Value])->Option<String>{if !valid_authoring_digest(scope_digest){return None}let encoded=serde_json::to_vec(&json!([scope_digest,base_revision,revision,title,blocks])).ok()?;Some(format!("{:x}",Sha256::digest(encoded)))}
fn authoring_draft_parts(o:&OperationRecord)->Option<(&str,u32,u32,&str,&[Value])>{let c=o.authoring_checkpoint.as_ref().filter(|c|c.finished)?;if let Some(latest)=o.authoring_revisions.last(){if latest.scope_digest!=c.scope_digest||latest.base_revision!=c.revision{return None}Some((&latest.scope_digest,latest.base_revision,latest.revision,&latest.title,&latest.blocks))}else{Some((&c.scope_digest,c.revision,0,c.title.as_deref()?,&c.blocks))}}
fn new_output_decision(t:u64)->Option<DecisionRecord>{Some(DecisionRecord{id:random_id()?,kind:"output_choice".into(),allowed:vec!["memo".into(),"spoken".into()],phase:"offered".into(),created:t,updated:t,delivered_at:None,approved_action:None,approval_evidence:None,approved_at:None})}
fn zero_u8(value:&u8)->bool{*value==0}
fn new_operation(id:&str,t:u64)->OperationRecord{OperationRecord{id:id.into(),phase:"prepared".into(),updated:t,job:None,job_at:None,provider_id:None,revision:None,postit_at:None,feedback_at:None,outbound:None,outbound_at:None,verified_at:None,current_base:None,prewrite_resumes:0,authoring_format_resumes:0,authoring_checkpoint:None,authoring_approvals:vec![],authoring_revisions:vec![],authoring_reviews:vec![],authoring_unit_reviews:vec![]}}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct RevisionTarget{root:String,reference:String,provider_id:String,revision:String,#[serde(default)]editorial:bool,#[serde(default)]design_only:bool}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]#[serde(deny_unknown_fields)]pub(crate) struct EntityOption{pub label:String,pub query:String,pub source:String}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]struct EntityAmbiguityRecord{child:String,choices:Vec<EntityOption>,created:u64,selected:Option<usize>}
#[derive(Clone,Debug)]pub(crate) struct EntityAmbiguityPending{pub root_id:String,pub reference:String,pub choices:Vec<EntityOption>}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct RetiredMemoOperation{operation:String,retired_at:u64,#[serde(default)]job:Option<Value>,#[serde(default)]job_at:Option<u64>,#[serde(default)]decision:Option<DecisionRecord>}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct RetiredConcept{child:String,retired_at:u64,stored:Option<u64>,digest:Option<String>,job:Option<Value>,reason:String}
#[derive(Clone,Serialize,Deserialize)]struct OfficialHint{url:String,granted_at:u64,child:String,#[serde(default,skip_serializing_if="Option::is_none")] corrected_at:Option<u64>,#[serde(default,skip_serializing_if="Option::is_none")] synthesis_retry_at:Option<u64>,#[serde(default,skip_serializing_if="Option::is_none")] comparison_pages:Option<ComparisonPages>}
#[derive(Clone,Serialize,Deserialize)]struct ComparisonPages{urls:Vec<String>,granted_at:u64,child:String,#[serde(default,skip_serializing_if="Option::is_none")] authoring_started_at:Option<u64>,#[serde(default,skip_serializing_if="Option::is_none")] authoring_packaging_retry_at:Option<u64>}
impl std::fmt::Debug for ComparisonPages{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.debug_struct("ComparisonPages").field("granted_at",&self.granted_at).finish_non_exhaustive()}}
impl std::fmt::Debug for OfficialHint{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.debug_struct("OfficialHint").field("granted_at",&self.granted_at).finish_non_exhaustive()}}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct Row{id:String,reference:String,parent:Option<String>,role:String,origin:String,kind:String,instruction:String,operation:Option<String>,state:String,evidence:String,created:u64,updated:u64,boot:String,#[serde(default)]gates:Vec<Gate>,#[serde(default)]research:Option<ResearchIntent>,#[serde(default)]retry_of:Option<String>,#[serde(default)]progress:Option<ResearchProgress>,#[serde(default)]result:Option<StoredResearchResult>,#[serde(default)]prepared:Option<PreparedMemo>,#[serde(default)]decision:Option<DecisionRecord>,#[serde(default)]operation_record:Option<OperationRecord>,#[serde(default)]limitation:Option<String>,#[serde(default,skip_serializing_if="Vec::is_empty")]quality_objections:Vec<String>,#[serde(default,skip_serializing_if="Option::is_none")]terminal_quality_rejection:Option<TerminalQualityRejection>,#[serde(default)]revision_of:Option<RevisionTarget>,#[serde(default)]entity_ambiguity:Option<EntityAmbiguityRecord>,#[serde(default)]auto_attempts:u8,#[serde(default)]auto_due:Option<u64>,#[serde(default)]auto_started:Option<u64>,#[serde(default)]auto_product_claimed:bool,#[serde(default,skip_serializing_if="Option::is_none")]comparison_round:Option<String>,#[serde(default)]auto_no_progress:u8,#[serde(default,skip_serializing_if="Vec::is_empty")]ui_request_ids:Vec<String>,#[serde(default,skip_serializing_if="Option::is_none")]retired_memo:Option<RetiredMemoOperation>,#[serde(default,skip_serializing_if="Option::is_none")]cached_memo_repair_at:Option<u64>,#[serde(default,skip_serializing_if="Option::is_none")] cached_gap_started_at:Option<u64>,#[serde(default)] cached_gap_attempts:u8,#[serde(default)] cached_gap_finished:bool,#[serde(default,skip_serializing_if="Option::is_none")] targeted_comparison_at:Option<u64>,#[serde(default,skip_serializing_if="Option::is_none")] targeted_discovery_at:Option<u64>,#[serde(default)] targeted_discovery_resumes:u8,#[serde(default,skip_serializing_if="Option::is_none")] retired_concept:Option<RetiredConcept>,#[serde(default,skip_serializing_if="Option::is_none")] official_hint:Option<OfficialHint>}
#[derive(Default,Serialize,Deserialize)]#[serde(deny_unknown_fields)]
struct Ledger{year:u64,sequence:u64,rows:Vec<Row>}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()}
fn year(t:u64)->u64{let mut days=t/86400;let mut y=1970;loop{let n=if y%4==0&&(y%100!=0||y%400==0){366}else{365};if days<n{return y}days-=n;y+=1;}}
fn random_id()->Option<String>{let mut b=[0u8;16];getrandom::fill(&mut b).ok()?;Some(b.iter().map(|x|format!("{x:02x}")).collect())}
fn opaque(id:&str)->bool{id.len()==32&&id.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn role(r:&str)->bool{matches!(r,"sam"|"mail"|"betalingen"|"route"|"nieuws"|"onderzoek"|"ontwerp"|"schrijven"|"kwaliteit")}
fn kind(k:&str)->bool{matches!(k,"research"|"agenda"|"task"|"memo"|"map"|"route"|"other"|"design"|"save"|"return"|"write"|"quality")}
fn instruction(s:&str)->Option<String>{let v=s.split_whitespace().collect::<Vec<_>>().join(" ");if v.is_empty()||v.chars().count()>500||s.chars().any(|c|c.is_control()&&!c.is_whitespace()){return None}let lower=v.to_lowercase();if ["bearer ","api_key","apikey","password","wachtwoord","authorization","eyjhb","sk-","ph_"].iter().any(|p|lower.contains(p)){return None}Some(v)}
#[derive(Clone,Debug,Serialize,Deserialize)]struct TerminalQualityRejection{root_updated:u64,child_updated:u64,codes:Vec<String>}
fn substantive_quality_rejection(codes:&[&str])->bool{!codes.is_empty()&&codes.len()<=8&&codes.iter().all(|c|matches!(*c,"opdracht_onvolledig"|"bron_onvoldoende"|"feiten_afwijkend"|"onzekerheid_ontbreekt"|"titel_afwijkend"|"taal_onvoldoende"|"vormgeving_onvoldoende"|"structuur_afwijkend"))}
fn terminal(s:&str)->bool{matches!(s,"confirmed"|"cancelled"|"failed")}
fn transition_allowed(before:&str,after:&str,evidence:&str,parent:bool)->bool{
 if terminal(before)||before==after{return false}
 match after{
 "running"=>matches!(before,"accepted"|"awaiting_confirmation"|"awaiting_daan")&&evidence=="work_started",
 "awaiting_confirmation"=>matches!(before,"accepted"|"running")&&evidence=="confirmation_required",
 "awaiting_daan"=>matches!(before,"accepted"|"running"|"dispatched"|"unknown")&&evidence=="partial_result",
 "dispatched"=>matches!(before,"accepted"|"running"|"awaiting_confirmation"|"awaiting_daan")&&evidence=="provider_dispatched",
 "confirmed"=>match evidence{"provider_verified"=>matches!(before,"dispatched"|"unknown"),"product_delivered"=>parent&&matches!(before,"running"|"awaiting_daan"|"dispatched"|"unknown"),"feedback_delivered"=>matches!(before,"running"|"awaiting_daan"),"user_accepted"=>before=="awaiting_daan","result_ready"|"evidence_ready"=>!parent&&before=="running","bounded_result"=>!parent&&before=="awaiting_daan",_=>false},
 "cancelled"=>evidence=="user_cancelled"&&!matches!(before,"dispatched"|"unknown"),
 "failed"=>evidence=="work_failed"&&!matches!(before,"dispatched"|"unknown"),
 "unknown"=>matches!(before,"accepted"|"running"|"dispatched"|"awaiting_confirmation"|"awaiting_daan")&&matches!(evidence,"interrupted"|"receipt_unknown"),
 _=>false
 }
}
impl Ledger{
 fn recover(&mut self,t:u64){if let Some(b)=boot(){for r in &mut self.rows{if r.boot!=b&&matches!(r.state.as_str(),"accepted"|"running"|"dispatched"){r.evidence=if r.state=="dispatched"{"receipt_unknown"}else{"interrupted"}.into();r.state="unknown".into();r.updated=t;r.boot=b.into();}}}}
 fn retained_authoring_job<'a>(&'a self,t:u64,r:&'a Row)->Option<(&'a OperationRecord,&'a Row)>{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.created>t||t-r.created>=RESEARCH_HORIZON||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return None}
  let d=r.decision.as_ref().filter(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some_and(|at|at<=t))?;let o=r.operation_record.as_ref().filter(|o|r.operation.as_deref()==Some(o.id.as_str())&&opaque(&o.id)&&matches!(o.phase.as_str(),"prepared"|"prewrite_failed")&&o.outbound.is_none()&&o.outbound_at.is_none()&&o.provider_id.is_none()&&o.revision.is_none()&&o.verified_at.is_none()&&o.postit_at.is_none()&&o.feedback_at.is_none()&&o.current_base.is_none())?;let at=o.job_at.filter(|at|*at<=t&&t-*at<RESEARCH_HORIZON&&d.approved_at.is_some_and(|a|a<=*at))?;let job=o.job.as_ref().filter(|j|authoring_job_value(j)&&serde_json::to_vec(j).is_ok_and(|v|v.len()<=PREPARED_MAX))?;let _=at;
  let scouts=self.effective_children(&r.id).into_iter().filter(|c|c.role=="onderzoek"&&c.kind=="research").collect::<Vec<_>>();let [scout]=scouts.as_slice()else{return None};if !scout_product_evidence(scout,job)||!scout.result.as_ref().is_some_and(|v|!v.partial)||scout.operation.is_some()||scout.operation_record.is_some(){return None}
  if let Some(p)=r.prepared.as_ref(){if p.child!=scout.id||p.partial||&p.job!=job||p.stored>t{return None}}
  Some((o,*scout))
 }
 fn authoring_reauthorize_eligible(&self,t:u64,r:&Row)->bool{
  if !matches!((r.state.as_str(),r.evidence.as_str()),("awaiting_daan","partial_result")|("unknown","interrupted")|("failed","work_failed"))||r.auto_due.is_some(){return false}let Some((o,scout))=self.retained_authoring_job(t,r)else{return false};if o.phase!="prewrite_failed"{return false}let mut roles=std::collections::BTreeSet::new();let mut local_failure=false;for c in self.effective_children(&r.id){if c.id==scout.id{continue}if c.operation.is_some()||c.operation_record.is_some()||!roles.insert(c.role.as_str())||!matches!((c.role.as_str(),c.kind.as_str()),("sam","save")|("schrijven","write")|("ontwerp","design")|("kwaliteit","quality"))||!matches!(c.state.as_str(),"accepted"|"failed"|"unknown"|"confirmed")||matches!(c.evidence.as_str(),"provider_verified"|"receipt_unknown"){return false}if c.state=="failed"||c.state=="unknown"&&c.evidence=="interrupted"{local_failure=true}}
  local_failure&&roles.contains("sam")
 }
 fn renew_authoring_product(&mut self,t:u64,reference:&str,expected_updated:u64)->Option<(Row,Vec<Row>)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference&&r.updated==expected_updated)?;if !self.authoring_reauthorize_eligible(t,&self.rows[i]){return None}let (o,scout)=self.retained_authoring_job(t,&self.rows[i])?;let root=self.rows[i].id.clone();let scout_id=scout.id.clone();let job=o.job.clone()?;let previous=AuthoringApprovalHistory{decision:self.rows[i].decision.clone()?,ended_at:t,job_at:o.job_at?,prepared_at:self.rows[i].prepared.as_ref().map(|p|p.stored),prewrite_resumes:o.prewrite_resumes,format_resumes:o.authoring_format_resumes};let mut decision=new_output_decision(t)?;decision.phase="claimed".into();decision.approved_action=Some("memo".into());decision.approval_evidence=Some("native_ui".into());decision.approved_at=Some(t);let ids=self.effective_children(&root).into_iter().filter(|c|c.id!=scout_id).map(|c|c.id.clone()).collect::<Vec<_>>();let mut history=vec![];for id in ids{let c=self.rows.iter_mut().find(|c|c.id==id)?;c.limitation=Some("superseded_before_write".into());c.updated=t;history.push(c.clone());}
  let r=&mut self.rows[i];let o=r.operation_record.as_mut()?;o.authoring_approvals.push(previous);o.prewrite_resumes=0;o.authoring_format_resumes=1;o.job_at=Some(t);o.updated=t;r.prepared=Some(PreparedMemo{child:scout_id,job,stored:t,partial:false});r.decision=Some(decision);r.gates.clear();r.state="unknown".into();r.evidence="interrupted".into();let row=self.restore_fresh_prewrite_handoff(t,&root,false)?;Some((row,history))
 }
 fn authoring_product_deadline(&self,t:u64,r:&Row)->Option<u64>{self.retained_authoring_job(t,r)?;authoring_approval_deadline(r,t)}
 fn authoring_checkpoint_root(&self,t:u64,op:&str)->Option<&Row>{let r=self.rows.iter().find(|r|r.parent.is_none()&&r.operation.as_deref()==Some(op)&&r.state=="running")?;self.authoring_product_deadline(t,r)?;Some(r)}
 fn save_authoring_checkpoint(&mut self,t:u64,op:&str,expected:u32,next:&crate::memo_writer::AuthoringCheckpoint)->Option<()>{
  let r=self.authoring_checkpoint_root(t,op)?;let old=r.operation_record.as_ref()?.authoring_checkpoint.as_ref();if old.map_or(0,|c|c.revision)!=expected||next.revision!=expected.checked_add(1)?||next.scope_digest.len()!=64||!next.scope_digest.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))||next.blocks.len()>110||serde_json::to_vec(next).ok()?.len()>PREPARED_MAX{return None}if next.title.as_ref().is_some_and(|v|v.trim().is_empty()||v.chars().count()>120||v.chars().any(|c|c.is_control()))||next.blocks.iter().any(|b|!b.as_object().is_some_and(|m|m.len()==2)||!matches!(b["kind"].as_str(),Some("paragraph"|"heading"|"subheading"))||!b["text"].as_str().is_some_and(|v|!v.trim().is_empty()&&v.chars().count()<=1800&&!v.chars().any(|c|c.is_control()))){return None}if next.finished&&(next.title.is_none()||next.blocks.len()<2){return None}
  if let Some(old)=old{if old.finished||old.scope_digest!=next.scope_digest||old.title.is_some()&&old.title!=next.title||!next.blocks.starts_with(&old.blocks)||next.blocks.len()==old.blocks.len()&&!next.finished{return None}}else if next.blocks.is_empty(){return None}let id=r.id.clone();self.rows.iter_mut().find(|r|r.id==id)?.operation_record.as_mut()?.authoring_checkpoint=Some(next.clone());Some(())
 }
 fn save_authoring_revision(&mut self,t:u64,op:&str,expected:u32,next:&crate::memo_writer::AuthoringRevision)->Option<()>{
  let r=self.authoring_checkpoint_root(t,op)?;let o=r.operation_record.as_ref()?;let (scope,base,revision,title,body)=authoring_draft_parts(o)?;if expected!=revision||next.revision!=revision.checked_add(1)?||next.scope_digest!=scope||next.base_revision!=base||next.title==title&&next.blocks==body||next.blocks.len()>110||serde_json::to_vec(next).ok()?.len()>PREPARED_MAX{return None}
  let digest=authoring_draft_digest(scope,base,revision,title,body)?;let previous=o.authoring_reviews.iter().rev().find(|q|q.record.scope_digest==scope&&q.record.base_revision==base&&q.record.revision==revision&&q.record.draft_digest==digest)?;if previous.record.state!="rejected"||previous.record.objections.is_empty(){return None}
  let question=quality_instruction_row(r)?;let crate::notes_voice::Job::Create{authoring:true,blocks:source,..}=serde_json::from_value::<crate::notes_voice::Job>(o.job.clone()?).ok()? else{return None};if !crate::memo_writer::authored_prefix_valid(&question,&source,&next.title,&next.blocks){return None}let id=r.id.clone();self.rows.iter_mut().find(|r|r.id==id)?.operation_record.as_mut()?.authoring_revisions.push(next.clone());Some(())
 }
 fn save_authoring_review(&mut self,t:u64,op:&str,record:&crate::memo_writer::AuthoringReviewRecord)->Option<()>{
  let r=self.authoring_checkpoint_root(t,op)?;let o=r.operation_record.as_ref()?;let (scope,base,revision,title,body)=authoring_draft_parts(o)?;if record.scope_digest!=scope||record.base_revision!=base||record.revision!=revision||record.draft_digest!=authoring_draft_digest(scope,base,revision,title,body)?||!valid_authoring_digest(&record.design_digest)||!matches!(record.state.as_str(),"approved"|"rejected"|"unavailable")||record.objections.len()>20||serde_json::to_vec(record).ok()?.len()>16_000||record.codes.len()>11||record.codes.iter().any(|c|!matches!(c.as_str(),"opdracht_onvolledig"|"bron_onvoldoende"|"feiten_afwijkend"|"onzekerheid_ontbreekt"|"titel_afwijkend"|"taal_onvoldoende"|"vormgeving_onvoldoende"|"structuur_afwijkend"|"ontvangst_onbevestigd"|"model_niet_beschikbaar"|"controle_te_omvangrijk")){return None}
  if record.state=="approved"&&(!record.codes.is_empty()||!record.objections.is_empty())||record.state=="rejected"&&(!substantive_quality_rejection(&record.codes.iter().map(String::as_str).collect::<Vec<_>>())||record.objections.iter().any(|q|!record.codes.contains(&q.code)))||record.state=="unavailable"&&(record.codes.is_empty()||!record.objections.is_empty()){return None}
  let question=quality_instruction_row(r)?;let crate::notes_voice::Job::Create{authoring:true,blocks:source,..}=serde_json::from_value::<crate::notes_voice::Job>(o.job.clone()?).ok()? else{return None};let safe=|s:&str,min:usize,max:usize|s.trim()==s&&(min..=max).contains(&s.chars().count())&&!s.chars().any(|c|c.is_control())&&!s.contains("://")&&!s.contains('@');for q in &record.objections{if !safe(&q.quote,3,180)||!safe(&q.reason,12,400){return None}let anchor=match q.block_index{-1=>matches!(q.code.as_str(),"opdracht_onvolledig"|"bron_onvoldoende"|"onzekerheid_ontbreekt")&&question.contains(&q.quote),-2=>q.code=="titel_afwijkend"&&title.contains(&q.quote),-3=>q.code=="vormgeving_onvoldoende",n if n>=0=>body.get(n as usize).and_then(|b|b["text"].as_str()).is_some_and(|s|s.contains(&q.quote)),_=>false};let source_anchor=if q.source_index==-1{q.source_quote.is_empty()&&q.code!="feiten_afwijkend"}else if q.source_index>=body.len() as i64{safe(&q.source_quote,3,180)&&source.get(q.source_index as usize-body.len()).and_then(|b|b["text"].as_str()).is_some_and(|s|s.contains(&q.source_quote))}else{false};if !anchor||!source_anchor{return None}}
  let id=r.id.clone();self.rows.iter_mut().find(|r|r.id==id)?.operation_record.as_mut()?.authoring_reviews.push(AuthoringReviewReceipt{record:record.clone(),at:t});Some(())
 }
 fn authoring_unit_reviews(&self,t:u64,op:&str)->Option<&[crate::memo_quality::AuthoredUnitReceipt]>{let r=self.authoring_checkpoint_root(t,op)?;let o=r.operation_record.as_ref()?;let (scope,..)=authoring_draft_parts(o)?;if o.authoring_unit_reviews.iter().any(|receipt|receipt.scope_digest!=scope||!valid_unit_receipt(receipt)){return None}Some(&o.authoring_unit_reviews)}
 fn save_authoring_unit_review(&mut self,t:u64,op:&str,receipt:&crate::memo_quality::AuthoredUnitReceipt)->Option<()>{
  let r=self.authoring_checkpoint_root(t,op)?;let o=r.operation_record.as_ref()?;let (scope,..)=authoring_draft_parts(o)?;if receipt.scope_digest!=scope||!valid_unit_receipt(receipt){return None}let rows=self.authoring_unit_reviews(t,op)?;if let Some(old)=rows.iter().find(|v|v.key==receipt.key){return (old==receipt).then_some(())}let bytes=serde_json::to_vec(rows).ok()?.len().checked_add(serde_json::to_vec(receipt).ok()?.len())?.checked_add(1)?;if bytes>64_000{return None}let id=r.id.clone();self.rows.iter_mut().find(|r|r.id==id)?.operation_record.as_mut()?.authoring_unit_reviews.push(receipt.clone());Some(())
 }
 fn authoring_checkpoint_preview_eligible(&self,t:u64,r:&Row)->bool{if !matches!((r.state.as_str(),r.evidence.as_str()),("awaiting_daan","partial_result")|("unknown","interrupted")|("failed","work_failed"))||r.auto_due.is_some(){return false}self.retained_authoring_job(t,r).is_some_and(|(o,_)|o.phase=="prewrite_failed"&&authoring_draft_parts(o).is_some())}
 fn authoring_checkpoint_preview(&self,t:u64,reference:&str,expected_updated:u64)->Option<Value>{
  let r=self.rows.iter().find(|r|r.parent.is_none()&&r.reference==reference&&r.updated==expected_updated)?;if !self.authoring_checkpoint_preview_eligible(t,r){return None}let (o,_)=self.retained_authoring_job(t,r)?;let (scope,base,revision,title,body)=authoring_draft_parts(o)?;let crate::notes_voice::Job::Create{authoring:true,blocks:source,..}=serde_json::from_value::<crate::notes_voice::Job>(o.job.clone()?).ok()? else{return None};if !crate::memo_writer::authored_prefix_valid(&quality_instruction_row(r)?,&source,title,body){return None}
  let project=|blocks:&[Value],evidence:bool|->Option<Vec<Value>>{let mut result=vec![];for b in blocks{let kind=b["kind"].as_str()?;let text=b["text"].as_str()?;if !matches!(kind,"heading"|"subheading"|"paragraph"|"divider"|"source")||(!evidence&&matches!(kind,"divider"|"source"))||text.chars().count()>4000||text.chars().any(|c|c.is_control())||kind!="divider"&&text.trim().is_empty(){return None}if kind=="source"{let url=b["url"].as_str().filter(|u|valid_official_hint(u))?;result.push(json!({"kind":kind,"text":text,"url":url}));}else{result.push(json!({"kind":kind,"text":text}));}}Some(result)};
  let digest=authoring_draft_digest(scope,base,revision,title,body)?;let last_review=o.authoring_reviews.iter().rev().find(|q|q.record.scope_digest==scope&&q.record.base_revision==base&&q.record.revision==revision&&q.record.draft_digest==digest).map(|q|json!({"state":q.record.state,"reviewed_at":q.at,"codes":q.record.codes,"objections":q.record.objections.iter().map(|o|json!({"code":o.code,"quote":o.quote,"reason":o.reason,"source_quote":o.source_quote})).collect::<Vec<_>>()}));let expires=t.saturating_add(300).min(r.created.saturating_add(RESEARCH_HORIZON));if expires<=t{return None}Some(json!({"available":true,"status":"authoring_checkpoint","reference":r.reference,"updated":r.updated,"expires_at":expires,"title":title,"base_revision":base,"correction_revision":revision,"body":project(body,false)?,"source_evidence":project(&source,true)?,"editorial_approved":false,"last_review":last_review,"notice":"Bewaarde auteurstekst, niet als goedgekeurde of gepubliceerde memo. Alleen duurzaam bewaarde revisies worden getoond; eventuele latere onbehouden correctie ontbreekt."}))
 }
 fn prune(&mut self,t:u64){let keep:Vec<String>=self.rows.iter().filter(|r|r.parent.is_none()&&(!terminal(&r.state)||t.saturating_sub(r.updated)<=RETENTION)).map(|r|r.id.clone()).collect();self.rows.retain(|r|keep.contains(r.parent.as_ref().unwrap_or(&r.id)));
 // Keep bounded recent terminal result texts; unresolved results are never
 // discarded solely for retention pressure. All assignment metadata remains.
 let terminal_roots=self.rows.iter().filter(|r|r.parent.is_none()&&terminal(&r.state)).map(|r|r.id.clone()).collect::<std::collections::BTreeSet<_>>();
 let mut finished=self.rows.iter().filter(|r|r.result.is_some()&&r.parent.as_ref().is_some_and(|p|terminal_roots.contains(p))).map(|r|(r.result.as_ref().unwrap().updated,r.id.clone())).collect::<Vec<_>>();finished.sort_unstable_by(|a,b|b.cmp(a));let remove=finished.into_iter().skip(128).map(|(_,id)|id).collect::<std::collections::BTreeSet<_>>();let retain_authoring=self.rows.iter().filter(|r|self.retained_authoring_job(t,r).is_some()).map(|r|r.id.clone()).collect::<std::collections::BTreeSet<_>>();for r in &mut self.rows{let keep_authoring=retain_authoring.contains(&r.id);if remove.contains(&r.id){r.result=None}if let Some(retired)=r.retired_memo.as_mut(){if retired.job_at.is_some_and(|at|at>t||t-at>RESEARCH_HORIZON){retired.job=None;retired.job_at=None}}if let Some(old)=r.retired_concept.as_mut(){if old.stored.is_some_and(|at|at>t||t.saturating_sub(at)>RESEARCH_HORIZON){old.job=None;old.stored=None}}if !keep_authoring&&r.prepared.as_ref().is_some_and(|p|p.stored>t||t.saturating_sub(p.stored)>PREPARED_TTL){r.prepared=None}if let Some(op)=r.operation_record.as_mut(){if !keep_authoring&&op.job_at.is_some_and(|at|at>t||t.saturating_sub(at)>PREPARED_TTL){op.job=None;op.job_at=None}if op.outbound_at.is_some_and(|at|at>t||t.saturating_sub(at)>PREPARED_TTL){op.outbound=None;op.outbound_at=None}}}
 }
 fn retired_operation(&self,op:&str)->bool{self.rows.iter().any(|r|r.retired_memo.as_ref().is_some_and(|x|x.operation==op))}
 fn add(&mut self,t:u64,origin:&str,k:&str,instr:&str,op:Option<&str>)->Option<String>{
  let instr=instruction(instr)?;if !matches!(origin,"native"|"remote")||!kind(k)||op.is_some_and(|o|!opaque(o)){return None}
  if let Some(op)=op{if self.retired_operation(op){return None}if let Some(r)=self.rows.iter().find(|r|r.operation.as_deref()==Some(op)){return (r.parent.is_none()&&r.origin==origin&&r.kind==k&&r.instruction==instr).then(||r.id.clone())}}
  if self.rows.len()>=1024||self.rows.iter().filter(|r|r.parent.is_none()&&!terminal(&r.state)).count()>=64{return None}
  let y=year(t);if y>self.year{self.year=y;self.sequence=0}self.sequence=self.sequence.checked_add(1)?;
  let id=random_id()?;let reference=format!("{}-{:04}",self.year,self.sequence);
  self.rows.push(Row{id:id.clone(),reference,parent:None,role:"sam".into(),origin:origin.into(),kind:k.into(),instruction:instr,operation:op.map(str::to_owned),state:"accepted".into(),evidence:"accepted".into(),created:t,updated:t,boot:boot()?.into(),gates:Vec::new(),research:None,retry_of:None,progress:None,result:None,prepared:None,decision:None,operation_record:op.map(|id|new_operation(id,t)),limitation:None,quality_objections:Vec::new(),terminal_quality_rejection:None,revision_of:None,entity_ambiguity:None,auto_attempts:0,auto_due:None,auto_started:None,auto_product_claimed:false,comparison_round:None,auto_no_progress:0,ui_request_ids:Vec::new(),retired_memo:None,cached_memo_repair_at:None,cached_gap_started_at:None,cached_gap_attempts:0,cached_gap_finished:false,targeted_comparison_at:None,targeted_discovery_at:None,targeted_discovery_resumes:0,retired_concept:None,official_hint:None});Some(id)
 }
 // The authenticated local register's explicit submit is a genuine owner
 // instruction, not a synthetic voice turn. An ambiguous HTTP receipt can be
 // reconciled by the same opaque request id without a second research root.
 fn accept_ui_research(&mut self,t:u64,query:&str,question:&str,request_id:&str)->Option<(Row,bool)>{
  if !opaque(request_id)||!crate::public_info::public_parameters("web",query,question){return None}
  let question=instruction(question)?;
  if let Some(row)=self.rows.iter().find(|r|r.ui_request_ids.iter().any(|id|id==request_id)){
   return (row.parent.is_none()&&row.origin=="native"&&row.kind=="research"&&row.research.as_ref().is_some_and(|i|i.mode=="web"&&i.query==query&&i.question==question&&i.memo&&i.memo_create)).then(||(row.clone(),false));
  }
  // Even a fresh form after a reload may not duplicate an active identical
  // typed request. A recently delivered identical scope is also reconciled.
  if let Some(row)=self.rows.iter_mut().find(|r|!r.ui_request_ids.is_empty()&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&(!terminal(&r.state)||t.saturating_sub(r.updated)<=900)&&r.research.as_ref().is_some_and(|i|i.mode=="web"&&i.query==query&&i.question==question&&i.memo&&i.memo_create)){if row.ui_request_ids.len()>=8{return None}row.ui_request_ids.push(request_id.into());return Some((row.clone(),false))}
  let id=self.add(t,"native","research",&question,None)?;
  self.save_initial_research(t,&id,ResearchIntent{mode:"web".into(),query:query.into(),question,memo:true,memo_create:false},true)?;
  self.change(t,&id,"running","work_started")?;
  let row=self.rows.iter_mut().find(|r|r.id==id)?;
  row.ui_request_ids.push(request_id.into());row.auto_started=Some(t);row.auto_attempts=1;
  Some((row.clone(),true))
 }
 fn child(&mut self,t:u64,root:&str,r:&str,k:&str,instr:&str)->Option<String>{
  let instr=instruction(instr)?;if !role(r)||!kind(k)||self.rows.len()>=1024{return None}
  let p=self.rows.iter().find(|p|p.id==root&&p.parent.is_none()&&!terminal(&p.state))?;
  let n=self.rows.iter().filter(|c|c.parent.as_deref()==Some(root)).count()+1;if n>99{return None}
  let id=random_id()?;let reference=format!("{}.{n:02}",p.reference);let origin=p.origin.clone();let retry_of=if p.evidence=="research_retry"&&r=="onderzoek"&&k=="research"{self.rows.iter().rev().find(|c|c.parent.as_deref()==Some(root)&&c.role=="onderzoek"&&c.kind=="research").filter(|c|c.state=="failed"||(c.state=="awaiting_daan"&&c.evidence=="partial_result")||
      (p.auto_started.is_some()||p.cached_gap_started_at.is_some())&&c.state=="unknown"&&c.evidence=="interrupted"||
      c.state=="confirmed"&&c.result.is_some()&&(p.auto_product_claimed||p.targeted_discovery_at.is_some()||self.rows.iter().any(|r|r.parent.as_deref()==Some(root)&&r.limitation.as_deref()==Some("superseded_before_write")))).map(|c|c.id.clone())}else{None};
  self.rows.push(Row{id:id.clone(),reference,parent:Some(root.into()),role:r.into(),origin,kind:k.into(),instruction:instr,operation:None,state:"accepted".into(),evidence:"accepted".into(),created:t,updated:t,boot:boot()?.into(),gates:Vec::new(),research:None,retry_of,progress:None,result:None,prepared:None,decision:None,operation_record:None,limitation:None,quality_objections:Vec::new(),terminal_quality_rejection:None,revision_of:None,entity_ambiguity:None,auto_attempts:0,auto_due:None,auto_started:None,auto_product_claimed:false,comparison_round:None,auto_no_progress:0,ui_request_ids:Vec::new(),retired_memo:None,cached_memo_repair_at:None,cached_gap_started_at:None,cached_gap_attempts:0,cached_gap_finished:false,targeted_comparison_at:None,targeted_discovery_at:None,targeted_discovery_resumes:0,retired_concept:None,official_hint:None});if r=="onderzoek"&&k=="research"{if let Some(p)=self.rows.iter_mut().find(|p|p.id==root){p.auto_product_claimed=false;}}Some(id)
 }
 fn effective_children<'a>(&'a self,root:&str)->Vec<&'a Row>{self.rows.iter().filter(|r|r.parent.as_deref()==Some(root)&&r.limitation.as_deref()!=Some("superseded_before_write")&&!self.rows.iter().any(|next|next.parent.as_deref()==Some(root)&&next.retry_of.as_deref()==Some(r.id.as_str()))).collect()}
 fn verified_memo_row(&self,reference:&str)->Option<&Row>{
  let r=self.rows.iter().find(|r|r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&!matches!(r.state.as_str(),"cancelled"|"failed"))?;
  let o=r.operation_record.as_ref().filter(|o|o.phase=="verified"&&o.postit_at.is_some()&&o.provider_id.as_ref().is_some_and(|s|!s.is_empty())&&o.revision.as_ref().is_some_and(|s|!s.is_empty()))?;if r.operation.as_deref()!=Some(o.id.as_str()){return None}Some(r)
 }
 // Relative revision language refers to the latest *saved memo*, not the
 // latest unrelated assignment. Never silently substitute an older memo if
 // a newer verified receipt is unavailable for editing or is ambiguous.
 // Narrow migration proof: only a requested, already owner-authorized
 // document ID with actual research-provider and post-it receipt evidence.
 fn verified_research_reminder_ids(&self,ids:&[String])->Vec<String>{
  let requested:std::collections::BTreeSet<&str>=ids.iter().take(100).map(String::as_str).collect();
  let confirmed:std::collections::BTreeSet<&str>=self.rows.iter().filter(|r|r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&!matches!(r.state.as_str(),"cancelled"|"failed")).filter_map(|r|{
   let o=r.operation_record.as_ref()?;let id=o.provider_id.as_deref()?;
   (o.phase=="verified"&&o.postit_at.is_some()&&o.revision.as_ref().is_some_and(|s|!s.is_empty())&&r.operation.as_deref()==Some(o.id.as_str())&&requested.contains(id)).then_some(id)
  }).collect();
  confirmed.into_iter().map(str::to_owned).collect()
 }
 fn latest_verified_memo(&self)->Option<String>{
  let mut candidates=self.rows.iter().filter(|r|r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation_record.as_ref().is_some_and(|o|o.phase=="verified"&&o.provider_id.is_some()&&o.revision.is_some())).collect::<Vec<_>>();
  let time=|r:&&Row|r.operation_record.as_ref().map(|o|o.verified_at.unwrap_or(o.updated)).unwrap_or(0);
  candidates.sort_by_key(|r|std::cmp::Reverse(time(r)));let newest=*candidates.first()?;
  if candidates.get(1).is_some_and(|other|time(other)==time(&newest)){return None}
  self.revision_research(&newest.reference)?;Some(newest.reference.clone())
 }
 fn revision_research(&self,reference:&str)->Option<ResearchRetry>{
  let r=self.verified_memo_row(reference)?;let o=r.operation_record.as_ref()?;let provider=o.provider_id.as_ref()?;let revision=o.revision.as_ref()?;
  // Refuse concurrent or superseded revisions of this exact artifact; a
  // historical receipt remains valid evidence but not a fresh write grant.
  if self.rows.iter().any(|other|other.id!=r.id&&other.revision_of.as_ref().is_some_and(|target|target.provider_id==*provider&&target.revision==*revision)&&(!matches!(other.state.as_str(),"failed"|"cancelled")||other.operation_record.as_ref().is_some_and(|op|matches!(op.phase.as_str(),"dispatched"|"unknown"|"verified")))){return None}
  let q=r.research.as_ref()?;if !crate::public_info::public_parameters(&q.mode,&q.query,&q.question){return None}Some(ResearchRetry{root_id:r.id.clone(),mode:q.mode.clone(),query:q.query.clone(),question:q.question.clone(),memo:Some(true),memo_create:false})
 }
 fn accept_revision(&mut self,t:u64,reference:&str,question:&str)->Option<Row>{let old=self.revision_research(reference)?;self.accept_revision_with_scope(t,reference,&old.mode,&old.query,question)}
 fn accept_revision_with_scope(&mut self,t:u64,reference:&str,mode:&str,query:&str,question:&str)->Option<Row>{
  self.revision_research(reference)?;let r=self.verified_memo_row(reference)?;let o=r.operation_record.as_ref()?;let target=RevisionTarget{root:r.id.clone(),reference:r.reference.clone(),provider_id:o.provider_id.clone()?,revision:o.revision.clone()?,editorial:false,design_only:false};
  let question=instruction(question)?;if !crate::public_info::public_parameters(mode,query,&question){return None}
  let mut d=new_output_decision(t)?;d.phase="approved".into();d.approved_action=Some("memo".into());d.approval_evidence=Some("explicit_owner_revision".into());d.approved_at=Some(t);
  let id=self.add(t,"native","research",&question,None)?;let row=self.rows.iter_mut().find(|r|r.id==id)?;row.research=Some(ResearchIntent{mode:mode.into(),query:query.into(),question,memo:true,memo_create:true});row.decision=Some(d);row.revision_of=Some(target);Some(row.clone())
 }
 fn accept_editorial_revision(&mut self,t:u64,reference:&str,scope:&str)->Option<Row>{
  let original=self.revision_research(reference)?;let prior=self.verified_memo_row(reference)?;let intent=prior.research.clone()?;let scope=instruction(scope)?;
  // Reuse the exact receipt/lineage transaction, but retain the factual
  // source query and mark the new root as editorial-only.
  let row=self.accept_revision_with_scope(t,reference,&original.mode,&original.query,&original.question)?;
  let r=self.rows.iter_mut().find(|r|r.id==row.id)?;r.instruction=scope;r.research=Some(intent);r.revision_of.as_mut()?.editorial=true;r.decision.as_mut()?.approval_evidence=Some("explicit_owner_editorial".into());Some(r.clone())
 }
 fn accept_design_revision(&mut self,t:u64,reference:&str,scope:&str)->Option<Row>{
  let row=self.accept_editorial_revision(t,reference,scope)?;let r=self.rows.iter_mut().find(|r|r.id==row.id)?;r.revision_of.as_mut()?.design_only=true;r.decision.as_mut()?.approval_evidence=Some("explicit_owner_design".into());Some(r.clone())
 }
 fn bind_editorial_job(&mut self,t:u64,root:&str,op:&str,job:&crate::notes_voice::Job)->Option<Row>{
  if !opaque(op)||self.retired_operation(op)||self.rows.iter().any(|r|r.operation.as_deref()==Some(op)){return None}
  let crate::notes_voice::Job::Editorial{assignment_ref,known:(id,revision),scope,design_only}=job else{return None};let scope=instruction(scope)?;let i=self.rows.iter().position(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&matches!(r.state.as_str(),"accepted"|"running")&&r.instruction==scope&&r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.phase=="approved"&&d.approval_evidence.as_deref()==Some(if *design_only{"explicit_owner_design"}else{"explicit_owner_editorial"})))?;
  let target=self.rows[i].revision_of.as_ref().filter(|target|target.editorial&&target.design_only==*design_only&&target.reference==*assignment_ref&&target.provider_id==*id&&target.revision==*revision)?;let prior=self.verified_memo_row(assignment_ref)?;if prior.id!=target.root||!self.effective_children(root).is_empty(){return None}
  let data=serde_json::to_value(job).ok()?;if serde_json::to_vec(&data).ok()?.len()>160_000{return None}let mut record=new_operation(op,t);record.job=Some(data);record.job_at=Some(t);let r=&mut self.rows[i];r.operation=Some(op.into());r.operation_record=Some(record);let decision=r.decision.as_mut()?;decision.phase="claimed".into();decision.updated=t;r.updated=t;Some(r.clone())
 }
 fn save_initial_research(&mut self,t:u64,root:&str,mut intent:ResearchIntent,fresh_create:bool)->Option<()>{
  if fresh_create&&(!intent.memo||self.rows.iter().any(|r|r.parent.as_deref()==Some(root))){return None}
  let row=self.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&r.kind=="research"&&matches!(r.state.as_str(),"accepted"|"running"))?;
  if fresh_create&&(row.origin!="native"||row.operation.is_some()){return None}
  if let Some(old)=row.research.as_ref(){if old.mode!=intent.mode||old.query!=intent.query||old.question!=intent.question||old.memo!=intent.memo{return None}intent.memo_create=old.memo_create;}
  if fresh_create{
   if let Some(d)=row.decision.as_ref(){if d.approved_action.as_deref()!=Some("memo")||!matches!(d.phase.as_str(),"approved"|"claimed"|"resolved"){return None}}
   else{let mut d=new_output_decision(t)?;d.phase="approved".into();d.approved_action=Some("memo".into());d.approval_evidence=Some("initial_native".into());d.approved_at=Some(t);row.decision=Some(d);}
   intent.memo_create=true;
  }
  row.research=Some(intent);Some(())
 }
 fn store_ambiguity(&mut self,t:u64,root:&str,child:&str,choices:Vec<EntityOption>)->Option<(Row,Row)>{
  let i=self.rows.iter().position(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.revision_of.is_none()&&r.operation.is_none()&&r.prepared.is_none()&&matches!(r.state.as_str(),"running"|"awaiting_daan")&&r.entity_ambiguity.is_none())?;
  let intent=self.rows[i].research.as_ref()?;if choices.len()!=2||choices[0].label.eq_ignore_ascii_case(&choices[1].label)||choices[0].query.eq_ignore_ascii_case(&choices[1].query)||choices[0].source==choices[1].source{return None}
  for choice in &choices{if !(3..=100).contains(&choice.label.chars().count())||!crate::public_info::public_parameters("web",&choice.label,"Openbare bronidentiteit")||!crate::public_info::public_parameters(&intent.mode,&choice.query,&intent.question)||choice.source.len()>500{return None}let url=reqwest::Url::parse(&choice.source).ok()?;if url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some(){return None}}
  let effective=self.effective_children(root);if effective.len()!=1||effective[0].id!=child||effective[0].role!="onderzoek"||effective[0].kind!="research"||effective[0].result.is_some()||!matches!(effective[0].state.as_str(),"running"|"awaiting_daan"){return None}
  let c=if effective[0].state=="running"{self.change(t,child,"awaiting_daan","partial_result")?}else{effective[0].clone()};if self.rows[i].state=="running"{self.change(t,root,"awaiting_daan","partial_result")?;}
  self.rows[i].entity_ambiguity=Some(EntityAmbiguityRecord{child:child.into(),choices,created:t,selected:None});Some((self.rows[i].clone(),c))
 }
 fn pending_ambiguity(&self,reference:&str)->Option<EntityAmbiguityPending>{let r=self.rows.iter().find(|r|r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.state=="awaiting_daan"&&r.operation.is_none())?;let a=r.entity_ambiguity.as_ref().filter(|a|a.selected.is_none())?;Some(EntityAmbiguityPending{root_id:r.id.clone(),reference:r.reference.clone(),choices:a.choices.clone()})}
 fn choose_ambiguity(&mut self,t:u64,reference:&str,root:&str,index:usize)->Option<(ResearchRetry,Row)>{
  let pending=self.pending_ambiguity(reference)?;if pending.root_id!=root{return None}let choice=pending.choices.get(index)?.clone();let i=self.rows.iter().position(|r|r.id==root)?;let a=self.rows[i].entity_ambiguity.as_ref()?;let effective=self.effective_children(root);if effective.len()!=1||effective[0].id!=a.child||effective[0].state!="awaiting_daan"||effective[0].result.is_some(){return None}
  let intent=self.rows[i].research.as_ref()?;if !crate::public_info::public_parameters(&intent.mode,&choice.query,&intent.question){return None}let retry=ResearchRetry{root_id:root.into(),mode:intent.mode.clone(),query:choice.query.clone(),question:intent.question.clone(),memo:Some(intent.memo),memo_create:intent.memo_create};
  self.change(t,root,"running","work_started")?;let r=&mut self.rows[i];r.evidence="research_retry".into();r.entity_ambiguity.as_mut()?.selected=Some(index);r.research.as_mut()?.query=choice.query;Some((retry,r.clone()))
 }
 // A quality stop before dispatch is a discarded plan, not an uncertain
 // provider write. Require the exact stalled operation and its work packages.
 fn stopped_memo<'a>(&self,root:&'a Row)->Option<&'a str>{
  if root.origin!="native"||root.kind!="research"||root.state!="awaiting_daan"||root.revision_of.is_some()||!root.research.as_ref().is_some_and(|r|r.memo&&r.memo_create){return None}
  let operation=root.operation.as_deref()?;
  let record=root.operation_record.as_ref().filter(|r|r.id==operation&&matches!(r.phase.as_str(),"prepared"|"prewrite_failed")&&r.outbound.is_none()&&r.outbound_at.is_none()&&r.provider_id.is_none()&&r.verified_at.is_none())?;
  if !root.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.phase=="claimed")||
     record.job.as_ref().is_some_and(|job|!serde_json::from_value::<crate::notes_voice::Job>(job.clone()).is_ok_and(|j|matches!(j,crate::notes_voice::Job::Create{..}))){return None}
  let children=self.effective_children(&root.id);
  if !children.iter().any(|c|c.role=="kwaliteit"&&c.kind=="quality"&&c.state=="awaiting_daan")||
     !children.iter().any(|c|c.role=="sam"&&c.kind=="save"&&c.state=="awaiting_daan")||
     children.iter().any(|c|c.operation.is_some()||!terminal(&c.state)&&c.state!="awaiting_daan"){return None}
  Some(record.id.as_str())
 }
 fn start_research_retry(&mut self,t:u64,reference:&str)->Option<(ResearchRetry,Row,Vec<Row>,Option<String>)>{
  self.start_research_retry_mode(t,reference,true)
 }
 fn start_research_retry_mode(&mut self,t:u64,reference:&str,explicit:bool)->Option<(ResearchRetry,Row,Vec<Row>,Option<String>)>{
  let retry=self.retry(reference)?;
  let index=self.rows.iter().position(|r|r.id==retry.root_id)?;
  // An expired autonomous investigation stays terminal unless the owner
  // explicitly resumes this exact failed read-only root. Start a bounded
  // new time window, not a new identity, credit allowance or evidence store.
  let expired=sustained_root(&self.rows[index])&&auto_expired(&self.rows[index],t);
  if expired{
   let r=&mut self.rows[index];
   if !explicit||r.state!="failed"||r.origin!="native"||r.evidence!="work_failed"||r.operation.is_some()||r.operation_record.is_some()||r.auto_due.is_some()||r.prepared.is_some()||r.auto_started.is_none()||t.saturating_sub(r.created)>=RESEARCH_HORIZON{return None}
   r.auto_started=Some(t);r.auto_no_progress=0;r.auto_product_claimed=false;
  }
  let stopped=self.stopped_memo(&self.rows[index]).map(str::to_owned);
  let mut history=Vec::new();
  if stopped.is_some(){
   let children:Vec<_>=self.effective_children(&retry.root_id).iter().filter(|r|r.role!="onderzoek"||r.kind!="research").map(|r|r.id.clone()).collect();
   for id in children{
    let child=self.rows.iter_mut().find(|r|r.id==id)?;
    if !terminal(&child.state){child.state="cancelled".into();}
    child.limitation=Some("superseded_before_write".into());child.updated=t;
    history.push(child.clone());
   }
   let root=&mut self.rows[index];
   root.operation=None;root.operation_record=None;root.prepared=None;root.gates.clear();
   if let Some(decision)=root.decision.as_mut(){decision.phase="approved".into();decision.updated=t;}
  }
  if self.rows[index].state=="failed"{
   let row=&mut self.rows[index];
   row.state="running".into();row.updated=t;row.boot=boot()?.into();row.gates.clear();
  }else{
   self.change(t,&retry.root_id,"running","work_started")?;
  }
  self.rows[index].evidence="research_retry".into();self.rows[index].auto_due=None;
  Some((retry,self.rows[index].clone(),history,stopped))
 }
 // The owner already authorized this exact public research and output.
 // No ambiguity, stale/unknown provider operation or legacy memo boolean
 // can become an autonomous write. Stagger distinct attempts within 48h.
 // Design-only retries keep the originally approved, exact same document
 // operation. A possibly sent or unknown write can NEVER enter this path.
 // An explicit owner decision may adopt a freshly read revision of the
 // same document. Never change historical lineage, dispatch an uncertain
 // operation, or infer permission from a new Google revision alone.
 fn current_base_target(&self,reference:&str)->Option<(String,String,String,String,String)>{
  let r=self.rows.iter().find(|r|r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&matches!(r.state.as_str(),"failed"|"awaiting_daan")&&r.auto_due.is_none())?;
  let target=r.revision_of.as_ref().filter(|v|v.editorial&&v.design_only)?;
  if !r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.approval_evidence.as_deref()==Some("explicit_owner_design")&&d.phase=="claimed"&&d.approved_at.is_some()){return None}
  let op=r.operation.as_ref()?;let record=r.operation_record.as_ref().filter(|o|o.id==*op&&matches!(o.phase.as_str(),"prepared"|"prewrite_failed")&&o.outbound.is_none()&&o.outbound_at.is_none()&&o.provider_id.is_none()&&o.revision.is_none()&&o.verified_at.is_none()&&o.postit_at.is_none()&&o.feedback_at.is_none()&&o.current_base.is_none())?;
  if !opaque(op)||record.job.as_ref().is_some_and(|job|!matches!(serde_json::from_value::<crate::notes_voice::Job>(job.clone()),Ok(crate::notes_voice::Job::Editorial{assignment_ref,known,scope,design_only:true}) if assignment_ref==target.reference&&known.0==target.provider_id&&known.1==target.revision&&scope==r.instruction)){return None}
  let prior=self.verified_memo_row(&target.reference)?;let proof=prior.operation_record.as_ref()?;
  if prior.id!=target.root||proof.provider_id.as_ref()!=Some(&target.provider_id)||proof.revision.as_ref()!=Some(&target.revision){return None}
  if self.rows.iter().any(|other|other.id!=r.id&&other.id!=prior.id&&other.revision_of.as_ref().is_some_and(|v|v.provider_id==target.provider_id)&&(!matches!(other.state.as_str(),"failed"|"cancelled")||other.operation_record.as_ref().is_some_and(|o|matches!(o.phase.as_str(),"dispatched"|"unknown"|"verified")))&&other.created>=prior.created){return None}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return None};
  if c.role!="sam"||c.kind!="save"||c.operation.is_some()||c.operation_record.is_some()||!matches!((c.state.as_str(),c.evidence.as_str()),("failed","work_failed")|("unknown","interrupted")){return None}
  Some((r.id.clone(),op.clone(),target.provider_id.clone(),target.revision.clone(),r.instruction.clone()))
 }
 fn authorize_current_base(&mut self,t:u64,reference:&str,id:&str,revision:&str,digest:&str)->Option<(Row,Row,String)>{
  let (root,operation,old_id,old_revision,scope)=self.current_base_target(reference)?;
  if id!=old_id||revision==old_revision||revision.is_empty()||revision.len()>300||revision.chars().any(|c|c.is_control())||digest.len()!=64||!digest.bytes().all(|c|c.is_ascii_digit()||matches!(c,b'a'..=b'f')){return None}
  let target=self.rows.iter().find(|r|r.id==root)?.revision_of.as_ref()?.clone();
  let child_id=self.effective_children(&root).first()?.id.clone();let child=self.rows.iter_mut().find(|c|c.id==child_id)?;child.limitation=Some("superseded_before_write".into());child.updated=t;let history=child.clone();
  let job=crate::notes_voice::Job::Editorial{assignment_ref:target.reference,known:(target.provider_id,target.revision),scope,design_only:true};
  let r=self.rows.iter_mut().find(|r|r.id==root)?;let record=r.operation_record.as_mut()?;record.current_base=Some(CurrentBase{revision:revision.into(),digest:digest.into(),approved_at:t});record.phase="prewrite_failed".into();record.job=Some(serde_json::to_value(job).ok()?);record.job_at=Some(t);record.updated=t;
  r.state="awaiting_daan".into();r.evidence="partial_result".into();r.updated=t;r.boot=boot()?.into();r.gates.clear();r.auto_started=Some(t);r.auto_attempts=0;r.auto_due=Some(t.saturating_add(1));
  Some((r.clone(),history,operation))
 }
 fn redesign_prewrite_reason(&self,r:&Row)->&'static str{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||terminal(&r.state){return "redesign_root_ineligible"}
  let Some(target)=r.revision_of.as_ref().filter(|v|v.editorial&&v.design_only)else{return "redesign_target_missing"};
  if !r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.approval_evidence.as_deref()==Some("explicit_owner_design")&&d.phase=="claimed"&&d.approved_at.is_some()){return "redesign_approval_missing"}
  let Some(op)=r.operation.as_deref()else{return "redesign_operation_missing"};
  let Some(record)=r.operation_record.as_ref().filter(|o|o.id==op)else{return "redesign_record_missing"};
  if !matches!(record.phase.as_str(),"prepared"|"prewrite_failed"){return "redesign_phase_not_prewrite"}
  if record.outbound.is_some()||record.outbound_at.is_some()||record.provider_id.is_some()||record.verified_at.is_some(){return "redesign_outbound_or_receipt_present"}
  let Some(job)=record.job.clone()else{return "redesign_job_missing"};
  let Ok(crate::notes_voice::Job::Editorial{assignment_ref,known,scope,design_only:true})=serde_json::from_value(job)else{return "redesign_job_invalid"};
  if assignment_ref!=target.reference||known.0!=target.provider_id||known.1!=target.revision||scope!=r.instruction{return "redesign_job_scope_mismatch"}
  let Some(prior)=self.verified_memo_row(&target.reference)else{return "redesign_prior_receipt_missing"};let Some(proof)=prior.operation_record.as_ref()else{return "redesign_prior_receipt_missing"};
  if prior.id!=target.root||proof.provider_id.as_ref()!=Some(&target.provider_id)||proof.revision.as_ref()!=Some(&target.revision){return "redesign_prior_receipt_mismatch"}
  let children=self.effective_children(&r.id);if children.iter().any(|c|c.operation.is_some()||c.operation_record.is_some()||(!matches!((c.role.as_str(),c.kind.as_str()),("sam","save")|("ontwerp","design")|("kwaliteit","quality"))&&!(c.role=="schrijven"&&c.kind=="write"&&crate::notes_voice::redesign_intro_requested(&r.instruction)))||c.state=="dispatched"||c.evidence=="provider_verified"||c.evidence=="receipt_unknown"){return "redesign_child_unsafe"}
  "redesign_prewrite_verified"
 }
 fn redesign_prewrite<'a>(&self,r:&'a Row)->Option<&'a str>{
  if self.redesign_prewrite_reason(r)!="redesign_prewrite_verified"{return None}
  r.operation.as_deref()
 }
 fn stopped_redesign<'a>(&self,r:&'a Row)->Option<&'a str>{
  if r.state!="awaiting_daan"{return None}let op=self.redesign_prewrite(r)?;let children=self.effective_children(&r.id);
  // An old build could stop before creating the first Designer/QA
  // package. One exact Sam-save interruption is a proven read-only
  // prewrite shape, never an unknown provider write. The next fresh
  // provider read still requires the original exact revision.
  if let [c]=children.as_slice(){if c.role=="sam"&&c.kind=="save"&&c.state=="unknown"&&c.evidence=="interrupted"{return Some(op)}}

  if r.auto_started.is_some()&&children.iter().all(|c|!matches!(c.state.as_str(),"running"|"accepted")){return Some(op)}
  // A prewrite QA stop may have been recorded as interrupted by the
  // worker teardown/restart before the first continuation was queued.
  // Only the exact harmless interrupted state qualifies; redesign_prewrite
  // has already proved there is no outbound payload or provider receipt.
  let stopped=|c:&Row|c.state=="awaiting_daan"||c.state=="unknown"&&c.evidence=="interrupted";
  if children.iter().any(|c|c.role=="kwaliteit"&&stopped(c))&&children.iter().any(|c|c.role=="sam"&&stopped(c))&&children.iter().all(|c|terminal(&c.state)||stopped(c)){Some(op)}else{None}
 }
 fn redesign_current_base_changed(&mut self,t:u64,root:&str)->Option<(Row,Vec<Row>)>{
  let r=self.rows.iter().find(|r|r.id==root&&r.state=="running")?;self.redesign_prewrite(r)?;r.operation_record.as_ref()?.current_base.as_ref()?;
  let ids=self.effective_children(root).iter().filter(|c|!terminal(&c.state)).map(|c|c.id.clone()).collect::<Vec<_>>();
  let mut changed=Vec::new();for id in ids{let c=self.rows.iter_mut().find(|c|c.id==id)?;if c.state=="unknown"&&c.evidence=="interrupted"{c.state="failed".into();c.evidence="work_failed".into();c.updated=t;changed.push(c.clone());}else{changed.push(self.change(t,&id,"failed","work_failed")?)}}
  let r=self.change(t,root,"failed","work_failed")?;Some((r,changed))
 }
 fn redesign_early_failure(&mut self,t:u64,root:&str,child:&str,code:&str,retryable:bool)->Option<(Row,Row)>{
  let transient=matches!(code,"redesign_provider_transport"|"redesign_provider_rate_limited"|"redesign_provider_unavailable");
  if transient!=retryable||!transient&&!matches!(code,"redesign_prior_receipt_mismatch"|"redesign_provider_rejected"|"redesign_provider_response_invalid"|"redesign_document_identity_mismatch"|"redesign_document_revision_mismatch"|"redesign_document_structure_invalid"|"redesign_document_metadata_invalid"){return None}
  let r=self.rows.iter().find(|r|r.id==root&&r.state=="running")?;self.redesign_prewrite(r)?;
  let children=self.effective_children(root);let [c]=children.as_slice()else{return None};if c.id!=child||c.role!="sam"||c.kind!="save"||c.state!="running"{return None}
  let within=auto_budget(r)&&r.auto_started.or_else(||r.decision.as_ref().and_then(|d|d.approved_at)).is_some_and(|start|t.saturating_sub(start)<auto_horizon(r));
  let queued=retryable&&within;
  let c=self.change(t,child,if queued{"unknown"}else{"failed"},if queued{"interrupted"}else{"work_failed"})?;
  let r=self.change(t,root,if queued{"awaiting_daan"}else{"failed"},if queued{"partial_result"}else{"work_failed"})?;
  let r=if queued{self.queue_auto(t,root)?}else{r};Some((r,c))
 }
 fn claim_auto_redesign(&mut self,t:u64,reference:&str)->Option<(Row,Vec<Row>,String)>{
  let i=self.rows.iter().position(|r|r.reference==reference&&r.parent.is_none())?;let root=self.rows[i].id.clone();let operation=self.stopped_redesign(&self.rows[i])?.to_owned();if !self.auto_eligible(&self.rows[i],t)||self.rows[i].auto_due.is_none_or(|due|due>t){return None}
  let ids=self.effective_children(&root).iter().map(|r|r.id.clone()).collect::<Vec<_>>();let mut history=Vec::new();for id in ids{let child=self.rows.iter_mut().find(|r|r.id==id)?;if !terminal(&child.state)&&!(child.state=="unknown"&&child.evidence=="interrupted"){child.state="failed".into();child.evidence="work_failed".into();}child.limitation=Some("superseded_before_write".into());child.updated=t;history.push(child.clone());}
  // Refresh only the already stored typed design scope, not old source text.
  // The actual provider target will be read and revision-checked again.
  self.change(t,&root,"running","work_started")?;let r=&mut self.rows[i];r.gates.clear();r.auto_attempts=r.auto_attempts.saturating_add(1);let record=r.operation_record.as_mut()?;record.phase="prewrite_failed".into();record.job_at=Some(t);record.updated=t;Some((r.clone(),history,operation))
 }
 fn restore_auto_redesign(&mut self,t:u64,root:&str,observed:bool)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==root)?;let r=&self.rows[i];if r.auto_started.is_none()||r.auto_attempts==0||r.auto_due.is_some()||!(r.state=="unknown"&&r.evidence=="interrupted"||observed&&matches!(r.state.as_str(),"running"|"awaiting_daan")){return None}self.redesign_prewrite(r)?;
  let ids=self.effective_children(root).iter().filter(|c|matches!(c.state.as_str(),"running"|"accepted")).map(|c|c.id.clone()).collect::<Vec<_>>();for id in ids{self.change(t,&id,"unknown","interrupted")?;}
  let r=&mut self.rows[i];r.state="awaiting_daan".into();r.evidence="partial_result".into();r.boot=boot()?.into();r.updated=t;let deadline=r.auto_started?.saturating_add(auto_horizon(r));r.auto_due=Some(t.saturating_add(auto_delay(r)).min(deadline));Some(r.clone())
 }
 // The browser may close while the genuine authorized memo preparation
 // is running. Trace/MemoLease Drop proves the same save was interrupted
 // before any outbound provider payload. Only that exact, complete Scout
 // create can re-enter the local writing/design/QC stages. No Scout retry.
 fn interrupted_memo_prewrite_reason(&self,t:u64,r:&Row)->&'static str{
  if !matches!((r.state.as_str(),r.evidence.as_str()),("awaiting_daan","partial_result")|("unknown","interrupted")){return "memo_not_interrupted"}
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.auto_due.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return "memo_scope_unavailable"}
  if !r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)||!r.decision.as_ref().is_some_and(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some()){return "memo_choice_missing"}
  let Some(op)=r.operation.as_ref()else{return "memo_operation_missing"};if !opaque(op){return "memo_operation_invalid"}
  let Some(record)=r.operation_record.as_ref().filter(|o|o.id==*op&&o.phase=="prewrite_failed")else{return "memo_prewrite_not_proven"};
  if record.outbound.is_some()||record.outbound_at.is_some()||record.provider_id.is_some()||record.revision.is_some()||record.verified_at.is_some()||record.postit_at.is_some()||record.feedback_at.is_some()||record.current_base.is_some(){return "memo_outbound_or_receipt_present"}
  if record.prewrite_resumes>=3{return "memo_retry_limit"}
  if r.decision.as_ref().is_some_and(|d|d.approval_evidence.as_deref()==Some("native_ui")){if !native_memo_prewrite_window(r,t){return "memo_choice_expired"}}else if auto_expired(r,t){return "memo_search_budget_expired"}
  let Some(prepared)=r.prepared.as_ref().filter(|p|!p.partial&&p.stored<=t&&t-p.stored<=PREPARED_TTL)else{return "memo_retained_proof_missing_or_expired"};
  if record.job_at.is_none_or(|at|at>t||t-at>PREPARED_TTL)||record.job.as_ref()!=Some(&prepared.job)||!serde_json::from_value::<crate::notes_voice::Job>(prepared.job.clone()).is_ok_and(|j|matches!(j,crate::notes_voice::Job::Create{..})){return "memo_exact_job_invalid"}
  let children=self.effective_children(&r.id);let scout=children.iter().filter(|c|c.role=="onderzoek"&&c.kind=="research").collect::<Vec<_>>();let [scout]=scout.as_slice()else{return "memo_scout_count"};
  if scout.id!=prepared.child||!scout_product_evidence(scout,&prepared.job)||!scout.result.as_ref().is_some_and(|v|!v.partial)||scout.operation.is_some()||scout.operation_record.is_some(){return "memo_scout_proof_invalid"}
  let mut seen=std::collections::BTreeSet::new();let mut saved=false;
  for c in children.into_iter().filter(|c|c.id!=prepared.child){
   if c.operation.is_some()||c.operation_record.is_some()||!seen.insert(c.role.as_str())||!matches!((c.role.as_str(),c.kind.as_str()),("sam","save")|("schrijven","write")|("ontwerp","design")|("kwaliteit","quality"))||matches!(c.state.as_str(),"dispatched"|"cancelled"|"failed")||c.evidence=="receipt_unknown"||c.evidence=="provider_verified"||c.state=="awaiting_daan"{return "memo_local_package_unsafe"}
   if c.role=="sam"{if c.state!="unknown"||c.evidence!="interrupted"{return "memo_save_not_interrupted"}saved=true;}
  }
  if saved{"ready"}else{"memo_save_missing"}
 }
 // The old writer output was rejected before Desi, Quincy or a provider
 // started. Exact existing native product choice and immutable source packet
 // are necessary; the fixed audit outcome only classifies the failure.
 fn authoring_format_recovery_candidate(&self,t:u64,r:&Row)->Option<(String,u64)>{
  if !matches!((r.state.as_str(),r.evidence.as_str()),("awaiting_daan","partial_result")|("unknown","interrupted"))||r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.auto_due.is_some()||!native_memo_prewrite_window(r,t)||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create){return None}let o=r.operation_record.as_ref()?;if r.operation.as_deref()!=Some(o.id.as_str())||o.phase!="prewrite_failed"||o.prewrite_resumes>=3||o.authoring_format_resumes>0||o.outbound.is_some()||o.outbound_at.is_some()||o.provider_id.is_some()||o.revision.is_some()||o.verified_at.is_some()||o.postit_at.is_some()||o.feedback_at.is_some()||o.current_base.is_some(){return None}let job=o.job.as_ref()?;if !authoring_job_value(job)||o.job_at.is_none_or(|a|a>t||t-a>=PREPARED_TTL){return None}let prepared=r.prepared.as_ref()?;if prepared.partial||prepared.stored>t||t-prepared.stored>=PREPARED_TTL||&prepared.job!=job{return None}let children=self.effective_children(&r.id);if children.len()!=5{return None}let mut scout=false;let mut save=false;let mut designer=false;let mut quality=false;let mut writer=None;for c in children{if c.operation.is_some()||c.operation_record.is_some(){return None}match (c.role.as_str(),c.kind.as_str()){
    ("onderzoek","research") if c.id==prepared.child&&scout_product_evidence(c,job)&&c.result.as_ref().is_some_and(|v|!v.partial)=>scout=true,
    ("sam","save") if c.state=="unknown"&&c.evidence=="interrupted"=>save=true,
    ("ontwerp","design") if matches!((c.state.as_str(),c.evidence.as_str()),("accepted","accepted")|("unknown","interrupted"))=>designer=true,
    ("kwaliteit","quality") if matches!((c.state.as_str(),c.evidence.as_str()),("accepted","accepted")|("unknown","interrupted"))=>quality=true,
    ("schrijven","write") if c.state=="failed"&&c.evidence=="work_failed"=>writer=Some((c.reference.clone(),c.updated)),_=>return None}}
  if scout&&save&&designer&&quality{writer}else{None}
 }
 fn authoring_waiting_package_audit(&self,root:&str)->Vec<(String,String,u64)>{self.effective_children(root).into_iter().filter(|c|matches!((c.role.as_str(),c.kind.as_str()),("ontwerp","design")|("kwaliteit","quality"))).map(|c|(c.reference.clone(),c.role.clone(),c.created)).collect()}
 fn restore_authoring_format_recovery(&mut self,t:u64,root:&str,writer:&str,when:u64)->Option<(Row,Vec<Row>)>{let i=self.rows.iter().position(|r|r.id==root)?;if self.authoring_format_recovery_candidate(t,&self.rows[i])!=Some((writer.to_owned(),when)){return None}let scout=self.rows[i].prepared.as_ref()?.child.clone();let ids=self.effective_children(root).iter().filter(|c|c.id!=scout).map(|c|c.id.clone()).collect::<Vec<_>>();let mut history=Vec::new();for id in ids{let c=self.rows.iter_mut().find(|c|c.id==id)?;c.limitation=Some("superseded_before_write".into());c.updated=t;history.push(c.clone());}let r=&mut self.rows[i];let o=r.operation_record.as_mut()?;o.authoring_format_resumes=1;o.prewrite_resumes+=1;r.auto_started.get_or_insert(t);r.gates.clear();r.state="unknown".into();r.evidence="interrupted".into();let row=self.restore_fresh_prewrite_handoff(t,root,false)?;Some((row,history))}
 fn interrupted_memo_prewrite(&self,t:u64,r:&Row)->bool{self.interrupted_memo_prewrite_reason(t,r)=="ready"}
 fn restore_interrupted_memo_prewrite(&mut self,t:u64,root:&str)->Option<(Row,Vec<Row>)>{
  let i=self.rows.iter().position(|r|r.id==root)?;if !self.interrupted_memo_prewrite(t,&self.rows[i]){return None}
  let scout=self.rows[i].prepared.as_ref()?.child.clone();let ids=self.effective_children(root).iter().filter(|c|c.id!=scout).map(|c|c.id.clone()).collect::<Vec<_>>();let mut history=Vec::new();
  for id in ids{let c=self.rows.iter_mut().find(|c|c.id==id)?;if matches!(c.state.as_str(),"accepted"|"running"){c.state="unknown".into();c.evidence="interrupted".into();}c.limitation=Some("superseded_before_write".into());c.updated=t;history.push(c.clone());}
  let r=&mut self.rows[i];let retained=r.prepared.as_ref()?.stored;r.auto_started.get_or_insert(retained);r.gates.clear();r.operation_record.as_mut()?.prewrite_resumes+=1;
  // The actual original Writer output was volatile; its confirmed history
  // remains visible but new local packages must produce/check it again.
  r.state="unknown".into();r.evidence="interrupted".into();let row=self.restore_fresh_prewrite_handoff(t,root,false)?;Some((row,history))
 }
 // The operation itself contains the immutable job copied from the exact
 // approved retained evidence. A previous strict recovery increment proves
 // that equivalence was checked before the duplicate short-lived cache
 // expired. No expired source cache is repopulated or used to invent content.
 fn bound_product_proof(&self,t:u64,r:&Row,o:&OperationRecord)->bool{
  o.prewrite_resumes>0&&o.prewrite_resumes<=3&&native_memo_prewrite_window(r,t)&&o.job_at.is_some_and(|at|at<=t&&t-at<=PREPARED_TTL&&r.decision.as_ref().and_then(|d|d.approved_at).is_some_and(|approved|approved<=at))&&o.job.as_ref().and_then(|j|serde_json::from_value::<crate::notes_voice::Job>(j.clone()).ok()).is_some_and(|j|matches!(j,crate::notes_voice::Job::Create{research_at:Some(_),..}))
 }
 fn terminal_memo_prewrite_reason(&self,t:u64,r:&Row)->&'static str{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.state!="failed"||r.evidence!="work_failed"||r.revision_of.is_some()||r.auto_due.is_some()||r.auto_started.is_none()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create){return "terminal_memo_scope_invalid"}
  let Some(op)=r.operation.as_ref().filter(|s|opaque(s))else{return "terminal_memo_operation_missing"};let Some(o)=r.operation_record.as_ref().filter(|o|o.id==*op&&o.phase=="prewrite_failed"&&o.prewrite_resumes<3)else{return "terminal_memo_prewrite_not_proven"};if o.outbound.is_some()||o.outbound_at.is_some()||o.provider_id.is_some()||o.revision.is_some()||o.verified_at.is_some()||o.postit_at.is_some()||o.feedback_at.is_some()||o.current_base.is_some(){return "terminal_memo_outbound_or_receipt"}
  if !native_memo_prewrite_window(r,t){return "terminal_memo_choice_expired_or_missing"}if !self.bound_product_proof(t,r,o){return "terminal_memo_job_missing_or_expired"}
  let children=self.effective_children(&r.id);let scout=children.iter().filter(|c|c.role=="onderzoek"&&c.kind=="research").collect::<Vec<_>>();let [scout]=scout.as_slice()else{return "terminal_memo_scout_count"};if !o.job.as_ref().is_some_and(|job|scout_product_evidence(scout,job))||!scout.result.as_ref().is_some_and(|x|!x.partial){return "terminal_memo_scout_proof_invalid"}
  if let Some(p)=r.prepared.as_ref(){if p.child!=scout.id||p.partial||Some(&p.job)!=o.job.as_ref(){return "terminal_memo_prepared_mismatch"}}
  let mut seen=std::collections::BTreeSet::new();let mut save_failed=false;let mut qc_failed=false;
  for c in children{
   if c.operation.is_some()||c.operation_record.is_some()||!seen.insert(c.role.as_str())||!matches!((c.role.as_str(),c.kind.as_str()),("sam","save")|("schrijven","write")|("ontwerp","design")|("kwaliteit","quality")|("onderzoek","research"))||!matches!(c.state.as_str(),"failed"|"confirmed")||matches!(c.evidence.as_str(),"provider_verified"|"receipt_unknown"){return "terminal_memo_local_package_unsafe"}
   // A real local Writer/Designer unavailable fallback is not provider
   // evidence or final approval. Preserve its failed history and redo it,
   // but never supersede a quality acceptance or post-provider style issue.
   if c.evidence=="authorized_fallback"&&!(c.state=="failed"&&matches!((c.role.as_str(),c.kind.as_str(),c.limitation.as_deref()),("schrijven","write",Some("writer_unavailable"))|("ontwerp","design",Some("designer_unavailable")))){return "terminal_memo_fallback_unsafe"}
   if c.role=="sam"{save_failed=c.state=="failed"&&c.evidence=="work_failed"}if c.role=="kwaliteit"{qc_failed=c.state=="failed"&&c.evidence=="work_failed"}
  }
  if save_failed&&qc_failed{"ready"}else{"terminal_memo_save_or_quality_not_failed"}
 }
 // The old product is unusable, but its original public query and
 // independently reviewed Scout facts still belong to this exact root.
 // A new explicit owner action may retire only proven never-sent work,
 // then re-synthesize locally. No previous memo approval carries over.
 fn cached_memo_repair_eligible(&self,t:u64,r:&Row)->bool{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.state!="failed"||r.evidence!="work_failed"||r.revision_of.is_some()||r.retired_memo.is_some()||r.cached_memo_repair_at.is_some()||r.auto_due.is_some()||t.saturating_sub(r.created)>RESEARCH_HORIZON||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create&&crate::public_info::broad_comparison_scope(&i.mode,&i.query,&i.question))||!r.decision.as_ref().is_some_and(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approval_evidence.as_deref()==Some("native_ui")&&d.approved_at.is_some()){return false}
  let Some(op)=r.operation.as_ref().filter(|s|opaque(s))else{return false};let Some(o)=r.operation_record.as_ref().filter(|o|o.id==*op&&o.phase=="prewrite_failed"&&o.prewrite_resumes>0&&o.outbound.is_none()&&o.outbound_at.is_none()&&o.provider_id.is_none()&&o.revision.is_none()&&o.verified_at.is_none()&&o.postit_at.is_none()&&o.feedback_at.is_none()&&o.current_base.is_none())else{return false};
  if o.job.as_ref().is_some_and(|j|!serde_json::from_value::<crate::notes_voice::Job>(j.clone()).is_ok_and(|j|matches!(j,crate::notes_voice::Job::Create{research_at:Some(_),..}))){return false}
  let children=self.effective_children(&r.id);let mut seen=std::collections::BTreeSet::new();let mut scout=false;let mut save=false;let mut quality=false;
  for c in children{if c.operation.is_some()||c.operation_record.is_some()||!seen.insert(c.role.as_str())||!matches!((c.role.as_str(),c.kind.as_str()),("sam","save")|("schrijven","write")|("ontwerp","design")|("kwaliteit","quality")|("onderzoek","research"))||!matches!(c.state.as_str(),"failed"|"confirmed")||matches!(c.evidence.as_str(),"provider_verified"|"receipt_unknown"){return false}if c.evidence=="authorized_fallback"&&!(c.state=="failed"&&matches!((c.role.as_str(),c.kind.as_str(),c.limitation.as_deref()),("schrijven","write",Some("writer_unavailable"))|("ontwerp","design",Some("designer_unavailable")))){return false}if c.role=="onderzoek"{scout=c.state=="confirmed"&&c.evidence=="result_ready"&&c.result.as_ref().is_some_and(|res|!res.partial)}if c.role=="sam"{save=c.state=="failed"&&c.evidence=="work_failed"}if c.role=="kwaliteit"{quality=c.state=="failed"&&c.evidence=="work_failed"}}
  scout&&save&&quality
 }
 fn start_cached_memo_repair(&mut self,t:u64,reference:&str)->Option<(ResearchRetry,Row,Vec<Row>,String)>{
  let i=self.rows.iter().position(|r|r.reference==reference&&r.parent.is_none())?;if !self.cached_memo_repair_eligible(t,&self.rows[i]){return None}let root=self.rows[i].id.clone();let ids=self.effective_children(&root).iter().filter(|c|c.role!="onderzoek").map(|c|c.id.clone()).collect::<Vec<_>>();let mut history=Vec::new();for id in ids{let c=self.rows.iter_mut().find(|c|c.id==id)?;c.limitation=Some("superseded_before_write".into());c.updated=t;history.push(c.clone());}
  let r=&mut self.rows[i];let op=r.operation.take()?;let record=r.operation_record.take()?;r.retired_memo=Some(RetiredMemoOperation{operation:op.clone(),retired_at:t,job:record.job,job_at:record.job_at,decision:r.decision.take()});r.prepared=None;r.gates.clear();r.auto_product_claimed=false;r.cached_memo_repair_at=Some(t);r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_mut()?;intent.memo=true;intent.memo_create=false;
  let retry=ResearchRetry{root_id:root,mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};Some((retry,r.clone(),history,op))
 }
 fn finish_cached_memo_repair(&mut self,t:u64,root:&str,complete:bool)->Option<(Row,bool)>{
  let r=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.state=="running"&&r.cached_memo_repair_at.is_some()&&r.operation.is_none()&&r.decision.is_none())?;let ready=complete&&self.prepared_valid(t,r).is_some_and(|p|!p.partial);let row=self.change(t,root,"awaiting_daan","partial_result")?;Some((row,ready))
 }
 fn cached_gap_eligible(&self,t:u64,r:&Row)->bool{self.cached_gap_eligible_mode(t,r,false)}
 fn targeted_comparison_eligible(&self,t:u64,r:&Row)->bool{self.cached_gap_eligible_mode(t,r,true)}
 fn cached_gap_eligible_mode(&self,t:u64,r:&Row,targeted:bool)->bool{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.cached_memo_repair_at.is_none()||r.retired_memo.is_none()||r.targeted_discovery_at.is_some()||(!targeted&&r.targeted_comparison_at.is_some())||(r.cached_gap_finished&&(!targeted||r.targeted_comparison_at.is_some()))||r.cached_gap_attempts>=3||r.cached_gap_started_at.is_some_and(|at|t.saturating_sub(at)>=14_400)||t.saturating_sub(r.created)>=RESEARCH_HORIZON||r.operation.is_some()||r.operation_record.is_some()||r.decision.is_some()||r.prepared.is_some()||r.auto_due.is_some()||r.revision_of.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!r.research.as_ref().is_some_and(|i|i.memo&&!i.memo_create&&crate::public_info::broad_comparison_scope(&i.mode,&i.query,&i.question)){return false}
  let children=self.effective_children(&r.id);if children.len()!=1{return false}let c=children[0];if c.role!="onderzoek"||c.kind!="research"||c.operation.is_some()||c.operation_record.is_some(){return false}
  matches!((r.state.as_str(),r.evidence.as_str(),c.state.as_str(),c.evidence.as_str()),("awaiting_daan","partial_result","awaiting_daan","partial_result"))&&c.result.as_ref().is_some_and(|res|res.partial)||r.cached_gap_started_at.is_some()&&matches!((r.state.as_str(),r.evidence.as_str(),c.state.as_str(),c.evidence.as_str()),("unknown","interrupted","unknown","interrupted"))
 }
 fn start_cached_gap(&mut self,t:u64,reference:&str)->Option<(ResearchRetry,Row,u64)>{self.start_cached_gap_mode(t,reference,false)}
 fn start_targeted_comparison(&mut self,t:u64,reference:&str)->Option<(ResearchRetry,Row,u64)>{self.start_cached_gap_mode(t,reference,true)}
 fn start_cached_gap_mode(&mut self,t:u64,reference:&str,targeted:bool)->Option<(ResearchRetry,Row,u64)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if !self.cached_gap_eligible_mode(t,&self.rows[i],targeted){return None}let r=&mut self.rows[i];let started=*r.cached_gap_started_at.get_or_insert(t);r.cached_gap_attempts+=1;if targeted{r.targeted_comparison_at.get_or_insert(t);r.cached_gap_finished=false;}r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline))
 }
 fn finish_cached_gap(&mut self,t:u64,root:&str,complete:bool)->Option<(Row,bool)>{
  let (row,ready)=self.finish_cached_memo_repair(t,root,complete)?;let r=self.rows.iter_mut().find(|r|r.id==row.id&&r.cached_gap_started_at.is_some())?;r.cached_gap_finished=true;Some((r.clone(),ready))
 }
 /// One separately owner-authorized free, targeted discovery grant for
 /// the same already-repaired comparison. No old memo choice, no paid
 /// search, no resetting the existing public research deadline.
 fn targeted_discovery_eligible(&self,t:u64,r:&Row)->bool{
  if r.official_hint.is_some()||r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.cached_memo_repair_at.is_none()||r.retired_memo.is_none()||r.targeted_comparison_at.is_none()||r.cached_gap_started_at.is_none_or(|at|at>t||t-at>=14_400)||t.saturating_sub(r.created)>=RESEARCH_HORIZON||r.operation.is_some()||r.operation_record.is_some()||r.decision.is_some()||r.auto_due.is_some()||r.auto_product_claimed||r.revision_of.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!r.research.as_ref().is_some_and(|i|i.memo&&!i.memo_create&&crate::public_info::broad_comparison_scope(&i.mode,&i.query,&i.question)){return false}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};if c.role!="onderzoek"||c.kind!="research"||c.operation.is_some()||c.operation_record.is_some(){return false}
  if let Some(grant)=r.targeted_discovery_at{
   let Some(retired)=r.retired_concept.as_ref()else{return false};if r.prepared.is_some()||c.created<grant||grant!=retired.retired_at{return false}
   let interrupted=!r.cached_gap_finished&&r.targeted_discovery_resumes<2&&matches!((r.state.as_str(),r.evidence.as_str(),c.state.as_str(),c.evidence.as_str()),("unknown","interrupted","unknown","interrupted"));
   // Prior exact same grant only. A technical work failure left no
   // publishable concept, unlike a genuine insufficient completed review.
   // One owner-confirmed recovery, not another grant or new deadline.
   let failed=r.cached_gap_finished&&r.targeted_discovery_resumes==0&&c.retry_of.as_deref()==Some(retired.child.as_str())&&c.result.as_ref().is_none_or(|res|res.partial)&&matches!((r.state.as_str(),r.evidence.as_str(),c.state.as_str(),c.evidence.as_str()),("awaiting_daan","partial_result","failed","work_failed"));
   return interrupted||failed
  }
  if !r.cached_gap_finished||r.retired_concept.is_some()||r.state!="awaiting_daan"||r.evidence!="partial_result"{return false}
  if let Some(p)=r.prepared.as_ref(){return self.prepared_valid(t,r).is_some()&&!p.partial&&c.state=="confirmed"&&c.evidence=="result_ready"&&c.result.as_ref().is_some_and(|res|!res.partial)}
  // An insufficient result, or a confirmed result whose preview expired,
  // is a reason for new research only; never recreate or publish old text.
  matches!((c.state.as_str(),c.evidence.as_str()),("awaiting_daan","partial_result"))&&c.result.as_ref().is_some_and(|res|res.partial)||matches!((c.state.as_str(),c.evidence.as_str()),("confirmed","result_ready"))&&c.result.as_ref().is_some_and(|res|!res.partial)
 }
 fn start_targeted_discovery(&mut self,t:u64,reference:&str,expected_updated:u64)->Option<(ResearchRetry,Row,u64)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if expected_updated==0||expected_updated>t||(self.rows[i].targeted_discovery_at.is_none()||self.rows[i].state=="awaiting_daan")&&self.rows[i].updated!=expected_updated||!self.targeted_discovery_eligible(t,&self.rows[i]){return None}let child=self.effective_children(&self.rows[i].id).first()?.id.clone();let r=&mut self.rows[i];let started=r.cached_gap_started_at?;
  if r.targeted_discovery_at.is_none(){let retired=if let Some(old)=r.prepared.take(){let digest=concept_content_digest(&old.job)?;RetiredConcept{child:old.child,retired_at:t,stored:Some(old.stored),digest:Some(digest),job:Some(old.job),reason:"owner_rejected_scope".into()}}else{RetiredConcept{child,retired_at:t,stored:None,digest:None,job:None,reason:"no_current_complete_concept".into()}};r.retired_concept=Some(retired);r.targeted_discovery_at=Some(t);r.cached_gap_finished=false;}else{r.targeted_discovery_resumes+=1;r.cached_gap_finished=false;}
  r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline))
 }
 // One explicit owner-supplied public address after the existing grant has
 // ended; never a way to restart a completed or active product or increase
 // its original research time budget. URL is retained only in this ledger.
 fn official_hint_root_eligible(&self,t:u64,r:&Row)->bool{
  let Some(grant)=r.targeted_discovery_at else{return false};let Some(retired)=r.retired_concept.as_ref()else{return false};
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.cached_memo_repair_at.is_none()||r.retired_memo.is_none()||r.targeted_comparison_at.is_none()||grant!=retired.retired_at||!r.cached_gap_finished||r.cached_gap_started_at.is_none_or(|at|at>t||t-at>=14_400)||t.saturating_sub(r.created)>=RESEARCH_HORIZON||r.operation.is_some()||r.operation_record.is_some()||r.decision.is_some()||r.prepared.is_some()||r.auto_due.is_some()||r.auto_product_claimed||r.revision_of.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!r.research.as_ref().is_some_and(|i|i.memo&&!i.memo_create&&crate::public_info::broad_comparison_scope(&i.mode,&i.query,&i.question))||r.state!="awaiting_daan"||r.evidence!="partial_result"{return false}
  true
 }
 fn official_hint_base_eligible(&self,t:u64,r:&Row)->bool{
  if !self.official_hint_root_eligible(t,r){return false}let Some(grant)=r.targeted_discovery_at else{return false};let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};c.role=="onderzoek"&&c.kind=="research"&&c.created>=grant&&c.retry_of.is_some()&&c.operation.is_none()&&c.operation_record.is_none()&&((c.state=="failed"&&c.evidence=="work_failed"&&c.result.as_ref().is_none_or(|v|v.partial))||(c.state=="awaiting_daan"&&c.evidence=="partial_result"&&c.result.as_ref().is_some_and(|v|v.partial)))
 }
 fn official_hint_eligible(&self,t:u64,r:&Row)->bool{r.official_hint.is_none()&&self.official_hint_base_eligible(t,r)}
 // One corrected parser pass on the same saved address. It is not a new
 // grant, and never opens a completed or active product or another URL.
 fn official_hint_resume_eligible(&self,t:u64,r:&Row)->bool{
  let Some(hint)=r.official_hint.as_ref()else{return false};if hint.corrected_at.is_some()||!valid_official_hint(&hint.url)||!self.official_hint_base_eligible(t,r){return false}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};c.created>=hint.granted_at&&c.retry_of.as_deref()==Some(hint.child.as_str())
 }
 fn start_official_hint_resume(&mut self,t:u64,reference:&str,expected_updated:u64)->Option<(ResearchRetry,Row,u64,String)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if self.rows[i].updated!=expected_updated||!self.official_hint_resume_eligible(t,&self.rows[i]){return None}let r=&mut self.rows[i];let started=r.cached_gap_started_at?;let hint=r.official_hint.as_mut()?;hint.corrected_at=Some(t);let url=hint.url.clone();r.cached_gap_finished=false;r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline,url))
 }
 // The old final-analysis branch stores this exact partial text only after
 // material evidence is ready, not for missing source coverage. The Scout
 // synthesis-only route independently rechecks retained evidence under the
 // new exact active child; no provider/search/read branch is authorized.
 fn cached_synthesis_eligible(&self,t:u64,r:&Row)->bool{
  let Some(hint)=r.official_hint.as_ref()else{return false};let Some(corrected)=hint.corrected_at else{return false};if hint.synthesis_retry_at.is_some()||!self.official_hint_base_eligible(t,r){return false}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};let Some(prior)=c.retry_of.as_deref().and_then(|id|self.rows.iter().find(|p|p.id==id&&p.parent.as_deref()==Some(r.id.as_str())&&p.role=="onderzoek"&&p.kind=="research"&&p.retry_of.as_deref()==Some(hint.child.as_str())&&p.created>=hint.granted_at))else{return false};
  c.created>=corrected&&c.created>=prior.created&&c.state=="awaiting_daan"&&c.evidence=="partial_result"&&c.result.as_ref().is_some_and(|res|res.partial&&res.answer=="De bestaande concrete bronfeiten zijn bewaard, maar de onafhankelijke eindreview kon nog geen voldoende aanbeveling bevestigen. Er is geen nieuwe zoekopdracht uitgevoerd.")
 }
 // Read-only inspection of the exact latest partial cached-synthesis
 // result. No authority to create/queue work or change a prior decision.
 fn cached_evidence_preview_eligible(&self,t:u64,r:&Row)->bool{
  let Some(hint)=r.official_hint.as_ref()else{return false};let Some(synth)=hint.synthesis_retry_at else{return false};let Some(corrected)=hint.corrected_at else{return false};if synth<corrected||!self.official_hint_base_eligible(t,r){return false}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};let Some(prior)=c.retry_of.as_deref().and_then(|id|self.rows.iter().find(|p|p.id==id&&p.parent.as_deref()==Some(r.id.as_str())&&p.role=="onderzoek"&&p.kind=="research"&&p.created>=corrected))else{return false};
  c.created>=synth&&c.created>=prior.created&&c.state=="awaiting_daan"&&c.evidence=="partial_result"&&c.result.as_ref().is_some_and(|res|res.partial)
 }
 // One explicit comparative-source grant for the current cached synthesis
 // result. The exact public addresses are fixed in the existing root;
 // no old memo consent, repeated grant, deadline reset or search authority.
 fn comparison_pages_eligible(&self,t:u64,r:&Row)->bool{r.official_hint.as_ref().is_some_and(|h|h.comparison_pages.is_none())&&self.cached_evidence_preview_eligible(t,r)}
 fn start_comparison_pages(&mut self,t:u64,reference:&str,expected_updated:u64,urls:&[String])->Option<(ResearchRetry,Row,u64,Vec<String>)>{
  if !(1..=2).contains(&urls.len())||!urls.iter().all(|u|valid_official_hint(u)){return None}if urls.len()==2&&reqwest::Url::parse(&urls[0]).ok()?==reqwest::Url::parse(&urls[1]).ok()?{return None}
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if self.rows[i].updated!=expected_updated||!self.comparison_pages_eligible(t,&self.rows[i]){return None}let child=self.effective_children(&self.rows[i].id).first()?.id.clone();let r=&mut self.rows[i];let started=r.cached_gap_started_at?;let urls=urls.to_vec();r.official_hint.as_mut()?.comparison_pages=Some(ComparisonPages{urls:urls.clone(),granted_at:t,child,authoring_started_at:None,authoring_packaging_retry_at:None});r.cached_gap_finished=false;r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline,urls))
 }
 // The existing completed comparative-page phase produced a factual
 // packet but no approved recommendation. A single explicit owner memo
 // action can prepare the authoring input from that retained evidence.
 fn authoring_evidence_eligible(&self,t:u64,r:&Row)->bool{
  let Some(pages)=r.official_hint.as_ref().and_then(|h|h.comparison_pages.as_ref())else{return false};let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};
  if let Some(started)=pages.authoring_started_at{if pages.authoring_packaging_retry_at.is_some()||!self.official_hint_root_eligible(t,r)||started<pages.granted_at||started>t||c.role!="onderzoek"||c.kind!="research"||c.created<started||c.state!="confirmed"||c.evidence!="evidence_ready"||c.result.as_ref().is_none_or(|v|v.partial)||c.operation.is_some()||c.operation_record.is_some(){return false}let Some(previous)=c.retry_of.as_deref().and_then(|id|self.rows.iter().find(|p|p.id==id&&p.parent.as_deref()==Some(r.id.as_str())&&p.role=="onderzoek"&&p.kind=="research"))else{return false};return previous.created>=pages.granted_at&&previous.retry_of.as_deref()==Some(pages.child.as_str())&&previous.state=="awaiting_daan"&&previous.evidence=="partial_result"&&previous.result.as_ref().is_some_and(|v|v.partial)}
  self.cached_evidence_preview_eligible(t,r)&&c.created>=pages.granted_at&&c.retry_of.as_deref()==Some(pages.child.as_str())
 }
 fn start_authoring_evidence(&mut self,t:u64,reference:&str,expected_updated:u64)->Option<(ResearchRetry,Row,u64)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if self.rows[i].updated!=expected_updated||!self.authoring_evidence_eligible(t,&self.rows[i]){return None}let r=&mut self.rows[i];let started=r.cached_gap_started_at?;let pages=r.official_hint.as_mut()?.comparison_pages.as_mut()?;if pages.authoring_started_at.is_some(){pages.authoring_packaging_retry_at=Some(t)}else{pages.authoring_started_at=Some(t)};r.cached_gap_finished=false;r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline))
 }
 fn cached_evidence_preview_scope(&self,t:u64,reference:&str,expected_updated:u64)->Option<(ResearchRetry,u64)>{
  let r=self.rows.iter().find(|r|r.parent.is_none()&&r.reference==reference&&r.updated==expected_updated)?;if !self.cached_evidence_preview_eligible(t,r){return None}let intent=r.research.as_ref()?;let expires=t.saturating_add(300).min(r.cached_gap_started_at?.saturating_add(14_400)).min(r.created.saturating_add(RESEARCH_HORIZON));if expires<=t{return None}Some((ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false},expires))
 }
 fn start_cached_synthesis(&mut self,t:u64,reference:&str,expected_updated:u64)->Option<(ResearchRetry,Row,u64)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if self.rows[i].updated!=expected_updated||!self.cached_synthesis_eligible(t,&self.rows[i]){return None}let r=&mut self.rows[i];let started=r.cached_gap_started_at?;r.official_hint.as_mut()?.synthesis_retry_at=Some(t);r.cached_gap_finished=false;r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline))
 }
 fn start_official_hint(&mut self,t:u64,reference:&str,expected_updated:u64,url:&str)->Option<(ResearchRetry,Row,u64)>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.reference==reference)?;if self.rows[i].updated!=expected_updated||!valid_official_hint(url)||!self.official_hint_eligible(t,&self.rows[i]){return None}let child=self.effective_children(&self.rows[i].id).first()?.id.clone();let r=&mut self.rows[i];let started=r.cached_gap_started_at?;
  r.official_hint=Some(OfficialHint{url:url.into(),granted_at:t,child,corrected_at:None,synthesis_retry_at:None,comparison_pages:None});r.cached_gap_finished=false;r.state="running".into();r.evidence="research_retry".into();r.updated=t;r.boot=boot()?.into();let intent=r.research.as_ref()?;let retry=ResearchRetry{root_id:r.id.clone(),mode:intent.mode.clone(),query:intent.query.clone(),question:intent.question.clone(),memo:Some(true),memo_create:false};let deadline=started.saturating_add(14_400).min(r.created.saturating_add(RESEARCH_HORIZON));Some((retry,r.clone(),deadline))
 }
 fn cached_memo_requires_new_synthesis(&self,t:u64,r:&Row)->bool{self.cached_memo_repair_eligible(t,r)&&quality_rejection_meta(self,r)&&self.effective_children(&r.id).iter().any(|c|c.role=="kwaliteit"&&c.terminal_quality_rejection.as_ref().is_some_and(|q|q.codes.iter().any(|code|matches!(code.as_str(),"opdracht_onvolledig"|"bron_onvoldoende"))))}
 fn terminal_memo_prewrite_eligible(&self,t:u64,r:&Row)->bool{!r.operation_record.as_ref().is_some_and(|o|o.job.as_ref().is_some_and(authoring_job_value))&&self.terminal_memo_prewrite_reason(t,r)=="ready"}
 fn resume_terminal_memo_prewrite(&mut self,t:u64,reference:&str)->Option<(Row,Vec<Row>)>{
  let i=self.rows.iter().position(|r|r.reference==reference&&r.parent.is_none())?;if !self.terminal_memo_prewrite_eligible(t,&self.rows[i])||self.cached_memo_requires_new_synthesis(t,&self.rows[i]){return None}let root=self.rows[i].id.clone();let ids=self.effective_children(&root).iter().filter(|c|c.role!="onderzoek").map(|c|c.id.clone()).collect::<Vec<_>>();let mut history=Vec::new();for id in ids{let c=self.rows.iter_mut().find(|c|c.id==id)?;c.limitation=Some("superseded_before_write".into());c.updated=t;history.push(c.clone());}
  let r=&mut self.rows[i];r.gates.clear();r.operation_record.as_mut()?.prewrite_resumes+=1;r.state="unknown".into();r.evidence="interrupted".into();let row=self.restore_fresh_prewrite_handoff(t,&root,false)?;Some((row,history))
 }
 // Recover only the exact already-approved fresh-create operation whose
 // retained Scout proof is still current and which has never staged a
 // provider outbound payload. No other document or operation can qualify.
 fn fresh_prewrite_handoff(&self,t:u64,r:&Row)->Option<String>{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)||!r.decision.as_ref().is_some_and(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return None}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return None};if c.state!="confirmed"||!c.result.as_ref().is_some_and(|v|!v.partial)||c.operation.is_some()||c.operation_record.is_some(){return None}
  let op=r.operation.as_ref()?;if !opaque(op){return None}let o=r.operation_record.as_ref().filter(|o|o.id==*op&&matches!(o.phase.as_str(),"prepared"|"prewrite_failed")&&o.outbound.is_none()&&o.outbound_at.is_none()&&o.provider_id.is_none()&&o.revision.is_none()&&o.verified_at.is_none()&&o.postit_at.is_none()&&o.feedback_at.is_none()&&o.current_base.is_none())?;
  if let Some(job)=o.job.as_ref().or_else(||r.prepared.as_ref().map(|p|&p.job)){if !scout_product_evidence(c,job){return None}}else{return None}
  if r.prepared.is_none(){return self.bound_product_proof(t,r,o).then(||op.clone())}
  let prepared=self.prepared_valid(t,r)?;if prepared.partial||!matches!(serde_json::from_value::<crate::notes_voice::Job>(prepared.job.clone()).ok()?,crate::notes_voice::Job::Create{..}){return None}
  if let Some(job)=o.job.as_ref(){
   let at=o.job_at?;if at>t||t-at>PREPARED_TTL{return None}
   // The original durable bind can differ only in its creation timestamp.
   // A changed title, facts, sources, media context or other fields rejects.
   let mut bound=job.clone();let mut retained=prepared.job.clone();
   bound.get_mut("Create")?.as_object_mut()?.remove("research_at");retained.get_mut("Create")?.as_object_mut()?.remove("research_at");if bound!=retained{return None}
  }else if o.job_at.is_some(){return None}
  Some(op.clone())
 }
 fn restore_fresh_prewrite_handoff(&mut self,t:u64,root:&str,observed:bool)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==root)?;let r=&self.rows[i];let native_authoring=r.operation_record.as_ref().is_some_and(|o|o.job.as_ref().is_some_and(authoring_job_value)&&o.prewrite_resumes<3)&&native_memo_prewrite_window(r,t);if !(r.state=="unknown"&&r.evidence=="interrupted"||observed&&r.state=="running")||r.auto_due.is_some()||r.auto_started.is_none()&&!native_authoring||!prewrite_product_budget(r,t){return None}self.fresh_prewrite_handoff(t,r)?;
  let r=&mut self.rows[i];let record=r.operation_record.as_mut()?;if native_authoring&&!observed{if record.prewrite_resumes==0||record.phase=="prepared"{record.prewrite_resumes+=1;}r.auto_started.get_or_insert(t);}if record.job.is_none(){let prepared=r.prepared.as_ref()?;record.job=Some(prepared.job.clone());record.job_at=Some(prepared.stored)}record.updated=t;r.state="awaiting_daan".into();r.evidence="partial_result".into();r.boot=boot()?.into();r.auto_due=Some(t);r.updated=t;Some(r.clone())
 }
 fn claim_fresh_prewrite_handoff(&mut self,t:u64,reference:&str)->Option<(Row,String)>{
  let r=self.rows.iter().find(|r|r.reference==reference&&r.parent.is_none())?;if r.state!="awaiting_daan"||r.auto_due.is_none_or(|due|due>t)||!prewrite_product_budget(r,t){return None}let op=self.fresh_prewrite_handoff(t,r)?;let root=r.id.clone();self.change(t,&root,"running","work_started")?;let r=self.rows.iter_mut().find(|r|r.id==root)?;r.auto_due=None;r.updated=t;Some((r.clone(),op))
 }
 fn defer_fresh_prewrite_handoff(&mut self,t:u64,root:&str)->Option<Row>{
  let r=self.rows.iter().find(|r|r.id==root&&r.state=="running"&&r.auto_due.is_none())?;if !prewrite_product_budget(r,t){return None}self.fresh_prewrite_handoff(t,r)?;let r=self.rows.iter_mut().find(|r|r.id==root)?;r.state="awaiting_daan".into();r.evidence="partial_result".into();r.auto_due=Some(t.saturating_add(30));r.updated=t;Some(r.clone())
 }
 fn auto_eligible(&self,r:&Row,t:u64)->bool{
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.state!="awaiting_daan"||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return false}
  if self.fresh_prewrite_handoff(t,r).is_some(){return prewrite_product_budget(r,t)}
  if r.cached_memo_repair_at.is_some(){return false}
  if auto_expired(r,t){return false}
  if r.revision_of.is_some(){return self.stopped_redesign(r).is_some()}
  let Some(intent)=r.research.as_ref()else{return false};
  if intent.memo&&(!intent.memo_create||!r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())){return false}
  if r.operation.is_some()&&self.stopped_memo(r).is_none(){return false}
  self.retry_checked(&r.reference).is_ok()||r.operation.is_none()&&intent.memo_create&&self.prepared_valid(t,r).is_some()
 }
 // Recover only an actual already-claimed automatic public search. An
 // interrupted read can be retried; no bound or possibly dispatched write
 // is recoverable here. Observed is true only for the exact in-memory
 // worker that returned after its lock epoch changed.
 fn interrupted_auto_eligible(&self,r:&Row,observed:bool)->bool{
  let Some(intent)=r.research.as_ref()else{return false};
  if r.cached_memo_repair_at.is_some()||r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.operation.is_some()||r.operation_record.is_some()||r.prepared.is_some()||r.auto_started.is_none()||r.auto_attempts==0||r.auto_due.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!crate::public_info::public_parameters(&intent.mode,&intent.query,&intent.question){return false}
  if intent.memo&&(!intent.memo_create||!r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())){return false}
  if !(r.state=="unknown"&&r.evidence=="interrupted"||observed&&r.state=="running"){return false}
  let children=self.effective_children(&r.id);
  if children.is_empty(){return true}
  let [c]=children.as_slice()else{return false};
  c.role=="onderzoek"&&c.kind=="research"&&c.operation.is_none()&&c.operation_record.is_none()&&
   (c.state=="unknown"&&c.evidence=="interrupted"&&c.result.is_none()||
    observed&&matches!(c.state.as_str(),"accepted"|"running")&&c.result.is_none()||
    c.state=="failed"||c.state=="awaiting_daan"&&c.evidence=="partial_result"||
    c.state=="confirmed"&&c.result.is_some()&&(r.auto_product_claimed||self.rows.iter().any(|old|old.parent.as_deref()==Some(r.id.as_str())&&old.limitation.as_deref()==Some("superseded_before_write"))))
 }
 fn restore_interrupted_auto(&mut self,t:u64,root:&str,observed:bool)->Option<(Row,Option<Row>)>{
  let i=self.rows.iter().position(|r|r.id==root)?;
  if !self.interrupted_auto_eligible(&self.rows[i],observed){return None}
  let child_id=self.effective_children(root).first().filter(|c|matches!(c.state.as_str(),"accepted"|"running")).map(|c|c.id.clone());
  let child=if let Some(id)=child_id{Some(self.change(t,&id,"unknown","interrupted")?)}else{None};
  let r=&mut self.rows[i];r.state="awaiting_daan".into();r.evidence="partial_result".into();r.updated=t;r.boot=boot()?.into();
  let deadline=r.auto_started?.saturating_add(auto_horizon(r));
  r.auto_due=Some(t.saturating_add(auto_delay(r)).min(deadline));
  Some((r.clone(),child))
 }
 // Legacy native retries may carry the original read-only intent flags
 // even though the exact completed Scout result was retained as a Create.
 // Do not infer consent from those retained blocks. An existing approved
 // owner memo decision is sufficient proof to restore only the intent flags;
 // otherwise expose the ordinary exact-root memo-choice action, not a write.
 fn legacy_completed_memo_choice(&self,t:u64,r:&Row)->bool{
  if r.state!="unknown"||r.evidence!="interrupted"||r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.operation.is_some()||r.operation_record.is_some()||r.auto_due.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return false}
  let Some(intent)=r.research.as_ref()else{return false};if intent.memo&&intent.memo_create||!crate::public_info::public_parameters(&intent.mode,&intent.query,&intent.question){return false}
  // An old spoken choice or an already consumed decision cannot be reused.
  if r.decision.as_ref().is_some_and(|d|match d.approved_action.as_deref(){None=>!matches!(d.phase.as_str(),"offered"|"delivered"),Some("memo")=>d.phase!="approved"||d.approved_at.is_none(),_=>true}){return false}
  let Some(prepared)=self.prepared_valid(t,r)else{return false};if prepared.partial||!serde_json::from_value::<crate::notes_voice::Job>(prepared.job.clone()).is_ok_and(|j|matches!(j,crate::notes_voice::Job::Create{..})){return false}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};c.state=="confirmed"&&c.evidence=="result_ready"&&c.operation.is_none()&&c.operation_record.is_none()
 }
 fn restore_legacy_completed_memo_choice(&mut self,t:u64,root:&str)->Option<(Row,bool)>{
  let i=self.rows.iter().position(|r|r.id==root)?;if !self.legacy_completed_memo_choice(t,&self.rows[i]){return None}
  let approved=self.rows[i].decision.as_ref().is_some_and(|d|d.phase=="approved"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some());
  let r=&mut self.rows[i];if approved{let intent=r.research.as_mut()?;intent.memo=true;intent.memo_create=true;}
  // The exact approved output can follow the existing bounded product-only
  // scheduler (including expiry checks). Otherwise leave the normal memo
  // button available, so only a real owner action records fresh consent.
  if approved&&!auto_expired(r,t){let row=self.restore_exact_interrupted_product(t,root,false)?;return Some((row,true))}
  let r=&mut self.rows[i];r.state="awaiting_daan".into();r.evidence="partial_result".into();r.boot=boot()?.into();r.auto_product_claimed=false;r.updated=t;Some((r.clone(),false))
 }
 // Final Scout proof may be retained before the first automatic attempt
 // has ever been persisted (e.g. explicit native resume). This is output
 // recovery, not another search. Require the exact complete prepared job,
 // recorded owner choice, and absence of every operation/receipt.
 fn exact_interrupted_product_reason(&self,t:u64,r:&Row,observed:bool)->&'static str{
  if !(r.state=="unknown"&&r.evidence=="interrupted"||observed&&r.state=="running"){return "not_interrupted"}
  if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some(){return "not_native_create"}
  if r.operation.is_some()||r.operation_record.is_some(){return "operation_bound"}
  if r.auto_due.is_some(){return "already_queued"}
  if r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return "entity_choice_required"}
  let Some(prepared)=self.prepared_valid(t,r)else{return if r.prepared.is_some(){"prepared_invalid"}else{"prepared_missing"}};
  if prepared.partial||!serde_json::from_value::<crate::notes_voice::Job>(prepared.job.clone()).is_ok_and(|j|matches!(j,crate::notes_voice::Job::Create{..})){return "prepared_not_complete_create"}
  let Some(intent)=r.research.as_ref()else{return "intent_missing"};
  if !intent.memo||!intent.memo_create{return "memo_intent_missing"}
  if !r.decision.as_ref().is_some_and(|d|d.phase=="approved"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some()){return "owner_choice_missing"}
  if !crate::public_info::public_parameters(&intent.mode,&intent.query,&intent.question){return "invalid_public_scope"}
  if auto_expired(r,t){return "budget_expired"}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return "workpackage_count"};
  if !scout_product_evidence(c,&prepared.job)||c.operation.is_some()||c.operation_record.is_some(){return "scout_not_confirmed"}
  "ready"
 }
 fn restore_exact_interrupted_product(&mut self,t:u64,root:&str,observed:bool)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==root)?;if self.exact_interrupted_product_reason(t,&self.rows[i],observed)!="ready"{return None}
  let r=&mut self.rows[i];let retained=r.prepared.as_ref()?.stored;
  // Only previously absent timing metadata is initialized from the actual
  // retained proof's time; an existing deadline/budget is never extended.
  r.auto_started.get_or_insert(retained);r.state="awaiting_daan".into();r.evidence="partial_result".into();r.boot=boot()?.into();r.auto_product_claimed=true;r.auto_due=Some(t);r.updated=t;Some(r.clone())
 }
 // The atomic product claim clears due before take_prepared can bind
 // its operation. A crash in that specific interval is safe to recover;
 // a bound or possibly dispatched operation is never eligible.
 fn interrupted_product_eligible(&self,t:u64,r:&Row,observed:bool)->bool{
  let Some(intent)=r.research.as_ref()else{return false};
  let pre_queue=(r.state=="unknown"&&r.evidence=="interrupted"||observed&&r.state=="running")&&self.prepared_valid(t,r).is_some();
  if !(r.auto_product_claimed&&r.state=="awaiting_daan"||pre_queue)||r.auto_attempts==0||r.auto_started.is_none()||r.auto_due.is_some()||r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.operation.is_some()||r.operation_record.is_some()||r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())||!intent.memo||!intent.memo_create||!r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())||!crate::public_info::public_parameters(&intent.mode,&intent.query,&intent.question){return false}
  let children=self.effective_children(&r.id);let [c]=children.as_slice()else{return false};
  c.role=="onderzoek"&&c.kind=="research"&&c.operation.is_none()&&c.operation_record.is_none()&&c.result.is_some()&&matches!(c.state.as_str(),"confirmed"|"awaiting_daan")
 }
 fn restore_interrupted_product(&mut self,t:u64,root:&str,observed:bool)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==root)?;
  if !self.interrupted_product_eligible(t,&self.rows[i],observed){return None}
  let r=&mut self.rows[i];let deadline=r.auto_started?.saturating_add(auto_horizon(r));
  r.state="awaiting_daan".into();r.evidence="partial_result".into();r.boot=boot()?.into();r.auto_product_claimed=true;
  // If the independently verified draft expired, the same authorized
  // public query can be researched again; never synthesize its old content.
  r.auto_due=Some(t.saturating_add(auto_delay(r)).min(deadline));r.updated=t;Some(r.clone())
 }
 fn stopped_seed_candidates(&mut self,t:u64)->Vec<String>{
  self.recover(t);
  self.rows.iter().filter(|r|r.auto_due.is_none()&&(self.stopped_memo(r).is_some()||self.stopped_redesign(r).is_some())&&self.auto_eligible(r,t)&&r.decision.as_ref().and_then(|d|d.approved_at).is_some_and(|at|t.saturating_sub(at)<if r.revision_of.as_ref().is_some_and(|target|target.design_only){RESEARCH_HORIZON}else{86400})).map(|r|r.id.clone()).collect()
 }
 fn can_start_continuation(&self,r:&Row,t:u64)->bool{
  r.auto_due.is_some()&&r.auto_started.is_some()&&self.auto_eligible(r,t)&&
  r.operation_record.as_ref().is_none_or(|o|matches!(o.phase.as_str(),"prepared"|"prewrite_failed")&&o.outbound.is_none()&&o.outbound_at.is_none()&&o.provider_id.is_none()&&o.verified_at.is_none())&&
  self.effective_children(&r.id).iter().all(|c|!matches!(c.state.as_str(),"running"|"accepted"|"dispatched")&&c.evidence!="receipt_unknown")
 }
 fn advance_continuation(&mut self,t:u64,reference:&str)->Option<Row>{
  let r=self.rows.iter().find(|r|r.reference==reference&&r.parent.is_none())?;
  if !self.can_start_continuation(r,t){return None}let id=r.id.clone();let r=self.rows.iter_mut().find(|r|r.id==id)?;
  // Only accelerate the existing queue. Provider cooldown, attempt budget,
  // approval, original deadline/operation and worker claim stay unchanged.
  if r.auto_due.is_some_and(|due|due>t){r.auto_due=Some(t);r.updated=t;}Some(r.clone())
 }
 // Hand off a fully reviewed, already retained new memo before attempting a
 // volatile WebView token. The live search root is still running; the generic
 // prepared_available predicate intentionally only accepts waiting roots.
 fn queue_verified_prepared_product(&mut self,t:u64,root:&str)->Option<Row>{
  let r=self.rows.iter().find(|r|r.id==root&&r.parent.is_none())?;
  if r.origin!="native"||r.kind!="research"||r.revision_of.is_some()||r.state!="running"||r.operation.is_some()||r.operation_record.is_some()||r.auto_product_claimed||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)||!r.decision.as_ref().is_some_and(|d|d.phase=="approved"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())||!self.prepared_valid(t,r).is_some_and(|p|!p.partial){return None}
  let child=self.effective_children(root);let [c]=child.as_slice()else{return None};if !scout_product_evidence(c,&r.prepared.as_ref()?.job)||c.operation.is_some()||c.operation_record.is_some(){return None}
  self.queue_auto(t,root)?;
  let r=self.rows.iter_mut().find(|r|r.id==root)?;r.auto_due=Some(t);r.updated=t;Some(r.clone())
 }
 fn queue_auto(&mut self,t:u64,root:&str)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==root&&r.parent.is_none())?;
  if self.rows[i].state=="running"{self.change(t,root,"awaiting_daan","partial_result")?;}
  if !self.auto_eligible(&self.rows[i],t){return None}
  if self.rows[i].auto_due.is_none(){let actionable_local=self.effective_children(root).iter().any(|c|c.role=="kwaliteit"&&c.kind=="quality"&&c.state=="awaiting_daan")&&(self.stopped_memo(&self.rows[i]).is_some()||self.stopped_redesign(&self.rows[i]).is_some());if sustained_root(&self.rows[i]){if self.rows[i].operation.is_some()&&actionable_local{self.rows[i].auto_no_progress=self.rows[i].auto_no_progress.saturating_add(1);if !auto_budget(&self.rows[i]){return None}}let unrecorded=self.effective_children(root).iter().find(|c|c.role=="onderzoek"&&c.kind=="research"&&matches!(c.state.as_str(),"failed"|"awaiting_daan")&&c.comparison_round.is_none()).map(|c|c.id.clone());if let Some(id)=unrecorded{if let Some(c)=self.rows.iter_mut().find(|r|r.id==id){c.comparison_round=Some("no_progress".into());}self.rows[i].auto_no_progress=self.rows[i].auto_no_progress.saturating_add(1);if !auto_budget(&self.rows[i]){return None}}}let progressed=self.rows[i].operation.is_none()&&self.effective_children(root).iter().any(|c|c.role=="onderzoek"&&c.kind=="research"&&matches!(c.comparison_round.as_deref(),Some("progress"|"review_ready"))&&matches!(c.state.as_str(),"awaiting_daan"|"confirmed"));let local_review=self.rows[i].operation.is_none()&&self.effective_children(root).iter().any(|c|c.role=="onderzoek"&&c.kind=="research"&&c.comparison_round.as_deref()==Some("local_review")&&matches!(c.state.as_str(),"awaiting_daan"|"confirmed"));let r=&mut self.rows[i];let initial=if r.revision_of.as_ref().is_some_and(|x|x.design_only){r.decision.as_ref().and_then(|d|d.approved_at).unwrap_or(t).min(t)}else{t};let start=*r.auto_started.get_or_insert(initial);let delay=if local_review&&sustained_root(r){15}else if progressed&&sustained_root(r){10}else if actionable_local{60}else{auto_delay(r)};r.auto_due=Some(t.saturating_add(delay).min(start.saturating_add(auto_horizon(r))));r.updated=t;}
  Some(self.rows[i].clone())
 }
 fn queued_prewrite_expired(&self,t:u64,r:&Row)->bool{r.parent.is_none()&&r.state=="awaiting_daan"&&r.auto_due.is_some()&&r.operation_record.as_ref().is_some_and(|o|o.prewrite_resumes>0&&o.phase=="prewrite_failed"&&o.outbound.is_none()&&o.outbound_at.is_none()&&o.provider_id.is_none()&&o.verified_at.is_none())&&(!prewrite_product_budget(r,t)||self.fresh_prewrite_handoff(t,r).is_none())}
 fn expire_auto(&mut self,t:u64,root:&str)->Option<(Vec<Row>,Option<String>)>{
  if self.rows.iter().any(|r|r.id==root&&self.queued_prewrite_expired(t,r)){return self.change(t,root,"failed","work_failed").map(|r|(vec![r],None))}
  if self.rows.iter().any(|r|r.id==root&&self.fresh_prewrite_handoff(t,r).is_some()&&prewrite_product_budget(r,t)){return None}

  let r=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.state=="awaiting_daan"&&r.auto_due.is_some()&&(r.auto_started.is_some_and(|start|t.saturating_sub(start)>=auto_horizon(r))||!auto_budget(r)))?;
  let stopped=self.stopped_memo(r).or_else(||self.stopped_redesign(r)).map(str::to_owned);if r.operation.is_some()&&stopped.is_none(){return None}
  if stopped.is_none(){return self.finish_research_report(t,root,false,r.research.as_ref().is_some_and(|i|i.memo)).map(|rows|(rows,None))}
  let design=r.revision_of.as_ref().is_some_and(|target|target.design_only);let children=self.effective_children(root).iter().filter(|c|!terminal(&c.state)).map(|c|c.id.clone()).collect::<Vec<_>>();let mut rows=Vec::new();for id in children{if design&&self.rows.iter().any(|c|c.id==id&&c.state=="unknown"&&c.evidence=="interrupted"){let c=self.rows.iter_mut().find(|c|c.id==id)?;c.state="failed".into();c.evidence="work_failed".into();c.updated=t;rows.push(c.clone());}else{rows.push(self.change(t,&id,"failed","work_failed")?)}}rows.push(self.change(t,root,"failed","work_failed")?);Some((rows,stopped))
 }
 fn start_auto_search(&mut self,t:u64,reference:&str)->Option<(ResearchRetry,Row,Vec<Row>,Option<String>)>{
  let i=self.rows.iter().position(|r|r.reference==reference&&r.parent.is_none())?;
  if self.rows[i].revision_of.is_some()||!self.auto_eligible(&self.rows[i],t)||self.rows[i].auto_due.is_none_or(|due|due>t)||self.rows[i].research.as_ref().is_some_and(|r|r.memo&&r.memo_create)&&self.prepared_valid(t,&self.rows[i]).is_some()&&self.stopped_memo(&self.rows[i]).is_none(){return None}
  let (retry,_,history,stopped)=self.start_research_retry_mode(t,reference,false)?;
  self.rows[i].auto_attempts=self.rows[i].auto_attempts.saturating_add(1);Some((retry,self.rows[i].clone(),history,stopped))
 }
 fn claim_auto_product(&mut self,t:u64,reference:&str)->Option<Row>{
  let i=self.rows.iter().position(|r|r.reference==reference&&r.parent.is_none())?;let r=&self.rows[i];
  if !self.auto_eligible(r,t)||r.auto_due.is_none_or(|due|due>t)||r.operation.is_some()||!r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)||self.prepared_valid(t,r).is_none(){return None}
  let row=&mut self.rows[i];row.auto_attempts=row.auto_attempts.saturating_add(1);row.auto_due=None;row.auto_product_claimed=true;row.updated=t;Some(row.clone())
 }
 fn retry_checked(&self,reference:&str)->Result<ResearchRetry,&'static str>{
  let root=self.rows.iter().find(|r|r.parent.is_none()&&r.reference==reference).ok_or("retry_root_missing")?;
  if root.cached_memo_repair_at.is_some(){return Err("retry_cached_only")}  if root.kind!="research"{return Err("retry_not_research")}if root.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return Err("retry_entity_choice_required")}if root.revision_of.is_some(){return Err("retry_revision_required")}if root.state!="awaiting_daan"&&!(root.state=="failed"&&root.origin=="native"&&root.operation.is_none()&&root.operation_record.is_none()&&root.research.is_some()){return Err("retry_not_waiting")}let stopped=self.stopped_memo(root).is_some();if root.operation.is_some()&&!stopped{return Err("retry_operation_bound")}
  let children:Vec<_>=self.effective_children(&root.id).into_iter().filter(|c|!stopped||c.role=="onderzoek"&&c.kind=="research").collect();
  if children.is_empty(){if root.research.is_none(){return Err("retry_unstarted_intent_missing")}}else{
   if children.len()!=1{return Err("retry_workpackage_count")}let child=children[0];if child.role!="onderzoek"||child.kind!="research"{return Err("retry_not_scout")}
   // A read-only fresh search is safe even if the earlier partial answer was
   // not durably captured. This never approves or saves that missing answer.
   if !(child.state=="failed"||(child.state=="awaiting_daan"&&child.evidence=="partial_result")||root.auto_started.is_some()&&root.operation.is_none()&&child.state=="unknown"&&child.evidence=="interrupted"&&child.result.is_none()||(stopped||root.auto_started.is_some()&&root.operation.is_none()&&(root.auto_product_claimed||self.rows.iter().any(|old|old.parent.as_deref()==Some(root.id.as_str())&&old.limitation.as_deref()==Some("superseded_before_write"))))&&child.state=="confirmed"&&child.result.is_some()){return Err("retry_child_not_waiting")}
  }
  let (mode,query,question,memo,memo_create)=if let Some(intent)=&root.research{(intent.mode.clone(),intent.query.clone(),intent.question.clone(),Some(intent.memo),intent.memo_create)}else{("web".into(),root.instruction.clone(),root.instruction.clone(),None,false)};
  if !crate::public_info::public_parameters(&mode,&query,&question){return Err("retry_public_intent_invalid")}Ok(ResearchRetry{root_id:root.id.clone(),mode,query,question,memo,memo_create})
 }
 fn retry(&self,reference:&str)->Option<ResearchRetry>{self.retry_checked(reference).ok()}

 fn finish_research_report(&mut self,t:u64,root:&str,has_evidence:bool,memo_unavailable:bool)->Option<Vec<Row>>{
  let row=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.revision_of.is_none()&&r.operation.is_none()&&matches!(r.state.as_str(),"running"|"awaiting_daan")&&r.entity_ambiguity.as_ref().is_none_or(|a|a.selected.is_some()))?;
  let children=self.effective_children(&row.id);
  if has_evidence{
   let [child]=children.as_slice() else{return None};
   if child.role!="onderzoek"||child.kind!="research"||child.result.is_none(){return None}
   let child_id=child.id.clone();
   let needs_close=child.state=="awaiting_daan"&&child.result.as_ref().is_some_and(|r|r.partial);
   if !needs_close&&child.state!="confirmed"{return None}
   if row.state=="awaiting_daan"&&!memo_unavailable{self.change(t,root,"running","work_started")?;}
   let mut changed=Vec::new();
   if needs_close{changed.push(self.change(t,&child_id,"confirmed","bounded_result")?);}
   // A spoken fallback can deliver evidence but cannot satisfy an
   // authorized memo write that could not be completed.
   if memo_unavailable{changed.push(self.change(t,root,"failed","work_failed")?);}
   return Some(changed);
  }
  if children.iter().any(|c|!terminal(&c.state)&&(c.role!="onderzoek"||c.kind!="research")){return None}
  let unfinished:Vec<_>=children.iter().filter(|c|!terminal(&c.state)).map(|c|c.id.clone()).collect();
  let mut changed=Vec::new();
  for id in unfinished{
   // An interrupted search is read-only. Its timeout cannot hide a write.
   let child=self.rows.iter_mut().find(|r|r.id==id&&r.operation.is_none())?;
   child.state="failed".into();child.evidence="work_failed".into();child.updated=t;
   changed.push(child.clone());
  }
  changed.push(self.change(t,root,"failed","work_failed")?);
  Some(changed)
 }
 fn scout_child(&self,root:&str,child:&str)->Option<usize>{
  let parent=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.kind=="research"&&matches!(r.state.as_str(),"running"|"awaiting_daan"))?;
  if !self.effective_children(&parent.id).iter().any(|r|r.id==child){return None}self.rows.iter().position(|r|r.id==child&&r.role=="onderzoek"&&r.kind=="research"&&matches!(r.state.as_str(),"running"|"confirmed"|"awaiting_daan"))
 }
 fn comparison_round(&mut self,root:&str,child:&str,phase:&str)->Option<()>{
  if !matches!(phase,"progress"|"review_ready"|"local_review"|"no_progress"){return None}let parent=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.revision_of.is_none()&&r.operation.is_none()&&r.state=="running")?;let intent=parent.research.as_ref()?;if !crate::public_info::sustained_research_scope(&intent.mode,&intent.query,&intent.question){return None}let i=self.scout_child(root,child)?;let c=&mut self.rows[i];if c.state!="running"||c.comparison_round.is_some(){return None}c.comparison_round=Some(phase.into());let parent=self.rows.iter_mut().find(|r|r.id==root)?;parent.auto_no_progress=if matches!(phase,"no_progress"|"local_review"){parent.auto_no_progress.saturating_add(1)}else{0};Some(())
 }
 fn progress(&mut self,t:u64,root:&str,child:&str,phase:&str,batches:u32,candidates:u32,inspected:u32)->Option<()>{
  if !matches!(phase,"searching"|"reading"|"evaluating"|"completed"|"partial")||batches>24||candidates>240||inspected>candidates{return None}let i=self.scout_child(root,child)?;
  let r=&mut self.rows[i];if r.result.is_some(){return None}if r.progress.as_ref().is_some_and(|p|batches<p.batches||candidates<p.candidates||inspected<p.inspected||matches!(p.phase.as_str(),"completed"|"partial")){return None}
  r.progress=Some(ResearchProgress{phase:phase.into(),batches,candidates,inspected,updated:t});r.updated=t;Some(())
 }
 fn result(&mut self,t:u64,root:&str,child:&str,answer:&str,partial:bool)->Option<()>{
  let answer=answer.trim();if answer.is_empty()||answer.chars().count()>1800||answer.chars().any(|c|c.is_control()&&!matches!(c,'\n'|'\r'|'\t')){return None}
  let l=answer.to_lowercase();if ["bearer ","api_key","api key","password=","wachtwoord:","authorization:","eyjhb","sk-","ph_"].iter().any(|p|l.contains(p)){return None}
  let i=self.scout_child(root,child)?;let r=&mut self.rows[i];if let Some(old)=&r.result{return (old.answer==answer&&old.partial==partial).then_some(())}
  r.result=Some(StoredResearchResult{answer:answer.into(),partial,updated:t});r.updated=t;Some(())
 }
 fn cancel_safe(&self,r:&Row)->bool{r.parent.is_none()&&r.kind=="research"&&r.operation.is_none()&&r.state=="awaiting_daan"&&self.effective_children(&r.id).iter().all(|c|terminal(&c.state)||transition_allowed(&c.state,"cancelled","user_cancelled",false))}
 fn cancel_refs(&mut self,t:u64,refs:&[String])->Option<Vec<Row>>{
  if refs.is_empty()||refs.len()>2||refs.iter().enumerate().any(|(i,r)|refs[..i].contains(r)){return None}
  let roots=refs.iter().map(|reference|self.rows.iter().find(|r|r.reference==*reference&&self.cancel_safe(r)).map(|r|r.id.clone())).collect::<Option<Vec<_>>>()?;
  // Preflight every exact root and active work package before mutating any.
  if roots.iter().any(|id|self.effective_children(id).iter().any(|r|!terminal(&r.state)&&!transition_allowed(&r.state,"cancelled","user_cancelled",false))){return None}
  let mut changed=Vec::new();for root in roots{let ids=self.effective_children(&root).into_iter().filter(|r|!terminal(&r.state)).map(|r|r.id.clone()).collect::<Vec<_>>();for id in ids{changed.push(self.change(t,&id,"cancelled","user_cancelled")?)}changed.push(self.change(t,&root,"cancelled","user_cancelled")?)}Some(changed)
 }
 // The caller has consumed a specific owner-bound product-choice offer.
 // Revalidate the exact legacy pending root and original public query here;
 // this records authorization for a future new memo, never a document write.
 fn set_output_intent(&mut self,t:u64,reference:&str,root_id:&str,memo:bool)->Option<Row>{
  let retry=if let Some(retry)=self.retry(reference){retry}else{let row=self.rows.iter().find(|r|r.id==root_id&&r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&r.state=="awaiting_daan")?;self.prepared_valid(t,row)?;let (mode,query,question,memo,memo_create)=if let Some(i)=&row.research{(i.mode.clone(),i.query.clone(),i.question.clone(),Some(i.memo),i.memo_create)}else{("web".into(),row.instruction.clone(),row.instruction.clone(),None,false)};if !crate::public_info::public_parameters(&mode,&query,&question){return None}ResearchRetry{root_id:root_id.into(),mode,query,question,memo,memo_create}};if retry.root_id!=root_id{return None}
  let row=self.rows.iter_mut().find(|r|r.id==root_id&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&r.state=="awaiting_daan")?;
  // Only legacy/missing output proof. Existing verified fresh-create intent
  // is never silently replaced or downgraded by a second offer.
  if row.research.as_ref().is_some_and(|r|r.memo_create){return memo.then(||row.clone())}
  row.research=Some(ResearchIntent{mode:retry.mode,query:retry.query,question:retry.question,memo,memo_create:memo});row.updated=t;Some(row.clone())
 }
 fn offer_output(&mut self,t:u64,root:&str,reference:&str)->Option<DecisionRecord>{
  if self.rows.iter().any(|r|r.id==root&&r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())){return None}
  let i=self.rows.iter().position(|r|r.id==root&&r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.state=="awaiting_daan"&&r.operation.is_none())?;
  if let Some(record)=self.rows[i].decision.as_ref(){if matches!(record.phase.as_str(),"approved"|"claimed"|"resolved")||matches!(record.phase.as_str(),"offered"|"delivered")&&t.saturating_sub(record.created)<=PREPARED_TTL{return Some(record.clone())}}
  let d=new_output_decision(t)?;self.rows[i].decision=Some(d.clone());Some(d)
 }
 fn output_heard(&mut self,t:u64,root:&str,decision:&str)->Option<()>{
  let row=self.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&r.state=="awaiting_daan"&&r.operation.is_none())?;let d=row.decision.as_mut().filter(|d|d.id==decision)?;
  if t.saturating_sub(d.created)>PREPARED_TTL{return None}if d.phase=="delivered"{return Some(())}if d.phase!="offered"{return None}
  d.phase="delivered".into();d.delivered_at=Some(t);d.updated=t;Some(())
 }
 fn approve_output(&mut self,t:u64,reference:&str,root:&str,decision:Option<&str>,memo:bool,evidence:&str)->Option<Row>{
  if self.rows.iter().any(|r|r.id==root&&r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none())){return None}
  if !matches!(evidence,"voice_direct"|"voice_confirmation"|"native_ui"|"explicit_owner_choice"|"initial_native"){return None}
  let action=if memo{"memo"}else{"spoken"};let i=self.rows.iter().position(|r|r.id==root&&r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research")?;
  if let Some(d)=&self.rows[i].decision{
   if decision.is_some_and(|id|id!=d.id){return None}
   if let Some(prior)=d.approved_action.as_deref(){return (prior==action&&matches!(d.phase.as_str(),"approved"|"claimed"|"resolved")).then(||self.rows[i].clone())}
   if evidence=="voice_confirmation"&&(decision!=Some(d.id.as_str())||d.phase!="delivered"||d.delivered_at.is_none_or(|at|t.saturating_sub(at)>PREPARED_TTL)){return None}
  }else if evidence=="voice_confirmation"||decision.is_some(){return None}
  self.set_output_intent(t,reference,root,memo)?;
  let row=&mut self.rows[i];if row.decision.is_none(){row.decision=Some(new_output_decision(t)?)}let d=row.decision.as_mut()?;
  d.phase="approved".into();d.approved_action=Some(action.into());d.approval_evidence=Some(evidence.into());d.approved_at=Some(t);d.updated=t;row.updated=t;Some(row.clone())
 }
 fn authorize_output_later(&mut self,t:u64,reference:&str,root:&str,memo:bool)->Option<Row>{self.approve_output(t,reference,root,None,memo,"explicit_owner_choice")}

 fn bind_partial_fresh(&mut self,t:u64,root:&str,operation:&str)->Option<Row>{
  if !opaque(operation)||self.retired_operation(operation)||self.rows.iter().any(|r|r.operation.as_deref()==Some(operation)){return None}
  let idx=self.rows.iter().position(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&matches!(r.state.as_str(),"running"|"awaiting_daan")&&r.research.as_ref().is_some_and(|intent|intent.memo&&intent.memo_create))?;
  let effective=self.effective_children(root);if effective.len()!=1{return None}
  let r=effective[0];if r.role!="onderzoek"||r.kind!="research"||r.state!="awaiting_daan"||!r.result.as_ref().is_some_and(|res|res.partial){return None}
  let child=r.id.clone();let result=self.change(t,&child,"confirmed","user_accepted")?;
  self.rows[idx].operation=Some(operation.into());self.rows[idx].operation_record=Some(new_operation(operation,t));if let Some(d)=self.rows[idx].decision.as_mut(){d.phase="claimed".into();d.updated=t;}self.rows[idx].updated=t;Some(result)
 }
 fn prepared_valid<'a>(&self,t:u64,root:&'a Row)->Option<&'a PreparedMemo>{
  let prepared=root.prepared.as_ref()?;if prepared.stored>t||t-prepared.stored>PREPARED_TTL{return None}
  let effective=self.effective_children(&root.id);if effective.len()!=1{return None}let child=effective[0];
  if child.id!=prepared.child||child.role!="onderzoek"||child.kind!="research"||!child.result.as_ref().is_some_and(|r|r.partial==prepared.partial){return None}
  if prepared.partial{if child.state!="awaiting_daan"||child.evidence!="partial_result"||authoring_job_value(&prepared.job){return None}}else if !scout_product_evidence(child,&prepared.job){return None}
  Some(prepared)
 }
 /// Read-only current concept: never claim work, consume the prepared job,
 /// approve it, or expose a historical operation outside its existing guard.
 fn memo_preview(&self,t:u64,r:&Row)->Option<Value>{
  let (job,status,partial,expires)=if self.terminal_memo_prewrite_eligible(t,r){let o=r.operation_record.as_ref()?;let expires=o.job_at?.saturating_add(PREPARED_TTL).min(r.decision.as_ref()?.approved_at?.saturating_add(PREPARED_TTL));let partial=self.effective_children(&r.id).iter().find(|c|c.role=="onderzoek").and_then(|c|c.result.as_ref()).is_some_and(|res|res.partial);(o.job.as_ref()?,"bound_prewrite_draft",partial,expires)}else{
   if r.parent.is_some()||r.origin!="native"||r.kind!="research"||r.state!="awaiting_daan"||r.operation.is_some()||r.operation_record.is_some()||r.revision_of.is_some()||r.auto_due.is_some()||r.auto_product_claimed||r.decision.as_ref().is_some_and(|d|d.phase=="claimed"){return None}
   let p=self.prepared_valid(t,r)?;(&p.job,"prepared_draft",p.partial,p.stored.saturating_add(PREPARED_TTL))
  };
  if t>=expires||authoring_job_value(job){return None}let crate::notes_voice::Job::Create{title,subtitle,blocks,..}=serde_json::from_value::<crate::notes_voice::Job>(job.clone()).ok()? else{return None};if title.trim().is_empty()||title.chars().count()>120||subtitle.chars().count()>160||blocks.is_empty()||blocks.len()>60{return None}
  let blocks=blocks.iter().filter_map(|b|{let kind=b["kind"].as_str()?;let text=b["text"].as_str()?;if !matches!(kind,"heading"|"subheading"|"paragraph"|"source"|"divider"){return None}Some(json!({"kind":kind,"text":text}))}).collect::<Vec<_>>();if blocks.is_empty()||blocks.iter().any(|b|b["text"].as_str().is_none_or(|s|s.chars().count()>6000)){return None}Some(json!({"available":true,"reference":r.reference,"title":title,"subtitle":subtitle,"blocks":blocks,"status":status,"partial":partial,"updated":r.updated,"expires_at":expires}))
 }
 fn store_prepared(&mut self,t:u64,root:&str,child:&str,job:&crate::notes_voice::Job)->Option<()>{
  let crate::notes_voice::Job::Create{title,subtitle,blocks,research_at,..}=job else{return None};if title.trim().is_empty()||title.chars().count()>120||subtitle.chars().count()>160||blocks.is_empty()||blocks.len()>60||research_at.is_none(){return None}
  let json=serde_json::to_value(job).ok()?;if serde_json::to_vec(&json).ok()?.len()>PREPARED_MAX{return None}
  let i=self.rows.iter().position(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.revision_of.is_none()&&r.operation.is_none()&&matches!(r.state.as_str(),"running"|"awaiting_daan"))?;
  let effective=self.effective_children(root);if effective.len()!=1{return None}let c=effective[0];if c.id!=child||c.role!="onderzoek"||c.kind!="research"{return None}let res=c.result.as_ref()?;let partial=res.partial;
  if partial{if c.state!="awaiting_daan"||authoring_job_value(&json){return None}}else if !scout_product_evidence(c,&json){return None}
  if self.rows[i].retired_concept.as_ref().and_then(|old|old.digest.as_deref()).is_some_and(|old|concept_content_digest(&json).as_deref()==Some(old)){return None}
  if let Some(old)=self.rows[i].prepared.as_ref(){if old.child==child&&old.job!=json{return None}}
  self.rows[i].prepared=Some(PreparedMemo{child:child.into(),job:json,stored:t,partial});Some(())
 }
 fn take_prepared(&mut self,t:u64,reference:&str,root:&str,op:&str)->Option<(crate::notes_voice::Job,bool,Row,Option<Row>)>{
  if !opaque(op)||self.retired_operation(op)||self.rows.iter().any(|r|r.operation.as_deref()==Some(op)){return None}
  let i=self.rows.iter().position(|r|r.id==root&&r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.revision_of.is_none()&&r.operation.is_none()&&r.state=="awaiting_daan"&&r.research.as_ref().is_some_and(|q|q.memo&&q.memo_create))?;
  let prepared=self.prepared_valid(t,&self.rows[i])?.clone();let job:crate::notes_voice::Job=serde_json::from_value(prepared.job).ok()?;if !matches!(&job,crate::notes_voice::Job::Create{..}){return None}
  let child=if prepared.partial{Some(self.change(t,&prepared.child,"confirmed","user_accepted")?)}else{None};
  let row=self.change(t,root,"running","work_started")?;self.rows[i].operation=Some(op.into());let mut operation=new_operation(op,t);operation.job=Some(serde_json::to_value(&job).ok()?);operation.job_at=Some(t);self.rows[i].operation_record=Some(operation);if let Some(d)=self.rows[i].decision.as_mut(){d.phase="claimed".into();d.updated=t;}self.rows[i].updated=t;
  Some((job,prepared.partial,row,child))
 }
 // The caller has already composed a typed job from a validated public capture.
 // Persist the original body in the same encrypted transaction that claims the
 // approved product and reserves its operation, before any volatile UI token.
 fn bind_fresh_memo_job(&mut self,t:u64,root:&str,op:&str,job:&crate::notes_voice::Job,partial:bool)->Option<(Row,Option<Row>)>{
  if !opaque(op)||self.retired_operation(op)||self.rows.iter().any(|r|r.operation.as_deref()==Some(op)){return None}
  let (title,subtitle,blocks,research_at)=match job{crate::notes_voice::Job::Create{title,subtitle,blocks,research_at,..}|crate::notes_voice::Job::Replace{title,subtitle,blocks,research_at,..}=>(title,subtitle,blocks,research_at),_=>return None};if title.trim().is_empty()||title.chars().count()>120||subtitle.chars().count()>160||blocks.is_empty()||blocks.len()>60||research_at.is_none(){return None}
  let data=serde_json::to_value(job).ok()?;if serde_json::to_vec(&data).ok()?.len()>160_000{return None}
  let i=self.rows.iter().position(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&matches!(r.state.as_str(),"running"|"awaiting_daan")&&r.research.as_ref().is_some_and(|q|q.memo&&q.memo_create)&&r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.phase=="approved"))?;
  match (&self.rows[i].revision_of,job){
   (None,crate::notes_voice::Job::Create{..})=>{},
   (Some(target),crate::notes_voice::Job::Replace{assignment_ref:Some(reference),known:Some((id,rev)),..}) if !target.editorial&&reference==&target.reference&&id==&target.provider_id&&rev==&target.revision=>{let old=self.verified_memo_row(reference)?;let o=old.operation_record.as_ref()?;if old.id!=target.root||o.provider_id.as_ref()!=Some(id)||o.revision.as_ref()!=Some(rev){return None}},
   _=>return None
  }
  let effective=self.effective_children(root);
  // A full verified cached specialist response need not dispatch Scout.
  // A partial response always requires the exact current stored Scout result.
  let child_id=match effective.as_slice(){[] if !partial=>None,[c] if c.role=="onderzoek"&&c.kind=="research"&&c.result.as_ref().is_some_and(|r|r.partial==partial)&&if partial{c.state=="awaiting_daan"&&c.evidence=="partial_result"}else{scout_product_evidence(c,&data)}=>Some(c.id.clone()),_=>return None};
  let child=if partial{Some(self.change(t,child_id.as_deref()?,"confirmed","user_accepted")?)}else{None};
  if self.rows[i].state=="awaiting_daan"{self.change(t,root,"running","work_started")?;}
  let mut operation=new_operation(op,t);operation.job=Some(data);operation.job_at=Some(t);let row=&mut self.rows[i];row.operation=Some(op.into());row.operation_record=Some(operation);let d=row.decision.as_mut()?;d.phase="claimed".into();d.updated=t;row.updated=t;Some((row.clone(),child))
 }
 fn stage_authoring_operation(&mut self,t:u64,op:&str,job:&crate::notes_voice::Job)->Option<String>{
  if !opaque(op)||self.retired_operation(op)||!matches!(job,crate::notes_voice::Job::Create{authoring:true,..}){return None}let row=self.rows.iter().find(|r|r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.state=="running"&&r.operation.as_deref()==Some(op))?;let root=row.id.clone();let record=row.operation_record.as_ref()?;if record.id!=op||!matches!(record.phase.as_str(),"prepared"|"prewrite_failed")||record.outbound.is_some()||record.outbound_at.is_some()||record.provider_id.is_some()||record.revision.is_some()||record.verified_at.is_some()||record.postit_at.is_some()||record.feedback_at.is_some()||record.current_base.is_some()||record.job.as_ref()!=Some(&serde_json::to_value(job).ok()?){return None}if !row.decision.as_ref().is_some_and(|d|d.phase=="claimed"&&d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())||!prewrite_product_budget(row,t){return None}let evidence=self.effective_children(&root);let [child]=evidence.as_slice()else{return None};if !record.job.as_ref().is_some_and(|v|scout_product_evidence(child,v))||!child.result.as_ref().is_some_and(|v|!v.partial){return None}self.stage_operation(t,&root,op,job)?;Some(root)
 }
 fn stage_operation(&mut self,t:u64,root:&str,op:&str,job:&crate::notes_voice::Job)->Option<()>{
  if !opaque(op)||!matches!(job,crate::notes_voice::Job::Create{..}|crate::notes_voice::Job::Replace{..}|crate::notes_voice::Job::Edit{..}|crate::notes_voice::Job::Editorial{..}){return None}
  let data=serde_json::to_value(job).ok()?;if serde_json::to_vec(&data).ok()?.len()>160_000{return None}
  let row=self.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&r.operation.as_deref()==Some(op)&&!terminal(&r.state))?;
  let record=row.operation_record.as_mut().filter(|r|r.id==op&&matches!(r.phase.as_str(),"prepared"|"prewrite_failed"))?;
  if let Some(old)=&record.job{if old!=&data{return None}}else{record.job=Some(data);record.job_at=Some(t)}
  record.updated=t;Some(())
 }
 fn stage_outbound(&mut self,t:u64,root:&str,op:&str,body:&Value)->Option<()>{
  let obj=body.as_object()?;if serde_json::to_vec(body).ok()?.len()>160_000||!obj.get("blocks").is_some_and(Value::is_array)||obj.keys().any(|k|!matches!(k.as_str(),"title"|"subtitle"|"blocks"|"researchAt"|"requestId"|"designSpec"|"action"|"id"|"revisionId"|"expectedTitle"|"expectedDate"|"recipeColumns")){return None}
  // Only actual create carries this operation ID; replace/edit can be
  // retained for local metadata, never returned as a create receipt query.
  if obj.get("requestId").is_some_and(|r|r.as_str()!=Some(op)){return None}
  let row=self.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&r.operation.as_deref()==Some(op)&&!terminal(&r.state))?;
  if row.operation_record.as_ref().is_some_and(|o|o.job.as_ref().is_some_and(authoring_job_value))&&authoring_approval_deadline(row,t).is_none(){return None}
  let record=row.operation_record.as_mut().filter(|r|r.id==op&&matches!(r.phase.as_str(),"prepared"|"prewrite_failed")&&r.job.is_some())?;
  if let Some(target)=row.revision_of.as_ref().filter(|target|target.design_only){if !matches!(obj.get("action").and_then(Value::as_str),Some("redesign"))||obj.get("id").and_then(Value::as_str)!=Some(target.provider_id.as_str())||obj.get("revisionId").and_then(Value::as_str)!=Some(record.current_base.as_ref().map(|b|b.revision.as_str()).unwrap_or(target.revision.as_str()))||obj.get("requestId").is_some()||!obj.get("designSpec").is_some_and(|s|s["version"]==2&&crate::memo_design::valid_spec(s)){return None}}
  if let Some(columns)=obj.get("recipeColumns"){if columns!=&json!(true)||!row.revision_of.as_ref().is_some_and(|v|v.design_only&&v.editorial)||obj.get("action")!=Some(&json!("redesign"))||!crate::notes_voice::recipe_columns_requested(&row.instruction)||obj.get("designSpec").is_none_or(|d|d["version"]!=2||d["layout"]!="stack"||d["detailTreatment"]!="readableSteps")||obj.get("blocks").and_then(Value::as_array).and_then(|b|crate::notes_voice::recipe_column_bounds(b)).is_none(){return None}}
  if let Some(date)=obj.get("expectedDate"){if !row.revision_of.as_ref().is_some_and(|target|target.editorial)||!date.as_str().is_some_and(|d|d.len()<=120&&!d.chars().any(|c|c.is_control())){return None}}
  if record.phase=="prepared"&&record.outbound.as_ref().is_some_and(|old|old!=body){return None}
  record.outbound=Some(body.clone());record.outbound_at=Some(t);record.updated=t;Some(())
 }
 fn operation_outbound(&self,t:u64,operation:&str)->Option<Value>{
  let row=self.rows.iter().find(|r|r.parent.is_none()&&r.operation.as_deref()==Some(operation))?;let op=row.operation_record.as_ref().filter(|r|r.id==operation&&matches!(r.phase.as_str(),"dispatched"|"unknown"))?;
  let at=op.outbound_at?;if at>t||t-at>PREPARED_TTL{return None}let body=op.outbound.as_ref()?;if body["requestId"].as_str()!=Some(operation)||body.get("action").is_some(){return None}Some(body.clone())
 }
 fn resume_optional_prewrite(&mut self,t:u64,root:&str,child:&str,op:&str)->Option<Row>{
  let parent=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.operation.as_deref()==Some(op)&&r.operation_record.as_ref().is_some_and(|r|matches!(r.phase.as_str(),"prepared"|"prewrite_failed")&&r.job.is_some()))?;
  if !self.effective_children(&parent.id).iter().any(|c|c.id==child){return None}
  let r=self.rows.iter_mut().find(|r|r.id==child&&r.parent.as_deref()==Some(root)&&matches!(r.role.as_str(),"schrijven"|"ontwerp"|"kwaliteit")&&r.state=="unknown"&&r.evidence=="interrupted")?;
  r.state="running".into();r.evidence="prewrite_retry".into();r.updated=t;r.boot=boot()?.into();Some(r.clone())
 }
 fn operation_change(&mut self,t:u64,root:&str,op:&str,phase:&str,receipt:Option<(&str,&str)>)->Option<Row>{
  let row=self.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&r.operation.as_deref()==Some(op))?;
  if phase=="dispatched"&&row.operation_record.as_ref().is_some_and(|o|o.job.as_ref().is_some_and(authoring_job_value))&&authoring_approval_deadline(row,t).is_none(){return None}
  if phase=="verified"{if let Some(target)=&row.revision_of{let (id,revision)=receipt?;if id!=target.provider_id||revision==target.revision{return None}}}
  let record=row.operation_record.as_mut().filter(|r|r.id==op)?;
  if phase=="verified"&&record.current_base.as_ref().is_some_and(|b|receipt.is_some_and(|(_,rev)|rev==b.revision)){return None}
  match phase{
   "dispatched" if matches!(record.phase.as_str(),"prepared"|"prewrite_failed")&&record.job.is_some()&&record.outbound.is_some()=>{},
   "prewrite_failed" if matches!(record.phase.as_str(),"prepared"|"dispatched")=>{},
   "unknown" if record.phase=="dispatched"=>{},
   "verified" if matches!(record.phase.as_str(),"dispatched"|"unknown")=>{let (id,revision)=receipt?;if id.is_empty()||revision.is_empty()||id.len()>300||revision.len()>300||id.chars().any(|c|c.is_control())||revision.chars().any(|c|c.is_control()){return None}record.provider_id=Some(id.into());record.revision=Some(revision.into());record.verified_at=Some(t);record.job=None;record.job_at=None;record.outbound=None;record.outbound_at=None;record.authoring_checkpoint=None;record.authoring_revisions.clear();record.authoring_reviews.clear();record.authoring_unit_reviews.clear();row.prepared=None;},
   _=>return None
  }
  record.phase=phase.into();record.updated=t;row.updated=t;Some(row.clone())
 }
 fn recover_operation(&self,t:u64,root:&str,op:&str)->Option<crate::notes_voice::Job>{
  let row=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.operation.as_deref()==Some(op)&&!terminal(&r.state))?;
  let record=row.operation_record.as_ref().filter(|r|r.id==op&&matches!(r.phase.as_str(),"prepared"|"prewrite_failed"))?;
  let at=record.job_at?;if at>t||t-at>PREPARED_TTL{return None}
  let job=serde_json::from_value::<crate::notes_voice::Job>(record.job.clone()?).ok()?;matches!(&job,crate::notes_voice::Job::Create{..}|crate::notes_voice::Job::Replace{..}|crate::notes_voice::Job::Edit{..}|crate::notes_voice::Job::Editorial{..}).then_some(job)
 }
 fn memo_receipt_proven(&self,r:&Row)->bool{
  r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")&&d.approved_at.is_some())&&r.operation_record.as_ref().is_some_and(|o|r.operation.as_deref()==Some(o.id.as_str())&&o.phase=="verified"&&o.provider_id.as_ref().is_some_and(|v|!v.is_empty())&&o.revision.as_ref().is_some_and(|v|!v.is_empty())&&o.postit_at.is_some()&&o.verified_at.is_some())
 }
 fn complete_delivered_product(&mut self,t:u64,root:&str)->Option<Row>{
  let r=self.rows.iter().find(|r|r.id==root&&r.parent.is_none())?;let op=r.operation_record.as_ref().filter(|o|o.phase=="verified"&&o.postit_at.is_some())?;
  // The actual memo and durable linked post-it are a complete delivered
  // product independent of an optional audible confirmation. Never claim
  // audio was heard; retain its separate evidence. All child/gate checks
  // still run in change(), including real QA and receipt verification.
  if self.memo_receipt_proven(r){return self.change(t,root,"confirmed","product_delivered")}
  if op.feedback_at.is_none(){return None}let state=r.state.clone();
  if matches!(state.as_str(),"running"|"awaiting_daan"){self.change(t,root,"confirmed","feedback_delivered")}else if matches!(state.as_str(),"dispatched"|"unknown"){self.change(t,root,"confirmed","provider_verified")}else{None}
 }
 fn delivered_product_recovery_candidates(&mut self,t:u64)->Vec<String>{
  self.recover(t);
  let candidates=self.rows.iter().filter(|r|!terminal(&r.state)&&self.memo_receipt_proven(r)).map(|r|r.id.clone()).collect::<Vec<_>>();
  candidates.into_iter().filter(|root|self.complete_delivered_product(t,root).is_some()).collect()
 }
 fn postit_delivered(&mut self,t:u64,operation:&str,provider_id:&str)->Option<Option<Row>>{
  let i=self.rows.iter().position(|r|r.parent.is_none()&&r.operation.as_deref()==Some(operation))?;
  let op=self.rows[i].operation_record.as_mut().filter(|r|r.phase=="verified"&&r.provider_id.as_deref()==Some(provider_id))?;
  if op.postit_at.is_none(){op.postit_at=Some(t);}op.updated=t;let id=self.rows[i].id.clone();Some(self.complete_delivered_product(t,&id))
 }
 fn feedback_delivered(&mut self,t:u64,root:&str)->Option<Option<Row>>{
  let r=self.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none())?;let op=r.operation_record.as_mut().filter(|o|o.phase=="verified")?;if op.feedback_at.is_none(){op.feedback_at=Some(t);}op.updated=t;Some(self.complete_delivered_product(t,root))
 }
 fn optional_fallback(&mut self,t:u64,root:&str,child:&str,code:&str)->Option<Row>{
  let parent=self.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo"))&&r.operation_record.as_ref().is_some_and(|o|matches!(o.phase.as_str(),"prepared"|"prewrite_failed"|"dispatched"|"verified")))?;
  if !self.effective_children(&parent.id).iter().any(|r|r.role=="onderzoek"&&r.state=="confirmed"&&r.result.is_some()){return None}
  let c=self.rows.iter_mut().find(|r|r.id==child&&r.parent.as_deref()==Some(root)&&matches!(r.state.as_str(),"accepted"|"running"|"awaiting_daan"|"failed"))?;
  if !matches!((c.role.as_str(),code),("schrijven","writer_unavailable")|("ontwerp","designer_unavailable"|"style_unconfirmed")|("kwaliteit","quality_unavailable"|"style_unconfirmed")){return None}
  c.state="failed".into();c.evidence="authorized_fallback".into();c.limitation=Some(code.into());c.updated=t;Some(c.clone())
 }
 fn redesign_manager_fallback(&mut self,t:u64,root:&str,child:&str,code:&str,objections:&[&str])->Option<Row>{
  let allowed=match code{"quality_scope_disagreement"=>["titel_afwijkend","bron_onvoldoende"],"quality_unavailable"=>["model_niet_beschikbaar","controle_te_omvangrijk"],_=>return None};
  if objections.is_empty()||objections.len()>2||objections.iter().any(|c|!allowed.contains(c))||objections.len()!=objections.iter().collect::<std::collections::BTreeSet<_>>().len(){return None}
  let r=self.rows.iter().find(|r|r.id==root&&r.state=="running")?;self.redesign_prewrite(r)?;let children=self.effective_children(root);if !children.iter().any(|c|c.role=="ontwerp"&&c.kind=="design"&&c.state=="confirmed"&&c.evidence=="result_ready")||!children.iter().any(|c|c.id==child&&c.role=="kwaliteit"&&c.kind=="quality"&&matches!(c.state.as_str(),"running"|"awaiting_daan")){return None}
  let c=self.rows.iter_mut().find(|r|r.id==child)?;c.state="failed".into();c.evidence="authorized_fallback".into();c.limitation=Some(code.into());c.quality_objections=objections.iter().map(|s|s.to_string()).collect();c.updated=t;Some(c.clone())
 }
 fn required_gates(&self,root:&str)->Vec<&'static str>{
  let children:Vec<_>=self.effective_children(root).into_iter().filter(|r|r.role!="sam").collect();let members:std::collections::BTreeSet<_>=children.iter().map(|r|r.role.as_str()).collect();
  if children.len()>=3{vec!["plan","midpoint","final"]}else if members.len()>=2{vec!["final"]}else{vec![]}
 }
 fn gate(&mut self,t:u64,root:&str,stage:&str,evidence:&str)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==root&&r.parent.is_none()&&!terminal(&r.state))?;
  let children=self.effective_children(root);let required=self.required_gates(root);if !required.contains(&stage){return None}let current_refs=children.iter().map(|r|r.reference.as_str()).collect::<Vec<_>>();if self.rows[i].gates.iter().any(|g|g.stage==stage&&g.evidence==evidence&&g.packages.iter().map(String::as_str).collect::<Vec<_>>()==current_refs){return Some(self.rows[i].clone())}
  let valid=match stage{"plan"=>evidence=="scope_agreed"&&children.iter().all(|r|matches!(r.state.as_str(),"accepted"|"awaiting_confirmation"|"awaiting_daan")||(r.kind=="research"&&r.role=="onderzoek"&&r.state=="confirmed")||(r.kind=="save"&&r.role=="sam"&&r.state=="running")),"midpoint"=>evidence=="handoff_verified"&&self.rows[i].gates.iter().any(|g|g.stage=="plan")&&children.iter().any(|r|r.state=="confirmed")&&children.iter().any(|r|!terminal(&r.state)),"final"=>(((evidence=="packages_verified"&&children.iter().all(|r|r.role!="kwaliteit"||r.evidence!="user_accepted"))||(evidence=="user_accepted"&&children.iter().any(|r|r.evidence=="user_accepted")))&&children.iter().all(|r|r.state=="confirmed")||evidence=="product_with_limits"&&children.iter().any(|r|r.evidence=="authorized_fallback")&&children.iter().all(|r|r.state=="confirmed"||(r.state=="failed"&&r.evidence=="authorized_fallback"&&r.limitation.is_some())))&&required.iter().filter(|g|**g!="final").all(|stage|self.rows[i].gates.iter().any(|g|g.stage.as_str()==*stage)),_=>false};if !valid{return None}
  let packages=children.iter().map(|r|r.reference.clone()).collect::<Vec<_>>();let members=children.iter().map(|r|r.role.clone()).collect::<std::collections::BTreeSet<_>>().into_iter().collect();let row=&mut self.rows[i];if row.gates.iter().any(|g|g.stage==stage&&g.evidence==evidence&&g.packages==packages){return Some(row.clone())}row.gates.retain(|g|g.stage!=stage);row.gates.push(Gate{stage:stage.into(),tijd:t,evidence:evidence.into(),packages,members});row.updated=t;Some(row.clone())
 }
 fn change(&mut self,t:u64,id:&str,s:&str,e:&str)->Option<Row>{
  let i=self.rows.iter().position(|r|r.id==id)?;let parent=self.rows[i].parent.is_none();
  let retry=s=="running"&&e=="prewrite_retry"&&self.rows[i].state=="unknown"&&self.rows[i].evidence=="interrupted"&&matches!(self.rows[i].kind.as_str(),"memo"|"save"|"research");if !retry&&!transition_allowed(&self.rows[i].state,s,e,parent){return None}
  if parent&&terminal(s)&&self.effective_children(id).iter().any(|r|!terminal(&r.state)||(s=="confirmed"&&r.state!="confirmed"&&!(r.state=="failed"&&r.evidence=="authorized_fallback"&&r.limitation.is_some()&&self.rows[i].decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo"))&&self.rows[i].gates.iter().any(|g|g.stage=="final"&&g.evidence=="product_with_limits")))){return None}
  if parent&&s=="confirmed"{let root=&self.rows[i];if e=="product_delivered"&&!self.memo_receipt_proven(root){return None}if root.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo"))&&root.operation_record.as_ref().is_none_or(|o|o.phase!="verified"||o.postit_at.is_none()||e!="product_delivered"&&o.feedback_at.is_none()){return None}if self.rows.iter().any(|r|r.parent.as_deref()==Some(id)&&r.role=="kwaliteit"&&r.evidence=="user_accepted")&&e!="user_accepted"{return None}let root=&self.rows[i];let required=self.required_gates(id);let refs=self.effective_children(id).into_iter().map(|r|r.reference.as_str()).collect::<Vec<_>>();if required.iter().any(|stage|!root.gates.iter().any(|g|g.stage==*stage&&(g.stage!="final"||g.packages.iter().map(String::as_str).collect::<Vec<_>>()==refs))){return None}}
  if parent&&s=="running"{self.rows[i].auto_due=None;}if parent&&terminal(s){self.rows[i].auto_due=None;self.rows[i].auto_product_claimed=false;if let Some(d)=self.rows[i].decision.as_mut(){if s=="cancelled"{d.phase="revoked".into();}else if s=="confirmed"{d.phase="resolved".into();}d.updated=t;}}self.rows[i].state=s.into();self.rows[i].evidence=e.into();self.rows[i].updated=t;self.rows[i].boot=boot()?.into();Some(self.rows[i].clone())
 }
}
fn account(owner:&str)->Option<String>{if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return None}Some(format!("{:x}",Sha256::digest(owner.trim().to_ascii_lowercase().as_bytes())))}
fn target(hash:&str)->Option<PathBuf>{let d=PathBuf::from(std::env::var_os("HOME")?).join(".gskin-office");fs::create_dir_all(&d).ok()?;if !fs::symlink_metadata(&d).ok()?.file_type().is_dir(){return None}fs::set_permissions(&d,fs::Permissions::from_mode(0o700)).ok()?;Some(d.join(format!("{hash}.assignments.aead")))}
fn key(hash:&str,allow_create:bool)->Option<[u8;32]>{let name=format!("assignments-v1:{hash}");crate::stil_sleutelhanger(||match crate::get_generic_password(crate::KEYCHAIN,&name){Ok(mut b)=>{let k=b.as_slice().try_into().ok();b.fill(0);k},Err(e)if e.code()==-25300&&allow_create=>{let mut k=[0u8;32];getrandom::fill(&mut k).ok()?;crate::set_generic_password(crate::KEYCHAIN,&name,&k).ok()?;Some(k)},_=>None}).flatten()}
fn seal(key:&[u8;32],hash:&str,v:&Ledger)->Option<Vec<u8>>{let mut data=serde_json::to_vec(v).ok()?;if data.len()>MAX-32{return None}let mut iv=[0u8;12];getrandom::fill(&mut iv).ok()?;let k=aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM,key).ok()?);k.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(iv),aead::Aad::from(hash.as_bytes()),&mut data).ok()?;let mut out=iv.to_vec();out.extend(data);Some(out)}
fn open_status(key:&[u8;32],hash:&str,mut bytes:Vec<u8>)->Result<Ledger,&'static str>{
 if bytes.len()<28||bytes.len()>MAX{return Err("file_unavailable")}
 let iv:[u8;12]=bytes[..12].try_into().map_err(|_|"file_unavailable")?;let k=aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM,key).map_err(|_|"authentication_failed")?);
 let plain=k.open_in_place(aead::Nonce::assume_unique_for_key(iv),aead::Aad::from(hash.as_bytes()),&mut bytes[12..]).map_err(|_|"authentication_failed")?;
 let result=serde_json::from_slice(plain).map_err(|_|"parse_failed");bytes.fill(0);result
}
fn open(key:&[u8;32],hash:&str,bytes:Vec<u8>)->Option<Ledger>{open_status(key,hash,bytes).ok()}
fn existing_key(hash:&str,interactive:bool)->Result<[u8;32],&'static str>{
 let name=format!("assignments-v1:{hash}");
 let result=if interactive{let _g=crate::KEYCHAIN_SLOT.lock().map_err(|_|"key_locked_or_denied")?;Some(crate::get_generic_password(crate::KEYCHAIN,&name))}else{crate::stil_sleutelhanger(||crate::get_generic_password(crate::KEYCHAIN,&name))};
 match result{Some(Ok(mut b))=>{let key=b.as_slice().try_into().map_err(|_|"authentication_failed");b.fill(0);key},Some(Err(e))if e.code()==-25300=>Err("key_missing"),_=>Err("key_locked_or_denied")}
}

// Only a concrete durable owner choice is attention-worthy. An interrupted or
// technically blocked package is not itself a question for the owner.
fn decision_question(v:&Ledger,r:&Row)->Option<String>{
 if r.parent.is_some()||r.state!="awaiting_daan"||r.auto_due.is_some(){return None}
 if r.operation_record.as_ref().is_some_and(|o|matches!(o.phase.as_str(),"dispatched"|"unknown"))||r.operation.is_some()&&r.operation_record.is_none(){return None}
 if let Some(a)=r.entity_ambiguity.as_ref().filter(|a|a.selected.is_none()){
  if r.operation.is_none()&&a.choices.len()==2&&v.effective_children(&r.id).iter().any(|c|c.id==a.child&&c.state=="awaiting_daan"){
   let first=instruction(&a.choices[0].label)?;let second=instruction(&a.choices[1].label)?;
   if first.chars().count()<=100&&second.chars().count()<=100{return Some(format!("Welke bedoel je: {first} of {second}?"))}
  }return None
 }
 if r.operation.is_none()&&r.decision.as_ref().is_some_and(|d|d.kind=="output_choice"&&matches!(d.phase.as_str(),"offered"|"delivered")&&d.approved_action.is_none()&&d.allowed.iter().any(|a|a=="memo")&&d.allowed.iter().any(|a|a=="spoken")){
  return Some("Wil je een memo met briefje of een mondeling antwoord?".into())
 }
 // The existing QA workflow records a technical review state, not a
 // durable delivered owner acceptance offer. Do not invent such a question,
 // even after an actual provider receipt. QA remains Sam's responsibility.

 None
}
fn awaiting_refs(v:&Ledger)->Vec<String>{v.rows.iter().filter(|r|decision_question(v,r).is_some()).filter(|r|r.reference.split_once('-').is_some_and(|(year,n)|year.len()==4&&(4..=12).contains(&n.len())&&year.bytes().all(|b|b.is_ascii_digit())&&n.bytes().all(|b|b.is_ascii_digit()))).take(64).map(|r|r.reference.clone()).collect()}
fn awaiting_decision(v:&Ledger)->bool{!awaiting_refs(v).is_empty()}
fn attention_value(v:&Ledger)->Value{let refs=awaiting_refs(v);json!({"available":true,"awaiting":!refs.is_empty(),"awaitingRefs":refs})}
fn emit_attention(owner:&str,available:bool,refs:&[String]){
 if account(owner).is_none(){return}
 if let Some(window)=crate::HOOFD_APP.get().and_then(|app|app.get_webview_window("main")){
  let refs=if available{refs}else{&[]};let event=json!({"account":owner.trim().to_ascii_lowercase(),"available":available,"awaiting":!refs.is_empty(),"awaitingRefs":refs});
  let _=window.eval(format!("window.dispatchEvent(new CustomEvent('gskin:assignment-attention',{{detail:{}}}))",event));
 }
}
pub(crate) fn assignment_attention(owner:&str)->Value{
 match read_with_status(owner,false){Ok(v)=>attention_value(&v),Err(_)=>json!({"available":false,"awaiting":false,"awaitingRefs":[]})}
}
fn mutate<T>(owner:&str,f:impl FnOnce(&mut Ledger)->Option<T>)->Option<T>{
 let hash=account(owner)?;let epoch=crate::screen_lock::epoch();let _g=LOCK.lock().ok()?;let p=target(&hash)?;
 let exists=match fs::symlink_metadata(&p){Ok(m)if m.file_type().is_file()&&m.len()<=MAX as u64=>true,Err(e)if e.kind()==std::io::ErrorKind::NotFound=>false,_=>return None};
 let mut k=key(&hash,!exists)?;let result=(||{let mut v=if exists{open(&k,&hash,fs::read(&p).ok()?)?}else{Ledger::default()};v.recover(now());v.prune(now());let before=awaiting_refs(&v);let x=f(&mut v)?;let after=awaiting_refs(&v);let blob=seal(&k,&hash,&v)?;if account(owner).as_deref()!=Some(&hash)||crate::screen_lock::epoch()!=epoch{return None}
 let tmp=p.with_extension(format!("{}.tmp",random_id()?));let write=(||{let mut f=fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&tmp).ok()?;f.write_all(&blob).ok()?;f.sync_all().ok()?;if account(owner).as_deref()!=Some(&hash)||crate::screen_lock::epoch()!=epoch{return None}fs::rename(&tmp,&p).ok()?;Some(())})();if write.is_none(){let _=fs::remove_file(&tmp);return None}if let Some(d)=p.parent(){let _=fs::File::open(d).and_then(|f|f.sync_all());}Some((x,before,after))})();k.fill(0);drop(_g);let (value,before,after)=result?;if (before!=after||!after.is_empty())&&account(owner).as_deref()==Some(&hash)&&crate::screen_lock::epoch()==epoch{emit_attention(owner,true,&after)}Some(value)
}
fn read_with_status(owner:&str,interactive:bool)->Result<Ledger,&'static str>{
 let hash=account(owner).ok_or("owner_or_lock")?;let epoch=crate::screen_lock::epoch();let _g=if interactive{LOCK.lock().map_err(|_|"register_busy")?}else{LOCK.try_lock().map_err(|_|"register_busy")?};let p=target(&hash).ok_or("file_unavailable")?;
 match fs::symlink_metadata(&p){Err(e)if e.kind()==std::io::ErrorKind::NotFound&&!interactive=>return Ok(Ledger::default()),Ok(m)if m.file_type().is_file()&&m.len()<=MAX as u64=>{},_=>return Err("file_unavailable")}
 if account(owner).as_deref()!=Some(&hash)||crate::screen_lock::epoch()!=epoch{return Err("changed_context")}
 let mut k=existing_key(&hash,interactive)?;let v=fs::read(p).map_err(|_|"file_unavailable").and_then(|b|open_status(&k,&hash,b));k.fill(0);
 if account(owner).as_deref()!=Some(&hash)||crate::screen_lock::epoch()!=epoch{return Err("changed_context")}v
}
fn read(owner:&str)->Option<Ledger>{read_with_status(owner,false).ok()}
pub(crate) async fn unlock_existing(owner:&str)->Value{
 if account(owner).is_none(){return json!({"available":false,"reason":"owner_or_lock"})}let account_id=owner.to_owned();
 let result=tokio::task::spawn_blocking(move||{
   match read_with_status(&account_id,false){Ok(v)=>return attention_value(&v),Err("key_locked_or_denied")=>{},Err(reason)=>return json!({"available":false,"reason":reason})}
   if let Err(reason)=read_with_status(&account_id,true){return json!({"available":false,"reason":reason})}
   match read_with_status(&account_id,false){Ok(v)=>attention_value(&v),Err(reason)=>json!({"available":false,"reason":reason})}
 }).await.unwrap_or_else(|_|json!({"available":false,"reason":"file_unavailable"}));
 let refs=result["awaitingRefs"].as_array().into_iter().flatten().filter_map(|r|r.as_str().map(str::to_owned)).collect::<Vec<_>>();emit_attention(owner,result["available"]==true,&refs);result
}

fn audit(owner:&str,r:&Row){crate::agent_log::append_assignment(owner,&r.role,&r.reference,&r.state,&r.evidence);}
pub(crate) fn current_base_target(owner:&str,reference:&str)->Option<(String,String,String,String,String)>{read(owner)?.current_base_target(reference)}
pub(crate) fn authorize_current_base(owner:&str,reference:&str,id:&str,revision:&str,digest:&str)->Option<(String,String)>{
 let (r,history,operation)=mutate(owner,|v|v.authorize_current_base(now(),reference,id,revision,digest))?;
 audit(owner,&history);audit(owner,&r);crate::agent_log::append_with_reference(owner,"sam",&r.reference,"redesign_current_base_approved","Actuele memo als uitgangspunt bevestigd","De eigenaar koos de huidige, opnieuw gelezen documentversie; dezelfde opdracht en operatie blijven behouden.",false);
 crate::phonic::ensure_research_continuation_worker(owner);Some((r.id,operation))
}
pub(crate) fn effective_revision_base(owner:&str,operation:&str)->Option<(String,String,String)>{
 let v=read(owner)?;let r=v.rows.iter().find(|r|r.operation.as_deref()==Some(operation)&&r.parent.is_none()&&!terminal(&r.state))?;
 let target=r.revision_of.as_ref().filter(|v|v.design_only&&v.editorial)?;let record=r.operation_record.as_ref().filter(|o|o.id==operation&&matches!(o.phase.as_str(),"prepared"|"prewrite_failed"))?;let base=record.current_base.as_ref()?;
 Some((target.provider_id.clone(),base.revision.clone(),base.digest.clone()))
}
pub(crate) fn verified_memo_artifact(owner:&str,reference:&str)->Option<(String,String)>{let v=read(owner)?;let r=v.verified_memo_row(reference)?;let o=r.operation_record.as_ref()?;Some((o.provider_id.clone()?,o.revision.clone()?))}
pub(crate) fn latest_verified_memo(owner:&str)->Option<String>{read(owner)?.latest_verified_memo()}
pub(crate) fn verified_research_reminder_ids(owner:&str,ids:&[String])->Vec<String>{if ids.is_empty()||ids.len()>100{return vec![]}read(owner).map(|v|v.verified_research_reminder_ids(ids)).unwrap_or_default()}
pub(crate) fn revision_research(owner:&str,reference:&str)->Option<ResearchRetry>{read(owner)?.revision_research(reference)}
pub(crate) fn accept_editorial_revision(owner:&str,reference:&str,scope:&str)->Option<String>{let row=mutate(owner,|v|v.accept_editorial_revision(now(),reference,scope))?;audit(owner,&row);Some(row.id)}
pub(crate) fn accept_design_revision(owner:&str,reference:&str,scope:&str)->Option<String>{let row=mutate(owner,|v|v.accept_design_revision(now(),reference,scope))?;audit(owner,&row);Some(row.id)}
pub(crate) fn bind_editorial_job(owner:&str,root:&str,operation:&str,job:&crate::notes_voice::Job)->bool{let Some(row)=mutate(owner,|v|v.bind_editorial_job(now(),root,operation,job))else{return false};audit(owner,&row);true}
pub(crate) fn accept_revision_with_scope(owner:&str,reference:&str,mode:&str,query:&str,question:&str)->Option<String>{let row=mutate(owner,|v|v.accept_revision_with_scope(now(),reference,mode,query,question))?;audit(owner,&row);Some(row.id)}
pub(crate) fn accept_revision(owner:&str,reference:&str,question:&str)->Option<String>{let row=mutate(owner,|v|v.accept_revision(now(),reference,question))?;audit(owner,&row);Some(row.id)}
pub(crate) fn accept(owner:&str,origin:&str,k:&str,instr:&str,operation:Option<&str>)->Option<String>{let (id,new)=mutate(owner,|v|{let old=v.rows.len();let id=v.add(now(),origin,k,instr,operation)?;Some((id,(v.rows.len()>old).then(||v.rows.last().unwrap().clone())))})?;if let Some(r)=new{audit(owner,&r)}Some(id)}
pub(crate) fn accept_ui_research(owner:&str,query:&str,question:&str,request_id:&str)->Option<(ResearchRetry,String,bool)>{
 let (row,created)=mutate(owner,|v|v.accept_ui_research(now(),query,question,request_id))?;
 if created{audit(owner,&row)}
 let i=row.research.as_ref()?;Some((ResearchRetry{root_id:row.id.clone(),mode:i.mode.clone(),query:i.query.clone(),question:i.question.clone(),memo:Some(i.memo),memo_create:i.memo_create},row.reference,created))
}
pub(crate) fn package(owner:&str,root:&str,r:&str,k:&str,instr:&str)->Option<String>{let row=mutate(owner,|v|{v.child(now(),root,r,k,instr)?;v.rows.last().cloned()})?;audit(owner,&row);Some(row.id)}
pub(crate) fn package_once(owner:&str,root:&str,r:&str,k:&str,instr:&str)->Option<String>{let ((id,row),_)=mutate(owner,|v|{let instr=instruction(instr)?;if let Some(row)=v.rows.iter().find(|row|row.parent.as_deref()==Some(root)&&row.role==r&&row.kind==k&&row.instruction==instr&&row.limitation.as_deref()!=Some("superseded_before_write")){return Some(((row.id.clone(),None),false))}let id=v.child(now(),root,r,k,&instr)?;Some(((id,v.rows.last().cloned()),true))})?;if let Some(row)=row{audit(owner,&row)}Some(id)}
pub(crate) fn log_event(owner:&str,id:&str,kind:&str,label:&str,detail:&str,attention:bool){if let Some(row)=read(owner).and_then(|v|v.rows.into_iter().find(|r|r.id==id)){crate::agent_log::append_with_reference(owner,&row.role,&row.reference,kind,label,detail,attention)}}
pub(crate) fn instruction_of(owner:&str,id:&str)->Option<String>{read(owner)?.rows.into_iter().find(|r|r.id==id).map(|r|r.instruction)}
// The public intent is captured with the original root, not inferred from a
// prepared memo or from the shorter engineering description of a package.
fn quality_instruction_row(r:&Row)->Option<String>{let mut result=r.instruction.clone();if let Some(i)=r.research.as_ref(){if !crate::public_info::public_parameters(&i.mode,&i.query,&i.question){return None}if !result.contains(&i.question){result.push_str(" | Volledige onderzoeksvraag: ");result.push_str(&i.question);}}Some(result)}
pub(crate) fn quality_instruction_of(owner:&str,id:&str)->Option<String>{let l=read(owner)?;let r=l.rows.iter().find(|r|r.id==id&&r.parent.is_none())?;quality_instruction_row(r)}
pub(crate) fn requires_gate(owner:&str,root:&str,stage:&str)->bool{read(owner).is_some_and(|v|v.required_gates(root).contains(&stage))}
pub(crate) fn has_user_acceptance(owner:&str,root:&str)->bool{read(owner).is_some_and(|v|v.effective_children(root).iter().any(|r|r.evidence=="user_accepted"))}
pub(crate) fn settle_quality(owner:&str,root:&str,accepted:bool)->bool{let Some(rows)=mutate(owner,|v|{let ids=v.rows.iter().filter(|r|r.parent.as_deref()==Some(root)&&r.role=="kwaliteit"&&r.kind=="quality"&&r.state=="awaiting_daan").map(|r|r.id.clone()).collect::<Vec<_>>();if ids.is_empty(){return None}let mut rows=Vec::new();for id in ids{rows.push(v.change(now(),&id,if accepted{"confirmed"}else{"cancelled"},if accepted{"user_accepted"}else{"user_cancelled"})?)}Some(rows)})else{return false};for r in rows{audit(owner,&r)}true}
pub(crate) fn kind_of(owner:&str,id:&str)->Option<String>{read(owner)?.rows.into_iter().find(|r|r.id==id).map(|r|r.kind)}
pub(crate) fn transition(owner:&str,id:&str,s:&str,e:&str)->bool{if s!="running"{clear_live(owner,id)}if let Some(row)=mutate(owner,|v|v.change(now(),id,s,e)){if row.role=="onderzoek"&&row.kind=="research"&&row.parent.is_some()&&s=="running"{mark_live(owner,id)}audit(owner,&row);true}else{false}}
pub(crate) fn settle_partial_research(owner:&str,root:&str,accepted:bool)->bool{let Some(rows)=mutate(owner,|v|{let ids=v.effective_children(root).into_iter().filter(|r|r.role=="onderzoek"&&r.kind=="research"&&r.state=="awaiting_daan").map(|r|r.id.clone()).collect::<Vec<_>>();if ids.is_empty(){return None}let mut rows=Vec::new();for id in ids{rows.push(v.change(now(),&id,if accepted{"confirmed"}else{"cancelled"},if accepted{"user_accepted"}else{"user_cancelled"})?)}Some(rows)})else{return false};for r in rows{audit(owner,&r)}true}
pub(crate) fn cancel_unstarted(owner:&str,root:&str)->bool{let Some(rows)=mutate(owner,|v|{let ids=v.rows.iter().filter(|r|r.parent.as_deref()==Some(root)&&!terminal(&r.state)).map(|r|r.id.clone()).collect::<Vec<_>>();let mut rows=Vec::new();for id in ids{rows.push(v.change(now(),&id,"cancelled","user_cancelled")?)}rows.push(v.change(now(),root,"cancelled","user_cancelled")?);Some(rows)})else{return false};for r in rows{audit(owner,&r)}true}
pub(crate) fn review_gate(owner:&str,root:&str,stage:&str,evidence:&str)->bool{if let Some(row)=mutate(owner,|v|v.gate(now(),root,stage,evidence)){crate::agent_log::append_assignment(owner,"sam",&row.reference,"review_gate",stage);true}else{false}}
pub(crate) fn bind_operation(owner:&str,root:&str,operation:&str)->bool{if !opaque(operation){return false}mutate(owner,|v|{if v.rows.iter().any(|r|r.id!=root&&r.operation.as_deref()==Some(operation)){return None}let r=v.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&!terminal(&r.state))?;if r.operation.as_ref().is_some_and(|o|o!=operation){return None}if r.operation.is_none(){r.operation=Some(operation.into());r.operation_record=Some(new_operation(operation,now()));if let Some(d)=r.decision.as_mut(){d.phase="claimed".into();d.updated=now();}}Some(())}).is_some()}
pub(crate) fn state(owner:&str,id:&str)->Option<String>{let mut v=read(owner)?;v.recover(now());v.rows.into_iter().find(|r|r.id==id).map(|r|r.state)}
/// Atomically accept the effective partial Scout package under an actual
/// fresh-create proof and bind its one future document operation. Never mark
/// the root completed or claim a provider write here.
pub(crate) fn bind_partial_operation(owner:&str,root:&str,operation:&str)->bool{
 let Some(row)=mutate(owner,|v|v.bind_partial_fresh(now(),root,operation))else{return false};audit(owner,&row);true
}
pub(crate) fn lookup_operation(owner:&str,operation:&str)->Option<String>{if !opaque(operation){return None}read(owner)?.rows.into_iter().find(|r|r.operation.as_deref()==Some(operation)).map(|r|r.id)}
fn research_meta(v:&Ledger,r:&Row)->Value{let child=if r.parent.is_none(){v.effective_children(&r.id).into_iter().rev().find(|c|c.role=="onderzoek"&&c.kind=="research")}else if r.role=="onderzoek"&&r.kind=="research"{Some(r)}else{None};let Some(c)=child else{return Value::Null};json!({"progress":c.progress,"result_available":c.result.is_some(),"result_partial":c.result.as_ref().map(|r|r.partial),"result_updated":c.result.as_ref().map(|r|r.updated)})}
fn decision_meta(r:&Row)->Value{r.decision.as_ref().map(|d|json!({"id":d.id,"kind":d.kind,"phase":d.phase,"allowed":d.allowed,"approved_action":d.approved_action,"updated":d.updated,"delivered":d.delivered_at.is_some()})).unwrap_or(Value::Null)}
fn pending_reason(v:&Ledger,r:&Row)->Option<&'static str>{
 if r.parent.is_some()||terminal(&r.state){return None}if r.operation_record.as_ref().is_some_and(|o|matches!(o.phase.as_str(),"dispatched"|"unknown"))||r.operation.is_some()&&r.operation_record.is_none(){return Some("unknown_write")}
 if r.state!="awaiting_daan"{return None}
 if r.auto_due.is_some(){return Some("team_continues")}
 if r.cached_memo_repair_at.is_some()&&r.operation.is_none()&&r.decision.is_none(){return Some(if v.prepared_valid(now(),r).is_some_and(|p|authoring_job_value(&p.job)){"authoring_evidence_ready"}else if v.prepared_valid(now(),r).is_some_and(|p|!p.partial){"cached_concept_ready"}else{"cached_evidence_insufficient"})}
 if r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_none()){return Some("awaiting_entity_choice")}
 if v.effective_children(&r.id).iter().any(|c|c.role=="kwaliteit"&&c.state=="awaiting_daan"){return Some("awaiting_qa")}
 if r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo")){return Some(if v.prepared_valid(now(),r).is_some(){"ready_product"}else{"awaiting_evidence"})}
 if r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("spoken")){return Some("awaiting_evidence")}
 Some(if decision_question(v,r).is_some(){"awaiting_output_choice"}else{"awaiting_evidence"})
}
fn continuation_meta(v:&Ledger,r:&Row)->Option<(u64,&'static str)>{
 let root=if r.parent.is_none(){r}else{let root=v.rows.iter().find(|p|r.parent.as_ref()==Some(&p.id))?;if !v.effective_children(&root.id).iter().any(|c|c.id==r.id)||if root.revision_of.as_ref().is_some_and(|t|t.design_only){!matches!(r.role.as_str(),"ontwerp"|"kwaliteit")}else{r.role!="onderzoek"}{return None}root};
 let due=root.auto_due.filter(|_|root.state=="awaiting_daan")?;Some((due,if root.revision_of.as_ref().is_some_and(|t|t.design_only){"ontwerp"}else if v.fresh_prewrite_handoff(now(),root).is_some()||root.operation.is_none()&&root.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)&&root.prepared.is_some(){"sam"}else{"onderzoek"}))
}
// Only real terminal rejections recorded against this exact root/child and
// their current failure timestamps. Technical unavailable/unknown stays failed.
fn quality_rejection_meta(v:&Ledger,r:&Row)->bool{
 if r.state!="failed"{return false}
 if r.role=="kwaliteit"&&r.evidence=="authorized_fallback"&&r.limitation.as_deref()==Some("quality_scope_disagreement"){return true}
 let (root,child)=if r.parent.is_none(){let Some(child)=v.effective_children(&r.id).into_iter().find(|c|c.role=="kwaliteit"&&c.kind=="quality"&&c.terminal_quality_rejection.is_some())else{return false};(r,child)}else{if r.role!="kwaliteit"||r.kind!="quality"{return false}let Some(root)=v.rows.iter().find(|p|r.parent.as_ref()==Some(&p.id))else{return false};(root,r)};
 let Some(q)=child.terminal_quality_rejection.as_ref()else{return false};
 child.state=="failed"&&child.evidence=="work_failed"&&child.updated==q.child_updated&&substantive_quality_rejection(&q.codes.iter().map(String::as_str).collect::<Vec<_>>())&&(r.parent.is_some()||root.state=="failed"&&root.evidence=="work_failed"&&root.updated==q.root_updated&&v.effective_children(&root.id).iter().any(|c|c.id==child.id))
}
fn record_terminal_quality_rejection_in(v:&mut Ledger,root:&str,child:&str,codes:&[&str])->Option<Row>{
 if !substantive_quality_rejection(codes){return None}
 let parent=v.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.state=="failed"&&r.evidence=="work_failed")?;
 let root_updated=parent.updated;let target=v.effective_children(root).into_iter().find(|r|r.id==child&&r.role=="kwaliteit"&&r.kind=="quality"&&r.state=="failed"&&r.evidence=="work_failed")?;let child_updated=target.updated;
 let row=v.rows.iter_mut().find(|r|r.id==child)?;row.terminal_quality_rejection=Some(TerminalQualityRejection{root_updated,child_updated,codes:codes.iter().map(|c|c.to_string()).collect()});Some(row.clone())
}
pub(crate) fn record_terminal_quality_rejection(owner:&str,root:&str,child:&str,codes:&[&str])->bool{
 let Some(row)=mutate(owner,|v|record_terminal_quality_rejection_in(v,root,child,codes))else{return false};crate::agent_log::append_with_reference(owner,"kwaliteit",&row.reference,"quality_rejected","Afgekeurd","De eindcontrole constateerde een inhoudelijke of vormgevingsafwijking; technische uitval telt niet als afkeuring.",true);true
}
fn quality_decision_meta(v:&Ledger,r:&Row)->Option<Value>{
 if r.role!="kwaliteit"||r.state!="failed"||r.evidence!="authorized_fallback"{return None}
 let code=r.limitation.as_deref()?;
 let parent=v.rows.iter().find(|p|r.parent.as_ref()==Some(&p.id))?;
 let redesign=parent.revision_of.as_ref().is_some_and(|t|t.design_only);
 if !redesign||!matches!(code,"quality_scope_disagreement"|"quality_unavailable"){return None}
 Some(json!({"reason":code,"objections":r.quality_objections,"provider_verified":parent.operation_record.as_ref().is_some_and(|o|o.phase=="verified"),"postit_delivered":parent.operation_record.as_ref().is_some_and(|o|o.postit_at.is_some())}))
}
pub(crate) fn valid_official_hint(raw:&str)->bool{
 if raw.len()>700||raw.trim()!=raw||raw.chars().any(|c|c.is_control()||c.is_whitespace())||!raw.starts_with("https://"){return false}
 let Ok(u)=reqwest::Url::parse(raw)else{return false};let Some(host)=u.domain()else{return false};u.scheme()=="https"&&u.username().is_empty()&&u.password().is_none()&&u.port().is_none()&&u.query().is_none()&&u.fragment().is_none()&&host.contains('.')&&!host.ends_with('.')&&!host.ends_with(".local")&&!host.ends_with(".internal")&&!host.ends_with(".localhost")&&!host.ends_with(".home")
}
fn row_value(v:&Ledger,r:&Row)->Value{let mut result=json!({"continuationDue":continuation_meta(v,r).map(|(due,_)|due),"continuationRole":continuation_meta(v,r).map(|(_,role)|role),"id":r.id,"reference":r.reference,"parent":r.parent,"role":r.role,"origin":r.origin,"kind":r.kind,"instruction":r.instruction,"status":r.state,"evidence":r.evidence,"created":r.created,"updated":r.updated,"research_status":research_meta(v,r),"decision":decision_meta(r),"decisionQuestion":decision_question(v,r),"pending_reason":pending_reason(v,r),"entity_ambiguity":r.entity_ambiguity.as_ref().map(|a|json!({"choices":a.choices.iter().map(|c|json!({"label":c.label})).collect::<Vec<_>>(),"selected":a.selected})),"operation_phase":r.operation_record.as_ref().map(|o|o.phase.as_str()).or_else(||r.operation.as_ref().map(|_|"unknown")),"limitation":r.limitation,"quality_objections":r.quality_objections,"quality_decision":quality_decision_meta(v,r),"quality_rejected":quality_rejection_meta(v,r),"delivery":r.operation_record.as_ref().map(|o|json!({"provider_verified":o.phase=="verified","postit_delivered":o.postit_at.is_some(),"feedback_delivered":o.feedback_at.is_some(),"with_limits":v.effective_children(&r.id).iter().any(|c|c.evidence=="authorized_fallback")})),"can_cancel":v.cancel_safe(r),"can_start_continuation":r.parent.is_none()&&v.can_start_continuation(r,now()),"can_rebase_current":r.parent.is_none()&&v.current_base_target(&r.reference).is_some(),"can_redesign":r.parent.is_none()&&r.origin=="native"&&v.revision_research(&r.reference).is_some(),"can_repair_cached_memo":v.cached_memo_repair_eligible(now(),r),"can_targeted_comparison":v.targeted_comparison_eligible(now(),r),"can_targeted_discovery":v.targeted_discovery_eligible(now(),r),"can_official_hint":v.official_hint_eligible(now(),r),"cached_repair_required":v.cached_memo_requires_new_synthesis(now(),r),"can_resume_prewrite_memo":v.terminal_memo_prewrite_eligible(now(),r),"can_retry":v.terminal_memo_prewrite_eligible(now(),r)||r.parent.is_none()&&r.origin=="native"&&v.retry_checked(&r.reference).is_ok()&&(v.stopped_memo(r).is_some()||v.prepared_valid(now(),r).is_none()),"can_prepare_memo":r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.state=="awaiting_daan"&&r.operation.is_none()&&v.prepared_valid(now(),r).is_some(),"gates":r.gates,"retry_of":r.retry_of,"revision_of":r.revision_of.as_ref().map(|t|t.reference.as_str()),"historical_attempt":r.limitation.as_deref()==Some("superseded_before_write")||v.rows.iter().any(|c|c.retry_of.as_deref()==Some(r.id.as_str())),"required_gates":if r.parent.is_none(){v.required_gates(&r.id)}else{Vec::new()}});result["can_official_hint_resume"]=json!(v.official_hint_resume_eligible(now(),r));result["can_cached_synthesis"]=json!(v.cached_synthesis_eligible(now(),r));result["can_preview_cached_evidence"]=json!(v.cached_evidence_preview_eligible(now(),r));result["can_comparison_pages"]=json!(v.comparison_pages_eligible(now(),r));result["can_authoring_evidence"]=json!(v.authoring_evidence_eligible(now(),r));result["authoring_ready"]=json!(v.prepared_valid(now(),r).is_some_and(|p|authoring_job_value(&p.job)));result["can_renew_authoring_product"]=json!(v.authoring_reauthorize_eligible(now(),r));result["can_preview_authoring_checkpoint"]=json!(v.authoring_checkpoint_preview_eligible(now(),r));if result["can_renew_authoring_product"]==true{result["can_resume_prewrite_memo"]=json!(false);result["can_retry"]=json!(false);result["can_repair_cached_memo"]=json!(false);}result}
pub(crate) fn save_research_with_product(owner:&str,root:&str,mode:&str,query:&str,question:&str,memo:bool,fresh_create:bool)->bool{
 if !crate::public_info::public_parameters(mode,query,question){return false}
 let Some(question)=instruction(question)else{return false};let intent=ResearchIntent{mode:mode.into(),query:query.into(),question,memo,memo_create:false};
 mutate(owner,|v|v.save_initial_research(now(),root,intent,fresh_create)).is_some()
}
pub(crate) fn save_research(owner:&str,root:&str,mode:&str,query:&str,question:&str,memo:bool)->bool{save_research_with_product(owner,root,mode,query,question,memo,false)}
/// Record only the explicit native fresh-create authorization before any
/// specialist or provider operation exists. Old research memo booleans are
/// intentionally insufficient for a new document mutation on retry.
pub(crate) fn fresh_memo_output(owner:&str,root:&str)->bool{
 read(owner).is_some_and(|v|v.rows.iter().any(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&matches!(r.state.as_str(),"running"|"awaiting_daan")&&r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)))
}
pub(crate) fn record_research_create(owner:&str,root:&str)->bool{
 mutate(owner,|v|{if v.rows.iter().any(|r|r.parent.as_deref()==Some(root)){return None}let row=v.rows.iter_mut().find(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.operation.is_none()&&matches!(r.state.as_str(),"accepted"|"running"))?;let intent=row.research.as_mut()?;if !intent.memo{return None}intent.memo_create=true;if row.decision.is_none(){let mut d=new_output_decision(now())?;d.phase="approved".into();d.approved_action=Some("memo".into());d.approval_evidence=Some("initial_native".into());d.approved_at=Some(now());row.decision=Some(d);}Some(())}).is_some()
}
pub(crate) fn authorize_research_output_later(owner:&str,reference:&str,root_id:&str,memo:bool)->bool{
 let Some(row)=mutate(owner,|v|v.authorize_output_later(now(),reference,root_id,memo))else{return false};
 crate::agent_log::append_with_reference(owner,"sam",&row.reference,"assignment_output_authorized","Opdrachtuitvoer bevestigd",if memo{"Daan koos expliciet voor een nieuwe memo met briefje; nog niets opgeslagen."}else{"Daan koos expliciet voor mondelinge terugkoppeling; geen documentmutatie."},false);true
}
pub(crate) fn offer_output(owner:&str,root:&str,reference:&str)->Option<String>{mutate(owner,|v|v.offer_output(now(),root,reference).map(|d|d.id))}
pub(crate) fn mark_output_heard(owner:&str,root:&str,decision:&str)->bool{mutate(owner,|v|v.output_heard(now(),root,decision)).is_some()}
pub(crate) fn approve_output(owner:&str,root:&str,reference:&str,decision:Option<&str>,memo:bool,evidence:&str)->bool{
 let Some(row)=mutate(owner,|v|v.approve_output(now(),reference,root,decision,memo,evidence))else{return false};crate::agent_log::append_with_reference(owner,"sam",&row.reference,"assignment_output_authorized","Opdrachtuitvoer bevestigd",if memo{"Daan koos expliciet voor een nieuwe memo met briefje; nog niets opgeslagen."}else{"Daan koos expliciet voor mondelinge terugkoppeling; geen documentmutatie."},false);true
}
pub(crate) fn approved_output(owner:&str,root:&str)->Option<ApprovedOutput>{let v=read(owner)?;let row=v.rows.iter().find(|r|r.id==root&&r.parent.is_none())?;let d=row.decision.as_ref()?;Some(ApprovedOutput{decision_id:d.id.clone(),memo:d.approved_action.as_deref()?=="memo",phase:d.phase.clone(),operation:row.operation.clone()})}
pub(crate) fn presented_output(owner:&str,root:&str,reference:&str)->Option<String>{let v=read(owner)?;let r=v.rows.iter().find(|r|r.id==root&&r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.state=="awaiting_daan"&&r.operation.is_none())?;let d=r.decision.as_ref().filter(|d|d.phase=="delivered"&&d.approved_action.is_none()&&d.delivered_at.is_some_and(|at|now().saturating_sub(at)<=PREPARED_TTL))?;Some(d.id.clone())}
pub(crate) fn stage_outbound(owner:&str,root:&str,operation:&str,body:&Value)->bool{mutate(owner,|v|v.stage_outbound(now(),root,operation,body)).is_some()}
pub(crate) fn operation_outbound(owner:&str,operation:&str)->Option<Value>{read(owner)?.operation_outbound(now(),operation)}
pub(crate) fn resume_optional_prewrite(owner:&str,root:&str,child:&str,operation:&str)->bool{let Some(row)=mutate(owner,|v|v.resume_optional_prewrite(now(),root,child,operation))else{return false};audit(owner,&row);true}
pub(crate) fn has_optional_fallback(owner:&str,root:&str)->bool{read(owner).is_some_and(|v|v.effective_children(root).iter().any(|r|r.state=="failed"&&r.evidence=="authorized_fallback"&&r.limitation.is_some()))}
pub(crate) fn child_optional_fallback(owner:&str,child:&str)->bool{read(owner).is_some_and(|v|v.rows.iter().any(|r|r.id==child&&r.parent.is_some()&&r.state=="failed"&&r.evidence=="authorized_fallback"&&r.limitation.is_some()))}
pub(crate) fn bind_fresh_memo_job(owner:&str,root:&str,operation:&str,job:&crate::notes_voice::Job,partial:bool)->bool{
 let Some((row,child))=mutate(owner,|v|v.bind_fresh_memo_job(now(),root,operation,job,partial))else{return false};if let Some(c)=child{audit(owner,&c)}audit(owner,&row);true
}
fn authoring_read(owner:&str)->Result<Ledger,&'static str>{let hash=account(owner).ok_or("owner_or_lock")?;let epoch=crate::screen_lock::epoch();scout_authority_retry(||read_with_status(owner,false),||account(owner).as_deref()==Some(&hash)&&crate::screen_lock::epoch()==epoch)}
pub(crate) fn authoring_product_remaining(owner:&str,operation:&str)->Option<u64>{let t=now();let v=authoring_read(owner).ok()?;let r=v.authoring_checkpoint_root(t,operation)?;Some(v.authoring_product_deadline(t,r)?.saturating_sub(t)).filter(|n|*n>0)}
pub(crate) fn load_authoring_checkpoint(owner:&str,operation:&str)->Result<Option<crate::memo_writer::AuthoringCheckpoint>,&'static str>{let t=now();let v=authoring_read(owner)?;let r=v.authoring_checkpoint_root(t,operation).ok_or("authoring_scope_or_consent_missing")?;let o=r.operation_record.as_ref().ok_or("authoring_scope_or_consent_missing")?;Ok(o.authoring_checkpoint.clone())}
pub(crate) fn save_authoring_checkpoint(owner:&str,operation:&str,expected_revision:u32,checkpoint:&crate::memo_writer::AuthoringCheckpoint)->bool{mutate(owner,|v|v.save_authoring_checkpoint(now(),operation,expected_revision,checkpoint)).is_some()}
pub(crate) fn load_authoring_revision(owner:&str,operation:&str)->Result<Option<crate::memo_writer::AuthoringRevision>,&'static str>{let t=now();let v=authoring_read(owner)?;let r=v.authoring_checkpoint_root(t,operation).ok_or("authoring_scope_or_consent_missing")?;Ok(r.operation_record.as_ref().ok_or("authoring_scope_or_consent_missing")?.authoring_revisions.last().cloned())}
pub(crate) fn save_authoring_revision(owner:&str,operation:&str,expected_revision:u32,next:&crate::memo_writer::AuthoringRevision)->bool{mutate(owner,|v|v.save_authoring_revision(now(),operation,expected_revision,next)).is_some()}
pub(crate) fn save_authoring_review(owner:&str,operation:&str,record:&crate::memo_writer::AuthoringReviewRecord)->bool{mutate(owner,|v|v.save_authoring_review(now(),operation,record)).is_some()}
pub(crate) fn load_authoring_unit_reviews(owner:&str,operation:&str)->Result<Vec<crate::memo_quality::AuthoredUnitReceipt>,&'static str>{let t=now();let v=authoring_read(owner)?;Ok(v.authoring_unit_reviews(t,operation).ok_or("authoring_scope_or_consent_missing")?.to_vec())}
pub(crate) fn save_authoring_unit_review(owner:&str,operation:&str,receipt:&crate::memo_quality::AuthoredUnitReceipt)->bool{mutate(owner,|v|v.save_authoring_unit_review(now(),operation,receipt)).is_some()}
pub(crate) fn preview_authoring_checkpoint(owner:&str,reference:&str,expected_updated:u64)->Option<Value>{let epoch=crate::screen_lock::epoch();let t=now();let v=authoring_read(owner).ok()?;let preview=v.authoring_checkpoint_preview(t,reference,expected_updated)?;if account(owner).is_none()||crate::screen_lock::epoch()!=epoch{return None}Some(preview)}
pub(crate) fn stage_authoring_operation(owner:&str,operation:&str,job:&crate::notes_voice::Job)->Option<String>{mutate(owner,|v|v.stage_authoring_operation(now(),operation,job))}
pub(crate) fn stage_operation(owner:&str,root:&str,operation:&str,job:&crate::notes_voice::Job)->bool{mutate(owner,|v|v.stage_operation(now(),root,operation,job)).is_some()}
pub(crate) fn operation_state(owner:&str,operation:&str)->Option<String>{let v=read(owner)?;let row=v.rows.iter().find(|r|r.parent.is_none()&&r.operation.as_deref()==Some(operation))?;Some(row.operation_record.as_ref().map(|r|r.phase.clone()).unwrap_or("unknown".into()))}
pub(crate) fn recover_prepared_operation(owner:&str,root:&str,operation:&str)->Option<crate::notes_voice::Job>{read(owner)?.recover_operation(now(),root,operation)}
pub(crate) fn mark_operation_dispatched(owner:&str,root:&str,operation:&str)->bool{mutate(owner,|v|v.operation_change(now(),root,operation,"dispatched",None)).is_some()}
pub(crate) fn mark_operation_prewrite_failed(owner:&str,root:&str,operation:&str)->bool{mutate(owner,|v|v.operation_change(now(),root,operation,"prewrite_failed",None)).is_some()}
pub(crate) fn mark_operation_unknown(owner:&str,root:&str,operation:&str)->bool{mutate(owner,|v|v.operation_change(now(),root,operation,"unknown",None)).is_some()}
pub(crate) fn mark_operation_verified(owner:&str,root:&str,operation:&str,provider_id:&str,revision:&str)->bool{mutate(owner,|v|v.operation_change(now(),root,operation,"verified",Some((provider_id,revision)))).is_some()}
pub(crate) fn operation_authorized_partial(owner:&str,operation:&str)->bool{read(owner).is_some_and(|v|v.rows.iter().find(|r|r.parent.is_none()&&r.operation.as_deref()==Some(operation)).is_some_and(|r|r.decision.as_ref().is_some_and(|d|d.approved_action.as_deref()==Some("memo"))&&v.effective_children(&r.id).iter().any(|c|c.role=="onderzoek"&&c.state=="confirmed"&&matches!(c.evidence.as_str(),"user_accepted"|"result_ready")&&c.result.is_some())))}
pub(crate) fn mark_optional_fallback(owner:&str,root:&str,child:&str,code:&str)->bool{let Some(row)=mutate(owner,|v|v.optional_fallback(now(),root,child,code))else{return false};audit(owner,&row);true}
pub(crate) fn mark_operation_postit(owner:&str,operation:&str,provider_id:&str)->bool{
 let Some(completed)=mutate(owner,|v|v.postit_delivered(now(),operation,provider_id))else{return false};if let Some(row)=completed{audit(owner,&row);let _=crate::office::central_product_delivered(owner,operation);}true
}
pub(crate) fn mark_operation_feedback(owner:&str,root:&str)->bool{let Some(completed)=mutate(owner,|v|v.feedback_delivered(now(),root))else{return false};if let Some(row)=completed{audit(owner,&row);if let Some(op)=row.operation.as_deref(){let _=crate::office::central_product_delivered(owner,op);}}true}
pub(crate) fn store_ambiguity(owner:&str,root:&str,child:&str,choices:Vec<EntityOption>)->bool{let Some((row,c))=mutate(owner,|v|v.store_ambiguity(now(),root,child,choices))else{return false};clear_live(owner,child);audit(owner,&c);audit(owner,&row);true}
pub(crate) fn resolved_ambiguity_scope(owner:&str,root:&str)->Option<String>{let v=read(owner)?;let r=v.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research")?;let a=r.entity_ambiguity.as_ref()?;let selected=a.choices.get(a.selected?)?;let intent=r.research.as_ref()?;if intent.query!=selected.query||!crate::public_info::public_parameters(&intent.mode,&intent.query,&intent.question){return None}Some(selected.label.clone())}
pub(crate) fn ambiguity_resolved(owner:&str,root:&str)->bool{read(owner).is_some_and(|v|v.rows.iter().any(|r|r.id==root&&r.parent.is_none()&&r.entity_ambiguity.as_ref().is_some_and(|a|a.selected.is_some())))}
pub(crate) fn pending_ambiguity(owner:&str,reference:&str)->Option<EntityAmbiguityPending>{read(owner)?.pending_ambiguity(reference)}
pub(crate) fn latest_pending_ambiguity(owner:&str)->Option<EntityAmbiguityPending>{let v=read(owner)?;let mut pending=v.rows.iter().filter_map(|r|v.pending_ambiguity(&r.reference));let one=pending.next()?;if pending.next().is_some(){return None}Some(one)}
pub(crate) fn choose_ambiguity(owner:&str,reference:&str,root:&str,index:usize)->Option<ResearchRetry>{let (retry,row)=mutate(owner,|v|v.choose_ambiguity(now(),reference,root,index))?;audit(owner,&row);Some(retry)}
pub(crate) fn research_retry_reason(owner:&str,reference:&str)->&'static str{match read_with_status(owner,false){Ok(mut v)=>{v.recover(now());v.retry_checked(reference).map(|_|"retry_eligible").unwrap_or_else(|reason|reason)},Err(reason)=>reason}}
pub(crate) fn research_retry(owner:&str,reference:&str)->Option<ResearchRetry>{let mut v=read(owner)?;v.recover(now());v.retry(reference)}
pub(crate) fn begin_research_retry(owner:&str,reference:&str)->Option<ResearchRetry>{begin_research_retry_mode(owner,reference,false)}
pub(crate) fn begin_auto_research_retry(owner:&str,reference:&str)->Option<ResearchRetry>{begin_research_retry_mode(owner,reference,true)}
fn begin_research_retry_mode(owner:&str,reference:&str,automatic:bool)->Option<ResearchRetry>{
 let (retry,row,history,stopped)=mutate(owner,|v|if automatic{v.start_auto_search(now(),reference)}else{v.start_research_retry(now(),reference)})?;
 for child in history{audit(owner,&child)}
 if let Some(operation)=stopped{
  crate::memo_retry::retire_stopped(owner,&operation);
  let _=crate::office::resolve_pending(owner,&operation,"cancelled");
 }
 audit(owner,&row);Some(retry)
}
pub(crate) fn record_redesign_current_base_changed(owner:&str,root:&str)->bool{
 let Some((r,children))=mutate(owner,|v|v.redesign_current_base_changed(now(),root))else{return false};for c in children{audit(owner,&c)}audit(owner,&r);
 crate::agent_log::append_with_reference(owner,"sam",&r.reference,"redesign_prewrite_blocked","Bestaande memo niet gewijzigd","redesign_current_base_changed",true);true
}
pub(crate) fn record_redesign_early_failure(owner:&str,root:&str,child:&str,code:&str,retryable:bool)->Option<bool>{
 let (r,c)=mutate(owner,|v|v.redesign_early_failure(now(),root,child,code,retryable))?;
 audit(owner,&c);audit(owner,&r);crate::agent_log::append_with_reference(owner,"sam",&r.reference,"redesign_prewrite_blocked","Bestaande memo niet gewijzigd",code,true);
 if r.auto_due.is_some(){crate::agent_log::append_with_reference(owner,"sam",&r.reference,"research_continuation_queued","Vormgeving blijft bij het team","Een begrensde nieuwe leescontrole is ingepland; er is niets opgeslagen.",false);crate::phonic::ensure_research_continuation_worker(owner);}Some(r.auto_due.is_some())
}
pub(crate) fn start_continuation_now(owner:&str,reference:&str)->bool{
 let t=now();let Some((row,advanced))=mutate(owner,|v|{let earlier=v.rows.iter().find(|r|r.reference==reference&&r.parent.is_none())?.auto_due.is_some_and(|due|due>t);Some((v.advance_continuation(t,reference)?,earlier))})else{return false};
 let (kind,label,detail)=if advanced{("research_continuation_advanced","Vervolg vervroegd","De eigenaar vervroegde de bestaande teamopdracht. Hetzelfde opdracht-ID, mandaat, looptijd en pogingbudget blijven behouden.")}else{("research_continuation_woken","Vervolg opnieuw gewekt","De reeds vervallen planning is opnieuw aan dezelfde werker aangeboden. Er is geen nieuwe opdracht of onderzoekspoging gemaakt.")};crate::agent_log::append_with_reference(owner,"sam",&row.reference,kind,label,detail,false);
 crate::phonic::wake_research_continuation(owner);true
}
pub(crate) fn queue_verified_prepared_product(owner:&str,root:&str)->bool{
 let Some(row)=mutate(owner,|v|v.queue_verified_prepared_product(now(),root))else{return false};
 audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"prepared_product_queued","Gecontroleerde memo gaat naar het team","Bevestigde bevindingen gaan direct naar memo-opmaak, zonder nieuwe Scout-zoekopdracht.",false);true
}
pub(crate) fn queue_auto_research(owner:&str,root:&str)->bool{
 let Some(row)=mutate(owner,|v|v.queue_auto(now(),root))else{return false};
 crate::agent_log::append_with_reference(owner,"sam",&row.reference,"research_continuation_queued","Onderzoek blijft bij het team","Een begrensde volgende poging is ingepland; de eigenaar hoeft niet opnieuw te bevestigen.",false);true
}
/// Recovery exclusively for recently explicitly approved and proven stopped
/// prewrite memo operations. Never start a legacy unknown or unapproved task.
pub(crate) fn seed_stopped_auto(owner:&str)->bool{
 let t=now();let mut v=match read_with_status(owner,false){Ok(v)=>v,Err(reason)=>{crate::office::log_event(owner,"sam","research_continuation_seed_deferred","Vervolgcontrole uitgesteld",reason,false);return false}};
 let delivered=v.delivered_product_recovery_candidates(t);
 // Commit only the same already-received product, never repeat a provider
 // request or create a missing receipt. Mutate rechecks all actual proof.
 let fully_reconciled=delivered.len()<=8;let mut delivery_ok=true;
 for root in delivered.into_iter().take(8){
  if let Some(row)=mutate(owner,|v|v.complete_delivered_product(now(),&root)){audit(owner,&row);if let Some(op)=row.operation.as_deref(){let _=crate::office::central_product_delivered(owner,op);}}else{delivery_ok=false;}
 }
 let roots=v.stopped_seed_candidates(t);
 for r in v.rows.iter().filter(|r|r.parent.is_none()&&r.state=="awaiting_daan"&&r.auto_due.is_none()&&r.revision_of.as_ref().is_some_and(|target|target.design_only)).take(8){
  let reason=if roots.contains(&r.id){"redesign_seed_eligible"}else{let prewrite=v.redesign_prewrite_reason(r);if prewrite!="redesign_prewrite_verified"{prewrite}else if v.stopped_redesign(r).is_none(){"redesign_child_not_stopped"}else{"redesign_horizon_or_attempt_budget"}};
  crate::agent_log::append_with_reference(owner,"sam",&r.reference,"research_continuation_seed","Vervolgcontrole bestaande vormgeving",reason,false);
 }
 let all=roots.len()<=4;let mut queued=true;
 for root in roots.into_iter().take(4){if !queue_auto_research(owner,&root){queued=false;}}
 all&&queued&&fully_reconciled&&delivery_ok
}
/// Reopen only actual stale read-only claims. Read recovery is performed
/// before candidate selection; the encrypted mutation rechecks every proof.
pub(crate) fn recover_interrupted_auto(owner:&str,observed:&[String])->bool{
 let Some(mut v)=read(owner)else{return false};let t=now();v.recover(t);
 let design_roots=v.rows.iter().filter(|r|r.state=="unknown"&&r.evidence=="interrupted"&&r.auto_started.is_some()&&r.auto_attempts>0&&r.auto_due.is_none()&&v.redesign_prewrite(r).is_some()).map(|r|r.id.clone()).collect::<Vec<_>>();for root in design_roots{let Some(row)=mutate(owner,|v|v.restore_auto_redesign(now(),&root,false))else{return false};audit(owner,&row);}
 // Record the exact fixed eligibility code for recent failed prewrite
 // memo roots. No query, document text, operation identifiers or secrets.
 for r in v.rows.iter().filter(|r|r.parent.is_none()&&r.state=="failed"&&r.operation_record.as_ref().is_some_and(|o|o.phase=="prewrite_failed")&&t.saturating_sub(r.updated)<3600).take(4){let reason=v.terminal_memo_prewrite_reason(t,r);crate::agent_log::append_with_reference(owner,"sam",&r.reference,"terminal_memo_retry_gate","Herstelcontrole mislukte memo",reason,false);}
 let format_roots=v.rows.iter().filter_map(|r|v.authoring_format_recovery_candidate(t,r).map(|(writer,when)|(r.id.clone(),writer,when))).collect::<Vec<_>>();for (root,writer,when) in &format_roots{let waiting=v.authoring_waiting_package_audit(root);if crate::agent_log::writer_format_failure(owner,writer,*when)&&crate::agent_log::authoring_waiting_packages(owner,&waiting,*when){let Some((row,history))=mutate(owner,|v|{if v.authoring_waiting_package_audit(root)!=waiting{return None}v.restore_authoring_format_recovery(now(),root,writer,*when)})else{return false};for c in history{audit(owner,&c);}audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"authoring_format_recovered","Schrijverscorrectie hervat","Dezelfde geautoriseerde bronbundel en nog niet verzonden bewerking; eerdere exacte vormcontrole afgewezen.",false);}}
 let interrupted_memos=v.rows.iter().filter(|r|v.interrupted_memo_prewrite(t,r)).map(|r|r.id.clone()).collect::<Vec<_>>();for r in v.rows.iter().filter(|r|r.parent.is_none()&&r.operation.is_some()&&matches!(r.state.as_str(),"awaiting_daan"|"unknown")&&r.auto_due.is_none()&&t.saturating_sub(r.updated)<3600&&v.effective_children(&r.id).iter().any(|c|c.role=="sam"&&c.kind=="save"&&c.state=="unknown"&&c.evidence=="interrupted")).take(4){let reason=v.interrupted_memo_prewrite_reason(t,r);if reason!="ready"{crate::agent_log::append_with_reference(owner,"sam",&r.reference,"memo_prewrite_recovery_gate","Herstelcontrole memo-opmaak",reason,false);}}for root in &interrupted_memos{if !restore_interrupted_memo_prewrite(owner,root){return false}}
 let fresh_roots=v.rows.iter().filter(|r|!interrupted_memos.contains(&r.id)&&r.state=="unknown"&&r.evidence=="interrupted"&&r.auto_due.is_none()&&(r.auto_started.is_some()||r.operation_record.as_ref().is_some_and(|o|o.job.as_ref().is_some_and(authoring_job_value)&&o.prewrite_resumes<3)&&native_memo_prewrite_window(r,t))&&prewrite_product_budget(r,t)&&v.fresh_prewrite_handoff(t,r).is_some()).map(|r|r.id.clone()).collect::<Vec<_>>();
 for root in &fresh_roots{let Some(row)=mutate(owner,|v|v.restore_fresh_prewrite_handoff(now(),root,false))else{return false};audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"prepared_operation_recovered","Voorbereide memo hervat","Dezelfde nog niet verzonden bewerking en bevestigde bevindingen zijn behouden.",false);}
 // Diagnose only a recent interrupted root with a real confirmed Scout
 // result. One bounded fixed-code event per invocation; no query, job,
 // decision IDs, document contents, provider IDs, or credential data.
 let legacy_roots=v.rows.iter().filter(|r|v.legacy_completed_memo_choice(t,r)).map(|r|r.id.clone()).collect::<Vec<_>>();
 for root in &legacy_roots{let Some((row,queued))=mutate(owner,|v|v.restore_legacy_completed_memo_choice(now(),root))else{return false};audit(owner,&row);let (kind,label,detail)=if queued{("confirmed_legacy_memo_recovered","Goedgekeurde memo hervat","De eerder vastgelegde memokeuze en bevestigde bronbevindingen zijn behouden.")}else{("confirmed_legacy_memo_choice_ready","Bevestigd onderzoek beschikbaar","De bestaande memo-keuzeknop is beschikbaar; er is geen nieuwe toestemming of documentbewerking afgeleid.")};crate::agent_log::append_with_reference(owner,"sam",&row.reference,kind,label,detail,false);}
 let exact_roots=v.rows.iter().filter(|r|!interrupted_memos.contains(&r.id)&&!legacy_roots.contains(&r.id)&&v.exact_interrupted_product_reason(t,r,observed.contains(&r.id))=="ready").map(|r|r.id.clone()).collect::<Vec<_>>();
 for root in &exact_roots{let Some(row)=mutate(owner,|v|v.restore_exact_interrupted_product(now(),root,observed.contains(root)))else{return false};audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"confirmed_product_recovered","Bevestigde memo hervat","De bestaande bevestigde bevindingen gaan naar het team; geen nieuwe zoekopdracht.",false);}
 for r in v.rows.iter().filter(|r|r.parent.is_none()&&r.state=="unknown"&&r.evidence=="interrupted"&&t.saturating_sub(r.updated)<3600&&v.effective_children(&r.id).iter().any(|c|c.role=="onderzoek"&&c.kind=="research"&&c.state=="confirmed"&&c.evidence=="result_ready"&&c.result.as_ref().is_some_and(|x|!x.partial))).take(4){
  let reason=v.exact_interrupted_product_reason(t,r,false);if reason!="ready"&&!fresh_roots.contains(&r.id)&&!legacy_roots.contains(&r.id)&&!interrupted_memos.contains(&r.id){crate::agent_log::append_with_reference(owner,"sam",&r.reference,"confirmed_product_recovery_gate","Herstelcontrole bevestigde memo",reason,false);}
 }
 let roots=v.rows.iter().filter(|r|!exact_roots.contains(&r.id)&&!fresh_roots.contains(&r.id)&&!legacy_roots.contains(&r.id)&&!interrupted_memos.contains(&r.id)).filter_map(|r|if v.interrupted_auto_eligible(r,observed.contains(&r.id)){Some((r.id.clone(),false))}else if v.interrupted_product_eligible(t,r,observed.contains(&r.id)){Some((r.id.clone(),true))}else{None}).collect::<Vec<_>>();
 for (root,product) in roots{
  let Some((r,child))=mutate(owner,|v|if product{v.restore_interrupted_product(now(),&root,observed.contains(&root)).map(|r|(r,None))}else{v.restore_interrupted_auto(now(),&root,observed.contains(&root))})else{return false};
  if let Some(c)=child{audit(owner,&c)}
  crate::agent_log::append_with_reference(owner,"sam",&r.reference,"research_continuation_recovered","Onderbroken onderzoek hersteld","De bestaande onderzoeksmachtiging en resterende pogingen blijven behouden.",false);
 }
 true
}
pub(crate) type AutoResearchNext=(String,String,bool,u64,Option<String>,Option<String>);
pub(crate) fn next_auto_research(owner:&str)->Result<Option<AutoResearchNext>,&'static str>{
 let v=read_with_status(owner,false)?;let t=now();Ok(v.rows.iter().filter(|r|r.auto_due.is_some()&&(v.auto_eligible(r,t)||v.queued_prewrite_expired(t,r)||(r.auto_started.is_some_and(|start|t.saturating_sub(start)>=auto_horizon(r))||!auto_budget(r))&&r.state=="awaiting_daan")).min_by_key(|r|r.auto_due).and_then(|r|Some((r.reference.clone(),r.id.clone(),r.operation.is_none()&&r.research.as_ref().is_some_and(|i|i.memo&&i.memo_create)&&v.prepared_valid(t,r).is_some(),r.auto_due?,v.stopped_redesign(r).map(str::to_owned),v.fresh_prewrite_handoff(t,r)))))
}
pub(crate) fn restore_interrupted_memo_prewrite(owner:&str,root:&str)->bool{let Some((row,history))=mutate(owner,|v|v.restore_interrupted_memo_prewrite(now(),root))else{return false};for child in history{audit(owner,&child)}audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"memo_prewrite_interrupted_requeued","Memo-opmaak hervat","Dezelfde niet-verzonden bewerking en Scout-bronnen blijven behouden. Lokale schrijf-, ontwerp- en kwaliteitsstappen worden opnieuw uitgevoerd.",false);true}
// Read-only, exact selected native owner draft. Never return the raw
// encrypted record, operation IDs, source cache, credentials or other roots.
pub(crate) fn operation_retired(owner:&str,operation:&str)->bool{read(owner).is_some_and(|v|v.retired_operation(operation))}
pub(crate) fn start_cached_memo_repair(owner:&str,reference:&str)->Option<ResearchRetry>{
 let v=read(owner)?;let r=v.rows.iter().find(|r|r.parent.is_none()&&r.reference==reference)?;if !v.cached_memo_repair_eligible(now(),r){return None}let op=r.operation.as_ref()?;if !crate::memo_retry::can_retire_prewrite(owner,op){return None}
 let (retry,row,history,retired)=mutate(owner,|v|v.start_cached_memo_repair(now(),reference))?;for child in history{audit(owner,&child)}audit(owner,&row);crate::memo_retry::retire_proven_prewrite(owner,&retired);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"cached_memo_repair_started","Bestaand bronbewijs opnieuw beoordeeld","De eigenaar koos een nieuwe lokale synthese op hetzelfde openbare bronbewijs. De ongeschikte nog niet verzonden bewerking is afgesloten; geen nieuwe zoekopdracht of memotoestemming.",false);Some(retry)
}
pub(crate) fn start_targeted_comparison(owner:&str,reference:&str)->Option<(ResearchRetry,u64)>{let (retry,row,deadline)=mutate(owner,|v|v.start_targeted_comparison(now(),reference))?;audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"targeted_comparison_started","Gericht vergelijkingsplan","Zelfde opdracht en oorspronkelijke termijn; officiële inventaris, gerichte ontbrekende bronbewijzen uit eerder vastgelegde adressen. Geen nieuwe zoekopdracht of memotoestemming.",false);Some((retry,deadline))}
pub(crate) fn start_targeted_discovery(owner:&str,reference:&str,expected_updated:u64)->Option<(ResearchRetry,u64)>{let (retry,row,deadline)=mutate(owner,|v|v.start_targeted_discovery(now(),reference,expected_updated))?;audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"targeted_discovery_started","Gericht ontbrekende bronnen zoeken","De eigenaar koos expliciet voor ontbrekende openbare bronnen, zonder betaalde zoekdienst. De vorige conceptversie is niet meer beschikbaar voor publicatie; oorspronkelijke onderzoekstermijn en bronbewijzen behouden.",false);Some((retry,deadline))}
pub(crate) fn start_official_hint(owner:&str,reference:&str,expected_updated:u64,url:&str)->Option<(ResearchRetry,u64)>{let (retry,row,deadline)=mutate(owner,|v|v.start_official_hint(now(),reference,expected_updated,url))?;audit(owner,&row);Some((retry,deadline))}
pub(crate) fn start_official_hint_resume(owner:&str,reference:&str,expected_updated:u64)->Option<(ResearchRetry,u64,String)>{let (retry,row,deadline,url)=mutate(owner,|v|v.start_official_hint_resume(now(),reference,expected_updated))?;audit(owner,&row);Some((retry,deadline,url))}
pub(crate) fn start_cached_synthesis(owner:&str,reference:&str,expected_updated:u64)->Option<(ResearchRetry,u64)>{let (retry,row,deadline)=mutate(owner,|v|v.start_cached_synthesis(now(),reference,expected_updated))?;audit(owner,&row);Some((retry,deadline))}
pub(crate) fn start_comparison_pages(owner:&str,reference:&str,expected_updated:u64,urls:&[String])->Option<(ResearchRetry,u64,Vec<String>)>{let (retry,row,deadline,urls)=mutate(owner,|v|v.start_comparison_pages(now(),reference,expected_updated,urls))?;audit(owner,&row);Some((retry,deadline,urls))}
pub(crate) fn native_research_memo_intent(owner:&str,root:&str)->bool{read(owner).is_some_and(|v|v.rows.iter().any(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&r.state=="running"&&r.operation.is_none()&&r.revision_of.is_none()&&r.research.as_ref().is_some_and(|q|q.memo&&crate::public_info::public_parameters(&q.mode,&q.query,&q.question))))}
pub(crate) fn start_authoring_evidence(owner:&str,reference:&str,expected_updated:u64)->Option<(ResearchRetry,u64)>{let (retry,row,deadline)=mutate(owner,|v|v.start_authoring_evidence(now(),reference,expected_updated))?;audit(owner,&row);Some((retry,deadline))}
pub(crate) fn finish_targeted_discovery(owner:&str,root:&str,complete:bool)->Option<bool>{let (row,ready)=mutate(owner,|v|{if !v.rows.iter().any(|r|r.id==root&&r.targeted_discovery_at.is_some()&&r.retired_concept.is_some()){return None}v.finish_cached_gap(now(),root,complete)})?;audit(owner,&row);let authoring=ready&&row.prepared.as_ref().is_some_and(|p|authoring_job_value(&p.job));crate::agent_log::append_with_reference(owner,"sam",&row.reference,if authoring{"authoring_evidence_ready"}else if ready{"targeted_discovery_concept_ready"}else{"targeted_discovery_insufficient"},"Gerichte bronaanvulling afgerond",if authoring{"Gecontroleerd bronbewijs staat klaar voor Writney; nog geen advies of memo goedgekeurd."}else if ready{"Nieuw onafhankelijk brongecontroleerd concept wacht op afzonderlijke memokeuze."}else{"Geen voldoende bevestigd nieuw concept; oude concept niet hergebruikt en geen betaalde zoekdienst of documentmutatie."},!ready);Some(ready)}
pub(crate) fn finish_cached_gap(owner:&str,root:&str,complete:bool)->Option<bool>{let (row,ready)=mutate(owner,|v|v.finish_cached_gap(now(),root,complete))?;audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,if ready{"targeted_comparison_concept_ready"}else{"targeted_comparison_insufficient"},"Aanvullende broncontrole afgerond",if ready{"Een nieuw gecontroleerd concept wacht op de memokeuze."}else{"Bestaande bronadressen zijn begrensd beoordeeld; geen bevestigde complete memo of nieuwe zoekkosten."},!ready);Some(ready)}
pub(crate) fn finish_cached_memo_repair(owner:&str,root:&str,complete:bool)->Option<bool>{let (row,ready)=mutate(owner,|v|v.finish_cached_memo_repair(now(),root,complete))?;audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,if ready{"cached_memo_concept_ready"}else{"cached_memo_evidence_insufficient"},if ready{"Nieuw concept beschikbaar"}else{"Bewaard bronbewijs onvoldoende"},if ready{"De gecontroleerde nieuwe lokale synthese wacht op expliciete nieuwe memokeuze."}else{"Geen bevestigde nieuwe memo samengesteld; geen nieuwe zoekkosten of documentmutatie."},!ready);Some(ready)}
pub(crate) fn cached_evidence_preview(owner:&str,reference:&str,expected_updated:u64)->Option<Value>{
 if !crate::verified_work_owner(owner)||crate::screen_lock::locked(){return None}let epoch=crate::screen_lock::epoch();let (scope,expires)=read(owner)?.cached_evidence_preview_scope(now(),reference,expected_updated)?;
 let evidence=crate::scout_evidence::cached_comparison_preview(owner,&scope.root_id,&scope.query,&scope.question)?;
 if !crate::verified_work_owner(owner)||crate::screen_lock::locked()||crate::screen_lock::epoch()!=epoch||now()>=expires{return None}let (current,_)=read(owner)?.cached_evidence_preview_scope(now(),reference,expected_updated)?;if current.root_id!=scope.root_id||current.query!=scope.query||current.question!=scope.question{return None}
 Some(json!({"available":true,"status":"cached_evidence","reference":reference,"updated":expected_updated,"expires_at":expires,"evidence":evidence}))
}
pub(crate) fn terminal_memo_preview(owner:&str,reference:&str)->Option<Value>{
 let epoch=crate::screen_lock::epoch();let mut v=read(owner)?;let t=now();v.recover(t);v.prune(t);let r=v.rows.iter().find(|r|r.parent.is_none()&&r.reference==reference)?;let preview=v.memo_preview(t,r)?;if !crate::verified_work_owner(owner)||!crate::screen_lock::permitted(true,epoch){return None}Some(preview)
}
pub(crate) fn renew_authoring_product(owner:&str,reference:&str,expected_updated:u64)->bool{let Some((row,history))=mutate(owner,|v|v.renew_authoring_product(now(),reference,expected_updated))else{return false};for child in history{audit(owner,&child)}audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"authoring_owner_renewed","Auteursopdracht opnieuw geautoriseerd","Nieuwe eigenaarstoestemming voor hetzelfde bewaarde, nooit verzonden product; bestaande bronfeiten en schrijfvoortgang behouden. Geen nieuwe zoekopdracht.",false);crate::phonic::wake_research_continuation(owner);true}
pub(crate) fn resume_terminal_memo_prewrite(owner:&str,reference:&str)->bool{let Some((row,history))=mutate(owner,|v|v.resume_terminal_memo_prewrite(now(),reference))else{return false};for child in history{audit(owner,&child)}audit(owner,&row);crate::agent_log::append_with_reference(owner,"sam",&row.reference,"memo_prewrite_owner_retry","Memo-opmaak opnieuw aangeboden","De eigenaar hervatte dezelfde nog niet verzonden memo-bewerking op basis van de reeds bevestigde Scout-overdracht; geen nieuwe zoekopdracht.",false);crate::phonic::wake_research_continuation(owner);true}
pub(crate) fn claim_fresh_prewrite_handoff(owner:&str,reference:&str)->Option<String>{let (row,op)=mutate(owner,|v|v.claim_fresh_prewrite_handoff(now(),reference))?;audit(owner,&row);Some(op)}
pub(crate) fn defer_fresh_prewrite_handoff(owner:&str,root:&str)->bool{let Some(row)=mutate(owner,|v|v.defer_fresh_prewrite_handoff(now(),root))else{return false};audit(owner,&row);true}
pub(crate) fn claim_auto_redesign(owner:&str,reference:&str)->Option<String>{let (row,history,operation)=mutate(owner,|v|v.claim_auto_redesign(now(),reference))?;for old in history{audit(owner,&old)}crate::memo_retry::retire_stopped(owner,&operation);let _=crate::office::resume_team_pending(owner,&operation);audit(owner,&row);Some(operation)}
pub(crate) fn restore_auto_redesign(owner:&str,root:&str)->bool{let Some(row)=mutate(owner,|v|v.restore_auto_redesign(now(),root,true))else{return false};audit(owner,&row);true}
pub(crate) fn mark_redesign_manager_fallback(owner:&str,root:&str,child:&str,code:&str,objections:&[&str])->bool{let Some(row)=mutate(owner,|v|v.redesign_manager_fallback(now(),root,child,code,objections))else{return false};audit(owner,&row);true}
// Only transient register mutex contention is retried in this exact
// background authority read. The usual silent key access and owner/epoch
// checks remain mandatory. Never retry a real lock, key or file denial.
fn scout_authority_retry<T>(mut read:impl FnMut()->Result<T,&'static str>,mut context:impl FnMut()->bool)->Result<T,&'static str>{
 for attempt in 0..5{
  if !context(){return Err("changed_context")}
  match read(){Ok(v)=>return if context(){Ok(v)}else{Err("changed_context")},Err("register_busy") if attempt<4=>std::thread::sleep(std::time::Duration::from_millis(20)),Err(reason)=>return Err(reason)}
 }
 Err("register_busy")
}
fn scout_authority_failure(owner:&str,reason:&'static str){let safe=match reason{"register_busy"|"owner_or_lock"|"changed_context"|"key_missing"|"key_locked_or_denied"|"file_unavailable"|"authentication_failed"|"parse_failed"|"scope_unconfirmed"=>reason,_=>"authority_unavailable"};crate::office::log_event(owner,"onderzoek","scout_authority_deferred","Onderzoeksbevoegdheid technisch niet bevestigd",safe,false);}
#[cfg(test)]#[test]fn scout_authority_retries_only_transient_register_contention(){
 let mutex=std::sync::Arc::new(std::sync::Mutex::new(()));let signal=std::sync::Arc::new(std::sync::Barrier::new(2));let m=mutex.clone();let b=signal.clone();let (release,wait)=std::sync::mpsc::channel::<()>();let mut worker=Some(std::thread::spawn(move||{let _held=m.lock().unwrap();b.wait();wait.recv().unwrap();}));signal.wait();let mut attempts=0;let recovered=scout_authority_retry(||{attempts+=1;let result=mutex.try_lock().map(|_|42).map_err(|_|"register_busy");if attempts==1{release.send(()).unwrap();worker.take().unwrap().join().unwrap();}result},||true);assert_eq!(recovered,Ok(42));assert_eq!(attempts,2);
 let mut denied=0;assert_eq!(scout_authority_retry(||{denied+=1;Err::<(),_>("key_locked_or_denied")},||true),Err("key_locked_or_denied"));assert_eq!(denied,1);
 let mut checked=0;assert_eq!(scout_authority_retry(||{checked+=1;Ok(())},||false),Err("changed_context"));assert_eq!(checked,0);
 let mut checks=0;assert_eq!(scout_authority_retry(||Ok(()),||{checks+=1;checks==1}),Err("changed_context"));
}
/// Derive a separate encryption key only for this exact already-authorized
/// native public research scope. No private instruction or key leaves Rust.
pub(crate) fn scout_evidence_authority(owner:&str,root:&str,query:&str)->Option<(String,[u8;32])>{
 let epoch=crate::screen_lock::epoch();let Some(hash)=account(owner)else{scout_authority_failure(owner,"owner_or_lock");return None};let same=||account(owner).as_deref()==Some(&hash)&&crate::screen_lock::epoch()==epoch;
 let v=match scout_authority_retry(||read_with_status(owner,false),same){Ok(v)=>v,Err(reason)=>{scout_authority_failure(owner,reason);return None}};
 let Some(r)=v.rows.iter().find(|r|r.id==root&&r.parent.is_none()&&r.origin=="native"&&r.kind=="research"&&matches!(r.state.as_str(),"running"|"awaiting_daan")&&r.revision_of.is_none()&&r.operation_record.as_ref().is_none_or(|o|matches!(o.phase.as_str(),"prepared"|"prewrite_failed")))else{scout_authority_failure(owner,"scope_unconfirmed");return None};let Some(scope)=r.research.as_ref().filter(|x|matches!(x.mode.as_str(),"web"|"nieuws")&&x.query.trim()==query.trim())else{scout_authority_failure(owner,"scope_unconfirmed");return None};
 if !crate::public_info::public_parameters(&scope.mode,&scope.query,&scope.question)||now().saturating_sub(r.created)>48*3600{scout_authority_failure(owner,"scope_unconfirmed");return None}
 let identity=format!("{:x}",Sha256::digest(serde_json::to_vec(&(hash.as_str(),root,&scope.mode,&scope.query,&scope.question)).ok()?));let mut base=match existing_key(&hash,false){Ok(k)=>k,Err(reason)=>{scout_authority_failure(owner,reason);return None}};let mut h=Sha256::new();h.update(b"focus-scout-evidence-v1");h.update(base);h.update(identity.as_bytes());let derived:[u8;32]=h.finalize().into();base.fill(0);if !same(){scout_authority_failure(owner,"changed_context");return None}Some((identity,derived))
}
pub(crate) fn auto_research_attempt(owner:&str,root:&str)->u8{read(owner).and_then(|v|v.rows.iter().find(|r|r.id==root&&r.parent.is_none()).map(|r|r.auto_attempts)).unwrap_or(0)}
pub(crate) fn expire_auto_research(owner:&str,root:&str)->bool{
 let Some((rows,stopped))=mutate(owner,|v|v.expire_auto(now(),root))else{return false};let design=rows.iter().any(|r|r.id==root&&r.revision_of.as_ref().is_some_and(|target|target.design_only));for row in rows{audit(owner,&row)}if let Some(op)=stopped{crate::memo_retry::retire_stopped(owner,&op);if design{let _=crate::office::resume_team_pending(owner,&op);}else{let _=crate::office::resolve_pending(owner,&op,"cancelled");}}true
}
pub(crate) fn claim_auto_product(owner:&str,reference:&str)->bool{mutate(owner,|v|v.claim_auto_product(now(),reference)).is_some()}
/// Close the research phase after authoritatively reporting the best verified
/// result. Never consume a pending source choice or an in-flight document.
pub(crate) fn finish_native_research_report(owner:&str,root:&str,has_evidence:bool,memo_unavailable:bool)->bool{
 let Some(rows)=mutate(owner,|ledger|ledger.finish_research_report(now(),root,has_evidence,memo_unavailable))else{return false};
 for row in rows{audit(owner,&row)}
 true
}
pub(crate) fn cancel_references(owner:&str,refs:&[String])->bool{let Some(rows)=mutate(owner,|v|v.cancel_refs(now(),refs))else{return false};for r in rows{audit(owner,&r)}true}
pub(crate) fn cancel_reference(owner:&str,reference:&str)->bool{cancel_references(owner,&[reference.into()])}

// Lightweight explicit team metadata: no task instruction, source text or
// provider IDs leave the encrypted owner-local register. Prefer still-open
// work over old terminal outcomes, so unresolved projects remain visible.
pub(crate) fn team_metadata(owner:&str)->Value{
 let mut v=match read_with_status(owner,false){Ok(v)=>v,Err(reason)=>return json!({"available":false,"reason":reason,"roles":{}})};v.recover(now());v.prune(now());
 let mut roles=serde_json::Map::new();for role in ["sam","mail","betalingen","route","nieuws","onderzoek","ontwerp","schrijven","kwaliteit"]{
  let rank=|r:&Row|if runtime_active(owner,&v,r){6}else if continuation_meta(&v,r).is_some(){5}else{match r.state.as_str(){"running"|"dispatched"=>4,"awaiting_daan"=>3,"unknown"=>2,"accepted"|"awaiting_confirmation"=>2,_=>1}};
  let actual=v.rows.iter().filter(|r|r.role==role&&(role!="sam"||r.parent.is_none())&&r.limitation.as_deref()!=Some("superseded_before_write")&&!v.rows.iter().any(|next|next.retry_of.as_deref()==Some(r.id.as_str()))).max_by_key(|r|(rank(r),r.updated,r.created));
  // The queued root is genuinely assigned to this specialist for the next
  // attempt. Show the real root reference while neither inventing a child
  // nor implying that the specialist is currently executing it.
  let planned=v.rows.iter().filter(|r|r.parent.is_none()&&continuation_meta(&v,r).is_some_and(|(_,assigned)|assigned==role)).min_by_key(|r|r.auto_due);
  let row=if actual.is_some_and(|r|runtime_active(owner,&v,r)){actual}else{planned.or(actual)};
  if let Some(r)=row{roles.insert(role.into(),json!({"reference":r.reference,"status":r.state,"tijd":r.updated,"kind":r.kind,"runtime_active":runtime_active(owner,&v,r),"continuationDue":continuation_meta(&v,r).map(|(due,_)|due),"continuationRole":continuation_meta(&v,r).map(|(_,role)|role),"research_status":research_meta(&v,r),"quality_rejected":quality_rejection_meta(&v,r),"pending_reason":pending_reason(&v,r)}));}
 }
 json!({"available":true,"roles":roles})
}
pub(crate) fn comparison_round(owner:&str,root:&str,child:&str,phase:&str)->bool{mutate(owner,|v|v.comparison_round(root,child,phase)).is_some()}
pub(crate) fn research_progress(owner:&str,root:&str,child:&str,phase:&str,batches:u32,candidates:u32,inspected:u32)->bool{mutate(owner,|v|v.progress(now(),root,child,phase,batches,candidates,inspected)).is_some()}
pub(crate) fn research_result(owner:&str,root:&str,child:&str,answer:&str,partial:bool)->bool{mutate(owner,|v|v.result(now(),root,child,answer,partial)).is_some()}
pub(crate) fn read_research_result(owner:&str,reference:&str)->Option<ResearchResult>{let mut v=read(owner)?;v.recover(now());v.prune(now());let root=v.rows.iter().find(|r|r.reference==reference&&r.parent.is_none()&&r.kind=="research")?;let child=v.effective_children(&root.id).into_iter().rev().find(|r|r.role=="onderzoek"&&r.kind=="research")?;let result=child.result.as_ref()?;Some(ResearchResult{root_id:root.id.clone(),child_id:child.id.clone(),reference:root.reference.clone(),status:root.state.clone(),answer:result.answer.clone(),partial:result.partial,updated:result.updated})}
fn live_row_value(owner:&str,v:&Ledger,r:&Row)->Value{let mut result=row_value(v,r);result["runtime_active"]=json!(runtime_active(owner,v,r));result}
pub(crate) fn store_prepared(owner:&str,root:&str,child:&str,job:&crate::notes_voice::Job)->bool{mutate(owner,|v|v.store_prepared(now(),root,child,job)).is_some()}
pub(crate) fn prepared_available(owner:&str,reference:&str,root:&str)->bool{read(owner).is_some_and(|v|v.rows.iter().find(|r|r.id==root&&r.reference==reference&&r.parent.is_none()&&r.origin=="native"&&r.operation.is_none()&&r.state=="awaiting_daan").is_some_and(|r|v.prepared_valid(now(),r).is_some()))}
pub(crate) fn take_prepared_for_explicit_output(owner:&str,reference:&str,root:&str,operation:&str)->Option<(crate::notes_voice::Job,bool)>{let (job,partial,row,child)=mutate(owner,|v|v.take_prepared(now(),reference,root,operation))?;if let Some(c)=child{audit(owner,&c)}audit(owner,&row);Some((job,partial))}
pub(crate) fn snapshot(owner:&str)->Value{snapshot_reference(owner,None)}
/// Keep complete real root/child groups under the same bounded row budget.
/// A recently appended package must never displace its own root from a snapshot.
fn snapshot_group_rows(v:&Ledger,limit:usize)->(Vec<&Row>,usize){
 let mut groups=Vec::new();
 for root in v.rows.iter().filter(|r|r.parent.is_none()){
  let mut rows=vec![root];rows.extend(v.rows.iter().filter(|r|r.parent.as_ref()==Some(&root.id)));
  let updated=rows.iter().map(|r|r.updated).max().unwrap_or(root.updated);
  groups.push((updated,root.reference.as_str(),rows));
 }
 groups.sort_by(|a,b|b.0.cmp(&a.0).then_with(||b.1.cmp(a.1)));
 let mut selected=Vec::new();let mut omitted=0;
 for (_,_,rows) in groups{if selected.len()+rows.len()>limit{omitted+=1;continue}selected.extend(rows);}
 (selected,omitted)
}
pub(crate) fn snapshot_reference(owner:&str,reference:Option<&str>)->Value{let mut v=match read_with_status(owner,false){Ok(v)=>v,Err(reason)=>return json!({"available":false,"reason":reason})};v.recover(now());v.prune(now());if let Some(reference)=reference{if reference.len()>24||!reference.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'-'|b'.')){return json!({"available":true,"assignments":[],"found":false})}let Some(r)=v.rows.iter().find(|r|r.reference==reference)else{return json!({"available":true,"assignments":[],"found":false})};let root=r.parent.as_ref().unwrap_or(&r.id);return json!({"available":true,"found":true,"assignments":v.rows.iter().filter(|r|&r.id==root||r.parent.as_ref()==Some(root)).map(|r|live_row_value(owner,&v,r)).collect::<Vec<_>>()})}let (rows,omitted)=snapshot_group_rows(&v,200);json!({"available":true,"assignments":rows.into_iter().map(|r|live_row_value(owner,&v,r)).collect::<Vec<_>>(),"omitted_groups":omitted})}

#[cfg(test)]mod tests{use super::*;#[test]fn hierarchy_encryption_no_false_success(){let mut v=Ledger::default();let t=1798675200;let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";let a=v.add(t,"native","memo","Fictieve notitie",Some(op)).unwrap();assert_eq!(v.add(t,"native","memo","Fictieve notitie",Some(op)).as_deref(),Some(a.as_str()));assert!(v.add(t,"native","memo","Andere notitie",Some(op)).is_none());assert!(v.change(t,&a,"running","work_started").is_some());let c=v.child(t,&a,"onderzoek","research","Fictieve bron").unwrap();assert!(v.rows[1].reference.ends_with(".01"));assert!(v.change(t,&a,"confirmed","feedback_delivered").is_none());assert!(v.change(t,&c,"running","work_started").is_some());assert!(v.change(t,&c,"confirmed","result_ready").is_some());assert!(v.change(t,&a,"dispatched","provider_dispatched").is_some());assert!(v.change(t,&a,"cancelled","user_cancelled").is_none());assert!(v.change(t,&a,"unknown","receipt_unknown").is_some());assert!(v.change(t,&a,"confirmed","provider_verified").is_some());let blob=seal(&[7;32],"owner-a",&v).unwrap();assert!(!String::from_utf8_lossy(&blob).contains("Fictieve"));assert!(open(&[7;32],"owner-b",blob.clone()).is_none());assert_eq!(open(&[7;32],"owner-a",blob).unwrap().rows.len(),2);}
#[test]fn real_complex_gates_and_recovery(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Fictief onderzoek en memo",None).unwrap();
 v.change(t,&a,"running","work_started").unwrap();let scout=v.child(t,&a,"onderzoek","research","Fictieve bron").unwrap();v.change(t,&scout,"running","work_started").unwrap();v.change(t,&scout,"confirmed","result_ready").unwrap();
 let writer=v.child(t,&a,"schrijven","write","Fictieve tekst").unwrap();let designer=v.child(t,&a,"ontwerp","design","Fictieve stijl").unwrap();let save=v.child(t,&a,"sam","save","Fictieve memo").unwrap();v.change(t,&save,"running","work_started").unwrap();assert_eq!(v.required_gates(&a),vec!["plan","midpoint","final"]);
 assert!(v.gate(t,&a,"midpoint","handoff_verified").is_none());assert!(v.gate(t,&a,"plan","scope_agreed").is_some());v.change(t,&writer,"running","work_started").unwrap();v.change(t,&writer,"confirmed","result_ready").unwrap();assert!(v.gate(t,&a,"midpoint","handoff_verified").is_some());v.change(t,&designer,"running","work_started").unwrap();v.change(t,&designer,"confirmed","result_ready").unwrap();v.change(t,&save,"dispatched","provider_dispatched").unwrap();v.change(t,&save,"confirmed","provider_verified").unwrap();
 assert!(v.change(t,&a,"confirmed","feedback_delivered").is_none());assert!(v.gate(t,&a,"final","packages_verified").is_some());assert!(v.change(t,&a,"confirmed","feedback_delivered").is_some());
 let b=v.add(t,"native","memo","Fictieve andere memo",None).unwrap();v.change(t,&b,"dispatched","provider_dispatched").unwrap();v.rows.iter_mut().find(|r|r.id==b).unwrap().boot="old-boot".into();v.recover(t+1);assert!(v.change(t+1,&b,"running","prewrite_retry").is_none());assert!(v.change(t+1,&b,"confirmed","provider_verified").is_some());
}
#[test]fn explicit_research_retry_preserves_failed_attempt(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();v.change(t,&c,"failed","work_failed").unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();let reference=v.rows[0].reference.clone();assert!(v.retry(&reference).unwrap().memo.is_none());v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:false,memo_create:false});assert_eq!(v.retry(&reference).unwrap().memo,Some(false));v.change(t,&a,"running","work_started").unwrap();v.rows[0].evidence="research_retry".into();let c2=v.child(t,&a,"onderzoek","research","Maan").unwrap();assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(c.as_str()));assert!(v.change(t,&a,"confirmed","feedback_delivered").is_none());v.change(t,&c2,"running","work_started").unwrap();v.change(t,&c2,"confirmed","result_ready").unwrap();assert!(v.change(t,&a,"confirmed","feedback_delivered").is_some());assert_eq!(v.rows[1].state,"failed");}

#[test]fn deep_research_progress_result_never_claims_delivery(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"remote","research","Openbare feiten over de maan",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();assert!(v.progress(t,&a,&c,"searching",1,5,0).is_some());assert!(v.progress(t,&a,&c,"reading",1,5,6).is_none());assert!(v.progress(t,&a,&c,"reading",1,5,3).is_some());assert!(v.progress(t,&a,&c,"searching",0,4,0).is_none());assert!(v.result(t,&a,&c,"Fictief geverifieerd resultaat",false).is_some());assert!(v.result(t,&a,&c,"Andere tekst",false).is_none());let rendered=row_value(&v,&v.rows[0]);assert_eq!(rendered["research_status"]["result_available"],true);assert!(!rendered.to_string().contains("Fictief geverifieerd resultaat"));assert!(v.change(t,&a,"confirmed","feedback_delivered").is_none());assert!(v.change(t,&c,"confirmed","result_ready").is_some());assert_eq!(v.rows[0].state,"running");assert!(v.change(t,&a,"confirmed","feedback_delivered").is_some());}

#[test]fn authorized_partial_product_binds_only_effective_child_atomically(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.change(t,&root,"running","work_started").unwrap();
 let old=v.child(t,&root,"onderzoek","research","Bron A").unwrap();v.change(t,&old,"running","work_started").unwrap();v.result(t,&root,&old,"Fictieve deelbevinding",true).unwrap();v.change(t,&old,"awaiting_daan","partial_result").unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();
 v.authorize_output_later(t,&v.rows[0].reference.clone(),&root,true).unwrap();v.change(t,&root,"running","work_started").unwrap();v.rows[0].evidence="research_retry".into();
 let latest=v.child(t,&root,"onderzoek","research","Bron B").unwrap();v.change(t,&latest,"running","work_started").unwrap();v.result(t,&root,&latest,"Nieuw fictief deelresultaat",true).unwrap();v.change(t,&latest,"awaiting_daan","partial_result").unwrap();
 let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";assert!(v.bind_partial_fresh(t,&root,"bad").is_none());assert!(v.rows[0].operation.is_none());assert_eq!(v.bind_partial_fresh(t,&root,op).unwrap().id,latest);
 assert_eq!(v.rows[0].state,"running");assert_eq!(v.rows[0].operation.as_deref(),Some(op));assert_eq!(v.rows[1].state,"awaiting_daan");assert_eq!(v.rows.last().unwrap().state,"confirmed");assert_eq!(v.rows.last().unwrap().evidence,"user_accepted");assert!(v.bind_partial_fresh(t,&root,op).is_none());
}
#[test]fn close_two_exact_waiting_research_roots_atomically(){let t=1798675200;let mut v=Ledger::default();for _ in 0..2{let root=v.add(t,"native","research","Openbaar onderzoek",None).unwrap();v.change(t,&root,"running","work_started").unwrap();let child=v.child(t,&root,"onderzoek","research","Bron").unwrap();v.change(t,&child,"running","work_started").unwrap();v.change(t,&child,"failed","work_failed").unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();}let refs=v.rows.iter().filter(|r|r.parent.is_none()).map(|r|r.reference.clone()).collect::<Vec<_>>();assert!(v.cancel_refs(t,&[refs[0].clone(),"ONGELDIG".into()]).is_none());assert_eq!(v.rows[0].state,"awaiting_daan");assert_eq!(v.cancel_refs(t,&refs).unwrap().len(),2);assert_eq!(v.rows[0].state,"cancelled");assert_eq!(v.rows[2].state,"cancelled");assert_eq!(v.rows[1].state,"failed");}

#[test]fn encrypted_register_diagnostic_distinguishes_authentication(){let v=Ledger::default();let blob=seal(&[7;32],"owner-a",&v).unwrap();assert_eq!(open_status(&[8;32],"owner-a",blob.clone()).err(),Some("authentication_failed"));assert_eq!(open_status(&[7;32],"owner-b",blob.clone()).err(),Some("authentication_failed"));assert_eq!(open_status(&[7;32],"owner-a",vec![0;4]).err(),Some("file_unavailable"));assert!(open_status(&[7;32],"owner-a",blob).is_ok());}

#[test]fn legacy_research_output_choice_requires_exact_pending_root(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();v.change(t,&c,"failed","work_failed").unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();let reference=v.rows[0].reference.clone();assert!(v.retry(&reference).unwrap().memo.is_none());assert!(v.authorize_output_later(t,&reference,"wrong",true).is_none());assert!(v.authorize_output_later(t,&reference,&a,true).is_some());let retry=v.retry(&reference).unwrap();assert_eq!(retry.memo,Some(true));assert!(retry.memo_create);assert_eq!(v.rows[0].state,"awaiting_daan");assert!(v.authorize_output_later(t,&reference,&a,false).is_none());let approved=v.rows[0].decision.as_ref().unwrap().clone();v.rows[0].operation=Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into());assert!(v.authorize_output_later(t+1,&reference,&a,true).is_some());assert_eq!(v.rows[0].decision.as_ref().unwrap().id,approved.id);assert_eq!(v.rows[0].decision.as_ref().unwrap().approved_at,approved.approved_at);assert_eq!(v.rows[0].operation.as_deref(),Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));assert!(v.retry(&reference).is_none());}

#[test]fn visual_attention_only_waiting_root(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Fictieve vraag",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Bron").unwrap();v.change(t,&c,"running","work_started").unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();assert!(!awaiting_decision(&v));v.change(t,&a,"awaiting_daan","partial_result").unwrap();assert!(!awaiting_decision(&v));let reference=v.rows[0].reference.clone();let decision=v.offer_output(t,&a,&reference).unwrap();assert!(awaiting_decision(&v));v.output_heard(t+1,&a,&decision.id).unwrap();assert!(awaiting_decision(&v));v.change(t,&c,"cancelled","user_cancelled").unwrap();v.change(t,&a,"cancelled","user_cancelled").unwrap();assert!(!awaiting_decision(&v));}

#[test]fn bounded_research_closes_without_asking_for_another_attempt(){
 let t=1798675200;
 for (evidence,memo_unavailable) in [(true,false),(true,true),(false,false)]{
  let mut ledger=Ledger::default();
  let root=ledger.add(t,"native","research","Openbare feiten over de maan",None).unwrap();
  ledger.change(t,&root,"running","work_started").unwrap();
  let child=ledger.child(t,&root,"onderzoek","research","Openbare bron").unwrap();
  ledger.change(t,&child,"running","work_started").unwrap();
  ledger.result(t,&root,&child,"Fictieve deelbevinding",true).unwrap();
  ledger.change(t,&child,"awaiting_daan","partial_result").unwrap();
  ledger.finish_research_report(t,&root,evidence,memo_unavailable).unwrap();
  assert_eq!(ledger.rows[1].state,if evidence{"confirmed"}else{"failed"});
  if evidence&&!memo_unavailable{
   assert!(ledger.change(t,&root,"confirmed","feedback_delivered").is_some());
  }else{
   assert_eq!(ledger.rows[0].state,"failed");
  }
 }
}
#[test]fn queued_team_continuation_is_durable_bounded_and_not_user_wait(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Zoek informatie over de maan",None).unwrap();
 v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"informatie over de maan".into(),question:"Wat is de maan?".into(),memo:false,memo_create:false});let reference=v.rows[0].reference.clone();v.change(t,&root,"running","work_started").unwrap();
 let c=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();v.change(t,&c,"failed","work_failed").unwrap();
 v.queue_auto(t,&root).unwrap();assert_eq!(pending_reason(&v,&v.rows[0]),Some("team_continues"));assert_eq!(continuation_meta(&v,&v.rows[0]),Some((t+60,"onderzoek")));assert!(awaiting_refs(&v).is_empty());assert!(v.start_auto_search(t+59,&reference).is_none());
 let mut accelerated:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();
 let start=accelerated.rows[0].auto_started;assert!(accelerated.can_start_continuation(&accelerated.rows[0],t+1));
 let mut active:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();active.rows[1].state="running".into();assert!(active.advance_continuation(t+1,&reference).is_none());
 let mut uncertain:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();uncertain.rows[1].state="unknown".into();uncertain.rows[1].evidence="receipt_unknown".into();assert!(uncertain.advance_continuation(t+1,&reference).is_none());let mut sent:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";let mut record=new_operation(op,t);record.phase="unknown".into();record.outbound=Some(json!({"action":"redesign"}));sent.rows[0].operation=Some(op.into());sent.rows[0].operation_record=Some(record);assert!(sent.advance_continuation(t+1,&reference).is_none());assert!(v.advance_continuation(t+RESEARCH_HORIZON,&reference).is_none());
 let advanced=accelerated.advance_continuation(t+1,&reference).unwrap();assert_eq!(advanced.auto_due,Some(t+1));assert_eq!(advanced.auto_started,start);assert_eq!(advanced.auto_attempts,0);assert_eq!(advanced.id,root);let again=accelerated.advance_continuation(t+2,&reference).unwrap();assert_eq!(again.auto_due,Some(t+1));assert_eq!(again.auto_attempts,0);assert_eq!(again.id,root);
 let mut accelerated=open(&[12;32],"fixture",seal(&[12;32],"fixture",&accelerated).unwrap()).unwrap();assert!(accelerated.start_auto_search(t+1,&reference).is_some());assert!(accelerated.start_auto_search(t+1,&reference).is_none());assert_eq!(accelerated.rows.iter().filter(|r|r.parent.is_none()).count(),1);
 let k=[1;32];let bytes=seal(&k,"fixture",&v).unwrap();let mut v=open(&k,"fixture",bytes).unwrap();assert!(v.start_auto_search(t+60,&reference).is_some());assert!(v.start_auto_search(t+60,&reference).is_none());assert_eq!(v.rows[0].auto_attempts,1);assert!(v.rows[0].auto_due.is_none());
 let c2=v.child(t+60,&root,"onderzoek","research","Maan").unwrap();assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(c.as_str()));v.change(t+60,&c2,"running","work_started").unwrap();v.change(t+60,&c2,"failed","work_failed").unwrap();v.queue_auto(t+61,&root).unwrap();assert!(v.start_auto_search(t+240,&reference).is_none());assert!(v.start_auto_search(t+241,&reference).is_some());assert_eq!(v.rows[0].auto_attempts,2);
 let c3=v.child(t+241,&root,"onderzoek","research","Maan").unwrap();v.change(t+241,&c3,"running","work_started").unwrap();v.change(t+242,&c3,"failed","work_failed").unwrap();v.queue_auto(t+242,&root).unwrap();assert_eq!(v.rows[0].auto_due,Some(t+842));
 assert!(v.start_auto_search(t+RESEARCH_HORIZON,&reference).is_none());assert!(v.expire_auto(t+RESEARCH_HORIZON,&root).is_some());assert_eq!(v.rows[0].state,"failed");assert!(v.rows[0].auto_due.is_none());
 let old=v.add(t,"native","research","Openbare feiten",None).unwrap();v.change(t,&old,"awaiting_daan","partial_result").unwrap();assert!(v.queue_auto(t,&old).is_none());
}
#[test]fn comparison_progress_shortens_only_exact_latest_round(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Vergelijk fictieve verblijven op basis van reviews",None).unwrap();v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"fictieve verblijven reviews".into(),question:"Welke is beste op basis van reviews?".into(),memo:false,memo_create:false});v.change(t,&root,"running","work_started").unwrap();let c=v.child(t,&root,"onderzoek","research","Fictieve verblijven").unwrap();v.change(t,&c,"running","work_started").unwrap();v.rows[0].auto_attempts=20;v.rows[0].auto_no_progress=4;v.rows[0].auto_started=Some(t-1000);
 let mut local_review:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();assert!(local_review.comparison_round(&root,&c,"local_review").is_some());assert_eq!(local_review.rows[0].auto_no_progress,5);local_review.change(t,&c,"awaiting_daan","partial_result").unwrap();assert_eq!(local_review.queue_auto(t,&root).unwrap().auto_due,Some(t+15));
 let mut no_progress:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();assert!(no_progress.comparison_round(&root,&c,"no_progress").is_some());no_progress.change(t,&c,"awaiting_daan","partial_result").unwrap();assert_eq!(no_progress.queue_auto(t,&root).unwrap().auto_due,Some(t+600));
 assert!(v.comparison_round(&root,&c,"progress").is_some());assert!(v.comparison_round(&root,&c,"review_ready").is_none());v.change(t,&c,"awaiting_daan","partial_result").unwrap();let r=v.queue_auto(t,&root).unwrap();assert_eq!(r.auto_due,Some(t+10));assert_eq!(r.auto_attempts,20);let blob=seal(&[7;32],"fixture",&v).unwrap();let mut v=open(&[7;32],"fixture",blob).unwrap();assert!(v.start_auto_search(t+9,&r.reference).is_none());assert!(v.start_auto_search(t+10,&r.reference).is_some());assert!(v.start_auto_search(t+10,&r.reference).is_none());assert_eq!(v.rows[0].auto_attempts,21);
}
#[test]fn explicit_sustained_retry_renews_only_exact_expired_failed_read_root(){
 let t=1798675200;let mut v=Ledger::default();
 let root=v.add(t,"native","research","Vergelijk fictieve verblijven op basis van reviews",None).unwrap();
 let reference=v.rows[0].reference.clone();
 v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"fictieve verblijven reviews".into(),question:"Welke is beste op basis van reviews?".into(),memo:false,memo_create:false});
 v.change(t,&root,"running","work_started").unwrap();let c=v.child(t,&root,"onderzoek","research","Fictieve verblijven").unwrap();v.change(t,&c,"running","work_started").unwrap();
 v.rows[0].auto_started=Some(t);v.rows[0].auto_attempts=14;v.rows[0].auto_no_progress=3;
 v.comparison_round(&root,&c,"progress").unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();v.queue_auto(t,&root).unwrap();
 let later=t+SUSTAINED_HORIZON;
 assert!(v.start_auto_search(later,&reference).is_none());
 assert!(v.start_research_retry(later,&reference).is_none()); // Still waiting; terminal expiry must be recorded first.
 v.expire_auto(later,&root).unwrap();
 assert!(v.start_research_retry_mode(later,&reference,false).is_none());
 assert_eq!(v.rows[0].auto_started,Some(t));
 let mut unsafe_root:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();
 unsafe_root.rows[0].operation_record=Some(new_operation("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",t));
 assert!(unsafe_root.start_research_retry(later,&reference).is_none());
 let (retry,row,_,_)=v.start_research_retry(later,&reference).unwrap();
 assert_eq!(retry.root_id,root);assert_eq!(row.reference,reference);assert_eq!(row.auto_started,Some(later));assert_eq!(row.auto_attempts,14);assert_eq!(row.auto_no_progress,0);
 assert_eq!(v.rows[1].state,"failed");
 assert!(v.start_research_retry(later,&reference).is_none());
 let new=v.child(later,&root,"onderzoek","research","Vervolg").unwrap();assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(c.as_str()));
 v.change(later,&new,"running","work_started").unwrap();v.comparison_round(&root,&new,"progress").unwrap();v.change(later,&new,"awaiting_daan","partial_result").unwrap();v.queue_auto(later,&root).unwrap();
 assert!(v.start_auto_search(later+60,&reference).is_some());assert_eq!(v.rows[0].auto_started,Some(later));
}
#[test]fn interrupted_auto_read_is_requeued_after_restore_not_replayed_as_write(){
 let t=1798675200;let mut v=Ledger::default();
 let root=v.add(t,"native","research","Openbare informatie over de maan",None).unwrap();
 v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"informatie over de maan".into(),question:"Wat is de maan?".into(),memo:false,memo_create:false});let reference=v.rows[0].reference.clone();v.change(t,&root,"running","work_started").unwrap();
 let previous=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&previous,"running","work_started").unwrap();v.change(t,&previous,"failed","work_failed").unwrap();v.queue_auto(t,&root).unwrap();
 v.start_auto_search(t+60,&reference).unwrap();let interrupted=v.child(t+60,&root,"onderzoek","research","Maan").unwrap();v.change(t+60,&interrupted,"running","work_started").unwrap();
 assert!(v.restore_interrupted_auto(t+61,&root,false).is_none());
 for r in &mut v.rows{r.boot="fixture-previous-process".into();}
 let k=[5;32];let bytes=seal(&k,"fixture",&v).unwrap();let mut v=open(&k,"fixture",bytes).unwrap();
 v.recover(t+61);assert_eq!(v.rows[0].state,"unknown");assert_eq!(v.rows.last().unwrap().state,"unknown");
 let original_start=v.rows[0].auto_started;assert_eq!(v.rows[0].auto_attempts,1);
 let (row,_)=v.restore_interrupted_auto(t+61,&root,false).unwrap();assert_eq!(row.auto_due,Some(t+241));assert_eq!(row.auto_started,original_start);assert_eq!(row.auto_attempts,1);
 assert_eq!(pending_reason(&v,&v.rows[0]),Some("team_continues"));assert!(awaiting_refs(&v).is_empty());assert!(v.start_auto_search(t+240,&reference).is_none());
 v.start_auto_search(t+241,&reference).unwrap();assert_eq!(v.rows[0].auto_attempts,2);let child=v.child(t+241,&root,"onderzoek","research","Maan").unwrap();
 assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(interrupted.as_str()));assert_eq!(v.effective_children(&root).len(),1);v.change(t+241,&child,"running","work_started").unwrap();
 // Exact in-process interruption witness, not arbitrary running state.
 assert!(v.restore_interrupted_auto(t+242,&root,false).is_none());assert!(v.restore_interrupted_auto(t+242,&root,true).is_some());
 v.start_auto_search(t+842,&reference).unwrap();let bound="0123456789abcdef0123456789abcdef";v.rows[0].operation=Some(bound.into());v.rows[0].operation_record=Some(new_operation(bound,t+842));v.rows[0].state="unknown".into();v.rows[0].evidence="interrupted".into();
 assert!(v.restore_interrupted_auto(t+843,&root,true).is_none());assert!(v.restore_interrupted_auto(t+843,&root,false).is_none());
 v.rows[0].operation=None;v.rows[0].operation_record=None;v.rows[0].auto_attempts=AUTO_BACKOFF.len() as u8;
 v.restore_interrupted_auto(t+843,&root,false).unwrap();assert!(v.start_auto_search(t+843,&reference).is_none());assert!(v.expire_auto(t+843,&root).is_some());assert_eq!(v.rows[0].state,"failed");
}
#[test]fn verified_running_scout_handoff_queues_product_without_search_or_second_operation(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};v.save_initial_research(t,&root,intent,true).unwrap();v.change(t,&root,"running","work_started").unwrap();let child=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&child,"running","work_started").unwrap();v.result(t,&root,&child,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&child,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&child,&job).unwrap();
 let k=[8;32];let fixture=seal(&k,"fixture",&v).unwrap();let mut no_consent=open(&k,"fixture",fixture.clone()).unwrap();no_consent.rows[0].decision=None;assert!(no_consent.queue_verified_prepared_product(t,&root).is_none());let mut bound=open(&k,"fixture",fixture).unwrap();let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";bound.rows[0].operation=Some(op.into());bound.rows[0].operation_record=Some(new_operation(op,t));assert!(bound.queue_verified_prepared_product(t,&root).is_none());
 let row=v.queue_verified_prepared_product(t,&root).unwrap();assert_eq!(row.state,"awaiting_daan");assert_eq!(row.auto_due,Some(t));assert!(v.start_auto_search(t,&reference).is_none());assert!(v.queue_verified_prepared_product(t,&root).is_none());v.claim_auto_product(t,&reference).unwrap();let (actual,partial,_,_)=v.take_prepared(t,&reference,&root,op).unwrap();assert!(!partial);assert_eq!(serde_json::to_value(actual).unwrap(),serde_json::to_value(job).unwrap());assert_eq!(v.effective_children(&root).len(),1);assert!(v.take_prepared(t,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_none());assert!(v.queue_verified_prepared_product(t,&root).is_none());
}
#[test]fn interrupted_bound_fresh_product_recovers_same_operation_only_before_provider(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};v.save_initial_research(t,&root,intent,true).unwrap();v.change(t,&root,"running","work_started").unwrap();let child=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&child,"running","work_started").unwrap();v.result(t,&root,&child,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&child,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&child,&job).unwrap();let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
 // Historical generic bind had reserved operation without staged job.
 v.rows[0].operation=Some(op.into());v.rows[0].operation_record=Some(new_operation(op,t));v.rows[0].decision.as_mut().unwrap().phase="claimed".into();v.rows[0].auto_started=Some(t);v.rows[0].state="unknown".into();v.rows[0].evidence="interrupted".into();let k=[9;32];let fixture=seal(&k,"fixture",&v).unwrap();
 for negative in ["no_consent","outbound","dispatched","receipt","changed_job"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();let r=&mut x.rows[0];match negative{"no_consent"=>r.decision=None,"outbound"=>r.operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"dispatched"=>r.operation_record.as_mut().unwrap().phase="dispatched".into(),"receipt"=>r.operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),_=>{r.operation_record.as_mut().unwrap().job=Some(json!({"Create":{"title":"Changed"}}));r.operation_record.as_mut().unwrap().job_at=Some(t)}}assert!(x.restore_fresh_prewrite_handoff(t+5,&root,false).is_none(),"{negative}");}
 let row=v.restore_fresh_prewrite_handoff(t+5,&root,false).unwrap();assert_eq!(row.operation.as_deref(),Some(op));assert_eq!(row.auto_due,Some(t+5));assert_eq!(v.effective_children(&root).len(),1);assert!(v.start_auto_search(t+5,&reference).is_none());let (_,claimed)=v.claim_fresh_prewrite_handoff(t+5,&reference).unwrap();assert_eq!(claimed,op);assert_eq!(serde_json::to_value(v.recover_operation(t+5,&root,op).unwrap()).unwrap(),serde_json::to_value(&job).unwrap());assert!(v.claim_fresh_prewrite_handoff(t+5,&reference).is_none());assert!(v.defer_fresh_prewrite_handoff(t+6,&root).is_some());assert!(v.claim_fresh_prewrite_handoff(t+6,&reference).is_none());assert_eq!(v.claim_fresh_prewrite_handoff(t+36,&reference).unwrap().1,op);
}
#[test]fn targeted_free_discovery_retires_bad_current_concept_without_memo_consent(){
 let t=1798675200;let mut v=Ledger::default();let query="Atlas Parks vakantieparken Benelux reviews";let question="Welke Atlas Parks vakantieparken in de Benelux zijn beste op basis van reviews?";assert!(crate::public_info::broad_comparison_scope("web",query,question));let root=v.add(t,"native","research",question,None).unwrap();let reference=v.rows[0].reference.clone();v.save_initial_research(t,&root,ResearchIntent{mode:"web".into(),query:query.into(),question:question.into(),memo:true,memo_create:false},false).unwrap();v.change(t,&root,"running","work_started").unwrap();let c=v.child(t,&root,"onderzoek","research",query).unwrap();v.change(t,&c,"running","work_started").unwrap();v.result(t,&root,&c,"Fictief bevestigd maar geografisch onjuist concept",false).unwrap();v.change(t,&c,"confirmed","result_ready").unwrap();let old=crate::notes_voice::Job::Create{authoring:false,title:"Atlas Parks".into(),label:"Atlas".into(),subtitle:"Vergelijking".into(),blocks:vec![json!({"kind":"paragraph","text":"Onjuist concept: Fictief park in Duitsland aanbevolen."})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&c,&old).unwrap();v.change(t+1,&root,"awaiting_daan","partial_result").unwrap();{let r=&mut v.rows[0];r.cached_memo_repair_at=Some(t);r.retired_memo=Some(RetiredMemoOperation{operation:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into(),retired_at:t,job:None,job_at:None,decision:None});r.cached_gap_started_at=Some(t);r.targeted_comparison_at=Some(t);r.cached_gap_attempts=2;r.cached_gap_finished=true;}
 assert!(v.targeted_discovery_eligible(t+2,&v.rows[0]));assert!(v.memo_preview(t+2,&v.rows[0]).is_some());let k=[30;32];let fixture=seal(&k,"fixture",&v).unwrap();for mode in ["stale","no_retired","decision","outbound","expired","remote","wrong_child","queued"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();let mut at=t+2;let mut updated=t+1;match mode{"stale"=>updated=t,"no_retired"=>x.rows[0].retired_memo=None,"decision"=>x.rows[0].decision=Some(new_output_decision(t).unwrap()),"outbound"=>x.rows[0].operation_record=Some(new_operation("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",t)),"expired"=>at=t+14_400,"remote"=>x.rows[0].origin="remote".into(),"wrong_child"=>x.rows[0].prepared.as_mut().unwrap().child="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb".into(),_=>x.rows[0].auto_due=Some(t+2)}assert!(x.start_targeted_discovery(at,&reference,updated).is_none(),"{mode}");}
 let (retry,row,deadline)=v.start_targeted_discovery(t+2,&reference,t+1).unwrap();assert_eq!(retry.root_id,root);assert_eq!(retry.query,query);assert_eq!(deadline,t+14_400);assert_eq!(row.cached_gap_attempts,2);assert_eq!(row.targeted_discovery_at,Some(t+2));assert!(row.operation.is_none()&&row.decision.is_none()&&row.prepared.is_none());assert_eq!(row.retired_concept.as_ref().unwrap().child,c);assert!(row.retired_concept.as_ref().unwrap().job.is_some());assert!(v.memo_preview(t+2,&row).is_none());assert!(v.start_targeted_discovery(t+2,&reference,t+2).is_none());assert!(v.start_targeted_comparison(t+2,&reference).is_none());assert!(v.retry_checked(&reference).is_err());
 let next=v.child(t+3,&root,"onderzoek","research",query).unwrap();assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(c.as_str()));assert_eq!(v.effective_children(&root).len(),1);v.change(t+3,&next,"running","work_started").unwrap();let mut stopped=open(&k,"fixture",seal(&k,"fixture",&v).unwrap()).unwrap();for row in &mut stopped.rows{if row.id==root||row.id==next{row.boot="old-process".into();}}stopped.recover(t+10);let (_,resumed,same_deadline)=stopped.start_targeted_discovery(t+11,&reference,t+10).unwrap();assert_eq!(same_deadline,deadline);assert_eq!(resumed.targeted_discovery_at,Some(t+2));assert_eq!(resumed.targeted_discovery_resumes,1);assert_eq!(resumed.retired_concept.as_ref().unwrap().child,c);
 // Same-grant technical failure after this run; actual incomplete
 // research is not eligible and a second failure cannot replay the grant.
 let mut technical=open(&k,"fixture",seal(&k,"fixture",&v).unwrap()).unwrap();technical.change(t+4,&next,"failed","work_failed").unwrap();technical.finish_cached_gap(t+5,&root,false).unwrap();assert!(technical.targeted_discovery_eligible(t+6,&technical.rows[0]));assert!(technical.start_targeted_discovery(t+6,&reference,t+4).is_none());let (_,resumed,until)=technical.start_targeted_discovery(t+6,&reference,t+5).unwrap();assert_eq!(until,deadline);assert_eq!(resumed.targeted_discovery_at,Some(t+2));assert_eq!(resumed.targeted_discovery_resumes,1);assert!(!resumed.cached_gap_finished);assert!(resumed.operation.is_none()&&resumed.decision.is_none()&&resumed.prepared.is_none());let last=technical.child(t+7,&root,"onderzoek","research",query).unwrap();assert_eq!(technical.rows.last().unwrap().retry_of.as_deref(),Some(next.as_str()));technical.change(t+7,&last,"running","work_started").unwrap();technical.change(t+8,&last,"failed","work_failed").unwrap();technical.finish_cached_gap(t+9,&root,false).unwrap();assert!(!technical.targeted_discovery_eligible(t+10,&technical.rows[0]));
 let mut insufficient=open(&k,"fixture",seal(&k,"fixture",&v).unwrap()).unwrap();insufficient.result(t+4,&root,&next,"Werkelijke onderbouwing onvoldoende",true).unwrap();insufficient.change(t+4,&next,"awaiting_daan","partial_result").unwrap();insufficient.finish_cached_gap(t+5,&root,false).unwrap();assert!(!insufficient.targeted_discovery_eligible(t+6,&insufficient.rows[0]));assert!(insufficient.official_hint_eligible(t+6,&insufficient.rows[0]));assert!(!v.official_hint_eligible(t+6,&v.rows[0]));let url="https://www.atlas-parks.example/parks";for invalid in ["http://www.atlas-parks.example/parks","https://127.0.0.1/parks","https://local.home/parks","https://user@www.atlas-parks.example/parks","https://www.atlas-parks.example/parks?secret=x","https://www.atlas-parks.example/parks#x"]{assert!(insufficient.start_official_hint(t+6,&reference,t+5,invalid).is_none());}assert!(insufficient.start_official_hint(t+6,&reference,t+4,url).is_none());assert!(insufficient.start_official_hint(t+14_400,&reference,t+5,url).is_none());let (hint_retry,hint_row,hint_until)=insufficient.start_official_hint(t+6,&reference,t+5,url).unwrap();assert_eq!(hint_retry.root_id,root);assert_eq!(hint_until,deadline);assert_eq!(hint_row.official_hint.as_ref().unwrap().url,url);assert_eq!(hint_row.official_hint.as_ref().unwrap().child,next);assert!(hint_row.decision.is_none()&&hint_row.operation.is_none()&&hint_row.prepared.is_none());assert_eq!(hint_row.targeted_discovery_at,Some(t+2));assert_eq!(hint_row.cached_gap_attempts,2);assert!(!insufficient.targeted_discovery_eligible(t+6,&hint_row));assert!(insufficient.start_official_hint(t+6,&reference,t+6,url).is_none());let hint_child=insufficient.child(t+7,&root,"onderzoek","research",query).unwrap();assert_eq!(insufficient.rows.last().unwrap().retry_of.as_deref(),Some(next.as_str()));insufficient.change(t+7,&hint_child,"running","work_started").unwrap();let mut technical_hint=open(&k,"fixture",seal(&k,"fixture",&insufficient).unwrap()).unwrap();technical_hint.change(t+8,&hint_child,"failed","work_failed").unwrap();technical_hint.finish_cached_gap(t+9,&root,false).unwrap();assert!(technical_hint.official_hint_resume_eligible(t+10,&technical_hint.rows[0]));insufficient.result(t+8,&root,&hint_child,"Officiële bron gelezen, parserdekking nog onvoldoende",true).unwrap();insufficient.change(t+8,&hint_child,"awaiting_daan","partial_result").unwrap();insufficient.finish_cached_gap(t+9,&root,false).unwrap();assert!(!insufficient.official_hint_eligible(t+10,&insufficient.rows[0]));assert!(insufficient.official_hint_resume_eligible(t+10,&insufficient.rows[0]));assert!(insufficient.start_official_hint_resume(t+10,&reference,t+8).is_none());assert!(insufficient.start_official_hint_resume(t+14_400,&reference,t+9).is_none());let (same_retry,same_row,same_until,same_url)=insufficient.start_official_hint_resume(t+10,&reference,t+9).unwrap();assert_eq!(same_retry.root_id,root);assert_eq!(same_until,deadline);assert_eq!(same_url,url);assert_eq!(same_row.official_hint.as_ref().unwrap().granted_at,t+6);assert_eq!(same_row.official_hint.as_ref().unwrap().corrected_at,Some(t+10));assert!(same_row.operation.is_none()&&same_row.prepared.is_none()&&same_row.decision.is_none());assert!(!insufficient.official_hint_resume_eligible(t+10,&same_row));assert!(insufficient.start_official_hint_resume(t+10,&reference,t+10).is_none());let corrected_child=insufficient.child(t+11,&root,"onderzoek","research",query).unwrap();assert_eq!(insufficient.rows.last().unwrap().retry_of.as_deref(),Some(hint_child.as_str()));insufficient.change(t+11,&corrected_child,"running","work_started").unwrap();let mut synthesis=open(&k,"fixture",seal(&k,"fixture",&insufficient).unwrap()).unwrap();synthesis.result(t+12,&root,&corrected_child,"De bestaande concrete bronfeiten zijn bewaard, maar de onafhankelijke eindreview kon nog geen voldoende aanbeveling bevestigen. Er is geen nieuwe zoekopdracht uitgevoerd.",true).unwrap();synthesis.change(t+12,&corrected_child,"awaiting_daan","partial_result").unwrap();synthesis.finish_cached_gap(t+13,&root,false).unwrap();assert!(synthesis.cached_synthesis_eligible(t+14,&synthesis.rows[0]));assert!(synthesis.start_cached_synthesis(t+14,&reference,t+12).is_none());assert!(synthesis.start_cached_synthesis(t+14_400,&reference,t+13).is_none());let (cached_retry,cached_row,cached_until)=synthesis.start_cached_synthesis(t+14,&reference,t+13).unwrap();assert_eq!(cached_retry.root_id,root);assert_eq!(cached_until,deadline);assert_eq!(cached_row.official_hint.as_ref().unwrap().synthesis_retry_at,Some(t+14));assert_eq!(cached_row.official_hint.as_ref().unwrap().granted_at,t+6);assert_eq!(cached_row.official_hint.as_ref().unwrap().corrected_at,Some(t+10));assert!(cached_row.operation.is_none()&&cached_row.prepared.is_none()&&cached_row.decision.is_none());assert!(synthesis.start_cached_synthesis(t+14,&reference,t+14).is_none());let synth_child=synthesis.child(t+15,&root,"onderzoek","research",query).unwrap();assert_eq!(synthesis.rows.last().unwrap().retry_of.as_deref(),Some(corrected_child.as_str()));synthesis.change(t+15,&synth_child,"running","work_started").unwrap();synthesis.result(t+16,&root,&synth_child,"De bestaande concrete bronfeiten zijn bewaard, maar de onafhankelijke eindreview kon nog geen voldoende aanbeveling bevestigen. Er is geen nieuwe zoekopdracht uitgevoerd.",true).unwrap();synthesis.change(t+16,&synth_child,"awaiting_daan","partial_result").unwrap();synthesis.finish_cached_gap(t+17,&root,false).unwrap();assert!(!synthesis.cached_synthesis_eligible(t+18,&synthesis.rows[0]));assert!(synthesis.cached_evidence_preview_eligible(t+18,&synthesis.rows[0]));let (proof_scope,expiry)=synthesis.cached_evidence_preview_scope(t+18,&reference,t+17).unwrap();assert_eq!(proof_scope.root_id,root);assert_eq!(proof_scope.query,query);assert_eq!(expiry,t+318);assert!(synthesis.cached_evidence_preview_scope(t+18,&reference,t+16).is_none());assert!(synthesis.cached_evidence_preview_scope(t+14_400,&reference,t+17).is_none());assert!(synthesis.cached_evidence_preview_scope(t+18,"2026-9999",t+17).is_none());let before=seal(&k,"fixture",&synthesis).unwrap();for mode in ["remote","new_operation","active","prepared","no_synthesis"]{let mut denied=open(&k,"fixture",before.clone()).unwrap();match mode{"remote"=>denied.rows[0].origin="remote".into(),"new_operation"=>denied.rows[0].operation_record=Some(new_operation("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",t+17)),"active"=>denied.rows[0].state="running".into(),"prepared"=>{/* A real prepared result changes active eligibility; decision alone also rejects read-only proof route. */denied.rows[0].decision=Some(new_output_decision(t+17).unwrap())},_=>denied.rows[0].official_hint.as_mut().unwrap().synthesis_retry_at=None}assert!(denied.cached_evidence_preview_scope(t+18,&reference,t+17).is_none(),"{mode}");}assert!(synthesis.cached_evidence_preview_scope(t+18,&reference,t+17).is_some());assert!(synthesis.comparison_pages_eligible(t+18,&synthesis.rows[0]));let pages=["https://atlas-reviews.example/nl".to_owned(),"https://atlas-reviews.example/be".to_owned()];assert!(synthesis.start_comparison_pages(t+18,&reference,t+16,&pages).is_none());assert!(synthesis.start_comparison_pages(t+14_400,&reference,t+17,&pages).is_none());assert!(synthesis.start_comparison_pages(t+18,&reference,t+17,&[]).is_none());let mut single_source=open(&k,"fixture",seal(&k,"fixture",&synthesis).unwrap()).unwrap();let (_,single_row,single_until,single_granted)=single_source.start_comparison_pages(t+18,&reference,t+17,&pages[..1]).unwrap();assert_eq!(single_until,deadline);assert_eq!(single_granted,vec![pages[0].clone()]);assert_eq!(single_row.official_hint.as_ref().unwrap().comparison_pages.as_ref().unwrap().urls,single_granted);assert!(single_row.operation.is_none()&&single_row.decision.is_none());assert!(single_source.start_comparison_pages(t+18,&reference,t+18,&pages).is_none());assert!(synthesis.start_comparison_pages(t+18,&reference,t+17,&[pages[0].clone(),pages[0].clone()]).is_none());assert!(synthesis.start_comparison_pages(t+18,&reference,t+17,&[pages[0].clone(),"https://127.0.0.1/private".into()]).is_none());let (pages_retry,pages_row,pages_until,granted)=synthesis.start_comparison_pages(t+18,&reference,t+17,&pages).unwrap();assert_eq!(pages_retry.root_id,root);assert_eq!(granted,pages.to_vec());assert_eq!(pages_until,deadline);assert_eq!(pages_row.official_hint.as_ref().unwrap().comparison_pages.as_ref().unwrap().urls,pages.to_vec());assert_eq!(pages_row.official_hint.as_ref().unwrap().comparison_pages.as_ref().unwrap().child,synth_child);assert!(pages_row.operation.is_none()&&pages_row.prepared.is_none()&&pages_row.decision.is_none());assert!(synthesis.start_comparison_pages(t+18,&reference,t+18,&pages).is_none());let matrix_child=synthesis.child(t+19,&root,"onderzoek","research",query).unwrap();assert_eq!(synthesis.rows.last().unwrap().retry_of.as_deref(),Some(synth_child.as_str()));synthesis.change(t+19,&matrix_child,"running","work_started").unwrap();synthesis.result(t+20,&root,&matrix_child,"Vergelijking kon niet worden bevestigd",true).unwrap();synthesis.change(t+20,&matrix_child,"awaiting_daan","partial_result").unwrap();synthesis.finish_cached_gap(t+21,&root,false).unwrap();assert!(!synthesis.comparison_pages_eligible(t+22,&synthesis.rows[0]));assert!(synthesis.authoring_evidence_eligible(t+22,&synthesis.rows[0]));assert!(synthesis.start_authoring_evidence(t+22,&reference,t+20).is_none());let (author_retry,author_row,author_until)=synthesis.start_authoring_evidence(t+22,&reference,t+21).unwrap();assert_eq!(author_retry.root_id,root);assert_eq!(author_until,deadline);assert!(author_row.decision.is_none()&&author_row.operation.is_none());assert!(synthesis.start_authoring_evidence(t+22,&reference,t+22).is_none());let author_child=synthesis.child(t+23,&root,"onderzoek","research",query).unwrap();synthesis.change(t+23,&author_child,"running","work_started").unwrap();synthesis.result(t+24,&root,&author_child,"Geverifieerd bronbewijs staat klaar voor de schrijver",false).unwrap();synthesis.change(t+24,&author_child,"confirmed","evidence_ready").unwrap();let author_job=crate::notes_voice::Job::Create{authoring:true,title:"Atlas opties".into(),label:"Atlas".into(),subtitle:"Vergelijking en advies".into(),blocks:vec![json!({"kind":"heading","text":"Onderbouwing"}),json!({"kind":"paragraph","text":"Fictieve bevestigde broninformatie [1]"}),json!({"kind":"source","text":"[1] Fictieve bron","url":"https://atlas.example/"})],research_at:Some((t+24)*1000),media_context:None};let mut package_retry=open(&k,"fixture",seal(&k,"fixture",&synthesis).unwrap()).unwrap();assert!(!package_retry.finish_cached_gap(t+25,&root,true).unwrap().1);assert!(package_retry.authoring_evidence_eligible(t+26,&package_retry.rows[0]));assert!(package_retry.start_authoring_evidence(t+26,&reference,t+24).is_none());assert!(package_retry.start_authoring_evidence(t+14_400,&reference,t+25).is_none());let (retried,retry_row,retry_until)=package_retry.start_authoring_evidence(t+26,&reference,t+25).unwrap();assert_eq!(retried.root_id,root);assert_eq!(retry_until,deadline);assert_eq!(retry_row.official_hint.as_ref().unwrap().comparison_pages.as_ref().unwrap().authoring_started_at,Some(t+22));assert_eq!(retry_row.official_hint.as_ref().unwrap().comparison_pages.as_ref().unwrap().authoring_packaging_retry_at,Some(t+26));assert!(retry_row.decision.is_none()&&retry_row.operation.is_none()&&retry_row.prepared.is_none());let retry_child=package_retry.child(t+27,&root,"onderzoek","research",query).unwrap();assert_eq!(package_retry.rows.last().unwrap().retry_of.as_deref(),Some(author_child.as_str()));package_retry.change(t+27,&retry_child,"running","work_started").unwrap();package_retry.result(t+28,&root,&retry_child,"Zelfde bronbewijs",false).unwrap();package_retry.change(t+28,&retry_child,"confirmed","evidence_ready").unwrap();package_retry.finish_cached_gap(t+29,&root,true).unwrap();assert!(!package_retry.authoring_evidence_eligible(t+30,&package_retry.rows[0]));synthesis.store_prepared(t+24,&root,&author_child,&author_job).unwrap();assert!(synthesis.finish_cached_gap(t+25,&root,true).unwrap().1);assert!(synthesis.memo_preview(t+25,&synthesis.rows[0]).is_none());assert!(synthesis.take_prepared(t+25,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_none());synthesis.approve_output(t+25,&reference,&root,None,true,"native_ui").unwrap();let (claimed,partial,_,_)=synthesis.take_prepared(t+25,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").unwrap();assert!(!partial&&matches!(claimed,crate::notes_voice::Job::Create{authoring:true,..}));let op="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";let mut recovered=open(&k,"fixture",seal(&k,"fixture",&synthesis).unwrap()).unwrap();{let r=&mut recovered.rows[0];r.state="unknown".into();r.evidence="interrupted".into();r.auto_started=Some(t-14_400);r.auto_no_progress=6;}assert!(auto_expired(&recovered.rows[0],t+26));assert!(recovered.fresh_prewrite_handoff(t+26,&recovered.rows[0]).is_some());let frozen=seal(&k,"fixture",&recovered).unwrap();for mode in ["no_consent","outbound","receipt","expired","changed_job"]{let mut denied=open(&k,"fixture",frozen.clone()).unwrap();let r=&mut denied.rows[0];match mode{"no_consent"=>r.decision=None,"outbound"=>r.operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"receipt"=>r.operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),"changed_job"=>r.operation_record.as_mut().unwrap().job=Some(json!({"Create":{"authoring":true,"title":"changed"}})),_=>{r.decision.as_mut().unwrap().approved_at=Some(t-4000);}}assert!(denied.restore_fresh_prewrite_handoff(t+26,&root,false).is_none(),"{mode}");}let queued=recovered.restore_fresh_prewrite_handoff(t+26,&root,false).unwrap();assert_eq!(queued.operation.as_deref(),Some(op));assert_eq!(queued.operation_record.as_ref().unwrap().prewrite_resumes,1);assert_eq!(queued.auto_started,Some(t-14_400));assert!(recovered.start_auto_search(t+26,&reference).is_none());assert_eq!(recovered.claim_fresh_prewrite_handoff(t+26,&reference).unwrap().1,op);let job=recovered.recover_operation(t+26,&root,op).unwrap();assert_eq!(recovered.stage_authoring_operation(t+26,op,&job),Some(root.clone()));assert!(recovered.stage_authoring_operation(t+26,"cccccccccccccccccccccccccccccccc",&job).is_none());let mut parked=open(&k,"fixture",seal(&k,"fixture",&recovered).unwrap()).unwrap();let save=parked.child(t+26,&root,"sam","save","Bewaar").unwrap();parked.change(t+26,&save,"running","work_started").unwrap();let desi=parked.child(t+26,&root,"ontwerp","design","Ontwerp").unwrap();let quality=parked.child(t+26,&root,"kwaliteit","quality","Controle").unwrap();let writer=parked.child(t+26,&root,"schrijven","write","Schrijf").unwrap();parked.change(t+26,&writer,"running","work_started").unwrap();let failed=parked.change(t+27,&writer,"failed","work_failed").unwrap();parked.change(t+27,&save,"unknown","interrupted").unwrap();parked.change(t+27,&root,"awaiting_daan","partial_result").unwrap();parked.operation_change(t+27,&root,op,"prewrite_failed",None).unwrap();assert_eq!(parked.authoring_format_recovery_candidate(t+28,&parked.rows[0]),Some((failed.reference.clone(),t+27)));let mut rebooted=open(&k,"fixture",seal(&k,"fixture",&parked).unwrap()).unwrap();for r in rebooted.rows.iter_mut().filter(|r|r.id==desi||r.id==quality){r.boot="fixture-prior-boot".into();}rebooted.recover(t+28);assert!(rebooted.rows.iter().filter(|r|r.id==desi||r.id==quality).all(|r|r.state=="unknown"&&r.evidence=="interrupted"));assert_eq!(rebooted.authoring_format_recovery_candidate(t+28,&rebooted.rows[0]),Some((failed.reference.clone(),t+27)));assert_eq!(rebooted.authoring_waiting_package_audit(&root).len(),2);let (reboot_row,reboot_history)=rebooted.restore_authoring_format_recovery(t+28,&root,&failed.reference,t+27).unwrap();assert_eq!(reboot_row.operation.as_deref(),Some(op));assert_eq!(reboot_history.len(),4);assert_eq!(rebooted.effective_children(&root).len(),1);assert!(parked.restore_authoring_format_recovery(t+28,&root,&failed.reference,t+26).is_none());let saved=seal(&k,"fixture",&parked).unwrap();for mode in ["quality_started","design_started","outbound","wrong_child","expired"]{let mut denied=open(&k,"fixture",saved.clone()).unwrap();match mode{"quality_started"=>{denied.change(t+28,&quality,"running","work_started").unwrap();},"design_started"=>{denied.change(t+28,&desi,"running","work_started").unwrap();},"outbound"=>denied.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"wrong_child"=>denied.rows.iter_mut().find(|r|r.id==author_child).unwrap().evidence="result_ready".into(),_=>denied.rows[0].decision.as_mut().unwrap().approved_at=Some(t-4000)}assert!(denied.restore_authoring_format_recovery(t+28,&root,&failed.reference,t+27).is_none(),"{mode}");}let (recovered_row,history)=parked.restore_authoring_format_recovery(t+28,&root,&failed.reference,t+27).unwrap();assert_eq!(recovered_row.operation.as_deref(),Some(op));assert_eq!(recovered_row.operation_record.as_ref().unwrap().authoring_format_resumes,1);assert_eq!(history.len(),4);assert_eq!(parked.effective_children(&root).len(),1);assert!(parked.restore_authoring_format_recovery(t+29,&root,&failed.reference,t+27).is_none());insufficient.result(t+12,&root,&corrected_child,"Werkelijke onderbouwing nog onvoldoende",true).unwrap();insufficient.change(t+12,&corrected_child,"awaiting_daan","partial_result").unwrap();insufficient.finish_cached_gap(t+13,&root,false).unwrap();assert!(!insufficient.official_hint_resume_eligible(t+14,&insufficient.rows[0]));assert!(!insufficient.cached_synthesis_eligible(t+14,&insufficient.rows[0]));
 v.result(t+4,&root,&next,"Nieuw geografisch bevestigd advies",false).unwrap();v.change(t+4,&next,"confirmed","result_ready").unwrap();let mut same=old.clone();if let crate::notes_voice::Job::Create{research_at,..}=&mut same{*research_at=Some((t+4)*1000)}assert!(v.store_prepared(t+4,&root,&next,&same).is_none());let corrected=crate::notes_voice::Job::Create{authoring:false,title:"Atlas Parks Benelux".into(),label:"Atlas".into(),subtitle:"Vergelijking".into(),blocks:vec![json!({"kind":"paragraph","text":"Nieuw fictief brongetrouw advies binnen Nederland en België."})],research_at:Some((t+4)*1000),media_context:None};v.store_prepared(t+4,&root,&next,&corrected).unwrap();assert!(v.finish_cached_gap(t+5,&root,true).unwrap().1);assert!(!v.targeted_discovery_eligible(t+5,&v.rows[0]));assert_eq!(v.memo_preview(t+5,&v.rows[0]).unwrap()["title"],"Atlas Parks Benelux");assert!(v.take_prepared(t+5,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_none());v.approve_output(t+5,&reference,&root,None,true,"native_ui").unwrap();assert!(v.take_prepared(t+5,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_some());
 let mut expired=open(&k,"fixture",fixture).unwrap();expired.prune(t+PREPARED_TTL+1);assert!(expired.rows[0].prepared.is_none());assert!(expired.targeted_discovery_eligible(t+PREPARED_TTL+1,&expired.rows[0]));assert!(expired.start_targeted_discovery(t+PREPARED_TTL+1,&reference,t+1).unwrap().1.retired_concept.unwrap().job.is_none());
}
#[test]fn current_prepared_memo_preview_is_read_only_exact_and_expires(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Fictief publiek onderzoek",None).unwrap();let reference=v.rows[0].reference.clone();v.save_initial_research(t,&root,ResearchIntent{mode:"web".into(),query:"Fictief onderzoek".into(),question:"Fictief publiek onderzoek".into(),memo:true,memo_create:false},false).unwrap();v.change(t,&root,"running","work_started").unwrap();let c=v.child(t,&root,"onderzoek","research","Fictief onderzoek").unwrap();v.change(t,&c,"running","work_started").unwrap();v.result(t,&root,&c,"Fictief bevestigd antwoord",false).unwrap();v.change(t,&c,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Fictief advies".into(),label:"Fictief".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Exact bewaard onderzoeksconcept."}),json!({"kind":"source","text":"Werkelijk gebruikte bron","url":"https://example.invalid/fixture"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&c,&job).unwrap();assert!(v.memo_preview(t,&v.rows[0]).is_none());v.change(t+1,&root,"awaiting_daan","partial_result").unwrap();let before=serde_json::to_value(&v).unwrap();let preview=v.memo_preview(t+2,&v.rows[0]).unwrap();assert_eq!(preview["status"],"prepared_draft");assert_eq!(preview["reference"],reference);assert_eq!(preview["updated"],t+1);assert_eq!(preview["expires_at"],t+PREPARED_TTL);assert_eq!(preview["partial"],false);assert_eq!(preview["blocks"][0]["text"],"Exact bewaard onderzoeksconcept.");assert!(preview["blocks"][1].get("url").is_none());assert_eq!(serde_json::to_value(&v).unwrap(),before);assert!(v.rows[0].operation.is_none());assert!(v.rows[0].decision.is_none());assert!(v.memo_preview(t+PREPARED_TTL,&v.rows[0]).is_none());assert!(v.memo_preview(t+2,&v.rows[1]).is_none());
 let k=[29;32];let fixture=seal(&k,"fixture",&v).unwrap();for mode in ["queued","claimed","revision_changed","remote","superseded_child"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();match mode{"queued"=>x.rows[0].auto_due=Some(t+2),"claimed"=>x.rows[0].auto_product_claimed=true,"revision_changed"=>x.rows[0].operation_record=Some(new_operation("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",t+2)),"remote"=>x.rows[0].origin="remote".into(),_=>{x.rows[0].prepared.as_mut().unwrap().child="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into();}}assert!(x.memo_preview(t+2,&x.rows[0]).is_none(),"{mode}");}
}
#[test]fn cached_only_repair_retires_never_sent_operation_and_requires_new_product_choice(){
 let t=1798675200;let mut v=Ledger::default();let query="fictieve verblijven reviews";let question="Welke is beste op basis van reviews?";assert!(crate::public_info::broad_comparison_scope("web",query,question));let root=v.add(t,"native","research",question,None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:query.into(),question:question.into(),memo:false,memo_create:false};v.save_initial_research(t,&root,intent,false).unwrap();v.change(t,&root,"running","work_started").unwrap();let scout=v.child(t,&root,"onderzoek","research",query).unwrap();v.change(t,&scout,"running","work_started").unwrap();v.result(t,&root,&scout,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&scout,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Fictieve verblijven".into(),label:"Fictief".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Onvoldoende oorspronkelijk concept."})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&scout,&job).unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();let click=t+1800;v.approve_output(click,&reference,&root,None,true,"native_ui").unwrap();let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";v.take_prepared(click,&reference,&root,op).unwrap();let save=v.child(click,&root,"sam","save","Gecontroleerde memo opslaan").unwrap();v.change(click,&save,"running","work_started").unwrap();v.change(click+1,&save,"unknown","interrupted").unwrap();v.change(click+1,&root,"awaiting_daan","partial_result").unwrap();v.operation_change(click+1,&root,op,"prewrite_failed",None).unwrap();v.restore_interrupted_memo_prewrite(click+2,&root).unwrap();v.claim_fresh_prewrite_handoff(click+2,&reference).unwrap();let save=v.child(click+2,&root,"sam","save","Gecontroleerde memo opslaan").unwrap();v.change(click+2,&save,"running","work_started").unwrap();let qc=v.child(click+2,&root,"kwaliteit","quality","Controle").unwrap();v.change(click+2,&qc,"running","work_started").unwrap();v.change(click+3,&qc,"failed","work_failed").unwrap();v.change(click+3,&save,"failed","work_failed").unwrap();v.change(click+3,&root,"failed","work_failed").unwrap();assert!(v.cached_memo_repair_eligible(click+4,&v.rows[0]));assert!(!v.cached_memo_requires_new_synthesis(click+4,&v.rows[0]));let k=[19;32];let fixture=seal(&k,"fixture",&v).unwrap();let mut timeout=open(&k,"fixture",fixture.clone()).unwrap();assert!(timeout.resume_terminal_memo_prewrite(click+4,&reference).is_some());let mut substantive=open(&k,"fixture",fixture.clone()).unwrap();record_terminal_quality_rejection_in(&mut substantive,&root,&qc,&["opdracht_onvolledig"]).unwrap();assert!(substantive.cached_memo_requires_new_synthesis(click+4,&substantive.rows[0]));assert!(substantive.resume_terminal_memo_prewrite(click+4,&reference).is_none());
 for negative in ["no_consent","outbound","receipt","no_prior_proof","no_scout","expired_source"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();let at=if negative=="expired_source"{t+RESEARCH_HORIZON+1}else{click+4};match negative{"no_consent"=>x.rows[0].decision=None,"outbound"=>x.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"receipt"=>x.rows[0].operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),"no_prior_proof"=>x.rows[0].operation_record.as_mut().unwrap().prewrite_resumes=0,"no_scout"=>x.rows.iter_mut().find(|r|r.id==scout).unwrap().result=None,_=>{}}assert!(x.start_cached_memo_repair(at,&reference).is_none(),"{negative}");}
 let mut expired=open(&k,"fixture",fixture).unwrap();let later=click+PREPARED_TTL+1;expired.prune(later);assert!(expired.rows[0].operation_record.as_ref().unwrap().job.is_none());let (retry,row,history,retired)=expired.start_cached_memo_repair(later,&reference).unwrap();assert_eq!(retired,op);assert_eq!(retry.root_id,root);assert_eq!(retry.query,query);assert_eq!(retry.question,question);assert!(row.operation.is_none());assert!(row.decision.is_none());assert!(row.prepared.is_none());assert!(row.retired_memo.as_ref().unwrap().job.is_none());assert!(expired.retired_operation(op));assert!(expired.add(later,"native","memo","Ongeldige herhaling",Some(op)).is_none());assert_eq!(history.len(),2);assert!(expired.start_cached_memo_repair(later,&reference).is_none());assert!(expired.start_auto_search(later,&reference).is_none());assert!(expired.retry_checked(&reference).is_err());
 let mut branch=open(&k,"fixture",seal(&k,"fixture",&expired).unwrap()).unwrap();let cached=branch.child(later,&root,"onderzoek","research",query).unwrap();branch.change(later,&cached,"running","work_started").unwrap();branch.result(later,&root,&cached,"Onvoldoende eerder bewaard bronbewijs",true).unwrap();branch.change(later,&cached,"awaiting_daan","partial_result").unwrap();branch.finish_cached_memo_repair(later,&root,false).unwrap();assert!(branch.cached_gap_eligible(later,&branch.rows[0]));let (r,_,end)=branch.start_cached_gap(later+1,&reference).unwrap();assert_eq!(r.root_id,root);assert_eq!(r.query,query);assert_eq!(end,later+1+14_400);assert!(branch.start_cached_gap(later+2,&reference).is_none());assert!(branch.retry_checked(&reference).is_err());assert!(branch.rows[0].operation.is_none());assert!(branch.rows[0].decision.is_none());let gap=branch.child(later+2,&root,"onderzoek","research",query).unwrap();assert_eq!(branch.rows.last().unwrap().retry_of.as_deref(),Some(cached.as_str()));branch.change(later+2,&gap,"running","work_started").unwrap();let mut interrupted=open(&k,"fixture",seal(&k,"fixture",&branch).unwrap()).unwrap();for r in &mut interrupted.rows{if r.id==root||r.id==gap{r.boot="old-process-boot".into();}}let resume= later+840;interrupted.recover(resume);assert_eq!(interrupted.rows[0].state,"unknown");assert_eq!(interrupted.effective_children(&root)[0].state,"unknown");assert!(interrupted.targeted_comparison_eligible(resume,&interrupted.rows[0]));let (r,_,same_deadline)=interrupted.start_targeted_comparison(resume,&reference).unwrap();assert_eq!(same_deadline,end);assert_eq!(r.root_id,root);assert_eq!(r.query,query);assert_eq!(interrupted.rows[0].cached_gap_attempts,2);assert_eq!(interrupted.rows[0].targeted_comparison_at,Some(resume));assert!(interrupted.start_cached_gap(resume,&reference).is_none());assert!(interrupted.start_targeted_comparison(resume,&reference).is_none());assert!(interrupted.retry_checked(&reference).is_err());assert!(interrupted.rows[0].decision.is_none());assert!(interrupted.rows[0].operation.is_none());let targeted=interrupted.child(resume,&root,"onderzoek","research",query).unwrap();assert_eq!(interrupted.rows.last().unwrap().retry_of.as_deref(),Some(gap.as_str()));assert_eq!(interrupted.effective_children(&root).len(),1);interrupted.change(resume,&targeted,"running","work_started").unwrap();interrupted.result(resume+1,&root,&targeted,"Gerichte vergelijking nog onvoldoende",true).unwrap();interrupted.change(resume+1,&targeted,"awaiting_daan","partial_result").unwrap();assert!(!interrupted.finish_cached_gap(resume+1,&root,false).unwrap().1);assert!(!interrupted.targeted_comparison_eligible(resume+2,&interrupted.rows[0]));branch.result(later+3,&root,&gap,"Nog steeds onvoldoende",true).unwrap();branch.change(later+3,&gap,"awaiting_daan","partial_result").unwrap();assert!(!branch.finish_cached_gap(later+3,&root,false).unwrap().1);assert!(!branch.cached_gap_eligible(later+4,&branch.rows[0]));assert!(branch.targeted_comparison_eligible(later+4,&branch.rows[0]));assert!(!branch.targeted_comparison_eligible(end,&branch.rows[0]));assert!(branch.rows[0].operation.is_none());assert!(branch.rows[0].decision.is_none());
 let next=expired.child(later,&root,"onderzoek","research",query).unwrap();assert_eq!(expired.rows.last().unwrap().retry_of.as_deref(),Some(scout.as_str()));assert_eq!(expired.effective_children(&root).len(),1);expired.change(later,&next,"running","work_started").unwrap();expired.result(later,&root,&next,"Nieuw lokaal bevestigd resultaat",false).unwrap();expired.change(later,&next,"confirmed","result_ready").unwrap();let corrected=crate::notes_voice::Job::Create{authoring:false,title:"Fictieve verblijven opnieuw beoordeeld".into(),label:"Fictief".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Nieuw brongetrouw concept."})],research_at:Some(later*1000),media_context:None};expired.store_prepared(later,&root,&next,&corrected).unwrap();assert!(expired.finish_cached_memo_repair(later,&root,true).unwrap().1);assert!(expired.queue_auto(later,&root).is_none());assert!(expired.take_prepared(later,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_none());expired.approve_output(later,&reference,&root,None,true,"native_ui").unwrap();assert!(expired.take_prepared(later,&reference,&root,op).is_none());assert!(expired.take_prepared(later,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_some());
}
#[test]fn explicit_terminal_memo_retry_preserves_bound_job_after_duplicate_cache_expiry(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:false,memo_create:false};v.save_initial_research(t,&root,intent,false).unwrap();v.change(t,&root,"running","work_started").unwrap();let scout=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&scout,"running","work_started").unwrap();v.result(t,&root,&scout,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&scout,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&scout,&job).unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();let clicked=t+1800;v.approve_output(clicked,&reference,&root,None,true,"native_ui").unwrap();let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";v.take_prepared(clicked,&reference,&root,op).unwrap();let save=v.child(clicked,&root,"sam","save","Gecontroleerde memo opslaan").unwrap();v.change(clicked,&save,"running","work_started").unwrap();v.change(clicked+1,&save,"unknown","interrupted").unwrap();v.change(clicked+1,&root,"awaiting_daan","partial_result").unwrap();v.operation_change(clicked+1,&root,op,"prewrite_failed",None).unwrap();v.restore_interrupted_memo_prewrite(clicked+2,&root).unwrap();v.claim_fresh_prewrite_handoff(clicked+2,&reference).unwrap();let save=v.child(clicked+2,&root,"sam","save","Gecontroleerde memo opslaan").unwrap();v.change(clicked+2,&save,"running","work_started").unwrap();let qc=v.child(clicked+2,&root,"kwaliteit","quality","Controle").unwrap();v.change(clicked+2,&qc,"running","work_started").unwrap();let writer=v.child(clicked+2,&root,"schrijven","write","Schrijf").unwrap();v.change(clicked+2,&writer,"running","work_started").unwrap();v.optional_fallback(clicked+3,&root,&writer,"writer_unavailable").unwrap();let designer=v.child(clicked+2,&root,"ontwerp","design","Ontwerp").unwrap();v.change(clicked+2,&designer,"running","work_started").unwrap();v.change(clicked+3,&designer,"confirmed","result_ready").unwrap();let later=t+PREPARED_TTL+1;v.change(later,&qc,"failed","work_failed").unwrap();v.change(later,&save,"failed","work_failed").unwrap();v.change(later,&root,"failed","work_failed").unwrap();v.prune(later);assert!(v.rows[0].prepared.is_none());assert_eq!(v.rows[0].operation_record.as_ref().unwrap().prewrite_resumes,1);assert!(v.terminal_memo_prewrite_eligible(later,&v.rows[0]));let k=[18;32];let fixture=seal(&k,"fixture",&v).unwrap();
 for negative in ["no_prior_proof","no_consent","outbound","receipt","expired_job","no_scout","unsafe_fallback","not_terminal"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();match negative{"no_prior_proof"=>x.rows[0].operation_record.as_mut().unwrap().prewrite_resumes=0,"no_consent"=>x.rows[0].decision=None,"outbound"=>x.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"receipt"=>x.rows[0].operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),"expired_job"=>x.rows[0].operation_record.as_mut().unwrap().job_at=Some(t),"no_scout"=>x.rows.iter_mut().find(|r|r.id==scout).unwrap().result=None,"unsafe_fallback"=>x.rows.iter_mut().find(|r|r.id==writer).unwrap().limitation=Some("style_unconfirmed".into()),_=>x.rows[0].state="running".into()}assert!(x.resume_terminal_memo_prewrite(later,&reference).is_none(),"{negative}");}
 let (_,history)=v.resume_terminal_memo_prewrite(later+1,&reference).unwrap();assert!(history.iter().any(|r|r.id==writer&&r.state=="failed"&&r.evidence=="authorized_fallback"&&r.limitation.as_deref()==Some("superseded_before_write")));assert!(v.rows[0].prepared.is_none());assert_eq!(v.rows[0].operation.as_deref(),Some(op));assert_eq!(v.rows[0].operation_record.as_ref().unwrap().prewrite_resumes,2);assert_eq!(v.effective_children(&root).len(),1);assert_eq!(v.effective_children(&root)[0].id,scout);assert!(v.start_auto_search(later+1,&reference).is_none());assert_eq!(v.claim_fresh_prewrite_handoff(later+1,&reference).unwrap().1,op);assert_eq!(serde_json::to_value(v.recover_operation(later+1,&root,op).unwrap()).unwrap(),serde_json::to_value(job).unwrap());assert!(v.resume_terminal_memo_prewrite(later+1,&reference).is_none());assert!(v.claim_fresh_prewrite_handoff(later+1,&reference).is_none());
}
#[test]fn interrupted_memo_keeps_operation_and_scout_but_recreates_volatile_packages(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};v.save_initial_research(t,&root,intent,true).unwrap();v.change(t,&root,"running","work_started").unwrap();let scout=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&scout,"running","work_started").unwrap();v.result(t,&root,&scout,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&scout,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&scout,&job).unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";v.take_prepared(t,&reference,&root,op).unwrap();let save=v.child(t,&root,"sam","save","Gecontroleerde memo opslaan").unwrap();v.change(t,&save,"running","work_started").unwrap();let q=v.child(t,&root,"kwaliteit","quality","Controle").unwrap();let d=v.child(t,&root,"ontwerp","design","Ontwerp").unwrap();let w=v.child(t,&root,"schrijven","write","Schrijf").unwrap();v.gate(t,&root,"plan","scope_agreed").unwrap();v.change(t,&w,"running","work_started").unwrap();v.change(t,&w,"confirmed","result_ready").unwrap();v.gate(t,&root,"midpoint","handoff_verified").unwrap();v.change(t,&d,"running","work_started").unwrap();v.change(t+14,&save,"unknown","interrupted").unwrap();v.change(t+14,&root,"awaiting_daan","partial_result").unwrap();v.operation_change(t+14,&root,op,"prewrite_failed",None).unwrap();v.rows[0].decision.as_mut().unwrap().approval_evidence=Some("native_ui".into());v.rows[0].decision.as_mut().unwrap().approved_at=Some(t+1);v.rows[0].auto_started=Some(t-RESEARCH_HORIZON);v.rows[0].auto_attempts=99;v.rows[0].auto_no_progress=6;assert!(auto_expired(&v.rows[0],t+15));let k=[17;32];let fixture=seal(&k,"fixture",&v).unwrap();
 for negative in ["no_consent","outbound","receipt","different_job","no_interruption","quality_pending","stale_choice","max_retries"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();match negative{"no_consent"=>x.rows[0].decision=None,"outbound"=>x.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"receipt"=>x.rows[0].operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),"different_job"=>x.rows[0].operation_record.as_mut().unwrap().job=Some(json!({"Create":{"title":"Changed"}})),"no_interruption"=>x.rows.iter_mut().find(|r|r.id==save).unwrap().state="running".into(),"quality_pending"=>x.rows.iter_mut().find(|r|r.id==q).unwrap().state="awaiting_daan".into(),"stale_choice"=>x.rows[0].decision.as_mut().unwrap().approved_at=Some(t-PREPARED_TTL),_=>x.rows[0].operation_record.as_mut().unwrap().prewrite_resumes=3}assert!(x.restore_interrupted_memo_prewrite(t+15,&root).is_none(),"{negative}");}
 let (row,history)=v.restore_interrupted_memo_prewrite(t+15,&root).unwrap();assert_eq!(row.operation.as_deref(),Some(op));assert_eq!(row.operation_record.as_ref().unwrap().prewrite_resumes,1);assert_eq!(row.auto_due,Some(t+15));assert_eq!(row.auto_started,Some(t-RESEARCH_HORIZON));assert_eq!(row.auto_attempts,99);assert_eq!(row.auto_no_progress,6);assert!(auto_expired(&row,t+15));assert!(v.auto_eligible(&row,t+15));assert!(v.expire_auto(t+15,&root).is_none());let blob=seal(&k,"fixture",&v).unwrap();let mut stale=open(&k,"fixture",blob).unwrap();let after=t+PREPARED_TTL+2;assert!(stale.queued_prewrite_expired(after,&stale.rows[0]));assert!(stale.claim_fresh_prewrite_handoff(after,&reference).is_none());assert!(stale.expire_auto(after,&root).is_some());assert_eq!(stale.rows[0].state,"failed");assert_eq!(history.len(),4);assert!(history.iter().any(|r|r.id==w&&r.state=="confirmed"&&r.limitation.as_deref()==Some("superseded_before_write")));assert!(history.iter().any(|r|r.id==d&&r.state=="unknown"&&r.evidence=="interrupted"));assert_eq!(v.effective_children(&root).len(),1);assert_eq!(v.effective_children(&root)[0].id,scout);assert!(row.gates.is_empty());assert!(v.start_auto_search(t+15,&reference).is_none());assert!(v.restore_interrupted_memo_prewrite(t+15,&root).is_none());assert_eq!(v.claim_fresh_prewrite_handoff(t+15,&reference).unwrap().1,op);assert_eq!(serde_json::to_value(v.recover_operation(t+15,&root,op).unwrap()).unwrap(),serde_json::to_value(job).unwrap());assert!(v.claim_fresh_prewrite_handoff(t+15,&reference).is_none());
}
#[test]fn interrupted_legacy_memo_choice_uses_same_confirmed_retained_product(){
 let t=now().saturating_sub(5);let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:false,memo_create:false};v.save_initial_research(t,&root,intent,false).unwrap();v.change(t,&root,"running","work_started").unwrap();let child=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&child,"running","work_started").unwrap();v.result(t,&root,&child,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&child,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&child,&job).unwrap();v.rows[0].boot="old-process".into();let k=[16;32];let fixture=seal(&k,"fixture",&v).unwrap();let mut v=open(&k,"fixture",fixture.clone()).unwrap();v.recover(t+5);
 assert_eq!(v.exact_interrupted_product_reason(t+5,&v.rows[0],false),"memo_intent_missing");assert!(v.legacy_completed_memo_choice(t+5,&v.rows[0]));let (waiting,queued)=v.restore_legacy_completed_memo_choice(t+5,&root).unwrap();assert!(!queued);assert!(waiting.decision.is_none());assert_eq!(waiting.state,"awaiting_daan");assert!(waiting.auto_due.is_none());assert!(!waiting.research.as_ref().unwrap().memo_create);assert_eq!(row_value(&v,&v.rows[0])["can_prepare_memo"],true);assert!(v.take_prepared(t+5,&reference,&root,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").is_none());assert!(v.approve_output(t+5,&reference,&root,None,true,"native_ui").is_some());let (actual,partial,_,_)=v.take_prepared(t+5,&reference,&root,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").unwrap();assert!(!partial);assert_eq!(serde_json::to_value(actual).unwrap(),serde_json::to_value(&job).unwrap());assert_eq!(v.effective_children(&root).len(),1);assert!(v.take_prepared(t+5,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_none());
 let mut approved=open(&k,"fixture",fixture.clone()).unwrap();approved.recover(t+5);let mut decision=new_output_decision(t).unwrap();decision.phase="approved".into();decision.approved_action=Some("memo".into());decision.approval_evidence=Some("initial_native".into());decision.approved_at=Some(t);let id=decision.id.clone();approved.rows[0].decision=Some(decision.clone());let (row,queued)=approved.restore_legacy_completed_memo_choice(t+5,&root).unwrap();assert!(queued);assert_eq!(row.auto_due,Some(t+5));assert_eq!(row.decision.unwrap().id,id);assert!(approved.start_auto_search(t+5,&reference).is_none());approved.claim_auto_product(t+5,&reference).unwrap();assert!(approved.take_prepared(t+5,&reference,&root,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").is_some());
 for negative in ["no_prepared","expired_prepared","partial","bound","spoken","claimed"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();x.recover(t+5);match negative{"no_prepared"=>x.rows[0].prepared=None,"expired_prepared"=>x.rows[0].prepared.as_mut().unwrap().stored=t-PREPARED_TTL,"partial"=>{x.rows[0].prepared.as_mut().unwrap().partial=true;x.rows[1].result.as_mut().unwrap().partial=true},"bound"=>x.rows[0].operation=Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into()),"spoken"=>{let mut d=decision.clone();d.approved_action=Some("spoken".into());x.rows[0].decision=Some(d)},_=>{let mut d=decision.clone();d.phase="claimed".into();x.rows[0].decision=Some(d)}}assert!(x.restore_legacy_completed_memo_choice(t+5,&root).is_none(),"{negative}");if negative=="no_prepared"{assert_eq!(x.exact_interrupted_product_reason(t+5,&x.rows[0],false),"prepared_missing");}}
}
#[test]fn exact_interrupted_complete_product_recovers_without_automatic_history(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};v.save_initial_research(t,&root,intent,true).unwrap();v.change(t,&root,"running","work_started").unwrap();let child=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&child,"running","work_started").unwrap();v.result(t,&root,&child,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&child,"confirmed","result_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&child,&job).unwrap();v.rows[0].boot="old-process".into();let k=[15;32];let fixture=seal(&k,"fixture",&v).unwrap();let mut v=open(&k,"fixture",fixture.clone()).unwrap();v.recover(t+5);assert!(v.rows[0].auto_started.is_none());assert_eq!(v.rows[0].auto_attempts,0);assert!(!v.interrupted_product_eligible(t+5,&v.rows[0],false));
 for negative in ["no_consent","missing_intent","bound","partial","expired"]{let mut x=open(&k,"fixture",fixture.clone()).unwrap();x.recover(t+5);match negative{"no_consent"=>x.rows[0].decision=None,"missing_intent"=>x.rows[0].research.as_mut().unwrap().memo_create=false,"bound"=>x.rows[0].operation=Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into()),"partial"=>{x.rows[0].prepared.as_mut().unwrap().partial=true;x.rows[1].result.as_mut().unwrap().partial=true},_=>x.rows[0].auto_started=Some(t-RESEARCH_HORIZON)}assert_ne!(x.exact_interrupted_product_reason(t+5,&x.rows[0],false),"ready","{negative}");assert!(x.restore_exact_interrupted_product(t+5,&root,false).is_none());}
 assert_eq!(v.exact_interrupted_product_reason(t+5,&v.rows[0],false),"ready");let restored=v.restore_exact_interrupted_product(t+5,&root,false).unwrap();assert_eq!(restored.auto_started,Some(t));assert_eq!(restored.auto_due,Some(t+5));assert!(v.restore_exact_interrupted_product(t+5,&root,false).is_none());assert!(v.start_auto_search(t+5,&reference).is_none());v.claim_auto_product(t+5,&reference).unwrap();let (actual,partial,_,_)=v.take_prepared(t+5,&reference,&root,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").unwrap();assert!(!partial);assert_eq!(serde_json::to_value(actual).unwrap(),serde_json::to_value(job).unwrap());assert_eq!(v.effective_children(&root).len(),1);assert!(v.take_prepared(t+5,&reference,&root,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").is_none());
}
#[test]fn interrupted_product_claim_restores_only_before_operation_and_within_budget(){
 let t=1798675200;let mut v=Ledger::default();
 let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let reference=v.rows[0].reference.clone();
 let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};v.save_initial_research(t,&root,intent,true).unwrap();v.change(t,&root,"running","work_started").unwrap();
 let child=v.child(t,&root,"onderzoek","research","Maan").unwrap();v.change(t,&child,"running","work_started").unwrap();v.result(t,&root,&child,"Fictief geverifieerd resultaat",false).unwrap();v.change(t,&child,"confirmed","result_ready").unwrap();
 let job=crate::notes_voice::Job::Create{authoring:false,title:"Maan".into(),label:"Maan".into(),subtitle:"Onderzoek".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};
 v.store_prepared(t,&root,&child,&job).unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();v.queue_auto(t,&root).unwrap();assert!(v.restore_interrupted_product(t,&root,false).is_none());
 v.claim_auto_product(t+60,&reference).unwrap();assert!(v.rows[0].auto_product_claimed);let k=[7;32];let bytes=seal(&k,"fixture",&v).unwrap();
 let mut before_queue=open(&k,"fixture",bytes.clone()).unwrap();before_queue.rows[0].auto_product_claimed=false;before_queue.rows[0].state="running".into();before_queue.rows[0].boot="fixture-previous-process".into();
 let pre=seal(&k,"fixture",&before_queue).unwrap();let mut before_queue=open(&k,"fixture",pre).unwrap();before_queue.recover(t+61);
 assert_eq!(before_queue.rows[0].state,"unknown");before_queue.restore_interrupted_product(t+61,&root,false).unwrap();assert!(before_queue.prepared_valid(t+61,&before_queue.rows[0]).is_some());
 let mut v=open(&k,"fixture",bytes.clone()).unwrap();v.recover(t+61);let row=v.restore_interrupted_product(t+61,&root,false).unwrap();assert_eq!(row.auto_due,Some(t+241));assert_eq!(row.auto_attempts,1);assert_eq!(row.auto_started,Some(t));
 assert!(v.restore_interrupted_product(t+62,&root,false).is_none());v.claim_auto_product(t+241,&reference).unwrap();
 let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";let (actual,_,_,_)=v.take_prepared(t+241,&reference,&root,op).unwrap();assert_eq!(serde_json::to_value(actual).unwrap(),serde_json::to_value(job).unwrap());assert!(v.restore_interrupted_product(t+242,&root,false).is_none());
 let mut expired=open(&k,"fixture",bytes).unwrap();let after=t+PREPARED_TTL+1;expired.prune(after);assert!(expired.rows[0].prepared.is_none());
 expired.restore_interrupted_product(after,&root,false).unwrap();expired.start_auto_search(after+180,&reference).unwrap();
 expired.child(after+180,&root,"onderzoek","research","Maan").unwrap();assert!(!expired.rows[0].auto_product_claimed);assert_eq!(expired.rows.last().unwrap().retry_of.as_deref(),Some(child.as_str()));
}
#[test]fn failed_public_research_can_retry_but_a_bound_write_cannot(){
 let t=1798675200;let mut ledger=Ledger::default();
 let root=ledger.add(t,"native","research","Openbare feiten over de maan",None).unwrap();
 let reference=ledger.rows[0].reference.clone();
 ledger.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"maan".into(),question:"Openbare feiten over de maan".into(),memo:false,memo_create:false});
 ledger.change(t,&root,"running","work_started").unwrap();
 let scout=ledger.child(t,&root,"onderzoek","research","Openbare bron").unwrap();
 ledger.change(t,&scout,"running","work_started").unwrap();
 ledger.change(t,&scout,"failed","work_failed").unwrap();
 ledger.change(t,&root,"failed","work_failed").unwrap();
 ledger.rows[0].operation_record=Some(new_operation("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",t));
 assert!(ledger.start_research_retry(t+1,&reference).is_none());
 ledger.rows[0].operation_record=None;
 let (_,r,_,_)=ledger.start_research_retry(t+1,&reference).unwrap();
 assert_eq!(r.reference,reference);assert_eq!(r.state,"running");
 assert!(ledger.start_research_retry(t+1,&reference).is_none());
}
#[test]fn stopped_memo_retries_on_same_root_without_reusing_an_old_write(){
 let t=1798675200;let mut ledger=Ledger::default();
 let root=ledger.add(t,"native","research","Recept voor oliebollen",None).unwrap();
 let index=ledger.rows.len()-1;let reference=ledger.rows[index].reference.clone();
 ledger.rows[index].research=Some(ResearchIntent{mode:"web".into(),query:"recept oliebollen".into(),question:"Vind een oliebollenrecept".into(),memo:true,memo_create:true});
 ledger.change(t,&root,"running","work_started").unwrap();
 let scout=ledger.child(t,&root,"onderzoek","research","Kookboek").unwrap();
 ledger.change(t,&scout,"running","work_started").unwrap();
 ledger.result(t,&root,&scout,"Een bewaarde deelbevinding",true).unwrap();
 ledger.change(t,&scout,"awaiting_daan","partial_result").unwrap();
 ledger.change(t,&scout,"confirmed","user_accepted").unwrap();
 let save=ledger.child(t,&root,"sam","save","Memo opslaan").unwrap();
 let quality=ledger.child(t,&root,"kwaliteit","quality","Kwaliteitscontrole").unwrap();
 ledger.change(t,&save,"awaiting_daan","partial_result").unwrap();
 ledger.change(t,&quality,"awaiting_daan","partial_result").unwrap();
 ledger.change(t,&root,"awaiting_daan","partial_result").unwrap();
 let op="abcdefabcdefabcdefabcdefabcdefab";
 let mut record=new_operation(op,t);
 let job=crate::notes_voice::Job::Create{authoring:false,title:"Oliebollen".into(),label:"Oliebollen".into(),subtitle:"Recept".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief"})],research_at:Some(t),media_context:None};
 record.job=Some(serde_json::to_value(job).unwrap());
 ledger.rows[index].operation=Some(op.into());ledger.rows[index].operation_record=Some(record.clone());
 let mut decision=new_output_decision(t).unwrap();decision.approved_action=Some("memo".into());decision.phase="claimed".into();decision.approved_at=Some(t);ledger.rows[index].decision=Some(decision);
 for phase in ["dispatched","unknown","verified"]{
  ledger.rows[index].operation_record.as_mut().unwrap().phase=phase.into();
  assert!(ledger.start_research_retry(t+1,&reference).is_none());
 }
 ledger.rows[index].operation_record=Some(record);
 ledger.rows[index].operation_record.as_mut().unwrap().phase="prewrite_failed".into();
 ledger.rows[index].operation_record.as_mut().unwrap().outbound=Some(json!({"blocks":[]}));
 assert!(ledger.start_research_retry(t+1,&reference).is_none());
 ledger.rows[index].operation_record.as_mut().unwrap().outbound=None;
 ledger.queue_auto(t+1,&root).unwrap();assert!(ledger.start_auto_search(t+60,&reference).is_none());
 let (retry,row,history,retired)=ledger.start_auto_search(t+61,&reference).unwrap();assert_eq!(row.auto_attempts,1);
 assert_eq!(retry.root_id,root);assert_eq!(row.reference,reference);
 assert_eq!(retired.as_deref(),Some(op));assert_eq!(history.len(),2);assert!(row.operation.is_none());
 let next=ledger.child(t+61,&root,"onderzoek","research","Betere kookboekbron").unwrap();
 assert_eq!(ledger.effective_children(&root)[0].id,next);
 assert_eq!(ledger.rows.iter().find(|r|r.id==next).unwrap().retry_of.as_deref(),Some(scout.as_str()));
}
#[test]fn safe_retry_missing_partial_receipt_does_not_accept_missing_result(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();let reference=v.rows[0].reference.clone();assert!(v.rows[1].result.is_none());assert!(v.retry_checked(&reference).is_ok());assert!(v.authorize_output_later(t,&reference,&a,true).is_some());assert!(v.bind_partial_fresh(t,&a,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").is_none());v.change(t,&a,"running","work_started").unwrap();v.rows[0].evidence="research_retry".into();let c2=v.child(t,&a,"onderzoek","research","Maan").unwrap();assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(c.as_str()));assert_eq!(v.rows[1].state,"awaiting_daan");assert!(v.change(t,&a,"confirmed","feedback_delivered").is_none());assert_ne!(c,c2);}

#[test]fn terminal_quality_rejection_is_exact_not_generic_failure(){
 let t=1_798_900_000;let mut v=Ledger::default();let root=v.add(t,"native","research","Fictief onderzoek",None).unwrap();v.change(t,&root,"running","work_started").unwrap();let child=v.child(t,&root,"kwaliteit","quality","Fictieve eindcontrole").unwrap();v.change(t,&child,"running","work_started").unwrap();
 v.change(t+1,&child,"failed","work_failed").unwrap();v.change(t+1,&root,"failed","work_failed").unwrap();
 assert!(!v.rows.iter().any(|r|quality_rejection_meta(&v,r)));
 assert!(record_terminal_quality_rejection_in(&mut v,&root,&child,&["model_niet_beschikbaar"]).is_none());assert!(record_terminal_quality_rejection_in(&mut v,&root,&child,&["bron_onvoldoende","model_niet_beschikbaar"]).is_none());
 assert!(record_terminal_quality_rejection_in(&mut v,&root,&child,&["bron_onvoldoende"]).is_some());assert!(v.rows.iter().all(|r|quality_rejection_meta(&v,r)));
 v.rows.iter_mut().find(|r|r.id==root).unwrap().updated=t+2;assert!(!quality_rejection_meta(&v,v.rows.iter().find(|r|r.id==root).unwrap()));assert!(quality_rejection_meta(&v,v.rows.iter().find(|r|r.id==child).unwrap()));
}
#[test]fn technical_quality_blocker_is_not_owner_attention(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Fictieve memo",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"kwaliteit","quality","Fictieve eindcontrole").unwrap();v.change(t,&c,"running","work_started").unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();
 let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";let mut record=new_operation(op,t);record.phase="verified".into();record.provider_id=Some("fixture-doc".into());record.revision=Some("fixture-revision".into());v.rows[0].operation=Some(op.into());v.rows[0].operation_record=Some(record);
 assert_eq!(pending_reason(&v,&v.rows[0]),Some("awaiting_qa"));assert_eq!(decision_question(&v,&v.rows[0]),None);assert!(awaiting_refs(&v).is_empty());
}
#[test]fn visual_attention_refs_distinguish_new_pending_root(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Fictieve vraag",None).unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();
 assert!(awaiting_refs(&v).is_empty());assert_eq!(pending_reason(&v,&v.rows[0]),Some("awaiting_evidence"));assert_eq!(row_value(&v,&v.rows[0])["decisionQuestion"],Value::Null);
 let ar=v.rows[0].reference.clone();let d=v.offer_output(t,&a,&ar).unwrap();let first=awaiting_refs(&v);assert_eq!(first,vec![ar.clone()]);let q=decision_question(&v,&v.rows[0]);assert_eq!(q.as_deref(),Some("Wil je een memo met briefje of een mondeling antwoord?"));v.output_heard(t+1,&a,&d.id).unwrap();assert_eq!(awaiting_refs(&v),first);
 let b=v.add(t,"native","research","Andere fictieve vraag",None).unwrap();v.change(t,&b,"awaiting_daan","partial_result").unwrap();let br=v.rows[1].reference.clone();v.offer_output(t,&b,&br).unwrap();let both=awaiting_refs(&v);assert_eq!(both,vec![ar,br.clone()]);v.change(t,&a,"cancelled","user_cancelled").unwrap();assert_eq!(awaiting_refs(&v),vec![br]);
 let blob=seal(&[7;32],"owner-fixture",&v).unwrap();let mut v=open(&[7;32],"owner-fixture",blob).unwrap();assert_eq!(awaiting_refs(&v).len(),1);v.rows[1].decision.as_mut().unwrap().approved_action=Some("memo".into());v.rows[1].decision.as_mut().unwrap().phase="approved".into();assert!(awaiting_refs(&v).is_empty());
}


#[test]fn zero_child_retry_requires_stored_typed_public_intent(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.change(t,&a,"running","work_started").unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();let reference=v.rows[0].reference.clone();assert_eq!(v.retry_checked(&reference).err(),Some("retry_unstarted_intent_missing"));v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:false,memo_create:false});assert!(v.retry_checked(&reference).is_ok());v.rows[0].operation=Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into());assert_eq!(v.retry_checked(&reference).err(),Some("retry_operation_bound"));}

#[test]fn authored_qc_failure_preview_and_corrected_revision_are_read_only_and_exact(){
 let t=1798675200;let mut v=Ledger::default();let question="Vergelijk de fictieve modellen voor een volwassen bezoeker";let root=v.add(t,"native","research",question,None).unwrap();let reference=v.rows[0].reference.clone();v.save_initial_research(t,&root,ResearchIntent{mode:"web".into(),query:"Fictieve modellen".into(),question:question.into(),memo:false,memo_create:false},false).unwrap();v.change(t,&root,"running","work_started").unwrap();let scout=v.child(t,&root,"onderzoek","research","Vergelijking").unwrap();v.change(t,&scout,"running","work_started").unwrap();v.result(t,&root,&scout,"Bewaarde geverifieerde bronbundel",false).unwrap();v.change(t,&scout,"confirmed","evidence_ready").unwrap();let source=vec![json!({"kind":"heading","text":"Onderbouwing"}),json!({"kind":"paragraph","text":"Optie A heeft een fictieve score van 84%; optie B heeft 78% [1]."}),json!({"kind":"source","text":"[1] Fictieve vergelijking","url":"https://atlas.example/"})];let job=crate::notes_voice::Job::Create{authoring:true,title:"Fictieve modellen".into(),label:"Modellen".into(),subtitle:"Vergelijking".into(),blocks:source.clone(),research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&scout,&job).unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();let approval=t+10;v.approve_output(approval,&reference,&root,None,true,"native_ui").unwrap();let op="eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";v.take_prepared(approval,&reference,&root,op).unwrap();let title="Keuze uit fictieve modellen";let body=vec![json!({"kind":"paragraph","text":"De bron vermeldt voor optie A een fictieve score van 84% [1]. Dat is een uitgangspunt voor de afweging, maar de werkelijke voorkeur van een bezoeker hangt ook af van de gewenste ervaring."}),json!({"kind":"heading","text":"Afweging"}),json!({"kind":"paragraph","text":"Optie B heeft volgens dezelfde bron een fictieve score van 78% [1]. De cijfers zeggen niet alles over andere voorzieningen of de actuele beschikbaarheid. Een keuze moet die ontbrekende criteria meewegen."})];assert!(crate::memo_writer::authored_prefix_valid(question,&source,title,&body));let c=crate::memo_writer::AuthoringCheckpoint{scope_digest:"a".repeat(64),revision:1,title:Some(title.into()),blocks:body.clone(),finished:true};assert!(v.save_authoring_checkpoint(approval+1,op,0,&c).is_some());let unit=crate::memo_quality::AuthoredUnitReceipt{scope_digest:c.scope_digest.clone(),key:"f".repeat(64),kind:"fact".into(),outcome:"pass".into(),anchor:"none".into(),reason:"Fictief feit bevestigd.".into()};assert!(v.authoring_unit_reviews(approval+1,op).unwrap().is_empty());assert!(v.save_authoring_unit_review(approval+1,op,&unit).is_some());assert!(v.save_authoring_unit_review(approval+1,op,&unit).is_some());assert_eq!(v.authoring_unit_reviews(approval+1,op).unwrap(),&[unit.clone()]);let mut other=unit.clone();other.scope_digest="c".repeat(64);assert!(v.save_authoring_unit_review(approval+1,op,&other).is_none());other=unit.clone();other.reason="Ander resultaat onder dezelfde sleutel.".into();assert!(v.save_authoring_unit_review(approval+1,op,&other).is_none());other=unit.clone();other.outcome="reject".into();assert!(v.save_authoring_unit_review(approval+1,op,&other).is_none());assert!(v.save_authoring_unit_review(approval+PREPARED_TTL+1,op,&unit).is_none());assert!(v.save_authoring_unit_review(approval+1,"00000000000000000000000000000000",&unit).is_none());let objection=crate::memo_quality::AuthoredObjection{code:"opdracht_onvolledig".into(),block_index:-1,quote:"voor een volwassen bezoeker".into(),reason:"Licht duidelijker toe hoe de aanbeveling aansluit bij de bezoeker.".into(),source_index:-1,source_quote:String::new()};let review=crate::memo_writer::AuthoringReviewRecord{scope_digest:c.scope_digest.clone(),base_revision:c.revision,revision:0,draft_digest:authoring_draft_digest(&c.scope_digest,c.revision,0,title,&body).unwrap(),design_digest:"b".repeat(64),state:"rejected".into(),codes:vec!["opdracht_onvolledig".into()],objections:vec![objection]};assert!(v.save_authoring_review(approval+2,op,&review).is_some());assert!(v.save_authoring_review(approval+3,op,&review).is_some());assert_eq!(v.rows[0].operation_record.as_ref().unwrap().authoring_reviews.len(),2);let mut invalid=review.clone();invalid.objections[0].quote="Afwezige, verzonnen ankertekst".into();assert!(v.save_authoring_review(approval+3,op,&invalid).is_none());
 let fail=|v:&mut Ledger,at:u64|{let save=v.child(at,&root,"sam","save","Bewaar").unwrap();v.change(at,&save,"running","work_started").unwrap();let writer=v.child(at,&root,"schrijven","write","Schrijf").unwrap();v.change(at,&writer,"running","work_started").unwrap();v.change(at,&writer,"confirmed","result_ready").unwrap();let designer=v.child(at,&root,"ontwerp","design","Ontwerp").unwrap();v.change(at,&designer,"running","work_started").unwrap();v.change(at,&designer,"confirmed","result_ready").unwrap();let qc=v.child(at,&root,"kwaliteit","quality","Controle").unwrap();v.change(at,&qc,"running","work_started").unwrap();v.change(at+1,&qc,"failed","work_failed").unwrap();v.change(at+1,&save,"failed","work_failed").unwrap();v.change(at+1,&root,"failed","work_failed").unwrap();v.operation_change(at+1,&root,op,"prewrite_failed",None).unwrap();};let mut original=serde_json::from_value::<Ledger>(serde_json::to_value(&v).unwrap()).unwrap();fail(&mut original,approval+4);let before=serde_json::to_value(&original).unwrap();let preview=original.authoring_checkpoint_preview(approval+6,&reference,original.rows[0].updated).unwrap();assert_eq!(preview["correction_revision"],0);assert_eq!(preview["editorial_approved"],false);assert_eq!(preview["body"],json!(body));assert_eq!(preview["last_review"]["state"],"rejected");assert_eq!(serde_json::to_value(&original).unwrap(),before);assert!(!preview.to_string().contains(&c.scope_digest));assert!(original.authoring_checkpoint_preview(approval+6,&reference,original.rows[0].updated-1).is_none());
 let mut revised_body=body.clone();revised_body[2]["text"]=json!("Voor een volwassen bezoeker is optie B met 78% [1] een alternatief binnen deze beperkte vergelijking. De persoonlijke voorkeur en overige voorzieningen zijn niet volledig bevestigd. Vergelijk die vooraf met de gewenste ervaring.");let revised=crate::memo_writer::AuthoringRevision{scope_digest:c.scope_digest.clone(),base_revision:c.revision,revision:1,title:title.into(),blocks:revised_body.clone()};assert!(crate::memo_writer::authored_prefix_valid(question,&source,title,&revised_body));let mut wrong=revised.clone();wrong.scope_digest="c".repeat(64);assert!(v.save_authoring_revision(approval+4,op,0,&wrong).is_none());wrong=revised.clone();wrong.blocks[2]["text"]=json!("Een verzonnen score van 99% [1].");assert!(v.save_authoring_revision(approval+4,op,0,&wrong).is_none());assert!(v.save_authoring_revision(approval+4,op,0,&revised).is_some());assert_eq!(v.authoring_unit_reviews(approval+4,op).unwrap(),&[unit.clone()]);assert!(v.save_authoring_revision(approval+4,op,0,&revised).is_none());assert!(v.save_authoring_review(approval+4,op,&review).is_none());let unavailable=crate::memo_writer::AuthoringReviewRecord{scope_digest:c.scope_digest.clone(),base_revision:c.revision,revision:1,draft_digest:authoring_draft_digest(&c.scope_digest,c.revision,1,title,&revised_body).unwrap(),design_digest:"b".repeat(64),state:"unavailable".into(),codes:vec!["model_niet_beschikbaar".into()],objections:vec![]};assert!(v.save_authoring_review(approval+5,op,&unavailable).is_some());fail(&mut v,approval+6);let t2=approval+8;let updated=v.rows[0].updated;let before=serde_json::to_value(&v).unwrap();let preview=v.authoring_checkpoint_preview(t2,&reference,updated).unwrap();assert_eq!(preview["correction_revision"],1);assert_eq!(preview["body"],json!(revised_body));assert_eq!(preview["source_evidence"],json!(source));assert_eq!(preview["last_review"]["state"],"unavailable");assert_eq!(serde_json::to_value(&v).unwrap(),before);assert_eq!(v.rows[0].operation_record.as_ref().unwrap().authoring_checkpoint.as_ref(),Some(&c));assert!(v.authoring_reauthorize_eligible(t2,&v.rows[0]));assert!(!v.terminal_memo_prewrite_eligible(t2,&v.rows[0]));let k=[31;32];let sealed=seal(&k,"fixture",&v).unwrap();for mode in ["remote","outbound","receipt","scope","active"]{let mut denied=open(&k,"fixture",sealed.clone()).unwrap();match mode{"remote"=>denied.rows[0].origin="remote".into(),"outbound"=>denied.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"receipt"=>denied.rows[0].operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),"scope"=>denied.rows[0].operation_record.as_mut().unwrap().authoring_revisions[0].scope_digest="d".repeat(64),_=>denied.rows[0].state="running".into()};assert!(denied.authoring_checkpoint_preview(t2,&reference,updated).is_none(),"{mode}");}let (renewed,history)=v.renew_authoring_product(t2,&reference,updated).unwrap();assert_eq!(history.len(),4);assert_eq!(renewed.operation.as_deref(),Some(op));assert_eq!(renewed.operation_record.as_ref().unwrap().authoring_revisions.last(),Some(&revised));assert_eq!(renewed.operation_record.as_ref().unwrap().authoring_checkpoint.as_ref(),Some(&c));assert!(v.claim_fresh_prewrite_handoff(t2,&reference).is_some());assert_eq!(v.authoring_checkpoint_root(t2,op).unwrap().operation_record.as_ref().unwrap().authoring_revisions.last(),Some(&revised));assert_eq!(v.authoring_unit_reviews(t2,op).unwrap(),&[unit.clone()]);assert!(v.start_auto_search(t2,&reference).is_none());
}
#[test]fn authoring_reauthorization_preserves_bound_job_and_checkpoint_without_research_or_old_consent(){
 let t=1798675200;let mut v=Ledger::default();let root=v.add(t,"native","research","Vergelijk fictieve Atlas modellen",None).unwrap();let reference=v.rows[0].reference.clone();v.save_initial_research(t,&root,ResearchIntent{mode:"web".into(),query:"Fictieve Atlas modellen".into(),question:"Vergelijk fictieve Atlas modellen".into(),memo:false,memo_create:false},false).unwrap();v.change(t,&root,"running","work_started").unwrap();let scout=v.child(t,&root,"onderzoek","research","Atlas").unwrap();v.change(t,&scout,"running","work_started").unwrap();v.result(t,&root,&scout,"Feitelijk gecontroleerde bronbundel",false).unwrap();v.change(t,&scout,"confirmed","evidence_ready").unwrap();let job=crate::notes_voice::Job::Create{authoring:true,title:"Atlas modellen".into(),label:"Atlas".into(),subtitle:"Vergelijking".into(),blocks:vec![json!({"kind":"heading","text":"Onderbouwing"}),json!({"kind":"paragraph","text":"Model A: 84%; Model B: 78% [1]"}),json!({"kind":"source","text":"[1] Fictieve bron","url":"https://atlas.example/"})],research_at:Some(t*1000),media_context:None};v.store_prepared(t,&root,&scout,&job).unwrap();v.change(t,&root,"awaiting_daan","partial_result").unwrap();let approval=t+10;v.approve_output(approval,&reference,&root,None,true,"native_ui").unwrap();let op="dddddddddddddddddddddddddddddddd";v.take_prepared(approval,&reference,&root,op).unwrap();let decision=v.rows[0].decision.as_ref().unwrap().id.clone();let original_job=v.rows[0].operation_record.as_ref().unwrap().job.clone().unwrap();let checkpoint=crate::memo_writer::AuthoringCheckpoint{scope_digest:"a".repeat(64),revision:1,title:Some("Fictief advies".into()),blocks:vec![json!({"kind":"paragraph","text":"Eerdere bevestigde schrijfvoortgang [1]."})],finished:false};assert!(v.save_authoring_checkpoint(approval+1,op,0,&checkpoint).is_some());assert!(v.save_authoring_checkpoint(approval+1,op,0,&checkpoint).is_none());let mut bad=checkpoint.clone();bad.revision=2;bad.blocks[0]["text"]=json!("Veranderde tekst");assert!(v.save_authoring_checkpoint(approval+2,op,1,&bad).is_none());bad=checkpoint.clone();bad.revision=2;bad.scope_digest="b".repeat(64);bad.blocks.push(json!({"kind":"paragraph","text":"Nog een alinea"}));assert!(v.save_authoring_checkpoint(approval+2,op,1,&bad).is_none());let mut second=checkpoint.clone();second.revision=2;second.blocks.push(json!({"kind":"paragraph","text":"Tweede onderbouwde alinea [1]."}));assert!(v.save_authoring_checkpoint(approval+2,op,1,&second).is_some());let mut finished=second.clone();finished.revision=3;finished.finished=true;assert!(v.save_authoring_checkpoint(approval+3,op,2,&finished).is_some());assert!(v.save_authoring_checkpoint(approval+3,op,3,&finished).is_none());
 let save=v.child(approval+3,&root,"sam","save","Bewaar").unwrap();v.change(approval+3,&save,"running","work_started").unwrap();let _d=v.child(approval+3,&root,"ontwerp","design","Ontwerp").unwrap();let _q=v.child(approval+3,&root,"kwaliteit","quality","Controle").unwrap();let w=v.child(approval+3,&root,"schrijven","write","Schrijf").unwrap();v.change(approval+3,&w,"running","work_started").unwrap();v.change(approval+4,&w,"failed","work_failed").unwrap();v.change(approval+4,&save,"unknown","interrupted").unwrap();v.change(approval+4,&root,"awaiting_daan","partial_result").unwrap();v.operation_change(approval+4,&root,op,"prewrite_failed",None).unwrap();{let row=&mut v.rows[0];row.auto_started=Some(t-14_400);row.cached_gap_started_at=Some(t-10_000);let o=row.operation_record.as_mut().unwrap();o.authoring_format_resumes=1;o.prewrite_resumes=3;}
 let updated=v.rows[0].updated;let late=approval+PREPARED_TTL+1;assert!(!native_memo_prewrite_window(&v.rows[0],late));assert!(v.authoring_checkpoint_root(late,op).is_none());v.prune(late);assert_eq!(v.rows[0].operation_record.as_ref().unwrap().job.as_ref(),Some(&original_job));assert_eq!(v.rows[0].operation_record.as_ref().unwrap().authoring_checkpoint.as_ref(),Some(&finished));assert!(v.authoring_reauthorize_eligible(late,&v.rows[0]));let k=[29;32];let sealed=seal(&k,"fixture",&v).unwrap();for mode in ["remote","outbound","receipt","different_job","no_scout","expired_root","active","missing_decision"]{let mut denied=open(&k,"fixture",sealed.clone()).unwrap();match mode{"remote"=>denied.rows[0].origin="remote".into(),"outbound"=>denied.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op})),"receipt"=>denied.rows[0].operation_record.as_mut().unwrap().provider_id=Some("fixture-provider".into()),"different_job"=>denied.rows[0].operation_record.as_mut().unwrap().job=Some(json!({"Create":{"authoring":true,"title":"changed"}})),"no_scout"=>denied.rows.iter_mut().find(|r|r.id==scout).unwrap().evidence="result_ready".into(),"expired_root"=>denied.rows[0].created=late-RESEARCH_HORIZON,"active"=>denied.rows[0].state="running".into(),_=>denied.rows[0].decision=None}assert!(denied.renew_authoring_product(late,&reference,updated).is_none(),"{mode}");}
 assert!(v.renew_authoring_product(late,&reference,updated-1).is_none());let (row,history)=v.renew_authoring_product(late,&reference,updated).unwrap();assert_eq!(history.len(),4);assert_eq!(row.operation.as_deref(),Some(op));assert_eq!(row.auto_started,Some(t-14_400));assert_eq!(row.cached_gap_started_at,Some(t-10_000));assert_ne!(row.decision.as_ref().unwrap().id,decision);assert_eq!(row.decision.as_ref().unwrap().approved_at,Some(late));let record=row.operation_record.as_ref().unwrap();assert_eq!(record.job.as_ref(),Some(&original_job));assert_eq!(record.authoring_checkpoint.as_ref(),Some(&finished));assert_eq!(record.authoring_approvals.len(),1);assert_eq!(record.authoring_approvals[0].decision.id,decision);assert_eq!(record.authoring_approvals[0].prewrite_resumes,3);assert_eq!(record.authoring_approvals[0].format_resumes,1);assert_eq!(v.effective_children(&root).len(),1);assert_eq!(v.effective_children(&root)[0].id,scout);assert!(v.start_auto_search(late,&reference).is_none());assert!(v.renew_authoring_product(late,&reference,updated).is_none());assert_eq!(v.claim_fresh_prewrite_handoff(late,&reference).unwrap().1,op);assert_eq!(v.authoring_checkpoint_root(late,op).unwrap().operation_record.as_ref().unwrap().authoring_checkpoint.as_ref(),Some(&finished));let mut dispatched=open(&k,"fixture",seal(&k,"fixture",&v).unwrap()).unwrap();dispatched.rows[0].operation_record.as_mut().unwrap().outbound=Some(json!({"requestId":op}));assert!(dispatched.authoring_checkpoint_root(late,op).is_none());let body=json!({"title":"Fictief advies","blocks":[],"requestId":op});let expired=late+PREPARED_TTL;assert!(v.stage_outbound(expired,&root,op,&body).is_none());assert!(v.stage_outbound(late+1,&root,op,&body).is_some());assert!(v.operation_change(expired,&root,op,"dispatched",None).is_none());assert!(v.operation_change(late+2,&root,op,"dispatched",None).is_some());assert!(v.operation_change(late+3,&root,op,"verified",Some(("fixture-provider","revision-1"))).is_some());assert!(v.rows[0].operation_record.as_ref().unwrap().authoring_checkpoint.is_none());
}
#[test]fn prepared_memo_consumed_only_after_explicit_output_proof(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();v.result(t,&a,&c,"Fictieve bevestigde deelbevinding",true).unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();let job=crate::notes_voice::Job::Create{authoring:false,title:"Fictieve memo".into(),label:"Fictief".into(),subtitle:"Voorlopige bevindingen".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};assert!(v.store_prepared(t,&a,&c,&job).is_some());v.change(t,&a,"awaiting_daan","partial_result").unwrap();let reference=v.rows[0].reference.clone();let operation="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";assert!(v.take_prepared(t,&reference,&a,operation).is_none());assert!(v.authorize_output_later(t,&reference,&a,true).is_some());assert!(v.take_prepared(t+PREPARED_TTL+1,&reference,&a,operation).is_none());let (_,partial,_,_)=v.take_prepared(t,&reference,&a,operation).unwrap();assert!(partial);assert_eq!(v.rows[0].state,"running");assert_eq!(v.rows[0].operation.as_deref(),Some(operation));assert!(v.rows[0].prepared.is_some());assert!(v.take_prepared(t,&reference,&a,operation).is_none());}

#[test]fn central_decision_once_restart_same_operation_receipt_and_postit(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();
 v.rows[0].research=Some(ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:false,memo_create:false});
 v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();v.result(t,&a,&c,"Fictieve bevestigde deelbevinding",true).unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();
 let job=crate::notes_voice::Job::Create{authoring:false,title:"Fictieve memo".into(),label:"Fictief".into(),subtitle:"Voorlopige bevindingen".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};
 v.store_prepared(t,&a,&c,&job).unwrap();v.change(t,&a,"awaiting_daan","partial_result").unwrap();let reference=v.rows[0].reference.clone();
 let decision=v.offer_output(t,&a,&reference).unwrap().id;assert_eq!(v.offer_output(t,&a,&reference).unwrap().id,decision);assert!(v.approve_output(t,&reference,&a,Some(&decision),true,"voice_confirmation").is_none());v.output_heard(t,&a,&decision).unwrap();
 assert!(v.approve_output(t,&reference,&a,Some("wrong"),true,"voice_confirmation").is_none());assert!(v.approve_output(t,&reference,&a,Some(&decision),true,"voice_confirmation").is_some());
 // Persist and reopen exactly the same owner ledger; another approval is
 // idempotent and a conflicting output choice is rejected.
 let encrypted=seal(&[9;32],"owner-fixture",&v).unwrap();let mut v=open(&[9;32],"owner-fixture",encrypted.clone()).unwrap();assert!(open(&[9;32],"other-owner",encrypted).is_none());
 assert!(v.approve_output(t,&reference,&a,Some(&decision),true,"voice_confirmation").is_some());assert!(v.approve_output(t,&reference,&a,Some(&decision),false,"voice_confirmation").is_none());
 let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";let (_,partial,_,_)=v.take_prepared(t,&reference,&a,op).unwrap();assert!(partial);assert!(v.take_prepared(t,&reference,&a,op).is_none());assert!(v.rows[0].prepared.is_some());assert!(v.recover_operation(t,&a,op).is_some());
 // A crash before write leaves one exact recoverable draft with same op.
 let blob=seal(&[9;32],"owner-fixture",&v).unwrap();let mut v=open(&[9;32],"owner-fixture",blob).unwrap();let recovered=v.recover_operation(t,&a,op).unwrap();assert_eq!(serde_json::to_value(recovered).unwrap(),serde_json::to_value(job).unwrap());
 let outbound=json!({"title":"Fictieve memo","subtitle":"Voorlopige bevindingen","blocks":[{"kind":"paragraph","text":"Fictief eigen woord"}],"requestId":op});assert!(v.operation_change(t,&a,op,"dispatched",None).is_none());v.stage_outbound(t,&a,op,&outbound).unwrap();v.operation_change(t,&a,op,"dispatched",None).unwrap();assert_eq!(v.operation_outbound(t,op),Some(outbound));assert!(v.operation_change(t,&a,op,"dispatched",None).is_none());assert!(v.recover_operation(t,&a,op).is_none());
 v.operation_change(t,&a,op,"unknown",None).unwrap();assert!(v.recover_operation(t,&a,op).is_none());v.operation_change(t,&a,op,"verified",Some(("fixture-doc","fixture-revision"))).unwrap();
 assert!(v.rows[0].prepared.is_none());assert!(v.change(t,&a,"confirmed","feedback_delivered").is_none());assert!(v.postit_delivered(t,op,"wrong-doc").is_none());assert!(v.postit_delivered(t,op,"fixture-doc").unwrap().is_some());assert_eq!(v.rows[0].state,"confirmed");assert_eq!(v.rows[0].evidence,"product_delivered");assert!(v.rows[0].operation_record.as_ref().unwrap().feedback_at.is_none());assert!(v.feedback_delivered(t,&a).unwrap().is_none());assert!(v.rows[0].operation_record.as_ref().unwrap().feedback_at.is_some());assert_eq!(v.rows[0].state,"confirmed");
}
#[test]fn independent_owner_decisions_two_roots_and_no_legacy_auth(){
 let t=1798675200;let mut v=Ledger::default();for _ in 0..2{let root=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.rows.iter_mut().find(|r|r.id==root).unwrap().research=Some(ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false});v.change(t,&root,"awaiting_daan","partial_result").unwrap();}
 assert!(v.rows.iter().all(|r|r.decision.is_none()));let a=v.rows[0].id.clone();let b=v.rows[1].id.clone();let ar=v.rows[0].reference.clone();let br=v.rows[1].reference.clone();
 let da=v.offer_output(t,&a,&ar).unwrap().id;let db=v.offer_output(t,&b,&br).unwrap().id;assert_ne!(da,db);v.output_heard(t,&a,&da).unwrap();assert!(v.approve_output(t,&ar,&a,Some(&da),true,"voice_confirmation").is_some());assert!(v.approve_output(t,&br,&b,Some(&da),true,"voice_confirmation").is_none());assert!(v.approve_output(t,&br,&b,Some(&db),false,"native_ui").is_some());assert_eq!(v.rows[0].decision.as_ref().unwrap().approved_action.as_deref(),Some("memo"));assert_eq!(v.rows[1].decision.as_ref().unwrap().approved_action.as_deref(),Some("spoken"));
 assert!(!approve_output("fixture-invalid-owner",&a,&ar,Some(&da),true,"native_ui"));
}


#[test]fn fresh_memo_job_reservation_survives_prewrite_restart(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};v.save_initial_research(t,&a,intent,true).unwrap();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Maan").unwrap();v.change(t,&c,"running","work_started").unwrap();
 let job=crate::notes_voice::Job::Create{authoring:false,title:"Fictieve memo".into(),label:"Fictief".into(),subtitle:"Voorlopige bevindingen".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictief eigen woord"})],research_at:Some(t*1000),media_context:None};let op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
 assert!(v.bind_fresh_memo_job(t,&a,op,&job,true).is_none());assert!(v.rows[0].operation.is_none());v.result(t,&a,&c,"Fictieve bevestigde deelbevinding",true).unwrap();v.change(t,&c,"awaiting_daan","partial_result").unwrap();assert!(v.bind_fresh_memo_job(t,&a,op,&job,false).is_none());assert!(v.bind_fresh_memo_job(t,&a,op,&job,true).is_some());assert_eq!(v.rows[1].evidence,"user_accepted");assert_eq!(v.rows[0].state,"running");assert!(v.bind_fresh_memo_job(t,&a,op,&job,true).is_none());
 let blob=seal(&[9;32],"owner-fixture",&v).unwrap();let mut v=open(&[9;32],"owner-fixture",blob).unwrap();assert_eq!(serde_json::to_value(v.recover_operation(t,&a,op).unwrap()).unwrap(),serde_json::to_value(&job).unwrap());assert!(v.operation_change(t,&a,op,"dispatched",None).is_none());
}


#[test]fn revision_is_exact_linked_and_cannot_create_duplicate(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();v.save_initial_research(t,&a,ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false},true).unwrap();v.change(t,&a,"running","work_started").unwrap();
 let original=crate::notes_voice::Job::Create{authoring:false,title:"Fictieve memo".into(),label:"Fictief".into(),subtitle:"Bevindingen".into(),blocks:vec![json!({"kind":"paragraph","text":"Fictieve bron"})],research_at:Some(t*1000),media_context:None};let first_op="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";v.bind_fresh_memo_job(t,&a,first_op,&original,false).unwrap();v.stage_outbound(t,&a,first_op,&json!({"blocks":[],"requestId":first_op})).unwrap();v.operation_change(t,&a,first_op,"dispatched",None).unwrap();v.operation_change(t,&a,first_op,"verified",Some(("fixture-doc","revision-one"))).unwrap();let reference=v.rows[0].reference.clone();assert!(v.verified_memo_row(&reference).is_none());assert!(v.latest_verified_memo().is_none());v.postit_delivered(t,first_op,"fixture-doc").unwrap();assert_eq!(v.verified_research_reminder_ids(&["fixture-doc".into(),"unrelated-doc".into(),"fixture-doc".into()]),vec!["fixture-doc".to_owned()]);assert!(v.verified_research_reminder_ids(&["unrelated-doc".into()]).is_empty());assert_eq!(v.rows[0].state,"confirmed");assert_eq!(v.rows[0].evidence,"product_delivered");assert!(v.rows[0].operation_record.as_ref().unwrap().feedback_at.is_none());assert_eq!(v.latest_verified_memo().as_deref(),Some(reference.as_str()));let unrelated=v.add(t+1,"native","task","Fictieve andere opdracht",None).unwrap();assert_ne!(unrelated,a);assert_eq!(v.latest_verified_memo().as_deref(),Some(reference.as_str()));let old=serde_json::to_value(&v.rows[0]).unwrap();
 let b=v.accept_revision(t+1,&reference,"Vat één artikel over de maan samen").unwrap().id;assert!(v.accept_revision(t+1,&reference,"Nogmaals").is_none());assert_eq!(serde_json::to_value(&v.rows[0]).unwrap(),old);v.change(t+1,&b,"running","work_started").unwrap();let second_op="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";assert!(v.bind_fresh_memo_job(t+1,&b,second_op,&original,false).is_none());
 let make=|rev:&str|crate::notes_voice::Job::Replace{target_title:String::new(),known:Some(("fixture-doc".into(),rev.into())),assignment_ref:Some(reference.clone()),title:"Fictieve revisie".into(),label:"Fictief".into(),subtitle:"Samenvatting".into(),blocks:vec![json!({"kind":"paragraph","text":"Eén fictieve bron"})],research_at:Some(t*1000),media_context:None};assert!(v.bind_fresh_memo_job(t+1,&b,second_op,&make("wrong"),false).is_none());v.bind_fresh_memo_job(t+1,&b,second_op,&make("revision-one"),false).unwrap();v.stage_outbound(t+1,&b,second_op,&json!({"blocks":[],"action":"replace","id":"fixture-doc","revisionId":"revision-one"})).unwrap();v.operation_change(t+1,&b,second_op,"dispatched",None).unwrap();assert!(v.operation_change(t+1,&b,second_op,"verified",Some(("other-doc","revision-two"))).is_none());assert!(v.operation_change(t+1,&b,second_op,"verified",Some(("fixture-doc","revision-one"))).is_none());v.operation_change(t+1,&b,second_op,"verified",Some(("fixture-doc","revision-two"))).unwrap();v.postit_delivered(t+1,second_op,"fixture-doc").unwrap();assert!(v.feedback_delivered(t+1,&b).unwrap().is_none());assert!(v.accept_revision(t+2,&reference,"Verouderde revisie").is_none());assert_eq!(v.rows[0].state,"confirmed");assert_eq!(serde_json::to_value(&v.rows[0]).unwrap(),old);let next=v.rows.iter().find(|r|r.id==b).unwrap().reference.clone();let mut redesign:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();let original_row=serde_json::to_value(redesign.rows.iter().find(|r|r.id==b).unwrap()).unwrap();let new=redesign.accept_design_revision(t+2,&next,"Maak het ontwerp warmer").unwrap().id;let op="dddddddddddddddddddddddddddddddd";let draft=|design_only,revision:&str|crate::notes_voice::Job::Editorial{assignment_ref:next.clone(),known:("fixture-doc".into(),revision.into()),scope:"Maak het ontwerp warmer".into(),design_only};assert!(redesign.bind_editorial_job(t+2,&new,op,&draft(false,"revision-two")).is_none());assert!(redesign.bind_editorial_job(t+2,&new,op,&draft(true,"revision-one")).is_none());redesign.bind_editorial_job(t+2,&new,op,&draft(true,"revision-two")).unwrap();assert!(redesign.accept_design_revision(t+2,&next,"Nog eens").is_none());assert!(redesign.stage_outbound(t+2,&new,op,&json!({"blocks":[],"action":"replace","id":"fixture-doc","revisionId":"revision-two"})).is_none());assert_eq!(serde_json::to_value(redesign.recover_operation(t+2,&new,op).unwrap()).unwrap(),serde_json::to_value(draft(true,"revision-two")).unwrap());assert_eq!(serde_json::to_value(redesign.rows.iter().find(|r|r.id==b).unwrap()).unwrap(),original_row);
 redesign.change(t+2,&new,"running","work_started").unwrap();let save=redesign.child(t+2,&new,"sam","save","Bewaar ontwerp").unwrap();let design=redesign.child(t+2,&new,"ontwerp","design","Ontwerp").unwrap();let qa=redesign.child(t+2,&new,"kwaliteit","quality","Keuring").unwrap();for id in [&save,&design,&qa]{redesign.change(t+2,id,"running","work_started").unwrap();}redesign.change(t+2,&design,"confirmed","result_ready").unwrap();
 let mut finished:Ledger=serde_json::from_value(serde_json::to_value(&redesign).unwrap()).unwrap();
 for (code,objections) in [("quality_unavailable",vec!["model_niet_beschikbaar"]),("quality_scope_disagreement",vec!["titel_afwijkend","bron_onvoldoende"])]{let mut manager:Ledger=serde_json::from_value(serde_json::to_value(&redesign).unwrap()).unwrap();assert!(manager.redesign_manager_fallback(t+2,&new,&design,code,&objections).is_none());assert!(manager.redesign_manager_fallback(t+2,&new,&qa,"content_changed",&objections).is_none());let fallback=manager.redesign_manager_fallback(t+2,&new,&qa,code,&objections).unwrap();assert_eq!(fallback.state,"failed");assert_eq!(fallback.evidence,"authorized_fallback");assert_eq!(fallback.limitation.as_deref(),Some(code));assert_eq!(fallback.quality_objections,objections);assert_eq!(row_value(&manager,&fallback)["quality_objections"],json!(objections));assert_eq!(quality_decision_meta(&manager,&fallback).unwrap()["objections"],json!(objections));let mut legacy=fallback.clone();legacy.quality_objections.clear();assert_eq!(quality_decision_meta(&manager,&legacy).unwrap()["reason"],code);assert_eq!(quality_decision_meta(&manager,&legacy).unwrap()["objections"],json!([]));assert_eq!(quality_decision_meta(&manager,manager.rows.iter().find(|r|r.id==design).unwrap()),None);assert!(manager.redesign_manager_fallback(t+2,&new,&qa,code,&objections).is_none());}
 redesign.change(t+2,&qa,"awaiting_daan","partial_result").unwrap();redesign.change(t+2,&save,"awaiting_daan","partial_result").unwrap();redesign.change(t+2,&new,"awaiting_daan","partial_result").unwrap();let new_ref=redesign.rows.iter().find(|r|r.id==new).unwrap().reference.clone();
 // Actual initial prewrite interruption shape: owner-approved redesign,
 // Sam and QA interrupted, Desi confirmed; no auto_started, no outbound.
 let mut interrupted:Ledger=serde_json::from_value(serde_json::to_value(&redesign).unwrap()).unwrap();
 let c=interrupted.rows.iter_mut().find(|c|c.id==save).unwrap();c.state="unknown".into();c.evidence="interrupted".into();
 let c=interrupted.rows.iter_mut().find(|c|c.id==qa).unwrap();c.state="running".into();c.evidence="work_started".into();c.boot="previous-boot-fixture".into();
 let proof=seal(&[19;32],"owner-fixture",&interrupted).unwrap();let mut resumed=open(&[19;32],"owner-fixture",proof).unwrap();
 let initial=resumed.rows.iter().find(|r|r.id==new).unwrap();assert!(initial.auto_started.is_none()&&initial.auto_due.is_none());assert!(resumed.stopped_redesign(initial).is_none());
 assert_eq!(resumed.stopped_seed_candidates(t+10),vec![new.clone()]);let initial=resumed.rows.iter().find(|r|r.id==new).unwrap();assert_eq!(resumed.stopped_redesign(initial),Some(op));
 for (state,evidence) in [("unknown","receipt_unknown"),("dispatched","provider_dispatched")]{let mut unsafe_child:Ledger=serde_json::from_value(serde_json::to_value(&resumed).unwrap()).unwrap();let c=unsafe_child.rows.iter_mut().find(|c|c.id==save).unwrap();c.state=state.into();c.evidence=evidence.into();assert!(unsafe_child.queue_auto(t+10,&new).is_none());}
 let mut unsafe_out:Ledger=serde_json::from_value(serde_json::to_value(&resumed).unwrap()).unwrap();unsafe_out.rows.iter_mut().find(|r|r.id==new).unwrap().operation_record.as_mut().unwrap().outbound=Some(json!({"action":"redesign"}));assert!(unsafe_out.queue_auto(t+10,&new).is_none());
 // Actual root13 legacy shape: only interrupted save before any
 // design/QA package. Seal/reopen and claim the same typed operation.
 let mut early:Ledger=serde_json::from_value(serde_json::to_value(&resumed).unwrap()).unwrap();early.rows.retain(|c|c.parent.as_deref()!=Some(&new)||c.id==save);
 let mut early=open(&[12;32],"owner-fixture",seal(&[12;32],"owner-fixture",&early).unwrap()).unwrap();
 assert_eq!(early.stopped_seed_candidates(t+10),vec![new.clone()]);
 let mut receipt_unknown:Ledger=serde_json::from_value(serde_json::to_value(&early).unwrap()).unwrap();receipt_unknown.rows.iter_mut().find(|c|c.id==save).unwrap().evidence="receipt_unknown".into();assert!(receipt_unknown.queue_auto(t+10,&new).is_none());
 let mut outbound:Ledger=serde_json::from_value(serde_json::to_value(&early).unwrap()).unwrap();outbound.rows.iter_mut().find(|r|r.id==new).unwrap().operation_record.as_mut().unwrap().outbound=Some(json!({"action":"redesign"}));assert!(outbound.queue_auto(t+10,&new).is_none());
 assert!(early.queue_auto(t+10,&new).is_some());let (_,history,same)=early.claim_auto_redesign(t+70,&new_ref).unwrap();assert_eq!(same,op);assert_eq!(history.len(),1);assert!(early.claim_auto_redesign(t+70,&new_ref).is_none());
 let current=early.child(t+71,&new,"sam","save","Lees bestaande memo").unwrap();early.change(t+71,&current,"running","work_started").unwrap();
 let mut transient:Ledger=serde_json::from_value(serde_json::to_value(&early).unwrap()).unwrap();let (r,c)=transient.redesign_early_failure(t+72,&new,&current,"redesign_provider_rate_limited",true).unwrap();assert!(r.auto_due.is_some());assert_eq!(c.evidence,"interrupted");
 assert!(early.redesign_early_failure(t+72,&new,&current,"redesign_document_revision_mismatch",true).is_none());
 let (r,c)=early.redesign_early_failure(t+72,&new,&current,"redesign_document_revision_mismatch",false).unwrap();assert_eq!(r.state,"failed");assert_eq!(c.state,"failed");assert!(r.auto_due.is_none());assert!(early.queue_auto(t+73,&new).is_none());
 // Explicit current-base approval preserves the old artifact authority,
 // does not edit the existing memo, and reuses the exact operation.
 assert_eq!(early.current_base_target(&new_ref).unwrap().1,op);
 let digest="a".repeat(64);
 assert!(early.authorize_current_base(t+74,&new_ref,"wrong-doc","current-rev",&digest).is_none());
 assert!(early.authorize_current_base(t+74,&new_ref,"fixture-doc","revision-two",&digest).is_none());
 assert!(early.authorize_current_base(t+74,&new_ref,"fixture-doc","current-rev","bad-digest").is_none());
 let (rebased,_,same)=early.authorize_current_base(t+74,&new_ref,"fixture-doc","current-rev",&digest).unwrap();
 assert_eq!(same,op);assert_eq!(rebased.reference,new_ref);assert_eq!(rebased.revision_of.as_ref().unwrap().revision,"revision-two");
 assert_eq!(rebased.auto_due,Some(t+75));assert!(early.current_base_target(&new_ref).is_none());
 let raw=seal(&[21;32],"owner-fixture",&early).unwrap();let mut early=open(&[21;32],"owner-fixture",raw).unwrap();
 assert_eq!(early.claim_auto_redesign(t+75,&new_ref).unwrap().2,op);
 let record=early.rows.iter().find(|r|r.id==new).unwrap().operation_record.as_ref().unwrap();
 assert_eq!(record.current_base.as_ref().unwrap().revision,"current-rev");assert_eq!(record.current_base.as_ref().unwrap().digest,digest);
 assert_eq!(serde_json::to_value(early.rows.iter().find(|r|r.id==b).unwrap()).unwrap(),original_row);

 let queued=resumed.queue_auto(t+10,&new).unwrap();assert_eq!(continuation_meta(&resumed,&queued),Some((t+70,"ontwerp")));assert!(!awaiting_refs(&resumed).contains(&new_ref));let (r,history,stable)=resumed.claim_auto_redesign(t+70,&new_ref).unwrap();assert_eq!(stable,op);assert_eq!(r.auto_attempts,1);assert_eq!(history.iter().filter(|c|c.state=="unknown"&&c.evidence=="interrupted").count(),2);assert!(resumed.effective_children(&new).is_empty());assert!(resumed.recover_operation(t+70,&new,op).is_some());assert!(resumed.claim_auto_redesign(t+70,&new_ref).is_none());assert_eq!(serde_json::to_value(resumed.rows.iter().find(|r|r.id==b).unwrap()).unwrap(),original_row);
 let queued=redesign.queue_auto(t+2,&new).unwrap();assert_eq!(queued.auto_due,Some(t+62));assert_eq!(continuation_meta(&redesign,&queued),Some((t+62,"ontwerp")));assert!(!awaiting_refs(&redesign).contains(&new_ref));assert!(redesign.claim_auto_redesign(t+61,&new_ref).is_none());
 let mut unsafe_write:Ledger=serde_json::from_value(serde_json::to_value(&redesign).unwrap()).unwrap();unsafe_write.rows.iter_mut().find(|r|r.id==new).unwrap().operation_record.as_mut().unwrap().outbound=Some(json!({"action":"redesign"}));assert!(unsafe_write.claim_auto_redesign(t+62,&new_ref).is_none());
 let (running,history,same_op)=redesign.claim_auto_redesign(t+62,&new_ref).unwrap();assert_eq!(same_op,op);assert_eq!(running.auto_attempts,1);assert_eq!(history.len(),3);assert!(redesign.effective_children(&new).is_empty());assert_eq!(redesign.recover_operation(t+62,&new,op).map(|j|serde_json::to_value(j).unwrap()),Some(serde_json::to_value(draft(true,"revision-two")).unwrap()));assert!(redesign.claim_auto_redesign(t+62,&new_ref).is_none());let recovered=redesign.restore_auto_redesign(t+63,&new,true).unwrap();assert_eq!(recovered.auto_due,Some(t+243));assert_eq!(recovered.auto_started,Some(t+2));assert_eq!(serde_json::to_value(redesign.rows.iter().find(|r|r.id==b).unwrap()).unwrap(),original_row);
 // Actual completed redesign shape: every current child confirmed,
 // actual exact provider receipt + final gate + post-it, audio failed.
 let qc=finished.rows.iter_mut().find(|r|r.id==qa).unwrap();qc.state="confirmed".into();qc.evidence="result_ready".into();qc.limitation=None;
 finished.change(t+3,&save,"dispatched","provider_dispatched").unwrap();
 finished.stage_outbound(t+3,&new,op,&json!({"action":"redesign","id":"fixture-doc","revisionId":"revision-two","blocks":[],"designSpec":{"version":2,"paperTone":"warm","leadTreatment":"plain","detailTreatment":"structured","leadAlignment":"START","inkTone":"dark","photoPlacement":"opening","layout":"panels","titleFont":"Georgia","bodyFont":"Lato","titleSize":32,"subtitleSize":12,"headingSize":16,"subheadingSize":12,"bodySize":11,"lineSpacing":125,"paragraphSpace":6,"sectionSpace":12,"accent":"#4f2641","titleTreatment":"band","sectionTreatment":"tint","titleAlignment":"START","imageAlignment":"CENTER"}})).unwrap();finished.operation_change(t+3,&new,op,"dispatched",None).unwrap();finished.operation_change(t+4,&new,op,"verified",Some(("fixture-doc","revision-three"))).unwrap();finished.change(t+4,&save,"confirmed","provider_verified").unwrap();
 assert!(finished.change(t+4,&new,"confirmed","product_delivered").is_none());assert!(finished.postit_delivered(t+4,op,"wrong-doc").is_none());
 // Persist a valid post-it but no final gate: must still remain incomplete.
 finished.postit_delivered(t+4,op,"fixture-doc").unwrap();assert!(finished.delivered_product_recovery_candidates(t+4).is_empty());assert!(finished.gate(t+4,&new,"final","packages_verified").is_some());
 // Old version had left this root running: seal and restore on next startup.
 let p=finished.rows.iter_mut().find(|r|r.id==new).unwrap();assert_eq!(p.state,"running");assert!(p.operation_record.as_ref().unwrap().feedback_at.is_none());p.boot="previous-boot-fixture".into();
 let blob=seal(&[27;32],"owner-fixture",&finished).unwrap();let mut restored=open(&[27;32],"owner-fixture",blob).unwrap();assert_eq!(restored.delivered_product_recovery_candidates(t+5),vec![new.clone()]);let row=restored.rows.iter().find(|r|r.id==new).unwrap();assert_eq!(row.state,"confirmed");assert_eq!(row.evidence,"product_delivered");assert!(row.operation_record.as_ref().unwrap().feedback_at.is_none());assert!(restored.recover_operation(t+5,&new,op).is_none());
 assert!(restored.delivered_product_recovery_candidates(t+6).is_empty());assert_eq!(serde_json::to_value(restored.rows.iter().find(|r|r.id==b).unwrap()).unwrap(),original_row);
 // Explicit requested Writer intro is a real team package, not an
 // optional fabricated designer output; actual plan/midpoint are required.
 let mut intro:Ledger=serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();
 let scope="Maak een intro en herontwerp de memo";let ir=intro.accept_design_revision(t+2,&next,scope).unwrap().id;
 let requested=crate::notes_voice::Job::Editorial{assignment_ref:next.clone(),known:("fixture-doc".into(),"revision-two".into()),scope:scope.into(),design_only:true};let iop="eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";intro.bind_editorial_job(t+2,&ir,iop,&requested).unwrap();intro.change(t+2,&ir,"running","work_started").unwrap();
 let save_intro=intro.child(t+2,&ir,"sam","save","Bewaar").unwrap();intro.change(t+2,&save_intro,"running","work_started").unwrap();let qi=intro.child(t+2,&ir,"kwaliteit","quality","Controle").unwrap();let di=intro.child(t+2,&ir,"ontwerp","design","Ontwerp").unwrap();let wi=intro.child(t+2,&ir,"schrijven","write","Schrijf de gevraagde intro").unwrap();assert_eq!(intro.required_gates(&ir),vec!["plan","midpoint","final"]);
 assert!(intro.gate(t+2,&ir,"plan","scope_agreed").is_some());intro.change(t+2,&wi,"running","work_started").unwrap();assert!(intro.gate(t+2,&ir,"midpoint","handoff_verified").is_none());intro.change(t+2,&wi,"confirmed","result_ready").unwrap();assert!(intro.gate(t+2,&ir,"midpoint","handoff_verified").is_some());
 assert_eq!(intro.redesign_prewrite(intro.rows.iter().find(|r|r.id==ir).unwrap()),Some(iop));
 intro.change(t+3,&qi,"awaiting_daan","partial_result").unwrap();intro.change(t+3,&di,"awaiting_daan","partial_result").unwrap();intro.change(t+3,&save_intro,"awaiting_daan","partial_result").unwrap();intro.change(t+3,&ir,"awaiting_daan","partial_result").unwrap();assert!(intro.queue_auto(t+3,&ir).is_some());
 let no_intro=redesign.child(t+63,&new,"schrijven","write","Ongevraagde tekst");if no_intro.is_some(){assert!(redesign.redesign_prewrite(redesign.rows.iter().find(|r|r.id==new).unwrap()).is_none());}
 let editorial=v.accept_editorial_revision(t+2,&next,"Maak de stijl bondiger").unwrap().id;assert!(v.accept_revision(t+2,&next,"Volgende correctie").is_none());let editorial_op="cccccccccccccccccccccccccccccccc";let job=crate::notes_voice::Job::Editorial{assignment_ref:next.clone(),known:("fixture-doc".into(),"revision-two".into()),scope:"Maak de stijl bondiger".into(),design_only:false};assert!(v.bind_fresh_memo_job(t+2,&editorial,editorial_op,&original,false).is_none());assert!(v.bind_editorial_job(t+2,&editorial,editorial_op,&job).is_some());assert!(v.effective_children(&editorial).is_empty());assert!(v.bind_editorial_job(t+2,&editorial,editorial_op,&job).is_none());assert_eq!(serde_json::to_value(v.recover_operation(t+2,&editorial,editorial_op).unwrap()).unwrap(),serde_json::to_value(job).unwrap());
}

#[test]fn ambiguity_keeps_one_durable_product_and_linked_retry(){let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Vergelijk fictieve Atlas en Orbit",None).unwrap();v.save_initial_research(t,&a,ResearchIntent{mode:"web".into(),query:"Atlas Orbit".into(),question:"Vergelijk fictieve Atlas en Orbit".into(),memo:true,memo_create:false},true).unwrap();let decision=v.rows[0].decision.as_ref().unwrap().id.clone();v.change(t,&a,"running","work_started").unwrap();let c=v.child(t,&a,"onderzoek","research","Atlas Orbit").unwrap();v.change(t,&c,"running","work_started").unwrap();let choices=vec![EntityOption{label:"Atlas Repo".into(),query:"Atlas Repo Orbit".into(),source:"https://example.invalid/repo".into()},EntityOption{label:"Atlas Service".into(),query:"Atlas Service Orbit".into(),source:"https://example.invalid/service".into()}];v.store_ambiguity(t,&a,&c,choices).unwrap();assert_eq!(decision_question(&v,&v.rows[0]).as_deref(),Some("Welke bedoel je: Atlas Repo of Atlas Service?"));let reference=v.rows[0].reference.clone();assert_eq!(awaiting_refs(&v),vec![reference.clone()]);assert!(v.retry_checked(&reference).is_err());assert!(v.offer_output(t,&a,&reference).is_none());let blob=seal(&[9;32],"owner-fixture",&v).unwrap();let mut v=open(&[9;32],"owner-fixture",blob).unwrap();assert!(v.choose_ambiguity(t,&reference,&c,0).is_none());assert!(v.choose_ambiguity(t,&reference,&a,3).is_none());let (r,_)=v.choose_ambiguity(t,&reference,&a,1).unwrap();assert_eq!(r.query,"Atlas Service Orbit");assert!(awaiting_refs(&v).is_empty());assert!(r.memo_create);assert_eq!(v.rows[0].decision.as_ref().unwrap().id,decision);assert!(v.choose_ambiguity(t,&reference,&a,1).is_none());let c2=v.child(t,&a,"onderzoek","research","Atlas Service Orbit").unwrap();assert_ne!(c,c2);assert_eq!(v.rows.last().unwrap().retry_of.as_deref(),Some(c.as_str()));assert_eq!(v.rows.iter().filter(|r|r.parent.is_none()).count(),1);}

#[test]fn initial_research_and_fresh_product_proof_commit_together(){
 let t=1798675200;let mut v=Ledger::default();let a=v.add(t,"native","research","Openbare feiten over de maan",None).unwrap();let intent=ResearchIntent{mode:"web".into(),query:"Openbare feiten over de maan".into(),question:"Openbare feiten over de maan".into(),memo:true,memo_create:false};
 assert!(v.save_initial_research(t,&a,intent.clone(),true).is_some());assert!(v.rows[0].research.as_ref().unwrap().memo_create);let d=v.rows[0].decision.as_ref().unwrap().clone();assert_eq!(d.approved_action.as_deref(),Some("memo"));assert!(v.save_initial_research(t+1,&a,intent.clone(),false).is_some());assert!(v.rows[0].research.as_ref().unwrap().memo_create);assert_eq!(v.rows[0].decision.as_ref().unwrap().id,d.id);
 let b=v.add(t,"remote","research","Openbare feiten over de maan",None).unwrap();assert!(v.save_initial_research(t,&b,intent.clone(),true).is_none());assert!(v.rows[1].research.is_none());assert!(v.rows[1].decision.is_none());assert!(v.save_initial_research(t,&b,intent,false).is_some());assert!(!v.rows[1].research.as_ref().unwrap().memo_create);assert!(v.rows[1].decision.is_none());
}

}

#[cfg(test)]mod snapshot_group_tests{
 use super::*;
 #[test]fn bounded_snapshot_never_detaches_work_packages(){
  let t=1798675200;let mut v=Ledger::default();
  let first=v.add(t,"native","research","Fictieve hoofdopdracht A",None).unwrap();
  let second=v.add(t+1,"native","research","Fictieve hoofdopdracht B",None).unwrap();
  let third=v.add(t+2,"native","research","Fictieve hoofdopdracht C",None).unwrap();
  let late=v.child(t+3,&first,"onderzoek","research","Fictief laat werkpakket").unwrap();
  for i in 0..98{v.child(t+3+i,&first,"onderzoek","research","Fictief werkpakket A").unwrap();}
  for i in 0..99{v.child(t+4+i,&second,"ontwerp","design","Fictief werkpakket B").unwrap();}
  for i in 0..3{v.child(t+5+i,&third,"kwaliteit","quality","Fictief werkpakket C").unwrap();}
  // Recent child of old parent had previously pushed the parent outside the row slice.
  let (rows,omitted)=snapshot_group_rows(&v,200);
  assert_eq!(rows.len(),200);assert_eq!(omitted,1);
  assert!(rows.iter().any(|r|r.id==first));assert!(rows.iter().any(|r|r.id==late));assert!(rows.iter().any(|r|r.id==second));
  assert!(!rows.iter().any(|r|r.id==third||r.parent.as_deref()==Some(third.as_str())));
  for row in &rows{if let Some(parent)=&row.parent{assert!(rows.iter().any(|p|&p.id==parent&&p.parent.is_none()));}}
  let (small,omitted)=snapshot_group_rows(&v,4);assert_eq!(omitted,2);assert_eq!(small.len(),4);assert_eq!(small[0].id,third);
 }
}

#[cfg(test)]#[test]fn typed_research_registers_exact_authorization_and_reconciles_receipt(){
 let t=1798675200;let mut v=Ledger::default();let key="a".repeat(32);let other="b".repeat(32);let q="openbare fictieve bronnen";let question="Vergelijk de openbare fictieve bronnen.";
 assert!(v.accept_ui_research(t,q,question,"bad-key").is_none());assert!(v.accept_ui_research(t,"mijn huisadres",question,&key).is_none());assert_eq!(v.rows.len(),0);
 let (row,created)=v.accept_ui_research(t,q,question,&key).unwrap();assert!(created);assert_eq!(row.origin,"native");assert_eq!(row.state,"running");assert_eq!(row.evidence,"work_started");assert!(row.research.as_ref().is_some_and(|i|i.memo&&i.memo_create));assert!(row.operation.is_none());assert_eq!(row.decision.as_ref().unwrap().approved_action.as_deref(),Some("memo"));assert_eq!(row.auto_attempts,1);assert_eq!(row.auto_started,Some(t));
 let mut restored:Ledger=serde_json::from_slice(&serde_json::to_vec(&v).unwrap()).unwrap();let (same,created)=restored.accept_ui_research(t+1,q,question,&key).unwrap();assert!(!created);assert_eq!(same.id,row.id);assert_eq!(restored.rows.len(),1);
 assert!(restored.accept_ui_research(t+1,q,"Een gewijzigde vraag.",&key).is_none());let (same,created)=restored.accept_ui_research(t+1,q,question,&other).unwrap();assert!(!created);assert_eq!(same.id,row.id);assert_eq!(restored.rows.len(),1);
 assert!(restored.accept_ui_research(t+1,"een ander publiek onderwerp","Onderzoek een ander publiek onderwerp.",&other).is_none());let (new,created)=restored.accept_ui_research(t+1,"een ander publiek onderwerp","Onderzoek een ander publiek onderwerp.",&"c".repeat(32)).unwrap();assert!(created);assert_ne!(new.id,row.id);assert_eq!(restored.rows.len(),2);
}
