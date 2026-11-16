#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

command -v php >/dev/null 2>&1 || {
    printf 'PHP is not installed. Follow the setup steps in README.md.\n' >&2
    exit 1
}
command -v npm >/dev/null 2>&1 || {
    printf 'Node.js and npm are not installed. Follow the setup steps in README.md.\n' >&2
    exit 1
}
[[ -f .env ]] || {
    printf 'App setup is not complete. Run: bash scripts/setup-local.sh\n' >&2
    exit 1
}
[[ -d node_modules ]] || {
    printf 'JavaScript dependencies are missing. Run: bash scripts/setup-local.sh\n' >&2
    exit 1
}

php scripts/check-local-database.php

php -d upload_max_filesize=5M -d post_max_size=6M \
    -S 127.0.0.1:8000 api/router.php &
api_pid=$!

cleanup() {
    kill "$api_pid" 2>/dev/null || true
    wait "$api_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf 'Website is starting. Open the Vite address shown below (normally http://localhost:5173).\n'
npm run dev -- --host 127.0.0.1
