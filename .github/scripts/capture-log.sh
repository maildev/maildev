#!/usr/bin/env bash
# Keep the normal Actions output and the original command's exit status.
if [[ -z "${CI_LOG_NAME:-}" ]]; then
  exec bash -e "$1"
fi

dir="$RUNNER_TEMP/ci-logs"
key=$(printf '%s' "$CI_LOG_NAME" | sha256sum | cut -d ' ' -f 1)
mkdir -p "$dir" || exec bash -e "$1"
bash -e "$1" 2>&1 | tee "$dir/$key.log"
exit "${PIPESTATUS[0]}"
