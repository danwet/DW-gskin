"""Public, read-only sources. Only explicitly requested queries; no account or private context."""
import datetime as dt
from zoneinfo import ZoneInfo
import gzip, io, json, pathlib, re, struct, sys, urllib.parse, urllib.request, xml.etree.ElementTree as ET, zipfile

CACHE = pathlib.Path.home()/".cache/focus/web-search"
NDW = "https://opendata.ndw.nu/"
NEWS_FEEDS = ("https://feeds.nos.nl/nosnieuwsalgemeen", "https://feeds.nos.nl/nosnieuwsbuitenland")
UTC = dt.timezone.utc

def now(): return dt.datetime.now(UTC)
def local(stamp): return stamp.astimezone(ZoneInfo("Europe/Amsterdam")).strftime("%Y-%m-%d %H:%M")
def failed(reason): return {"beschikbaar":False,"reden":reason}
def text(value, limit): return " ".join(str(value or "").split())[:limit]
def public_url(value):
    p=urllib.parse.urlsplit(str(value or ""))
    return text(value,400) if p.scheme in ("https","http") and p.hostname and not p.username and not p.password else ""
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
def get(url, maximum=1024*1024, timeout=7):
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(urllib.request.Request(url,headers={"User-Agent":"Focus Studio personal assistant/3.0","Accept":"*/*"}),timeout=timeout) as r:
        data=r.read(maximum+1)
        if len(data)>maximum: raise ValueError("bron te groot")
        return data
def parse_date(s):
    try:return dt.datetime.fromisoformat(s.replace("Z","+00:00"))
    except (ValueError,TypeError,AttributeError):return None
def safe_query(q):
    if not isinstance(q,str) or len(q)>180 or any(ord(c)<32 for c in q): return False
    if re.search(r"@|https?://|\b(?:api[- ]?key|wachtwoord|password|bearer|iban|bsn|pincode)\b|(?:ph_|sk-)[A-Za-z0-9_-]+|\d{7,}",q,re.I):return False
    return True
def headlines():
    from email.utils import parsedate_to_datetime
    rows=[]; seen=set(); sources=0
    for url in NEWS_FEEDS:
        try:
            root=ET.fromstring(get(url,512*1024)); sources+=1
            for item in root.findall(".//item")[:32]:
                try:
                    title=text(item.findtext("title"),180); link=public_url(item.findtext("link"))
                    published=parsedate_to_datetime(item.findtext("pubDate") or "").astimezone(UTC)
                    if title and link and title not in seen and dt.timedelta(hours=-1)<=now()-published<=dt.timedelta(days=2):
                        rows.append({"titel":title,"bron":"NOS","url":link,"datum_lokaal":local(published),"gepubliceerd":published.isoformat(),"gepubliceerd_epoch":int(published.timestamp())});seen.add(title)
                except (ValueError,TypeError,AttributeError):continue
        except Exception:continue
    rows.sort(key=lambda r:r["gepubliceerd"],reverse=True)
    # The same two bounded fetches supply both the short conversational source
    # and a wider, deduplicated local monitor catalogue.
    if sources:
        return {"beschikbaar":bool(rows),"monitor_beschikbaar":True,"bron":"NOS RSS, actuele koppen","opgehaald":now().isoformat(),"opgehaald_epoch":int(now().timestamp()),"items":rows[:7],"monitor_items":rows[:40],"bronnen_beschikbaar":sources}
    return failed("De actuele nieuwsfeeds waren niet beschikbaar of bevatten geen recente koppen.")
def search(mode,query):
    if not safe_query(query):return failed("Zoek alleen met korte, openbare trefwoorden zonder privégegevens.")
    if mode=="nieuws" and not query.strip():return headlines()
    if not query.strip():return failed("Geen zoekterm meegegeven.")
    try:
        from ddgs import DDGS
        with DDGS(timeout=5) as client:
            if mode=="nieuws":
                results=client.news(query,region="nl-nl",timelimit="w",max_results=5)
            else:
                # The public search backend can intermittently return no hits.
                # Use a tested, narrowly bounded provider list instead of the large auto fanout.
                results=client.text(query,region="nl-nl",max_results=5,backend="brave,bing")
        rows=[]
        for r in results[:5]:
            link=public_url(r.get("url") or r.get("href"))
            title=text(r.get("title"),180)
            if not link or not title:continue
            rows.append({"titel":title,"bron":text(r.get("source") or urllib.parse.urlsplit(link).hostname,100),"url":link,"datum":text(r.get("date"),40) or None,"samenvatting_zoekresultaat":text(r.get("body"),300)})
        return {"beschikbaar":True,"bron":"publieke zoekresultaten, geen volledige artikelen","opgehaald":now().isoformat(),"items":rows} if rows else failed("Ik vond geen bruikbare openbare zoekresultaten.")
    except ImportError:return failed("De lokale openbare zoekbibliotheek is niet geïnstalleerd.")
    except Exception:return failed("De openbare zoekdienst gaf geen bruikbaar antwoord. Probeer het later opnieuw.")

def tag(el): return el.tag.rsplit("}",1)[-1]
def first(el,name):
    return next((e.text.strip() for e in el.iter() if tag(e)==name and e.text and e.text.strip()),None)
def number(v):
    try:
        f=float(v)
        return f if 0<=f<=1_000_000 else None
    except (ValueError,TypeError):return None

def vild(version):
    if not re.fullmatch(r"6\.\d{2}",version or ""):return {}
    file=CACHE/f"vild-{version}.dbf"
    try:
        # A versioned public table, only fetched if missing. Never match different versions.
        if not file.is_file():
            # A failed large public table fetch must not repeat every five minutes.
            retry=CACHE/f"vild-{version}.retry"
            CACHE.mkdir(parents=True,exist_ok=True)
            if retry.is_file() and now().timestamp()-retry.stat().st_mtime<21600:return {}
            retry.touch()
            archive=zipfile.ZipFile(io.BytesIO(get(NDW+f"VILD{version}.A.zip",60*1024*1024,15)))
            info=archive.getinfo(f"VILD{version}.A.dbf")
            if info.file_size>8*1024*1024:return {}
            d=archive.read(info)
            CACHE.mkdir(parents=True,exist_ok=True)
            file.write_bytes(d)
            retry.unlink(missing_ok=True)
        else:
            if file.stat().st_size>8*1024*1024:return {}
            d=file.read_bytes()
        count=struct.unpack_from("<I",d,4)[0]
        h,rl=struct.unpack_from("<HH",d,8)
        if not (32<h<4096 and 2<rl<4096 and count<100000 and h+count*rl<=len(d)):return {}
        fields=[];off=1
        for p in range(32,h-1,32):
            f=d[p:p+32]; name=f[:11].split(b"\0")[0].decode("ascii"); length=f[16];fields.append((name,off,length));off+=length
        result={}
        for i in range(h,h+count*rl,rl):
            if d[i:i+1]==b"*":continue
            row={k:d[i+o:i+o+n].decode("latin1").strip() for k,o,n in fields if k in ("LOC_NR","ROADNUMBER","FIRST_NAME","ROADNAME")}
            if row.get("LOC_NR"):result[row["LOC_NR"]]=row
        return result
    except Exception:return {}
def traffic(query):
    if not safe_query(query):return failed("Gebruik alleen openbare wegnummers of plaatsnamen.")
    with gzip.GzipFile(fileobj=io.BytesIO(get(NDW+"actueel_beeld.xml.gz",1024*1024))) as stream:
        raw=stream.read(8*1024*1024+1)
    if len(raw)>8*1024*1024:return failed("Verkeersbron te groot.")
    root=ET.fromstring(raw); stamp=parse_date(first(root,"publicationTime"))
    if not stamp or not dt.timedelta(minutes=-2)<=now()-stamp<=dt.timedelta(minutes=5):return failed("De NDW-feed is niet aantoonbaar actueel.")
    rows=[]; tables={}; unmapped=0
    for rec in root.iter():
        if tag(rec)!="situationRecord" or not rec.attrib.get("{http://www.w3.org/2001/XMLSchema-instance}type","").endswith(":AbnormalTraffic"):continue
        if first(rec,"probabilityOfOccurrence")!="certain" or first(rec,"validityStatus")=="suspended":continue
        start,end=parse_date(first(rec,"overallStartTime")),parse_date(first(rec,"overallEndTime"))
        if start and start>now() or end and end<now():continue
        length=number(first(rec,"queueLength"));delay=number(first(rec,"delayTimeValue"))
        if (length or 0)<=0 and (delay or 0)<=0:continue
        version=first(rec,"alertCLocationTableNumber"); country=first(rec,"alertCLocationCountryCode")
        if country=="8" and version:
            if version not in tables:tables[version]=vild(version)
            ids=[e.text for e in rec.iter() if tag(e)=="specificLocation" and e.text]
            locations=[tables[version][i] for i in ids if i in tables[version]]
        else:locations=[]
        roads=list(dict.fromkeys([text(r.get("ROADNUMBER"),20) for r in locations if r.get("ROADNUMBER")]+[text(first(rec,"roadNumber"),20)]))
        roads=[r for r in roads if r]
        places=list(dict.fromkeys(text(r.get("FIRST_NAME"),80) for r in locations if r.get("FIRST_NAME")))
        if not roads:unmapped+=1
        rows.append({"kaart_id":rec.attrib.get("id","")[:160],"wegen":roads,"locaties":places[:3],"lengte_km":round(length/1000,1) if length is not None else None,"vertraging_min":round(delay/60) if delay is not None else None, "soort":first(rec,"abnormalTrafficType"),"bijgewerkt":first(rec,"situationRecordVersionTime"),"begon":start.isoformat() if start else None,"begon_epoch":int(start.timestamp()) if start else None})
    roads_requested=set(re.findall(r"\b[an]\s*\d{1,3}\b",query,re.I))
    wanted={x.replace(" ","").upper() for x in roads_requested}
    if wanted: selected=[r for r in rows if wanted.intersection(r["wegen"])]
    else:selected=rows
    selected.sort(key=lambda r:((r["vertraging_min"] or 0),(r["lengte_km"] or 0)),reverse=True)
    return {"beschikbaar":True,"bron":"NDW Actueel beeld (situatieberichten, ongevalideerd); met officiële VILD-locatietabel","url":NDW,"publicatie_lokaal":local(stamp),"meldingen_nederland":len(rows),"matchende_meldingen":len(selected),"wegfilter":sorted(wanted),"onbekende_weglocaties":unmapped, "items":selected[:8],"monitor_items":selected[:160],"monitor_volledig":len(selected)<=160,"opgehaald":now().isoformat(),"publicatie_utc":stamp.isoformat(),"publicatie_epoch":int(stamp.timestamp()),"opgehaald_epoch":int(now().timestamp()),"beperking":"Dit zijn gemelde files, niet gegarandeerd alle vertragingen; geen berekende reistijd of volledige route. Plaatsnamen zonder wegfilter zijn niet route-gefilterd."}

def main(d):
    mode=d.get("modus");q=d.get("zoekterm","")
    if mode=="verkeer":return traffic(q)
    if mode in ("nieuws","web"):return search(mode,q)
    return failed("Onbekende openbare bron.")
if __name__=="__main__":
    try: result=main(json.load(sys.stdin))
    except Exception: result=failed("De openbare bron is tijdelijk niet bereikbaar of niet leesbaar.")
    print(json.dumps(result,ensure_ascii=False,allow_nan=False))
