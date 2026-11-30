#!/usr/bin/env bash
# fetch-tools.sh : 빌드에 쓰는 도구를 android/.cache 로 내려받는다. 이미 있는 파일은 그대로 둔다.
# 출처: Maven Central(repo1.maven.org), PyPI. D8(선택 사항)만 storage.googleapis.com/r8-releases 에서 받는다.
# Maven Central은 빠르게 연달아 받으면 HTTP 429를 돌려주므로 mcget.sh와 아래 mvn 옵션으로 쉬어 가며 다시 받는다.
#   --with-test : 스모크 테스트용 Robolectric과 안드로이드 런타임 jar(약 420 MB)도 받는다.
#   FILM36_SEED_LIB=<폴더> : 같은 jar를 이미 받아 둔 lib 폴더가 있으면 내려받지 않고 거기서 복사한다(해시는 똑같이 검사한다).
set -euo pipefail
. "$(dirname "$0")/env.sh"
WITH_TEST=0; [ "${1:-}" = "--with-test" ] && WITH_TEST=1
SEED="${FILM36_SEED_LIB:-}"
mkdir -p "$LIB" "$CACHE/signer"
MVN="mvn -B -q -Daether.connector.basic.threads=1 -Daether.connector.http.retryHandler.count=8 -Daether.connector.http.retryHandler.interval=8000 -Daether.connector.http.retryHandler.intervalMax=120000"
# get <Maven Central 경로> <저장할 파일> : 있으면 그대로, 씨앗 폴더에 있으면 복사, 없으면 내려받기
get() {
  [ -s "$2" ] && return 0
  mkdir -p "$(dirname "$2")"
  local rel="${2#"$LIB"/}"
  if [ -n "$SEED" ] && [ "$rel" != "$2" ] && [ -s "$SEED/$rel" ]; then cp "$SEED/$rel" "$2"; echo "    복사: $rel"; return 0; fi
  echo "    내려받기: $(basename "$2")"
  "$TOOLS/mcget.sh" "$1" "$2"
}
# apktool 3.0.3: Maven Central의 apktool-cli jar는 한 파일에 다 들어 있다(apktool, smali, aapt2, 프레임워크).
get org/apktool/apktool-cli/3.0.3/apktool-cli-3.0.3.jar "$APKTOOL_JAR"
# smali, baksmali 2.5.2와 의존 jar: 만든 dex를 풀었다가 다시 조립해 보는 독립 검사용
if [ ! -s "$LIB/smali/baksmali-2.5.2.jar" ]; then
  if [ -n "$SEED" ] && [ -s "$SEED/smali/baksmali-2.5.2.jar" ]; then mkdir -p "$LIB/smali"; cp "$SEED"/smali/*.jar "$LIB/smali/"; echo "    복사: smali/*.jar"
  else $MVN -f "$TOOLS/poms/fetch-smali.pom.xml" dependency:copy-dependencies -DoutputDirectory="$LIB/smali" -DincludeScope=runtime; fi
fi
# apksig 2.3.0: Maven Central에 있는 유일한 apksig(서명 v1, v2. v3 없음)
get com/android/tools/build/apksig/2.3.0/apksig-2.3.0.jar "$LIB/apksig/apksig-2.3.0.jar"
# Java를 dex로: dx 재배포판과 컴파일용 안드로이드 14 프레임워크 클래스
get com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar "$DX_JAR"
get org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar "$ANDROID_JAR"
# D8은 Maven Central에 없다. --dex d8 로 빌드할 때만 필요하므로 받지 못해도 넘어간다.
if [ ! -s "$R8_JAR" ]; then
  mkdir -p "$(dirname "$R8_JAR")"
  if [ -n "$SEED" ] && [ -s "$SEED/r8/$(basename "$R8_JAR")" ]; then cp "$SEED/r8/$(basename "$R8_JAR")" "$R8_JAR"; echo "    복사: r8/$(basename "$R8_JAR")"
  else curl -fsS -o "$R8_JAR" https://storage.googleapis.com/r8-releases/raw/8.13.17/r8lib.jar || { rm -f "$R8_JAR"; echo "fetch-tools.sh: D8을 받지 못했어요(--dex d8 빌드만 못 씁니다)." >&2; }; fi
fi
# 파이썬 venv: androguard(매니페스트, 인증서 읽기), apksigtool(apksig와 무관한 v2 서명 검증기)
[ -x "$PY" ] || python3 -m venv "$CACHE/venv"
"$PY" -c 'import androguard, apksigtool' 2>/dev/null || "$CACHE/venv/bin/pip" install -q --disable-pip-version-check androguard==4.1.4 apksigtool==0.1.0
# apksig를 부르는 작은 프로그램 둘
[ -s "$CACHE/signer/SignApk.class" ] && [ "$CACHE/signer/SignApk.class" -nt "$TOOLS/signer/SignApk.java" ] || javac -nowarn -cp "$LIB/apksig/apksig-2.3.0.jar" -d "$CACHE/signer" "$TOOLS"/signer/*.java 2> >(grep -v '^Picked up ' >&2)
# 받은 파일이 기록해 둔 해시와 같은지(없는 D8은 건너뛴다)
( cd "$LIB" && sha256sum -c --quiet --ignore-missing "$TOOLS/SHA256SUMS" )
[ -s "$APKTOOL_JAR" ] && [ -s "$DX_JAR" ] && [ -s "$ANDROID_JAR" ] && [ -s "$LIB/apksig/apksig-2.3.0.jar" ] && [ -s "$LIB/smali/smali-2.5.2.jar" ] || { echo "fetch-tools.sh: 빠진 도구가 있어요" >&2; exit 1; }
if [ $WITH_TEST -eq 1 ]; then
  # Robolectric 4.14.1과 의존 jar. androidx.test:monitor는 Maven Central에 없어서 빼고 받는다(대신 test/shim을 쓴다).
  [ -s "$CACHE/test-lib/robolectric-4.14.1.jar" ] || $MVN -f "$TOOLS/poms/fetch-robolectric.pom.xml" dependency:copy-dependencies -DoutputDirectory="$CACHE/test-lib" -DincludeScope=runtime
  # Robolectric이 실행할 진짜 안드로이드 프레임워크 코드(API 29, 30)
  for v in 10-robolectric-5803371-i7 11-robolectric-6757853-i7; do
    get "org/robolectric/android-all-instrumented/$v/android-all-instrumented-$v.jar" "$CACHE/android-all/android-all-instrumented-$v.jar"
  done
  # 공개 API 목록(API 29, 30)과 그것을 읽는 animal-sniffer: 래퍼가 minSdk에 없는 API나 숨은 API를 쓰지 않는지 보는 데 쓴다
  get org/codehaus/mojo/animal-sniffer/1.23/animal-sniffer-1.23.jar "$CACHE/test-lib/animal-sniffer-1.23.jar"
  for l in 29 30; do
    get "com/toasttab/android/gummy-bears-api-$l/0.16.0/gummy-bears-api-$l-0.16.0.signature" "$CACHE/api/gummy-bears-api-$l-0.16.0.signature"
  done
  # API 34는 위에서 받은 컴파일용 jar를 실행 중에 계측해서 쓰므로 따로 받을 것이 없다.
  # 미리 계측된 jar(android-all-instrumented-14-robolectric-10818077-i7.jar)를 android-all 폴더에 넣어 두면 그것을 쓴다.
  ( cd "$CACHE" && sha256sum -c --quiet --ignore-missing "$TOOLS/SHA256SUMS.test" )
fi
echo "fetch-tools.sh: 도구가 모두 준비됐어요 ($CACHE)"
