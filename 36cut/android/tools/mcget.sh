#!/usr/bin/env bash
# mcget.sh <maven2 아래 경로> <저장할 파일> : Maven Central에서 받는다. 429나 5xx면 점점 길게 쉬었다가 다시 받는다.
#   MCGET_TRIES=<횟수> 로 시도 횟수를 줄일 수 있다(기본 12번, 다 쓰면 13분쯤 걸린다).
set -u
rel="$1"; out="$2"
for i in $(seq 1 "${MCGET_TRIES:-12}"); do
  code=$(curl -sS -L -o "$out.part" -w "%{http_code}" "https://repo1.maven.org/maven2/$rel" 2>/dev/null)
  if [ "$code" = "200" ]; then mv "$out.part" "$out"; exit 0; fi
  rm -f "$out.part"
  if [ "$code" = "404" ]; then echo "404 $rel" >&2; exit 4; fi
  echo "HTTP $code: $rel (다시 시도 $i)" >&2
  sleep $((i*10))
done
exit 1
