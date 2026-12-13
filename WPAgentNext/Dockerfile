# svt-wp-agent-next: the NestJS agent of one wafer prober (#425), with the WP tool that it runs as a child process.
#
# One image with Node 22 and Python 3.12 (A17 of Documentation/decisions/2026-11-wp-agent-next-poc.md): the agent,
# WPTool/ and Shared/svt-wp-core, installed from this repository.
#
# Build context is the repository root, not this folder: the app compiles ../Shared/svt-ts-types through the aliases
# of its tsconfig.json, and the tool is installed from WPTool/ and Shared/svt-wp-core/. Dockerfile.dockerignore next
# to this file limits the context to those four folders (without tests, docs and .env files).
#
#   docker build -f WPAgentNext/Dockerfile -t svt-wp-agent-next .
#
# Configuration comes from the SVT_WP_AGENT_NEXT_* environment variables only (the committed .env.* files are not in
# the build context): WPAgentNext/README.md, "Configuration", and WPAgentNext/docs/runtime-and-deployment.md.
#
#   the agent:      the default command (node main.js)
#   the mock agent: docker run ... svt-wp-agent-next node main.mock.js

# ---- Stage 1: build the agent ----
FROM node:22-bookworm-slim AS build

WORKDIR /app/WPAgentNext

COPY WPAgentNext/package.json WPAgentNext/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY WPAgentNext/ ./
COPY Shared/svt-ts-types/ ../Shared/svt-ts-types/

# Production bundles (Nest CLI, webpack): dist/main.js (the agent) and dist/main.mock.js (the mock agent), with
# ../Shared/svt-ts-types inside and every npm package left external.
RUN npm run build

# The runtime packages, from the app's own lockfile. The runtime stage gets the node program only, not npm.
WORKDIR /app/runtime
RUN cp ../WPAgentNext/package.json ../WPAgentNext/package-lock.json ./ \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# ---- Stage 2: Node, taken whole from the Node image of the same Debian release ----
FROM node:22-bookworm-slim AS node

# ---- Stage 3: runtime ----
# Python 3.12 from the Python image, whose version does not move with the distribution; Node 22 from the Node image
# (both Debian 12 "bookworm", so the node program finds the same C library).
FROM python:3.12-slim-bookworm

# tini: the init process (PID 1). It passes SIGTERM on to the agent and reaps every process that ends, so a tool that
# was killed does not stay as a zombie. procps: ps and pkill, for a person who looks into the container or ends the
# tool from outside (WPAgentNext/docs/runtime-and-deployment.md).
RUN apt-get update \
    && apt-get install -y --no-install-recommends tini procps \
    && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node

# The WP tool and the shared package with the SENTIO library, installed from the repository (not from PyPI, not
# editable). The pyproject.toml of both name their README.md, so the context keeps those.
COPY Shared/svt-wp-core/ /usr/src/svt/Shared/svt-wp-core/
COPY WPTool/ /usr/src/svt/WPTool/
RUN cd /usr/src/svt \
    && pip install --no-cache-dir "./Shared/svt-wp-core[sentio]" ./WPTool \
    && cd / && rm -rf /usr/src/svt

# Not root: the user svt (uid and gid 10001).
RUN groupadd --gid 10001 svt \
    && useradd --uid 10001 --gid svt --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin svt

# The folder of the tool's lock files (WPTool/wptool/lock.py): one lock per machine, so that two tools never drive one
# machine. Open to every user, with the sticky bit, as the tool makes it itself. The services mount the folder that
# every agent container of the host shares here; a named volume mounted here takes this mode at its first use.
RUN mkdir -p /tmp/wptool && chmod 1777 /tmp/wptool

WORKDIR /app

COPY --from=build /app/runtime/node_modules ./node_modules
COPY --from=build /app/WPAgentNext/dist ./

ENV NODE_ENV=production
ENV SVT_WP_AGENT_NEXT_HTTP_PORT=7686
ARG APP_VERSION=unknown
ENV APP_VERSION=$APP_VERSION

EXPOSE ${SVT_WP_AGENT_NEXT_HTTP_PORT}

# GET /health: the broker answers (the DB agent, the tool and the machine are not part of it). node with fetch, so that
# the image needs no other program for it.
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=30s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.SVT_WP_AGENT_NEXT_HTTP_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

USER svt

# On docker stop, tini gives SIGTERM to node: the agent closes its session and lets the tool give the machine back, up
# to about 40 s (the services have stop_grace_period: 45s). The tool (python3 -m wptool, the default of
# SVT_WP_AGENT_NEXT_TOOL_COMMAND) leads a process group of its own; tini reaps it.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "main.js"]
