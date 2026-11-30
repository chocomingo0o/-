#!/usr/bin/env node
// 36컷 현상소 색 엔진 시험(브라우저 없이 Node만). node tests/engine.test.mjs
//   v1.1 빌드와 지금 빌드에서 색 엔진 부분만 꺼내 같은 입력을 넣고 결과를 견준다.
//   v1.1의 룩과 레시피가 숫자 하나까지 똑같이 계산되는지, 새 필름 라이브러리가 멀쩡한지 확인한다.
//   node tests/run.mjs가 맨 처음에 이 파일을 함께 돌린다.
// 엔진 부분: 앱 스크립트의 'use strict'; 줄 다음부터 "LUT 파일 읽기" 표식 앞까지. 화면(DOM)을 건드리지 않는 순수 계산이라 Node에서 그대로 돈다.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW_HTML = fs.readFileSync(path.join(ROOT, 'www', 'index.html'), 'utf8');
// v1.1 빌드: 작업 폴더에 풀어 둔 APK의 것(FILM36_V11로 바꿀 수 있음), 없으면 v1.1을 그대로 들여온 커밋에서 꺼낸다(두 파일은 바이트까지 같다)
const V11_HTML = (() => {
  try { return fs.readFileSync(process.env.FILM36_V11 || '/tmp/claude-0/-home-user--/36b12890-5944-53f9-927e-1879bc113a09/scratchpad/apk/assets/www/index.html', 'utf8'); } catch { /* 다음 방법으로 */ }
  return execFileSync('git', ['-C', ROOT, 'show', '5fb7a14:36cut/www/index.html'], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
})();
const NAMES = ['makeLookFn', 'buildParamLut', 'PARAM_DEFAULT', 'ORIGINALS', 'HALD', 'CATS', 'RC_BASES', 'RECIPE_DEFAULT', 'RC_OPT', 'RC_EXAMPLES', 'rcDefaults', 'rcFull',
  'recipeToParams', 'recipeToFx', 'recipeToText', 'parseRecipe', 'wbMatrix', 'looks', 'LIB_SRC', 'LIB_RECIPES', 'LIB_LOOKS', 'RC_HLC', 'RC_SHC', 'DEW', 'DEW_REL'];
function loadEngine(html, label) {
  const m = /^[ \t]*'use strict';[ \t]*\r?$/m.exec(html); if (!m) throw new Error(label + ": 'use strict'; 줄이 없어요");
  const from = m.index + m[0].length, to = html.indexOf('/* ================= LUT 파일 읽기 ================= */', from);
  if (to < 0) throw new Error(label + ': 엔진 끝 표식이 없어요');
  // localStorage와 document는 일부러 비워 둔다: 저장된 값이 없는 처음 상태로 계산하게 됨
  const body = `'use strict';\n${html.slice(from, to)}\n;return { ${NAMES.map(n => `${n}: typeof ${n} !== 'undefined' ? ${n} : undefined`).join(', ')} };`;
  return new Function('localStorage', 'document', body)(undefined, undefined);
}
const OLD = loadEngine(V11_HTML, 'v1.1'), NEW = loadEngine(NEW_HTML, 'v1.2');

let passed = 0, failed = 0;
function check(name, fn) {
  try { const d = fn(); passed++; console.log(`PASS  ${name}${d ? '  (' + d + ')' : ''}`); }
  catch (e) { failed++; console.log(`FAIL  ${name}  (${String(e && e.message || e).slice(0, 400)})`); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- 도구 ---------- */
// 색 격자: 0~1을 G칸으로 나눈 G³개 + 중립 회색 256단계
function grid(G = 13) { const out = []; for (let r = 0; r < G; r++) for (let g = 0; g < G; g++) for (let b = 0; b < G; b++) out.push([r / (G - 1), g / (G - 1), b / (G - 1)]); for (let v = 0; v < 256; v++) out.push([v / 255, v / 255, v / 255]); return out; }
const GRID = grid();
function fnDiff(pa, pb) {   // 두 엔진의 makeLookFn 결과에서 가장 큰 차이(똑같으면 0)
  const fa = OLD.makeLookFn(pa), fb = NEW.makeLookFn(pb); let worst = 0;
  for (const [r, g, b] of GRID) { const x = fa(r, g, b), y = fb(r, g, b); for (let i = 0; i < 3; i++) { const d = Math.abs(x[i] - y[i]); if (!(d <= worst)) worst = Number.isNaN(d) ? Infinity : Math.max(worst, d); } }
  return worst;
}
function lutDiff(pa, pb) {
  const a = OLD.buildParamLut(pa), b = NEW.buildParamLut(pb); if (a.data.length !== b.data.length) return Infinity;
  let worst = 0; for (let i = 0; i < a.data.length; i++) { const d = Math.abs(a.data[i] - b.data[i]); if (!(d <= worst)) worst = Number.isNaN(d) ? Infinity : Math.max(worst, d); }
  return a.mono === b.mono && a.monoGrain === b.monoGrain ? worst : Infinity;
}
// 유한한 LUT인지, 중립 회색을 밝게 넣을수록 결과 밝기(휘도)가 줄지 않는지.
// 화이트 밸런스를 크게 옮긴 레시피는 흰색 가까이에서 한 채널이 먼저 1에 닿아 잘리면서 밝기가 아주 조금(8비트 한 단계의 0.1쯤) 내려갈 수 있다.
// v1.1부터 있던 성질이고 눈에 보이지 않으므로 8비트 반 단계까지는 봐준다
let worstDip = 0;
function lutHealth(E, params) {
  const lut = E.buildParamLut(params);
  for (let i = 0; i < lut.data.length; i++) if (!Number.isFinite(lut.data[i])) return 'LUT에 유한하지 않은 값이 있어요';
  const fn = E.makeLookFn(params); let prev = -1;
  for (let v = 0; v < 256; v++) { const o = fn(v / 255, v / 255, v / 255); const y = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2]; if (!(y >= prev - 0.5 / 255)) return `회색 ${v}에서 밝기가 줄어요(${prev.toFixed(5)} → ${y.toFixed(5)})`; worstDip = Math.max(worstDip, prev - y); prev = y; }
  const k = fn(0, 0, 0), w = fn(1, 1, 1), lum = o => 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
  if (!(lum(w) - lum(k) > 0.35)) return `검정과 흰색의 밝기 차이가 너무 작아요(${(lum(w) - lum(k)).toFixed(3)})`;
  return '';
}
// 씨앗이 정해진 난수(시험이 돌 때마다 같은 레시피를 만들도록)
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---------- 1. v1.1과 똑같이 계산되는지 ---------- */
check('엔진: v1.1의 오리지널 룩 10개가 모두 남아 있고 색 격자에서 결과가 똑같음', () => {
  must(OLD.ORIGINALS.length === 10, 'v1.1 오리지널 개수가 달라요');
  for (const o of OLD.ORIGINALS) {
    const n = NEW.ORIGINALS.find(x => x.id === o.id); must(n, o.id + '가 없어요'); must(same(n.p, o.p) && n.name === o.name, o.id + '의 값이 바뀌었어요');
    const d = fnDiff({ ...OLD.PARAM_DEFAULT, ...o.p }, { ...NEW.PARAM_DEFAULT, ...n.p }); must(d === 0, `${o.id}: 차이 ${d}`);
    must(lutDiff({ ...OLD.PARAM_DEFAULT, ...o.p }, NEW.looks.get(o.id).params) === 0, o.id + ': 목록에 올라간 룩의 LUT이 달라요');
  }
  return `색 ${GRID.length}개, 차이 0`;
});
check('엔진: v1.1의 예시 레시피 7개가 같은 룩 값과 같은 LUT, 같은 효과 값을 냄', () => {
  must(OLD.RC_EXAMPLES.length === 7, 'v1.1 예시 개수가 달라요');
  for (const e of OLD.RC_EXAMPLES) {
    const n = NEW.RC_EXAMPLES.find(x => x.id === e.id); must(n && same(n.r, e.r), e.id + '의 값이 바뀌었어요');
    const pa = OLD.recipeToParams(OLD.rcFull(e.r)), pb = NEW.recipeToParams(NEW.rcFull(n.r));
    must(same(pa, pb), e.id + ': 룩 값이 달라요'); must(lutDiff(pa, pb) === 0, e.id + ': LUT이 달라요');
    must(same(OLD.recipeToFx(OLD.rcFull(e.r)), NEW.recipeToFx(NEW.rcFull(n.r))), e.id + ': 효과 값이 달라요');
    must(same(NEW.looks.get(e.id).params, pa), e.id + ': 목록에 올라간 룩 값이 달라요');
  }
});
// 손으로 쓴 레시피: 기본 이미지와 칸을 두루 건드림
const HAND = [
  { base: 'standard' }, { base: 'vivid', sat: 2, hue: -1, con: 1 }, { base: 'posi', sat: 2, wb: 'daylight', wbA: 2, wbG: 1 },
  { base: 'posi', sat: -3, hue: 4, key: 2, con: -4, conH: 4, conS: -4, wb: 'shade', wbA: -6, wbG: 9, ev: 0.7 },
  { base: 'nega', sat: 4, key: -1, con: -2, conS: -1, shading: 2, clarity: 2, wb: 'kelvin', kelvin: 6900, wbA: 5, wbG: -4 },
  { base: 'nega', wb: 'cte', wbA: 12 }, { base: 'bleach', sat: 3, key: 4, conH: 3, conS: -2, toning: 3, toneColor: 'red', wb: 'fl-d' },
  { base: 'bleach', toning: -2 }, { base: 'retro', sat: 4, hue: 2, toning: 1, shading: 2, wb: 'fl-d', wbA: -1, wbG: -3 }, { base: 'retro', toning: -3, wb: 'tungsten' },
  { base: 'cineY', sat: -1, toning: 4, wb: 'cloudy' }, { base: 'cineG', toning: -4, wb: 'fl-w' }, { base: 'cineG', toning: 3, hue: -4 },
  { base: 'cross', cross: 1, sat: -2 }, { base: 'cross', cross: 2, key: -2, conS: -1 }, { base: 'cross', cross: 3, con: 2, wb: 'fl-l' },
  { base: 'hdr', sat: 2, hdr: 1, wb: 'auto', wbA: 4, wbG: 1 }, { base: 'hdr', hdr: 4, toneColor: 'bw' }, { base: 'hdr', toning: 2, toneColor: 'sepia' },
  { base: 'mono', filter: 'f1', con: 2 }, { base: 'mono', filter: 'red', toning: 3, toneColor: 'purple' }, { base: 'softmono', key: 1, toning: 2, toneColor: 'sepia', grain: 1 },
  { base: 'hardmono', filter: 'f4', conH: -2, wb: 'kelvin', kelvin: 2500, wbA: 14, wbG: -14 }, { base: 'hicon', con: 1, filter: 'f3', shading: -2, grain: 3, grainSize: 3 },
  { base: 'standard', wb: 'kelvin', kelvin: 10000, wbA: -14, wbG: 14 }, { base: 'standard', wb: 'fl-n', clarity: -4, shading: -4, ev: -2 }
];
check('엔진: 손으로 쓴 레시피와 무작위 레시피 300개가 v1.1과 같은 룩 값, 같은 효과 값, 같은 LUT을 냄', () => {
  const rnd = rng(36), pick = a => a[Math.floor(rnd() * a.length)], int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const bases = Object.keys(OLD.RC_BASES), wbs = ['auto', 'daylight', 'shade', 'cloudy', 'fl-d', 'fl-n', 'fl-w', 'fl-l', 'tungsten', 'cte', 'kelvin'];
  const list = HAND.slice();
  for (let i = 0; i < 300; i++) list.push({ base: pick(bases), cross: int(1, 3), sat: int(-4, 4), hue: int(-4, 4), key: int(-4, 4), con: int(-4, 4), conH: int(-4, 4), conS: int(-4, 4), shading: int(-4, 4),
    clarity: int(-4, 4), toning: int(-4, 4), toneColor: pick(['', '', 'sepia', 'red', 'green', 'blue', 'purple', 'bw']), filter: pick(['none', 'f1', 'f2', 'f3', 'f4', 'yellow', 'orange', 'red', 'green', 'blue']),
    grain: int(0, 3), grainSize: int(1, 3), hdr: int(0, 4), wb: pick(wbs), kelvin: int(25, 100) * 100, wbA: int(-14, 14), wbG: int(-14, 14), ev: int(-20, 20) / 10 });
  must(same(Object.keys(OLD.RC_BASES), Object.keys(NEW.RC_BASES)), '기본 이미지 목록이 달라요');
  let luts = 0;
  list.forEach((r, i) => {
    const a = OLD.rcFull(r), b = NEW.rcFull(r);
    must(b.hlc === 'off' && b.shc === 'off', '새 칸의 기본값이 끔이 아니에요');
    const pa = OLD.recipeToParams(a), pb = NEW.recipeToParams(b);
    must(same(pa, pb), `레시피 ${i}(${r.base}): 룩 값이 달라요`);
    must(same(pb, NEW.recipeToParams(b, {})) && same(pb, NEW.recipeToParams(b, { hwK: 0 })), `레시피 ${i}: 빈 opt를 주면 값이 달라져요`);
    must(same(OLD.recipeToFx(a), NEW.recipeToFx(b)), `레시피 ${i}(${r.base}): 효과 값이 달라요`);
    // 새 칸만 빼면 레시피 글도 같아야 함
    must(OLD.recipeToText(a) === NEW.recipeToText(b), `레시피 ${i}(${r.base}): 레시피 글이 달라요`);
    if (i < HAND.length || i % 6 === 0) { must(lutDiff(pa, pb) === 0, `레시피 ${i}(${r.base}): LUT이 달라요`); luts++; }
  });
  return `레시피 ${list.length}개, 그 가운데 LUT까지 견준 것 ${luts}개`;
});
check('엔진: wbMatrix는 셋째 값을 빼면 v1.1과 같고, 기준 색온도를 맞춘 색온도와 같게 주면 색을 옮기지 않음', () => {
  for (const [k, d] of [[2850, 0], [6500, 0.004], [8000, -0.01], [5200, 0]]) must(same(OLD.wbMatrix(k, d), NEW.wbMatrix(k, d)), `${k}K: 행렬이 달라요`);
  const M = NEW.wbMatrix(4300, 0, 4300); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) must(Math.abs(M[i][j] - (i === j ? 1 : 0)) < 1e-5, '단위 행렬이 아니에요');   // 책에 실린 행렬의 자릿수만큼만 맞음
});
const TEXTS = [
  'Image Control: Positive Film\nSaturation: +2\nWhite Balance: Daylight, A2 G1',
  'Positive Film\nSaturation: +2\nContrast: +1\nSharpness: -1',
  '기본 이미지: 네거티브 필름풍\n채도: +1\n색상: -2\n하이/로우 키: +1\n대비: -1\n대비(하이라이트): -2\n대비(섀도): +3\n셰이딩: -1\n클래리티: +2\n그레인 효과: 약\n그레인 크기: 크게\n화이트 밸런스: 흐림, A3 M2\n노출 보정: +0.3',
  'Image Control | Bleach Bypass\nSaturation | +3\nHigh/Low Key | +4\nToning | Sepia 2\nWB | 5700K\nWB Shift | A:0 M:2\nExposure Compensation | +1/3',
  'EFFECT: Retro\nSATURATION: +4\nHUE: -4\nHIGH/LOW KEY ADJ: 0\nCONTRAST: +2\nCONTRAST (HIGHLIGHT): 0\nCONTRAST (SHADOWS): 0\nSHARPNESS: -3\nTONING: +3\nSHADING: 0\nCLARITY: +2\nEXPOSURE COMPENSATION: +0.3\nWHITE BALANCE: Cloudy\nWB COMP. A/B: A:7\nWB COMP. G/M: G:7\nISO: 400\nNOISE REDUCTION: Low',
  'Standard\nWhite Balance: Tungsten', 'Hi-Contrast B&W, Contrast +1, Filter Effect 3, Grain Effect Strong (Large), Shading -2',
  'Monotone\nToning: Sepia\nFilter Effect: Red\nGrain: 2', 'Cross Processing (Yellow)\nSaturation\n-1\nContrast\n+2\nWhite Balance\nFl. - Warm White',
  'HDR Tone\nHDR Tone Level: 3\nToning: B&W', 'Cinema (Green)\nToning: -2\nKey: -1\nAWB A-B: -3 G-M: +2', '모노톤\n토닝: 보라 2\n필터 효과: 4\n화이트 밸런스: 6000K'
];
check('레시피 글 읽기: v1.1에서 읽히던 글은 똑같이 읽힘(새 칸만 더해짐)', () => {
  TEXTS.forEach((t, i) => {
    const a = OLD.parseRecipe(t, OLD.rcDefaults), b = NEW.parseRecipe(t, NEW.rcDefaults);
    const rb = { ...b.recipe }; must(rb.hlc === 'off' && rb.shc === 'off', `글 ${i}: 새 칸이 끔이 아니에요`); delete rb.hlc; delete rb.shc;
    must(same(a.recipe, rb), `글 ${i}: 레시피가 달라요 ${JSON.stringify(a.recipe)} / ${JSON.stringify(rb)}`);
    must(same(a.found, b.found) && same(a.skipped, b.skipped) && same(a.unread, b.unread), `글 ${i}: 읽은 항목 보고가 달라요`);
  });
  return `글 ${TEXTS.length}개`;
});

/* ---------- 2. 새 칸: 하이라이트 보정과 섀도 보정 ---------- */
check('하이라이트 보정과 섀도 보정: 영어와 한국어 글에서 읽고, 값만큼 hlCon과 shLift를 옮기며, 방향 설정을 타지 않음', () => {
  const p = t => NEW.parseRecipe(t, NEW.rcDefaults);
  let r = p('Effect: Negative Film\nHighlight Correction: On\nShadow Correction: High'); must(r.recipe.hlc === 'on' && r.recipe.shc === 'high' && !r.unread.length && !r.skipped.length, '영어 켬/강을 못 읽어요');
  r = p('HIGHLIGHT CORRECTION: Auto\nSHADOW CORRECTION: Medium\nEFFECT: Standard'); must(r.recipe.hlc === 'auto' && r.recipe.shc === 'medium', '자동/중을 못 읽어요');
  r = p('표준\n하이라이트 보정: 켬\n섀도 보정: 약'); must(r.recipe.hlc === 'on' && r.recipe.shc === 'low' && !r.unread.length, '한국어 켬/약을 못 읽어요: ' + JSON.stringify(r));
  r = p('표준\n하이라이트 보정: 자동\n섀도우 보정: 강\n대비(섀도): +2\n대비(하이라이트): -1'); must(r.recipe.hlc === 'auto' && r.recipe.shc === 'high' && r.recipe.conS === 2 && r.recipe.conH === -1, '대비 칸과 섞였어요');
  r = p('Standard\nHighlight Correction: Off\nShadow Correction: Off\nHighlight: -2\nShadow: +1'); must(r.recipe.hlc === 'off' && r.recipe.shc === 'off' && r.recipe.conH === -2 && r.recipe.conS === 1 && !r.unread.length, '끔 또는 맨 Highlight/Shadow를 못 읽어요');
  const base = NEW.rcFull({ base: 'nega', conH: 1, conS: -1 }), p0 = NEW.recipeToParams(base);
  for (const [h, dv] of Object.entries(NEW.RC_HLC)) { const q = NEW.recipeToParams({ ...base, hlc: h }); must(Math.abs(q.hlCon - (p0.hlCon + dv)) < 1e-12 && q.shLift === p0.shLift, 'hlc ' + h); }
  for (const [s, dv] of Object.entries(NEW.RC_SHC)) { const q = NEW.recipeToParams({ ...base, shc: s }); must(Math.abs(q.shLift - (p0.shLift + dv)) < 1e-12 && q.hlCon === p0.hlCon, 'shc ' + s); }
  must(NEW.RC_HLC.on < 0 && NEW.RC_HLC.on >= -0.15 && NEW.RC_SHC.high > 0 && NEW.RC_SHC.high <= 0.25, '보정 값이 조사 보고서의 범위를 벗어났어요');
  // 방향 설정을 뒤집어도 섀도 보정은 그림자를 들어 올림
  const was = NEW.RC_OPT.shadowFlip; NEW.RC_OPT.shadowFlip = true;
  try { const a = NEW.recipeToParams({ ...base, shc: 'off' }), b = NEW.recipeToParams({ ...base, shc: 'high' }); must(Math.abs(b.shLift - a.shLift - NEW.RC_SHC.high) < 1e-12, '뒤집으면 섀도 보정도 뒤집혀요'); }
  finally { NEW.RC_OPT.shadowFlip = was; }
  const txt = NEW.recipeToText({ ...base, hlc: 'on', shc: 'medium' }); must(/하이라이트 보정: 켬/.test(txt) && /섀도 보정: 중/.test(txt), '레시피 글에 새 칸이 없어요');
  const back = p(txt).recipe; must(back.hlc === 'on' && back.shc === 'medium', '레시피 글을 다시 읽으면 새 칸이 달라져요');
});
check('레시피 글 읽기 고친 곳: 크로스 프로세스의 토닝 색, 블리치 바이패스의 색 이름 토닝, White, HDR 톤 레벨, K 색온도, 큰 보정값, 반 칸', () => {
  const p = t => NEW.parseRecipe(t, NEW.rcDefaults);
  let r = p('EFFECT: Cross-Process\nTONING: Magenta'); must(r.recipe.base === 'cross' && r.recipe.cross === 2 && !r.unread.length, '토닝 자홍 → 컬러 톤 2가 아니에요');
  r = p('TONING: Yellow\nEFFECT: Cross-Process'); must(r.recipe.cross === 3 && !r.unread.length, '토닝이 기본 이미지보다 앞에 오면 못 읽어요');
  r = p('EFFECT: Cross-Process\nTONING: Blue'); must(r.recipe.cross === 1 && r.recipe.toneColor === '', '크로스 프로세스의 파랑이 토닝 색으로 들어갔어요');
  r = p('EFFECT: Bleach Bypass\nTONING: Red'); must(r.recipe.toneColor === 'red' && r.recipe.toning === 2, '블리치 바이패스 빨강 토닝이 2가 아니에요');
  r = p('EFFECT: Bleach Bypass\nTONING: White'); must(r.recipe.toneColor === '' && r.recipe.toning === 0 && !r.unread.length, 'White를 못 읽어요');
  r = p('Monotone\nToning: Sepia'); must(r.recipe.toneColor === 'sepia' && r.recipe.toning === 3, '흑백의 색 이름 토닝은 3이어야 해요(v1.1과 같게)');
  r = p('EFFECT: HDR Tone\nTONING: Off\nHDR Tone Level: Level 1'); must(r.recipe.base === 'hdr' && r.recipe.hdr === 1 && !r.unread.length, 'HDR 톤 레벨 1을 못 읽어요');
  r = p('EFFECT: Positive Film\nWHITE BALANCE: K, 3800K\nWB COMP. A/B: A:5\nWB COMP. G/M: G:11'); must(r.recipe.wb === 'kelvin' && r.recipe.kelvin === 3800 && r.recipe.wbA === 5 && r.recipe.wbG === 11, 'K, 3800K 또는 G:11을 못 읽어요');
  r = p('EFFECT: Retro\nPERIFERAL IMAGE CORRECTION: Off\nPERIPHERAL ILLUM. CORR.: On'); must(!r.unread.length && r.skipped.length === 2, '주변 광량 보정 줄을 넘기지 못해요');
  r = p('기본 이미지: 포지티브 필름풍\n대비: +2.5\n채도: -1.5'); must(r.recipe.con === 2.5 && r.recipe.sat === -1.5, '반 칸을 못 읽어요');
});

/* ---------- 3. 필름 라이브러리 ---------- */
check('라이브러리: 개수와 분류, id가 겹치지 않고 정해진 머리말을 씀, 출처와 주소가 있음', () => {
  const R = NEW.LIB_RECIPES, L = NEW.LIB_LOOKS, n = c => R.filter(x => x.cat === c).length, m = c => L.filter(x => x.cat === c).length;
  must(n('gr3') === 22 && n('gr2') === 20 && R.length === 42, `레시피 개수: gr3 ${n('gr3')}, gr2 ${n('gr2')}`);
  must(m('lutlib') === 27 && m('orig') === 3 && m('dew') === 10 && L.length === 40, `룩 개수: lutlib ${m('lutlib')}, orig ${m('orig')}, dew ${m('dew')}`);
  const all = [...NEW.HALD.map(h => h[0]), ...NEW.ORIGINALS.map(o => o.id), ...R.map(x => x.id), ...L.map(x => x.id), ...NEW.RC_EXAMPLES.map(x => x.id)];
  must(new Set(all).size === all.length, 'id가 겹쳐요'); must(NEW.looks.size === all.length, `목록에 올라간 룩 ${NEW.looks.size}개, 표에 있는 것 ${all.length}개`);
  for (const x of R) {
    must(x.id.startsWith(x.cat + '-') && /^[a-z0-9-]+$/.test(x.id), 'id 모양: ' + x.id);
    must(x.src === (x.cat === 'gr3' ? 'luke' : 'camset') && NEW.LIB_SRC[x.src], '출처: ' + x.id);
    must(x.cat === 'gr3' ? x.url.startsWith('https://www.lukeptaylor.com/blog/') : x.url.startsWith('https://camset-app.com/ricoh-film-recipes-GR2/posts/'), '주소: ' + x.id);
    must(x.name && x.sub && x.orig && NEW.RC_BASES[x.r.base], '빈 칸: ' + x.id);
    const l = NEW.looks.get(x.id); must(l.cat === x.cat && l.recipe && l.src && l.src.name === NEW.LIB_SRC[x.src].name && l.src.url === x.url && l.orig === x.orig, '등록: ' + x.id);
  }
  for (const x of L) { must(x.id.startsWith(x.cat === 'lutlib' ? 'll-' : x.cat === 'dew' ? 'dew-' : 'o-mood-'), 'id 머리말: ' + x.id); must(x.cat === 'orig' || x.name.endsWith('풍'), '색 보정풍과 이슬필름 근사의 이름은 풍으로 끝나야 해요: ' + x.name); must(!NEW.looks.get(x.id).src, x.id + '에 출처가 붙었어요'); }
  for (const c of ['dew', 'lutlib', 'gr3', 'gr2', 'orig']) must(NEW.CATS.some(k => k[0] === c), '분류 없음: ' + c);
  // 이슬필름 대응표: 가리키는 룩이 모두 있고, 한 룩에 한 번만 나오며, 근사 10개는 모두 표에 있음
  must(NEW.DEW.length === 31 && new Set(NEW.DEW.map(d => d[0])).size === 31, '대응표 줄 수: ' + NEW.DEW.length);
  for (const [id, name, rel] of NEW.DEW) { const l = NEW.looks.get(id); must(l && l.dew && l.dew.name === name && l.dew.rel === rel && NEW.DEW_REL[rel], '대응표: ' + id); must((rel === 'style') === (l.cat === 'dew'), '대응 관계와 분류가 어긋나요: ' + id); }
  must(L.filter(x => x.cat === 'dew').every(x => NEW.DEW.some(d => d[0] === x.id)), '대응표에 없는 근사 룩이 있어요');
  // 목록 순서: 필름, 색 보정풍, GR III, GR II, 오리지널, 레시피 예시
  const order = [...NEW.looks.values()].map(l => l.cat === 'lutlib' || l.cat === 'dew' ? 1 : l.cat === 'gr3' ? 2 : l.cat === 'gr2' ? 3 : l.cat === 'orig' ? 4 : l.cat === 'recipe' ? 5 : 0);
  must(order.every((v, i) => !i || v >= order[i - 1]), '목록 순서가 분류 순서와 달라요');
  return `필름 ${NEW.HALD.length}, 색 보정풍 27, GR III 22, GR II 20, 오리지널 ${NEW.ORIGINALS.length}+6, 레시피 예시 ${NEW.RC_EXAMPLES.length}, 모두 ${all.length}`;
});
check('라이브러리: 모든 레시피와 룩이 유한한 LUT을 만들고 중립 회색의 밝기 순서가 뒤집히지 않음', () => {
  let n = 0;
  for (const l of NEW.looks.values()) { if (l.kind !== 'param') continue; const bad = lutHealth(NEW, l.params); must(!bad, `${l.id}: ${bad}`); n++; }
  for (const x of NEW.LIB_RECIPES) {   // 방향 설정을 뒤집어도, 카메라 화이트 밸런스를 맞춘 경우에도
    const bad = lutHealth(NEW, NEW.recipeToParams(NEW.rcFull(x.r), { hwK: 4000 })); must(!bad, `${x.id}(hwK): ${bad}`);
    const fx = NEW.recipeToFx(NEW.rcFull(x.r)); must(Object.values(fx).every(Number.isFinite), x.id + ': 효과 값');
  }
  return `계산으로 만드는 룩 ${n}개, 가장 크게 내려간 곳은 8비트 ${(worstDip * 255).toFixed(2)}단계`;
});
check('GR III 레시피: Luke Taylor의 설정 글을 그대로 읽으면 앱에 넣어 둔 값이 나옴', () => {
  const keys = Object.keys(NEW.RECIPE_DEFAULT).filter(k => k !== 'useEv' && k !== 'ev');
  let hl = 0, sh = 0;
  for (const x of NEW.LIB_RECIPES.filter(x => x.cat === 'gr3')) {
    const got = NEW.parseRecipe(x.orig, NEW.rcDefaults), want = NEW.rcFull(x.r);
    for (const k of keys) must(got.recipe[k] === want[k], `${x.name}: ${k}가 ${JSON.stringify(got.recipe[k])}로 읽혀요(넣어 둔 값 ${JSON.stringify(want[k])})`);
    must(Math.abs(got.recipe.ev - want.ev) < 0.006, `${x.name}: 노출 보정 ${got.recipe.ev} / ${want.ev}`);
    must(!got.unread.length, `${x.name}: 읽지 못한 줄 ${JSON.stringify(got.unread)}`);
    if (want.hlc !== 'off') hl++; if (want.shc !== 'off') sh++;
    must(/HIGHLIGHT CORRECTION/.test(x.orig) === got.found.includes('hlc'), x.name + ': 하이라이트 보정 줄');
  }
  return `22개, 하이라이트 보정이 켜진 것 ${hl}개, 섀도 보정이 켜진 것 ${sh}개`;
});
check('GR II 레시피: 공개된 설정 글의 숫자와 옮긴 값이 정해 둔 규칙대로 맞음, 비네팅은 방향 설정을 타지 않음', () => {
  const VIG = { Off: 0, Weak: -1, Medium: -2, Strong: -3 }, WB = { 'Multi-P auto': 'auto', CT: 'kelvin', 'Cool FI': 'fl-w', Cloudy: 'cloudy', 'Incand 2': 'kelvin' };
  const BASE = { 'Positive Film': 'posi', 'Cross Process': 'cross', 'Bleach Bypass': 'bleach', 'Hi-Contrast B&W': 'hicon', 'B&W(TE)': 'mono' };
  let frac = 0;
  for (const x of NEW.LIB_RECIPES.filter(x => x.cat === 'gr2')) {
    const o = x.orig, g = re => { const m = re.exec(o); return m ? m[1] : null; }, r = x.r, eff = g(/^Effect: ([^,]+)/);
    must(BASE[eff] === r.base, `${x.name}: 기본 이미지`);
    const S = g(/Saturation (\d)/), C = g(/Contrast (\d)/), ab = /A\/B ([AB]):(\d)/.exec(o), gm = /G\/M ([GM]):(\d)/.exec(o), wb = /WB ([^,]+?)(?: (\d{4,5})K)?,/.exec(o);
    if (r.base !== 'hicon' && r.base !== 'mono') must(r.sat === +S - 5, `${x.name}: 채도 ${S} → ${r.sat}`);
    if (C != null) must(r.con === (r.base === 'posi' ? 3 : 0) + 0.5 * (+C - 5), `${x.name}: 대비 ${C} → ${r.con}`);
    must(r.shading === VIG[g(/Vignetting (\w+)/)], `${x.name}: 비네팅`); must(r.shadeAbs === true, `${x.name}: shadeAbs`);
    must(r.wbA === (ab[1] === 'A' ? 1 : -1) * +ab[2] && r.wbG === (gm[1] === 'G' ? 1 : -1) * +gm[2], `${x.name}: 화이트 밸런스 보정`);
    must(r.wb === WB[wb[1]] && (wb[2] ? r.kelvin === +wb[2] : true), `${x.name}: 화이트 밸런스 ${wb[1]} → ${r.wb}`);
    if (r.base === 'posi') must(r.key === -1 && r.conH === -1 && r.conS === -2, `${x.name}: 포지티브 필름의 처음 값`);
    if (!Number.isInteger(r.con) || (r.toning && !Number.isInteger(r.toning))) frac++;
    // 방향 설정을 뒤집어도 비네팅은 어두워지는 쪽
    const full = NEW.rcFull(r), was = NEW.RC_OPT.shadingFlip; let a, b;
    try { NEW.RC_OPT.shadingFlip = false; a = NEW.recipeToFx(full).vignette; NEW.RC_OPT.shadingFlip = true; b = NEW.recipeToFx(full).vignette; } finally { NEW.RC_OPT.shadingFlip = was; }
    must(a === b && a >= 0, `${x.name}: 비네팅 ${a} / ${b}`);
  }
  return `20개, 반 칸 값이 있는 것 ${frac}개`;
});
check('라이브러리 레시피를 레시피 글로 쓴 뒤 다시 읽어도 값이 그대로임(반 칸 포함)', () => {
  const keys = Object.keys(NEW.RECIPE_DEFAULT).filter(k => k !== 'useEv' && k !== 'ev');
  for (const x of NEW.LIB_RECIPES) {
    const want = NEW.rcFull(x.r), got = NEW.parseRecipe(NEW.recipeToText(want), NEW.rcDefaults);
    for (const k of keys) {
      if (k === 'cross' && want.base !== 'cross') continue; if (k === 'hdr' && want.base !== 'hdr') continue;   // 그 기본 이미지에 없는 칸은 글에 쓰지 않음
      if (k === 'kelvin' && want.wb !== 'kelvin') continue; if (k === 'grainSize' && !want.grain) continue;
      must(got.recipe[k] === want[k], `${x.name}: ${k} ${JSON.stringify(want[k])} → ${JSON.stringify(got.recipe[k])}`);
    }
    must(Math.abs(got.recipe.ev - want.ev) <= 0.05 + 1e-9, `${x.name}: 노출 보정`); must(!got.unread.length, `${x.name}: 읽지 못한 줄 ${JSON.stringify(got.unread)}`);
  }
});
check('필름 표: 새 필름 15개를 더해 46개, 예전 필름은 그대로, LUT 파일이 모두 512×512 PNG로 있고 표에 없는 파일이 없음', () => {
  must(NEW.HALD.length === OLD.HALD.length + 15, `필름 ${NEW.HALD.length}개`);
  OLD.HALD.forEach(h => { const n = NEW.HALD.find(x => x[0] === h[0]); must(n && same(n, h), h[0] + '이 바뀌었어요'); });
  for (const [id, name, maker, cat, sub] of NEW.HALD) {
    const f = path.join(ROOT, 'www', 'luts', id + '.png'); must(fs.existsSync(f), '파일 없음: ' + id);
    const b = fs.readFileSync(f); must(b.readUInt32BE(16) === 512 && b.readUInt32BE(20) === 512 && b[24] === 8 && b[25] === 2, id + ': 512×512 8비트 RGB PNG가 아니에요');
    must(name && maker && sub && NEW.CATS.some(c => c[0] === cat), id + ': 표의 칸');
  }
  const onDisk = []; (function walk(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + '/'); else if (e.name.endsWith('.png')) onDisk.push(rel + e.name.slice(0, -4)); } })(path.join(ROOT, 'www', 'luts'), '');
  const ids = new Set(NEW.HALD.map(h => h[0])); must(onDisk.every(f => ids.has(f)) && onDisk.length === ids.size, '표에 없는 LUT 파일이 있어요: ' + onDisk.filter(f => !ids.has(f)).join(', '));
  const att = fs.readFileSync(path.join(ROOT, 'www', 'luts', 'ATTRIBUTION.txt'), 'utf8');
  for (const [id] of NEW.HALD) if (id.includes('/')) must(att.includes(id.split('/')[1] + '.png'), 'ATTRIBUTION.txt에 없는 파일: ' + id);
  must(att.includes('kodak-elite-chrome-200.png') && att.includes('19종'), 'ATTRIBUTION.txt에 Elite Chrome 200이 없어요');
});
check('글 규칙: 라이브러리와 필름 표의 한국어 글에 가운뎃점과 줄표가 없음', () => {
  const bad = /[\u00B7\u318D\u2014\u2013]/;   // 가운뎃점 두 가지와 긴 줄표, 짧은 줄표
  for (const x of [...NEW.LIB_RECIPES, ...NEW.LIB_LOOKS]) for (const k of ['name', 'sub', 'note']) must(!bad.test(x[k] || ''), `${x.id}.${k}: ${x[k]}`);
  for (const h of NEW.HALD) must(!bad.test(h[1] + h[4]), h[0]);
  const att = fs.readFileSync(path.join(ROOT, 'www', 'luts', 'ATTRIBUTION.txt'), 'utf8'); must(!bad.test(att), 'ATTRIBUTION.txt');
});

console.log(`\n엔진 시험: ${passed}개 통과, ${failed}개 실패.`);
process.exit(failed ? 1 : 0);
