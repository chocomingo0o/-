#!/usr/bin/env bash
# javac2dex.sh <java 소스 폴더> <출력 폴더> [dx|d8]
#   래퍼의 Java 소스를 안드로이드 14(API 34) 프레임워크 클래스에 맞춰 컴파일하고 <출력 폴더>/classes.dex 로 바꾼다.
#     dx (기본): com.jakewharton.android.repackaged:dalvik-dx:16.0.1 (Maven Central).
#                Java 7 수준 코드만 된다: 람다, 메서드 참조, 인터페이스 default 메서드는 못 바꾼다.
#                v1.1의 classes.dex가 이 방식으로 만든 것과 명령어 단위로 같았다.
#     d8       : R8/D8 8.13.17 r8lib.jar (storage.googleapis.com/r8-releases. Maven Central에는 없다).
set -euo pipefail
. "$(dirname "$0")/env.sh"
[ $# -ge 2 ] || { echo "사용법: javac2dex.sh <java 소스 폴더> <출력 폴더> [dx|d8]" >&2; exit 2; }
SRC="$1"; OUT="$2"; MODE="${3:-dx}"
mkdir -p "$OUT"; rm -rf "$OUT/classes" "$OUT/classes.dex"; mkdir -p "$OUT/classes"
find "$SRC" -name '*.java' | sort | sed 's/.*/"&"/' > "$OUT/sources.txt"     # 따옴표: 경로에 빈칸이 있어도 되게
# 경고를 켜고(-Werror: 하나라도 있으면 멈춤) 셋만 끈다. options: "--release 8은 낡았다"는 안내,
# classfile: 프레임워크 jar 안의 숨은 애너테이션 안내, deprecation: v1.1 때부터 쓰던 옛 API(onBackPressed, 막대 색 등).
javac --release 8 -Xlint:all,-options,-classfile,-deprecation -Werror -encoding UTF-8 -cp "$ANDROID_JAR" -d "$OUT/classes" @"$OUT/sources.txt" 2> >(grep -vE '^Picked up |^Note: ' >&2)
case "$MODE" in
  dx) jv -cp "$DX_JAR" com.android.dx.command.Main --dex --output="$OUT/classes.dex" "$OUT/classes" ;;
  d8) [ -s "$R8_JAR" ] || { echo "D8(r8lib)이 없어요: $R8_JAR" >&2; exit 1; }
      JH="$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")"
      mapfile -t CLS < <(find "$OUT/classes" -name '*.class' | sort)
      jv -cp "$R8_JAR" com.android.tools.r8.D8 --release --min-api "${MIN_API:-29}" \
         --lib "$ANDROID_JAR" --lib "$JH" --output "$OUT" "${CLS[@]}" ;;
  *) echo "모르는 방식: $MODE" >&2; exit 2 ;;
esac
echo "javac2dex.sh ($MODE): $OUT/classes.dex ($(stat -c %s "$OUT/classes.dex") bytes, 클래스 $(find "$OUT/classes" -name '*.class' | wc -l)개)"
