import runpy
from pathlib import Path
f=runpy.run_path(str(Path(__file__).with_name("voice-text.py")))["normaliseer_spraakwaarden"]
cases={
 "Bedrag: € 412,25.":"Bedrag: vierhonderdtwaalf euro en vijfentwintig cent.",
 "Bedrag: 412,25 euro.":"Bedrag: vierhonderdtwaalf euro en vijfentwintig cent.",
 "€ 1.234,56":"duizend tweehonderdvierendertig euro en zesenvijftig cent",
 "€ 12,5":"twaalf euro en vijftig cent",
 "€ 0,05":"vijf cent",
 "USD 1,234.56":"duizend tweehonderdvierendertig dollar en zesenvijftig cent",
 "EUR 25":"vijfentwintig euro",
 "-€ 21,30":"min eenentwintig euro en dertig cent",
 "19:30 uur":"half acht 's avonds",
 "07:30":"half acht 's ochtends",
 "19.15 uur":"kwart over zeven 's avonds",
 "412,25 aflossen":"vierhonderdtwaalf komma vijfentwintig aflossen",
 "2,05":"twee komma nul vijf",
 "De factuur ABC2026 is nieuw.":"De factuur ABC2026 is nieuw.",
 "Er staat een nieuwe file op A9 bij Proefstad.":"Er staat een nieuwe fiele op A9 bij Proefstad.",
 "Filemeldingen: drie files op A9.":"Fielemeldingen: drie fieles op A9.",
 "Open the file user-profile.txt.":"Open the file user-profile.txt.",
}
for bron,verwacht in cases.items():
 assert f(bron)==verwacht,(bron,f(bron),verwacht)
 assert f(f(bron))==verwacht,(bron,"dubbele verwerking")
print("Geld, decimalen, valuta, cents, tijd en idempotente verwerking: OK")
