mod screen_lock;
mod office;
mod agent_log;
mod assignment_register;
mod assignment_conversation;
mod assignment_action;
mod sam;
mod hermes;
mod phonic;
mod fish_realtime;
mod greeting_cache;
mod hue_voice;
mod agenda_voice;
mod notes_voice;
mod memo_design;
mod memo_writer;
mod memo_quality;
mod memo_receipt;
mod memo_retry;
mod memo_operation;
mod memo_pdf;
mod hvc;
mod public_info;
mod scout_evidence;
mod tavily;
mod specialist_monitor;
mod newsy_dossier;
mod newsy_topic_preferences;
mod newsy_media;
mod weer;
mod kaart_data;
mod ov_metadata;
mod windy_webcams;
mod route_monitor;
mod werkrit_schema;
mod scherm_meekijken;
mod gesprekscontext;
mod phonic_webrtc;
mod brain;
mod werkafspraken;
mod remote_sam;
mod work_web_bridge;
mod work_web_voice;
mod work_web_stt;
mod work_web_session;
mod work_web_phonic;
use axum::{
    body::{to_bytes, Body},
    extract::{FromRequest, Query, Request, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{Html, IntoResponse, Redirect, Response},
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, Url};
use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{net::TcpListener, process::Command, sync::{Arc, Mutex as StdMutex, OnceLock, atomic::{AtomicBool, AtomicU64, Ordering}}, time::{Duration, Instant}};
use tauri::{LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::{Mutex, OnceCell};

const KEYCHAIN: &str = "me.danwet.gskin";
// De instelling voor stille Keychain-interactie geldt voor het hele proces.
static KEYCHAIN_SLOT: StdMutex<()> = StdMutex::new(());

fn stil_sleutelhanger<T>(werk: impl FnOnce() -> T) -> Option<T> {
    let _slot = KEYCHAIN_SLOT.lock().ok()?;
    let _stil = security_framework::os::macos::keychain::SecKeychain::disable_user_interaction().ok()?;
    Some(werk())
}
const BACKEND: &str = match option_env!("GSKIN_BACKEND_URL") {
    Some(value) => value,
    None => "https://dw-gskin.vercel.app",
};
const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://www.openstreetmap.org https://platform.twitter.com https://webcams.windy.com/webcams/public/ blob:; worker-src 'self' blob:; connect-src 'self' https: ipc://localhost; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

static SPELER_INGEBED: AtomicBool = AtomicBool::new(false);
static SPELER_VOLLEDIG: AtomicBool = AtomicBool::new(false);
static SPELER_VERVANGEN: AtomicBool = AtomicBool::new(false);
static SPELER_POSITIE_VOLGORDE: AtomicU64 = AtomicU64::new(0);
static SPELER_ZICHTBAAR: AtomicBool = AtomicBool::new(true);
static SPELER_GEDIMD: AtomicBool = AtomicBool::new(false);
// Account identity is taken only from the actual authenticated server response,
// never from a caller's requested local profile namespace.
static VERIFIED_WORK_OWNER:StdMutex<Option<(String,String)>>=StdMutex::new(None);
static WORK_OWNER_GENERATION:AtomicU64=AtomicU64::new(0);
static OWNER_RETRY:StdMutex<Option<Instant>>=StdMutex::new(None);
fn cookie_fingerprint(cookie:&str)->String{format!("{:x}",Sha256::digest(cookie.as_bytes()))}
// Only an authenticated native queue may publish this ephemeral boolean. No
// message text, counts, or delivery side effects leave the Mac.
static WEB_PENDING: std::sync::Mutex<Option<(String,bool)>>=std::sync::Mutex::new(None);
#[derive(serde::Deserialize)]#[serde(deny_unknown_fields)]struct WebPending{account:String,pending:bool}
pub(crate) fn web_pending(owner:&str)->bool{verified_work_owner(owner)&&WEB_PENDING.lock().ok().is_some_and(|p|p.as_ref().is_some_and(|(a,v)|a==&owner.trim().to_ascii_lowercase()&&*v))}
fn clear_web_pending(){if let Ok(mut p)=WEB_PENDING.lock(){*p=None;}}
fn set_web_pending(cookie:&str,account:&str,pending:bool)->bool{
    let Ok(owner)=VERIFIED_WORK_OWNER.lock() else{return false};
    let Some((fingerprint,a))=owner.as_ref() else{return false};
    if cookie.is_empty()||fingerprint!=&cookie_fingerprint(cookie)||a!=&account.trim().to_ascii_lowercase(){return false}
    let Ok(mut p)=WEB_PENDING.lock() else{return false};*p=Some((a.clone(),pending));true
}
fn bind_work_owner(cookie:&str,email:Option<&str>){
    let mut changed=false;let mut next=None;let mut previous_owner=None;
    if let Ok(mut owner)=VERIFIED_WORK_OWNER.lock(){let previous=owner.as_ref().map(|(_,a)|a.clone());if let Some(email)=email.filter(|s|!s.trim().is_empty()&&!cookie.is_empty()){*owner=Some((cookie_fingerprint(cookie),email.trim().to_ascii_lowercase()));}else if owner.as_ref().is_some_and(|(h,_)|h==&cookie_fingerprint(cookie)){*owner=None;}next=owner.as_ref().map(|(_,a)|a.clone());changed=previous!=next;if changed{previous_owner=previous;WORK_OWNER_GENERATION.fetch_add(1,Ordering::AcqRel);}}
    if changed{specialist_monitor::clear_news_schedule();if let Some(old)=previous_owner.as_deref(){memo_retry::clear(old);}notes_voice::invalidate();clear_web_pending();work_web_bridge::revoke_active();hermes::clear_web_context();#[cfg(not(test))]if let Some(account)=next{office::ensure_scout_profile(&account);office::ensure_designer_profile(&account);office::ensure_writer_profile(&account);office::ensure_quality_profile(&account);tauri::async_runtime::spawn(work_web_bridge::activate_from_keychain(account));}}
}
fn work_owner_matches(cookie:&str,email:&str)->bool{!cookie.is_empty()&&VERIFIED_WORK_OWNER.lock().ok().is_some_and(|o|o.as_ref().is_some_and(|(h,a)|h==&cookie_fingerprint(cookie)&&a==&email.trim().to_ascii_lowercase()))}
fn work_owner_generation(cookie:&str,owner:&str)->Option<u64>{let o=VERIFIED_WORK_OWNER.lock().ok()?;let (fingerprint,account)=o.as_ref()?;if cookie.is_empty()||fingerprint!=&cookie_fingerprint(cookie)||account!=&owner.trim().to_ascii_lowercase(){return None}Some(WORK_OWNER_GENERATION.load(Ordering::Acquire))}
fn memo_guard(expected_owner:u64,actual_owner:Option<u64>,expected_cancel:u64,actual_cancel:u64,epoch_ok:bool,grant_ok:bool,lifecycle:bool)->Result<(),&'static str>{if actual_owner!=Some(expected_owner){return Err("notes_guard_owner")}if !epoch_ok{return Err("notes_guard_lock")}if actual_cancel!=expected_cancel{return Err("notes_guard_cancelled")}if !grant_ok{return Err("notes_guard_grant")}if !lifecycle{return Err("notes_guard_session")}Ok(())}
// Assignment revision authority is the verified receipt and the fresh
// provider document, not a title or a spoken label. The old title may be
// unrelated to the requested corrected wording; only exact revision/ID
// match permits the body to be replaced.
fn assignment_memo_target_matches(known:Option<&(String,String)>,registered:Option<&(String,String)>,doc:&Value)->bool{
 let Some((id,revision))=known else{return false};
 registered==known&&!id.is_empty()&&!revision.is_empty()&&doc["id"]==*id&&doc["revisionId"]==*revision&&doc["url"]==format!("https://docs.google.com/document/d/{id}/edit")&&doc["title"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=120)&&doc["blocks"].as_array().is_some_and(|rows|!rows.is_empty())
}
// A successful HTTP read may still fail the exact previous artifact proof.
// Keep revision conflict distinct from a network outage or malformed body.
fn redesign_read_issue(known:&(String,String),registered:Option<&(String,String)>,doc:&Value)->Option<&'static str>{
 if registered!=Some(known)||known.0.is_empty()||known.1.is_empty(){return Some("redesign_prior_receipt_mismatch")}
 if doc["id"]!=known.0||doc["url"]!=format!("https://docs.google.com/document/d/{}/edit",known.0){return Some("redesign_document_identity_mismatch")}
 if !doc["revisionId"].as_str().is_some_and(|s|!s.is_empty()){return Some("redesign_provider_response_invalid")}
 if doc["revisionId"]!=known.1{return Some("redesign_document_revision_mismatch")}
 if !doc["title"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=120){return Some("redesign_document_metadata_invalid")}
 let Some(all)=doc["blocks"].as_array().filter(|v|v.len()>4&&v[0]["kind"]=="title"&&v[1]["kind"]=="subtitle"&&v[2]["kind"]=="date"&&v[3]["kind"]=="divider")else{return Some("redesign_document_structure_invalid")};
 if all[0]["text"]!=doc["title"]||all[1]["text"].as_str().is_none()||!memo_quality::valid_date_block(&all[2]){return Some("redesign_document_metadata_invalid")}None
}
// The rebase receipt is derived exclusively from an exact, newly fetched
// provider document. Hash every ordered content block and its source/media
// metadata, not a title or a screenshot. Revision remains a separate guard.
fn current_memo_digest(doc:&Value)->Option<String>{
 let id=doc["id"].as_str()?;let revision=doc["revisionId"].as_str()?;let known=(id.to_owned(),revision.to_owned());
 if redesign_read_issue(&known,Some(&known),doc).is_some(){return None}
 let blocks=doc["blocks"].as_array()?;if blocks.len()>114||blocks.iter().any(|b|!b.is_object()||!matches!(b["kind"].as_str(),Some("title"|"subtitle"|"date"|"divider"|"heading"|"subheading"|"paragraph"|"source"|"image"))||b["text"].as_str().is_none()){return None}
 let body=doc["body"].as_str()?;if body.len()>180_000||blocks.iter().map(|b|if b["kind"]=="image"{"\u{fffc}"}else{b["text"].as_str().unwrap_or("")}).collect::<Vec<_>>().join("\n")!=body{return None}
 let canonical=json!({"id":id,"title":doc["title"],"body":body,"blocks":blocks,"contentWidthPt":doc["contentWidthPt"],"designSpecApplied":doc["designSpecApplied"],"designApplied":doc["designApplied"]});let bytes=serde_json::to_vec(&canonical).ok()?;if bytes.len()>350_000{return None}Some(format!("{:x}",Sha256::digest(bytes)))
}
fn current_memo_matches(base:&(String,String,String),doc:&Value)->bool{
 doc["id"]==base.0&&doc["revisionId"]==base.1&&current_memo_digest(doc).as_ref()==Some(&base.2)
}
#[cfg(test)]
#[test]
fn current_design_base_exact_content_and_revision(){
 let doc=json!({"id":"fixture-doc","revisionId":"current","url":"https://docs.google.com/document/d/fixture-doc/edit","title":"Fictieve titel","body":"Fictieve titel\nFictieve context\nOnderzocht op 31 december 2026\n\nFictieve tekst\nBron", "blocks":[{"kind":"title","text":"Fictieve titel"},{"kind":"subtitle","text":"Fictieve context"},{"kind":"date","text":"Onderzocht op 31 december 2026"},{"kind":"divider","text":""},{"kind":"paragraph","text":"Fictieve tekst"},{"kind":"source","text":"Bron","url":"https://example.invalid/fixture"}],"contentWidthPt":468});
 let digest=current_memo_digest(&doc).unwrap();let base=("fixture-doc".into(),"current".into(),digest);assert!(current_memo_matches(&base,&doc));let mut changed=doc.clone();changed["revisionId"]=json!("other");assert!(!current_memo_matches(&base,&changed));changed=doc.clone();changed["blocks"][5]["url"]=json!("https://example.invalid/other");assert!(!current_memo_matches(&base,&changed));changed=doc.clone();changed["body"]=json!("changed");assert!(current_memo_digest(&changed).is_none());changed=doc.clone();changed["id"]=json!("other-doc");assert!(!current_memo_matches(&base,&changed));changed=doc.clone();changed["contentWidthPt"]=json!(400);assert!(!current_memo_matches(&base,&changed));
}
fn redesign_read_http(status:u16)->(&'static str,bool){match status{429=>("redesign_provider_rate_limited",true),408|425|500..=599=>("redesign_provider_unavailable",true),_=>("redesign_provider_rejected",false)}}
fn redesign_read_failure(owner:&str,trace:Option<&mut assignment_action::Trace>,code:&'static str,retryable:bool)->Response{
 crate::office::log_event(owner,"sam",code,"Bestaande memo niet veilig bevestigd","Afzonderlijke prewrite-controle stopte vóór een Google Docs-mutatie.",false);
 let handled=trace.is_some_and(|tr|tr.redesign_early_failure(code,retryable));let queued=retryable&&handled;
 let reason=if queued{"Het openen van de bestaande memo is tijdelijk niet gelukt. Het team hervat dezelfde opdracht; er is niets gewijzigd."}else{match code{"redesign_document_revision_mismatch"=>"De huidige Google Docs-revisie wijkt af van de laatst bevestigde versie. Ik wijzig deze memo niet zonder nieuwe controle van de huidige inhoud.","redesign_document_structure_invalid"|"redesign_document_metadata_invalid"=>"De bestaande memo heeft een onverwachte structuur of metadata. Er is niets gewijzigd.","redesign_prior_receipt_mismatch"|"redesign_document_identity_mismatch"=>"De gekoppelde memo kon niet exact worden bevestigd. Er is niets gewijzigd.",_=>"De bestaande memo kon niet veilig worden geopend. Er is niets gewijzigd."}};
 Json(json!({"beschikbaar":false,"status":if queued{"team_continues"}else{"niet_opgeslagen"},"code":code,"reden":reason})).into_response()
}
#[cfg(test)]
#[test]
fn redesign_prewrite_read_guard_classifies() {
 let known=("fixture-doc".to_owned(),"revision-one".to_owned());let doc=json!({"id":"fixture-doc","revisionId":"revision-one","url":"https://docs.google.com/document/d/fixture-doc/edit","title":"Fictieve titel","blocks":[{"kind":"title","text":"Fictieve titel"},{"kind":"subtitle","text":"Fictieve context"},{"kind":"date","text":"Onderzocht op 31 december 2026"},{"kind":"divider","text":""},{"kind":"paragraph","text":"Fictieve tekst"}]});
 assert_eq!(redesign_read_issue(&known,Some(&known),&doc),None);let mut changed=doc.clone();changed["revisionId"]=json!("revision-two");assert_eq!(redesign_read_issue(&known,Some(&known),&changed),Some("redesign_document_revision_mismatch"));changed=doc.clone();changed["blocks"][3]["kind"]=json!("paragraph");assert_eq!(redesign_read_issue(&known,Some(&known),&changed),Some("redesign_document_structure_invalid"));changed=doc.clone();changed["blocks"][2]["text"]=json!("onbekend");assert_eq!(redesign_read_issue(&known,Some(&known),&changed),Some("redesign_document_metadata_invalid"));assert_eq!(redesign_read_issue(&known,None,&doc),Some("redesign_prior_receipt_mismatch"));assert_eq!(redesign_read_http(429),("redesign_provider_rate_limited",true));assert_eq!(redesign_read_http(503),("redesign_provider_unavailable",true));assert_eq!(redesign_read_http(409),("redesign_provider_rejected",false));
}
fn memo_guard_failure(owner:&str,code:&'static str)->Response{crate::office::log_event(owner,"sam",code,"Memo-opdracht veilig onderbroken","De vaste veiligheidscontrole blokkeerde de opdracht vóór een providermutatie.",true);let reason=match code{"notes_guard_owner"=>"Je account of aanmelding is veranderd. Er is niets opgeslagen.","notes_guard_lock"=>"Het scherm werd vergrendeld. Er is niets opgeslagen.","notes_guard_cancelled"=>"De opdracht is geannuleerd. Er is niets opgeslagen.","notes_guard_grant"=>"De gekoppelde Google Drive-map is gewijzigd. Er is niets opgeslagen.",_=>"De bevestigde sessie of opdracht is verlopen. Er is niets opgeslagen."};Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","code":code,"reden":reason})).into_response()}
pub(crate) fn verified_work_owner(email:&str)->bool{VERIFIED_WORK_OWNER.lock().ok().is_some_and(|o|o.as_ref().is_some_and(|(_,a)|a==&email.trim().to_ascii_lowercase()))}
// Native Phonic uses a SHA-256 identity for Keychain/defaults, not an email.
// Resolve only the *currently verified* owner, never trust an arbitrary hash.
pub(crate) fn verified_work_owner_for_hash(hash:&str)->Option<String>{
    use sha2::{Digest,Sha256};
    let owner=VERIFIED_WORK_OWNER.lock().ok()?;
    let (_,email)=owner.as_ref()?;
    (format!("{:x}",Sha256::digest(email.as_bytes()))==hash).then(||email.clone())
}
fn clear_work_owner(){let previous=if let Ok(mut o)=VERIFIED_WORK_OWNER.lock(){let old=o.take().map(|(_,a)|a);WORK_OWNER_GENERATION.fetch_add(1,Ordering::AcqRel);old}else{None};if let Some(old)=previous.as_deref(){memo_retry::clear(old);}notes_voice::invalidate();clear_web_pending();werkafspraken::clear_server_proof();hermes::clear_web_context();work_web_bridge::revoke_active();}
static HOOFD_APP: OnceLock<tauri::AppHandle> = OnceLock::new();

// Alleen het native YouTube-spelervenster: pre-roll of werkelijke Sam-playback.
pub(crate) fn meld_sam_video_demping(spreekt: bool, id: Option<&str>) -> bool {
    if let Some(venster) = HOOFD_APP.get().and_then(|app| app.get_webview_window("youtube-popout")) {
        let id = json!(id);
        return venster.eval(format!("window.__gskinSamDemping && window.__gskinSamDemping({spreekt},{id})")).is_ok();
    }
    false
}


// Wordt vanuit AppKit aangeroepen zodra de schermconfiguratie wijzigt
// (externe monitor aansluiten/ontkoppelen). Het ingebedde spelervenster is
// een kindvenster van het hoofdvenster; na zo'n wissel kan AppKit het op het
// verdwenen scherm achterlaten. Koppel het opnieuw en laat de kaart de
// positie opnieuw doorgeven.
#[no_mangle]
pub extern "C" fn gskin_scherm_gewijzigd() {
    if !SPELER_INGEBED.load(Ordering::SeqCst) || SPELER_VOLLEDIG.load(Ordering::SeqCst) { return; }
    let Some(app) = HOOFD_APP.get() else { return; };
    let Some(speler) = app.get_webview_window("youtube-popout") else { return; };
    let Some(main) = app.get_webview_window("main") else { return; };
    if let (Ok(kind), Ok(hoofd)) = (speler.ns_window(), main.ns_window()) {
        unsafe { gskin_speler_koppel(kind, hoofd, true); }
        if SPELER_ZICHTBAAR.load(Ordering::SeqCst) {
            unsafe { gskin_speler_toon(kind); }
        }
    }
    // "resize" laat de React-lus in de kaart direct een nieuwe, kloppende
    // positie doorgeven (de schaalfactor kan na de wissel anders zijn).
    let _ = main.eval("window.dispatchEvent(new Event('resize'))");
}

extern "C" {
    fn gskin_briefing_spraak(opdracht: i32, id: *const std::ffi::c_char, tekst: *const std::ffi::c_char) -> i32;
    fn gskin_vensterknoppen(venster: *mut std::ffi::c_void);
    fn gskin_vergrendel_verhouding(venster: *mut std::ffi::c_void, breedte: f64, hoogte: f64);
    fn gskin_lees_weggewerkt() -> bool;
    fn gskin_bewaar_weggewerkt(toon: bool);
    fn gskin_bewaar_youtube_popout_frame(venster: *mut std::ffi::c_void);
    fn gskin_herstel_youtube_popout_frame(venster: *mut std::ffi::c_void);
    fn gskin_herstel_youtube_popout_frame_indien(venster: *mut std::ffi::c_void) -> bool;
    fn gskin_speler_koppel(speler: *mut std::ffi::c_void, hoofd: *mut std::ffi::c_void, ingebed: bool);
    fn gskin_speler_toon(speler: *mut std::ffi::c_void);
    fn gskin_speler_verberg(speler: *mut std::ffi::c_void);
    fn gskin_speler_niveau(speler: *mut std::ffi::c_void, boven: bool);
    fn gskin_speler_klik(speler: *mut std::ffi::c_void);
    fn gskin_installeer_schermwissel();
    fn gskin_installeer_beeld_in_beeld(webview: *mut std::ffi::c_void);
    fn gskin_open_beeld_in_beeld(webview: *mut std::ffi::c_void, video: *const std::ffi::c_char,
        context: *mut std::ffi::c_void, klaar: extern "C" fn(*mut std::ffi::c_void, bool));
}

struct Poging { verifier: String, state: String, begonnen: Instant }
struct Desktop {
    app: tauri::AppHandle,
    origin: String,
    popout_origin: String,
    voortgang: Arc<StdMutex<Option<(String, u64)>>>,
    backend: Url,
    client: Client,
    venster: String,
    sessie: OnceCell<Mutex<String>>,
    poging: Mutex<Option<Poging>>,
    melding: Mutex<Option<String>>,
    sonos_slot: Mutex<()>,
    notes_connect: Mutex<Option<(String,String,Instant)>>,
    notes_cache: Mutex<Option<(String,String)>>,
    notes_probe: Mutex<Option<(String,Instant,bool)>>,
    sonos_koppeling: Mutex<Option<(String,Instant)>>,
    thuis_cache: Mutex<Option<(Instant, ThuisStatus)>>,
    thuis_hue: StdMutex<Option<ThuisHue>>,
    sonos_pakket_cache: Mutex<Option<String>>,
    sonos_speakers: StdMutex<Vec<String>>,
    sonos_selectie_poging: Mutex<Option<Instant>>,
    sonos_selectie_bezig: AtomicBool,
}

fn nonce() -> std::io::Result<String> {
    let mut buffer = [0; 32];
    getrandom::fill(&mut buffer).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(URL_SAFE_NO_PAD.encode(buffer))
}

fn fout(code: StatusCode, tekst: &str) -> Response {
    (code, Json(json!({ "error": tekst }))).into_response()
}

fn browser(url: &Url) -> std::io::Result<()> {
    Command::new("/usr/bin/open").arg(url.as_str()).spawn().map(|_| ())
}

fn youtube_embed(url: &Url) -> bool {
    url.scheme() == "https"
        && matches!(url.host_str(), Some("www.youtube.com" | "www.youtube-nocookie.com"))
        && url.port().is_none()
        && url.path().strip_prefix("/embed/").is_some_and(youtube_id)
}

fn youtube_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn youtube_kanaal_id(id: &str) -> bool {
    id.len() == 24 && id.starts_with("UC") && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn x_video_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 160 &&
        id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
}

fn x_video_bron(waarde: &str) -> Option<Url> {
    let url = Url::parse(waarde).ok()?;
    if url.scheme() != "https" || url.host_str() != Some("video.twimg.com") || url.port().is_some() ||
        !url.username().is_empty() || url.password().is_some() ||
        !url.path().to_ascii_lowercase().ends_with(".mp4") { return None; }
    Some(url)
}

fn x_video_poster(waarde: &str) -> Option<Url> {
    let url = Url::parse(waarde).ok()?;
    if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() || url.password().is_some() ||
        !matches!(url.host_str(), Some("pbs.twimg.com" | "video.twimg.com")) { return None; }
    Some(url)
}

// Het kaartje in de agenda-popup is een OpenStreetMap-embed. Die moet in zijn
// iframe blijven laden en niet als externe link in de systeembrowser openen.
fn x_embed(url: &Url) -> bool {
    url.scheme() == "https"
        && matches!(url.host_str(), Some("platform.twitter.com" | "platform.x.com"))
        && url.path().starts_with("/embed/Tweet.html")
}

fn x_pagina_bron(waarde: &str) -> Option<Url> {
    let url = Url::parse(waarde).ok()?;
    if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() || url.password().is_some() { return None; }
    if !matches!(url.host_str(), Some("x.com" | "www.x.com" | "twitter.com" | "www.twitter.com" | "mobile.twitter.com")) { return None; }
    let pad = url.path();
    if !pad.contains("/status/") { return None; }
    let mut schoon = Url::parse("https://x.com").ok()?;
    schoon.set_path(pad);
    schoon.set_query(url.query());
    Some(schoon)
}

fn kaart_embed(url: &Url) -> bool {
    (url.scheme() == "https"
        && url.host_str() == Some("www.openstreetmap.org")
        && url.port().is_none()
        && url.path().strip_prefix("/export/embed.html").is_some())
        || windy_webcams::player_navigation_for_current_owner(url)
}

extern "C" fn beeld_in_beeld_klaar(context: *mut std::ffi::c_void, gelukt: bool) {
    // De AppKit-bridge roept deze callback precies één keer aan.
    let zender = unsafe { Box::from_raw(context.cast::<tokio::sync::oneshot::Sender<bool>>()) };
    let _ = zender.send(gelukt);
}

fn cookie_naam(naam: &str) -> bool {
    let naam = naam.strip_prefix("__Secure-").unwrap_or(naam);
    naam == "authjs.session-token" || naam.strip_prefix("authjs.session-token.")
        .is_some_and(|deel| !deel.is_empty() && deel.bytes().all(|b| b.is_ascii_digit()))
}

fn cookie_deel(deel: &str) -> Option<(&str, &str)> {
    let (naam, waarde) = deel.trim().split_once('=')?;
    (cookie_naam(naam) && waarde.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)))
        .then_some((naam, waarde))
}

// Server-only encrypted work broker access. Never expose the sealed grant to
// the workstation browser, generic native routes or logs. Same Keychain key
// as the selected local Drive folder grant; do not prompt on remote requests.
async fn memo_grant_for_work_owner(owner:&str)->Option<Option<String>>{
    let epoch=screen_lock::epoch();if screen_lock::locked()||!verified_work_owner(owner){return None}
    let origin=Url::parse(BACKEND).ok()?.origin().ascii_serialization();
    let key=format!("focus-notities:{}:{}",origin,format!("{:x}",Sha256::digest(owner.as_bytes())));
    let v=tokio::task::spawn_blocking(move||stil_sleutelhanger(||get_generic_password(KEYCHAIN,&key).ok()).flatten().and_then(|d|String::from_utf8(d).ok())).await.ok()?.filter(|p|p.starts_with("v1.")&&p.len()<=30000);
    if screen_lock::locked()||screen_lock::epoch()!=epoch||!verified_work_owner(owner){return None}Some(v)
}
impl Desktop {
    fn account(&self) -> String { self.backend.origin().ascii_serialization() }

    async fn sessie(&self) -> &Mutex<String> {
        self.sessie.get_or_init(|| async {
            let account = self.account();
            // Een nieuwe lokale bundel kan wachten op Sleutelhanger-toestemming.
            // Laat in die tijd het AppKit-venster en de bediening beschikbaar.
            let sessie = tokio::task::spawn_blocking(move || {
                let _slot = KEYCHAIN_SLOT.lock().ok();
                get_generic_password(KEYCHAIN, &account).ok().and_then(|b| String::from_utf8(b).ok())
                    .filter(|s| s.split(';').all(|c| cookie_deel(c).is_some())).unwrap_or_default()
            }).await.unwrap_or_default();
            Mutex::new(sessie)
        }).await
    }

    fn bewaar(&self, waarde: &str) -> bool {
        let _slot = KEYCHAIN_SLOT.lock().ok();
        if waarde.is_empty() {
            let _ = delete_generic_password(KEYCHAIN, &self.account());
            return true;
        }
        set_generic_password(KEYCHAIN, &self.account(), waarde.as_bytes()).is_ok()
    }

    fn url(&self, pad: &str) -> Url { self.backend.join(pad).expect("vast pad") }

    fn beschermd(&self, koppen: &HeaderMap) -> bool {
        let host = koppen.get(header::HOST).and_then(|v| v.to_str().ok());
        let origin = koppen.get(header::ORIGIN).and_then(|v| v.to_str().ok());
        let host_ok = host == self.origin.strip_prefix("http://") || host == self.popout_origin.strip_prefix("http://");
        let origin_ok = origin.is_none_or(|o| o == self.origin || o == self.popout_origin);
        host_ok && origin_ok &&
            koppen.get(header::COOKIE).and_then(|v| v.to_str().ok()).is_some_and(|kop| {
                kop.split(';').any(|cookie| cookie.trim().strip_prefix("gskin_venster=") == Some(self.venster.as_str()))
            })
    }

    async fn auth(&self, cookie: &str) -> Result<(bool, HeaderMap), reqwest::Error> {
        let r = self.client.get(self.url("/api/auth/session")).header(header::COOKIE, cookie)
            .timeout(Duration::from_secs(5)).send().await?.error_for_status()?;
        let headers = r.headers().clone();
        let body = r.json::<Value>().await?;
        bind_work_owner(cookie,body["user"]["email"].as_str());
        Ok((body["user"]["email"].is_string(), headers))
    }

    async fn vernieuw(&self, verstuurd: &str, headers: &HeaderMap) {
        let wijzigingen: Vec<_> = headers.get_all(header::SET_COOKIE).iter().filter_map(|kop| {
            cookie_deel(kop.to_str().ok()?.split(';').next()?)
        }).collect();
        if wijzigingen.is_empty() { return; }
        let mut sessie = self.sessie().await.lock().await;
        if *sessie != verstuurd { return; }
        let mut delen: Vec<_> = sessie.split(';').filter_map(cookie_deel).collect();
        for (naam, waarde) in wijzigingen {
            delen.retain(|deel| deel.0 != naam);
            if !waarde.is_empty() { delen.push((naam, waarde)); }
        }
        let volgende = delen.iter().map(|(n,v)| format!("{n}={v}")).collect::<Vec<_>>().join("; ");
        if volgende != *sessie && self.bewaar(&volgende) { if let Ok(mut o)=VERIFIED_WORK_OWNER.lock(){if let Some((hash,_))=o.as_mut(){if *hash==cookie_fingerprint(&sessie){*hash=cookie_fingerprint(&volgende);}}} *sessie = volgende; }
    }

    async fn work_owner(&self,email:&str)->bool{
        let cookie=self.sessie().await.lock().await.clone();if cookie.is_empty(){return false}if work_owner_matches(&cookie,email){return true}
        let retry=OWNER_RETRY.lock().ok().is_some_and(|mut t|{if t.is_some_and(|x|x.elapsed()<Duration::from_secs(60)){false}else{*t=Some(Instant::now());true}});if !retry{return false}
        if let Ok((true,headers))=self.auth(&cookie).await{self.vernieuw(&cookie,&headers).await;let latest=self.sessie().await.lock().await.clone();work_owner_matches(&latest,email)}else{false}
    }
    async fn status(&self) -> Response {
        let cookie = self.sessie().await.lock().await.clone();
        let (status, sessie) = match self.auth(&cookie).await {
            Ok((true, koppen)) => {
                self.vernieuw(&cookie, &koppen).await;
                let latest=self.sessie().await.lock().await.clone();if let Some(owner)=self.notes_owner(&latest){self.ensure_notes_ready(&owner,&latest).await;}
                ("aangemeld", true)
            }
            Ok((false, _)) => {
                let mut lokaal = self.sessie().await.lock().await;
                if !cookie.is_empty() && *lokaal == cookie {
                    self.bewaar("");
                    lokaal.clear();
                }
                ("uitgelogd", false)
            }
            Err(_) => ("offline", !cookie.is_empty()),
        };
        let mut poging = self.poging.lock().await;
        if poging.as_ref().is_some_and(|p| p.begonnen.elapsed() > Duration::from_secs(300)) {
            *poging = None;
            *self.melding.lock().await = Some("De aanmelding is verlopen. Probeer opnieuw.".into());
        }
        let melding = self.melding.lock().await.clone();
        ([(header::CACHE_CONTROL, "no-store")], Json(json!({
            "status":status,"sessie":sessie,"bezig":poging.is_some(),"melding":melding,
        }))).into_response()
    }

    async fn meld_aan(&self) -> Response {
        let antwoord = self.client.get(self.url("/api/desktop/session")).timeout(Duration::from_secs(8)).send().await;
        let klaar = match antwoord {
            Ok(r) if r.status().is_success() => r.json::<Value>().await.ok().is_some_and(|r| r["versie"] == 1),
            _ => false,
        };
        if !klaar { return fout(StatusCode::SERVICE_UNAVAILABLE, "Desktopaanmelding is nog niet beschikbaar op deze Gskin-server."); }
        let (Ok(state), Ok(verifier)) = (nonce(), nonce()) else { return StatusCode::INTERNAL_SERVER_ERROR.into_response() };
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let port = self.origin.rsplit(':').next().unwrap_or_default();
        let mut doel = self.url("/desktop/aanmelden");
        doel.query_pairs_mut().append_pair("port", port).append_pair("state", &state).append_pair("challenge", &challenge);
        let mut poging = self.poging.lock().await;
        *poging = Some(Poging { state, verifier, begonnen: Instant::now() });
        *self.melding.lock().await = None;
        if browser(&doel).is_err() {
            *poging = None;
            return fout(StatusCode::SERVICE_UNAVAILABLE, "De systeembrowser kon niet worden geopend.");
        }
        StatusCode::NO_CONTENT.into_response()
    }

    async fn terug(&self, data: Terug) -> Response {
        let verifier = {
            let mut slot = self.poging.lock().await;
            match slot.as_ref() {
                Some(p) if p.state == data.state && p.begonnen.elapsed() < Duration::from_secs(300) =>
                    slot.take().map(|p| p.verifier),
                _ => None,
            }
        };
        let Some(verifier) = verifier else { return fout(StatusCode::BAD_REQUEST, "De aanmelding is verlopen."); };
        let resultaat = async {
            let antwoord = self.client.post(self.url("/api/desktop/session")).json(&json!({
                "code":data.code,"verifier":verifier,
            })).send().await.ok()?.error_for_status().ok()?.json::<Koppeling>().await.ok()?;
            if antwoord.cookies.is_empty() { return None; }
            let delen = antwoord.cookies.iter().map(|c| format!("{}={}",c.name,c.value)).collect::<Vec<_>>();
            if !delen.iter().all(|deel| cookie_deel(deel).is_some()) { return None; }
            let cookie = delen.join("; ");
            if !self.auth(&cookie).await.ok()?.0 { return None; }
            let mut sessie = self.sessie().await.lock().await;
            if !self.bewaar(&cookie) { return None; }
            *sessie = cookie;
            Some(())
        }.await;
        let melding = if resultaat.is_some() {
            if let Some(window) = self.app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            "Je bent aangemeld. Je kunt terug naar Gskin."
        } else {
            let tekst = "De backend kon de Mac-sessie niet bevestigen. Probeer opnieuw.";
            *self.melding.lock().await = Some(tekst.into());
            tekst
        };
        ([(header::REFERRER_POLICY,"no-referrer"),(header::CACHE_CONTROL,"no-store")], Html(format!(
            "<!doctype html><meta charset=utf-8><title>Gskin</title><p>{melding}</p>"
        ))).into_response()
    }

    async fn ollama(&self, request: Request, pad: &str) -> Response {
        let Ok(body) = to_bytes(request.into_body(), 256 * 1024).await else { return StatusCode::PAYLOAD_TOO_LARGE.into_response() };
        let Ok(body) = serde_json::from_slice::<Value>(&body) else { return StatusCode::BAD_REQUEST.into_response() };
        if body["model"] != "qwen2.5:3b" || (pad == "chat" && body["stream"] != false) {
            return fout(StatusCode::BAD_REQUEST, "Dit Ollama-verzoek is niet beschikbaar.");
        }
        let url = format!("http://127.0.0.1:11434/api/{pad}");
        let tijd = if pad == "show" { 3 } else { 90 };
        let request=if pad=="chat"{ hermes::local_ollama_chat(&self.client,&body) }else{ self.client.post(url).json(&body) };
        if let Ok(r) = request.timeout(Duration::from_secs(tijd)).send().await {
            let code = r.status();
            if let Ok(bytes) = r.bytes().await {
                return (code,[(header::CONTENT_TYPE,"application/json")],bytes).into_response();
            }
        }
        fout(StatusCode::SERVICE_UNAVAILABLE, "Ollama is lokaal onbereikbaar.")
    }

    async fn beeld_in_beeld(&self, request: Request) -> Response {
        let Ok(Query(video)) = Query::<Video>::try_from_uri(request.uri()) else { return StatusCode::BAD_REQUEST.into_response() };
        if !youtube_id(&video.id) { return StatusCode::BAD_REQUEST.into_response(); }
        let Some(venster) = self.app.get_webview_window("main") else { return StatusCode::NOT_FOUND.into_response() };
        let video = std::ffi::CString::new(video.id).expect("gevalideerd video-id");
        let (zender, antwoord) = tokio::sync::oneshot::channel();
        if venster.with_webview(move |webview| {
            let context = Box::into_raw(Box::new(zender)).cast();
            unsafe { gskin_open_beeld_in_beeld(webview.inner(), video.as_ptr(), context, beeld_in_beeld_klaar); }
        }).is_err() { return StatusCode::SERVICE_UNAVAILABLE.into_response(); }
        match tokio::time::timeout(Duration::from_secs(3), antwoord).await {
            Ok(Ok(true)) => StatusCode::NO_CONTENT.into_response(),
            _ => fout(StatusCode::CONFLICT, "Beeld-in-beeld is beschikbaar zodra een geschikte video speelt."),
        }
    }

    fn speler_doel_rect(&self, x: f64, y: f64, breedte: f64, hoogte: f64) -> Option<(i32, i32, u32, u32)> {
        if ![x, y, breedte, hoogte].iter().all(|v| v.is_finite()) || breedte < 1.0 || hoogte < 1.0 {
            return None;
        }
        let main = self.app.get_webview_window("main")?;
        let origin = main.inner_position().ok()?;
        let scale = main.scale_factor().ok()?;
        if !scale.is_finite() || scale <= 0.0 { return None; }
        let px = origin.x as f64 + x * scale;
        let py = origin.y as f64 + y * scale;
        let pw = (breedte * scale).round().max(1.0);
        let ph = (hoogte * scale).round().max(1.0);
        if !px.is_finite() || !py.is_finite() || px.abs() > 100_000.0 || py.abs() > 100_000.0 { return None; }
        Some((px.round() as i32, py.round() as i32, pw as u32, ph as u32))
    }

    fn configureer_speler(&self, venster: &tauri::WebviewWindow, ingebed: bool, rect: Option<(f64, f64, f64, f64)>) {
        let Some(main) = self.app.get_webview_window("main") else { return; };
        SPELER_INGEBED.store(ingebed, Ordering::SeqCst);
        if ingebed { SPELER_ZICHTBAAR.store(true, Ordering::SeqCst); }
        let doel = rect.and_then(|(x, y, w, h)| self.speler_doel_rect(x, y, w, h));
        let standaard = if ingebed { None } else { self.popout_standaard_positie(&main) };
        let ouder = main.clone();
        let speler = venster.clone();
        let _ = venster.run_on_main_thread(move || {
            if SPELER_VOLLEDIG.load(Ordering::SeqCst) {
                let _ = speler.set_simple_fullscreen(false);
                SPELER_VOLLEDIG.store(false, Ordering::SeqCst);
                let _ = speler.eval("window.__gskinVolledig && window.__gskinVolledig(false)");
            }
            if ingebed {
                if speler.is_fullscreen().unwrap_or(false) { let _ = speler.set_fullscreen(false); }
                let _ = speler.set_resizable(false);
                let _ = speler.set_always_on_top(false);
                if let (Ok(kind), Ok(main_pointer)) = (speler.ns_window(), ouder.ns_window()) {
                    unsafe { gskin_speler_koppel(kind, main_pointer, true); }
                }
                if let Some((px, py, pw, ph)) = doel {
                    let _ = speler.set_size(PhysicalSize::new(pw, ph));
                    let _ = speler.set_position(PhysicalPosition::new(px, py));
                }
                let _ = speler.eval("window.__gskinSpelerModus && window.__gskinSpelerModus('kaart')");
                let dim = SPELER_GEDIMD.load(Ordering::SeqCst);
                let _ = speler.eval(format!("window.__gskinSpelerGedimd && window.__gskinSpelerGedimd({dim})"));
                if let Ok(pointer) = speler.ns_window() { unsafe { gskin_speler_toon(pointer); } }
            } else {
                if let (Ok(kind), Ok(main_pointer)) = (speler.ns_window(), ouder.ns_window()) {
                    unsafe { gskin_speler_koppel(kind, main_pointer, false); }
                }
                let _ = speler.set_resizable(true);
                let _ = speler.set_always_on_top(true);
                let hersteld = speler.ns_window().ok().is_some_and(|pointer| unsafe { gskin_herstel_youtube_popout_frame_indien(pointer) });
                if !hersteld {
                    if let Some((x, y, w, h)) = standaard {
                        let _ = speler.set_size(LogicalSize::new(w, h));
                        let _ = speler.set_position(LogicalPosition::new(x, y));
                    }
                }
                if let Ok(pointer) = speler.ns_window() {
                    unsafe { gskin_vergrendel_verhouding(pointer, 16.0, 9.0); }
                }
                let _ = speler.eval("window.__gskinSpelerModus && window.__gskinSpelerModus('popout')");
                let _ = speler.eval("window.__gskinSpelerGedimd && window.__gskinSpelerGedimd(false)");
                let _ = speler.show();
                let _ = speler.set_focus();
            }
        });
    }

    fn popout_standaard_positie(&self, main: &tauri::WebviewWindow) -> Option<(f64, f64, f64, f64)> {
        let pos = main.outer_position().ok()?;
        let size = main.outer_size().ok()?;
        let scale = main.scale_factor().ok()?;
        if !scale.is_finite() || scale <= 0.0 { return None; }
        let mx = pos.x as f64 / scale;
        let my = pos.y as f64 / scale;
        let mw = size.width as f64 / scale;
        let mh = size.height as f64 / scale;
        let w = (mw * 0.42).clamp(360.0, 520.0).min(mw.max(240.0));
        let h = (w * 9.0 / 16.0).max(160.0);
        Some((mx + (mw - w) / 2.0, my + (mh - h) / 2.0, w, h))
    }

    fn speler_url(&self, id: &str, start: &str, titel: &str, kanaal: &str, kanaal_id: &str, ingebed: bool) -> Url {
        let mut speler = Url::parse("http://gskin.local/api/youtube/player").expect("vast pad");
        speler.query_pairs_mut().append_pair("id", id).append_pair("start", start)
            .append_pair("titel", titel).append_pair("kanaal", kanaal).append_pair("desktop", "1")
            .append_pair("origin", &self.popout_origin);
        if youtube_kanaal_id(kanaal_id) { speler.query_pairs_mut().append_pair("kanaalId", kanaal_id); }
        if ingebed {
            speler.query_pairs_mut().append_pair("modus", "kaart");
            if SPELER_GEDIMD.load(Ordering::SeqCst) { speler.query_pairs_mut().append_pair("gedimd", "1"); }
        }
        let next = format!("{}?{}", speler.path(), speler.query().unwrap_or(""));
        let mut url = Url::parse(&format!("{}/start/{}", self.popout_origin, self.venster)).expect("lokale start");
        url.query_pairs_mut().append_pair("next", &next);
        url
    }

    async fn speler_starten(&self, video: SpelerStart) -> Response {
        if !youtube_id(&video.id) { return StatusCode::BAD_REQUEST.into_response(); }
        let start = video.start.unwrap_or_else(|| "0".into());
        if start.is_empty() || start.len() > 8 || !start.bytes().all(|b| b.is_ascii_digit()) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let titel: String = video.titel.unwrap_or_default().chars().take(200).collect();
        let kanaal: String = video.kanaal.unwrap_or_default().chars().take(100).collect();
        let kanaal_id: String = video.kanaal_id.unwrap_or_default().chars().take(24).collect();
        let kanaal_id = if youtube_kanaal_id(&kanaal_id) { kanaal_id } else { String::new() };
        if let Ok(mut slot) = self.voortgang.lock() { *slot = None; }
        let url = self.speler_url(&video.id, &start, &titel, &kanaal, &kanaal_id, video.ingebed);
        let rect = match (video.x, video.y, video.breedte, video.hoogte) {
            (Some(x), Some(y), Some(w), Some(h)) => Some((x, y, w, h)),
            _ => None,
        };
        let eigen = self.popout_origin.clone();
        if let Some(bestaand) = self.app.get_webview_window("youtube-popout") {
            // Hergebruik het spelervenster: navigeren is sneller en voorkomt dat
            // een oud venster blijft hangen terwijl de volgende video start.
            if bestaand.navigate(url.clone()).is_ok() {
                SPELER_VERVANGEN.store(false, Ordering::SeqCst);
                self.configureer_speler(&bestaand, video.ingebed, rect);
                return StatusCode::NO_CONTENT.into_response();
            }
            SPELER_VERVANGEN.store(true, Ordering::SeqCst);
            let _ = bestaand.close();
            let mut weg = false;
            for _ in 0..150 {
                if self.app.get_webview_window("youtube-popout").is_none() { weg = true; break; }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            if !weg {
                SPELER_VERVANGEN.store(false, Ordering::SeqCst);
                return fout(StatusCode::CONFLICT, "Het videovenster kon niet worden vernieuwd.");
            }
        }
        match WebviewWindowBuilder::new(&self.app, "youtube-popout", WebviewUrl::External(url))
            .initialization_script(include_str!("../../scripts/youtube-duck.js"))
            .title("YouTube")
            .inner_size(480.0, 270.0)
            .min_inner_size(160.0, 90.0)
            .decorations(false)
            .transparent(true)
            .shadow(true)
            .always_on_top(!video.ingebed)
            .resizable(true)
            .visible(false)
            .on_navigation(move |url| url.origin().ascii_serialization() == eigen || youtube_embed(url))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()
        {
            Ok(venster) => {
                self.configureer_speler(&venster, video.ingebed, rect);
                StatusCode::NO_CONTENT.into_response()
            }
            Err(_) => fout(StatusCode::INTERNAL_SERVER_ERROR, "Het videovenster kon niet worden geopend."),
        }
    }

    fn speler_modus(&self, modus: &str, rect: Option<(f64, f64, f64, f64)>) -> Response {
        let Some(venster) = self.app.get_webview_window("youtube-popout") else {
            return StatusCode::CONFLICT.into_response();
        };
        match modus {
            "popout" => { self.configureer_speler(&venster, false, None); StatusCode::NO_CONTENT.into_response() }
            "kaart" => { self.configureer_speler(&venster, true, rect); StatusCode::NO_CONTENT.into_response() }
            _ => StatusCode::BAD_REQUEST.into_response(),
        }
    }

    fn speler_positie(&self, pos: SpelerPositie) -> Response {
        if let Some(volgorde) = pos.volgorde {
            if volgorde < SPELER_POSITIE_VOLGORDE.load(Ordering::SeqCst) {
                return StatusCode::NO_CONTENT.into_response();
            }
            SPELER_POSITIE_VOLGORDE.store(volgorde, Ordering::SeqCst);
        }
        if !SPELER_INGEBED.load(Ordering::SeqCst) || SPELER_VOLLEDIG.load(Ordering::SeqCst) { return StatusCode::NO_CONTENT.into_response(); }
        let Some(venster) = self.app.get_webview_window("youtube-popout") else {
            return StatusCode::NO_CONTENT.into_response();
        };
        let zichtbaar = pos.zichtbaar != Some(false);
        SPELER_ZICHTBAAR.store(zichtbaar, Ordering::SeqCst);
        if !zichtbaar {
            let speler = venster.clone();
            let _ = venster.run_on_main_thread(move || {
                if SPELER_VOLLEDIG.load(Ordering::SeqCst) { return; }
                if let Ok(pointer) = speler.ns_window() { unsafe { gskin_speler_verberg(pointer); } }
            });
            return StatusCode::NO_CONTENT.into_response();
        }
        if ![pos.x, pos.y, pos.breedte, pos.hoogte].iter().all(|v| v.is_finite()) || pos.breedte < 1.0 || pos.hoogte < 1.0 {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let offset_x = pos.offset_x.unwrap_or(0.0);
        let offset_y = pos.offset_y.unwrap_or(0.0);
        let volle_breedte = pos.volle_breedte.unwrap_or(pos.breedte);
        let volle_hoogte = pos.volle_hoogte.unwrap_or(pos.hoogte);
        if ![offset_x, offset_y, volle_breedte, volle_hoogte].iter().all(|v| v.is_finite() && *v >= 0.0 && *v <= 100_000.0) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let doel = self.speler_doel_rect(pos.x, pos.y, pos.breedte, pos.hoogte);
        let speler = venster.clone();
        let _ = venster.run_on_main_thread(move || {
            if SPELER_VOLLEDIG.load(Ordering::SeqCst) { return; }
            if let Some((px, py, pw, ph)) = doel {
                let _ = speler.set_size(PhysicalSize::new(pw, ph));
                let _ = speler.set_position(PhysicalPosition::new(px, py));
            }
            let _ = speler.eval(format!(
                "window.__gskinSpelerKnipp && window.__gskinSpelerKnipp({offset_x:?}, {offset_y:?}, {volle_breedte:?}, {volle_hoogte:?})"
            ));
            if let Ok(pointer) = speler.ns_window() { unsafe { gskin_speler_toon(pointer); } }
        });
        StatusCode::NO_CONTENT.into_response()
    }

    async fn speler_volledig(&self, venster: tauri::WebviewWindow) -> Response {
        let Some(main) = self.app.get_webview_window("main") else { return StatusCode::CONFLICT.into_response(); };
        let speler = venster.clone();
        let (zender, antwoord) = tokio::sync::oneshot::channel();
        if venster.run_on_main_thread(move || {
            let resultaat = (|| -> tauri::Result<()> {
                let ingebed = SPELER_INGEBED.load(Ordering::SeqCst);
                let volledig = SPELER_VOLLEDIG.load(Ordering::SeqCst);
                let pointer = speler.ns_window()?;
                let hoofd = main.ns_window()?;
                if volledig {
                    speler.set_simple_fullscreen(false)?;
                    if ingebed {
                        speler.set_resizable(false)?;
                        speler.set_always_on_top(false)?;
                        unsafe { gskin_speler_koppel(pointer, hoofd, true); }
                        let dim = SPELER_GEDIMD.load(Ordering::SeqCst);
                        let _ = speler.eval(format!("window.__gskinSpelerModus && window.__gskinSpelerModus('kaart');window.__gskinSpelerGedimd && window.__gskinSpelerGedimd({dim})"));
                    } else {
                        speler.set_always_on_top(true)?;
                        unsafe { gskin_vergrendel_verhouding(pointer, 16.0, 9.0); }
                    }
                    let _ = speler.eval("window.__gskinVolledig && window.__gskinVolledig(false)");
                    SPELER_VOLLEDIG.store(false, Ordering::SeqCst);
                    if ingebed { let _ = main.set_focus(); let _ = main.eval("window.dispatchEvent(new Event('resize'))"); }
                } else {
                    if !ingebed { unsafe { gskin_bewaar_youtube_popout_frame(pointer); } }
                    SPELER_VOLLEDIG.store(true, Ordering::SeqCst);
                    unsafe { gskin_speler_koppel(pointer, hoofd, false); gskin_vergrendel_verhouding(pointer, 0.0, 0.0); }
                    let openen = (|| -> tauri::Result<()> {
                        speler.set_resizable(true)?;
                        speler.set_always_on_top(false)?;
                        speler.set_simple_fullscreen(true)?;
                        speler.show()?;
                        speler.set_focus()?;
                        Ok(())
                    })();
                    if let Err(fout) = openen {
                        let _ = speler.set_simple_fullscreen(false);
                        SPELER_VOLLEDIG.store(false, Ordering::SeqCst);
                        if ingebed {
                            unsafe { gskin_speler_koppel(pointer, hoofd, true); }
                            let _ = speler.set_resizable(false);
                            let _ = main.eval("window.dispatchEvent(new Event('resize'))");
                        } else {
                            unsafe { gskin_vergrendel_verhouding(pointer, 16.0, 9.0); }
                            let _ = speler.set_always_on_top(true);
                        }
                        return Err(fout);
                    }
                    let _ = speler.eval(r#"(()=>{
                        if(!window.__gskinVolledig){
                            let actief=false;
                            const stop=()=>fetch('/native/youtube-popout/bediening',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({opdracht:'fullscreen'})}).catch(()=>{});
                            window.addEventListener('keydown',e=>{if(actief&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();stop();}},true);
                            document.addEventListener('click',e=>{if(actief&&e.target.closest?.('#sluit')){e.preventDefault();e.stopImmediatePropagation();stop();}},true);
                            window.__gskinVolledig=(aan)=>{
                                actief=aan;const kader=document.getElementById('kader');const sluit=document.getElementById('sluit');
                                if(kader)kader.style.borderRadius=aan?'0':'';
                                if(sluit){sluit.title=aan?'Volledig scherm verlaten':'Sluiten';sluit.setAttribute('aria-label',sluit.title);}
                                if(aan)window.__gskinSpelerModus&&window.__gskinSpelerModus('popout');
                            };
                        }
                        window.__gskinVolledig(true);
                    })()"#);
                }
                Ok(())
            })();
            let _ = zender.send(resultaat);
        }).is_err() { return StatusCode::SERVICE_UNAVAILABLE.into_response(); }
        match antwoord.await {
            Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
            _ => fout(StatusCode::CONFLICT, "Volledig scherm kon niet worden ingesteld."),
        }
    }

    async fn youtube_popout(&self, request: Request) -> Response {
        let Ok(Query(video)) = Query::<VideoPopout>::try_from_uri(request.uri()) else { return StatusCode::BAD_REQUEST.into_response() };
        if !youtube_id(&video.id) { return StatusCode::BAD_REQUEST.into_response(); }
        let start = video.start.unwrap_or_else(|| "0".into());
        if start.is_empty() || start.len() > 8 || !start.bytes().all(|b| b.is_ascii_digit()) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let titel: String = video.titel.unwrap_or_default().chars().take(200).collect();
        let kanaal: String = video.kanaal.unwrap_or_default().chars().take(100).collect();
        let kanaal_id: String = video.kanaal_id.unwrap_or_default().chars().take(24).collect();
        if let Ok(mut slot) = self.voortgang.lock() { *slot = None; }
        let mut speler = Url::parse("http://gskin.local/api/youtube/player").expect("vast pad");
        speler.query_pairs_mut().append_pair("id", &video.id).append_pair("start", &start)
            .append_pair("titel", &titel).append_pair("kanaal", &kanaal).append_pair("desktop", "1")
            .append_pair("origin", &self.popout_origin);
        if youtube_kanaal_id(&kanaal_id) { speler.query_pairs_mut().append_pair("kanaalId", &kanaal_id); }
        let next = format!("{}?{}", speler.path(), speler.query().unwrap_or(""));
        let mut url = Url::parse(&format!("{}/start/{}", self.popout_origin, self.venster)).expect("lokale start");
        url.query_pairs_mut().append_pair("next", &next);
        if let Some(bestaand) = self.app.get_webview_window("youtube-popout") {
            if bestaand.navigate(url.clone()).is_ok() {
                let _ = bestaand.show();
                let _ = bestaand.set_focus();
                return StatusCode::NO_CONTENT.into_response();
            }
            let _ = bestaand.close();
        }
        let eigen = self.popout_origin.clone();
        match WebviewWindowBuilder::new(&self.app, "youtube-popout", WebviewUrl::External(url))
            .initialization_script(include_str!("../../scripts/youtube-duck.js"))
            .title("YouTube")
            .inner_size(480.0, 270.0)
            .min_inner_size(240.0, 135.0)
            .decorations(false)
            .transparent(true)
            .shadow(true)
            .always_on_top(true)
            .resizable(true)
            .visible(false)
            .on_navigation(move |url| url.origin().ascii_serialization() == eigen || youtube_embed(url))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()
        {
            Ok(venster) => {
                let app = self.app.clone();
                let _ = venster.run_on_main_thread(move || {
                    let Some(venster) = app.get_webview_window("youtube-popout") else { return; };
                    if let Ok(pointer) = venster.ns_window() {
                        unsafe {
                            gskin_herstel_youtube_popout_frame(pointer);
                            gskin_vergrendel_verhouding(pointer, 16.0, 9.0);
                        }
                    }
                    let _ = venster.show();
                    let _ = venster.set_focus();
                    if let Ok(pointer) = venster.ns_window() {
                        unsafe { gskin_bewaar_youtube_popout_frame(pointer); }
                    }
                });
                StatusCode::NO_CONTENT.into_response()
            }
            Err(_) => fout(StatusCode::INTERNAL_SERVER_ERROR, "Het losse videovenster kon niet worden geopend."),
        }
    }

    fn x_pagina_popup(&self, bron: &Url) -> Result<(), String> {
        if let Some(bestaand) = self.app.get_webview_window("x-page-popup") {
            if bestaand.navigate(bron.clone()).is_ok() {
                let _ = bestaand.show();
                let _ = bestaand.set_focus();
                return Ok(());
            }
            let _ = bestaand.close();
        }
        let main = self.app.get_webview_window("main");
        let (mut x, mut y, mut w, mut h) = (120.0, 80.0, 540.0, 760.0);
        if let Some(main) = &main {
            if let (Ok(pos), Ok(size), Ok(scale)) = (main.outer_position(), main.outer_size(), main.scale_factor()) {
                let mw = size.width as f64 / scale;
                let mh = size.height as f64 / scale;
                w = (mw * 0.55).clamp(420.0, 640.0);
                h = (mh * 0.86).clamp(520.0, 820.0);
                x = pos.x as f64 / scale + (mw - w) / 2.0;
                y = pos.y as f64 / scale + (mh - h) / 2.0;
            }
        }
        match WebviewWindowBuilder::new(&self.app, "x-page-popup", WebviewUrl::External(bron.clone()))
            .title("X")
            .inner_size(w, h)
            .position(x, y)
            .min_inner_size(360.0, 480.0)
            .decorations(false)
            .shadow(true)
            .always_on_top(true)
            .resizable(false)
            .on_new_window(|url, _| {
                if matches!(url.scheme(), "http" | "https") { let _ = browser(&url); }
                tauri::webview::NewWindowResponse::Deny
            })
            .build()
        {
            Ok(venster) => {
                let _ = venster.set_focus();
                Ok(())
            }
            Err(_) => Err("Het X-venster kon niet worden geopend.".into()),
        }
    }

    async fn x_video_popout(&self, request: Request) -> Response {
        let Ok(Query(video)) = Query::<XVideoPopout>::try_from_uri(request.uri()) else { return StatusCode::BAD_REQUEST.into_response() };
        if !x_video_id(&video.id) { return StatusCode::BAD_REQUEST.into_response(); }
        let Some(bron) = x_video_bron(&video.src) else { return StatusCode::BAD_REQUEST.into_response(); };
        let poster = video.poster.as_deref().and_then(x_video_poster);
        let start = video.start.unwrap_or_else(|| "0".into());
        if start.is_empty() || start.len() > 8 || !start.bytes().all(|b| b.is_ascii_digit()) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let titel: String = video.titel.unwrap_or_default().chars().take(200).collect();
        let (bw, bh) = match (video.breedte, video.hoogte) {
            (Some(w), Some(h)) if w.is_finite() && h.is_finite() && (1.0..=10_000.0).contains(&w) && (1.0..=10_000.0).contains(&h) => (w, h),
            _ => (16.0, 9.0),
        };
        let mut pagina = Url::parse("http://gskin.local/api/x/video-popout").expect("vast pad");
        pagina.query_pairs_mut().append_pair("id", &video.id).append_pair("src", bron.as_str())
            .append_pair("start", &start).append_pair("titel", &titel).append_pair("desktop", "1");
        if let Some(p) = poster { pagina.query_pairs_mut().append_pair("poster", p.as_str()); }
        let next = format!("{}?{}", pagina.path(), pagina.query().unwrap_or(""));
        let mut url = Url::parse(&format!("{}/start/{}", self.popout_origin, self.venster)).expect("lokale start");
        url.query_pairs_mut().append_pair("next", &next);
        if let Some(bestaand) = self.app.get_webview_window("x-video-popout") {
            if bestaand.navigate(url.clone()).is_ok() {
                let _ = bestaand.show();
                let _ = bestaand.set_focus();
                return StatusCode::NO_CONTENT.into_response();
            }
            let _ = bestaand.close();
        }
        let max_dim = 480.0_f64;
        let (breedte, hoogte) = if bw >= bh { (max_dim, (max_dim * bh / bw).max(160.0)) } else { ((max_dim * bw / bh).max(160.0), max_dim) };
        let eigen = self.popout_origin.clone();
        match WebviewWindowBuilder::new(&self.app, "x-video-popout", WebviewUrl::External(url))
            .title("X-video")
            .inner_size(breedte, hoogte)
            .min_inner_size(160.0, 160.0)
            .decorations(false)
            .transparent(true)
            .shadow(true)
            .always_on_top(true)
            .resizable(true)
            .on_navigation(move |url| url.origin().ascii_serialization() == eigen)
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()
        {
            Ok(venster) => {
                if let Ok(pointer) = venster.ns_window() {
                    unsafe { gskin_vergrendel_verhouding(pointer, bw, bh); }
                }
                let _ = venster.set_focus();
                StatusCode::NO_CONTENT.into_response()
            }
            Err(_) => fout(StatusCode::INTERNAL_SERVER_ERROR, "Het losse videovenster kon niet worden geopend."),
        }
    }

    fn sonos_account(&self) -> String { format!("sonos:{}", self.account()) }

    async fn sonos_pakket(&self) -> String {
        let mut cache = self.sonos_pakket_cache.lock().await;
        if let Some(pakket) = cache.as_ref() { return pakket.clone(); }
        let account = self.sonos_account();
        let pakket = tokio::task::spawn_blocking(move || {
            stil_sleutelhanger(|| get_generic_password(KEYCHAIN,&account).ok())
                .flatten().and_then(|data| String::from_utf8(data).ok())
        }).await.ok().flatten().unwrap_or_else(|| "nieuw".into());
        *cache = Some(pakket.clone());
        pakket
    }

    async fn bewaar_sonos_pakket(&self, pakket: &str, expliciet: bool) -> bool {
        let account = self.sonos_account();
        let data = pakket.as_bytes().to_vec();
        let gelukt = tokio::task::spawn_blocking(move || {
            if expliciet {
                let _slot = KEYCHAIN_SLOT.lock().ok();
                set_generic_password(KEYCHAIN,&account,&data).is_ok()
            } else {
                stil_sleutelhanger(|| set_generic_password(KEYCHAIN,&account,&data).is_ok()).unwrap_or(false)
            }
        }).await.unwrap_or(false);
        // Ook na een stille weigering is de versleutelde envelop deze sessie
        // beschikbaar; de eerstvolgende achtergrondcheck vraagt nooit opnieuw.
        *self.sonos_pakket_cache.lock().await = Some(pakket.into());
        gelukt
    }

    async fn sonos_terug(&self, data: Terug) -> Response {
        let mut koppeling = self.sonos_koppeling.lock().await;
        if !koppeling.as_ref().is_some_and(|(state, tijd)| state == &data.state && tijd.elapsed() < Duration::from_secs(600))
            || data.code.len() > 60_000 || !data.code.starts_with("v1.") {
            return StatusCode::BAD_REQUEST.into_response();
        }
        *koppeling = None;
        let _slot = self.sonos_slot.lock().await;
        if !self.bewaar_sonos_pakket(&data.code,true).await {
            return fout(StatusCode::INTERNAL_SERVER_ERROR,"Sonos kon niet worden opgeslagen in de Sleutelhanger.");
        }
        *self.sonos_selectie_poging.lock().await = None;
        *self.thuis_cache.lock().await = None;
        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        ([(header::REFERRER_POLICY,"no-referrer"),(header::CACHE_CONTROL,"no-store")],
            Html("<!doctype html><meta charset=utf-8><title>Gskin</title><p>Sonos is gekoppeld. Ga terug naar Gskin.</p>")).into_response()
    }

    fn notes_owner(&self,cookie:&str)->Option<String>{VERIFIED_WORK_OWNER.lock().ok().and_then(|o|o.as_ref().filter(|(h,_)|!cookie.is_empty()&&h==&cookie_fingerprint(cookie)).map(|(_,a)|a.clone()))}
    fn notes_key(&self,owner:&str)->String{format!("focus-notities:{}:{}",self.account(),format!("{:x}",Sha256::digest(owner.as_bytes())))}
    async fn notes_write_cookie(&self,owner:&str,original_owner:u64,original_cancel:u64,epoch:u64,package:&str,background:bool)->Result<String,&'static str>{
        let initial=self.sessie().await.lock().await.clone();let proof=work_owner_generation(&initial,owner);let lifecycle=if background{notes_voice::ready(owner)&&phonic::notes_background_ok(owner)}else{phonic::notes_session_ok(owner)};
        memo_guard(original_owner,proof,original_cancel,notes_voice::cancel_generation(),screen_lock::permitted(true,epoch),true,lifecycle)?;
        let current_package=self.notes_package(owner).await;let latest=self.sessie().await.lock().await.clone();let proof=work_owner_generation(&latest,owner);let lifecycle=if background{notes_voice::ready(owner)&&phonic::notes_background_ok(owner)}else{phonic::notes_session_ok(owner)};
        memo_guard(original_owner,proof,original_cancel,notes_voice::cancel_generation(),screen_lock::permitted(true,epoch),current_package.as_deref()==Some(package),lifecycle)?;Ok(latest)
    }
    async fn notes_package(&self,owner:&str)->Option<String>{
        let mut cache=self.notes_cache.lock().await;if cache.as_ref().is_some_and(|(o,_)|o==owner){return cache.as_ref().map(|(_,p)|p.clone())}let key=self.notes_key(owner);
        let value=tokio::task::spawn_blocking(move||stil_sleutelhanger(||get_generic_password(KEYCHAIN,&key).ok()).flatten().and_then(|d|String::from_utf8(d).ok())).await.ok().flatten().filter(|p|p.starts_with("v1.")&&p.len()<=30000);*cache=value.as_ref().map(|v|(owner.to_owned(),v.clone()));value
    }
    // Validate the existing sealed grant after session binding, once per
    // startup/owner. No OAuth prompt, provider token in the frontend, or
    // recurring poll. A failed transient check can retry only at a later
    // explicit call/startup status; revoked/missing grants fail closed.
    async fn ensure_notes_ready(&self,owner:&str,cookie:&str){
        if notes_voice::ready(owner)||!work_owner_matches(cookie,owner)||screen_lock::locked(){return}
        let mut probe=self.notes_probe.lock().await;
        if notes_voice::ready(owner)||!work_owner_matches(cookie,owner)||screen_lock::locked(){return}
        let probe_key=format!("{}:{}",owner.trim().to_ascii_lowercase(),cookie_fingerprint(cookie));
        if probe.as_ref().is_some_and(|(key,at,terminal)|key==&probe_key&&(*terminal||at.elapsed()<Duration::from_secs(60))){return}
        *probe=Some((probe_key.clone(),Instant::now(),false));let epoch=screen_lock::epoch();
        let result=tokio::time::timeout(Duration::from_secs(5),async{
            let Some(package)=self.notes_package(owner).await else{return Some(false)};
            let mut url=self.backend.join("/api/focus-notities").ok()?;url.set_query(Some("status=1"));
            let r=self.client.get(url).header(header::COOKIE,cookie).header("x-focus-notes-grant",package).timeout(Duration::from_secs(4)).send().await.ok()?;
            let status=r.status();let data=r.json::<Value>().await.ok()?;
            notes_voice::validated_grant_status(status.as_u16(),&data)
        }).await.ok().flatten();
        let latest=self.sessie().await.lock().await.clone();
        if latest!=cookie||!work_owner_matches(&latest,owner)||!screen_lock::permitted(true,epoch){return}
        if let Some(enabled)=result{notes_voice::set_ready(owner,enabled);*probe=Some((probe_key,Instant::now(),true));crate::office::log_event(owner,"sam",if enabled{"notes_grant_restored"}else{"notes_grant_unavailable"},"Google Docs-koppeling gecontroleerd",if enabled{"De bestaande mapmachtiging is opnieuw bevestigd."}else{"Geen geldige bestaande mapmachtiging."},false);if enabled{phonic::ensure_research_continuation_worker(owner);}}
        else{notes_voice::set_ready(owner,false);crate::office::log_event(owner,"sam","notes_grant_check_failed","Google Docs-status nog niet bevestigd","De statuscontrole reageerde niet; geen notitietool ingeschakeld.",true);}
    }
    async fn notes_return(&self,data:Terug)->Response{
        let mut pending=self.notes_connect.lock().await;if !pending.as_ref().is_some_and(|(state,_,at)|data.state==*state&&at.elapsed()<Duration::from_secs(600))||!data.code.starts_with("v1.")||data.code.len()>30000{return StatusCode::FORBIDDEN.into_response()}
        let Some((state,owner,_))=pending.take()else{return StatusCode::FORBIDDEN.into_response()};drop(pending);
        let cookie=self.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&owner)||screen_lock::locked(){return StatusCode::FORBIDDEN.into_response()}
        let Ok(url)=self.backend.join("/api/focus-notities")else{return StatusCode::BAD_GATEWAY.into_response()};
        let Ok(r)=self.client.post(url).header(header::COOKIE,&cookie).header("x-focus-notes-handoff",&data.code).timeout(Duration::from_secs(25)).json(&json!({"action":"connect-finish","state":state})).send().await else{return fout(StatusCode::SERVICE_UNAVAILABLE,"Google Notities konden niet worden bevestigd.")};
        if !r.status().is_success(){return fout(StatusCode::FORBIDDEN,"Kies een eigen niet-gedeelde map via hetzelfde Google-account als Focus.")}
        let Some(package)=r.headers().get("x-focus-notes-grant").and_then(|h|h.to_str().ok()).filter(|v|v.starts_with("v1.")&&v.len()<=30000).map(str::to_owned)else{return StatusCode::BAD_GATEWAY.into_response()};
        let latest=self.sessie().await.lock().await.clone();if latest!=cookie||!work_owner_matches(&latest,&owner)||screen_lock::locked(){return StatusCode::FORBIDDEN.into_response()}
        let key=self.notes_key(&owner);let bytes=package.as_bytes().to_vec();
        if !tokio::task::spawn_blocking(move||{let _slot=KEYCHAIN_SLOT.lock().ok();set_generic_password(KEYCHAIN,&key,&bytes).is_ok()}).await.unwrap_or(false){return fout(StatusCode::INTERNAL_SERVER_ERROR,"Google Notities konden niet veilig worden opgeslagen in de Sleutelhanger.")}
        *self.notes_cache.lock().await=Some((owner.clone(),package));notes_voice::set_ready(&owner,true);
        if let Some(window)=self.app.get_webview_window("main"){let _=window.eval("window.dispatchEvent(new Event('gskin:focus-notes-connected'))");let _=window.show();let _=window.set_focus();}
        ([(header::REFERRER_POLICY,"no-referrer"),(header::CACHE_CONTROL,"no-store")],Html("<!doctype html><meta charset=utf-8><title>Focus</title><p>Google Notities is gekoppeld. Ga terug naar Focus.</p>")).into_response()
    }
    async fn notes_api(&self,request:Request)->Response{
        let (parts,body)=request.into_parts();let cookie=self.sessie().await.lock().await.clone();let Some(owner)=self.notes_owner(&cookie)else{return StatusCode::FORBIDDEN.into_response()};if screen_lock::locked(){return StatusCode::LOCKED.into_response()}
        let mut url=match self.backend.join("/api/focus-notities"){Ok(v)=>v,Err(_)=>return StatusCode::BAD_GATEWAY.into_response()};url.set_query(parts.uri.query());
        if parts.method==Method::GET&&url.query()==Some("connect=1"){
            let Ok(state)=nonce()else{return StatusCode::INTERNAL_SERVER_ERROR.into_response()};let port=self.origin.rsplit(':').next().unwrap_or_default();url.query_pairs_mut().append_pair("port",port).append_pair("koppeling",&state);*self.notes_connect.lock().await=Some((state,owner,Instant::now()));return if browser(&url).is_ok(){Redirect::to("/instellingen").into_response()}else{fout(StatusCode::SERVICE_UNAVAILABLE,"De Google-mapkeuze kon niet worden geopend.")}
        }
        // UI can ask for status, read a known note or edit it. Native voice owns create/resolve; frontend never receives the grant.
        if !matches!(parts.method,Method::GET|Method::PATCH|Method::DELETE){return StatusCode::METHOD_NOT_ALLOWED.into_response()}
        let package=self.notes_package(&owner).await;if package.is_none()&&parts.method==Method::GET&&url.query()==Some("status=1"){notes_voice::set_ready(&owner,false);return Json(json!({"configured":true,"connected":false})).into_response()}
        let Some(package)=package else{return fout(StatusCode::FORBIDDEN,"Kies eerst je eigen Google Drive-map.")};
        let Ok(bytes)=to_bytes(body,256*1024).await else{return StatusCode::PAYLOAD_TOO_LARGE.into_response()};let latest=self.sessie().await.lock().await.clone();if latest!=cookie||!work_owner_matches(&latest,&owner)||screen_lock::locked(){return StatusCode::FORBIDDEN.into_response()}
        if parts.method==Method::DELETE{let valid=bytes.len()<=4096&&url.query().is_none()&&serde_json::from_slice::<Value>(&bytes).ok().is_some_and(|v|v.as_object().is_some_and(|o|o.len()==4)&&v["confirmed"]==true&&v["id"].as_str().is_some_and(|id|id.len()>=10&&id.len()<=200&&id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-'))&&v["revisionId"].as_str().is_some_and(|r|!r.is_empty()&&r.len()<=300)&&v["title"].as_str().is_some_and(|t|!t.trim().is_empty()&&t.len()<=1000));if !valid{return StatusCode::BAD_REQUEST.into_response()}}
        let status_request=parts.method==Method::GET&&url.query()==Some("status=1");let document_request=parts.method==Method::PATCH||parts.method==Method::GET&&url.query_pairs().any(|(k,_)|k=="id");
        let Ok(r)=self.client.request(parts.method,url).header(header::COOKIE,&cookie).header("x-focus-notes-grant",package).header(header::CONTENT_TYPE,"application/json").timeout(Duration::from_secs(45)).body(bytes).send().await else{return fout(StatusCode::SERVICE_UNAVAILABLE,"Google Notities is tijdelijk niet bereikbaar.")};
        let status=r.status();let Ok(mut data)=r.json::<Value>().await else{return StatusCode::BAD_GATEWAY.into_response()};
        let latest=self.sessie().await.lock().await.clone();if latest!=cookie||!work_owner_matches(&latest,&owner)||screen_lock::locked(){return StatusCode::FORBIDDEN.into_response()}
        if status_request{notes_voice::set_ready(&owner,status.is_success()&&data["connected"]==true)}
        if document_request&&status.is_success(){notes_voice::record_saved(&owner,&data["document"]);}
        if status.is_success()&&(document_request||data["notes"].is_array()){
            let pending=memo_receipt::confirmed_pending(&owner,&data);if pending.as_array().is_some_and(|a|!a.is_empty()){data["pendingReminders"]=pending;}
            // The provider response already proves selected-folder/owner
            // membership. Expose only its own IDs that additionally match
            // verified local research receipts, not an unrestricted register.
            let exact_id=|v:&Value|->Option<String>{let id=v["id"].as_str()?;if id.len()<8||id.len()>200||!id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-')||v["url"]!=format!("https://docs.google.com/document/d/{id}/edit"){return None}Some(id.into())};
            let ids:Vec<String>=data["notes"].as_array().into_iter().flatten().take(100).filter_map(exact_id).collect();
            let mut research=crate::assignment_register::verified_research_reminder_ids(&owner,&ids);
            if document_request{let doc=&data["document"];if let Some(id)=exact_id(doc){let actual_date=doc["blocks"].as_array().and_then(|b|b.get(2)).is_some_and(|b|memo_quality::valid_date_block(b)&&b["text"].as_str().is_some_and(|t|t.starts_with("Onderzocht op ")));if actual_date||!crate::assignment_register::verified_research_reminder_ids(&owner,&[id.clone()]).is_empty(){if !research.contains(&id){research.push(id);}}}}
            if !research.is_empty(){data["verifiedResearchReminderIds"]=json!(research);}
        }
        (status,[(header::CACHE_CONTROL,"no-store")],Json(data)).into_response()
    }
    async fn api(&self, request: Request) -> Response {
        if request.uri().path()=="/api/focus-notities"{return self.notes_api(request).await;}
        let (parts, body) = request.into_parts();
        let pad = parts.uri.path();
        if pad.starts_with("/api/desktop/") || (pad.starts_with("/api/auth/") && pad != "/api/auth/session") {
            return StatusCode::NOT_FOUND.into_response();
        }
        let mut url = self.backend.clone();
        url.set_path(pad);
        url.set_query(parts.uri.query());
        if pad == "/api/sonos" && url.query() == Some("connect=1") {
            let Ok(state) = nonce() else { return StatusCode::INTERNAL_SERVER_ERROR.into_response(); };
            let port = self.origin.rsplit(':').next().unwrap_or_default();
            url.query_pairs_mut().append_pair("port",port).append_pair("koppeling",&state);
            *self.sonos_koppeling.lock().await = Some((state,Instant::now()));
            if browser(&url).is_err() { return fout(StatusCode::SERVICE_UNAVAILABLE,"De browser kon niet worden geopend."); }
            return Redirect::to("/instellingen").into_response();
        }
        if matches!(pad,"/api/gmail/connect"|"/api/tasks/google/connect") ||
           (matches!(pad, "/api/youtube") && url.query() == Some("connect=1")) {
            let _ = browser(&url);
            return Redirect::to("/instellingen").into_response();
        }
        let Ok(bytes) = to_bytes(body,32 * 1024 * 1024).await else { return StatusCode::PAYLOAD_TOO_LARGE.into_response() };
        let cookie = self.sessie().await.lock().await.clone();
        let _sonos_slot = if pad == "/api/sonos" { Some(self.sonos_slot.lock().await) } else { None };
        let mut builder = self.client.request(parts.method,url).header(header::COOKIE,&cookie).body(bytes);
        if pad == "/api/sonos" {
            let pakket = self.sonos_pakket().await;
            builder = builder.header("x-gskin-sonos",pakket);
        }
        for naam in ["content-type","accept","range","x-gskin-actie"] {
            if let Some(waarde) = parts.headers.get(naam) { builder = builder.header(naam,waarde); }
        }
        if pad=="/api/persoonlijke-instructies/automatisch" {if let Some(v)=parts.headers.get("x-focus-account"){builder=builder.header("x-focus-account",v);}}
        let Ok(r) = builder.send().await else { return fout(StatusCode::SERVICE_UNAVAILABLE,"De Gskin-server is tijdelijk onbereikbaar.") };
        self.vernieuw(&cookie,r.headers()).await;
        if pad == "/api/sonos" {
            if let Some(pakket) = r.headers().get("x-gskin-sonos").and_then(|v| v.to_str().ok()) {
                if !self.bewaar_sonos_pakket(pakket,false).await {
                    eprintln!("Sonos: lokale Sleutelhanger-opslag tijdelijk niet beschikbaar.");
                }
            }
        }
        if r.status().is_redirection() {
            if let Some(doel) = r.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()) {
                if let Ok(url) = self.backend.join(doel) {
                    if url.origin() == self.backend.origin() && url.path() != "/login" {
                        let eind = url.query().map_or_else(|| url.path().into(),|q| format!("{}?{q}",url.path()));
                        return Redirect::to(&eind).into_response();
                    }
                }
            }
            return StatusCode::UNAUTHORIZED.into_response();
        }
        let mut resultaat = Response::builder().status(r.status()).header(header::X_CONTENT_TYPE_OPTIONS,"nosniff")
            .header(header::CACHE_CONTROL,"no-store");
        for naam in [header::CONTENT_TYPE,header::CONTENT_DISPOSITION,header::CONTENT_RANGE,header::ACCEPT_RANGES] {
            if let Some(waarde) = r.headers().get(&naam) { resultaat = resultaat.header(naam,waarde); }
        }
        let csp = if pad == "/api/youtube/player" || pad == "/api/x/video-popout" {
            r.headers().get(header::CONTENT_SECURITY_POLICY).and_then(|v| v.to_str().ok()).unwrap_or("sandbox")
        } else { "sandbox; default-src 'none'" };
        resultaat = resultaat.header(header::CONTENT_SECURITY_POLICY,csp);
        if pad == "/api/x/video-popout" {
            resultaat = resultaat.header(header::REFERRER_POLICY,"no-referrer");
        }
        if pad == "/api/spraak/elevenlabs" && r.status().is_success() {
            return resultaat.body(Body::from_stream(r.bytes_stream()))
                .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response());
        }
        let server_success=r.status().is_success();
        match r.bytes().await {
            Ok(bytes) => {
                if server_success&&pad=="/api/auth/session"{if let Ok(data)=serde_json::from_slice::<Value>(&bytes){let current=self.sessie().await.lock().await.clone();if current==cookie||data["user"]["email"].as_str().is_some_and(|a|work_owner_matches(&current,a)){bind_work_owner(&current,data["user"]["email"].as_str());}}}
                if server_success&&pad=="/api/persoonlijke-instructies/automatisch"{if let (Some(account),Ok(data))=(parts.headers.get("x-focus-account").and_then(|v|v.to_str().ok()),serde_json::from_slice::<Value>(&bytes)){let current=self.sessie().await.lock().await.clone();if !current.is_empty()&&(current==cookie||work_owner_matches(&current,account)){bind_work_owner(&current,Some(account));werkafspraken::record_server_proof(account,&data);}}}
                if pad == "/api/sonos" {
                    if let Ok(data) = serde_json::from_slice::<Value>(&bytes) {
                        if let Some(ids) = data.pointer("/keuze/speakers").and_then(Value::as_array) {
                            let ids: Vec<String> = ids.iter().filter_map(Value::as_str).map(str::to_owned).collect();
                            let gewijzigd = if let Ok(mut bekend) = self.sonos_speakers.lock() {
                                if *bekend != ids { *bekend = ids; true } else { false }
                            } else { false };
                            if gewijzigd { *self.thuis_cache.lock().await = None; }
                        }
                    }
                }
                resultaat.body(Body::from(bytes)).unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
            },
            Err(_) => StatusCode::BAD_GATEWAY.into_response(),
        }
    }

    fn asset(&self, pad: &str) -> Response {
        let naam = pad.trim_start_matches('/');
        let naam = if naam.contains('.') { naam } else { "index.html" };
        if naam.contains("..") || naam.contains('%') { return StatusCode::NOT_FOUND.into_response(); }
        match self.app.asset_resolver().get(naam.into()) {
            Some(a) => ([
                (header::CONTENT_TYPE,a.mime_type),
                (header::CONTENT_SECURITY_POLICY,CSP.to_string()),
                (header::REFERRER_POLICY,"no-referrer".to_string()),
                (header::CACHE_CONTROL,"no-store".to_string()),
            ],a.bytes).into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        }
    }
}

#[derive(Deserialize)]
struct Terug { state: String, code: String }
#[derive(Deserialize)]
struct Koppeling { cookies: Vec<Koekje> }
#[derive(Deserialize)]
struct Koekje { name: String, value: String }
#[derive(Deserialize)]
struct Video { id: String }
#[derive(Deserialize)]
struct VideoPopout { id: String, start: Option<String>, titel: Option<String>, kanaal: Option<String>, #[serde(default, rename = "kanaalId")] kanaal_id: Option<String> }
#[derive(Deserialize)]
struct SpelerStart {
    id: String,
    #[serde(default)] start: Option<String>,
    #[serde(default)] titel: Option<String>,
    #[serde(default)] kanaal: Option<String>,
    #[serde(default, rename = "kanaalId")] kanaal_id: Option<String>,
    #[serde(default)] ingebed: bool,
    #[serde(default)] x: Option<f64>,
    #[serde(default)] y: Option<f64>,
    #[serde(default)] breedte: Option<f64>,
    #[serde(default)] hoogte: Option<f64>,
}
#[derive(Deserialize)]
struct SpelerModus {
    modus: String,
    #[serde(default)] x: Option<f64>,
    #[serde(default)] y: Option<f64>,
    #[serde(default)] breedte: Option<f64>,
    #[serde(default)] hoogte: Option<f64>,
}
#[derive(Deserialize)]
struct SpelerPositie {
    x: f64, y: f64, breedte: f64, hoogte: f64,
    #[serde(default)] zichtbaar: Option<bool>,
    #[serde(default)] offset_x: Option<f64>,
    #[serde(default)] offset_y: Option<f64>,
    #[serde(default)] volle_breedte: Option<f64>,
    #[serde(default)] volle_hoogte: Option<f64>,
    #[serde(default)] volgorde: Option<u64>,
}
#[derive(Deserialize)]
struct SpelerDim { gedimd: bool }
#[derive(Deserialize)]
struct XVideoPopout { id: String, src: String, poster: Option<String>, titel: Option<String>, start: Option<String>, breedte: Option<f64>, hoogte: Option<f64> }
#[derive(Deserialize)]
struct XVideoStatus { id: String, speelt: bool, eind: Option<bool> }
#[derive(Deserialize)]
struct XVideoBediening { opdracht: String }
#[derive(Deserialize)]
struct XPagePopup { url: String }
#[derive(Deserialize)]
struct Voortgang { id: String, seconden: u64, #[serde(default)] titel: Option<String>, #[serde(default)] kanaal: Option<String>, #[serde(default)] duur: Option<u64> }
#[derive(Deserialize)]
struct Spelerstatus { id: String, staat: i64 }
#[derive(Deserialize)]
struct PopoutBediening { opdracht: String, #[serde(default)] waarde: Option<f64> }
#[derive(Deserialize)]
struct StartDoel { next: Option<String> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Weergave { toon_weggewerkt: bool }

#[derive(Deserialize)]
struct BriefingSpraak { opdracht: String, id: String, tekst: Option<String> }

async fn briefing_spraak(gskin: &Arc<Desktop>, request: Request) -> Response {
    let Ok(Json(invoer)) = Json::<BriefingSpraak>::from_request(request, gskin).await else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if invoer.id.len() != 36 || !invoer.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let opdracht = match invoer.opdracht.as_str() {
        "status" => 0,
        "start" if invoer.tekst.as_ref().is_some_and(|t| !t.trim().is_empty() && t.len() <= 8000) => 1,
        "stop" => 2,
        _ => return StatusCode::BAD_REQUEST.into_response(),
    };
    let Ok(tekst) = std::ffi::CString::new(invoer.tekst.unwrap_or_default()) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let id = std::ffi::CString::new(invoer.id).expect("uuid zonder nulbytes");
    let status = match unsafe { gskin_briefing_spraak(opdracht, id.as_ptr(), tekst.as_ptr()) } {
        0 => "wacht",
        1 => "spreekt",
        2 => "klaar",
        3 => "onbeschikbaar",
        _ => "fout",
    };
    ([(header::CACHE_CONTROL, "no-store")], Json(json!({ "status": status }))).into_response()
}

#[derive(Deserialize)]
struct HueKoppeling { ip: std::net::Ipv4Addr }

async fn koppel_hue(ip: std::net::Ipv4Addr) -> Result<String, &'static str> {
    if !ip.is_private() {
        return Err("Gebruik het lokale IPv4-adres van de Hue Bridge.");
    }
    let client = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build().map_err(|_| "De Hue-koppeling kon niet starten.")?;
    let url = format!("http://{ip}/api");
    let tot = Instant::now() + Duration::from_secs(45);
    let mut bereikbaar = false;
    while Instant::now() < tot {
        if let Ok(antwoord) = client.post(&url).json(&json!({"devicetype":"gskin#mac"})).send().await {
            let regels = antwoord.error_for_status()
                .map_err(|_| "Dit adres antwoordt niet als een Hue Bridge.")?
                .json::<Vec<Value>>().await
                .map_err(|_| "Dit adres antwoordt niet als een Hue Bridge.")?;
            if let Some(sleutel) = regels.iter().find_map(|regel| regel.pointer("/success/username").and_then(Value::as_str)) {
                if !sleutel.is_empty() && sleutel.len() <= 128 {
                    return Ok(sleutel.to_owned());
                }
            }
            if !regels.iter().any(|regel| regel.pointer("/error/type").and_then(Value::as_u64) == Some(101)) {
                return Err("De Hue Bridge weigerde de koppeling.");
            }
            bereikbaar = true;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    Err(if bereikbaar { "De koppeltijd is verlopen. Klik opnieuw op Koppelen en druk op de knop van de bridge." }
        else { "De Hue Bridge is niet bereikbaar op dit adres. Controleer het IP-adres en je lokale netwerk." })
}

#[derive(Deserialize)]
struct HueLampen {
    ip: std::net::Ipv4Addr,
    sleutel: String,
    dim: Option<HueDim>,
}

#[derive(Deserialize)]
struct HueDim { ids: [u32; 2], niveau: u8, scene: Option<HueScene> }

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum HueScene { Avond, Lezen, Film }

fn hue_status(niveau: u8, scene: Option<HueScene>, lamp: &Value) -> Value {
    if niveau == 0 { return json!({"on":false}); }
    let mut status = json!({"on":true,"bri":(u16::from(niveau) * 254).div_ceil(100)});
    if let Some(scene) = scene {
        let kleur = lamp.pointer("/state/hue").is_some() && lamp.pointer("/state/sat").is_some();
        let temperatuur = lamp.pointer("/state/ct").is_some();
        let (hue, sat, ct) = match scene {
            HueScene::Avond => (5800, 185, 425),
            HueScene::Lezen => (8500, 30, 250),
            HueScene::Film => (0, 254, 325),
        };
        if kleur && (!matches!(scene, HueScene::Lezen) || !temperatuur) {
            status["hue"] = json!(hue);
            status["sat"] = json!(sat);
        } else if temperatuur {
            let min = lamp.pointer("/capabilities/control/ct/min").and_then(Value::as_u64).unwrap_or(153);
            let max = lamp.pointer("/capabilities/control/ct/max").and_then(Value::as_u64).unwrap_or(500);
            status["ct"] = json!(ct.max(min).min(max.max(min)));
        }
    }
    status
}

#[cfg(test)]
mod hue_tests {
    use super::*;

    #[test]
    fn hue_voice_readback_checks_actual_state(){
        let expected=json!({"on":true,"bri":77});
        assert!(hue_voice_matches(&json!({"state":{"on":true,"bri":77,"reachable":true}}),&expected));
        assert!(!hue_voice_matches(&json!({"state":{"on":true,"bri":78,"reachable":true}}),&expected));
        assert!(!hue_voice_matches(&json!({"state":{"on":true,"bri":77,"reachable":false}}),&expected));
    }
    #[test]
    fn hue_scene_respecteert_lampmogelijkheden() {
        let lamp = json!({"state":{"hue":0,"sat":0,"ct":300},"capabilities":{"control":{"ct":{"min":270,"max":490}}}});
        assert_eq!(hue_status(30, Some(HueScene::Film), &lamp), json!({"on":true,"bri":77,"hue":0,"sat":254}));
        assert_eq!(hue_status(100, Some(HueScene::Lezen), &lamp)["ct"], 270);
        assert_eq!(hue_status(65, Some(HueScene::Avond), &json!({"state":{"bri":100}})), json!({"on":true,"bri":166}));
        assert_eq!(hue_status(30, None, &lamp), json!({"on":true,"bri":77}));
        assert_eq!(hue_status(0, Some(HueScene::Film), &lamp), json!({"on":false}));
    }
}

async fn hue_lampen(invoer: HueLampen) -> Result<Value, &'static str> {
    if !invoer.ip.is_private() || invoer.sleutel.is_empty() || invoer.sleutel.len() > 128 ||
        !invoer.sleutel.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')) {
        return Err("Controleer het lokale bridge-adres en de Hue-sleutel.");
    }
    let client = Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3)).build().map_err(|_| "Hue kon niet starten.")?;
    let url = format!("http://{}/api/{}/lights", invoer.ip, invoer.sleutel);
    if let Some(dim) = invoer.dim {
        let [a, b] = dim.ids;
        if a == 0 || b == 0 || a == b || dim.niveau > 100 { return Err("Kies twee verschillende lampen en een geldig dimniveau."); }
        let zet = |id| {
            let client = &client;
            let url = &url;
            async move {
                let lamp = if dim.scene.is_some() && dim.niveau > 0 {
                    client.get(format!("{url}/{id}")).send().await.and_then(reqwest::Response::error_for_status)
                        .map_err(|_| "Een van de lampen is niet bereikbaar.")?
                        .json::<Value>().await.map_err(|_| "Ongeldig antwoord van Hue.")?
                } else { Value::Null };
                let status = hue_status(dim.niveau, dim.scene, &lamp);
                let antwoord = client.put(format!("{url}/{id}/state")).json(&status).send().await
                    .and_then(reqwest::Response::error_for_status).map_err(|_| "De Hue Bridge is niet bereikbaar.")?
                    .json::<Vec<Value>>().await.map_err(|_| "Ongeldig antwoord van Hue.")?;
                if !antwoord.iter().any(|regel| regel.get("success").is_some()) ||
                    antwoord.iter().any(|regel| regel.get("error").is_some()) {
                    return Err("Een van de lampen kon niet worden ingesteld.");
                }
                Ok(())
            }
        };
        let (eerste, tweede) = tokio::join!(zet(a), zet(b));
        eerste?;
        tweede?;
        return Ok(json!({"ok":true}));
    }
    let antwoord = client.get(url).send().await.and_then(reqwest::Response::error_for_status)
        .map_err(|_| "De Hue Bridge is niet bereikbaar.")?.json::<Value>().await.map_err(|_| "Ongeldig antwoord van Hue.")?;
    let lampen = antwoord.as_object().ok_or("Hue weigerde de sleutel. Koppel de bridge opnieuw.")?
        .iter().filter_map(|(id, lamp)| {
            let id = id.parse::<u32>().ok()?;
            let naam = lamp.get("name")?.as_str()?;
            let bri = lamp.pointer("/state/bri")?.as_u64()?.min(254);
            let aan = lamp.pointer("/state/on")?.as_bool()?;
            let niveau = if aan { (bri * 100 + 127) / 254 } else { 0 };
            let mut item = json!({"id":id,"naam":naam,"niveau":niveau,"aan":aan,"bri":bri});
            if let Some(ct) = lamp.pointer("/state/ct").and_then(Value::as_u64) { item["ct"] = json!(ct); }
            if let Some(hue) = lamp.pointer("/state/hue").and_then(Value::as_u64) { item["hue"] = json!(hue); }
            if let Some(sat) = lamp.pointer("/state/sat").and_then(Value::as_u64) { item["sat"] = json!(sat); }
            if let Some(modus) = lamp.pointer("/state/colormode").and_then(Value::as_str) { item["kleurmodus"] = json!(modus); }
            Some(item)
        }).collect::<Vec<_>>();
    Ok(json!({"lampen":lampen}))
}

fn hue_voice_matches(lamp:&Value, expected:&Value)->bool{
    lamp.pointer("/state/reachable")==Some(&json!(true))&&expected.as_object().is_some_and(|o|o.iter().all(|(k,v)|lamp["state"].get(k)==Some(v)))
}

async fn hue_bedien_voice(hue:&ThuisHue,permit:&hue_voice::Permit,current:impl Fn()->bool+Sync+Send)->Value{
    use hue_voice::Command::*;
    let failure=|reason:&str|json!({"beschikbaar":false,"reden":reason});
    if !permit.allowed()||!current()||!hue.ip.is_private()||hue.sleutel.is_empty()||hue.sleutel.len()>128||
        !hue.sleutel.bytes().all(|c|c.is_ascii_alphanumeric()||matches!(c,b'-'|b'_'))||hue.ids[0]==hue.ids[1]||hue.ids.contains(&0){
        return failure("Geen geldige actuele opdracht of koppeling.");
    }
    let Ok(client)=Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(3)).build() else{return failure("Hue is niet beschikbaar.")};
    let url=format!("http://{}/api/{}/lights",hue.ip,hue.sleutel);
    let read=|id|{let c=&client;let u=&url;async move{
        c.get(format!("{u}/{id}")).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()
    }};
    let [a,b]=hue.ids;
    let (one,two)=tokio::join!(read(a),read(b));
    let ready=|lamp:&Value|lamp.pointer("/state/reachable")==Some(&json!(true))&&lamp.pointer("/state/on").and_then(Value::as_bool).is_some()&&lamp.pointer("/state/bri").and_then(Value::as_u64).is_some();
    let (Some(one),Some(two))=(one.filter(ready),two.filter(ready))else{return failure("Beide gekoppelde lampen moeten bereikbaar zijn; er is niets gewijzigd.")};
    let expect=|lamp:&Value|match permit.command {
        Aan=>json!({"on":true}), Uit=>hue_status(0,None,lamp), Dim(n)=>hue_status(n,None,lamp),
        Avond=>hue_status(40,Some(HueScene::Avond),lamp), Lezen=>hue_status(100,Some(HueScene::Lezen),lamp), Film=>hue_status(30,Some(HueScene::Film),lamp)
    };
    let (first,second)=(expect(&one),expect(&two));
    if matches!(permit.command,Avond|Lezen|Film)&&[&first,&second].iter().any(|e|e.get("ct").is_none()&&e.get("hue").is_none()){
        return failure("Beide gekoppelde lampen ondersteunen deze scène niet; er is niets gewijzigd.");
    }
    if !permit.allowed()||!current(){return failure("De opdracht is verlopen; er is niets gewijzigd.")}
    let put=|id,state:Value|{let c=&client;let u=&url;let current=&current;async move{
        if !permit.allowed()||!current(){return false}
        let mut payload=state;payload["transitiontime"]=json!(0);
        let Ok(reply)=c.put(format!("{u}/{id}/state")).json(&payload).send().await else{return false};
        let Ok(reply)=reply.error_for_status()else{return false};
        let Ok(reply)=reply.json::<Vec<Value>>().await else{return false};
        reply.iter().any(|r|r.get("success").is_some())&&!reply.iter().any(|r|r.get("error").is_some())
    }};
    let (p,q)=tokio::join!(put(a,first.clone()),put(b,second.clone()));
    let uncertain=||failure("Niet beide lampen konden worden bevestigd; mogelijk is de verlichting gedeeltelijk gewijzigd.");
    if !p||!q||!permit.allowed()||!current(){return uncertain()}
    tokio::time::sleep(Duration::from_millis(250)).await;
    let (check_a,check_b)=tokio::join!(read(a),read(b));
    if !permit.allowed()||!current()||!check_a.as_ref().is_some_and(|l|hue_voice_matches(l,&first))||!check_b.as_ref().is_some_and(|l|hue_voice_matches(l,&second)){return uncertain()}
    match permit.command {
        Aan=>json!({"beschikbaar":true,"actie":"aan"}),Uit=>json!({"beschikbaar":true,"actie":"uit"}),
        Dim(n)=>json!({"beschikbaar":true,"actie":"dim","niveau":n}),
        Avond=>json!({"beschikbaar":true,"actie":"scene","scene":"avond","niveau":40}),
        Lezen=>json!({"beschikbaar":true,"actie":"scene","scene":"lezen","niveau":100}),
        Film=>json!({"beschikbaar":true,"actie":"scene","scene":"film","niveau":30})
    }
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
struct ThuisHue {
    #[serde(skip)] eigenaar: Option<String>,
    ip: std::net::Ipv4Addr,
    sleutel: String,
    ids: [u32; 2],
}

#[derive(Clone, Serialize, Default)]
struct ThuisStatus {
    hue: bool,
    sonos: bool,
    lampen: Vec<Value>,
}

#[derive(Deserialize)]
struct ThuisInstelling { hue: Option<ThuisHue>, #[serde(default)] account: Option<String> }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HueStemVraag { account: String, id: String }

#[derive(Deserialize)]
struct ThuisDim { niveau: u8, scene: Option<HueScene> }

fn sonos_mac(id: &str) -> Option<String> {
    let groot = id.trim().to_ascii_uppercase();
    let rest = groot.strip_prefix("RINCON_").or_else(|| groot.strip_prefix("SONOS-"))?;
    let mac = rest.get(..12)?;
    mac.bytes().all(|c| c.is_ascii_hexdigit()).then(|| mac.to_owned())
}

// Bonjour gebruikt op macOS de systeemresolver en werkt ook wanneer SSDP-
// multicast door het netwerk wordt gefilterd. Stop de helpers na een vaste
// zoektijd, zodat er geen dns-sd-processen op de achtergrond blijven draaien.
fn sonos_dns_sd(argumenten: &[&str], duur: Duration) -> String {
    use std::{io::Read,process::Stdio};
    let Ok(mut kind) = Command::new("/usr/bin/dns-sd").args(argumenten)
        .stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return String::new() };
    let uitvoer = kind.stdout.take();
    let lezer = std::thread::spawn(move || {
        let mut tekst = String::new();
        if let Some(mut stdout) = uitvoer { let _ = stdout.read_to_string(&mut tekst); }
        tekst
    });
    std::thread::sleep(duur);
    let _ = kind.kill();
    let _ = kind.wait();
    lezer.join().unwrap_or_default()
}

fn vind_sonos_bonjour() -> Vec<String> {
    let tekst = sonos_dns_sd(&["-B","_sonos._tcp","local."],Duration::from_secs(3));
    let mut ids = Vec::new();
    for regel in tekst.lines() {
        let velden: Vec<_> = regel.split_whitespace().collect();
        if let Some(id) = velden.last().and_then(|waarde| sonos_mac(waarde)) {
            if velden.get(1) == Some(&"Add") && !ids.contains(&id) { ids.push(id); }
            else if velden.get(1) == Some(&"Rmv") { ids.retain(|eerder| eerder != &id); }
        }
    }
    ids
}

fn sonos_bonjour_bereikbaar(mac: &str) -> bool {
    use std::net::{IpAddr,TcpStream,ToSocketAddrs};
    let service = format!("Sonos-{mac}");
    let tekst = sonos_dns_sd(&["-L",&service,"_sonos._tcp","local."],Duration::from_millis(1500));
    let adres = tekst.lines().find_map(|regel| {
        let (_,rest) = regel.split_once("can be reached at ")?;
        let adres = rest.split_whitespace().next()?;
        let (host,port) = adres.rsplit_once(':')?;
        let port = port.parse::<u16>().ok()?;
        (host.to_ascii_lowercase().ends_with(".local.") && matches!(port,1400|1443)).then_some((host,port))
    });
    let Some((host,port)) = adres else { return false; };
    let Ok(adressen) = (host,port).to_socket_addrs() else { return false; };
    adressen.filter(|addr| matches!(addr.ip(),IpAddr::V4(ip) if ip.is_private()))
        .any(|addr| TcpStream::connect_timeout(&addr,Duration::from_millis(800)).is_ok())
}

fn vind_sonos_lokaal() -> Vec<String> {
    let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") else { return vec![] };
    let _ = socket.set_read_timeout(Some(Duration::from_millis(250)));
    let _ = socket.set_multicast_ttl_v4(1);
    let vraag = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n";
    if socket.send_to(vraag.as_bytes(),"239.255.255.250:1900").is_err() { return vec![]; }
    let start = Instant::now();
    let mut buffer = [0; 4096];
    let mut ids = Vec::new();
    while start.elapsed() < Duration::from_millis(1500) {
        let Ok((lengte, bron)) = socket.recv_from(&mut buffer) else { continue };
        if !matches!(bron.ip(),std::net::IpAddr::V4(ip) if ip.is_private()) { continue; }
        let tekst = String::from_utf8_lossy(&buffer[..lengte]);
        for regel in tekst.lines() {
            if let Some((naam, waarde)) = regel.split_once(':') {
                if !naam.eq_ignore_ascii_case("usn") { continue; }
                let id = waarde.trim().split("::").next().unwrap_or("").trim_start_matches("uuid:").to_uppercase();
                if id.starts_with("RINCON_") && id.len() <= 80 && !ids.contains(&id) { ids.push(id); }
            }
        }
    }
    ids
}

impl Desktop {
    fn lees_thuis_hue(&self) -> Option<ThuisHue> {
        self.thuis_hue.lock().ok().and_then(|hue| hue.clone())
    }

    async fn bewaar_thuis_hue(&self, invoer: Option<ThuisHue>) {
        // De Mac-interface levert de al lokaal opgeslagen configuratie aan.
        // De loopback-verbinding hoeft die tijdens deze sessie alleen in het
        // geheugen te houden.
        let geldig = invoer.filter(|hue| hue.ip.is_private() && !hue.sleutel.is_empty()
            && hue.ids[0] != hue.ids[1] && hue.ids.iter().all(|id| *id != 0));
        let gewijzigd = if let Ok(mut hue) = self.thuis_hue.lock() {
            if *hue != geldig { *hue = geldig; true } else { false }
        } else { false };
        if gewijzigd { *self.thuis_cache.lock().await = None; }
    }

    fn bekende_sonos_speakers(&self) -> Vec<String> {
        self.sonos_speakers.lock().map(|ids| ids.clone()).unwrap_or_default()
    }

    async fn haal_sonos_selectie(self: &Arc<Self>) {
        let mut laatst = self.sonos_selectie_poging.lock().await;
        if laatst.is_some_and(|tijd| tijd.elapsed() < Duration::from_secs(300)) ||
            self.sonos_selectie_bezig.swap(true,Ordering::Relaxed) { return; }
        *laatst = Some(Instant::now());
        let app = self.clone();
        tauri::async_runtime::spawn(async move {
            if !app.sessie().await.lock().await.is_empty() {
                // speakers=1 ondersteunt ook de reeds gedeployde backend.
                // keuze=1 beperkt het verzoek op de nieuwe server tot de selectie.
                if let Ok(req) = Request::builder().uri("/api/sonos?keuze=1&speakers=1").body(Body::empty()) {
                    let _ = app.api(req).await;
                }
            }
            app.sonos_selectie_bezig.store(false,Ordering::Relaxed);
            *app.thuis_cache.lock().await = None;
            if !app.bekende_sonos_speakers().is_empty() {
                if let Some(venster) = app.app.get_webview_window("main") {
                    let _ = venster.eval("window.dispatchEvent(new Event('gskin2:thuis-verbinding'))");
                }
            }
        });
    }

    async fn thuis_status(self: &Arc<Self>) -> ThuisStatus {
        let mut cache = self.thuis_cache.lock().await;
        if let Some((tijd,status)) = cache.as_ref() {
            if tijd.elapsed() < Duration::from_secs(25) { return status.clone(); }
        }
        let hue = self.lees_thuis_hue();
        let hue_check = async {
            let Some(h) = hue else { return Vec::new() };
            let Ok(data) = hue_lampen(HueLampen {ip:h.ip,sleutel:h.sleutel,dim:None}).await else { return Vec::new() };
            let lampen = data["lampen"].as_array().cloned().unwrap_or_default();
            if h.ids.iter().all(|id| lampen.iter().any(|lamp| lamp["id"].as_u64() == Some(u64::from(*id)))) {
                lampen.into_iter().filter(|lamp| h.ids.iter().any(|id| lamp["id"].as_u64() == Some(u64::from(*id)))).collect()
            } else { Vec::new() }
        };
        let (lampen, ssdp, bonjour) = tokio::join!(
            hue_check,
            tokio::task::spawn_blocking(vind_sonos_lokaal),
            tokio::task::spawn_blocking(vind_sonos_bonjour)
        );
        let bonjour = bonjour.unwrap_or_default();
        let ssdp: Vec<_> = ssdp.unwrap_or_default().iter().filter_map(|id| sonos_mac(id)).collect();
        let bekende: Vec<_> = self.bekende_sonos_speakers().iter().filter_map(|id| sonos_mac(id)).collect();
        if (!bonjour.is_empty() || !ssdp.is_empty()) && bekende.is_empty() {
            // De Hue-check wacht niet op een cloudverzoek of Sleutelhanger.
            self.haal_sonos_selectie().await;
        }
        let sonos = if bekende.iter().any(|mac| ssdp.contains(mac)) {
            true
        } else {
            // Een lokaal Browse-resultaat kan nog gecachet zijn. Verifieer
            // maximaal drie gekozen speakers daadwerkelijk via TCP.
            let kandidaten: Vec<_> = bekende.into_iter().filter(|mac| bonjour.contains(mac)).take(3).collect();
            let controle = tokio::task::spawn_blocking(move || {
                let taken: Vec<_> = kandidaten.into_iter().map(|mac|
                    std::thread::spawn(move || sonos_bonjour_bereikbaar(&mac))).collect();
                taken.into_iter().fold(false,|bereikbaar,taak| taak.join().unwrap_or(false) || bereikbaar)
            });
            tokio::time::timeout(Duration::from_secs(4),controle).await.ok()
                .and_then(Result::ok).unwrap_or(false)
        };
        let status = ThuisStatus {hue:!lampen.is_empty(),sonos,lampen};
        *cache = Some((Instant::now(),status.clone()));
        status
    }

    async fn thuis_web(self: &Arc<Self>, request: Request) -> Response {
        // Alleen de eigen HTTPS-dashboardorigin krijgt toegang tot deze zeer
        // beperkte loopback-interface. Er worden geen sleutels teruggestuurd.
        let origin = self.backend.origin().ascii_serialization();
        let koppen = request.headers();
        if koppen.get(header::ORIGIN).and_then(|v| v.to_str().ok()) != Some(origin.as_str())
            || koppen.get(header::HOST).and_then(|v| v.to_str().ok()) != self.origin.strip_prefix("http://") {
            return StatusCode::FORBIDDEN.into_response();
        }
        let methode = request.method().clone();
        let pad = request.uri().path().to_owned();
        let mut reactie = if methode == Method::OPTIONS {
            StatusCode::NO_CONTENT.into_response()
        } else if koppen.get("x-gskin-thuis").and_then(|v| v.to_str().ok()) != Some("1")
            || self.sessie().await.lock().await.is_empty() {
            StatusCode::FORBIDDEN.into_response()
        } else if methode == Method::GET && pad == "/native/thuis-web" {
            Json(self.thuis_status().await).into_response()
        } else if methode == Method::POST && pad == "/native/thuis-web/hue" {
            if !self.thuis_status().await.hue { fout(StatusCode::CONFLICT,"Hue is niet lokaal bereikbaar.") }
            else if let Some(hue) = self.lees_thuis_hue() {
                let bytes = to_bytes(request.into_body(),4096).await.ok();
                match bytes.and_then(|b| serde_json::from_slice::<ThuisDim>(&b).ok()) {
                    Some(dim) => match hue_lampen(HueLampen {ip:hue.ip,sleutel:hue.sleutel,dim:Some(HueDim {ids:hue.ids,niveau:dim.niveau,scene:dim.scene})}).await {
                        Ok(data) => { *self.thuis_cache.lock().await = None; Json(data).into_response() }
                        Err(reden) => fout(StatusCode::BAD_REQUEST,reden),
                    },
                    None => StatusCode::BAD_REQUEST.into_response(),
                }
            } else { StatusCode::CONFLICT.into_response() }
        } else if pad == "/native/thuis-web/sonos" && matches!(methode,Method::GET|Method::POST) {
            if !self.thuis_status().await.sonos { fout(StatusCode::CONFLICT,"Sonos is niet lokaal bereikbaar.") }
            else {
                let (mut delen,body) = request.into_parts();
                delen.uri = "/api/sonos".parse().expect("vast pad");
                self.api(Request::from_parts(delen,body)).await
            }
        } else { StatusCode::NOT_FOUND.into_response() };
        let headers = reactie.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN,origin.parse().expect("geldige origin"));
        headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS,"GET, POST, OPTIONS".parse().unwrap());
        headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS,"content-type, x-gskin-thuis".parse().unwrap());
        headers.insert("access-control-allow-private-network","true".parse().unwrap());
        headers.insert(header::CACHE_CONTROL,"no-store".parse().unwrap());
        reactie
    }
}

async fn lokaal(State(gskin): State<Arc<Desktop>>, request: Request) -> Response {
    let pad = request.uri().path().to_owned();
    let methode = request.method().clone();
    if methode == Method::GET && pad == format!("/start/{}",gskin.venster) {
        let doel = Query::<StartDoel>::try_from_uri(request.uri()).ok()
            .and_then(|Query(q)| q.next)
            .filter(|next| next.starts_with("/api/youtube/player?") || next.starts_with("/api/x/video-popout?"))
            .unwrap_or_else(|| format!("/?_gs={}",gskin.venster));
        return ([(header::SET_COOKIE,format!("gskin_venster={}; HttpOnly; SameSite=Strict; Path=/",gskin.venster))],
            Redirect::to(&doel)).into_response();
    }
    if methode == Method::GET && pad == "/native/aanmelding-terug" {
        let Ok(Query(data)) = Query::<Terug>::try_from_uri(request.uri()) else { return StatusCode::BAD_REQUEST.into_response() };
        return gskin.terug(data).await;
    }
    if methode == Method::GET && pad == "/native/focus-notities-terug" {
        let Ok(Query(data))=Query::<Terug>::try_from_uri(request.uri())else{return StatusCode::BAD_REQUEST.into_response()};return gskin.notes_return(data).await;
    }
    if methode == Method::GET && pad == "/native/sonos-terug" {
        let Ok(Query(data)) = Query::<Terug>::try_from_uri(request.uri()) else { return StatusCode::BAD_REQUEST.into_response() };
        return gskin.sonos_terug(data).await;
    }
    if pad == "/native/thuis-web" || pad == "/native/thuis-web/hue" || pad == "/native/thuis-web/sonos" {
        return gskin.thuis_web(request).await;
    }
    if !gskin.beschermd(request.headers()) { return StatusCode::FORBIDDEN.into_response(); }
    match (methode,pad.as_str()) {
        (Method::POST,"/native/thuis") => {
            let Ok(Json(invoer)) = Json::<ThuisInstelling>::from_request(request,&gskin).await else { return StatusCode::BAD_REQUEST.into_response() };
            let cookie=gskin.sessie().await.lock().await.clone();
            let eigenaar=invoer.account.filter(|a|work_owner_matches(&cookie,a)).map(|a|a.trim().to_ascii_lowercase());
            gskin.bewaar_thuis_hue(invoer.hue.map(|mut h|{h.eigenaar=eigenaar;h})).await;
            Json(gskin.thuis_status().await).into_response()
        }
        (Method::GET,"/native/screen-lock") => ([(header::CACHE_CONTROL,"no-store")],Json(json!({"locked":screen_lock::locked()}))).into_response(),
        (Method::GET,"/native/status") => gskin.status().await,
        (Method::POST,"/native/aanmelden") => gskin.meld_aan().await,
        (Method::POST,"/native/afmelden") => {
            phonic::stop_alles();
            route_monitor::clear();
            let mut sessie = gskin.sessie().await.lock().await;
            gskin.bewaar("");
            sessie.clear();clear_work_owner();
            *gskin.poging.lock().await = None;
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/ollama/show") => gskin.ollama(request,"show").await,
        (Method::POST,"/native/ollama/chat") => gskin.ollama(request,"chat").await,
        (Method::POST,"/native/hue/lampen") => {
            let Ok(Json(invoer)) = Json::<HueLampen>::from_request(request, &gskin).await else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Ongeldige Hue-instellingen." }))).into_response();
            };
            let (status, data) = match hue_lampen(invoer).await {
                Ok(data) => (StatusCode::OK, data),
                Err(fout) => (StatusCode::BAD_REQUEST, json!({ "error": fout })),
            };
            (status, [(header::CACHE_CONTROL, "no-store")], Json(data)).into_response()
        }
        (Method::POST,"/native/hue/koppelen") => {
            let Ok(Json(invoer)) = Json::<HueKoppeling>::from_request(request, &gskin).await else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Vul het lokale IPv4-adres van de Hue Bridge in." }))).into_response();
            };
            let (status, data) = match koppel_hue(invoer.ip).await {
                Ok(sleutel) => (StatusCode::OK, json!({ "sleutel": sleutel })),
                Err(fout) => (StatusCode::BAD_REQUEST, json!({ "error": fout })),
            };
            (status, [(header::CACHE_CONTROL, "no-store")], Json(data)).into_response()
        }
        (Method::POST,"/native/briefing-spraak") => briefing_spraak(&gskin, request).await,
        (Method::POST,"/native/office") => {let Ok(Json(a))=Json::<office::Request>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}if a.is_unlock(){office::unlock_request(a).await}else{office::request(a).await}}
        (Method::POST,"/native/specialisten/config") => {
            let Ok(Json(a))=Json::<specialist_monitor::NewsScheduleConfig>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();
            if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            if specialist_monitor::configure_news_schedule(a){StatusCode::NO_CONTENT.into_response()}else{StatusCode::FORBIDDEN.into_response()}
        }
        (Method::POST,"/native/specialisten/poll") => {
            let Ok(Json(a))=Json::<specialist_monitor::Poll>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            // Use existing verified local session proof only; background source
            // checks must never refresh authentication or consume Supabase egress.
            let cookie=gskin.sessie().await.lock().await.clone();
            if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            specialist_monitor::poll(a).await
        }
        (Method::POST,"/native/specialisten/nieuwsarchief") => {
            let Ok(Json(a))=Json::<specialist_monitor::NewsArchiveRequest>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let Some(page)=specialist_monitor::news_archive_page(&a.account,a.cursor.as_deref())else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
            ([(header::CACHE_CONTROL,"no-store")],Json(page)).into_response()
        }
        (Method::POST,"/native/specialisten/nieuwsbron") => {
            let Ok(Json(a))=Json::<specialist_monitor::NewsDossierRequest>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let Some(detail)=specialist_monitor::news_source_body(&a.account,&a.id)else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
            ([(header::CACHE_CONTROL,"no-store")],Json(detail)).into_response()
        }
        (Method::POST,"/native/specialisten/nieuwsdossiers") => {
            let Ok(Json(a))=Json::<specialist_monitor::NewsArchiveRequest>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let Some(page)=newsy_dossier::page(&a.account,a.cursor.as_deref())else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
            ([(header::CACHE_CONTROL,"no-store")],Json(page)).into_response()
        }
        (Method::POST,"/native/specialisten/nieuwsdossier") => {
            let Ok(Json(a))=Json::<specialist_monitor::NewsDossierRequest>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let Some(detail)=newsy_dossier::detail(&a.account,&a.id)else{return StatusCode::SERVICE_UNAVAILABLE.into_response()};
            ([(header::CACHE_CONTROL,"no-store")],Json(detail)).into_response()
        }
        (Method::POST,"/native/newsy/topic-preference") => {
            let Ok(Json(a))=Json::<newsy_topic_preferences::Change>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();
            let Some(generation)=work_owner_generation(&cookie,&a.account)else{return StatusCode::FORBIDDEN.into_response()};
            let epoch=screen_lock::epoch();if !screen_lock::permitted(true,epoch)||!newsy_topic_preferences::valid_id(&a.id){return StatusCode::FORBIDDEN.into_response()}
            let permit=||work_owner_generation(&cookie,&a.account)==Some(generation)&&screen_lock::permitted(true,epoch);
            let Some(receipt)=newsy_topic_preferences::change(&a.account,epoch,&a.id,a.hidden,&permit)else{return StatusCode::CONFLICT.into_response()};
            if !permit(){return StatusCode::FORBIDDEN.into_response()}
            ([(header::CACHE_CONTROL,"no-store")],Json(receipt)).into_response()
        }
        (Method::POST,"/native/ochtendbriefing/nieuws") => {
            let Ok(Json(a))=Json::<werkafspraken::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            // Read only the specialist's already confirmed, bounded local cache.
            ([(header::CACHE_CONTROL,"no-store")],Json(specialist_monitor::news_for_voice(&a.account,None))).into_response()
        }
        (Method::POST,"/native/tavily/status") => {
            let Ok(Json(a))=Json::<tavily::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let status=tavily::status(&a.account).await;if !verified_work_owner(&a.account){return StatusCode::FORBIDDEN.into_response()} ([(header::CACHE_CONTROL,"no-store")],Json(status)).into_response()
        }
        (Method::POST,"/native/tavily/key") => {
            let Ok(Json(a))=Json::<tavily::KeyInput>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            match tavily::save_key(a).await{Ok(v)=>([(header::CACHE_CONTROL,"no-store")],Json(v)).into_response(),Err(e)=>fout(StatusCode::BAD_REQUEST,e)}
        }
        (Method::POST,"/native/windy/status") => {
            let Ok(Json(a))=Json::<windy_webcams::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let configured=windy_webcams::configured(&a.account).await;if !verified_work_owner(&a.account){return StatusCode::FORBIDDEN.into_response()}
            ([(header::CACHE_CONTROL,"no-store")],Json(json!({"configured":configured}))).into_response()
        }
        (Method::POST,"/native/windy/key") => {
            let Ok(Json(a))=Json::<windy_webcams::KeyInput>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            match windy_webcams::save_key(a).await{Ok(v)=>([(header::CACHE_CONTROL,"no-store")],Json(v)).into_response(),Err(e)=>fout(StatusCode::BAD_REQUEST,e)}
        }
        (Method::POST,"/native/windy/clusters") => {
            let Ok(Json(a))=Json::<windy_webcams::ClusterInput>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let epoch=screen_lock::epoch();let permit=||screen_lock::permitted(true,epoch)&&verified_work_owner(&a.account);
            match windy_webcams::clusters(&a.account,a.bbox(),&permit).await{Ok(v) if permit()=>([(header::CACHE_CONTROL,"no-store")],Json(v)).into_response(),Ok(_)=>StatusCode::FORBIDDEN.into_response(),Err(e)=>fout(StatusCode::BAD_REQUEST,e)}
        }
        (Method::POST,"/native/windy/detail") => {
            let Ok(Json(a))=Json::<windy_webcams::DetailInput>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let epoch=screen_lock::epoch();let permit=||screen_lock::permitted(true,epoch)&&verified_work_owner(&a.account);
            match windy_webcams::detail(&a.account,&a.id,a.vernieuw,&permit).await{Ok(v) if permit()=>([(header::CACHE_CONTROL,"no-store")],Json(v)).into_response(),Ok(_)=>StatusCode::FORBIDDEN.into_response(),Err(e)=>fout(StatusCode::BAD_REQUEST,e)}
        }
        (Method::POST,"/native/werkroute-kaart") => {
            let Ok(Json(a))=Json::<route_monitor::WerkrouteKnopVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            // Explicit local toolbar action; no Phonic session, no browser
            // start coordinate, and only the single permitted MapKit route.
            let epoch=screen_lock::epoch();if !screen_lock::permitted(true,epoch){return StatusCode::LOCKED.into_response()}
            let route=tokio::time::timeout(std::time::Duration::from_secs(45),route_monitor::werkroute_kaart_lokaal(&a.account,a.adres)).await;
            if !screen_lock::permitted(true,epoch)||!verified_work_owner(&a.account){return StatusCode::LOCKED.into_response()}
            let output=match route{Ok(Ok(r))=>json!({"beschikbaar":true,"lijn":r.lijn,"minuten":r.minuten}),Ok(Err(e))=>json!({"beschikbaar":false,"reden":e}),Err(_)=>json!({"beschikbaar":false,"reden":"Apple Maps kon de werkroute niet op tijd berekenen."})};
            ([(header::CACHE_CONTROL,"no-store")],Json(output)).into_response()
        }
        (Method::POST,"/native/ochtendbriefing/werkroute") => {
            let Ok(Json(a))=Json::<werkafspraken::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            // Owner explicitly opted into a commute check with the morning briefing.
            // Geometry enters only the same local WebView matcher as the map, never speech or persistence.
            let epoch=screen_lock::epoch();if !screen_lock::permitted(true,epoch){return StatusCode::LOCKED.into_response()}
            let route=tokio::time::timeout(std::time::Duration::from_secs(45),route_monitor::werkroute_kaart(&a.account)).await;
            if !screen_lock::permitted(true,epoch)||!verified_work_owner(&a.account){return StatusCode::LOCKED.into_response()}
            let output=match route{Ok(Ok(r))=>json!({"beschikbaar":true,"lijn":r.lijn,"minuten":r.minuten}),_=>json!({"beschikbaar":false})};
            ([(header::CACHE_CONTROL,"no-store")],Json(output)).into_response()
        }
        (Method::GET,"/native/hermes/status") => hermes::status(&gskin.client).await,
        (Method::POST,"/native/hermes/kaart-intentie") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<hermes::KaartIntentie>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};hermes::kaart_intentie(a).await
        }
        (Method::POST,"/native/hermes/vraag") => {
            let Ok(body) = to_bytes(request.into_body(), 1024 * 1024).await else { return StatusCode::PAYLOAD_TOO_LARGE.into_response(); };
            let Ok(invoer) = serde_json::from_slice::<hermes::Invoer>(&body) else { return StatusCode::BAD_REQUEST.into_response(); };
            hermes::vraag(invoer).await
        }
        (Method::POST,"/native/werkafspraken/list") => {
            let Ok(Json(a))=Json::<werkafspraken::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};if !gskin.work_owner(&a.account).await{return StatusCode::FORBIDDEN.into_response()}werkafspraken::list(a)
        }
        (Method::POST,"/native/werkafspraken/confirmed") => {
            let Ok(Json(a))=Json::<werkafspraken::Confirm>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};if !gskin.work_owner(&a.account).await{return StatusCode::FORBIDDEN.into_response()}werkafspraken::confirmed(a)
        }
        (Method::POST,"/native/werkafspraken/migrate") => {
            let Ok(Json(a))=Json::<werkafspraken::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};if !gskin.work_owner(&a.account).await{return StatusCode::FORBIDDEN.into_response()}werkafspraken::migrate(a).await
        }
        (Method::POST,"/native/brein/list") => {
            let Ok(Json(a))=Json::<brain::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};brain::list(a)
        }
        (Method::POST,"/native/brein/change") => {
            let Ok(Json(a))=Json::<brain::Change>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};brain::change(a)
        }
        (Method::POST,"/native/brein/retry") => {
            let Ok(Json(a))=Json::<brain::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};brain::retry(a)
        }
        (Method::POST,"/native/brein/dictation") => {
            let Ok(Json(a))=Json::<phonic::Dictation>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::dictation(a)
        }
        (Method::POST,"/native/phonic-remote/dashboard") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<remote_sam::dashboard::Permission>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};remote_sam::dashboard::permission(a,&gskin).await
        }
        (Method::GET,"/native/phonic-remote/diagnostics") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}remote_sam::diagnostics()
        }
        (Method::POST,"/native/phonic-remote/config") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<remote_sam::Config>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};remote_sam::configure(a)
        }
        (Method::POST,"/native/phonic-remote/live-grant-status") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<work_web_bridge::LiveGrantAccount>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};work_web_bridge::live_grant_status(a).await
        }
        (Method::POST,"/native/phonic-remote/live-grant") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<work_web_bridge::LiveGrantChange>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};work_web_bridge::live_grant_change(a).await
        }
        (Method::POST,"/native/phonic-remote/pair") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<remote_sam::Pair>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};remote_sam::pair(a)
        }
        (Method::POST,"/native/ov-metadata") => {
            if gskin.sessie().await.lock().await.is_empty()||crate::screen_lock::locked(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<ov_metadata::Vraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};ov_metadata::metadata(a).await
        }
        (Method::GET,"/native/kaart-vluchtroute") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Query(a))=Query::<kaart_data::VluchtVraag>::try_from_uri(request.uri()) else{return StatusCode::BAD_REQUEST.into_response()};kaart_data::vlucht_route(&gskin.client,a).await
        }
        (Method::GET,"/native/kaart-laag") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Query(a))=Query::<kaart_data::Vraag>::try_from_uri(request.uri()) else{return StatusCode::BAD_REQUEST.into_response()};kaart_data::haal(&gskin.client,a).await
        }
        (Method::GET,"/native/weer") => {
            let Ok(Query(a))=Query::<weer::WeerQuery>::try_from_uri(request.uri()) else{return StatusCode::BAD_REQUEST.into_response()};weer::haal(&gskin.client,a).await
        }
        (Method::POST,"/native/kaart-plaats") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<route_monitor::KaartPlaatsVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};route_monitor::map_public_place(a).await
        }
        (Method::GET,"/native/route-location") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            route_monitor::location(request.uri().query()==Some("direct=1")).await
        }
        (Method::POST,"/native/route-eta") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<route_monitor::EtaVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();let owner=VERIFIED_WORK_OWNER.lock().ok().and_then(|o|o.as_ref().filter(|(hash,_)|hash==&cookie_fingerprint(&cookie)).map(|(_,a)|a.clone()));let Some(owner)=owner else{return StatusCode::FORBIDDEN.into_response()};let _job=office::begin(&owner,"route");route_monitor::eta(a,&owner).await
        }
        (Method::GET,"/native/werkrit-schema") => {
            let Ok(Query(a))=Query::<brain::Account>::try_from_uri(request.uri()) else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            match werkrit_schema::lees(&a.account){Ok(stand)=>([(header::CACHE_CONTROL,"no-store")],Json(stand)).into_response(),Err(_)=>StatusCode::SERVICE_UNAVAILABLE.into_response()}
        }
        (Method::POST,"/native/werkrit-schema") => {
            let Ok(Json(a))=Json::<werkrit_schema::WerkritVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            match werkrit_schema::bewaar(&a.account,a.schema){Ok(stand)=>([(header::CACHE_CONTROL,"no-store")],Json(stand)).into_response(),Err(_)=>StatusCode::SERVICE_UNAVAILABLE.into_response()}
        }
        (Method::GET,"/native/werkrit/adres") => {
            let cookie=gskin.sessie().await.lock().await.clone();let owner=VERIFIED_WORK_OWNER.lock().ok().and_then(|o|o.as_ref().filter(|(hash,_)|hash==&cookie_fingerprint(&cookie)).map(|(_,a)|a.clone()));
            let Some(owner)=owner else{return StatusCode::FORBIDDEN.into_response()};route_monitor::bestaand_werkadres(&owner)
        }
        (Method::POST,"/native/phonic/import-daily-history") => {
            let Ok(Json(a))=Json::<phonic::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}phonic::import_daily_history(a)
        }
        (Method::POST,"/native/phonic/register-top-up") => {
            let Ok(Json(a))=Json::<phonic::RegisterTopup>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::register_topup(a)
        }
        (Method::POST,"/native/phonic/daily-budget-policy") => {
            let Ok(Json(a))=Json::<phonic::DailyBudgetPolicy>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::daily_budget_policy(a)
        }
        (Method::GET,"/native/phonic/status") => {
            let Ok(Query(a))=Query::<phonic::Account>::try_from_uri(request.uri()) else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();
            if !work_owner_matches(&cookie,&a.account){return (StatusCode::FORBIDDEN,Json(json!({"error":"De lokale accountkoppeling is nog niet bevestigd."}))).into_response()}
            phonic::status(a)
        }
        (Method::POST,"/native/afval/agenda") => {
            let cookie=gskin.sessie().await.lock().await.clone();
            if cookie.is_empty(){return StatusCode::UNAUTHORIZED.into_response();}
            match gskin.auth(&cookie).await {Ok((true,headers))=>gskin.vernieuw(&cookie,&headers).await,_=>return StatusCode::UNAUTHORIZED.into_response()}
            let Ok(Json(invoer))=Json::<hvc::Invoer>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            hvc::agenda(invoer).await
        }
        (Method::GET,"/native/phonic/meter") => phonic::meter(),
        (Method::POST,"/native/phonic/calibrate") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            tokio::task::spawn_blocking(phonic::calibrate).await.unwrap_or_else(|_|StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        (Method::POST,"/native/phonic/test-output") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            tokio::task::spawn_blocking(phonic::test_output).await.unwrap_or_else(|_|StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        (Method::GET,"/native/phonic/audio-diagnostics") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            tokio::task::spawn_blocking(phonic::audio_diagnostics).await.unwrap_or_else(|_|StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        (Method::POST,"/native/phonic/unlock") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            tokio::task::spawn_blocking(move||phonic::unlock(a)).await.unwrap_or_else(|_|StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        (Method::POST,"/native/phonic/credentials") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Credentials>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            tokio::task::spawn_blocking(move||phonic::credentials(a)).await.unwrap_or_else(|_|StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        (Method::POST,"/native/phonic/voices") => {
            let Ok(Json(a))=Json::<phonic::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::voices(a,&gskin.client).await
        }
        (Method::POST,"/native/phonic/wake") => {
            let Ok(Json(a))=Json::<phonic::Wake>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::wake(a)
        }
        (Method::POST,"/native/phonic/test-connection") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Start>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::test_connection(a).await
        }
        (Method::POST,"/native/phonic/greeting") => {
            let Ok(Json(a))=Json::<phonic::Start>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            phonic::greeting(a).await
        }
        (Method::POST,"/native/phonic/melding") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Melding>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::melding(a).await
        }
        (Method::POST,"/native/phonic/cancel-melding") => {
            let Ok(Json(a))=Json::<phonic::MeldingStop>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::cancel_melding(a)
        }
        (Method::POST,"/native/phonic/voice-preview") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::VoicePreview>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::direct_voice_preview(a).await
        }
        (Method::POST,"/native/phonic/cancel-voice-preview") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Account>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::cancel_voice_preview(a)
        }
        (Method::POST,"/native/phonic/test-voice") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Start>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::test_voice(a,false).await
        }
        (Method::POST,"/native/phonic/test-voice-generated") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::Start>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::test_voice(a,true).await
        }
        (Method::POST,"/native/fish-realtime") => {
            let Ok(Json(a))=Json::<fish_realtime::Request>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();let Some(generation)=work_owner_generation(&cookie,&a.account)else{return StatusCode::FORBIDDEN.into_response()};if screen_lock::locked(){return StatusCode::FORBIDDEN.into_response()}
            fish_realtime::handle(a,generation).await
        }
        (Method::POST,"/native/phonic/start") => {
            let Ok(Json(a))=Json::<phonic::Start>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            if a.explicit_notes_call(){let cookie=gskin.sessie().await.lock().await.clone();if let Some(owner)=gskin.notes_owner(&cookie).filter(|o|o==&a.account.trim().to_ascii_lowercase()){gskin.ensure_notes_ready(&owner,&cookie).await;}}
            phonic::start(a)
        }
        (Method::POST,"/native/phonic/hue") => {
            let Ok(Json(a))=Json::<HueStemVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();
            if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response();}
            let Some(permit)=hue_voice::take(&a.account,&a.id) else{return Json(json!({"beschikbaar":false,"reden":"Er is geen geldige, actuele opdracht."})).into_response()};
            let Some(hue)=gskin.lees_thuis_hue().filter(|h|h.eigenaar.as_deref()==Some(a.account.trim().to_ascii_lowercase().as_str())) else{return Json(json!({"beschikbaar":false,"reden":"De twee Hue-lampen zijn niet gekoppeld aan dit account. Open de Thuis-instellingen."})).into_response()};
            let result=hue_bedien_voice(&hue,&permit,||gskin.lees_thuis_hue().as_ref()==Some(&hue)).await;
            *gskin.thuis_cache.lock().await=None;
            Json(result).into_response()
        }
        (Method::POST,"/native/phonic/notes-export") => {
            let Ok(Json(a))=Json::<HueStemVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();let epoch=screen_lock::epoch();
            if !work_owner_matches(&cookie,&a.account)||!screen_lock::permitted(true,epoch)||a.id.len()<10||a.id.len()>200||!a.id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-'){return StatusCode::FORBIDDEN.into_response()}
            let Some(package)=gskin.notes_package(&a.account).await else{return fout(StatusCode::FORBIDDEN,"Koppel eerst je eigen Google Drive-map.")};let Ok(mut url)=gskin.backend.join("/api/focus-notities")else{return StatusCode::BAD_GATEWAY.into_response()};url.query_pairs_mut().append_pair("id",&a.id).append_pair("pdf","1");
            let Ok(r)=gskin.client.get(url).header(header::COOKIE,&cookie).header("x-focus-notes-grant",package).header(header::ACCEPT,"application/pdf").timeout(Duration::from_secs(40)).send().await else{return fout(StatusCode::SERVICE_UNAVAILABLE,"Google kon de PDF niet exporteren.")};
            if !r.status().is_success(){let status=r.status();return fout(if matches!(status.as_u16(),401|403){StatusCode::FORBIDDEN}else if status.as_u16()==413{StatusCode::PAYLOAD_TOO_LARGE}else{StatusCode::BAD_GATEWAY},"Google kon deze memo niet als PDF bevestigen. Controleer de Google Docs-koppeling.")}
            let Some((bytes,name))=memo_pdf::download(r).await else{return fout(StatusCode::BAD_GATEWAY,"Google gaf geen volledige geldige PDF.")};let latest=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&latest,&a.account)||!screen_lock::permitted(true,epoch){return StatusCode::FORBIDDEN.into_response()}
            let Ok(directory)=gskin.app.path().download_dir()else{return fout(StatusCode::SERVICE_UNAVAILABLE,"De Downloads-map is niet beschikbaar.")};let owner=a.account;
            let result=tokio::task::spawn_blocking(move||memo_pdf::save(&directory,&bytes,&name,||verified_work_owner(&owner)&&screen_lock::permitted(true,epoch))).await;
            match result{Ok(Ok(filename))=>Json(json!({"ok":true,"filename":filename})).into_response(),_=>fout(StatusCode::SERVICE_UNAVAILABLE,"De PDF kon niet veilig in Downloads worden opgeslagen.")}
        }
        (Method::POST,"/native/phonic/notes-receipt-ack") => {
            let Ok(Json(a))=Json::<HueStemVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account)||screen_lock::locked(){return StatusCode::FORBIDDEN.into_response()}Json(json!({"ok":memo_receipt::ack(&a.account,&a.id)})).into_response()
        }
        (Method::POST,"/native/phonic/rebase-design") => {
            #[derive(Deserialize)]#[serde(deny_unknown_fields)]struct RebaseRequest{account:String,reference:String}
            let Ok(Json(a))=Json::<RebaseRequest>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();let Some(original_owner)=work_owner_generation(&cookie,&a.account)else{return StatusCode::FORBIDDEN.into_response()};let epoch=screen_lock::epoch();let original_cancel=notes_voice::cancel_generation();
            if phonic::actief()||!screen_lock::permitted(true,epoch)||!phonic::notes_background_ok(&a.account){return fout(StatusCode::FORBIDDEN,"Rond het gesprek af en ontgrendel Focus.")}
            let Some((_root,_operation,id,historical_revision,_scope))=assignment_register::current_base_target(&a.account,&a.reference)else{return fout(StatusCode::CONFLICT,"Deze opdracht kan niet veilig op de huidige memo worden hervat.")};
            gskin.ensure_notes_ready(&a.account,&cookie).await;let Some(package)=gskin.notes_package(&a.account).await else{return fout(StatusCode::FORBIDDEN,"De Google Docs-koppeling is niet bevestigd.")};
            let Ok(cookie)=gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,true).await else{return StatusCode::FORBIDDEN.into_response()};
            let Ok(mut url)=gskin.backend.join("/api/focus-notities")else{return StatusCode::BAD_GATEWAY.into_response()};url.query_pairs_mut().append_pair("id",&id);
            let Ok(r)=gskin.client.get(url).header(header::COOKIE,&cookie).header("x-focus-notes-grant",&package).timeout(Duration::from_secs(20)).send().await else{return fout(StatusCode::SERVICE_UNAVAILABLE,"De huidige memo is tijdelijk niet bereikbaar. Er is niets gewijzigd.")};
            if !r.status().is_success(){return fout(if r.status().as_u16()==429{StatusCode::TOO_MANY_REQUESTS}else{StatusCode::BAD_GATEWAY},"De huidige Google-memo kon niet worden bevestigd. Er is niets gewijzigd.")}
            let Ok(data)=r.json::<Value>().await else{return fout(StatusCode::BAD_GATEWAY,"De huidige memo kon niet worden gelezen.")};let doc=&data["document"];
            let Some(revision)=doc["revisionId"].as_str().filter(|v|!v.is_empty()&&v.len()<=300&&*v!=historical_revision)else{return fout(StatusCode::CONFLICT,"Geen nieuwe bevestigde huidige revisie. Er is niets gewijzigd.")};
            if doc["id"]!=id{return fout(StatusCode::CONFLICT,"De gekoppelde memo komt niet overeen.")}
            let Some(digest)=current_memo_digest(doc)else{return fout(StatusCode::CONFLICT,"Ik kan de volledige huidige memo niet veilig bevestigen. Er is niets gewijzigd.")};
            if phonic::actief()||gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,true).await.is_err(){return StatusCode::FORBIDDEN.into_response()}
            let Some((_root,_operation))=assignment_register::authorize_current_base(&a.account,&a.reference,&id,revision,&digest)else{return fout(StatusCode::CONFLICT,"Dezelfde opdracht kon niet veilig worden hervat. Er is niets gewijzigd.")};
            crate::office::log_event(&a.account,"sam","redesign_current_base_approved","Huidige memoversie bevestigd","Exact dezelfde geregistreerde memo en huidige providerrevisie zijn als nieuwe, expliciet goedgekeurde basis vastgelegd; geen Google-mutatie uitgevoerd.",false);
            phonic::ensure_research_continuation_worker(&a.account);Json(json!({"ok":true,"reference":a.reference,"status":"queued"})).into_response()
        }
        (Method::POST,"/native/phonic/notes") => {
            let Ok(Json(a))=Json::<HueStemVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};let mut cookie=gskin.sessie().await.lock().await.clone();let Some(original_owner)=work_owner_generation(&cookie,&a.account)else{return StatusCode::FORBIDDEN.into_response()};let original_cancel=notes_voice::cancel_generation();
            let (job,epoch,turn,background)=if let Some((job,epoch,turn))=notes_voice::take(&a.account,&a.id){(job,epoch,turn,false)}else if let Some((job,epoch))=notes_voice::take_background(&a.account,&a.id){(job,epoch,0,true)}else{crate::office::log_event(&a.account,"sam","notes_prepare_token_unavailable","Memo-opdracht nog niet gestart","De geautoriseerde lokale token kon niet worden ontvangen; geen providermutatie.",true);return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Geen actuele bevestigde notitieopdracht; de eerder geautoriseerde opdracht blijft bewaard."})).into_response()};
            let (mut job,request_id,retrying)=match job{notes_voice::Job::Retry{request_id,job}=>(*job,request_id,true),job=>(job,a.id.clone(),false)};
            let failure=|reason:&str|Json(json!({"beschikbaar":false,"reden":reason})).into_response();
            let mut central_operation=match memo_operation::Lease::begin(&a.account,&request_id,&job){Ok(v)=>v,Err(reason)=>{crate::office::log_event(&a.account,"sam","notes_prepare_operation_rejected","Memo-opdracht nog niet gestart","De centrale identieke memo-bewerking kon niet worden bevestigd; geen providermutatie.",true);return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":reason})).into_response()}};
            if matches!(&job,notes_voice::Job::Editorial{..})&&central_operation.is_none(){return failure("Ik kon de oorspronkelijke geregistreerde revisie niet veilig bevestigen. Er is niets gewijzigd.")}
            let retry_attempt=match memo_retry::begin(&a.account,&request_id,&job,background,retrying,central_operation.is_some()){Ok(attempt)=>attempt,Err(_)=>return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Ik kon de eerdere opdracht niet veilig bewaren of herhalen. Er is niets opgeslagen."})).into_response()};
            if retry_attempt.as_ref().is_some_and(|a|a.resumed())&&central_operation.as_ref().is_some_and(|op|!op.resume_proven_prewrite()){return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"De eerdere voorbereiding kon niet veilig worden hervat. Er is niets opgeslagen."})).into_response()}
            let authoring=matches!(&job,notes_voice::Job::Create{authoring:true,..});if authoring&&(!background||central_operation.is_none()){return failure("De auteursfase vereist dezelfde expliciet geautoriseerde bronopdracht. Er is niets opgeslagen.")}let authorized_partial=!authoring&&central_operation.as_ref().is_some_and(|op|op.authorized_partial());
            let Some(package)=gskin.notes_package(&a.account).await else{return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"De gekoppelde Google Drive-map kon niet worden bevestigd. De eerdere memo-opdracht blijft bewaard; er is niets opgeslagen."})).into_response()};
            let refresh=|current:String,previous:&mut String|{if *previous!=current{crate::office::log_event(&a.account,"sam","notes_session_refreshed","Bevestigde Focus-sessie vernieuwd","Dezelfde geverifieerde eigenaar en mapmachtiging bleven geldig.",false);}*previous=current;};
            match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
            let memo_instruction=match &job{notes_voice::Job::Create{title,..}=>Some(format!("Maak memo: {title}")),notes_voice::Job::Replace{title,..}=>Some(format!("Vervang bestaande memo: {title}")),notes_voice::Job::Edit{..}=>Some("Bewerk de bevestigde bestaande memo".into()),notes_voice::Job::Editorial{design_only:true,..}=>Some("Herontwerp de geregistreerde bestaande memo volgens de bevestigde opdracht".into()),notes_voice::Job::Editorial{..}=>Some("Bewerk de geregistreerde bestaande memo volgens de bevestigde opdracht".into()),_=>None};
            let mut assignment=if let Some(instruction)=memo_instruction{match assignment_action::Trace::begin(&a.account,"native","memo",&instruction,&request_id,retrying||central_operation.is_some(),background){Some(trace)=>Some(trace),None=>return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"De opdracht kon niet veilig worden geregistreerd. Er is niets opgeslagen."})).into_response()}}else{None};
            crate::office::log_event(&a.account,"sam","notes_prepare_started","Bevestigde notitieopdracht","Lokale notitieopdracht wordt voorbereid vóór een providermutatie.",false);
            let Ok(url)=gskin.backend.join("/api/focus-notities")else{return failure("Google Notities is niet bereikbaar.")};
            // Editorial revisions read the actual existing provider document
            // under the exact immutable registry receipt. Only the user's
            // current confirmed correction may drive the local editor.
            let mut editorial_date:Option<String>=None;let mut editorial_style:Option<Value>=None;let mut editorial_research=false;let mut redesign=false;let mut recipe_columns=false;let mut approved_current_base:Option<(String,String,String)>=None;let mut redesign_original:Option<(String,String,Vec<Value>,String,bool,String,Option<Value>)>=None;
            if let notes_voice::Job::Editorial{assignment_ref,known,scope,design_only}=&job{
                redesign=*design_only;
                let (reference,known,scope)=(assignment_ref.clone(),known.clone(),scope.clone());
                if crate::assignment_register::verified_memo_artifact(&a.account,&reference).as_ref()!=Some(&known){if redesign{return redesign_read_failure(&a.account,assignment.as_mut(),"redesign_prior_receipt_mismatch",false)}return failure("Ik kon de gekoppelde memo niet veilig bevestigen. Er is niets gewijzigd.")}
                let mut read=url.clone();read.query_pairs_mut().append_pair("id",&known.0);
                let Ok(r)=gskin.client.get(read).header(header::COOKIE,&cookie).header("x-focus-notes-grant",&package).timeout(Duration::from_secs(20)).send().await else{if redesign{return redesign_read_failure(&a.account,assignment.as_mut(),"redesign_provider_transport",true)}return failure("Ik kon de bestaande memo niet openen. Er is niets gewijzigd.")};
                if !r.status().is_success(){if redesign{let (code,retry)=redesign_read_http(r.status().as_u16());return redesign_read_failure(&a.account,assignment.as_mut(),code,retry)}return failure("Google kon de gekoppelde memo niet bevestigen. Er is niets gewijzigd.")}
                let Ok(data)=r.json::<Value>().await else{if redesign{return redesign_read_failure(&a.account,assignment.as_mut(),"redesign_provider_response_invalid",false)}return failure("De bestaande memo kon niet worden gecontroleerd.")};let doc=&data["document"];
                let registered=crate::assignment_register::verified_memo_artifact(&a.account,&reference);
                approved_current_base=if redesign{assignment_register::effective_revision_base(&a.account,&request_id)}else{None};
                if let Some(base)=approved_current_base.as_ref(){
                    if registered.as_ref()!=Some(&known)||base.0!=known.0||!current_memo_matches(base,doc){return redesign_read_failure(&a.account,assignment.as_mut(),"redesign_document_revision_mismatch",false)}
                }else{if redesign{if let Some(code)=redesign_read_issue(&known,registered.as_ref(),doc){return redesign_read_failure(&a.account,assignment.as_mut(),code,false)}}
                    if !assignment_memo_target_matches(Some(&known),registered.as_ref(),doc){return failure("De bestaande memo is gewijzigd of niet bevestigd. Ik wijzig haar niet.")}}
                let Some(all)=doc["blocks"].as_array().filter(|v|v.len()>4&&v[0]["kind"]=="title"&&v[1]["kind"]=="subtitle"&&v[2]["kind"]=="date"&&v[3]["kind"]=="divider")else{return failure("De bestaande memo heeft geen veilig te bewerken structuur. Er is niets gewijzigd.")};
                let (Some(old_title),Some(old_subtitle),Some(old_date))=(doc["title"].as_str(),all[1]["text"].as_str(),all[2]["text"].as_str())else{return failure("De oorspronkelijke memogegevens ontbreken.")};
                let prior_style=doc.get("designSpecApplied").filter(|s|memo_design::valid_spec(s)).cloned();if !redesign&&prior_style.is_none(){return failure("Ik kan de bestaande vormgeving niet veilig behouden. Er is niets gewijzigd.")}
                if all[0]["text"]!=old_title||!memo_quality::valid_date_block(&all[2]){return failure("De oorspronkelijke memotitel of datum is niet bevestigd.")}
                match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                recipe_columns=redesign&&notes_voice::recipe_columns_requested(&scope);
                if doc.get("recipeColumns").is_some(){return failure("Deze bestaande tabel kan Focus niet opnieuw herstructureren. De memo blijft ongewijzigd.")}
                if recipe_columns&&(prior_style.as_ref().is_none_or(|s|s["version"]!=2||s["layout"]!="stack"||s["detailTreatment"]!="readableSteps")||notes_voice::recipe_column_bounds(&all[4..]).is_none()||!doc["contentWidthPt"].as_u64().is_some_and(|w|(320..=600).contains(&w))){return failure("De bestaande receptonderdelen, leesbare stijl en papierbreedte voor twee kolommen zijn niet exact bevestigd. De memo blijft ongewijzigd.")}
                let (new_title,new_subtitle,new_blocks,style)=if redesign{
                    let mut blocks=all[4..].to_vec();let mut photo_verified=false;
                    let need_intro=!recipe_columns&&notes_voice::redesign_intro_requested(&scope)&&!notes_voice::redesign_has_intro(&blocks);
                    let designer=if need_intro{
                        let Some((writer,designer))=assignment.as_mut().and_then(|a|a.plan_redesign_intro())else{return failure("De schrijf- en vormgevingsopdracht kon niet veilig worden geregistreerd.")};
                        let lead=memo_writer::prepare_redesign_intro(&a.account,old_title,&blocks,&scope,if background{35}else{3}).await;
                        let Some(lead)=lead.filter(|v|notes_voice::redesign_intro_valid(old_title,&blocks,&scope,v))else{
                            if assignment.as_mut().is_some_and(|a|a.queue_redesign_intro_retry(&writer)){return Json(json!({"beschikbaar":false,"status":"team_continues","reden":"Writney werkt aan de inleiding; de bestaande memo is nog ongewijzigd."})).into_response()}
                            return failure("Writney kon de gevraagde inleiding niet uit de bestaande bevestigde inhoud schrijven. De memo blijft ongewijzigd.")
                        };
                        match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                        if !assignment.as_ref().is_some_and(|a|a.finish_redesign_intro(&writer,&designer)){return failure("De inleiding kon niet veilig aan het vormgevingsteam worden overgedragen. Er is niets gewijzigd.")}
                        blocks.insert(0,lead);designer
                    }else{let Some(designer)=assignment.as_mut().and_then(|a|a.plan_redesign_quality())else{return failure("De vormgevingsopdracht kon niet veilig worden geregistreerd.")};designer};
                    let media=notes_voice::redesign_media_context(old_title,&blocks,&scope);
                    let prepared=if recipe_columns{
                        // Exact explicit geometry, no further design or photo
                        // decisions and no unnecessary local model rewrite.
                        let style=prior_style.clone().unwrap();let photo=if blocks.iter().any(|b|b["kind"]=="image"){memo_design::PhotoRecommendation::Bestaand}else{memo_design::PhotoRecommendation::Geen};
                        crate::office::log_event(&a.account,"designer","design_recipe_columns_prepared","Recept in twee kolommen voorbereid","De expliciete plaatsing gebruikt dezelfde bevestigde stijl, ingrediënten links en bereidingsstappen rechts; geen tekst of mediamutatie.",false);
                        Some(memo_design::PreparedDesign{style,photo})
                    }else{memo_design::prepare_redesign(&a.account,old_title,old_subtitle,&blocks,old_date.starts_with("Onderzocht op "),prior_style.as_ref(),&scope,media.as_ref().map(|m|m.subject.as_str()),if background{24}else{3}).await};
                    let Some(plan)=prepared else{if let Some(trace)=assignment.as_mut(){trace.design_result(&designer,false,false);}return failure("Ik kon het gevraagde nieuwe ontwerp niet veilig bevestigen. Je bestaande memo blijft ongewijzigd.")};
                    match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                    if let memo_design::PhotoRecommendation::Zoeken(subject)=&plan.photo{
                        let Some(ctx)=media.as_ref().filter(|m|m.subject.eq_ignore_ascii_case(subject))else{return failure("Ik kon geen veilige openbare beeldbron bevestigen. Er is niets gewijzigd.")};
                        let Some(verified)=public_info::design_media(&a.account,&ctx.subject,&ctx.source_url,ctx.recipe_variant.as_deref()).await else{return failure("Ik vond geen bevestigd passend, gelicentieerd beeld. De bestaande memo blijft ongewijzigd.")};
                        match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                        if !notes_voice::apply_designer_photo_at(&mut blocks,&verified,&plan.style){return failure("De beeldbron kon niet veilig worden toegevoegd. Er is niets gewijzigd.")}photo_verified=true;
                    }
                    if notes_voice::redesign_photo_requested(&scope)&&!blocks.iter().any(|b|b["kind"]=="image"){if let Some(trace)=assignment.as_mut(){trace.design_result(&designer,false,false);}return failure("Ik kon de gevraagde foto niet uit een veilige bevestigde, gelicentieerde bron toevoegen. De bestaande memo blijft ongewijzigd.")}
                    if !recipe_columns&&!notes_voice::redesign_existing_photo(&mut blocks,&scope,&plan.style,doc["contentWidthPt"].as_u64()){if let Some(trace)=assignment.as_mut(){trace.design_result(&designer,false,false);}return failure("Ik kon de werkelijke papierbreedte, beeldverhouding of bestaande bronvermelding niet veilig bevestigen. Je memo blijft ongewijzigd.")}
                    if !memo_design::media_review(&a.account,&plan.photo,&blocks){return failure("De uiteindelijke vormgeving kon niet veilig worden bevestigd. Er is niets gewijzigd.")}
                    if let Some(trace)=assignment.as_mut(){trace.design_result(&designer,true,false);}
                    redesign_original=Some((old_title.into(),old_subtitle.into(),all[4..].to_vec(),scope.clone(),photo_verified,old_date.into(),prior_style.clone()));
                    (old_title.into(),old_subtitle.into(),blocks,plan.style)
                }else{
                    let Some(writer)=assignment.as_mut().and_then(|a|a.plan_editorial_quality())else{return failure("De redactionele opdracht kon niet veilig worden geregistreerd.")};
                    let result=memo_writer::prepare_editorial(&a.account,&scope,old_title,old_subtitle,&all[4..],if background{20}else{3}).await;
                    if let Some(trace)=assignment.as_mut(){trace.writing_result(&writer,result.is_some(),false);}
                    let Some((title,subtitle,blocks))=result else{return failure("De gevraagde tekstwijziging kon niet veilig worden bevestigd. Je bestaande memo blijft ongewijzigd.")};
                    (title,subtitle,blocks,prior_style.clone().unwrap())
                };
                match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                editorial_date=Some(old_date.into());editorial_style=Some(style);editorial_research=old_date.starts_with("Onderzocht op ");
                let reminder=notes_voice::label(&new_title,&new_title);
                job=notes_voice::Job::Replace{target_title:String::new(),known:Some(known),assignment_ref:Some(reference),title:new_title,label:reminder,subtitle:new_subtitle,blocks:new_blocks,research_at:None,media_context:None};
            }
            let editorial=editorial_date.is_some();
            // Designer receives only already-authorized local memo blocks and
            // chooses a flexible visual spec. Keep within the existing request
            // deadline: detached creates can use more local analysis time.
            let media_context=match &job{notes_voice::Job::Create{media_context,..}|notes_voice::Job::Replace{media_context,..}=>media_context.clone(),_=>None};let public_subject=media_context.as_ref().map(|m|m.subject.as_str());
            let quality_waived=retry_attempt.as_ref().is_some_and(|attempt|attempt.quality_accepted());if authoring&&quality_waived{return failure("Een nieuw geschreven advies vereist onafhankelijke kwaliteitscontrole. Er is niets opgeslagen.")}
            let qa_baseline=match &job{notes_voice::Job::Create{title,subtitle,blocks,research_at,..}|notes_voice::Job::Replace{title,subtitle,blocks,research_at,..} if editorial||memo_quality::eligible(title,subtitle,blocks,research_at.is_some())=>Some((title.clone(),subtitle.clone(),blocks.clone(),editorial_research||research_at.is_some())),_=>None};
            let quality_required=qa_baseline.is_some()&&assignment.as_ref().is_some_and(|a|a.needs_quality(true));
            // Detached, explicitly bound fresh research memos get realistic
            // local specialist budgets; ordinary interactive notes keep
            // their existing short latency limits.
            let deep_memo=background&&central_operation.is_some()&&matches!(&job,notes_voice::Job::Create{research_at:Some(_),..});
            if authoring&&!quality_required{return failure("De onafhankelijke controle ontbreekt. Er is niets opgeslagen.")}let writer_eligible=!editorial&&!quality_waived&&(authoring||qa_baseline.as_ref().is_some_and(|(_,sub,blocks,_)|memo_writer::eligible(sub,blocks)));
            if !editorial&&quality_required&&!quality_waived&&!assignment.as_mut().is_some_and(|a|a.plan_quality(writer_eligible)){return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"De kwaliteitsopdracht kon niet veilig worden gepland. Er is niets opgeslagen."})).into_response()}
            let mut quality_review=None;let mut quality_limited=assignment.as_ref().is_some_and(|a|a.has_limit());
            // A substantive memo goes to Schrijver before Designer. Typed
            // deterministic data, recipe steps, partial findings and sources
            // are excluded; the original evidence is retained on QA failure.
            if let notes_voice::Job::Create{title,subtitle,blocks,research_at,..}|notes_voice::Job::Replace{title,subtitle,blocks,research_at,..}=&mut job{
                if authoring{
                    let Some(question)=assignment.as_ref().and_then(|a|a.quality_instruction())else{return failure("De oorspronkelijke opdracht ontbreekt. Er is niets opgeslagen.")};let Some(writer)=assignment.as_mut().and_then(|a|a.writing_plan())else{return failure("Writney kon niet veilig starten. Er is niets opgeslagen.")};let draft=if let Some(budget)=assignment_register::authoring_product_remaining(&a.account,&request_id){memo_writer::prepare_authoring_checkpointed(&a.account,&request_id,&question,title,blocks,budget).await}else{None};if let Some(trace)=assignment.as_mut(){trace.writing_result(&writer,draft.is_some(),false);}let Some((new_title,verified))=draft else{return failure("Writney heeft nog geen veilig advies geschreven. Het bronbewijs blijft bewaard; er is niets opgeslagen.")};*title=new_title;*blocks=verified;
                    match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                }else if !editorial&&!quality_waived&&memo_writer::eligible(subtitle,blocks){
                    if let Some(writer)=assignment.as_mut().and_then(|a|a.writing_plan()){
                        let writing=memo_writer::prepare(&a.account,title,subtitle,blocks,research_at.is_some(),if deep_memo{210}else if background&&research_at.is_some(){35}else if background{8}else{3}).await;
                        if let Some(trace)=assignment.as_mut(){trace.writing_result(&writer,writing.is_some(),authorized_partial&&writing.is_none());}if authorized_partial&&writing.is_none(){quality_limited=true;}
                        if let Some(verified)=writing{*blocks=verified;}
                        match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                    }
                }
            }
            let designer_assignment=if !editorial&&matches!(&job,notes_voice::Job::Create{..}|notes_voice::Job::Replace{..}){assignment.as_mut().and_then(|a|a.designer())}else{None};
            let design=if let Some(style)=editorial_style{let photo=if matches!(&job,notes_voice::Job::Replace{blocks,..} if blocks.iter().any(|b|b["kind"]=="image")){memo_design::PhotoRecommendation::Bestaand}else{memo_design::PhotoRecommendation::Geen};Some(memo_design::PreparedDesign{style,photo})}else{match (designer_assignment.as_ref(),&job){(Some(_),notes_voice::Job::Create{title,subtitle,blocks,research_at,..})=>memo_design::prepare(&a.account,title,subtitle,blocks,research_at.is_some(),public_subject,if deep_memo{120}else if background{24}else{3}).await,(Some(_),notes_voice::Job::Replace{title,subtitle,blocks,research_at,..})=>memo_design::prepare(&a.account,title,subtitle,blocks,research_at.is_some(),public_subject,if background{8}else{3}).await,_=>None}};
            if let (Some(a),Some(id))=(&mut assignment,&designer_assignment){a.design_result(id,design.is_some(),authorized_partial&&design.is_none());}if authorized_partial&&designer_assignment.is_some()&&design.is_none(){quality_limited=true;}
            match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
            // Designer decides IF a visual adds value. Scout may retrieve only
            // the already-confirmed public topic, never private note content.
            if let (Some(ctx),Some(memo_design::PhotoRecommendation::Zoeken(subject)))=(media_context.as_ref(),design.as_ref().map(|d|&d.photo)){
                if subject.trim().eq_ignore_ascii_case(ctx.subject.trim()){
                    if let Some(media)=public_info::design_media(&a.account,&ctx.subject,&ctx.source_url,ctx.recipe_variant.as_deref()).await{
                        match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                        if let notes_voice::Job::Create{blocks,..}|notes_voice::Job::Replace{blocks,..}=&mut job{if notes_voice::apply_designer_photo_at(blocks,&media,&design.as_ref().unwrap().style){crate::office::log_event(&a.account,"designer","design_media_prepared","Gelicentieerde illustratie voorbereid","Designer koos een bij de openbare bron passende, door Scout gecontroleerde illustratie met bronvermelding.",false);}}
                    }
                }
            }
            match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
            if let Some(plan)=design.as_ref(){if let notes_voice::Job::Create{blocks,..}|notes_voice::Job::Replace{blocks,..}=&mut job{if !memo_design::media_review(&a.account,&plan.photo,blocks){if matches!(plan.photo,memo_design::PhotoRecommendation::Zoeken(_)){if let Some(i)=blocks.iter().position(|b|b["kind"]=="image"){if blocks.get(i+1).is_some_and(|b|b["kind"]=="source"&&b["text"].as_str().is_some_and(|v|v.starts_with("Foto: "))){blocks.drain(i..i+2);}else{return failure("De opmaak van de illustratie kon niet veilig worden bevestigd; er is niets opgeslagen.")}}}else if blocks.iter().any(|b|b["kind"]=="image"){return failure("De opmaak van de illustratie kon niet veilig worden bevestigd; er is niets opgeslagen.")}}}}
            if quality_required&&!quality_waived{
                let Some(trace)=assignment.as_ref()else{return failure("De kwaliteitsopdracht ontbreekt. Er is niets opgeslagen.")};
                let Some(instruction)=trace.quality_instruction()else{return failure("De oorspronkelijke opdracht ontbreekt. Er is niets opgeslagen.")};
                let (approved_title,approved_subtitle,original,research)=qa_baseline.as_ref().unwrap();
                let new_research_memo=*research&&central_operation.is_some()&&matches!(&job,notes_voice::Job::Create{..});
                let prior_limited=(authorized_partial&&trace.quality_previously_limited()&&memo_quality::original_safe(&instruction,approved_title,approved_subtitle,original,*research))||(redesign&&trace.quality_previously_limited()&&redesign_original.as_ref().is_some_and(|(ot,os,ob,scope,photo,_,_)|memo_quality::redesign_manager_content_safe(scope,ot,os,ob,approved_title,approved_subtitle,original,design.as_ref().map(|d|&d.style),*photo)));
                if !prior_limited&&!trace.quality_start(){return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Kwaliteitscontrole kon niet veilig starten. Er is niets opgeslagen."})).into_response()}
                if let notes_voice::Job::Create{title,subtitle,blocks,..}|notes_voice::Job::Replace{title,subtitle,blocks,..}=&mut job{
                    if prior_limited{*blocks=original.clone();quality_limited=true;}else{
                    let mut authored_objections=Vec::new();let mut verdict=if authoring{let review=memo_quality::preflight_authored(&a.account,&request_id,&instruction,approved_title,approved_subtitle,original,title,subtitle,blocks,design.as_ref().map(|d|&d.style),assignment_register::authoring_product_remaining(&a.account,&request_id).unwrap_or(0)).await;if !memo_writer::retain_authoring_review(&a.account,&request_id,&instruction,original,title,blocks,design.as_ref().map(|d|&d.style),&review){return failure("De exacte onafhankelijke auteurscontrole kon niet veilig worden bewaard. Er is niets opgeslagen.")}authored_objections=review.objections;review.verdict}else if let Some((ot,os,ob,scope,photo,date,prior_style))=redesign_original.as_ref(){memo_quality::preflight_redesign(&a.account,scope,ot,os,date,ob,prior_style.as_ref(),title,subtitle,blocks,design.as_ref().map(|d|&d.style),*photo,if background{55}else{3}).await}else{memo_quality::preflight(&a.account,&instruction,approved_title,approved_subtitle,original,title,subtitle,blocks,design.as_ref().map(|d|&d.style),*research,if deep_memo{150}else if background&&new_research_memo{45}else if background{12}else{3}).await};
                    // One real corrective handoff: restore the verified
                    // original body, not invented claims or new web content.
                    if !authoring&&!redesign&&!verdict.passed()&&memo_quality::needs_corrective_review(&verdict,blocks!=original,deep_memo){
                        if blocks!=original{*blocks=original.clone();}
                        verdict=if deep_memo{memo_quality::clarify_preflight(&a.account,&instruction,approved_title,approved_subtitle,original,title,subtitle,blocks,design.as_ref().map(|d|&d.style),*research,&verdict,90).await}else{memo_quality::preflight(&a.account,&instruction,approved_title,approved_subtitle,original,title,subtitle,blocks,design.as_ref().map(|d|&d.style),*research,if background&&new_research_memo{18}else if background{5}else{1}).await};
                    }
                    match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                    if authoring&&!verdict.passed()&&design.is_some()&&!authored_objections.is_empty()&&authored_objections.iter().any(|o|matches!(o.code.as_str(),"opdracht_onvolledig"|"bron_onvoldoende"|"feiten_afwijkend"|"onzekerheid_ontbreekt"|"titel_afwijkend"|"taal_onvoldoende")){
                        if let Some(prefix_len)=blocks.len().checked_sub(original.len()).filter(|n|*n>0&&blocks[*n..]==original[..]){let prior=blocks[..prefix_len].to_vec();if let Some((new_title,revised))=memo_writer::prepare_authoring_correction(&a.account,&request_id,&instruction,title,original,(&prior,&authored_objections),assignment_register::authoring_product_remaining(&a.account,&request_id).unwrap_or(0)).await{*title=new_title;*blocks=revised;match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}let review=memo_quality::preflight_authored(&a.account,&request_id,&instruction,approved_title,approved_subtitle,original,title,subtitle,blocks,design.as_ref().map(|d|&d.style),assignment_register::authoring_product_remaining(&a.account,&request_id).unwrap_or(0)).await;if !memo_writer::retain_authoring_review(&a.account,&request_id,&instruction,original,title,blocks,design.as_ref().map(|d|&d.style),&review){return failure("De onafhankelijke controle van de bewaarde correctie kon niet veilig worden bevestigd. Er is niets opgeslagen.")}verdict=review.verdict;}}
                    }
                    if !verdict.passed(){
                        memo_quality::unresolved(&a.account,&verdict);
                        // An editorial replacement must be the exact
                        // verified requested edit. Do not waive a failed
                        // review or queue a second uncertain mutation.
                        if redesign{
                            let safe=redesign_original.as_ref().is_some_and(|(ot,os,ob,scope,photo,_,_)|memo_quality::redesign_manager_safe(scope,ot,os,ob,title,subtitle,blocks,design.as_ref().map(|d|&d.style),*photo,&verdict));
                            let fallback_code=memo_quality::redesign_fallback_code(&verdict);
                            if safe&&fallback_code.is_some_and(|code|assignment.as_mut().is_some_and(|a|a.redesign_manager_fallback(code,&verdict.codes))){
                                quality_limited=true;
                                crate::office::log_event(&a.account,"kwaliteit","quality_authorized_fallback","Ontwerp door Sam gecontroleerd",if fallback_code==Some("quality_scope_disagreement"){"De onafhankelijke modelcontrole beoordeelde de bestaande titel of bron buiten de vormgevingsscope. Sam bevestigde deterministisch exact behoud van titel, datum, bronblokken en feiten, beperkte toevoegingen en geldige stijl; geen verzonnen onafhankelijke goedkeuring."}else{"De onafhankelijke modelcontrole was niet beschikbaar. Sam controleerde deterministisch de bestaande titel, datum, bronblokken, beperkte toevoegingen en geldige nieuwe stijl; exacte providercontrole blijft verplicht."},true);
                            }else{
                                if assignment.as_mut().is_some_and(|a|a.queue_research_quality_retry()){return Json(json!({"beschikbaar":false,"status":"team_continues","reden":"De eindcontrole wordt door het team vervolgd. Je bestaande memo is nog ongewijzigd."})).into_response()}
                                if assignment.as_mut().is_some_and(|a|a.research_quality_failed_before_write(&verdict.codes)){return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Na de interne correctie kon ik het ontwerp niet veilig bevestigen. De herziening is afgesloten; je bestaande memo is ongewijzigd."})).into_response()}
                                return failure("De eindcontrole van het ontwerp is niet veilig bevestigd. Je bestaande memo blijft ongewijzigd.")
                            }
                        }else if editorial{return failure("De eindcontrole van deze wijziging is niet rond. De bestaande memo blijft ongewijzigd.")}else if authoring{if let Some(trace)=assignment.as_mut(){let _=trace.research_quality_failed_before_write(&verdict.codes);}return failure("Quincy kon het nieuwe advies nog niet bevestigen. Het bronbewijs blijft bewaard; er is niets opgeslagen.")}
                        else{

                        let safe=memo_quality::safe_to_accept(&instruction,approved_title,approved_subtitle,original,*research,&verdict);
                        if safe&&authorized_partial{
                            // The user already approved the best verifiable
                            // memo product. Keep exact source blocks, do not
                            // ask the same choice merely for optional QA.
                            *blocks=original.clone();quality_limited=true;
                            if let Some(trace)=assignment.as_mut(){trace.quality_fallback("quality_unavailable");}
                            crate::office::log_event(&a.account,"kwaliteit","quality_authorized_fallback","Oorspronkelijke memo met beperking","De aantoonbaar geautoriseerde voorlopige memo bevat de oorspronkelijke gecontroleerde bronblokken; onafhankelijke redactionele controle is beperkt, geen verzonnen goedkeuring.",true);
                        }else{
                            if new_research_memo&&assignment.as_mut().is_some_and(|a|a.queue_research_quality_retry()){
                                // Same approved memo root, proven before provider write;
                                // the manager owns the next bounded correction, not Daan.
                                let _=retry_attempt.as_ref().is_some_and(|attempt|attempt.hold_quality(false,false));
                                return Json(json!({"beschikbaar":false,"status":"team_continues","reden":"De kwaliteitscontrole heeft de volgende teampoging ingepland. Er is niets opgeslagen."})).into_response()
                            }
                            if new_research_memo&&assignment.as_mut().is_some_and(|a|a.research_quality_failed_before_write(&verdict.codes)){
                                return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Scout heeft bevindingen bewaard. Na één interne correctie kon ik de memo niet inhoudelijk bevestigen. Ik heb het onderzoek afgesloten en geen document opgeslagen."})).into_response()
                            }
                            let pending=assignment.as_mut().is_some_and(|a|a.quality_pending(false))&&retry_attempt.as_ref().is_some_and(|attempt|attempt.hold_quality(false,safe));
                            let reason=if !pending{"Kwaliteitscontrole is niet bevestigd. Er is niets opgeslagen."}else if safe{"De oorspronkelijke inhoud staat klaar, maar de kwaliteitscontrole is niet rond. Wil je de memo zo opslaan of de opdracht afsluiten?"}else{"Kwaliteitscontrole constateerde een inhoudelijke afwijking. Er is niets opgeslagen. Geef verduidelijking of sluit de opdracht af."};
                            return Json(json!({"beschikbaar":false,"status":if pending{"wacht_op_besluit"}else{"niet_opgeslagen"},"reden":reason})).into_response()
                        }
                        }
                    }else{quality_review=Some(verdict);}
                    }
                }
            }
            let mut replacing_id=None;let (method,mut body,label,reading)=match job{
                notes_voice::Job::Resolve{title}=>(reqwest::Method::POST,json!({"action":"resolve","title":title,"allowTopic":true}),None,true),
                notes_voice::Job::Create{title,label,subtitle,blocks,research_at,..}=>(reqwest::Method::POST,json!({"title":title,"subtitle":subtitle,"blocks":blocks,"researchAt":research_at,"requestId":request_id}),Some(label),false),
                notes_voice::Job::Retry{..}|notes_voice::Job::Editorial{..}=>return failure("Geen volledig voorbereide memo-opdracht."),
                notes_voice::Job::Edit{id,revision,blocks}=>(reqwest::Method::PATCH,json!({"id":id,"revisionId":revision,"blocks":blocks}),None,false),
                notes_voice::Job::Replace{target_title,known,assignment_ref,title,label,subtitle,blocks,research_at,..}=>{
                    if let Some(reference)=assignment_ref.as_deref(){if known.is_none()||crate::assignment_register::verified_memo_artifact(&a.account,reference).as_ref()!=known.as_ref(){return failure("Ik kon de bevestigde memo bij deze opdracht niet veilig koppelen. Er is niets gewijzigd.")}}
                    let request=if let Some((id,_))=known.as_ref(){let mut read=url.clone();read.query_pairs_mut().append_pair("id",id);gskin.client.get(read)}else{gskin.client.post(url.clone()).json(&json!({"action":"resolve","title":target_title}))};let Ok(r)=request.header(header::COOKIE,&cookie).header("x-focus-notes-grant",&package).timeout(Duration::from_secs(20)).send().await else{return failure("De bestaande memo kon niet veilig worden gecontroleerd.")};
                    if !r.status().is_success(){crate::office::log_event(&a.account,"sam","notes_target_resolve_denied","Bestaande memo niet bevestigd","De bestaande memo kon niet uniek worden bevestigd vóór de bewerking.",true);return failure(if assignment_ref.is_some(){"De gekoppelde memo kon bij Google Docs niet bevestigd worden. Er is niets gewijzigd."}else{"Ik kon geen unieke eigen memo met die titel vinden. Open het bestaande document en vraag het opnieuw."})}let Ok(v)=r.json::<Value>().await else{return failure("De bestaande notitie kon niet worden gecontroleerd.")};let d=&v["document"];
                    let (Some(id),Some(revision),Some(actual_title))=(d["id"].as_str(),d["revisionId"].as_str(),d["title"].as_str())else{return failure("Geen bevestigde notitie of revisie.")};
                    let exact_artifact=if let Some(base)=approved_current_base.as_ref(){
                        redesign&&known.as_ref().is_some_and(|target|target.0==base.0)&&assignment_ref.as_deref().is_some_and(|reference|crate::assignment_register::verified_memo_artifact(&a.account,reference).as_ref()==known.as_ref())&&assignment_register::effective_revision_base(&a.account,&request_id).as_ref()==Some(base)&&current_memo_matches(base,d)
                    }else if let Some(reference)=assignment_ref.as_deref(){assignment_memo_target_matches(known.as_ref(),crate::assignment_register::verified_memo_artifact(&a.account,reference).as_ref(),d)}else{notes_voice::same_memo_title(actual_title,&target_title)&&known.as_ref().is_none_or(|(known_id,known_rev)|known_id==id&&known_rev==revision&&actual_title==target_title)};
                    if !exact_artifact{if approved_current_base.is_some(){crate::office::log_event(&a.account,"sam","redesign_current_base_changed","Goedgekeurde huidige versie is gewijzigd","De tweede volledige prewrite-controle kwam niet overeen; geen providermutatie uitgevoerd.",false);let _=assignment.as_mut().is_some_and(|trace|trace.redesign_current_base_changed());return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","code":"redesign_current_base_changed","reden":"De huidige memo is tijdens de voorbereiding gewijzigd of niet exact bevestigd. Ik heb niets opgeslagen."})).into_response()}return failure("De bestaande memo is gewijzigd of niet bevestigd. Ik heb niets vervangen.")}
                    match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
                    replacing_id=Some(id.to_owned());(reqwest::Method::POST,json!({"action":"replace","id":id,"revisionId":revision,"expectedTitle":actual_title,"title":title,"subtitle":subtitle,"blocks":blocks,"researchAt":research_at}),Some(label),false)
                }
            };
            if let Some(style)=design.as_ref(){body["designSpec"]=style.style.clone();}if let Some(date)=editorial_date.as_ref(){body["expectedDate"]=json!(date);}if redesign{body["action"]=json!("redesign");if recipe_columns{body["recipeColumns"]=json!(true);}}
            match gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{Ok(current)=>refresh(current,&mut cookie),Err(code)=>return memo_guard_failure(&a.account,code)}
            if central_operation.as_ref().is_some_and(|op|!op.stage_outbound(&body)){return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Het exacte memo-product kon niet veilig worden vastgelegd vóór verzending. Er is niets opgeslagen."})).into_response()}
            if retry_attempt.as_ref().is_some_and(|attempt|!attempt.dispatch()){return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Ik kon de opdracht niet veilig voor verzending vastleggen. Er is niets opgeslagen."})).into_response()}
            if assignment.as_mut().is_some_and(|a|!a.dispatch()){if let Some(attempt)=retry_attempt.as_ref(){attempt.abort_before_send();}if let Some(trace)=assignment.as_mut(){trace.abort_before_send();}return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"De opdrachtregistratie kon verzending niet bevestigen. Er is niets opgeslagen."})).into_response()}
            if central_operation.as_mut().is_some_and(|op|!op.dispatch()){if let Some(attempt)=retry_attempt.as_ref(){attempt.abort_before_send();}if let Some(trace)=assignment.as_mut(){trace.abort_before_send();}return Json(json!({"beschikbaar":false,"status":"niet_opgeslagen","reden":"Het opdrachtenregister kon de verzending niet veilig vastleggen. Er is niets opgeslagen."})).into_response()}
            crate::office::log_event(&a.account,"sam","notes_write_started","Bevestigde memo-opdracht","De gecontroleerde opdracht wordt nu naar de gekoppelde provider gestuurd.",false);
            let response=gskin.client.request(method,url.clone()).header(header::COOKIE,&cookie).header("x-focus-notes-grant",&package).timeout(Duration::from_secs(46)).json(&body).send().await;
            let decoded=match response{Ok(r)=>{let status=r.status();r.json::<Value>().await.ok().map(|d|(status,d))},Err(_)=>None};
            let (status,data)=if let Some(v)=decoded{v}else{
                crate::office::log_event(&a.account,"sam","notes_receipt_transport_unconfirmed","Google Docs-ontvangst niet leesbaar","De bewerking kan zijn uitgevoerd; geen herhaling van de mutatie.",true);
                if body.get("requestId").is_some()&&body.get("action").is_none(){let mut receipt_query=body.clone();receipt_query["action"]=json!("receipt");let latest=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&latest,&a.account){return failure("De bevestiging wacht; controleer dezelfde memo zonder opnieuw op te slaan.")}let Ok(r)=gskin.client.post(url).header(header::COOKIE,&latest).header("x-focus-notes-grant",&package).timeout(Duration::from_secs(18)).json(&receipt_query).send().await else{memo_design::application(&a.account,design.as_ref().map(|d|&d.style),None);return Json(json!({"beschikbaar":false,"status":"gedeeltelijk","applied":"unknown"})).into_response()};let status=r.status();let Ok(data)=r.json::<Value>().await else{return Json(json!({"beschikbaar":false,"status":"gedeeltelijk","applied":"unknown"})).into_response()};(status,data)}else{memo_design::application(&a.account,design.as_ref().map(|d|&d.style),None);return Json(json!({"beschikbaar":false,"status":"gedeeltelijk","applied":"unknown"})).into_response()}
            };let success=status.is_success();if !success{memo_design::application(&a.account,design.as_ref().map(|d|&d.style),None);if matches!(status.as_u16(),401|403){notes_voice::set_ready(&a.account,false);}let code=data["code"].as_str().unwrap_or("");let stage=match code{"replace_preflight"=>"notes_replace_preflight","replace_batch_unconfirmed"=>"notes_replace_batch_unconfirmed","replace_body_pending"=>"notes_replace_body_pending","replace_rename_pending"=>"notes_replace_rename_pending","replace_confirmation_pending"=>"notes_replace_confirmation_pending","create_file_unconfirmed"=>"notes_create_file_unconfirmed","create_confirmation_pending"=>"notes_create_confirmation_pending","create_batch_unconfirmed"=>"notes_create_batch_unconfirmed",_=>"notes_provider_rejected"};crate::office::log_event(&a.account,"sam",stage,"Google Docs-bewerking niet volledig bevestigd","De vaste providerfase gaf geen volledige bevestiging; geen automatische herhaling.",true);if matches!(code,"replace_batch_unconfirmed"|"replace_body_pending"|"replace_rename_pending"|"replace_confirmation_pending"|"create_file_unconfirmed"|"create_confirmation_pending"|"create_batch_unconfirmed"){let applied=match data["applied"].as_str(){Some("rename")=>"rename",Some("body")=>"body",_=>"unknown"};return Json(json!({"beschikbaar":false,"status":"gedeeltelijk","applied":applied})).into_response()}return failure(data["error"].as_str().filter(|v|v.len()<=250).unwrap_or("Google Docs bevestigde de bewerking niet."))}
            let doc=&data["document"];
            if reading{if let Err(code)=gskin.notes_write_cookie(&a.account,original_owner,original_cancel,epoch,&package,background).await{return memo_guard_failure(&a.account,code)}return Json(notes_voice::resolved(&a.account,turn,doc)).into_response()}
            let (Some(id),Some(title),Some(url))=(doc["id"].as_str().filter(|t|!t.is_empty()),doc["title"].as_str(),doc["url"].as_str())else{crate::office::log_event(&a.account,"sam","notes_receipt_shape_invalid","Google Docs-ontvangst niet geldig","Provider bevestigde HTTP maar niet de verwachte documentstructuur.",true);return failure("Geen bevestigde Google Docs-ID ontvangen.")};
            if url!=format!("https://docs.google.com/document/d/{id}/edit")||replacing_id.as_deref().is_some_and(|expected|expected!=id)||!doc["revisionId"].as_str().is_some_and(|s|!s.is_empty()){crate::office::log_event(&a.account,"sam","notes_receipt_id_invalid","Google Docs-ontvangst niet geldig","Document-ID, revisie of link kwam niet overeen.",true);return failure("Google Docs-link of bestaande notitie kon niet worden bevestigd.")}
            let revision=doc["revisionId"].as_str().unwrap_or("");
            if central_operation.is_some()&&!(if redesign{memo_quality::redesign_receipt_safe(&body,&data)}else{memo_quality::accepted_receipt_safe(&body,&data)}){return Json(json!({"beschikbaar":false,"status":"gedeeltelijk","applied":"unknown","reden":"Google heeft een document-ID teruggegeven, maar de exacte memo kon niet worden bevestigd. Open datzelfde document; sla niets opnieuw op."})).into_response()}
            let central_verified=central_operation.as_mut().map_or(true,|op|op.verified(id,revision));
            if !central_verified{crate::office::log_event(&a.account,"sam","notes_operation_receipt_waiting","Opdrachtontvangst wacht op registratie","De provider heeft de memo bevestigd. De lokale registratie wacht op herstel; er wordt niet opnieuw opgeslagen.",true);}
            let quality_pending=if let Some(prior)=quality_review.as_ref(){let result=memo_quality::postflight(&a.account,&body,&data,prior);if result.passed(){if let Some(trace)=assignment.as_ref(){trace.quality_verified();}false}else{memo_quality::unresolved(&a.account,&result);if authorized_partial&&memo_quality::accepted_receipt_safe(&body,&data){quality_limited=true;if let Some(trace)=assignment.as_mut(){trace.quality_fallback(if result.codes.iter().any(|c|*c=="vormgeving_onvoldoende"){"style_unconfirmed"}else{"quality_unavailable"});}false}else{true}}}else if quality_waived||quality_limited{!memo_quality::accepted_receipt_safe(&body,&data)}else{false};
            let pending_saved=quality_pending&&assignment.as_mut().is_some_and(|trace|trace.quality_pending(true))&&retry_attempt.as_ref().is_some_and(|a|a.hold_quality(true,true));
            if !pending_saved{let pending_resolved=retry_attempt.as_ref().is_some_and(|attempt|if central_operation.is_some(){attempt.confirmed_provider_only()}else{attempt.confirmed()});if !quality_pending{if let Some(a)=assignment.as_mut(){a.confirmed(design.as_ref().is_some_and(|d|data.get("designSpecApplied")==Some(&d.style))||quality_waived||quality_limited);}if !pending_resolved&&central_operation.is_none(){let _=crate::office::record_assignment_outcome(&a.account,"sam","geslaagd",true);}}}

            crate::office::log_event(&a.account,"sam","notes_provider_confirmed","Google Docs-memo bevestigd","Een geldig document-ID en revisie zijn door de provider bevestigd.",false);memo_design::application(&a.account,design.as_ref().map(|d|&d.style),data.get("designSpecApplied"));
            let research_reminder=editorial_research||body["researchAt"].as_u64().is_some()||doc["blocks"].as_array().and_then(|v|v.get(2)).is_some_and(|b|b["kind"]=="date"&&b["text"].as_str().is_some_and(|t|t.starts_with("Onderzocht op ")));
            let label=label.map(|v|notes_voice::research_postit_label(&v,research_reminder));
            let reminder=label.as_ref().and_then(|label|memo_receipt::queue(&a.account,&request_id,id,title,url,label,Some(revision)));
            // Before mutation the exact original cookie/epoch was required.
            // After a confirmed write, same-owner cookie refresh cannot undo
            // success. Revalidate current authenticated owner; do not expose
            // another account or render/speak a receipt while locked.
            let latest=gskin.sessie().await.lock().await.clone();let currently_owner=work_owner_matches(&latest,&a.account);let can_deliver=currently_owner&&!screen_lock::locked();
            if !can_deliver{crate::office::log_event(&a.account,"sam","notes_receipt_waiting","Bevestigde memo wacht op briefje","De opgeslagen memo blijft bij de eigenaar; het briefje wacht op een geauthenticeerde ontgrendelde sessie.",false);return if currently_owner{Json(json!({"beschikbaar":true,"status":"opgeslagen","titel":title,"reminderDispatched":false,"reminderPending":reminder.is_some(),"replaced":replacing_id.is_some(),"qualityPending":quality_pending,"qualityLimited":quality_limited})).into_response()}else{failure("De oorspronkelijke memo is opgeslagen; de huidige Focus-sessie behoort niet meer bij die opdracht.")}}
            notes_voice::record_saved(&a.account,doc);
            let reminder_sent=if let Some(detail)=reminder.as_ref(){if let Some(window)=gskin.app.get_webview_window("main"){window.eval(format!("window.dispatchEvent(new CustomEvent('gskin:focus-note-saved',{{detail:{}}}))",detail)).is_ok()}else{false}}else if let Some(label)=label.as_ref().filter(|_|central_operation.is_none()){if let Some(window)=gskin.app.get_webview_window("main"){let detail=json!({"account":a.account,"id":id,"title":title,"url":url,"reminderLabel":label});window.eval(format!("window.dispatchEvent(new CustomEvent('gskin:focus-note-saved',{{detail:{}}}))",detail)).is_ok()}else{false}}else{false};
            crate::office::log_event(&a.account,"sam",if reminder_sent{"notes_receipt_dispatched"}else{"notes_receipt_waiting"},"Bevestigde memo-ontvangst","Bevestigde memo-ontvangst aangeboden aan de huidige eigenaar.",!reminder_sent&&label.is_some());
            Json(json!({"beschikbaar":true,"status":"opgeslagen","titel":title,"reminderDispatched":reminder_sent,"reminderPending":reminder.is_some()&&!reminder_sent,"reminder":reminder,"replaced":replacing_id.is_some(),"qualityPending":quality_pending,"qualityLimited":quality_limited})).into_response()
        }
        (Method::POST,"/native/phonic/agenda-voice") => {
            let Ok(Json(a))=Json::<HueStemVraag>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();
            if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}
            let Some((plan,epoch,turn))=agenda_voice::take(&a.account,&a.id) else{return Json(json!({"beschikbaar":false,"reden":"Geen geldige actuele bevestigde opdracht."})).into_response()};
            let failure=|reason:&str|{agenda_voice::audit(&a.account,"unavailable");Json(json!({"beschikbaar":false,"reden":reason})).into_response()};
            let appointment=matches!(plan.soort.as_str(),"afspraak"|"afspraak_wijzig");let editing=plan.soort.ends_with("_wijzig");
            if editing&&plan.resolved.is_none(){
                let Ok(url)=gskin.backend.join("/api/voice-planner/resolve")else{return failure("De bron is niet beschikbaar.")};
                let Ok(r)=gskin.client.post(url).header(header::COOKIE,&cookie).timeout(Duration::from_secs(22)).json(&json!({"kind":if appointment{"afspraak"}else{"taak"},"title":plan.zoek_titel,"date":plan.zoek_datum})).send().await else{return failure("De bestaande afspraak of taak kon niet worden gecontroleerd.")};
                let success=r.status().is_success();let Ok(data)=r.json::<Value>().await else{return failure("De bestaande afspraak of taak kon niet worden gecontroleerd.")};
                if !success{return failure(data["error"].as_str().filter(|v|v.len()<=250).unwrap_or("Geen unieke bestaande afspraak of taak bevestigd."))}
                if appointment&&!plan.agenda.is_empty(){
                    let Ok(url)=gskin.backend.join("/api/calendar/calendars")else{return failure("Agenda niet beschikbaar.")};
                    let Ok(r)=gskin.client.get(url).header(header::COOKIE,&cookie).timeout(Duration::from_secs(5)).send().await else{return failure("Agenda niet beschikbaar.")};
                    if !r.status().is_success(){return failure("Agenda niet beschikbaar.")}
                    let Ok(list)=r.json::<Value>().await else{return failure("Agenda niet beschikbaar.")};
                    if !agenda_voice::match_edit_calendar(&plan,&data,&list){agenda_voice::audit(&a.account,"target_changed");return failure("De gevonden afspraak staat niet in de genoemde schrijfbare agenda.")}
                }
                return Json(agenda_voice::resolve(&a.account,turn,plan,&data)).into_response()
            }
            let calendar=if appointment&&!editing{
                let Ok(url)=gskin.backend.join("/api/calendar/calendars")else{return failure("Agenda onbereikbaar.")};
                let Ok(r)=gskin.client.get(url).header(header::COOKIE,&cookie).timeout(Duration::from_secs(8)).send().await else{return failure("Agenda onbereikbaar.")};
                if !r.status().is_success(){agenda_voice::audit(&a.account,"agenda_unavailable");if matches!(r.status().as_u16(),401|403){agenda_voice::audit(&a.account,"forbidden");}return failure("Geen gekoppelde schrijfbare agenda beschikbaar.")}
                let Ok(data)=r.json::<Value>().await else{return failure("Agenda onbereikbaar.")};
                if plan.resolved.is_none(){return Json(agenda_voice::resolve_create(&a.account,turn,plan,&data)).into_response()}
                let Some(id)=agenda_voice::revalidate_calendar(&plan,&data)else{agenda_voice::audit(&a.account,"target_changed");return failure("De bevestigde agenda is niet meer dezelfde schrijfbare keuze. Geef de agenda opnieuw op.")};Some(id)
            }else{None};
            let latest=gskin.sessie().await.lock().await.clone();
            if latest!=cookie||!work_owner_matches(&latest,&a.account)||!screen_lock::permitted(true,epoch)||!phonic::planning_session_ok(&a.account){return failure("De bevestigde sessie is niet meer actief.")}
            let (path,body)=if editing{let Some(patch)=plan.resolved.as_ref().and_then(|v|v.get("patch")).cloned()else{return failure("Geen bevestigde wijziging beschikbaar.")};(if appointment{"/api/calendar/events"}else{"/api/tasks"},patch)}else if let Some(calendar)=calendar{("/api/calendar/events",json!({"calendarId":calendar,"title":plan.titel,"date":plan.datum,"startTime":plan.begin,"endTime":plan.einde,"allDay":plan.begin.is_empty()}))}else{
                let t=&a.id;let uuid=format!("{}-{}-{}-{}-{}",&t[..8],&t[8..12],&t[12..16],&t[16..20],&t[20..]);
                ("/api/tasks",json!({"id":uuid,"title":plan.titel,"dueDate":if plan.datum.is_empty(){Value::Null}else{json!(plan.datum)},"dueTime":if plan.begin.is_empty(){Value::Null}else{json!(plan.begin)},"timeZone":"Europe/Amsterdam"}))};
            agenda_voice::audit(&a.account,"confirmed");let Ok(url)=gskin.backend.join(path)else{return failure("Opslaan niet beschikbaar.")};
            let origin=if phonic::work_live_active(){"remote"}else{"native"};
            let action=if editing{"Wijzig"}else{"Maak"};let instruction=format!("{action} {}: {}",if appointment{"afspraak"}else{"taak"},if editing&&plan.titel.is_empty(){&plan.zoek_titel}else{&plan.titel});
            let Some(mut assignment)=assignment_action::Trace::begin(&a.account,origin,if appointment{"agenda"}else{"task"},&instruction,&a.id,false,false)else{return failure("De opdracht kon niet veilig worden geregistreerd; niets opgeslagen.")};
            if !assignment.dispatch(){return failure("De opdrachtregistratie kon verzending niet bevestigen; niets opgeslagen.")}
            let Ok(r)=gskin.client.request(if editing{reqwest::Method::PATCH}else{reqwest::Method::POST},url).header(header::COOKIE,&cookie).timeout(Duration::from_secs(18)).json(&body).send().await else{return failure("Opslaan kon niet worden bevestigd. Controleer Focus voordat je opnieuw probeert.")};
            let success=r.status().is_success();if matches!(r.status().as_u16(),401|403){agenda_voice::audit(&a.account,"forbidden");return failure("De gekoppelde service weigert schrijftoegang. Controleer de koppeling.")}let Ok(data)=r.json::<Value>().await else{return failure("Opslaan kon niet worden bevestigd. Controleer Focus voordat je opnieuw probeert.")};
            if !success{return failure(if appointment{"De agenda heeft het opslaan niet bevestigd. Controleer of de afspraak intussen gewijzigd is."}else{"Focus kon de taak niet opslaan; de accountopslag is mogelijk niet beschikbaar."})}
            if appointment&&data["ok"]==true&&data["id"].as_str().is_some_and(|id|!id.is_empty()){assignment.confirmed(true);let _=crate::office::record_assignment_outcome(&a.account,"sam","geslaagd",true);agenda_voice::audit(&a.account,"saved");Json(json!({"beschikbaar":true,"status":"opgeslagen","soort":"afspraak"})).into_response()}
            else if !appointment&&data["task"]["id"].as_str().is_some_and(|id|!id.is_empty()){assignment.confirmed(true);let _=crate::office::record_assignment_outcome(&a.account,"sam","geslaagd",true);agenda_voice::audit(&a.account,"saved");Json(json!({"beschikbaar":true,"status":"opgeslagen","soort":"taak","google_sync_bevestigd":false})).into_response()}
            else{failure("Opslaan kon niet worden bevestigd. Controleer Focus voordat je opnieuw probeert.")}
        }
        (Method::POST,"/native/phonic/tool") => {
            let Ok(Json(a))=Json::<phonic::Tool>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::tool(a)
        }
        (Method::POST,"/native/phonic/assignment-feedback") => {
            let Ok(Json(a))=Json::<phonic::AssignmentFeedback>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}phonic::assignment_feedback(a)
        }
        (Method::POST,"/native/phonic/assignment-status") => {
            let Ok(Json(a))=Json::<phonic::AssignmentStatus>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !work_owner_matches(&cookie,&a.account){return StatusCode::FORBIDDEN.into_response()}Json(phonic::assignment_status(&a.account)).into_response()
        }
        (Method::POST,"/native/phonic/research-map-outcome") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<phonic::ResearchMapOutcome>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::research_map_outcome(a)
        }
        (Method::POST,"/native/phonic/stop") => {
            let Ok(Json(a))=Json::<phonic::Stop>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};phonic::stop(a)
        }
        (Method::POST,"/native/sam/pending") => {
            let Ok(Json(a))=Json::<WebPending>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            let cookie=gskin.sessie().await.lock().await.clone();if !set_web_pending(&cookie,&a.account,a.pending){return StatusCode::FORBIDDEN.into_response()}
            Json(json!({"pending":a.pending})).into_response()
        }
        (Method::POST,"/native/sam/mute") => {
            if gskin.sessie().await.lock().await.is_empty(){return StatusCode::FORBIDDEN.into_response();}
            let Ok(Json(a))=Json::<screen_lock::SamMute>::from_request(request,&gskin).await else{return StatusCode::BAD_REQUEST.into_response()};
            screen_lock::set_mute(a.muted);Json(json!({"muted":a.muted})).into_response()
        }
        (Method::GET,"/native/sam/spreekt") => Json(json!({"spreekt":sam::actuele_spraak()||phonic::video_gespreksdemping()})).into_response(),
        (Method::POST,"/native/sam/demping-gereed") => {
            let Ok(Json(invoer)) = Json::<sam::Stop>::from_request(request, &gskin).await else { return StatusCode::BAD_REQUEST.into_response(); };
            sam::demping_gereed(invoer)
        }
        (Method::POST,"/native/sam/afspelen") => {
            if phonic::actief(){return (StatusCode::CONFLICT,Json(json!({"error":"Sam voert een live gesprek."}))).into_response();}
            let Ok(Query(invoer)) = Query::<sam::Afspelen>::try_from_uri(request.uri()) else { return StatusCode::BAD_REQUEST.into_response(); };
            sam::afspelen(invoer, request).await
        }
        (Method::POST,"/native/sam/afspeelstatus") => {
            let Ok(Json(invoer)) = Json::<sam::Stop>::from_request(request, &gskin).await else { return StatusCode::BAD_REQUEST.into_response(); };
            sam::afspeelstatus(invoer)
        }
        (Method::POST,"/native/sam/stop") => {
            let Ok(Json(invoer)) = Json::<sam::Stop>::from_request(request, &gskin).await else { return StatusCode::BAD_REQUEST.into_response(); };
            sam::stop(invoer).await
        }
        (Method::POST,"/native/youtube-pip") => gskin.beeld_in_beeld(request).await,
        (Method::POST,"/native/youtube-speler/start") => {
            let Ok(Json(invoer)) = Json::<SpelerStart>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            gskin.speler_starten(invoer).await
        }
        (Method::POST,"/native/youtube-speler/modus") => {
            let Ok(Json(invoer)) = Json::<SpelerModus>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            let rect = match (invoer.x, invoer.y, invoer.breedte, invoer.hoogte) {
                (Some(x), Some(y), Some(w), Some(h)) => Some((x, y, w, h)),
                _ => None,
            };
            gskin.speler_modus(&invoer.modus, rect)
        }
        (Method::POST,"/native/youtube-speler/dim") => {
            let Ok(Json(invoer)) = Json::<SpelerDim>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            SPELER_GEDIMD.store(invoer.gedimd, Ordering::SeqCst);
            if SPELER_INGEBED.load(Ordering::SeqCst) && !SPELER_VOLLEDIG.load(Ordering::SeqCst) {
                if let Some(venster) = gskin.app.get_webview_window("youtube-popout") {
                    let _ = venster.eval(format!("window.__gskinSpelerGedimd && window.__gskinSpelerGedimd({})", invoer.gedimd));
                }
            }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/youtube-speler/positie") => {
            let Ok(Json(invoer)) = Json::<SpelerPositie>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            gskin.speler_positie(invoer)
        }
        (Method::POST,"/native/youtube-speler/klik") => {
            if let Some(venster) = gskin.app.get_webview_window("youtube-popout") {
                let speler = venster.clone();
                let _ = venster.run_on_main_thread(move || {
                    if let Ok(pointer) = speler.ns_window() { unsafe { gskin_speler_klik(pointer); } }
                });
            }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/youtube-popout") => gskin.youtube_popout(request).await,
        (Method::POST,"/native/youtube-popout/close") => {
            if let Some(venster) = gskin.app.get_webview_window("youtube-popout") { let _ = venster.close(); }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/youtube-popout/terug") => {
            if !SPELER_INGEBED.load(Ordering::SeqCst) {
                if let Some(main) = gskin.app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                    let _ = main.eval("window.dispatchEvent(new Event('gskin2:video-popout-naar-kaart'))");
                }
            }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/youtube-voortgang") => {
            let Ok(Json(voortgang)) = Json::<Voortgang>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            if !youtube_id(&voortgang.id) || voortgang.seconden > 864_000 { return StatusCode::BAD_REQUEST.into_response(); }
            let titel: String = voortgang.titel.unwrap_or_default().chars().take(200).collect();
            let kanaal: String = voortgang.kanaal.unwrap_or_default().chars().take(100).collect();
            let duur = voortgang.duur.filter(|seconden| *seconden > 0 && *seconden <= 86_400);
            if let Ok(mut slot) = gskin.voortgang.lock() { *slot = Some((voortgang.id.clone(), voortgang.seconden)); }
            if let Some(main) = gskin.app.get_webview_window("main") {
                let detail = json!({"id": voortgang.id, "seconden": voortgang.seconden, "titel": titel, "kanaal": kanaal, "duur": duur}).to_string();
                let _ = main.eval(format!("window.dispatchEvent(new CustomEvent('gskin2:youtube-voortgang',{{detail:{detail}}}))"));
            }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/youtube-spelerstatus") => {
            let Ok(Json(status)) = Json::<Spelerstatus>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            if !youtube_id(&status.id) || !(-1..=5).contains(&status.staat) { return StatusCode::BAD_REQUEST.into_response(); }
            if let Some(main) = gskin.app.get_webview_window("main") {
                let detail = json!({"id": status.id, "staat": status.staat}).to_string();
                let _ = main.eval(format!("window.dispatchEvent(new CustomEvent('gskin2:video-popout-status',{{detail:{detail}}}))"));
            }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/youtube-popout/bediening") => {
            let Ok(Json(bediening)) = Json::<PopoutBediening>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            let opdracht = bediening.opdracht.as_str();
            let Some(venster) = gskin.app.get_webview_window("youtube-popout") else {
                return StatusCode::CONFLICT.into_response();
            };
            if opdracht == "focus" {
                let _ = venster.show();
                let _ = venster.set_focus();
                return StatusCode::NO_CONTENT.into_response();
            }
            if opdracht == "fullscreen" {
                return gskin.speler_volledig(venster).await;
            }
            let waarde = match opdracht {
                "pauseVideo" | "playVideo" | "stopVideo" | "mute" | "unMute" => None,
                "setVolume" => match bediening.waarde {
                    Some(v) if v.is_finite() && (0.0..=100.0).contains(&v) => Some(v),
                    _ => return StatusCode::BAD_REQUEST.into_response(),
                },
                "seekTo" => match bediening.waarde {
                    Some(v) if v.is_finite() && (0.0..=86_400.0).contains(&v) => Some(v),
                    _ => return StatusCode::BAD_REQUEST.into_response(),
                },
                _ => return StatusCode::BAD_REQUEST.into_response(),
            };
            let argument = waarde.map(|v| format!(", {v:?}")).unwrap_or_default();
            let _ = venster.eval(format!("window.__gskinPopoutBediening && window.__gskinPopoutBediening('{opdracht}'{argument})"));
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/x-page-popup") => {
            let Ok(Json(pagina)) = Json::<XPagePopup>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            let Some(bron) = x_pagina_bron(&pagina.url) else { return StatusCode::BAD_REQUEST.into_response(); };
            match gskin.x_pagina_popup(&bron) {
                Ok(()) => StatusCode::NO_CONTENT.into_response(),
                Err(tekst) => fout(StatusCode::INTERNAL_SERVER_ERROR, &tekst),
            }
        }
        (Method::POST,"/native/x-video-popout") => gskin.x_video_popout(request).await,
        (Method::POST,"/native/x-video-popout/close") => {
            if let Some(venster) = gskin.app.get_webview_window("x-video-popout") { let _ = venster.close(); }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/x-video-status") => {
            let Ok(Json(status)) = Json::<XVideoStatus>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            if !x_video_id(&status.id) { return StatusCode::BAD_REQUEST.into_response(); }
            if let Some(main) = gskin.app.get_webview_window("main") {
                let detail = json!({"id": status.id, "speelt": status.speelt, "eind": status.eind.unwrap_or(false)}).to_string();
                let _ = main.eval(format!("window.dispatchEvent(new CustomEvent('gskin2:x-video-popout-status',{{detail:{detail}}}))"));
            }
            StatusCode::NO_CONTENT.into_response()
        }
        (Method::POST,"/native/x-video-bediening") => {
            let Ok(Json(bediening)) = Json::<XVideoBediening>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            let opdracht = match bediening.opdracht.as_str() {
                "play" | "pause" => bediening.opdracht.as_str(),
                _ => return StatusCode::BAD_REQUEST.into_response(),
            };
            if let Some(venster) = gskin.app.get_webview_window("x-video-popout") {
                let _ = venster.eval(format!("window.__xVideoBediening && window.__xVideoBediening('{opdracht}')"));
                StatusCode::NO_CONTENT.into_response()
            } else {
                StatusCode::CONFLICT.into_response()
            }
        }
        (Method::GET,"/native/weergave") => {
            let toon = unsafe { gskin_lees_weggewerkt() };
            ([(header::CACHE_CONTROL, "no-store")], Json(json!({ "toonWeggewerkt": toon }))).into_response()
        }
        (Method::PUT,"/native/weergave") => {
            let Ok(Json(weergave)) = Json::<Weergave>::from_request(request, &gskin).await else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            unsafe { gskin_bewaar_weggewerkt(weergave.toon_weggewerkt); }
            StatusCode::NO_CONTENT.into_response()
        }
        (_,path) if path.starts_with("/api/") => gskin.api(request).await,
        (Method::GET,path) if !path.starts_with("/native/") => gskin.asset(path),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

fn main() {
    tauri::Builder::default().menu(tauri::menu::Menu::default).setup(|app| {
        let backend = Url::parse(BACKEND)?;
        if !backend.username().is_empty() || backend.password().is_some() ||
            !(backend.scheme() == "https" || (backend.scheme() == "http" && matches!(backend.host_str(),Some("localhost"|"127.0.0.1")))) {
            return Err(std::io::Error::other("Ongeldige Gskin-backend").into());
        }
        let listener = TcpListener::bind("127.0.0.1:47183").or_else(|_| TcpListener::bind("127.0.0.1:0"))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let origin = format!("http://127.0.0.1:{port}");
        // YouTube's embed API weigert een IP-origin (127.0.0.1) voor de JS API;
        // het popoutvenster draait daarom op localhost, de hoofdapp blijft 127.0.0.1.
        let popout_origin = format!("http://localhost:{port}");
        app.add_capability(
            tauri::ipc::CapabilityBuilder::new("gskin-venster-slepen")
                .local(false)
                .remote(format!("{origin}/*"))
                .webview("main")
                .permission("core:window:allow-start-dragging")
                .permission("core:window:allow-internal-toggle-maximize"),
        )?;
        app.add_capability(
            tauri::ipc::CapabilityBuilder::new("gskin-popout-slepen")
                .local(false)
                .remote(format!("{popout_origin}/*"))
                .webview("youtube-popout")
                .permission("core:window:allow-start-dragging"),
        )?;
        app.add_capability(
            tauri::ipc::CapabilityBuilder::new("gskin-x-popout-slepen")
                .local(false)
                .remote(format!("{popout_origin}/*"))
                .webview("x-video-popout")
                .permission("core:window:allow-start-dragging"),
        )?;
        let voortgang = Arc::new(StdMutex::new(None));
        let gskin = Arc::new(Desktop {
            app:app.handle().clone(),origin:origin.clone(),popout_origin:popout_origin.clone(),
            voortgang:voortgang.clone(),backend,sessie:OnceCell::new(),
            client:Client::builder().redirect(reqwest::redirect::Policy::none()).no_proxy().timeout(Duration::from_secs(60)).build()?,
            venster:nonce()?,poging:Mutex::new(None),melding:Mutex::new(None),
            sonos_slot:Mutex::new(()),sonos_koppeling:Mutex::new(None),notes_connect:Mutex::new(None),notes_cache:Mutex::new(None),notes_probe:Mutex::new(None),thuis_cache:Mutex::new(None),
            thuis_hue:StdMutex::new(None),sonos_pakket_cache:Mutex::new(None),
            sonos_speakers:StdMutex::new(Vec::new()),sonos_selectie_poging:Mutex::new(None),sonos_selectie_bezig:AtomicBool::new(false),
        });
        let _ = app.manage(voortgang);
        tauri::async_runtime::spawn(remote_sam::listen(gskin.clone()));
        tauri::async_runtime::spawn(specialist_monitor::native_news_schedule(app.handle().clone()));
        // Alleen de Mac-app ververst de X-lijsten op de achtergrond (elke 15
        // minuten), ook zonder dat de Nieuws-tab open is. Dit stopt zodra de
        // app wordt afgesloten; mobiel/website doen deze automatische calls niet.
        let periodiek = gskin.clone();
        tauri::async_runtime::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(15 * 60));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            ticker.tick().await;
            loop {
                ticker.tick().await;
                let cookie = periodiek.sessie().await.lock().await.clone();
                if cookie.is_empty() { continue; }
                let mut bijgewerkt = false;
                for pad in ["/api/x/dm?force=1", "/api/x/replies?force=1"] {
                    let Ok(url) = periodiek.backend.join(pad) else { continue };
                    let antwoord = periodiek.client.get(url).header(header::COOKIE, &cookie)
                        .timeout(Duration::from_secs(60)).send().await;
                    if let Ok(antwoord) = antwoord {
                        let koppen = antwoord.headers().clone();
                        let status = antwoord.status();
                        periodiek.vernieuw(&cookie, &koppen).await;
                        let _ = antwoord.bytes().await;
                        if status.is_success() { bijgewerkt = true; }
                    }
                }
                if bijgewerkt {
                    if let Some(main) = periodiek.app.get_webview_window("main") {
                        let _ = main.eval("window.dispatchEvent(new Event('gskin2:x-periodiek-ververst'))");
                    }
                }
            }
        });
        let begin = format!("{}/start/{}",origin,gskin.venster).parse()?;
        let serve_gskin = gskin.clone();
        let x_venster = gskin.clone();
        tauri::async_runtime::spawn(async move {
            let listener = tokio::net::TcpListener::from_std(listener).expect("loopback listener");
            let _ = axum::serve(listener,Router::new().fallback(lokaal).with_state(serve_gskin)).await;
        });
        let eigen = origin.clone();
        let venster = WebviewWindowBuilder::new(app,"main",WebviewUrl::External(begin))
            .title("Gskin").inner_size(1420.0,960.0).min_inner_size(1024.0,620.0)
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .on_navigation(move |url| {
                // WKWebView asks the policy about iframe loads as well. Keep the
                // embed in its document so WebKit sends the document's Referer.
                if url.origin().ascii_serialization() == eigen || youtube_embed(url) || kaart_embed(url) || x_embed(url) { return true; }
                if matches!(url.scheme(),"http"|"https") { let _ = browser(url); }
                false
            })
            .on_new_window(move |url,_| {
                if url.origin().ascii_serialization() == origin || url.as_str() == "about:blank" {
                    return tauri::webview::NewWindowResponse::Allow;
                }
                if let Some(bron) = x_pagina_bron(url.as_str()) {
                    if x_venster.x_pagina_popup(&bron).is_ok() { return tauri::webview::NewWindowResponse::Deny; }
                }
                if matches!(url.scheme(),"http"|"https") { let _ = browser(&url); }
                tauri::webview::NewWindowResponse::Deny
            }).build()?;
        // De Tauri setup draait op de hoofdthread. Het NSWindow blijft in bezit van Tauri.
        unsafe { gskin_vensterknoppen(venster.ns_window()?); }
        HOOFD_APP.set(app.handle().clone()).ok();
        screen_lock::start();
        unsafe { gskin_installeer_schermwissel(); }
        venster.with_webview(|webview| unsafe { gskin_installeer_beeld_in_beeld(webview.inner()); })?;
        Ok(())
    }).on_window_event(|window,event| {
        if window.label() == "youtube-popout" && SPELER_VOLLEDIG.load(Ordering::SeqCst) && matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
            let _ = window.set_simple_fullscreen(false);
            SPELER_VOLLEDIG.store(false, Ordering::SeqCst);
        }
        if window.label() == "youtube-popout" && !SPELER_INGEBED.load(Ordering::SeqCst) && !SPELER_VOLLEDIG.load(Ordering::SeqCst)
            && matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) |
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Focused(false))
        {
            if let Ok(pointer) = window.ns_window() {
                unsafe { gskin_bewaar_youtube_popout_frame(pointer); }
            }
        }
        if window.label() == "x-page-popup" {
            if let tauri::WindowEvent::Focused(false) = event {
                let venster = window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    if !venster.is_focused().unwrap_or(false) {
                        let _ = venster.close();
                    }
                });
            }
            return;
        }
        if window.label() != "main" {
            if window.label() == "youtube-popout" && matches!(event, tauri::WindowEvent::Destroyed)
                && SPELER_VERVANGEN.swap(false, Ordering::SeqCst)
            {
                SPELER_VOLLEDIG.store(false, Ordering::SeqCst);
                SPELER_INGEBED.store(false, Ordering::SeqCst);
                return;
            }
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "youtube-popout" {
                    SPELER_VOLLEDIG.store(false, Ordering::SeqCst);
                    SPELER_INGEBED.store(false, Ordering::SeqCst);
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        let voortgang = window.app_handle()
                            .try_state::<Arc<StdMutex<Option<(String, u64)>>>>()
                            .and_then(|state| state.lock().ok().and_then(|mut slot| slot.take()));
                        let script = match voortgang {
                            Some((id, seconden)) => format!(
                                "(()=>{{try{{const d=JSON.parse(localStorage.getItem('gskin2-yt-voortgang')||'{{}}');d[{}]={};localStorage.setItem('gskin2-yt-voortgang',JSON.stringify(d));}}catch(e){{}}window.dispatchEvent(new Event('gskin2:video-popout-terug'));}})()",
                                serde_json::to_string(&id).unwrap_or_else(|_| "\"\"".into()), seconden),
                            None => "window.dispatchEvent(new Event('gskin2:video-popout-terug'))".into(),
                        };
                        let _ = main.eval(script);
                    }
                } else if window.label() == "x-video-popout" {
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        let _ = main.eval("window.dispatchEvent(new Event('gskin2:x-video-popout-terug'))");
                    }
                }
            }
            return;
        }
        if let tauri::WindowEvent::Focused(focused) = event {
            if SPELER_INGEBED.load(Ordering::SeqCst) && !SPELER_VOLLEDIG.load(Ordering::SeqCst) {
                if let Some(speler) = window.app_handle().get_webview_window("youtube-popout") {
                    if let Ok(pointer) = speler.ns_window() {
                        if *focused {
                            if SPELER_ZICHTBAAR.load(Ordering::SeqCst) {
                                unsafe { gskin_speler_niveau(pointer, true); gskin_speler_toon(pointer); }
                            }
                        } else {
                            // Niet verbergen: wel het floating-niveau loslaten zodat
                            // de preview met het Gskin-venster achter andere apps zakt.
                            unsafe { gskin_speler_niveau(pointer, false); }
                        }
                    }
                }
            }
        }
        if let tauri::WindowEvent::CloseRequested {api,..} = event {
            api.prevent_close();
            phonic::stop_gesprek();
            sam::stop_alles();
            unsafe { gskin_briefing_spraak(2, std::ptr::null(), std::ptr::null()); }
            if SPELER_INGEBED.load(Ordering::SeqCst) && !SPELER_VOLLEDIG.load(Ordering::SeqCst) {
                if let Some(speler) = window.app_handle().get_webview_window("youtube-popout") {
                    if let Ok(pointer) = speler.ns_window() { unsafe { gskin_speler_verberg(pointer); } }
                }
            }
            let _ = window.hide();
        }
    }).build(tauri::generate_context!()).expect("Gskin kon niet starten").run(|app, event| {
        if matches!(event,tauri::RunEvent::ExitRequested {..}|tauri::RunEvent::Exit){phonic::stop_alles();route_monitor::clear();}
        if let tauri::RunEvent::Reopen { has_visible_windows:false,.. } = event {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
                let _=window.eval("window.dispatchEvent(new Event('gskin:phonic-reopen'))");
            }
        }
    });
}

#[cfg(test)]mod memo_guard_tests{use super::*;#[test]fn generic_revision_uses_verified_artifact_not_title(){let pair=("fixture-doc".to_owned(),"rev-1".to_owned());let mut d=json!({"id":"fixture-doc","revisionId":"rev-1","url":"https://docs.google.com/document/d/fixture-doc/edit","title":"Oude vergelijking","blocks":[{"kind":"paragraph","text":"Oude bron"}]});assert!(assignment_memo_target_matches(Some(&pair),Some(&pair),&d));d["title"]=json!("Andere bestaande titel");assert!(assignment_memo_target_matches(Some(&pair),Some(&pair),&d));d["revisionId"]=json!("rev-2");assert!(!assignment_memo_target_matches(Some(&pair),Some(&pair),&d));d["revisionId"]=json!("rev-1");assert!(!assignment_memo_target_matches(Some(&pair),None,&d));d["id"]=json!("other-doc");assert!(!assignment_memo_target_matches(Some(&pair),Some(&pair),&d));}#[test]fn memo_write_cookie_rotation_guard(){let owner="memo-guard@example.invalid";bind_work_owner("old=fixture",Some(owner));let generation=work_owner_generation("old=fixture",owner).unwrap();bind_work_owner("new=fixture",Some(owner));assert!(work_owner_generation("old=fixture",owner).is_none());let proof=work_owner_generation("new=fixture",owner);assert_eq!(proof,Some(generation));assert!(memo_guard(generation,proof,7,7,true,true,true).is_ok());assert_eq!(memo_guard(generation,proof,7,7,false,true,true),Err("notes_guard_lock"));assert_eq!(memo_guard(generation,proof,7,8,true,true,true),Err("notes_guard_cancelled"));assert_eq!(memo_guard(generation,proof,7,7,true,false,true),Err("notes_guard_grant"));assert_eq!(memo_guard(generation,proof,7,7,true,true,false),Err("notes_guard_session"));bind_work_owner("other=fixture",Some("different@example.invalid"));assert_eq!(memo_guard(generation,work_owner_generation("other=fixture",owner),7,7,true,true,true),Err("notes_guard_owner"));bind_work_owner("back=fixture",Some(owner));assert_eq!(memo_guard(generation,work_owner_generation("back=fixture",owner),7,7,true,true,true),Err("notes_guard_owner"));clear_work_owner();}}
