/* ================= 색 계산 도구 ================= */
const toLin = c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const toSrgb = l => { l = clamp(l, 0, 1); return l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055; };
// Oklab 변환 (Björn Ottosson 공개 공식)
function linToOklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
          1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
          0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function oklabToLin(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
          -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
          -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
}
// 0, 0.5, 1은 그대로 두고 가운데 기울기는 1+s, 양 끝 기울기는 1-2s로 바꾸는 S자 곡선 (-1 ≤ s ≤ 0.5면 단조 증가)
const sCurve = (x, s) => x + 2 * s * x * (1 - x) * (2 * x - 1);
const MONO_W = { none: [0.2126, 0.7152, 0.0722], yellow: [0.27, 0.69, 0.04], red: [0.62, 0.35, 0.03], green: [0.14, 0.80, 0.06],
  orange: [0.42, 0.55, 0.03], blue: [0.05, 0.35, 0.60],
  // 리코 필터 효과 1~4: 카메라에 색 이름이 없음. 1(청록 쪽)과 4(파랑과 초록을 빼는 디지털 혼합)는 사용자가 잰 채널 비율, 2와 3은 노랑과 빨강 필터로 추측
  f1: [0.10, 0.70, 0.20], f2: [0.27, 0.69, 0.04], f3: [0.62, 0.35, 0.03], f4: [1.20, -0.10, -0.10] };

// 룩 값으로 색 변환 함수를 만듦: sRGB(0~1) 입력, sRGB(0~1) 출력
// 레시피에서 온 값(wbM, key, hlCon, shLift, hueRot, tone)이 없으면 예전과 똑같이 계산함
function makeLookFn(p) {
  const s = 0.45 * clamp(p.contrast, -1, 1), cr = 0.3 * clamp(p.cross, -1, 1);
  const W = MONO_W[p.filter] || MONO_W.none;
  const sh = [Math.cos(p.shHue * D2R), Math.sin(p.shHue * D2R)];
  const hi = [Math.cos(p.hiHue * D2R), Math.sin(p.hiHue * D2R)];
  const warm = [Math.cos(70 * D2R), Math.sin(70 * D2R)]; // Oklab에서 주황과 노랑 사이 방향
  const fade = 0.1 * clamp(p.fade, 0, 1);
  const M = Array.isArray(p.wbM) && p.wbM.length === 3 ? p.wbM : null;   // 화이트 밸런스 행렬(선형 sRGB)
  const ka = 0.5 * clamp(p.key || 0, -1, 1);          // 하이/로우 키: 검정과 흰색은 두고 중간 밝기만 올리거나 내림
  const ha = 0.75 * clamp(p.hlCon || 0, -1, 1);       // 밝은 부분 대비
  const sl = 0.75 * clamp(p.shLift || 0, -1, 1);      // 어두운 부분: +는 들어 올리고 -는 가라앉힘(리코 대비(섀도)와 같은 방향)
  const hr = clamp(p.hueRot || 0, -30, 30) * D2R;     // 모든 색상 돌리기
  const tn = clamp(p.tone || 0, -1, 1), th = (tn >= 0 ? (p.toneWarm ?? 75) : (p.toneCool ?? 245)) * D2R;
  const tv = [Math.cos(th) * Math.abs(tn), Math.sin(th) * Math.abs(tn)];
  const hs = Array.isArray(p.hs) && p.hs.length ? p.hs : null, hh = Array.isArray(p.hh) && p.hh.length ? p.hh : null;
  return (r, g, b) => {
    if (M) {   // 카메라가 색을 계산하기 전에 화이트 밸런스부터 맞추는 순서를 따름
      const lr = toLin(r), lg = toLin(g), lb = toLin(b);
      r = toSrgb(M[0][0] * lr + M[0][1] * lg + M[0][2] * lb);
      g = toSrgb(M[1][0] * lr + M[1][1] * lg + M[1][2] * lb);
      b = toSrgb(M[2][0] * lr + M[2][1] * lg + M[2][2] * lb);
    }
    if (cr) { r = sCurve(r, cr); b = sCurve(b, -cr); } // 채널마다 대비를 다르게 해서 그림자와 밝은 부분의 색이 갈라지게 함
    let lr = toLin(r), lg = toLin(g), lb = toLin(b);
    if (p.mono) { const y = Math.max(0, lr * W[0] + lg * W[1] + lb * W[2]); lr = lg = lb = Math.min(1, y); }
    let [L, A, B] = linToOklab(lr, lg, lb);
    L = clamp(L, 0, 1);
    if (ka) L += ka * L * (1 - L);                       // 0과 1은 그대로, 단조 증가(|ka| ≤ 1)
    L = sCurve(L, s);
    if (ha) L += ha * L * L * (1 - L);                   // L=2/3 부근이 가장 많이 바뀜, 흰색은 그대로
    if (sl) L += sl * L * (1 - L) * (1 - L);             // L=1/3 부근이 가장 많이 바뀜, 검정은 그대로
    L = clamp(L, 0, 1);
    let C = Math.hypot(A, B), h = Math.atan2(B, A);
    if (!p.mono) {
      C *= 1 + clamp(p.sat, -1, 1.5);
      // 색상 범위별 채도(hs)와 색상 옮기기(hh): [중심 색상각, 폭, 양]. 기본 이미지의 성격을 흉내 낼 때 씀
      if (hs) for (const [c, w, gn] of hs) { const d = ((h / D2R - c + 540) % 360) - 180; C *= Math.max(0, 1 + gn * Math.exp(-((d / w) ** 2))); }
      if (hh) { let dh = 0; for (const [c, w, sd] of hh) { const d = ((h / D2R - c + 540) % 360) - 180; dh += sd * Math.exp(-((d / w) ** 2)); } h += dh * D2R; }
      h += hr;
      if (p.green) { const dist = ((h / D2R - 142 + 540) % 360) - 180; h += p.green * 28 * D2R * Math.exp(-((dist / 42) ** 2)); }
    }
    A = C * Math.cos(h); B = C * Math.sin(h);
    const mid = 0.3 + 2.8 * L * (1 - L);
    A += warm[0] * p.warmth * 0.03 * mid; B += warm[1] * p.warmth * 0.03 * mid;
    const ws = (1 - L) * (1 - L) * p.shAmt * 0.07, wh = L * L * p.hiAmt * 0.07;
    A += sh[0] * ws + hi[0] * wh; B += sh[1] * ws + hi[1] * wh;
    if (tn) { const w = 0.07 * 4 * L * (1 - L); A += tv[0] * w; B += tv[1] * w; }   // 토닝: 중간 밝기에 가장 진하게
    const o = oklabToLin(L, A, B);
    return [fade + toSrgb(o[0]) * (1 - 1.5 * fade), fade + toSrgb(o[1]) * (1 - 1.5 * fade), fade + toSrgb(o[2]) * (1 - 1.5 * fade)];
  };
}
function buildParamLut(p, N = 33) {
  const fn = makeLookFn(p), data = new Float32Array(N * N * N * 3);
  let k = 0;
  for (let bi = 0; bi < N; bi++) for (let gi = 0; gi < N; gi++) for (let ri = 0; ri < N; ri++) {
    const o = fn(ri / (N - 1), gi / (N - 1), bi / (N - 1));
    data[k++] = o[0]; data[k++] = o[1]; data[k++] = o[2];
  }
  // 토닝한 흑백은 색이 있으므로 그래프에는 세 채널을 그림. 입자는 흑백 필름처럼 한 가지 색(monoGrain)
  let mono = !!p.mono;
  for (let i = 0; mono && i < N; i++) { const j = (i + i * N + i * N * N) * 3; if (Math.abs(data[j] - data[j + 1]) > 1e-4 || Math.abs(data[j + 1] - data[j + 2]) > 1e-4) mono = false; }
  return { N, data, isFloat: true, mono, monoGrain: !!p.mono, dmin: [0, 0, 0], dmax: [1, 1, 1] };
}

