#!/usr/bin/env bash
set -euo pipefail
: "${OMNIROUTE_BASE_URL:=http://127.0.0.1:20128/v1}"
: "${OMNIROUTE_API_KEY:?Set the gateway key in your shell, not in Git}"
url="${OMNIROUTE_BASE_URL%/}/models"
# Pass the authorization via stdin, not the process argument list.
printf 'header = "Authorization: Bearer %s"\n' "$OMNIROUTE_API_KEY" | curl --config - --fail --silent --show-error --max-time 20 "$url"
printf '\n'
