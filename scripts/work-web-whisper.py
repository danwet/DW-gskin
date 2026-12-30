"""Focus work-web Dutch offline STT. PCM16 16 kHz mono; JSON response.
Worker mode retains only the pinned model, never a microphone or recording.
"""
import contextlib
import json
import pathlib
import struct
import sys

import numpy as np
import mlx_whisper

MAX_PCM = 480_000
MODEL_REVISION = "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb"


def recognize(data, model):
    if not 3200 <= len(data) <= MAX_PCM or len(data) % 2:
        return None
    audio = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768
    if not np.all(np.isfinite(audio)) or float(np.max(np.abs(audio))) < 0.004 or float(np.sqrt(np.mean(audio * audio))) < 0.001:
        return None
    with contextlib.redirect_stdout(sys.stderr):
        result = mlx_whisper.transcribe(
            audio, path_or_hf_repo=str(model), language="nl", task="transcribe",
            temperature=0.0, condition_on_previous_text=False, verbose=None,
            no_speech_threshold=0.6, compression_ratio_threshold=2.4,
            word_timestamps=False, fp16=True,
        )
    text = result.get("text", "").strip()
    return text if text and len(text.encode("utf-16-le")) // 2 <= 2400 else None


def frame(value):
    data = json.dumps(value, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(data)) + data)
    sys.stdout.buffer.flush()


def worker(model):
    import mlx.core as mx
    from mlx_whisper.transcribe import ModelHolder
    with contextlib.redirect_stdout(sys.stderr):
        ModelHolder.get_model(str(model), mx.float16)
    frame({"ready": True})
    while True:
        header = sys.stdin.buffer.read(4)
        if not header:
            return 0
        if len(header) != 4:
            return 2
        n = struct.unpack("<I", header)[0]
        if n < 3200 or n > MAX_PCM or n % 2:
            return 2
        data = sys.stdin.buffer.read(n)
        if len(data) != n:
            return 2
        text = recognize(data, model)
        del data
        mx.clear_cache()
        frame({"tekst": text})
        del text


def main():
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--worker"):
        return 2
    model = pathlib.Path(sys.argv[1])
    if not model.is_absolute() or model.name != MODEL_REVISION or not model.is_dir():
        return 2
    if not (model / "config.json").is_file() or not (model / "weights.safetensors").is_file():
        return 2
    if len(sys.argv) == 3:
        return worker(model)
    text = recognize(sys.stdin.buffer.read(MAX_PCM + 1), model)
    if not text:
        return 2
    sys.stdout.write(json.dumps({"tekst": text}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
