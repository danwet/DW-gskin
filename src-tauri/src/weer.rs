//! Weather reads are local, direct and bounded. No Focus backend or Supabase traffic.
use axum::{http::StatusCode,response::{IntoResponse,Response},Json};
use serde::Deserialize;
use serde_json::{json,Value};
use std::time::Duration;

#[derive(Deserialize,Default)]
pub struct WeerQuery{city:Option<String>,lat:Option<f64>,lon:Option<f64>}
struct Point{lat:f64,lon:f64,city:Option<String>,source:&'static str}
fn coords(lat:f64,lon:f64)->bool{lat.is_finite()&&lon.is_finite()&&(-90.0..=90.0).contains(&lat)&&(-180.0..=180.0).contains(&lon)&&!(lat==0.0&&lon==0.0)}
async fn locatie(client:&reqwest::Client,q:WeerQuery)->Option<Point>{
    if let Some(city)=q.city.map(|c|c.trim().to_owned()).filter(|c|!c.is_empty()){
        if city.chars().count()>100||city.chars().any(|c|c.is_control()) {return None;}
        let data=client.get("https://geocoding-api.open-meteo.com/v1/search").query(&[("name",city.as_str()),("count","1")]).timeout(Duration::from_secs(8)).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()?;
        let hit=data["results"].as_array()?.first()?;let lat=hit["latitude"].as_f64()?;let lon=hit["longitude"].as_f64()?;
        return coords(lat,lon).then(||Point{lat,lon,city:hit["name"].as_str().map(str::to_owned),source:"city"});
    }
    if let (Some(lat),Some(lon))=(q.lat,q.lon){if coords(lat,lon){return Some(Point{lat,lon,city:None,source:"gps"});}}
    // No new IP-location provider. If the owner has not chosen a city or allowed location, report unavailable.
    None
}
const DAILY:&str="weather_code,temperature_2m_min,temperature_2m_max,apparent_temperature_min,apparent_temperature_max,precipitation_probability_max,wind_speed_10m_max";
const HOURLY:&str="temperature_2m,precipitation_probability";
fn getnum(value:&Value)->Option<f64>{value.as_f64().filter(|v|v.is_finite())}
fn daily_index(v:&Value,key:&str,index:usize)->Option<f64>{getnum(v["daily"][key].as_array()?.get(index)?)}
fn daily(v:&Value,key:&str)->Option<f64>{daily_index(v,key,0)}
fn day_summary(data:&Value,i:usize)->Option<Value>{
    let datum=data["daily"]["time"].as_array()?.get(i)?.as_str()?;if datum.len()!=10{return None}
    let lo=daily_index(data,"temperature_2m_min",i)?;let hi=daily_index(data,"temperature_2m_max",i)?;let flo=daily_index(data,"apparent_temperature_min",i)?;let fhi=daily_index(data,"apparent_temperature_max",i)?;
    if lo>hi||flo>fhi{return None}
    Some(json!({"datum":datum,"conditieVerwachting":condition(daily_index(data,"weather_code",i)? as i64),"minimumCelsius":lo.round(),"maximumCelsius":hi.round(),"gevoelMinCelsius":flo.round(),"gevoelMaxCelsius":fhi.round(),"maxNeerslagkansProcent":daily_index(data,"precipitation_probability_max",i).filter(|v|(0.0..=100.0).contains(v))?.round(),"maxWindKmU":daily_index(data,"wind_speed_10m_max",i).filter(|v|*v>=0.0)?.round()}))
}
fn condition(n:i64)->&'static str{match n{0=>"Helder",1=>"Vrij helder",2=>"Half bewolkt",3=>"Bewolkt",45|48=>"Mistig",51|53|55=>"Motregen",56|57|66|67=>"IJzel",61|63|65=>"Regen",71|73|75|77|85|86=>"Sneeuw",80|81|82=>"Buien",95|96|99=>"Onweer",_=>"Onbekend"}}
fn maak_weer(p:&Point,data:&Value)->Option<Value>{
    let temp=getnum(&data["current"]["temperature_2m"])?;
    let code=data["current"]["weather_code"].as_i64()?;
    let datum=data["daily"]["time"].as_array()?.first()?.as_str()?;
    let tijd=data["current"]["time"].as_str()?;
    if datum.len()!=10||tijd.get(..10)!=Some(datum)||tijd.len()<13{return None;}
    let min=daily(data,"temperature_2m_min")?;let max=daily(data,"temperature_2m_max")?;
    let gevoel_min=daily(data,"apparent_temperature_min")?;let gevoel_max=daily(data,"apparent_temperature_max")?;
    let regen=daily(data,"precipitation_probability_max").filter(|v|(0.0..=100.0).contains(v))?;
    let wind=daily(data,"wind_speed_10m_max").filter(|v|*v>=0.0)?;
    let dagcode=daily(data,"weather_code")? as i64;
    if min>max||gevoel_min>gevoel_max{return None;}
    // Compact rest-of-day summary; no need to send twenty-four model rows into Sam's prompt.
    let mut toekomst:Vec<(f64,f64)>=Vec::new();
    if let Some(hours)=data["hourly"]["time"].as_array(){for (i,h) in hours.iter().enumerate(){let Some(h)=h.as_str() else{continue};
        if h.get(..10)!=Some(datum)||h.get(..13)<tijd.get(..13){continue;}
        if let (Some(t),Some(p))=(data["hourly"]["temperature_2m"].as_array().and_then(|a|a.get(i)).and_then(getnum),data["hourly"]["precipitation_probability"].as_array().and_then(|a|a.get(i)).and_then(getnum).filter(|v|(0.0..=100.0).contains(v))){toekomst.push((t,p));}
    }}
    let rest=if toekomst.is_empty(){Value::Null}else{json!({"minimumCelsius":toekomst.iter().map(|(t,_)|*t).fold(f64::INFINITY,f64::min).round(),"maximumCelsius":toekomst.iter().map(|(t,_)|*t).fold(f64::NEG_INFINITY,f64::max).round(),"maxNeerslagkansProcent":toekomst.iter().map(|(_,p)|*p).fold(0.0,f64::max).round()})};
    Some(json!({"celsius":temp,"condition":condition(code),"city":p.city,"source":p.source,"morgen":day_summary(data,1),"forecast":{
        "datum":datum,"tijd":tijd,"actueelCelsius":temp.round(),"gevoelCelsius":getnum(&data["current"]["apparent_temperature"]).map(f64::round),"conditieNu":condition(code),"conditieVandaag":condition(dagcode),"minimumCelsius":min.round(),"maximumCelsius":max.round(),"gevoelMinCelsius":gevoel_min.round(),"gevoelMaxCelsius":gevoel_max.round(),"maxNeerslagkansProcentVandaag":regen.round(),"maxWindKmU":wind.round(),"restVanDag":rest
    }}))
}
fn error(code:StatusCode,why:&str)->Response{(code,Json(json!({"error":why}))).into_response()}
async fn fetch_weather(client:&reqwest::Client,p:&Point)->Option<Value>{
    let lat=format!("{:.2}",p.lat);let lon=format!("{:.2}",p.lon);
    let query=[("latitude",lat.as_str()),("longitude",lon.as_str()),("current","temperature_2m,apparent_temperature,weather_code"),("daily",DAILY),("hourly",HOURLY),("timezone","Europe/Amsterdam"),("forecast_days","2")];
    client.get("https://api.open-meteo.com/v1/forecast").query(&query).timeout(Duration::from_secs(8)).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()
}
pub(crate) fn public_city_valid(city:&str,day:&str)->bool{matches!(day,"vandaag"|"morgen")&&!city.trim().is_empty()&&city.chars().count()<=80&&city.chars().all(|c|c.is_alphabetic()||matches!(c,' '|'-'|'\''))}
pub(crate) async fn public_answer(city:&str,day:&str)->String{
    if !public_city_valid(city,day){return "Noem een openbare plaatsnaam en vandaag of morgen; stuur geen privé-adres.".into()}
    let Ok(client)=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build()else{return "De weerbron is niet beschikbaar.".into()};
    let Some(p)=locatie(&client,WeerQuery{city:Some(city.into()),lat:None,lon:None}).await else{return "Ik kon die plaats niet vinden. Welke plaats bedoel je?".into()};
    let Some(data)=fetch_weather(&client,&p).await else{return "Open-Meteo kon het weerbericht niet ophalen.".into()};
    let Some(r)=day_summary(&data,if day=="morgen"{1}else{0})else{return "De gevraagde dagverwachting is niet beschikbaar.".into()};
    let place=p.city.as_deref().unwrap_or(city);format!("Voor {place} {day} verwacht Open-Meteo {}. Het wordt {} tot {} graden, met maximaal {} procent neerslagkans en wind tot {} kilometer per uur.",r["conditieVerwachting"].as_str().unwrap_or("onbekend weer").to_lowercase(),r["minimumCelsius"],r["maximumCelsius"],r["maxNeerslagkansProcent"],r["maxWindKmU"])
}
pub async fn haal(client:&reqwest::Client,q:WeerQuery)->Response{
    let Some(p)=locatie(client,q).await else{return error(StatusCode::NOT_FOUND,"location_unavailable")};
    // Existing privacy boundary: approximate GPS; no new fetch cadence.
    let Some(data)=fetch_weather(client,&p).await else{return error(StatusCode::BAD_GATEWAY,"forecast_unavailable")};
    maak_weer(&p,&data).map(|d|Json(d).into_response()).unwrap_or_else(||error(StatusCode::BAD_GATEWAY,"forecast_unavailable"))
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn compact_today_and_no_coords(){
        let p=Point{lat:52.1234,lon:4.1234,city:Some("Fictieve stad".into()),source:"city"};
        let data=json!({"current":{"time":"2026-12-29T15:15","temperature_2m":4.2,"apparent_temperature":0.6,"weather_code":3},"daily":{"time":["2026-12-29","2026-12-30"],"weather_code":[61,3],"temperature_2m_min":[1.2,2.0],"temperature_2m_max":[6.1,8.0],"apparent_temperature_min":[-1.6,0.0],"apparent_temperature_max":[3.5,6.0],"precipitation_probability_max":[80,10],"wind_speed_10m_max":[31.9,17.0]},"hourly":{"time":["2026-12-29T14:00","2026-12-29T15:00","2026-12-29T16:00"],"temperature_2m":[6,4,3],"precipitation_probability":[80,10,20]}});
        let r=maak_weer(&p,&data).unwrap();assert_eq!(r["city"],"Fictieve stad");assert_eq!(r["forecast"]["restVanDag"]["maxNeerslagkansProcent"],20.0);assert!(!r.to_string().contains("52.1234"));assert_eq!(r["forecast"]["conditieVandaag"],"Regen");assert_eq!(r["morgen"]["datum"],"2026-12-30");assert_eq!(r["morgen"]["maximumCelsius"],8.0);assert!(public_city_valid("Fixturestad","morgen"));assert!(!public_city_valid("Privéstraat 5","morgen"));
    }
    #[test]fn absent_daily_is_not_invented(){let p=Point{lat:1.,lon:2.,city:None,source:"gps"};assert!(maak_weer(&p,&json!({"current":{"temperature_2m":12,"weather_code":0}})).is_none());}
    #[tokio::test]#[ignore = "openbare neutraliteitstest; geen automatische externe tests"]async fn live_alkmaar(){
        let client=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let r=haal(&client,WeerQuery{city:Some("Alkmaar".into()),lat:None,lon:None}).await;
        assert_eq!(r.status(),StatusCode::OK);
        let body=axum::body::to_bytes(r.into_body(),8192).await.unwrap();let value:Value=serde_json::from_slice(&body).unwrap();
        assert_eq!(value["city"],"Alkmaar");assert!(value["forecast"]["actueelCelsius"].is_number());assert!(value["forecast"]["maxNeerslagkansProcentVandaag"].is_number());assert!(value["forecast"]["restVanDag"].is_object());
    }

}
