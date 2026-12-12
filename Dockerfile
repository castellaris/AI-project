FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl zstd \
    && curl -fsSL https://ollama.com/install.sh | sh \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .
RUN chmod +x ./start-hosted.sh

ENV AI_PROVIDER=ollama \
    OLLAMA_MODEL=qwen3-vl:2b \
    OLLAMA_BASE_URL=http://127.0.0.1:11434 \
    OLLAMA_MODELS=/var/data/ollama \
    DATABASE_PATH=/var/data/Ai-Database.db

EXPOSE 10000
CMD ["./start-hosted.sh"]
