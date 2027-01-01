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
#[path="remote_sam_dashboard.rs"] pub(crate) mod dashboard;
const WEB_ORIGIN:&str="https://dw-gskin.vercel.app";
const SERVICE:&str="me.danwet.gskin.mobile-sam";
pub const PORT:u16=47191;
static CONFIG:Mutex<Option<crate::phonic::Start>>=Mutex::new(None);
static LIVE_CONFIG:Mutex<Option<crate::phonic::Start>>=Mutex::new(None);
static NEXT:AtomicU64=AtomicU64::new(1);
static BUSY:Mutex<Option<u64>>=Mutex::new(None);
static PAIR_LOCK:Mutex<()>=Mutex::new(());
static PAIR_CACHE:Mutex<Option<(String,Value)>>=Mutex::new(None);
static LAST_REQUEST:Mutex<Option<Value>>=Mutex::new(None);
static LAST_HEALTH:Mutex<Option<Value>>=Mutex::new(None);
#[derive(Deserialize)] pub struct Config{enabled:bool,#[serde(default)]live_enabled:bool,#[serde(flatten)] start:crate::phonic::Start}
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
    if let Some(v)=parse_pair(account){cache_pair(&id,v);return "ready";}
    let read={let Ok(_slot)=crate::KEYCHAIN_SLOT.lock()else{return "locked"};get_generic_password(SERVICE,&id)};
    match read{Ok(b)=>match serde_json::from_slice::<Value>(&b){Ok(v)=>{cache_pair(&id,v);"ready"},Err(_)=>"locked"},Err(e) if e.code()==-25300=>"missing",Err(_)=>"locked"}
}
fn pairing_set(account:&str,v:&Value)->bool{
    let Some(id)=identity(account)else{return false};if set_generic_password(SERVICE,&id,v.to_string().as_bytes()).is_ok(){cache_pair(&id,v.clone());true}else{false}
}
fn disable_private(){let old=CONFIG.lock().ok().and_then(|mut c|c.take()).map(|c|c.account);if let Some(a)=old{dashboard::invalidate(&a);}if !crate::phonic::work_live_active(){crate::phonic::stop_remote_if_active();}}
pub fn disable(){disable_private();if let Ok(mut c)=LIVE_CONFIG.lock(){*c=None;}crate::phonic::stop_remote_if_active();}
pub(crate) fn live_config_available(owner:&str)->bool{
    crate::verified_work_owner(owner)&&LIVE_CONFIG.lock().ok().is_some_and(|c|c.as_ref().is_some_and(|v|v.account==owner))
}
pub(crate) fn live_focus_allowed(owner:&str)->bool{crate::verified_work_owner(owner)&&LIVE_CONFIG.lock().ok().is_some_and(|c|c.as_ref().is_some_and(|v|v.account==owner&&v.delen))}
pub(crate) fn start_work_live(owner:&str,id:u64,tx:mpsc::Sender<Value>,permit:std::sync::Arc<std::sync::atomic::AtomicBool>,epoch:u64)->Result<(),&'static str>{
    if !live_config_available(owner){return Err("Phonic-webspraak staat op de Mac uit.")}
    let config=LIVE_CONFIG.lock().ok().and_then(|c|c.as_ref().filter(|v|v.account==owner).cloned()).ok_or("Geen lokale steminstellingen.")?;
    crate::phonic::start_work_live(config,id,tx,permit,epoch)
}
pub fn configure(a:Config)->Response{
    if identity(&a.start.account).is_none(){return error(StatusCode::BAD_REQUEST,"Geen geldig Focus-account.")}
    if a.live_enabled&&!crate::verified_work_owner(&a.start.account){return error(StatusCode::FORBIDDEN,"Geen geverifieerde eigenaar.")}
    if !a.enabled&&!a.live_enabled{disable();return ok(json!({"enabled":false,"live_enabled":false}))}
    if !(1..=428).contains(&a.start.limit_minutes)||!(1..=31).contains(&a.start.reset_day){return error(StatusCode::BAD_REQUEST,"Ongeldige budgetinstellingen.")}
    let Some(key)=crate::phonic::account_key(&a.start.account)else{disable();return error(StatusCode::BAD_REQUEST,"Sla eerst de Phonic-sleutel op.")};drop(key);
    let account=a.start.account.clone();
    if let Ok(mut c)=LIVE_CONFIG.lock(){*c=if a.live_enabled{Some(a.start.clone())}else{None};}
    if !a.live_enabled&&crate::phonic::work_live_active(){crate::phonic::stop_remote_if_active();}
    if !a.enabled{disable_private();return ok(json!({"enabled":false,"live_enabled":a.live_enabled}))}
    let old=CONFIG.lock().ok().and_then(|c|c.as_ref().filter(|v|v.account!=account).map(|v|v.account.clone()));if let Some(old)=old{dashboard::invalidate(&old);if !crate::phonic::work_live_active(){crate::phonic::stop_remote_if_active();}}
    if let Ok(mut c)=CONFIG.lock(){*c=Some(a.start);}
    ok(json!({"enabled":true,"live_enabled":a.live_enabled,"paired":parse_pair(&account).is_some(),"port":PORT}))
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
// Do not accept arbitrary .ts.net origins or anything derived from a request
// header. Only this Mac's authenticated Tailscale DNS name and exact private
// Serve mapping can enable the dedicated same-origin call page.
static PRIVATE_HOST:Mutex<Option<String>>=Mutex::new(None);
fn safe_private_host(status:&Value,serve:&Value)->Option<String>{
    if status["BackendState"]!="Running"{return None}
    let host=status["Self"]["DNSName"].as_str()?.trim_end_matches('.').to_ascii_lowercase();
    if !host.ends_with(".ts.net")||host.len()>253||!host.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'.'||b==b'-'){return None}
    let key=format!("{host}:443");
    if serve["AllowFunnel"][&key].as_bool()==Some(true)||serve["Web"][&key]["Handlers"]["/"]["Proxy"]!=format!("http://127.0.0.1:{PORT}"){return None}
    Some(host)
}
async fn refresh_private_host(){
    for executable in ["/usr/local/bin/tailscale","/opt/homebrew/bin/tailscale","/Applications/Tailscale.app/Contents/MacOS/Tailscale"]{
        if !std::path::Path::new(executable).exists(){continue}
        async fn read(executable:&str,args:&[&str])->Option<Value>{
            let out=tokio::time::timeout(Duration::from_secs(3),tokio::process::Command::new(executable).args(args).kill_on_drop(true).output()).await.ok()?.ok()?;
            if !out.status.success()||out.stdout.len()>2_000_000{return None}serde_json::from_slice(&out.stdout).ok()
        }
        if let (Some(status),Some(serve))=(read(executable,&["status","--json"]).await,read(executable,&["serve","status","--json"]).await){
            if let Some(host)=safe_private_host(&status,&serve){if let Ok(mut slot)=PRIVATE_HOST.lock(){*slot=Some(host);}return}
        }
    }
}
fn private_host()->Option<String>{PRIVATE_HOST.lock().ok().and_then(|h|h.clone())}
fn tls_identity(headers:&HeaderMap)->Option<String>{
    let login=headers.get("tailscale-user-login")?.to_str().ok()?.trim();
    if login.is_empty()||login.len()>320||!login.contains('@'){None}else{Some(login.to_owned())}
}
fn private_request(headers:&HeaderMap,host:Option<&str>)->bool{
    let Some(host)=host else{return false};
    headers.get(header::HOST).and_then(|v|v.to_str().ok()).is_some_and(|got|got==host||got==format!("{host}:443"))
}
fn origin_ok(headers:&HeaderMap,host:Option<&str>)->bool{
    let Some(origin)=headers.get(header::ORIGIN).and_then(|v|v.to_str().ok())else{return false};
    origin==WEB_ORIGIN||private_request(headers,host)&&host.is_some_and(|h|origin==format!("https://{h}"))
}
fn allowed(headers:&HeaderMap)->Option<String>{
    if !origin_ok(headers,private_host().as_deref()){return None}tls_identity(headers)
}
fn private_asset(headers:HeaderMap,mime:&'static str,content:&'static str)->Response{
    private_asset_for(headers,mime,content,private_host())
}
fn private_asset_for(headers:HeaderMap,mime:&'static str,content:&'static str,host:Option<String>)->Response{
    if !private_request(&headers,host.as_deref())||tls_identity(&headers).is_none(){return error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")}
    // Dedicated whitelisted static assets only. No account data, no credentials,
    // no native dashboard API. Frame/embed and external scripts are not permitted.
    let csp=format!("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' wss://{}; media-src 'self' blob:; worker-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",host.unwrap_or_default());
    let mut r=([(header::CONTENT_TYPE,mime),(header::CACHE_CONTROL,"no-store")],content).into_response();
    let h=r.headers_mut();if let Ok(v)=csp.parse(){h.insert("content-security-policy",v);}h.insert("referrer-policy","no-referrer".parse().unwrap());h.insert("x-content-type-options","nosniff".parse().unwrap());h.insert("permissions-policy","microphone=(self), camera=(), geolocation=()".parse().unwrap());h.insert("x-frame-options","DENY".parse().unwrap());r
}
async fn call_page(h:HeaderMap)->Response{private_asset(h,"text/html; charset=utf-8",include_str!("mobile-sam/call.html"))}
async fn call_css(h:HeaderMap)->Response{private_asset(h,"text/css; charset=utf-8",include_str!("mobile-sam/call.css"))}
async fn call_js(h:HeaderMap)->Response{private_asset(h,"text/javascript; charset=utf-8",include_str!("mobile-sam/call.js"))}
async fn call_transport(h:HeaderMap)->Response{private_asset(h,"text/javascript; charset=utf-8",include_str!("mobile-sam/transport.js"))}
async fn call_worklet(h:HeaderMap)->Response{private_asset(h,"text/javascript; charset=utf-8",include_str!("../../public/phonic-mobile-pcm.js"))}
/// Record only protocol booleans and status, never a URL, header value,
/// identity, pairing token or audio. A failed upgrade is recorded as well.
async fn observe_request(req:Request,next:Next)->Response{
    let h=req.headers();let websocket=req.uri().path()=="/sam/ws";let relevant=websocket||req.uri().path()=="/sam/health";
    let origin_ok=origin_ok(h,private_host().as_deref())||(!websocket&&h.get(header::ORIGIN).is_none()&&private_request(h,private_host().as_deref()));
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
    let host=private_host();
    // A same-origin GET normally has no Origin header. Accept that only on the
    // exact dedicated Tailnet host and still require an authenticated identity.
    if private_request(&h,host.as_deref())&&h.get(header::ORIGIN).is_none(){return if tls_identity(&h).is_some(){ok(json!({"ok":true}))}else{error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")}}
    let correct_origin=origin_ok(&h,host.as_deref());
    if !correct_origin{return error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")}
    // The already-allowlisted Focus origin may distinguish an HTTP refusal
    // from a transport failure. Identity is still mandatory for a 200.
    let (status,value)=if allowed(&h).is_some(){(StatusCode::OK,json!({"ok":true}))}else{(StatusCode::FORBIDDEN,json!({"ok":false}))};
    let origin=h.get(header::ORIGIN).cloned().unwrap_or_else(||WEB_ORIGIN.parse().unwrap());
    let mut response=(status,[(header::CACHE_CONTROL,"no-store")],Json(value)).into_response();response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN,origin);response
}
async fn upgrade(h:HeaderMap,ws:WebSocketUpgrade)->Response{
    let Some(login)=allowed(&h)else{return error(StatusCode::FORBIDDEN,"Alleen Focus via je private Tailscale-netwerk.");};
    let private=dashboard::session(&h,true);
    ws.max_message_size(4096).max_frame_size(4096).on_upgrade(move|socket|serve(socket,login,private)).into_response()
}
async fn send(socket:&mut WebSocket,v:Value)->bool{
    tokio::time::timeout(Duration::from_secs(3),socket.send(Message::Text(v.to_string().into()))).await.is_ok_and(|r|r.is_ok())
}
// Explicit incoming speech is separate from spontaneous home-speaker output.
// This gate authorizes only the selected paired voice path; no register, key,
// document or native dashboard capability is inherited from it.
fn call_authenticated(kind:&str,private:impl FnOnce()->bool,paired:impl FnOnce()->bool)->bool{
    match kind{"auth_private"=>private(),"auth"=>paired(),_=>false}
}
async fn serve(mut socket:WebSocket,login:String,private:Option<dashboard::Session>){
    let Ok(Some(Ok(Message::Text(text))))=tokio::time::timeout(Duration::from_secs(30),socket.recv()).await else{return};
    let Ok(auth)=serde_json::from_str::<Value>(&text)else{return};
    if auth["type"]!="auth"&&auth["type"]!="auth_private"{return}
    let Some(config)=CONFIG.lock().ok().and_then(|c|c.clone())else{send(&mut socket,json!({"type":"error","message":"Mobiel bellen staat op de Mac uit."})).await;return};
    let token=auth["token"].as_str().unwrap_or("");
    let authenticated=call_authenticated(auth["type"].as_str().unwrap_or(""),||private.as_ref().is_some_and(|s|s.account==config.account&&s.valid()),||verify(&config.account,token,&login));
    if !authenticated{send(&mut socket,json!({"type":"error","message":"Koppeling geweigerd. Controleer de koppelcode en Tailscale-account."})).await;return}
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
pub async fn listen(gskin:std::sync::Arc<crate::Desktop>){
    // Bind only to loopback; a configured tailnet Serve is the sole supported entry.
    if let Ok(listener)=tokio::net::TcpListener::bind(("127.0.0.1",PORT)).await{
        refresh_private_host().await;
        let _=axum::serve(listener,Router::new().route("/sam/ws",get(upgrade)).route("/sam/health",get(health)).route("/sam/call",get(call_page)).route("/sam/call.css",get(call_css)).route("/sam/call.js",get(call_js)).route("/sam/transport.js",get(call_transport)).route("/phonic-mobile-pcm.js",get(call_worklet)).merge(dashboard::routes()).with_state(gskin).layer(middleware::from_fn(observe_request))).await;
    }
}
#[cfg(test)] mod tests{
 use super::*;
 #[test] fn explicit_paired_voice_is_not_automatic_speech_or_other_access(){
   // An explicit call must work with a locked epoch as well as an unlocked
   // epoch, but a failed/revoked credential cannot fall back to another path.
   for epoch in [0,1]{
     assert!(crate::screen_lock::permitted(false,epoch));
     assert!(call_authenticated("auth_private",||true,||panic!("no pairing fallback")));
     assert!(call_authenticated("auth",||panic!("no session fallback"),||true));
     assert!(!call_authenticated("auth_private",||false,||true));
     assert!(!call_authenticated("auth",||true,||false));
     assert!(!call_authenticated("research",||true,||true));
     assert!(!call_authenticated("native",||true,||true));
   }
   assert!(!crate::screen_lock::permitted(true,1));
 }

 #[tokio::test] async fn health_checks_same_origin_and_private_identity(){let mut h=HeaderMap::new();h.insert(header::ORIGIN,WEB_ORIGIN.parse().unwrap());let denied=health(h.clone()).await;assert_eq!(denied.status(),StatusCode::FORBIDDEN);assert_eq!(denied.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],WEB_ORIGIN);h.insert("tailscale-user-login","fixture@example.invalid".parse().unwrap());let r=health(h.clone()).await;assert_eq!(r.status(),StatusCode::OK);assert_eq!(r.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],WEB_ORIGIN);h.insert(header::ORIGIN,"https://wrong.example".parse().unwrap());let wrong=health(h).await;assert_eq!(wrong.status(),StatusCode::FORBIDDEN);assert!(wrong.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());}
 #[test] fn exact_private_host_and_serve_only(){
   let host="mac.fixture.ts.net";let status=json!({"BackendState":"Running","Self":{"DNSName":"mac.fixture.ts.net."}});
   let mut serve=json!({"Web":{"mac.fixture.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47191"}}}}});
   assert_eq!(safe_private_host(&status,&serve).as_deref(),Some(host));
   serve["AllowFunnel"]=json!({"mac.fixture.ts.net:443":true});assert!(safe_private_host(&status,&serve).is_none());
   let mut h=HeaderMap::new();h.insert(header::HOST,host.parse().unwrap());h.insert(header::ORIGIN,"https://mac.fixture.ts.net".parse().unwrap());
   assert!(origin_ok(&h,Some(host)));assert!(tls_identity(&h).is_none());
   h.insert(header::ORIGIN,"https://other.fixture.ts.net".parse().unwrap());assert!(!origin_ok(&h,Some(host)));
   h.insert(header::ORIGIN,"https://mac.fixture.ts.net".parse().unwrap());h.insert(header::HOST,"other.fixture.ts.net".parse().unwrap());assert!(!origin_ok(&h,Some(host)));
 }
 #[test] fn private_page_fails_closed_and_has_exact_csp(){
   let host="mac.fixture.ts.net";let mut h=HeaderMap::new();h.insert(header::HOST,host.parse().unwrap());
   assert_eq!(private_asset_for(h.clone(),"text/html","fixture",Some(host.into())).status(),StatusCode::FORBIDDEN);
   h.insert("tailscale-user-login","fixture@example.invalid".parse().unwrap());
   assert_eq!(private_asset_for(h.clone(),"text/html","fixture",None).status(),StatusCode::FORBIDDEN);
   let ok=private_asset_for(h.clone(),"text/html","fixture",Some(host.into()));assert_eq!(ok.status(),StatusCode::OK);
   assert!(ok.headers()["content-security-policy"].to_str().unwrap().contains("wss://mac.fixture.ts.net"));assert_eq!(ok.headers()["cache-control"],"no-store");assert_eq!(ok.headers()["referrer-policy"],"no-referrer");
   h.insert(header::HOST,"other.fixture.ts.net".parse().unwrap());assert_eq!(private_asset_for(h,"text/html","fixture",Some(host.into())).status(),StatusCode::FORBIDDEN);
 }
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
