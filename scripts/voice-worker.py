"""Persistent Gskin voice worker. JSON-regels + binaire WAV-frames op stdin/stdout."""
import contextlib
import io
import json
import os
import queue
import re
import sys
import threading
import wave
from pathlib import Path

import numpy as np

ENGINE = os.environ.get("GSIN_ENGINE", "v3")
REFERENCE = os.environ["GSIN_REFERENCE_WAV"]


def compacte_stiltes(audio, rate):
    if not len(audio):
        return np.empty(0, dtype=np.float32)
    frame = max(1, round(rate * .02))
    padded = np.pad(audio, (0, (-len(audio)) % frame))
    rms = np.sqrt(np.mean(padded.reshape(-1, frame) ** 2, axis=1))
    hoorbaar = np.flatnonzero(rms > max(.003, float(rms.max()) * .015))
    if not len(hoorbaar):
        return np.empty(0, dtype=np.float32)
    stukken = []
    begin = max(0, (hoorbaar[0] - 3) * frame)
    for links, rechts in zip(hoorbaar[:-1], hoorbaar[1:]):
        if rechts - links > 60:
            stukken.append(audio[begin:(links + 4) * frame])
            stukken.append(np.zeros(round(rate * .35), dtype=np.float32))
            begin = (rechts - 3) * frame
    stukken.append(audio[begin:min(len(audio), (hoorbaar[-1] + 4) * frame)])
    return np.concatenate(stukken)


def tekstsegmenten(tekst):
    for zin in re.split(r"(?<=[.!?…])\s+|\n+", tekst.strip()):
        for index, deel in enumerate(re.split(r"(?<=,)\s+(?=(?:dus|maar|want|en|terwijl|omdat|zodat)\b)", zin, flags=re.IGNORECASE)):
            if deel.strip():
                yield deel.strip(), index > 0


def emit(waarde):
    sys.stdout.write(json.dumps(waarde, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class Worker:
    def __init__(self):
        self.model = None
        self.conditionals = {}
        self.cancelled = set()
        self.aanvragen = queue.Queue()
        self.lezer_actief = True

    def load(self):
        if ENGINE == "v2":
            from chatterbox.mtl_tts_mlx import ChatterboxMultilingualTTSMLX
            with contextlib.redirect_stdout(sys.stderr):
                self.model = ChatterboxMultilingualTTSMLX.from_pretrained(device="mps")
        else:
            from mlx_audio.tts.utils import load_model
            with contextlib.redirect_stdout(sys.stderr):
                self.model = load_model("mlx-community/chatterbox-multilingual-v3")
        stem_json = os.environ.get("GSIN_STEM_JSON")
        if stem_json:
            self.conds(float(json.loads(stem_json).get("expressie", .5)))

    def conds(self, expressie):
        sleutel = round(float(expressie), 4)
        if sleutel not in self.conditionals:
            with contextlib.redirect_stdout(sys.stderr):
                if ENGINE == "v2":
                    self.conditionals[sleutel] = self.model.prepare_conditionals(REFERENCE, exaggeration=sleutel)
                else:
                    self.conditionals[sleutel] = self.model.prepare_conditionals(REFERENCE, 24000, sleutel)
        return self.conditionals[sleutel]

    def lees(self):
        for regel in sys.stdin:
            try:
                req = json.loads(regel)
                if req.get("type") == "cancel":
                    self.cancelled.add(req.get("id", ""))
                else:
                    self.aanvragen.put(req)
            except Exception:
                continue
        self.lezer_actief = False
        self.aanvragen.put(None)

    def genereer_segment(self, zin, stem):
        zin = re.sub(r"\bdeep[ -]?seek\b", "diep-siek", zin, flags=re.IGNORECASE)
        if ENGINE == "v2":
            with contextlib.redirect_stdout(sys.stderr):
                wav = self.model.generate(
                    normaliseer_tts_tekst(zin), language_id="nl",
                    exaggeration=float(stem["expressie"]), cfg_weight=float(stem["cfg"]),
                    temperature=float(stem["temperatuur"]), repetition_penalty=float(stem.get("herhalingsstraf", 1.2)),
                    min_p=float(stem.get("minP", .05)), top_p=float(stem.get("topP", 1.0)),
                    seed=int(stem["seed"]), max_new_tokens=1000, watermark=False,
                )
            arr = wav.detach().cpu().numpy() if hasattr(wav, "detach") else np.asarray(wav)
            return np.asarray(arr, dtype=np.float32).reshape(-1)
        import mlx.core as mx
        mx.random.seed(int(stem["seed"]))
        delen = []
        with contextlib.redirect_stdout(sys.stderr):
            for result in self.model.generate(
                text=zin, conds=self.conds(float(stem["expressie"])), lang_code="nl",
                exaggeration=float(stem["expressie"]), cfg_weight=float(stem["cfg"]),
                temperature=float(stem["temperatuur"]), repetition_penalty=float(stem.get("herhalingsstraf", 1.2)),
                min_p=float(stem.get("minP", .05)), top_p=float(stem.get("topP", 1.0)), max_new_tokens=1000,
            ):
                mx.eval(result.audio)
                delen.append(np.asarray(result.audio).reshape(-1))
        return np.concatenate(delen) if delen else np.empty(0, dtype=np.float32)

    def synthesize(self, req):
        ident = req["id"]
        stem = req["stem"]
        try:
            conds = self.conds(float(stem["expressie"]))
            chunks = []
            rate = 24000
            for zin, korte_pauze in tekstsegmenten(normaliseer_spraakwaarden(req["tekst"])):
                if ident in self.cancelled:
                    self.cancelled.discard(ident)
                    emit({"type": "cancelled", "id": ident})
                    return
                if chunks:
                    pauze = min(float(stem["pauze"]), .2) if korte_pauze else float(stem["pauze"])
                    chunks.append(np.zeros(round(rate * pauze), dtype=np.float32))
                audio = self.genereer_segment(zin, stem)
                if not len(audio):
                    raise RuntimeError("Het model gaf een stil segment terug.")
                audio = compacte_stiltes(audio, rate)
                chunks.append(audio)
                if ident in self.cancelled:
                    self.cancelled.discard(ident)
                    emit({"type": "cancelled", "id": ident})
                    return
            if not chunks:
                raise RuntimeError("Geen tekst om uit te spreken.")
            pcm = (np.clip(np.concatenate(chunks), -1, 1) * 32767).astype("<i2")
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(rate)
                wav.writeframes(pcm.tobytes())
            audio_bytes = output.getvalue()
            emit({"type": "audio", "id": ident, "length": len(audio_bytes)})
            sys.stdout.buffer.write(audio_bytes)
            sys.stdout.buffer.write(b"\n")
            sys.stdout.buffer.flush()
        except Exception as error:
            emit({"type": "error", "id": ident, "error": str(error) or "Sam kon geen spraak genereren."})

    def run(self):
        threading.Thread(target=self.lees, daemon=True).start()
        while True:
            req = self.aanvragen.get()
            if req is None:
                return
            if req.get("type") == "synthesize":
                if req.get("id") in self.cancelled:
                    self.cancelled.discard(req["id"])
                    emit({"type": "cancelled", "id": req["id"]})
                    continue
                self.synthesize(req)
                if ENGINE == "v3":
                    import mlx.core as mx
                    mx.clear_cache()
                req = None


def main():
    worker = Worker()
    try:
        worker.load()
    except Exception as error:
        emit({"type": "startup_error", "error": str(error)})
        return
    emit({"type": "ready", "engine": ENGINE})
    worker.run()


if __name__ == "__main__":
    main()
