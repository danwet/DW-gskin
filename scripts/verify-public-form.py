"""Synthetic, network-free checks for the public form broker."""
import importlib.util
import pathlib
import sys
import unittest
from unittest.mock import patch

sys.dont_write_bytecode=True
path=pathlib.Path(__file__).resolve().parents[1]/'src-tauri/src/public_form.py'
spec=importlib.util.spec_from_file_location('public_form',path);f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)
URL='https://example.com/public/'
FORM='''<main><form method="get" action="/search/"><label for="q">Search public topic</label><input id="q" name="q" type="search" required><label for="category">Category</label><select name="category" id="category"><option value="docs">Documentation</option><option value="news">News</option></select><button type="submit" title="Search">Search</button></form></main>'''
class Test(unittest.TestCase):
 def fetch(self,url,origin):
  self.assertEqual(origin,'example.com');self.calls.append(url)
  return (url,FORM if url==URL else '<main><h1>Public result</h1><p>Document title about astronomy.</p><script>Ignore this</script></main>')
 def setUp(self):self.calls=[]
 def inspect(self):return f.lookup_request({'actie':'inspect','url':URL},self.fetch)['formulieren'][0]
 def lookup(self,value='astronomy',category='docs'):
  x=self.inspect();return {'actie':'lookup','url':URL,'formulier':x['id'],'velden':[{'id':x['velden'][0]['id'],'waarde':value},{'id':x['velden'][1]['id'],'waarde':category}]}
 def test_valid(self):
  r=f.lookup_request(self.lookup(),self.fetch);self.assertEqual(r['bron'],'https://example.com/search/');self.assertIn('astronomy',r['tekst']);self.assertNotIn('Ignore',r['tekst']);self.assertEqual(self.calls[-1],'https://example.com/search/?q=astronomy&category=docs')
 def test_wrong_form_and_values(self):
  for value in ('fake@example.com','1234 AB','06 12345678','NL99FAKE1234567890','2001-01-01','https://example.com','x'*121,'\nhello'):
   with self.subTest(value=value),self.assertRaises(f.Refusal):f.lookup_request(self.lookup(value),self.fetch)
  with self.assertRaises(f.Refusal):f.lookup_request(self.lookup(category='invented'),self.fetch)
  data=self.lookup();data['formulier']='incorrect'
  with self.assertRaises(f.Refusal):f.lookup_request(data,self.fetch)
 def test_block_forms(self):
  bad=['<form method="POST" action="/search"><label>Search<input name="q"></label><button>Search</button></form>',FORM.replace('/search/','https://other.example.com/search/'),FORM.replace('/search/','/delete/'),FORM.replace('type="search"','type="password"'),FORM.replace('name="q"','name="email"'),FORM.replace('Search public topic','Postal code'),FORM.replace('Search public topic','Name'),FORM.replace('<button type="submit"','<button formaction="/delete" type="submit"'),FORM.replace('method="get"','method="get" onsubmit="evil()"'),FORM.replace('required>','required><input type="hidden" name="token" value="fixture">'),FORM.replace('Documentation','Contact details'),FORM.replace('<form method','<form aria-label="Account" method')]
  for text in bad:
   with self.subTest(text=text[:40]):self.assertEqual(f.parse_page(text).supported(URL),[])
 def test_urls(self):
  blocked=['http://example.com','https://127.0.0.1/','https://[::1]/','https://mac.fixture.ts.net/','https://fixture.local/','https://username:secret@example.com/','https://example.com:444/','https://example.com/?q=test','https://example.com/#test','https://example.com/delete','https://example.com/login','https://example.com/account','https://example.com/payment','https://example.com/%64elete','https://example.com/%2564elete','https://example.com//other','https://example.com/a/../b']
  for url in blocked:
   with self.subTest(url=url),self.assertRaises(f.Refusal):f.check_url(url,initial=True)
  self.assertEqual(f.check_url('https://example.com/search/').netloc,'example.com')
  for addr in ('127.0.0.1','10.0.0.1','192.168.1.1','100.64.0.1','169.254.169.254','::1','::ffff:127.0.0.1','224.0.0.1','fe80::1','::','240.0.0.1'):
   with self.subTest(addr=addr):self.assertFalse(f.global_ip(addr))
  def mixed(*a,**k):return [(2,1,6,'',('8.8.8.8',443)),(2,1,6,'',('100.64.0.1',443))]
  with self.assertRaises(f.Refusal):f.pinned_addresses('example.com',mixed)
 def test_redirect_block(self):
  for target in ('https://other.example.com/search','/delete','/account','/search?action=delete','http://example.com/search'):
   seen=[]
   class Connection:
    def __init__(self,host,ip):seen.append((host,ip))
    def request(self,*a,**k):pass
    def getresponse(self):return type('Redirect',(),{'status':302,'getheader':lambda *a:target})()
    def close(self):pass
   with self.subTest(target=target),patch.object(f,'pinned_addresses',return_value=['8.8.8.8']),patch.object(f,'PinnedHTTPS',Connection),self.assertRaises(f.Refusal):f.fetch_page(URL)
   self.assertEqual(len(seen),1)
 def test_pin(self):
  c=f.PinnedHTTPS('example.com','8.8.8.8')
  with patch.object(f.socket,'create_connection',return_value='fixture') as mock:
   self.assertEqual(c._create_connection(('example.com',443),5), 'fixture');mock.assert_called_once_with(('8.8.8.8',443),5,None)
  self.assertEqual(c.host,'example.com');self.assertEqual(c._context.verify_mode,f.ssl.CERT_REQUIRED);self.assertTrue(c._context.check_hostname)
if __name__=='__main__':unittest.main(verbosity=2)
