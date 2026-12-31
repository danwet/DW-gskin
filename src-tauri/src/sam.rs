//! Local playback and SoundSource/YouTube ducking for already generated Phonic audio.
use axum::{body::to_bytes, extract::Request, http::{header,StatusCode}, response::{IntoResponse,Response},Json};
use serde::Deserialize;
use serde_json::json;
use std::sync::{Arc,Mutex};
// A single owner-local receipt for actual spontaneous native playback. The
// synthesized transcript is never trusted from the browser; match the exact
// native synthesis UUID and WAV content before marking playback started.
use serde::Serialize;
use sha2::{Sha256,Digest};
use std::time::{Instant,Duration};
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
struct LastMelding { id:String, tekst:String, volledig:bool }
struct PendingMelding{owner:String,id:String,digest:[u8;32],tekst:String,epoch:u64,at:Instant}
static PENDING_MELDING:Mutex<Option<PendingMelding>>=Mutex::new(None);
static LAST_MELDING:Mutex<Option<(String,LastMelding)>>=Mutex::new(None);
fn receipt_owner(owner:&str,epoch:u64)->bool{crate::verified_work_owner(owner)&&crate::screen_lock::permitted(true,epoch)}
fn receipt_key(owner:&str)->String{format!("last-spontaneous-v1:{:x}",Sha256::digest(owner.trim().to_ascii_lowercase().as_bytes()))}
fn receipt_text(tekst:&str)->bool{!tekst.is_empty()&&tekst.chars().count()<=1200&&!tekst.chars().any(|c|c.is_control())}
pub(crate) fn prepare_melding_receipt(owner:&str,id:&str,wav:&[u8],tekst:&str,epoch:u64){
    if !receipt_owner(owner,epoch)||id.len()!=36||!tekst.is_empty()&&!receipt_text(tekst){return}
    if let Ok(mut p)=PENDING_MELDING.lock(){*p=Some(PendingMelding{owner:owner.into(),id:id.into(),digest:Sha256::digest(wav).into(),tekst:tekst.into(),epoch,at:Instant::now()});}
}
fn matching_receipt(p:&PendingMelding,id:&str,digest:[u8;32],epoch:u64)->bool{p.id==id&&p.digest==digest&&p.epoch==epoch&&p.at.elapsed()<Duration::from_secs(90)}
fn saved_melding(owner:&str,receipt:&LastMelding,epoch:u64){
    if !receipt_owner(owner,epoch){return}
    let Ok(data)=serde_json::to_vec(receipt)else{return};
    // Keep the sole record in macOS Keychain; no transcript files, telemetry,
    // prompts, extra provider call or model-generated memory entry.
    let _=crate::stil_sleutelhanger(||{
        if receipt_owner(owner,epoch){let _=crate::set_generic_password(crate::KEYCHAIN,&receipt_key(owner),&data);}
    });
}
fn begin_receipt(id:&str,digest:[u8;32],epoch:u64){
    let pending=PENDING_MELDING.lock().ok().and_then(|mut slot|{
        if slot.as_ref().is_some_and(|p|matching_receipt(p,id,digest,epoch)&&receipt_owner(&p.owner,epoch)){slot.take()}else{None}
    });
    let Some(p)=pending else{return};
    let receipt=LastMelding{id:p.id,tekst:p.tekst,volledig:false};
    if let Ok(mut last)=LAST_MELDING.lock(){
        if !receipt_owner(&p.owner,epoch){return}
        *last=Some((p.owner.clone(),receipt.clone()));
        saved_melding(&p.owner,&receipt,epoch);
    }
}
fn complete_receipt(id:&str){
    let epoch=crate::screen_lock::epoch();
    if let Ok(mut last)=LAST_MELDING.lock(){
        if let Some((owner,receipt))=last.as_mut().filter(|(owner,r)|r.id==id&&!r.volledig&&receipt_owner(owner,epoch)){
            receipt.volledig=true;saved_melding(owner,receipt,epoch);
        }
    }
}
fn recall_text(r:&LastMelding)->String{if r.tekst.is_empty(){"Ik begon een melding, maar de exacte tekst ervan is niet beschikbaar.".into()}else if r.volledig{r.tekst.clone()}else{format!("Ik begon met deze melding: {}",r.tekst)}}
pub(crate) fn recall_melding(owner:&str)->String{
    const MISSING:&str="Ik kan geen eerder begonnen spontane melding betrouwbaar terugvinden.";
    let epoch=crate::screen_lock::epoch();
    if !receipt_owner(owner,epoch){return MISSING.into()}
    let Ok(last)=LAST_MELDING.lock()else{return MISSING.into()};
    if let Some((_,r))=last.as_ref().filter(|(o,_)|o.eq_ignore_ascii_case(owner)){return recall_text(r)}
    let r=crate::stil_sleutelhanger(||crate::get_generic_password(crate::KEYCHAIN,&receipt_key(owner))).and_then(Result::ok)
        .and_then(|mut data|{let r=if data.len()<=8192{serde_json::from_slice::<LastMelding>(&data).ok()}else{None};data.fill(0);r});
    if !receipt_owner(owner,epoch){return MISSING.into()}
    r.filter(|r|r.id.len()==36&&(r.tekst.is_empty()||receipt_text(&r.tekst))).map(|r|recall_text(&r)).unwrap_or_else(||MISSING.into())
}
// Afzonderlijk van synthese/prefetch: de korte fade vóór audio en de audio zelf.
struct Afspeelbeurt { id: String, wacht: bool, automatisch:bool, gereed: Arc<tokio::sync::Notify> }
static AFSPELEND: Mutex<Option<Afspeelbeurt>> = Mutex::new(None);
const VIDEO_WACHT_MAX_MS: u64 = 1250;
const VIDEO_SETTLE_MS: u64 = 120;
// Alle start/stop/prepare-bewerkingen lopen op de AppKit-hoofdthread.
// Houd de state-lock nooit vast terwijl een achtergrondthread naar AppKit wacht.
async fn op_hoofdthread<T: Send + 'static>(werk: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (zender, ontvanger) = tokio::sync::oneshot::channel();
    crate::HOOFD_APP.get()?.run_on_main_thread(move || {
        if !zender.is_closed() { let _ = zender.send(werk()); }
    }).ok()?;
    ontvanger.await.ok()
}
fn reserveer_spraak(id: &str,automatisch:bool,epoch:u64,mute_epoch:u64) -> Option<(Arc<tokio::sync::Notify>, bool, PreRoll)> {
    let mut slot = AFSPELEND.lock().ok()?;
    if !crate::screen_lock::speech_permitted(automatisch,epoch,mute_epoch){return None;}
    if let Some(vorige) = slot.as_ref() { speler(2, Some(&vorige.id), &[], 1.0); }
    let gereed = Arc::new(tokio::sync::Notify::new());
    *slot = Some(Afspeelbeurt { id: id.into(), wacht: true, automatisch, gereed: gereed.clone() });
    let video = crate::meld_sam_video_demping(true, Some(id));
    Some((gereed, video, PreRoll(id.into(), true)))
}
fn meld_spraak_einde(id: Option<&str>) {
    if let Some(app) = crate::HOOFD_APP.get() {
        let id = id.map(str::to_owned);
        let _ = app.run_on_main_thread(move || beëindig_spraak(id.as_deref()));
    } else { beëindig_spraak(id); }
}
fn beëindig_spraak(id: Option<&str>) {
    if let Ok(mut slot) = AFSPELEND.lock() {
        if slot.as_ref().is_some_and(|s| id.is_none() || Some(s.id.as_str()) == id) {
            let vorige = slot.take().unwrap();
            vorige.gereed.notify_one();
            crate::meld_sam_video_demping(false, None);
        }
    }
}
fn stop_afspeelbeurt(id: Option<&str>) {
    // Dezelfde lock als de uiteindelijke start: geen spraak na annuleren van pre-roll.
    if let Ok(mut slot) = AFSPELEND.lock() {
        speler(2, id, &[], 1.0);
        if slot.as_ref().is_some_and(|s| id.is_none() || Some(s.id.as_str()) == id) {
            let vorige = slot.take().unwrap();
            vorige.gereed.notify_one();
            crate::meld_sam_video_demping(false, None);
        }
    }
}
pub fn demping_gereed(invoer: Stop) -> Response {
    if let Ok(slot) = AFSPELEND.lock() {
        if let Some(s) = slot.as_ref().filter(|s| s.wacht && s.id == invoer.id) { s.gereed.notify_one(); }
    }
    StatusCode::NO_CONTENT.into_response()
}
pub fn actuele_spraak() -> bool {
    let beurt = AFSPELEND.lock().ok().and_then(|slot| slot.as_ref().map(|s| (s.id.clone(), s.wacht)));
    if let Some((id, wacht)) = beurt {
        if wacht || speler(0, Some(&id), &[], 1.0) == 1 { return true; }
        meld_spraak_einde(Some(&id));
    }
    AFSPELEND.lock().map(|slot| slot.is_some()).unwrap_or(false)
}
// Bij afgebroken HTTP-aanvraag tijdens fade de speler nooit gedempt achterlaten.
struct PreRoll(String, bool);
impl Drop for PreRoll {
    fn drop(&mut self) {
        if !self.1 { return; }
        if let Some(app) = crate::HOOFD_APP.get() {
            let id = self.0.clone();
            let _ = app.run_on_main_thread(move || stop_afspeelbeurt(Some(&id)));
        } else { meld_spraak_einde(Some(&self.0)); }
    }
}


#[derive(Deserialize)] pub struct Stop { id: String }
fn fout(code: StatusCode, tekst: &str) -> Response {(code,Json(json!({"error":tekst}))).into_response()}
pub async fn stop(invoer:Stop)->Response{
    let _=op_hoofdthread(move||stop_afspeelbeurt(Some(&invoer.id))).await;
    StatusCode::NO_CONTENT.into_response()
}
pub fn stop_alles(){stop_afspeelbeurt(None);}
pub fn stop_automatic(){if let Some(id)=AFSPELEND.lock().ok().and_then(|s|s.as_ref().filter(|v|v.automatisch).map(|v|v.id.clone())){stop_afspeelbeurt(Some(&id));}}
// AVAudioPlayer runs on the macOS main queue; no WebKit autoplay permission is needed.
extern "C" {
    fn gskin_sam_audio(opdracht: i32, id: *const std::ffi::c_char, audio: *const u8, lengte: usize, snelheid: f64, gemiddeld: *mut f64, piek: *mut f64) -> i32;
}
fn speler(opdracht: i32, id: Option<&str>, audio: &[u8], snelheid: f64) -> i32 {
    let id = id.and_then(|id| std::ffi::CString::new(id).ok());
    unsafe { gskin_sam_audio(opdracht, id.as_ref().map_or(std::ptr::null(), |id| id.as_ptr()), audio.as_ptr(), audio.len(), snelheid, std::ptr::null_mut(), std::ptr::null_mut()) }
}
#[derive(Deserialize)]
pub struct Afspelen { id: String, snelheid: f64, #[serde(default)] automatisch:bool, #[serde(default)] budget_expliciet:bool }

pub async fn afspelen(invoer: Afspelen, request: Request) -> Response {
    if invoer.automatisch&&!invoer.budget_expliciet&&!crate::phonic::automatic_budget_current_permitted(){return fout(StatusCode::CONFLICT,"Meldingen blijven bewaard; dagrichtwaarde bereikt.");}
    let epoch=crate::screen_lock::epoch();let mute_epoch=crate::screen_lock::mute_epoch();
    if !crate::screen_lock::speech_permitted(invoer.automatisch,epoch,mute_epoch){return fout(StatusCode::CONFLICT,"Automatische melding gepauzeerd.");}
    if invoer.id.len() != 36 || !invoer.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') || !(0.75..=1.25).contains(&invoer.snelheid) {
        return fout(StatusCode::BAD_REQUEST, "Ongeldige afspeelaanvraag.");
    }
    let Ok(audio) = to_bytes(request.into_body(), 32 * 1024 * 1024).await else { return fout(StatusCode::BAD_REQUEST, "Ongeldige audio."); };
    if audio.len() < 44 || &audio[..4] != b"RIFF" { return fout(StatusCode::BAD_REQUEST, "Ongeldige audio."); }
    let id = invoer.id.clone();let automatisch=invoer.automatisch;
    let receipt_id=id.clone();let receipt_digest:[u8;32]=Sha256::digest(&audio).into();let remember=automatisch; // exact native synthesis receipt already proves spontaneity
    let Some(Some((gereed, video, pre_roll))) = op_hoofdthread(move || reserveer_spraak(&id,automatisch,epoch,mute_epoch)).await else { return if !crate::screen_lock::speech_permitted(automatisch,epoch,mute_epoch){fout(StatusCode::CONFLICT,"Automatische melding gepauzeerd.")}else{fout(StatusCode::SERVICE_UNAVAILABLE, "Sam kon de audio niet voorbereiden.")}; };
    if video {
        // De speler bevestigt de laatste volume-instelling. Bij een verdwenen
        // of trage webview mag de briefing niet voor onbepaalde tijd wachten.
        let _ = tokio::time::timeout(std::time::Duration::from_millis(VIDEO_WACHT_MAX_MS), gereed.notified()).await;
        tokio::time::sleep(std::time::Duration::from_millis(VIDEO_SETTLE_MS)).await;
    }
    let resultaat = op_hoofdthread(move || {
        let gestart = AFSPELEND.lock().ok().and_then(|mut slot| {
            if !crate::screen_lock::speech_permitted(invoer.automatisch,epoch,mute_epoch){return None;}
            let s = slot.as_mut().filter(|s| s.id == invoer.id && s.wacht)?;
            let gestart = speler(1, Some(&invoer.id), &audio, invoer.snelheid) == 1;
            if gestart { s.wacht = false; }
            Some(gestart)
        });
        (gestart, pre_roll)
    }).await;
    match resultaat {
        Some((Some(true), mut pre_roll)) => { pre_roll.1 = false; if remember{begin_receipt(&receipt_id,receipt_digest,epoch);} Json(json!({"status":"spreekt"})).into_response() }
        Some((None, _)) => fout(StatusCode::CONFLICT, "Spraak geannuleerd."),
        _ => fout(StatusCode::SERVICE_UNAVAILABLE, "Sam kon de audio niet afspelen."),
    }
}

fn afspeel_toestand(toestand:i32)->&'static str {
    match toestand {1=>"spreekt",2=>"klaar",3=>"gestopt",_=>"fout"}
}
pub fn afspeelstatus(invoer: Stop) -> Response {
    let mut gemiddeld = -160.0;
    let mut piek = -160.0;
    let toestand = std::ffi::CString::new(invoer.id.as_str()).ok().map_or(4, |id| unsafe {
        gskin_sam_audio(0, id.as_ptr(), std::ptr::null(), 0, 1.0, &mut gemiddeld, &mut piek)
    });
    if toestand==2{complete_receipt(&invoer.id);}
    if toestand != 1 { meld_spraak_einde(Some(&invoer.id)); }
    let status = afspeel_toestand(toestand);
    ([(header::CACHE_CONTROL, "no-store")], Json(json!({"status":status,"gemiddeld":gemiddeld,"piek":piek}))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn spontaneous_recall_binds_only_native_started_audio(){
        let p=PendingMelding{owner:"owner".into(),id:"id".into(),digest:[1;32],tekst:"Een echte melding.".into(),epoch:7,at:Instant::now()};
        assert!(matching_receipt(&p,"id",[1;32],7));assert!(!matching_receipt(&p,"other",[1;32],7));assert!(!matching_receipt(&p,"id",[2;32],7));assert!(!matching_receipt(&p,"id",[1;32],8));
        let mut r=LastMelding{id:"id".into(),tekst:p.tekst,volledig:false};assert_eq!(recall_text(&r),"Ik begon met deze melding: Een echte melding.");
        r.volledig=true;assert_eq!(recall_text(&r),"Een echte melding.");assert_ne!(receipt_key("owner"),receipt_key("other"));
        assert!(!receipt_text(""));assert!(!receipt_text("abc\ndef"));r.tekst.clear();assert!(recall_text(&r).contains("niet beschikbaar"));
    }
    #[test]
    fn alleen_native_bevestiging_is_gehoord(){
        extern "C"{fn gskin_sam_audio_verify_completion()->i32;}
        assert_eq!(unsafe{gskin_sam_audio_verify_completion()},0);
        assert_eq!(afspeel_toestand(1),"spreekt");assert_eq!(afspeel_toestand(2),"klaar");
        assert_eq!(afspeel_toestand(3),"gestopt");assert_eq!(afspeel_toestand(4),"fout");
        assert_eq!(afspeel_toestand(0),"fout");assert_eq!(afspeel_toestand(-1),"fout");
    }
    #[test]
    fn sam_demping_volgt_alleen_de_actuele_afspeelbeurt() {
        meld_spraak_einde(None);
        // Geen native audio-oproep in deze test: zet fictieve pre-rolls in het slot.
        let gereed = Arc::new(tokio::sync::Notify::new());
        *AFSPELEND.lock().unwrap() = Some(Afspeelbeurt { id:"tweede".into(), wacht:true, automatisch:false, gereed:gereed.clone() });
        assert!(actuele_spraak(), "Een statuspoll beëindigt de pre-roll niet");
        meld_spraak_einde(Some("eerste"));
        assert_eq!(AFSPELEND.lock().unwrap().as_ref().map(|s|s.id.as_str()),Some("tweede"));
        let runtime=tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        runtime.block_on(async {
            demping_gereed(Stop { id:"eerste".into() });
            assert!(tokio::time::timeout(std::time::Duration::from_millis(5),gereed.notified()).await.is_err(),"Oude fadebevestiging wordt genegeerd");
            demping_gereed(Stop { id:"tweede".into() });
            assert!(tokio::time::timeout(std::time::Duration::from_millis(50),gereed.notified()).await.is_ok(),"Actuele fadebevestiging laat playback doorgaan");
        });
        { let slot = AFSPELEND.lock().unwrap(); assert!(slot.as_ref().unwrap().wacht); }
        drop(PreRoll("eerste".into(), true));
        assert!(actuele_spraak());
        drop(PreRoll("tweede".into(), true));
        assert!(AFSPELEND.lock().unwrap().is_none());
    }
}
