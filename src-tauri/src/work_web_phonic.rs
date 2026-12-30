//! Dedicated owner-authenticated realtime Phonic lane. Never expose the
//! Tailscale listener, provider credential, Mac microphone or Mac speaker.
use axum::{extract::{ws::{Message,WebSocket,WebSocketUpgrade},State},response::{IntoResponse,Response},routing::get,Router};
use base64::{engine::general_purpose::{STANDARD,URL_SAFE_NO_PAD},Engine};
use ring::aead;
use serde::Deserialize;
use serde_json::{json,Value};
use std::{collections::{HashMap,VecDeque},sync::{Arc,atomic::{AtomicBool,AtomicU64,Ordering}},time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
use tokio::sync::mpsc;
use crate::work_web_bridge::Broker;
pub(crate) const PORT:u16=47193;
const MAX_AUDIO:usize=500_000;
static NEXT:AtomicU64=AtomicU64::new(1<<48);
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64}
fn valid_id(id:&str)->bool{id.len()==32&&id.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct Auth{#[serde(rename="type")]kind:String,envelope:Value}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct Ticket{id:String,ts:u64,owner:String,op:LiveOp}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct LiveOp{capability:String,sessie:String,key:String,expires:u64}
impl Ticket{
    fn valid(&self,owner:&str,t:u64)->bool{
        self.owner==owner&&valid_id(&self.id)&&valid_id(&self.op.sessie)&&self.id!=self.op.sessie&&self.op.capability=="phonic-live"
        &&self.ts.abs_diff(t)<=30_000&&self.op.expires>=t&&self.op.expires>=self.ts&&self.op.expires-self.ts<=30_000&&self.op.key.len()==43
    }
}
#[derive(Default)]pub(crate) struct LiveState{used:HashMap<String,Instant>,starts:VecDeque<Instant>,active:Option<String>}
impl LiveState{
    fn claim(&mut self,id:&str,sessie:&str,t:Instant)->bool{
        self.used.retain(|_,at|t.duration_since(*at)<Duration::from_secs(65));self.starts.retain(|at|t.duration_since(*at)<Duration::from_secs(60));
        if self.active.is_some()||self.used.contains_key(id)||self.used.contains_key(sessie)||self.used.len()>=32||self.starts.len()>=6{return false}
        self.used.insert(id.into(),t);self.used.insert(sessie.into(),t);self.starts.push_back(t);self.active=Some(sessie.into());true
    }
}
struct Lease{broker:Arc<Broker>,sessie:String,epoch:u64,permit:Arc<AtomicBool>,started:Option<u64>}
impl Lease{
    fn allowed(&self)->bool{self.permit.load(Ordering::Acquire)&&self.denied_cause().is_none()}
    fn denied_cause(&self)->Option<&'static str>{if !self.broker.live_allowed(){Some("revoked")}else if crate::screen_lock::epoch()!=self.epoch{Some("lock_changed")}else if !crate::remote_sam::live_config_available(self.broker.live_owner()){Some("config_disabled")}else{None}}
}
impl Drop for Lease{fn drop(&mut self){
    self.permit.store(false,Ordering::Release);
    if let Some(id)=self.started{crate::phonic::stop_remote(id);}
    if let Ok(mut state)=self.broker.live_state.lock(){if state.active.as_deref()==Some(&self.sessie){state.active=None;}}
}}
// Per-direction disjoint nonce space with strictly contiguous sequence numbers.
struct Codec{key:aead::LessSafeKey,sessie:String,recv:u64,send:u64}
impl Codec{
    fn new(raw:&[u8;32],sessie:String)->Option<Self>{Some(Self{key:aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM,raw).ok()?),sessie,recv:0,send:0})}
    fn nonce(seq:u64,server:bool)->aead::Nonce{let mut n=[0;12];n[..4].copy_from_slice(if server{b"SRVR"}else{b"CLNT"});n[4..].copy_from_slice(&seq.to_be_bytes());aead::Nonce::assume_unique_for_key(n)}
    fn aad(&self,server:bool,header:&[u8])->Vec<u8>{let mut a=format!("focus-phonic-live-v1:{}:{}",self.sessie,if server{"server"}else{"client"}).into_bytes();a.extend_from_slice(header);a}
    fn seal(&mut self,kind:u8,payload:&[u8])->Option<Vec<u8>>{
        if !matches!(kind,1|2)||payload.is_empty()||payload.len()>MAX_AUDIO{return None}
        let seq=self.send;let next=seq.checked_add(1)?;let mut header=vec![kind];header.extend_from_slice(&seq.to_be_bytes());
        let mut bytes=payload.to_vec();self.key.seal_in_place_append_tag(Self::nonce(seq,true),aead::Aad::from(self.aad(true,&header)),&mut bytes).ok()?;
        self.send=next;header.extend_from_slice(&bytes);Some(header)
    }
    fn open(&mut self,frame:&[u8])->Option<(u8,Vec<u8>)>{
        if frame.len()<26||frame.len()>4096||!matches!(frame[0],1|2){return None}
        let seq=u64::from_be_bytes(frame[1..9].try_into().ok()?);if seq!=self.recv{return None}
        let mut bytes=frame[9..].to_vec();let plain=self.key.open_in_place(Self::nonce(seq,false),aead::Aad::from(self.aad(false,&frame[..9])),&mut bytes).ok()?.to_vec();
        self.recv=seq.checked_add(1)?;Some((frame[0],plain))
    }
}
#[derive(Deserialize)]#[serde(tag="type",rename_all="lowercase",deny_unknown_fields)]enum Control{Start,Stop,Feedback{token:String}}
async fn send(socket:&mut WebSocket,codec:&mut Codec,kind:u8,data:&[u8])->bool{
    let Some(frame)=codec.seal(kind,data)else{return false};tokio::time::timeout(Duration::from_secs(3),socket.send(Message::Binary(frame.into()))).await.is_ok_and(|r|r.is_ok())
}
async fn control(socket:&mut WebSocket,codec:&mut Codec,event:Value)->bool{send(socket,codec,2,event.to_string().as_bytes()).await}
fn terminal(v:&Value)->bool{v["type"]=="ended"||v["type"]=="state"&&v["active"]==false}
fn terminal_packet(v:&Value)->Value{
    // Native stop emits ended before state:error. Keep only a fixed safe
    // failure code; the raw provider/local message is never transmitted.
    let cause=match v["cause"].as_str(){
        Some("provider_rejected"|"provider_config_tools"|"provider_config_voice"|"provider_config_model"|"provider_config")=>Some("provider_rejected"),Some("provider_timeout")=>Some("provider_timeout"),
        Some("transport")=>Some("transport"),Some("audio_overflow")=>Some("audio_overflow"),Some("send_queue_full")=>Some("send_queue_full"),
        Some("budget_limit")=>Some("budget_limit"),Some("local_busy")=>Some("local_busy"),
        Some("local_error"|"offer_audio_route")=>Some("local_error"),
        _ if v["state"]=="error"=>Some("local_error"),_=>None,
    };
    if let Some(cause)=cause{json!({"type":"error","cause":cause})}else{json!({"type":"ended"})}
}
fn queued_terminal(rx:&mut mpsc::Receiver<Value>)->Option<Value>{while let Ok(v)=rx.try_recv(){if terminal(&v){return Some(terminal_packet(&v))}}None}
fn denied_packet(lease:&Lease)->Value{if let Some(cause)=lease.denied_cause(){json!({"type":"error","cause":cause})}else{json!({"type":"ended"})}}
async fn upgrade(State(b):State<Arc<Broker>>,ws:WebSocketUpgrade)->Response{ws.max_message_size(8192).max_frame_size(8192).on_upgrade(move|s|serve(s,b)).into_response()}
pub(crate) fn router(b:Arc<Broker>)->Router{Router::new().route("/phonic-live/v1",get(upgrade)).with_state(b)}
async fn serve(mut socket:WebSocket,broker:Arc<Broker>){
    // Authenticate before reserving any provider session; invalid peers get no
    // response or credential details. All further application frames encrypted.
    let Ok(Some(Ok(Message::Text(raw))))=tokio::time::timeout(Duration::from_secs(5),socket.recv()).await else{return};
    let Ok(auth)=serde_json::from_str::<Auth>(&raw)else{return};if auth.kind!="auth"{return}
    let Some(mut bytes)=broker.open_live_ticket(auth.envelope)else{return};
    let result=serde_json::from_slice::<Ticket>(&bytes);bytes.fill(0);let Ok(ticket)=result else{return};
    if !ticket.valid(broker.live_owner(),now())||!crate::remote_sam::live_config_available(broker.live_owner()){return}
    let mut encoded=ticket.op.key.into_bytes();let decoded=URL_SAFE_NO_PAD.decode(&encoded);encoded.fill(0);let Ok(mut decoded)=decoded else{return};
    let Ok(mut key):Result<[u8;32],_>=decoded.as_slice().try_into()else{decoded.fill(0);return};decoded.fill(0);
    let codec=Codec::new(&key,ticket.op.sessie.clone());key.fill(0);let Some(mut codec)=codec else{return};
    let claimed=broker.live_state.lock().ok().is_some_and(|mut state|state.claim(&ticket.id,&ticket.op.sessie,Instant::now()));if !claimed{return}
    let mut lease=Lease{broker,sessie:ticket.op.sessie,epoch:crate::screen_lock::epoch(),permit:Arc::new(AtomicBool::new(true)),started:None};
    if !lease.allowed()||!control(&mut socket,&mut codec,json!({"type":"ready"})).await{return}
    let (tx,mut rx)=mpsc::channel::<Value>(100);let mut tx=Some(tx);
    let auth_at=Instant::now();let mut started_at=None::<Instant>;let mut window=Instant::now();let mut frames=0u32;
    let mut poll=tokio::time::interval(Duration::from_millis(200));
    loop{tokio::select!{
        _=poll.tick()=>{
            if !lease.allowed(){let packet=queued_terminal(&mut rx).unwrap_or_else(||denied_packet(&lease));let _=control(&mut socket,&mut codec,packet).await;break}
            if started_at.map_or(auth_at.elapsed()>Duration::from_secs(30),|t|t.elapsed()>Duration::from_secs(300)){let packet=if started_at.is_none(){json!({"type":"error","cause":"start_failed"})}else{json!({"type":"ended"})};let _=control(&mut socket,&mut codec,packet).await;break}
        }
        incoming=socket.recv()=>{match incoming{
            Some(Ok(Message::Binary(data)))=>{
                if !lease.allowed(){let packet=queued_terminal(&mut rx).unwrap_or_else(||denied_packet(&lease));let _=control(&mut socket,&mut codec,packet).await;break}let Some((kind,plain))=codec.open(&data)else{break};
                if kind==2{if plain.len()>2048{break}match serde_json::from_slice::<Control>(&plain){
                    Ok(Control::Stop)=>break,
                    Ok(Control::Feedback{token}) if token.len()==32&&token.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))=>{if let Some(id)=lease.started{let _=crate::phonic::remote_research_feedback(id,&token);}},
                    Ok(Control::Start) if lease.started.is_none()&&auth_at.elapsed()<=Duration::from_secs(30)=>{
                        let id=NEXT.fetch_add(1,Ordering::Relaxed);let Some(tx)=tx.take()else{break};
                        if crate::remote_sam::start_work_live(lease.broker.live_owner(),id,tx,lease.permit.clone(),lease.epoch).is_err(){let _=control(&mut socket,&mut codec,json!({"type":"error","cause":"start_failed"})).await;break}
                        lease.started=Some(id);started_at=Some(Instant::now());
                    },_=>break,
                }}else{
                    let Some(id)=lease.started else{break};if plain.len()!=640{break}
                    if window.elapsed()>=Duration::from_secs(1){window=Instant::now();frames=0;}frames+=1;if frames>70||!crate::phonic::remote_audio(id,&plain){break}
                }
            },Some(Ok(Message::Ping(_)|Message::Pong(_)))=>{},_=>break,
        }}
        event=rx.recv()=>{
            let Some(v)=event else{break};
            if terminal(&v){let _=control(&mut socket,&mut codec,terminal_packet(&v)).await;break}
            if !lease.allowed(){let packet=queued_terminal(&mut rx).unwrap_or_else(||denied_packet(&lease));let _=control(&mut socket,&mut codec,packet).await;break}
            match v["type"].as_str(){
                Some("remote_audio")=>{let Some(bytes)=v["audio"].as_str().and_then(|s|STANDARD.decode(s).ok()).filter(|b|!b.is_empty()&&b.len()<=MAX_AUDIO&&b.len()%2==0)else{break};if !send(&mut socket,&mut codec,1,&bytes).await{break}},
                Some("state")=>{let state=v["state"].as_str().unwrap_or("error");let state=if matches!(state,"connecting"|"listening"|"thinking"|"speaking"|"idle"|"error"){state}else{"connecting"};let active=v["active"].as_bool().unwrap_or(false);if !control(&mut socket,&mut codec,json!({"type":"state","state":state,"active":active})).await||!active{break}},
                Some("remote_interrupt")=>{if !control(&mut socket,&mut codec,json!({"type":"remote_interrupt"})).await{break}},
                Some("remote_speech_ended")=>{if !control(&mut socket,&mut codec,json!({"type":"remote_speech_ended"})).await{break}},
                Some("research_feedback")=>{if let Some(token)=v["token"].as_str().filter(|s|s.len()==32&&s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))){if !control(&mut socket,&mut codec,json!({"type":"research_feedback","token":token})).await{break}}},
                _=>{}, // never return provider transcript, credential/IDs or diagnostics
            }
        }
    }}
}
#[cfg(test)]mod tests{
use super::*;
#[test]fn phonic_live_ticket_and_frame_replay(){
    let t=now();let owner="fixture@example.invalid";let ticket:Ticket=serde_json::from_value(json!({"id":"a".repeat(32),"ts":t,"owner":owner,"op":{"capability":"phonic-live","sessie":"b".repeat(32),"key":URL_SAFE_NO_PAD.encode([7;32]),"expires":t+25_000}})).unwrap();
    assert!(ticket.valid(owner,t));assert!(!ticket.valid("other@example.invalid",t));assert!(!ticket.valid(owner,t+26_000));
    let mut state=LiveState::default();let at=Instant::now();assert!(state.claim(&ticket.id,&ticket.op.sessie,at));state.active=None;assert!(!state.claim(&ticket.id,&ticket.op.sessie,at));
    let mut codec=Codec::new(&[7;32],ticket.op.sessie).unwrap();let mut header=vec![2];header.extend_from_slice(&0u64.to_be_bytes());let mut c=b"{\"type\":\"start\"}".to_vec();codec.key.seal_in_place_append_tag(Codec::nonce(0,false),aead::Aad::from(codec.aad(false,&header)),&mut c).unwrap();header.extend_from_slice(&c);
    assert!(matches!(serde_json::from_slice::<Control>(&codec.open(&header).unwrap().1),Ok(Control::Start)));assert!(codec.open(&header).is_none());let server_frame=codec.seal(2,b"{}").unwrap();assert!(codec.open(&server_frame).is_none());
    assert_eq!(terminal_packet(&json!({"type":"ended","cause":"provider_rejected","message":"PRIVATE"})),json!({"type":"error","cause":"provider_rejected"}));
    assert_eq!(terminal_packet(&json!({"type":"state","state":"error","active":false,"cause":"budget_limit"})),json!({"type":"error","cause":"budget_limit"}));
    assert_eq!(terminal_packet(&json!({"type":"ended","cause":"idle_timeout"})),json!({"type":"ended"}));
    assert_eq!(terminal_packet(&json!({"type":"ended","cause":"send_queue_full","message":"PRIVATE"})),json!({"type":"error","cause":"send_queue_full"}));
}
}
