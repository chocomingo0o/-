/* ================= 레시피 엔진 ================= */
// 화이트 밸런스 설정을 이미 중립으로 맞춘 sRGB 사진에 흉내 내는 계산
// 가정: 사진은 주광(기준 색온도 WB_REF K) 아래에서 찍혀 중립으로 맞춰져 있음
// 카메라가 색온도 Ks로 맞추면 Ks 빛을 중립으로 만드는 폰 크리스 변환을 쓰므로,
// 기준 빛 아래 장면에는 LMS 이득 LMS(기준 흰색) / LMS(Ks 흰색)이 곱해짐
const WB_REF = 5200;
// Kang et al.(2002) 플랑크 궤적 3차 근사, 1667~25000 K
function cctToXy(T) {
  T = Math.min(25000, Math.max(1667, T));
  const t = 1e3 / T, t2 = t * t, t3 = t2 * t;
  const x = T <= 4000 ? -0.2661239 * t3 - 0.2343589 * t2 + 0.8776956 * t + 0.179910
                      : -3.0258469 * t3 + 2.1070379 * t2 + 0.2226347 * t + 0.240390;
  const x2 = x * x, x3 = x2 * x;
  const y = T <= 2222 ? -1.1063814 * x3 - 1.34811020 * x2 + 2.18555832 * x - 0.20219683
          : T <= 4000 ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
                      : 3.0817580 * x3 - 5.87338670 * x2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}
const xyToUv = ([x, y]) => { const d = -2 * x + 12 * y + 3; return [4 * x / d, 6 * y / d]; };
const uvToXy = ([u, v]) => { const d = 2 * u - 8 * v + 4; return [3 * u / d, 2 * v / d]; };
// 색온도(K)와 플랑크 궤적에서 벗어난 정도 duv(+는 초록 쪽)로 흰색의 xy를 구함
function whiteXy(T, duv) {
  const uv = xyToUv(cctToXy(T));
  if (!duv) return uvToXy(uv);
  const a = xyToUv(cctToXy(T * 0.99)), b = xyToUv(cctToXy(T * 1.01));
  let tx = b[0] - a[0], ty = b[1] - a[1]; const n = Math.hypot(tx, ty); tx /= n; ty /= n;
  let nx = -ty, ny = tx; if (ny < 0) { nx = -nx; ny = -ny; }   // v가 커지는 쪽(초록 쪽)을 향한 법선
  return uvToXy([uv[0] + nx * duv, uv[1] + ny * duv]);
}
const mul3 = (A, B) => A.map((r, i) => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const mv3 = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const RGB2XYZ = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]];
const XYZ2RGB = [[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]];
const BFD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];   // 브래드퍼드 색순응 행렬
const BFD_INV = [[0.9869929, -0.1470543, 0.1599627], [0.4323053, 0.5183603, 0.0492912], [-0.0085287, 0.0400428, 0.9684867]];
const xyToXYZ = ([x, y]) => [x / y, 1, (1 - x - y) / y];
// 선형 sRGB에 곱할 3×3 행렬. setK: 카메라에 맞춘 색온도, duvSet: 그 흰색이 궤적에서 벗어난 정도,
// refK: 사진이 이미 맞춰져 있는 색온도(보통은 주광 기준 WB_REF. 카메라 화이트 밸런스를 직접 고정했으면 그 값)
function wbMatrix(setK, duvSet, refK = WB_REF) {
  const ref = mv3(BFD, xyToXYZ(whiteXy(refK, 0))), set = mv3(BFD, xyToXYZ(whiteXy(setK, duvSet)));
  const D = [[ref[0] / set[0], 0, 0], [0, ref[1] / set[1], 0], [0, 0, ref[2] / set[2]]];
  let M = mul3(XYZ2RGB, mul3(BFD_INV, mul3(D, mul3(BFD, RGB2XYZ))));
  const g = mv3(M, [1, 1, 1]), Y = 0.2126729 * g[0] + 0.7151522 * g[1] + 0.0721750 * g[2];
  M = M.map(r => r.map(v => v / Y));   // 회색의 밝기는 그대로 둠
  return M;
}
// 레시피 글 해석기: 영어와 한국어 표기를 모두 읽음
// 카메라 화면의 값은 절대 위치라서, 글에 없는 항목은 그 기본 이미지의 기본값(defaultsFor)으로 채움
const RECIPE_DEFAULT = { base: 'standard', cross: 1, sat: 0, hue: 0, key: 0, con: 0, conH: 0, conS: 0, shading: 0, clarity: 0, toning: 0, toneColor: '',
  filter: 'none', grain: 0, grainSize: 2, hdr: 2, wb: 'auto', kelvin: 5200, wbA: 0, wbG: 0, ev: 0, useEv: true,
  hlc: 'off', shc: 'off' };   // 하이라이트 보정과 섀도 보정(GR III). 끔이 기본이라 이 칸이 없는 예전 레시피는 전과 똑같이 계산됨
const RANGE = { sat: 4, hue: 4, key: 4, con: 4, conH: 4, conS: 4, shading: 4, clarity: 4, toning: 4, wbA: 14, wbG: 14 };
// 라벨: 긴 것부터 맞추도록 순서를 지킴. 값이 없는 무시용 라벨도 넣어서 다른 칸에 섞이지 않게 함
const LABELS = [
  ['wbShift', String.raw`(?:wb|white\s*balance|화이트\s*밸런스|화밸)\s*(?:shift|fine[\s-]*tun(?:e|ing)|fine[\s-]*adj(?:ust(?:ment)?)?|comp(?:ensation)?|adj(?:ust(?:ment)?)?|correction|보정|미세\s*조정|시프트|쉬프트)|fine[\s-]*tun(?:e|ing)|fine[\s-]*adj(?:ust(?:ment)?)?|wb\s*\+|미세\s*조정`],
  ['kelvin', String.raw`colou?r\s*temp(?:erature)?|색\s*온도|켈빈|\bct\b`],
  ['wb', String.raw`white\s*balance|\ba?wb\b|화이트\s*밸런스|화밸`],
  ['ev', String.raw`exp(?:osure)?\.?\s*comp(?:ensation)?|exposure|\bev\b|노출\s*보정|노출`],
  ['hlc', String.raw`highlights?\s*(?:correction|comp(?:ensation)?)|(?:하이라이트|밝은\s*부분)\s*보정`],
  ['shc', String.raw`shadows?\s*(?:correction|comp(?:ensation)?)|(?:섀도우?|쉐도우?|셰도우?|새도우?|그림자|어두운\s*부분)\s*보정`],
  ['ignore2', String.raw`highlights?\s*dr|shadows?\s*dr`],
  ['conH', String.raw`contrast\s*\(?\s*(?:highlights?|hl|hi)\s*\)?|highlights?\s*contrast|hl\s*contrast|(?:대비|콘트라스트)\s*\(?\s*(?:하이라이트|밝은\s*부분)\s*\)?|(?:하이라이트|밝은\s*부분)\s*(?:대비|콘트라스트)|\bCH(?=\s*[:·])`],
  ['conS', String.raw`contrast\s*\(?\s*(?:shadows?|sh)\s*\)?|shadows?\s*contrast|(?:대비|콘트라스트)\s*\(?\s*(?:섀도우?|쉐도우?|셰도우?|새도우?|그림자|어두운\s*부분)\s*\)?|(?:섀도우?|쉐도우?|셰도우?|새도우?|그림자|어두운\s*부분)\s*(?:대비|콘트라스트)|\bCS(?=\s*[:·])`],
  ['hlBare', String.raw`\bhighlights?\b`],
  ['shBare', String.raw`\bshadows?\b`],
  ['key', String.raw`high\s*\/?\s*low\s*key(?:\s*adj(?:ust(?:ment)?)?)?|hi\s*\/?\s*lo\s*key|key\s*adj(?:ust(?:ment)?)?|하이\s*\/?\s*로우\s*키(?:\s*조정)?|키\s*조정|\bkey\b|(?<![가-힣])키(?![가-힣])|\bHL(?=\s*[:·])`],
  ['hdr', String.raw`hdr\s*(?:tone\s*)?(?:level|effect|strength)|hdr\s*(?:톤\s*)?(?:레벨|효과|강도)`],
  ['con', String.raw`contrast|대비|콘트라스트|\bC(?=\s*[:·])`],
  ['sat', String.raw`saturation|\bsat\b|채도|\bST(?=\s*[:·])`],
  ['crossTone', String.raw`colou?r\s*tone|컬러\s*톤`],
  ['hue', String.raw`\bhue\b|색상|색조|\bHU(?=\s*[:·])`],
  ['sharp', String.raw`sharpness|\bsharp\b|샤프니스|샤프|선명도|\bSP(?=\s*[:·])`],
  ['shading', String.raw`shading|vignett(?:e|ing)|셰이딩|쉐이딩|세이딩|비네팅|음영|주변부\s*(?:광량|밝기)|\bSD(?=\s*[:·])`],
  ['clarity', String.raw`clarity|클래리티|명료도|부분\s*대비|\bCL(?=\s*[:·])`],
  ['toning', String.raw`toning|토닝|조색`],
  ['filter', String.raw`filter\s*effect|필터\s*효과|\bfilter\b|필터`],
  ['grainSI', String.raw`(?:grain\s*)?size\s*\/\s*intensity`],
  ['grainSize', String.raw`grain\s*size|(?:그레인|입자)\s*(?:크기|사이즈)|\bsize\b|크기|사이즈`],
  ['grainInt', String.raw`(?:grain\s*)?(?:intensity|strength)|(?:그레인|입자)\s*(?:강도|세기)`],
  ['grain', String.raw`grain(?:\s*(?:effect|amount))?|그레인(?:\s*효과)?|입자(?:\s*효과)?`],
  ['base', String.raw`image\s*control|image\s*setting|film\s*sim(?:ulation)?|base\s*(?:image|mode)?|\bmode\b|\beffect\b|(?:이미지|화상)\s*(?:컨트롤|콘트롤|설정|스타일)|기본\s*이미지|베이스|모드`],
  ['ignore', String.raw`\biso\b|dynamic\s*range(?:\s*comp(?:ensation)?)?|d-?range|peri(?:ph|f)eral\s*(?:illum\w*\.?|image)(?:\s*corr\w*\.?)?|(?:high[\s-]*iso\s*)?noise\s*reduction|high[\s-]*iso\s*nr|\bnr\b|vividness|aperture|shutter|focal|\blens\b|metering|주변\s*광량\s*보정|노이즈|감도|조리개|셔터`]
];
const LABEL_RE = new RegExp(LABELS.map(([k, s]) => `(?<${k}>${s})`).join('|'), 'giu');
const BASES_RE = [
  ['cineY', /cine|시네마/i, /yellow|옐로|노랑|노란|cine(?:ma)?[\s(]*y\b/i],
  ['cineG', /cine|시네마/i, /green|그린|초록|cine(?:ma)?[\s(]*g\b/i],
  ['posi', /\bposi(?:tive)?\b|포지티브|포지/i], ['nega', /\bnega(?:tive)?\b|\bneg\b|네거티브|네가|네거/i], ['bleach', /bleach|블리치/i],
  ['retro', /retro|레트로/i], ['cross', /cross|크로스/i], ['hdr', /\bhdr\b/i],
  ['hicon', /HICONBW|hi[\s-]*con\b|고대비/i],
  ['softmono', /soft\s*mono|소프트\s*모노/i], ['hardmono', /hard\s*mono|하드\s*모노/i],
  ['mono', /mono(?:tone|chrome)?|모노톤|모노크롬|흑백/i], ['vivid', /vivid|비비드|선명/i], ['standard', /standard|표준|스탠다드|스탠더드/i]
];
const WB_RE = [
  ['tungsten', /tungsten|incandescent|텅스텐|백열/i],
  ['fl-d', /fl\w*[\s:(-]*d\b|fl\w*[\s:(-]*daylight|daylight\s*(?:colou?r\s*)?fl|주광색|형광\S*\s*\(?\s*d\b/i],
  ['fl-n', /fl\w*[\s:(-]*n\b|fl\w*[\s:(-]*(?:neutral|day(?:light)?\s*white)|neutral\s*white|daylight\s*white|주백색|형광\S*\s*\(?\s*n\b/i],
  ['fl-w', /fl\w*[\s:(-]*w\b|fl\w*[\s:(-]*(?:cool\s*)?white|cool\s*white|(?<!주)백색\s*형광|형광\S*\s*\(?\s*w\b/i],
  ['fl-l', /fl\w*[\s:(-]*l\b|fl\w*[\s:(-]*warm|warm\s*white|전구색|형광\S*\s*\(?\s*l\b/i], ['fl-w', /fluorescent|형광/i],
  ['cte', /\bcte\b/i], ['shade', /shade|그늘/i], ['cloudy', /cloud|overcast|흐림|구름/i],
  ['daylight', /daylight|sunny|\bsun\b|주광(?!색)|태양광|맑음|햇빛/i], ['auto', /auto|awb|자동|오토|multi|멀티|manual|수동/i]
];
// 필터 효과는 카메라에 번호(1~4)로만 나옴. 색 이름으로 적힌 글은 그 색의 실제 필터처럼 계산함
const FILTER_RE = [['none', /none|off|없음|끔|안\s*함|^\s*[-–]\s*$|^\s*0\b/i], ['f1', /^\s*1\b/], ['f2', /^\s*2\b/], ['f3', /^\s*3\b/], ['f4', /^\s*4\b/],
  ['orange', /orange|주황|오렌지/i], ['yellow', /yellow|노랑|옐로/i], ['red', /red|빨강|레드/i], ['green', /green|초록|그린/i], ['blue', /blue|파랑|블루/i]];
const GRAIN_RE = [[0, /off|none|없음|끔|^\s*[-–]\s*$|^\s*0\b/i], [2, /^\s*on\s*$|켬/i], [3, /strong|high|heavy|강|^\s*3\b/i], [2, /med(?:ium)?|mid|중|^\s*2\b/i], [1, /weak|low|light|약|^\s*1\b/i]];
const SIZE_RE = [[3, /large|big|크게|큼|큰|대|^\s*3\b|^\s*l\s*$/i], [1, /small|작게|작음|작은|소|^\s*1\b|^\s*s\s*$/i], [2, /med(?:ium)?|mid|보통|중|^\s*2\b|^\s*m\s*$/i]];
const TONE_NAMES = [['bw', /b\s*[&/]?\s*w\b|black\s*(?:&|and)\s*white|흑백/i], ['sepia', /sepia|세피아|갈색/i], ['purple', /purple|violet|보라|퍼플/i], ['red', /red|빨강|레드/i], ['green', /green|초록|그린/i], ['blue', /blue|cyan|파랑|블루|청색/i]];
const CROSS_RE = [[2, /magenta|자홍|마젠타/i], [3, /yellow|노랑|옐로/i], [1, /blue|cyan|파랑|블루|청록/i]];
// 하이라이트 보정(끔, 자동, 켬)과 섀도 보정(끔, 자동, 약, 중, 강)
const HLC_RE = [['off', /^\s*(?:off|none|끔|없음|꺼짐)/i], ['auto', /auto|자동|오토/i], ['on', /^\s*(?:on\b|켬|켜짐|켜기)/i]];
const SHC_RE = [['off', /^\s*(?:off|none|끔|없음|꺼짐)/i], ['auto', /auto|자동|오토/i], ['low', /low|weak|약|낮/i], ['medium', /med(?:ium)?|mid|중|보통/i], ['high', /high|strong|강|높/i]];
const NUM = /([+\-−–]?)\s*(\d+(?:\.\d+)?)/;
function firstNum(s) { const m = NUM.exec(s); if (!m) return null; return (m[1] && m[1] !== '+' ? -1 : 1) * parseFloat(m[2]); }
// "+1/3", "+1 1/3", "+0.3 ~ +0.7" 같은 노출 표기. 범위면 가운데 값
function evValue(s) {
  const one = t => {
    const m = /([+\-−–]?)\s*(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)|([+\-−–]?)\s*(\d+(?:\.\d+)?)/.exec(t); if (!m) return null;
    if (m[3]) { const sg = m[1] && m[1] !== '+' ? -1 : 1; return sg * ((m[2] ? +m[2] : 0) + +m[3] / +m[4]); }
    return (m[5] && m[5] !== '+' ? -1 : 1) * parseFloat(m[6]);
  };
  s = s.replace(/\bbetween\b/i, '').replace(/\band\b/i, '~').replace(/(\d)\s*[–-]\s*(?=[+\-−–]?\s*\d)/, '$1~');
  const parts = s.split(/\s*(?:~|\bto\b|부터|에서|〜)\s*/i).map(one).filter(v => v != null);
  if (!parts.length) return null;
  return parts.length > 1 ? (parts[0] + parts[1]) / 2 : parts[0];
}
// WB 보정 값: A2 G1, A:2, B-3, +3 A, M2, 앰버 2 그린 1 ...
function wbShift(s) {
  let a = null, g = null;
  let t = s.replace(/앰버|amber/gi, 'A').replace(/블루|blue/gi, 'B').replace(/그린|green/gi, 'G').replace(/마젠타|magenta/gi, 'M');
  // 'A-B: +2', 'G-M: -1'처럼 축 이름으로 적은 표기: +는 A와 G 쪽, -는 B와 M 쪽
  t = t.replace(/(?<![a-z])A\s*[-–/]\s*B\s*[:=]?\s*([+\-−–]?)\s*(\d+)/gi, (m, sg, n) => ' ' + (sg && sg !== '+' ? 'B' : 'A') + n + ' ')
       .replace(/(?<![a-z])G\s*[-–/]\s*M\s*[:=]?\s*([+\-−–]?)\s*(\d+)/gi, (m, sg, n) => ' ' + (sg && sg !== '+' ? 'M' : 'G') + n + ' ');
  const re = /(?<![a-z])([ABGM])\s*[:=]?\s*([+\-−–]?\s*\d+)|([+\-−–]?\s*\d+)\s*([ABGM])(?![a-z])/gi;
  const by = {};   // 같은 글자는 마지막 값만, 같은 축은 A-B, G-M으로 합침('A:3 B:0'은 A3)
  for (const m of t.matchAll(re)) by[(m[1] || m[4]).toUpperCase()] = parseInt((m[2] || m[3]).replace(/[−–]/, '-').replace(/\s+/g, ''), 10);
  if ('A' in by || 'B' in by) a = (by.A || 0) - (by.B || 0);
  if ('G' in by || 'M' in by) g = (by.G || 0) - (by.M || 0);
  return { a, g };
}
// 화이트 밸런스 프리셋 고르기. 형광등은 (D)/(N)/(W)/(L) 글자를 먼저 보고, 없으면 리코 메뉴의 색 이름으로 고름
function wbPick(s) {
  if (/tungsten|incandescent|텅스텐|백열/i.test(s)) return 'tungsten';
  if (/\bfl(?:uorescent)?\b|\bfl\.|형광/i.test(s)) {
    const m = /\(\s*([DNWL])\s*\)|(?:\bfl(?:uorescent)?\.?|형광등?)(?:\s+light)?[\s:(-]*([DNWL])\b/i.exec(s);
    if (m) return 'fl-' + (m[1] || m[2]).toLowerCase();
    if (/day(?:light)?\s*white|neutral\s*white|주백색/i.test(s)) return 'fl-n';
    if (/daylight\s*colou?r|주광색/i.test(s)) return 'fl-d';
    if (/warm\s*white|전구색/i.test(s)) return 'fl-l';
    if (/cool\s*white|(?<!주)백색/i.test(s)) return 'fl-w';
    if (/daylight/i.test(s)) return 'fl-d';
    return 'fl-w';
  }
  return pickRe(WB_RE.filter(([id]) => !/^fl-|^tungsten$/.test(id)), s);
}
function pickRe(list, s) { for (const [id, ...res] of list) if (res.every(r => r.test(s))) return id; return null; }
// 웹 페이지나 앱에서 복사한 글의 줄 구조를 '항목: 값' 모양으로 다시 세움
//  - 표의 세로 막대나 탭으로 나뉜 '항목 | 값'은 한 줄로 합침
//  - 항목만 있는 줄 다음에 값만 있는 줄이 오면(카드 모양) 둘을 이어 붙임
//  - 글머리표, 번호, 이모지, 굵게 표시(**)는 지움
const LABEL_SRC = LABELS.map(([k, s]) => s).join('|');
const LABEL_ANY = new RegExp(LABEL_SRC, 'iu');
const BARE_LABEL = new RegExp('^\\s*(?:' + LABEL_SRC + ')\\s*[.:：=]?\\s*$', 'iu');
const RANGE_HINT = /\(\s*[+\-−–±]?\s*\d+\s*(?:~|to|〜|…|–|—|-)\s*[+\-−–]?\s*\d+\s*\)/i;   // 'Saturation (−4 to +4)'처럼 항목 옆에 적힌 조절 범위
const SHIFT_WORD = String.raw`(?:A[ \t]*[-–/][ \t]*B|G[ \t]*[-–/][ \t]*M|[ABGM]|amber|blue|green|magenta|앰버|블루|그린|마젠타)`;
const SHIFT_ONLY = new RegExp(String.raw`^[\s,;/()]*(?:(?:${SHIFT_WORD}\s*[:=]?\s*[+\-−–]?\s*\d+|[+\-−–]?\s*\d+\s*${SHIFT_WORD})(?![a-z])[\s,;/()]*)+$`, 'i');
// 값처럼 보이는 줄: 숫자로 시작하거나, 앱이 아는 낱말(기본 이미지, 화이트 밸런스, 세기, 색 이름)로 이루어짐
function looksLikeValue(l) {
  if (/^[+\-−–±]?\s*\d/.test(l) || /\d{4,5}\s*k\b/i.test(l) || SHIFT_ONLY.test(l)) return true;
  if (/^\s*(?:n\/?a|[-–—]|off|none|on|auto|awb|없음|끔|켬|자동|오토|weak|med(?:ium)?|strong|small|large|약|중|강|작게|보통|크게|작음|큼)\s*$/i.test(l)) return true;
  return !!(pickRe(BASES_RE, l) || pickRe(WB_RE, l) || pickRe(TONE_NAMES, l) || pickRe(CROSS_RE, l));
}
function restructure(t) {
  const clean = l => l.replace(/\*\*|__|`/g, '').replace(RANGE_HINT, '').replace(/^[\s\p{So}\p{Sk}\u2600-\u27BF\uFE0F]+/u, '').replace(/^(?:[-–—*•·▪◦‣>]|\d+[.)])\s+/, '').trim();
  const lines = [];
  for (const raw of t.split('\n')) {
    const line = clean(raw);
    if (/[|\t]/.test(line)) {
      const cells = line.split(/\s*[|\t]\s*/).map(clean).filter(Boolean);
      if (cells.length === 2 && BARE_LABEL.test(cells[0]) && !LABEL_ANY.test(cells[1])) lines.push(cells[0].replace(/[:：=\s]+$/, '') + ': ' + cells[1]);
      else lines.push(...cells);
    } else lines.push(line);
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    if (BARE_LABEL.test(l)) {   // 항목만 있는 줄: 다음 줄(설명 한 줄은 건너뜀)이 값이면 합침
      const next = [];
      for (let j = i + 1; j < lines.length && next.length < 2; j++) if (lines[j]) next.push(j);
      let pick = next.find(j => looksLikeValue(lines[j]) && !LABEL_ANY.test(lines[j]));
      if (pick == null && next.length && !LABEL_ANY.test(lines[next[0]]) && !/\d/.test(lines[next[0]]) && lines[next[0]].length <= 40) pick = next[0];
      if (pick != null && !(SHIFT_ONLY.test(lines[pick]) && !/wb|white|화이트|화밸|미세|shift|comp|fine/i.test(l))) { out.push(l.replace(/[.:：=\s]+$/, '') + ': ' + lines[pick]); i = pick; continue; }
    }
    out.push(SHIFT_ONLY.test(l) ? 'WB Shift ' + l : l);
  }
  return out.join('\n');
}
function clampInt(v, r) { return Math.max(-r, Math.min(r, Math.round(v))); }
// -4~+4 칸은 반 칸까지 읽음. GR II 값을 옮긴 레시피에 +2.5 같은 값이 있어서, 이 앱이 쓴 레시피 글을 다시 읽어도 값이 바뀌지 않게 함
function clampHalf(v, r) { return Math.max(-r, Math.min(r, Math.round(v * 2) / 2)); }
function parseRecipe(text, defaultsFor) {
  // 기본 이미지 이름 속 '대비' 같은 낱말을 라벨로 잘못 읽지 않도록 먼저 바꿔 둠
  const src = restructure(String(text || '').normalize('NFKC').replace(/\r/g, '').replace(/[‐‒]/g, '-').replace(/⁄/g, '/').replace(/(?<=[A-Za-z])_(?=[A-Za-z])/g, ' ').replace(/(\d),(\d{3})(?!\d)/g, '$1$2')
    .replace(/hi(?:gh)?[\s-]*contrast\s*(?:b\s*[&/]?\s*w|black\s*(?:&|and)\s*white|mono(?:chrome)?)|고대비\s*흑백|하이\s*콘트라스트\s*흑백/gi, 'HICONBW'))
    .replace(/(?<=(?:\bexp|노출)[^\n]*\d)[ \t]*(?:ev|stops?|스톱)\b(?![ \t]*[:=]?[ \t]*[+\-−–±]?\d)/gi, '')   // '노출: -2/3 EV'의 EV는 단위
    .replace(/^[ \t]*(?=(?:A[ \t]*[-–/][ \t]*B|G[ \t]*[-–/][ \t]*M|[ABGM])[ \t]*[:=][ \t]*[+\-−–]?\d)/gim, 'WB Shift ');   // 따로 줄에 적은 'A-B: +2', 'G: 1'
  const marks = [];
  for (const m of src.matchAll(LABEL_RE)) { const k = Object.keys(m.groups).find(n => m.groups[n] !== undefined); marks.push({ k, start: m.index, end: m.index + m[0].length, label: m[0] }); }
  const P = {}, found = [], skipped = [], unread = [];
  const take = (k, v) => { P[k] = v; found.push(k); };
  // 토닝 칸의 뜻은 기본 이미지마다 달라서(크로스 프로세스에서는 컬러 톤 고르기) 기본 이미지를 먼저 알아 둠. 글에서 토닝이 기본 이미지보다 앞에 와도 같게 읽으려는 것
  const baseHint = (() => {
    for (let i = 0; i < marks.length; i++) if (marks[i].k === 'base') {
      const b = pickRe(BASES_RE, src.slice(marks[i].end, i + 1 < marks.length ? marks[i + 1].start : src.length).split(/\n/)[0]); if (b) return b;
    }
    return pickRe(BASES_RE, src.slice(0, marks.length ? marks[0].start : src.length));
  })();
  marks.forEach((mk, i) => {
    const nFound = found.length, nSkip = skipped.length, v0 = src.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : src.length).replace(/^[ \t]*(?:[:=：>→·∙]|—(?=[ \t]))?[ \t]*/, '').split(/\n/)[0].replace(/[,;/\s]+$/, '').trim();
    readMark(mk, i);
    // 라벨은 알아봤지만 값을 읽지 못한 경우(N/A, 끔처럼 일부러 비운 값은 빼고)
    if (found.length === nFound && skipped.length === nSkip && !/^\s*(?:n\/?a|[-–—]|off|none|없음|끔|해당\s*없음|)\s*$/i.test(v0)) unread.push((mk.label.trim() + (v0 ? ': ' + v0 : '')).slice(0, 40));
  });
  function readMark(mk, i) {
    let v = src.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : src.length);
    if (/^[ \t]*[,;/]/.test(v)) v = '';   // '+2 Sat, 0 Hue'처럼 구분 기호 뒤 숫자는 다음 항목 값
    v = v.replace(/^[ \t]*(?:[:=：>→·∙]|—(?=[ \t]))?[ \t]*/, '').split(/\n/)[0].replace(/[,;/\s]+$/, '').trim();
    // '+3 Sat'처럼 값을 라벨 앞에 쓴 표기: 라벨 뒤에 값이 없으면 같은 줄의 라벨 앞 숫자를 씀
    const prevEnd = i > 0 ? marks[i - 1].end : 0, line0 = src.lastIndexOf('\n', mk.start - 1) + 1;
    const before = src.slice(Math.max(prevEnd, line0), mk.start).replace(/[,;/·∙]\s*$/, '');
    const bnum = /([+\-−–±]?\s*\d+(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+|\.\d+)?)\s*$/.exec(before);
    const between = i > 0 ? src.slice(marks[i - 1].end, mk.start) : '';
    const prevTook = i > 0 && marks[i - 1].end > line0 && !/^[ \t]*[,;/]/.test(between) && firstNum(between) != null && marks[i - 1].k !== 'base';
    if (bnum && !prevTook && firstNum(v) == null && !/^(?:wb|base|ignore|ignore2)$/.test(mk.k)) v = bnum[1] + (v ? ' ' + v : '');
    const k = mk.k;
    if (k === 'ignore' || k === 'ignore2' || k === 'sharp') { skipped.push(mk.label.trim()); return; }
    if (k === 'hlc') { const h = pickRe(HLC_RE, v); if (h) take('hlc', h); return; }
    if (k === 'shc') { const h = pickRe(SHC_RE, v); if (h) take('shc', h); return; }
    if (k === 'hlBare' || k === 'shBare') {   // 맨 'Highlight'는 대비 칸일 수도, 계조 보정일 수도 있음: 값이 ±4 정수일 때만 대비로 읽음
      const n = firstNum(v); if (n != null && /^\s*[+\-−–±]?\s*\d\s*$/.test(v) && Math.abs(n) <= 4) take(k === 'hlBare' ? 'conH' : 'conS', clampInt(n, 4)); else skipped.push(mk.label.trim());
      return;
    }
    if (k === 'grainSI') { const ns = v.match(/\d/g); if (ns && ns.length >= 2) { take('grainSize', clampInt(+ns[0], 3) || 2); take('grain', clampInt(+ns[1], 3)); } return; }
    if (k === 'grainInt') { const g = pickRe(GRAIN_RE, v); if (g != null) take('grain', g); return; }
    if (k === 'base') {
      const b = pickRe(BASES_RE, v); if (!b) return; take('base', b);
      if (b === 'cross') { const c = pickRe(CROSS_RE, v); if (c) P.cross = c; }
      return;
    }
    if (k === 'crossTone' || (k === 'hue' && firstNum(v) == null)) { const c = pickRe(CROSS_RE, v); if (c) take('cross', c); return; }
    if (k === 'wb') {
      const pre = src.slice(Math.max(i > 0 ? marks[i - 1].end : 0, src.lastIndexOf('\n', mk.start - 1) + 1), mk.start);
      const w = wbPick(v) || (/^\s*(?:auto|awb|daylight|shade|cloudy|tungsten|cte)\b/i.test(pre.trim().split(/\s+/).pop() || '') ? wbPick(pre.trim().split(/\s+/).pop()) : null);
      if (w) take('wb', w); else if (/awb/i.test(mk.label)) take('wb', 'auto');
      const kk = /(\d{4,5})\s*k\b|\bk\s*[,:(]?\s*(\d{4,5})/i.exec(v); if (kk) { take('wb', 'kelvin'); P.kelvin = Math.max(2500, Math.min(10000, +(kk[1] || kk[2]))); }
      const sh = wbShift(v.replace(/\d{4,5}\s*k\b|\bk\s*[,:(]?\s*\d{4,5}\)?/i, ''));
      if (sh.a != null) P.wbA = clampInt(sh.a, 14); if (sh.g != null) P.wbG = clampInt(sh.g, 14); if (sh.a != null || sh.g != null) found.push('wbShift');
      return;
    }
    if (k === 'wbShift') { const sh = wbShift(v); if (sh.a != null) P.wbA = clampInt(sh.a, 14); if (sh.g != null) P.wbG = clampInt(sh.g, 14); if (sh.a != null || sh.g != null) found.push(k); return; }
    if (k === 'kelvin') {
      const n = /(\d{4,5})/.exec(v); if (n) { take('wb', 'kelvin'); P.kelvin = Math.max(2500, Math.min(10000, +n[1])); }
      const sh = wbShift(v.replace(/\d{4,5}\s*k?/i, '')); if (sh.a != null) P.wbA = clampInt(sh.a, 14); if (sh.g != null) P.wbG = clampInt(sh.g, 14); if (sh.a != null || sh.g != null) found.push('wbShift');
      return;
    }
    if (k === 'ev') { const e = evValue(v); if (e != null) take('ev', Math.max(-2, Math.min(2, Math.round(e * 100) / 100))); return; }
    if (k === 'filter') { const f = pickRe(FILTER_RE, v); if (f) take('filter', f); return; }
    if (k === 'grain') {
      const g = pickRe(GRAIN_RE, v.split(/[(,/]/)[0]); if (g != null) take('grain', g);
      const rest = v.includes('(') || v.includes(',') || v.includes('/') ? v.replace(/^[^(,/]*[(,/]/, '') : '';
      if (rest && g) { const z = pickRe(SIZE_RE, rest.replace(/size|크기|사이즈|[()]/gi, '')); if (z != null) take('grainSize', z); }
      return;
    }
    if (k === 'grainSize') { const z = pickRe(SIZE_RE, v); if (z != null) take('grainSize', z); return; }
    if (k === 'toning') {
      // 크로스 프로세스의 '토닝: 자홍'은 물들이는 색이 아니라 컬러 톤(파랑, 자홍, 노랑) 고르기
      if (baseHint === 'cross') { const c = pickRe(CROSS_RE, v); if (c) { take('cross', c); return; } }
      const t = pickRe(TONE_NAMES, v), n = firstNum(v);
      // 세기 없이 색 이름만 적힌 토닝은 3으로 읽고, 블리치 바이패스에서는 조금 약하게 2로 읽음(카메라에 세기 칸이 없는 색 고르기라서 정한 추측)
      if (t) { take('toneColor', t); P.toning = t === 'bw' ? 0 : n != null ? clampHalf(Math.abs(n), 4) : baseHint === 'bleach' ? 2 : 3; found.push('toning'); return; }
      if (/^\s*(?:white|normal|basic|흰색|노멀|기본)\s*$/i.test(v)) { take('toning', 0); P.toneColor = ''; return; }   // 물들이지 않는 선택
      if (/^\s*(?:weak|약)\s*$/i.test(v)) { take('toning', 1); return; }
      if (/^\s*(?:strong|강)\s*$/i.test(v)) { take('toning', 3); return; }
    }
    if (k === 'hdr') { const n = firstNum(v); if (n != null) take('hdr', Math.max(0, Math.min(4, Math.round(n)))); return; }
    if (/^\s*(?:n\/?a|[-–—]|off|없음|해당\s*없음)\s*$/i.test(v)) return;
    const n = firstNum(v); if (n == null) return;
    take(k, k === 'wbA' || k === 'wbG' ? clampInt(n, RANGE[k]) : clampHalf(n, RANGE[k]));
  }
  // 라벨 없이 'Positive Film, Saturation +2'처럼 쓴 경우: 첫 라벨 앞 글에서 기본 이미지를 찾음
  if (!('base' in P)) {
    const pre = src.slice(0, marks.length ? marks[0].start : src.length);
    const b = pickRe(BASES_RE, pre); if (b) { P.base = b; found.unshift('base'); if (b === 'cross') { const c = pickRe(CROSS_RE, pre); if (c) P.cross = c; } }
  }
  // 라벨이 하나도 없는 줄(제목이나 설명일 수 있음). 첫 줄에서 기본 이미지를 찾았으면 그 줄은 읽은 것으로 봄
  let pos = 0;
  for (const line of src.split('\n')) {
    const st = pos, en = pos + line.length; pos = en + 1;
    if (!/[A-Za-z가-힣]/.test(line) || marks.some(m => m.start < en && m.end > st)) continue;
    if (found[0] === 'base' && !marks.some(m => m.k === 'base') && st < (marks.length ? marks[0].start : Infinity) && pickRe(BASES_RE, line) === P.base) continue;
    unread.push(line.trim().slice(0, 40));
  }
  const base = P.base || 'standard';
  const R = { ...RECIPE_DEFAULT, ...(defaultsFor ? defaultsFor(base) : {}), ...P };
  return { recipe: R, found: [...new Set(found)], skipped: [...new Set(skipped)], unread };
}
// 레시피 값 → 이 앱의 룩 값과 효과 값
// p: 모든 칸이 0일 때의 느낌. def: 카메라에서 그 기본 이미지를 고르면 처음 놓이는 칸 위치(알려진 것만)
// tone: 토닝이 물들이는 방식. mono는 +따뜻 -차갑게, hi는 밝은 부분 색을 더 진하게, split는 밝은 부분에 붉은빛을 더함
const RC_BASES = {
  standard: { name: '표준', desc: '색과 대비를 크게 바꾸지 않는 기본 결과예요. 리뷰에서는 빨강에서 노랑 사이 색이 조금 수수하다고 평가해요.', p: { contrast: .04, sat: .02, hs: [[60, 40, -.06]] } },
  vivid: { name: '비비드', desc: '진한 색과 조금 높은 대비를 흉내 내요. 다른 회사의 선명 모드보다는 절제된 편이라는 평이 많아요.', p: { contrast: .3, sat: .5, hiHue: 88, hiAmt: .16 } },
  posi: { name: '포지티브 필름풍', desc: '채도와 대비가 높은 슬라이드 필름 느낌을 흉내 내요. 빨강과 주황은 살리고 초록은 누르며, 검정이 깊어요. 카메라처럼 키 -1, 대비 +3, 대비(하이라이트) -1, 대비(섀도) -2에서 시작해요(사용자 보고 기준).',
    p: { contrast: .12, sat: .4, shHue: 230, shAmt: .12, hs: [[35, 30, .35], [142, 36, -.3]], hh: [[142, 36, -10]] }, def: { key: -1, con: 3, conH: -1, conS: -2 } },
  nega: { name: '네거티브 필름풍', desc: '네거티브로 인화한 듯 빛바랜 차분한 색을 흉내 내요. 빨강은 주황 쪽으로, 초록은 푸른 쪽으로 옮기고 파랑은 옅게 했어요. 카메라처럼 키 +1, 대비 +1, 대비(섀도) -1에서 시작해요(리코 GR 블로그 기준).',
    p: { contrast: -.08, sat: -.18, fade: .2, warmth: .06, shHue: 210, shAmt: .1, hs: [[264, 40, -.25], [100, 30, -.15]], hh: [[29, 22, 14], [142, 40, 20]] }, def: { key: 1, con: 1, conS: -1 } },
  bleach: { name: '블리치 바이패스풍', desc: '채도를 낮추고 대비를 높인 은빛 느낌을 흉내 내요. 검정과 흰색이 다른 이미지보다 빨리 뭉개져요.', p: { contrast: .38, sat: -.55, hlCon: .2, shHue: 220, shAmt: .06 }, tone: 'mono' },
  retro: { name: '레트로풍', desc: '빛바랜 옛 사진 느낌과 부드럽게 어두워지는 가장자리를 흉내 내요. 리뷰마다 푸른 쪽, 따뜻한 쪽으로 의견이 갈려서 바탕은 거의 중립으로 두었어요. 토닝 +는 노란빛, -는 푸른빛을 더해요(추측).',
    p: { contrast: -.2, sat: -.35, fade: .45, warmth: .06, hiHue: 80, hiAmt: .1 }, fx: { vignette: 12 }, tone: 'mono', toneWarm: 85 },
  cineY: { name: '시네마(노랑)풍', desc: '옛 필름 영화처럼 무게감 있는 노란 색조를 흉내 내요. 바탕부터 노란빛이 꽤 강하고 노랑의 대비가 커요. 토닝 +는 밝은 부분의 노란빛을 더해요(사용자 관찰 기준).',
    p: { contrast: .28, sat: -.22, warmth: .45, hiHue: 85, hiAmt: .8, shHue: 205, shAmt: .2, hs: [[100, 30, .3]] }, tone: 'hi' },
  cineG: { name: '시네마(초록)풍', desc: '옛 필름 영화처럼 서늘한 색조를 흉내 내요. 초록빛이 그림자에 몰려 있고 밝은 부분은 부드럽게 눌러요. 토닝 +는 밝은 부분에 붉은빛을 더해 그림자의 초록과 갈라지게 해요(사용자 관찰 기준).',
    p: { contrast: .2, sat: -.22, warmth: -.2, shHue: 165, shAmt: 1, green: .5, hlCon: -.3 }, tone: 'split' },
  cross: { name: '크로스 프로세스풍', desc: '슬라이드 필름을 네거티브 약품으로 현상한 듯 색과 대비가 크게 바뀌는 느낌을 흉내 내요. 컬러 톤은 파랑(기본), 자홍, 노랑 세 가지이고, 각 톤의 실제 색은 이 앱이 정한 값이에요.',
    variants: [
      { contrast: .5, sat: .4, cross: 1, shHue: 215, shAmt: 1, hiHue: 65, hiAmt: .8 },
      { contrast: .5, sat: .3, cross: .4, warmth: .2, shHue: 340, shAmt: 1, hiHue: 20, hiAmt: .6 },
      { contrast: .5, sat: .28, warmth: .6, shHue: 150, shAmt: .4, hiHue: 95, hiAmt: 1 }
    ] },
  hdr: { name: 'HDR풍', desc: '전체 명암 폭은 줄이고 세밀한 명암 차이를 키워 그림 같은 느낌을 흉내 내요. HDR 톤 레벨이 클래리티의 세기를 정해요. 토닝 색에서 흑백을 고르면 흑백이 돼요.', p: { contrast: -.4, sat: .16, fade: .1 }, tone: 'mono' },
  mono: { name: '모노톤', desc: '대비가 중간인 중립 흑백이에요.', p: { mono: true, contrast: .08 }, tone: 'mono' },
  softmono: { name: '소프트 모노톤', desc: '대비가 낮고 어두운 부분이 살아 있는 부드러운 흑백이에요.', p: { mono: true, contrast: -.25, fade: .15 }, tone: 'mono' },
  hardmono: { name: '하드 모노톤', desc: '검정이 깊고 흰색이 밝은 단단한 흑백이에요.', p: { mono: true, contrast: .5, hlCon: .15 }, tone: 'mono' },
  hicon: { name: '고대비 흑백', desc: '초고감도 필름이나 증감 현상처럼 그림자가 뭉치고 밝은 부분이 빛나는, 입자가 굵은 흑백을 흉내 내요. 입자가 바탕에 들어 있어요.', p: { mono: true, contrast: .8 }, fx: { grain: 30, grainSize: 60 } }
};
// 화이트 밸런스 설정이 가정하는 색온도. 리코가 프리셋 값을 공개하지 않아 펜탁스와 니콘 설명서에 나오는 값을 씀(추측)
const RC_WB_K = { daylight: 5200, shade: 8000, cloudy: 6000, tungsten: 2850, 'fl-d': 6500, 'fl-n': 5000, 'fl-w': 4200, 'fl-l': 3000 };
// 형광등은 선 모양 스펙트럼 때문에 카메라 센서에 초록빛으로 찍히기 쉬워서, 형광등 설정은 자홍빛을 조금 더한다고 가정함(추측)
const RC_FL_DUV = 0.004;
// A-B 한 칸: 리코는 공개하지 않았고, 캐논과 니콘 설명서는 한 칸을 5미레드로 적음. 그 값을 씀(추측)
const RC_STEP_MIRED = 5;
const RC_STEP_DUV = 0.0018;   // G-M 한 칸: A-B 한 칸과 같은 색 거리(CIE 1960 uv)
const RC_WB_NOTE = {
  auto: '자동은 사진을 찍은 빛을 중립으로 맞춘 결과라서 색을 옮기지 않아요. A-B와 G-M 보정만 반영해요.',
  daylight: '사진이 햇빛 아래에서 중립으로 찍혔다고 가정하고 계산해요. 주광은 그 빛과 같아서 색을 옮기지 않아요.',
  shade: '그늘 설정은 푸른 그늘빛(약 8000K)을 가정해 붉은빛을 더하므로, 햇빛 아래 사진은 따뜻해져요.',
  cloudy: '흐림 설정은 약 6000K 빛을 가정해 붉은빛을 조금 더하므로 햇빛 아래 사진이 살짝 따뜻해져요.',
  tungsten: '텅스텐 설정은 붉은 백열등빛(약 2850K)을 가정해 파란빛을 크게 더하므로, 햇빛 아래 사진은 아주 파래져요.',
  'fl-d': '주광색(약 6500K)은 햇빛보다 푸른 빛을 가정해서 사진이 흐림 설정보다 조금 더 따뜻해져요. 형광등의 초록빛을 지우려고 더하는 자홍빛도 살짝 섞여요.',
  'fl-n': '주백색(약 5000K)은 햇빛과 거의 같아서 색온도 변화는 작아요. 형광등의 초록빛을 지우려고 더하는 자홍빛과 아주 약간의 푸른빛이 더해져 살짝 보랏빛으로 기울어요.',
  'fl-w': '백색(약 4200K)은 햇빛보다 붉은 빛을 가정해서 사진이 푸르러져요. 형광등의 초록빛을 지우려고 더하는 자홍빛도 살짝 섞여요.',
  'fl-l': '전구색(약 3000K)은 붉은 빛을 가정해서 사진이 많이 푸르러져요. 형광등의 초록빛을 지우려고 더하는 자홍빛도 살짝 섞여요.',
  cte: 'CTE는 찍는 순간 장면의 주된 색을 더 강조하는 기능이라 이미 찍힌 사진에서는 따라 할 수 없어요. 자동과 같게 계산해요.',
  kelvin: '카메라를 실제 빛보다 낮은 색온도로 맞추면 사진이 푸르러지고, 높게 맞추면 따뜻해져요. 사진이 약 5200K 햇빛 아래에서 중립으로 찍혔다고 가정해요.'
};
const RC_LABEL_KO = { base: '기본 이미지', cross: '컬러 톤', sat: '채도', hue: '색상', key: '하이/로우 키', con: '대비', conH: '대비(하이라이트)', conS: '대비(섀도)',
  shading: '셰이딩', clarity: '클래리티', toning: '토닝', toneColor: '토닝 색', filter: '필터 효과', grain: '그레인 효과', grainSize: '그레인 크기', hdr: 'HDR 톤 레벨',
  wb: '화이트 밸런스', wbShift: '화이트 밸런스 보정', ev: '노출 보정', hlc: '하이라이트 보정', shc: '섀도 보정' };
// 출처마다 방향 설명이 엇갈리는 항목을 읽는 방향. 기본값은 더 많은 출처를 따르고, 레시피 탭에서 뒤집을 수 있음
const RC_OPT = { shadingFlip: false, shadowFlip: false, ...(typeof store !== 'undefined' ? store.get('rcOpt', {}) : {}) };
// 하이라이트 보정과 섀도 보정이 밝은 부분 대비(hlCon)와 그림자 들어 올리기(shLift)에 더하는 양. 모두 추측
//  - 하이라이트 보정은 센서를 한 단계쯤 어둡게 읽고 밝기를 다시 맞춰 밝은 부분의 여유를 늘린다고 알려져 있음(사용자 측정 보고).
//    이미 찍힌 사진에서는 여유를 되살릴 수 없어서, 밝은 중간 톤이 조금 완만해지는 인상만 넣음. 켬은 대비(하이라이트) 0.4칸쯤
//  - 섀도 보정은 어두운 부분과 중간 톤을 밝힌다고만 설명돼 있고 세기는 공개되지 않음. 강을 대비(섀도) 한 칸으로 잡음
const RC_HLC = { off: 0, auto: -0.05, on: -0.10 };
const RC_SHC = { off: 0, auto: 0.06, low: 0.08, medium: 0.15, high: 0.25 };
const RC_HLC_KO = { off: '끔', auto: '자동', on: '켬' }, RC_SHC_KO = { off: '끔', auto: '자동', low: '약', medium: '중', high: '강' };
const RC_TONE_HUE = { sepia: 70, red: 28, green: 150, blue: 245, purple: 310 };   // Oklab 색상각
const RC_FILTER_KO = { none: '없음', f1: '1', f2: '2', f3: '3', f4: '4', yellow: '노랑', orange: '주황', red: '빨강', green: '초록', blue: '파랑' };
const RC_TONE_KO = { sepia: '세피아', red: '빨강', green: '초록', blue: '파랑', purple: '보라', bw: '흑백' };
const RC_WB_KO = { auto: '자동', daylight: '주광', shade: '그늘', cloudy: '흐림', 'fl-d': '형광등 D(주광색)', 'fl-n': '형광등 N(주백색)', 'fl-w': '형광등 W(백색)', 'fl-l': '형광등 L(전구색)', tungsten: '텅스텐', cte: 'CTE' };
const RC_CROSS_KO = ['', '파랑', '자홍', '노랑'];
function rcDefaults(base) { const B = RC_BASES[base] || RC_BASES.standard; return { sat: 0, hue: 0, key: 0, con: 0, conH: 0, conS: 0, shading: 0, clarity: 0, toning: 0, toneColor: '', filter: 'none', grain: 0, ...(B.def || {}) }; }
// 레시피가 카메라에 맞추라고 하는 색온도(A-B 보정 포함)와 초록-자홍 쪽 벗어남
function rcWbSet(R) {
  const fl = /^fl-/.test(R.wb);
  const K = R.wb === 'kelvin' ? clamp(+R.kelvin || WB_REF, 2500, 10000) : RC_WB_K[R.wb] || WB_REF;
  const mired = 1e6 / K - (R.wbA || 0) * RC_STEP_MIRED;   // A(앰버) 쪽: 카메라가 더 푸른 빛을 가정한 것과 같아 사진이 따뜻해짐
  const duv = (fl ? RC_FL_DUV : 0) - (R.wbG || 0) * RC_STEP_DUV;   // G 쪽: 자홍빛 조명을 가정한 것과 같아 사진이 초록으로 기욺
  return { setK: 1e6 / clamp(mired, 1e6 / 20000, 1e6 / 1700), duv };
}
// 화이트 밸런스가 정해진 레시피인지(자동과 CTE는 카메라가 장면을 보고 정하므로 아님)
const rcWbFixed = R => !!R && (R.wb === 'kelvin' || RC_WB_K[R.wb] != null);
// refK: 사진이 이미 맞춰져 있는 색온도. 카메라 화이트 밸런스를 그 값에 고정해 찍는 중이면 남은 차이만 계산함
function rcWbMatrix(R, refK = WB_REF) {
  const { setK, duv } = rcWbSet(R);
  if (Math.abs(setK - refK) < 1 && !duv) return null;
  return wbMatrix(setK, duv, refK);
}
// opt.hwK: 카메라 하드웨어의 화이트 밸런스를 이미 이 색온도(K)에 맞춰 둠. 그러면 화이트 밸런스 계산의 기준이 주광 대신 이 값이 됨
function recipeToParams(R, opt) {
  const B = RC_BASES[R.base] || RC_BASES.standard;
  const p = { ...PARAM_DEFAULT, ...(R.base === 'cross' ? B.variants[clamp((R.cross | 0) - 1, 0, 2)] : B.p) };
  const q = v => clamp(v || 0, -4, 4) / 4;
  // 채도는 한 칸에 ×1.2(곱), 색상은 한 칸에 6°, 대비는 한 칸에 0.25
  if (!p.mono) { p.sat = clamp((1 + p.sat) * Math.pow(1.2, clamp(R.sat || 0, -4, 4)) - 1, -1, 1.5); p.hueRot = q(R.hue) * 24; }
  p.contrast = clamp(p.contrast + q(R.con) * 1.0, -1, 1);
  p.key = clamp((p.key || 0) + q(R.key), -1, 1); p.hlCon = clamp((p.hlCon || 0) + q(R.conH), -1, 1); p.shLift = clamp((p.shLift || 0) + (RC_OPT.shadowFlip ? -1 : 1) * q(R.conS), -1, 1);
  // 하이라이트 보정과 섀도 보정: 찍을 때 노출과 계조를 바꾸는 기능이라 찍힌 사진에서는 계조의 인상만 조금 흉내 냄(RC_HLC, RC_SHC 설명 참고)
  const hc = RC_HLC[R.hlc] || 0, sc = RC_SHC[R.shc] || 0;
  if (hc) p.hlCon = clamp(p.hlCon + hc, -1, 1);
  if (sc) p.shLift = clamp(p.shLift + sc, -1, 1);   // 섀도 보정은 늘 그림자를 들어 올리므로 방향 설정(shadowFlip)을 타지 않음
  if (R.toneColor === 'bw' && B.tone) { p.mono = true; p.filter = 'none'; }
  if (p.mono) p.filter = RC_FILTER_KO[R.filter] ? R.filter : 'none';
  const t = q(R.toning);
  if (t) {
    if (B.tone === 'hi') p.hiAmt = clamp(p.hiAmt + t * 1.2, 0, 2.5);
    else if (B.tone === 'split') { p.hiHue = 35; p.hiAmt = clamp(p.hiAmt + Math.max(0, t) * 1.0, 0, 2.5); p.shAmt = clamp(p.shAmt + Math.min(0, t) * -0.8, 0, 2.5); }
    else if (B.tone === 'mono') {
      p.tone = R.toneColor ? Math.abs(t) : t;
      if (R.toneColor && RC_TONE_HUE[R.toneColor] != null) p.toneWarm = RC_TONE_HUE[R.toneColor];
      else if (B.toneWarm) p.toneWarm = B.toneWarm;
    }
  }
  const M = opt && opt.hwK > 0 ? rcWbMatrix(R, opt.hwK) : rcWbMatrix(R); if (M) p.wbM = M.map(r => r.map(v => Math.round(v * 1e6) / 1e6));
  return p;
}
function recipeToFx(R) {
  const B = RC_BASES[R.base] || RC_BASES.standard;
  const fx = B.fx || {}, g = [0, 20, 35, 55][clamp(R.grain | 0, 0, 3)];
  return {
    grain: clamp(g + (fx.grain || 0), 0, 100), grainSize: R.grain ? [45, 25, 45, 70][clamp(R.grainSize | 0, 0, 3)] : (fx.grainSize || 45),
    vignette: clamp((fx.vignette || 0) - (RC_OPT.shadingFlip && !R.shadeAbs ? -1 : 1) * Math.sign(R.shading || 0) * 28 * Math.pow(Math.abs(R.shading || 0), 0.6), -100, 100),
    clarity: clamp((R.clarity || 0) * 25 + (R.base === 'hdr' ? 20 + 15 * clamp(R.hdr ?? 2, 0, 4) : 0), -100, 100),
    exposure: clamp(R.ev || 0, -2, 2)
  };
}
const rcSign = v => (v > 0 ? '+' : '') + v;
function recipeToText(R) {
  const B = RC_BASES[R.base] || RC_BASES.standard, L = [];
  L.push(`기본 이미지: ${B.name}${R.base === 'cross' ? ' ' + RC_CROSS_KO[R.cross] : ''}`);
  if (R.base === 'hdr') L.push(`HDR 톤 레벨: ${R.hdr}`);
  if (!B.p || !B.p.mono) { L.push(`채도: ${rcSign(R.sat)}`); L.push(`색상: ${rcSign(R.hue)}`); }
  L.push(`하이/로우 키: ${rcSign(R.key)}`, `대비: ${rcSign(R.con)}`, `대비(하이라이트): ${rcSign(R.conH)}`, `대비(섀도): ${rcSign(R.conS)}`);
  L.push(`셰이딩: ${rcSign(R.shading)}`, `클래리티: ${rcSign(R.clarity)}`);
  if (B.tone) L.push(`토닝: ${R.toneColor === 'bw' ? '흑백' : R.toneColor ? RC_TONE_KO[R.toneColor] + ' ' + Math.abs(R.toning) : rcSign(R.toning)}`);
  if (B.p && B.p.mono) L.push(`필터 효과: ${RC_FILTER_KO[R.filter] || '없음'}`);
  L.push(`그레인 효과: ${['끔', '약', '중', '강'][R.grain | 0]}`);
  if (R.grain) L.push(`그레인 크기: ${['', '작게', '보통', '크게'][R.grainSize | 0] || '보통'}`);
  const wb = R.wb === 'kelvin' ? `${R.kelvin}K` : RC_WB_KO[R.wb] || '자동';
  const sh = [R.wbA ? (R.wbA > 0 ? 'A' + R.wbA : 'B' + -R.wbA) : '', R.wbG ? (R.wbG > 0 ? 'G' + R.wbG : 'M' + -R.wbG) : ''].filter(Boolean).join(' ');
  L.push(`화이트 밸런스: ${wb}${sh ? ', ' + sh : ''}`);
  L.push(`노출 보정: ${rcSign(Math.round(R.ev * 10) / 10)}`);
  if (RC_HLC_KO[R.hlc] && R.hlc !== 'off') L.push(`하이라이트 보정: ${RC_HLC_KO[R.hlc]}`);
  if (RC_SHC_KO[R.shc] && R.shc !== 'off') L.push(`섀도 보정: ${RC_SHC_KO[R.shc]}`);
  return L.join('\n');
}
// 앱에 넣어 둔 예시 레시피. 모두 이 앱이 직접 정한 값이에요
const RC_EXAMPLES = [
  { id: 'r-dusk', name: '저녁 골목', sub: '시네마(노랑)풍 바탕의 묵직한 저녁 색', r: { base: 'cineY', sat: -1, key: -1, con: 1, conS: -1, toning: 1, shading: -1, clarity: 1, grain: 1, grainSize: 2, wb: 'daylight', wbA: 2 } },
  { id: 'r-mint', name: '민트 극장', sub: '시네마(초록)풍 바탕의 서늘한 실내 색', r: { base: 'cineG', sat: -1, hue: 1, key: 0, con: 0, conH: -1, conS: 1, toning: 1, shading: -1, grain: 1, wb: 'auto', wbG: 1 } },
  { id: 'r-noon', name: '한낮 슬라이드', sub: '포지티브 필름풍 바탕의 쨍한 한낮', r: { base: 'posi', sat: 1, key: 0, con: 2, conH: -1, conS: -1, clarity: 1, wb: 'daylight', wbA: 1 } },
  { id: 'r-overcast', name: '흐린 날 네거티브', sub: '네거티브 필름풍 바탕의 부드러운 흐린 날', r: { base: 'nega', sat: -1, key: 1, con: 0, conH: -1, conS: 0, wb: 'cloudy', wbA: 1, wbG: -1, ev: 0.3 } },
  { id: 'r-silver', name: '은빛 거리', sub: '블리치 바이패스풍 바탕의 차가운 도시', r: { base: 'bleach', sat: -1, con: 1, clarity: 2, shading: -1, wb: 'auto', wbA: -2 } },
  { id: 'r-push', name: '거친 증감 현상', sub: '고대비 흑백 바탕의 거친 입자', r: { base: 'hicon', con: 1, filter: 'f3', shading: -2, grain: 3, grainSize: 3 } },
  { id: 'r-sepia', name: '옛 사진첩', sub: '소프트 모노톤 바탕의 세피아 흑백', r: { base: 'softmono', key: 1, toning: 2, toneColor: 'sepia', grain: 1, grainSize: 1, shading: -1 } }
];
// 예시 레시피와 내가 저장한 레시피를 '레시피' 분류에 올림
const rcFull = r => ({ ...RECIPE_DEFAULT, ...rcDefaults(r.base || 'standard'), ...r });
registerLooks();   // 필름, 색 보정풍, 출처가 있는 레시피, 오리지널, 내 룩(16-looks.js). 레시피 계산에 쓰는 표가 모두 준비된 여기에서 부름
RC_EXAMPLES.forEach(e => { const recipe = rcFull(e.r); addLook({ id: e.id, name: e.name, cat: 'recipe', sub: e.sub, kind: 'param', params: recipeToParams(recipe), recipe }); });
store.get('myRecipes', []).forEach(m => { if (m && m.id && m.recipe) { const recipe = { ...RECIPE_DEFAULT, ...m.recipe }; addLook({ id: m.id, name: m.name, cat: 'recipe', sub: '내가 만든 레시피', kind: 'param', params: recipeToParams(recipe), recipe, mineRecipe: true }); } });
if (state.lookId === 'r-draft') { const recipe = { ...RECIPE_DEFAULT, ...store.get('recipe', {}) }; if (RC_BASES[recipe.base]) addLook({ id: 'r-draft', name: '레시피 편집 중', cat: 'recipe', sub: '레시피 탭에서 고치는 중', kind: 'param', params: recipeToParams(recipe), recipe }); }
if (!looks.has(state.lookId)) state.lookId = 'kodak-portra-400-2';

