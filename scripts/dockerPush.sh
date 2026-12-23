#!/bin/bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
PLATFORM="${1:-linux/amd64,linux/arm64}"
VERSION=$(node -p 'require("./package.json").version')

# The v2 branch publishes only its version tag. Docker Hub latest tracks 3.x.
exec docker buildx build --pull --push --platform "$PLATFORM" --tag "maildev/maildev:$VERSION" .
