/* ================= 사진과 예시 장면 ================= */
const MAX_PIXELS = 16e6, MAX_LONG = 6000, PREVIEW_LONG = 2048;
let badgeClosed = false;
const img = { full: null, w: 0, h: 0, previewTex: null, thumbTex: null, isSample: true };
const CHART = [[115,82,68],[194,150,130],[98,122,157],[87,108,67],[133,128,177],[103,189,170],[214,126,44],[80,91,166],[193,90,99],[94,60,108],[157,188,64],[224,163,46],[56,61,150],[70,148,73],[175,54,60],[231,199,31],[187,86,149],[8,133,161],[243,243,242],[200,200,200],[160,160,160],[122,122,121],[85,85,85],[52,52,52]];
function makeSample() {
  const W = 1800, H = 1200, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  let g = x.createLinearGradient(0, 0, 0, H * 0.6);
  g.addColorStop(0, '#1c3768'); g.addColorStop(0.45, '#6582b0'); g.addColorStop(0.8, '#e9a87b'); g.addColorStop(1, '#f7c890');
  x.fillStyle = g; x.fillRect(0, 0, W, H * 0.6);
  const sx = W * 0.7, sy = H * 0.44;
  g = x.createRadialGradient(sx, sy, 0, sx, sy, W * 0.32);
  g.addColorStop(0, 'rgba(255,250,236,1)'); g.addColorStop(0.07, 'rgba(255,232,196,.9)'); g.addColorStop(0.3, 'rgba(255,186,120,.3)'); g.addColorStop(1, 'rgba(255,170,100,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, H * 0.6);
  x.fillStyle = '#fffef8'; x.beginPath(); x.arc(sx, sy, W * 0.024, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#2b3740'; x.beginPath(); x.moveTo(0, H * 0.6);
  for (let i = 0; i <= 60; i++) { const px = W * i / 60; x.lineTo(px, H * (0.535 + 0.03 * Math.sin(i * 0.35) + 0.018 * Math.sin(i * 1.3 + 1))); }
  x.lineTo(W, H * 0.6); x.closePath(); x.fill();
  g = x.createLinearGradient(0, H * 0.6, 0, H); g.addColorStop(0, '#46637c'); g.addColorStop(1, '#122334');
  x.fillStyle = g; x.fillRect(0, H * 0.6, W, H * 0.4);
  for (let i = 0; i < 46; i++) {
    const yy = H * 0.61 + i * i * 0.2, w = W * (0.012 + 0.0035 * i);
    x.fillStyle = `rgba(255,${200 - i * 2},${140 - i * 2},${0.75 - i * 0.015})`;
    x.fillRect(sx - w / 2 + Math.sin(i * 2.1) * W * 0.01, yy, w, 3 + i * 0.12);
  }
  const cx = W * 0.05, cy = H * 0.63, cw = W * 0.42, chh = H * 0.31;
  x.fillStyle = '#1e1e1e'; x.fillRect(cx, cy, cw, chh);
  const gap = W * 0.008, pw = (cw - gap * 7) / 6, ph = (chh - gap * 5) / 4;
  CHART.forEach((rgb, i) => { x.fillStyle = `rgb(${rgb})`; x.fillRect(cx + gap + (i % 6) * (pw + gap), cy + gap + Math.floor(i / 6) * (ph + gap), pw, ph); });
  const gx = W * 0.52, gy = H * 0.85, gw = W * 0.43, gh = H * 0.08;
  for (let i = 0; i < 11; i++) { const v = Math.round(255 * i / 10); x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(gx + gw * i / 11, gy, gw / 11 + 1, gh); }
  return c;
}
function fitCanvas(source, sw, sh, maxLong, maxPix) {
  let k = Math.min(1, maxLong / Math.max(sw, sh));
  if (maxPix) k = Math.min(k, Math.sqrt(maxPix / (sw * sh)));
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(source, 0, 0, w, h);
  return c;
}
function setImage(source, sw, sh, isSample) {
  img.full = fitCanvas(source, sw, sh, MAX_LONG, MAX_PIXELS);
  img.w = img.full.width; img.h = img.full.height; img.isSample = isSample;
  if (!gl) { drawNoGL(); return; }
  if (img.previewTex) gl.deleteTexture(img.previewTex);
  if (img.thumbTex) gl.deleteTexture(img.thumbTex);
  img.previewTex = uploadPhoto(fitCanvas(img.full, img.w, img.h, PREVIEW_LONG), true);
  // 썸네일: 가운데를 3:2로 잘라 192×128
  const t = document.createElement('canvas'); t.width = 192; t.height = 128;
  const tx = t.getContext('2d'); const r = Math.max(192 / img.w, 128 / img.h);
  tx.imageSmoothingQuality = 'high'; tx.drawImage(img.full, (192 - img.w * r) / 2, (128 - img.h * r) / 2, img.w * r, img.h * r);
  img.thumbTex = uploadPhoto(t, false);
  $('#sampleBadge').hidden = !isSample || badgeClosed;
  looks.forEach(l => { l.thumbDirty = true; });
  scheduleThumbs(); requestRender();
}
async function readExifDate(file) {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off + 4 <= v.byteLength) {
      const marker = v.getUint16(off), len = v.getUint16(off + 2);
      if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) return null;
      if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) {
        const t = off + 10, le = v.getUint16(t) === 0x4949;
        const u16 = o => v.getUint16(t + o, le), u32 = o => v.getUint32(t + o, le);
        const find = (ifd, tag) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return e; } return -1; };
        const ascii = e => { const n = u32(e + 4), o = n > 4 ? u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
        const ifd0 = u32(4); let s = null;
        const ex = find(ifd0, 0x8769);
        if (ex >= 0) { const e = find(u32(ex + 8), 0x9003); if (e >= 0) s = ascii(e); }
        if (!s) { const e = find(ifd0, 0x0132); if (e >= 0) s = ascii(e); }
        const m = s && s.match(/^(\d{4}):(\d{2}):(\d{2})/);
        if (!m || +m[1] < 1900 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;   // 시계를 맞추지 않은 카메라의 0000:00:00 등
        return `${m[1]}-${m[2]}-${m[3]}`;
      }
      off += 2 + len;
    }
  } catch { /* 사진 정보가 없거나 깨졌으면 무시 */ }
  return null;
}
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
async function openPhoto(file) {
  if (!file) return;
  if (/\.cube$/i.test(file.name)) return importLut(file);
  if (file.type && !file.type.startsWith('image/')) { toast('사진 파일(JPG, PNG 등)을 골라 주세요.'); return; }
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    if (state.mode !== 'photo') setMode('photo', { focus: false });   // 찍기 화면에서 사진을 끌어다 놓거나 붙여 넣으면 현상소로 넘어감
    setImage(im, im.naturalWidth, im.naturalHeight, false);
    state.date = (await readExifDate(file)) || isoDate(new Date(file.lastModified || Date.now()));
    $('#dateValue').value = state.date;
    requestRender();   // 날짜를 읽은 뒤 다시 그림
    toast('사진을 열었어요.');
  } catch {
    toast('이 사진 형식은 이 기기에서 열 수 없어요. JPG나 PNG로 바꿔서 열어 주세요.');
  } finally { URL.revokeObjectURL(url); }
}

