#!/usr/bin/env bash
# Builds the checked-out commit into rtl-release-<version>.tar.gz and .zip. Linux only: needs Node, git, GNU tar, gzip and zip.
set -euo pipefail

version="${1:?Usage: package-release.sh <version> [output-dir]}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "${2:-$root/dist}"
out="$(cd "${2:-$root/dist}" && pwd)"
name="rtl-release-$version"
# Always this folder: the frontend's runtime chunk changes with the path it is built in (#1770).
build=/tmp/rtl-release-build

cd "$root"
commit="$(git rev-parse HEAD)"
packaged="$(git show "$commit:package.json" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')"
if [[ "${version#v}" != "${packaged%%-*}" && "${version#v}" != "${packaged%%-*}"[.-]* ]]; then
  echo "Version $version does not match package.json at ${commit:0:8}, which says $packaged." >&2
  exit 1
fi
git diff --quiet HEAD || echo "Uncommitted changes are left out: the package is built from commit ${commit:0:8}." >&2
rm -rf "$build"
mkdir "$build"
trap 'rm -rf "$build"' EXIT
git archive "$commit" | tar -x -C "$build"
(cd "$build" && npm ci --legacy-peer-deps && npm run buildbackend && npm run buildfrontend)

mkdir "$build/$name"
(cd "$build" && cp -R rtl.js package.json package-lock.json Sample-RTL-Config.json LICENSE frontend backend "$name/")

# The same bytes wherever it is packed: fixed order, owner and permissions, and the commit's time.
stamp="$(git log -1 --format=%ct "$commit")"
chmod -R u=rwX,go=rX "$build/$name"
find "$build/$name" -exec touch -h -d "@$stamp" {} +
rm -f "$out/$name.tar.gz" "$out/$name.zip"
tar --sort=name --owner=0 --group=0 --numeric-owner --format=gnu -C "$build" -cf - "$name" | gzip -n -9 > "$out/$name.tar.gz"
(cd "$build" && find "$name" -type f | LC_ALL=C sort | TZ=UTC zip -X -q -9 "$out/$name.zip" -@)
(cd "$out" && sha256sum "$name.tar.gz" "$name.zip")
