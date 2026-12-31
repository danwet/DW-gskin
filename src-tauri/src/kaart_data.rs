//! Fixed public map data sources. Local only, no account or location data sent.
//! Cache is shared across windows and bounded; no polling when a layer is off.
use axum::{http::{header,StatusCode},response::{IntoResponse,Response}};
use serde::Deserialize;
use std::{collections::HashMap,sync::OnceLock,time::{Duration,Instant}};
use tokio::sync::Mutex;
#[path="kaart_ais.rs"] mod kaart_ais;

#[derive(Clone,Copy,Debug,Deserialize,Eq,Hash,PartialEq)]
#[serde(rename_all="snake_case")]
pub enum Laag { Scheepvaart, Vliegtuigen, Ov, Verkeer, Aardbevingen, Natuurgebeurtenissen, Radar, Weer, Luchtkwaliteit, Iss, Satellieten }
#[derive(Deserialize)]pub struct Vraag{pub laag:Laag}
struct Snapshot{tijd:Instant,bytes:Option<Vec<u8>>,retry_after:Option<Duration>}
static CACHE:OnceLock<Mutex<HashMap<Laag,Snapshot>>>=OnceLock::new();
const MAX_BYTES:usize=5_000_000;
impl Laag{
    fn bron(self)->(&'static str,Duration) {
        let (url,secs)=match self{
            Self::Scheepvaart=>("https://kystdatahuset.kystverket.no/ws/api/ais/realtime/geojson",180),
            Self::Iss=>("https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=csv",8100),
            Self::Satellieten=>("https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv",8100),
            Self::Vliegtuigen=>("https://api.adsb.lol/v2/lat/52/lon/5/dist/150",175),
            Self::Ov=>("https://gtfs.ovapi.nl/nl/vehiclePositions.pb",65),
            Self::Verkeer=>("https://opendata.ndw.nu/actueel_beeld.xml.gz",120),
            Self::Aardbevingen=>("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson",300),
            Self::Natuurgebeurtenissen=>("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires,volcanoes,severeStorms&days=30",1800),
            Self::Radar=>("https://api.rainviewer.com/public/weather-maps.json",600),
            Self::Weer=>("https://api.open-meteo.com/v1/forecast?latitude=51.5,51.5,51.5,52,52,52,52.5,52.5,52.5,53,53,53&longitude=4,5,6,4,5,6,4,5,6,4,5,6&current=weather_code,wind_speed_10m,wind_direction_10m,precipitation,temperature_2m&timezone=GMT",900),
            Self::Luchtkwaliteit=>("https://air-quality-api.open-meteo.com/v1/air-quality?latitude=51.5,51.5,51.5,52,52,52,52.5,52.5,52.5,53,53,53&longitude=4,5,6,4,5,6,4,5,6,4,5,6&current=european_aqi,pm2_5,pm10&timezone=GMT",1800)
        };
        (url,Duration::from_secs(secs))
    }
}
async fn ophalen(client:&reqwest::Client,laag:Laag)->Result<Vec<u8>,Option<Duration>>{
    let (url,_)=laag.bron();
    let mut res=client.get(url).header("User-Agent","FocusStudio/1.0 (personal map viewer)").header("Accept-Encoding","identity").timeout(Duration::from_secs(12)).send().await.map_err(|_|None)?;
    if res.status().as_u16()==429 {
        let seconds=res.headers().get("retry-after").and_then(|v|v.to_str().ok()).and_then(|v|v.parse::<u64>().ok()).unwrap_or(3600).clamp(60,86400);
        return Err(Some(Duration::from_secs(seconds)))
    }
    res=res.error_for_status().map_err(|_|None)?;
    if res.content_length().is_some_and(|len|len>MAX_BYTES as u64){return Err(None)}
    let mut body=Vec::new();
    while let Some(chunk)=res.chunk().await.map_err(|_|None)?{
        if body.len().saturating_add(chunk.len())>MAX_BYTES{return Err(None)}
        body.extend_from_slice(&chunk);
    }
    if body.is_empty(){Err(None)}else if laag==Laag::Scheepvaart{kaart_ais::anonymiseer_ais(&body).ok_or(None)}else{Ok(body)}
}
// OVapi allows faster conditional checks, not repeated complete downloads.
// This independent cache is shared by every native/remote caller and has no
// background task: only a visible layer's request can acquire this gate.
const OV_FAST:Duration=Duration::from_secs(10);
const OV_SLOW:Duration=Duration::from_secs(65);
#[derive(Clone,Copy,Debug,PartialEq,Eq)]enum OvOutcome{FeedChanged,FeedUnchanged,NotModified,RateLimited,Error}
impl OvOutcome{fn label(self)->&'static str{match self{Self::FeedChanged=>"feed_changed",Self::FeedUnchanged=>"feed_unchanged",Self::NotModified=>"304",Self::RateLimited=>"429",Self::Error=>"upstream_error"}}}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]enum OvWait{Conditional,MissingValidator,RepeatedUnchanged,NoStore,ProviderHint,Backoff}
impl OvWait{fn label(self)->&'static str{match self{Self::Conditional=>"conditional",Self::MissingValidator=>"validator_missing",Self::RepeatedUnchanged=>"unchanged_fallback",Self::NoStore=>"no_store",Self::ProviderHint=>"provider_hint",Self::Backoff=>"backoff"}}}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]struct OvDiagnostic{outcome:OvOutcome,wait:OvWait,seconds:u64}
impl OvDiagnostic{fn line(self,t:u64)->String{format!("{} {} {} next={}s\n",t,self.outcome.label(),self.wait.label(),self.seconds)}}
const OV_LOG_MAX:u64=64*1024;
fn ov_write_diagnostic(path:&std::path::Path,d:OvDiagnostic,t:u64)->std::io::Result<()> {
 use std::io::Write;use std::os::unix::fs::OpenOptionsExt;
 let line=d.line(t);let len=match std::fs::symlink_metadata(path){Ok(m)if m.is_file()&&!m.file_type().is_symlink()=>m.len(),Err(e)if e.kind()==std::io::ErrorKind::NotFound=>0,_=>return Err(std::io::ErrorKind::InvalidInput.into())};
 let mut file=std::fs::OpenOptions::new().create(true).write(true).append(len+line.len() as u64<=OV_LOG_MAX).truncate(len+line.len() as u64>OV_LOG_MAX).mode(0o600).open(path)?;file.write_all(line.as_bytes())
}
fn ov_log(d:OvDiagnostic){let Some(home)=std::env::var_os("HOME")else{return};let dir=std::path::PathBuf::from(home).join("Library/Caches/me.danwet.gskin");if std::fs::create_dir_all(&dir).is_err()||!std::fs::symlink_metadata(&dir).is_ok_and(|m|m.is_dir()&&!m.file_type().is_symlink()){return}let t=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();let _=ov_write_diagnostic(&dir.join("ov-status-v1.log"),d,t);}
#[derive(Default)]struct OvCache{next:Option<Instant>,bytes:Option<Vec<u8>>,etag:Option<reqwest::header::HeaderValue>,modified:Option<reqwest::header::HeaderValue>,unchanged:u8,failures:u8,failure:Option<StatusCode>,diagnostic:Option<OvDiagnostic>}
static OV_CACHE:Mutex<OvCache>=Mutex::const_new(OvCache{next:None,bytes:None,etag:None,modified:None,unchanged:0,failures:0,failure:None,diagnostic:None});
fn ov_header(h:&reqwest::header::HeaderMap,key:&str)->Option<reqwest::header::HeaderValue>{h.get(key).filter(|v|v.as_bytes().len()<=512).cloned()}
fn ov_etag(h:&reqwest::header::HeaderMap)->Option<reqwest::header::HeaderValue>{let value=ov_header(h,"etag")?;let s=value.to_str().ok()?;let tag=s.strip_prefix("W/").unwrap_or(s);(tag.starts_with('"')&&tag.ends_with('"')&&tag.len()>=2).then_some(value)}
fn ov_modified(h:&reqwest::header::HeaderMap)->Option<reqwest::header::HeaderValue>{let value=ov_header(h,"last-modified")?;httpdate::parse_http_date(value.to_str().ok()?).ok()?;Some(value)}
fn ov_seconds(v:&str,now:std::time::SystemTime)->Option<u64>{v.trim().parse::<u64>().ok().or_else(||httpdate::parse_http_date(v.trim()).ok().map(|t|t.duration_since(now).unwrap_or_default().as_secs()))}
fn ov_provider_wait(h:&reqwest::header::HeaderMap,now:std::time::SystemTime)->(Duration,bool){
 let mut age=None;let mut no_store=false;for v in h.get_all("cache-control").iter().filter_map(|v|v.to_str().ok()){for attr in v.split(',').map(str::trim){let a=attr.to_ascii_lowercase();if a=="no-store"{no_store=true}if let Some(sec)=a.strip_prefix("max-age=").and_then(|v|v.trim_matches('"').parse::<u64>().ok()){age=Some(age.map_or(sec,|old:u64|old.max(sec)));}}}
 let elapsed=h.get("age").and_then(|v|v.to_str().ok()).and_then(|v|v.parse::<u64>().ok()).unwrap_or(0);
 let sec=age.map(|s|s.saturating_sub(elapsed)).or_else(||h.get("expires").and_then(|v|v.to_str().ok()).and_then(|v|ov_seconds(v,now))).unwrap_or(0);
 (Duration::from_secs(sec.min(86400)),no_store)
}
impl OvCache{
 fn due(&self,now:Instant)->bool{self.next.is_none_or(|t|now>=t)}
 fn conditional(&self)->bool{self.bytes.is_some()&&(self.etag.is_some()||self.modified.is_some())}
 fn response(&self)->Response{if let Some(code)=self.failure{return code.into_response()}match &self.bytes{Some(b)=>sat_response(b.clone()),None=>StatusCode::SERVICE_UNAVAILABLE.into_response()}}
 fn success(&mut self,now:Instant,h:&reqwest::header::HeaderMap,body:Option<Vec<u8>>)->Option<Vec<u8>>{
  let (hint,no_store)=ov_provider_wait(h,std::time::SystemTime::now());let not_modified=body.is_none();let unchanged=body.as_ref().is_none_or(|b|self.bytes.as_ref()==Some(b));
  if body.is_none()&&!self.conditional(){return None}
  if let Some(b)=body{self.bytes=Some(b);self.etag=ov_etag(h);self.modified=ov_modified(h);}else{if let Some(e)=ov_etag(h){self.etag=Some(e)}if let Some(m)=ov_modified(h){self.modified=Some(m)}}
  self.unchanged=if unchanged{self.unchanged.saturating_add(1)}else{0};self.failures=0;self.failure=None;
  let (interval,reason)=if no_store{(OV_SLOW,OvWait::NoStore)}else if !self.conditional(){(OV_SLOW,OvWait::MissingValidator)}else if self.unchanged>=3{(OV_SLOW,OvWait::RepeatedUnchanged)}else{(OV_FAST,OvWait::Conditional)};let delay=interval.max(hint);self.next=Some(now+delay);
  self.diagnostic=Some(OvDiagnostic{outcome:if not_modified{OvOutcome::NotModified}else if unchanged{OvOutcome::FeedUnchanged}else{OvOutcome::FeedChanged},wait:if hint>interval{OvWait::ProviderHint}else{reason},seconds:delay.as_secs()});
  let out=self.bytes.clone();if no_store{self.bytes=None;self.etag=None;self.modified=None;}out
 }
 fn fail(&mut self,now:Instant,code:StatusCode,headers:Option<&reqwest::header::HeaderMap>){self.failures=self.failures.saturating_add(1);let delay=Duration::from_secs((65u64.saturating_mul(1u64<<self.failures.saturating_sub(1).min(10))).min(86400));let retry=headers.and_then(|h|h.get("retry-after")).and_then(|v|v.to_str().ok()).and_then(|v|ov_seconds(v,std::time::SystemTime::now())).map(|s|Duration::from_secs(s.min(86400))).unwrap_or_default();self.failure=Some(code);let wait=delay.max(retry);self.next=Some(now+wait);self.diagnostic=Some(OvDiagnostic{outcome:if code==StatusCode::TOO_MANY_REQUESTS{OvOutcome::RateLimited}else{OvOutcome::Error},wait:OvWait::Backoff,seconds:wait.as_secs()});}
}
async fn ov_revalidate(client:&reqwest::Client,url:&str,cache:&mut OvCache)->Response{
 let mut req=client.get(url).header("User-Agent","FocusStudio/1.0 (personal map viewer)").header("Accept-Encoding","gzip").timeout(Duration::from_secs(12));
 if cache.conditional(){if let Some(v)=&cache.etag{req=req.header("If-None-Match",v)}if let Some(v)=&cache.modified{req=req.header("If-Modified-Since",v)}}
 let Ok(mut res)=req.send().await else{cache.fail(Instant::now(),StatusCode::BAD_GATEWAY,None);return cache.response()};let status=res.status();let headers=res.headers().clone();
 if status.as_u16()==304{if let Some(b)=cache.success(Instant::now(),&headers,None){return sat_response(b)}cache.fail(Instant::now(),StatusCode::BAD_GATEWAY,Some(&headers));return cache.response()}
 if status.as_u16()!=200{cache.fail(Instant::now(),if status.as_u16()==429{StatusCode::TOO_MANY_REQUESTS}else{StatusCode::BAD_GATEWAY},Some(&headers));return cache.response()}
 if res.content_length().is_some_and(|len|len>MAX_BYTES as u64){cache.fail(Instant::now(),StatusCode::BAD_GATEWAY,None);return cache.response()}
 let mut body=Vec::new();loop{match res.chunk().await{Ok(Some(part))if body.len().saturating_add(part.len())<=MAX_BYTES=>body.extend_from_slice(&part),Ok(None)=>break,_=>{cache.fail(Instant::now(),StatusCode::BAD_GATEWAY,None);return cache.response()}}}
 if body.is_empty(){cache.fail(Instant::now(),StatusCode::BAD_GATEWAY,None);return cache.response()}
 cache.success(Instant::now(),&headers,Some(body)).map(sat_response).unwrap_or_else(||StatusCode::BAD_GATEWAY.into_response())
}
async fn haal_ov(client:&reqwest::Client,toegestaan:&(impl Fn()->bool+Sync))->Response{
 let mut cache=OV_CACHE.lock().await;if !toegestaan(){return StatusCode::LOCKED.into_response()}if !cache.due(Instant::now()){return cache.response()}
 let response=ov_revalidate(client,Laag::Ov.bron().0,&mut cache).await;if let Some(diag)=cache.diagnostic.take(){ov_log(diag);}if !toegestaan(){return StatusCode::LOCKED.into_response()}response
}
// CelesTrak enforces one download per data update (at least two hours).
// Persist both the catalogue and the attempted download across app restarts.
const SAT_PAUSE:Duration=Duration::from_secs(86400);
static SAT_GATE:Mutex<()>=Mutex::const_new(());
fn sat_cache_dir()->Option<std::path::PathBuf>{
    let p=std::path::PathBuf::from(std::env::var_os("HOME")?).join("Library/Caches/me.danwet.gskin/satellieten-v1");
    std::fs::create_dir_all(&p).ok()?;
    if std::fs::symlink_metadata(&p).ok()?.file_type().is_symlink(){return None;}
    Some(p)
}
fn sat_age(p:&std::path::Path)->Option<Duration>{
    let m=std::fs::symlink_metadata(p).ok()?;
    if !m.is_file()||m.file_type().is_symlink(){return None;}
    Some(std::time::SystemTime::now().duration_since(m.modified().ok()?).unwrap_or(Duration::ZERO))
}
fn sat_read(p:&std::path::Path)->Option<Vec<u8>>{
    use std::io::Read;
    let m=std::fs::symlink_metadata(p).ok()?;
    if !m.is_file()||m.file_type().is_symlink()||m.len()>MAX_BYTES as u64{return None;}
    let mut b=Vec::new();std::fs::File::open(p).ok()?.take(MAX_BYTES as u64+1).read_to_end(&mut b).ok()?;
    (!b.is_empty()&&b.len()<=MAX_BYTES).then_some(b)
}
fn sat_write(p:&std::path::Path,b:&[u8])->std::io::Result<()>{
    use std::io::Write;
    let tmp=p.with_extension("tmp");let _=std::fs::remove_file(&tmp);
    let mut f=std::fs::OpenOptions::new().create_new(true).write(true).open(&tmp)?;
    f.write_all(b)?;f.sync_all()?;std::fs::rename(tmp,p)
}
fn sat_response(bytes:Vec<u8>)->Response{
    ([(header::CONTENT_TYPE,"application/octet-stream"),(header::CACHE_CONTROL,"no-store")],bytes).into_response()
}
async fn haal_satellieten(laag:Laag,toegestaan:&(impl Fn()->bool+Sync))->Response{
    let _gate=SAT_GATE.lock().await;
    if !toegestaan(){return StatusCode::LOCKED.into_response()}
    let Some(dir)=sat_cache_dir()else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
    let (_,ttl)=laag.bron();
    // If the full public active catalogue is fresh, reuse it for the ISS.
    if laag==Laag::Iss{
        let full=dir.join("active.csv.gz");
        if sat_age(&full).is_some_and(|age|age<ttl){if let Some(b)=sat_read(&full){return sat_response(b)}}
    }
    let (data,attempt)=if laag==Laag::Iss{(dir.join("iss.csv.gz"),dir.join("iss-status"))}else{(dir.join("active.csv.gz"),dir.join("active-status"))};
    if sat_age(&data).is_some_and(|age|age<ttl){if let Some(b)=sat_read(&data){return sat_response(b)}}
    if let Some(age)=sat_age(&attempt){
        let ok=sat_read(&attempt).is_some_and(|b|b==b"ok");
        if age<if ok{ttl}else{SAT_PAUSE}{return StatusCode::SERVICE_UNAVAILABLE.into_response()}
    }
    // Record the attempt BEFORE the request; an interrupted app may not retry.
    if sat_write(&attempt,b"pause").is_err(){return StatusCode::SERVICE_UNAVAILABLE.into_response()}
    // Request gzip explicitly: reqwest has no automatic gzip feature here.
    let Ok(client)=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build()else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
    let (url,_)=laag.bron();
    let Ok(mut response)=client.get(url).header("User-Agent","FocusStudio/1.0 (personal map viewer)").header("Accept-Encoding","gzip").timeout(Duration::from_secs(20)).send().await else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
    // Published provider policy: stop on any non-200, including redirects.
    if response.status()!=reqwest::StatusCode::OK||response.content_length().is_some_and(|n|n>MAX_BYTES as u64){return StatusCode::SERVICE_UNAVAILABLE.into_response()}
    let mut bytes=Vec::new();
    loop{match response.chunk().await{Ok(Some(part))=>{if bytes.len().saturating_add(part.len())>MAX_BYTES{return StatusCode::SERVICE_UNAVAILABLE.into_response()}bytes.extend_from_slice(&part)},Ok(None)=>break,Err(_)=>return StatusCode::SERVICE_UNAVAILABLE.into_response()}}
    if !bytes.starts_with(&[31,139])&&!bytes.starts_with(b"OBJECT_NAME,")&&!bytes.starts_with(b"\xef\xbb\xbfOBJECT_NAME,"){return StatusCode::SERVICE_UNAVAILABLE.into_response()}
    if sat_write(&data,&bytes).is_err()||sat_write(&attempt,b"ok").is_err(){return StatusCode::SERVICE_UNAVAILABLE.into_response()}
    if !toegestaan(){return StatusCode::LOCKED.into_response()}
    sat_response(bytes)
}
pub async fn haal(client:&reqwest::Client,v:Vraag)->Response{haal_begrensd(client,v,&||!crate::screen_lock::locked()).await}
// Separate explicit, authenticated work-web consent; only fixed public sources.
// The local map lock policy above is unchanged.
pub(crate) async fn haal_remote(client:&reqwest::Client,v:Vraag,toegestaan:&(impl Fn()->bool+Sync))->Response{haal_begrensd(client,v,toegestaan).await}
async fn haal_begrensd(client:&reqwest::Client,v:Vraag,toegestaan:&(impl Fn()->bool+Sync))->Response{
    if !toegestaan(){return StatusCode::LOCKED.into_response()}
    if matches!(v.laag,Laag::Satellieten|Laag::Iss){return haal_satellieten(v.laag,toegestaan).await;}
    if v.laag==Laag::Ov{return haal_ov(client,toegestaan).await;}
    let (_,ttl)=v.laag.bron();
    let mut cache=CACHE.get_or_init(||Mutex::new(HashMap::new())).lock().await;
    if !toegestaan(){return StatusCode::LOCKED.into_response()}
    if let Some(s)=cache.get(&v.laag){
        let max_age=s.retry_after.unwrap_or_else(||if s.bytes.is_some(){ttl}else{Duration::from_secs(60)});
        if s.tijd.elapsed()<max_age{
            return match &s.bytes{Some(b)=>([(header::CONTENT_TYPE,"application/octet-stream"),(header::CACHE_CONTROL,"no-store")],b.clone()).into_response(),None=>if s.retry_after.is_some(){StatusCode::TOO_MANY_REQUESTS.into_response()}else{StatusCode::BAD_GATEWAY.into_response()}}
        }
    }
    let (bytes,retry_after)=match ophalen(client,v.laag).await{Ok(b)=>(Some(b),None),Err(retry)=>(None,retry)};
    cache.insert(v.laag,Snapshot{tijd:Instant::now(),bytes:bytes.clone(),retry_after});
    if !toegestaan(){return StatusCode::LOCKED.into_response()}
    match bytes{Some(b)=>([(header::CONTENT_TYPE,"application/octet-stream"),(header::CACHE_CONTROL,"no-store")],b).into_response(),None=>if retry_after.is_some(){StatusCode::TOO_MANY_REQUESTS.into_response()}else{StatusCode::BAD_GATEWAY.into_response()}}
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn ov_conditional_adaptive_policy(){
      let now=Instant::now();let mut cache=OvCache::default();let mut h=reqwest::header::HeaderMap::new();h.insert("etag",reqwest::header::HeaderValue::from_static("\"fixture-v1\""));
      assert_eq!(cache.success(now,&h,Some(b"fixture".to_vec())),Some(b"fixture".to_vec()));assert!(!cache.due(now+Duration::from_secs(9)));assert_eq!(cache.diagnostic.unwrap().line(123),"123 feed_changed conditional next=10s\n");assert!(cache.due(now+OV_FAST));assert!(cache.conditional());
      for i in 1..=3{let at=now+OV_FAST*i;assert_eq!(cache.success(at,&h,None),Some(b"fixture".to_vec()));assert_eq!(cache.next,Some(at+if i==3{OV_SLOW}else{OV_FAST}));}
      let at=now+Duration::from_secs(80);assert_eq!(cache.success(at,&h,Some(b"new fixture".to_vec())),Some(b"new fixture".to_vec()));assert_eq!(cache.next,Some(at+OV_FAST));
      h.clear();cache.success(at,&h,Some(b"no validators".to_vec()));assert!(!cache.conditional());assert_eq!(cache.next,Some(at+OV_SLOW));assert_eq!(cache.diagnostic.unwrap().wait,OvWait::MissingValidator);h.insert("cache-control",reqwest::header::HeaderValue::from_static("max-age=120"));h.insert("age",reqwest::header::HeaderValue::from_static("10"));h.insert("last-modified",reqwest::header::HeaderValue::from_static("Wed, 21 Oct 2015 07:28:00 GMT"));cache.success(at,&h,Some(b"modified fixture".to_vec()));assert!(cache.conditional());assert_eq!(cache.next,Some(at+Duration::from_secs(110)));
      h.insert("retry-after",reqwest::header::HeaderValue::from_static("180"));cache.fail(at,StatusCode::TOO_MANY_REQUESTS,Some(&h));assert_eq!(cache.next,Some(at+Duration::from_secs(180)));assert_eq!(cache.response().status(),StatusCode::TOO_MANY_REQUESTS);cache.fail(at,StatusCode::BAD_GATEWAY,None);assert_eq!(cache.next,Some(at+Duration::from_secs(130)));assert!(cache.due(at+Duration::from_secs(130)));
    }
    #[test]fn ov_revalidate_real_local_http_fixture(){
      tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async{
        use tokio::io::{AsyncReadExt,AsyncWriteExt};
        let server=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let url=format!("http://{}/fixture",server.local_addr().unwrap());
        let service=tokio::spawn(async move{for i in 0..3{let(mut socket,_)=server.accept().await.unwrap();let mut data=Vec::new();loop{let mut b=[0;512];let n=socket.read(&mut b).await.unwrap();assert!(n>0);data.extend_from_slice(&b[..n]);if data.windows(4).any(|s|s==b"\r\n\r\n"){break}}let req=String::from_utf8_lossy(&data).to_lowercase();assert!(req.contains("user-agent: focusstudio/1.0"));assert!(req.contains("accept-encoding: gzip"));if i>0{assert!(req.contains("if-none-match: \"fixture-v1\""));assert!(req.contains("if-modified-since: wed, 21 oct 2015 07:28:00 gmt"));}else{assert!(!req.contains("if-none-match"));}let response=match i{0=>"HTTP/1.1 200 OK\r\nETag: \"fixture-v1\"\r\nLast-Modified: Wed, 21 Oct 2015 07:28:00 GMT\r\nContent-Length: 7\r\nConnection: close\r\n\r\nfixture",1=>"HTTP/1.1 304 Not Modified\r\nConnection: close\r\n\r\n",_=>"HTTP/1.1 429 Too Many Requests\r\nRetry-After: 240\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"};socket.write_all(response.as_bytes()).await.unwrap();}});
        let client=reqwest::Client::builder().no_proxy().build().unwrap();let mut cache=OvCache::default();for _ in 0..2{let r=ov_revalidate(&client,&url,&mut cache).await;assert_eq!(r.status(),StatusCode::OK);assert_eq!(axum::body::to_bytes(r.into_body(),MAX_BYTES).await.unwrap().as_ref(),b"fixture");}let r=ov_revalidate(&client,&url,&mut cache).await;assert_eq!(r.status(),StatusCode::TOO_MANY_REQUESTS);assert!(cache.next.unwrap().duration_since(Instant::now())>=Duration::from_secs(239));assert_eq!(cache.diagnostic.unwrap().line(123),"123 429 backoff next=240s\n");service.await.unwrap();
      });
    }
    #[test]fn ov_diagnostic_fixed_redacted_and_bounded(){let path=std::env::temp_dir().join(format!("focus-ov-fixture-{}",std::process::id()));let _=std::fs::remove_file(&path);let d=OvDiagnostic{outcome:OvOutcome::NotModified,wait:OvWait::RepeatedUnchanged,seconds:65};ov_write_diagnostic(&path,d,123).unwrap();assert_eq!(std::fs::read_to_string(&path).unwrap(),"123 304 unchanged_fallback next=65s\n");std::fs::write(&path,vec![b'x';OV_LOG_MAX as usize]).unwrap();ov_write_diagnostic(&path,d,124).unwrap();assert_eq!(std::fs::read_to_string(&path).unwrap(),"124 304 unchanged_fallback next=65s\n");std::fs::remove_file(path).unwrap();}
    #[test]fn sources_fixed_and_flights_limited(){
        assert_eq!(Laag::Vliegtuigen.bron().1,Duration::from_secs(175));
        assert_eq!(Laag::Scheepvaart.bron(),("https://kystdatahuset.kystverket.no/ws/api/ais/realtime/geojson",Duration::from_secs(180)));
        assert!(Laag::Ov.bron().1>=Duration::from_secs(60));
        assert!(Laag::Verkeer.bron().0.starts_with("https://opendata.ndw.nu/"));
        let (url,ttl)=Laag::Natuurgebeurtenissen.bron();assert_eq!(url,"https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires,volcanoes,severeStorms&days=30");assert_eq!(ttl,Duration::from_secs(1800));
        assert_eq!(Laag::Iss.bron().0,"https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=csv");
        assert_eq!(Laag::Satellieten.bron().0,"https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv");
        assert!(Laag::Satellieten.bron().1>=Duration::from_secs(7200));
        assert!(SAT_PAUSE>=Duration::from_secs(7200));
        assert!(serde_json::from_str::<Vraag>(r#"{"laag":"https://example.com"}"#).is_err());
    }
}

#[derive(Deserialize)]pub struct VluchtVraag{pub callsign:String,pub lat:Option<f64>,pub lon:Option<f64>}
pub async fn vlucht_route(client:&reqwest::Client,v:VluchtVraag)->Response{
    let id=v.callsign.trim().to_ascii_uppercase();if !(4..=9).contains(&id.len())||!id.bytes().all(|b|b.is_ascii_alphanumeric())||!id[..3].bytes().all(|b|b.is_ascii_alphabetic())||crate::screen_lock::locked(){return StatusCode::BAD_REQUEST.into_response()}
    let url=format!("https://api.adsbdb.com/v0/callsign/{id}");let Ok(r)=client.get(url).header("User-Agent","FocusStudio/1.0 (personal map viewer)").timeout(Duration::from_secs(6)).send().await else{return StatusCode::BAD_GATEWAY.into_response()};let Ok(r)=r.error_for_status()else{return StatusCode::NOT_FOUND.into_response()};if r.content_length().is_some_and(|n|n>64000){return StatusCode::BAD_GATEWAY.into_response()};let Ok(r)=r.bytes().await else{return StatusCode::BAD_GATEWAY.into_response()};if r.len()>64000{return StatusCode::BAD_GATEWAY.into_response()};let Ok(d)=serde_json::from_slice::<serde_json::Value>(&r)else{return StatusCode::BAD_GATEWAY.into_response()};let f=&d["response"]["flightroute"];
    if f["callsign"].as_str()!=Some(id.as_str())&&f["callsign_icao"].as_str()!=Some(id.as_str())&&f["callsign_iata"].as_str()!=Some(id.as_str()){return StatusCode::NOT_FOUND.into_response()}
    // ADSBDB is a standing callsign route, not a live flight plan. Reject geographically implausible matches.
    let coordinates=|x:&serde_json::Value|->Option<(f64,f64)>{let (a,b)=(x["latitude"].as_f64()?,x["longitude"].as_f64()?);((-90.0..=90.0).contains(&a)&&(-180.0..=180.0).contains(&b)).then_some((a,b))};
    let afstand=|(a,b):(f64,f64),(c,d):(f64,f64)|->f64{let p=a.to_radians();let q=c.to_radians();let h=((q-p)/2.0).sin().powi(2)+p.cos()*q.cos()*((d-b).to_radians()/2.0).sin().powi(2);6371.0*2.0*h.clamp(0.0,1.0).sqrt().asin()};
    if let (Some(a),Some(b),Some(o),Some(d))=(v.lat,v.lon,coordinates(&f["origin"]),coordinates(&f["destination"])){if !(-90.0..=90.0).contains(&a)||!(-180.0..=180.0).contains(&b){return StatusCode::BAD_REQUEST.into_response()}let direct=afstand(o,d);if afstand(o,(a,b))+afstand((a,b),d)>direct+(direct*0.25).max(180.0){return StatusCode::NOT_FOUND.into_response()}}
    let airport=|x:&serde_json::Value|->Option<String>{let code=x["iata_code"].as_str().filter(|s|s.len()==3&&s.bytes().all(|b|b.is_ascii_uppercase())).or_else(||x["icao_code"].as_str().filter(|s|s.len()==4&&s.bytes().all(|b|b.is_ascii_uppercase())))?;let naam=x["municipality"].as_str().filter(|s|!s.is_empty()&&s.chars().count()<=75&&!s.chars().any(|c|c.is_control()||matches!(c,'<'|'>')));Some(naam.map_or_else(||code.to_owned(),|n|format!("{n} ({code})")))};
    match (airport(&f["origin"]),airport(&f["destination"])){(Some(v),Some(n))=>([(header::CACHE_CONTROL,"no-store")],axum::Json(serde_json::json!({"vertrek":v,"bestemming":n,"bron":"ADSBDB – gebruikelijke callsign-route"}))).into_response(),_=>StatusCode::NOT_FOUND.into_response()}
}
