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

curl -sS -X POST "${CLOUD_API_URL%/}/api/admin/reset-password" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Secret: ${ADMIN_SECRET}" \
  -d "{\"username\":\"${USERNAME}\",\"newPassword\":\"${NEW_PASSWORD}\"}"
echo
