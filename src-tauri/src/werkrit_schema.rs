//! Explicit owner-confirmed work commute schedule; local account-scoped store.
//! No route geometry, location, user log or Supabase write.
use serde::{Deserialize,Serialize};
use std::{fs,io::{Read,Write},os::unix::fs::{OpenOptionsExt,PermissionsExt},path::Path,sync::Mutex};
use tauri::Manager;
static DISK:Mutex<()>=Mutex::new(());
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(deny_unknown_fields)]
pub struct WerkritSchema{pub adres:String,pub dagen:Vec<u8>,pub aankomst:String}
#[derive(Clone,Debug,Serialize,PartialEq,Eq)]
pub struct WerkritStand{pub schema:Option<WerkritSchema>,pub ingesteld:bool}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WerkritVraag{pub account:String, #[serde(deserialize_with="schema_vereist")] pub schema:Option<WerkritSchema>}
fn schema_vereist<'de,D:serde::Deserializer<'de>>(d:D)->Result<Option<WerkritSchema>,D::Error>{Option::<WerkritSchema>::deserialize(d)}
pub fn valideer(mut s:WerkritSchema)->Option<WerkritSchema>{
    let adres=crate::route_monitor::ingesteld_werkadres(&s.adres)?;
    if adres!=s.adres||s.dagen.is_empty()||s.dagen.len()>5||s.dagen.iter().any(|d|!(1..=5).contains(d)){return None}
    s.dagen.sort_unstable();if s.dagen.windows(2).any(|p|p[0]==p[1]){return None}
    let b=s.aankomst.as_bytes();if b.len()!=5||b[2]!=b':'||![b[0],b[1],b[3],b[4]].iter().all(u8::is_ascii_digit)||(b[0]-b'0')*10+b[1]-b'0'>23||(b[3]-b'0')*10+b[4]-b'0'>59{return None}
    Some(s)
}
fn secure_dir(p:&Path)->Result<(),&'static str>{fs::create_dir_all(p).map_err(|_|"Werkritmap niet beschikbaar.")?;let m=fs::symlink_metadata(p).map_err(|_|"Werkritmap niet beschikbaar.")?;if m.file_type().is_symlink()||!m.is_dir(){return Err("Werkritmap niet beschikbaar.")};fs::set_permissions(p,fs::Permissions::from_mode(0o700)).map_err(|_|"Werkritmap niet beschikbaar.")}
fn load_at(p:&Path)->Result<WerkritStand,&'static str>{
    if p.exists()&&fs::symlink_metadata(p).map_err(|_|"Werkrit niet leesbaar.")?.file_type().is_symlink(){return Err("Werkrit niet leesbaar.")}
    let name=p.join("werkrit.json");match fs::symlink_metadata(&name){
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(WerkritStand{schema:None,ingesteld:false}),
        Ok(m) if m.is_file()&&m.len()<=4096=>{let mut b=Vec::new();fs::File::open(name).and_then(|f|f.take(4097).read_to_end(&mut b)).map_err(|_|"Werkrit niet leesbaar.")?;let schema:Option<WerkritSchema>=serde_json::from_slice(&b).map_err(|_|"Werkrit niet leesbaar.")?;let schema=match schema{Some(s)=>Some(valideer(s).ok_or("Werkrit niet leesbaar.")?),None=>None};Ok(WerkritStand{schema,ingesteld:true})},
        _=>Err("Werkrit niet leesbaar.")
    }
}
fn save_at(p:&Path,schema:Option<WerkritSchema>,permit:&impl Fn()->bool)->Result<WerkritStand,&'static str>{
    let schema=match schema{Some(s)=>Some(valideer(s).ok_or("Werkrit ongeldig.")?),None=>None};if !permit(){return Err("Werkrit niet toegestaan.")}
    secure_dir(p.parent().ok_or("Werkritmap niet beschikbaar.")?)?;secure_dir(p)?;
    let mut random=[0u8;16];getrandom::fill(&mut random).map_err(|_|"Werkrit niet opgeslagen.")?;let tmp=p.join(format!("werkrit-tmp-{}",random.iter().map(|x|format!("{x:02x}")).collect::<String>()));
    let mut f=fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).map_err(|_|"Werkrit niet opgeslagen.")?;
    let result=(||{let b=serde_json::to_vec(&schema).map_err(|_|"Werkrit niet opgeslagen.")?;f.write_all(&b).and_then(|_|f.sync_all()).map_err(|_|"Werkrit niet opgeslagen.")?;if !permit(){return Err("Werkrit niet toegestaan.")}fs::rename(&tmp,p.join("werkrit.json")).map_err(|_|"Werkrit niet opgeslagen.")?;Ok(WerkritStand{schema,ingesteld:true})})();
    if result.is_err(){let _=fs::remove_file(tmp);}result
}
pub fn lees(account:&str)->Result<WerkritStand,&'static str>{
    if !crate::verified_work_owner(account){return Err("Werkrit niet toegestaan.")}
    let _guard=DISK.lock().map_err(|_|"Werkrit niet leesbaar.")?;let d=crate::brain::dir(account).ok_or("Werkrit niet leesbaar.")?;let v=load_at(&d)?;
    if !crate::verified_work_owner(account){return Err("Werkrit niet toegestaan.")}Ok(v)
}
pub fn bewaar(account:&str,schema:Option<WerkritSchema>)->Result<WerkritStand,&'static str>{
    bewaar_met_toestemming(account,schema,&||true)
}
pub fn bewaar_met_toestemming(account:&str,schema:Option<WerkritSchema>,extern_toegestaan:&impl Fn()->bool)->Result<WerkritStand,&'static str>{
    let permit=||crate::verified_work_owner(account)&&extern_toegestaan();if !permit(){return Err("Werkrit niet toegestaan.")}
    let result={let _guard=DISK.lock().map_err(|_|"Werkrit niet opgeslagen.")?;let d=crate::brain::dir(account).ok_or("Werkrit niet opgeslagen.")?;save_at(&d,schema,&permit)?};
    if !permit(){return Err("Werkrit niet toegestaan.")}
    // Only a change notification, never the address or schedule in an event.
    if let Some(w)=crate::HOOFD_APP.get().and_then(|a|a.get_webview_window("main")){let _=w.eval("window.dispatchEvent(new Event('gskin:werkrit-canonical'))");}
    Ok(result)
}
#[cfg(test)]mod tests{use super::*;#[test]fn canonical_schema_absent_save_reload_clear(){let p=std::env::temp_dir().join(format!("focus-werkrit-fixture-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())).join("account");assert_eq!(load_at(&p).unwrap(),WerkritStand{schema:None,ingesteld:false});let s=WerkritSchema{adres:"Voorbeeldlaan 100, 1234 AB Voorbeeldstad".into(),dagen:vec![1,3],aankomst:"08:30".into()};assert!(save_at(&p,Some(s.clone()),&||false).is_err());assert!(save_at(&p,Some(s.clone()),&||true).unwrap().ingesteld);assert_eq!(load_at(&p).unwrap().schema,Some(s));assert_eq!(fs::metadata(p.join("werkrit.json")).unwrap().permissions().mode()&0o777,0o600);assert_eq!(save_at(&p,None,&||true).unwrap(),WerkritStand{schema:None,ingesteld:true});assert_eq!(load_at(&p).unwrap(),WerkritStand{schema:None,ingesteld:true});fs::remove_dir_all(p.parent().unwrap()).unwrap();}}
