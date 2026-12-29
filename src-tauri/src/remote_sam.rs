//! Private mobile speech gateway. Only the dedicated loopback listener may be
//! shared using Tailscale Serve; never expose the existing native API or Ollama.
use axum::{extract::{ws::{Message,WebSocket,WebSocketUpgrade},Request},middleware::{self,Next},http::{header,HeaderMap,StatusCode},response::{IntoResponse,Response},routing::get,Json,Router};
use base64::{engine::general_purpose::{URL_SAFE_NO_PAD,STANDARD},Engine};
use security_framework::passwords::{get_generic_password,set_generic_password,delete_generic_password};
use serde::Deserialize;
use serde_json::{json,Value};
use sha2::{Sha256,Digest};
use std::{sync::{Mutex,atomic::{AtomicU64,Ordering}},time::{Duration,Instant}};
use tokio::sync::mpsc;
const WEB_ORIGIN:&str="https://dw-gskin.vercel.app";
const SERVICE:&str="me.danwet.gskin.mobile-sam";
pub const PORT:u16=47191;
static CONFIG:Mutex<Option<crate::phonic::Start>>=Mutex::new(None);
static NEXT:AtomicU64=AtomicU64::new(1);
static BUSY:Mutex<Option<u64>>=Mutex::new(None);
static PAIR_LOCK:Mutex<()>=Mutex::new(());
static PAIR_CACHE:Mutex<Option<(String,Value)>>=Mutex::new(None);
static LAST_REQUEST:Mutex<Option<Value>>=Mutex::new(None);
static LAST_HEALTH:Mutex<Option<Value>>=Mutex::new(None);
#[derive(Deserialize)] pub struct Config{enabled:bool,#[serde(flatten)] start:crate::phonic::Start}
#[derive(Deserialize)] pub struct Pair{account:String,#[serde(default)] revoke:bool}
fn error(code:StatusCode,text:&str)->Response{(code,[(header::CACHE_CONTROL,"no-store")],Json(json!({"error":text}))).into_response()}
fn ok(v:Value)->Response{([(header::CACHE_CONTROL,"no-store")],Json(v)).into_response()}
fn identity(account:&str)->Option<String>{
    let a=account.trim().to_ascii_lowercase();if a.len()>254||!a.contains('@')||a.chars().any(|c|c.is_control()||c.is_whitespace()){return None}
    Some(format!("{:x}",Sha256::digest(a.as_bytes())))
}
fn hash(token:&str)->[u8;32]{Sha256::digest(token.as_bytes()).into()}
fn equal(a:&[u8],b:&[u8])->bool{a.len()==b.len()&&a.iter().zip(b).fold(0u8,|d,(&x,&y)|d|(x^y))==0}
fn cache_pair(id:&str,v:Value){if let Ok(mut c)=PAIR_CACHE.lock(){*c=Some((id.into(),v));}}
pub fn clear_pair_cache(){if let Ok(mut c)=PAIR_CACHE.lock(){*c=None;}}
fn parse_pair(account:&str)->Option<Value>{
    let id=identity(account)?;
    if let Some(v)=PAIR_CACHE.lock().ok().and_then(|c|c.as_ref().filter(|(k,_)|k==&id).map(|(_,v)|v.clone())){return Some(v)}
    crate::stil_sleutelhanger(||get_generic_password(SERVICE,&id).ok()).flatten().and_then(|b|serde_json::from_slice(&b).ok())
}
/// Trigger only from the user's explicit unlock action in the local app.
/// The pair hash stays inside the process; no code or login is returned.
pub fn unlock_pair(account:&str)->&'static str{
    let Some(id)=identity(account)else{return "locked"};
    let Ok(_pair)=PAIR_LOCK.lock()else{return "locked"};
    let read={let Ok(_slot)=crate::KEYCHAIN_SLOT.lock()else{return "locked"};get_generic_password(SERVICE,&id)};
    match read{Ok(b)=>match serde_json::from_slice::<Value>(&b){Ok(v)=>{cache_pair(&id,v);"ready"},Err(_)=>"locked"},Err(e) if e.code()==-25300=>"missing",Err(_)=>"locked"}
}
fn pairing_set(account:&str,v:&Value)->bool{
    let Some(id)=identity(account)else{return false};if set_generic_password(SERVICE,&id,v.to_string().as_bytes()).is_ok(){cache_pair(&id,v.clone());true}else{false}
}
pub fn disable(){if let Ok(mut c)=CONFIG.lock(){*c=None;}crate::phonic::stop_remote_if_active();}
pub fn configure(a:Config)->Response{
    if identity(&a.start.account).is_none(){return error(StatusCode::BAD_REQUEST,"Geen geldig Focus-account.")}
    if !a.enabled{disable();return ok(json!({"enabled":false}))}
    if !(1..=428).contains(&a.start.limit_minutes)||!(1..=31).contains(&a.start.reset_day){return error(StatusCode::BAD_REQUEST,"Ongeldige budgetinstellingen.")}
    let Some(key)=crate::phonic::account_key(&a.start.account)else{disable();return error(StatusCode::BAD_REQUEST,"Sla eerst de Phonic-sleutel op.")};drop(key);
    let account=a.start.account.clone();
    if let Ok(mut c)=CONFIG.lock(){if c.as_ref().is_some_and(|c|c.account!=account){crate::phonic::stop_remote_if_active()}*c=Some(a.start);}
    ok(json!({"enabled":true,"paired":parse_pair(&account).is_some(),"port":PORT}))
}
pub fn pair(a:Pair)->Response{
    let Ok(_lock)=PAIR_LOCK.lock()else{return error(StatusCode::CONFLICT,"Koppeling bezet.");};
    let configured=CONFIG.lock().ok().and_then(|c|c.as_ref().map(|x|x.account.clone()));
    if configured.as_deref()!=Some(&a.account){return error(StatusCode::FORBIDDEN,"Schakel Mobiel bellen eerst in op deze Mac.")}
    if crate::phonic::actief(){return error(StatusCode::CONFLICT,"Beëindig het gesprek voordat je de koppeling wijzigt.")}
    let Some(id)=identity(&a.account)else{return error(StatusCode::BAD_REQUEST,"Geen geldig account.")};
    if a.revoke{
        let removed={let Ok(_slot)=crate::KEYCHAIN_SLOT.lock()else{return error(StatusCode::SERVICE_UNAVAILABLE,"Sleutelhanger is niet beschikbaar.")};delete_generic_password(SERVICE,&id)};
        if removed.is_err_and(|e|e.code()!=-25300){return error(StatusCode::INTERNAL_SERVER_ERROR,"Koppeling kon niet worden gewist.")}
        clear_pair_cache();return ok(json!({"paired":false}))
    }
    let mut random=[0u8;32];if getrandom::fill(&mut random).is_err(){return error(StatusCode::INTERNAL_SERVER_ERROR,"Koppelcode kon niet worden gemaakt.")}
    let token=URL_SAFE_NO_PAD.encode(random);
    let data=json!({"hash":URL_SAFE_NO_PAD.encode(hash(&token)),"login":null});
    let saved={let Ok(_slot)=crate::KEYCHAIN_SLOT.lock()else{return error(StatusCode::SERVICE_UNAVAILABLE,"Sleutelhanger is niet beschikbaar.")};pairing_set(&a.account,&data)};
    if !saved{return error(StatusCode::INTERNAL_SERVER_ERROR,"Koppeling kon niet in Sleutelhanger worden opgeslagen.")}
    ok(json!({"paired":true,"token":token,"port":PORT}))
}
fn verify(account:&str,token:&str,login:&str)->bool{
    let Ok(_lock)=PAIR_LOCK.lock()else{return false};
    if token.len()!=43||login.is_empty()||login.len()>320{return false}
    let Some(mut p)=parse_pair(account)else{return false};
    let Some(expected)=p["hash"].as_str().and_then(|x|URL_SAFE_NO_PAD.decode(x).ok())else{return false};
    if !equal(&expected,&hash(token)){return false}
    if let Some(owner)=p["login"].as_str(){return owner==login}
    // Pair the code with the authenticated Tailscale identity on its first use.
    // The local loopback port must only ever be exposed by private Serve.
    p["login"]=json!(login);crate::stil_sleutelhanger(||pairing_set(account,&p))==Some(true)
}
fn allowed(headers:&HeaderMap)->Option<String>{
    if headers.get(header::ORIGIN)?.to_str().ok()?!=WEB_ORIGIN{return None}
    let login=headers.get("tailscale-user-login")?.to_str().ok()?.trim();
    if login.is_empty()||login.len()>320||!login.contains('@'){None}else{Some(login.to_owned())}
}
/// Record only protocol booleans and status, never a URL, header value,
/// identity, pairing token or audio. A failed upgrade is recorded as well.
async fn observe_request(req:Request,next:Next)->Response{
    let h=req.headers();let websocket=req.uri().path()=="/sam/ws";let relevant=websocket||req.uri().path()=="/sam/health";
    let origin_ok=h.get(header::ORIGIN).and_then(|v|v.to_str().ok())==Some(WEB_ORIGIN);
    let identity_present=h.get("tailscale-user-login").is_some();
    let upgrade=h.get(header::UPGRADE).and_then(|v|v.to_str().ok()).is_some_and(|s|s.eq_ignore_ascii_case("websocket"));
    let response=next.run(req).await;
    if relevant{ // Both routes contain no personal metadata.
        let at=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
        if let Ok(mut last)=(if websocket{&LAST_REQUEST}else{&LAST_HEALTH}).lock(){*last=Some(json!({"at":at,"websocket":websocket,"origin_ok":origin_ok,"identity_present":identity_present,"upgrade":upgrade,"status":response.status().as_u16()}));}
    }
    response
}
pub fn diagnostics()->Response{ok(json!({"last":LAST_REQUEST.lock().ok().and_then(|v|v.clone()),"health":LAST_HEALTH.lock().ok().and_then(|v|v.clone())}))}
async fn health(h:HeaderMap)->Response{
    let correct_origin=h.get(header::ORIGIN).and_then(|v|v.to_str().ok())==Some(WEB_ORIGIN);
    if !correct_origin{return error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")}
    // The already-allowlisted Focus origin may distinguish an HTTP refusal
    // from a transport failure. Identity is still mandatory for a 200.
    let (status,value)=if allowed(&h).is_some(){(StatusCode::OK,json!({"ok":true}))}else{(StatusCode::FORBIDDEN,json!({"ok":false}))};
    (status,[(header::ACCESS_CONTROL_ALLOW_ORIGIN,WEB_ORIGIN),(header::CACHE_CONTROL,"no-store")],Json(value)).into_response()
}
async fn upgrade(h:HeaderMap,ws:WebSocketUpgrade)->Response{
    let Some(login)=allowed(&h)else{return error(StatusCode::FORBIDDEN,"Alleen Focus via je private Tailscale-netwerk.");};
    ws.max_message_size(4096).max_frame_size(4096).on_upgrade(move|socket|serve(socket,login)).into_response()
}
async fn send(socket:&mut WebSocket,v:Value)->bool{
    tokio::time::timeout(Duration::from_secs(3),socket.send(Message::Text(v.to_string().into()))).await.is_ok_and(|r|r.is_ok())
}
async fn serve(mut socket:WebSocket,login:String){
    let Ok(Some(Ok(Message::Text(text))))=tokio::time::timeout(Duration::from_secs(30),socket.recv()).await else{return};
    let Ok(auth)=serde_json::from_str::<Value>(&text)else{return};
    if auth["type"]!="auth"{return}
    let Some(config)=CONFIG.lock().ok().and_then(|c|c.clone())else{send(&mut socket,json!({"type":"error","message":"Mobiel bellen staat op de Mac uit."})).await;return};
    let token=auth["token"].as_str().unwrap_or("");
    if !verify(&config.account,token,&login){send(&mut socket,json!({"type":"error","message":"Koppeling geweigerd. Controleer de koppelcode en Tailscale-account."})).await;return}
    let id=NEXT.fetch_add(1,Ordering::Relaxed);
    let claimed=BUSY.lock().ok().is_some_and(|mut busy|{if busy.is_some(){false}else{*busy=Some(id);true}});
    if !claimed{send(&mut socket,json!({"type":"error","message":"Sam voert al een mobiel gesprek."})).await;return}
    struct Guard(u64);impl Drop for Guard{fn drop(&mut self){crate::phonic::stop_remote(self.0);if let Ok(mut b)=BUSY.lock(){if *b==Some(self.0){*b=None}}}}
    let _guard=Guard(id);
    let (tx,mut rx)=mpsc::channel::<Value>(100);
    let mut config=config;
    if let Ok(output)=std::process::Command::new("/bin/date").env("TZ","Europe/Amsterdam").arg("+%Y-%m-%d %H:%M:%S %Z").output(){config.tijd=String::from_utf8_lossy(&output.stdout).trim().into();}
    if let Err(message)=crate::phonic::start_remote(config,id,tx){send(&mut socket,json!({"type":"error","message":message})).await;return}
    let started=Instant::now();let mut rate_window=Instant::now();let mut frames=0u32;
    loop{
        tokio::select!{
            _=tokio::time::sleep_until(tokio::time::Instant::from_std(started+Duration::from_secs(320)))=>{break}
            next=socket.recv()=>{match next{
                Some(Ok(Message::Binary(data)))=>{
                    if data.len()!=640{break}
                    if rate_window.elapsed()>=Duration::from_secs(1){rate_window=Instant::now();frames=0;}frames+=1;
                    if frames>70{break} // 20ms input; bounded excess prevents queue abuse.
                    if !crate::phonic::remote_audio(id,&data){break}
                }
                Some(Ok(Message::Text(s)))=>{if serde_json::from_str::<Value>(&s).ok().is_some_and(|v|v["type"]=="stop"){break}else{break}}
                Some(Ok(Message::Ping(_)|Message::Pong(_)))=>{},
                _=>break
            }}
            event=rx.recv()=>{
                let Some(event)=event else{break};
                if event["type"]=="remote_audio"{
                    let Some(data)=event["audio"].as_str().and_then(|s|STANDARD.decode(s).ok()).filter(|b|!b.is_empty()&&b.len()<=500_000&&b.len()%2==0)else{break};
                    if !tokio::time::timeout(Duration::from_secs(3),socket.send(Message::Binary(data.into()))).await.is_ok_and(|r|r.is_ok()){break}
                } else {
                    let end=event["type"]=="ended"||event["type"]=="state"&&event["active"]==false;
                    if !send(&mut socket,event).await||end{break}
                }
            }
        }
    }
}
pub async fn listen(){
    // Bind only to loopback; a configured tailnet Serve is the sole supported entry.
    if let Ok(listener)=tokio::net::TcpListener::bind(("127.0.0.1",PORT)).await{
        let _=axum::serve(listener,Router::new().route("/sam/ws",get(upgrade)).route("/sam/health",get(health)).layer(middleware::from_fn(observe_request))).await;
    }
}
#[cfg(test)] mod tests{
 use super::*;
 #[tokio::test] async fn health_checks_same_origin_and_private_identity(){let mut h=HeaderMap::new();h.insert(header::ORIGIN,WEB_ORIGIN.parse().unwrap());let denied=health(h.clone()).await;assert_eq!(denied.status(),StatusCode::FORBIDDEN);assert_eq!(denied.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],WEB_ORIGIN);h.insert("tailscale-user-login","fixture@example.invalid".parse().unwrap());let r=health(h.clone()).await;assert_eq!(r.status(),StatusCode::OK);assert_eq!(r.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],WEB_ORIGIN);h.insert(header::ORIGIN,"https://wrong.example".parse().unwrap());let wrong=health(h).await;assert_eq!(wrong.status(),StatusCode::FORBIDDEN);assert!(wrong.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());}
 #[test] fn checks_origin_and_tailnet(){let mut h=HeaderMap::new();h.insert(header::ORIGIN,WEB_ORIGIN.parse().unwrap());assert!(allowed(&h).is_none());h.insert("tailscale-user-login","fixture@example.invalid".parse().unwrap());assert_eq!(allowed(&h).as_deref(),Some("fixture@example.invalid"));h.insert(header::ORIGIN,"https://wrong.example".parse().unwrap());assert!(allowed(&h).is_none());}
 #[test] fn actual_loopback_handshake_fails_closed(){
   let rt=tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
   rt.block_on(async{
     use tokio::io::{AsyncReadExt,AsyncWriteExt};
     let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let addr=listener.local_addr().unwrap();
     let server=tokio::spawn(async move{let _=axum::serve(listener,Router::new().route("/sam/ws",get(upgrade))).await;});
     let mut client=tokio::net::TcpStream::connect(addr).await.unwrap();
     let handshake=format!("GET /sam/ws HTTP/1.1\r\nHost: {addr}\r\nOrigin: {WEB_ORIGIN}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
     client.write_all(handshake.as_bytes()).await.unwrap();let mut b=[0;512];let n=tokio::time::timeout(Duration::from_secs(3),client.read(&mut b)).await.unwrap().unwrap();
     assert!(String::from_utf8_lossy(&b[..n]).starts_with("HTTP/1.1 403"));
     let mut client=tokio::net::TcpStream::connect(addr).await.unwrap();
     let good=handshake.replace("\r\n\r\n","\r\nTailscale-User-Login: fixture@example.invalid\r\n\r\n");
     client.write_all(good.as_bytes()).await.unwrap();let mut b=[0;512];let n=tokio::time::timeout(Duration::from_secs(3),client.read(&mut b)).await.unwrap().unwrap();
     assert!(String::from_utf8_lossy(&b[..n]).starts_with("HTTP/1.1 101"));
     let text=br#"{"type":"auth","token":"fake"}"#;let mask=[1,2,3,4];let mut frame=vec![0x81,0x80|text.len() as u8];frame.extend(mask);frame.extend(text.iter().enumerate().map(|(i,b)|b^mask[i%4]));client.write_all(&frame).await.unwrap();
     let mut reply=[0;1024];let n=tokio::time::timeout(Duration::from_secs(3),client.read(&mut reply)).await.unwrap().unwrap();
     assert!(String::from_utf8_lossy(&reply[..n]).contains("Mobiel bellen staat op de Mac uit"));
     server.abort();
   });
 }
 #[test] fn token_constant_compare(){assert!(equal(&hash("fixture"),&hash("fixture")));assert!(!equal(&hash("fixture"),&hash("other")));assert!(!equal(&[1],&[1,2]));}
}
