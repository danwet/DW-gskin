//! One owner-authorized fixed Phonic greeting. No live/user audio, no automatic retry.
use sha2::{Digest,Sha256};
use std::{fs,io::{Read,Write},os::unix::fs::{OpenOptionsExt,PermissionsExt},path::{Path,PathBuf}};
pub const TEXT:&str="Hé Daan?";
pub const MODEL:&str="phonic-1.1";
const MAX:usize=44+24_000*2*8;
pub enum Slot{Ready(Vec<u8>),Generate,Unavailable}
fn failure()->std::io::Error{std::io::Error::other("Begroetingsopslag niet beschikbaar")}
fn secure(p:&Path)->std::io::Result<()> {fs::create_dir_all(p)?;let m=fs::symlink_metadata(p)?;if !m.file_type().is_dir(){return Err(failure())}fs::set_permissions(p,fs::Permissions::from_mode(0o700))}
fn read(p:&Path,max:usize)->std::io::Result<Vec<u8>>{let m=fs::symlink_metadata(p)?;if !m.file_type().is_file()||m.len()>max as u64{return Err(failure())}let mut b=Vec::new();fs::File::open(p)?.take(max as u64+1).read_to_end(&mut b)?;if b.len()>max{return Err(failure())}Ok(b)}
fn key(voice:&str)->String{format!("{:x}",Sha256::digest(format!("v1\0{MODEL}\0{TEXT}\0{voice}").as_bytes()))}
pub fn exact_transcript(s:&str)->bool{let v:String=s.to_lowercase().chars().map(|c|match c{'é'|'è'|'ê'=>'e',c if c.is_alphanumeric()=>c,_=>' '}).collect();v.split_whitespace().eq(["he","daan"])||v.split_whitespace().eq(["hey","daan"])}
pub fn valid_wav(w:&[u8])->bool{if w.len()<46||w.len()>MAX||w.len()%2!=0{return false}let n=(w.len()-44) as u32;w[..4]==*b"RIFF"&&w[4..8]==(n+36).to_le_bytes()&&w[8..16]==*b"WAVEfmt "&&w[16..20]==16u32.to_le_bytes()&&w[20..22]==1u16.to_le_bytes()&&w[22..24]==1u16.to_le_bytes()&&w[24..28]==24_000u32.to_le_bytes()&&w[28..32]==48_000u32.to_le_bytes()&&w[32..34]==2u16.to_le_bytes()&&w[34..36]==16u16.to_le_bytes()&&w[36..40]==*b"data"&&w[40..44]==n.to_le_bytes()&&w[44..].chunks_exact(2).any(|p|i16::from_le_bytes([p[0],p[1]]).unsigned_abs()>58)}
pub fn owner_dir(owner_hash:&str)->Option<PathBuf>{if owner_hash.len()!=64||!owner_hash.bytes().all(|b|b.is_ascii_hexdigit()){return None}Some(PathBuf::from(std::env::var_os("HOME")?).join(".gskin-phonic-greeting").join(owner_hash))}
// One generation grant per owner. The marker contains the exact voice/model/text key.
// A different voice/model never silently authorizes a second paid generation.
pub fn begin(p:&Path,voice:&str,permit:bool)->std::io::Result<Slot>{
 if !permit{return Ok(Slot::Unavailable)}
 secure(p.parent().ok_or_else(failure)?)?;secure(p)?;let k=key(voice);let attempt=p.join("attempted");
 match read(&attempt,64){Ok(old)=>{if old!=k.as_bytes(){return Ok(Slot::Unavailable)}return Ok(match read(&p.join("greeting.wav"),MAX){Ok(w)if valid_wav(&w)=>Slot::Ready(w),_=>Slot::Unavailable})},Err(e)if e.kind()==std::io::ErrorKind::NotFound=>{},Err(e)=>return Err(e)}
 let mut f=match fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&attempt){Ok(f)=>f,Err(e)if e.kind()==std::io::ErrorKind::AlreadyExists=>return Ok(Slot::Unavailable),Err(e)=>return Err(e)};
 f.write_all(k.as_bytes())?;f.sync_all()?;fs::File::open(p)?.sync_all()?;Ok(Slot::Generate)
}
pub fn complete(p:&Path,voice:&str,wav:&[u8])->std::io::Result<()>{if !valid_wav(wav)||read(&p.join("attempted"),64)?!=key(voice).as_bytes(){return Err(failure())}let tmp=p.join("greeting.tmp");let mut f=fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&tmp)?;f.write_all(wav)?;f.sync_all()?;fs::rename(tmp,p.join("greeting.wav"))?;fs::File::open(p)?.sync_all()}
#[cfg(test)]mod tests{use super::*;
 fn fixture(name:&str)->PathBuf{std::env::temp_dir().join(format!("focus-greeting-{}-{name}",std::process::id())).join("owner")}
 fn wav()->Vec<u8>{let pcm=[100u8,1,100,1];let mut w=Vec::new();w.extend(b"RIFF");w.extend(40u32.to_le_bytes());w.extend(b"WAVEfmt ");w.extend(16u32.to_le_bytes());w.extend(1u16.to_le_bytes());w.extend(1u16.to_le_bytes());w.extend(24_000u32.to_le_bytes());w.extend(48_000u32.to_le_bytes());w.extend(2u16.to_le_bytes());w.extend(16u16.to_le_bytes());w.extend(b"data");w.extend(4u32.to_le_bytes());w.extend(pcm);w}
 #[test]fn one_generation_fifteen_restarts(){let p=fixture("replay");assert!(matches!(begin(&p,"voice",false).unwrap(),Slot::Unavailable));assert!(!p.exists());assert!(matches!(begin(&p,"voice",true).unwrap(),Slot::Generate));let w=wav();assert!(valid_wav(&w));complete(&p,"voice",&w).unwrap();for _ in 0..15{assert!(matches!(begin(&p,"voice",true).unwrap(),Slot::Ready(v)if v==w));}assert!(matches!(begin(&p,"changed",true).unwrap(),Slot::Unavailable));assert!(matches!(begin(&p,"voice",false).unwrap(),Slot::Unavailable));}
 #[test]fn no_retry_after_crash_or_failure(){let p=fixture("failed");assert!(matches!(begin(&p,"voice",true).unwrap(),Slot::Generate));assert!(complete(&p,"voice",b"bad wav").is_err());assert!(matches!(begin(&p,"voice",true).unwrap(),Slot::Unavailable));assert!(matches!(begin(&p,"different",true).unwrap(),Slot::Unavailable));}
 #[test]fn literal_and_wav_validation(){for s in ["Hé Daan?","Hey Daan!"]{assert!(exact_transcript(s))}for s in ["","Hé Daan, goedemorgen","Daan","Hé Sam"]{assert!(!exact_transcript(s))}let mut w=wav();w[24]=0;assert!(!valid_wav(&w));}
 #[test]fn concurrent_begin_only_one(){let p=fixture("race");let mut threads=Vec::new();for _ in 0..8{let p=p.clone();threads.push(std::thread::spawn(move||matches!(begin(&p,"voice",true).unwrap(),Slot::Generate)))}assert_eq!(threads.into_iter().map(|t|t.join().unwrap() as usize).sum::<usize>(),1);}
}
