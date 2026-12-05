# API + code runner image (Render, or any container host).
# Includes the compilers/runtimes candidates can use: Python 3, Node.js, C++17, Java 17.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 g++ openjdk-17-jdk-headless \
 && rm -rf /var/lib/apt/lists/*

# Candidate code runs as this user: it can't read /data (database) or the
# server's environment, and is capped at EXEC_MAX_PROCS processes.
RUN useradd --system --no-create-home --uid 10001 --shell /usr/sbin/nologin runner \
 && mkdir -p /data && chmod 700 /data

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public

ENV NODE_ENV=production \
    PORT=10000 \
    DATA_DIR=/data \
    EXEC_UID=10001 \
    EXEC_GID=10001 \
    EXEC_MAX_PROCS=256 \
    EXEC_CONCURRENCY=2

EXPOSE 10000
# Runs as root so it can drop candidate processes to the runner user.
CMD ["node", "server/index.js"]
