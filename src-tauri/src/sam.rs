use axum::{body::to_bytes, extract::Request, http::{header, StatusCode}, response::{IntoResponse, Response}, Json};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    time::SystemTime,
};

const SPRAAK_CACHE_MAX: usize = 100;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Engine { V3, V2 }
#[derive(Clone, Copy, PartialEq, Eq)]
enum Prioriteit { Live, Prefetch }

struct Actief {
    id: String,
    vlag: Arc<AtomicBool>,
    prioriteit: Prioriteit,
}

static ACTIEF: Mutex<Option<Actief>> = Mutex::new(None);
static WORKER: Mutex<Option<Arc<VoiceWorker>>> = Mutex::new(None);
// Afzonderlijk van synthese/prefetch: de korte fade vóór audio en de audio zelf.
struct Afspeelbeurt { id: String, wacht: bool, gereed: Arc<tokio::sync::Notify> }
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
fn reserveer_spraak(id: &str) -> Option<(Arc<tokio::sync::Notify>, bool, PreRoll)> {
    let mut slot = AFSPELEND.lock().ok()?;
    if let Some(vorige) = slot.as_ref() { speler(2, Some(&vorige.id), &[], 1.0); }
    let gereed = Arc::new(tokio::sync::Notify::new());
    *slot = Some(Afspeelbeurt { id: id.into(), wacht: true, gereed: gereed.clone() });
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


#[derive(Deserialize, Serialize, Clone)]
pub struct Stem {
    expressie: f64, cfg: f64, temperatuur: f64, pauze: f64, seed: u32,
    #[serde(rename = "herhalingsstraf", default = "standaard_herhalingsstraf")] herhalingsstraf: f64,
    #[serde(rename = "minP", default = "standaard_min_p")] min_p: f64,
    #[serde(rename = "topP", default = "standaard_top_p")] top_p: f64,
}

fn standaard_herhalingsstraf() -> f64 { 1.2 }
fn standaard_min_p() -> f64 { 0.05 }
fn standaard_top_p() -> f64 { 1.0 }

impl Stem {
    fn geldig(&self) -> bool {
        (0.0..=1.0).contains(&self.expressie) && (0.0..=1.0).contains(&self.cfg) &&
            (0.1..=1.0).contains(&self.temperatuur) && (0.0..=2.0).contains(&self.pauze) && self.seed <= 999999 &&
            (1.0..=2.0).contains(&self.herhalingsstraf) && (0.0..=0.25).contains(&self.min_p) && (0.1..=1.0).contains(&self.top_p)
    }
    fn basis() -> Self {
        Self { expressie: 0.4, cfg: 0.3, temperatuur: 0.45, pauze: 0.45, seed: 54, herhalingsstraf: 1.2, min_p: 0.05, top_p: 1.0 }
    }
}

#[derive(Deserialize, Serialize)]
pub struct Spraak {
    id: String,
    tekst: String,
    stem: Stem,
    #[serde(default)] engine: Option<String>,
    #[serde(default)] prioriteit: Option<String>,
}

#[derive(Deserialize)]
pub struct Stop { id: String }

#[derive(Deserialize)]
pub struct Warmup {
    #[serde(default)] engine: Option<String>,
    #[serde(default)] stem: Option<Stem>,
}

fn map() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/Gskin/Sam"))
}

impl Engine {
    fn van(waarde: Option<&str>) -> Option<Self> {
        match waarde.unwrap_or("v3") {
            "v3" => Some(Self::V3),
            "v2" => Some(Self::V2),
            _ => None,
        }
    }
    fn id(self) -> &'static str { if self == Self::V2 { "v2" } else { "v3" } }
    fn dir(self) -> PathBuf {
        let root = map().expect("HOME ontbreekt");
        if self == Self::V2 { root.with_file_name("V2") } else { root }
    }
    fn python(self) -> PathBuf { self.dir().join("venv/bin/python") }
    fn hf_home(self) -> PathBuf { self.dir().join("hf") }
    fn hub_model(self) -> &'static str {
        if self == Self::V2 { "models--ResembleAI--chatterbox" } else { "models--mlx-community--chatterbox-multilingual-v3" }
    }
    fn revisie(self) -> String {
        let basis = self.dir().join("hf/hub").join(self.hub_model()).join("refs/main");
        let hoofd = fs::read_to_string(basis).unwrap_or_default().trim().to_string();
        if self == Self::V2 {
            let turbo = self.dir().join("hf/hub/models--ResembleAI--chatterbox-turbo/refs/main");
            let extra = fs::read_to_string(turbo).unwrap_or_default().trim().to_string();
            return hoofd + "+" + &extra;
        }
        hoofd
    }
    fn model_id(self) -> &'static str {
        if self == Self::V2 { "chatterbox-multilingual-v2-meanflow" } else { "chatterbox-multilingual-v3" }
    }
    fn gereed(self) -> bool {
        if self == Self::V2 {
            return self.python().is_file() && map().is_some_and(|p| p.join("reference.wav").is_file()) &&
                snapshot_bestand(self.dir(), "models--ResembleAI--chatterbox", "t3_mtl23ls_v2.safetensors") &&
                snapshot_bestand(self.dir(), "models--ResembleAI--chatterbox", "s3gen.pt") &&
                snapshot_bestand(self.dir(), "models--ResembleAI--chatterbox", "ve.pt") &&
                snapshot_bestand(self.dir(), "models--ResembleAI--chatterbox", "grapheme_mtl_merged_expanded_v1.json") &&
                snapshot_bestand(self.dir(), "models--ResembleAI--chatterbox-turbo", "s3gen_meanflow.safetensors");
        }
        self.python().is_file() && map().is_some_and(|p| p.join("reference.wav").is_file()) &&
            snapshot_bestand(self.dir(), "models--mlx-community--chatterbox-multilingual-v3", "config.json") &&
            snapshot_bestand(self.dir(), "models--mlx-community--chatterbox-multilingual-v3", "model.safetensors") &&
            snapshot_bestand(self.dir(), "models--mlx-community--S3TokenizerV2", "model.safetensors")
    }
}

fn snapshot_bestand(dir: PathBuf, hub: &str, bestand: &str) -> bool {
    let Ok(revisie) = fs::read_to_string(dir.join("hf/hub").join(hub).join("refs/main")) else { return false; };
    let revisie = revisie.trim();
    !revisie.is_empty() && dir.join("hf/hub").join(hub).join("snapshots").join(revisie).join(bestand).is_file()
}

struct VoiceWorker {
    engine: Engine,
    child: Arc<Mutex<Child>>,
    stdin: Arc<Mutex<ChildStdin>>,
    reader: Arc<Mutex<BufReader<ChildStdout>>>,
}

impl VoiceWorker {
    fn actief(&self) -> bool {
        self.child.lock().ok().and_then(|mut kind| kind.try_wait().ok().flatten()).is_none()
    }
    fn stop(&self) {
        if let Ok(mut kind) = self.child.lock() {
            let _ = kind.kill();
            let _ = kind.wait();
        }
    }
    fn cancel(&self, id: &str) {
        if let Ok(mut stdin) = self.stdin.lock() {
            let _ = serde_json::to_writer(&mut *stdin, &json!({"type":"cancel","id":id}));
            let _ = stdin.write_all(b"\n");
            let _ = stdin.flush();
        }
    }
    fn synthesize(&self, invoer: &Spraak, stop: &AtomicBool) -> Result<Vec<u8>, String> {
        // Houd de hele aanvraag/antwoordcyclus in dezelfde volgorde.
        let mut reader = self.reader.lock().map_err(|_| "Sam gaf geen antwoord.".to_string())?;
        if stop.load(Ordering::SeqCst) { return Err("Spraakgeneratie geannuleerd.".into()); }
        {
            let mut stdin = self.stdin.lock().map_err(|_| "Sam is niet beschikbaar.".to_string())?;
            serde_json::to_writer(&mut *stdin, &json!({"type":"synthesize","id":invoer.id,"tekst":invoer.tekst,"stem":&invoer.stem}))
                .map_err(|_| "Sam kon de aanvraag niet ontvangen.".to_string())?;
            stdin.write_all(b"\n").map_err(|_| "Sam kon de aanvraag niet versturen.".to_string())?;
            stdin.flush().map_err(|_| "Sam kon de aanvraag niet versturen.".to_string())?;
        }
        lees_worker_antwoord(&mut *reader, &invoer.id, stop)
    }
}

fn lees_worker_antwoord(reader: &mut impl BufRead, id: &str, stop: &AtomicBool) -> Result<Vec<u8>, String> {
    let mut regel = String::new();
    let gelezen = reader.read_line(&mut regel).map_err(|_| "Sam gaf geen antwoord.".to_string())?;
    if gelezen == 0 { return Err("De Sam-worker is gestopt.".into()); }
    let antwoord: Value = serde_json::from_str(&regel).map_err(|_| "Sam gaf een ongeldig antwoord.".to_string())?;
    let correct_id = antwoord["id"].as_str() == Some(id);
    match antwoord["type"].as_str().unwrap_or("") {
        "audio" => {
            let lengte = antwoord["length"].as_u64().ok_or("Sam gaf geen audiolengte.".to_string())? as usize;
            let mut audio = vec![0u8; lengte];
            reader.read_exact(&mut audio).map_err(|_| "Sam gaf geen volledige audio terug.".to_string())?;
            let mut afsluiting = [0u8; 1];
            reader.read_exact(&mut afsluiting).map_err(|_| "Sam miste de audioafsluiting.".to_string())?;
            if afsluiting != [b'\n'] || !correct_id { return Err("Sam gaf audio voor een andere aanvraag terug.".into()); }
            if stop.load(Ordering::SeqCst) { return Err("Spraakgeneratie geannuleerd.".into()); }
            Ok(audio)
        }
        "cancelled" if correct_id => Err("Spraakgeneratie geannuleerd.".into()),
        "error" if correct_id => Err(antwoord["error"].as_str().unwrap_or("Sam kon geen spraak genereren.").to_string()),
        _ => Err("Sam gaf een onverwacht antwoord.".into()),
    }
}

fn worker_start(engine: Engine, stem: &Stem) -> Result<Arc<VoiceWorker>, String> {
    if !engine.gereed() {
        return Err(if engine == Engine::V2 {
            "De experimentele V2-engine is niet geïnstalleerd.".to_string()
        } else {
            "De lokale Sam-stem is nog niet geïnstalleerd.".to_string()
        });
    }
    let script = format!("{}\n{}", include_str!("../../scripts/voice-text.py"), include_str!("../../scripts/voice-worker.py"));
    let log = OpenOptions::new().create(true).append(true).open(engine.dir().join(format!("sam-{}-worker.log", engine.id())))
        .map_err(|_| "Het Sam-logbestand kon niet worden geopend.".to_string())?;
    let mut kind = Command::new(engine.python())
        .args(["-u", "-c", &script])
        .current_dir(engine.dir())
        .env("HF_HOME", engine.hf_home())
        .env("HF_HUB_OFFLINE", "1").env("HF_HUB_DISABLE_TELEMETRY", "1")
        .env("GSIN_ENGINE", engine.id())
        .env("GSIN_REFERENCE_WAV", map().unwrap().join("reference.wav"))
        .env("GSIN_STEM_JSON", serde_json::to_string(stem).unwrap_or_default())
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::from(log))
        .spawn().map_err(|_| "De Sam-worker kon niet starten.".to_string())?;
    let stdin = kind.stdin.take().ok_or("Sam-worker heeft geen stdin.".to_string())?;
    let stdout = kind.stdout.take().ok_or("Sam-worker heeft geen stdout.".to_string())?;
    let mut reader = BufReader::new(stdout);
    let mut regel = String::new();
    let gelezen = reader.read_line(&mut regel).map_err(|_| "De Sam-worker gaf geen startmelding.".to_string())?;
    if gelezen == 0 {
        let _ = kind.kill();
        let _ = kind.wait();
        return Err("De Sam-worker stopte tijdens het opstarten.".into());
    }
    let antwoord: Value = serde_json::from_str(&regel).unwrap_or_default();
    if antwoord["type"].as_str() != Some("ready") || antwoord["engine"].as_str() != Some(engine.id()) {
        let _ = kind.kill();
        let _ = kind.wait();
        return Err(antwoord["error"].as_str().unwrap_or("De Sam-worker kon niet worden geladen.").to_string());
    }
    Ok(Arc::new(VoiceWorker {
        engine,
        child: Arc::new(Mutex::new(kind)),
        stdin: Arc::new(Mutex::new(stdin)),
        reader: Arc::new(Mutex::new(reader)),
    }))
}

fn ensure_worker(engine: Engine, stem: &Stem) -> Result<Arc<VoiceWorker>, String> {
    let mut slot = WORKER.lock().map_err(|_| "Sam is niet beschikbaar.".to_string())?;
    if let Some(worker) = slot.as_ref() {
        if worker.engine == engine && worker.actief() {
            return Ok(worker.clone());
        }
        worker.stop();
        *slot = None;
    }
    let worker = worker_start(engine, stem)?;
    *slot = Some(worker.clone());
    Ok(worker)
}

fn cancel_worker(id: &str) {
    // Tijdens een modelstart is er nog geen aanvraag naar de worker gestuurd.
    // De stopvlag wordt vóór synthese gecontroleerd; wacht hier niet op laden.
    if let Ok(slot) = WORKER.try_lock() {
        if let Some(worker) = slot.as_ref() { worker.cancel(id); }
    }
}

pub fn warmup(invoer: Warmup) -> Response {
    let Some(engine) = Engine::van(invoer.engine.as_deref()) else { return fout(StatusCode::BAD_REQUEST, "Onbekende engine."); };
    let stem = invoer.stem.unwrap_or_else(Stem::basis);
    match ensure_worker(engine, &stem) {
        Ok(_) => Json(json!({"ok":true,"engine":engine.id()})).into_response(),
        Err(tekst) => fout(StatusCode::SERVICE_UNAVAILABLE, &tekst),
    }
}

pub fn status() -> Response {
    let worker_engine = WORKER.try_lock().ok().and_then(|slot| slot.as_ref().filter(|w| w.actief()).map(|w| w.engine.id()));
    let bezig = ACTIEF.lock().ok().map(|slot| slot.is_some()).unwrap_or(false);
    ([(header::CACHE_CONTROL, "no-store")], Json(json!({
        "beschikbaar": Engine::V3.gereed(),
        "v2Beschikbaar": Engine::V2.gereed(),
        "workerKlaar": worker_engine.is_some(),
        "workerEngine": worker_engine,
        "bezig": bezig,
    }))).into_response()
}

fn fout(code: StatusCode, tekst: &str) -> Response {
    (code, Json(json!({"error":tekst}))).into_response()
}

pub async fn stop(invoer: Stop) -> Response {
    if let Ok(actief) = ACTIEF.lock() {
        if let Some((id, vlag)) = actief.as_ref().map(|a| (a.id.clone(), a.vlag.clone())) {
            if id == invoer.id { vlag.store(true, Ordering::SeqCst); }
        }
    }
    cancel_worker(&invoer.id);
    let _ = op_hoofdthread(move || stop_afspeelbeurt(Some(&invoer.id))).await;
    StatusCode::NO_CONTENT.into_response()
}

pub fn stop_alles() {
    stop_afspeelbeurt(None);
    if let Ok(mut actief) = ACTIEF.lock() {
        if let Some(vorige) = actief.take() { vorige.vlag.store(true, Ordering::SeqCst); }
    }
    if let Ok(mut slot) = WORKER.lock() {
        if let Some(worker) = slot.take() { worker.stop(); }
    }
}

fn referentie_hash() -> String {
    let Some(pad) = map().map(|p| p.join("reference.wav")) else { return String::new(); };
    let Ok(bytes) = fs::read(pad) else { return String::new(); };
    format!("{:x}", Sha256::digest(bytes))
}

fn spraak_sleutel(invoer: &Spraak, engine: Engine) -> String {
    let tekst_lc = invoer.tekst.to_ascii_lowercase();
    let deepseek = ["deepseek", "deep seek", "deep-seek"].iter().any(|naam| tekst_lc.contains(naam));
    let reminder = tekst_lc.contains("reminder");
    let sorry = tekst_lc.contains("sorry") || tekst_lc.contains("sorrie");
    let sleutel = json!({
        "versie": 3,
        "tekst": invoer.tekst,
        "engine": engine.id(),
        "model": engine.model_id(),
        "modelRevisie": engine.revisie(),
        "referentieHash": referentie_hash(),
        "stem": invoer.stem,
        "preprocessing": (if engine == Engine::V2 { 3 } else { 2 }) + if deepseek { 1 } else { 0 } + if reminder { 2 } else { 0 } + if sorry { 4 } else { 0 } + if invoer.tekst.bytes().any(|b| b.is_ascii_digit()) { 16 } else { 0 },
    });
    format!("{:x}", Sha256::digest(serde_json::to_vec(&sleutel).unwrap_or_default()))
}

fn bewaar_spraak_cache(dir: &Path, pad: &Path, audio: &[u8], id: &str) {
    if fs::create_dir_all(dir).is_err() { return; }
    let tijdelijk = dir.join(format!(".{}.tmp", id));
    if fs::write(&tijdelijk, audio).is_err() { return; }
    if fs::rename(&tijdelijk, pad).is_err() {
        let _ = fs::remove_file(&tijdelijk);
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return; };
    let mut bestanden: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let pad = entry.path();
            if pad.extension().and_then(|e| e.to_str()) != Some("wav") { return None; }
            let tijd = entry.metadata().ok()?.modified().ok()?;
            Some((tijd, pad))
        })
        .collect();
    if bestanden.len() <= SPRAAK_CACHE_MAX { return; }
    bestanden.sort_by_key(|(tijd, _)| *tijd);
    let te_veel = bestanden.len() - SPRAAK_CACHE_MAX;
    for (_, oud) in bestanden.into_iter().take(te_veel) {
        let _ = fs::remove_file(oud);
    }
}

fn bewaarde_audio(pad: &Path) -> Option<Vec<u8>> {
    let audio = fs::read(pad).ok()?;
    if audio.len() >= 44 && &audio[..4] == b"RIFF" { Some(audio) } else { None }
}

fn annuleer_vorige(vorige: Actief) {
    vorige.vlag.store(true, Ordering::SeqCst);
    cancel_worker(&vorige.id);
}

pub async fn spraak(invoer: Spraak) -> Response {
    if invoer.id.len() != 36 || !invoer.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') ||
        invoer.tekst.trim().is_empty() || invoer.tekst.len() > 8000 || !invoer.stem.geldig() {
        return fout(StatusCode::BAD_REQUEST, "Ongeldige steminstellingen of tekst.");
    }
    let Some(engine) = Engine::van(invoer.engine.as_deref()) else { return fout(StatusCode::BAD_REQUEST, "Onbekende TTS-engine."); };
    if !engine.gereed() { return fout(StatusCode::SERVICE_UNAVAILABLE, "De gekozen spraakengine is niet geïnstalleerd."); }
    let prioriteit = if invoer.prioriteit.as_deref() == Some("prefetch") { Prioriteit::Prefetch } else { Prioriteit::Live };
    let cache_dir = engine.dir().join("spraak-cache");
    let cache_pad = cache_dir.join(format!("{}.wav", spraak_sleutel(&invoer, engine)));
    if let Some(audio) = bewaarde_audio(&cache_pad) {
        if prioriteit == Prioriteit::Live {
            if let Ok(mut slot) = ACTIEF.lock() {
                if let Some(vorige) = slot.take() { annuleer_vorige(vorige); }
            }
        }
        return ([(header::HeaderName::from_static("x-gskin-engine"), engine.id()), (header::CONTENT_TYPE, "audio/wav"), (header::CACHE_CONTROL, "no-store"), (header::HeaderName::from_static("x-gskin-cache"), "hit")], audio).into_response();
    }
    let vlag = Arc::new(AtomicBool::new(false));
    {
        let Ok(mut slot) = ACTIEF.lock() else { return fout(StatusCode::INTERNAL_SERVER_ERROR, "Sam is niet beschikbaar."); };
        if let Some(vorige) = slot.take() {
            if prioriteit == Prioriteit::Prefetch && vorige.prioriteit == Prioriteit::Live {
                *slot = Some(vorige);
                return fout(StatusCode::CONFLICT, "Sam is bezig met een andere spraakaanvraag.");
            }
            annuleer_vorige(vorige);
        }
        *slot = Some(Actief { id: invoer.id.clone(), vlag: vlag.clone(), prioriteit });
    }
    let id = invoer.id.clone();
    let resultaat = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        if vlag.load(Ordering::SeqCst) { return Err("Spraakgeneratie geannuleerd.".into()); }
        let worker = ensure_worker(engine, &invoer.stem)?;
        worker.synthesize(&invoer, &vlag)
    }).await;
    if let Ok(mut slot) = ACTIEF.lock() {
        if slot.as_ref().is_some_and(|a| a.id == id) { *slot = None; }
    }
    match resultaat {
        Ok(Ok(audio)) => {
            bewaar_spraak_cache(&cache_dir, &cache_pad, &audio, &id);
                ([(header::HeaderName::from_static("x-gskin-engine"), engine.id()), (header::CONTENT_TYPE, "audio/wav"), (header::CACHE_CONTROL, "no-store"), (header::HeaderName::from_static("x-gskin-cache"), "miss")], audio).into_response()
        }
        Ok(Err(tekst)) => fout(StatusCode::SERVICE_UNAVAILABLE, &tekst),
        Err(_) => fout(StatusCode::INTERNAL_SERVER_ERROR, "Sam kon geen spraak genereren."),
    }
}

// AVAudioPlayer runs on the macOS main queue; no WebKit autoplay permission is needed.
extern "C" {
    fn gskin_sam_audio(opdracht: i32, id: *const std::ffi::c_char, audio: *const u8, lengte: usize, snelheid: f64, gemiddeld: *mut f64, piek: *mut f64) -> i32;
}
fn speler(opdracht: i32, id: Option<&str>, audio: &[u8], snelheid: f64) -> i32 {
    let id = id.and_then(|id| std::ffi::CString::new(id).ok());
    unsafe { gskin_sam_audio(opdracht, id.as_ref().map_or(std::ptr::null(), |id| id.as_ptr()), audio.as_ptr(), audio.len(), snelheid, std::ptr::null_mut(), std::ptr::null_mut()) }
}
#[derive(Deserialize)]
pub struct Afspelen { id: String, snelheid: f64 }

pub async fn afspelen(invoer: Afspelen, request: Request) -> Response {
    if invoer.id.len() != 36 || !invoer.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') || !(0.75..=1.25).contains(&invoer.snelheid) {
        return fout(StatusCode::BAD_REQUEST, "Ongeldige afspeelaanvraag.");
    }
    let Ok(audio) = to_bytes(request.into_body(), 32 * 1024 * 1024).await else { return fout(StatusCode::BAD_REQUEST, "Ongeldige audio."); };
    if audio.len() < 44 || &audio[..4] != b"RIFF" { return fout(StatusCode::BAD_REQUEST, "Ongeldige audio."); }
    let id = invoer.id.clone();
    let Some(Some((gereed, video, pre_roll))) = op_hoofdthread(move || reserveer_spraak(&id)).await else { return fout(StatusCode::SERVICE_UNAVAILABLE, "Sam kon de audio niet voorbereiden."); };
    if video {
        // De speler bevestigt de laatste volume-instelling. Bij een verdwenen
        // of trage webview mag de briefing niet voor onbepaalde tijd wachten.
        let _ = tokio::time::timeout(std::time::Duration::from_millis(VIDEO_WACHT_MAX_MS), gereed.notified()).await;
        tokio::time::sleep(std::time::Duration::from_millis(VIDEO_SETTLE_MS)).await;
    }
    let resultaat = op_hoofdthread(move || {
        let gestart = AFSPELEND.lock().ok().and_then(|mut slot| {
            let s = slot.as_mut().filter(|s| s.id == invoer.id && s.wacht)?;
            let gestart = speler(1, Some(&invoer.id), &audio, invoer.snelheid) == 1;
            if gestart { s.wacht = false; }
            Some(gestart)
        });
        (gestart, pre_roll)
    }).await;
    match resultaat {
        Some((Some(true), mut pre_roll)) => { pre_roll.1 = false; Json(json!({"status":"spreekt"})).into_response() }
        Some((None, _)) => fout(StatusCode::CONFLICT, "Spraak geannuleerd."),
        _ => fout(StatusCode::SERVICE_UNAVAILABLE, "Sam kon de audio niet afspelen."),
    }
}

pub fn afspeelstatus(invoer: Stop) -> Response {
    let mut gemiddeld = -160.0;
    let mut piek = -160.0;
    let toestand = std::ffi::CString::new(invoer.id.as_str()).ok().map_or(2, |id| unsafe {
        gskin_sam_audio(0, id.as_ptr(), std::ptr::null(), 0, 1.0, &mut gemiddeld, &mut piek)
    });
    if toestand != 1 { meld_spraak_einde(Some(&invoer.id)); }
    let status = match toestand { 1 => "spreekt", 4 => "fout", _ => "klaar" };
    ([(header::CACHE_CONTROL, "no-store")], Json(json!({"status":status,"gemiddeld":gemiddeld,"piek":piek}))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    #[test]
    fn sam_demping_volgt_alleen_de_actuele_afspeelbeurt() {
        meld_spraak_einde(None);
        // Geen native audio-oproep in deze test: zet fictieve pre-rolls in het slot.
        let gereed = Arc::new(tokio::sync::Notify::new());
        *AFSPELEND.lock().unwrap() = Some(Afspeelbeurt { id:"tweede".into(), wacht:true, gereed:gereed.clone() });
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
    #[test]
    fn twee_audioframes_en_geannuleerde_aanvraag_blijven_gescheiden() {
        let data = b"{\"type\":\"audio\",\"id\":\"prefetch\",\"length\":4}\nCOFF\n{\"type\":\"audio\",\"id\":\"briefing\",\"length\":4}\nBRIE\n";
        let mut reader = Cursor::new(data);
        assert!(lees_worker_antwoord(&mut reader, "prefetch", &AtomicBool::new(true)).is_err());
        assert_eq!(lees_worker_antwoord(&mut reader, "briefing", &AtomicBool::new(false)).unwrap(), b"BRIE");
    }
    #[test]
    fn audio_van_andere_aanvraag_wordt_geweigerd() {
        let mut reader = Cursor::new(b"{\"type\":\"audio\",\"id\":\"prefetch\",\"length\":4}\nCOFF\n");
        assert!(lees_worker_antwoord(&mut reader, "briefing", &AtomicBool::new(false)).is_err());
    }
}
