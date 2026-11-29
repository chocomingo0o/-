#!/usr/bin/env bash
# verify.sh <apk> : 서로 독립된 검사를 모두 돌린다. 전부 통과해야 종료 코드 0.
#   zip 무결성 / 4바이트 정렬과 resources.arsc 무압축 / 매니페스트 풀어 보기 /
#   apksig ApkVerifier(v2 경로, v1까지 강제한 경로) / jarsigner / apksigtool(apksig와 무관한 파이썬 구현) /
#   서명 인증서 / classes.dex를 baksmali로 풀고 smali로 다시 조립
# 기기에서 하는 검사(ART 검증기, 패키지 설치기)는 여기에 없다.
set -uo pipefail
. "$(dirname "$0")/env.sh"
[ $# -ge 1 ] || { echo "사용법: verify.sh <apk>" >&2; exit 2; }
need_tools || exit 1
APK="$1"; FAIL=0; N=0; BAD=""
mkdir -p "$WORK"
W="$(mktemp -d "$WORK/verify.XXXXXX")"; trap 'rm -rf "$W"' EXIT
step() { N=$((N+1)); NAME="$1"; echo "--- [$N] $1"; }
bad() { FAIL=1; BAD="$BAD [$N] $NAME;"; echo "    실패"; }
step "unzip -t";            unzip -tq "$APK" || bad
step "정렬, resources.arsc 무압축 (zipalign.py check)"; "$PY" -I "$TOOLS/scripts/zipalign.py" check "$APK" || bad
read -r PKG VC VN MINSDK TARGETSDK < <("$PY" -I "$TOOLS/scripts/manifest_dump.py" "$APK" --summary)
step "매니페스트: package=$PKG versionCode=$VC versionName=$VN minSdk=$MINSDK targetSdk=$TARGETSDK"
"$PY" -I "$TOOLS/scripts/manifest_dump.py" "$APK" || bad
[ -n "${EXPECT_PACKAGE:-}" ] && { [ "$PKG" = "$EXPECT_PACKAGE" ] || { echo "    package가 $EXPECT_PACKAGE 가 아니에요"; bad; }; }
[ -n "${EXPECT_VERSION_CODE:-}" ] && { [ "$VC" = "$EXPECT_VERSION_CODE" ] || { echo "    versionCode가 $EXPECT_VERSION_CODE 가 아니에요"; bad; }; }
[ -n "${EXPECT_VERSION_NAME:-}" ] && { [ "$VN" = "$EXPECT_VERSION_NAME" ] || { echo "    versionName이 $EXPECT_VERSION_NAME 이 아니에요"; bad; }; }
step "서명: apksig 2.3.0 ApkVerifier, 안드로이드 API $MINSDK 이상으로 본 결과 (v2 경로)"
jv $JDK_EXPORTS -cp "$APKSIG_CP" VerifyApk "$APK" "$MINSDK" || bad
if unzip -Z1 "$APK" | grep -q '^META-INF/.*\.SF$'; then
  step "서명: apksig 2.3.0 ApkVerifier, API 21 이상으로 본 결과 (v1 JAR 서명까지 검사)"
  jv $JDK_EXPORTS -cp "$APKSIG_CP" VerifyApk "$APK" 21 || bad
  step "서명: jarsigner -verify (v1)"
  JS="$(jarsigner -verify "$APK" 2>&1)"; echo "$JS" | grep -E '^jar verified|unsigned|SecurityException|error'
  echo "$JS" | grep -q '^jar verified' || bad
else
  step "서명: v1(JAR) 서명 없음 (minSdk 24 이상이면 괜찮음)"
fi
step "서명: apksigtool verify (v2를 따로 구현한 파이썬 검증기)"
"$CACHE/venv/bin/apksigtool" verify "$APK" 2>&1 | grep -v 'PROTOTYPE' ; [ "${PIPESTATUS[0]}" -eq 0 ] || bad
step "서명 방식과 인증서 (androguard)"
"$PY" -I "$TOOLS/scripts/siginfo.py" "$APK" | grep -E 'signed|META-INF|subject|SHA-256|not after|key:' || bad
step "dex: baksmali 2.5.2로 풀고 smali 2.5.2로 다시 조립"
DEXES="$(unzip -Z1 "$APK" | grep -E '^classes[0-9]*\.dex$')"
[ -n "$DEXES" ] || { echo "    classes.dex가 없어요"; bad; }
for DEX in $DEXES; do
  unzip -q -o "$APK" "$DEX" -d "$W" || bad
  jv -cp "$(smali_cp)" org.jf.baksmali.Main d -o "$W/smali-$DEX" "$W/$DEX" || bad
  jv -cp "$(smali_cp)" org.jf.smali.Main a -o "$W/re-$DEX" "$W/smali-$DEX" || bad
  [ -s "$W/re-$DEX" ] || bad
  echo "    $DEX: 클래스 $(find "$W/smali-$DEX" -name '*.smali' | wc -l)개, $(stat -c %s "$W/$DEX") bytes. 다시 조립한 결과 $(stat -c %s "$W/re-$DEX") bytes"
done
[ $FAIL -eq 0 ] && echo "VERIFY: 검사 $N가지 모두 통과  ($APK)" || echo "VERIFY: 실패 -$BAD  ($APK)"
exit $FAIL
