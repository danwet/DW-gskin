//! Public GTFS metadata only. Static archive ranges are bounded and exact;
//! no vehicle identifier, account or location is sent to OVapi.
use axum::{Json,http::StatusCode,response::{IntoResponse,Response}};
use base64::{Engine as _,engine::general_purpose::STANDARD};
use serde::{Deserialize,Serialize};
use std::{collections::HashMap,io::Read,path::PathBuf,time::{Duration,SystemTime,UNIX_EPOCH},sync::OnceLock};
const URL:&str="https://gtfs.ovapi.nl/nl/gtfs-nl.zip";
const TTL:u64=24*3600;const TAIL:usize=65557;const MAX_ZIP:u64=500_000_000;const CACHE_MAX:usize=12_000_000;
#[derive(Deserialize)]#[serde(rename_all="camelCase",deny_unknown_fields)]pub struct Vraag{route_id:Option<String>,trip_id:Option<String>,realtime_trip_id:Option<String>}
#[derive(Default,Serialize,Debug,PartialEq,Eq)]struct Antwoord{line:Option<String>,destination:Option<String>,carrier:Option<String>}
#[derive(Clone,Serialize,Deserialize)]struct Member{offset:u64,compressed:usize,plain:usize,method:u16,crc:u32}
#[derive(Clone,Serialize,Deserialize)]struct Stored{checked:u64,etag:String,total:u64,members:HashMap<String,(Member,String)>}
struct Catalog{checked:u64,routes:HashMap<String,(String,String)>,trips:String,trip_cache:HashMap<String,Option<(String,String)>>}
#[derive(Default)]struct State{catalog:Option<Catalog>,attempt:u64}
static STATE:OnceLock<tokio::sync::Mutex<State>>=OnceLock::new();
fn clock()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()}
fn u16at(b:&[u8],i:usize)->Option<u16>{Some(u16::from_le_bytes(b.get(i..i+2)?.try_into().ok()?))}
fn u32at(b:&[u8],i:usize)->Option<u32>{Some(u32::from_le_bytes(b.get(i..i+4)?.try_into().ok()?))}
fn limits(name:&str)->Option<(usize,usize)>{match name{"agency.txt"=>Some((65536,262144)),"routes.txt"=>Some((512000,2_000_000)),"trips.txt"=>Some((9_000_000,85_000_000)),_=>None}}
fn member_ok(name:&str,m:&Member,total:u64)->bool{limits(name).is_some_and(|(z,p)|m.compressed>0&&m.compressed<=z&&m.plain>0&&m.plain<=p&&matches!(m.method,0|8)&&m.offset.checked_add(30+(m.compressed as u64)).is_some_and(|n|n<=total))}
fn directory(tail:&[u8],total:u64)->Option<HashMap<String,Member>>{
 let end=tail.windows(4).rposition(|b|b==b"PK\x05\x06")?;if end+22+u16at(tail,end+20)? as usize!=tail.len()||u16at(tail,end+4)?!=0||u16at(tail,end+6)?!=0{return None}
 let count=u16at(tail,end+10)? as usize;if count==0||count>128||count!=u16at(tail,end+8)? as usize{return None}
 let size=u32at(tail,end+12)? as usize;let offset=u32at(tail,end+16)? as u64;let mut pos=usize::try_from(offset.checked_sub(total.checked_sub(tail.len() as u64)?)?).ok()?;if pos.checked_add(size)?!=end{return None}
 let mut members=HashMap::new();for _ in 0..count{if tail.get(pos..pos+4)?!=b"PK\x01\x02"{return None}let flags=u16at(tail,pos+8)?;let n=u16at(tail,pos+28)? as usize;let extra=u16at(tail,pos+30)? as usize;let comment=u16at(tail,pos+32)? as usize;let name=std::str::from_utf8(tail.get(pos+46..pos+46+n)?).ok()?;let m=Member{offset:u32at(tail,pos+42)? as u64,compressed:u32at(tail,pos+20)? as usize,plain:u32at(tail,pos+24)? as usize,method:u16at(tail,pos+10)?,crc:u32at(tail,pos+16)?};if limits(name).is_some(){if flags&1!=0||!member_ok(name,&m,total)||members.insert(name.to_owned(),m).is_some(){return None}}pos=pos.checked_add(46+n+extra+comment)?;if pos>end{return None}}
 (pos==end&&members.len()==3).then_some(members)
}
async fn bounded_range(client:&reqwest::Client,etag:&str,total:u64,start:u64,len:usize)->Option<Vec<u8>>{
 let end=start.checked_add(len as u64)?.checked_sub(1)?;if len==0||end>=total||len>9_000_000{return None}
 let mut r=client.get(URL).header("Range",format!("bytes={start}-{end}")).header("If-Match",etag).header("Accept-Encoding","identity").send().await.ok()?;
 if r.status()!=StatusCode::PARTIAL_CONTENT||r.headers().get("content-range")?.to_str().ok()?!=format!("bytes {start}-{end}/{total}")||r.headers().get("etag")?.to_str().ok()?!=etag||r.content_length()!=Some(len as u64){return None}
 let mut body=Vec::with_capacity(len);while let Some(chunk)=r.chunk().await.ok()?{if body.len().checked_add(chunk.len())?>len{return None}body.extend_from_slice(&chunk)}(body.len()==len).then_some(body)
}
async fn get_member(client:&reqwest::Client,etag:&str,total:u64,name:&str,m:&Member)->Option<Vec<u8>>{
 let h=bounded_range(client,etag,total,m.offset,30).await?;if h.get(..4)?!=b"PK\x03\x04"||u16at(&h,6)?&1!=0||u16at(&h,8)?!=m.method{return None}
 let n=u16at(&h,26)? as usize;let extra=u16at(&h,28)? as usize;if n!=name.len()||extra>4096{return None}
 let body=bounded_range(client,etag,total,m.offset+30,n+extra+m.compressed).await?;if body.get(..n)?!=name.as_bytes(){return None}Some(body[n+extra..].to_vec())
}
fn unpack(name:&str,m:&Member,z:&[u8],total:u64)->Option<String>{if !member_ok(name,m,total)||z.len()!=m.compressed{return None}let mut b=Vec::with_capacity(m.plain);match m.method{0=>b.extend_from_slice(z),8=>{flate2::read::DeflateDecoder::new(z).take(m.plain as u64+1).read_to_end(&mut b).ok()?;},_=>return None}if b.len()!=m.plain||crc32fast::hash(&b)!=m.crc{return None}String::from_utf8(b).ok()}
// CSV quoted delimiters and escaped quotes; reject malformed/multiline rows
// rather than guessing fields. GTFS labels are human-readable single lines.
fn csv(line:&str)->Option<Vec<String>>{if line.len()>16384{return None}let mut out=Vec::new();let mut field=String::new();let mut chars=line.trim_end_matches('\r').chars().peekable();let(mut quoted,mut closed)=(false,false);while let Some(c)=chars.next(){if quoted{if c=='"'{if chars.peek()==Some(&'"'){chars.next();field.push('"')}else{quoted=false;closed=true}}else{field.push(c)}}else if c==','{out.push(std::mem::take(&mut field));closed=false}else if c=='"'&&field.is_empty()&&!closed{quoted=true}else if closed||c=='"'{return None}else{field.push(c)}}if quoted{return None}out.push(field);Some(out)}
fn col(h:&[String],name:&str)->Option<usize>{h.iter().position(|v|v.trim_start_matches('\u{feff}')==name)}
fn safe_text(t:&str)->Option<String>{let s=t.trim();(!s.is_empty()&&s.chars().count()<=180&&!s.chars().any(|c|c.is_control())).then(||s.to_owned())}
fn id_ok(s:&str)->bool{!s.is_empty()&&s.len()<=160&&!s.chars().any(|c|c.is_control()||c.is_whitespace())}
fn parse_catalog(stored:&Stored)->Option<Catalog>{
 let member=|name:&str|{let(m,s)=stored.members.get(name)?;let z=STANDARD.decode(s).ok()?;unpack(name,m,&z,stored.total)};
 let agency_text=member("agency.txt")?;let mut a=agency_text.lines();let h=csv(a.next()?)?;let aid=col(&h,"agency_id");let an=col(&h,"agency_name")?;let mut agency=HashMap::new();for line in a{let Some(r)=csv(line)else{continue};let id=aid.and_then(|i|r.get(i)).cloned().unwrap_or_default();let Some(name)=r.get(an).and_then(|v|safe_text(v))else{continue};if agency.insert(id,name).is_some(){return None}}
 let route_text=member("routes.txt")?;let mut a=route_text.lines();let h=csv(a.next()?)?;let rid=col(&h,"route_id")?;let aid=col(&h,"agency_id");let sn=col(&h,"route_short_name");let ln=col(&h,"route_long_name");let mut routes=HashMap::new();for line in a{let Some(r)=csv(line)else{continue};let Some(id)=r.get(rid).filter(|v|id_ok(v))else{continue};let name=sn.and_then(|i|r.get(i)).and_then(|v|safe_text(v)).or_else(||ln.and_then(|i|r.get(i)).and_then(|v|safe_text(v))).unwrap_or_default();let carrier=aid.and_then(|i|r.get(i)).and_then(|id|agency.get(id)).or_else(||if agency.len()==1{agency.values().next()}else{None}).cloned().unwrap_or_default();if routes.insert(id.clone(),(name,carrier)).is_some(){return None}}
 let trips=member("trips.txt")?;let h=csv(trips.lines().next()?)?;col(&h,"trip_id")?;col(&h,"route_id")?;
 Some(Catalog{checked:stored.checked,routes,trips,trip_cache:HashMap::new()})
}
fn lookup_trip(c:&mut Catalog,id:&str,realtime:bool)->Option<(String,String)>{let key=format!("{}:{id}",if realtime{"rt"}else{"trip"});if let Some(v)=c.trip_cache.get(&key){return v.clone()}let mut lines=c.trips.lines();let h=csv(lines.next()?)?;let trip=col(&h,if realtime{"realtime_trip_id"}else{"trip_id"})?;let route=col(&h,"route_id")?;let heads=col(&h,"trip_headsign");let mut found=None;for line in lines{if !line.contains(id){continue}let Some(r)=csv(line)else{continue};if r.get(trip).map(String::as_str)!=Some(id){continue}let Some(route_id)=r.get(route).filter(|v|id_ok(v))else{continue};let candidate=(route_id.clone(),heads.and_then(|i|r.get(i)).and_then(|s|safe_text(s)).unwrap_or_default());if let Some(prior)=found.as_ref(){if !realtime||prior!=&candidate{found=None;break}}else{found=Some(candidate)}}if c.trip_cache.len()>=512{c.trip_cache.clear()}c.trip_cache.insert(key,found.clone());found}
fn lookup(c:&mut Catalog,q:&Vraag)->Antwoord{
 // OVapi's documented extension maps only to the exact realtime_trip_id
 // column in trips.txt, never to the standard trip_id column by assumption.
 let standard=q.trip_id.as_deref().and_then(|id|lookup_trip(c,id,false));let realtime=q.realtime_trip_id.as_deref().and_then(|id|lookup_trip(c,id,true));
 if standard.as_ref().zip(realtime.as_ref()).is_some_and(|(a,b)|a!=b){return Antwoord::default()}
 let trip=standard.or(realtime);let route=match(q.route_id.as_deref(),trip.as_ref()){(Some(r),Some((t,_)))if r!=t=>return Antwoord::default(),(Some(r),_)=>Some(r),(None,Some((t,_)))=>Some(t.as_str()),_=>None};let Some((line,carrier))=route.and_then(|r|c.routes.get(r))else{return Antwoord::default()};Antwoord{line:safe_text(line),carrier:safe_text(carrier),destination:trip.as_ref().and_then(|(_,s)|safe_text(s))}
}
fn cache_path()->Option<PathBuf>{Some(PathBuf::from(std::env::var_os("HOME")?).join(".gskin-public-ov-metadata-v1"))}
fn read_cache()->Option<Stored>{let p=cache_path()?;let m=std::fs::symlink_metadata(&p).ok()?;if !m.file_type().is_file()||m.len()>CACHE_MAX as u64{return None}serde_json::from_slice(&std::fs::read(p).ok()?).ok()}
fn attempt_stamp()->Option<u64>{let p=cache_path()?.with_extension("attempt");let m=std::fs::symlink_metadata(&p).ok()?;if !m.file_type().is_file()||m.len()>32{return None}std::fs::read_to_string(p).ok()?.parse().ok()}
fn persist_attempt(now:u64)->Option<()>{persist_bytes(cache_path()?.with_extension("attempt"),now.to_string().as_bytes())}
fn persist(stored:&Stored)->Option<()>{let b=serde_json::to_vec(stored).ok()?;persist_bytes(cache_path()?,&b)}
fn persist_bytes(path:PathBuf,b:&[u8])->Option<()>{use std::os::unix::fs::OpenOptionsExt;use std::io::Write;if b.len()>CACHE_MAX{return None}let mut id=[0u8;8];getrandom::fill(&mut id).ok()?;let tmp=path.with_extension(format!("tmp-{}",u64::from_ne_bytes(id)));let result=(||{let mut f=std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).ok()?;f.write_all(b).ok()?;f.sync_all().ok()?;std::fs::rename(&tmp,path).ok()?;Some(())})();let _=std::fs::remove_file(tmp);result}
async fn fetch(stored:Option<Stored>,now:u64)->Option<Stored>{
 let client=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(20)).user_agent("Focus public GTFS metadata (bounded ranges)").build().ok()?;
 let head=client.head(URL).header("Accept-Encoding","identity").send().await.ok()?;if !head.status().is_success(){return None}let total=head.headers().get("content-length")?.to_str().ok()?.parse::<u64>().ok()?;if !(TAIL as u64..=MAX_ZIP).contains(&total){return None}let etag=head.headers().get("etag")?.to_str().ok()?.to_owned();if etag.len()>160||etag.starts_with("W/"){return None}
 if let Some(mut old)=stored.filter(|v|v.etag==etag&&v.total==total){old.checked=now;return Some(old)}
 let tail=bounded_range(&client,&etag,total,total-TAIL as u64,TAIL).await?;let directory=directory(&tail,total)?;let mut members=HashMap::new();for (name,m) in directory{let z=get_member(&client,&etag,total,&name,&m).await?;members.insert(name,(m,STANDARD.encode(z)));}Some(Stored{checked:now,etag,total,members})
}
pub async fn metadata(q:Vraag)->Response{
 if [&q.route_id,&q.trip_id,&q.realtime_trip_id].into_iter().flatten().any(|s|!id_ok(s))||q.route_id.is_none()&&q.trip_id.is_none()&&q.realtime_trip_id.is_none(){return Json(Antwoord::default()).into_response()}
 let now=clock();let mut slot=STATE.get_or_init(||tokio::sync::Mutex::new(State::default())).lock().await;
 if slot.catalog.as_ref().is_none_or(|c|now.saturating_sub(c.checked)>=TTL){
  let old=tokio::task::spawn_blocking(read_cache).await.ok().flatten();if let Some(stored)=old.as_ref().filter(|s|s.checked<=now&&now-s.checked<TTL){let value=Some(stored.clone());slot.catalog=tokio::task::spawn_blocking(move||value.as_ref().and_then(parse_catalog)).await.ok().flatten();}
  if slot.catalog.as_ref().is_none_or(|c|now.saturating_sub(c.checked)>=TTL){if slot.attempt==0{slot.attempt=tokio::task::spawn_blocking(attempt_stamp).await.ok().flatten().filter(|t|*t<=now).unwrap_or(0);}if slot.attempt!=0&&now.saturating_sub(slot.attempt)<TTL{return Json(Antwoord::default()).into_response()}slot.attempt=now;if tokio::task::spawn_blocking(move||persist_attempt(now)).await.ok().flatten().is_none(){return Json(Antwoord::default()).into_response()}
   if let Some(stored)=tokio::time::timeout(Duration::from_secs(35),fetch(old,now)).await.ok().flatten(){slot.catalog=tokio::task::spawn_blocking(move||{let catalog=parse_catalog(&stored)?;let _=persist(&stored);Some(catalog)}).await.ok().flatten();}else{slot.catalog=None;}
  }
 }
 let Some(c)=slot.catalog.as_mut().filter(|c|now.saturating_sub(c.checked)<TTL)else{return Json(Antwoord::default()).into_response()};Json(lookup(c,&q)).into_response()
}
#[cfg(test)]mod tests{use super::*;
#[test]fn exact_public_ov_metadata_no_guess(){let mut c=Catalog{checked:1,routes:HashMap::from([("r1".into(),("7".into(),"Voorbeeld Vervoer".into())),("r2".into(),("8".into(),"Andere vervoerder".into()))]),trips:"route_id,trip_id,trip_headsign,realtime_trip_id\nr1,t1,\"Voorbeeldstad, Centrum\",rt1\nr2,t2,Andereplaats,rt2\n".into(),trip_cache:HashMap::new()};let q=|r:Option<&str>,t:Option<&str>,rt:Option<&str>|Vraag{route_id:r.map(str::to_owned),trip_id:t.map(str::to_owned),realtime_trip_id:rt.map(str::to_owned)};assert_eq!(lookup(&mut c,&q(Some("r1"),Some("t1"),None)),Antwoord{line:Some("7".into()),carrier:Some("Voorbeeld Vervoer".into()),destination:Some("Voorbeeldstad, Centrum".into())});assert_eq!(lookup(&mut c,&q(Some("r2"),Some("t1"),None)),Antwoord::default());assert_eq!(lookup(&mut c,&q(None,None,Some("t1"))),Antwoord::default());assert_eq!(lookup(&mut c,&q(None,None,Some("rt1"))).line.as_deref(),Some("7"));assert_eq!(lookup(&mut c,&q(None,Some("t1"),Some("rt2"))),Antwoord::default());assert!(lookup(&mut c,&q(Some("r1"),Some("t"),None)).destination.is_none());assert_eq!(csv("a,\"b,c\",\"d\"\"e\"").unwrap(),vec!["a","b,c","d\"e"]);}
#[test]fn directory_only_required_zip_members(){fn put16(b:&mut [u8],i:usize,v:u16){b[i..i+2].copy_from_slice(&v.to_le_bytes())}fn put32(b:&mut [u8],i:usize,v:u32){b[i..i+4].copy_from_slice(&v.to_le_bytes())}let mut b=vec![0u8;1000];let start=b.len();for (i,name) in ["agency.txt","routes.txt","trips.txt","stop_times.txt"].into_iter().enumerate(){let mut h=vec![0u8;46];h[..4].copy_from_slice(b"PK\x01\x02");put16(&mut h,10,8);put32(&mut h,20,20);put32(&mut h,24,40);put16(&mut h,28,name.len() as u16);put32(&mut h,42,(i*100) as u32);b.extend(h);b.extend(name.as_bytes());}let size=b.len()-start;let mut end=vec![0u8;22];end[..4].copy_from_slice(b"PK\x05\x06");put16(&mut end,8,4);put16(&mut end,10,4);put32(&mut end,12,size as u32);put32(&mut end,16,start as u32);b.extend(end);let members=directory(&b,b.len() as u64).unwrap();assert_eq!(members.len(),3);assert!(!members.contains_key("stop_times.txt"));let mut corrupt=b.clone();put16(&mut corrupt,start+8,1);assert!(directory(&corrupt,corrupt.len() as u64).is_none());}
#[test]fn member_crc_and_bounds(){let b=b"id,name\n1,Test\n";let m=Member{offset:0,compressed:b.len(),plain:b.len(),method:0,crc:crc32fast::hash(b)};assert_eq!(unpack("agency.txt",&m,b,100).unwrap().as_bytes(),b);assert!(unpack("agency.txt",&m,b"id,name\n2,Test\n",100).is_none());assert!(unpack("shapes.txt",&m,b,100).is_none());assert!(directory(b"PK\x05\x06",100).is_none());use std::io::Write;let mut enc=flate2::write::DeflateEncoder::new(Vec::new(),flate2::Compression::fast());enc.write_all(b).unwrap();let z=enc.finish().unwrap();let m=Member{offset:0,compressed:z.len(),plain:b.len(),method:8,crc:crc32fast::hash(b)};assert_eq!(unpack("agency.txt",&m,&z,100).unwrap().as_bytes(),b);}
}
