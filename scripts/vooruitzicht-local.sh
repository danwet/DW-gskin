#!/bin/sh
set -eu
cd "$HOME/Library/Application Support/Gskin/AI"
case "${1:-}" in
  llama)
    exec ./llama-b13171/llama-server -m "$PWD/qwen.gguf" --alias qwen2.5:3b \
      --offline --host 127.0.0.1 --port 8081 --no-webui --ctx-size 4096 --parallel 1 \
      --cors-origins http://localhost:3000,http://127.0.0.1:3000
    ;;
  mlx)
    export HF_HUB_OFFLINE=1
    exec ./mlx-env/bin/mlx_lm.server --model "$PWD/qwen-mlx" --host 127.0.0.1 --port 8082 \
      --allowed-origins http://localhost:3000,http://127.0.0.1:3000
    ;;
  ollama)
    export OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11434
    exec ./ollama serve
    ;;
  *) echo "Gebruik: sh scripts/vooruitzicht-local.sh llama|mlx|ollama" >&2; exit 1 ;;
esac
