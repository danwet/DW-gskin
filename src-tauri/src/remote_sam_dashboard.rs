//! Private mobile dashboard: exact Tailnet host, already bound pairing, local
//! opt-in, revocable cookie. Never exposes Mac native endpoints or credentials.
use super::*;
use axum::{body::{Body,to_bytes},extract::State,http::Method,routing::{any,post}};
use std::sync::Arc;
const COOKIE:&str="__Host-focus-private";
const MAX_AGE:u64=30*24*60*60;
fn now()->u64{std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()}
fn active_account()->Option<String>{CONFIG.lock().ok().and_then(|v|v.as_ref().map(|c|c.account.clone()))}
fn bound_pair(p:&Value,login:&str)->bool{p["dashboard_enabled"]==true&&p["login"].as_str()==Some(login)&&!login.is_empty()}
fn pairing_token(p:&Value,token:&str)->bool{token.len()==43&&p["hash"].as_str().and_then(|v|URL_SAFE_NO_PAD.decode(v).ok()).is_some_and(|expected|equal(&expected,&hash(token)))}
fn session_token(p:&Value,login:&str,token:&str,time:u64)->bool{bound_pair(p,login)&&token.len()==43&&p["dashboard"]["expires"].as_u64().is_some_and(|exp|exp>time)&&p["dashboard"]["hash"].as_str().and_then(|v|URL_SAFE_NO_PAD.decode(v).ok()).is_some_and(|expected|equal(&expected,&hash(token)))}
fn private_headers_for(h:&HeaderMap,host:&str,require_origin:bool)->Option<String>{if !private_request(h,Some(host)){return None}let origin=h.get(header::ORIGIN).and_then(|v|v.to_str().ok());if (require_origin||origin.is_some())&&origin!=Some(format!("https://{host}").as_str()){return None}tls_identity(h)}
fn private_headers(h:&HeaderMap,require_origin:bool)->Option<String>{private_headers_for(h,&private_host()?,require_origin)}
fn cookie(h:&HeaderMap)->Option<String>{let mut matches=h.get_all(header::COOKIE).iter().filter_map(|v|v.to_str().ok()).flat_map(|v|v.split(';')).filter_map(|v|v.trim().strip_prefix(&format!("{COOKIE}=")));let token=matches.next()?.to_owned();if matches.next().is_some(){None}else{Some(token)}}
#[derive(Clone)] pub(super) struct Session{pub(super) account:String,login:String,token:String}
impl Session{pub(super) fn valid(&self)->bool{active_account().as_deref()==Some(&self.account)&&parse_pair(&self.account).is_some_and(|p|session_token(&p,&self.login,&self.token,now()))}}
pub(super) fn session(h:&HeaderMap,require_origin:bool)->Option<Session>{let s=Session{account:active_account()?,login:private_headers(h,require_origin)?,token:cookie(h)?};s.valid().then_some(s)}
fn persist(account:&str,p:&Value)->bool{crate::stil_sleutelhanger(||pairing_set(account,p))==Some(true)}
pub(super) fn invalidate(account:&str)->bool{let Ok(_lock)=PAIR_LOCK.lock()else{return false};let Some(mut p)=parse_pair(account)else{return false};if !p["dashboard"].is_object(){return true}p["dashboard"]=Value::Null;let saved=persist(account,&p);if !saved{if let Some(id)=identity(account){cache_pair(&id,p);}}saved}
#[derive(Deserialize)] pub struct Permission{account:String,enabled:Option<bool>}
pub async fn permission(a:Permission,gskin:&Arc<crate::Desktop>)->Response{
    if active_account().as_deref()!=Some(&a.account){return error(StatusCode::FORBIDDEN,"Schakel Mobiel bellen eerst in.")}
    if a.enabled==Some(true)&&backend_session(gskin,&a.account).await.is_none(){return error(StatusCode::FORBIDDEN,"De aangemelde Focus-sessie op de Mac kon niet worden bevestigd.")}
    let Ok(_lock)=PAIR_LOCK.lock()else{return error(StatusCode::CONFLICT,"Koppeling bezet.")};let Some(mut p)=parse_pair(&a.account)else{return error(StatusCode::FORBIDDEN,"Koppel je iPhone eerst.")};
    let paired=p["login"].as_str().is_some_and(|s|!s.is_empty());if let Some(enabled)=a.enabled{if enabled&&!paired{return error(StatusCode::FORBIDDEN,"Gebruik de bestaande koppeling eerst voor een privégesprek.")};p["dashboard_enabled"]=json!(enabled);if !enabled{p["dashboard"]=Value::Null;}if !persist(&a.account,&p){return error(StatusCode::INTERNAL_SERVER_ERROR,"Privé dashboardtoegang kon niet worden opgeslagen.")}}
    ok(json!({"enabled":p["dashboard_enabled"]==true,"paired":paired}))
}
// Confirm the actual currently-held Vercel session belongs to the configured
// Focus account. Cache positive verification only by exact auth-cookie digest;
// renewal/account change requires re-verification. No credentials in response.
static AUTH_CHECK:Mutex<Option<(String,[u8;32],Instant)>>=Mutex::new(None);
async fn backend_session(g:&Arc<crate::Desktop>,account:&str)->Option<String>{
    if g.backend.origin().ascii_serialization()!=WEB_ORIGIN{return None}let auth=g.sessie().await.lock().await.clone();if auth.is_empty(){return None}let digest=hash(&auth);
    if AUTH_CHECK.lock().ok().and_then(|v|v.clone()).is_some_and(|(a,h,t)|a==account&&equal(&h,&digest)&&t.elapsed()<Duration::from_secs(60)){return Some(auth)}
    let response=g.client.get(g.url("/api/auth/session")).header(header::COOKIE,&auth).timeout(Duration::from_secs(6)).send().await.ok()?.error_for_status().ok()?;
    let headers=response.headers().clone();let body=response.json::<Value>().await.ok()?;let email=body["user"]["email"].as_str()?;
    if !email.eq_ignore_ascii_case(account){return None}g.vernieuw(&auth,&headers).await;
    // Capture only the current authenticated session, including legitimate refresh.
    if active_account().as_deref()!=Some(account){return None}if let Ok(mut v)=AUTH_CHECK.lock(){*v=Some((account.into(),digest,Instant::now()));}Some(auth)
}
#[derive(Deserialize)] struct Bootstrap{token:String}
async fn open_session(State(gskin):State<Arc<crate::Desktop>>,headers:HeaderMap,Json(input):Json<Bootstrap>)->Response{
    let Some(login)=private_headers(&headers,true)else{return error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")};let Some(account)=active_account()else{return error(StatusCode::FORBIDDEN,"Mobiel bellen staat op de Mac uit.")};
    if !parse_pair(&account).is_some_and(|p|bound_pair(&p,&login)&&pairing_token(&p,&input.token)){return error(StatusCode::FORBIDDEN,"Privé dashboardtoegang is niet toegestaan voor deze koppeling. Controleer de Mac-instellingen.")}
    if backend_session(&gskin,&account).await.is_none(){return error(StatusCode::SERVICE_UNAVAILABLE,"De Focus-aanmelding op de Mac is niet beschikbaar. Controleer Focus op de Mac.")}
    let Ok(_lock)=PAIR_LOCK.lock()else{return error(StatusCode::CONFLICT,"Koppeling bezet.")};let Some(mut p)=parse_pair(&account)else{return error(StatusCode::FORBIDDEN,"Koppeling ontbreekt.")};
    if active_account().as_deref()!=Some(&account)||!bound_pair(&p,&login)||!pairing_token(&p,&input.token){return error(StatusCode::FORBIDDEN,"Koppeling geweigerd.")}
    let mut random=[0u8;32];if getrandom::fill(&mut random).is_err(){return error(StatusCode::INTERNAL_SERVER_ERROR,"Privétoegang kon niet worden geopend.")};let token=URL_SAFE_NO_PAD.encode(random);p["dashboard"]=json!({"hash":URL_SAFE_NO_PAD.encode(hash(&token)),"expires":now()+MAX_AGE});if !persist(&account,&p){return error(StatusCode::SERVICE_UNAVAILABLE,"Privétoegang kon niet veilig worden opgeslagen.")}
    let mut r=ok(json!({"ok":true}));if let Ok(v)=format!("{COOKIE}={token}; Max-Age={MAX_AGE}; Secure; HttpOnly; SameSite=Strict; Path=/").parse(){r.headers_mut().insert(header::SET_COOKIE,v);}r
}
async fn close_session(headers:HeaderMap)->Response{if private_headers(&headers,true).is_none(){return error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")};if let Some(s)=session(&headers,true){if !invalidate(&s.account){return error(StatusCode::SERVICE_UNAVAILABLE,"Privésessie kon niet duurzaam worden ingetrokken. Trek de koppeling in op de Mac.")}}let mut r=ok(json!({"ok":true}));r.headers_mut().insert(header::SET_COOKIE,format!("{COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/").parse().unwrap());r}
async fn bootstrap_js(h:HeaderMap)->Response{private_asset(h,"text/javascript; charset=utf-8",include_str!("mobile-sam/bootstrap.js"))}
async fn manifest(h:HeaderMap)->Response{private_asset(h,"application/manifest+json",include_str!("mobile-sam/manifest.json"))}
fn static_response(g:&Arc<crate::Desktop>,name:&str)->Response{
    let Some(asset)=g.app.asset_resolver().get(name.into())else{return StatusCode::NOT_FOUND.into_response()};let Some(host)=private_host()else{return StatusCode::FORBIDDEN.into_response()};
    let csp=format!("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; worker-src 'self' blob:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://www.openstreetmap.org https://platform.twitter.com https://webcams.windy.com/webcams/public/ blob:; connect-src 'self' wss://{host}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    ([(header::CONTENT_TYPE,asset.mime_type),(header::CACHE_CONTROL,"no-store".into()),(header::CONTENT_SECURITY_POLICY,csp),(header::REFERRER_POLICY,"no-referrer".into()),(header::X_CONTENT_TYPE_OPTIONS,"nosniff".into())],asset.bytes).into_response()
}
async fn page(State(gskin):State<Arc<crate::Desktop>>,h:HeaderMap)->Response{if private_headers(&h,false).is_none(){return error(StatusCode::FORBIDDEN,"Privé Focus-verbinding vereist.")};if session(&h,false).is_some(){static_response(&gskin,"private-dashboard/index.html")}else{private_asset(h,"text/html; charset=utf-8",include_str!("mobile-sam/bootstrap.html"))}}
fn safe_asset(p:&str)->bool{p.len()<=200&&!p.contains("..")&&p.bytes().all(|b|b.is_ascii_alphanumeric()||b"/._-".contains(&b))}
async fn assets(State(gskin):State<Arc<crate::Desktop>>,axum::extract::Path(path):axum::extract::Path<String>,h:HeaderMap)->Response{if session(&h,false).is_none()||!safe_asset(&path)||!path.starts_with("assets/"){return StatusCode::FORBIDDEN.into_response()};static_response(&gskin,&format!("private-dashboard/{path}"))}
async fn public_assets(State(gskin):State<Arc<crate::Desktop>>,req:Request)->Response{if req.method()!=Method::GET{return StatusCode::NOT_FOUND.into_response()};let p=req.uri().path().trim_start_matches('/');if private_headers(req.headers(),false).is_none()||!safe_asset(p){return StatusCode::FORBIDDEN.into_response()};let icon=matches!(p,"icon-192.png"|"icon-512.png"|"apple-touch-icon.png"|"favicon.png");let shared=matches!(p,"dw-mark.png"|"atelier-dw.png"|"atelier-lijnen.svg"|"atelier-lijnen-rust.svg"|"atelier-lijnen-oud.svg"|"focus-helemaal-bij.png"|"postit-nu-ring-open.svg"|"pdf.worker.min.mjs")||p.starts_with("fonts/")||p.starts_with("hue/");if icon||shared&&session(req.headers(),false).is_some(){static_response(&gskin,p)}else{StatusCode::NOT_FOUND.into_response()}}
// Exact ordinary dashboard endpoints, not native operations or credential,
// OAuth, debug, cron, provider account-management or arbitrary URL proxies.
fn allowed_api(method:&Method,path:&str)->bool{
    let m=method.as_str();match path{
        "/api/brief"|"/api/auth/session"|"/api/calendar/calendars"|"/api/calendar/place"|"/api/calendar/status"|"/api/calendar/week"|"/api/connections"|"/api/weather"|"/api/afvalkalender"|"/api/afvalkalender/agenda"|"/api/afvalkalender/controle"|"/api/inbox/lijst"|"/api/inbox/preview"|"/api/inbox/thread"|"/api/gmail/berichtdelen"|"/api/gmail/bijlage"|"/api/gmail/verzenddatum"|"/api/settings"|"/api/x/accounts"|"/api/x/timeline"|"/api/x/replies"|"/api/x/dm"|"/api/youtube/player"|"/api/x/video-popout"=>m=="GET",
        "/api/state"=>m=="PUT",
        "/api/calendar/events"=>matches!(m,"POST"|"PATCH"|"DELETE"),
        "/api/tasks"=>matches!(m,"GET"|"POST"|"PATCH"|"PUT"|"DELETE"),
        "/api/tasks/settings"|"/api/gmail/import"|"/api/mail-voorkeuren"|"/api/inbox"|"/api/media/gekeken"|"/api/notifications"|"/api/youtube/kijkgedrag"=>matches!(m,"GET"|"POST"),
        "/api/afvalkalender/instellingen"|"/api/persoonlijke-instructies"|"/api/youtube"|"/api/youtube/stemmen"=>matches!(m,"GET"|"PUT"),
        "/api/dagbriefing"=>m=="GET",
        "/api/media/bewaard"|"/api/x/bookmarks"=>matches!(m,"GET"|"POST"|"DELETE"),
        "/api/gmail/action"|"/api/gmail/compose"|"/api/gmail/undo"|"/api/inbox/refresh"|"/api/inbox/triage"|"/api/scan/bonnetje/save"|"/api/scan/details"|"/api/scan/save"|"/api/scan/upload"|"/api/agent/send"|"/api/agent/spell"|"/api/unsubscribe"|"/api/spraak/elevenlabs"=>m=="POST",
        _=>{let parts:Vec<_>=path.split('/').collect();let id=|p:&str|!p.is_empty()&&p.len()<=180&&!p.contains("..")&&p.bytes().all(|v|v.is_ascii_alphanumeric()||b"._-".contains(&v));match parts.as_slice(){["","api","scan",x,"file"]|["","api","scan","preview",x]=>id(x)&&m=="GET",["","api","x","dm",x]|["","api","x","tweets",x]|["","api","x","tweets",x,"replies"]=>id(x)&&m=="GET",["","api","x","dm",x,"messages"]|["","api","x","tweets",x,"actie"]|["","api","x","tweets",x,"reply"]=>id(x)&&m=="POST",_=>false}}
    }
}
async fn proxy(State(gskin):State<Arc<crate::Desktop>>,req:Request)->Response{
    let method=req.method().clone();let path=req.uri().path().to_owned();if !allowed_api(&method,&path){return StatusCode::NOT_FOUND.into_response()};let write=method!=Method::GET;let Some(s)=session(req.headers(),write)else{return error(StatusCode::FORBIDDEN,"Privé dashboardtoegang vereist.")};
    let Some(auth)=backend_session(&gskin,&s.account).await else{return error(StatusCode::SERVICE_UNAVAILABLE,"Focus-aanmelding op de Mac is tijdelijk niet beschikbaar.")};if !s.valid(){return StatusCode::FORBIDDEN.into_response()}
    let (parts,body)=req.into_parts();if parts.uri.query().is_some_and(|q|q.len()>8192){return StatusCode::BAD_REQUEST.into_response()};let mut url=gskin.backend.clone();url.set_path(&path);url.set_query(parts.uri.query());
    if path=="/api/youtube"&&url.query_pairs().any(|(k,_)|matches!(k.as_ref(),"connect"|"code"|"state"|"error")){return StatusCode::FORBIDDEN.into_response()}
    let Ok(bytes)=to_bytes(body,32*1024*1024).await else{return StatusCode::PAYLOAD_TOO_LARGE.into_response()};if path=="/api/youtube"&&method==Method::PUT{let Ok(v)=serde_json::from_slice::<Value>(&bytes)else{return StatusCode::BAD_REQUEST.into_response()};if !v.as_object().is_some_and(|v|v.len()==1&&v.get("keuze").is_some_and(Value::is_array)){return StatusCode::FORBIDDEN.into_response()}}let mut builder=gskin.client.request(method,url).header(header::COOKIE,&auth).body(bytes);for n in ["content-type","accept","range","x-gskin-actie"]{if let Some(v)=parts.headers.get(n){builder=builder.header(n,v);}}
    let Ok(r)=builder.send().await else{return error(StatusCode::SERVICE_UNAVAILABLE,"Focus-server tijdelijk onbereikbaar.")};gskin.vernieuw(&auth,r.headers()).await;
    if r.status().is_redirection(){return StatusCode::UNAUTHORIZED.into_response()};let mut response=Response::builder().status(r.status()).header(header::CACHE_CONTROL,"no-store").header(header::X_CONTENT_TYPE_OPTIONS,"nosniff").header(header::REFERRER_POLICY,"no-referrer");
    for n in [header::CONTENT_TYPE,header::CONTENT_DISPOSITION,header::CONTENT_RANGE,header::ACCEPT_RANGES]{if let Some(v)=r.headers().get(&n){response=response.header(n,v);}}
    let csp=if matches!(path.as_str(),"/api/youtube/player"|"/api/x/video-popout"){r.headers().get(header::CONTENT_SECURITY_POLICY).and_then(|v|v.to_str().ok()).unwrap_or("sandbox")}else{"sandbox; default-src 'none'"};response=response.header(header::CONTENT_SECURITY_POLICY,csp);
    response.body(Body::from_stream(r.bytes_stream())).unwrap_or_else(|_|StatusCode::BAD_GATEWAY.into_response())
}
pub(super) fn routes()->Router<Arc<crate::Desktop>>{Router::new().route("/",get(page)).route("/scan",get(page)).route("/bewaren",get(page)).route("/afgehandeld",get(page)).route("/gemist",get(page)).route("/agent",get(page)).route("/instellingen",get(page)).route("/manifest.webmanifest",get(manifest)).route("/sam/dashboard/bootstrap.js",get(bootstrap_js)).route("/sam/dashboard/session",post(open_session).delete(close_session)).route("/mobile-assets/{*path}",get(assets)).route("/api/{*path}",any(proxy)).fallback(public_assets)}
#[cfg(test)] mod tests{use super::*;
 #[test] fn session_is_pair_bound_and_revocable(){let t="a".repeat(43);let p=json!({"dashboard_enabled":true,"login":"fixture@example.invalid","dashboard":{"hash":URL_SAFE_NO_PAD.encode(hash(&t)),"expires":100}});assert!(session_token(&p,"fixture@example.invalid",&t,99));assert!(!session_token(&p,"other@example.invalid",&t,99));assert!(!session_token(&p,"fixture@example.invalid",&t,100));let mut p=p;p["dashboard_enabled"]=json!(false);assert!(!session_token(&p,"fixture@example.invalid",&t,99));assert!(!session_token(&json!({}),"fixture@example.invalid",&t,99));}
 #[test] fn proxy_allowlist_fails_closed(){assert!(allowed_api(&Method::GET,"/api/brief"));assert!(allowed_api(&Method::PATCH,"/api/tasks"));assert!(!allowed_api(&Method::GET,"/native/phonic/status"));assert!(!allowed_api(&Method::POST,"/native/phonic/start"));assert!(!allowed_api(&Method::POST,"/native/office/assignment-retry"));assert!(!allowed_api(&Method::POST,"/native/phonic/notes-export"));assert!(!allowed_api(&Method::POST,"/api/desktop/assignments"));assert!(!allowed_api(&Method::POST,"/api/desktop/session"));assert!(!allowed_api(&Method::PUT,"/api/settings"));assert!(!allowed_api(&Method::GET,"/api/cron/triage"));assert!(!allowed_api(&Method::GET,"/api/gmail/connect"));assert!(!allowed_api(&Method::GET,"/api/gmail/inspect"));assert!(!allowed_api(&Method::GET,"/api/scan/../file"));assert!(!allowed_api(&Method::POST,"/api/dagbriefing"));}
 #[test] fn exact_origin_writes_and_cookie(){let host="mac.fixture.ts.net";let mut h=HeaderMap::new();h.insert(header::HOST,host.parse().unwrap());h.insert("tailscale-user-login","fixture@example.invalid".parse().unwrap());assert!(private_headers_for(&h,host,false).is_some());assert!(private_headers_for(&h,host,true).is_none());h.insert(header::ORIGIN,"https://other.fixture.ts.net".parse().unwrap());assert!(private_headers_for(&h,host,true).is_none());h.insert(header::ORIGIN,"https://mac.fixture.ts.net".parse().unwrap());assert!(private_headers_for(&h,host,true).is_some());h.append(header::COOKIE,format!("{COOKIE}=fixture").parse().unwrap());assert_eq!(cookie(&h).as_deref(),Some("fixture"));h.append(header::COOKIE,format!("{COOKIE}=duplicate").parse().unwrap());assert!(cookie(&h).is_none());}
}
