#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec node --env-file-if-exists="$HOME/.zz-agent-jobs/search.env" main.ts --open
