#!/bin/bash
# Usage: codenest-run <language> <entry file> <run timeout in seconds>
# Reads a tar archive on stdin holding src/... (the project) and stdin (program input).
set -u
lang=$1 entry=$2 limit=$3

mkdir -p /work/job && cd /work/job || exit 1
tar -xf - --no-same-owner --no-same-permissions || { echo "Could not unpack the project" >&2; exit 1; }
cd src || exit 1

# Other source files of the project are compiled in too, unless they have their own main().
sources() {
  local file
  printf '%s\0' "./$entry"
  while IFS= read -r -d '' file; do
    [ "$file" = "./$entry" ] && continue
    grep -qE '\bmain[[:space:]]*\(' "$file" || printf '%s\0' "$file"
  done < <(find . -type f \( "$@" \) -print0)
}

run() { exec timeout -k 1 "$limit" "$@" < ../stdin; }

case "$lang" in
  python)     run python3 -u "$PWD/$entry" ;;
  javascript) run node "$PWD/$entry" ;;
  typescript) run tsx "$PWD/$entry" ;;
  c)
    mapfile -d '' -t files < <(sources -name '*.c')
    timeout 20 gcc -std=c17 -O1 -Wall -o ../program "${files[@]}" -lm || exit 1
    run stdbuf -oL ../program ;;
  cpp)
    mapfile -d '' -t files < <(sources -name '*.cpp' -o -name '*.cc' -o -name '*.cxx')
    timeout 20 g++ -std=c++20 -O1 -Wall -o ../program "${files[@]}" || exit 1
    run stdbuf -oL ../program ;;
  *) echo "Unsupported language: $lang" >&2; exit 1 ;;
esac
