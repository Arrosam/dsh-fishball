#!/bin/bash
# run.sh <script> <arguments>; WT = the Fishball checkout, FBTEST_DSH_VERSIONS = the folder that holds DSH's versions. Node 24 on the PATH.
export LIVE=$(cd "$(dirname "$0")" && pwd) FBTEST_WT=${WT:?the Fishball checkout} FBTEST_DSH_VERSIONS=${FBTEST_DSH_VERSIONS:?the folder of DSH versions} FBTEST_DSH_VERSION=${FBTEST_DSH_VERSION:-0.3.0-rc.2}
TMPDIR=$(mktemp -d "${TMPDIR:-/tmp}/live-XXXXXX"); export TMPDIR FBTEST_TEST_HOMES=$TMPDIR/.runtime/test-homes
cd "$FBTEST_WT"; exec node "$LIVE/$1.mjs" "${@:2}"
