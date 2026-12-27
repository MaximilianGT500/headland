#!/bin/sh
set -eu
cd "$(dirname "$0")"
out="$(mktemp -d)"
javac --release 21 -d "$out" Testserver.java Takt.java Welt.java beispiel/*.java net/minecraft/*/level/*.java
jar --create --file "$1" --main-class Testserver -C "$out" .
rm -r "$out"
