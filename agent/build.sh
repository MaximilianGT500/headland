#!/bin/sh
set -eu
cd "$(dirname "$0")"
out="$(mktemp -d)"
javac --release 8 -Xlint:-options -d "$out" headland/*.java
jar --create --file "${1:-messen.jar}" --manifest manifest.txt --date 2026-01-01T00:00:00Z -C "$out" headland
rm -r "$out"
