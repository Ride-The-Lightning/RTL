#!/usr/bin/env bash
# Runs package-release.sh in a Linux container, for a signer on macOS or Windows. Needs Docker and a clone, not a git worktree.
set -euo pipefail

version="${1:?Usage: package-release-in-docker.sh <version>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

docker run --rm -v "$root":/src -w /src node:24-bookworm bash -euo pipefail -c '
  apt-get update -qq && apt-get install -y -qq zip > /dev/null
  git config --global --add safe.directory /src
  bash .github/scripts/package-release.sh "$0"
  chown -R "$(stat -c %u:%g /src)" /src/dist
' "$version"
