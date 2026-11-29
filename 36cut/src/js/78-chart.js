/* ================= 회색 응답 그래프 ================= */
function lutAt(lut, i, N) {
  // 대각선 격자점(i,i,i)의 출력 (0~1)
  const idx = (i + i * N + i * N * N) * 3, d = lut.data, f = lut.isFloat ? 1 : 1 / 255;
  return [d[idx] * f, d[idx + 1] * f, d[idx + 2] * f];
}
function drawChart() {
  const cv = $('#chart'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
  const css = getComputedStyle(document.documentElement);
  const col = n => css.getPropertyValue(n).trim();
  ctx.clearRect(0, 0, W, H);
  const pl = 52, pr = 30, pt = 14, pb = 40, gw = W - pl - pr, gh = H - pt - pb;
  ctx.strokeStyle = col('--line'); ctx.lineWidth = 1; ctx.fillStyle = col('--muted');
  ctx.font = `22px ${col('--font-mono')}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const v of [0, 64, 128, 192, 255]) {
    const x = pl + gw * v / 255, y = pt + gh - gh * v / 255;
    ctx.beginPath(); ctx.moveTo(x, pt); ctx.lineTo(x, pt + gh); ctx.moveTo(pl, y); ctx.lineTo(pl + gw, y); ctx.stroke();
    ctx.fillText(String(v), x, pt + gh + 8);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(String(v), pl - 8, y); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  }
  ctx.setLineDash([6, 6]); ctx.strokeStyle = col('--muted'); ctx.beginPath(); ctx.moveTo(pl, pt + gh); ctx.lineTo(pl + gw, pt); ctx.stroke(); ctx.setLineDash([]);
  const l = looks.get(state.lookId);
  $('#chartLook').textContent = l ? (l.status === 'ready' ? l.name : l.status === 'error' ? '불러오지 못함' : '불러오는 중') : '';
  if (!l || l.status !== 'ready') return;
  const lut = l.lut, N = lut.N, mix = state.adjust.mix / 100, fade = state.adjust.fade / 100;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const x = i / (N - 1), o = lutAt(lut, i, N);
    pts.push(o.map(v => { let c = x + (clamp(v, 0, 1) - x) * mix; c = c + (0.075 + 0.9 * c - c) * fade; return c; }));
  }
  const line = (ch, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.beginPath();
    pts.forEach((p, i) => { const X = pl + gw * i / (N - 1), Y = pt + gh - gh * p[ch]; i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
    ctx.stroke();
  };
  if (lut.mono) line(0, col('--fg'));
  else { line(0, col('--ch-r')); line(1, col('--ch-g')); line(2, col('--ch-b')); }
}

