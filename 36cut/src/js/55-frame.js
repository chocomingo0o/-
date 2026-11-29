/* ================= 테두리, 날짜 ================= */
function layoutFor(iw, ih, type) {
  const Lg = Math.max(iw, ih), mm = Lg / 36; // 긴 변을 35mm 필름 화면의 36mm로 봄
  if (type === 'border') { const m = Math.round(Lg * 0.045); return { type, W: iw + 2 * m, H: ih + 2 * m, x: m, y: m, mm }; }
  if (type === 'instant') { const s = Math.round(iw * 0.06), b = Math.round(iw * 0.24); return { type, W: iw + 2 * s, H: ih + s + b, x: s, y: s, mm }; }
  if (type === 'film35') {
    const m = Math.round(5.5 * mm), gapE = Math.round(1.2 * mm);  // 3:2 사진이면 필름 폭 35mm - 화면 24mm = 위아래 5.5mm. 다른 비율이면 띠가 35mm보다 넓어짐
    return iw >= ih ? { type, W: iw + 2 * gapE, H: ih + 2 * m, x: gapE, y: m, mm, horiz: true }
                    : { type, W: iw + 2 * m, H: ih + 2 * gapE, x: m, y: gapE, mm, horiz: false };
  }
  return { type: 'none', W: iw, H: ih, x: 0, y: 0, mm };
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawFilmStrip(ctx, lay, k, W, H, label) {
  ctx.fillStyle = '#120f0d'; ctx.fillRect(0, 0, W, H);
  const mm = lay.mm * k, horiz = lay.horiz;
  const along = horiz ? W : H, across = horiz ? H : W;
  // KS 퍼포레이션: 간격 4.75mm, 필름 길이 방향 1.98mm, 폭 방향 2.79mm, 가장자리에서 약 2mm
  const pitch = 4.75 * mm, hA = 1.98 * mm, hC = 2.79 * mm, edge = 2.0 * mm;
  ctx.fillStyle = '#ebe7de';
  const start = ((along % pitch) - pitch + (pitch - hA)) / 2;
  for (let a = start; a < along; a += pitch) {
    for (const c0 of [edge, across - edge - hC]) {
      if (horiz) roundRect(ctx, a, c0, hA, hC, hA * 0.25); else roundRect(ctx, c0, a, hC, hA, hA * 0.25);
      ctx.fill();
    }
  }
  ctx.fillStyle = 'rgba(232,165,90,.88)'; ctx.textBaseline = 'middle';
  ctx.font = `500 ${Math.max(6, 1.3 * mm)}px "IBM Plex Mono", ui-monospace, monospace`;
  const n = state.frameNo, top = `${label}   ${n}`, bottom = `▸ ${n}A          ${n + 1}          ▸ ${n + 1}A`;
  if (horiz) { ctx.fillText(top, 4 * mm, edge / 2); ctx.fillText(bottom, 4 * mm, H - edge / 2); }
  else {
    ctx.save(); ctx.translate(edge / 2, H - 4 * mm); ctx.rotate(-Math.PI / 2); ctx.fillText(top, 0, 0); ctx.restore();
    ctx.save(); ctx.translate(W - edge / 2, H - 4 * mm); ctx.rotate(-Math.PI / 2); ctx.fillText(bottom, 0, 0); ctx.restore();
  }
}
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function segPolys(w, t) {
  const g = t * 0.2, ht = t / 2;
  const Hs = (yc, x1, x2) => [[x1, yc], [x1 + ht, yc - ht], [x2 - ht, yc - ht], [x2, yc], [x2 - ht, yc + ht], [x1 + ht, yc + ht]];
  const Vs = (xc, y1, y2) => [[xc, y1], [xc + ht, y1 + ht], [xc + ht, y2 - ht], [xc, y2], [xc - ht, y2 - ht], [xc - ht, y1 + ht]];
  return { a: Hs(ht, ht + g, w - ht - g), g: Hs(0.5, ht + g, w - ht - g), d: Hs(1 - ht, ht + g, w - ht - g),
           f: Vs(ht, ht + g, 0.5 - g), e: Vs(ht, 0.5 + g, 1 - ht - g), b: Vs(w - ht, ht + g, 0.5 - g), c: Vs(w - ht, 0.5 + g, 1 - ht - g) };
}
// 7개 막대 숫자로 날짜를 그리고, 'lighter'로 겹쳐서 빛이 더해진 것처럼 보이게 함
function drawDate(ctx, text, ix, iy, iw, ih, color) {
  const S = Math.min(iw, ih), h = S * 0.042, w = 0.52, t = 0.13, skew = 0.12;
  const adv = ch => ch === ' ' ? 0.42 * h : ch === "'" ? 0.3 * h : (w + 0.2) * h;
  const total = [...text].reduce((s, ch) => s + adv(ch), 0);
  let x = ix + iw - S * 0.05 - total; const y = iy + ih - S * 0.05 - h;
  const polys = segPolys(w, t), path = new Path2D();
  const add = (pts, ox) => { pts.forEach(([px, py], i) => { const X = ox + (px + skew * (1 - py)) * h, Y = y + py * h; i ? path.lineTo(X, Y) : path.moveTo(X, Y); }); path.closePath(); };
  for (const ch of text) {
    if (ch === "'") add([[0.06, 0], [0.06 + t, 0], [0.06 + t * 0.55, 0.3], [0.06 - t * 0.25, 0.3]], x);
    else if (SEG[ch]) for (const s of SEG[ch]) add(polys[s], x);
    x += adv(ch);
  }
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = color;
  ctx.shadowColor = color; ctx.shadowBlur = h * 0.6; ctx.globalAlpha = 0.7; ctx.fill(path);
  ctx.shadowBlur = h * 0.12; ctx.globalAlpha = 0.85; ctx.fill(path);
  ctx.restore();
}
function dateText() {
  const m = (state.date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `'${m[1].slice(2)} ${+m[2]} ${+m[3]}` : '';
}
function drawComposite(ctx, lay, k, iw, ih, src, withDate) {
  const W = ctx.canvas.width, H = ctx.canvas.height, ix = Math.round(lay.x * k), iy = Math.round(lay.y * k);
  ctx.clearRect(0, 0, W, H);
  if (lay.type === 'border' || lay.type === 'instant') { ctx.fillStyle = '#f4f1ea'; ctx.fillRect(0, 0, W, H); }
  if (lay.type === 'film35') { const l = looks.get(state.lookId); drawFilmStrip(ctx, lay, k, W, H, l && l.kind === 'hald' ? `${l.maker} ${l.name} SIM`.toUpperCase() : (l ? l.name : '')); }
  ctx.drawImage(src, 0, 0, iw, ih, ix, iy, iw, ih);
  if (lay.type === 'instant') { ctx.strokeStyle = 'rgba(0,0,0,.14)'; ctx.lineWidth = Math.max(1, k * 2); ctx.strokeRect(ix, iy, iw, ih); }
  const dt = dateText();
  if (withDate && state.finish.dateOn && dt) drawDate(ctx, dt, ix, iy, iw, ih, state.finish.dateColor);
}
function drawCompositeSplit(ctx, lay, k, iw, ih, origSrc, filtSrc, splitX) {
  const W = ctx.canvas.width, H = ctx.canvas.height, ix = Math.round(lay.x * k), iy = Math.round(lay.y * k);
  ctx.clearRect(0, 0, W, H);
  if (lay.type === 'border' || lay.type === 'instant') { ctx.fillStyle = '#f4f1ea'; ctx.fillRect(0, 0, W, H); }
  if (lay.type === 'film35') { const l = looks.get(state.lookId); drawFilmStrip(ctx, lay, k, W, H, l && l.kind === 'hald' ? `${l.maker} ${l.name} SIM`.toUpperCase() : (l ? l.name : '')); }
  const sx = Math.round(clamp(splitX, 0, 1) * iw);
  ctx.drawImage(filtSrc, 0, 0, iw, ih, ix, iy, iw, ih);                 // 오른쪽: 필터
  ctx.save(); ctx.beginPath(); ctx.rect(ix, iy, sx, ih); ctx.clip();
  ctx.drawImage(origSrc, 0, 0, iw, ih, ix, iy, iw, ih); ctx.restore();  // 왼쪽: 원본
  const dt = dateText();
  if (state.finish.dateOn && dt) drawDate(ctx, dt, ix, iy, iw, ih, state.finish.dateColor);
  const dx = ix + sx, cy = iy + ih / 2, r = Math.max(9, k * 11);        // 분할선과 손잡이
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = Math.max(1.5, k * 1.5);
  ctx.beginPath(); ctx.moveTo(dx, iy); ctx.lineTo(dx, iy + ih); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.arc(dx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(20,20,19,.75)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(r * 1.2)}px sans-serif`; ctx.fillText('\u2194', dx, cy);
  const lab = Math.max(11, k * 12);                                      // 원본/필터 라벨
  ctx.font = `600 ${lab}px ${getComputedStyle(document.documentElement).getPropertyValue('--font-display') || 'sans-serif'}`;
  ctx.lineWidth = Math.max(2, k * 3); ctx.strokeStyle = 'rgba(20,20,19,.5)'; ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.textBaseline = 'top';
  ctx.textAlign = 'left'; ctx.strokeText('원본', ix + lab * 0.7, iy + lab * 0.7); ctx.fillText('원본', ix + lab * 0.7, iy + lab * 0.7);
  ctx.textAlign = 'right'; ctx.strokeText('필터', ix + iw - lab * 0.7, iy + lab * 0.7); ctx.fillText('필터', ix + iw - lab * 0.7, iy + lab * 0.7);
  ctx.restore();
}

