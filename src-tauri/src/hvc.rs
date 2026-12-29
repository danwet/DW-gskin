use axum::{http::StatusCode,response::{IntoResponse,Response},Json};
use serde::Deserialize;
use serde_json::{json,Value};
use std::time::Duration;
const BASIS:&str="https://www.hvcgroep.nl/proxy/api/app";
#[derive(Deserialize)]
pub struct Invoer {postcode:String,huisnummer:String,dag:String,bakken:Vec<String>}
fn fout(reden:&str)->Response{(StatusCode::BAD_REQUEST,Json(json!({"error":reden}))).into_response()}
fn datum(s:&str)->bool {
    let b=s.as_bytes();if b.len()!=10||b[4]!=b'-'||b[7]!=b'-'||!b.iter().enumerate().all(|(i,c)|i==4||i==7||c.is_ascii_digit()){return false;}
    let y=s[..4].parse::<u32>().unwrap_or(0);let m=s[5..7].parse::<usize>().unwrap_or(0);let d=s[8..].parse::<u32>().unwrap_or(0);
    let leap=y%4==0&&(y%100!=0||y%400==0); let days=[31,if leap{29}else{28},31,30,31,30,31,31,30,31,30,31];
    (2020..=2100).contains(&y)&&(1..=12).contains(&m)&&d>0&&d<=days[m-1]
}
fn nummer(v:&Value)->String{v.as_str().map(str::to_owned).or_else(||v.as_u64().map(|n|n.to_string())).unwrap_or_default()}
fn overeenkomt(a:&Value,n:&str)->bool{
    let basis=nummer(&a["house_number"]);let letter=a["house_number_letter"].as_str().unwrap_or("");let ext=a["house_number_extension"].as_str().unwrap_or("");
    ext.is_empty()&&format!("{basis}{letter}").eq_ignore_ascii_case(n)
}
fn rijen(rows:Vec<Value>,dag:&str,bakken:&[String])->Vec<Value>{
    let mut output=Vec::new();for row in rows {let id=nummer(&row["afvalstroom_id"]);let (bak,naam)=match id.as_str(){"3"=>("papier","Blauwe bak"),"6"=>("plastic","Grijze bak"),"5"=>("gft","Groene bak"),_=>continue};let Some(d)=row["ophaaldatum"].as_str() else{continue};if datum(d)&&d>=dag&&bakken.iter().any(|b|b==bak){output.push(json!({"datum":d,"bakId":bak,"bak":naam}));}}
    output.sort_by_key(|r|(r["datum"].as_str().unwrap_or("").to_owned(),r["bakId"].as_str().unwrap_or("").to_owned()));output.dedup();output
}
async fn tijdvak(client:&reqwest::Client,bagid:&str,year:u32)->Result<Vec<Value>,reqwest::Error>{client.get(format!("{BASIS}/v2/waste/pickup/calendar")).query(&[("bagid",bagid),("year",&year.to_string())]).send().await?.error_for_status()?.json().await}
pub async fn agenda(i:Invoer)->Response{
    let p=i.postcode.chars().filter(|c|!c.is_whitespace()).collect::<String>().to_ascii_uppercase();let n=i.huisnummer.trim();let bytes=p.as_bytes();
    if bytes.len()!=6||!(b'1'..=b'9').contains(&bytes[0])||!bytes[1..4].iter().all(u8::is_ascii_digit)||!bytes[4..].iter().all(u8::is_ascii_uppercase)||n.len()>8||n.is_empty()||!n.trim_end_matches(|c:char|c.is_ascii_alphabetic()).chars().all(|c|c.is_ascii_digit())||!n.as_bytes()[0].is_ascii_digit()||n.chars().filter(|c|c.is_ascii_alphabetic()).count()>1||!datum(&i.dag)||i.bakken.is_empty()||i.bakken.iter().any(|b|!matches!(b.as_str(),"papier"|"plastic"|"gft")){return fout("Controleer de lokale afvalkalenderinstellingen.");}
    let Ok(client)=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(8)).user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36").default_headers({let mut h=reqwest::header::HeaderMap::new();h.insert("origin",reqwest::header::HeaderValue::from_static("https://www.hvcgroep.nl"));h.insert("referer",reqwest::header::HeaderValue::from_static("https://www.hvcgroep.nl/"));h.insert("accept",reqwest::header::HeaderValue::from_static("application/json"));h}).build() else{return fout("HVC is niet bereikbaar.");};
    let Ok(res)=client.post(format!("{BASIS}/v1/addresses/find")).json(&json!({"postal_code":p,"house_number":n})).send().await else{return fout("HVC is niet bereikbaar.");};
    if !res.status().is_success(){return fout("HVC kon het adres niet controleren.");}let Ok(adressen)=res.json::<Vec<Value>>().await else{return fout("HVC gaf geen geldige adresgegevens.");};
    let gevonden=adressen.iter().filter(|a|overeenkomt(a,n)).collect::<Vec<_>>();if gevonden.len()!=1{return fout("Geen eenduidig HVC-adres; controleer de lokale instellingen.");}let bagid=nummer(&gevonden[0]["bagid"]);if bagid.is_empty()||!bagid.bytes().all(|b|b.is_ascii_digit()){return fout("Geen bevestigd HVC-adres.");}
    let jaar=i.dag[..4].parse::<u32>().unwrap();let (a,b)=tokio::join!(tijdvak(&client,&bagid,jaar),tijdvak(&client,&bagid,jaar+1));
    let (Ok(mut a),Ok(b))=(a,b) else{return fout("HVC gaf geen volledige kalender voor dit en volgend jaar.");};a.extend(b);Json(json!({"afspraken":rijen(a,&i.dag,&i.bakken)})).into_response()
}
#[cfg(test)]mod tests{use super::*;#[test]fn jaar_grijze_bak(){let rows=rijen(vec![json!({"afvalstroom_id":6,"ophaaldatum":"2026-12-27"}),json!({"afvalstroom_id":"6","ophaaldatum":"2027-01-03"}),json!({"afvalstroom_id":3,"ophaaldatum":"2027-01-02"}),json!({"afvalstroom_id":6,"ophaaldatum":"2027-02-31"})],"2026-12-28",&["plastic".into()]);assert_eq!(rows,vec![json!({"bakId":"plastic","bak":"Grijze bak","datum":"2027-01-03"})]);assert!(overeenkomt(&json!({"house_number":1,"house_number_letter":"A"}),"1a"));assert!(!overeenkomt(&json!({"house_number":1,"house_number_letter":"A"}),"1"));}}

#[cfg(test)]
#[test]
#[ignore = "Vereist expliciet geautoriseerde HVC-adresgegevens in de omgeving; geen log van adres."]
fn live_officiele_hvc() {
    let input=Invoer{postcode:std::env::var("HVC_TEST_POSTCODE").unwrap(),huisnummer:std::env::var("HVC_TEST_HUISNUMMER").unwrap(),dag:std::env::var("HVC_TEST_DAG").unwrap(),bakken:vec!["plastic".into()]};
    let runtime=tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    runtime.block_on(async{let r=agenda(input).await;assert_eq!(r.status(),StatusCode::OK,"HVC-bron onbeschikbaar");let bytes=axum::body::to_bytes(r.into_body(),1024*1024).await.unwrap();let result:Value=serde_json::from_slice(&bytes).unwrap();let next=result["afspraken"][0]["datum"].as_str().expect("Geen datum bevestigd");println!("Eerstvolgende grijze bak: {next}");});
}
