/** Desktop workspace structure; native capability and mobile navigation remain separate. */
export function bredeInstellingenToegestaan({native,breed,iosStandalone,touchStandalone,privateMobile}:{native:boolean;breed:boolean;iosStandalone:boolean;touchStandalone:boolean;privateMobile:boolean}):boolean {
  return native || (breed && !iosStandalone && !touchStandalone && !privateMobile);
}
export const desktopSettingsGroups = [
  {label:"Account",items:[
    {id:"account",label:"Mijn account",icon:"person",omschrijving:"Je persoonlijke profiel en veilige toegang tot Focus.",zoek:"profiel naam roepnaam google inloggen uitloggen sessie account"},
    {id:"koppelingen",label:"Koppelingen",icon:"link",omschrijving:"Alle diensten en gekoppelde accounts op één plek.",zoek:"gmail mail google agenda taken tasks youtube tavily scout zoekbronnen socialit x twitter hue sonos koppelen ontkoppelen"},
    {id:"ai-accounts",label:"AI & accounts",icon:"cpu",omschrijving:"Technische diensten, modelkeuze, sleutels en verbruik.",zoek:"hermes ollama phonic api sleutel key budget maandtegoed provider openai anthropic gemini openrouter lokaal modellen mailtriage"},
  ]},
  {label:"Intelligentie",items:[
    {id:"assistent",label:"Assistent · Sam",icon:"spark",omschrijving:"Je persoonlijke assistent voor gesprekken, meldingen en briefings.",zoek:"sam karakter persoonlijkheid stem audio spraak kalibratie echo microfoon hey werkafspraken voorkeuren instructies persoonlijke details gedrag geheugen delen mobiele iphone tailscale bellen briefing scherm"},
    {id:"agents",label:"Agents",icon:"users",omschrijving:"De specialisten die Sam ondersteunen.",zoek:"agents kantoor team specialist status activiteit"},
    {id:"opdrachten",label:"Opdrachten",icon:"document",omschrijving:"Het lokale register van opdrachten en werkpakketten.",zoek:"opdrachten werkpakket referentie voortgang uitkomst register"},
    {id:"logboek",label:"Logboek",icon:"document",omschrijving:"Activiteit en toezicht van Sam en haar team.",zoek:"logboek agents controles werkzaamheden historie activiteit toezicht"},
    {id:"brein",label:"Het Brein",icon:"brain",omschrijving:"Eén gedeeld, lokaal geheugen. Jij bepaalt wat bewaard blijft.",zoek:"brein geheugen herinneringen categorie feiten"},
  ]},
  {label:"Focus Studio",items:[
    {id:"weergave",label:"Weergave",icon:"display",omschrijving:"Presentatie, mail en de informatie die je dashboard toont.",zoek:"weergave focus skin licht donker kleurmodus kaart kaartkleuren kaartpalet palet stratenkaart zoomniveau rustweergave stratenweergave inzoomen uitzoomen notities font typografie zoom tekstgrootte weggewerkt mailgeheugen handtekening temperatuur weerlocatie celsius fahrenheit"},
    {id:"thuis",label:"Thuis",icon:"home",omschrijving:"Je woning, apparaten en afvalkalender.",zoek:"thuis hue lampen verlichting sonos geluid afvalkalender hvc huisnummer postcode"},
    {id:"status",label:"Systeem",icon:"shield",omschrijving:"Technische status, synchronisatie en diagnose.",zoek:"systeem status supabase opslag tabellen scans cron sessie triage mail verwerkt diagnose synchronisatie"},
  ]},
] as const;
export type DesktopSettingsRoot = typeof desktopSettingsGroups[number]["items"][number]["id"];
export type DesktopSettingsIcon = typeof desktopSettingsGroups[number]["items"][number]["icon"];
const doorverwijzing:Record<string,DesktopSettingsRoot>={
  account:"account",koppelingen:"koppelingen",socialit:"koppelingen",gmail:"koppelingen","gmail-koppeling":"koppelingen",youtube:"koppelingen",taken:"koppelingen","focus-notities":"koppelingen","windy-webcams":"koppelingen",tavily:"koppelingen",
  "ai-accounts":"ai-accounts",hermes:"ai-accounts",phonic:"ai-accounts","phonic-dashboard":"ai-accounts","phonic-instellingen":"assistent","phonic-account":"ai-accounts","lokale-engine":"ai-accounts","provider-keuze":"ai-accounts",
  assistent:"assistent","phonic-gesprek":"assistent",persoonlijk:"assistent",agents:"agents",opdrachten:"opdrachten",logboek:"logboek",brein:"brein",
  weergave:"weergave","weergave-keuze":"weergave",notitie:"weergave","notitie-font":"weergave","notitie-tekstgrootte":"weergave","skin-keuze":"weergave",kaart:"weergave","weggewerkt-keuze":"weergave","temperatuur-keuze":"weergave","weerlocatie-keuze":"weergave",zoom:"weergave",handtekening:"weergave","mail-geheugen":"weergave",
  thuis:"thuis",hue:"thuis",sonos:"thuis",afvalkalender:"thuis",status:"status","status-metric":"status",verwerkt:"status",triage:"status",
};
export function desktopSettingsRoot(id:string|null|undefined):DesktopSettingsRoot{return id&&doorverwijzing[id]||"account";}
export function desktopSettingsPath<T extends {id:string}>(pagina:T):({id:DesktopSettingsRoot}|T)[]{const root=desktopSettingsRoot(pagina.id);return root===pagina.id?[pagina]:[{id:root},pagina];}
type DesktopSettingsItem = typeof desktopSettingsGroups[number]["items"][number];
const desktopSettingsItems:readonly DesktopSettingsItem[]=desktopSettingsGroups.flatMap<DesktopSettingsItem>(g=>g.items);
export const desktopSettingsMeta=(id:DesktopSettingsRoot)=>desktopSettingsItems.find(item=>item.id===id)!;
export function zoekDesktopInstelling(q:string, tekst:string):boolean{const norm=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase("nl-NL");return norm(q).trim().split(/\s+/).every(word=>norm(tekst).includes(word));}
