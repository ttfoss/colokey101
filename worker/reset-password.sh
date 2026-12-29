#!/usr/bin/env bash
set -euo pipefail

# Kullanım:
#   CLOUD_API_URL="https://colokey101-api.<ad>.workers.dev" \
#   ADMIN_SECRET="<yonetici_anahtarin>" \
#   ./worker/reset-password.sh <kullanici_adi> <gecici_sifre>

if [[ $# -lt 2 ]]; then
  echo "Kullanım: CLOUD_API_URL=... ADMIN_SECRET=... $0 <kullanici_adi> <gecici_sifre>" >&2
  exit 1
fi

: "${CLOUD_API_URL:?CLOUD_API_URL ortam değişkeni gerekli}"
: "${ADMIN_SECRET:?ADMIN_SECRET ortam değişkeni gerekli}"

USERNAME="$1"
NEW_PASSWORD="$2"

if command -v jq >/dev/null 2>&1; then
  PAYLOAD="$(jq -nc --arg u "$USERNAME" --arg p "$NEW_PASSWORD" '{username: $u, newPassword: $p}')"
elif command -v node >/dev/null 2>&1; then
  PAYLOAD="$(node -e 'console.log(JSON.stringify({username: process.argv[1], newPassword: process.argv[2]}))' "$USERNAME" "$NEW_PASSWORD")"
elif command -v python3 >/dev/null 2>&1; then
  PAYLOAD="$(python3 -c 'import json, sys; print(json.dumps({"username": sys.argv[1], "newPassword": sys.argv[2]}))' "$USERNAME" "$NEW_PASSWORD")"
else
  echo "JSON kodlaması için jq, node veya python3 gereklidir." >&2
  exit 1
fi

curl -sS -X POST "${CLOUD_API_URL%/}/api/admin/reset-password" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Secret: ${ADMIN_SECRET}" \
  -d "${PAYLOAD}"
echo
