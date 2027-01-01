# Synthetic publisher RSS metadata and conditional cache; no network.
import datetime as dt, email.utils, importlib.util, io, pathlib, tempfile, urllib.error, unittest.mock as mock
p=pathlib.Path(__file__).resolve().parents[1]/"src-tauri/src/public_info.py"
spec=importlib.util.spec_from_file_location("fixture_public",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
assert len(m.NEWS_SOURCES)==18 and len({s[0] for s in m.NEWS_SOURCES})==16
source=next(s for s in m.NEWS_SOURCES if s[0]=="NU.nl")
date=email.utils.format_datetime(dt.datetime.now(dt.timezone.utc))
xml=(f"<rss><channel><item><title>Fictief bericht</title><link>https://www.nu.nl/fixture/123?utm_source=x</link><description>Fictieve beschrijving</description><pubDate>{date}</pubDate><category>Opinie</category><enclosure type=\"image/jpeg\" url=\"https://images.nu.nl/fixture.jpg\"/></item><item><title>Onveilige URL</title><link>https://not-a-source.invalid/a</link><pubDate>{date}</pubDate></item></channel></rss>").encode()
class Response(io.BytesIO):
    headers={"Last-Modified":"Wed, 30 Dec 2026 10:00:00 GMT","ETag":"fixture"}
class Fetch:
    def __init__(self):self.calls=[]
    def open(self,req,timeout):
        self.calls.append(req)
        if len(self.calls)==2:raise urllib.error.HTTPError(req.full_url,304,"Not modified",{},None)
        return Response(xml)
with tempfile.TemporaryDirectory() as d:
    m.CACHE=pathlib.Path(d);fake=Fetch()
    with mock.patch.object(m.urllib.request,"build_opener",return_value=fake):
        rows,receipt=m.news_feed(source);assert len(rows)==1 and rows[0]["soort"]=="opinie" and rows[0]["foto"]=="https://images.nu.nl/fixture.jpg" and "?" not in rows[0]["url"] and receipt["status"]=="opgehaald"
        cached,receipt=m.news_feed(source);assert cached==rows and receipt["status"]=="ongewijzigd" and fake.calls[1].get_header("If-none-match")=="fixture"
assert m.news_url("https://images.nu.nl/a.jpg?secret=foo",("images.nu.nl",),True) is None
rijk=next(s for s in m.NEWS_SOURCES if s[0]=="Rijksoverheid")
assert rijk[3]==() and "pro%3AnewsDocument" in rijk[1]
for path,ok in (("/actueel/nieuws/2026/12/31/fictieve-test",True),("/documenten/2026/12/31/fictieve-test",False)):
    item=m.ET.fromstring(f"<item><title>Fictief bericht</title><link>https://www.rijksoverheid.nl{path}</link><pubDate>{date}</pubDate><enclosure type='image/jpeg' url='https://www.rijksoverheid.nl/photo.jpg'/></item>")
    row=m.news_row(item,rijk)
    assert bool(row)==ok and (not row or row["foto"] is None)
print("Newsy publisher registry, source host, explicit category, photo and bounded conditional cache: GREEN (no network)")

gov=next(s for s in m.NEWS_SOURCES if s[0]=="GOV.UK")
knmi=next(s for s in m.NEWS_SOURCES if s[0]=="KNMI")
stamp=dt.datetime.now(dt.timezone.utc).isoformat()
for path,ok in (("/government/news/fixture-test",True),("/government/publications/fixture-test",False)):
    entry=m.ET.fromstring(f'<entry xmlns="http://www.w3.org/2005/Atom"><title>Fictief bericht</title><link rel="alternate" type="text/html" href="https://www.gov.uk{path}"/><updated>{stamp}</updated><summary>Test</summary></entry>')
    row=m.news_row(entry,gov);assert bool(row)==ok and (not row or row["foto"] is None)
for path,ok in (("/over-het-knmi/nieuws/fixture-test",True),("/nederland-nu/weer/fixture-test",False)):
    entry=m.ET.fromstring(f'<item><title>Fictief bericht</title><link>https://www.knmi.nl{path}</link><pubDate>{date}</pubDate></item>')
    row=m.news_row(entry,knmi);assert bool(row)==ok

# Burst: consume the complete bounded RSS, not its first seven headlines.
burst=("<rss><channel>"+"".join(f"<item><title>Fictief bericht {i}</title><link>https://www.nu.nl/fixture/{i}</link><pubDate>{date}</pubDate></item>" for i in range(20))+"</channel></rss>").encode()
class BurstFetch:
    def __init__(self):self.calls=[]
    def open(self,req,timeout):
        self.calls.append(req)
        return Response(burst)
with tempfile.TemporaryDirectory() as d:
    m.CACHE=pathlib.Path(d);fake=BurstFetch()
    with mock.patch.object(m.urllib.request,"build_opener",return_value=fake):
        rows,receipt=m.news_feed(source);assert len(rows)==20 and receipt["status"]=="opgehaald"
with tempfile.TemporaryDirectory() as d:
    m.CACHE=pathlib.Path(d);fake=BurstFetch()
    with mock.patch.object(m.urllib.request,"build_opener",return_value=fake),mock.patch.object(m,"NEWS_ROW_LIMIT",10):
        rows,receipt=m.news_feed(source);assert len(rows)==10 and receipt["status"]=="gedeeltelijk" and receipt["reden"]=="feed_itemlimiet"
        rows,receipt=m.news_feed(source);assert fake.calls[1].get_header("If-none-match") is None
print("Full bounded RSS burst and incomplete feed has no conditional validator: GREEN (no network)")

# Aggregate archive cap is explicit and fair across publisher feeds.
other=next(s for s in m.NEWS_SOURCES if s[0]=="TPO")
def fake_feed(src):
    host=src[2][0];return ([{"url":f"https://{host}/fixture/{i}","gepubliceerd_epoch":i,"bron":src[0]} for i in range(9)],{"bron":src[0],"status":"opgehaald","aantal":9,"tijd":1})
with mock.patch.object(m,"NEWS_SOURCES",(source,other)),mock.patch.object(m,"news_feed",side_effect=fake_feed),mock.patch.object(m,"NEWS_ARCHIVE_CAP",12):
    full=m.headlines();assert len(full["monitor_items"])==12 and len(full["items"])==7
    assert {r["afgeleverd"] for r in full["bronrondes"]}=={6} and all(r["status"]=="gedeeltelijk" and r["reden"]=="archief_invoerlimiet" for r in full["bronrondes"])
print("Aggregate archive cap remains fair and reports omissions: GREEN (no network)")
