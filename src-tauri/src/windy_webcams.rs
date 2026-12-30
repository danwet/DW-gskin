//! Owner-provisioned Windy Webcams v3 FREE API. On-demand public list/detail
//! only; the Mac holds the key, never the browser. No webcam image is fetched,
//! transformed, stored or proxied here. https://api.windy.com/webcams/docs
use reqwest::{Client,Url,header::HeaderValue};
use security_framework::passwords::{delete_generic_password,get_generic_password,set_generic_password};
use serde::Deserialize;
use serde_json::{json,Value};
use std::{collections::{HashMap,VecDeque},sync::{Mutex,OnceLock},time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
const SERVICE:&str="focus.windy-webcams";
const BASE:&str="https://api.windy.com/webcams/api/v3/";
const CLUSTER_TTL:Duration=Duration::from_secs(60);
const DETAIL_TTL:Duration=Duration::from_secs(5*60);

const IMAGE_LIFETIME_MS:u64=8*60*1000; // free token documented as 10 minutes
const MAX_POINTS:usize=256;
#[derive(Clone,Copy,Debug)]pub(crate) struct Bbox{pub north_lat:f64,pub east_lon:f64,pub south_lat:f64,pub west_lon:f64,pub zoom:u8}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]pub(crate) struct Account{pub account:String}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]pub(crate) struct KeyInput{pub account:String,#[serde(deserialize_with="required_key")]pub key:Option<String>}
fn required_key<'de,D:serde::Deserializer<'de>>(d:D)->Result<Option<String>,D::Error>{Option::deserialize(d)}
#[derive(Deserialize)]#[serde(rename_all="camelCase",deny_unknown_fields)]pub(crate) struct ClusterInput{pub account:String,pub north_lat:f64,pub east_lon:f64,pub south_lat:f64,pub west_lon:f64,pub zoom:u8}
impl ClusterInput{pub fn bbox(&self)->Bbox{Bbox{north_lat:self.north_lat,east_lon:self.east_lon,south_lat:self.south_lat,west_lon:self.west_lon,zoom:self.zoom}}}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]pub(crate) struct DetailInput{pub account:String,pub id:String,#[serde(default)]pub vernieuw:bool}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64}
fn owner_key(owner:&str)->Option<String>{let owner=owner.trim().to_ascii_lowercase();(owner.len()<=254&&owner.contains('@')&&!owner.chars().any(|c|c.is_control()||c.is_whitespace())&&crate::verified_work_owner(&owner)).then_some(owner)}
pub(crate) fn valid_id(id:&str)->bool{!id.is_empty()&&id.len()<=18&&id.bytes().all(|c|c.is_ascii_digit())&&id.parse::<u64>().is_ok_and(|v|v>0)}
fn key_valid(key:&str)->bool{(8..=256).contains(&key.len())&&key.bytes().all(|c|c.is_ascii_graphic())&&HeaderValue::from_str(key).is_ok()}
impl Bbox{
    pub(crate) fn valid(&self)->bool{[self.north_lat,self.east_lon,self.south_lat,self.west_lon].iter().all(|v|v.is_finite())&&(-90.0..=90.0).contains(&self.north_lat)&&(-90.0..=90.0).contains(&self.south_lat)&&(-180.0..=180.0).contains(&self.east_lon)&&(-180.0..=180.0).contains(&self.west_lon)&&self.north_lat>self.south_lat&&(4..=18).contains(&self.zoom)}
    // Windy v3 accepts a maximum 45° lon / 22.5° lat at z4, halved per
    // later zoom level. For a wide viewport lower ONLY provider cluster zoom.
    // A wide world/dateline view is deliberately not split into extra calls.
    fn provider_zoom(&self)->Option<u8>{if !self.valid()||self.east_lon<=self.west_lon{return None}let w=self.east_lon-self.west_lon;let h=self.north_lat-self.south_lat;(4..=self.zoom).rev().find(|z|{let scale=2f64.powi(i32::from(*z)-4);w<=45./scale&&h<=22.5/scale})}
    fn cache_key(&self,z:u8)->String{format!("{:.4}:{:.4}:{:.4}:{:.4}:{z}",self.north_lat,self.east_lon,self.south_lat,self.west_lon)}
}
#[derive(Default)]struct Cache{owner:String,rev:u64,configured:Option<(Instant,bool)>,clusters:VecDeque<(String,Instant,Value)>,details:VecDeque<(String,Instant,Value)>,eligible:HashMap<String,Instant>,starts:[VecDeque<Instant>;2],busy:bool}
static CACHE:OnceLock<Mutex<Cache>>=OnceLock::new();
fn cache()->&'static Mutex<Cache>{CACHE.get_or_init(||Mutex::new(Cache::default()))}
fn select_owner(c:&mut Cache,owner:&str){if c.owner!=owner{let rev=c.rev.wrapping_add(1);*c=Cache{owner:owner.to_owned(),rev,..Default::default()};}}
fn invalidate(owner:&str,configured:bool){if let Ok(mut c)=cache().lock(){let rev=c.rev.wrapping_add(1);*c=Cache{owner:owner.to_owned(),rev,configured:Some((Instant::now(),configured)),..Default::default()};}}
fn key_raw(owner:&str)->Option<Vec<u8>>{if owner_key(owner).is_none(){return None}crate::stil_sleutelhanger(||get_generic_password(SERVICE,owner).ok()).flatten().filter(|v|std::str::from_utf8(v).is_ok_and(key_valid))}
async fn key_header(owner:&str)->Option<HeaderValue>{let owner=owner.to_owned();tokio::task::spawn_blocking(move||{let mut b=key_raw(&owner)?;let mut h=HeaderValue::from_bytes(&b).ok();b.fill(0);if let Some(v)=h.as_mut(){v.set_sensitive(true)}h}).await.ok().flatten()}
pub(crate) async fn configured(owner:&str)->bool{let Some(owner)=owner_key(owner)else{return false};let rev=if let Ok(mut c)=cache().lock(){select_owner(&mut c,&owner);if let Some((at,value))=c.configured{if at.elapsed()<Duration::from_secs(60){return value}}c.rev}else{return false};let value=key_header(&owner).await.is_some();if let Ok(mut c)=cache().lock(){if c.owner==owner&&c.rev==rev&&owner_key(&owner).is_some(){c.configured=Some((Instant::now(),value));return value}}false}
pub(crate) async fn save_key(a:KeyInput)->Result<Value,&'static str>{let Some(owner)=owner_key(&a.account)else{return Err("Focus-account niet bevestigd.")};let epoch=crate::screen_lock::epoch();if !crate::screen_lock::permitted(true,epoch){return Err("Ontgrendel de Mac om de Windy-sleutel te wijzigen.")}
    if a.key.as_deref().is_some_and(|k|!key_valid(k)){return Err("Ongeldige Windy API-sleutel.")}
    let desired=a.key.is_some();invalidate(&owner,false);let who=owner.clone();let result=tokio::task::spawn_blocking(move||{let Ok(_slot)=crate::KEYCHAIN_SLOT.lock()else{return false};if !crate::screen_lock::permitted(true,epoch)||owner_key(&who).is_none(){return false}
        match a.key{Some(k)=>{let mut bytes=k.into_bytes();let result=set_generic_password(SERVICE,&who,&bytes).is_ok();bytes.fill(0);result},None=>delete_generic_password(SERVICE,&who).is_ok_or_else_missing()}
    }).await.unwrap_or(false);
    if !result{return Err("Windy-sleutel kon niet veilig worden gewijzigd.")};invalidate(&owner,desired);
    if !crate::screen_lock::permitted(true,epoch)||owner_key(&owner).is_none(){return Err("De Mac is niet meer ontgrendeld.")};Ok(json!({"configured":desired}))
}
// errSecItemNotFound is already the desired state when explicitly removing.
trait MissingOk{fn is_ok_or_else_missing(self)->bool;}impl MissingOk for Result<(),security_framework::base::Error>{fn is_ok_or_else_missing(self)->bool{match self{Ok(())=>true,Err(e)=>e.code()==-25300}}}
struct Slot{owner:String,rev:u64}impl Drop for Slot{fn drop(&mut self){if let Ok(mut c)=cache().lock(){if c.owner==self.owner&&c.rev==self.rev{c.busy=false;}}}}
fn reserve(c:&mut Cache,owner:&str,kind:usize)->Result<Slot,&'static str>{if c.busy{return Err("Windy wordt al opgehaald. Probeer zo opnieuw.")};let at=Instant::now();let queue=&mut c.starts[kind];queue.retain(|t|at.duration_since(*t)<Duration::from_secs(60));let max=if kind==0{6}else{10};let gap=if kind==0{Duration::from_secs(2)}else{Duration::from_millis(600)};if queue.len()>=max||queue.back().is_some_and(|t|at.duration_since(*t)<gap){return Err("Windy-opvraging begrensd. Wacht even.")};queue.push_back(at);c.busy=true;Ok(Slot{owner:owner.to_owned(),rev:c.rev})}
fn client()->Option<&'static Client>{static C:OnceLock<Option<Client>>=OnceLock::new();C.get_or_init(||Client::builder().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(10)).build().ok()).as_ref()}
async fn fetch(owner:&str,url:Url,max:usize,permit:&impl Fn()->bool)->Result<Value,&'static str>{if !permit()||owner_key(owner).is_none(){return Err("Windy-toegang geweigerd.")};if url.scheme()!="https"||url.host_str()!=Some("api.windy.com")||!url.path().starts_with("/webcams/api/v3/"){return Err("Windy-opvraging geweigerd.")};let key=key_header(owner).await.ok_or("Voeg je Windy-sleutel toe op de Mac.")?;if !permit()||owner_key(owner).is_none(){return Err("Windy-toegang geweigerd.")};let mut r=client().ok_or("Windy is niet beschikbaar.")?.get(url).header("x-windy-api-key",key).send().await.map_err(|_|"Windy reageert niet.")?;if r.status()==reqwest::StatusCode::UNAUTHORIZED||r.status()==reqwest::StatusCode::FORBIDDEN{return Err("Windy weigert de sleutel of de toegang.")};if r.status()==reqwest::StatusCode::TOO_MANY_REQUESTS{return Err("Windy-opvraging begrensd. Wacht even.")};if !r.status().is_success()||r.content_length().is_some_and(|n|n>max as u64){return Err("Windy is niet beschikbaar.")};let mut data=Vec::new();while let Some(chunk)=r.chunk().await.map_err(|_|"Windy is niet beschikbaar.")?{if data.len()+chunk.len()>max{return Err("Windy-antwoord te groot.")};data.extend_from_slice(&chunk);}if !permit()||owner_key(owner).is_none(){return Err("Windy-toegang geweigerd.")};serde_json::from_slice(&data).map_err(|_|"Windy gaf een ongeldig antwoord.")}
fn title(v:&Value)->Option<String>{let s=v.as_str()?.trim();if s.is_empty()||s.chars().any(char::is_control){return None}Some(s.chars().take(140).collect())}
fn parse_points(v:&Value,b:Bbox)->Result<Value,&'static str>{let list=v.as_array().ok_or("Windy gaf een ongeldig kaartantwoord.")?;let mut ids=std::collections::HashSet::new();let punten:Vec<_>=list.iter().filter_map(|v|{if v["status"]!="active"{return None}let id=v["webcamId"].as_u64()?.to_string();let lat=v["location"]["latitude"].as_f64()?;let lon=v["location"]["longitude"].as_f64()?;let n=v["clusterSize"].as_u64()?;if !valid_id(&id)||!lat.is_finite()||!lon.is_finite()||lat<b.south_lat-0.0001||lat>b.north_lat+0.0001||lon<b.west_lon-0.0001||lon>b.east_lon+0.0001||!(1..=200000).contains(&n)||!ids.insert(id.clone()){return None}Some(json!({"id":id,"lat":lat,"lon":lon,"label":title(&v["title"])?,"clusterSize":n}))}).take(MAX_POINTS).collect();Ok(json!({"punten":punten,"tijd":now()}))}
// Keep only the latest successfully returned visible catalog. Its individual
// public IDs remain eligible while the user leaves that viewport unchanged;
// a new catalog, owner or key replaces it. No arbitrary ID detail endpoint.
fn remember(c:&mut Cache,v:&Value){c.eligible.clear();if let Some(points)=v["punten"].as_array(){for p in points{if p["clusterSize"]==1{if let Some(id)=p["id"].as_str(){c.eligible.insert(id.to_owned(),Instant::now());}}}}}
pub(crate) async fn clusters(owner:&str,b:Bbox,permit:&impl Fn()->bool)->Result<Value,&'static str>{let owner=owner_key(owner).ok_or("Focus-account niet bevestigd.")?;if !permit()||!b.valid(){return Err("Ongeldig kaartgebied.")};let Some(z)=b.provider_zoom()else{return Ok(json!({"punten":[],"tijd":now(),"status":"Zoom verder in om webcams te tonen."}))};let k=b.cache_key(z);
    let slot={let mut c=cache().lock().map_err(|_|"Windy is niet beschikbaar.")?;select_owner(&mut c,&owner);c.clusters.retain(|(_,t,_)|t.elapsed()<CLUSTER_TTL);if let Some(v)=c.clusters.iter().find(|(key,_,_)|key==&k).map(|(_,_,v)|v.clone()){remember(&mut c,&v);return Ok(v)}reserve(&mut c,&owner,0)?};
    let mut url=Url::parse(&format!("{BASE}map/clusters")).map_err(|_|"Windy is niet beschikbaar.")?;url.query_pairs_mut().append_pair("northLat",&b.north_lat.to_string()).append_pair("eastLon",&b.east_lon.to_string()).append_pair("southLat",&b.south_lat.to_string()).append_pair("westLon",&b.west_lon.to_string()).append_pair("zoom",&z.to_string()).append_pair("include","location").append_pair("lang","nl");
    let value=parse_points(&fetch(&owner,url,1_000_000,permit).await?,b)?;let mut c=cache().lock().map_err(|_|"Windy is niet beschikbaar.")?;if c.owner!=owner||c.rev!=slot.rev||!permit(){return Err("Windy-toegang geweigerd.")};remember(&mut c,&value);c.clusters.push_back((k,Instant::now(),value.clone()));while c.clusters.len()>12{c.clusters.pop_front();}Ok(value)
}
fn safe_url(s:&str,hosts:&[&str],id:&str,image_kind:Option<&str>)->Option<String>{if s.len()>2500{return None}let u=Url::parse(s).ok()?;if u.scheme()!="https"||!hosts.contains(&u.host_str()?)||u.port().is_some()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some(){return None}let parts:Vec<_>=u.path_segments()?.collect();if let Some(kind)=image_kind{if !(parts.contains(&id)||parts.iter().any(|p|*p==format!("{id}.jpg")||*p==format!("{id}.jpeg")||*p==format!("{id}.png")))||!parts.contains(&kind){return None}}else if !parts.windows(2).any(|p|p==["webcams",id]){return None}Some(s.to_owned())}
fn player_url(s:&str,id:&str,mode:&str)->Option<String>{
    if s.len()>2500{return None}let u=Url::parse(s).ok()?;
    if u.scheme()!="https"||u.host_str()!=Some("webcams.windy.com")||u.port().is_some()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some(){return None}
    // Windy also publishes this exact official path-based iframe. Never
    // synthesize a player or accept a path/query for another camera/mode.
    if u.path()==format!("/webcams/public/embed/player/{id}/{mode}")&&u.query().is_none(){return Some(s.to_owned())}
    if !matches!(u.path(),"/webcams/public/player"|"/webcams/public//player"){return None}
    let pairs:Vec<_>=u.query_pairs().collect();if pairs.len()!=2||!pairs.iter().any(|(k,v)|k=="webcamId"&&v==id)||!pairs.iter().any(|(k,v)|k=="playerType"&&v==mode){return None}Some(s.to_owned())
}
// Tauri's WebView navigation delegate uses the same restricted public player
// rule; CSP is still limited to Windy's public iframe paths. No generic host.
pub(crate) fn player_navigation_allowed(u:&Url)->bool{
    if u.host_str()!=Some("webcams.windy.com"){return false}
    let mode_id=if let Some(rest)=u.path().strip_prefix("/webcams/public/embed/player/"){rest.split_once('/').map(|(id,mode)|(id.to_owned(),mode.to_owned()))}else{
        let pairs:Vec<_>=u.query_pairs().collect();let id=pairs.iter().find(|(k,_)|k=="webcamId").map(|(_,v)|v.to_string());let mode=pairs.iter().find(|(k,_)|k=="playerType").map(|(_,v)|v.to_string());id.zip(mode)
    };
    mode_id.is_some_and(|(id,mode)|valid_id(&id)&&matches!(mode.as_str(),"live"|"day")&&player_url(u.as_str(),&id,&mode).is_some())
}
pub(crate) fn player_navigation_for_current_owner(u:&Url)->bool{
    // The delegate must match a currently issued official player URL from
    // this owner's explicit detail click, not merely a syntactically valid ID.
    if !player_navigation_allowed(u){return false}
    let Ok(c)=cache().lock()else{return false};if owner_key(&c.owner).is_none(){return false}
    c.details.iter().any(|(id,at,d)|c.eligible.contains_key(id)&&at.elapsed()<DETAIL_TTL&&d["expiresAt"].as_u64().is_some_and(|t|t>now())&&["liveUrl","dayUrl"].iter().any(|k|d[*k].as_str().and_then(|s|Url::parse(s).ok()).as_ref()==Some(u)))
}
fn parse_detail(v:&Value,id:&str)->Result<Value,&'static str>{
    if v["status"]!="active"||v["webcamId"].as_u64().map(|n|n.to_string()).as_deref()!=Some(id){return Err("Deze openbare webcam is niet beschikbaar.")}
    let label=title(&v["title"]).ok_or("Webcamtitel niet beschikbaar.")?;
    let detail_url=v["urls"]["detail"].as_str().and_then(|s|safe_url(s,&["www.windy.com","windy.com","webcams.windy.com"],id,None));
    let live_url=v["player"]["live"].as_str().and_then(|s|player_url(s,id,"live"));
    let day_url=v["player"]["day"].as_str().and_then(|s|player_url(s,id,"day"));
    if detail_url.is_none()&&live_url.is_none()&&day_url.is_none(){return Err("Windy-weblink niet beschikbaar.")}
    let mut preview=None;let mut width=None;let mut height=None;
    for kind in ["preview","thumbnail","icon"]{
        let image=&v["images"];let Some(u)=image["current"][kind].as_str().and_then(|s|safe_url(s,&["images-webcams.windy.com"],id,Some(kind)))else{continue};
        // OpenAPI describes sizes as an open object; some free responses
        // omit size metadata. Keep the validated URL and render intrinsic
        // image size client-side, never stretch. Reject explicitly oversized.
        let measure=|v:&Value|v.as_u64().or_else(||v.as_f64().filter(|n|n.is_finite()&&*n>=0.&&*n<=u64::MAX as f64&&n.fract()==0.).map(|n|n as u64)).or_else(||v.as_str().and_then(|s|s.parse::<u64>().ok()));
        let (w,h)=(measure(&image["sizes"][kind]["width"]),measure(&image["sizes"][kind]["height"]));
        if w.is_some_and(|n|!(1..=1024).contains(&n))||h.is_some_and(|n|!(1..=1024).contains(&n)){continue}preview=Some(u);if w.is_some()&&h.is_some(){width=w;height=h;}break;
    }
    let updated=v["lastUpdatedOn"].as_str().filter(|s|s.len()<=40&&s.bytes().all(|c|c.is_ascii_digit()||matches!(c,b'-'|b':'|b'T'|b'Z'|b'.'|b'+'))).unwrap_or("");
    Ok(json!({"id":id,"label":label,"previewUrl":preview,"detailUrl":detail_url,"liveUrl":live_url,"dayUrl":day_url,"width":width,"height":height,"lastUpdatedOn":updated,"expiresAt":now()+IMAGE_LIFETIME_MS}))
}
pub(crate) async fn detail(owner:&str,id:&str,vernieuw:bool,permit:&impl Fn()->bool)->Result<Value,&'static str>{let owner=owner_key(owner).ok_or("Focus-account niet bevestigd.")?;if !permit()||!valid_id(id){return Err("Ongeldige webcam.")};let slot={let mut c=cache().lock().map_err(|_|"Windy is niet beschikbaar.")?;select_owner(&mut c,&owner);if !c.eligible.contains_key(id){return Err("Kies eerst een individuele webcam op de kaart.")};c.details.retain(|(_,t,_)|t.elapsed()<DETAIL_TTL);if vernieuw{c.details.retain(|(k,_,_)|k!=id);}else if let Some(v)=c.details.iter().find(|(k,_,v)|k==id&&v["expiresAt"].as_u64().is_some_and(|t|t>now()+1000)).map(|(_,_,v)|v.clone()){return Ok(v)}reserve(&mut c,&owner,1)?};let mut url=Url::parse(&format!("{BASE}webcams/{id}")).map_err(|_|"Windy is niet beschikbaar.")?;url.query_pairs_mut().append_pair("include","images,player,urls").append_pair("lang","nl");let raw=match fetch(&owner,url,128*1024,permit).await{Ok(v)=>v,Err(e)=>{crate::office::log_event(&owner,"sam","windy_detail_failed","Webcambron niet beschikbaar",e,true);return Err(e)}};
    let value=match parse_detail(&raw,id){Ok(v)=>v,Err(e)=>{crate::office::log_event(&owner,"sam","windy_detail_failed","Webcambron ongeldig",e,true);return Err(e)}};
    let current=&raw["images"]["current"];let image_fields=["preview","thumbnail","icon"];
    let image_present=image_fields.iter().any(|k|current[*k].is_string());let image_host=image_fields.iter().any(|k|current[*k].as_str().and_then(|s|Url::parse(s).ok()).is_some_and(|u|u.scheme()=="https"&&u.host_str()==Some("images-webcams.windy.com")));let dims=raw["images"]["sizes"].is_object();let image_path=image_fields.iter().any(|k|current[*k].as_str().and_then(|s|safe_url(s,&["images-webcams.windy.com"],id,Some(k))).is_some());let object_image=image_fields.iter().any(|k|current[*k].is_object());
    let meta=format!("Beeldveld={} gevalideerd={} live={} dagspeler={}. beeldurl={} cdn={} beeldpad={} beeldobject={} maten={} liveveld={} dagveld={}.",current.is_object(),value["previewUrl"].is_string(),value["liveUrl"].is_string(),value["dayUrl"].is_string(),image_present,image_host,image_path,object_image,dims,raw["player"]["live"].is_string(),raw["player"]["day"].is_string());
    crate::office::log_event(&owner,"sam","windy_detail_ok","Webcamdetail ontvangen",&meta,false);let mut c=cache().lock().map_err(|_|"Windy is niet beschikbaar.")?;if c.owner!=owner||c.rev!=slot.rev||!permit(){return Err("Windy-toegang geweigerd.")};if ["previewUrl","liveUrl","dayUrl"].iter().any(|k|value[*k].is_string()){c.details.push_back((id.to_owned(),Instant::now(),value.clone()));while c.details.len()>24{c.details.pop_front();}}Ok(value)}
#[cfg(test)]mod tests{use super::*;#[test]fn windy_bounds_public_fixture_and_safe_urls(){let b=Bbox{north_lat:55.,east_lon:22.,south_lat:41.,west_lon:0.,zoom:12};assert_eq!(b.provider_zoom(),Some(4));let b2=Bbox{north_lat:80.,east_lon:170.,south_lat:-80.,west_lon:-170.,zoom:4};assert_eq!(b2.provider_zoom(),None);assert!(!valid_id("https://example.invalid"));let v=parse_points(&json!([{"webcamId":123,"title":"Harbor","status":"active","location":{"latitude":52,"longitude":4},"clusterSize":1},{"webcamId":456,"title":"Other","status":"inactive","location":{"latitude":52,"longitude":4},"clusterSize":1}]),b).unwrap();assert_eq!(v["punten"].as_array().unwrap().len(),1);let mut c=Cache::default();remember(&mut c,&v);assert!(c.eligible.contains_key("123"));assert!(!c.eligible.contains_key("456"));let d=json!({"webcamId":123,"status":"active","title":"Harbor","lastUpdatedOn":"2026-01-01T10:00:00Z","urls":{"detail":"https://www.windy.com/webcams/123"},"images":{"current":{"preview":"https://images-webcams.windy.com/00/123/current/preview/123.jpg?token=fixture"},"sizes":{"preview":{"width":320,"height":180}}}});let r=parse_detail(&d,"123").unwrap();assert_eq!(r["width"],320);assert!(r["expiresAt"].as_u64().unwrap()>now());let mut bad=d;bad["images"]["current"]["preview"]=json!("https://images-webcams.windy.com.example.invalid/123/preview/123.jpg");assert!(parse_detail(&bad,"123").unwrap()["previewUrl"].is_null());assert!(player_url("https://webcams.windy.com/webcams/public//player?webcamId=123&playerType=live","123","live").is_some());assert!(player_url("https://webcams.windy.com/webcams/public/embed/player/123/live","123","live").is_some());assert!(player_navigation_allowed(&Url::parse("https://webcams.windy.com/webcams/public/embed/player/123/live").unwrap()));assert!(!player_navigation_allowed(&Url::parse("https://webcams.windy.com/webcams/123").unwrap()));assert!(player_url("https://webcams.windy.com/webcams/public/embed/player/456/live","123","live").is_none());assert!(player_url("https://webcams.windy.com/webcams/public/embed/player/123/live?x=private","123","live").is_none());let missing_dims=json!({"webcamId":123,"status":"active","title":"Fixture","urls":{"detail":"https://www.windy.com/webcams/123"},"images":{"current":{"preview":"https://images-webcams.windy.com/current/preview/123.jpg?token=fixture"}}});let d2=parse_detail(&missing_dims,"123").unwrap();assert!(d2["previewUrl"].is_string()&&d2["width"].is_null()&&d2["height"].is_null());assert!(player_url("https://webcams.windy.com/webcams/public//player?webcamId=456&playerType=live","123","live").is_none());assert!(player_url("https://webcams.windy.com/webcams/public//player?webcamId=123&playerType=live&x=secret","123","live").is_none());let only_player=json!({"webcamId":123,"status":"active","title":"Fixture","player":{"day":"https://webcams.windy.com/webcams/public//player?webcamId=123&playerType=day"}});let p=parse_detail(&only_player,"123").unwrap();assert!(p["previewUrl"].is_null()&&p["dayUrl"].is_string()&&p["liveUrl"].is_null());remember(&mut c,&json!({"punten":[{"clusterSize":1,"id":"456"}]}));assert!(!c.eligible.contains_key("123")&&c.eligible.contains_key("456"));assert!(safe_url("https://evil@www.windy.com/webcams/123",&["www.windy.com"],"123",None).is_none());assert!(serde_json::from_value::<KeyInput>(json!({"account":"fixture@example.invalid"})).is_err());}}
