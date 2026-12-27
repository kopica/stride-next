#!/usr/bin/env bash
set -euo pipefail

# STRIDE Next guided installer (macOS / Linux / WSL)
# Connects over Wi-Fi ADB, disables com.ifit.eru, installs the APK, and launches STRIDE Next.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_ID="dev.stride.next"
MAIN_ACTIVITY="dev.stride.next/.MainActivity"
DEFAULT_DEBUG_APK="$REPO_ROOT/app/build/outputs/apk/debug/app-debug.apk"

DEVICE="${STRIDE_DEVICE:-}"
APK_PATH=""
DISABLE_IFIT=1
BUILD_IF_MISSING=0

usage() {
  cat <<'EOF'
Usage: ./tools/install.sh [options]

Options:
  --device <ip[:port]>   Console Wi-Fi ADB address (default port: 5555)
  --apk <path>           Path to stride-next APK to install
  --build                Build debug APK with ./gradlew if no APK is found
  --skip-ifit-disable    Do not disable com.ifit.eru / com.ifit.standalone
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --device)
      DEVICE="${2:-}"
      shift 2
      ;;
    --apk)
      APK_PATH="${2:-}"
      shift 2
      ;;
    --build)
      BUILD_IF_MISSING=1
      shift
      ;;
    --skip-ifit-disable)
      DISABLE_IFIT=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

echo "=== STRIDE Next Installer ==="
echo "Make sure you have read SAFETY.md and completed console preparation (docs/INSTALL.md)."
echo

if ! command -v adb >/dev/null 2>&1; then
  echo "Error: 'adb' not found in PATH." >&2
  echo "Install Android Platform Tools: https://developer.android.com/tools/releases/platform-tools" >&2
  exit 1
fi

# Resolve APK path
if [[ -z "$APK_PATH" ]]; then
  # Look for a downloaded release APK in current directory or repo root
  shopt -s nullglob
  CANDIDATES=("$PWD"/stride-next*.apk "$REPO_ROOT"/stride-next*.apk)
  shopt -u nullglob
  if [[ ${#CANDIDATES[@]} -gt 0 ]]; then
    APK_PATH="${CANDIDATES[0]}"
  elif [[ -f "$DEFAULT_DEBUG_APK" ]]; then
    APK_PATH="$DEFAULT_DEBUG_APK"
  fi
fi

if [[ -z "$APK_PATH" || ! -f "$APK_PATH" ]]; then
  if [[ "$BUILD_IF_MISSING" -eq 1 ]]; then
    echo "Building debug APK with Gradle..."
    (cd "$REPO_ROOT" && ./gradlew :app:assembleDebug)
    APK_PATH="$DEFAULT_DEBUG_APK"
  else
    echo "No APK found automatically."
    echo "Download stride-next-*.apk from GitHub Releases and pass --apk <path>,"
    echo "or re-run with --build (requires JDK 17 + Android SDK)."
    exit 1
  fi
fi

echo "Using APK: $APK_PATH"

# Ask for device IP if not provided
if [[ -z "$DEVICE" ]]; then
  read -r -p "Enter treadmill console IP address (e.g. 192.168.1.50): " DEVICE
fi

if [[ -z "$DEVICE" ]]; then
  echo "Error: Console IP address is required." >&2
  exit 1
fi

if [[ "$DEVICE" != *:* ]]; then
  DEVICE="${DEVICE}:5555"
fi

echo
echo "Connecting to $DEVICE..."
adb connect "$DEVICE"

STATE="$(adb -s "$DEVICE" get-state 2>/dev/null || true)"
if [[ "$STATE" != "device" ]]; then
  echo
  echo "Connection state is '${STATE:-unknown}'."
  echo "If the console asks 'Allow USB debugging?', tick 'Always allow' and tap 'Allow',"
  echo "then re-run this script."
  exit 1
fi

if [[ "$DISABLE_IFIT" -eq 1 ]]; then
  echo
  echo "Disabling iFit Admin (com.ifit.eru) to prevent lockout..."
  adb -s "$DEVICE" shell pm disable-user --user 0 com.ifit.eru || true
  adb -s "$DEVICE" shell appops set com.ifit.eru SYSTEM_ALERT_WINDOW ignore >/dev/null 2>&1 || true
  adb -s "$DEVICE" shell appops set com.ifit.eru WRITE_SETTINGS ignore >/dev/null 2>&1 || true
  if adb -s "$DEVICE" shell pm list packages com.ifit.standalone | grep -q "com.ifit.standalone"; then
    echo "Disabling iFit app (com.ifit.standalone)..."
    adb -s "$DEVICE" shell pm disable-user --user 0 com.ifit.standalone || true
  fi
fi

echo
echo "Installing STRIDE Next ($APP_ID)..."
adb -s "$DEVICE" install -r "$APK_PATH"

echo
echo "Launching STRIDE Next..."
adb -s "$DEVICE" shell am start -n "$MAIN_ACTIVITY"

echo
echo "Done! On the console:"
echo "  1. Accept the USB permission prompt (tick 'Use by default')."
echo "  2. Verify board limits appear and test pulling/replacing the safety key (DMK)."
