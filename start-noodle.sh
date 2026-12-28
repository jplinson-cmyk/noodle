#!/bin/sh
# Starts Noodle on this computer. Close this window, or press Ctrl+C, to stop it.
# With "web" it opens no browser: sh start-noodle.sh web
cd "$(dirname "$0")" || exit 1
if ! node -e "const [a, b] = process.versions.node.split('.'); process.exit(+a > 26 || (+a === 26 && +b >= 8) ? 0 : 1)" 2>/dev/null; then
  echo "Noodle needs Node.js 26, version 26.8 or newer. Get it from https://nodejs.org, then start Noodle again."
  exit 1
fi
exec node --disable-warning=ExperimentalWarning server/modules/backups/start.ts "$@"
