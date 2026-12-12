# svt-test-processing-agent: the NestJS agent of one test setup (#469), with the test tools that it runs as child
# processes. This image holds one tool: the Dummy tool of TestTools/Dummy (family Dummy).
#
# One image with Node 22 and Python 3.12, as WPAgentNext/Dockerfile: the agent, and the tool kit Shared/svt-tool-kit
# with the Dummy tool, installed from this repository.
#
# Build context is the repository root, not this folder: the app compiles ../Shared/svt-ts-types through the aliases
# of its tsconfig.json, and the tool is installed from TestTools/Dummy and Shared/svt-tool-kit. Dockerfile.dockerignore
# next to this file limits the context to those four folders (without tests, docs, scripts and .env files).
#
#   docker build -f TestProcessingAgent/Dockerfile -t svt-test-processing-agent .
#
# Configuration comes from the SVT_TEST_PROCESSING_AGENT_* environment variables only (the committed .env.* files are
# not in the build context): TestProcessingAgent/README.md, "Configuration", and
# TestProcessingAgent/docs/runtime-and-deployment.md. A container needs at least SVT_TEST_PROCESSING_AGENT_SETUP_ID and
# SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER; this image sets the tools and the results folder.

# ---- Stage 1: build the agent ----
FROM node:22-bookworm-slim AS build

WORKDIR /app/TestProcessingAgent

COPY TestProcessingAgent/package.json TestProcessingAgent/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY TestProcessingAgent/ ./
COPY Shared/svt-ts-types/ ../Shared/svt-ts-types/

# The production bundle (Nest CLI, webpack): dist/main.js, with ../Shared/svt-ts-types inside and every npm package
# left external.
RUN npm run build

# The runtime packages, from the app's own lockfile. The runtime stage gets the node program only, not npm.
WORKDIR /app/runtime
RUN cp ../TestProcessingAgent/package.json ../TestProcessingAgent/package-lock.json ./ \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# ---- Stage 2: Node, taken whole from the Node image of the same Debian release ----
FROM node:22-bookworm-slim AS node

# ---- Stage 3: runtime ----
# Python 3.12 from the Python image, whose version does not move with the distribution; Node 22 from the Node image
# (both Debian 12 "bookworm", so the node program finds the same C library).
FROM python:3.12-slim-bookworm

# tini: the init process (PID 1). It passes SIGTERM on to the agent and reaps every process that ends, so a tool that
# was killed does not stay as a zombie. procps: ps and pkill, for a person who looks into the container
# (TestProcessingAgent/docs/runtime-and-deployment.md).
RUN apt-get update \
    && apt-get install -y --no-install-recommends tini procps \
    && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node

# The test tools: the tool kit with its extra json5 (the database keeps a configuration as JSON or JSON5) and the Dummy
# tool, installed with pip from the repository (not from PyPI, not editable). Both pyproject.toml name their README.md,
# so the context keeps those. The program dummytool is then on the PATH (/usr/local/bin). The tool of another family
# gets into an image the same way: docs/runtime-and-deployment.md, "Another family".
COPY Shared/svt-tool-kit/ /usr/src/svt/Shared/svt-tool-kit/
COPY TestTools/Dummy/ /usr/src/svt/TestTools/Dummy/
RUN cd /usr/src/svt \
    && pip install --no-cache-dir "./Shared/svt-tool-kit[json5]" ./TestTools/Dummy \
    && cd / && rm -rf /usr/src/svt

# Not root: the user svt (uid and gid 10001).
RUN groupadd --gid 10001 svt \
    && useradd --uid 10001 --gid svt --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin svt

# The results folder: test-<testId>/ per test (the output folder of the tool, pathToResult) and current.json while a
# test runs, which is how the agent finds after a restart the test that it left. Owned by svt, and a volume: a service
# mounts a volume of its own here (one per test setup), so that the files outlive the container. A named volume takes
# the owner and the mode of this folder at its first use.
RUN mkdir -p /var/lib/svt-test-results \
    && chown svt:svt /var/lib/svt-test-results \
    && chmod 750 /var/lib/svt-test-results
VOLUME ["/var/lib/svt-test-results"]

WORKDIR /app

COPY --from=build /app/runtime/node_modules ./node_modules
COPY --from=build /app/TestProcessingAgent/dist ./

ENV NODE_ENV=production
ENV SVT_TEST_PROCESSING_AGENT_HTTP_PORT=7696
ENV SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=/var/lib/svt-test-results
# The tools of this image. A service may set the variable again; an image built from this one with another tool sets
# its own value.
ENV SVT_TEST_PROCESSING_AGENT_TOOLS='{"Dummy": ["dummytool"]}'
ARG APP_VERSION=unknown
ENV APP_VERSION=$APP_VERSION

EXPOSE ${SVT_TEST_PROCESSING_AGENT_HTTP_PORT}

# GET /health: the broker answers (the DB agent, the tools and the setup are not part of it). node with fetch, so that
# the image needs no other program for it.
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=30s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.SVT_TEST_PROCESSING_AGENT_HTTP_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

USER svt

# On docker stop, tini gives SIGTERM to node: the agent aborts a running test, waits for its tool and records the
# finish before it ends; that can take about 60 s (the services have stop_grace_period: 90s). Each tool leads a process
# group of its own; tini reaps it. node must be the process that gets the signal: no npm and no shell in between.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "main.js"]
