#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_URL:?SUPABASE_URL must be set}"
: "${SUPABASE_ANON_KEY:?SUPABASE_ANON_KEY must be set}"
: "${VITE_SUPABASE_URL:?VITE_SUPABASE_URL must be set}"
: "${VITE_SUPABASE_ANON_KEY:?VITE_SUPABASE_ANON_KEY must be set}"

if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
  export APP_ORIGIN="https://${CODESPACE_NAME}-5173.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
fi
: "${APP_ORIGIN:?APP_ORIGIN could not be determined}"

docker compose up -d --build --force-recreate
docker compose ps
printf 'Frontend origin: %s\n' "$APP_ORIGIN"
printf 'Next: apply supabase/migrations/0001_kinship.sql to your Supabase project, then npm run dev\n'
