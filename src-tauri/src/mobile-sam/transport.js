// Generated from lib/mobiele-sam.ts by scripts/generate-private-sam.mjs. Do not edit.
"use client";
const key = (owner) => "focus-mobiele-sam-v1:" + owner.trim().toLowerCase();
export function valideerSamAdres(adres) {
    try {
        const url = new URL(adres.trim().includes("://") ? adres.trim() : "https://" + adres.trim());
        if (url.protocol !== "https:" || !url.hostname.endsWith(".ts.net") || url.hostname.length > 253 || url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/")
            return null;
        return url.origin;
    }
    catch {
        return null;
    }
}
export function valideerSamKoppeling(adres, code) {
    const origin = valideerSamAdres(adres);
    return origin && /^[-\w]{43}$/.test(code.trim()) ? { adres: origin, code: code.trim() } : null;
}
function isCrossOrigin(origin) { return typeof location !== "undefined" && location.origin !== origin; }
export function privateHealthInit(origin, timeout = 5000) {
    const init = { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(timeout) };
    if (isCrossOrigin(origin)) {
        try {
            // Standards-based LNA opt-in: unsupported browsers may ignore the new
            // dictionary member. Detect Request.targetAddressSpace without guessing
            // from UA, and never retry a denied permission with a different address.
            const request = new Request(origin + "/sam/health", { ...init, targetAddressSpace: "local" });
            if (request.targetAddressSpace === "local")
                init.targetAddressSpace = "local";
        }
        catch { /* Older WebKit: keep the ordinary secure HTTPS request. */ }
    }
    return init;
}
async function localPermission() {
    try {
        const p = await navigator.permissions?.query({ name: "local-network" });
        return p?.state ?? "niet beschikbaar";
    }
    catch {
        return "niet beschikbaar";
    }
}
function permissionLabel(state) { return { granted: "toegestaan", denied: "geweigerd", prompt: "vragen" }[state] ?? state; }
/** An explicit private transport test. No mic, token or authenticated WebSocket
 * message: the Mac never opens a Phonic session on this path. */
export async function testSamPriveverbinding(adres) {
    const origin = valideerSamAdres(adres);
    if (!origin)
        return "Vul eerst het privé-HTTPS-adres (.ts.net) in.";
    // Sequential requests: Safari can fail a WS upgrade while an HTTP request
    // to the same host is in progress. A GET also lets the browser ask for any
    // per-site local-network permission before attempting the socket.
    const before = localPermission();
    const opts = privateHealthInit(origin, 20000);
    const health = await fetch(origin + "/sam/health", opts).then(r => `HTTPS: HTTP ${r.status}${r.ok ? " (Mac bereikbaar)" : " (Mac bereikbaar, toegang geweigerd)"}`).catch(() => "HTTPS: geen antwoord vanuit deze browser");
    const after = await localPermission();
    if (after === "denied")
        return `Lokale netwerktoegang: geweigerd · ${health}. Geen gesprek gestart.`;
    const ws = await new Promise(resolve => {
        let ws = null;
        let done = false;
        let timer = 0;
        const finish = (s) => { if (done)
            return; done = true; clearTimeout(timer); try {
            ws?.close();
        }
        catch { } resolve(s); };
        try {
            ws = new WebSocket(origin.replace(/^https:/, "wss:") + "/sam/ws");
            ws.onopen = () => finish("WebSocket: verbonden (101)");
            ws.onerror = () => finish("WebSocket: geweigerd of geblokkeerd");
            ws.onclose = () => finish("WebSocket: gesloten vóór verbinding");
            timer = window.setTimeout(() => finish("WebSocket: geen antwoord"), 5000);
        }
        catch {
            finish("WebSocket: kon niet starten");
        }
    });
    return `${health} · ${ws}. Lokale netwerktoegang: ${permissionLabel(await before)} → ${permissionLabel(after)} (${opts.targetAddressSpace === "local" ? "expliciet verzoek" : "standaard HTTPS"}). Geen gesprek gestart.`;
}
export function leesSamKoppeling(owner) {
    if (!owner)
        return null;
    try {
        const p = JSON.parse(localStorage.getItem(key(owner)) ?? "null");
        return p ? valideerSamKoppeling(String(p.adres), String(p.code)) : null;
    }
    catch {
        return null;
    }
}
export function bewaarSamKoppeling(owner, k) {
    if (!owner)
        throw Error("Geen Focus-account.");
    if (k)
        localStorage.setItem(key(owner), JSON.stringify(k));
    else
        localStorage.removeItem(key(owner));
}
// Direct, user-initiated iOS call. Transport is an authenticated private TLS
// socket to the Mac. No Phonic key, audio, transcript or memory via Vercel.
export function startMobieleSam(k, signal, onFase, onMeter, privateSession = false) {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
        onFase("error", "Microfoon of Web Audio is niet beschikbaar in deze browser.");
        return { stop() { }, mute() { } };
    }
    let audio;
    try {
        audio = new AudioContext();
    }
    catch {
        onFase("error", "Audio kon niet starten op de iPhone.");
        return { stop() { }, mute() { } };
    }
    const speaker = audio.createGain(), meter = audio.createAnalyser();
    speaker.connect(meter);
    meter.connect(audio.destination);
    meter.fftSize = 256;
    // Resume synchronously from the tap to satisfy iOS autoplay restrictions.
    const resume = audio.resume();
    let stopped = false, ended = false, ready = false, muted = false, authenticated = false, stream = null, worklet = null;
    let next = 0, raf = 0, finishTimer = 0, connectTimer = 0;
    let nextPhase = "listening";
    const sources = new Set();
    const socketUrl = k.adres.replace(/^https:/, "wss:") + "/sam/ws";
    let socket = null;
    const clearPlayback = () => { for (const s of sources) {
        try {
            s.stop();
        }
        catch { }
    } sources.clear(); next = 0; onMeter(-160, -160); };
    const cleanup = (preservePlayback = false) => {
        if (stopped)
            return;
        stopped = true;
        ready = false;
        clearTimeout(connectTimer);
        clearTimeout(finishTimer);
        cancelAnimationFrame(raf);
        signal.removeEventListener("abort", stop);
        try {
            if (socket?.readyState === WebSocket.OPEN)
                socket.send(JSON.stringify({ type: "stop" }));
            socket?.close();
        }
        catch { }
        stream?.getTracks().forEach(t => t.stop());
        worklet?.disconnect();
        worklet = null;
        if (!preservePlayback)
            clearPlayback();
        void audio.close().catch(() => { });
    };
    const stop = () => cleanup();
    const fail = (message) => { if (stopped)
        return; onFase("error", message); cleanup(); };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) {
        cleanup();
        return { stop, mute() { } };
    }
    onFase("connecting", "Verbinding maken…");
    const authIfReady = () => { if (!stopped && !authenticated && socket?.readyState === WebSocket.OPEN && worklet) {
        authenticated = true;
        socket.send(JSON.stringify(privateSession && k.adres === location.origin ? { type: "auth_private" } : { type: "auth", token: k.code }));
    } };
    let opened = false, verifiedHealth = false;
    const transportError = () => {
        if (stopped)
            return;
        if (opened) {
            fail("De privéverbinding was geopend, maar werd onderbroken.");
            return;
        }
        fail(verifiedHealth ? "Mac bereikbaar, maar WebSocket wordt geweigerd." : "De browser kan de privéverbinding niet openen. Test de privéverbinding hieronder en controleer de lokale-netwerktoestemming in Safari.");
    };
    connectTimer = window.setTimeout(() => fail("De privéverbinding reageert niet. Controleer Tailscale en Focus."), 30000);
    const buffer = new Float32Array(meter.fftSize);
    const measure = () => { if (stopped)
        return; meter.getFloatTimeDomainData(buffer); let sum = 0, peak = 0; for (const x of buffer) {
        sum += x * x;
        peak = Math.max(peak, Math.abs(x));
    } onMeter(20 * Math.log10(Math.max(1e-8, Math.sqrt(sum / buffer.length))), 20 * Math.log10(Math.max(1e-8, peak))); raf = requestAnimationFrame(measure); };
    raf = requestAnimationFrame(measure);
    const play = (data) => {
        if (stopped || ended || data.byteLength % 2 || data.byteLength > 500000)
            return;
        const pcm = new DataView(data), b = audio.createBuffer(1, data.byteLength / 2, 24000), out = b.getChannelData(0);
        for (let i = 0; i < out.length; i++)
            out[i] = pcm.getInt16(i * 2, true) / 32768;
        const at = Math.max(audio.currentTime + .035, next);
        if (at - audio.currentTime > 4) {
            fail("De audioverbinding is te traag.");
            return;
        }
        const s = audio.createBufferSource();
        s.buffer = b;
        s.connect(speaker);
        sources.add(s);
        s.onended = () => { sources.delete(s); s.disconnect(); if (!sources.size && !stopped && !ended)
            onFase(nextPhase); };
        s.start(at);
        next = at + b.duration;
        onFase("speaking");
    };
    const finish = (message) => {
        if (stopped || ended)
            return;
        ended = true;
        ready = false;
        stream?.getTracks().forEach(t => t.stop());
        const delay = Math.max(0, Math.min(4500, (next - audio.currentTime) * 1000 + 60));
        finishTimer = window.setTimeout(() => { if (!stopped) {
            onFase(message ? "error" : "ended", message);
            cleanup();
        } }, delay);
    };
    const onMessage = (e) => {
        if (stopped || ended)
            return;
        if (e.data instanceof ArrayBuffer) {
            play(e.data);
            return;
        }
        if (typeof e.data !== "string")
            return;
        try {
            const v = JSON.parse(e.data);
            if (v.type === "error") {
                fail(typeof v.message === "string" ? v.message : "De koppeling is geweigerd.");
                return;
            }
            if (v.type === "remote_interrupt") {
                nextPhase = "listening";
                clearPlayback();
                onFase("listening");
                return;
            }
            if (v.type === "ended") {
                finish(v.message || undefined);
                return;
            }
            if (v.type === "state") {
                if (v.active === false) {
                    finish(v.message || undefined);
                    return;
                }
                if (v.state === "listening" || v.state === "thinking" || v.state === "speaking") {
                    if (!ready) {
                        ready = true;
                        clearTimeout(connectTimer);
                        worklet?.port.postMessage({ type: "active", value: true });
                    }
                    nextPhase = v.state;
                    onFase(sources.size && v.state === "listening" ? "speaking" : v.state, typeof v.message === "string" ? v.message : undefined);
                }
                else if (v.state === "connecting")
                    onFase("connecting");
            }
        }
        catch {
            fail("Onbekend antwoord van de Mac.");
        }
    };
    const openTransport = () => {
        if (stopped)
            return;
        try {
            socket = new WebSocket(socketUrl);
            socket.binaryType = "arraybuffer";
            socket.onopen = () => { opened = true; authIfReady(); };
            socket.onerror = transportError;
            socket.onclose = () => { if (!stopped && !ended)
                fail("Verbinding met de Mac verbroken."); };
            socket.onmessage = onMessage;
        }
        catch {
            fail("Controleer het privé-adres van de Mac.");
        }
    };
    if (isCrossOrigin(k.adres)) {
        // Begin under the original user gesture. The browser may show its own
        // per-site local network permission prompt; no mic/audio/auth leaves here.
        const opts = privateHealthInit(k.adres, 20000);
        void fetch(k.adres + "/sam/health", opts).then(r => {
            if (stopped)
                return;
            if (!r.ok) {
                fail("Mac bereikbaar, maar privétoegang geweigerd. Controleer de Tailscale-identiteit.");
                return;
            }
            verifiedHealth = true;
            openTransport();
        }).catch(async () => {
            if (stopped)
                return;
            if (await localPermission() === "denied") {
                fail("Safari weigert Focus toegang tot het lokale netwerk. Geef alleen Focus toestemming als Safari daarom vraagt.");
                return;
            }
            // Older browsers can support WSS while rejecting an ordinary CORS GET.
            // Try the same secure socket once, never a public relay or address change.
            openTransport();
        });
    }
    else
        openTransport();
    // Only authenticate/start the paid session after mic permission and the
    // worklet are ready; permission/transport starts from the original tap.
    if (!audio.audioWorklet) {
        fail("AudioWorklet is niet beschikbaar in deze browser.");
        return { stop, mute() { } };
    }
    void Promise.all([resume, navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }).then(s => {
            if (stopped) {
                s.getTracks().forEach(t => t.stop());
                throw Error("Geannuleerd");
            }
            stream = s;
            return s;
        }), audio.audioWorklet.addModule("/phonic-mobile-pcm.js")]).then(() => {
        if (stopped || !stream)
            return;
        const source = audio.createMediaStreamSource(stream);
        worklet = new AudioWorkletNode(audio, "focus-sam-pcm", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        const silence = audio.createGain();
        silence.gain.value = 0;
        source.connect(worklet);
        worklet.connect(silence);
        silence.connect(audio.destination);
        worklet.port.onmessage = e => { if (!ready || stopped || !socket || socket.readyState !== WebSocket.OPEN || !(e.data instanceof ArrayBuffer) || e.data.byteLength !== 640)
            return; if (socket.bufferedAmount > 640 * 50) {
            fail("De privéverbinding is te traag.");
            return;
        } socket.send(e.data); };
        authIfReady();
    }).catch(e => { if (!stopped)
        fail(e?.name === "NotAllowedError" ? "Geef Focus microfoontoegang om te bellen." : "Audio kon niet starten op de iPhone."); });
    return { stop, mute(value) { muted = value; worklet?.port.postMessage({ type: "mute", value: muted }); } };
}
