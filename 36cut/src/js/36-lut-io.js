/* ================= LUT 파일 읽기 ================= */
async function decodeHald(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); }
  catch { bmp = await createImageBitmap(blob); }
  const W = bmp.width, H = bmp.height, Lv = Math.round(Math.cbrt(W));
  if (W !== H || Lv * Lv * Lv !== W || Lv < 2) { bmp.close && bmp.close(); throw new Error('hald-size'); }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0); bmp.close && bmp.close();
  const px = ctx.getImageData(0, 0, W, H).data, N = Lv * Lv;
  const data = new Uint8Array(N * N * N * 3);
  let mono = true;
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) {
    data[j] = px[i]; data[j + 1] = px[i + 1]; data[j + 2] = px[i + 2];
    if (mono && (Math.abs(px[i] - px[i + 1]) > 2 || Math.abs(px[i + 1] - px[i + 2]) > 2)) mono = false;
  }
  return { N, data, isFloat: false, mono, dmin: [0, 0, 0], dmax: [1, 1, 1] };
}
function parseCube(text) {
  let N = 0, title = '', dmin = [0, 0, 0], dmax = [1, 1, 1];
  const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const up = line.split(/\s+/), k = up[0].toUpperCase();
    if (k === 'TITLE') { title = line.slice(5).trim().replace(/^"|"$/g, ''); continue; }
    if (k === 'LUT_3D_SIZE') { N = parseInt(up[1], 10); continue; }
    if (k === 'LUT_1D_SIZE') throw new Error('cube-1d');
    if (k === 'DOMAIN_MIN') { dmin = up.slice(1, 4).map(Number); continue; }
    if (k === 'DOMAIN_MAX') { dmax = up.slice(1, 4).map(Number); continue; }
    if (k === 'LUT_3D_INPUT_RANGE') { const a = +up[1], b = +up[2]; dmin = [a, a, a]; dmax = [b, b, b]; continue; }
    if (/^[-+.\d]/.test(k)) { vals.push(+up[0], +up[1], +up[2]); continue; }
  }
  if (!(N >= 2 && N <= 129)) throw new Error('cube-size');
  if (vals.length !== N * N * N * 3 || vals.some(v => !Number.isFinite(v))) throw new Error('cube-count');
  if ([0, 1, 2].some(i => !(dmax[i] > dmin[i]))) throw new Error('cube-domain');
  const data = Float32Array.from(vals);
  let mono = true;
  for (let i = 0; i < data.length && mono; i += 3) if (Math.abs(data[i] - data[i + 1]) > 0.01 || Math.abs(data[i + 1] - data[i + 2]) > 0.01) mono = false;
  return { N, data, isFloat: true, mono, dmin, dmax, title };
}

