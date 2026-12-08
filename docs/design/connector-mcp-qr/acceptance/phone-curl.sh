#!/usr/bin/env bash
# Phone pairing acceptance with curl playing the phone (docs/design/connector-mcp-qr §5, §7;
# owner decision Q6: M3 is accepted with curl simulating the phone; the real app is the App milestone).
#
# Usage (the payload is read from stdin, never from the command line, so it does not show in `ps`):
#   pbpaste | phone-curl.sh [via-origin]                 pair, use MCP, renew, check the one-shot rule
#   pbpaste | CHECK=revoked phone-curl.sh [via-origin]   after Off / Delete in settings: everything refused
#
# The payload is the QR's text, fishball://pair?v=1&mcp=…&t=…&n=… . The Pair phone route's answer
# carries it as `payload` (owner-only, same secret as the QR): copy it from the browser's network
# panel, or decode the QR with any reader. Treat it as the full-power secret it is.
# [via-origin] (optional, lab without a tunnel): send every request to this origin, e.g.
# http://127.0.0.1:54679, with the Public MCP URL's host as the Host header. DSH must trust that host
# (--trusted-host). Without it, requests go through the public URL (the connector's tunnel).
#
# Needs bash, curl and node. Exit 0 when every check passed.
set -euo pipefail

VIA=${1:-}
IFS= read -r PAYLOAD || true
[ -n "$PAYLOAD" ] || { echo "usage: <payload on stdin> | phone-curl.sh [via-origin]"; exit 2; }
CHECK=${CHECK:-pair}
PROTOCOL=2026-07-28
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# One field of the payload, or of a JSON body file ($1 = file, $2 = field).
# The payload goes to node on stdin too.
field() { printf %s "$PAYLOAD" | node -e 'const u=new URL(require("fs").readFileSync(0,"utf8").replace(/^fishball:\/\/pair\?/, "x://p/?")); process.stdout.write(u.searchParams.get(process.argv[1]) ?? "")' "$1"; }
json() { node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8"); let m; try { m=JSON.parse(t) } catch { m=t.split("\n").filter(l=>l.startsWith("data:")).map(l=>JSON.parse(l.slice(5))).find(x=>x.id!==undefined) } const v=process.argv[2].split(".").reduce((o,k)=>o?.[k], m); process.stdout.write(v===undefined?"":typeof v==="string"?v:JSON.stringify(v))' "$1" "$2"; }

[ "$(field v)" = 1 ] || { echo "FAIL payload version is not 1"; exit 1; }
MCP=$(field mcp); NAME=$(field n)
# The token lives only in a 0600 file that curl reads (--data-urlencode name@file), never in argv.
(umask 077; field t > "$WORK/secret")
TOKEN_TAG=$(shasum -a 256 < "$WORK/secret" | cut -c1-12)
ORIGIN=$(node -e 'const u=new URL(process.argv[1]); if (u.protocol!=="https:"||u.pathname!=="/api/agent/mcp") process.exit(1); process.stdout.write(u.origin)' "$MCP") || { echo "FAIL mcp is not https://<host>/api/agent/mcp"; exit 1; }
HOST=${ORIGIN#https://}
BASE=${VIA:-$ORIGIN}
HOST_HEADER=()
[ -n "$VIA" ] && HOST_HEADER=(-H "Host: $HOST")
echo "Pairing with \"$NAME\" at $HOST (requests to $BASE)"

FAILED=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; FAILED=1; }
# request <name> <method> <path> [curl args…] → status in $STATUS, body in $WORK/<name>
request() {
  local name=$1 method=$2 path=$3; shift 3
  # ${a[@]+"${a[@]}"}: an empty array under set -u on macOS's bash 3.2.
  STATUS=$(curl -sS -o "$WORK/$name" -w '%{http_code}' -X "$method" ${HOST_HEADER[@]+"${HOST_HEADER[@]}"} "$@" "$BASE$path") || STATUS=000
}
redeem() { request "$1" POST /api/agent/oauth/ticket --data-urlencode "client_id=$2" --data-urlencode "client_secret@$WORK/secret" "${@:3}"; }
renew() { request "$1" POST /api/agent/oauth/token --data-urlencode grant_type=client_credentials --data-urlencode "client_id=$2" --data-urlencode "client_secret@$WORK/secret" --data-urlencode "resource=$MCP"; }
mcp_call() {
  local meta="\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"$PROTOCOL\",\"io.modelcontextprotocol/clientInfo\":{\"name\":\"phone-curl\",\"version\":\"1\"},\"io.modelcontextprotocol/clientCapabilities\":{}}"
  request "$1" POST /api/agent/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
    -H "mcp-protocol-version: $PROTOCOL" -H 'mcp-method: tools/call' -H "authorization: Bearer $2" \
    --data "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"sessions_list\",\"arguments\":{},$meta}}"
}

ID_FILE="${TMPDIR:-/tmp}/phone-curl-$TOKEN_TAG.id"
if [ "$CHECK" = revoked ]; then
  PHONE_ID=$(cat "$ID_FILE" 2>/dev/null || echo fbm-unknown)
  redeem revoked-redeem "$PHONE_ID"; [ "$STATUS" = 401 ] && pass "revoked: redemption refused (401)" || fail "revoked: redemption answered $STATUS"
  renew revoked-renew "$PHONE_ID"; [ "$STATUS" = 401 ] && pass "revoked: renewal refused (401)" || fail "revoked: renewal answered $STATUS"
  exit $FAILED
fi

PHONE_ID=fbm-$(node -e 'process.stdout.write(require("crypto").randomBytes(8).toString("hex"))')
OTHER_ID=fbm-$(node -e 'process.stdout.write(require("crypto").randomBytes(8).toString("hex"))')
echo "$PHONE_ID" > "$ID_FILE"

redeem with-origin "$PHONE_ID" -H 'Origin: https://evil.example'
[ "$STATUS" = 403 ] && pass "a request with Origin is refused (403)" || fail "Origin: expected 403, got $STATUS"

redeem first "$PHONE_ID"
if [ "$STATUS" = 200 ] && [ "$(json "$WORK/first" scope)" = agent ] && [ "$(json "$WORK/first" mcp_url)" = "$MCP" ]; then
  pass "redeemed as $(json "$WORK/first" name) ($PHONE_ID), scope agent"
else fail "redeem: $STATUS $(cat "$WORK/first")"; fi
ACCESS=$(json "$WORK/first" access_token)

redeem again "$PHONE_ID"
[ "$STATUS" = 200 ] && pass "the same phone again: 200 (a retry is safe)" || fail "retry: $STATUS"

redeem other "$OTHER_ID"
[ "$STATUS" = 401 ] && [ "$(json "$WORK/other" error)" = invalid_client ] && pass "another id with the same QR: 401 invalid_client (one-shot)" || fail "other id: $STATUS $(cat "$WORK/other")"

mcp_call mcp "$ACCESS"
if [ "$STATUS" = 200 ] && [ -n "$(json "$WORK/mcp" result)" ]; then pass "MCP tools/call sessions_list: 200"; else fail "MCP: $STATUS $(cat "$WORK/mcp")"; fi

renew renew "$PHONE_ID"
[ "$STATUS" = 200 ] && [ "$(json "$WORK/renew" scope)" = agent ] && pass "hourly renewal (client_credentials): scope agent" || fail "renewal: $STATUS $(cat "$WORK/renew")"

renew renew-other "$OTHER_ID"
[ "$(json "$WORK/renew-other" scope)" != agent ] && pass "another id at the token endpoint gets no full power ($STATUS $(json "$WORK/renew-other" scope))" || fail "another id got full power"

if [ -z "$VIA" ]; then
  request root GET /
  [ "$STATUS" = 404 ] && pass "the tunnel publishes no other path (GET / → 404)" || fail "GET / on the public host answered $STATUS"
fi

echo
echo "Now switch the Fishball Mobile token Off (or Delete it) in the connector's settings, then run:"
echo "  pbpaste | CHECK=revoked $0 $VIA"
exit $FAILED
