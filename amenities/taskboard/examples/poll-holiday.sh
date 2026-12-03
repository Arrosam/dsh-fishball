#!/usr/bin/env bash
# Annual fixed civil date in the explicitly supplied IANA zone.
set -euo pipefail
[[ $# == 2 || $# == 3 ]] || exit 2
exec python3 - "$@" <<'PY'
from datetime import date, datetime, timezone
import json
import re
import sys
from zoneinfo import ZoneInfo

zone, month_day, *fixture = sys.argv[1:]
if not re.fullmatch(r"[0-9]{2}-[0-9]{2}", month_day):
    sys.exit(2)
month, day = map(int, month_day.split("-"))
# A leap year validates all supported recurring dates, including February 29.
date(2000, month, day)
if fixture:
    instant = datetime.fromisoformat(fixture[0])
    if instant.tzinfo is None or instant.utcoffset() != timezone.utc.utcoffset(instant):
        sys.exit(2)
else:
    instant = datetime.now(timezone.utc)
local = instant.astimezone(ZoneInfo(zone))
print(json.dumps({"matched": (local.month, local.day) == (month, day)}))
PY
