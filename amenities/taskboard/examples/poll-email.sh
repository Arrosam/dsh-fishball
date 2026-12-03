#!/usr/bin/env bash
# READER returns one complete JSON snapshot of currently unread mail.
set -euo pipefail
[[ $# == 3 && -n $1 && -n $2 && -n $3 ]] || exit 2
# The pipeline must both validate the whole snapshot and observe the reader's exit status.
"$1" | python3 -c '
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
' "$2" "$3"
