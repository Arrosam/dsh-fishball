#!/usr/bin/env bash
# Without CURSOR, READER returns currently unread mail. With it, READER after CURSOR
# returns deliveries strictly after a baseline obtained before arming.
set -euo pipefail
readonly usage_error=2 after_command=after
[[ ( $# == 3 || ( $# == 4 && -n $4 ) ) && -n $1 && -n $2 && -n $3 ]] || exit "$usage_error"
reader=$1 sender=$2 subject=$3
shift 3
if (( $# )); then set -- "$after_command" "$1"; fi
# Publish the verdict only after the reader and the whole-snapshot check both succeed.
verdict=$("$reader" "$@" | python3 -c '
import json
import sys

SNAPSHOT_MAX_BYTES = 1_048_576
raw = sys.stdin.buffer.read(SNAPSHOT_MAX_BYTES + 1)
if len(raw) > SNAPSHOT_MAX_BYTES:
    sys.exit(1)
snapshot = json.loads(raw)
if not isinstance(snapshot, dict) or not isinstance(snapshot.get("messages"), list):
    sys.exit(1)
messages = snapshot["messages"]
if not all(isinstance(message, dict) and isinstance(message.get("from"), str)
           and isinstance(message.get("subject"), str) for message in messages):
    sys.exit(1)

sender, subject = sys.argv[1:]
ascii_lower = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")
print(json.dumps({"matched": any(message["from"].translate(ascii_lower) == sender.translate(ascii_lower)
                                 and message["subject"] == subject for message in messages)}))
' "$sender" "$subject")
printf '%s\n' "$verdict"
