#!/usr/bin/env bash
# Creates two throwaway test accounts in the LOCAL Firebase Auth emulator (never production).
# Usage: npm run emulators   (in one terminal), then: bash scripts/seed-emulator-users.sh
# Test logins: host@og.test / testpass123  and  friend@og.test / testpass123
for u in host friend; do
  curl -s -X POST "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$u@og.test\",\"password\":\"testpass123\",\"displayName\":\"Test ${u^}\",\"returnSecureToken\":true}" >/dev/null
  echo "created $u@og.test"
done
