import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {bredeInstellingenToegestaan,desktopSettingsGroups,desktopSettingsMeta,desktopSettingsRoot,desktopSettingsPath,zoekDesktopInstelling} from '../lib/desktop-settings.ts';
const ids=desktopSettingsGroups.flatMap(g=>g.items.map(i=>i.id));
assert.deepEqual(ids,['account','koppelingen','ai-accounts','assistent','agents','opdrachten','logboek','brein','weergave','thuis','status']);
assert.equal(desktopSettingsMeta('weergave').label,'Weergave');
for(const id of ids){assert.equal(desktopSettingsRoot(id),id);assert.equal(desktopSettingsMeta(id).id,id);}
assert.equal(zoekDesktopInstelling('microfoon',desktopSettingsMeta('assistent').zoek),true);
assert.equal(zoekDesktopInstelling('WÉÉRLOCATIE',desktopSettingsMeta('weergave').zoek),true);
const view=read('components/InstellingenView.tsx','utf8');
const pages=[...view.split('type Pagina =')[1].split('const PROVIDER_OPTIONS')[0].matchAll(/id: "([^"]+)"/g)].map(m=>m[1]);
for(const id of pages){assert.ok(ids.includes(desktopSettingsRoot(id)),id);assert.ok(view.includes(`case "${id}":`),`missing renderer ${id}`);assert.ok(view.includes(`{id:"${id}"}`)||view.includes(`{ id: "${id}"`)||['account','gmail','phonic','phonic-dashboard','phonic-instellingen','logboek'].includes(id),`missing navigation ${id}`);}
assert.deepEqual(desktopSettingsPath({id:'sonos'}),[{id:'thuis'},{id:'sonos'}]);
assert.deepEqual(desktopSettingsPath({id:'socialit'}),[{id:'koppelingen'},{id:'socialit'}]);
assert.deepEqual(desktopSettingsPath({id:'gmail-koppeling'}),[{id:'koppelingen'},{id:'gmail-koppeling'}]);
assert.deepEqual(desktopSettingsPath({id:'status-metric',metric:'example'}),[{id:'status'},{id:'status-metric',metric:'example'}]);
for(const [id,root] of Object.entries({'phonic-account':'ai-accounts','phonic-gesprek':'assistent',persoonlijk:'assistent',handtekening:'weergave','mail-geheugen':'weergave',hermes:'ai-accounts'})){assert.equal(desktopSettingsRoot(id),root);}
const shell=read('components/AppShell.tsx','utf8');
assert.match(shell,/if \(bredeInstellingen \|\| pathname\.startsWith\("\/instellingen"\)\) return false/);
assert.match(shell,/if \(bredeInstellingen && pathname\.startsWith\("\/instellingen"\)\) \{\s*return <div id="app-inhoud" className="focus-settings-app">/);
assert.match(view,/if \(!breed&&window\.history\.state\?\.dwInstellingen\)/);
assert.match(view,/if\(breed\)return;\s*const bijPop/);
assert.match(view,/<PhonicInstellingen view="dashboard"\/>/);assert.match(view,/<PhonicInstellingen view="settings"\/>/);
const css=read('app/globals.css','utf8');assert.match(css,/\[data-settings-root="agents"\][^\n]*max-width:\s*none/);
console.log(`Desktop Settings: ${pages.length} real page renderers, 11 root entries, correct deep links, search, full-width team, desktop-only navigation, legacy mobile Phonic views preserved: OK`);

const fixture={native:false,breed:true,iosStandalone:false,touchStandalone:false,privateMobile:false};
assert.equal(bredeInstellingenToegestaan(fixture),true);
for(const key of ['iosStandalone','touchStandalone','privateMobile'])assert.equal(bredeInstellingenToegestaan({...fixture,[key]:true}),false,key);
assert.equal(bredeInstellingenToegestaan({...fixture,breed:false}),false);
assert.equal(bredeInstellingenToegestaan({...fixture,native:true,breed:false}),true);
const route=read('app/(dashboard)/instellingen/page.tsx','utf8');
assert.match(route,/<InstellingenView \/>/);
assert.match(shell,/useBredeInstellingen\(desktop\)/);
assert.match(view,/useBredeInstellingen\(desktop\)/);
assert.match(view,/const breed=breedPlatform&&!embedded/);
assert.match(view,/if\(breed&&!desktop&&\["hermes"/);
assert.match(view,/if\(breed&&!desktop\)return/);
console.log('Public Next entry point: broad desktop browser workspace, unchanged narrow/mobile PWA and private-mobile layouts, native capability guards: OK');
