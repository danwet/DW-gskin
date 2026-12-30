//! Explicit, authenticated native export of one Google-generated memo PDF.
//! No browser credentials, arbitrary paths or opening downloaded files.
use std::{fs,io::{self,Write},os::unix::fs::OpenOptionsExt,path::Path};
pub(crate) const MAX:usize=10*1024*1024;
fn valid_pdf(bytes:&[u8])->bool{bytes.len()>=12&&bytes.len()<=MAX&&bytes.starts_with(b"%PDF-")&&bytes[bytes.len().saturating_sub(2048)..].windows(5).any(|w|w==b"%%EOF")}
fn filename(disposition:&str)->String{
 let name=disposition.split("; filename*=UTF-8''").nth(1).filter(|s|s.len()<=1000&&!s.contains(';')).and_then(|s|reqwest::Url::parse(&format!("https://example.invalid/?n={s}")).ok().and_then(|u|u.query_pairs().next().map(|(_,v)|v.into_owned()))).or_else(||disposition.split("filename=\"").nth(1).and_then(|s|s.split('"').next()).map(str::to_owned)).unwrap_or_else(||"Memo.pdf".into());
 let clean=name.chars().map(|c|if c.is_control()||matches!(c,'/'|'\\'|':'|'*'|'?'|'"'|'<'|'>'|'|'){ ' ' }else{c}).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
 let base=clean.trim_matches(|c:char|c=='.'||c.is_whitespace());let base=base.strip_suffix(".pdf").or_else(||base.strip_suffix(".PDF")).unwrap_or(base);let mut safe=String::new();for c in base.chars().take(100){if safe.len()+c.len_utf8()>180{break}safe.push(c)}let safe=safe.trim_matches(|c:char|c=='.'||c.is_whitespace());if safe.is_empty(){"Memo.pdf".into()}else{format!("{safe}.pdf")}
}
pub(crate) async fn download(mut response:reqwest::Response)->Option<(Vec<u8>,String)>{
 if !response.status().is_success()||response.content_length().is_some_and(|s|s>MAX as u64)||response.headers().get(reqwest::header::CONTENT_TYPE)?.to_str().ok()?.split(';').next()?.trim()!="application/pdf"{return None}
 let name=filename(response.headers().get(reqwest::header::CONTENT_DISPOSITION).and_then(|v|v.to_str().ok()).unwrap_or(""));let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.ok()?{if bytes.len().checked_add(chunk.len())?>MAX{return None}bytes.extend_from_slice(&chunk);}valid_pdf(&bytes).then_some((bytes,name))
}
pub(crate) fn save(directory:&Path,bytes:&[u8],name:&str,permitted:impl Fn()->bool)->io::Result<String>{
 if !valid_pdf(bytes)||!permitted(){return Err(io::Error::other("PDF of Focus-sessie niet geldig"));}let meta=fs::symlink_metadata(directory)?;if !meta.is_dir()||meta.file_type().is_symlink(){return Err(io::Error::other("Downloads-map niet geldig"));}
 let base=filename(&format!("attachment; filename=\"{name}\""));let stem=base.strip_suffix(".pdf").unwrap_or("Memo");
 for n in 1..=100{if !permitted(){return Err(io::Error::other("Focus-sessie gewijzigd"));}let candidate=if n==1{base.clone()}else{format!("{stem} ({n}).pdf")};let path=directory.join(&candidate);let mut file=match fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path){Ok(f)=>f,Err(e) if e.kind()==io::ErrorKind::AlreadyExists=>continue,Err(e)=>return Err(e)};
  if !permitted(){drop(file);let _=fs::remove_file(&path);return Err(io::Error::other("Focus-sessie gewijzigd"))}let result=file.write_all(bytes).and_then(|_|file.sync_all()).and_then(|_|if permitted(){Ok(())}else{Err(io::Error::other("Focus-sessie gewijzigd"))});if let Err(e)=result{drop(file);let _=fs::remove_file(&path);return Err(e)}return Ok(candidate)
 }Err(io::Error::other("Geen vrije bestandsnaam beschikbaar"))
}
#[cfg(test)]mod tests{use super::*;#[test]fn memo_pdf_safe_save(){let dir=std::env::temp_dir().join(format!("focus-pdf-fixture-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));fs::create_dir(&dir).unwrap();let pdf=b"%PDF-1.7\nfixture\n%%EOF\n";assert_eq!(filename("attachment; filename=\"fallback.pdf\"; filename*=UTF-8''M%C3%A9mo.pdf"),"Mémo.pdf");assert_eq!(save(&dir,pdf,"../Memo.pdf",||true).unwrap(),"Memo.pdf");assert_eq!(save(&dir,pdf,"Memo.pdf",||true).unwrap(),"Memo (2).pdf");assert_eq!(fs::read(dir.join("Memo.pdf")).unwrap(),pdf);assert!(save(&dir,b"<html>invalid</html>","Bad.pdf",||true).is_err());assert!(save(&dir,pdf,"Locked.pdf",||false).is_err());assert!(!dir.join("Locked.pdf").exists());fs::remove_dir_all(dir).unwrap();}}
