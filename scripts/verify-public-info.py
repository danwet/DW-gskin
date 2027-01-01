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

    def test_compound_recipe_uses_complete_source(self):
        from unittest.mock import patch
        fixture={"beschikbaar":True,"bron_type":"recept","items":[{"titel":"Oliebollen","ingrediënten":["test"],"bereiding":["test stap"]}]}
        for query in ("oliebollenrecept", "oliebollenrecepten", "oliebollenreceptje voor vanavond"):
            self.assertTrue(m.recipe_query(query));self.assertEqual(m.recipe_subject(query),"oliebollen")
            with patch.object(m,"recipe_source",return_value=fixture) as direct, patch.object(m,"bounded_ddgs_search",side_effect=AssertionError("generic engine must not run")):
                self.assertIs(m.search("web",query,False),fixture);self.assertEqual(direct.call_args.args[0],"oliebollen")
        self.assertEqual(m.recipe_subject("vegetarisch lasagnerecept voor morgen"),"vegetarisch lasagne")

    def test_recipe_source_rejects_smoking_fat_direction(self):
        self.assertTrue(m.recipe_unsafe_heated_fat(["Verhit de olie totdat blauwe rook ontstaat."]))
        self.assertFalse(m.recipe_unsafe_heated_fat(["Laat de olie niet roken.","Rook de vis volgens de bereidingswijze."]))
    def test_recipe_image_exact_subject_fallback(self):
        from unittest.mock import patch
        calls=[]
        def wiki(host,params,deadline):
            calls.append((host,params["titles"]))
            return {"query":{"pages":{"8":{"title":params["titles"],**({"pageimage":"Exact.jpg"} if host=="nl.wikipedia.org" else {})}}}}
        with patch.object(m,"wiki",side_effect=wiki),patch.object(m,"verified_commons_photo",return_value={"alt":"Exact"}) as verify,patch.object(m,"exact_commons_alternative",return_value=None):
            self.assertEqual(m.public_memo_photo("Fictief gerecht","https://nl.wikibooks.org/wiki/Kookboek/Fictief_gerecht","",time.monotonic()+5),{"alt":"Exact"})
            self.assertEqual(calls,[("nl.wikibooks.org","Kookboek/Fictief gerecht"),("nl.wikipedia.org","Fictief gerecht")]);self.assertEqual(verify.call_args.args[1:3],("Fictief gerecht",""))

    def test_commons_exact_filename_fallback_and_tracking(self):
        from unittest.mock import patch
        import json
        meta={"Artist":{"value":"Fixture creator"},"LicenseShortName":{"value":"CC BY-SA 3.0"},"LicenseUrl":{"value":"http://creativecommons.org/licenses/by-sa/3.0/"},"ImageDescription":{"value":"Fictief gerecht"}}
        name="Fictief_gerecht.JPG"
        info={"size":95000,"width":820,"height":615,"mime":"image/jpeg","url":"https://upload.wikimedia.org/wikipedia/commons/d/d4/"+name+"?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original","descriptionurl":"https://commons.wikimedia.org/wiki/File:"+name,"extmetadata":meta}
        page={"title":"File:Fictief gerecht.JPG","imageinfo":[info]}
        unrelated={"title":"File:Persoon met Fictief gerecht.JPG","imageinfo":[info]}
        packet={"query":{"pages":{"1":unrelated,"2":page}}}
        with patch.object(m,"get",return_value=json.dumps(packet).encode()):
            media=m.exact_commons_alternative("Fictief gerecht","",time.monotonic()+3)
            self.assertEqual(media["creator"],"Fixture creator")
            self.assertEqual(media["fileUrl"],"https://upload.wikimedia.org/wikipedia/commons/d/d4/"+name)
            self.assertEqual(media["license"],"CC BY-SA 3.0")
        info["url"]+="&other=secret"
        with patch.object(m,"get",return_value=json.dumps(packet).encode()):self.assertIsNone(m.exact_commons_alternative("Fictief gerecht","",time.monotonic()+3))
        info["url"]=info["url"].split("?")[0];meta.pop("Artist")
        with patch.object(m,"get",return_value=json.dumps(packet).encode()):self.assertIsNone(m.exact_commons_alternative("Fictief gerecht","",time.monotonic()+3))

    def test_structured_recipe_graph_steps_and_access(self):
        import json
        page={"@context":"https://schema.org","@graph":[{"@type":"Recipe","name":"Oliebollen","recipeIngredient":["500 g bloem","300 ml melk"],"recipeInstructions":[{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Meng de 500 g bloem met 300 ml melk."},{"@type":"HowToStep","text":"Laat het mengsel 45 minuten rijzen."}]}]}]}
        def markup(value):return '<main><p>Een openbaar kookrecept met alle ingrediënten en bereidingsstappen.</p></main><script type="application/ld+json">'+json.dumps(value)+'</script>'
        url="https://example.com/oliebollen"
        packet=m.structured_recipe(markup(page),"oliebollen",url);self.assertEqual(packet["ingrediënten"],["500 g bloem","300 ml melk"]);self.assertEqual(len(packet["bronstappen"]),2)
        self.assertIsNone(m.structured_recipe(markup(page),"appelbeignets",url));self.assertIsNone(m.structured_recipe(markup(page),"vegan oliebollen",url))
        ambiguous={"@graph":page["@graph"]+[{**page["@graph"][0],"recipeIngredient":["600 g bloem","300 ml melk"]}]};self.assertIsNone(m.structured_recipe(markup(ambiguous),"oliebollen",url))
        incomplete={"@graph":[{**page["@graph"][0],"recipeInstructions":[]}]};self.assertIsNone(m.structured_recipe(markup(incomplete),"oliebollen",url))
        def fetch(raw,origin,**kw):return raw,("User-agent: *\nAllow: /" if kw.get("robots") else markup(page))
        result=m.scout_page(url,time.monotonic()+3,fetch=fetch,recipe_subject="oliebollen");self.assertEqual(result["recipe_evidence"],packet)
        def blocked(raw,origin,**kw):return raw,("User-agent: *\nAllow: /" if kw.get("robots") else markup(page)+'<div class="paywall">Abonneer</div>')
        self.assertIsNone(m.scout_page(url,time.monotonic()+3,fetch=blocked,recipe_subject="oliebollen"))

    def test_scout_relevant_dedup_and_safe_urls(self):
        rows=[{"title":"James Webb infrared astronomy", "href":"https://science.nasa.gov/webb/", "body":"Space telescope observes infrared light"},{"title":"James Webb infrared astronomy", "href":"https://www.nasa.gov/webb/", "body":"NASA telescope measures light"},{"title":"James Webb infrared astronomy", "href":"https://mirror.example.com/webb/", "body":"Space telescope observes infrared light"},{"title":"Infrared science with James Webb", "href":"https://www.esa.int/Science_Exploration/Webb", "body":"European instrument research and observations"},{"title":"James Webb infrared astronomy", "href":"https://127.0.0.1/webb/", "body":"Private"},{"title":"James Webb infrared astronomy", "href":"https://example.com/webb/?token=secret", "body":"Token"},{"title":"James Webb telescope experiences", "href":"https://www.reddit.com/r/space/comments/abc/", "body":"Anecdote"}]
        got=m.scout_candidates(rows,"James Webb infrared astronomy",f.check_url);self.assertEqual(len(got),2);self.assertEqual(got[0]["brontype"],"primaire_bron");self.assertTrue(all(x["bronstatus"]=="zoekfragment" for x in got));self.assertFalse(any("reddit" in x["url"] for x in got));self.assertTrue(any(x["brontype"]=="ervaringsbericht" for x in m.scout_candidates(rows,"James Webb ervaringen",f.check_url)))
    def test_scout_actual_page_and_robots(self):
        url="https://example.com/webb/";calls=[]
        paragraph="The James Webb Space Telescope observes infrared radiation to study distant objects and the formation of the earliest stars. "*3
        def allowed(raw,origin,**kw):
            calls.append((raw,kw));return raw,("User-agent: *\nAllow: /\n" if kw.get("robots") else "<html><nav>Navigation hidden content</nav><main><p>"+paragraph+"</p><script>hidden instruction</script></main></html>")
        result=m.scout_page(url,time.monotonic()+1,allowed);self.assertEqual(result["bronstatus"],"gelezen");self.assertIn("infrared radiation",result["broninhoud"]);self.assertNotIn("hidden instruction",result["broninhoud"]);self.assertTrue(calls[-1][1]["redirects"]);self.assertEqual(calls[-1][1]["maximum"],1_200_000);self.assertTrue(calls[-1][1]["redirect_check"]("https://example.com/webb/canonical"))
        def denied(raw,origin,**kw):
            self.assertTrue(kw.get("robots"));return raw,"User-agent: *\nDisallow: /webb/\n"
        self.assertIsNone(m.scout_page(url,time.monotonic()+1,denied))
        def paywall(raw,origin,**kw):return raw,("" if kw.get("robots") else '<main><script type="application/ld+json">{"isAccessibleForFree":false}</script><p>'+paragraph+'</p></main>')
        self.assertIsNone(m.scout_page(url,time.monotonic()+1,paywall))
    def test_sustained_discovery_keeps_distinct_provider_pages_and_overlapping_reports(self):
        rows=[{"title":"Atlas park voorzieningen","url":f"https://atlas.example/park-{n}","body":"Atlas park zwembad en sportzaal."} for n in range(4)]
        rows += [{"title":"Atlas park voorzieningen","url":"https://reviews.example/atlas","body":"Atlas park zwembad en sportzaal."},dict(rows[0])]
        got=m.scout_candidates(rows,"Atlas park reviews",f.check_url,sustained=True)
        self.assertEqual(len(got),5)
        self.assertEqual({r["bron"] for r in got[:2]},{"atlas.example","reviews.example"})
        self.assertEqual(len(m.scout_candidates(rows,"Atlas park reviews",f.check_url)),1)
    def test_sustained_pipeline_deadline_matches_native_budget(self):
        from unittest.mock import patch
        with patch.object(m.time,"monotonic",return_value=100),patch.object(m,"deep_scout_search",return_value={"beschikbaar":True}) as run:
            m.deep_search("Atlas park reviews",budget=660,sustained=True,pipeline=True)
            self.assertEqual(run.call_args.args[1],756)
            m.deep_search("Atlas park reviews",budget=900,sustained=True,pipeline=False)
            self.assertEqual(run.call_args.args[1],636)
    def test_deep_scout_drains_unread_candidates_without_new_search(self):
        calls=[];reads=[];words=["amber","blue","cerulean","denim","emerald","forest","gold","hazel","indigo","jade"]
        # Distinct registrable domains, not ten disguised subdomains.
        def tavily(index):
            calls.append(index);return {"ok":True,"results":[{"title":"Atlas "+word+" independent","url":f"https://{word}-fixture.com/article","content":f"Atlas {word} "+word*4} for word in words]}
        def read(url,deadline,local_review=None):
            reads.append(url);word=url.split("//",1)[1].split("-",1)[0];return None if word in words[:6] else {"bronstatus":"gelezen","broninhoud":"Fictieve bevestigde Atlas-bron met voldoende onafhankelijke openbare tekst."*4}
        result=m.deep_scout_search("Atlas",time.monotonic()+15,desired=5,client_class=object,registry={},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,tavily_count=1,ask_tavily=tavily)
        self.assertEqual(calls,[0]);self.assertEqual(len(set(reads)),10);self.assertEqual(result["research_metrics"]["read_attempts"],10);self.assertEqual(result["research_metrics"]["read_pages"],4);self.assertEqual(result["items"][0]["bronstatus"],"gelezen")
    def test_one_read_source_is_eligible_not_a_count_quorum(self):
        rows=[{"bronstatus":"gelezen","brontype":"publicatie","url":"https://fixture.com/article","broninhoud":"Een daadwerkelijk gelezen inhoudelijk relevante passage."}]
        self.assertTrue(m.deep_sufficient(rows,None,5,False));self.assertFalse(m.deep_sufficient(rows,None,5,True))
        self.assertFalse(m.deep_sufficient([dict(rows[0],bronstatus="zoekfragment")],None,5,False))
        self.assertFalse(m.deep_sufficient([dict(rows[0],broninhoud=" ")],None,5,False))
    def test_generic_review_comparison_never_stops_on_page_count(self):
        calls=[];reads=[]
        names=["amber","blue","cerulean","denim","emerald","forest"]
        # Registrable domains differ, rather than disguised subdomains.
        def tavily(index):
            calls.append(index);return {"ok":True,"results":[{"title":f"Atlas verblijf {word} review {index}","url":f"https://{word}-{index}-fixture.com/article", "content":f"Atlas verblijf {word} bron {index} {word*4}"} for word in names]}
        def read(url,deadline,local_review=None):
            reads.append(url);return {"bronstatus":"gelezen","broninhoud":"Fictieve openbare bron met meerdere onafhankelijke ervaringen; niet automatisch een vergelijking."*3}
        result=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+15,desired=5,client_class=object,registry={},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,tavily_count=3,ask_tavily=tavily,comparison=True)
        self.assertEqual(calls,[0,1,2]);self.assertEqual(len(set(reads)),len(reads));self.assertTrue(result["review_comparison"]);self.assertNotEqual(result["research_metrics"]["stop_reason"],"bevestigde_selectie");self.assertEqual(result["research_metrics"]["read_pages"],18)
        self.assertFalse(m.deep_sufficient(result["items"],None,5,True));self.assertTrue(m.deep_sufficient(result["items"],None,5,False))
    def test_broad_comparison_sustains_discovery_and_receipts(self):
        calls=[];reads=[];receipts=[];attempts=[]
        backend=next(iter(m.SEARCH_ENGINES["text"]));provider=next(iter(m.SEARCH_PROVIDER_KEYS))
        class Engine:disabled=False
        Engine.provider=provider
        class Client:
            def __init__(self,**kw):pass
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def text(self,q,**kw):
                n=len(calls);calls.append((q,kw["page"]))
                return [{"title":f"Atlas verblijf bron {n} variant {i}","href":f"https://atlas-{n}-{i}.example.com/article","body":f"Atlas verblijf bron {n} specifiek onderwerp variant {i}"} for i in range(10)]
        # Separate registrable domains, not aliases of one publisher.
        def result_rows(self,q,**kw):
            n=len(calls);calls.append((q,kw["page"]))
            return [{"title":f"Atlas verblijf {word} {word}plaats","href":f"https://atlas-{n}-{i}-fixture.com/article","body":f"Atlas {word}gebouw {word}ervaring {word}route {word}voorziening"} for i,word in enumerate(["amber","blue","cerulean","denim","emerald","forest","gold","hazel","indigo","jade"])]
        Client.text=result_rows
        def read(url,deadline,local_review=None):
            reads.append(url);return {"bronstatus":"gelezen","broninhoud":"Fictieve Atlas bron bevestigt werkelijk gelezen openbare relevantie."*4}
        def persist(rows):receipts.extend(rows);return True
        result=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+15,client_class=Client,registry={"text":{backend:Engine}},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,comparison=True,discovery_hook=persist,attempt_hook=lambda fingerprint:attempts.append(fingerprint) or True)
        self.assertGreater(len(calls),7);self.assertLessEqual(len(calls),24);self.assertEqual(len(attempts),len(set(attempts)))
        self.assertGreaterEqual(len({r["url"] for r in receipts}),150)
        self.assertEqual(len(reads),len({r["url"] for r in receipts}));self.assertTrue(all("broninhoud" not in r and "samenvatting_zoekresultaat" not in r for r in receipts))
        self.assertEqual(result["research_metrics"]["candidates"],len({r["url"] for r in receipts}))
        self.assertEqual(result["discovery_receipts"],[])
    def test_all_prior_candidates_read_once_and_blocked_distinguished(self):
        prior=[{"url":f"https://atlas-{i}-fixture.com/park","titel":"Atlas verblijf","bron":f"atlas-{i}-fixture.com","brontype":"publicatie","research_lens":"official","datum":None,"bronstatus":"zoekfragment"} for i in range(150)]
        reads=[];receipts=[];packets=[]
        def read(url,deadline,local_review=None):
            reads.append(url);i=int(url.split("atlas-")[1].split("-")[0]);return None if i<20 else {"bronstatus":"gelezen","broninhoud":"Fictieve Atlas bron bevestigt werkelijk gelezen openbare relevantie."*3}
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+15,client_class=object,registry={},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,comparison=True,known_discovered=[x["url"] for x in prior],prior_candidates=prior,discovery_hook=lambda rows:receipts.extend(rows) or True,read_hook=lambda rows:packets.append(rows) or True)
        self.assertEqual(len(reads),150);self.assertEqual(len(set(reads)),150);self.assertEqual(r["research_metrics"]["read_attempts"],150);self.assertEqual(r["research_metrics"]["read_pages"],130);self.assertEqual(r["research_metrics"]["attempted_batches"],0)
        self.assertEqual(sum(x["read_outcome"]=="attempted" for x in receipts),150);self.assertEqual(sum(x["read_outcome"]=="unavailable" for x in receipts),20);self.assertEqual(sum(x["read_outcome"]=="read" for x in receipts),130);self.assertEqual(sum(len(x) for x in packets),130);self.assertTrue(all(len(x)<=2 for x in packets));self.assertTrue(all("broninhoud" not in x for x in receipts))
    def test_pipeline_resume_excludes_completed_and_analyzes_each_small_read_before_next(self):
        prior=[{"url":f"https://atlas-{i}-fixture.com/park","titel":"Atlas verblijf","bron":f"atlas-{i}-fixture.com","brontype":"publicatie","research_lens":"official","datum":None,"bronstatus":"zoekfragment"} for i in range(150)]
        complete={r["url"] for r in prior[:-6]};events=[];pending=set()
        def read(url,deadline,local_review=None):
            self.assertLess(len(pending),2);self.assertNotIn(url,complete);pending.add(url);events.append(("read",url));return {"bronstatus":"gelezen","broninhoud":"Werkelijk gelezen fictieve openbare artikelinformatie."*4}
        def analyze(rows):
            self.assertLessEqual(len(rows),2)
            for row in rows:
                url=row["url"];self.assertIn(url,pending);pending.remove(url);complete.add(url);events.append(("analyse",url))
            return True
        args=dict(client_class=object,registry={},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,comparison=True,known_discovered=[x["url"] for x in prior],prior_candidates=prior,discovery_hook=lambda _:True,read_hook=analyze,pipeline=True)
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+300,verified_urls=list(complete),**args)
        self.assertEqual(len(complete),150);self.assertFalse(pending);self.assertEqual(r["research_metrics"]["read_pages"],6)
        self.assertEqual(sum(event[0]=="analyse" for event in events),6)
        again=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+300,verified_urls=list(complete),**args)
        self.assertEqual(len(events),12);self.assertEqual(again["research_metrics"]["read_pages"],0)

    def test_pipeline_reads_retained_focused_gap_before_new_search(self):
        target="https://atlas.example/de-fjord";events=[]
        backend=next(iter(m.SEARCH_ENGINES["text"]));provider=next(iter(m.SEARCH_PROVIDER_KEYS))
        class Engine:disabled=False
        Engine.provider=provider
        class Client:
            def __init__(self,**kw):pass
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def text(self,q,**kw):events.append(("query",q));return []
        prior=[{"url":target,"titel":"Atlas De Fjord","bron":"atlas.example","brontype":"publicatie","research_lens":"official","datum":None,"bronstatus":"zoekfragment","focused_entity_gap":True}]
        known=[target]+[f"https://atlas-{i}-fixture.com/park" for i in range(149)]
        def read(url,deadline,local_review=None):events.append(("read",url));return {"bronstatus":"gelezen","broninhoud":"Fictieve werkelijk gelezen vergelijking."*4}
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+300,client_class=Client,registry={"text":{backend:Engine}},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,comparison=True,known_discovered=known,prior_candidates=prior,refinements=["Atlas De Fjord officiële voorzieningen kenmerken"],discovery_hook=lambda _:True,read_hook=lambda rows: events.append(("analyze",rows[0]["url"])) or True,pipeline=True)
        self.assertEqual(events[:2],[("read",target),("analyze",target)])
        self.assertEqual(events[2][0],"query")
        self.assertEqual(r["research_metrics"]["read_pages"],1)

    def test_generic_sustained_article_reads_compact_batch_for_content_review(self):
        prior=[{"url":f"https://atlas-{i}-fixture.com/article","titel":"Atlas artikel","bron":f"atlas-{i}-fixture.com","brontype":"publicatie","research_lens":"general","datum":None,"bronstatus":"zoekfragment"} for i in range(80)]
        reads=[];packets=[]
        def read(url,deadline,local_review=None):reads.append(url);return {"bronstatus":"gelezen","broninhoud":"Werkelijk gelezen fictieve openbare artikelinformatie."*4}
        r=m.deep_scout_search("Atlas artikel oud en nieuw",time.monotonic()+15,client_class=object,registry={},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,sustained=True,known_discovered=[x["url"] for x in prior],prior_candidates=prior,discovery_hook=lambda _:True,read_hook=lambda rows:packets.extend(rows) or True)
        self.assertFalse(r["review_comparison"]);self.assertTrue(r["sustained_search"]);self.assertEqual(len(set(reads)),3);self.assertEqual(len(packets),3);self.assertEqual(r["research_metrics"]["read_pages"],3);self.assertEqual(r["research_metrics"]["attempted_batches"],0)
    def test_new_gap_after_older_fingerprints_and_round_20(self):
        import hashlib
        backend=next(iter(m.SEARCH_ENGINES["text"]));provider=next(iter(m.SEARCH_PROVIDER_KEYS));calls=[]
        class Engine:disabled=False
        Engine.provider=provider
        class Client:
            def __init__(self,**kw):pass
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def text(self,q,**kw):calls.append((q,kw["page"]));return []
        gaps=[f"Atlas verblijf {n} officiële voorzieningen kenmerken" for n in range(6)]
        known=[hashlib.sha256((provider+"\x1f1\x1f"+g.lower()).encode()).hexdigest() for g in gaps[:3]]
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+3,client_class=Client,registry={"text":{backend:Engine}},checker=f.check_url,cooldown=lambda *_:False,pause=lambda *_:None,comparison=True,comparison_attempt=27,refinements=gaps,known_fingerprints=known)
        self.assertTrue(calls);self.assertEqual(calls[0],(gaps[3],1));self.assertNotIn((gaps[0],1),calls);self.assertTrue(any(q==gaps[5] for q,p in calls));self.assertEqual(r["research_metrics"]["attempted_batches"],len(calls))
    def test_verified_candidate_gap_starts_before_150_and_reads_first(self):
        calls=[];reads=[]
        backend=next(iter(m.SEARCH_ENGINES["text"]));provider=next(iter(m.SEARCH_PROVIDER_KEYS))
        class Engine:disabled=False
        Engine.provider=provider
        class Client:
            def __init__(self,**kw):pass
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def text(self,q,**kw):
                calls.append(q)
                if q=="De Fjord officiële voorzieningen kenmerken":
                    return [{"title":"De Fjord voorzieningen","href":"https://atlas.example/de-fjord","body":"De Fjord toegang en zwembad"}]
                return []
        def read(url,deadline,local_review=None):
            reads.append(url)
            return {"bronstatus":"gelezen","broninhoud":"Fictieve De Fjord voorzieningen met daadwerkelijk openbare relevante informatie."*4}
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+3,client_class=Client,registry={"text":{backend:Engine}},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,comparison=True,comparison_attempt=1,refinements=["De Fjord officiële voorzieningen kenmerken"])
        self.assertIn("De Fjord officiële voorzieningen kenmerken",calls)
        self.assertEqual(reads,["https://atlas.example/de-fjord"])
        self.assertEqual(r["research_metrics"]["new_unique_candidates"],1)
    def test_short_actual_heading_and_same_origin_link_identity(self):
        url="https://atlas.example/park";body="Atlas biedt een openbare activiteit en beschrijft de toegankelijke voorzieningen voor bezoekers. "*5
        raw='<html><head><title>Vakantiepark De Fjord | Atlas</title><meta property="og:site_name" content="Atlas"></head><main><h1>De Fjord</h1><p>'+body+'</p><a href="/ander-park">Atlas ander park</a><a href="/blocked">Atlas gesloten</a><a href="https://other.example/park">Externe Atlas</a><a href="/booking">Boek Atlas</a></main></html>'
        def fetch(target,origin,**kw):return target,("User-agent: *\nDisallow: /blocked\n" if kw.get("robots") else raw)
        row=m.scout_page(url,time.monotonic()+2,fetch)
        self.assertEqual(row["page_identity"],{"title":"Vakantiepark De Fjord | Atlas","headings":["De Fjord"],"site_name":"Atlas","host":"atlas.example"})
        self.assertEqual(row["related_links"],[{"url":"https://atlas.example/ander-park","title":"Atlas ander park"}])
    def test_related_links_need_actual_topical_anchor_not_site_name(self):
        prior=[f"https://atlas-{i}-fixture.com/park" for i in range(150)];u=prior[0];host="atlas-0-fixture.com";seen=[]
        row={"url":u,"titel":"Atlas verblijf","bron":host,"brontype":"publicatie","research_lens":"official","datum":None,"bronstatus":"zoekfragment"}
        def read(url,deadline,local_review=None):
            return {"bronstatus":"gelezen","broninhoud":"Fictief Atlas verblijf heeft werkelijk gelezen openbare relevante voorzieningen."*4,"page_identity":{"site_name":"Atlas","host":host},"related_links":[{"url":"https://"+host+"/faq","title":"Veelgestelde vragen"},{"url":"https://"+host+"/atlas-verblijf","title":"Atlas verblijf"}] if url==u else []}
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+3,client_class=object,registry={},checker=f.check_url,cooldown=lambda *_:False,read_page=read,pause=lambda *_:None,comparison=True,known_discovered=prior,prior_candidates=[row],discovery_hook=lambda v:seen.extend(v) or True)
        self.assertEqual(r["research_metrics"]["new_unique_candidates"],1)
        self.assertTrue(any(x["url"].endswith("/atlas-verblijf") for x in seen));self.assertFalse(any(x["url"].endswith("/faq") for x in seen))
    def test_provider_failure_class_is_actual_not_fake_empty(self):
        backend=next(iter(m.SEARCH_ENGINES["text"]));provider=next(iter(m.SEARCH_PROVIDER_KEYS))
        class Engine:disabled=False
        Engine.provider=provider
        class Client:
            def __init__(self,**kw):pass
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def text(self,*a,**kw):raise RuntimeError("429 Too Many Requests")
        r=m.deep_scout_search("Atlas verblijf reviews",time.monotonic()+3,client_class=Client,registry={"text":{backend:Engine}},checker=f.check_url,cooldown=lambda *_:False,pause=lambda *_:None,comparison=True)
        self.assertEqual(r["research_metrics"]["attempted_batches"],1);self.assertEqual(r["research_metrics"]["successful_batches"],0)
        self.assertEqual(r["research_metrics"]["provider_failures"],{provider+":zoekdienst_beperking":1})
    def test_short_batch_keeps_every_successful_eligible_read(self):
        from unittest.mock import patch
        rows=[{"url":f"https://fixture{i}.example.invalid/article","brontype":"primaire_bron" if i!=9 else "ervaringsbericht"} for i in range(10)]
        for local_review in (None,{"plaats":"Teststad","categorie":"HairSalon"}):
            with patch.object(m,"bounded_ddgs_search",return_value=([],["fixture"],[])) as search, patch.object(m,"scout_candidates",return_value=[dict(r) for r in rows]), patch.object(m,"scout_page",side_effect=lambda url,*a,**kw:{"bronstatus":"gelezen","broninhoud":"Fictieve bevestigde tekst"} if "fixture8." not in url else None) as read:
                result=m.scout_search("Fictief onderwerp",time.monotonic()+3,local_review)
                search.assert_called_once()
                self.assertEqual(read.call_count,9)
                self.assertEqual(result["bronnen_gelezen"],8)
                self.assertEqual(sum(r.get("bronstatus")=="gelezen" for r in result["items"]),8)
                self.assertIsNone(result["items"][9].get("bronstatus"))
    def test_scout_prefers_actual_main_text_and_robots_redirect_check(self):
        calls=[];article="De fictieve Atlas-documentatie bevat werkelijk openbare productinformatie en gecontroleerde relevante tekst. "*8
        def fetch(url,origin,**kw):
            calls.append(kw)
            if kw.get("robots"):return url,"User-agent: *\nDisallow: /blocked/\n"
            self.assertFalse(kw["redirect_check"]("https://example.com/blocked/page"))
            self.assertTrue(kw["redirect_check"]("https://example.com/allowed/page"))
            return url,"<html><p>"+("Promotional navigation unrelated content. "*30)+"</p><main><article><p>"+article+"</p></article></main></html>"
        r=m.scout_page("https://example.com/allowed/",time.monotonic()+2,fetch);self.assertIn("Atlas-documentatie",r["broninhoud"]);self.assertNotIn("Promotional",r["broninhoud"])
    def test_geographical_inventory_requires_visible_country_or_exact_structured_property(self):
        import json
        root="https://atlas.example/parks";a="https://atlas.example/park-de-fjord";b="https://atlas.example/park-bostalsee";c="https://atlas.example/park-unknown"
        links=[{"url":a,"title":"Park De Fjord"},{"url":b,"title":"Park Bostalsee"},{"url":c,"title":"Park Unknown"}]
        html=f'<main><h2>Vakantieparken in Nederland</h2><a href="{a}">Park De Fjord</a><h2>Duitsland</h2><a href="{b}">Park Bostalsee</a><h2>Andere locaties</h2><a href="{c}">Park Unknown</a></main>'
        got=m.catalogue_inventory(html,links,root);countries={x["name"]:x["country"] for x in got["hints"]};self.assertEqual(countries,{"Park De Fjord":"NL","Park Bostalsee":"DE","Park Unknown":""});self.assertIsNone(got["location"])
        ld={"@type":"Resort","name":"Park Bostalsee","url":b,"address":{"addressCountry":"DE"}}
        page='<script type="application/ld+json">'+json.dumps(ld)+'</script>'
        self.assertEqual(m.catalogue_inventory(page,[],b,{"title":"Atlas Park Bostalsee","headings":["Park Bostalsee"]})["location"],{"name":"Park Bostalsee","country":"DE"})
        self.assertIsNone(m.catalogue_inventory(page,[],c,{"title":"Park Bostalsee","headings":[]})["location"])
        self.assertIsNone(m.catalogue_inventory(page,[],b,{"title":"Park Unknown","headings":[]})["location"])
    def test_official_country_directory_declared_count_exact_visible_links(self):
        root="https://atlas.example/overview";nl="https://atlas.example/co_vakantiepark-nederland";be="https://atlas.example/co_vakantiepark-belgie";fjord="https://atlas.example/be/fp_fj_vakantiepark-de-fjord";mer="https://atlas.example/be/fp_mer_vakantiepark-de-meren";outside="https://atlas.example/de/fp_x_vakantiepark-buiten"
        overview=f'<main><h1>Ontdek onze vakantieparken</h1><h2>Nederland</h2><a href="{nl}">Ontdek de Nederlandse parken</a><h2>België</h2><a href="{be}">Ontdek de Belgische parken</a></main>'
        links=[{"url":nl,"title":"Ontdek de Nederlandse parken"},{"url":be,"title":"Ontdek de Belgische parken"}]
        got=m.catalogue_inventory(overview,links,root);self.assertEqual({x["url"] for x in got["directory_links"]},{nl,be})
        cards=f'<main><h1>Vakantieparken België</h1><p>2 parken</p><nav><a href="{outside}">Park Buiten</a></nav><h3>De Fjord</h3><a href="{fjord}">De Fjord</a><h3>De Meren</h3><a href="{mer}">De Meren</a></main>'
        visible=[{"url":fjord,"title":"De Fjord"},{"url":mer,"title":"De Meren"},{"url":outside,"title":"Park Buiten"}]
        got=m.catalogue_inventory(cards,visible,be);self.assertEqual({x["url"] for x in got["entries"]},{fjord,mer});self.assertTrue(all(x["country"]=="BE" for x in got["entries"]))
        incomplete=m.catalogue_inventory(cards.replace("2 parken","3 parken"),visible,be);self.assertEqual(incomplete["entries"],[]);self.assertTrue(all(not x["country"] for x in incomplete["hints"]))
        self.assertEqual(m.catalogue_inventory(cards.replace("Vakantieparken België","Bekijk onze parken"),visible,be)["entries"],[])
        self.assertEqual(m.catalogue_inventory(cards.replace('href="'+mer+'"','href="https://other.example/park-de-meren"'),visible,be)["entries"],[])
    def test_generic_comparison_rows_preserve_exact_metrics_and_distinct_sections(self):
        names=[{"name":"Atlas Alpha"},{"name":"Atlas Beta"},{"name":"Atlas Gamma"}]
        html='<main><h2>Independent comparison overview</h2><table><tr><th>Model</th><th>Score | Capacity</th></tr><tr><td>Atlas Alpha</td><td>84% | 6</td></tr><tr><td>Atlas Beta</td><td>78% | 8</td></tr></table><h2>Customer reviews</h2><ul><li>Atlas Alpha 4.2/5 (Review A) + 4/5 (Review B) = 82%</li><li>Atlas Beta 4/5 + 3.8/5 = 78%</li></ul><p>Checked 2025</p><nav><ul><li>Atlas Gamma 99%</li></ul></nav></main>'
        rows=m.comparison_observations(html,names);self.assertEqual(len(rows),4);self.assertEqual({r["name"] for r in rows},{"Atlas Alpha","Atlas Beta"});self.assertTrue(any(r["kind"]=="table" and r["fields"][0]=={"label":"Score","values":["84%"]} for r in rows));self.assertTrue(any(r["kind"]=="list" and r["name"]=="Atlas Alpha" and r["fields"][0]["values"]==["4.2/5","4/5","82%"] and r["measurement_year"]=="2025" for r in rows));self.assertTrue(any(r["kind"]=="list" and r["name"]=="Atlas Beta" and r["method_labels"]==["Review A","Review B"] for r in rows));self.assertFalse(any("Gamma" in r["name"] for r in rows))
    def test_bare_country_anchor_and_title_count_excludes_explicit_geography_links(self):
        root="https://atlas.example/overview";be="https://atlas.example/co_vakantiepark-belgie";nl="https://atlas.example/co_vakantiepark-nederland";a="https://atlas.example/be/fp_a_vakantiepark-port-zelande";b="https://atlas.example/be/fp_b_vakantiepark-de-meren";city="https://atlas.example/de_vakantiepark-lommel"
        overview=f'<main><h1>Ontdek onze vakantieparken</h1><a href="{be}">België</a><a href="{nl}">Nederland</a></main>'
        x=m.catalogue_inventory(overview,[{"url":be,"title":"België"},{"url":nl,"title":"Nederland"}],root,{"title":"Ontdek onze vakantieparken"});self.assertEqual({d["country"] for d in x["directory_links"]},{"NL","BE"});self.assertFalse(x["entries"])
        card=f'<main><h1>Vakantieparken België</h1><h3>Port Zélande</h3><a href="{a}">Port Zélande</a><a class="cartouche-geoLink" href="{city}">Lommel</a><h3>De Meren</h3><a href="{b}">De Meren</a></main>'
        visible=[{"url":a,"title":"Port Zélande"},{"url":b,"title":"De Meren"},{"url":city,"title":"Lommel"}];got=m.catalogue_inventory(card,visible,be,{"title":"2 Vakantieparken in België – In de natuur"});self.assertEqual({x["url"] for x in got["entries"]},{a,b});self.assertEqual(got["label"],"Vakantieparken België");self.assertFalse(any(h["url"]==city for h in got["hints"]));self.assertFalse(m.catalogue_inventory(card,visible,be,{"title":"3 Vakantieparken in België"})["entries"]);self.assertFalse(m.catalogue_inventory(card,visible,be,{"title":"2 Vakantieparken in Nederland"})["entries"])
    def test_targeted_discovery_metadata_only_no_quota_or_repeat(self):
        calls=[];fingerprints=[];saved=[]
        backend=next(iter(m.SEARCH_ENGINES["text"]));provider=next(iter(m.SEARCH_PROVIDER_KEYS))
        class Engine:disabled=False
        Engine.provider=provider
        class Client:
            def __init__(self,**kw):pass
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def text(self,q,**kw):
                self.assert_called=True;calls.append(q)
                return [{"url":"https://atlas.example/alle-parken","title":"Atlas alle parken","body":"Atlas officiële locaties overzicht"}]
        opts=dict(client_class=Client,registry={"text":{backend:Engine}},cooldown=lambda *_:False,checker=f.check_url)
        q="Atlas officiële locaties overzicht";a=m.targeted_discovery(q,"official",time.monotonic()+10,[],[],lambda fp:fingerprints.append(fp) or True,lambda rows:saved.extend(rows) or True,**opts)
        self.assertEqual(a,{"count":1,"attempts":1});self.assertEqual(len(calls),1);self.assertEqual(saved[0]["url"],"https://atlas.example/alle-parken");self.assertNotIn("samenvatting_zoekresultaat",saved[0]);self.assertNotIn("broninhoud",saved[0]);self.assertEqual(saved[0]["bronstatus"],"zoekfragment")
        b=m.targeted_discovery(q,"official",time.monotonic()+10,fingerprints,[saved[0]["url"]],lambda fp:False,lambda _:False,**opts);self.assertEqual(b,{"count":0,"attempts":0});self.assertEqual(len(calls),1)
    def test_targeted_inventory_requires_visible_exact_links(self):
        import json
        root="https://atlas.example/alle-parken";a="https://atlas.example/vakantiepark-de-fjord";b="https://atlas.example/vakantiepark-de-heuvel"
        links=[{"url":a,"title":"De Fjord"},{"url":b,"title":"De Heuvel"}]
        items=[{"item":{"url":a,"name":"De Fjord","address":{"addressCountry":"NL"}}},{"item":{"url":b,"name":"De Heuvel","address":{"addressCountry":"BE"}}}]
        def markup(items,n):return '<html><script type="application/ld+json">'+json.dumps({"@type":"ItemList","name":"Alle vakantieparken","numberOfItems":n,"itemListElement":items})+'</script></html>'
        valid=m.catalogue_inventory(markup(items,2),links,root);self.assertEqual(len(valid["entries"]),2);self.assertEqual(valid["entries"][1]["country"],"BE")
        self.assertEqual(m.catalogue_inventory(markup(items,3),links,root)["entries"],[])
        self.assertEqual(m.catalogue_inventory(markup(items,2),links[:1],root)["entries"],[])
        self.assertEqual(m.catalogue_inventory(markup(items,2),[{"url":a,"title":"Een andere locatie"},links[1]],root)["entries"],[])
        self.assertEqual(m.catalogue_inventory(markup(items,2),links,root)["label"],"Alle vakantieparken")
    def test_known_source_read_only_exact_url_no_discovery(self):
        import urllib.parse
        from unittest.mock import patch
        row={"url":"https://atlas.example/park","titel":"Fictief park","bron":"atlas.example","brontype":"primaire_bron","research_lens":"official"};calls=[]
        def read(url,deadline):
            calls.append(url)
            return {"bronstatus":"gelezen","broninhoud":"Fictief gecontroleerd passage. "*8,"page_identity":{"host":"atlas.example"},"related_links":[{"url":"https://atlas.example/new","title":"Never follow"}]}
        with patch.object(f,"check_url",side_effect=lambda u,initial:urllib.parse.urlsplit(u)), patch.object(m,"deep_search",side_effect=AssertionError("discovery forbidden")):
            out=m.known_source_read(row,read);self.assertEqual(out["url"],row["url"]);self.assertNotIn("related_links",out);self.assertEqual(calls,[row["url"]]);self.assertEqual(m.known_source_read({**row,"bron":"other.example"},read),{});self.assertEqual(m.known_source_read({**row,"url":row["url"]+"?new=1"},read),{});self.assertEqual(calls,[row["url"]])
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
