//! Bounded Apple MapKit estimates and on-demand approximate locality.
//! Never forward addresses, route geometry or coordinates to the speech provider.
use axum::{Json,http::StatusCode,response::{IntoResponse,Response}};
use serde::Deserialize;
use serde_json::{json,Value};
use std::{ffi::{c_char,CStr,CString},sync::{Mutex,atomic::{AtomicU64,Ordering}},time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
#[derive(Deserialize)]
pub struct EtaVraag { lat:f64, lon:f64, adres:String, aankomst:f64 }
#[repr(C)]
struct Eta { seconden:f64, meters:f64 }
#[derive(Clone,Copy)]
#[repr(C)]
struct RoutePunt { lat:f64, lon:f64 }
const MAX_ROUTE_PUNTEN:usize=16384;
#[derive(Clone,Copy)]
#[repr(C)]
struct Locatie { lat:f64, lon:f64, nauwkeurigheid:f64, age_seconds:f64 }
extern "C" {
    fn focus_route_eta(lat:f64,lon:f64,adres:*const c_char,arrival:f64,out:*mut Eta)->i32;
    fn focus_route_eta_polyline(lat:f64,lon:f64,adres:*const c_char,arrival:f64,out:*mut Eta,punten:*mut RoutePunt,capacity:usize,count:*mut usize)->i32;
    fn focus_route_work_polyline(lat:f64,lon:f64,adres:*const c_char,out:*mut Eta,punten:*mut RoutePunt,capacity:usize,count:*mut usize)->i32;
    fn focus_route_forget();
    fn focus_route_location(out:*mut Locatie)->i32;
    fn focus_route_location_remote(out:*mut Locatie)->i32;
    fn focus_route_place(lat:f64,lon:f64,plaats:*mut c_char,psize:usize,land:*mut c_char,lsize:usize)->i32;
}
static LAST:Mutex<Option<Instant>>=Mutex::new(None);
static LAST_DIRECT:Mutex<Option<Instant>>=Mutex::new(None);
static LAST_ROUTE_MAP:Mutex<Option<Instant>>=Mutex::new(None);
static ROUTE_SLOT:tokio::sync::Mutex<()>=tokio::sync::Mutex::const_new(());
static LOCATION_SLOT:tokio::sync::Mutex<()>=tokio::sync::Mutex::const_new(());
static LOCATION_EPOCH:AtomicU64=AtomicU64::new(0);
#[derive(Clone,Copy)]
enum LocatieFout { Onbekend, Toestemming, Geannuleerd }
impl LocatieFout{
    fn reden(self)->&'static str{match self{
        Self::Toestemming=>"Focus heeft geen toestemming voor je Mac-locatie. Geef Focus toegang via Systeeminstellingen > Privacy en beveiliging > Locatievoorzieningen.",
        Self::Onbekend=>"Je Mac gaf tijdelijk geen recente, nauwkeurige locatie door. Probeer het zo opnieuw. Ik raad je locatie niet.",
        Self::Geannuleerd=>"De locatieaanvraag is geannuleerd.",
    }}
}
type FixResult=Result<Locatie,LocatieFout>;
// Shared with appointment polling but RAM-only, at most one minute, and
// invalidated on account logout. A direct question never hits a false 429
// just because the appointment monitor recently obtained the same fix.
static FIX:Mutex<Option<(u64,Instant,FixResult)>>=Mutex::new(None);
fn now_seconds()->f64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs_f64()}
fn safe(v:&EtaVraag,nu:f64)->bool {
    v.lat.is_finite()&&v.lon.is_finite()&&(-90.0..=90.0).contains(&v.lat)&&(-180.0..=180.0).contains(&v.lon)
    &&v.aankomst.is_finite()&&v.aankomst>=nu-60.0&&v.aankomst<=nu+6.0*3600.0
    && (5..=220).contains(&v.adres.len()) && v.adres.contains(',') && v.adres.chars().any(|c|c.is_ascii_digit())
    && !v.adres.chars().any(char::is_control) && !v.adres.contains('@') && !v.adres.to_ascii_lowercase().contains("://")
}
pub fn clear() {
    LOCATION_EPOCH.fetch_add(1,Ordering::AcqRel);
    if let Ok(mut fix)=FIX.lock(){*fix=None;}
    unsafe{focus_route_forget();}
}
fn location_fix_valid(fix:&Locatie,elapsed:Duration)->bool{
    fix.lat.is_finite()&&fix.lon.is_finite()&&fix.nauwkeurigheid.is_finite()&&(-90.0..=90.0).contains(&fix.lat)&&(-180.0..=180.0).contains(&fix.lon)&&(0.0..=1800.0).contains(&fix.nauwkeurigheid)&&fix.age_seconds.is_finite()&&fix.age_seconds>=0.0&&fix.age_seconds+elapsed.as_secs_f64()<=120.0
}
fn reusable_fix(fix:FixResult,elapsed:Duration,direct:bool)->Option<FixResult>{
    match fix{Ok(mut f) if elapsed<Duration::from_secs(60)&&location_fix_valid(&f,elapsed)=>{f.age_seconds+=elapsed.as_secs_f64();Some(Ok(f))},Err(LocatieFout::Toestemming) if !direct&&elapsed<Duration::from_secs(20)=>Some(fix),Err(LocatieFout::Onbekend) if !direct&&elapsed<Duration::from_secs(20)=>Some(fix),_=>None}
}
fn fresh_fix(epoch:u64,direct:bool)->Option<FixResult>{
    let cache=FIX.lock().ok()?;
    cache.as_ref().and_then(|(g,at,fix)|if *g==epoch{reusable_fix(*fix,at.elapsed(),direct)}else{None})
}
async fn current_location()->FixResult{current_location_for_route(false).await}
async fn current_location_for_route(direct:bool)->FixResult{
    let epoch=LOCATION_EPOCH.load(Ordering::Acquire);
    if let Some(fix)=fresh_fix(epoch,direct){return fix;}
    let _slot=LOCATION_SLOT.lock().await;
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return Err(LocatieFout::Geannuleerd);}
    if let Some(fix)=fresh_fix(epoch,direct){return fix;}
    let uit=tokio::task::spawn_blocking(move||{
        let mut out=Locatie{lat:0.0,lon:0.0,nauwkeurigheid:0.0,age_seconds:0.0};
        match unsafe{focus_route_location(&mut out)}{
            1 if location_fix_valid(&out,Duration::ZERO)=>Ok(out),
            2=>Err(LocatieFout::Toestemming),
            _=>Err(LocatieFout::Onbekend),
        }
    }).await.unwrap_or(Err(LocatieFout::Onbekend));
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return Err(LocatieFout::Geannuleerd);}
    if let Ok(mut fix)=FIX.lock(){*fix=Some((epoch,Instant::now(),uit));}
    uit
}
// Separate explicit, owner-only coarse Mac-map fallback. Not a route start.
// Reuse a recent local fix if available, otherwise make one no-prompt Core
// Location request. Do not retain the remote result or any private history.
pub(crate) async fn remote_mac_location(permit:&(impl Fn()->bool+Sync))->Option<Value>{
    if !permit(){return None}let epoch=LOCATION_EPOCH.load(Ordering::Acquire);
    let cached=FIX.lock().ok().and_then(|v|v.as_ref().and_then(|(g,t,fix)|(*g==epoch&&t.elapsed()<Duration::from_secs(60)).then(||fix.as_ref().ok().filter(|f|location_fix_valid(f,t.elapsed())).map(|f|(*f,t.elapsed()))).flatten()));
    let (fix,age)=if let Some(v)=cached{v}else{let _slot=tokio::time::timeout(Duration::from_secs(2),LOCATION_SLOT.lock()).await.ok()?;if !permit(){return None}
        let fix=tokio::task::spawn_blocking(||{let mut p=Locatie{lat:0.0,lon:0.0,nauwkeurigheid:0.0,age_seconds:0.0};(unsafe{focus_route_location_remote(&mut p)}==1).then_some(p)}).await.ok().flatten()?;(fix,Duration::ZERO)};
    if !permit()||LOCATION_EPOCH.load(Ordering::Acquire)!=epoch||!location_fix_valid(&fix,age){return None}
    let tijd=SystemTime::now().duration_since(UNIX_EPOCH).ok()?.saturating_sub(age+Duration::from_secs_f64(fix.age_seconds)).as_millis() as u64;
    Some(json!({"lat":(fix.lat*100.0).round()/100.0,"lon":(fix.lon*100.0).round()/100.0,"tijd":tijd}))
}
pub async fn location(direct:bool)->Response {
    match current_location_for_route(direct).await {
        Ok(x)=>Json(json!({"lat":x.lat,"lon":x.lon,"nauwkeurigheid":x.nauwkeurigheid})).into_response(),
        Err(e)=>(StatusCode::SERVICE_UNAVAILABLE,Json(json!({"error":e.reden()}))).into_response(),
    }
}
fn unavailable(reden:&str)->Value{json!({"beschikbaar":false,"reden":reden})}
fn goed_label(s:&str)->bool{
    !s.is_empty()&&s.chars().count()<=80&&s.chars().any(char::is_alphabetic)
    &&s.chars().all(|c|c.is_alphabetic()||matches!(c,' '|'-'|'\''|'’'|'.'))
}
/// Only city/locality and country. Exact location is intentionally discarded.
pub async fn plaats()->Value{
    let epoch=LOCATION_EPOCH.load(Ordering::Acquire);
    let fix=match current_location().await{Ok(f)=>f,Err(e)=>return unavailable(e.reden())};
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return unavailable("De locatieaanvraag is geannuleerd.");}
    let uit=tokio::task::spawn_blocking(move||{
        let mut stad=[0 as c_char;256];let mut land=[0 as c_char;256];
        if unsafe{focus_route_place(fix.lat,fix.lon,stad.as_mut_ptr(),stad.len(),land.as_mut_ptr(),land.len())}!=1{return None;}
        let stad=unsafe{CStr::from_ptr(stad.as_ptr())}.to_str().ok()?.trim().to_owned();
        let land=unsafe{CStr::from_ptr(land.as_ptr())}.to_str().ok()?.trim().to_owned();
        (goed_label(&stad)&&goed_label(&land)).then_some((stad,land))
    }).await.ok().flatten();
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return unavailable("De locatieaanvraag is geannuleerd.");}
    match uit {
        Some((stad,land))=>json!({"beschikbaar":true,"plaats":stad,"land":land,"bron":"actuele Mac-locatie via Apple Maps","nauwkeurigheid":"ongeveer"}),
        None=>unavailable("Ik kon uit je Mac-locatie geen betrouwbare plaatsnaam bepalen."),
    }
}
async fn bereken(v:EtaVraag,direct:bool)->Result<Eta,StatusCode>{
    let epoch=LOCATION_EPOCH.load(Ordering::Acquire);
    let Ok(adres)=CString::new(v.adres) else{return Err(StatusCode::BAD_REQUEST)};
    // Maintain separate short rate caps for expressly asked questions and
    // background polling; never issue two MapKit ETA requests concurrently.
    let last=if direct{&LAST_DIRECT}else{&LAST};
    let cooldown=if direct{15}else{30};
    if let Ok(mut last)=last.lock() {
        if last.is_some_and(|t|t.elapsed()<Duration::from_secs(cooldown)){return Err(StatusCode::TOO_MANY_REQUESTS);}
        *last=Some(Instant::now());
    }else{return Err(StatusCode::SERVICE_UNAVAILABLE);}
    let Ok(_slot)=tokio::time::timeout(Duration::from_secs(8),ROUTE_SLOT.lock()).await else{return Err(StatusCode::SERVICE_UNAVAILABLE)};
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return Err(StatusCode::SERVICE_UNAVAILABLE)}
    let uit=tokio::task::spawn_blocking(move||{
        let mut out=Eta{seconden:0.0,meters:0.0};
        let lat=(v.lat*1000.0).round()/1000.0;
        let lon=(v.lon*1000.0).round()/1000.0;
        // Zero sentinel means DEPARTURE now. Appointment probes retain their
        // requested arrive-by timestamp; never use arrival now for commuting.
        let arrival=if direct{0.0}else{v.aankomst};
        (unsafe{focus_route_eta(lat,lon,adres.as_ptr(),arrival,&mut out)}==1&&out.seconden.is_finite()&&out.seconden>0.0&&out.seconden<=21600.0&&out.meters.is_finite()&&out.meters>=0.0).then_some(out)
    }).await.ok().flatten();
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return Err(StatusCode::SERVICE_UNAVAILABLE)}
    uit.ok_or(StatusCode::SERVICE_UNAVAILABLE)
}
pub async fn eta(v:EtaVraag,account:&str)->Response {
    if !safe(&v,now_seconds()) {return (StatusCode::BAD_REQUEST,Json(json!({"error":"Geen eenduidig adres of actuele locatie."}))).into_response();}
    let epoch=LOCATION_EPOCH.load(Ordering::Acquire);let lock_epoch=crate::screen_lock::epoch();
    let toegestaan=||LOCATION_EPOCH.load(Ordering::Acquire)==epoch&&crate::screen_lock::permitted(true,lock_epoch)&&crate::verified_work_owner(account);
    if !toegestaan(){return StatusCode::LOCKED.into_response();}
    let Ok(adres)=CString::new(v.adres) else{return StatusCode::BAD_REQUEST.into_response()};
    if let Ok(mut last)=LAST.lock(){if last.is_some_and(|t|t.elapsed()<Duration::from_secs(30)){return StatusCode::TOO_MANY_REQUESTS.into_response();}*last=Some(Instant::now());}else{return StatusCode::SERVICE_UNAVAILABLE.into_response();}
    let Ok(_slot)=tokio::time::timeout(Duration::from_secs(8),ROUTE_SLOT.lock()).await else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
    if !toegestaan(){return StatusCode::LOCKED.into_response();}
    let resultaat=tokio::task::spawn_blocking(move||{
        let mut eta=Eta{seconden:0.0,meters:0.0};let mut punten=vec![RoutePunt{lat:0.0,lon:0.0};MAX_ROUTE_PUNTEN];let mut count=0usize;
        let lat=(v.lat*1000.0).round()/1000.0;let lon=(v.lon*1000.0).round()/1000.0;
        if unsafe{focus_route_eta_polyline(lat,lon,adres.as_ptr(),v.aankomst,&mut eta,punten.as_mut_ptr(),punten.len(),&mut count)}!=1||count>punten.len(){return None;}
        let lijn=geldige_route(&punten[..count])?;if !eta.seconden.is_finite()||eta.seconden<=0.0||eta.seconden>21600.0||!eta.meters.is_finite()||eta.meters<=0.0{return None;}
        Some(json!({"seconden":eta.seconden.round(),"meters":eta.meters.round(),"bron":"Apple Maps","lijn":lijn}))
    }).await.ok().flatten();
    if !toegestaan(){return StatusCode::LOCKED.into_response();}
    match resultaat{Some(x)=>Json(x).into_response(),None=>(StatusCode::SERVICE_UNAVAILABLE,Json(json!({"error":"Geen betrouwbare route of reistijd beschikbaar."}))).into_response()}
}
/// Local Settings may explicitly reuse the already confirmed address. No
/// network/geocoding or write to the Brain occurs when opening settings.
pub fn bestaand_werkadres(account:&str)->Response{
    if !crate::verified_work_owner(account)||!crate::screen_lock::permitted(true,crate::screen_lock::epoch()){return StatusCode::FORBIDDEN.into_response();}
    Json(json!({"adres":eenduidig_werkadres(&crate::brain::werk_locaties(account))})).into_response()
}
// The durable fact may be a sentence, not a structured postal address.
// Extract ONLY an explicitly stated street + house number + city, preserving
// each piece from the stored fact. No LLM, inferred office, or raw evidence.
fn werkadres_uit_feit(feit:&str)->Option<String>{
    if feit.len()>260||feit.contains('@')||feit.contains("://")||feit.chars().any(char::is_control){return None}
    let mut fragment=feit.trim().trim_end_matches('.');
    let lower=fragment.to_ascii_lowercase();
    for prefix in [" werkt op "," werkt aan ","werkadres is ","werkadres:","werklocatie is ","werklocatie:","kantooradres is ","kantooradres:"]{
        if let Some(i)=lower.find(prefix){fragment=fragment[i+prefix.len()..].trim();if let Some(rest)=fragment.strip_prefix("de ").or_else(||fragment.strip_prefix("het ")){fragment=rest;}break;}
    }
    let lower=fragment.to_ascii_lowercase();
    let (street,city_and_zip)=if let Some(i)=lower.rfind(" in "){(&fragment[..i],&fragment[i+4..])}else{fragment.split_once(',')?};
    let street=street.trim().trim_end_matches(',').trim();
    let rest=city_and_zip.trim().trim_end_matches('.').trim();
    let (name,number)=street.rsplit_once(' ')?;
    let leading_digits=number.bytes().take_while(|c|c.is_ascii_digit()).count();
    let suffix=number.get(leading_digits..)?;
    if leading_digits==0||leading_digits>5||suffix.len()>3||!suffix.chars().all(|c|c.is_ascii_alphabetic()||c.is_ascii_digit()||c=='-'||c=='/') {return None}
    if name.chars().count()<3||!name.chars().any(char::is_alphabetic)||!name.chars().all(|c|c.is_alphabetic()||matches!(c,' '|'.'|'-'|'\''|'’')){return None}
    // Dutch optional postcode and optional explicit country suffix.
    let (city,country)=match rest.split_once(','){Some((city,land)) if ["nederland","netherlands","nl","belgië","belgie","belgium","be"].contains(&land.trim().to_ascii_lowercase().as_str())=>(city.trim(),Some(land.trim())),Some(_)=>return None,None=>(rest,None)};
    let words:Vec<&str>=city.split_whitespace().collect();
    let zip_count=if words.len()>=3&&words[0].len()==4&&words[0].bytes().all(|c|c.is_ascii_digit())&&words[1].len()==2&&words[1].bytes().all(|c|c.is_ascii_alphabetic()){2}else if words.len()>=2&&words[0].len()==6&&words[0].as_bytes()[..4].iter().all(u8::is_ascii_digit)&&words[0].as_bytes()[4..].iter().all(u8::is_ascii_alphabetic){1}else{0};
    let plaats=words[zip_count..].join(" ");
    if plaats.split_whitespace().count()>5||!goed_label(&plaats){return None}
    Some(if let Some(land)=country{format!("{street}, {city}, {land}")}else{format!("{street}, {city}")})
}
fn eenduidig_werkadres(facts:&[String])->Option<String>{
    let mut adressen:Vec<String>=facts.iter().filter_map(|s|werkadres_uit_feit(s)).collect();
    adressen.sort_by_key(|s|s.to_lowercase());adressen.dedup_by(|a,b|a.eq_ignore_ascii_case(b));
    if adressen.len()==1{adressen.pop()}else{None}
}
// One authoritative local work address for web, Mac toolbar and voice. A
// previously saved local-only Mac schema is a fallback only before the
// canonical owner file exists; an explicit null disables that stale override.
fn werkadres_voor_route(account:&str,legacy:Option<String>)->Result<String,&'static str>{
    let stand=crate::werkrit_schema::lees(account)?;
    if let Some(s)=stand.schema{return Ok(s.adres)}
    if !stand.ingesteld{if let Some(a)=legacy{return ingesteld_werkadres(&a).ok_or("Het opgeslagen werkadres onder Thuis is niet geldig.");}}
    eenduidig_werkadres(&crate::brain::werk_locaties(account)).ok_or("Ik vind geen eenduidig bevestigd werkadres. Stel het in onder Thuis of Het Brein.")
}
/// Explicit "how long to work from where I am now", not a scheduled ETA.
pub async fn reistijd_werk(account:&str)->Value{
    let _job=crate::office::begin(account,"route");
    let epoch=LOCATION_EPOCH.load(Ordering::Acquire);
    let adres=match werkadres_voor_route(account,None){Ok(a)=>a,Err(e)=>return unavailable(e)};
    let fix=match current_location().await{Ok(f)=>f,Err(e)=>return unavailable(e.reden())};
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return unavailable("De reistijdvraag is geannuleerd.");}
    let vraag=EtaVraag{lat:fix.lat,lon:fix.lon,adres,aankomst:now_seconds()};
    if !safe(&vraag,now_seconds()){return unavailable("Ik kan je werkadres niet betrouwbaar gebruiken.");}
    let antwoord=bereken(vraag,true).await;
    if LOCATION_EPOCH.load(Ordering::Acquire)!=epoch{return unavailable("De reistijdvraag is geannuleerd.");}
    match antwoord{
        Ok(x)=>json!({"beschikbaar":true,"minuten":(x.seconden/60.0).ceil() as u64,"afstand_km":(x.meters/100.0).round()/10.0,"bron":"Apple Maps, actuele verkeersverwachting","vertrek":"nu"}),
        Err(StatusCode::TOO_MANY_REQUESTS)=>unavailable("Ik heb net al een reistijd opgevraagd; probeer het over een paar seconden opnieuw."),
        Err(_)=>unavailable("Apple Maps kon geen betrouwbare actuele reistijd naar je opgeslagen werkadres berekenen."),
    }
}
// Only an expressly requested, owner-bound local map may receive this geometry.
// This does not change the ETA endpoint or serialize any work address.
fn geldige_route(punten:&[RoutePunt])->Option<Vec<[f64;2]>>{
    if !(2..=MAX_ROUTE_PUNTEN).contains(&punten.len())||punten.iter().any(|p|!p.lat.is_finite()||!p.lon.is_finite()||!(-90.0..=90.0).contains(&p.lat)||!(-180.0..=180.0).contains(&p.lon)){return None;}
    if !punten.windows(2).any(|p|p[0].lat!=p[1].lat||p[0].lon!=p[1].lon){return None;}
    Some(punten.iter().map(|p|[p.lon,p.lat]).collect())
}
pub(crate) struct WerkrouteResultaat{pub(crate) lijn:Vec<[f64;2]>,pub(crate) minuten:u64,pub(crate) bestemming:Option<String>}
// Fixed stage texts only; never MapKit raw errors, addresses or coordinates.
fn route_fout(code:i32)->&'static str{match code{
    -1=>"Apple Kaarten kon het opgeslagen werkadres niet opzoeken.",
    -2=>"Apple Kaarten vond geen exact overeenkomend werkadres. Controleer straat, huisnummer en postcode onder Thuis.",
    -3=>"Apple Kaarten vond meerdere exact overeenkomende werkadressen. Voeg de juiste postcode toe onder Thuis.",
    -4=>"Apple Kaarten vond geen autoroute vanaf je huidige locatie naar het bevestigde werkadres.",
    -5=>"Apple Kaarten gaf geen geldige routegeometrie of reistijd terug.",
    -6=>"De werkroute is geannuleerd.",
    -7=>"Apple Kaarten reageerde niet op tijd.",
    _=>"Apple Kaarten kon de routeberekening niet starten.",
}}

fn werkroute_resultaat(eta:&Eta,punten:&[RoutePunt])->Option<WerkrouteResultaat>{
    // Same exact MKDirections response as the visible route. Do not query
    // Apple Maps again or substitute NDW file length for expected travel time.
    if !eta.seconden.is_finite()||eta.seconden<=0.0||eta.seconden>21600.0||!eta.meters.is_finite()||eta.meters<=0.0{return None;}
    let minuten=(eta.seconden/60.0).ceil() as u64;
    if !(1..=360).contains(&minuten){return None;}
    Some(WerkrouteResultaat{lijn:geldige_route(punten)?,minuten,bestemming:None})
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WerkrouteKnopVraag{pub account:String,pub adres:Option<String>}
pub(crate) fn ingesteld_werkadres(adres:&str)->Option<String>{
    let adres=adres.trim();let (straat,plaats)=adres.split_once(',')?;let (naam,nummer)=straat.trim().rsplit_once(' ')?;
    if !(7..=180).contains(&adres.len())||naam.trim().is_empty()||!naam.chars().any(char::is_alphabetic)||!plaats.chars().any(char::is_alphabetic)||!nummer.as_bytes().first().is_some_and(u8::is_ascii_digit)||!nummer.chars().all(|c|c.is_alphanumeric()||c=='-'||c=='/') {return None;}
    let vraag=EtaVraag{lat:0.0,lon:0.0,adres:adres.into(),aankomst:now_seconds()};safe(&vraag,now_seconds()).then_some(vraag.adres)
}
pub(crate) async fn werkroute_kaart(account:&str)->Result<WerkrouteResultaat,&'static str>{
    werkroute_kaart_lokaal(account,None).await
}
/// Explicit local toolbar invocation may use the owner's saved Thuis address;
/// the remote/web and voice routes still accept no request-supplied address.
pub(crate) async fn werkroute_kaart_lokaal(account:&str,adres:Option<String>)->Result<WerkrouteResultaat,&'static str>{
    let lock_epoch=crate::screen_lock::epoch();
    werkroute_begrensd(account,None,adres,&||crate::screen_lock::permitted(true,lock_epoch)).await
}
// Explicit remote-owner grant, not used by local/spontaneous map actions.
// Explicit browser-selected geolocation: approximate Dutch position only,
// no destination or address accepted from the request and NO Mac GPS fallback.
pub(crate) fn remote_start(lat:f64,lon:f64)->bool{lat.is_finite()&&lon.is_finite()&&(50.6..=53.7).contains(&lat)&&(3.2..=7.3).contains(&lon)&&((lat*1000.0).round()-lat*1000.0).abs()<0.000001&&((lon*1000.0).round()-lon*1000.0).abs()<0.000001}
pub(crate) async fn werkroute_remote(account:&str,lat:f64,lon:f64,permit:&(impl Fn()->bool+Sync))->Result<WerkrouteResultaat,&'static str>{
    if !remote_start(lat,lon){return Err("Geen geldige actuele browserlocatie.")}
    werkroute_begrensd(account,Some((lat,lon)),None,permit).await
}
async fn werkroute_begrensd(account:&str,start:Option<(f64,f64)>,ingesteld:Option<String>,permit:&(impl Fn()->bool+Sync))->Result<WerkrouteResultaat,&'static str>{
    let _job=crate::office::begin(account,"route");
    let epoch=LOCATION_EPOCH.load(Ordering::Acquire);
    let toegestaan=||LOCATION_EPOCH.load(Ordering::Acquire)==epoch&&permit()&&crate::verified_work_owner(account);
    if !toegestaan(){return Err("Open het Focus-dashboard om je werkroute te tonen.");}
    let adres=werkadres_voor_route(account,ingesteld)?;
    let local_fix=if start.is_none(){Some((current_location_for_route(true).await.map_err(LocatieFout::reden)?,Instant::now()))}else{None};
    let (lat,lon)=start.or_else(||local_fix.map(|(fix,_)|(fix.lat,fix.lon))).ok_or(LocatieFout::Onbekend.reden())?;
    if !toegestaan(){return Err("De werkroute is geannuleerd.");}
    let vraag=EtaVraag{lat,lon,adres,aankomst:now_seconds()};
    if !safe(&vraag,now_seconds()){return Err("Ik kan je werkadres niet betrouwbaar gebruiken.");}
    if let Ok(mut last)=LAST_ROUTE_MAP.lock(){if last.is_some_and(|t|t.elapsed()<Duration::from_secs(8)){return Err("Ik heb net al een werkroute opgevraagd.");}*last=Some(Instant::now());}else{return Err("De routevoorziening is niet beschikbaar.");}
    let Ok(_slot)=tokio::time::timeout(Duration::from_secs(8),ROUTE_SLOT.lock()).await else{return Err("Apple Maps is nog bezig met een andere route.");};
    if !toegestaan(){return Err("De werkroute is geannuleerd.");}
    if local_fix.is_some_and(|(fix,at)|!location_fix_valid(&fix,at.elapsed())){return Err(LocatieFout::Onbekend.reden());}
    let lijn=tokio::task::spawn_blocking(move||{
        let adres=CString::new(vraag.adres).map_err(|_|route_fout(0))?;
        let mut eta=Eta{seconden:0.0,meters:0.0};
        let mut punten=vec![RoutePunt{lat:0.0,lon:0.0};MAX_ROUTE_PUNTEN];let mut count=0usize;
        let lat=(vraag.lat*1000.0).round()/1000.0;let lon=(vraag.lon*1000.0).round()/1000.0;
        let code=unsafe{focus_route_work_polyline(lat,lon,adres.as_ptr(),&mut eta,punten.as_mut_ptr(),punten.len(),&mut count)};
        if code!=1{return Err(route_fout(code))}if count>punten.len(){return Err(route_fout(-5))}
        werkroute_resultaat(&eta,&punten[..count]).ok_or(route_fout(-5))
    }).await.unwrap_or(Err(route_fout(0)));
    if !toegestaan(){return Err("De werkroute is geannuleerd.");}
    if let Err(reden)=&lijn{crate::office::log_event(account,"route","route_failed","Werkroute niet beschikbaar",reden,false);}
    lijn
}
#[cfg(test)]mod tests {
    use super::*;
    fn vraag(adres:&str)->EtaVraag{EtaVraag{lat:52.0,lon:4.0,adres:adres.into(),aankomst:11000.0}}
    #[test]fn accepteert_alleen_routegegevens(){assert!(safe(&vraag("Teststraat 1, 1234 AB Teststad"),10000.0));assert!(!safe(&vraag("Zoom https://zoom.us/meeting"),10000.0));assert!(!safe(&vraag("Teststraat"),10000.0));assert!(!safe(&vraag("Teststraat 1, Teststad"),20000.0));}
    #[test]fn exacte_geocoder_componenten_geen_substring_of_verkeerde_postcode(){
        extern "C"{fn focus_route_address_matches(a:*const c_char,s:*const c_char,n:*const c_char,p:*const c_char,z:*const c_char,l:*const c_char)->i32;}
        let m=|a:&str,s:&str,n:&str,p:&str,z:&str,l:&str|{let v=[a,s,n,p,z,l].map(|x|CString::new(x).unwrap());unsafe{focus_route_address_matches(v[0].as_ptr(),v[1].as_ptr(),v[2].as_ptr(),v[3].as_ptr(),v[4].as_ptr(),v[5].as_ptr())==1}};
        assert!(m("Voorbeeldlaan 100, 1234 AB Voorbeeldstad","Voorbeeldlaan","100","Voorbeeldstad","1234AB","NL"));
        assert!(m("Voorbeeldlaan 100, 1234 AB, Voorbeeldstad, Nederland","Voorbeeldlaan","100","Gemeente","1234 AB","NL"));
        assert!(!m("Voorbeeldlaan 100, 1234 AB Voorbeeldstad","Voorbeeldlaan","10","Voorbeeldstad","1234AB","NL"));
        assert!(!m("Voorbeeldlaan 100, 1234 AB Voorbeeldstad","beeldlaan","100","Voorbeeldstad","1234AB","NL"));
        assert!(!m("Voorbeeldlaan 100, 1234 AB Voorbeeldstad","Voorbeeldlaan","100","Voorbeeldstad","1234AC","NL"));
        assert!(!m("Voorbeeldlaan 12/2, Voorbeeldstad","Voorbeeldlaan","122","Voorbeeldstad","1234AB","NL"));
        assert!(!m("Voorbeeldlaan 100, Voorbeeldstad, Nederland","Voorbeeldlaan","100","Voorbeeldstad","1234AB","BE"));
        assert!(m("Voorbeeldlaan 100, Voorbeeldstad","Voorbeeldlaan","100","Voorbeeldstad","","NL"));
        assert!(m("Voorbeeldlaan 1000 in Voorbeeldstad","Voorbeeldlaan","1000","Voorbeeldstad","1234AB","NL"));
        assert!(m("Voorbeeldlaan 1000, in Voorbeeldstad","Voorbeeldlaan","1000","Voorbeeldstad","1234AB","NL"));
        assert!(m("Voorbeeldlaan 1000 A in Voorbeeldstad","Voorbeeldlaan","1000A","Voorbeeldstad","1234AB","NL"));
        assert!(m("Voorbeeldlaan 1000 in 1234 AB Voorbeeldstad","Voorbeeldlaan","1000","Voorbeeldstad","1234AB","NL"));
        assert!(!m("Voorbeeldlaan 1000 in Voorbeeldstad","Voorbeeldlaan","1000","Andereplaats","1234AB","NL"));
        assert!(!m("Voorbeeldlaan 1000 in Voorbeeldstad","Voorbeeldlaan","100","Voorbeeldstad","1234AB","NL"));
        assert!(!m("Voorbeeldlaan 100, Voorbeeldstadje","Voorbeeldlaan","100","Voorbeeldstad","","NL"));
        for c in -7..=0{assert!(!route_fout(c).is_empty());}
    }
    #[test]fn route_location_strict_freshness_and_transient_retry(){
        extern "C"{fn focus_route_location_sample_valid(lat:f64,lon:f64,accuracy:f64,age:f64)->i32;}
        let native=|accuracy,age|unsafe{focus_route_location_sample_valid(52.0,4.0,accuracy,age)}==1;
        assert!(native(100.0,0.0));assert!(native(1700.0,120.0));assert!(!native(1701.0,0.0));assert!(!native(100.0,120.1));assert!(!native(f64::NAN,0.0));
        let fix=Locatie{lat:52.0,lon:4.0,nauwkeurigheid:200.0,age_seconds:100.0};assert!(reusable_fix(Ok(fix),Duration::from_secs(19),true).is_some());assert!(reusable_fix(Ok(fix),Duration::from_secs(21),true).is_none());
        assert!(reusable_fix(Err(LocatieFout::Onbekend),Duration::from_secs(5),true).is_none());assert!(reusable_fix(Err(LocatieFout::Onbekend),Duration::from_secs(5),false).is_some());assert!(reusable_fix(Err(LocatieFout::Toestemming),Duration::from_secs(5),true).is_none());assert!(reusable_fix(Err(LocatieFout::Toestemming),Duration::from_secs(5),false).is_some());
    }
    #[test]fn lokale_knop_adres_geldig_zonder_gok(){
        assert_eq!(ingesteld_werkadres("Voorbeeldlaan 100, 1234 AB Voorbeeldstad").as_deref(),Some("Voorbeeldlaan 100, 1234 AB Voorbeeldstad"));
        for a in ["Kantoor","https://voorbeeld.nl","Voorbeeldlaan, Voorbeeldstad","Voorbeeldlaan 1, @Voorbeeldstad"]{assert!(ingesteld_werkadres(a).is_none());}
    }
    #[test]fn exact_bewaard_werkadres_en_geen_gok(){
        assert_eq!(werkadres_uit_feit("Iemand werkt op de Voorbeeldlaan 1000 in Voorbeeldstad.").as_deref(),Some("Voorbeeldlaan 1000, Voorbeeldstad"));
        assert_eq!(werkadres_uit_feit("Werkadres: Voorbeeldlaan 1a, 1234 AB Voorbeeldstad, Nederland.").as_deref(),Some("Voorbeeldlaan 1a, 1234 AB Voorbeeldstad, Nederland"));
        assert_eq!(werkadres_uit_feit("Voorbeeldlaan 1, 1234AB Voorbeeldstad").as_deref(),Some("Voorbeeldlaan 1, 1234AB Voorbeeldstad"));
        assert!(werkadres_uit_feit("Iemand werkt in Voorbeeldstad.").is_none());
        assert!(werkadres_uit_feit("Mijn werkadres is https://voorbeeld.nl").is_none());
        assert!(eenduidig_werkadres(&["Voorbeeldlaan 1, Voorbeeldstad".into(),"Andereweg 2, Voorbeeldstad".into()]).is_none());
        assert!(eenduidig_werkadres(&[]).is_none());
    }
    #[test]fn werkroute_eta_komt_uit_dezelfde_berekening(){
        let a=RoutePunt{lat:52.0,lon:4.0};let b=RoutePunt{lat:52.2,lon:4.5};
        let result=werkroute_resultaat(&Eta{seconden:2401.0,meters:25000.0},&[a,b]).unwrap();
        assert_eq!(result.minuten,41);assert_eq!(result.lijn,vec![[4.0,52.0],[4.5,52.2]]);
        assert_eq!(werkroute_resultaat(&Eta{seconden:60.0,meters:250.0},&[a,b]).unwrap().minuten,1);
        for seconden in [0.0,-1.0,21601.0,f64::NAN,f64::INFINITY]{assert!(werkroute_resultaat(&Eta{seconden,meters:25000.0},&[a,b]).is_none());}
        assert!(werkroute_resultaat(&Eta{seconden:2400.0,meters:0.0},&[a,b]).is_none());
        assert!(werkroute_resultaat(&Eta{seconden:2400.0,meters:25000.0},&[a,a]).is_none());
    }
    #[test]fn werkroute_geometrie_strikt_en_lon_lat(){
        let a=RoutePunt{lat:52.0,lon:4.0};let b=RoutePunt{lat:52.2,lon:4.5};
        assert_eq!(geldige_route(&[a,b]),Some(vec![[4.0,52.0],[4.5,52.2]]));
        assert!(geldige_route(&[a]).is_none());assert!(geldige_route(&[a,a]).is_none());
        assert!(geldige_route(&[a,RoutePunt{lat:91.0,lon:4.0}]).is_none());
        assert!(geldige_route(&[a,RoutePunt{lat:52.0,lon:f64::NAN}]).is_none());
    }
    #[test]fn openbare_stad_keuze_nooit_gok_bij_meerdere_grote_steden(){
        let hit=|id,naam:&str,land:&str,pop:Option<u64>|json!({"id":id,"name":naam,"country":land,"feature_code":"PPL","latitude":51.22,"longitude":4.40,"population":pop});
        let a=hit(1,"Voorbeeldstad","Land A",Some(500_000));let b=hit(2,"Voorbeeldstad","Land B",None);
        assert!(matches!(kies_openbare_route_stad(&[a.clone()], "Voorbeeldstad"),RouteStadKeuze::Uniek(_)));
        assert!(matches!(kies_openbare_route_stad(&[a.clone(),b], "Voorbeeldstad"),RouteStadKeuze::Overwegend(s) if s.land=="Land A"));
        assert!(matches!(kies_openbare_route_stad(&[a.clone(),hit(3,"Voorbeeldstad","Land C",Some(200_000))],"Voorbeeldstad"),RouteStadKeuze::Ambigu));
        assert!(matches!(kies_openbare_route_stad(&[hit(4,"Andere stad","Land C",Some(1))],"Voorbeeldstad"),RouteStadKeuze::Geen));
        assert!(!publieke_route_stad("Voorbeeldlaan 10"));assert!(!publieke_route_stad("Stad, Land A"));
        let stad=RouteStad{naam:"Voorbeeldstad".into(),land:"Land A".into(),lat:51.22,lon:4.40,populatie:500_000};
        assert!(route_centrum_komt_overeen(&stad,&MapPlace{lat:51.221,lon:4.4,radius:100.}));
        assert!(!route_centrum_komt_overeen(&stad,&MapPlace{lat:-30.,lon:26.,radius:100.}));
    }
    #[test]fn plaatslabels_geen_adres_of_coordinaten(){
        assert!(goed_label("Den Haag"));assert!(goed_label("’s-Hertogenbosch"));assert!(!goed_label("Teststraat 100"));assert!(!goed_label("52.0, 4.0"));
    }
}

#[derive(Deserialize)]pub struct KaartPlaatsVraag{pub plaats:String,pub niveau:String}
#[repr(C)]struct MapPlace{lat:f64,lon:f64,radius:f64}
extern "C"{fn focus_map_public_place(query:*const c_char,level:*const c_char,out:*mut MapPlace,label:*mut c_char,size:usize)->i32;}
static MAP_SLOT:tokio::sync::Mutex<()>=tokio::sync::Mutex::const_new(());
fn public_place_status(code:i32)->StatusCode{match code{2=>StatusCode::NOT_FOUND,3=>StatusCode::GATEWAY_TIMEOUT,5=>StatusCode::UNPROCESSABLE_ENTITY,_=>StatusCode::SERVICE_UNAVAILABLE}}
extern "C"{fn focus_route_place_polyline(lat:f64,lon:f64,target_lat:f64,target_lon:f64,out:*mut Eta,points:*mut RoutePunt,capacity:usize,count:*mut usize)->i32;}
pub(crate) const ROUTE_AMBIGU:&str="Welke plaats bedoel je? In welk land of welke regio ligt de bestemming?";
fn publieke_route_stad(s:&str)->bool{
    let s=s.trim();!s.is_empty()&&s.chars().count()<=80&&s.chars().all(|c|c.is_alphabetic()||matches!(c,' '|'-'|'\''|'’'))&&s.chars().any(char::is_alphabetic)&&!s.to_lowercase().contains(" in ")
}
#[derive(Clone,Debug)]
struct RouteStad{naam:String,land:String,lat:f64,lon:f64,populatie:u64}
#[derive(Debug)]enum RouteStadKeuze{Uniek(RouteStad),Overwegend(RouteStad),Ambigu,Geen}
fn kies_openbare_route_stad(rows:&[Value],query:&str)->RouteStadKeuze{
    let mut ids=std::collections::HashSet::new();
    let mut steden:Vec<RouteStad>=rows.iter().filter_map(|v|{
        let naam=v["name"].as_str()?.trim();let land=v["country"].as_str()?.trim();
        if !naam.eq_ignore_ascii_case(query.trim())||!publieke_route_stad(naam)||!publieke_route_stad(land)||!v["feature_code"].as_str()?.starts_with("PPL"){return None}
        let (lat,lon)=(v["latitude"].as_f64()?,v["longitude"].as_f64()?);
        if !lat.is_finite()||!lon.is_finite()||lat.abs()>90.||lon.abs()>180.||(lat==0.&&lon==0.)||!ids.insert(v["id"].as_u64()?){return None}
        Some(RouteStad{naam:naam.into(),land:land.into(),lat,lon,populatie:v["population"].as_u64().unwrap_or(0)})
    }).collect();
    if steden.is_empty(){return RouteStadKeuze::Geen}
    if steden.len()==1{return RouteStadKeuze::Uniek(steden.remove(0))}
    steden.sort_by_key(|s|std::cmp::Reverse(s.populatie));
    // A documented major city may be predominant over tiny or unrecorded
    // namesakes. The qualified country is shown in the resulting route title.
    // Comparable sizeable places are never chosen by population alone.
    if steden[0].populatie>=100_000&&steden[1].populatie<=steden[0].populatie/20{return RouteStadKeuze::Overwegend(steden.remove(0))}
    RouteStadKeuze::Ambigu
}
async fn openbare_route_stad(query:&str)->Option<RouteStadKeuze>{
    if !publieke_route_stad(query){return None}
    let client=reqwest::Client::builder().timeout(Duration::from_secs(5)).build().ok()?;
    let data=client.get("https://geocoding-api.open-meteo.com/v1/search").query(&[("name",query),("count","100"),("language","nl")]).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()?;
    let rows=data["results"].as_array()?;
    if rows.len()>=100{return Some(RouteStadKeuze::Ambigu)}
    Some(kies_openbare_route_stad(rows,query))
}
fn route_plaats_code(code:i32)->&'static str{match code{1=>"confirmed",2=>"not_found",3=>"timeout",5=>"ambiguous",_=>"unavailable"}}
async fn apple_route_plaats(plaats:&str,niveau:&'static std::ffi::CStr)->Result<(i32,MapPlace),&'static str>{
    let query=CString::new(plaats).map_err(|_|"Noem een openbare plaatsnaam.")?;
    let _slot=tokio::time::timeout(Duration::from_secs(2),MAP_SLOT.lock()).await.map_err(|_|"Apple Maps is nog bezig met een plaatsbepaling.")?;
    tokio::task::spawn_blocking(move||{
        let mut out=MapPlace{lat:0.,lon:0.,radius:0.};let mut label=[0 as c_char;256];
        let code=unsafe{focus_map_public_place(query.as_ptr(),niveau.as_ptr(),&mut out,label.as_mut_ptr(),label.len())};
        (code,out)
    }).await.map_err(|_|"De plaatsbepaling is onderbroken.")
}
fn route_centrum_komt_overeen(stad:&RouteStad,target:&MapPlace)->bool{
    if !target.lat.is_finite()||!target.lon.is_finite()||target.lat.abs()>90.||target.lon.abs()>180.{return false}
    let dlat=(stad.lat-target.lat).to_radians();let dlon=(stad.lon-target.lon).to_radians();
    let a=(dlat/2.).sin().powi(2)+stad.lat.to_radians().cos()*target.lat.to_radians().cos()*(dlon/2.).sin().powi(2);
    6371.*2.*a.clamp(0.,1.).sqrt().asin()<=25.
}
fn route_plaats_fout(code:i32)->&'static str{match code{2=>"Apple Maps kon de bestemming niet vinden. In welk land of welke regio ligt de plaats?",3=>"Apple Maps reageerde niet op tijd bij het zoeken van de bestemming. Probeer het opnieuw.",5=>ROUTE_AMBIGU,_=>"Apple Maps kon de plaatsbepaling tijdelijk niet uitvoeren. Probeer het opnieuw."}}
async fn geocode_route_plaats(account:&str,plaats:&str,epoch:u64)->Result<(MapPlace,String),&'static str>{
    let allowed=||crate::verified_work_owner(account)&&crate::screen_lock::permitted(true,epoch);
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    let mut gekozen=plaats.to_owned();
    let (mut code,mut target)=apple_route_plaats(plaats,c"routeplaats").await?;
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    crate::office::log_event(account,"route","route_place_check","Plaatsbepaling",route_plaats_code(code),false);
    if code!=1{
        let mut bekende_stad=false;
        if publieke_route_stad(plaats){
            match openbare_route_stad(plaats).await{
                Some(RouteStadKeuze::Uniek(stad)|RouteStadKeuze::Overwegend(stad))=>{
                    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
                    bekende_stad=true;let qualified=format!("{}, {}",stad.naam,stad.land);
                    let (status,p)=apple_route_plaats(&qualified,c"routeplaats").await?;
                    crate::office::log_event(account,"route","route_place_check","Geverifieerde landkwalificatie",route_plaats_code(status),false);
                    if status==1&&route_centrum_komt_overeen(&stad,&p){code=1;target=p;gekozen=qualified}
                    else {return Err(if status==1{ROUTE_AMBIGU}else{route_plaats_fout(status)})}
                }
                Some(RouteStadKeuze::Ambigu)=>return Err(ROUTE_AMBIGU),
                Some(RouteStadKeuze::Geen)|None=>{}
            }
        }
        // Public named POI fallback; never silently choose when a city
        // directory already demonstrated multiple genuine candidates.
        if !bekende_stad&&matches!(code,2|3|4)&&!plaats.bytes().any(|b|b.is_ascii_digit()){
            if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
            let primary=code;let (fallback,p)=apple_route_plaats(plaats,c"locatie").await?;
            crate::office::log_event(account,"route","route_place_check","Openbaar herkenningspunt",route_plaats_code(fallback),false);
            code=if fallback==2&&matches!(primary,3|4){primary}else{fallback};target=p;
        }
    }
    if code!=1{return Err(route_plaats_fout(code))}
    if !target.lat.is_finite()||!target.lon.is_finite()||target.lat.abs()>90.||target.lon.abs()>180.{return Err("Apple Maps gaf geen geldige bestemming terug.")}
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    Ok((target,gekozen))
}
pub(crate) const ROUTE_ORIGIN_AMBIGU:&str="Welke vertrekplaats bedoel je? In welk land of welke regio ligt die?";
pub(crate) async fn route_naar_plaats(account:&str,plaats:&str,epoch:u64)->Result<WerkrouteResultaat,&'static str>{
    route_tussen_plaatsen(account,None,plaats,epoch).await
}
pub(crate) async fn route_tussen_plaatsen(account:&str,vertrek:Option<&str>,plaats:&str,epoch:u64)->Result<WerkrouteResultaat,&'static str>{
    let allowed=||crate::verified_work_owner(account)&&crate::screen_lock::permitted(true,epoch);
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    let _job=crate::office::begin(account,"route");
    // Resolve the explicitly spoken origin first. The pair path neither
    // calls location permissions nor reads any private GPS fix.
    let origin=if let Some(v)=vertrek{
        Some(geocode_route_plaats(account,v,epoch).await.map_err(|e|if e==ROUTE_AMBIGU||e.starts_with("Apple Maps kon de bestemming niet vinden."){ROUTE_ORIGIN_AMBIGU}else{e})?)
    }else{None};
    let (target,gekozen)=geocode_route_plaats(account,plaats,epoch).await?;
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    let gps=if origin.is_none(){Some(current_location_for_route(true).await.map_err(LocatieFout::reden)?)}else{None};
    let (start_lat,start_lon)=if let Some((origin,_))=&origin{(origin.lat,origin.lon)}else{let fix=gps.as_ref().ok_or(LocatieFout::Onbekend.reden())?;(fix.lat,fix.lon)};
    let gekozen=if let Some((_,origin_name))=origin{format!("{origin_name} naar {gekozen}")}else{gekozen};

    let at=Instant::now();
    let _slot=tokio::time::timeout(Duration::from_secs(8),ROUTE_SLOT.lock()).await.map_err(|_|"Apple Maps is nog bezig met een andere route.")?;
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    if gps.as_ref().is_some_and(|start|!location_fix_valid(start,at.elapsed())){return Err(LocatieFout::Onbekend.reden())}
    let result=tokio::task::spawn_blocking(move||{
        let mut eta=Eta{seconden:0.,meters:0.};let mut points=vec![RoutePunt{lat:0.,lon:0.};MAX_ROUTE_PUNTEN];let mut count=0;
        let code=unsafe{focus_route_place_polyline(start_lat,start_lon,target.lat,target.lon,&mut eta,points.as_mut_ptr(),points.len(),&mut count)};
        if code!=1||count>points.len(){return Err("Apple Maps kon geen betrouwbare autoroute naar deze plaats berekenen.")}
        werkroute_resultaat(&eta,&points[..count]).map(|mut route|{route.bestemming=Some(gekozen);route}).ok_or("Apple Maps gaf geen bruikbare route.")
    }).await.map_err(|_|"De routeberekening is onderbroken.")?;
    if !allowed(){return Err("De routeaanvraag is geannuleerd.")}
    result
}
pub async fn map_public_place(v:KaartPlaatsVraag)->Response{
    if !matches!(v.niveau.as_str(),"land"|"stad"|"locatie")||v.plaats.trim().is_empty()||v.plaats.chars().count()>180||v.plaats.contains('@')||v.plaats.contains("://")||v.plaats.chars().any(|c|c.is_control()){return StatusCode::BAD_REQUEST.into_response()}
    let epoch=crate::screen_lock::epoch();
    if crate::screen_lock::locked(){return StatusCode::LOCKED.into_response()}
    let Ok(_slot)=tokio::time::timeout(Duration::from_secs(1),MAP_SLOT.lock()).await else{return StatusCode::CONFLICT.into_response()};
    if crate::screen_lock::locked()||crate::screen_lock::epoch()!=epoch{return StatusCode::LOCKED.into_response()}
    let p=tokio::task::spawn_blocking(move||{
        let (q,n)=(CString::new(v.plaats).map_err(|_|StatusCode::BAD_REQUEST)?,CString::new(v.niveau.clone()).map_err(|_|StatusCode::BAD_REQUEST)?);
        let mut out=MapPlace{lat:0.,lon:0.,radius:0.};let mut label=[0 as c_char;256];
        let code=unsafe{focus_map_public_place(q.as_ptr(),n.as_ptr(),&mut out,label.as_mut_ptr(),label.len())};
        if code!=1{return Err(public_place_status(code))}
        if !out.lat.is_finite()||!out.lon.is_finite()||!(-90.0..=90.0).contains(&out.lat)||!(-180.0..=180.0).contains(&out.lon){return Err(StatusCode::SERVICE_UNAVAILABLE)}
        let label=unsafe{CStr::from_ptr(label.as_ptr())}.to_str().map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.to_owned();
        let basis=match v.niveau.as_str(){"land"=>1800000.0,"stad"=>45000.0,_=>3500.0};let hoogte=if v.niveau=="land"&&out.radius.is_finite(){(out.radius*3.0).max(basis).min(23000000.0)}else{basis};
        Ok(json!({"lat":out.lat,"lon":out.lon,"label":label,"hoogte":hoogte,"bron":"Apple Maps"}))
    }).await;
    if crate::screen_lock::locked()||crate::screen_lock::epoch()!=epoch{return StatusCode::LOCKED.into_response()}
    match p{Ok(Ok(v))=>Json(v).into_response(),Ok(Err(status))=>status.into_response(),Err(_)=>StatusCode::SERVICE_UNAVAILABLE.into_response()}
}
