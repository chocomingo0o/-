# build-apk.sh와 tools/*.sh가 함께 읽는 설정. 안드로이드 SDK 없이 Java 21, Python 3, Node만 쓴다.
# 경로는 모두 이 파일 위치에서 계산한다(저장소를 어디에 두어도 된다).
TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(dirname "$TOOLS")"
REPO_DIR="$(dirname "$ANDROID_DIR")"                         # 36cut/
CACHE="${FILM36_CACHE:-$ANDROID_DIR/.cache}"                # 내려받은 도구(깃에 올리지 않음)
LIB="$CACHE/lib"
WORK="$ANDROID_DIR/work"                                    # 빌드 중간 결과(깃에 올리지 않음)
APKTOOL_JAR="$LIB/apktool/apktool-cli-3.0.3.jar"            # apktool 3.0.3 한 파일 jar(리눅스용 aapt2와 프레임워크 포함)
ANDROID_JAR="$LIB/android/android-all-14-robolectric-10818077.jar"   # 안드로이드 14(API 34) 프레임워크 클래스. 컴파일할 때만 쓴다.
DX_JAR="$LIB/dx/dalvik-dx-16.0.1.jar"
R8_JAR="$LIB/r8/r8lib-8.13.17.jar"
APKSIG_CP="$LIB/apksig/apksig-2.3.0.jar:$CACHE/signer"
# apksig 2.3.0은 JDK 내부 클래스(sun.security.*)를 써서 JDK 9 이상에서는 아래 옵션이 있어야 한다.
JDK_EXPORTS="--add-exports java.base/sun.security.x509=ALL-UNNAMED --add-exports java.base/sun.security.pkcs=ALL-UNNAMED --add-exports java.base/sun.security.util=ALL-UNNAMED"
FRAMEWORK_DIR="$CACHE/framework"                            # apktool이 처음 쓸 때 1.apk를 풀어 두는 곳
PY="$CACHE/venv/bin/python"                                 # androguard, apksigtool이 든 venv
smali_cp() { ls "$LIB"/smali/*.jar | tr '\n' ':'; }
# 기계에 설정된 JAVA_TOOL_OPTIONS는 건드리지 않고, 그 때문에 찍히는 "Picked up ..." 줄만 걸러 낸다.
jv() { java "$@" 2> >(grep -v '^Picked up ' >&2); }
# prop <키> <properties 파일>
prop() { sed -n "s/^$1=//p" "$2" | head -1 | tr -d '\r'; }
need_tools() { [ -s "$APKTOOL_JAR" ] && [ -x "$PY" ] && [ -s "$CACHE/signer/SignApk.class" ] || "$TOOLS/fetch-tools.sh"; }
