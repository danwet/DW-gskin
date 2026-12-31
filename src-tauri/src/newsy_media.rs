//! Strict article-bound Commons media. Only one exact public file lookup;
//! no image-search, arbitrary URL fetching, private data or third-party copies.
use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::time::Duration;
#[derive(Clone,Debug,Deserialize,Serialize,PartialEq,Eq)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
pub(crate) struct Candidate {pub file_name:String,pub caption:String,pub license:String}
#[derive(Clone,Debug,Deserialize,Serialize,PartialEq,Eq)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
pub(crate) struct Media {pub kind:String,pub url:String,pub source_url:String,pub creator:String,pub license:String,pub license_url:String,pub caption:String,pub source_id:String,pub source_revision:String}
pub(crate) fn license_url(s:&str)->Option<&'static str>{match s{
 "CC BY 2.0"=>Some("https://creativecommons.org/licenses/by/2.0/"),"CC BY 3.0"=>Some("https://creativecommons.org/licenses/by/3.0/"),"CC BY 4.0"=>Some("https://creativecommons.org/licenses/by/4.0/"),
 "CC BY-SA 2.0"=>Some("https://creativecommons.org/licenses/by-sa/2.0/"),"CC BY-SA 3.0"=>Some("https://creativecommons.org/licenses/by-sa/3.0/"),"CC BY-SA 4.0"=>Some("https://creativecommons.org/licenses/by-sa/4.0/"),
 "CC0 1.0"=>Some("https://creativecommons.org/publicdomain/zero/1.0/"),"Public domain"=>Some("https://creativecommons.org/publicdomain/mark/1.0/"),_=>None}}
fn safe(v:&str,max:usize)->bool{!v.is_empty()&&v.trim()==v&&v.chars().count()<=max&&!v.contains("://")&&!v.chars().any(|c|c.is_control()||matches!(c,'<'|'>'|'@'|'|'))}
fn file_ok(v:&str)->bool{safe(v,180)&&!v.chars().any(|c|matches!(c,'/'|'\\'|'?'|'#'|'%'|':'|'['|']'|'{'|'}'|' '))&&[".jpg",".jpeg",".png"].iter().any(|s|v.to_ascii_lowercase().ends_with(s))}
pub(crate) fn candidate_valid(c:&Candidate)->bool{file_ok(&c.file_name)&&safe(&c.caption,220)&&license_url(&c.license).is_some()}
fn hash_ok(v:&str)->bool{v.len()==64&&v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn original_url(raw:&str,host:&str)->Option<reqwest::Url>{let v=reqwest::Url::parse(raw).ok()?;(v.scheme()=="https"&&v.host_str()==Some(host)&&v.port().is_none()&&v.username().is_empty()&&v.password().is_none()&&v.query().is_none()&&v.fragment().is_none()&&raw.len()<=800).then_some(v)}
fn decode(s:&str)->Option<String>{let mut out=vec![];let b=s.as_bytes();let mut i=0;while i<b.len(){if b[i]==b'%' {let p=std::str::from_utf8(b.get(i+1..i+3)?).ok()?;out.push(u8::from_str_radix(p,16).ok()?);i+=3}else{out.push(b[i]);i+=1}}String::from_utf8(out).ok()}
fn media_file(url:&str,source:&str)->Option<String>{
 let file=original_url(url,"upload.wikimedia.org")?;let desc=original_url(source,"commons.wikimedia.org")?;
 let parts=file.path().split('/').collect::<Vec<_>>();if parts.len()!=6||parts[1]!="wikipedia"||parts[2]!="commons"||parts[3].len()!=1||parts[4].len()!=2||!parts[3..5].iter().all(|x|x.bytes().all(|b|b.is_ascii_hexdigit())){return None}
 let name=decode(parts[5])?;if !file_ok(&name)||decode(desc.path())?!=format!("/wiki/File:{name}"){return None}Some(name)
}
pub(crate) fn media_valid(m:&Media,source_id:&str,revision:&str)->bool{
 m.kind=="photo"&&hash_ok(source_id)&&hash_ok(revision)&&m.source_id==source_id&&m.source_revision==revision&&safe(&m.creator,160)&&safe(&m.caption,220)&&license_url(&m.license)==Some(m.license_url.as_str())&&media_file(&m.url,&m.source_url).is_some()
}
pub(crate) fn media_matches_candidate(m:&Media,c:&Candidate,id:&str,revision:&str)->bool{
 candidate_valid(c)&&media_valid(m,id,revision)&&m.caption==c.caption&&m.license==c.license&&media_file(&m.url,&m.source_url).as_deref()==Some(c.file_name.as_str())
}

fn plain_meta(value:&str)->Option<String>{
 if value.len()>4000{return None}
 let mut s=String::new();let mut in_tag=false;
 for c in value.chars(){match c{'<'=>{in_tag=true;s.push(' ')},'>'=>{if !in_tag{return None}in_tag=false},_ if !in_tag=>s.push(c),_=>{}}}if in_tag{return None}
 let v=s.replace("&amp;","&").replace("&quot;","\"").replace("&#39;","'").replace("&nbsp;"," ");let result=v.split_whitespace().collect::<Vec<_>>().join(" ");
 if result.contains("&#")||result.contains("&lt;")||result.contains("&gt;"){return None}Some(result)
}
fn verified(c:&Candidate,id:&str,rev:&str,packet:&Value)->Option<Media>{
 if !candidate_valid(c){return None}
 let pages=packet["query"]["pages"].as_object()?;if pages.len()!=1{return None}
 let p=pages.values().next()?;if p["title"].as_str()?.replace(' ',"_")!=format!("File:{}",c.file_name)||p.get("missing").is_some(){return None}
 let i=p["imageinfo"].as_array()?;if i.len()!=1{return None}let i=&i[0];
 if !matches!(i["mime"].as_str()?, "image/jpeg"|"image/png")||!(1..=3_000_000).contains(&i["size"].as_u64()?){return None}
 let (w,h)=(i["width"].as_u64()?,i["height"].as_u64()?);if w<100||h<100||w.checked_mul(h)?>12_000_000{return None}
 let metadata=&i["extmetadata"];let raw=plain_meta(metadata["LicenseShortName"]["value"].as_str()?)?;
 let license=if raw=="CC0"{"CC0 1.0"}else{raw.as_str()};
 if license!=c.license{return None}
 let canonical=license_url(license)?;
 if license!="Public domain"{
  let u=metadata["LicenseUrl"]["value"].as_str()?.replace("http://","https://");
  let normalized=u.trim_end_matches('/');let base=canonical.trim_end_matches('/');if normalized!=base&&normalized!=format!("{base}/deed.en")&&normalized!=format!("{base}/deed.nl"){return None}
 }else if metadata["Copyrighted"]["value"].as_str()!=Some("False"){return None}
 // Explicit Commons source page must have the exact same file ID as the
 // article's figure link, and no unexpected tracking or redirect.
 let mut url=reqwest::Url::parse(i["url"].as_str()?).ok()?;
 if url.query().is_some(){let pairs=url.query_pairs().collect::<Vec<_>>();if pairs.len()!=3||!pairs.iter().all(|(k,v)|matches!((k.as_ref(),v.as_ref()),("utm_source","commons.wikimedia.org")|("utm_campaign","imageinfo")|("utm_content","original")))||!["utm_source","utm_campaign","utm_content"].iter().all(|k|pairs.iter().any(|(key,_)|key.as_ref()==*k)){return None}drop(pairs);url.set_query(None)}
 let source=i["descriptionurl"].as_str()?;if media_file(url.as_str(),source)?!=c.file_name{return None}
 let m=Media{kind:"photo".into(),url:url.to_string(),source_url:source.into(),creator:plain_meta(metadata["Artist"]["value"].as_str()?)?,license:license.into(),license_url:canonical.into(),caption:c.caption.clone(),source_id:id.into(),source_revision:rev.into()};
 media_valid(&m,id,rev).then_some(m)
}
pub(crate) async fn verify_candidate(owner:&str,epoch:u64,c:&Candidate,id:&str,rev:&str)->Option<Media>{
 let permit=||crate::verified_work_owner(owner)&&crate::screen_lock::permitted(true,epoch);
 if !permit()||!candidate_valid(c)||!hash_ok(id)||!hash_ok(rev){return None}
 let client=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(5)).user_agent("FocusPublicLookup/1.0").build().ok()?;
 let title=format!("File:{}",c.file_name);
 let mut r=client.get("https://commons.wikimedia.org/w/api.php").query(&[("action","query"),("format","json"),("titles",title.as_str()),("prop","imageinfo"),("iiprop","url|size|mime|extmetadata"),("iiextmetadatafilter","Artist|LicenseShortName|LicenseUrl|Copyrighted"),("iiextmetadatalanguage","en")]).send().await.ok()?.error_for_status().ok()?;
 if !permit()||r.content_length().is_some_and(|s|s>128_000){return None}
 let mut data=vec![];while let Some(chunk)=r.chunk().await.ok()?{if data.len()+chunk.len()>128_000||!permit(){return None}data.extend_from_slice(&chunk)}
 if !permit(){return None}verified(c,id,rev,&serde_json::from_slice(&data).ok()?)
}
#[cfg(test)]mod tests{use super::*;use serde_json::json;
 #[test]fn exact_news_media_binds_license_file_and_receipt(){
 let c=Candidate{file_name:"Fixture.jpg".into(),caption:"Fictieve foto bij bronartikel".into(),license:"CC BY 4.0".into()};
 let id="a".repeat(64);let rev="b".repeat(64);
 let p=json!({"query":{"pages":{"1":{"title":"File:Fixture.jpg","imageinfo":[{"mime":"image/jpeg","size":300000,"width":1200,"height":800,"url":"https://upload.wikimedia.org/wikipedia/commons/a/ab/Fixture.jpg","descriptionurl":"https://commons.wikimedia.org/wiki/File:Fixture.jpg","extmetadata":{"Artist":{"value":"<a>Fictieve maker</a>"},"LicenseShortName":{"value":"CC BY 4.0"},"LicenseUrl":{"value":"https://creativecommons.org/licenses/by/4.0/"}}}]}}}});
 let m=verified(&c,&id,&rev,&p).unwrap();assert_eq!(m.creator,"Fictieve maker");assert!(media_valid(&m,&id,&rev));assert!(!media_valid(&m,&id,&"c".repeat(64)));
 let mut bad=p.clone();bad["query"]["pages"]["1"]["imageinfo"][0]["url"]=json!("https://upload.wikimedia.org/wikipedia/commons/a/ab/Andere.jpg");assert!(verified(&c,&id,&rev,&bad).is_none());
 bad=p.clone();bad["query"]["pages"]["1"]["imageinfo"][0]["extmetadata"]["LicenseShortName"]["value"]=json!("CC BY-NC 4.0");assert!(verified(&c,&id,&rev,&bad).is_none());
 bad=p.clone();bad["query"]["pages"]["1"]["imageinfo"][0]["size"]=json!(9_000_000);assert!(verified(&c,&id,&rev,&bad).is_none());
 }}
