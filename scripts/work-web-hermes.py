"""One read-only local Hermes turn, without starting its CLI session gateway.
Fixed installed source + committed venv; finite UTF-8 prompt on stdin;
compatible final result JSON on stdout. Caller owns disposable HERMES_HOME.
"""
import contextlib
import json
import pathlib
import socket
import sys

# Defense in depth for the trusted local library: this turn must use only the
# fixed loopback Ollama endpoint, never a provider discovered from a credential,
# a session gateway, external DNS, a tool or a background service.
_original_connect = socket.socket.connect
_original_connect_ex = socket.socket.connect_ex
_original_getaddrinfo = socket.getaddrinfo
_original_sendto = socket.socket.sendto


def _allowed(address):
    return isinstance(address, tuple) and len(address) == 2 and address[0] in ("127.0.0.1", b"127.0.0.1") and address[1] == 11434


def _connect(self, address):
    if not _allowed(address):
        raise OSError("Focus read-only worker: only local Ollama is allowed")
    return _original_connect(self, address)


def _connect_ex(self, address):
    if not _allowed(address):
        raise OSError("Focus read-only worker: only local Ollama is allowed")
    return _original_connect_ex(self, address)


def _getaddrinfo(host, port, *args, **kwargs):
    if not _allowed((host, port)):
        raise OSError("Focus read-only worker: no external DNS")
    return _original_getaddrinfo(host, port, *args, **kwargs)


def _sendto(self, *args, **kwargs):
    raise OSError("Focus read-only worker: UDP disabled")


def main():
    if len(sys.argv) != 2:
        return 2
    root = pathlib.Path(sys.argv[1])
    if not root.is_absolute() or not (root / "run_agent.py").is_file():
        return 2
    prompt_bytes = sys.stdin.buffer.read(350_001)
    if not prompt_bytes or len(prompt_bytes) > 350_000:
        return 2
    prompt = prompt_bytes.decode("utf-8", errors="strict")
    sys.path.insert(0, str(root))
    socket.socket.connect = _connect
    socket.socket.connect_ex = _connect_ex
    socket.getaddrinfo = _getaddrinfo
    socket.socket.sendto = _sendto
    with contextlib.redirect_stdout(sys.stderr):
        import hermes_bootstrap  # noqa: F401; named state prevents dependency bootstrap
        from run_agent import AIAgent

        agent = AIAgent(
            base_url="http://127.0.0.1:11434/v1", api_key="local-only",
            provider="ollama", requested_provider="ollama", api_mode="chat_completions",
            model="qwen3.5:9b", max_iterations=2, run_budget_seconds=55,
            max_tokens=256, reasoning_config={"enabled": False, "effort": "none"},
            request_overrides={"extra_body": {"think": False, "keep_alive": 90}},
            enabled_toolsets=["no_mcp"],
            disabled_toolsets=["memory", "terminal", "file", "web", "search", "browser", "vision",
                               "image_gen", "computer_use", "code_execution", "delegation", "connections",
                               "cronjob", "skills", "tts", "kanban", "session_search", "context_engine"],
            save_trajectories=False, quiet_mode=True, skip_context_files=True,
            load_soul_identity=False, skip_memory=True, skip_background_review=True,
            checkpoints_enabled=False, side_agent=True, fallback_model=None,
            platform="cli", cwd=str(pathlib.Path.cwd()),
        )
        try:
            # Hermes can synthesize tools from its registry; fail closed if an
            # installed version ever surfaces anything despite the empty set.
            if agent.tools or agent.valid_tool_names:
                raise RuntimeError("Unexpected tool surface in read-only worker")
            if agent.provider != "ollama" or agent.base_url.rstrip("/") != "http://127.0.0.1:11434/v1":
                raise RuntimeError("Unexpected model provider")
            # Private ephemeral home is a second boundary; suppress persistence
            # and recall on the direct agent even inside this disposable folder.
            agent._persist_disabled = True
            result = agent.run_conversation(prompt, conversation_history=[])
            if result.get("failed") or result.get("partial") or result.get("interrupted") or result.get("completed") is False:
                return 2
            if any(m.get("role") == "tool" or m.get("tool_calls") for m in result.get("messages", []) if isinstance(m, dict)):
                return 2
            text = result.get("final_response")
            if not isinstance(text, str) or not text.strip() or len(text.strip().encode("utf-16-le")) // 2 > 4000:
                return 2
        finally:
            agent.close()
    print(json.dumps({"type": "result", "exit_code": 0, "text": text.strip()}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
