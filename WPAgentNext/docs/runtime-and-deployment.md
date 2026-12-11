# WPAgentNext: runtime and deployment

How the agent runs as a service: the image, its variables, the compose services, the stop, the health check, the
workflows, the lock folder of the tool, and the rules that the software cannot check. The decisions are A2, A15 and
A17 of the plan ([2026-11-wp-agent-next-poc](../../Documentation/decisions/2026-11-wp-agent-next-poc.md)); the
environments are described in [Environment/README.md](../../Environment/README.md), the local stack in
[Dev/README.md](../../Dev/README.md).

## Where it runs

| Where | Services | Machine |
|---|---|---|
| A developer's computer, the local stack ([Dev/README.md](../../Dev/README.md)) | `svt-wp-agent-next-wpsim` (built from the working copy); on request `svt-wp-agent-next-mock` and `svt-wp-agent-next-machine` | the simulator of the tool; the mock; a real prober for the PoC run ([#438](https://github.com/SVT-WP2/SVTSW/issues/438)) |
| The dev server | `svt-wp-agent-next-wpsim` (image `ghcr.io/svt-wp2/svt-wp-agent-next`) | the simulator: it drives no machine, it lets people try the page of the UI |
| The prod server | none yet | |

The services of the servers run once the branch of [#425](https://github.com/SVT-WP2/SVTSW/issues/425) is merged into
`master`: the workflows publish and deploy from `master` only. Until then the proof of concept runs on the local stack.
The service of the real machine, `svt-wp-agent-next-wpmit`, is in the compose files of both environments, commented out
(the comment above it says what must be true before it is switched on).

## The image

`WPAgentNext/Dockerfile`, built from the repository root:

```bash
docker build -f WPAgentNext/Dockerfile -t svt-wp-agent-next .
```

- **Two runtimes in step (A17).** The runtime stage is `python:3.12-slim-bookworm` with the `node` program copied
  from `node:22-bookworm-slim`. Both are Debian 12, so `node` finds the C library it was built for, and both versions
  are fixed by the image tags: a Python from the package manager of a Node image would move with the distribution. The
  image has `node`, not `npm`: the runtime packages come from the build stage (`npm ci --omit=dev` of the app's own
  lockfile).
- **The agent**: `/app/main.js` (the agent) and `/app/main.mock.js` (the mock agent of #441), the two bundles of
  `npm run build`, with `/app/node_modules`.
- **The tool**: `Shared/svt-wp-core[sentio]` and `WPTool/` installed with `pip` from the repository (not from PyPI, not
  editable), so `python3 -m wptool` works, which is the default of `SVT_WP_AGENT_NEXT_TOOL_COMMAND`. The die maps
  of the shared package are part of it (a move to a die by its label works). The agent starts it with
  `--no-log-file`. A person who runs `wptool run` or `call` in the container gives `--no-log-file` too: the working
  folder `/app` is not writable by the user of the image, and without it the tool stops at once
  (`cannot open wptool.log: Permission denied`).
- **The build context** is an allow-list (`Dockerfile.dockerignore`): of `WPTool/` and `Shared/svt-wp-core/` only
  `pyproject.toml`, `README.md` and the package folder, so that what a developer keeps there (a venv, `wptool.log`, a
  config of the tool, the records of the e2e runs, which can name the real address of a prober) never reaches a layer
  of the image.
- **An init process**: `tini` is PID 1 (`ENTRYPOINT ["/usr/bin/tini", "--"]`). It passes `SIGTERM` on to `node`, and
  reaps every process that ends: the tool leads a process group of its own (`detached`), and a tool that was killed
  does not stay as a zombie.
- **Not root**: the user `svt`, uid and gid 10001.
- **The lock folder of the tool**, `/tmp/wptool`, mode `1777` (open to every user, with the sticky bit, as the tool
  makes it itself). The services mount the shared lock folder there ([below](#the-lock-folder-of-the-tool)).
- `procps`: `ps` and `pkill`, for a person who looks into the container ([below](#ending-the-tool-from-outside)).
- `ARG APP_VERSION` becomes `agent.version` of the state; the workflows pass the short commit id or the release
  version.
- `NODE_ENV=production` (no `.env.*` file is in the image: the configuration comes from the environment only) and
  `SVT_WP_AGENT_NEXT_HTTP_PORT=7686`.
- About 465 MB.

**The mock agent** is the same image with another command:

```bash
docker run --rm --network svt-network--local -e SVT_WP_AGENT_NEXT_MACHINE_NAME=WPMIT -e SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID=1 -e SVT_WP_AGENT_NEXT_KAFKA_BROKER=kafka:9084 svt-wp-agent-next node main.mock.js
```

Its variables are in [mock.md](mock.md#configuration). The local stack has it as the service `svt-wp-agent-next-mock`.

## The variables

The variables of the agent are in the [README](../README.md#configuration). A service sets these:

| Variable | Dev server | Local stack |
|---|---|---|
| `SVT_WP_AGENT_NEXT_MACHINE_NAME` | in the block of the service (`WPSIM`, `WPMIT`) | `WPSIM`; `WP_AGENT_NEXT_MOCK_MACHINE` and `WP_AGENT_NEXT_MACHINE` of `Dev/.env` for the other two |
| `SVT_WP_AGENT_NEXT_TOOL_MOCK` | `true` for the simulator, `false` for a real machine | the same |
| `SVT_WP_AGENT_NEXT_KAFKA_BROKER` | `${SVT_KAFKA_HOST}:${SVT_KAFKA_PORT}` of the server's `.env` (`kafka:9094`) | `kafka:9084` |
| `SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY` | `SVT_WP_AGENT_NEXT_LOG_VERBOSITY` of `.env`, default `STANDARD` | `WP_AGENT_NEXT_LOG_VERBOSITY` of `Dev/.env` |
| `SVT_WP_AGENT_NEXT_TOOL_TESTING` | never set | `WP_AGENT_NEXT_TOOL_TESTING` of `Dev/.env` (`false`), for the simulator only |
| `APP_VERSION` | the version of the image (`versions.env`) | `local` (a build argument) |
| `NODE_ENV` | `production` | `production` |

**The address of the machine is not a variable (A3).** The agent reads the machine record through the DB agent before
every connect, so a changed record needs no restart and no deploy. A started agent never connects by itself: it
connects when a person sends `Connect` (A15).

## The services

One compose service per machine, `svt-wp-agent-next-<machine in lower case>`, container
`svt.wp-agent-next-<machine>--<env>`, version line `SVT_WP_AGENT_NEXT_<MACHINE>_VERSION` in `versions.env` (the name
that `Environment/deploy-service.sh` makes from the service name). Each block has `restart: unless-stopped`,
`stop_grace_period: 45s`, the lock folder, and the logging of the other services. The image's health check is the one
of the service.

To add a machine: create its `WaferProbeMachine` record in the DB of the environment (its `name` is the machine name
of the service, `hostName` and `connectionPort` the address that the tool connects to, as they are); copy a block of
`Environment/<Env>/docker-compose-svtsw-<env>.yml` and change the service, the container, the version variable (twice)
and the machine name; add the version line to `versions.env.example`. The workflows need no change: they deploy every
service of the file that is not commented out. The new service starts with the next deploy of the agent, or at once
with `Environment :: Apply` (`environment-apply.yml`, from `master`): like a deploy, it adds the new version line of
`versions.env.example` to the server's `versions.env`, and starts the service with that version.

## The stop

`docker stop` (a deploy, `docker compose stop`, a reboot) sends `SIGTERM` to `tini`, which passes it to `node`. The
agent then stops in this order (`SvtWpAgentNextLifecycle`):

1. The consumer of requests leaves its group (about 4 to 5 s): no new request is taken, and a standby instance of the
   same machine name gets the partition at once. The instance gives the machine up: when the tool is connected, it
   sends `Disconnect`.
2. The open session is closed with `AgentRestart` (at most 3 s, after a session or setup message that is writing).
3. The tool: `Shutdown`, then `SIGTERM` after 20 s, then `SIGKILL` after 10 s more. A tool that gets `Shutdown` gives
   the machine back and ends with exit code 0.
4. The reply of a request that was in flight (at most 5 s), the last state event, the client of the DB agent, the
   producer.

So when the tool does not answer, it has ended at the latest about 38 s after the signal (about 5 s, 3 s, then 20 s
and 10 s), and the whole stop takes up to about 40 s; on the simulator it takes 4 to 10 s. Docker's default is 10 s,
then `SIGKILL` to every process of the container, which could leave SENTIO in remote mode: the services have
`stop_grace_period: 45s`, and a container started by hand is stopped with `docker stop -t 45`. The exit code of a
clean stop is 143: NestJS ends the process with the signal again after its shutdown hooks (137 would be a kill).

The log of a stop of the simulator service with a session open and the tool connected:

```
WARN [SvtWpAgentNextInstanceService] This instance gives WPSIM up (stop)
WARN [SvtWpAgentNextCommandPipeline] This instance does not serve WPSIM any more: Disconnect, so that the machine is given back
LOG [SvtWpAgentNextToolProcess] The tool is not connected any more (Disconnect)
LOG [SvtWpAgentNextSessions] The agent stops: session 1 is closed (AgentRestart)
LOG [SvtWpAgentNextToolProcess] Stopping the tool: Shutdown, so that it gives the machine back
LOG [SvtWpAgentNextToolProcess] The tool ended (exit code 0)
```

### What a deploy means for a running session

A deploy recreates the container, so the agent stops as above: the command that runs gets its reply first when it ends
within the stop, the session is closed (`AgentRestart`), and the tool gives the machine back. The new container is not
connected and holds no session. **A person takes control and connects again** (`OpenSession`, `Connect`), and opens
the project again; the setup and the alignment come back from the DB. Stop the measurements before a deploy. A request
sent while the agent was down is never run later (A6).

### A session that a crashed agent left open

A crash, a `SIGKILL` or a power cut gives the agent no stop, and its session stays open in the DB. When the agent
starts again (`restart: unless-stopped` starts it at once), its first read of the DB closes that session with
`AgentRestart`. An agent that is not started again leaves it open: start it, or close the session in the DB agent by
hand ([messages.md](messages.md#7-the-sessions), "An agent that crashed and is not started again").

## The health check

`GET /health` of the agent: `200` while the broker answers within 3 s, `503` otherwise. The DB agent, the tool and the
machine are not part of it, and a standby instance is healthy too. The image runs it with `node -e` and `fetch` (no
other program needed) every 10 s, after a start period of 30 s; three failures make the container `unhealthy`. The
agent answers `/health` a few seconds after its start, so `deploy-service.sh`'s `up --wait` (180 s) is enough.

## The workflows

| Workflow | When | What |
|---|---|---|
| [`wp-agent-next.yml`](../../.github/workflows/wp-agent-next.yml) | a pull request | `ci` (lint, typecheck, tests, build, the broker specs), then `docker-build`: the image, not pushed, and `wptool --version` and `wptool describe` in it |
| | a push to `master` | `ci`, `docker-registry-create` (`:dev` and `:<short commit id>`), `deploy-dev` |
| | a tag `svt-wp-agent-next-<version>` | `docker-registry-create--release` (`:<version>`, and `:latest` unless it is a SNAPSHOT), `deploy-dev--release` |
| [`wp-agent-next-manual.yml`](../../.github/workflows/wp-agent-next-manual.yml) | by hand | `docker-registry-create--manual` (an image of the chosen ref), `deploy-dev--manual` (a chosen tag); `deploy-prod--manual` is hidden while prod has no service |
| [`wp-agent-next-release.yml`](../../.github/workflows/wp-agent-next-release.yml) | by hand | bumps `WPAgentNext/package.json`, commits `svt-wp-agent-next@<version>`, tags `svt-wp-agent-next-<version>` |

- The path filter: `WPAgentNext/**`, `Shared/svt-ts-types/**`, `Shared/svt-wp-core/**`, `WPTool/**` and the workflow
  file. A change of the tool builds a new image of the agent.
- **The services of an environment** are the `svt-wp-agent-next-*` services of its compose file that are not
  commented out: the deploy jobs read them from the file, so the compose file is the one list of each environment, and
  a deploy never names a service that is off (that would fail with "no such service"). Dev: `svt-wp-agent-next-wpsim`.
  Prod: none.
- The release commits are skipped by the jobs of `master`, as in `db-agent-next.yml`. The tag
  `svt-wp-agent-next-<version>` does not start `wp-agent.yml` (the old agent), whose filter leaves it out.
- **Before the merge into `master`** nothing publishes the image: a manual workflow can be started only when its file
  is on the default branch, and the jobs above run on `master` or on a tag. No trigger exists for the feature branch.
  And the other services are not deployed from the feature branch for the PoC: `deploy-service.sh` copies the branch's
  compose files to the server. The PoC runs on the local stack.

## The lock folder of the tool

The tool takes a lock per machine before it connects: a file `wptool-<address>-<port>.lock` in `/tmp/wptool/`
(`WPTool/wptool/lock.py`, `<address>` the IPv4 address that the address resolves to). A second tool that tries the same
machine gets `409 The machine at <address>:<port> is used by another wptool (process <n>)`. In a container that folder
is the container's own, so **every agent container of a host shares one folder for it**, mounted at `/tmp/wptool`:

- **The servers**: the host folder `/opt/docker/svtsw/wptool-lock`, in every agent service of both environments
  (`type: bind`, `create_host_path: false`). It is outside the folders of the two environments, so both compose
  projects use the same one, and it is not under `/tmp`, so it is there again after a reboot. An admin makes it once
  per host:

  ```bash
  sudo install -d -m 1777 /opt/docker/svtsw/wptool-lock
  ```

  Mode `1777` lets the user of the image (uid 10001) make its lock files, and the sticky bit lets only their maker
  remove them. While the folder is missing, a container of an agent does not start (`bind source path does not
  exist`); no other service is touched. A container started by hand on the server mounts it too:
  `--mount type=bind,source=/opt/docker/svtsw/wptool-lock,target=/tmp/wptool`.
- **A tool started on the server itself**, outside a container (a script, `wptool run` or `wptool shell` in a shell of
  the host), finds the host's own `/tmp/wptool` by default, which is another folder. The variable `WPTOOL_LOCK_DIR`
  names the shared folder for it ([WPTool/docs/machine.md](../../WPTool/docs/machine.md#one-computer-drives-one-machine-d20)).
  An admin sets it once per host, for all users:

  ```bash
  echo 'WPTOOL_LOCK_DIR=/opt/docker/svtsw/wptool-lock' | sudo tee -a /etc/environment
  ```

  It holds from the next log-in on (`echo $WPTOOL_LOCK_DIR` shows it). The containers need no variable: they have the
  folder at `/tmp/wptool`. An agent of dev, an agent of prod and a script on the host then take one lock file, and
  whoever comes second gets the `409`. A program that is not started from a log-in (a cron job, a systemd unit) sets
  the variable itself: without it the tool locks in the host's `/tmp/wptool` and sees nobody.
- **The local stack**: the named volume `svt-wptool-lock--local` (compose makes it; at its first use it takes the
  mode `1777` of the image's folder). A container started by hand: `-v svt-wptool-lock--local:/tmp/wptool`.

The tool on its simulator (`SVT_WP_AGENT_NEXT_TOOL_MOCK=true`) takes no lock; the folder matters for a real machine.

Tested on a laptop (Docker Desktop): a host folder made with `install -d -m 1777`, mounted into two agent containers
(machines `LOCKA` and `LOCKB`, both records with the same host name and port, a TCP listener there,
`SVT_WP_AGENT_NEXT_TOOL_TESTING=true` and `WPTOOL_TEST_MACHINE=sim-over-tcp`). The first `Initialize` (then an agent command; the function `Connect` since #464) connected;
the second answered `409 The machine at <host>:35555 (<its address>) is used by another wptool (process 20)`; after a
stop of the first agent, the second one connected.

## One agent per real machine

Two rules that the software does not see. Follow them by hand.

- **Two environments, one host, one prober.** Dev and prod run on one host with one broker each. The agent's check for
  the old WPAgent (A16) sees the heartbeats of its own broker only, and two agents of one machine on two brokers do not
  see each other. The shared lock folder makes the second connect (`Connect`, the tool's `Initialize`) of the same machine refuse with `409` on this
  host, but a real machine gets **one agent service on the host: in dev or in prod, never in both**, and its old
  WPAgent (the system service on the machine's side, and every listener) is stopped first. An agent on a laptop of the
  PoC run (#438) is on another computer: no lock and no broker sees it, so every agent of the servers for that machine
  is off during the run.
- **One agent per machine name on a broker.** The request topic has one partition and the group of a machine name is
  fixed, so of two agents with the same machine name on one broker only the one that holds the partition takes
  requests; the second one waits as standby (A2): it takes no request, so it never connects, and it logs "Another
  agent instance serves `<name>`: this one waits. Two instances with one machine name are a mistake of configuration".
  It takes over when the first one stops ([below](#a-second-instance-as-standby)). A mock and a real agent never serve
  one name on one broker (A22). The rule for people stays: one service per machine name.

## A second instance as standby

A second container with the same machine name on the same broker waits: it reads no request, sends no state event and
reads nothing from the DB. When the active one stops, it takes over within a few seconds (it then closes the session of
the last run, if one is open). Tested with the simulator service and a second container started by hand: the second
one logged that it waits; `docker stop -t 45` of the first, and the second one logged "This instance serves WPSIM now"
in the same second as the first one left. A standby instance is a mistake of configuration, not a way to run two.

## Ending the tool from outside

For the tests of a person (the tool killed, A15): the image has `procps`.

```bash
docker exec <container> ps -eo pid,ppid,pgid,user,args
docker exec <container> pkill -KILL -f "wptool serve"
```

`ps` shows `tini` as PID 1, `node main.js` and `python3 -m wptool serve ...` in a process group of its own, all of the
user `svt`. After the kill the agent logs `The tool ended (signal SIGKILL): it is started again in 1 s`, and while it
was connected also the warning that SENTIO may be left in remote mode; the state shows `tool.running: false`, then a
new run with `tool.restarts` one higher, and `connection.connected: false`: a person connects again.
