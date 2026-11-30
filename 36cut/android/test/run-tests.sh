#!/usr/bin/env bash
# run-tests.sh : 래퍼(MainActivity.java)를 JVM에서 실제로 실행해 보는 스모크 테스트. 기기도 에뮬레이터도 없이 돈다.
#
#   ./run-tests.sh [--apk 파일] [--sdk "29 30 34"] [-v]
#
#   Robolectric 4.14.1이 진짜 안드로이드 프레임워크 코드(API 29, 30, 34)를 JVM에 올리고 그 위에서 래퍼를 돌린다.
#   WebView 엔진(크로미움), 카메라, MediaStore 제공자, 시스템 권한 창은 진짜가 아니다(README.md 참고).
#   --apk  매니페스트, 리소스, assets를 읽어 올 APK. 주지 않으면 fixture-www 로 작은 APK를 만들어 쓴다.
#   --sdk  돌릴 API 수준(기본 "29 30 34")
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/../tools/env.sh"
APK=""; SDKS="29 30 34"; VERBOSE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --apk) APK="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"; shift 2 ;;
    --sdk) SDKS="$2"; shift 2 ;;
    -v) VERBOSE=1; shift ;;
    *) echo "모르는 옵션: $1" >&2; exit 2 ;;
  esac
done
need_tools
[ -s "$CACHE/test-lib/robolectric-4.14.1.jar" ] && [ -s "$CACHE/android-all/android-all-instrumented-10-robolectric-5803371-i7.jar" ] || "$TOOLS/fetch-tools.sh" --with-test
W="$WORK/test"; rm -rf "$W"; mkdir -p "$W/app" "$W/shim" "$W/tests" "$W/config/com/android/tools" "$W/android-all"
TESTLIB="$(ls "$CACHE"/test-lib/*.jar | tr '\n' ':')"
JAVAC() { javac -Xlint:-options -nowarn -encoding UTF-8 "$@" 2> >(grep -vE '^Picked up |^Note: ' >&2); }

echo "=== 컴파일"
# 래퍼는 APK에 넣을 때와 같은 옵션으로(--release 8), 같은 프레임워크 jar에 맞춰 컴파일한다
JAVAC --release 8 -cp "$ANDROID_JAR" -d "$W/app" $(find "$ANDROID_DIR/java" -name '*.java' | sort)
JAVAC --release 8 -cp "$ANDROID_JAR" -d "$W/shim" $(find "$HERE/shim" -name '*.java' | sort)
JAVAC --release 11 -cp "$W/app:$W/shim:$TESTLIB$ANDROID_JAR" -d "$W/tests" $(find "$HERE/src" -name '*.java' | sort)

echo "=== 시험용 APK"
if [ -z "$APK" ]; then
  T="$W/tree"; mkdir -p "$T/assets"
  cp "$ANDROID_DIR/AndroidManifest.xml" "$ANDROID_DIR/apktool.yml" "$T/"; cp -r "$ANDROID_DIR/res" "$T/res"; cp -r "$HERE/fixture-www" "$T/assets/www"
  jv -jar "$APKTOOL_JAR" b -f --no-crunch -p "$FRAMEWORK_DIR" -o "$W/fixture.apk" "$T" > "$W/apktool.log" 2>&1 || { cat "$W/apktool.log"; exit 1; }
  APK="$W/fixture.apk"
fi
echo "    $APK"
# Robolectric이 읽는 설정: 이 APK의 매니페스트(진짜 PackageParser가 읽는다), resources.arsc, assets를 쓴다
printf 'android_resource_apk=%s\nandroid_custom_package=kr.film36.darkroom\n' "$APK" > "$W/config/com/android/tools/test_config.properties"

# 실행할 안드로이드 런타임 jar. 내려받지 않고 이 폴더에 있는 것만 쓴다(robolectric.offline).
ln -sf "$CACHE"/android-all/*.jar "$ANDROID_JAR" "$W/android-all/"
# Robolectric은 자기가 아는 가장 새 SDK(API 35)의 jar를 "앱을 컴파일할 때 쓴 프레임워크 리소스"로 한 번 연다.
# 그 jar(약 200 MB)는 받지 않고 API 34 jar를 그 이름으로 걸어 둔다. 이 앱이 쓰는 프레임워크 리소스는
# 공개 ID가 고정된 @android:style/Theme.DeviceDefault.NoActionBar 하나뿐이라 결과가 같다.
for n in android-all-instrumented-15-robolectric-12650502-i7.jar android-all-15-robolectric-12650502.jar; do
  [ -e "$W/android-all/$n" ] || ln -s "$ANDROID_JAR" "$W/android-all/$n"
done
CP="$W/tests:$W/app:$W/shim:$W/config:$TESTLIB"
TESTS="$(cd "$W/tests" && find . -name '*Test.class' | sed 's#^\./##; s#\.class$##; s#/#.#g' | sort | tr '\n' ' ')"
RC=0
for SDK in $SDKS; do
  # API 34는 미리 계측된 jar(-i7)가 있으면 그것을, 없으면 컴파일에 쓰는 일반 jar를 실행 중에 계측해서 쓴다
  PRE=true
  case "$SDK" in
    29) RT="$W/android-all/android-all-instrumented-10-robolectric-5803371-i7.jar" ;;
    30) RT="$W/android-all/android-all-instrumented-11-robolectric-6757853-i7.jar" ;;
    34) RT="$W/android-all/android-all-instrumented-14-robolectric-10818077-i7.jar"
        [ -e "$RT" ] || { RT="$W/android-all/$(basename "$ANDROID_JAR")"; PRE=false; } ;;
    *) echo "준비되지 않은 API 수준: $SDK (29, 30, 34만 됩니다)" >&2; exit 2 ;;
  esac
  [ -e "$RT" ] || { echo "안드로이드 런타임 jar가 없어요: $RT (tools/fetch-tools.sh --with-test)" >&2; exit 1; }
  echo "=== 실행: API $SDK ($(basename "$RT"))"
  # 클래스패스 끝의 $RT: JUnit이 시험 클래스를 읽을 때(메서드 시그니처에 안드로이드 클래스가 나온다) 바깥 로더가 쓸 것.
  # 실행은 Robolectric의 샌드박스 로더가 같은 jar로 한다. 꼭 "같은 API의 jar"여야 한다: 다른 API의 jar를 두면
  # 그 API에 없는 클래스가 여기서 채워져서 "API 29에 없는 클래스를 건드렸다"는 오류를 놓친다.
  set +e
  java -Drobolectric.offline=true -Drobolectric.dependency.dir="$W/android-all" -Drobolectric.enabledSdks="$SDK" \
       -Drobolectric.usePreinstrumentedJars=$PRE -Drobolectric.logging=stdout -Dfilm36.test.verbose=$VERBOSE -Dfilm36.test.apk="$APK" \
       -Djava.awt.headless=true -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -cp "$CP$RT" kr.film36.darkroom.TestMain $TESTS > "$W/run-$SDK.log" 2>&1
  R=$?
  set -e
  if [ $VERBOSE -eq 1 ] || [ $R -ne 0 ]; then grep -v '^Picked up ' "$W/run-$SDK.log"; else grep -E '^(RESULT|FAIL|SKIP)' "$W/run-$SDK.log"; fi
  [ $R -eq 0 ] || RC=1
done
[ $RC -eq 0 ] && echo "SMOKE TEST: 모두 통과 (API $SDKS)" || echo "SMOKE TEST: 실패 (기록: $W/run-<API>.log)"
exit $RC
