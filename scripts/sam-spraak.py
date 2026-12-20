"""Local Sam synthesis. Input JSON on stdin; PCM WAV on stdout."""
import contextlib
import io
import json
import re
import sys
import wave
from pathlib import Path

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model


def compacte_stiltes(audio, rate):
    """Trim model-generated silent tails and unusually long internal gaps."""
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
    # Langere samengestelde zinnen geven soms een voortijdige einde-token.
    # Geef ook het vervolg na de komma aan het model als eigen segment.
    for zin in re.split(r"(?<=[.!?…])\s+|\n+", tekst.strip()):
        for index, deel in enumerate(re.split(r"(?<=,)\s+(?=(?:dus|maar|want|en|terwijl|omdat|zodat)\b)", zin, flags=re.IGNORECASE)):
            if deel.strip():
                yield deel.strip(), index > 0


def main():
    request = json.load(sys.stdin)
    settings = request["stem"]
    with contextlib.redirect_stdout(sys.stderr):
        model = load_model("mlx-community/chatterbox-multilingual-v3")
        mx.random.seed(settings["seed"])
        conds = model.prepare_conditionals(str(Path("reference.wav").resolve()), 24000, settings["expressie"])
        chunks = []
        rate = 24000
        for sentence, korte_pauze in tekstsegmenten(request["tekst"]):
            if chunks:
                pauze = min(settings["pauze"], .2) if korte_pauze else settings["pauze"]
                chunks.append(np.zeros(round(rate * pauze), dtype=np.float32))
            segment = []
            for result in model.generate(
                text=sentence, conds=conds, lang_code="nl",
                exaggeration=settings["expressie"], cfg_weight=settings["cfg"],
                temperature=settings["temperatuur"], repetition_penalty=settings.get("herhalingsstraf", 1.2),
                min_p=settings.get("minP", .05), top_p=settings.get("topP", 1.0), max_new_tokens=1000,
            ):
                mx.eval(result.audio)
                segment.append(np.asarray(result.audio).reshape(-1))
                rate = result.sample_rate
            audio = compacte_stiltes(np.concatenate(segment), rate) if segment else np.empty(0)
            if not len(audio):
                raise RuntimeError("Het model gaf een stil segment terug.")
            chunks.append(audio)
        pcm = (np.clip(np.concatenate(chunks), -1, 1) * 32767).astype("<i2")
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(pcm.tobytes())
    sys.stdout.buffer.write(output.getvalue())


if __name__ == "__main__":
    main()
