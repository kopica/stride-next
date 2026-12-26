#!/usr/bin/env bash
# STRIDE Next — « Test développeur » runner:
#   1. Selects impacted scenarios via tools/lab/impact-map.json (or --all / --scenarios)
#   2. Builds the APK (which runs the mandatory :engine:test JUnit gate)
#   3. Installs and launches STRIDE Next directly into the guided physical test bench
#   4. Waits for the finished report, pulls it via ADB, and runs offline raw-frame analysis
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PKG="dev.stride.next"
REMOTE_LAB="/sdcard/Android/data/${PKG}/files/lab"
LOCAL_OUT="${REPO}/lab-reports"
DEV="${STRIDE_DEVICE:-}"

MODE="auto"       # auto | all | explicit
SCENARIOS=""
SINCE_REF=""
BUILD_ONLY=0
PULL_ONLY=""
EXPORT_FAILED=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]
  --all                   Run all 6 scenarios (S1..S6)
  --scenarios S1,S2,...   Run specific scenarios
  --since <git-ref>       Auto-select scenarios from git diff vs <git-ref>
  --device <host:port>    ADB target (or set STRIDE_DEVICE=<console-ip>:5555)
  --build-only            Only select scenarios and build APK (no ADB)
  --pull-only [runId]     Pull & analyze existing report ('latest' by default)
  --export-failed         Copy failing traces to engine/src/test/resources/traces
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --all) MODE="all"; shift ;;
    --scenarios) MODE="explicit"; SCENARIOS="${2:-}"; shift 2 ;;
    --since) MODE="auto"; SINCE_REF="${2:-}"; shift 2 ;;
    --device) DEV="${2:-}"; shift 2 ;;
    --build-only) BUILD_ONLY=1; shift ;;
    --pull-only) if [ -n "${2:-}" ] && [[ "${2:-}" != --* ]]; then PULL_ONLY="$2"; shift 2; else PULL_ONLY="latest"; shift; fi ;;
    --export-failed) EXPORT_FAILED=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

ensure_adb() {
  if [ -z "$DEV" ]; then
    echo "FAILED: no ADB device specified. Set STRIDE_DEVICE=<console-ip>:5555 or pass --device <host:port>." >&2
    exit 1
  fi
  adb connect "$DEV" >/dev/null 2>&1 || true
  if ! adb -s "$DEV" get-state >/dev/null 2>&1; then
    echo "FAILED: ADB device $DEV is not reachable." >&2
    exit 1
  fi
}

pull_and_analyze() {
  local run_id="$1"
  mkdir -p "$LOCAL_OUT"
  rm -rf "${LOCAL_OUT:?}/${run_id}"
  echo ">>> pulling ${REMOTE_LAB}/${run_id} -> ${LOCAL_OUT}/${run_id}"
  adb -s "$DEV" pull "${REMOTE_LAB}/${run_id}" "${LOCAL_OUT}/${run_id}" >/dev/null
  local extra=()
  [ "$EXPORT_FAILED" -eq 1 ] && extra+=(--export-failed "${REPO}/engine/src/test/resources/traces")
  python3 "${REPO}/tools/lab/lab-analyze.py" "${LOCAL_OUT}/${run_id}" "${extra[@]}"
}

if [ -n "$PULL_ONLY" ]; then
  ensure_adb
  if [ "$PULL_ONLY" = "latest" ]; then
    PULL_ONLY="$(adb -s "$DEV" shell "ls -1 ${REMOTE_LAB} 2>/dev/null | sort | tail -1" | tr -d '\r')"
  fi
  [ -n "$PULL_ONLY" ] || { echo "No lab reports found on ${DEV} under ${REMOTE_LAB}" >&2; exit 1; }
  pull_and_analyze "$PULL_ONLY"
  exit $?
fi

if [ "$MODE" = "all" ]; then
  SCENARIOS="S1,S2,S3,S4,S5,S6"
elif [ "$MODE" = "auto" ]; then
  if [ -n "$SINCE_REF" ]; then
    SCENARIOS="$(python3 "${REPO}/tools/lab/lab-analyze.py" --repo "$REPO" --select-scenarios "$SINCE_REF")"
  else
    SCENARIOS="$(python3 "${REPO}/tools/lab/lab-analyze.py" --repo "$REPO" --select-scenarios)"
  fi
fi

[ -n "$SCENARIOS" ] || { echo "FAILED: empty scenario list" >&2; exit 1; }
echo ">>> scenarios selected: ${SCENARIOS}"

echo ">>> building APK (includes mandatory :engine:test safety gate)"
(cd "$REPO" && ./gradlew --console=plain assembleDebug)
APK="${REPO}/app/build/outputs/apk/debug/app-debug.apk"
[ -f "$APK" ] || { echo "FAILED: APK missing at $APK" >&2; exit 1; }
echo ">>> built $(du -h "$APK" | cut -f1): $APK"

[ "$BUILD_ONLY" -eq 1 ] && exit 0

ensure_adb
BEFORE="$(adb -s "$DEV" shell "ls -1 ${REMOTE_LAB} 2>/dev/null | sort | tail -1" | tr -d '\r')"

echo ">>> installing APK on ${DEV}"
adb -s "$DEV" install -r "$APK"

echo ">>> launching STRIDE Next « Test développeur » (${SCENARIOS})"
adb -s "$DEV" shell am start -n "${PKG}/.MainActivity" --es lab "${SCENARIOS}" >/dev/null

echo ">>> waiting for physical run to finish on the treadmill (Ctrl-C to stop waiting; use --pull-only later)…"
RUN_ID=""
while true; do
  LATEST="$(adb -s "$DEV" shell "ls -1 ${REMOTE_LAB} 2>/dev/null | sort | tail -1" | tr -d '\r')"
  if [ -n "$LATEST" ] && [ "$LATEST" != "$BEFORE" ]; then
    RUN_ID="$LATEST"
    if adb -s "$DEV" shell "grep -q '\"finished\": true' ${REMOTE_LAB}/${RUN_ID}/report.json 2>/dev/null"; then
      break
    fi
  fi
  sleep 3
done

pull_and_analyze "$RUN_ID"
