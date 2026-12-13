#!/usr/bin/env bash
# Keep the console output and exit status even if log capture is unavailable.
log=$(mktemp "$RUNNER_TEMP/ci-log.XXXXXXXX") || exec bash -e "$1"
milliseconds() {
  local now=${EPOCHREALTIME:-$SECONDS.000000}
  echo "$(( ${now/./} / 1000 ))"
}
start=$(milliseconds)
bash -e "$1" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
{
  echo "log=${log##*/}"
  echo "durationMs=$(( $(milliseconds) - start ))"
} >> "$GITHUB_OUTPUT"
exit "$status"
