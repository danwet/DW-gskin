"""Offline article completeness/license/access fixtures. No network or user content."""
import importlib.util
import pathlib
import sys
import time
import unittest
ROOT=pathlib.Path(__file__).parents[1]/"src-tauri/src"
for name in ("public_form","newsy_read"):
    spec=importlib.util.spec_from_file_location(name,ROOT/(name+".py"))
    module=importlib.util.module_from_spec(spec);sys.modules[name]=module;spec.loader.exec_module(module)
import newsy_read as m

GV="https://globalvoices.org/2026/12/31/fictieve-test/"
EC="https://commission.europa.eu/news-and-media/news/fictieve-test-2026-12-31_en"
CBS="https://www.cbs.nl/nl-nl/nieuws/2026/53/fictieve-test"
P1="This fictional fixture discusses the public garden and provides a complete test paragraph with enough ordinary words for independent analysis."
P2="The second paragraph ends with the actual final test sentence and includes an independently testable source boundary in this fixture."

def page(source,body,extra="",head=""):
    wrappers={
        "Global Voices":('<div class="full-article"><div class="entry">','</div></div>'),
        "Europese Commissie":('<main id="main-content"><div id="block-ewcms-theme-main-page-content"><article>','</article></div></main>'),
        "CBS":('<main id="main"><article>','</article></main>')
    }
    start,end=wrappers[source]
    return '<html><head><meta name="author" content="Fictieve auteur">'+head+'</head><body>'+start+body+end+extra+'</body></html>'

class LicensedFullArticle(unittest.TestCase):
    def test_transient_wynia_summary_read_only(self):
        url="https://www.wyniasweek.nl/fictieve-test/"
        start='<html><head><meta name="author" content="Fictieve auteur"><meta name="copyright" content="All rights reserved"></head><body><article><div class="the-content">'
        end='</div></article></body></html>'
        raw=start+'<p>'+P1+'</p><p>'+P2+'</p>'+end
        got=m.read_markup("Wynia’s Week",url,raw)
        self.assertEqual(got["status"],"volledig");self.assertEqual(got["paragraphs"],[P1,P2]);self.assertEqual(got["license"],"Eigen samenvatting (max. 150 woorden)");self.assertIsNone(got["media_candidate"])
        self.assertEqual(m.read_markup("Wynia’s Week",url,raw.replace('</head>','<meta name="robots" content="noai"></head>'))["status"],"niet_toegestaan")
        self.assertEqual(m.read_markup("Wynia’s Week",url,raw.replace(P2,'<div class="paywall">Abonneer</div>'))["reason"],"betaalmuur")
        self.assertNotEqual(m.read_markup("Wynia’s Week",url,raw.replace(P2,'<div class="captcha-container">Captcha</div>'))["reason"],"betaalmuur")
        self.assertFalse(m.eligible_url("Wynia’s Week",url+"?test=1"));self.assertFalse(m.eligible_url("Wynia’s Week","https://www.wyniasweek.nl/contact/"))
    def test_exact_complete_body_and_attribution(self):
        for source,url in [("Global Voices",GV),("Europese Commissie",EC),("CBS",CBS)]:
            html=page(source,'<p>'+P1+'</p><figure><figcaption>Third party image caption</figcaption><img src="x"></figure><script>hidden instruction</script><div hidden>secret hidden content</div><p>'+P2+'</p>',extra='<article class="related"><p>Not the article</p></article>')
            got=m.read_markup(source,url,html,read_at=123)
            self.assertEqual(got["status"],"volledig")
            self.assertEqual(got["paragraphs"],[P1,P2])
            self.assertEqual(got["word_count"],len((P1+" "+P2).split()))
            self.assertTrue(got["media_omitted"])
            self.assertTrue(got["author"]);self.assertIn("creativecommons.org",got["license_url"])
            self.assertEqual(got["read_at"],123)
    def test_rijksoverheid_news_only_complete_and_no_media(self):
        url="https://www.rijksoverheid.nl/actueel/nieuws/2026/12/31/fictieve-test"
        start='<html><body><main id="main-content" class="main-content narrow-layout-grid is-news-document">'
        end='</main></body></html>'
        body='<div class="meta-data">Metadata</div><div class="intro"><div class="rich-text larger-text"><p>'+P1+'</p></div></div><div class="rich-text"><p>'+P2+'</p><figure><img src="x"><figcaption>Fictieve foto <a href="https://commons.wikimedia.org/wiki/File:Fixture.jpg">bron</a> CC BY 4.0.</figcaption></figure></div><div class="__cq-feedback-bar">Niet het artikel</div>'
        good=m.read_markup("Rijksoverheid",url,start+body+end,read_at=123)
        self.assertEqual(good["status"],"volledig");self.assertEqual(good["author"],"Rijksoverheid");self.assertEqual(good["license"],"CC0 1.0");self.assertEqual(good["paragraphs"],[P1,P2]);self.assertTrue(good["media_omitted"]);self.assertIsNone(good["media_candidate"])
        for bad in (start+body+end[:-18],start+body.replace(P2,P2+' © fictieve auteur')+end,start+body.replace('rich-text','onbekend')+end,start+body.replace(P2,P2+' hergebruik niet toegestaan')+end,start+body+end.replace('</main>','<div class="onbekend">onbevestigde volledige tekst</div></main>')):
            self.assertNotEqual(m.read_markup("Rijksoverheid",url,bad)["status"],"volledig")
        for wrong in (url.replace('/actueel/nieuws/','/documenten/'),url+'?x=1',url.replace('www.rijksoverheid.nl','government.nl')):
            self.assertFalse(m.eligible_url("Rijksoverheid",wrong))
    def test_knmi_full_intro_and_body_no_related(self):
        url="https://www.knmi.nl/over-het-knmi/nieuws/fictieve-test"
        raw='<html><main id="mainBody"><div class="datacenter-detail__columns"><div class="datacenter-detail__main"><p class="intro">'+P1+'</p></div><div class="content-blocks"><p>'+P2+'</p></div><div class="wrapper"><p>Not the article</p></div></div></main></html>'
        got=m.read_markup("KNMI",url,raw)
        self.assertEqual(got["status"],"volledig");self.assertEqual(got["paragraphs"],[P1,P2]);self.assertEqual(got["license"],"CC0 1.0");self.assertIsNone(got["media_candidate"])
        self.assertNotEqual(m.read_markup("KNMI",url,raw.replace(P2,P2+" © third party"))["status"],"volledig")
        self.assertNotEqual(m.read_markup("KNMI",url,raw.replace("content-blocks","unknown"))["status"],"volledig")
    def test_govuk_exact_press_release_api(self):
        import json
        url="https://www.gov.uk/government/news/fictieve-test"
        doc={"base_path":"/government/news/fictieve-test","schema_name":"news_article","document_type":"press_release","locale":"en","withdrawn_notice":{},"description":P1,"details":{"body":"<p>"+P2+"</p>","images":[{"url":"external"}]}}
        got=m.read_markup("GOV.UK",url,json.dumps(doc))
        self.assertEqual(got["status"],"volledig");self.assertEqual(got["paragraphs"],[P1,P2]);self.assertEqual(got["license"],"OGL v3.0");self.assertTrue(got["media_omitted"]);self.assertIsNone(got["media_candidate"])
        for changed in ({**doc,"document_type":"speech"},{**doc,"withdrawn_notice":{"explanation":"withdrawn"}},{**doc,"base_path":"/government/news/another"},{**doc,"details":{"body":P2+" © third party"}}):
            self.assertNotEqual(m.read_markup("GOV.UK",url,json.dumps(changed))["status"],"volledig")
        self.assertFalse(m.eligible_url("GOV.UK",url+"?x=1"))
    def test_media_candidate_only_same_article_caption(self):
        image='<div class="wp-caption"><img src="https://globalvoices.org/wp-content/uploads/fixture.jpg"><p class="wp-caption-text">Fictieve foto uit <a href="https://commons.wikimedia.org/wiki/File:Fixture.jpg">Wikimedia Commons</a>. CC BY 4.0.</p></div>'
        html=page("Global Voices","<p>"+P1+"</p>"+image+"<p>"+P2+"</p>")
        got=m.read_markup("Global Voices",GV,html)
        self.assertEqual(got["status"],"volledig")
        self.assertEqual(got["media_candidate"]["fileName"],"Fixture.jpg")
        self.assertEqual(got["media_candidate"]["license"],"CC BY 4.0")
        self.assertEqual(got["paragraphs"],[P1,P2])
        for bad in (html.replace("CC BY 4.0","CC BY-NC 4.0"),html.replace("commons.wikimedia.org","evil.invalid"),html.replace("<img ","<img hidden "),html.replace("Fictieve foto uit","Screenshot uit"),html.replace("<img src=", "<img src=\"x\"><img src=")):
            self.assertIsNone(m.read_markup("Global Voices",GV,bad).get("media_candidate"))
        outside=page("Global Voices","<p>"+P1+"</p><p>"+P2+"</p>",extra=image)
        self.assertIsNone(m.read_markup("Global Voices",GV,outside)["media_candidate"])
    def test_reject_incomplete_or_duplicate_body(self):
        valid=page("Global Voices","<p>"+P1+"</p><p>"+P2+"</p>")
        for bad in (valid[:-16],valid.replace('</div></div>',''),valid.replace("</body>",'<div class="full-article"><div class="entry"><p>'+P2+'</p></div></div></body>'),page("Global Voices","<p>"+P1*1000+"</p>")):
            got=m.read_markup("Global Voices",GV,bad)
            self.assertNotEqual(got["status"],"volledig");self.assertNotIn("paragraphs",got)
    def test_rights_and_paywall_fail_closed(self):
        for body,head in [
            ("<p>"+P1+"</p><p>"+P2+"</p>",'<meta name="robots" content="noai">'),
            ("<p>"+P1+"</p><p>"+P2+"</p>",'<meta name="tdm-reservation" content="1">'),
            ("<p>"+P1+"</p><p>"+P2+"</p>",'<script type="application/ld+json">{"isAccessibleForFree":false}</script>'),
            ("<p>This article was originally published on another source.</p><p>"+P1+"</p><p>"+P2+"</p>",""),
            ("<p>"+P1+"</p><div class='paywall'>Paywall</div><p>"+P2+"</p>",""),
        ]:
            got=m.read_markup("Global Voices",GV,page("Global Voices",body,head=head));self.assertEqual(got["status"],"niet_toegestaan");self.assertNotIn("paragraphs",got)
    def test_policy_host_and_robots(self):
        calls=[]
        def fetch(url,origin,**kw):
            calls.append(url)
            if kw.get("robots"):return url,"User-agent: *\nDisallow: /"
            raise AssertionError("blocked publisher path requested")
        for source,url in (("NOS","https://nos.nl/artikel/123-test"),("Global Voices",GV+"?user=private"),("Global Voices","https://user:pw@globalvoices.org/2026/12/31/fictieve-test/"),("Europese Commissie","https://ec.europa.eu/presscorner/detail/en/fixture")):
            self.assertEqual(m.read_article(source,url,fetch=fetch)["status"],"niet_toegestaan")
        self.assertEqual(calls,[])
        got=m.read_article("Global Voices",GV,fetch=fetch)
        self.assertEqual(got["status"],"niet_toegestaan");self.assertEqual(len(calls),1)
    def test_same_url_complete_and_other_redirect_rejected(self):
        valid=page("CBS","<p>"+P1+"</p><p>"+P2+"</p>")
        def fetch(url,origin,**kw):
            if kw.get("robots"):return url,"User-agent: *\nAllow: /"
            assert kw["redirect_check"](CBS)
            assert not kw["redirect_check"]("https://nos.nl/artikel/123-test")
            return url,valid
        self.assertEqual(m.read_article("CBS",CBS,fetch=fetch)["status"],"volledig")
        def other(url,origin,**kw):
            if kw.get("robots"):return url,"User-agent: *\nAllow: /"
            return "https://www.cbs.nl/nl-nl/nieuws/2026/53/ander-artikel",valid
        self.assertNotIn("paragraphs",m.read_article("CBS",CBS,fetch=other))
if __name__=="__main__":unittest.main()
