//! Dedicated owner-authenticated Windows/web broker. No generic native API,
//! no cloud inference, no browser-provided location or profile. Disabled until
//! the local trusted UI provisions a server-only key and capability consent.
use axum::{body::to_bytes,extract::{DefaultBodyLimit,State},http::{header,StatusCode},response::{IntoResponse,Response},routing::post,Json,Router};
use base64::{engine::general_purpose::{STANDARD,URL_SAFE_NO_PAD},Engine};
use ring::{aead,hkdf};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use std::{collections::{HashMap,HashSet,VecDeque},sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}},time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
use crate::kaart_data::Laag;
pub(crate) const PORT:u16=47192;
const MAX_PACKET:usize=900_000;const MAX_RESULT:usize=3_000_000;const MAX_PUBLIC_BYTES:usize=2_000_000;
const DOMAIN:&str="focus-web-hermes-v1";
#[derive(Deserialize,Serialize)]#[serde(deny_unknown_fields)]struct Envelope{v:u8,iv:String,ct:String}
struct KeyLen;impl hkdf::KeyType for KeyLen{fn len(&self)->usize{32}}
fn key(secret:&[u8;32],direction:&str)->Option<aead::LessSafeKey>{let salt=hkdf::Salt::new(hkdf::HKDF_SHA256,DOMAIN.as_bytes());let prk=salt.extract(secret);let info=[direction.as_bytes()];let okm=prk.expand(&info,KeyLen).ok()?;let mut k=[0u8;32];okm.fill(&mut k).ok()?;Some(aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM,&k).ok()?))}
fn decrypt(secret:&[u8;32],env:Envelope)->Option<Vec<u8>>{if env.v!=1||env.iv.len()!=16||env.ct.len()>MAX_PACKET{return None}let iv:[u8;12]=URL_SAFE_NO_PAD.decode(env.iv).ok()?.try_into().ok()?;let mut bytes=URL_SAFE_NO_PAD.decode(env.ct).ok()?;let aad=format!("{DOMAIN}:request");let plain=key(secret,"request")?.open_in_place(aead::Nonce::assume_unique_for_key(iv),aead::Aad::from(aad.as_bytes()),&mut bytes).ok()?;if plain.len()>MAX_PACKET{return None}Some(plain.to_vec())}
fn encrypt(secret:&[u8;32],v:&Value)->Option<Envelope>{let mut bytes=serde_json::to_vec(v).ok()?;if bytes.len()>MAX_RESULT{return None}let mut iv=[0u8;12];getrandom::fill(&mut iv).ok()?;let aad=format!("{DOMAIN}:response");key(secret,"response")?.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(iv),aead::Aad::from(aad.as_bytes()),&mut bytes).ok()?;Some(Envelope{v:1,iv:URL_SAFE_NO_PAD.encode(iv),ct:URL_SAFE_NO_PAD.encode(bytes)})}
#[derive(Clone,Deserialize,Serialize)]#[serde(deny_unknown_fields)]pub(crate) struct Turn{vraag:String,antwoord:String}
fn legacy_web_spraak()->bool{true}
#[derive(Deserialize)]#[serde(tag="capability",rename_all="kebab-case",deny_unknown_fields)]enum Op{Status,MemoGrant{},NewsyArchive{#[serde(deserialize_with="required_newsy_cursor")]cursor:Option<String>},NewsyDossiers{#[serde(deserialize_with="required_newsy_cursor")]cursor:Option<String>},NewsyDossier{id:String},NewsyTopicPreference{id:String,hidden:bool},MacLocatie,Hermes{vraag:String,#[serde(default)]#[serde(rename="recenteGesprek")]recent:Vec<Turn>,#[serde(default="legacy_web_spraak")]spraak:bool,#[serde(default)]sessie:Option<String>},HermesAudio{audio:AudioInput,#[serde(default)]#[serde(rename="recenteGesprek")]recent:Vec<Turn>,#[serde(default="legacy_web_spraak")]spraak:bool,#[serde(default)]sessie:Option<String>},VoiceSession{action:SessionAction,sessie:String},WerkritLezen,WerkritOpslaan{#[serde(deserialize_with="required_werkrit_schema")]schema:Option<crate::werkrit_schema::WerkritSchema>},Route{start:RouteStart},KaartLaag{layer:LaagId},WebcamStatus{},WebcamClusters{#[serde(rename="northLat")]north_lat:f64,#[serde(rename="eastLon")]east_lon:f64,#[serde(rename="southLat")]south_lat:f64,#[serde(rename="westLon")]west_lon:f64,zoom:u8},WebcamDetail{id:String,#[serde(default)]vernieuw:bool}}
// Option normally accepts a missing field. Explicit null alone clears the
// owner schedule; omission must be rejected, never interpreted as deletion.
fn required_newsy_cursor<'de,D:serde::Deserializer<'de>>(d:D)->Result<Option<String>,D::Error>{Option::deserialize(d)}
fn required_werkrit_schema<'de,D:serde::Deserializer<'de>>(d:D)->Result<Option<crate::werkrit_schema::WerkritSchema>,D::Error>{Option::deserialize(d)}
fn werkrit_valid(v:&crate::werkrit_schema::WerkritSchema)->bool{
    let t=v.aankomst.as_bytes();
    text(&v.adres,240)&&!v.adres.chars().any(|c|c.is_control())
        &&(1..=5).contains(&v.dagen.len())&&v.dagen.iter().all(|d|(1..=5).contains(d))
        &&v.dagen.iter().collect::<HashSet<_>>().len()==v.dagen.len()
        &&t.len()==5&&t[2]==b':'&&[t[0],t[1],t[3],t[4]].iter().all(u8::is_ascii_digit)
        &&(t[0]-b'0')*10+(t[1]-b'0')<=23&&(t[3]-b'0')*10+(t[4]-b'0')<=59
}
#[derive(Deserialize)]#[serde(rename_all="lowercase")]enum SessionAction{Start,End}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct AudioInput{mime:String,base64:String}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct RouteStart{lat:f64,lon:f64}
#[derive(Clone,Copy,Debug,Deserialize,Eq,Hash,PartialEq)]#[serde(rename_all="snake_case")]enum LaagId{Iss,Satellieten,Vliegtuigen,Ov,Scheepvaart,Verkeer,Natuurgebeurtenissen,Aardbevingen,Radar,Weer,Luchtkwaliteit}
impl LaagId{fn source(self)->Laag{match self{Self::Iss=>Laag::Iss,Self::Satellieten=>Laag::Satellieten,Self::Vliegtuigen=>Laag::Vliegtuigen,Self::Ov=>Laag::Ov,Self::Scheepvaart=>Laag::Scheepvaart,Self::Verkeer=>Laag::Verkeer,Self::Natuurgebeurtenissen=>Laag::Natuurgebeurtenissen,Self::Aardbevingen=>Laag::Aardbevingen,Self::Radar=>Laag::Radar,Self::Weer=>Laag::Weer,Self::Luchtkwaliteit=>Laag::Luchtkwaliteit}}fn id(self)->&'static str{match self{Self::Iss=>"iss",Self::Satellieten=>"satellieten",Self::Vliegtuigen=>"vliegtuigen",Self::Ov=>"ov",Self::Scheepvaart=>"scheepvaart",Self::Verkeer=>"verkeer",Self::Natuurgebeurtenissen=>"natuurgebeurtenissen",Self::Aardbevingen=>"aardbevingen",Self::Radar=>"radar",Self::Weer=>"weer",Self::Luchtkwaliteit=>"luchtkwaliteit"}}}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct Request{id:String,ts:u64,owner:String,op:Op}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64}
fn valid_owner(v:&str)->bool{!v.is_empty()&&v.len()<=254&&v==v.trim().to_ascii_lowercase()&&v.contains('@')&&!v.chars().any(|c|c.is_control()||c.is_whitespace())}
fn text(v:&str,max:usize)->bool{!v.trim().is_empty()&&v.encode_utf16().count()<=max&&v.len()<=max*3&&!v.chars().any(|c|c.is_control()&&!matches!(c,'\n'|'\r'|'\t'))}
impl Request{fn valid(&self,owner:&str,t:u64)->bool{self.owner==owner&&self.id.len()==32&&self.id.bytes().all(|c|c.is_ascii_digit()||matches!(c,b'a'..=b'f'))&&t.abs_diff(self.ts)<=30_000&&match &self.op{Op::Hermes{vraag,recent,sessie,..}=>sessie.as_deref().map_or(true,crate::work_web_session::valid_id)&&text(vraag,2400)&&recent.len()<=3&&recent.iter().all(|t|text(&t.vraag,350)&&text(&t.antwoord,650)),Op::HermesAudio{audio,recent,sessie,..}=>sessie.as_deref().map_or(true,crate::work_web_session::valid_id)&&audio.mime=="audio/wav"&&audio.base64.len()<=640_060&&recent.len()<=3&&recent.iter().all(|t|text(&t.vraag,350)&&text(&t.antwoord,650)),Op::Route{start}=>crate::route_monitor::remote_start(start.lat,start.lon),Op::VoiceSession{sessie,..}=>crate::work_web_session::valid_id(sessie),Op::WerkritOpslaan{schema}=>schema.as_ref().map_or(true,werkrit_valid),Op::WebcamClusters{north_lat,east_lon,south_lat,west_lon,zoom}=>crate::windy_webcams::Bbox{north_lat:*north_lat,east_lon:*east_lon,south_lat:*south_lat,west_lon:*west_lon,zoom:*zoom}.valid(),Op::WebcamDetail{id,..}=>crate::windy_webcams::valid_id(id),Op::NewsyArchive{cursor}|Op::NewsyDossiers{cursor}=>crate::specialist_monitor::valid_news_cursor(cursor.as_deref()),Op::NewsyDossier{id}|Op::NewsyTopicPreference{id,..}=>crate::newsy_topic_preferences::valid_id(id),_=>true}}}
#[derive(Clone,Copy,PartialEq,Eq,Hash)]enum Bucket{Status,MemoGrant,NewsyArchive,NewsyPreference,MacLocation,Hermes,VoiceSession,Route,Werkrit,Layer(LaagId),WebcamStatus,WebcamClusters,WebcamDetail}
impl Op{fn bucket(&self)->Bucket{match self{Self::Status=>Bucket::Status,Self::MemoGrant{}=>Bucket::MemoGrant,Self::NewsyArchive{..}|Self::NewsyDossiers{..}|Self::NewsyDossier{..}=>Bucket::NewsyArchive,Self::NewsyTopicPreference{..}=>Bucket::NewsyPreference,Self::MacLocatie=>Bucket::MacLocation,Self::Hermes{..}|Self::HermesAudio{..}=>Bucket::Hermes,Self::VoiceSession{..}=>Bucket::VoiceSession,Self::WerkritLezen|Self::WerkritOpslaan{..}=>Bucket::Werkrit,Self::Route{..}=>Bucket::Route,Self::KaartLaag{layer}=>Bucket::Layer(*layer),Self::WebcamStatus{}=>Bucket::WebcamStatus,Self::WebcamClusters{..}=>Bucket::WebcamClusters,Self::WebcamDetail{..}=>Bucket::WebcamDetail}}}
#[derive(Default)]struct Rate{seen:HashMap<String,Instant>,starts:HashMap<Bucket,VecDeque<Instant>>,total:VecDeque<Instant>,busy:Vec<Bucket>}
impl Rate{fn reserve(&mut self,id:&str,b:Bucket,at:Instant)->bool{self.seen.retain(|_,t|at.duration_since(*t)<Duration::from_secs(65));if self.seen.contains_key(id)||self.seen.len()>=64{return false}self.total.retain(|t|at.duration_since(*t)<Duration::from_secs(60));let starts=self.starts.entry(b).or_default();starts.retain(|t|at.duration_since(*t)<Duration::from_secs(60));let max=match b{Bucket::Status=>12,Bucket::MemoGrant=>10,Bucket::NewsyArchive=>6,Bucket::NewsyPreference=>8,Bucket::MacLocation=>3,Bucket::Hermes=>4,Bucket::VoiceSession=>8,Bucket::Werkrit=>6,Bucket::Route=>1,Bucket::Layer(_)=>3,Bucket::WebcamStatus=>6,Bucket::WebcamClusters=>6,Bucket::WebcamDetail=>10};if self.busy.contains(&b)||self.busy.len()>=4||self.total.len()>=30||starts.len()>=max{return false}self.seen.insert(id.into(),at);starts.push_back(at);self.total.push_back(at);self.busy.push(b);true}}
#[derive(Clone,Copy,Deserialize)]#[serde(deny_unknown_fields)]pub(crate) struct Grants{pub hermes:bool,pub audio:bool,pub route:bool,pub layers:bool,pub stt:bool,#[serde(default)]pub mac_locatie:bool,#[serde(default)]pub phonic_live:bool}
// Fail closed after a generous bounded number of closed session IDs. There
// is no eviction/reuse within this broker's authenticated owner lifetime.
const MAX_CLOSED_SESSIONS:usize=4096;
#[derive(Default)]struct VoiceState{active:Option<Arc<crate::work_web_session::Session>>,closed:HashSet<String>}
impl VoiceState{
    fn can_start(&self,id:&str)->bool{self.closed.len()<MAX_CLOSED_SESSIONS&&!self.closed.contains(id)}
    fn remember_closed(&mut self,id:String){if self.closed.len()<MAX_CLOSED_SESSIONS{self.closed.insert(id);}}
}
pub(crate) struct Broker{owner:String,secret:Mutex<[u8;32]>,grants:Grants,enabled:AtomicBool,rate:Mutex<Rate>,client:reqwest::Client,voice_session:Mutex<VoiceState>,pub(crate) live_state:Mutex<crate::work_web_phonic::LiveState>,live_bound:AtomicBool}
fn memo_gate(allowed:bool,enabled:bool,locked:bool)->bool{allowed&&enabled&&!locked}
impl Broker{pub(crate) fn new(owner:String,secret:[u8;32],grants:Grants,client:reqwest::Client)->Option<Arc<Self>>{if !valid_owner(&owner)||!crate::verified_work_owner(&owner){return None}Some(Arc::new(Self{owner,secret:Mutex::new(secret),grants,enabled:AtomicBool::new(true),rate:Mutex::new(Rate::default()),client,voice_session:Mutex::new(VoiceState::default()),live_state:Mutex::new(Default::default()),live_bound:AtomicBool::new(false)}))}pub(crate) fn revoke(&self){self.enabled.store(false,Ordering::Release);if let Ok(mut k)=self.secret.lock(){k.fill(0);}if let Ok(mut state)=self.voice_session.lock(){if let Some(s)=state.active.take(){s.cancel();}}}fn allowed(&self)->bool{self.enabled.load(Ordering::Acquire)&&crate::verified_work_owner(&self.owner)}fn capability(&self,b:Bucket)->bool{match b{Bucket::Status=>true,Bucket::MemoGrant|Bucket::NewsyArchive|Bucket::NewsyPreference=>memo_gate(self.allowed(),self.grants.hermes,crate::screen_lock::locked()),Bucket::MacLocation=>self.grants.mac_locatie,Bucket::Hermes=>self.grants.hermes,Bucket::VoiceSession=>false,Bucket::Route|Bucket::Werkrit=>self.grants.route,Bucket::Layer(_)|Bucket::WebcamStatus|Bucket::WebcamClusters|Bucket::WebcamDetail=>self.grants.layers}}}
impl Broker{
    pub(crate) fn live_owner(&self)->&str{&self.owner}
    pub(crate) fn live_allowed(&self)->bool{self.allowed()&&self.grants.phonic_live&&self.grants.hermes&&self.live_bound.load(Ordering::Acquire)}
    pub(crate) fn open_live_ticket(&self,packet:Value)->Option<Vec<u8>>{
        if !self.live_allowed(){return None}
        let env:Envelope=serde_json::from_value(packet).ok()?;
        self.secret.lock().ok().and_then(|k|decrypt(&k,env))
    }
    fn start_session(&self,id:String)->Option<Value>{
        if !self.allowed()||!self.capability(Bucket::VoiceSession)||!crate::work_web_stt::available()||!crate::work_web_voice::available(){return None}
        let mut state=self.voice_session.lock().ok()?;
        if !self.allowed(){return None}
        if !state.can_start(&id){return Some(json!({"actief":false}))}
        if let Some(s)=state.active.as_ref().filter(|s|s.id==id&&s.active()){
            if self.rate.lock().ok().is_some_and(|r|!r.busy.contains(&Bucket::Hermes)){s.touch(crate::work_web_session::IDLE);}return Some(json!({"actief":true}))
        }
        if let Some(previous)=state.active.take(){if previous.id!=id{state.remember_closed(previous.id.clone());}previous.cancel();}
        let session=crate::work_web_session::Session::new(id);
        session.touch(crate::work_web_session::IDLE);
        // No simultaneous model warmup when another local work-web turn is
        // still running (e.g. the browser retried a slow previous call).
        if self.rate.lock().ok().is_some_and(|r|!r.busy.contains(&Bucket::Hermes)){session.prewarm();}
        state.active=Some(session);Some(json!({"actief":true}))
    }
    fn end_session(&self,id:&str)->Option<Value>{
        let mut state=self.voice_session.lock().ok()?;
        // End may reach the Mac before a delayed start. Never resurrect it.
        state.remember_closed(id.to_owned());
        if state.active.as_ref().is_some_and(|s|s.id==id){if let Some(s)=state.active.take(){s.cancel();}}
        Some(json!({"actief":false}))
    }
    fn for_turn(&self,id:Option<&str>)->Option<Option<Arc<crate::work_web_session::Session>>>{
        let Some(id)=id else{return Some(None)};
        let mut state=self.voice_session.lock().ok()?;
        let current=state.active.as_ref().filter(|s|s.id==id)?;
        if current.active(){return Some(Some(current.clone()))}
        // An explicitly recorded/typed turn can wake this same idle-expired
        // session; an ended or replaced session was removed and cannot wake.
        let session=crate::work_web_session::Session::new(id.to_owned());
        state.active=Some(session.clone());
        Some(Some(session))
    }
}
impl Drop for Broker{fn drop(&mut self){if let Ok(k)=self.secret.get_mut(){k.fill(0)}}}
struct Slot(Arc<Broker>,Bucket);impl Drop for Slot{fn drop(&mut self){if let Ok(mut r)=self.0.rate.lock(){r.busy.retain(|b|*b!=self.1)}}}
fn response(code:StatusCode)->Response{(code,[(header::CACHE_CONTROL,"no-store")],Json(json!({"error":"Werkverbinding niet beschikbaar of verzoek geweigerd."}))).into_response()}
fn packet(v:Envelope)->Response{([(header::CACHE_CONTROL,"no-store"),(header::X_CONTENT_TYPE_OPTIONS,"nosniff")],Json(v)).into_response()}
async fn entry(State(b):State<Arc<Broker>>,Json(env):Json<Envelope>)->Response{
    if !b.allowed(){return response(StatusCode::FORBIDDEN)}let Some(bytes)=b.secret.lock().ok().and_then(|k|decrypt(&k,env))else{return response(StatusCode::FORBIDDEN)};
    let Ok(req)=serde_json::from_slice::<Request>(&bytes)else{return response(StatusCode::BAD_REQUEST)};
    if !req.valid(&b.owner,now())||!b.capability(req.op.bucket())||matches!(&req.op,Op::HermesAudio{..}){return response(StatusCode::FORBIDDEN)}let bucket=req.op.bucket();
    if !b.rate.lock().ok().is_some_and(|mut r|r.reserve(&req.id,bucket,Instant::now())){return response(StatusCode::TOO_MANY_REQUESTS)}
    let memo_epoch=matches!(&req.op,Op::MemoGrant{}|Op::NewsyArchive{..}|Op::NewsyDossiers{..}|Op::NewsyDossier{..}|Op::NewsyTopicPreference{..}).then(crate::screen_lock::epoch);let work=b.clone();let id=req.id;let slot=Slot(b.clone(),bucket);
    // Spawn independent, bounded work. A disconnected request does not drop
    // the provider slot early while Apple Maps or local inference still runs.
    let task=tokio::spawn(async move{let _slot=slot;if !work.allowed(){return None}let v=execute(&work,req.op,memo_epoch).await?;work.allowed().then_some(v)});
    let Ok(Ok(Some(value)))=tokio::time::timeout(Duration::from_secs(138),task).await else{return response(StatusCode::SERVICE_UNAVAILABLE)};
    if !b.allowed()||memo_epoch.is_some_and(|epoch|crate::screen_lock::locked()||crate::screen_lock::epoch()!=epoch){return response(StatusCode::FORBIDDEN)}
    let Some(env)=b.secret.lock().ok().and_then(|k|encrypt(&k,&json!({"id":id,"resultaat":value})))else{return response(StatusCode::PAYLOAD_TOO_LARGE)};packet(env)
}
async fn execute(b:&Broker,op:Op,request_epoch:Option<u64>)->Option<Value>{let deadline=Instant::now()+Duration::from_secs(135);match op{
    Op::Status=>{let mut caps=vec!["status"];if b.grants.hermes&&!crate::screen_lock::locked(){caps.extend(["newsy-archive","newsy-dossiers","newsy-dossier","newsy-topic-preference"]);}if b.grants.hermes&&hermes_available(&b.client).await{caps.push("hermes");}if b.live_allowed()&&crate::remote_sam::live_config_available(&b.owner){caps.push("phonic-live");}if b.grants.layers{caps.push("kaart-laag");if crate::windy_webcams::configured(&b.owner).await{caps.push("webcams");}}if b.grants.mac_locatie{caps.push("mac-locatie");}if b.grants.route{caps.push("route");caps.push("werkrit");}Some(json!({"online":true,"capabilities":caps,"meldingenWachten":crate::web_pending(&b.owner)}))},
    Op::MemoGrant{}=>{if !memo_gate(b.allowed(),b.grants.hermes,crate::screen_lock::locked()){return None}let v=crate::memo_grant_for_work_owner(&b.owner).await?;if !b.allowed()||crate::screen_lock::locked(){return None}Some(match v{Some(grant)=>json!({"connected":true,"grant":grant}),None=>json!({"connected":false})})},
    Op::NewsyArchive{cursor}=>{if !memo_gate(b.allowed(),b.grants.hermes,crate::screen_lock::locked()){return None}let v=crate::specialist_monitor::news_archive_page(&b.owner,cursor.as_deref())?;if !b.allowed()||crate::screen_lock::locked(){return None}Some(v)},
    Op::NewsyDossiers{cursor}=>{if !memo_gate(b.allowed(),b.grants.hermes,crate::screen_lock::locked()){return None}let v=crate::newsy_dossier::page(&b.owner,cursor.as_deref())?;if !b.allowed()||crate::screen_lock::locked(){return None}Some(v)},
    Op::NewsyDossier{id}=>{if !memo_gate(b.allowed(),b.grants.hermes,crate::screen_lock::locked()){return None}let v=crate::newsy_dossier::detail(&b.owner,&id)?;if !b.allowed()||crate::screen_lock::locked(){return None}Some(v)},
    Op::NewsyTopicPreference{id,hidden}=>{
        let epoch=request_epoch?;
        let permit=||memo_gate(b.allowed(),b.grants.hermes,crate::screen_lock::locked())&&crate::screen_lock::epoch()==epoch;
        if !permit(){return None}
        let v=crate::newsy_topic_preferences::change(&b.owner,epoch,&id,hidden,&permit)?;
        permit().then_some(v)
    },
    Op::MacLocatie=>crate::route_monitor::remote_mac_location(&||b.allowed()&&b.grants.mac_locatie).await,
    Op::KaartLaag{layer}=>{let permit=||b.allowed()&&b.grants.layers;let r=crate::kaart_data::haal_remote(&b.client,crate::kaart_data::Vraag{laag:layer.source()},&permit).await;if !r.status().is_success()||!permit(){return None}let bytes=to_bytes(r.into_body(),MAX_PUBLIC_BYTES).await.ok()?;if bytes.is_empty(){return None}Some(json!({"tijd":now(),"layer":layer.id(),"bytes":STANDARD.encode(bytes)}))},
    Op::WebcamStatus{}=>{if !b.allowed()||!b.grants.layers{return None}Some(json!({"configured":crate::windy_webcams::configured(&b.owner).await}))},
    Op::WebcamClusters{north_lat,east_lon,south_lat,west_lon,zoom}=>{let permit=||b.allowed()&&b.grants.layers;Some(match crate::windy_webcams::clusters(&b.owner,crate::windy_webcams::Bbox{north_lat,east_lon,south_lat,west_lon,zoom},&permit).await{Ok(v)=>v,Err(e)=>json!({"error":e})})},
    Op::WebcamDetail{id,vernieuw}=>{let permit=||b.allowed()&&b.grants.layers;Some(match crate::windy_webcams::detail(&b.owner,&id,vernieuw,&permit).await{Ok(v)=>v,Err(e)=>json!({"error":e})})},
    Op::Route{start}=>{let permit=||b.allowed()&&b.grants.route;let r=crate::route_monitor::werkroute_remote(&b.owner,start.lat,start.lon,&permit).await.ok()?;if !permit(){return None}Some(json!({"tijd":now(),"minuten":r.minuten,"lijn":r.lijn}))},
    Op::WerkritLezen=>{
        if !b.allowed()||!b.grants.route{return None}
        let stand=crate::werkrit_schema::lees(&b.owner).ok()?;
        if !b.allowed(){return None}serde_json::to_value(stand).ok()
    },
    Op::WerkritOpslaan{schema}=>{
        // Explicit owner UI operation only. Dedicated store validates owner
        // and schema again at the actual atomic write; no generic write API.
        if !b.allowed()||!b.grants.route||!schema.as_ref().map_or(true,werkrit_valid){return None}
        let stand=crate::werkrit_schema::bewaar_met_toestemming(&b.owner,schema,&||b.allowed()&&b.grants.route).ok()?;
        if !b.allowed(){return None}serde_json::to_value(stand).ok()
    },
    Op::VoiceSession{action:SessionAction::Start,sessie}=>b.start_session(sessie),
    Op::VoiceSession{action:SessionAction::End,sessie}=>b.end_session(&sessie),
    Op::Hermes{vraag,recent,spraak,sessie}=>turn(b,WorkQuestion::Text(vraag),recent,spraak,sessie,deadline).await,
    Op::HermesAudio{audio,recent,spraak,sessie}=>turn(b,WorkQuestion::Audio(audio),recent,spraak,sessie,deadline).await
}}
enum WorkQuestion{Text(String),Audio(AudioInput)}
async fn turn(b:&Broker,input:WorkQuestion,recent:Vec<Turn>,spraak:bool,sessie:Option<String>,deadline:Instant)->Option<Value>{
    let warm=b.for_turn(sessie.as_deref())?;
    let run=async{
        let (vraag,from_audio)=match input{
            WorkQuestion::Text(v)=>(v,false),
            WorkQuestion::Audio(audio)=>{
                let raw=STANDARD.decode(audio.base64).ok()?;
                let q=if let Some(s)=&warm{s.recognize(raw).await?}else{crate::work_web_stt::recognize(raw).await?};
                (q,true)
            }
        };
        if !b.allowed(){return None}
        let mut result=answer(b,vraag.clone(),recent,spraak,deadline,warm.as_deref()).await?;
        if from_audio{result["vraag"]=json!(vraag);}
        Some(result)
    };
    if let Some(s)=&warm{
        s.touch(crate::work_web_session::PROCESSING);
        let result=tokio::select!{biased;_=s.cancelled()=>None,result=run=>result};
        if s.active(){s.touch(crate::work_web_session::IDLE);}
        result
    }else{run.await}
}
async fn hermes_available(client:&reqwest::Client)->bool{if !crate::hermes::web_runtime_available(){return false}let r=crate::hermes::status(client).await;if !r.status().is_success(){return false}let Ok(bytes)=to_bytes(r.into_body(),8192).await else{return false};serde_json::from_slice::<Value>(&bytes).ok().is_some_and(|v|v["beschikbaar"]==true)}
fn voice_budget(deadline:Instant,at:Instant)->Option<Duration>{let remaining=deadline.checked_duration_since(at)?;(remaining>=Duration::from_secs(2)).then_some(remaining.min(Duration::from_secs(55)))}
// Only explicit broad Dutch traffic questions select the fixed public read
// capability. Never send the owner's arbitrary words to a new source.
fn web_traffic_intent(vraag:&str)->bool{
    let q=vraag.trim().to_lowercase();
    let mut words=q.split(|c:char|!c.is_alphanumeric()).filter(|s|!s.is_empty()).collect::<Vec<_>>();
    if words.first()==Some(&"sam"){words.remove(0);}
    let q=words.join(" ");
    let q=q.trim_end_matches(" op dit moment").trim_end_matches(" vandaag").trim_end_matches(" nu");
    matches!(q,"wat zijn de files"|"waar staan de files"|"welke files staan er"|"zijn er files"|"staan er files"|"is er file"|"zijn er filemeldingen"|"wat zijn de filemeldingen"|"hoe staat het met de files"|"hoe is het verkeer"|"wat is de verkeerssituatie"|"is er veel file"|"laat de files zien"|"toon de files")
}
async fn answer(b:&Broker,vraag:String,recent:Vec<Turn>,_spraak:bool,_deadline:Instant,_session:Option<&crate::work_web_session::Session>)->Option<Value>{
    // Remote questions never invoke local notification/voice/map dispatch. A
    // validated hint is returned to the initiating browser; it owns the map.
    let mut kaart=false;
    let answer=if web_traffic_intent(&vraag){
        if b.grants.layers&&b.allowed(){let (text,available)=crate::public_info::web_traffic_read(&b.owner).await;kaart=available&&b.allowed();text}
        else{"Ik kan de actuele file-informatie niet raadplegen via deze werkverbinding.".into()}
    }else{crate::hermes::web_question(&b.owner,&vraag,&serde_json::to_value(recent).ok()?,||b.allowed()&&b.grants.hermes).await?};
    if !b.allowed(){return None;}
    let mut value=json!({"antwoord":answer});
    if kaart{value["kaart"]=json!({"laag":"verkeer"});}
    // Work-web text is text-only. All live speech now uses Phonic.
    Some(value)
}
pub(crate) fn router(b:Arc<Broker>)->Router{Router::new().route("/work-bridge/v1",post(entry)).layer(DefaultBodyLimit::max(MAX_PACKET)).with_state(b)}
/// Only callable by explicitly authorized native setup, distinct from existing
/// 47191 mobile gateway, Ollama or native dashboard. No automatic startup.
const SERVICE:&str="focus.work-web-bridge";
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct KeychainConfig{enabled:bool,key:String,grants:Grants}
static ACTIVE:Mutex<Option<(Arc<Broker>,tokio::task::JoinHandle<()>)>>=Mutex::new(None);
static ACTIVATE:tokio::sync::Mutex<()>=tokio::sync::Mutex::const_new(());
/// Called only after verified native Auth.js owner changes. Never accepts
/// credentials through native HTTP, browser JS or an externally supplied URL.
pub(crate) async fn activate_from_keychain(owner:String){
    let _guard=ACTIVATE.lock().await;if !crate::verified_work_owner(&owner){return}
    if ACTIVE.lock().ok().is_some_and(|s|s.as_ref().is_some_and(|(b,task)|b.owner==owner&&b.allowed()&&!task.is_finished())){return}
    revoke_active();
    let Some(Ok(mut bytes))=crate::stil_sleutelhanger(||security_framework::passwords::get_generic_password(SERVICE,&owner))else{return};
    let parsed=serde_json::from_slice::<KeychainConfig>(&bytes);bytes.fill(0);let Ok(config)=parsed else{return};if !config.enabled{return}
    let mut encoded=config.key.into_bytes();let result=URL_SAFE_NO_PAD.decode(&encoded);encoded.fill(0);let Ok(mut decoded)=result else{return};let mut key=[0u8;32];if decoded.len()!=32{decoded.fill(0);return}key.copy_from_slice(&decoded);decoded.fill(0);
    let Ok(client)=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build()else{key.fill(0);return};
    let maybe=Broker::new(owner.clone(),key,config.grants,client);key.fill(0);let Some(b)=maybe else{return};
    let Ok(listener)=tokio::net::TcpListener::bind(("127.0.0.1",PORT)).await else{return};
    let live=if b.grants.phonic_live&&b.grants.hermes{tokio::net::TcpListener::bind(("127.0.0.1",crate::work_web_phonic::PORT)).await.ok()}else{None};
    b.live_bound.store(live.is_some(),Ordering::Release);
    let Ok(mut active)=ACTIVE.lock()else{return};if !b.allowed(){return}
    let serve=b.clone();let task=tokio::spawn(async move{if let Some(live)=live{let data=serve.clone();let _=tokio::join!(async{axum::serve(listener,router(data)).await},async{axum::serve(live,crate::work_web_phonic::router(serve)).await});}else{let _=axum::serve(listener,router(serve)).await;}});*active=Some((b,task));
}
/// Immediately deny all future/in-flight replies and zero the key; closing
/// the listener cannot interrupt other local applications or mobile gateway.
/// A previously accepted remote public read may finish without its paid
/// call, but not after the broker/owner grant is revoked or the Mac locks.
pub(crate) fn detached_research_allowed(owner:&str)->bool{
    !crate::screen_lock::locked()&&ACTIVE.lock().ok().is_some_and(|v|v.as_ref().is_some_and(|(b,task)|b.owner==owner&&!task.is_finished()&&b.live_allowed()))
}
pub(crate) fn revoke_active(){if let Ok(mut active)=ACTIVE.lock(){if let Some((b,task))=active.take(){b.revoke();task.abort();}}}

// A local signed-app settings click may amend only the pre-existing owner
// grant, never create a new Keychain item or expose its key. The macOS item
// handle modification changes data only (not item attributes/access ACL).
#[derive(Deserialize)]#[serde(deny_unknown_fields)]pub(crate) struct LiveGrantAccount{account:String}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]pub(crate) struct LiveGrantChange{account:String,enabled:bool}
fn local_grant_owner(account:&str,epoch:u64)->bool{!crate::screen_lock::locked()&&crate::screen_lock::epoch()==epoch&&crate::verified_work_owner(account)}
fn grant_read(bytes:&[u8])->Result<(bool,bool),&'static str>{
    let config:KeychainConfig=serde_json::from_slice(bytes).map_err(|_|"De bestaande werkverbinding heeft een ongeldige configuratie.")?;
    let mut encoded=config.key.into_bytes();let decoded=URL_SAFE_NO_PAD.decode(&encoded);encoded.fill(0);
    let Ok(mut decoded)=decoded else{return Err("De bestaande werkverbinding heeft een ongeldige configuratie.")};let valid=decoded.len()==32;decoded.fill(0);
    if !valid{return Err("De bestaande werkverbinding heeft een ongeldige configuratie.")}
    Ok((config.grants.phonic_live,config.enabled&&config.grants.hermes))
}
fn grant_patch(bytes:&[u8],enabled:bool)->Result<Option<Vec<u8>>,&'static str>{
    let (current,eligible)=grant_read(bytes)?;
    if enabled&&!eligible{return Err("Activeer eerst de bestaande beveiligde werkverbinding met Hermes.")}
    if current==enabled{return Ok(None)}
    let mut doc:Value=serde_json::from_slice(bytes).map_err(|_|"Werkverbinding ongeldig.")?;
    doc["grants"]["phonic_live"]=json!(enabled);
    let output=serde_json::to_vec(&doc).map_err(|_|"Werkverbinding ongeldig.");
    if let Value::String(key)=doc["key"].take(){let mut key=key.into_bytes();key.fill(0);}
    output.map(Some)
}
fn stop_live_grant_now(owner:&str){
    if let Ok(active)=ACTIVE.lock(){if let Some((b,_))=active.as_ref().filter(|(b,_)|b.owner==owner){b.live_bound.store(false,Ordering::Release);}}
    if crate::phonic::work_live_active(){crate::phonic::stop_remote_if_active();}
}
fn grant_result(v:Result<bool,&'static str>)->Response{
    match v{Ok(enabled)=>([(header::CACHE_CONTROL,"no-store")],Json(json!({"enabled":enabled}))).into_response(),Err(message)=>(StatusCode::SERVICE_UNAVAILABLE,[(header::CACHE_CONTROL,"no-store")],Json(json!({"error":message}))).into_response()}
}
pub(crate) async fn live_grant_status(a:LiveGrantAccount)->Response{
    let owner=a.account.trim().to_ascii_lowercase();let epoch=crate::screen_lock::epoch();
    if !local_grant_owner(&owner,epoch){return response(StatusCode::FORBIDDEN)}
    let result=tokio::task::spawn_blocking(move||{
        let Some(Ok(mut bytes))=crate::stil_sleutelhanger(||security_framework::passwords::get_generic_password(SERVICE,&owner))else{return Err("Bestaande werkverbinding niet beschikbaar. Ontgrendel de sleutelhanger of configureer deze eerst.")};
        let result=grant_read(&bytes).map(|(enabled,_)|enabled);bytes.fill(0);
        if !local_grant_owner(&owner,epoch){return Err("Ontgrendel Focus en meld je opnieuw aan.")}
        result
    }).await.unwrap_or(Err("Werkverbinding niet beschikbaar."));grant_result(result)
}
pub(crate) async fn live_grant_change(a:LiveGrantChange)->Response{
    let owner=a.account.trim().to_ascii_lowercase();let epoch=crate::screen_lock::epoch();let enabled=a.enabled;
    if !local_grant_owner(&owner,epoch){return response(StatusCode::FORBIDDEN)}
    if !enabled{stop_live_grant_now(&owner);}
    let keychain_owner=owner.clone();
    let result=tokio::task::spawn_blocking(move||->Result<(),&'static str>{
        let _slot=crate::KEYCHAIN_SLOT.lock().map_err(|_|"Sleutelhanger niet beschikbaar.")?;
        if !local_grant_owner(&keychain_owner,epoch){return Err("Ontgrendel Focus en meld je opnieuw aan.")}
        // Explicit click permits the ordinary macOS Keychain authorization UI.
        // Never set_generic_password/Add: this existing item handle preserves ACL.
        let (secret,mut item)=security_framework::os::macos::passwords::find_generic_password(None,SERVICE,&keychain_owner).map_err(|_|"Bestaande werkverbinding niet beschikbaar. Ontgrendel de sleutelhanger of configureer deze eerst.")?;
        let patch=grant_patch(secret.as_ref(),enabled);drop(secret);
        if let Some(mut data)=patch?{
            if !local_grant_owner(&keychain_owner,epoch){data.fill(0);return Err("Ontgrendel Focus en meld je opnieuw aan.")}
            let result=item.set_password(&data).map_err(|_|"Sleutelhanger kon de bestaande werkverbinding niet bijwerken.");data.fill(0);result?;
        }
        Ok(())
    }).await.unwrap_or(Err("Werkverbinding niet beschikbaar."));
    if let Err(message)=result{return grant_result(Err(message))}
    if !local_grant_owner(&owner,epoch){return response(StatusCode::FORBIDDEN)}
    // Await listener teardown before rebinding. All non-voice grants reload
    // unchanged from the same existing record; never start a Phonic call here.
    let old=ACTIVE.lock().ok().and_then(|mut s|s.take());
    if let Some((b,task))=old{b.revoke();task.abort();let _=task.await;}
    activate_from_keychain(owner).await;
    grant_result(Ok(enabled))
}
#[cfg(test)]
#[test]fn phonic_live_grant_patch_preserves_other_fields(){
    let fixture=json!({"enabled":true,"key":URL_SAFE_NO_PAD.encode([7;32]),"grants":{"hermes":true,"audio":false,"route":true,"layers":true,"stt":false,"mac_locatie":true}});
    let changed=grant_patch(&serde_json::to_vec(&fixture).unwrap(),true).unwrap().unwrap();let value:Value=serde_json::from_slice(&changed).unwrap();
    let mut expected=fixture;expected["grants"]["phonic_live"]=json!(true);assert_eq!(value,expected);
    let cleared=grant_patch(&changed,false).unwrap().unwrap();let value:Value=serde_json::from_slice(&cleared).unwrap();expected["grants"]["phonic_live"]=json!(false);assert_eq!(value,expected);
}

#[cfg(test)]mod tests{
use super::*;
fn request(secret:&[u8;32],v:Value)->Envelope{let mut bytes=serde_json::to_vec(&v).unwrap();let mut iv=[0u8;12];getrandom::fill(&mut iv).unwrap();key(secret,"request").unwrap().seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(iv),aead::Aad::from(b"focus-web-hermes-v1:request"),&mut bytes).unwrap();Envelope{v:1,iv:URL_SAFE_NO_PAD.encode(iv),ct:URL_SAFE_NO_PAD.encode(bytes)}}
fn read(secret:&[u8;32],v:Envelope)->Value{let iv:[u8;12]=URL_SAFE_NO_PAD.decode(v.iv).unwrap().try_into().unwrap();let mut bytes=URL_SAFE_NO_PAD.decode(v.ct).unwrap();let plain=key(secret,"response").unwrap().open_in_place(aead::Nonce::assume_unique_for_key(iv),aead::Aad::from(b"focus-web-hermes-v1:response"),&mut bytes).unwrap();serde_json::from_slice(plain).unwrap()}
#[test]fn remaining_voice_budget_keeps_text_before_relay_deadline(){let now=Instant::now();assert_eq!(voice_budget(now+Duration::from_secs(100),now),Some(Duration::from_secs(55)));assert_eq!(voice_budget(now+Duration::from_secs(27),now),Some(Duration::from_secs(27)));assert_eq!(voice_budget(now+Duration::from_secs(1),now),None);assert_eq!(voice_budget(now,now+Duration::from_secs(1)),None);}
#[test]fn schema_owner_replay_limits(){let owner="fixture@example.invalid";let t=now();let id="a".repeat(32);let valid=json!({"id":id,"owner":owner,"ts":t,"op":{"capability":"route","start":{"lat":52.123,"lon":4.456}}});let req:Request=serde_json::from_value(valid.clone()).unwrap();assert!(req.valid(owner,t));assert!(!req.valid("another@example.invalid",t));assert!(!req.valid(owner,t+31_000));let mut bad=valid.clone();bad["op"]["start"]["lat"]=json!(48.0);assert!(!serde_json::from_value::<Request>(bad).unwrap().valid(owner,t));let mut bad=valid.clone();bad["op"]["start"]["lat"]=json!(52.1234);assert!(!serde_json::from_value::<Request>(bad).unwrap().valid(owner,t));let mut wrong=valid.clone();wrong["op"]["lat"]=json!(52);assert!(serde_json::from_value::<Request>(wrong).is_err());let mut wrong=valid.clone();wrong["op"]=json!({"capability":"kaart-laag","layer":"https://fixture.invalid"});assert!(serde_json::from_value::<Request>(wrong).is_err());let mut r=Rate::default();let at=Instant::now();assert!(r.reserve(&req.id,Bucket::Route,at));r.busy.clear();assert!(!r.reserve(&req.id,Bucket::Route,at));assert!(!r.reserve(&"b".repeat(32),Bucket::Route,at));assert!(r.reserve(&"b".repeat(32),Bucket::Route,at+Duration::from_secs(66)));}
#[test]fn interoperable_node_fixture(){let secret=[7u8;32];let env:Envelope=serde_json::from_str(r#"{"v":1,"iv":"BAQEBAQEBAQEBAQE","ct":"zIk0KsfkAcArMUeN1aHO5dwymJhgW0dggfADZNtfYTERcBTCJPwFnDnZ-w"}"#).unwrap();let v:Value=serde_json::from_slice(&decrypt(&secret,env).unwrap()).unwrap();assert_eq!(v["fixture"],"Node → Rust");let e=encrypt(&secret,&json!({"fixture":"Rust"})).unwrap();assert_eq!(read(&secret,e)["fixture"],"Rust");}
#[tokio::test]async fn real_router_status_replay_revoke_no_sources(){let owner="fixture-work-bridge@example.invalid";crate::bind_work_owner("fixture-key-cookie",Some(owner));assert!(!crate::set_web_pending("wrong-cookie",owner,true));assert!(!crate::set_web_pending("fixture-key-cookie","other@example.invalid",true));assert!(crate::set_web_pending("fixture-key-cookie",owner,true));let secret=[8u8;32];let grants=Grants{hermes:false,audio:false,route:false,layers:false,stt:false,mac_locatie:false,phonic_live:false};let b=Broker::new(owner.into(),secret,grants,reqwest::Client::new()).unwrap();let listener=tokio::net::TcpListener::bind(("127.0.0.1",0)).await.unwrap();let addr=listener.local_addr().unwrap();let router_b=b.clone();let server=tokio::spawn(async move{axum::serve(listener,router(router_b)).await.unwrap();});let url=format!("http://{addr}/work-bridge/v1");let client=reqwest::Client::new();let packet=request(&secret,json!({"id":"a".repeat(32),"ts":now(),"owner":owner,"op":{"capability":"status"}}));let encoded=serde_json::to_vec(&packet).unwrap();let send=||client.post(&url).header("content-type","application/json").body(encoded.clone());let r=send().send().await.unwrap();assert_eq!(r.status(),200);let v=read(&secret,r.json().await.unwrap());assert_eq!(v["resultaat"]["online"],true);assert_eq!(v["resultaat"]["capabilities"],json!(["status"]));assert_eq!(v["resultaat"]["meldingenWachten"],true);assert!(!crate::web_pending("other@example.invalid"));assert_eq!(send().send().await.unwrap().status(),429);let wrong=request(&[9;32],json!({"id":"b".repeat(32),"ts":now(),"owner":owner,"op":{"capability":"status"}}));assert_eq!(client.post(&url).json(&wrong).send().await.unwrap().status(),403);let denied=request(&secret,json!({"id":"c".repeat(32),"ts":now(),"owner":owner,"op":{"capability":"route","start":{"lat":52.123,"lon":4.456}}}));assert_eq!(client.post(&url).json(&denied).send().await.unwrap().status(),403);b.revoke();assert!(b.secret.lock().unwrap().iter().all(|v|*v==0));assert_eq!(send().send().await.unwrap().status(),403);server.abort();crate::clear_work_owner();}
}


#[cfg(test)]
#[test] fn work_web_traffic_intent_does_not_forward_arbitrary_queries(){
    for q in ["Wat zijn de files?","Sam, zijn er files op dit moment?","Hoe is het verkeer nu?","Laat de files zien."]{assert!(web_traffic_intent(q),"{q}");}
    for q in ["Open mijn files","Welke files staan er op mijn Mac","Zijn er files bij mijn werk","Zijn er files op de A9?","Stuur de file naar iemand","Files uploaden"]{assert!(!web_traffic_intent(q),"{q}");}
    let old:Op=serde_json::from_value(json!({"capability":"hermes","vraag":"Test","recenteGesprek":[]})).unwrap();
    assert!(matches!(old,Op::Hermes{spraak:true,..}));
    let muted:Op=serde_json::from_value(json!({"capability":"hermes","vraag":"Test","recenteGesprek":[],"spraak":false})).unwrap();
    assert!(matches!(muted,Op::Hermes{spraak:false,..}));
    assert!(serde_json::from_value::<Op>(json!({"capability":"hermes","vraag":"Test","recenteGesprek":[],"spraak":"ja"})).is_err());
}

#[cfg(test)]
#[test]fn warm_session_closed_ids_are_not_reopened(){
    let mut state=VoiceState::default();
    let old="a".repeat(32);let current="b".repeat(32);
    assert!(state.can_start(&old));
    state.remember_closed(old.clone());
    assert!(!state.can_start(&old));assert!(state.can_start(&current));
    for i in 0..MAX_CLOSED_SESSIONS{state.remember_closed(format!("{i:032x}"));}
    assert_eq!(state.closed.len(),MAX_CLOSED_SESSIONS);
    assert!(!state.can_start(&old));assert!(!state.can_start(&current));
}

#[cfg(test)]
#[test]fn work_web_werkrit_requires_explicit_schema_and_strict_shape(){
    let owner="fixture@example.invalid";let ts=now();
    let parse=|op:Value|serde_json::from_value::<Request>(json!({"id":"a".repeat(32),"owner":owner,"ts":ts,"op":op}));
    assert!(parse(json!({"capability":"werkrit-opslaan"})).is_err());
    assert!(parse(json!({"capability":"werkrit-opslaan","schema":null})).unwrap().valid(owner,ts));
    let schema=json!({"adres":"Voorbeeldstraat 1","dagen":[1,3,5],"aankomst":"08:45"});
    let req=parse(json!({"capability":"werkrit-opslaan","schema":schema})).unwrap();
    assert!(req.valid(owner,ts));assert!(!req.valid("other@example.invalid",ts));assert!(!req.valid(owner,ts+31_000));
    for (dagen,aankomst) in [(json!([1,1]),"08:00"),(json!([6]),"08:00"),(json!([]),"08:00"),(json!([1]),"25:00"),(json!([1]),"08:60")] {
        let op=json!({"capability":"werkrit-opslaan","schema":{"adres":"Voorbeeldstraat 1","dagen":dagen,"aankomst":aankomst}});
        assert!(!parse(op).unwrap().valid(owner,ts));
    }
    assert!(parse(json!({"capability":"werkrit-opslaan","schema":{"adres":"Voorbeeldstraat 1","dagen":[1],"aankomst":"08:00","extra":true}})).is_err());
}

#[test]fn memo_grant_private_schema_gate(){let owner="fixture@example.invalid";let t=now();let op=json!({"id":"a".repeat(32),"owner":owner,"ts":t,"op":{"capability":"memo-grant"}});let req:Request=serde_json::from_value(op.clone()).unwrap();assert!(req.valid(owner,t));assert!(!req.valid("different@example.invalid",t));assert!(!req.valid(owner,t+31000));let mut malformed=op;malformed["op"]["folder"]=json!("untrusted-folder");assert!(serde_json::from_value::<Request>(malformed).is_err());assert!(memo_gate(true,true,false));assert!(!memo_gate(true,true,true));assert!(!memo_gate(true,false,false));assert!(!memo_gate(false,true,false));let mut r=Rate::default();let at=Instant::now();assert!(r.reserve(&req.id,Bucket::MemoGrant,at));r.busy.clear();assert!(!r.reserve(&req.id,Bucket::MemoGrant,at));}

#[cfg(test)]mod newsy_bridge_tests{use super::*;
 #[test]fn newsy_story_preference_exact_mutation_shape(){
  let owner="fixture@example.invalid";let t=now();let op=json!({"id":"a".repeat(32),"owner":owner,"ts":t,"op":{"capability":"newsy-topic-preference","id":"b".repeat(64),"hidden":true}});
  let req:Request=serde_json::from_value(op.clone()).unwrap();assert!(req.valid(owner,t));assert!(!req.valid("other@example.invalid",t));assert!(matches!(req.op.bucket(),Bucket::NewsyPreference));
  let mut bad=op.clone();bad["op"]["id"]=json!("Cuba");assert!(!serde_json::from_value::<Request>(bad).unwrap().valid(owner,t));
  let mut bad=op.clone();bad["op"]["hidden"]=json!("true");assert!(serde_json::from_value::<Request>(bad).is_err());
  let mut bad=op;bad["op"]["subject"]=json!("Cuba");assert!(serde_json::from_value::<Request>(bad).is_err());
  assert!(!memo_gate(true,true,true));assert!(!memo_gate(true,false,false));
 }
 #[test]fn newsy_archive_exact_cursor_and_owner(){
  let owner="fixture@example.invalid";let t=now();let id="b".repeat(32);
  let input=|op|json!({"id":id,"ts":t,"owner":owner,"op":op});
  let r:Request=serde_json::from_value(input(json!({"capability":"newsy-archive","cursor":null}))).unwrap();
  assert!(r.valid(owner,t));assert!(!r.valid("other@example.invalid",t));assert_eq!(r.op.bucket()==Bucket::NewsyArchive,true);
  assert!(serde_json::from_value::<Request>(input(json!({"capability":"newsy-archive"}))).is_err());
  assert!(serde_json::from_value::<Request>(input(json!({"capability":"newsy-archive","cursor":null,"account":"other@example.invalid"}))).is_err());
  let bad:Request=serde_json::from_value(input(json!({"capability":"newsy-archive","cursor":"https://example.invalid"}))).unwrap();assert!(!bad.valid(owner,t));
  assert!(memo_gate(true,true,false));assert!(!memo_gate(true,true,true));assert!(!memo_gate(true,false,false));
 }
}
