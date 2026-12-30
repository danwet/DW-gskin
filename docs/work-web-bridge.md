# Focus work-web Mac capability broker

The Mac side is a dedicated authenticated service, read-only except the explicitly authorized owner work-route schedule setting. It is not the native API or Ollama proxy. No Mac listener is started merely by installing Focus. After native Auth.js owner verification, the app reads the explicitly provisioned owner Keychain record silently. Missing/disabled/invalid records or inability to unlock fail closed. Native screen-lock controls remain unchanged; enabled authenticated remote-owner grants are separate, narrow read-only paths. No automatic home audio, home microphone, provider credential or cloud fallback.

## Keychain provisioning

Service: `focus.work-web-bridge`. Account: exact normalized email of the owner whose native Focus session has been independently verified. Secret value is JSON with this shape (placeholder, not a credential):

```json
{"enabled":true,"key":"<43-character base64url encoding of 32 random bytes>","grants":{"hermes":true,"audio":true,"stt":true,"route":true,"layers":true,"mac_locatie":true}}
```

Provision through a trusted native/local Keychain setup, **never** JS, an HTTP configure API, Git or browser storage. The Vercel server uses the same raw 32-byte key; the relay needs separate transport authentication, not this content key. Restart/login after provisioning; native verification activates a loopback-only server `127.0.0.1:47192`. Logout/account switching aborts the listener and zeroes the RAM key, rejects in-flight outputs. To revoke permanently, remove/disable the Keychain entry and log out/restart; do not restart with an enabled entry if revoking. Existing mobile gateway and native API are separate. No credentials in the response.

## Wire format

`POST /work-bridge/v1`, application/json. Envelope exactly `{v:1,iv,ct}`; IV 12 random bytes, base64url without padding; `ct` AES-256-GCM ciphertext with appended 16-byte tag, base64url without padding. Per-direction key: HKDF-SHA256(raw32, salt ASCII `focus-web-hermes-v1`, info ASCII `request` or `response`); AAD ASCII `focus-web-hermes-v1:request`/`:response`. Request plaintext `{id,ts,owner,op}`: ID 32 lowercase hex, server timestamp in epoch ms within ±30s of Mac time, exact verified owner, one allowlisted operation. Success plaintext `{id,resultaat}`; correlated ID. Request envelope max 900,000 bytes; result plaintext max 3,000,000 bytes, encrypted envelope ~4,000,100 bytes, compatible with a 4.2 MB relay cap. Errors generic, no user data. Per-capability and aggregate rate limits, contemporaneous replay denial, four concurrent slots total; one model slot shared with other native Hermes jobs. Disconnect does not release a still-running provider slot. Revocation checks before and after execution. Broker response deadline 138s; the voice uses only the remaining time until 135s, preserving the verified text if local audio runs too long for the relay deadline.

| Capability / op fields | Result | Restrictions |
|---|---|---|
| `status` | `{online:true,capabilities:[...],meldingenWachten:boolean}` | Encrypted verified owner. Actual local Hermes installation+model check; optional speech assets/permission and grant. Only the ephemeral owner-bound native queue boolean is shared, no message content or delivery effect. |
| `hermes` + `vraag` + optional `recenteGesprek`, `spraak` | `{antwoord,audio?,kaart?}` | 2400 UTF-16 question units; 3 short prior turn pairs; ephemeral tool-less read-only installed Hermes core, local Ollama only. Direct committed venv, no CLI session gateway/dependency bootstrap. Short non-thinking response. No memory learning, service writes, cloud fallback. |
| `hermes-audio` + `audio:{mime:"audio/wav",base64}` + optional `recenteGesprek`, `spraak` | `{vraag,antwoord,audio?,kaart?}` | Canonical 44-byte WAV PCM16 mono 16 kHz, max 15s/480,044 bytes. The already installed and verified Dutch multilingual MLX Whisper large-v3-turbo snapshot is preferred; only when absent may a previously authorized Dutch on-device Apple speech recognizer be used. Final transcript only; no home mic, permission prompts, cloud speech service, model download or recording file. |
| `route` + `start:{lat,lon}` | `{tijd,minuten,lijn}` | Explicit request only; fresh approximate browser GPS, 3 decimals, NL bounds lat50.6–53.7/lon3.2–7.3. Fixed locally confirmed work destination; no arbitrary destination and no home-Mac GPS fallback. Apple Maps native polyline `[lon,lat]` tuples and ETA. |
| `mac-locatie` | `{tijd,lat,lon}` | Separate explicit opt-in grant `mac_locatie`. Coarse two decimals; local fix <60s or no-prompt Core Location; never persisted nor used as route start. |
| `kaart-laag` + `layer` | `{tijd,layer,bytes}` | Fixed source IDs `iss`, `satellieten`, `vliegtuigen`, `ov`, `scheepvaart`, `verkeer`, `natuurgebeurtenissen`, `aardbevingen`, `radar`, `weer`, `luchtkwaliteit`; base64 raw source bytes (possibly gzipped), max 2 MB; existing native shared cache and source cadence, browser reuses existing parsers. No arbitrary URL, private coordinate or new Supabase poll. |

The wide browser starts muted, with the very same mute button immediately left of the notification bell as the native app. The button blinks red only when muted and the existing authenticated status cache confirms pending native messages. No extra background status poll, no automatic playback and no marking messages heard. Explicitly enabling sound and opening a conversation starts an isolated microphone turn on that device. A bounded local PCM detector keeps a short pre-roll, submits only after meaningful speech followed by silence, and stops all tracks during local processing and playback. It can listen for another turn after a successful spoken reply; close, hide or leave the session to cancel the client and dispose of audio. The text field is optional. This is a sequential local turn conversation, **not** a realtime Phonic call. A muted text query explicitly sends `spraak:false`, so the Mac does not generate an unwanted WAV. Legacy clients without the field still receive their previous audio behavior.

The public mobile Safari/PWA keeps the existing Focus call button and modal, without pairing or a new window. Explicit call gesture opens the same authenticated local-turn audio bridge. Hangup, account changes, hiding or leaving stop capture/playback and ignore late answers. The mobile speaker button requests playback vs play-and-record mode through the feature-detected W3C Audio Session API, restores the prior mode on call end, and does not guarantee a physical iOS output route. A cold offline Whisper step is allowed up to 50 seconds inside the original finite 135-second broker budget; no additional cloud fallback or retry. The private dashboard retains its existing native call route.

For explicit broad Dutch file questions (e.g. “wat zijn de files”), the Mac reuses the existing confirmed public traffic source/cache, a deterministic bounded summary and no model inference, notification queue, local speech or local UI action. The only optional map hint is exactly `{laag:"verkeer"}`, sent back to and interpreted by the initiating browser; it is not an executable instruction or a private route/location. Source unavailable is reported honestly. Other requests still use the local read-only Hermes path.

Optional `audio` is `{mime:"audio/wav",base64}` generated from the installed Sam Chatterbox V3 reference/model entirely offline. WAV is validated and ≤2 MB, and only complete answers ≤460 UTF-16 units are synthesized; if unavailable or timed out, text remains, **no browser voice/cloud model/Phonic substitute**. Audio is never played at home. No recording persistence. Browser only plays after explicit interaction. Provider availability is not a guarantee of inference latency.

The local Hermes request uses the installed committed dependency environment (read-only metadata), a disposable `HERMES_HOME` and named disposable `HERMES_INSTALL_STATE_DIR`. It calls Hermes `AIAgent` directly with an empty tool surface, no memory/background review/persistence, bounded local Ollama response, and a process-level loopback-only network guard. No CLI gateway or runtime install is launched. The request uses confirmed local work agreements, relevant Het Brein facts and the most recent compact native Hermes snapshot held in RAM ≤2 minutes. If Mac has no current snapshot (including during locked idle/outage), it cannot confirm the live agenda/mail/tasks; it says so, rather than fabricating. This does not invent a new cloud polling path. The current character is reused when a fresh native snapshot exists; otherwise a conservative Dutch Sam default.

## Tests and limitations

- `cargo check --offline --manifest-path src-tauri/Cargo.toml` passed; existing unrelated ObjC warnings only. Dedicated STT and no-prompt Mac-location ObjC syntax checks passed.
- Real offline Chatterbox script + existing voice assets tested with synthetic text only: 17.8s cold generation, valid PCM16 mono 24 kHz, 84,524 WAV bytes / 1.76s output. No playback, persistence or network. Initial run timed out during concurrent compilation; timeout fallback remains text.
- Actual local Hermes core synthetic test produced `vijf` in 31.1s (cold; old CLI synthetic test took 84.97s), zero tools, no new install tree or gateway. Core init-only took 17.6s. The Ollama model itself answered a diagnostic non-thinking fictional sum in 0.41s. Direct core still has cold overhead; full spoken turns are not live realtime.
- Actual local Dutch speech recognition: the installed Apple nl-NL/nl-BE recognizers lacked on-device assets (English wake model remains untouched). Existing cached MLX Whisper large-v3-turbo and the existing V2 `mlx_whisper` package transcribed a fully synthetic Chatterbox sentence verbatim in 23 seconds cold. All PCM stayed in RAM; no real user recording, microphone or network. A subsequent exact end-to-end synthetic WAV (87,040 PCM bytes) also transcribed correctly through the pinned offline Whisper subprocess in 20.02s. Choosing the verified local Whisper path first avoids uncertain Apple recognition availability.
- Native synthetic fixtures: AES-GCM Node interoperability, owner and shape, replay, rate, actual local Router status/deny/revoke, PCM/WAV format. `cargo test --offline --manifest-path src-tauri/Cargo.toml work_web_ -- --test-threads=1`.
- Must still test the installed signed app, actual Windows microphone permission and browser-to-Mac spoken turn, real provider responses, explicit owner GPS/route permission, real lock-state behavior, actual relay, browser audio and revocation. No actual user location or real account data has been used for these tests. No production inference/provider response claim follows from the synthetic transport tests.


### Optional warm voice session
When status advertises `voice-session`, an explicitly initiated authenticated call can send
`{capability:"voice-session",action:"start",sessie:"<32 lowercase random hex>"}` and receives
`{actief:true}` without waiting for model loading. Attach the same optional `sessie` to subsequent
`hermes-audio` or `hermes` calls. Explicit `action:"end"` with that ID returns `{actief:false}`
and kills the private children; a stale ID cannot end a different call. End-before-start and replaced
IDs are tombstoned (bounded fail-closed set for the broker owner lifecycle). Account revocation also
cancels the call. A session expires after 60 seconds of inactivity; later explicit speech in the
same still-open call may cold-resume. Active turn budget remains bounded. A status poll never
starts a worker. Old requests without a session retain their isolated one-shot behavior.

Only the already-installed pinned offline MLX Whisper model is loaded on microphone call start.
The same fixed offline Chatterbox V3 model/voice uses the established JSON/WAV-frame worker,
loaded lazily on the first answer. Only one of each worker per active owner session; serial speech
stages and MLX-cache clearing after generation avoid concurrent warmup/inference. No recording
or transcript file, cloud calls, home audio playback, cache of generated answers, or new provider
access. Hermes core still creates its isolated, read-only per-turn profile with fresh prompt
and empty prior agent history. Historical V3 warm benchmark: 4.32s first request and 3.55s
second, versus 10.7–20s one-shot (not a fresh live bridge benchmark). Warm Whisper and whole-call
latency require actual-device verification; this is not realtime speech.

### Canonical work-route schedule
The optional `werkrit` capability uses the existing verified owner and route grant.
`{capability:"werkrit-lezen"}` reads the canonical owner-local Mac schedule.
`{capability:"werkrit-opslaan",schema:{adres,dagen,aankomst}}` is the explicit owner UI save;
`schema:null` explicitly clears it. Missing `schema`, extra fields, duplicate or out-of-range
weekdays (Monday=1 to Friday=5), malformed `HH:MM`, or invalid address are rejected. Both return
`{schema:<validated schema or null>,ingesteld:boolean}`; `ingesteld` distinguishes an untouched
setting from deliberate clearing. The encrypted broker retains normal replay/owner/time bounds
and a shared six-per-minute schedule read/save bucket. This is not a generic filesystem, profile,
location or Hermes write path. The current schedule is stored only on the owner's Mac, not in
relay logs, Vercel data stores or Supabase.
