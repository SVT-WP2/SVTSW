# svt-supervisor: the NestJS service that decides when each test runs, one queue per test setup (#471).
#
# One image with Node 22 only: no Python and no tool. The Supervisor never talks to a tool; the agent of a test setup
# (TestProcessingAgent/Dockerfile) runs the tests. It keeps nothing on a disk either (the queue is in the DB, through the
# DB agent), so the image has no volume.
#
# Build context is the repository root, not this folder: the app compiles ../Shared/svt-ts-types through the aliases
# of its tsconfig.json. Dockerfile.dockerignore next to this file limits the context to SVTSupervisor/ (without tests,
# docs, scripts and .env files) and Shared/svt-ts-types/.
#
#   docker build -f SVTSupervisor/Dockerfile -t svt-supervisor .
#
# Configuration comes from the SVT_SUPERVISOR_* environment variables only (the committed .env.* files are not in the
# build context): SVTSupervisor/README.md, "Configuration", and SVTSupervisor/docs/runtime-and-deployment.md. A
# container needs only SVT_SUPERVISOR_KAFKA_BROKER.

# ---- Stage 1: build the Supervisor ----
FROM node:22-bookworm-slim AS build

WORKDIR /app/SVTSupervisor

COPY SVTSupervisor/package.json SVTSupervisor/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY SVTSupervisor/ ./
COPY Shared/svt-ts-types/ ../Shared/svt-ts-types/

# The production bundle (Nest CLI, webpack): dist/main.js, with ../Shared/svt-ts-types inside and every npm package
# left external.
RUN npm run build

# The runtime packages, from the app's own lockfile.
WORKDIR /app/runtime
RUN cp ../SVTSupervisor/package.json ../SVTSupervisor/package-lock.json ./ \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# ---- Stage 2: runtime ----
FROM node:22-bookworm-slim

WORKDIR /app

COPY --from=build /app/runtime/node_modules ./node_modules
COPY --from=build /app/SVTSupervisor/dist ./

ENV NODE_ENV=production
ENV SVT_SUPERVISOR_HTTP_PORT=7698
ARG APP_VERSION=unknown
ENV APP_VERSION=$APP_VERSION

EXPOSE ${SVT_SUPERVISOR_HTTP_PORT}

# GET /health: the broker answers (the DB agent and the agents of the test setups are not part of it; a standby instance
# is healthy too). node with fetch, so that the image needs no other program for it. The Supervisor answers /health
# once it has made its topics, a few seconds after its start.
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=30s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.SVT_SUPERVISOR_HTTP_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Not root: the user node of the Node image (uid and gid 1000). /app cannot be written by it.
USER node

# node is PID 1 and gets SIGTERM directly (enableShutdownHooks): no npm and no shell in between. A stop takes 5 to 10 s
# (more with requests in flight): it waits for the fetch of each of its consumers and sends a last state event. The
# services have stop_grace_period: 30s, and a container started by hand is stopped with docker stop -t 30. It starts no
# child process, so it needs no init process.
CMD ["node", "main.js"]
