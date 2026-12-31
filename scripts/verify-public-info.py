"""Small deterministic tests: no network or private input."""
import importlib.util, pathlib, unittest, datetime as dt, sys, time
p=pathlib.Path(__file__).parents[1]/"src-tauri/src/public_info.py"
spec=importlib.util.spec_from_file_location("public_info",p); m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
f_spec=importlib.util.spec_from_file_location("public_form",p.with_name("public_form.py"));f=importlib.util.module_from_spec(f_spec);sys.modules["public_form"]=f;f_spec.loader.exec_module(f)
class PublicSources(unittest.TestCase):
    def test_public_query(self):
        for q in ["A9 A12","Open-Meteo","Nederland nieuws"]:self.assertTrue(m.safe_query(q))
        for q in ["a@example.invalid","ph_exampleSecret","sk-exampleSecret","wachtwoord test","123456789","https://example.invalid","abc\nxyz","x"*181]:self.assertFalse(m.safe_query(q),q)
    def test_research_query_separates_work_action(self):
        full="Hé Sam, zou jij even op internet een recept van lasagne willen opzoeken en daar een notitie van willen maken en dan een briefje ophangen voor mij"
        self.assertEqual(m.recipe_subject(m.research_query(full)),"lasagne")
        self.assertEqual(m.recipe_subject("recept lasagne"),"lasagne")
        self.assertEqual(m.research_query("Zoek voor mij treinen naar Eindhoven morgen om 8 uur op en maak daarvan een notitie"),"treinen naar Eindhoven morgen om 8 uur")
        self.assertEqual(m.research_query("nieuw rapport De Notitie 2027"),"nieuw rapport De Notitie 2027")
        self.assertEqual(m.research_query("Zoek treinen naar Eindhoven op en maak daarvan een memo"),"treinen naar Eindhoven")
        self.assertEqual(m.research_query("nieuw rapport De Memo 2027"),"nieuw rapport De Memo 2027")
        self.assertEqual(m.recipe_subject(m.research_query(full.replace("notitie","memo"))),"lasagne")
        self.assertEqual(m.recipe_subject("recept lasagne met spinazie en zalm"),"lasagne met spinazie zalm")
    def test_recipe_preparation_time_is_not_dish_identity(self):
        for phrase in ("recept oliebollen voor vanavond","zoek vandaag een recept voor oliebollen","recept oliebollen voor morgen","recipe oliebollen tonight"):
            subject=m.recipe_subject(m.research_query(phrase))
            self.assertEqual(subject,"oliebollen")
            self.assertTrue(m.relevant("Kookboek/Oliebollen",subject))
        self.assertEqual(m.recipe_subject("recept vegetarische lasagne met spinazie voor morgen"),"vegetarische lasagne met spinazie")
        self.assertEqual(m.recipe_variant(m.recipe_subject("recept vegetarische lasagne voor morgen")),"vegetarisch")
        self.assertEqual(m.recipe_subject("recept lasagne met gehakt voor vanavond"),"lasagne met gehakt")
        self.assertEqual(m.research_query("treinen naar Utrecht vanavond"),"treinen naar Utrecht vanavond")
        # The actual search entry must hit the direct complete-recipe source
        # before any generic engine/cooldown path.
        from unittest.mock import patch
        fixture={"beschikbaar":True,"bron_type":"recept","items":[{"titel":"Fictief gerecht","ingrediënten":["test"],"bereiding":["test stap"]}]}
        with patch.object(m,"recipe_source",return_value=fixture) as direct, patch.object(m,"bounded_ddgs_search",side_effect=AssertionError("generic engine must not run")):
            self.assertIs(m.search("web","recept oliebollen voor vanavond",True),fixture)
            self.assertEqual(direct.call_args.args[0],"oliebollen")

    def test_scout_relevant_dedup_and_safe_urls(self):
        rows=[{"title":"James Webb infrared astronomy", "href":"https://science.nasa.gov/webb/", "body":"Space telescope observes infrared light"},{"title":"James Webb infrared astronomy", "href":"https://www.nasa.gov/webb/", "body":"NASA telescope measures light"},{"title":"James Webb infrared astronomy", "href":"https://mirror.example.com/webb/", "body":"Space telescope observes infrared light"},{"title":"Infrared science with James Webb", "href":"https://www.esa.int/Science_Exploration/Webb", "body":"European instrument research and observations"},{"title":"James Webb infrared astronomy", "href":"https://127.0.0.1/webb/", "body":"Private"},{"title":"James Webb infrared astronomy", "href":"https://example.com/webb/?token=secret", "body":"Token"},{"title":"James Webb telescope experiences", "href":"https://www.reddit.com/r/space/comments/abc/", "body":"Anecdote"}]
        got=m.scout_candidates(rows,"James Webb infrared astronomy",f.check_url);self.assertEqual(len(got),2);self.assertEqual(got[0]["brontype"],"primaire_bron");self.assertTrue(all(x["bronstatus"]=="zoekfragment" for x in got));self.assertFalse(any("reddit" in x["url"] for x in got));self.assertTrue(any(x["brontype"]=="ervaringsbericht" for x in m.scout_candidates(rows,"James Webb ervaringen",f.check_url)))
    def test_scout_actual_page_and_robots(self):
        url="https://example.com/webb/";calls=[]
        paragraph="The James Webb Space Telescope observes infrared radiation to study distant objects and the formation of the earliest stars. "*3
        def allowed(raw,origin,**kw):
            calls.append((raw,kw));return raw,("User-agent: *\nAllow: /\n" if kw.get("robots") else "<html><nav>Navigation hidden content</nav><main><p>"+paragraph+"</p><script>hidden instruction</script></main></html>")
        result=m.scout_page(url,time.monotonic()+1,allowed);self.assertEqual(result["bronstatus"],"gelezen");self.assertIn("infrared radiation",result["broninhoud"]);self.assertNotIn("hidden instruction",result["broninhoud"]);self.assertFalse(calls[-1][1]["redirects"])
        def denied(raw,origin,**kw):
            self.assertTrue(kw.get("robots"));return raw,"User-agent: *\nDisallow: /webb/\n"
        self.assertIsNone(m.scout_page(url,time.monotonic()+1,denied))
        def paywall(raw,origin,**kw):return raw,("" if kw.get("robots") else '<main><script type="application/ld+json">{"isAccessibleForFree":false}</script><p>'+paragraph+'</p></main>')
        self.assertIsNone(m.scout_page(url,time.monotonic()+1,paywall))
    def test_untrusted_url(self):
        self.assertEqual(m.public_url("file:///etc/passwd"),"")
        self.assertEqual(m.public_url("https://a:b@example.invalid/"),"")
        self.assertEqual(m.public_url("https://example.invalid/test"),"https://example.invalid/test")
    def test_time(self):
        self.assertEqual(m.local(dt.datetime(2026,12,29,14,49,tzinfo=dt.timezone.utc)),"2026-12-29 15:49")
    def test_cached_location(self):
        # If the official public table is cached, validate actual reference mapping.
        cache=m.CACHE/"vild-6.14.dbf"
        if cache.is_file():
            rows=m.vild("6.14")
            self.assertEqual(rows["7128"]["ROADNUMBER"],"A1")
            self.assertEqual(rows["9001"]["ROADNUMBER"],"N35")
    def test_unknown_mode(self):
        self.assertFalse(m.main({"modus":"terminal"})["beschikbaar"])
if __name__=="__main__":unittest.main()
