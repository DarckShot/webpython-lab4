#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export RUN_UID="$(id -u)" RUN_GID="$(id -g)"
command=${1:-experiment}
shift || true
mkdir -p runs
record_docker_stats() {
  local runner_name="$1" sample
  while [[ "$(docker inspect -f '{{.State.Running}}' "$runner_name" 2>/dev/null)" != "true" ]]; do
    sleep 0.2
  done
  while sample="$(docker stats --no-stream --no-trunc --format '{{json .}}' "$runner_name" 2>/dev/null)"; do
    if [[ -n "$sample" ]]; then
      printf '{"capturedAt":"%s","sample":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$sample"
    fi
    sleep 1
  done
}
case "$command" in
  up)
    docker compose build api web runner
    docker compose up -d --wait db api web prometheus
    ;;
  smoke)
    bash experiment/launch.sh up
    docker compose run --rm -T --no-deps -e SMOKE_ONLY=1 runner
    ;;
  experiment)
    fixture=${1:-campaign.json}
    node_base="$(sed -n 's/^ARG NODE_BASE=//p' Dockerfile)"
    if ! docker image inspect "$node_base" >/dev/null 2>&1; then docker pull "$node_base"; fi
    export GIT_COMMIT="$(git rev-parse HEAD)"
    export SOURCE_TREE="$(git rev-parse 'HEAD^{tree}')"
    GIT_DIRTY=false
    if [[ -n "$(git status --porcelain)" ]]; then GIT_DIRTY=true; fi
    export GIT_DIRTY
    export DOCKER_VERSION_JSON="$(docker version --format '{{json .}}')"
    export DOCKER_INFO_JSON="$(docker info --format '{"cpus":{{.NCPU}},"memoryBytes":{{.MemTotal}},"os":{{json .OperatingSystem}},"arch":{{json .Architecture}},"kernel":{{json .KernelVersion}}}')"
    export COMPOSE_VERSION="$(docker compose version --short)"
    export HOST_OS="$(uname -srm)" HOST_ARCH="$(uname -m)"
    if [[ "$(uname -s)" == "Darwin" ]]; then
      export HOST_CPU="$(sysctl -n machdep.cpu.brand_string)" HOST_CPUS="$(sysctl -n hw.logicalcpu)"
      export HOST_MEMORY="$(sysctl -n hw.memsize)"
    else
      export HOST_CPU="$(awk -F': ' '/^model name/ {print $2; exit}' /proc/cpuinfo)" HOST_CPUS="$(getconf _NPROCESSORS_ONLN)"
      export HOST_MEMORY="$(awk '/^MemTotal:/ {printf "%.0f", $2 * 1024}' /proc/meminfo)"
    fi
    bash experiment/launch.sh up
    # Capture exact images of running services and of the ephemeral runner, plus their base image.
    refs=()
    for service in db api web prometheus; do
      container="$(docker compose ps -q "$service")"
      refs+=("$(docker inspect --format '{{.Image}}' "$container")")
    done
    refs+=(xapi-lab4-runner:1.0.0 "$node_base")
    export IMAGES_JSON="$(docker image inspect --format '{{json .}}' "${refs[@]}" |
      docker compose run --rm -T --no-deps runner node -e '
        const fs = require("node:fs");
        const modes = ["db", "api", "web", "prometheus", "runner", "node-base"];
        const images = fs.readFileSync(0, "utf8").trim().split("\n").map((line, i) => {
          const {Id, RepoDigests, RepoTags, Architecture, Os} = JSON.parse(line);
          return {service: modes[i], id: Id, digests: RepoDigests ?? [], tags: RepoTags ?? [], arch: Architecture, os: Os};
        });
        console.log(JSON.stringify(images));
      ')"
    stats_file="$(mktemp runs/.docker-stats.XXXXXXXX)"
    runner_name="xapi-lab4-${stats_file##*.}"
    record_docker_stats "$runner_name" >"$stats_file" &
    stats_pid=$!
    cleanup_docker_stats() {
      kill "$stats_pid" 2>/dev/null || true
      wait "$stats_pid" 2>/dev/null || true
      rm -f "$stats_file"
    }
    trap cleanup_docker_stats EXIT
    docker compose run --rm -T --no-deps --name "$runner_name" \
      -e DOCKER_STATS_FILE="$stats_file" \
      -e GIT_COMMIT -e SOURCE_TREE -e GIT_DIRTY -e DOCKER_VERSION_JSON -e DOCKER_INFO_JSON -e COMPOSE_VERSION \
      -e HOST_OS -e HOST_ARCH -e HOST_CPU -e HOST_CPUS -e HOST_MEMORY -e IMAGES_JSON \
      runner node experiment/run.mjs "$fixture"
    ;;
  verify|analyze|compare)
    docker compose build runner
    docker compose run --rm -T --no-deps -e REFERENCE runner node experiment/verify.mjs "$command" "$@"
    ;;
  *) echo "Unknown command: $command" >&2; exit 2 ;;
esac
