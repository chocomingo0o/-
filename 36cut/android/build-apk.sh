#!/usr/bin/env bash
# build-apk.sh : 36컷 현상소 APK를 처음부터 끝까지 만든다. 안드로이드 SDK 없이 Java 21, Python 3, Node만 쓴다.
#
#   ./build-apk.sh [--keystore-props 파일] [--out 파일] [--skip-web-check] [--no-smoke-test] [--dex dx|d8]
#
#   [1] 웹 앱 확인      node tools/build.mjs --check (www/index.html이 src와 같은지)
#   [2] 래퍼 컴파일     javac --release 8 -> dx -> classes.dex
#   [3] 트리 조립       AndroidManifest.xml, apktool.yml, res/, assets/www(= ../www 복사), classes.dex
#   [4] apktool b       매니페스트와 res를 aapt2로 묶고 zip으로
#   [5] jarsigner       v1(JAR) 서명
#   [6] zipalign.py     무압축 항목 4바이트 정렬, 시간 고정
#   [7] apksig          v2 서명 (정렬 뒤에 해야 한다: v2는 zip의 모든 바이트를 덮는다)
#   [8] 검사            tools/verify.sh 전부, 매니페스트의 권한과 기능, APK 안의 classes.dex와 assets/www가 넣은 것과 같은지,
#                       dex 안의 브리지 메서드, test/run-tests.sh (래퍼를 JVM에서 실행해 보는 스모크 테스트)
#   [9] 결과            ../release/36cut-v<versionName>.apk 와 .sha256
#
#   --keystore-props  서명 키 설정 파일(storeFile, storePassword, keyAlias, keyPassword. storeFile이 상대 경로면 그 파일 기준).
#                     기본값은 keystore/keystore.properties. 없으면 새 키를 만들어 거기에 둔다.
#   --out             결과 APK 경로. 기본값은 ../release/36cut-v<versionName>.apk
#   --skip-web-check  [1]을 건너뛴다(FILM36_SKIP_WEB_CHECK=1 도 같다). 웹 앱을 고치는 중이라 www가 src와 다를 때만 쓴다.
#   --no-smoke-test   스모크 테스트를 건너뛴다. 처음 돌릴 때 Robolectric과 안드로이드 런타임(약 420 MB)을 받기 때문에 급할 때만 쓴다.
#   --dex d8          dx 대신 D8으로 바꾼다(기본은 dx. 이유는 README.md).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/tools/env.sh"
V11_CERT=268d5fbd58a4f1e2a2cc280477600d312a4989e24052dd9140b08f68d3779c38   # 배포된 v1.1 APK의 서명 인증서 SHA-256

PROPS=""; OUT=""; SKIP_WEB="${FILM36_SKIP_WEB_CHECK:-0}"; DEX="${DEX:-dx}"; SMOKE=1
while [ $# -gt 0 ]; do
  case "$1" in
    --keystore-props) PROPS="${2:?--keystore-props 뒤에 파일이 필요해요}"; shift 2 ;;
    --out)            OUT="${2:?--out 뒤에 파일이 필요해요}"; shift 2 ;;
    --skip-web-check) SKIP_WEB=1; shift ;;
    --dex)            DEX="${2:?--dex 뒤에 dx 또는 d8}"; shift 2 ;;
    --no-smoke-test)  SMOKE=0; shift ;;
    --smoke-test)     SMOKE=1; shift ;;
    -h|--help)        awk 'NR>1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "모르는 옵션: $1" >&2; exit 2 ;;
  esac
done

need_tools
VN="$(sed -n 's/^ *versionName: *//p' "$ANDROID_DIR/apktool.yml" | tr -d "'\"\r")"
VC="$(sed -n 's/^ *versionCode: *//p' "$ANDROID_DIR/apktool.yml" | tr -d "'\"\r")"
[ -n "$VN" ] && [ -n "$VC" ] || { echo "apktool.yml에서 versionName, versionCode를 읽지 못했어요" >&2; exit 1; }
[ -n "$OUT" ] || OUT="$REPO_DIR/release/36cut-v$VN.apk"
mkdir -p "$WORK" "$(dirname "$OUT")"
OUT="$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")"
W="$WORK/build"; rm -rf "$W"; mkdir -p "$W"

echo "=== [1/9] 웹 앱 확인"
[ -s "$REPO_DIR/www/index.html" ] || { echo "www/index.html이 없어요" >&2; exit 1; }
if [ "$SKIP_WEB" = "1" ]; then
  echo "    건너뜀(--skip-web-check). www/index.html이 src와 같은지 확인하지 않았어요."
else
  ( cd "$REPO_DIR" && node tools/build.mjs --check ) || { echo "웹 앱이 최신이 아니에요. 36cut 폴더에서 node tools/build.mjs 를 돌리거나, 알고 하는 것이면 --skip-web-check 를 붙이세요." >&2; exit 1; }
fi

echo "=== [2/9] 래퍼 컴파일 ($DEX)"
"$TOOLS/javac2dex.sh" "$ANDROID_DIR/java" "$W/dex" "$DEX"

echo "=== [3/9] 트리 조립"
T="$W/tree"; mkdir -p "$T/assets"
cp "$ANDROID_DIR/AndroidManifest.xml" "$ANDROID_DIR/apktool.yml" "$T/"
cp -r "$ANDROID_DIR/res" "$T/res"
cp -r "$REPO_DIR/www" "$T/assets/www"
find "$T/assets/www" -name '.*' -not -name '.' -exec rm -rf {} +     # .DS_Store 같은 숨은 파일은 넣지 않는다
cp "$W/dex/classes.dex" "$T/classes.dex"
echo "    assets/www: 파일 $(find "$T/assets/www" -type f | wc -l)개, $(du -sk "$T/assets/www" | cut -f1) KB"

echo "=== [4/9] apktool b"
jv -jar "$APKTOOL_JAR" b -f --no-crunch -p "$FRAMEWORK_DIR" -o "$W/unsigned.apk" "$T"
read -r PKG BVC BVN MINSDK TARGETSDK < <("$PY" -I "$TOOLS/scripts/manifest_dump.py" "$W/unsigned.apk" --summary)
echo "    package=$PKG versionCode=$BVC versionName=$BVN minSdk=$MINSDK targetSdk=$TARGETSDK"

echo "=== [5/9] jarsigner (v1)"
if [ -z "$PROPS" ]; then
  PROPS="$ANDROID_DIR/keystore/keystore.properties"
  if [ ! -s "$PROPS" ]; then
    # 키가 하나도 없을 때만 새로 만든다. 이 키로 서명한 APK는 다른 키로 서명된 기존 설치본 위에 덮어 깔 수 없다.
    mkdir -p "$ANDROID_DIR/keystore"
    [ ! -e "$ANDROID_DIR/keystore/36cut-release.jks" ] || { echo "keystore/36cut-release.jks는 있는데 keystore.properties가 없어요. 덮어쓰지 않고 멈춥니다." >&2; exit 1; }
    NEWPASS="$(python3 -c 'import secrets; print(secrets.token_urlsafe(18))')"; export NEWPASS
    keytool -genkeypair -keystore "$ANDROID_DIR/keystore/36cut-release.jks" -storetype PKCS12 -alias 36cut -keyalg RSA -keysize 4096 \
      -sigalg SHA256withRSA -validity 12000 -dname "CN=36cut darkroom release, O=personal, C=KR" \
      -storepass:env NEWPASS -keypass:env NEWPASS 2>&1 | grep -vE '^Picked up |^Generating|^\s*for: ' || true
    [ -s "$ANDROID_DIR/keystore/36cut-release.jks" ] || { echo "keytool이 키를 만들지 못했어요" >&2; exit 1; }
    ( umask 077; printf 'storeFile=36cut-release.jks\nstoreType=PKCS12\nstorePassword=%s\nkeyAlias=36cut\nkeyPassword=%s\n' "$NEWPASS" "$NEWPASS" > "$PROPS" )
    chmod 600 "$PROPS" "$ANDROID_DIR/keystore/36cut-release.jks"
    echo "    ******************************************************************"
    echo "    알림: 서명 키가 없어서 새로 만들었어요: $ANDROID_DIR/keystore/"
    echo "    이 폴더는 깃에 올라가지 않아요. 비밀번호가 든 keystore.properties와 함께 안전한 곳에 따로 보관하세요."
    echo "    앞으로 나올 모든 업데이트는 같은 키로 서명해야 덮어 깔 수 있어요."
    echo "    v1.1을 서명한 키가 아니므로, v1.1이 깔린 기기에는 기존 앱을 지운 뒤에만 깔 수 있어요."
    echo "    ******************************************************************"
  fi
fi
[ -s "$PROPS" ] || { echo "서명 키 설정 파일이 없어요: $PROPS" >&2; exit 1; }
SF="$(prop storeFile "$PROPS")"; ALIAS="$(prop keyAlias "$PROPS")"
[ -n "$SF" ] && [ -n "$ALIAS" ] || { echo "$PROPS 에 storeFile, keyAlias가 있어야 해요" >&2; exit 1; }
case "$SF" in /*) KS="$SF" ;; *) KS="$(cd "$(dirname "$PROPS")" && pwd)/$SF" ;; esac
SP_ENV="$(prop storePassword "$PROPS")"; KP_ENV="$(prop keyPassword "$PROPS")"; [ -n "$KP_ENV" ] || KP_ENV="$SP_ENV"; export SP_ENV KP_ENV
[ -s "$KS" ] || { echo "키 저장소 파일이 없어요: $KS" >&2; exit 1; }
echo "    키: $KS (alias $ALIAS)"
jarsigner -keystore "$KS" -storepass:env SP_ENV -keypass:env KP_ENV -sigalg SHA256withRSA -digestalg SHA-256 -sigfile CERT \
  -signedjar "$W/v1.apk" "$W/unsigned.apk" "$ALIAS" 2>&1 < /dev/null | grep -vE '^Picked up |^$|^Warning: *$|self-signed' || true
[ -s "$W/v1.apk" ] || { echo "jarsigner가 실패했어요" >&2; exit 1; }

echo "=== [6/9] zipalign"
"$PY" -I "$TOOLS/scripts/zipalign.py" align --fixed-time "$W/v1.apk" "$W/aligned.apk"

echo "=== [7/9] apksig (v2)"
jv $JDK_EXPORTS -cp "$APKSIG_CP" SignApk "$W/aligned.apk" "$W/signed.apk" "$KS" "$ALIAS" env:SP_ENV env:KP_ENV "$MINSDK"

echo "=== [8/9] 검사"
EXPECT_PACKAGE=kr.film36.darkroom EXPECT_VERSION_CODE="$VC" EXPECT_VERSION_NAME="$VN" "$TOOLS/verify.sh" "$W/signed.apk" | tee "$W/verify.log"
"$PY" -I "$TOOLS/scripts/check_manifest.py" "$W/signed.apk"
unzip -p "$W/signed.apk" classes.dex | cmp -s - "$W/dex/classes.dex" || { echo "APK 안의 classes.dex가 방금 컴파일한 것과 달라요" >&2; exit 1; }
echo "--- classes.dex: 방금 컴파일한 것과 같음 ($(sha256sum "$W/dex/classes.dex" | cut -c1-16)...)"
# 페이지가 부르는 브리지 메서드: dex 안에 @JavascriptInterface가 붙은 채로, 약속한 이름과 형식 그대로 있어야 한다
jv -cp "$(smali_cp)" org.jf.baksmali.Main d -o "$W/smali" "$W/dex/classes.dex"
BRIDGE="$(awk '/^\.method/ { m = $NF } /^ *\.annotation runtime Landroid\/webkit\/JavascriptInterface;/ { print m }' "$W/smali/kr/film36/darkroom/MainActivity\$Bridge.smali" | sort | tr '\n' ' ')"
WANT='cancel(Ljava/lang/String;)Z close(Ljava/lang/String;)Ljava/lang/String; keepAwake(Z)V lockOrientation(Z)V open(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String; setBars(Ljava/lang/String;Z)V setShutterKeys(Z)V write(Ljava/lang/String;Ljava/lang/String;)Z '
[ "$BRIDGE" = "$WANT" ] || { printf '브리지 메서드가 약속과 달라요\n  있는 것: %s\n  약속:    %s\n' "$BRIDGE" "$WANT" >&2; exit 1; }
echo "--- 브리지: @JavascriptInterface 메서드 $(echo $BRIDGE | wc -w)개가 약속한 이름과 형식 그대로 dex에 있음"
"$PY" -I "$TOOLS/scripts/check_assets.py" "$W/signed.apk" "$REPO_DIR/www"
if [ $SMOKE -eq 1 ]; then
  # dex로 바꾼 바로 그 클래스 파일을, 방금 만든 APK의 매니페스트와 리소스, assets 위에서 실행한다
  "$ANDROID_DIR/test/run-tests.sh" --apk "$W/signed.apk" --classes "$W/dex/classes"
else
  echo "--- 스모크 테스트: 건너뜀(--no-smoke-test)"
fi

echo "=== [9/9] 결과"
cp "$W/signed.apk" "$OUT"
( cd "$(dirname "$OUT")" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" && cat "$(basename "$OUT").sha256" )
echo "완성: $OUT ($(stat -c %s "$OUT") bytes, versionName $VN, versionCode $VC)"
CERT="$(sed -n 's/^ *cert SHA-256: *//p' "$W/verify.log" | head -1)"
if [ "$CERT" = "$V11_CERT" ]; then
  echo "서명 키: v1.1과 같은 키예요. v1.1이 깔린 기기에 그대로 덮어 깔 수 있어요."
else
  echo "서명 키: v1.1을 서명한 키가 아니에요(인증서 SHA-256 ${CERT:0:16}...). v1.1이 깔린 기기에서는 기존 앱을 지운 뒤에 깔아야 해요."
  echo "         지우면 앱 안에 저장된 것(설정, 내 룩, 레시피)도 지워져요. 원래 키가 있으면 --keystore-props 로 넘기세요."
fi
echo "알아 둘 것: 실제 기기에 깔아 보거나 실행해 본 적은 없는 APK예요."
