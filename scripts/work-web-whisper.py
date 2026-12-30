"""Focus work-web Dutch offline STT. PCM16 16 kHz mono on stdin; JSON on stdout.
No device access, file output, service SDK or online model name.
"""
import contextlib
import json
import pathlib
import sys

import numpy as np
import mlx_whisper

MAX_PCM = 480_000
MODEL_REVISION = "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb"


def main():
    if len(sys.argv) != 2:
        return 2
    model = pathlib.Path(sys.argv[1])
    # The Rust caller supplies only the fixed verified local snapshot. Fail
    # closed rather than let the downstream library interpret a repo ID.
    if not model.is_absolute() or model.name != MODEL_REVISION or not model.is_dir():
        return 2
    if not (model / "config.json").is_file() or not (model / "weights.safetensors").is_file():
        return 2
    data = sys.stdin.buffer.read(MAX_PCM + 1)
    if not 3200 <= len(data) <= MAX_PCM or len(data) % 2:
        return 2
    audio = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768
    if not np.all(np.isfinite(audio)) or float(np.max(np.abs(audio))) < 0.004 or float(np.sqrt(np.mean(audio * audio))) < 0.001:
        return 2
    with contextlib.redirect_stdout(sys.stderr):
        result = mlx_whisper.transcribe(
            audio, path_or_hf_repo=str(model), language="nl", task="transcribe",
            temperature=0.0, condition_on_previous_text=False, verbose=None,
            no_speech_threshold=0.6, compression_ratio_threshold=2.4,
            word_timestamps=False, fp16=True,
        )
    text = result.get("text", "").strip()
    if not text or len(text.encode("utf-16-le")) // 2 > 2400:
        return 2
    sys.stdout.write(json.dumps({"tekst": text}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
