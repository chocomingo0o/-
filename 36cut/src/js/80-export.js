/* ================= 저장 ================= */
let downloadsP = null;
function getDownloads() {
  if (!downloadsP) downloadsP = (async () => { try { return window.claude && typeof window.claude.use === 'function' ? await window.claude.use('downloads') : null; } catch { return null; } })();
  return downloadsP;
}
// 파일 저장 창(#sheet). 아래에서 올라오는 시트(필름 전체, 조절과 설정)는 86-ui-shell.js의 openSheet와 closeSheet가 맡음
let sheetOpener = null;
function closeFileSheet() {
  $('#sheet').hidden = true; $('.app').inert = false;
  const ok = el => el && document.contains(el) && !el.disabled && el.offsetParent !== null;
  const t = ok(sheetOpener) ? sheetOpener : state.mode === 'camera' ? $('#btnShutter') : $('#btnSave');
  t.focus({ preventScroll: true });
}
function showSheet(title, text, opts = {}) {
  sheetOpener = opts.opener || document.activeElement;
  $('#sheetTitle').textContent = title; $('#sheetText').textContent = text;
  const im = $('#sheetImg'), ta = $('#sheetTextarea'), cp = $('#sheetCopy');
  if (im.dataset.url) { URL.revokeObjectURL(im.dataset.url); delete im.dataset.url; }
  im.hidden = !opts.blob; ta.hidden = !opts.text; cp.hidden = !opts.text;
  if (opts.blob) { const u = URL.createObjectURL(opts.blob); im.src = u; im.dataset.url = u; }
  if (opts.text) ta.value = opts.text;
  $('.app').inert = true; $('#sheet').hidden = false; $('#sheetClose').focus();
}
// said: 저장에 성공했을 때 띄울 말(비우면 '저장했어요.')
async function offerFile(filename, blob, fallback, said = '저장했어요.') {
  const dl = await getDownloads();
  if (dl) {
    try { const r = await dl.save({ filename, data: blob }); if (!r || r.status === 'saved') toast(said); return true; }
    catch (e) {
      const code = e && e.code;
      if (code === 'declined') { toast('저장을 취소했어요.'); return false; }
      if (code === 'rate_limited') { toast('지금은 저장 창을 열 수 없어요. 열려 있는 저장 창이 있으면 닫고, 잠시 뒤 다시 눌러 주세요.'); return false; }
      if (code === 'too_large') { toast('파일이 너무 커요. 마감 탭에서 저장 크기를 줄여 주세요.'); return false; }
      if (code === 'failed') { toast('저장하지 못했어요. 저장 공간이 넉넉한지 확인한 뒤 다시 해 주세요.'); return false; }
    }
  }
  if (!window.claude) {   // claude.ai 밖의 일반 브라우저에서 연 경우: 링크로 바로 내려받기
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
    toast(said); return true;
  }
  fallback();
  return false;
}
let exporting = false;
// 지금 사진(img)에 고른 필름, 효과, 날짜 각인, 테두리, 저장 크기를 입혀 JPEG로 저장한다. 저장했으면 true, 아니면 false.
// opt.auto: 카메라가 방금 찍은 사진을 바로 저장할 때(명세 6.4). 하는 일은 같고 알림 문구만 촬영에 맞게 바뀐다.
// GL 캔버스를 통째로 쓰므로, 카메라 엔진은 부르기 전에 실시간 그리기를 멈추고 끝난 뒤 이어야 한다
async function exportPhoto(opt = {}) {
  const auto = !!(opt && opt.auto);
  if (exporting || !gl || !P || !img.full) return false;
  const cur = looks.get(state.lookId);
  if (cur && cur.status !== 'ready') { toast(cur.status === 'error' ? '필름 색을 불러오지 못했어요. 필름을 다시 누른 뒤 저장해 주세요.' : '필름 색을 불러오는 중이에요. 잠시 뒤 다시 저장해 주세요.'); return false; }
  exporting = true; $('#btnSave').disabled = true; if (!auto) toast('사진을 만드는 중이에요.');
  let fullTex = null, saved = false;
  try {
    await new Promise(r => setTimeout(r, 30));
    const lay = layoutFor(img.w, img.h, state.finish.frame);
    const lim = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    const kWeb = state.finish.saveSize === 'web' ? Math.min(1, 2048 / Math.max(lay.W, lay.H)) : 1, kGpu = lim / Math.max(img.w, img.h);
    let k = Math.min(kWeb, kGpu);
    // 찍은 사진을 원래보다 줄여 저장하게 되면 까닭을 알림에 적음: 저장 크기 설정 때문인지, 이 기기의 그래픽 처리 한도 때문인지
    const cut = k >= 1 ? '' : kWeb <= kGpu ? ', 마감 탭의 저장 크기 설정에 맞춰 줄였어요' : ', 이 휴대폰의 그래픽 한도에 맞춰 줄였어요';
    k = Math.min(k, Math.sqrt(MAX_PIXELS / (lay.W * lay.H)));   // 테두리까지 합친 크기를 1,600만 화소 이하로 (iOS 캔버스 한도)
    // 사진이 GPU 텍스처 한도보다 크면 먼저 한도에 맞게 줄여서 올림
    const texSrc = Math.max(img.w, img.h) > lim ? fitCanvas(img.full, img.w, img.h, lim) : img.full;
    while (gl.getError() !== gl.NO_ERROR) { /* 이전 오류 비우기 */ }
    fullTex = uploadPhoto(texSrc, true);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('upload');
    let out = null;
    for (let tries = 0; tries < 4 && !out; tries++) {
      const iw = Math.max(1, Math.round(img.w * k)), ih = Math.max(1, Math.round(img.h * k));
      try {
        renderGL(fullTex, iw, ih, renderParams({ bypass: false }));
        out = document.createElement('canvas'); out.width = Math.round(lay.W * k); out.height = Math.round(lay.H * k);
        const octx = out.getContext('2d');
        if (!octx) throw new Error('drawing-buffer');
        drawComposite(octx, lay, k, iw, ih, glCanvas, true);
      } catch (e) { if (e.message !== 'drawing-buffer') throw e; out = null; k *= 0.7; }
    }
    if (!out) throw new Error('export-size');
    const blob = await new Promise(r => out.toBlob(r, 'image/jpeg', auto ? 0.95 : 0.92));
    const size = `${out.width}×${out.height}`;
    out.width = out.height = 0;                    // 캔버스 메모리 바로 돌려주기
    gl.deleteTexture(fullTex); fullTex = null;    // 저장 창이 떠 있는 동안 GPU 메모리를 잡지 않게
    if (!blob) throw new Error('blob');
    const d = (state.date || isoDate(new Date())).replace(/-/g, '');
    const ok = await offerFile(`36cut_${d}_${String(state.frameNo).padStart(2, '0')}.jpg`, blob,
      () => showSheet('사진 저장', '이 화면에서는 바로 내려받기를 할 수 없어요. 아래 사진을 길게 누르거나 오른쪽 클릭해서 저장해 주세요.', { blob, opener: auto ? $('#btnShutter') : $('#btnSave') }),
      auto ? `찍었어요. 사진첩에 저장했어요. (${size}${cut})` : undefined);
    if (ok) { state.frameNo++; store.set('frameNo', state.frameNo); saved = true; }
  } catch (e) {
    console.error(e); toast('사진을 만들지 못했어요. 저장 크기를 긴 변 2048px로 바꿔 다시 해 보세요.');
  } finally {
    if (fullTex) gl.deleteTexture(fullTex);
    exporting = false; $('#btnSave').disabled = false; requestRender(); updateEdge();
  }
  return saved;
}
// CRC32와 압축하지 않는 zip 만들기 (.cube 파일을 담는 용도)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(name, data) {
  const enc = new TextEncoder(), fn = enc.encode(name), crc = crc32(data), now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const lh = new DataView(new ArrayBuffer(30)), ch = new DataView(new ArrayBuffer(46)), eo = new DataView(new ArrayBuffer(22));
  [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, fn.length, 2], [28, 0, 2]]
    .forEach(([o, v, s]) => s === 4 ? lh.setUint32(o, v, true) : lh.setUint16(o, v, true));
  [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, fn.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, 0, 4]]
    .forEach(([o, v, s]) => s === 4 ? ch.setUint32(o, v, true) : ch.setUint16(o, v, true));
  const cdOff = 30 + fn.length + data.length, cdSize = 46 + fn.length;
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, 1, 2], [10, 1, 2], [12, cdSize, 4], [16, cdOff, 4], [20, 0, 2]]
    .forEach(([o, v, s]) => s === 4 ? eo.setUint32(o, v, true) : eo.setUint16(o, v, true));
  return new Blob([lh, fn, data, ch, fn, eo], { type: 'application/zip' });
}
const fileSlug = s => (s || 'my-look').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40) || 'my-look';
function currentParams() { const l = looks.get(state.lookId); return l && l.kind === 'param' ? l.params : null; }
async function exportHald() {
  const p = currentParams(); if (!p) return;
  const fn = makeLookFn(p), Lv = 8, N = 64, W = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = W;
  const ctx = c.getContext('2d'), id = ctx.createImageData(W, W);
  for (let i = 0, b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++, i += 4) {
    const o = fn(r / (N - 1), g / (N - 1), b / (N - 1));
    id.data[i] = Math.round(clamp(o[0], 0, 1) * 255); id.data[i + 1] = Math.round(clamp(o[1], 0, 1) * 255); id.data[i + 2] = Math.round(clamp(o[2], 0, 1) * 255); id.data[i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  const name = `${fileSlug(looks.get(state.lookId).name)}_hald${Lv}.png`;
  offerFile(name, blob, () => showSheet('Hald PNG 저장', '이 화면에서는 바로 내려받기를 할 수 없어요. 아래 이미지를 길게 누르거나 오른쪽 클릭해서 PNG로 저장해 주세요. JPG로 저장하면 색이 바뀌어 LUT으로 쓸 수 없어요.', { blob }));
}
function cubeText(p, title) {
  const N = 33, fn = makeLookFn(p), lines = [`TITLE "${title.replace(/"/g, '')}"`, '# 36컷 현상소에서 만든 룩', `LUT_3D_SIZE ${N}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0'];
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    const o = fn(r / (N - 1), g / (N - 1), b / (N - 1)); lines.push(o.map(v => clamp(v, 0, 1).toFixed(6)).join(' '));
  }
  return lines.join('\n') + '\n';
}
async function exportCube() {
  const p = currentParams(); if (!p) return;
  const title = looks.get(state.lookId).name, text = cubeText(p, title), slug = fileSlug(title);
  const zip = zipStore(`${slug}.cube`, new TextEncoder().encode(text));
  offerFile(`${slug}_cube.zip`, zip, () => showSheet('.cube 내용', '이 화면에서는 바로 내려받기를 할 수 없어요. 아래 내용을 복사해 메모장에 붙이고, 이름 끝을 .cube로 저장하면 LUT 파일이 돼요.', { text }));
}

