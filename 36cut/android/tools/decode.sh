#!/usr/bin/env bash
# decode.sh <apk> <출력 폴더> : APK를 apktool로 풀어 본다(매니페스트 글자, apktool.yml, res, smali, assets).
set -euo pipefail
. "$(dirname "$0")/env.sh"
[ $# -eq 2 ] || { echo "사용법: decode.sh <apk> <출력 폴더>" >&2; exit 2; }
need_tools
jv -jar "$APKTOOL_JAR" d -f -p "$FRAMEWORK_DIR" -o "$2" "$1"
grep -A2 -E '^(sdkInfo|versionInfo):' "$2/apktool.yml"
