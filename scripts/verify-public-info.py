"""Small deterministic tests: no network or private input."""
import importlib.util, pathlib, unittest, datetime as dt
p=pathlib.Path(__file__).parents[1]/"src-tauri/src/public_info.py"
spec=importlib.util.spec_from_file_location("public_info",p); m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class PublicSources(unittest.TestCase):
    def test_public_query(self):
        for q in ["A9 A12","Open-Meteo","Nederland nieuws"]:self.assertTrue(m.safe_query(q))
        for q in ["a@example.invalid","ph_exampleSecret","sk-exampleSecret","wachtwoord test","123456789","https://example.invalid","abc\nxyz","x"*181]:self.assertFalse(m.safe_query(q),q)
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
