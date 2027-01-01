//! Account-scoped local audit metadata. No mail content, prompts, addresses,
//! credentials or conversations belong in this log. Writers supply fixed
//! action/status labels and (optional) non-sensitive numeric metadata only.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write},
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicU64, Ordering}, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

const DAY: u64 = 86_400;
const RETENTION: u64 = 60 * DAY;
const PAGE: usize = 100;
const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
const ROLES: &[&str] = &["sam", "mail", "betalingen", "route", "nieuws", "onderzoek", "ontwerp", "schrijven", "kwaliteit"];
static LOCK: Mutex<()> = Mutex::new(());
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Entry {
    id: String,
    role: String,
    kind: String,
    label: String,
    detail: String,
    attention: bool,
    tijd: u64,
    #[serde(default,skip_serializing_if="Option::is_none")]
    assignment_ref: Option<String>,
}

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
fn valid_role(role: &str) -> bool { ROLES.contains(&role) }
fn valid_filter(role: &str) -> bool { valid_role(role) || matches!(role, "alle" | "aandacht") }
fn valid_kind(kind: &str) -> bool { !kind.is_empty() && kind.len() <= 48 && kind.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-') }
fn account_key(account: &str) -> Option<String> {
    let normalized = account.trim().to_ascii_lowercase();
    if normalized.len() > 254 || !normalized.contains('@') || normalized.chars().any(|c| c.is_control() || c.is_whitespace()) { return None; }
    Some(format!("{:x}", Sha256::digest(normalized.as_bytes())))
}
fn safe_metadata(s: &str, max: usize) -> Option<String> {
    let lower = s.to_ascii_lowercase();
    if s.contains('@') || s.contains("://") || s.chars().any(char::is_control) || ["bearer ", "api_key", "apikey", "password", "wachtwoord", "authorization", "eyjhb", "sk-", "ph_"].iter().any(|key| lower.contains(key)) { return None; }
    Some(s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect())
}
fn make_entry(role: &str, kind: &str, label: &str, detail: &str, attention: bool, timestamp: u64) -> Option<Entry> {
    if !valid_role(role) || !valid_kind(kind) || timestamp == 0 { return None; }
    let label = safe_metadata(label, 100)?;
    if label.is_empty() { return None; }
    let detail = safe_metadata(detail, 240)?;
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let seq = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    Some(Entry { id: format!("{nanos}-{seq}"), role: role.into(), kind: kind.into(), label, detail, attention, tijd: timestamp, assignment_ref:None })
}
fn private_dir(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(m) if !m.file_type().is_dir() => return Err(io::Error::other("Ongeldige logboekmap")),
        Ok(_) => {},
        Err(e) if e.kind() == io::ErrorKind::NotFound => match fs::create_dir(path) {
            Ok(_) => {},
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {},
            Err(e) => return Err(e),
        },
        Err(e) => return Err(e),
    }
    if !fs::symlink_metadata(path)?.file_type().is_dir() { return Err(io::Error::other("Ongeldige logboekmap")); }
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}
fn account_dir(account: &str) -> io::Result<PathBuf> {
    let key = account_key(account).ok_or(io::Error::other("Ongeldig account"))?;
    let base = PathBuf::from(std::env::var_os("HOME").ok_or(io::Error::other("Geen thuismap"))?).join(".gskin-agent-log");
    private_dir(&base)?;
    let dir = base.join(key);
    private_dir(&dir)?;
    Ok(dir)
}
fn day_path(dir: &Path, day: u64) -> PathBuf { dir.join(format!("{day}.jsonl")) }
fn day_from_path(path: &Path) -> Option<u64> {
    if path.extension()?.to_str()? != "jsonl" { return None; }
    let stem = path.file_stem()?.to_str()?;
    if stem.is_empty() || stem.len() > 8 || !stem.bytes().all(|c| c.is_ascii_digit()) { return None; }
    stem.parse().ok()
}
fn days_in(dir: &Path) -> io::Result<Vec<(u64, PathBuf)>> {
    let mut days = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let path = item.path();
        if !item.file_type()?.is_file() { continue; }
        if let Some(day) = day_from_path(&path) { days.push((day, path)); }
    }
    days.sort_unstable_by(|a,b| b.0.cmp(&a.0));
    Ok(days)
}
// Rotating UTC days keep storage bounded. The oldest partial day is filtered
// by the exact rolling cutoff below and removed when its day expires.
fn prune(dir: &Path, timestamp: u64) -> io::Result<()> {
    let oldest = timestamp.saturating_sub(RETENTION) / DAY;
    for (day, path) in days_in(dir)? { if day < oldest { fs::remove_file(path)?; } }
    Ok(())
}
fn append_at(dir: &Path, entry: &Entry) -> io::Result<()> {
    prune(dir, entry.tijd)?;
    let path = day_path(dir, entry.tijd / DAY);
    match fs::symlink_metadata(&path) {
        Ok(m) if !m.file_type().is_file() || m.len() >= MAX_FILE_BYTES => return Err(io::Error::other("Ongeldig of vol logboekbestand")),
        Ok(_) => {},
        Err(e) if e.kind() == io::ErrorKind::NotFound => {},
        Err(e) => return Err(e),
    }
    let mut line = serde_json::to_vec(entry).map_err(io::Error::other)?;
    line.push(b'\n');
    // If the previous process stopped mid-write, isolate its incomplete
    // row so it cannot consume the next valid event.
    if let Ok(mut previous) = File::open(&path) {
        if previous.metadata()?.len() > 0 {
            previous.seek(SeekFrom::End(-1))?;
            let mut last = [0u8;1];
            previous.read_exact(&mut last)?;
            if last[0] != b'\n' { line.insert(0,b'\n'); }
        }
    }
    let mut file = OpenOptions::new().create(true).append(true).mode(0o600).open(path)?;
    file.set_permissions(fs::Permissions::from_mode(0o600))?;
    // One bounded append under the process mutex, with a durable sync. All
    // previous rows stay intact if the process stops in the middle of a write.
    file.write_all(&line)?;
    file.sync_data()
}

/// The verified native caller supplies identity and fixed metadata; keep the
/// journal off the main task's critical path if local disk is unavailable.
pub(crate) fn append(account: &str, role: &str, kind: &str, label: &str, detail: &str, attention: bool) {
    let Some(entry) = make_entry(role, kind, label, detail, attention, now()) else { return; };
    let Ok(_lock) = LOCK.lock() else { return; };
    let result = account_dir(account).and_then(|dir| append_at(&dir, &entry));
    if result.is_err() { eprintln!("Focus-logboek: lokaal logevent niet opgeslagen"); }
}

pub(crate) fn append_with_reference(account:&str,role:&str,reference:&str,kind:&str,label:&str,detail:&str,attention:bool){
    if !crate::verified_work_owner(account)||reference.len()>24||!reference.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'-'|b'.')){return}
    let Some(mut entry)=make_entry(role,kind,label,detail,attention,now())else{return};entry.assignment_ref=Some(reference.into());
    let Ok(_lock)=LOCK.lock()else{return};if account_dir(account).and_then(|d|append_at(&d,&entry)).is_err(){eprintln!("Focus-logboek: opdrachtstatus niet opgeslagen");}
}
pub(crate) fn append_assignment(account:&str,role:&str,reference:&str,state:&str,evidence:&str){append_with_reference(account,role,reference,"assignment_transition","Opdrachtstatus",&format!("{state}: {evidence}"),matches!(state,"failed"|"unknown"|"awaiting_daan"))}

fn leap(y: i64) -> bool { y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) }
fn month_length(y: i64, m: i64) -> i64 {
    match m { 1|3|5|7|8|10|12 => 31, 4|6|9|11 => 30, 2 if leap(y) => 29, 2 => 28, _ => 0 }
}
// Gregorian dates to Unix days, with no external time-zone dependency.
fn civil_day(mut y: i64, m: i64, d: i64) -> i64 {
    if m <= 2 { y -= 1; }
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}
fn last_sunday(y: i64, m: i64) -> i64 { let last = month_length(y,m); last - (civil_day(y,m,last)+4).rem_euclid(7) }
fn amsterdam_day(s: &str) -> Option<(u64,u64)> {
    if s.len() != 10 || s.as_bytes()[4] != b'-' || s.as_bytes()[7] != b'-' { return None; }
    if !s.bytes().enumerate().all(|(i,c)| matches!(i,4|7) || c.is_ascii_digit()) { return None; }
    let y: i64 = s[0..4].parse().ok()?; let m: i64 = s[5..7].parse().ok()?; let d: i64 = s[8..].parse().ok()?;
    if !(1971..=9999).contains(&y) || !(1..=12).contains(&m) || d<1 || d>month_length(y,m) { return None; }
    let march = last_sunday(y,3); let oct = last_sunday(y,10);
    // Transition occurs after midnight on the day itself. Amsterdam uses
    // the EU summer-time rule; retention concerns current dates only.
    let summer = (4..=9).contains(&m) || (m==3 && d>march) || (m==10 && d<=oct);
    let start = civil_day(y,m,d)*DAY as i64 - if summer {7200} else {3600};
    let length = DAY as i64 + if m==3 && d==march {-3600} else if m==10 && d==oct {3600} else {0};
    Some((u64::try_from(start).ok()?, u64::try_from(start+length).ok()?))
}
fn read_day(path: &Path) -> io::Result<Vec<Entry>> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.file_type().is_file() || meta.len() > MAX_FILE_BYTES { return Err(io::Error::other("Ongeldig logboekbestand")); }
    let file = File::open(path)?;
    let mut result = Vec::new();
    let mut reader = BufReader::new(file);
    let mut line = Vec::new();
    loop {
        line.clear();
        if reader.read_until(b'\n',&mut line)? == 0 { break; }
        if line.len() > 4096 { continue; }
        if let Ok(entry) = serde_json::from_slice::<Entry>(&line) {
            if valid_role(&entry.role) && valid_kind(&entry.kind) && safe_metadata(&entry.label,100).is_some() && safe_metadata(&entry.detail,240).is_some() { result.push(entry); }
        }
        // A truncated final line after a crash is not a fabricated event.
    }
    Ok(result)
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) struct PhonicHistoryMinimum{pub samples:u64,pub calls:u32,pub first:u64,pub last:u64}
fn phonic_queued_samples(detail:&str)->Option<u64>{
    let d=detail.split_once("Audio: ")?.1;let words=d.split_whitespace().collect::<Vec<_>>();
    // Actual post-ready queued samples only. No raw samples (preflight),
    // no guessed connection duration or provider billing.
    if words.len()<12||!words[0].starts_with("raw=")||!words[1].starts_with("clean=")||!words[2].starts_with("sent=")||!words[3].starts_with("capture="){return None}
    let queued=words[4].strip_prefix("queued=")?.parse::<u64>().ok()?;
    let sent=words.iter().find_map(|s|s.strip_prefix("sends="))?.parse::<u64>().ok()?;
    (queued>0&&queued<=300*16_000&&sent>0).then_some(queued)
}
pub(crate) fn phonic_history_minimum(account:&str,day_start:u64,before:u64)->Option<PhonicHistoryMinimum>{
    if !crate::verified_work_owner(account)||before<=day_start.saturating_add(300)||before-day_start>26*3600||before>now(){return None}
    let _guard=LOCK.lock().ok()?;let dir=account_dir(account).ok()?;let mut result=PhonicHistoryMinimum{samples:0,calls:0,first:u64::MAX,last:0};let mut seen=std::collections::BTreeSet::new();
    for file_day in day_start/DAY..=before/DAY{
        let path=day_path(&dir,file_day);if !path.is_file(){continue}
        for e in read_day(&path).ok()?{
            // The hard live cap is five minutes. Exclude any session whose
            // closure might straddle the day boundary or measurement start.
            if e.role!="sam"||e.tijd<day_start+300||e.tijd>=before||e.tijd/DAY!=file_day||!matches!(e.kind.as_str(),"call_closed"|"call_idle_closed"|"call_research_handoff"|"call_provider_closed"|"call_transport_failed"|"call_send_queue_full"|"call_duration_limit"|"call_audio_overflow"|"call_provider_timeout")||!seen.insert(e.id){continue}
            if let Some(samples)=phonic_queued_samples(&e.detail){result.samples=result.samples.checked_add(samples)?;result.calls+=1;result.first=result.first.min(e.tijd);result.last=result.last.max(e.tijd);}
        }
    }
    (result.samples>0&&result.samples<=26*3600*16_000).then_some(result)
}
#[cfg(test)]#[test]fn phonic_history_queued_only(){assert_eq!(phonic_queued_samples("Call. Audio: raw=-5dB clean=-5dB sent=-5dB capture=20000 queued=16000 cv=2 rv=2 turns=1 routes=0 backlog=0 sends=50 batches=0."),Some(16000));assert!(phonic_queued_samples("Audio: raw=-160dB clean=-160dB sent=-160dB capture=50000 queued=0 cv=0 rv=0 turns=0 routes=1 backlog=0 sends=0 batches=0.").is_none());}
fn list_at(dir: &Path, role: &str, day: Option<&str>, offset: usize, timestamp: u64) -> io::Result<Value> {
    if !valid_filter(role) || offset > 1_000_000 { return Err(io::Error::other("Ongeldig logboekfilter")); }
    let (begin,end) = match day { Some(s) if !s.is_empty() => amsterdam_day(s).ok_or(io::Error::other("Ongeldige datum"))?, _ => (0,u64::MAX) };
    prune(dir,timestamp)?;
    let cutoff = timestamp.saturating_sub(RETENTION);
    let mut entries = Vec::new();
    let mut skip = offset;
    for (file_day,path) in days_in(dir)? {
        let start = file_day * DAY;
        if start >= end || start.saturating_add(DAY) <= begin.max(cutoff) || start > timestamp { continue; }
        for entry in read_day(&path)?.into_iter().rev() {
            if entry.tijd < cutoff || entry.tijd > timestamp || entry.tijd < begin || entry.tijd >= end || entry.tijd / DAY != file_day { continue; }
            if role != "alle" && if role == "aandacht" { !entry.attention } else { entry.role != role } { continue; }
            if skip > 0 { skip -= 1; continue; }
            if entries.len() == PAGE { return Ok(json!({"entries":entries,"has_more":true,"available":true})); }
            entries.push(entry);
        }
    }
    Ok(json!({"entries":entries,"has_more":false,"available":true}))
}
/// Native account ownership must be checked before invoking this method.
// Fixed legacy writer rejection may classify a proven, not-yet-dispatched
// operation for one corrective continuation; it is not authorization.
fn writer_format_failure_at(dir:&Path,reference:&str,at:u64)->bool{let Ok(meta)=fs::symlink_metadata(day_path(dir,at/DAY))else{return false};if !meta.file_type().is_file()||meta.len()>MAX_FILE_BYTES{return false}let Ok(file)=File::open(day_path(dir,at/DAY))else{return false};let mut failures=0;let mut exact=false;let mut rejection=false;for line in BufReader::new(file).lines(){let Ok(line)=line else{return false};if line.len()>4096{continue}let Ok(e)=serde_json::from_str::<Entry>(&line)else{continue};if e.role!="schrijven"||e.tijd.abs_diff(at)>2{continue}if e.kind=="assignment_transition"&&e.detail=="failed: work_failed"{failures+=1;exact|=e.assignment_ref.as_deref()==Some(reference);}if (e.kind=="write_rejected"&&e.label=="Adviesconcept niet veilig"&&e.detail=="Bronverwijzingen, cijfers of tekstvorm konden niet veilig worden bevestigd.")||e.kind=="write_format_rejected"&&e.label=="Adviesconcept niet veilig"{rejection=true;}}exact&&failures==1&&rejection}
fn authoring_waiting_packages_at(dir:&Path,packages:&[(String,String,u64)],at:u64)->bool{if packages.len()!=2||packages[0].0==packages[1].0||!packages.iter().any(|p|p.1=="ontwerp")||!packages.iter().any(|p|p.1=="kwaliteit"){return false}let Some(start)=packages.iter().map(|p|p.2).min()else{return false};if start>at||at-start>3600{return false}let mut accepted=[false;2];for day in start/DAY..=at/DAY{let path=day_path(dir,day);let Ok(meta)=fs::symlink_metadata(&path)else{return false};if !meta.file_type().is_file()||meta.len()>MAX_FILE_BYTES{return false}let Ok(file)=File::open(&path)else{return false};for line in BufReader::new(file).lines(){let Ok(line)=line else{return false};if line.len()>4096{continue}let Ok(e)=serde_json::from_str::<Entry>(&line)else{continue};if e.kind!="assignment_transition"||e.tijd<start||e.tijd>at{continue}for (i,(reference,role,created)) in packages.iter().enumerate(){if e.role==*role&&e.assignment_ref.as_deref()==Some(reference.as_str())&&e.tijd>=*created{match e.detail.as_str(){"accepted: accepted"=>accepted[i]=true,"unknown: interrupted"=>{},_=>return false}}}}}accepted.into_iter().all(|v|v)}
pub(crate) fn authoring_waiting_packages(account:&str,packages:&[(String,String,u64)],at:u64)->bool{let t=now();if !crate::verified_work_owner(account)||crate::screen_lock::locked()||at>t||t-at>3600{return false}let Ok(_lock)=LOCK.lock()else{return false};account_dir(account).is_ok_and(|dir|authoring_waiting_packages_at(&dir,packages,t))}
pub(crate) fn writer_format_failure(account:&str,reference:&str,at:u64)->bool{if !crate::verified_work_owner(account)||crate::screen_lock::locked()||at>now()||now()-at>3600{return false}let Ok(_lock)=LOCK.lock()else{return false};account_dir(account).is_ok_and(|dir|writer_format_failure_at(&dir,reference,at))}
pub(crate) fn list(account: &str, role: &str, day: Option<&str>, offset: usize) -> Value {
    let result = LOCK.lock().map_err(|_|io::Error::other("Logboek bezet")).and_then(|_lock|account_dir(account).and_then(|dir|list_at(&dir,role,day,offset,now())));
    result.unwrap_or_else(|_|json!({"entries":[],"has_more":false,"available":false,"error":"Lokaal logboek niet beschikbaar"}))
}

// Read-only bounded projection for the explicit team-status question. It reads
// timestamps and fixed event kinds only; no journal entry text is returned.
#[derive(Default,Serialize)]struct TeamMeta{
    bronstatus:Option<&'static str>,bronstatus_op:Option<u64>,laatste_bron_succes:Option<u64>,
    laatste_werkfase_afgerond:Option<u64>,meldingstatus:Option<&'static str>,meldingstatus_op:Option<u64>,
    ontwerpstatus:Option<&'static str>,ontwerpstatus_op:Option<u64>,
}
#[derive(Deserialize)]struct TeamEvent{role:String,kind:String,tijd:u64}
fn team_at(dir:&Path,roles:&[&str],timestamp:u64)->io::Result<Value>{
    use std::collections::BTreeMap;
    let mut result:BTreeMap<&str,TeamMeta>=roles.iter().copied().filter(|r|valid_role(r)).map(|r|(r,TeamMeta::default())).collect();
    if result.is_empty(){return Ok(json!({"beschikbaar":true,"volledig":true,"rollen":result}))}
    let mut remaining=1024*1024usize;let mut volledig=true;
    let cutoff=timestamp.saturating_sub(RETENTION);
    for (day,path) in days_in(dir)?{
        if day.saturating_mul(DAY).saturating_add(DAY)<=cutoff||day.saturating_mul(DAY)>timestamp{continue}
        if remaining==0{volledig=false;break}
        let meta=fs::symlink_metadata(&path)?;
        if !meta.file_type().is_file()||meta.len()>MAX_FILE_BYTES{return Err(io::Error::other("Ongeldig logboekbestand"))}
        let n=meta.len().min(remaining as u64) as usize;let start=meta.len()-n as u64;
        let mut file=File::open(path)?;file.seek(SeekFrom::Start(start))?;let mut bytes=Vec::with_capacity(n);file.take(n as u64).read_to_end(&mut bytes)?;remaining=remaining.saturating_sub(bytes.len());
        let slice=if start>0{volledig=false;bytes.iter().position(|b|*b==b'\n').map(|i|&bytes[i+1..]).unwrap_or(&[])}else{&bytes};
        for line in slice.rsplit(|b|*b==b'\n'){
            if line.is_empty(){continue}
            if line.len()>4096{volledig=false;continue}
            let Ok(e)=serde_json::from_slice::<TeamEvent>(line)else{volledig=false;continue};
            if e.tijd<cutoff||e.tijd>timestamp||e.tijd/DAY!=day{continue}
            let Some(r)=result.get_mut(e.role.as_str())else{continue};
            match e.kind.as_str(){
                "source_ok"=>{if r.laatste_bron_succes.is_none(){r.laatste_bron_succes=Some(e.tijd);}if r.bronstatus.is_none(){r.bronstatus=Some("beschikbaar");r.bronstatus_op=Some(e.tijd);}},
                "source_failed"=>{if r.bronstatus.is_none(){r.bronstatus=Some("niet_beschikbaar");r.bronstatus_op=Some(e.tijd);}},
                "task_finished"=>{if r.laatste_werkfase_afgerond.is_none(){r.laatste_werkfase_afgerond=Some(e.tijd);}},
                "design_prepared"|"design_applied"|"design_failed"=>if r.ontwerpstatus.is_none(){r.ontwerpstatus=Some(match e.kind.as_str(){"design_applied"=>"toegepast","design_failed"=>"niet_bevestigd",_=>"voorbereid"});r.ontwerpstatus_op=Some(e.tijd);},
                "speech_delivered"|"speech_failed"|"alert_prepared"=>if r.meldingstatus.is_none(){r.meldingstatus=Some(match e.kind.as_str(){"speech_delivered"=>"uitgesproken","speech_failed"=>"niet_uitgesproken",_=>"klaargelegd"});r.meldingstatus_op=Some(e.tijd);},
                _=>{}
            }
        }
        if start>0{break}
    }
    Ok(json!({"beschikbaar":true,"volledig":volledig,"rollen":result}))
}
pub(crate) fn team_metadata(account:&str,roles:&[&str])->Value{
    let unavailable=||json!({"beschikbaar":false,"volledig":false,"rollen":{}});
    let Some(key)=account_key(account)else{return unavailable()};
    let Some(home)=std::env::var_os("HOME")else{return unavailable()};
    let base=PathBuf::from(home).join(".gskin-agent-log");let dir=base.join(key);
    let Ok(_lock)=LOCK.try_lock()else{return unavailable()};
    for p in [&base,&dir]{
        match fs::symlink_metadata(p){
            Ok(m)if m.file_type().is_dir()=>{},
            Err(e)if e.kind()==io::ErrorKind::NotFound=>return json!({"beschikbaar":true,"volledig":true,"rollen":{}}),
            _=>return unavailable(),
        }
    }
    team_at(&dir,roles,now()).unwrap_or_else(|_|unavailable())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(PathBuf);
    impl Temp { fn new() -> Self { let path = std::env::temp_dir().join(format!("focus-log-fixture-{}-{}",std::process::id(),SEQUENCE.fetch_add(1,Ordering::Relaxed))); private_dir(&path).unwrap(); Self(path) } }
    #[test] fn rebooted_waiting_authoring_packages_require_accepted_and_no_start_audit(){let d=Temp::new();let at=1798675200;let specs:Vec<(String,String,u64)>=vec![("2026-0014.59".into(),"kwaliteit".into(),at),("2026-0014.60".into(),"ontwerp".into(),at)];for (reference,role,_) in &specs{let mut e=make_entry(role,"assignment_transition","Opdrachtstatus","accepted: accepted",false,at).unwrap();e.assignment_ref=Some(reference.clone());append_at(&d.0,&e).unwrap();}assert!(authoring_waiting_packages_at(&d.0,&specs,at+10));let mut e=make_entry("kwaliteit","assignment_transition","Opdrachtstatus","unknown: interrupted",true,at+10).unwrap();e.assignment_ref=Some(specs[0].0.clone());append_at(&d.0,&e).unwrap();assert!(authoring_waiting_packages_at(&d.0,&specs,at+10));e.detail="running: work_started".into();e.tijd=at+1;append_at(&d.0,&e).unwrap();assert!(!authoring_waiting_packages_at(&d.0,&specs,at+10));}
    #[test] fn exact_legacy_writer_format_rejection_is_not_generic_failure(){let d=Temp::new();let at=1798675200;let mut fail=make_entry("schrijven","assignment_transition","Opdrachtstatus","failed: work_failed",true,at).unwrap();fail.assignment_ref=Some("2026-0014.61".into());append_at(&d.0,&fail).unwrap();assert!(!writer_format_failure_at(&d.0,"2026-0014.61",at));let e=make_entry("schrijven","write_rejected","Adviesconcept niet veilig","Bronverwijzingen, cijfers of tekstvorm konden niet veilig worden bevestigd.",true,at).unwrap();append_at(&d.0,&e).unwrap();assert!(writer_format_failure_at(&d.0,"2026-0014.61",at));assert!(!writer_format_failure_at(&d.0,"2026-0014.62",at));fail.assignment_ref=Some("2026-0014.62".into());append_at(&d.0,&fail).unwrap();assert!(!writer_format_failure_at(&d.0,"2026-0014.61",at));}
    impl Drop for Temp { fn drop(&mut self) { let _=fs::remove_dir_all(&self.0); } }
    fn add(dir:&Path, role:&str, time:u64, attention:bool) { append_at(dir,&make_entry(role,"test","Fictieve taak","Bron gecontroleerd",attention,time).unwrap()).unwrap(); }
    #[test] fn persistence_filters_pages_and_retention() {
        let dir = Temp::new(); let now=2_000_000_000;
        add(&dir.0,"mail",now-RETENTION-2*DAY,true);
        for i in 0..103 { add(&dir.0,"route",now-103+i,i%2==0); }
        add(&dir.0,"sam",now,true);
        let all=list_at(&dir.0,"alle",None,0,now).unwrap();
        assert_eq!(all["entries"].as_array().unwrap().len(),PAGE);
        assert_eq!(all["entries"][0]["role"],"sam"); assert_eq!(all["has_more"],true);
        let tail=list_at(&dir.0,"alle",None,PAGE,now).unwrap(); assert_eq!(tail["entries"].as_array().unwrap().len(),4); assert_eq!(tail["has_more"],false);
        let attention=list_at(&dir.0,"aandacht",None,0,now).unwrap(); assert_eq!(attention["entries"].as_array().unwrap().len(),53);
        assert_eq!(list_at(&dir.0,"mail",None,0,now).unwrap()["entries"].as_array().unwrap().len(),0);
        assert_eq!(days_in(&dir.0).unwrap().len(),1);
        assert_eq!(fs::metadata(day_path(&dir.0,now/DAY)).unwrap().permissions().mode()&0o777,0o600);
    }
    #[test] fn local_date_and_daylight_saving() {
        assert_eq!(civil_day(1970,1,1),0);
        let normal=amsterdam_day("2026-12-30").unwrap(); assert_eq!(normal.1-normal.0,DAY);
        let spring=amsterdam_day("2027-03-28").unwrap(); assert_eq!(spring.1-spring.0,23*3600);
        let autumn=amsterdam_day("2027-10-31").unwrap(); assert_eq!(autumn.1-autumn.0,25*3600);
        assert_eq!(amsterdam_day("2027-03-29").unwrap().0,spring.1);
        assert_eq!(amsterdam_day("2027-11-01").unwrap().0,autumn.1);
        assert!(amsterdam_day("2027-02-29").is_none()); assert!(amsterdam_day("é2027-02-").is_none());
        let dir=Temp::new(); add(&dir.0,"route",normal.0-1,false);add(&dir.0,"route",normal.0,false);add(&dir.0,"route",normal.1-1,false);add(&dir.0,"route",normal.1,false);
        assert_eq!(list_at(&dir.0,"route",Some("2026-12-30"),0,normal.1).unwrap()["entries"].as_array().unwrap().len(),2);
    }
    #[test] fn account_and_sensitive_data_guards() {
        assert_eq!(account_key(" OWNER@EXAMPLE.INVALID "),account_key("owner@example.invalid"));
        assert_ne!(account_key("owner@example.invalid"),account_key("other@example.invalid"));
        assert!(account_key("../invalid").is_none());
        assert!(make_entry("sam","taak","Fictief","test@example.invalid",false,now()).is_none());
        assert!(make_entry("sam","taak","Fictief","Bearer test",false,now()).is_none());
        assert!(make_entry("bad","taak","Fictief","",false,now()).is_none());
        assert!(make_entry("sam","bad kind","Fictief","",false,now()).is_none());
    }
    #[test] fn malformed_rows_are_not_fabricated() {
        let dir=Temp::new();let t=2_000_000_000;add(&dir.0,"sam",t,false);
        let mut f=OpenOptions::new().append(true).open(day_path(&dir.0,t/DAY)).unwrap();f.write_all(b"{truncated\xff").unwrap();
        drop(f);add(&dir.0,"sam",t,false);
        assert_eq!(list_at(&dir.0,"sam",None,0,t).unwrap()["entries"].as_array().unwrap().len(),2);
    }
}
