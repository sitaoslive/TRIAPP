#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "Install Docker Engine and Docker Compose first."; exit 1; }
command -v openssl >/dev/null || { echo "Install OpenSSL first."; exit 1; }
docker compose version >/dev/null
umask 077
if [ ! -e .env ]; then
  (set -o noclobber; {
    printf 'OMNIROUTE_VERSION=3.8.56\n'
    printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 48)"
    printf 'API_KEY_SECRET=%s\n' "$(openssl rand -hex 48)"
    printf 'INITIAL_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  } > .env)
fi
chmod 600 .env
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d
echo "OmniRoute started (readiness not yet verified). Dashboard: http://127.0.0.1:20128."
echo "Read INITIAL_PASSWORD privately from infra/omniroute/.env; never paste it into chat."
echo "Connect only zero-overage providers and create an API key in Dashboard > API Keys."
echo "Use docker compose ps and docker compose logs --tail=50 to inspect readiness."
