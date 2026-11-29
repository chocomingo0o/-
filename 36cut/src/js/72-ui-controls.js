/* ================= 조절 슬라이더 ================= */
const sign = v => (v > 0 ? '+' : '') + v;
// 마지막 글자의 받침을 보고 조사를 고름 (한글이 아니면 둘 다 표시)
function josa(word, withB, withoutB) {
  const s = (word || '').trim(), ch = s.slice(-1), c = ch.charCodeAt(0);
  let has = null;
  if (c >= 0xAC00 && c <= 0xD7A3) has = (c - 0xAC00) % 28 !== 0;
  else if (/[0-9]/.test(ch)) has = '013678'.includes(ch);   // 영, 일, 삼, 육, 칠, 팔은 받침이 있음
  if (has === null) return `${s} 룩${withB}`;                // 영문 이름은 '룩'을 붙여 읽기 쉽게
  return s + (has ? withB : withoutB);
}
const CTL = {
  adjust: [
    { k: 'mix', label: '필름 강도', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '고른 필름 색을 얼마나 입힐지 정해요.' },
    { k: 'exposure', label: '노출', min: -2, max: 2, step: 0.05, fmt: v => sign(v.toFixed(2)) + ' EV', help: '+1 EV는 빛의 양 2배, -1 EV는 절반이에요.' },
    { k: 'temp', label: '화이트 밸런스', min: -100, max: 100, step: 1, fmt: sign, help: '+는 사진을 따뜻하게(붉은 쪽), -는 차갑게(푸른 쪽) 만들어요. 빨간빛은 늘리고 파란빛은 줄이는(-는 반대) 단순한 방식이에요. 물리에서 말하는 색온도는 높을수록 빛이 푸르러서, 따뜻한 느낌의 빛은 색온도가 낮아요.' },
    { k: 'tint', label: '색조', min: -100, max: 100, step: 1, fmt: sign, help: '-는 초록 쪽, +는 자홍(마젠타) 쪽으로 옮겨요.' },
    { k: 'fade', label: '페이드', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '검정을 들뜨게 하고 흰색을 살짝 낮춰 오래된 인화지처럼 만들어요.' }
  ],
  effects: [
    { k: 'grain', label: '입자 양', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '필름 입자처럼 무작위로 흩어진 알갱이를 얹어요.' },
    { k: 'grainSize', label: '입자 크기', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '입자 크기는 사진 긴 변을 기준으로 정해요. 미리보기는 저장한 사진을 화면 크기로 줄여 볼 때와 비슷하게 보여 줘요.' },
    { k: 'halation', label: '할레이션', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '아주 밝은 부분 둘레에 붉은 빛 번짐을 만들어요.' },
    { k: 'bloom', label: '확산', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '빛을 둘레로 퍼뜨려 사진을 부드럽게 해요. 렌즈 앞 확산 필터와 비슷해요.' },
    { k: 'vignette', label: '비네팅', min: -100, max: 100, step: 1, fmt: sign, help: '+는 가장자리로 갈수록 어둡게 해요. 렌즈의 자연 비네팅처럼 cos⁴θ 법칙 모양을 따라요. -는 반대로 가장자리를 밝게 해요. 렌즈에서는 생기지 않고, 주변부 밝기를 지나치게 보정한 것과 같아요.' },
    { k: 'clarity', label: '클래리티', min: -100, max: 100, step: 1, fmt: sign, help: '+는 둘레보다 밝은 곳을 더 밝게, 어두운 곳을 더 어둡게 해서 질감과 윤곽을 살려요. -는 반대로 부드럽고 뿌옇게 해요. 둘레 픽셀을 보고 계산해서 LUT에는 담기지 않아요.' },
    { k: 'leak', label: '빛샘', min: 0, max: 100, step: 1, fmt: v => v + '%', help: '카메라 틈으로 빛이 새어 들어간 듯한 붉은 얼룩을 더해요.' }
  ],
  recipe: [
    { k: 'hdr', label: 'HDR 톤 레벨', min: 0, max: 4, step: 1, fmt: v => String(v), help: '클수록 세밀한 명암 차이를 더 강조해요. 효과 탭의 클래리티로 계산해요.' },
    { k: 'sat', label: '채도', min: -4, max: 4, step: 1, fmt: sign, help: '+는 색을 진하게, -는 옅게 해요.' },
    { k: 'hue', label: '색상', min: -4, max: 4, step: 1, fmt: sign, help: '+는 색상환을 따라 모든 색을 같은 각도만큼(+4에서 약 12°) 돌려요. 빨강은 주황 쪽, 노랑은 연두 쪽으로 가고 파랑은 보라 쪽으로 가요. -는 그 반대예요. 펜탁스 커스텀 이미지 공식 설명과 같은 방향이에요.' },
    { k: 'key', label: '하이/로우 키', min: -4, max: 4, step: 1, fmt: sign, help: '가장 밝은 곳과 가장 어두운 곳은 두고 중간 밝기만 올리거나(+) 내려요(-).' },
    { k: 'con', label: '대비', min: -4, max: 4, step: 1, fmt: sign, help: '+는 밝은 곳과 어두운 곳의 차이를 키우고 -는 줄여요.' },
    { k: 'conH', label: '대비(하이라이트)', min: -4, max: 4, step: 1, fmt: sign, help: '중간보다 밝은 부분의 밝기예요. +는 더 밝고 강하게, -는 부드럽게 눌러요.' },
    { k: 'conS', label: '대비(섀도)', min: -4, max: 4, step: 1, fmt: sign, help: '중간보다 어두운 부분의 밝기예요. 기본 방향은 펜탁스 공식 설명을 따라 +가 밝게 들어 올리고 -가 더 어둡게 가라앉혀요. 후지필름 카메라의 섀도 톤과는 방향이 반대예요. 아래 방향 설정에서 뒤집을 수 있어요.' },
    { k: 'clarity', label: '클래리티', min: -4, max: 4, step: 1, fmt: sign, help: '+는 질감과 윤곽을 또렷하게, -는 부드럽고 뿌옇게 해요. 효과 탭의 클래리티를 바꿔요.' },
    { k: 'shading', label: '셰이딩', min: -4, max: 4, step: 1, fmt: sign, help: '기본 방향은 -가 가장자리를 어둡게, +가 밝게 해요. 출처마다 설명이 엇갈려서 더 많은 출처를 따랐고, 아래 방향 설정에서 뒤집을 수 있어요. 효과 탭의 비네팅을 바꿔요.' },
    { k: 'toning', label: '토닝', min: -4, max: 4, step: 1, fmt: sign, help: '기본 이미지마다 뜻이 달라요. 흑백 계열과 블리치 바이패스풍, 레트로풍, HDR풍에서는 +가 따뜻하게, -가 차갑게 물들여요. 시네마(노랑)풍은 밝은 부분의 노란빛을 더하고, 시네마(초록)풍은 +면 밝은 부분에 붉은빛을, -면 그림자에 초록빛을 더해요. 세피아나 보라 같은 색은 아래 토닝 색에서 고를 수 있어요.' }
  ],
  recipeWb: [
    { k: 'wbA', label: 'A-B 보정', min: -14, max: 14, step: 1, fmt: v => rcFmtA(v), help: 'A(앰버)는 따뜻하게, B(파랑)는 차갑게 해요. 한 칸을 5미레드로 잡았어요. 미레드는 100만을 색온도(K)로 나눈 값이에요. 리코가 한 칸의 크기를 공개하지 않아서 캐논과 니콘 설명서의 값을 빌린 추측이에요.' },
    { k: 'wbG', label: 'G-M 보정', min: -14, max: 14, step: 1, fmt: v => rcFmtG(v), help: 'G는 초록 쪽, M은 자홍(마젠타) 쪽으로 옮겨요. 한 칸을 A-B 한 칸과 같은 색 거리로 잡았어요(추측).' }
  ],
  recipeEv: [
    { k: 'ev', label: '노출 보정', min: -2, max: 2, step: 0.1, fmt: v => sign(v.toFixed(1)) + ' EV', help: '카메라 노출 보정은 찍을 때 정하는 값이라, 이미 찍힌 사진에서는 밝기를 바꾸는 것으로 흉내 내요.' }
  ],
  look: [
    { k: 'contrast', label: '대비', min: -1, max: 1, step: 0.01, fmt: v => sign(Math.round(v * 100)) },
    { k: 'fade', label: '룩 페이드', min: 0, max: 1, step: 0.01, fmt: v => Math.round(v * 100) + '%' },
    { k: 'sat', label: '채도', min: -1, max: 1, step: 0.01, fmt: v => sign(Math.round(v * 100)) },
    { k: 'warmth', label: '따뜻함', min: -1, max: 1, step: 0.01, fmt: v => sign(Math.round(v * 100)) },
    { k: 'cross', label: '크로스오버', min: -1, max: 1, step: 0.01, fmt: v => sign(Math.round(v * 100)), help: '+면 그림자는 푸르고 밝은 부분은 붉어져요. 채널마다 대비를 다르게 주는 방식이에요.' },
    { k: 'green', label: '초록 옮기기', min: -1, max: 1, step: 0.01, fmt: v => sign(Math.round(v * 100)), help: '+는 초록을 청록 쪽, -는 노랑 쪽으로 옮겨요.' },
    { k: 'shHue', label: '그림자 색상', min: 0, max: 359, step: 1, fmt: v => v + '°', hue: true },
    { k: 'shAmt', label: '그림자 색 양', min: 0, max: 1, step: 0.01, fmt: v => Math.round(v * 100) + '%' },
    { k: 'hiHue', label: '밝은 부분 색상', min: 0, max: 359, step: 1, fmt: v => v + '°', hue: true },
    { k: 'hiAmt', label: '밝은 부분 색 양', min: 0, max: 1, step: 0.01, fmt: v => Math.round(v * 100) + '%' }
  ]
};
function hueTrack() {
  const stops = [];
  for (let i = 0; i <= 12; i++) {
    const h = i * 30 * D2R, o = oklabToLin(0.72, 0.12 * Math.cos(h), 0.12 * Math.sin(h));
    stops.push(`rgb(${o.map(v => Math.round(toSrgb(v) * 255)).join(',')}) ${(i / 12 * 100).toFixed(1)}%`);
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
const ctlEls = {};
function buildControls(group, containerId, getObj, onChange) {
  const box = $('#' + containerId); box.innerHTML = '';
  for (const c of CTL[group]) {
    const id = `c-${group}-${c.k}`;
    const wrap = document.createElement('div'); wrap.className = 'ctl';
    const lab = document.createElement('label'); lab.htmlFor = id; lab.textContent = c.label;
    const out = document.createElement('output'); out.htmlFor = id;
    const inp = document.createElement('input'); inp.type = 'range'; inp.id = id; inp.min = c.min; inp.max = c.max; inp.step = c.step;
    if (c.hue) { inp.style.setProperty('--track', hueTrack()); inp.style.setProperty('--th', '8px'); }
    wrap.append(lab, out, inp);
    if (c.help) { const p = document.createElement('p'); p.className = 'help'; p.id = id + '-help'; p.textContent = c.help; wrap.appendChild(p); inp.setAttribute('aria-describedby', p.id); }
    inp.addEventListener('input', () => { const v = +inp.value; getObj()[c.k] = v; out.textContent = c.fmt(v); inp.setAttribute('aria-valuetext', c.fmt(v)); onChange(c.k); });
    ctlEls[id] = { inp, out, c };
    box.appendChild(wrap);
  }
}
function syncControls(group, obj) {
  for (const c of CTL[group]) { const e = ctlEls[`c-${group}-${c.k}`]; if (!e) continue; e.inp.value = obj[c.k]; e.out.textContent = c.fmt(+obj[c.k]); e.inp.setAttribute('aria-valuetext', c.fmt(+obj[c.k])); }
}

