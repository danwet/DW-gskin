# Focus · Sam op je iPhone

Dezelfde native Phonic-audiosessie, sleutel in macOS-sleutelhanger, accountgebonden Het Brein en lokale budgetreservering werken voor gesprekken op de Mac en via de iPhone. Het publieke dashboard bevat uitsluitend browsercode. De Mac luistert op 127.0.0.1:47191, uitsluitend op /sam/ws; standaard is mobiel bellen uitgeschakeld. Deel **nooit** de bestaande native API, Ollama of een andere poort en gebruik geen Tailscale Funnel.

## Eerste installatie

1. Installeer Tailscale via https://tailscale.com/download op de Mac en iPhone. Meld beide aan met hetzelfde Tailscale-account. Houd de Mac wakker op netstroom, met de bestaande Focus Mac-app geopend.
2. Bouw/installeer de nieuwste Focus Mac-app met de bestaande projectbuild. Vul de Phonic API-sleutel in onder Instellingen → Agents → Phonic. Schakel Live gesprekken en Mobiel bellen in; kies of Focus-feiten en Het Brein gedeeld mogen worden.
3. Activeer alleen een privé HTTPS-proxy: `tailscale serve --bg http://127.0.0.1:47191`. Als Tailscale vraagt om HTTPS-certificaten in te schakelen, volg de officiële privé-Serve-instellingen. Gebruik het getoonde HTTPS-adres (*.ts.net). Controleer met `tailscale serve status`. Zet nooit Funnel aan.
4. Genereer een nieuwe koppelcode onder Phonic → Mobiel bellen; kopieer deze rechtstreeks naar de iPhone. Open de mobiele Focus-webapp, tik op de ronde belknop en vul het privé-adres en de code in. Sta microfoon toe. De volgende tik op de telefoonknop start het gesprek meteen; centraal ophangen stopt de verbinding.
5. Intrekken op de Mac verwijdert de koppelcode; Mobiel bellen uitzetten stopt de privétoegang. Koppeling wijzigen op de iPhone verwijdert het lokale adres en de code. Verwijder Serve met `tailscale serve reset` alleen als er geen andere Serve-diensten actief zijn, anders verwijder uitsluitend de specifieke proxy.

## Grenzen

Tailscale Serve voegt een geverifieerde gebruikersidentiteit toe; de gateway eist die en de Focus-productieorigin, plus de 256-bit koppelcode. Bij de eerste geldige verbinding wordt de code aan die Tailscale-identiteit gekoppeld. De code wordt lokaal in de browser opgeslagen; de Mac bewaart alleen de hash en gebonden identiteit in Sleutelhanger. Audio gebruikt 20 ms PCM input en 24 kHz output over de private TLS-WebSocket, zonder Vercel- of Supabase-audio. Bellen vanuit de webapp is voor actief gebruik op het scherm; iOS kan achtergrondaudio onderbreken. Phonic beheert zijn eigen cloud-retentie. Geen audio of volledig transcript wordt in Het Brein opgeslagen.
