#!/bin/sh
set -eu

export AI_PROVIDER=ollama
export OLLAMA_MODEL="${OLLAMA_MODEL:-qwen3-vl:2b}"
export OLLAMA_BASE_URL="${OLLAMA_BASE_URL:-http://127.0.0.1:11434}"
export OLLAMA_MODELS="${OLLAMA_MODELS:-/var/data/ollama}"
export DATABASE_PATH="${DATABASE_PATH:-/var/data/Ai-Database.db}"
export OLLAMA_HOST=127.0.0.1:11434

mkdir -p "$OLLAMA_MODELS" "$(dirname "$DATABASE_PATH")"
if [ ! -f "$DATABASE_PATH" ] && [ -f /app/Ai-Database.db ]; then
    cp /app/Ai-Database.db "$DATABASE_PATH"
fi
if [ ! -f "$DATABASE_PATH" ]; then
    echo "Database file not found at $DATABASE_PATH or /app/Ai-Database.db." >&2
    exit 1
fi

ollama serve &
OLLAMA_PID=$!
APP_PID=
PULL_PID=

cleanup() {
    if [ -n "$APP_PID" ]; then
        kill "$APP_PID" 2>/dev/null || true
    fi
    if [ -n "$PULL_PID" ]; then
        kill "$PULL_PID" 2>/dev/null || true
    fi
    kill "$OLLAMA_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

until curl --fail --silent http://127.0.0.1:11434/api/tags >/dev/null; do
    if ! kill -0 "$OLLAMA_PID" 2>/dev/null; then
        echo "Ollama failed to start." >&2
        exit 1
    fi
    sleep 2
done

ollama pull "$OLLAMA_MODEL" &
PULL_PID=$!
node server.js &
APP_PID=$!

wait "$PULL_PID"
PULL_PID=
wait "$APP_PID"
