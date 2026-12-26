#!/usr/bin/env bash
set -euo pipefail
APK="${1:?Usage: min-api.sh path/to/app-debug.apk}"
PKG="ru.mkwmusic.app"

adb wait-for-device
adb shell am force-stop "$PKG" || true
adb install -r "$APK"
adb shell dumpsys gfxinfo "$PKG" reset >/dev/null 2>&1 || true
START=$(adb shell am start -W -n "$PKG/.AppActivity" 2>&1)
printf '%s\n' "$START"
TOTAL=$(printf '%s\n' "$START" | sed -n 's/^TotalTime: *//p' | tail -n1 | tr -d '\r')
printf '### Android 7.0 cold-start check\n- Activity launch TotalTime: %s ms\n' "${TOTAL:-not reported}" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"

for i in $(seq 1 30); do
  if adb shell pidof "$PKG" >/dev/null 2>&1; then break; fi
  sleep 1
done
sleep 8

LOG=$(adb logcat -d -t 4000)
if printf '%s\n' "$LOG" | grep -A12 -B2 'FATAL EXCEPTION' | grep -q "$PKG"; then
  echo "Android app crashed on API 24"
  printf '%s\n' "$LOG" | grep -A20 -B3 'FATAL EXCEPTION' | tail -n 80
  exit 1
fi
if printf '%s\n' "$LOG" | grep -q 'MKWWebViewStartup.*WebView startup failed'; then
  echo "Async WebView warm-up failed; checking the normal WebView fallback."
  printf '%s\n' "$LOG" | grep -A10 -B3 'MKWWebViewStartup' || true
  printf '\n- Async WebView warm-up: fallback path used; Activity/UI checks below determine compatibility.\n' >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
fi

adb shell uiautomator dump /sdcard/mkw-window.xml >/dev/null 2>&1 || true
UI=$(adb shell cat /sdcard/mkw-window.xml 2>/dev/null || true)
if printf '%s' "$UI" | grep -q 'Не удалось запустить WebView'; then
  echo "WebView startup error dialog shown on API 24"
  exit 1
fi
if ! adb shell dumpsys activity activities | grep -q "$PKG/.AppActivity"; then
  echo "AppActivity is not active on API 24"
  printf '%s\n' "$LOG" | tail -n 120
  exit 1
fi

MEM=$(adb shell dumpsys meminfo "$PKG" | grep -E 'TOTAL PSS|Native Heap|Dalvik Heap' | head -n 5 || true)
GFX=$(adb shell dumpsys gfxinfo "$PKG" framestats 2>/dev/null | tail -n 45 || true)
printf '\n### API 24 memory snapshot\n\n%s\n' "$MEM" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
printf '\n### API 24 frame timing snapshot\n\n\`\`\`text\n%s\n\`\`\`\n' "$GFX" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "API 24 launch passed."
