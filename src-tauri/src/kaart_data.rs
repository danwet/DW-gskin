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
