#!/usr/bin/env bash
# Запускается внутри эмулятора (см. .github/workflows/android.yml, job smoke).
# Использование: smoke.sh путь/к/debug.apk папка-для-результатов
set -u
APK="$1"
OUT="$2"
mkdir -p "$OUT"
adb wait-for-device
adb logcat -c || true
adb install -r -t "$APK" > "$OUT/install.txt" 2>&1
cat "$OUT/install.txt"
PACKAGE="ru.mkwmusic.app"
adb shell dumpsys gfxinfo "$PACKAGE" reset >/dev/null 2>&1 || true
result=0
python3 android/ci/smoke.py "$OUT" > "$OUT/smoke.log" 2>&1 || result=$?
adb shell dumpsys gfxinfo "$PACKAGE" framestats > "$OUT/gfxinfo_framestats.txt" 2>&1 || true
adb shell dumpsys meminfo "$PACKAGE" > "$OUT/memory_after_smoke.txt" 2>&1 || true
cat "$OUT/smoke.log" | tail -n 80
adb logcat -d > "$OUT/logcat_full.txt" 2>&1 || true
grep -E "MKWWeb|MKWApp|AndroidRuntime|FATAL|MKWSHIM" "$OUT/logcat_full.txt" > "$OUT/logcat_mkw.txt" || true
tail -n 300 "$OUT/logcat_full.txt" > "$OUT/logcat_tail.txt" || true
rm -f "$OUT/logcat_full.txt"
if [ "$result" -ne 0 ]; then
  grep -E 'FATAL EXCEPTION|Process: ru.mkwmusic.app|Caused by:|at ru.mkwmusic.app' "$OUT/logcat_mkw.txt" | tail -n 25
fi
exit "$result"
